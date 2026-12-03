/**
 * EPUB 阅读视图（app 层）：会话生命周期 + 进度/标注保存 + 首次打开回填。
 *
 * 渲染编排在 features/reading/epub-session.ts；本组件负责挂载点、resize 转发、
 * 选区 → CFI 高亮骨架与 `progress.cfi` / 标注持久化。跨章选择在骨架阶段拒绝：
 * `normalizeEpubCfi` 返回 null 时只提示、不落标注。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ReadingAnnotationColor, ReadingAnnotationV1, ReadingRecordV1 } from '../../../types/ipc.ts';
import { readingApi } from '../../../data/app-api.ts';
import { mediaUrlForPath } from '../../../core/media-url.ts';
import {
  compareEpubCfi,
  normalizeEpubCfi,
  parseEpubCfi,
} from '../../../core/reading/epub-anchor.ts';
import { mergeAnnotations } from '../../../features/reading/annotation-merge.ts';
import {
  createEpubSession,
  type EpubHighlight,
  type EpubPosition,
  type EpubSelection,
  type EpubSession,
} from '../../../features/reading/epub-session.ts';
import type { EpubTocEntry } from '../../../features/reading/epub-toc.ts';
import {
  EPUB_FONT_SIZES,
  readEpubFontSize,
  stepEpubFontSize,
  writeEpubFontSize,
} from '../../../features/reading/epub-font-size.ts';
import { backfillEpubTitle } from '../../../features/reading/epub-title-backfill.ts';
import {
  readResolvedTheme,
  type ResolvedTheme,
} from '../../../features/settings/appearance.ts';
import { SelectionToolbar } from './SelectionToolbar.tsx';
import { useAnnotationSidebarWidth } from './use-annotation-sidebar-width.ts';
import { useReadingExport } from './use-reading-export.ts';
import { useReadingWindowFlush } from './use-reading-window-flush.ts';
import { ExportConflictDialog } from './ExportConflictDialog.tsx';
import styles from './reader.module.css';

/**
 * 正文样式资产：light/dark 各一份，由应用解析后的主题选择（不读 iframe 自己的 OS 偏好）。
 * `?no-inline` 防止小文件内联成 data: URI（生产 CSP 只允许 `'self'` 样式）。
 */
const EPUB_CONTENT_CSS: Record<ResolvedTheme, string> = {
  light: new URL('./epub-content-light.css?no-inline', import.meta.url).href,
  dark: new URL('./epub-content-dark.css?no-inline', import.meta.url).href,
};

/**
 * 高亮 SVG 填充：iframe 跨 browsing context 读不到宿主 token，故显式列出，
 * 数值与 `tokens.css` 的 `--ember-reading-*` 浅色档一致（深色档 alpha 略低，骨架阶段统一用一档）。
 */
const HIGHLIGHT_STYLES: Record<ReadingAnnotationColor, Record<string, string>> = {
  yellow: { fill: 'rgba(250, 204, 21, 0.38)', 'fill-opacity': '1', 'mix-blend-mode': 'normal' },
  green: { fill: 'rgba(74, 222, 128, 0.34)', 'fill-opacity': '1', 'mix-blend-mode': 'normal' },
  blue: { fill: 'rgba(96, 165, 250, 0.34)', 'fill-opacity': '1', 'mix-blend-mode': 'normal' },
  pink: { fill: 'rgba(244, 114, 182, 0.32)', 'fill-opacity': '1', 'mix-blend-mode': 'normal' },
};

/** 与 PDF 阅读器一致的保存防抖。 */
const SAVE_DEBOUNCE_MS = 600;

export interface EpubReaderViewProps {
  readonly record: ReadingRecordV1;
  readonly sha256: string;
  /** 阅读器浮窗 id；用于关窗 flush 注册。 */
  readonly windowId: string;
}

function loadErrorMessage(error: unknown): string {
  const code = (error as { code?: string }).code;
  if (code === 'E_NOT_FOUND') return '找不到这本书的阅读记录，请重新导入';
  if (code === 'E_READONLY') return '知识库为只读，进度不会保存';
  return '无法打开这本 EPUB（文件可能损坏或格式不受支持）';
}

