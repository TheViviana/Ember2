/**
 * 阅读器浮窗入口（contentType `reader`，窗口 id `reader/<sha256>`）。
 *
 * 先读记录判 `media.format`：PDF 走 PdfReaderWindow（M2 全流程不变），
 * EPUB 走 EpubReaderView（M3 P2）。
 *
 * 注：打开时会有两轮只读 `reading_read`（此处判型 + 子视图载入内容），
 * 后续可合并；见 contract.md「阅读器入口」。
 *
 * PDF 清理契约：卸载时只关闭 PdfSession（内部 loadingTask.destroy），
 * 不调用 pdf.destroy()。
 */
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { WindowContentProps } from '../../../windows/use-window-manager.ts';
import { clearWindowTitle, setWindowTitle } from '../../../windows/window-titles.ts';
import { readingApi } from '../../../data/app-api.ts';
import { mediaFileName } from '../../canvas/node-layout.ts';
import { mediaUrlForPath } from '../../../core/media-url.ts';
import {
  createPdfReaderState,
  pdfReaderReducer,
  type PdfSelection,
} from '../../../features/reading/pdf-reader-state.ts';
import { createPdfSession, type PdfSession } from '../../../features/reading/pdf-session.ts';
import { loadPdfDocument } from '../../../features/reading/pdfjs-loader.ts';
import { mergeAnnotations, sameIdConflicts } from '../../../features/reading/annotation-merge.ts';
import { readerHashFromWindowId } from '../../../features/reading/reader-window-id.ts';
import type {
  ReadingAnnotationColor,
  ReadingAnnotationV1,
  ReadingReadDto,
  ReadingRecordV1,
} from '../../../types/ipc.ts';
import { ReaderToolbar } from './ReaderToolbar.tsx';
import { PdfViewport } from './PdfViewport.tsx';
import { SelectionToolbar } from './SelectionToolbar.tsx';
import { AnnotationSidebar } from './AnnotationSidebar.tsx';
import { EpubReaderView } from './EpubReaderView.tsx';
import { useReadingExport } from './use-reading-export.ts';
import { useReadingWindowFlush } from './use-reading-window-flush.ts';
import { ExportConflictDialog } from './ExportConflictDialog.tsx';
import styles from './reader.module.css';

/** reading 记录上限与 Rust 侧一致：4 MiB。 */
const MAX_RECORD_BYTES = 4 * 1024 * 1024;
const SAVE_DEBOUNCE_MS = 600;

function newAnnotationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function saveErrorMessage(error: { code?: string; message?: string }): string {
  if (error.code === 'E_READONLY') return '知识库为只读，无法保存标注';
  if (error.code === 'E_TOO_LARGE') return '标注数据已达 4 MiB 上限，本次更改未保存';
  return error.message ?? '保存失败';
}

function loadErrorMessage(error: { code?: string; message?: string }): string {
  if (error.code === 'E_NOT_FOUND') return '找不到这本书的阅读记录，请重新导入';
  if (error.code === 'E_INVALID_ARG') return '阅读记录格式不正确';
  return error.message ?? '无法打开 PDF';
}

/**
 * 阅读器窗口入口：先读记录判格式（PDF / EPUB），再渲染对应视图。
 * PDF 全流程保持原样（PdfReaderWindow 自身仍按原逻辑读取记录）。
 */
export function ReaderWindow({ record }: WindowContentProps) {
  const hash = readerHashFromWindowId(record.id);
  const [dto, setDto] = useState<ReadingReadDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    if (hash === null) {
      setError('无效的阅读器窗口');
      return;
    }
    let live = true;
    setDto(null);
    setError(null);
    void readingApi
      .read(hash)
      .then((next) => {
        if (live) setDto(next);
      })
      .catch((loadError: unknown) => {
        if (!live) return;
        setError(loadErrorMessage(loadError as { code?: string; message?: string }));
      });
    return () => {
      live = false;
      clearWindowTitle(record.id);
    };
  }, [hash, record.id, reloadToken]);

  // EPUB 窗口标题在此设置；PDF 由 PdfReaderWindow 设置，避免两处竞争。
  useEffect(() => {
    if (dto === null || dto.record.media.format !== 'epub') return;
    setWindowTitle(
      record.id,
      dto.record.media.title.trim() !== ''
        ? dto.record.media.title
        : mediaFileName(dto.record.media.path),
    );
  }, [dto, record.id]);

  if (error !== null) {
    return (
      <div className={styles.centerNotice}>
        <p>{error}</p>
        <button
          type="button"
          className={styles.textButton}
          onClick={() => setReloadToken((token) => token + 1)}
        >
          重试
        </button>
      </div>
    );
  }

  if (dto === null) {
    return <p className={styles.centerNotice}>正在打开…</p>;
  }

  if (dto.record.media.format === 'epub') {
    return <EpubReaderView record={dto.record} sha256={dto.sha256} windowId={record.id} />;
  }

  return <PdfReaderWindow record={record} />;
}

