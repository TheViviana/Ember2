/**
 * 「导入知识库」共享流程（app 层）：
 *
 * - 以当前内存标注生成 Markdown（不依赖防抖保存是否已落盘）；
 * - 用 `decideReadingExport` 判定 create / overwrite / prompt；
 * - 新笔记走 `createDoc` 占位 + `writeDocText` 条件写，覆盖走 `writeDocText` 条件写，
 *   绝不无条件覆盖用户手改文件；
 * - 成功后把 `lastExport` 与当前标注合并写回 reading 记录，并回传新记录 / SHA 给视图。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { docApi, readingApi } from '../../../data/app-api.ts';
import { useDocSessionStore } from '../../stores/doc-session-store.ts';
import { useVaultIndexStore } from '../../stores/vault-index-store.ts';
import {
  buildReadingMarkdown,
  countExportableAnnotations,
  decideReadingExport,
} from '../../../core/reading/export-markdown.ts';
import { mergeAnnotations } from '../../../features/reading/annotation-merge.ts';
import type {
  ReadingAnnotationV1,
  ReadingExportV1,
  ReadingRecordV1,
} from '../../../types/ipc.ts';

/** reading 记录上限与 Rust 侧一致：4 MiB。 */
const MAX_RECORD_BYTES = 4 * 1024 * 1024;

export type ReadingExportChoice = 'save-as' | 'overwrite' | 'cancel';

export interface ReadingExportNotice {
  readonly tone: 'ok' | 'error' | 'info';
  readonly text: string;
}

export interface ReadingExportParams {
  readonly hash: string | null;
  readonly record: ReadingRecordV1 | null;
  /** 当前内存中的标注（可含墓碑；导出前会再过滤）。 */
  readonly annotations: readonly ReadingAnnotationV1[];
  /** 导出的 lastExport 已写回记录：更新组件 refs，避免后续保存丢掉该字段。 */
  readonly onPersisted: (record: ReadingRecordV1, sha256: string) => void;
}

export interface ReadingExportController {
  /** 当前可导出标注数；0 时按钮禁用。 */
  readonly annotationCount: number;
  readonly exporting: boolean;
  readonly notice: ReadingExportNotice | null;
  /** 非 null 时展示三选一对话框。 */
  readonly conflictDocPath: string | null;
  readonly run: () => void;
  readonly choose: (choice: ReadingExportChoice) => void;
  readonly dismissNotice: () => void;
}

interface PendingExport {
  readonly markdown: string;
  readonly count: number;
  readonly record: ReadingRecordV1;
  readonly annotations: readonly ReadingAnnotationV1[];
  readonly lastExport: ReadingExportV1 | null;
  readonly currentDocSha: string | null;
}

const INVALID_FILE_CHARS = /[\\/:*?"<>|]/g;

/** 去掉路径分隔符 / 控制字符（后者逐一过滤，避免 no-control-regex）。 */
function sanitizeFileName(value: string): string {
  let out = '';
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    out += code < 32 || code === 127 ? ' ' : char;
  }
  return out.replace(INVALID_FILE_CHARS, ' ');
}