function newAnnotationId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** 将已存标注转换为引擎可直接注入的高亮列表（跳过非 epub/非法 CFI）。 */
function highlightsOf(annotations: readonly ReadingAnnotationV1[]): EpubHighlight[] {
  const highlights: EpubHighlight[] = [];
  for (const annotation of annotations) {
    if (annotation.anchor.type !== 'epub' || annotation.deletedAt !== undefined) continue;
    const cfiRange = normalizeEpubCfi(annotation.anchor.cfiRange);
    if (cfiRange === null) continue;
    highlights.push({
      cfiRange,
      annotationId: annotation.id,
      styles: HIGHLIGHT_STYLES[annotation.color ?? 'yellow'],
    });
  }
  return highlights;
}

function dotClass(color: ReadingAnnotationV1['color']): string {
  switch (color) {
    case 'green':
      return styles.swatchGreen ?? '';
    case 'blue':
      return styles.swatchBlue ?? '';
    case 'pink':
      return styles.swatchPink ?? '';
    default:
      return styles.swatchYellow ?? '';
  }
}

interface EpubAnnotationGroup {
  readonly key: string;
  readonly label: string;
  readonly spineIndex: number;
  readonly annotations: ReadingAnnotationV1[];
}

/** 侧栏按章节分组；组内按创建时间升序（同一时间再按阅读位置）。 */
function groupEpubAnnotations(
  annotations: readonly ReadingAnnotationV1[],
  toc: readonly EpubTocEntry[],
): EpubAnnotationGroup[] {
  const groups = new Map<
    string,
    { spineIndex: number; items: { annotation: ReadingAnnotationV1; cfi: string }[] }
  >();
  for (const annotation of annotations) {
    if (annotation.anchor.type !== 'epub') continue;
    const cfi = annotation.anchor.cfiRange;
    const parsed = parseEpubCfi(cfi);
    const key = annotation.anchor.chapterHref || parsed?.chapter || 'unknown';
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, { spineIndex: parsed?.spineIndex ?? -1, items: [{ annotation, cfi }] });
    } else {
      group.items.push({ annotation, cfi });
    }
  }

  const result: EpubAnnotationGroup[] = [];
  for (const [key, group] of groups) {
    group.items.sort((a, b) => {
      const byTime = a.annotation.createdAt.localeCompare(b.annotation.createdAt);
      return byTime !== 0 ? byTime : compareEpubCfi(a.cfi, b.cfi);
    });
    const tocEntry =
      toc.find((entry) => entry.spineIndex === group.spineIndex && entry.depth === 0) ??
      toc.find((entry) => entry.spineIndex === group.spineIndex);
    result.push({
      key,
      label: tocEntry?.label ?? (group.spineIndex >= 0 ? `第 ${group.spineIndex + 1} 章` : '未分章'),
      spineIndex: group.spineIndex,
      annotations: group.items.map((item) => item.annotation),
    });
  }
  result.sort(
    (a, b) => a.spineIndex - b.spineIndex || a.label.localeCompare(b.label, 'zh-CN'),
  );
  return result;
}