function PdfReaderWindow({ record }: WindowContentProps) {
  const hash = readerHashFromWindowId(record.id);
  const [state, dispatch] = useReducer(pdfReaderReducer, undefined, createPdfReaderState);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [baseSize, setBaseSize] = useState({ width: 600, height: 800 });
  const [jumpToken, setJumpToken] = useState(0);
  const [pendingNoteId, setPendingNoteId] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  const sessionRef = useRef<PdfSession<PDFDocumentProxy> | null>(null);
  const recordRef = useRef<{ record: ReadingRecordV1; sha256: string } | null>(null);
  const annotationsRef = useRef<readonly ReadingAnnotationV1[]>(state.annotations);
  const pageRef = useRef(state.page);
  const numPagesRef = useRef(state.numPages);
  const dirtyRef = useRef(state.dirty);
  annotationsRef.current = state.annotations;
  pageRef.current = state.page;
  numPagesRef.current = state.numPages;
  dirtyRef.current = state.dirty;

  const saveTimerRef = useRef<number | null>(null);
  const saveNowRef = useRef<() => Promise<void>>(async () => {});
  const savingRef = useRef(false);
  const queuedRef = useRef(false);
  const lastSavedPageRef = useRef(1);
  /** 导出后 recordRef 会更新但不派生渲染；递增一次让导出 hook 读到新 lastExport。 */
  const [, bumpExportVersion] = useState(0);

  const visibleAnnotations = useMemo(
    () => state.annotations.filter((annotation) => annotation.deletedAt === undefined),
    [state.annotations],
  );

  const exportFlow = useReadingExport({
    hash,
    record: recordRef.current?.record ?? null,
    annotations: state.annotations,
    onPersisted: (next, sha256) => {
      recordRef.current = { record: next, sha256 };
      dispatch({ type: 'ANNOTATIONS_REMOTE', annotations: next.annotations });
      bumpExportVersion((value) => value + 1);
    },
  });

  async function saveNow(): Promise<void> {
    const base = recordRef.current;
    if (base === null || hash === null) return;
    if (savingRef.current) {
      queuedRef.current = true;
      return;
    }
    const page = pageRef.current;
    const numPages = numPagesRef.current;
    const now = new Date().toISOString();
    const next: ReadingRecordV1 = {
      ...base.record,
      annotations: [...annotationsRef.current],
      ...(numPages > 0
        ? { progress: { page, percent: Math.min(1, page / numPages), updatedAt: now } }
        : {}),
    };
    if (new TextEncoder().encode(JSON.stringify(next)).length > MAX_RECORD_BYTES) {
      dispatch({ type: 'SAVE_ERR', message: '标注数据已达 4 MiB 上限，本次更改未保存' });
      return;
    }
    savingRef.current = true;
    dispatch({ type: 'SAVE_START' });
    try {
      const result = await readingApi.write(hash, next, base.sha256);
      recordRef.current = { record: next, sha256: result.sha256 };
      lastSavedPageRef.current = page;
      dispatch({ type: 'SAVE_OK' });
    } catch (error) {
      const err = error as { code?: string; message?: string };
      if (err.code === 'E_CONFLICT') {
        try {
          const latest = await readingApi.read(hash);
          const localAnnotations = annotationsRef.current;
          const conflict = sameIdConflicts(localAnnotations, latest.record.annotations);
          const merged = mergeAnnotations(localAnnotations, latest.record.annotations);
          const retry: ReadingRecordV1 = {
            ...latest.record,
            annotations: merged,
            ...(numPagesRef.current > 0
              ? {
                  progress: {
                    page: pageRef.current,
                    percent: Math.min(1, pageRef.current / numPagesRef.current),
                    updatedAt: now,
                  },
                }
              : {}),
          };
          if (new TextEncoder().encode(JSON.stringify(retry)).length > MAX_RECORD_BYTES) {
            dispatch({ type: 'SAVE_ERR', message: '标注数据已达 4 MiB 上限，本次更改未保存' });
            return;
          }
          const result = await readingApi.write(hash, retry, latest.sha256);
          recordRef.current = { record: retry, sha256: result.sha256 };
          lastSavedPageRef.current = pageRef.current;
          dispatch({ type: 'ANNOTATIONS_REMOTE', annotations: merged });
          dispatch({ type: 'SAVE_OK' });
          if (conflict) setWarning('另一窗口修改了同一条标注，已保留较新版本');
          return;
        } catch (retryError) {
          dispatch({ type: 'SAVE_ERR', message: saveErrorMessage(retryError as { code?: string }) });
          return;
        }
      }
      dispatch({ type: 'SAVE_ERR', message: saveErrorMessage(err) });
    } finally {
      savingRef.current = false;
      if (queuedRef.current) {
        queuedRef.current = false;
        void saveNowRef.current();
      }
    }
  }
  saveNowRef.current = saveNow;

  const scheduleSave = useCallback((): void => {
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void saveNowRef.current();
    }, SAVE_DEBOUNCE_MS);
  }, []);

  // 加载阅读记录 + PDF；hash 非法时直接错误态。
  useEffect(() => {
    if (hash === null) {
      dispatch({ type: 'LOAD_ERR', code: 'E_INVALID_ARG', message: '无效的阅读器窗口' });
      return;
    }
    let live = true;
    dispatch({ type: 'LOAD_START' });
    setPdf(null);

    void (async () => {
      try {
        const dto = await readingApi.read(hash);
        if (!live) return;
        recordRef.current = { record: dto.record, sha256: dto.sha256 };
        lastSavedPageRef.current = dto.record.progress?.page ?? 1;

        const session = createPdfSession({ load: loadPdfDocument });
        sessionRef.current = session;
        const document = await session.open(mediaUrlForPath(dto.record.media.path));
        if (!live) {
          await session.close();
          return;
        }
        const firstPage = await document.getPage(1);
        const viewport = firstPage.getViewport({ scale: 1 });
        setBaseSize({ width: viewport.width, height: viewport.height });
        setPdf(document);
        dispatch({ type: 'LOAD_OK', numPages: document.numPages, annotations: dto.record.annotations });
        const savedPage = dto.record.progress?.page;
        if (savedPage !== undefined && savedPage > 1) dispatch({ type: 'SET_PAGE', page: savedPage });
        setWindowTitle(
          record.id,
          dto.record.media.title.trim() !== ''
            ? dto.record.media.title
            : mediaFileName(dto.record.media.path),
        );
      } catch (error) {
        if (!live) return;
        dispatch({
          type: 'LOAD_ERR',
          code: (error as { code?: string }).code ?? 'E_READER',
          message: loadErrorMessage(error as { code?: string; message?: string }),
        });
      }
    })();

    return () => {
      live = false;
      const session = sessionRef.current;
      sessionRef.current = null;
      if (session !== null) void session.close();
      clearWindowTitle(record.id);
    };
  }, [hash, record.id, reloadToken]);

  // 页码变化（滚动或工具条）后防抖保存进度；恢复的初始页不算变化。
  useEffect(() => {
    if (state.status !== 'ready') return;
    if (state.page === lastSavedPageRef.current) return;
    scheduleSave();
  }, [state.page, state.status, scheduleSave]);

  useReadingWindowFlush({
    windowId: record.id,
    timerRef: saveTimerRef,
    savingRef,
    queuedRef,
    saveNowRef,
    shouldSaveOnUnmount: () => dirtyRef.current,
  });

  useEffect(() => {
    if (warning === null) return;
    const timer = window.setTimeout(() => setWarning(null), 3200);
    return () => window.clearTimeout(timer);
  }, [warning]);

  const handlePageChange = useCallback((page: number): void => {
    dispatch({ type: 'SET_PAGE', page });
  }, []);

  const handleFitScale = useCallback((fitScale: number): void => {
    dispatch({ type: 'SET_FIT_SCALE', fitScale });
  }, []);

  const handleSelect = useCallback(
    (page: number, rects: PdfSelection['rects'], quote: string): void => {
      dispatch({ type: 'SET_SELECTION', selection: { page, rects, quote } });
      setWarning(null);
    },
    [],
  );

  const handlePickColor = useCallback(
    (color: ReadingAnnotationColor): void => {
      const selection = state.selection;
      if (selection === null) return;
      const now = new Date().toISOString();
      dispatch({
        type: 'ADD_ANNOTATION',
        annotation: {
          id: newAnnotationId(),
          kind: 'highlight',
          color,
          quote: selection.quote,
          createdAt: now,
          updatedAt: now,
          anchor: {
            type: 'pdf',
            page: selection.page,
            rects: selection.rects.map(({ x, y, w, h }) => ({ x, y, w, h })),
          },
        },
      });
      window.getSelection()?.removeAllRanges();
      setWarning(null);
      scheduleSave();
    },
    [scheduleSave, state.selection],
  );

  const handleNoteOfSelection = useCallback((): void => {
    handlePickColor('yellow');
    if (!state.sidebarOpen) dispatch({ type: 'TOGGLE_SIDEBAR' });
  }, [handlePickColor, state.sidebarOpen]);

  const handleAddPageNote = useCallback((): void => {
    const now = new Date().toISOString();
    const id = newAnnotationId();
    dispatch({
      type: 'ADD_ANNOTATION',
      annotation: {
        id,
        kind: 'note',
        createdAt: now,
        updatedAt: now,
        anchor: { type: 'pdf', page: state.page, rects: [] },
      },
    });
    if (!state.sidebarOpen) dispatch({ type: 'TOGGLE_SIDEBAR' });
    setPendingNoteId(id);
    scheduleSave();
  }, [scheduleSave, state.page, state.sidebarOpen]);

  const handleUpdateNote = useCallback(
    (id: string, note: string): void => {
      dispatch({ type: 'UPDATE_NOTE', id, note, updatedAt: new Date().toISOString() });
      scheduleSave();
    },
    [scheduleSave],
  );

  const handleDeleteAnnotation = useCallback(
    (id: string): void => {
      dispatch({ type: 'DELETE_ANNOTATION', id, deletedAt: new Date().toISOString() });
      scheduleSave();
    },
    [scheduleSave],
  );

  const handleJump = useCallback((page: number): void => {
    dispatch({ type: 'SET_PAGE', page });
    setJumpToken((token) => token + 1);
  }, []);

  if (state.status === 'loading') {
    return <p className={styles.centerNotice}>正在打开 PDF…</p>;
  }

  if (state.status === 'error' || pdf === null) {
    return (
      <div className={styles.centerNotice}>
        <p>{state.error?.message ?? '阅读器未就绪'}</p>
        <button
          type="button"
          className={styles.textButton}
          onClick={() => setReloadToken((token) => token + 1)}
        >
          重试
        </button>
      </div>
    );
  }

  return (
    <section className={styles.reader} aria-label="PDF 阅读器">
      <ReaderToolbar
        page={state.page}
        numPages={state.numPages}
        fitWidth={state.fitWidth}
        effectiveScale={state.scale}
        saving={state.saving}
        dirty={state.dirty}
        saveError={state.saveError}
        onPrevPage={() => handleJump(state.page - 1)}
        onNextPage={() => handleJump(state.page + 1)}
        onPageSubmit={handleJump}
        onZoomIn={() => dispatch({ type: 'ZOOM_IN' })}
        onZoomOut={() => dispatch({ type: 'ZOOM_OUT' })}
        onToggleFitWidth={() => dispatch({ type: 'FIT_WIDTH', fit: !state.fitWidth })}
        onToggleSidebar={() => dispatch({ type: 'TOGGLE_SIDEBAR' })}
        onAddPageNote={handleAddPageNote}
        exportCount={exportFlow.annotationCount}
        exporting={exportFlow.exporting}
        onExport={exportFlow.run}
      />

      <div className={styles.body}>
        <PdfViewport
          pdf={pdf}
          baseWidth={baseSize.width}
          baseHeight={baseSize.height}
          scale={state.scale}
          fitWidth={state.fitWidth}
          page={state.page}
          jumpToken={jumpToken}
          annotations={visibleAnnotations}
          onPageChange={handlePageChange}
          onSelect={handleSelect}
          onWarning={setWarning}
          onFitScale={handleFitScale}
        />
        {state.sidebarOpen ? (
          <AnnotationSidebar
            annotations={visibleAnnotations}
            currentPage={state.page}
            pendingNoteId={pendingNoteId}
            onJump={handleJump}
            onUpdateNote={handleUpdateNote}
            onDelete={handleDeleteAnnotation}
            onClose={() => dispatch({ type: 'TOGGLE_SIDEBAR' })}
          />
        ) : null}
      </div>

      {state.selection !== null ? (
        <SelectionToolbar
          selection={state.selection}
          onPick={handlePickColor}
          onNote={handleNoteOfSelection}
          onCancel={() => dispatch({ type: 'CLEAR_SELECTION' })}
        />
      ) : null}

      {state.saveError !== null ? (
        <p className={styles.banner} role="alert">
          {state.saveError}
        </p>
      ) : null}
      {warning !== null ? (
        <p className={styles.banner} role="status">
          {warning}
        </p>
      ) : null}
      {exportFlow.notice !== null ? (
        <p
          className={styles.banner}
          role={exportFlow.notice.tone === 'error' ? 'alert' : 'status'}
          onClick={exportFlow.dismissNotice}
        >
          {exportFlow.notice.text}
        </p>
      ) : null}
      {exportFlow.conflictDocPath !== null ? (
        <ExportConflictDialog
          docPath={exportFlow.conflictDocPath}
          busy={exportFlow.exporting}
          onChoose={exportFlow.choose}
        />
      ) : null}
    </section>
  );
}