function noteBaseName(title: string): string {
  const cleaned = sanitizeFileName(title)
    .replace(/\.md$/i, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned === '' ? '阅读笔记' : cleaned;
}

/** 根目录下同名时加 -2/-3；与文档树命名习惯一致。 */
function nextFreeDocPath(title: string): string {
  const docs = useVaultIndexStore.getState().index.docs;
  const base = noteBaseName(title);
  let candidate = `${base}.md`;
  let suffix = 2;
  while (docs.has(candidate)) {
    candidate = `${base}-${suffix}.md`;
    suffix += 1;
  }
  return candidate;
}

function exportFailureMessage(error: unknown): string {
  const err = error as { code?: string; message?: string };
  if (err.code === 'E_READONLY') return '知识库为只读，无法写入笔记';
  if (err.code === 'E_TOO_LARGE') return '笔记内容过大，无法写入';
  if (err.code === 'E_VAULT_LOCKED') return '知识库被其他进程占用，请稍后重试';
  return err.message ?? '导出失败';
}

function writeFailure(result: { reason: string; error?: { message?: string } }): string {
  if (result.reason === 'dirty') return '目标文档正在编辑中，请先保存并关闭后再导出';
  if (result.reason === 'conflict') return '目标文档已被修改，请重试';
  return result.error?.message ?? '写入笔记失败';
}

async function readDocSha(path: string): Promise<string | null> {
  try {
    return (await docApi.stat(path)).sha256;
  } catch (error) {
    if ((error as { code?: string }).code === 'E_NOT_FOUND') return null;
    throw error;
  }
}

/**
 * 新建笔记：`createDoc` 原子占位，再按占位后的空文件 SHA 条件写正文。
 * 若占位时同名已被并发创建，换下一个可用名重试。
 */
async function createNoteWithText(
  title: string,
  preferredPath: string | null,
  markdown: string,
): Promise<{ docPath: string; docSha: string }> {
  const store = useDocSessionStore.getState();
  let target = preferredPath ?? nextFreeDocPath(title);
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const created = await store.createDoc(target);
    if (created.ok) {
      const stat = await docApi.stat(target);
      const written = await store.writeDocText(target, markdown, stat.sha256);
      if (!written.ok) throw new Error(writeFailure(written));
      return { docPath: target, docSha: written.write.sha256 };
    }
    if (created.reason !== 'EXISTS') throw new Error(created.message);
    target = nextFreeDocPath(title);
  }
  throw new Error('无法找到可用的笔记文件名');
}

async function overwriteNote(
  docPath: string,
  markdown: string,
  expectedSha: string,
): Promise<{ docPath: string; docSha: string }> {
  const store = useDocSessionStore.getState();
  const written = await store.writeDocText(docPath, markdown, expectedSha);
  if (!written.ok) throw new Error(writeFailure(written));
  return { docPath, docSha: written.write.sha256 };
}

/**
 * 把 lastExport 合并进最新 reading 记录（同时带上当前内存标注，避免导出前未落盘的改动丢失）。
 * 冲突时重读一次，最多两次。
 */
async function persistLastExport(
  hash: string,
  annotations: readonly ReadingAnnotationV1[],
  lastExport: ReadingExportV1,
): Promise<{ record: ReadingRecordV1; sha256: string }> {
  let latest = await readingApi.read(hash);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const next: ReadingRecordV1 = {
      ...latest.record,
      annotations: mergeAnnotations(annotations, latest.record.annotations),
      lastExport,
    };
    if (new TextEncoder().encode(JSON.stringify(next)).length > MAX_RECORD_BYTES) {
      throw new Error('标注数据已达 4 MiB 上限，导出记录未保存');
    }
    try {
      const result = await readingApi.write(hash, next, latest.sha256);
      return { record: next, sha256: result.sha256 };
    } catch (error) {
      if ((error as { code?: string }).code !== 'E_CONFLICT' || attempt === 1) throw error;
      latest = await readingApi.read(hash);
    }
  }
  throw new Error('导出记录保存失败');
}