export function EpubReaderView({ record, sha256, windowId }: EpubReaderViewProps) {
  const hash = record.media.hash;
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sessionRef = useRef<EpubSession | null>(null);
  const recordRef = useRef(record);
  const shaRef = useRef(sha256);
  const annotationsRef = useRef<ReadingAnnotationV1[]>(
    record.annotations.filter((annotation) => annotation.anchor.type === 'epub'),
  );
  /** 最近一次成功写入的标注（含墓碑）；保存失败时回滚到它。 */
  const persistedAnnotationsRef = useRef<ReadingAnnotationV1[]>(annotationsRef.current);
  const [annotations, setAnnotations] = useState<ReadingAnnotationV1[]>(annotationsRef.current);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [selected, setSelected] = useState<EpubSelection | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const annotationSidebar = useAnnotationSidebarWidth();
  const [tocOpen, setTocOpen] = useState(false);
  const [toc, setToc] = useState<readonly EpubTocEntry[]>([]);
  const [currentSpineIndex, setCurrentSpineIndex] = useState(-1);
  const [fontSize, setFontSizeState] = useState<number>(() => readEpubFontSize());
  const [noteEditingId, setNoteEditingId] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  /** 最近一次标注变更的类型；保存失败时用于给出操作对应的文案。 */
  const lastAnnotationActionRef = useRef<'create' | 'note' | 'delete' | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const pendingCfiRef = useRef<string | null>(null);
  const queuedCfiRef = useRef<string | null>(null);
  const savingRef = useRef(false);
  const queuedRef = useRef(false);
  const dirtyRef = useRef(false);
  const saveNowRef = useRef<() => Promise<void>>(() => Promise.resolve());
  const backfillTriedRef = useRef(false);
  const refreshHighlightsTimerRef = useRef<number | null>(null);
  /** 应用解析后的实际主题；订阅 data-theme 与系统偏好变化，热切换 iframe 样式。 */
  const themeRef = useRef<ResolvedTheme>(readResolvedTheme());
  /** 字号 ref：会话创建时读取当前值，避免把字号放进 effect 依赖导致重建 rendition。 */
  const fontSizeRef = useRef<number>(fontSize);

  // 只在 props 真正变化时同步基线；若每次渲染都覆盖，保存拿到的是初始文件 sha，
  // 下一次写入会 E_CONFLICT，冲突合并按 id 取并集会把刚删除的标注重新合并回来。
  useEffect(() => {
    recordRef.current = record;
    shaRef.current = sha256;
  }, [record, sha256]);

  const exportFlow = useReadingExport({
    hash,
    record: recordRef.current,
    annotations,
    onPersisted: (next, nextSha) => {
      recordRef.current = next;
      shaRef.current = nextSha;
      persistedAnnotationsRef.current = next.annotations;
      dirtyRef.current = false;
      setAnnotations(next.annotations);
      setSaveError(null);
      sessionRef.current?.refreshHighlights(highlightsOf(next.annotations));
    },
  });

  function saveNow(): Promise<void> {
    const cfi = pendingCfiRef.current;
    if (cfi === null && !dirtyRef.current) return Promise.resolve();
    pendingCfiRef.current = null;
    if (savingRef.current) {
      queuedRef.current = true;
      if (cfi !== null) queuedCfiRef.current = cfi;
      return Promise.resolve();
    }
    savingRef.current = true;
    const annotationsChanged = dirtyRef.current;
    const base = recordRef.current;
    const now = new Date().toISOString();
    const next: ReadingRecordV1 = {
      ...base,
      annotations: [...annotationsRef.current],
      ...(cfi !== null
        ? { progress: { ...base.progress, cfi, updatedAt: now } }
        : {}),
    };
    const markSaved = (): void => {
      dirtyRef.current = false;
      setSaveError(null);
    };
    // 写入失败时（只读/磁盘满/重试仍冲突）把标注恢复为上次落盘内容，
    // 避免「界面已删、重开又出现」的不一致。
    const restoreAnnotations = (): void => {
      if (!annotationsChanged) return;
      annotationsRef.current = persistedAnnotationsRef.current;
      dirtyRef.current = false;
      setAnnotations(persistedAnnotationsRef.current);
      sessionRef.current?.refreshHighlights(highlightsOf(persistedAnnotationsRef.current));
    };
    // 删除失败时用户期望「原标注还在」，与新建/改备注的「恢复上次内容」分开措辞。
    const annotationFailure = (readonlyHint: boolean, retried: boolean): string => {
      if (lastAnnotationActionRef.current === 'delete') {
        if (readonlyHint) return '知识库为只读，删除未保存，已保留原标注';
        return retried ? '删除失败（已重试一次），已保留原标注' : '删除失败，已保留原标注';
      }
      if (readonlyHint) return '知识库为只读，本次标注修改未保存，已恢复上次内容';
      return retried ? '标注保存失败（已重试一次），已恢复上次内容' : '标注保存失败，已恢复上次内容';
    };
    return readingApi
      .write(hash, next, shaRef.current)
      .then((result) => {
        shaRef.current = result.sha256;
        recordRef.current = next;
        persistedAnnotationsRef.current = next.annotations;
        markSaved();
      })
      .catch(async (error: unknown) => {
        const code = (error as { code?: string }).code;
        if (code !== 'E_CONFLICT') {
          restoreAnnotations();
          setSaveError(
            annotationsChanged
              ? annotationFailure(code === 'E_READONLY', false)
              : code === 'E_READONLY'
                ? '知识库为只读，进度不会保存'
                : '阅读进度保存失败',
          );
          return;
        }
        try {
          const latest = await readingApi.read(hash);
          const merged = mergeAnnotations(annotationsRef.current, latest.record.annotations);
          const retry: ReadingRecordV1 = {
            ...latest.record,
            annotations: merged,
            ...(cfi !== null
              ? { progress: { ...latest.record.progress, cfi, updatedAt: now } }
              : {}),
          };
          const result = await readingApi.write(hash, retry, latest.sha256);
          shaRef.current = result.sha256;
          recordRef.current = retry;
          annotationsRef.current = merged;
          persistedAnnotationsRef.current = merged;
          setAnnotations(merged);
          markSaved();
        } catch {
          restoreAnnotations();
          setSaveError(
            annotationsChanged
              ? annotationFailure(false, true)
              : '阅读进度保存失败（已重试一次）',
          );
        }
      })
      .finally(() => {
        savingRef.current = false;
        if (!queuedRef.current) return;
        queuedRef.current = false;
        const queued = queuedCfiRef.current;
        queuedCfiRef.current = null;
        if (queued !== null) pendingCfiRef.current = queued;
        void saveNowRef.current();
      });
  }
  saveNowRef.current = saveNow;

  const scheduleSave = useCallback((): void => {
    if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void saveNowRef.current();
    }, SAVE_DEBOUNCE_MS);
  }, []);

  const handleRelocated = useCallback(
    (position: EpubPosition): void => {
      pendingCfiRef.current = position.cfi;
      setCurrentSpineIndex(position.spineIndex);
      scheduleSave();
    },
    [scheduleSave],
  );

  const handleSelected = useCallback((selection: EpubSelection): void => {
    const cfi = normalizeEpubCfi(selection.cfiRange);
    if (cfi === null) {
      setWarning('跨章节选择暂不支持，请分章高亮');
      return;
    }
    setSelected({ ...selection, cfiRange: cfi });
    setWarning(null);
  }, []);

  const mutateAnnotations = useCallback(
    (next: ReadingAnnotationV1[]): void => {
      annotationsRef.current = next;
      setAnnotations(next);
      dirtyRef.current = true;
      scheduleSave();
    },
    [scheduleSave],
  );

  const applyAnnotations = useCallback((session: EpubSession): void => {
    session.refreshHighlights(highlightsOf(annotationsRef.current));
  }, []);

  /** 重排（resize / 字号）后按当前标注重建高亮；旧 mark 的 rect 不会自行校正。 */
  const scheduleHighlightRefresh = useCallback((): void => {
    if (refreshHighlightsTimerRef.current !== null) {
      window.clearTimeout(refreshHighlightsTimerRef.current);
    }
    refreshHighlightsTimerRef.current = window.setTimeout(() => {
      refreshHighlightsTimerRef.current = null;
      sessionRef.current?.refreshHighlights(highlightsOf(annotationsRef.current));
    }, 300);
  }, []);

  const createHighlight = useCallback(
    (color: ReadingAnnotationColor): string | null => {
      if (selected === null) return null;
      const clearSelection = (): void => {
        sessionRef.current?.rendition
          .getContents()
          .forEach((contents) => contents.window.getSelection()?.removeAllRanges());
        setSelected(null);
        setWarning(null);
      };
      // 同一 CFI 只保留一条标注：重复选择同一段文字时复用已有条目，
      // 避免重叠高亮与侧栏重复项。
      const existing = annotationsRef.current.find(
        (annotation) =>
          annotation.deletedAt === undefined &&
          annotation.anchor.type === 'epub' &&
          annotation.anchor.cfiRange === selected.cfiRange,
      );
      if (existing !== undefined) {
        clearSelection();
        return existing.id;
      }
      const now = new Date().toISOString();
      const id = newAnnotationId();
      const annotation: ReadingAnnotationV1 = {
        id,
        kind: 'highlight',
        color,
        quote: selected.quote,
        createdAt: now,
        updatedAt: now,
        anchor: { type: 'epub', cfiRange: selected.cfiRange, chapterHref: selected.chapterHref },
      };
      lastAnnotationActionRef.current = 'create';
      mutateAnnotations([...annotationsRef.current, annotation]);
      sessionRef.current?.addHighlight(selected.cfiRange, id, HIGHLIGHT_STYLES[color]);
      clearSelection();
      return id;
    },
    [selected, mutateAnnotations],
  );

  const handlePickColor = useCallback(
    (color: ReadingAnnotationColor): void => {
      createHighlight(color);
    },
    [createHighlight],
  );

  const handleNoteOfSelection = useCallback((): void => {
    const id = createHighlight('yellow');
    if (id === null) return;
    setSidebarOpen(true);
    setNoteEditingId(id);
  }, [createHighlight]);

  const handleUpdateNote = useCallback(
    (id: string, note: string): void => {
      const now = new Date().toISOString();
      lastAnnotationActionRef.current = 'note';
      mutateAnnotations(
        annotationsRef.current.map((annotation) =>
          annotation.id === id ? { ...annotation, note, updatedAt: now } : annotation,
        ),
      );
    },
    [mutateAnnotations],
  );

  const handleDeleteAnnotation = useCallback(
    (id: string): void => {
      const target = annotationsRef.current.find((annotation) => annotation.id === id);
      if (target === undefined) return;
      // 删除写墓碑而不是移除：并集合并时用 updatedAt 让删除赢过旧副本。
      const now = new Date().toISOString();
      lastAnnotationActionRef.current = 'delete';
      mutateAnnotations(
        annotationsRef.current.map((annotation) =>
          annotation.id === id
            ? { ...annotation, deletedAt: now, updatedAt: now }
            : annotation,
        ),
      );
      if (noteEditingId === id) setNoteEditingId(null);
      if (target.anchor.type === 'epub') {
        sessionRef.current?.removeHighlight(target.anchor.cfiRange);
      }
    },
    [mutateAnnotations, noteEditingId],
  );

  const handleJump = useCallback((cfiRange: string): void => {
    void sessionRef.current?.display(cfiRange);
  }, []);

  const handleTocJump = useCallback((href: string): void => {
    void sessionRef.current?.display(href).catch(() => undefined);
  }, []);

  const changeFontSize = useCallback(
    (direction: -1 | 1): void => {
      const next = stepEpubFontSize(fontSizeRef.current, direction);
      if (next === fontSizeRef.current) return;
      fontSizeRef.current = next;
      setFontSizeState(next);
      writeEpubFontSize(next);
      sessionRef.current?.setFontSize(next);
      // 字号变化会重新分页；复用 resize 的 300ms 视觉重锚路径，不重建 rendition。
      scheduleHighlightRefresh();
    },
    [scheduleHighlightRefresh],
  );

  // 首次打开异步回填 OPF 书名/作者；每挂载一次最多一次，失败静默（媒体库会再试）。
  useEffect(() => {
    if (backfillTriedRef.current) return;
    backfillTriedRef.current = true;
    void backfillEpubTitle(hash).catch(() => undefined);
  }, [hash]);

  // 主题解析源：应用 data-theme（手动覆盖）+ 系统深浅（system 模式），不依赖 iframe 内偏好。
  useEffect(() => {
    const apply = (): void => {
      const theme = readResolvedTheme();
      themeRef.current = theme;
      sessionRef.current?.setTheme(EPUB_CONTENT_CSS[theme]);
    };
    apply();
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onMediaChange = (): void => apply();
    media.addEventListener('change', onMediaChange);
    const observer = new MutationObserver(apply);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => {
      media.removeEventListener('change', onMediaChange);
      observer.disconnect();
    };
  }, []);

  // 创建会话：媒体地址经 media://，样式用同源自托管 CSS 资产。
  useEffect(() => {
    const mount = mountRef.current;
    if (mount === null) return;
    let live = true;
    let session: EpubSession | null = null;
    setStatus('loading');
    setError(null);
    setToc([]);
    setCurrentSpineIndex(-1);

    void (async () => {
      try {
        const width = Math.max(1, mount.clientWidth);
        const height = Math.max(1, mount.clientHeight);
        session = await createEpubSession(mediaUrlForPath(record.media.path), {
          mount,
          cssUrl: EPUB_CONTENT_CSS[themeRef.current],
          width,
          height,
          onRelocated: handleRelocated,
          onSelected: handleSelected,
        });
        if (!live) {
          session.destroy();
          return;
        }
        sessionRef.current = session;
        // 创建期间主题可能已切换，补齐一次。
        session.setTheme(EPUB_CONTENT_CSS[themeRef.current]);
        session.setFontSize(fontSizeRef.current);
        await session.display(record.progress?.cfi);
        applyAnnotations(session);
        if (live) {
          setToc(session.getToc());
          setStatus('ready');
        }
      } catch (openError) {
        if (!live) return;
        setStatus('error');
        setError(loadErrorMessage(openError));
      }
    })();

    return () => {
      live = false;
      session?.destroy();
      sessionRef.current = null;
    };
  }, [record.media.path, record.progress?.cfi, handleRelocated, handleSelected, applyAnnotations, reloadToken]);

  // 窗口尺寸变化 → rendition.resize；忽略未就绪的 0 尺寸。
  useEffect(() => {
    const mount = mountRef.current;
    if (mount === null) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      const session = sessionRef.current;
      if (entry === undefined || session === null) return;
      const { width, height } = entry.contentRect;
      if (width <= 0 || height <= 0) return;
      session.resize(width, height);
      // 重排后旧 mark 的 Range 指向已卸载章节，rect 不会自行校正（P3 实测高亮上移）；
      // 等重排稳定后按当前标注重建一次高亮。
      scheduleHighlightRefresh();
    });
    observer.observe(mount);
    return () => {
      observer.disconnect();
      if (refreshHighlightsTimerRef.current !== null) {
        window.clearTimeout(refreshHighlightsTimerRef.current);
        refreshHighlightsTimerRef.current = null;
      }
    };
  }, [scheduleHighlightRefresh]);

  useReadingWindowFlush({
    windowId,
    timerRef: saveTimerRef,
    savingRef,
    queuedRef,
    saveNowRef,
    shouldSaveOnUnmount: () => pendingCfiRef.current !== null || dirtyRef.current,
  });

  // 墓碑仍留在记录里参与合并，渲染与计数只看未删除的条目。
  const visibleAnnotations = useMemo(
    () => annotations.filter((annotation) => annotation.deletedAt === undefined),
    [annotations],
  );

  const sortedAnnotations = visibleAnnotations
    .flatMap((annotation) =>
      annotation.anchor.type === 'epub'
        ? [{ annotation, cfiRange: annotation.anchor.cfiRange }]
        : [],
    )
    .sort((a, b) => compareEpubCfi(a.cfiRange, b.cfiRange))
    .map((entry) => entry.annotation);

  // 当前章：spine 位置一致的第一个目录条目（同章节的子标题不再重复高亮）。
  const currentTocId =
    currentSpineIndex >= 0
      ? (toc.find((entry) => entry.spineIndex === currentSpineIndex)?.id ?? null)
      : null;

  // 章级导航：同一 spine 的多个目录条目（子标题）只保留首个，避免上一章/下一章原地跳。
  const chapters = useMemo(() => {
    const seen = new Set<number>();
    const list: EpubTocEntry[] = [];
    for (const entry of toc) {
      if (entry.spineIndex < 0 || seen.has(entry.spineIndex)) continue;
      seen.add(entry.spineIndex);
      list.push(entry);
    }
    return list.sort((a, b) => a.spineIndex - b.spineIndex);
  }, [toc]);

  let prevChapter: EpubTocEntry | undefined;
  let nextChapter: EpubTocEntry | undefined;
  if (currentSpineIndex >= 0) {
    for (const chapter of chapters) {
      if (chapter.spineIndex < currentSpineIndex) prevChapter = chapter;
      else if (chapter.spineIndex > currentSpineIndex) {
        nextChapter = chapter;
        break;
      }
    }
  }

  const annotationGroups = groupEpubAnnotations(visibleAnnotations, toc);

  return (
    <section className={styles.reader} aria-label="EPUB 阅读器">
      <div className={styles.toolbar}>
        <div className={styles.toolbarGroup}>
          {chapters.length > 0 ? (
            <>
              <button
                type="button"
                className={styles.toolButton}
                aria-label="上一章"
                disabled={prevChapter === undefined}
                onClick={() => {
                  if (prevChapter !== undefined) handleTocJump(prevChapter.href);
                }}
              >
                ‹
              </button>
              <button
                type="button"
                className={styles.toolButton}
                aria-label="下一章"
                disabled={nextChapter === undefined}
                onClick={() => {
                  if (nextChapter !== undefined) handleTocJump(nextChapter.href);
                }}
              >
                ›
              </button>
            </>
          ) : null}
          <span className={styles.fontSizeGroup} role="group" aria-label="字号">
            <button
              type="button"
              className={styles.fontSizeButton}
              aria-label="减小字号"
              disabled={fontSize === EPUB_FONT_SIZES[0]}
              onClick={() => changeFontSize(-1)}
            >
              A−
            </button>
            <span className={styles.fontSizeValue} aria-live="polite">
              {fontSize}
            </span>
            <button
              type="button"
              className={styles.fontSizeButton}
              aria-label="增大字号"
              disabled={fontSize === EPUB_FONT_SIZES[EPUB_FONT_SIZES.length - 1]}
              onClick={() => changeFontSize(1)}
            >
              A+
            </button>
          </span>
          {toc.length > 0 ? (
            <button
              type="button"
              className={styles.textButton}
              aria-pressed={tocOpen}
              onClick={() => setTocOpen((open) => !open)}
            >
              目录
            </button>
          ) : null}
          <button
            type="button"
            className={styles.textButton}
            disabled={exportFlow.annotationCount === 0 || exportFlow.exporting}
            title={
              exportFlow.annotationCount === 0 ? '先添加标注再导入知识库' : '把标注导出为笔记'
            }
            onClick={exportFlow.run}
          >
            {exportFlow.exporting ? '导入中…' : '导入知识库'}
          </button>
          <button
            type="button"
            className={styles.textButton}
            aria-pressed={sidebarOpen}
            onClick={() => setSidebarOpen((open) => !open)}
          >
            标注（{sortedAnnotations.length}）
          </button>
        </div>
      </div>

      <div className={styles.body}>
        {tocOpen && toc.length > 0 ? (
          <aside className={styles.tocSidebar} aria-label="目录">
            <div className={styles.sidebarHead}>
              <strong>目录</strong>
              <span className={styles.sidebarCount}>{toc.length}</span>
              <button
                type="button"
                className={styles.textButton}
                aria-label="关闭目录"
                onClick={() => setTocOpen(false)}
              >
                关闭
              </button>
            </div>
            <div className={styles.tocList}>
              {toc.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  className={styles.tocItem}
                  data-current={entry.id === currentTocId}
                  style={{ paddingLeft: 8 + entry.depth * 12 }}
                  disabled={entry.spineIndex < 0}
                  title={entry.label}
                  onClick={() => handleTocJump(entry.href)}
                >
                  {entry.label}
                </button>
              ))}
            </div>
          </aside>
        ) : null}
        <div ref={mountRef} className={styles.epubMount} />
        {sidebarOpen ? (
          <aside
            className={styles.sidebar}
            style={{ width: annotationSidebar.width }}
            role="complementary"
            aria-label="EPUB 标注"
          >
            <div
              className={styles.sidebarResizer}
              role="separator"
              aria-orientation="vertical"
              aria-label="调整标注栏宽度"
              data-resizing={annotationSidebar.resizing}
              {...annotationSidebar.handleProps}
            />
            <div className={styles.sidebarHead}>
              <strong>标注</strong>
              <span className={styles.sidebarCount}>{sortedAnnotations.length}</span>
              <button
                type="button"
                className={styles.textButton}
                aria-label="关闭标注侧栏"
                onClick={() => setSidebarOpen(false)}
              >
                关闭
              </button>
            </div>
            {sortedAnnotations.length === 0 ? (
              <p className={styles.sidebarEmpty}>选中文字即可高亮或加备注。</p>
            ) : (
              <div className={styles.sidebarList}>
                {annotationGroups.map((group) => (
                  <section key={group.key} className={styles.sidebarGroup}>
                    <button
                      type="button"
                      className={styles.pageHeading}
                      data-current={group.spineIndex === currentSpineIndex}
                      onClick={() => {
                        const first = group.annotations[0];
                        if (first !== undefined && first.anchor.type === 'epub') {
                          handleJump(first.anchor.cfiRange);
                        }
                      }}
                    >
                      {group.label}
                    </button>
                    {group.annotations.map((annotation) => (
                      <article key={annotation.id} className={styles.annotationItem}>
                    <span
                      className={`${styles.dot} ${dotClass(annotation.color)}`}
                      aria-hidden="true"
                    />
                    <button
                      type="button"
                      className={styles.quote}
                      title="跳转到高亮位置"
                      onClick={() =>
                        annotation.anchor.type === 'epub' && handleJump(annotation.anchor.cfiRange)
                      }
                    >
                      {annotation.quote ?? '高亮'}
                    </button>
                    {noteEditingId === annotation.id ? (
                      <textarea
                        className={styles.noteInput}
                        aria-label="备注内容"
                        autoFocus
                        defaultValue={annotation.note ?? ''}
                        onFocus={(event) => event.currentTarget.scrollIntoView({ block: 'nearest' })}
                        onBlur={(event) => {
                          handleUpdateNote(annotation.id, event.target.value);
                          setNoteEditingId(null);
                        }}
                      />
                    ) : (
                      <button
                        type="button"
                        className={styles.noteButton}
                        onClick={() => setNoteEditingId(annotation.id)}
                      >
                        {annotation.note !== undefined && annotation.note.trim() !== ''
                          ? annotation.note
                          : '添加备注'}
                      </button>
                    )}
                    <button
                      type="button"
                      className={styles.deleteButton}
                      aria-label="删除标注"
                      onClick={() => handleDeleteAnnotation(annotation.id)}
                    >
                      删除
                    </button>
                  </article>
                    ))}
                  </section>
                ))}
              </div>
            )}
          </aside>
        ) : null}
      </div>

      {status === 'loading' ? (
        <p className={`${styles.centerNotice} ${styles.epubOverlay}`}>正在打开 EPUB…</p>
      ) : null}
      {status === 'error' ? (
        <div className={`${styles.centerNotice} ${styles.epubOverlay}`}>
          <p>{error ?? '阅读器未就绪'}</p>
          <button
            type="button"
            className={styles.textButton}
            onClick={() => setReloadToken((token) => token + 1)}
          >
            重试
          </button>
        </div>
      ) : null}

      {selected !== null ? (
        <SelectionToolbar
          selection={selected}
          onPick={handlePickColor}
          onNote={handleNoteOfSelection}
          onCancel={() => setSelected(null)}
        />
      ) : null}

      {saveError !== null ? (
        <p className={styles.banner} role="alert">
          {saveError}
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