export function useReadingExport(params: ReadingExportParams): ReadingExportController {
  const paramsRef = useRef(params);
  paramsRef.current = params;
  const pendingRef = useRef<PendingExport | null>(null);
  const busyRef = useRef(false);
  /** run 的异步判定阶段（stat / 决策）也要防连点。 */
  const runningRef = useRef(false);
  const [exporting, setExporting] = useState(false);
  const [notice, setNotice] = useState<ReadingExportNotice | null>(null);
  const [conflictDocPath, setConflictDocPath] = useState<string | null>(null);

  const annotationCount =
    params.record === null
      ? 0
      : countExportableAnnotations(params.record.media.format, params.annotations);

  // 成功/失败提示 4s 后自动消失；错误保留到用户下一次操作前也可关闭。
  useEffect(() => {
    if (notice === null) return;
    const timer = window.setTimeout(() => setNotice(null), notice.tone === 'error' ? 8000 : 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const execute = useCallback(
    async (
      action: 'create' | 'overwrite',
      pending: PendingExport,
      preferredPath: string | null,
    ): Promise<void> => {
      const { hash, onPersisted } = paramsRef.current;
      if (hash === null || busyRef.current) return;
      busyRef.current = true;
      setExporting(true);
      try {
        const written =
          action === 'overwrite' && pending.lastExport !== null
            ? await overwriteNote(
                pending.lastExport.docPath,
                pending.markdown,
                pending.currentDocSha ?? pending.lastExport.docSha,
              )
            : await createNoteWithText(
                pending.record.media.title,
                preferredPath ?? pending.lastExport?.docPath ?? null,
                pending.markdown,
              );

        const lastExport: ReadingExportV1 = {
          docPath: written.docPath,
          docSha: written.docSha,
          exportedAt: new Date().toISOString(),
          annotationCount: pending.count,
        };
        try {
          const persisted = await persistLastExport(hash, pending.annotations, lastExport);
          onPersisted(persisted.record, persisted.sha256);
          setNotice({ tone: 'ok', text: `已导入知识库：${written.docPath}` });
        } catch (error) {
          setNotice({
            tone: 'error',
            text: `笔记已写入，但更新阅读记录失败：${exportFailureMessage(error)}`,
          });
        }
        pendingRef.current = null;
        setConflictDocPath(null);
      } catch (error) {
        setNotice({ tone: 'error', text: exportFailureMessage(error) });
      } finally {
        busyRef.current = false;
        setExporting(false);
      }
    },
    [],
  );

  const run = useCallback((): void => {
    const { hash, record, annotations } = paramsRef.current;
    if (runningRef.current || busyRef.current || hash === null || record === null) return;
    const count = countExportableAnnotations(record.media.format, annotations);
    if (count === 0) {
      setNotice({ tone: 'info', text: '还没有可导出的标注' });
      return;
    }
    const markdown = buildReadingMarkdown({ ...record, annotations: [...annotations] });
    if (markdown === '') {
      setNotice({ tone: 'info', text: '还没有可导出的标注' });
      return;
    }
    runningRef.current = true;
    void (async () => {
      try {
        const currentDocSha = record.lastExport
          ? await readDocSha(record.lastExport.docPath)
          : null;
        const decision = decideReadingExport({
          annotationCount: count,
          lastExport: record.lastExport ?? null,
          currentDocSha,
        });
        if (decision.action === 'disabled') {
          setNotice({ tone: 'info', text: '还没有可导出的标注' });
          return;
        }
        const pending: PendingExport = {
          markdown,
          count,
          record,
          annotations,
          lastExport: record.lastExport ?? null,
          currentDocSha,
        };
        if (decision.action === 'prompt') {
          pendingRef.current = pending;
          setConflictDocPath(record.lastExport?.docPath ?? '');
          return;
        }
        await execute(decision.action, pending, null);
      } catch (error) {
        setNotice({ tone: 'error', text: exportFailureMessage(error) });
      } finally {
        runningRef.current = false;
      }
    })();
  }, [execute]);

  const choose = useCallback(
    (choice: ReadingExportChoice): void => {
      if (choice === 'cancel') {
        pendingRef.current = null;
        setConflictDocPath(null);
        return;
      }
      const pending = pendingRef.current;
      if (pending === null) {
        setConflictDocPath(null);
        return;
      }
      setConflictDocPath(null);
      void execute(choice === 'overwrite' ? 'overwrite' : 'create', pending, null);
    },
    [execute],
  );

  const dismissNotice = useCallback((): void => setNotice(null), []);

  return { annotationCount, exporting, notice, conflictDocPath, run, choose, dismissNotice };
}