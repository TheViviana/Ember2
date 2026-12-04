/**
 * 画布 / 媒体库的文档 → 独立阅读器窗口（features 层启动编排）。
 *
 * 业务顺序逐行承接原 app/canvas/open-media-reader.ts：先按库内路径在
 * media_list 中解析 hash；按需补建阅读记录；最后设置标题并打开阅读器窗口。
 * 数据访问、EPUB 回填和窗口能力全部由调用方注入，本模块不依赖数据层或窗口层。
 */
import type { MediaEntryDto, ReadingRecordV1 } from '../../types/ipc.ts';
import {
  initialReadingRecord,
  readingFormatForPath,
} from '../media/reading-record.ts';
import { readerWindowId } from './reader-window-id.ts';

export interface ReaderLaunchViewport {
  readonly width: number;
  readonly height: number;
}

export interface ReaderLaunchDeps {
  readonly listMedia: () => Promise<readonly MediaEntryDto[]>;
  readonly readRecord: (hash: string) => Promise<unknown>;
  readonly writeRecord: (
    hash: string,
    record: ReadingRecordV1,
    expectedSha: string,
  ) => Promise<unknown>;
  readonly backfillTitle: (hash: string) => Promise<unknown>;
  readonly setWindowTitle: (id: string, title: string) => void;
  readonly openWindow: (
    id: string,
    content: string,
    viewport: ReaderLaunchViewport,
  ) => unknown;
  readonly getViewport: () => ReaderLaunchViewport;
  readonly now: () => string;
  readonly readerContent: string;
}

export async function launchReader(
  deps: ReaderLaunchDeps,
  mediaPath: string,
  title: string,
): Promise<boolean> {
  const entries = await deps.listMedia();
  const entry = entries.find((item) => item.path === mediaPath);
  if (entry === undefined) return false;

  const format = readingFormatForPath(mediaPath);
  if (format !== null) {
    await ensureReadingRecord(deps, entry.hash, mediaPath, entry.bytes, title, format);
  }

  const id = readerWindowId(entry.hash);
  deps.setWindowTitle(id, title);
  deps.openWindow(id, deps.readerContent, deps.getViewport());
  return true;
}

/** 缺失时补建初始阅读记录；并发窗口已建记录则沿用现有记录。 */
async function ensureReadingRecord(
  deps: ReaderLaunchDeps,
  hash: string,
  path: string,
  bytes: number,
  sourceName: string,
  format: 'pdf' | 'epub',
): Promise<void> {
  try {
    await deps.readRecord(hash);
    return;
  } catch (error) {
    if ((error as { code?: string }).code !== 'E_NOT_FOUND') throw error;
  }
  const record = initialReadingRecord({
    hash,
    path,
    bytes,
    sourceName,
    format,
    now: deps.now(),
  });
  try {
    await deps.writeRecord(hash, record, '');
  } catch (error) {
    if ((error as { code?: string }).code !== 'E_CONFLICT') throw error;
    return;
  }
  // EPUB 首次补记录时标题还是文件名，先回填 OPF 书名再开窗。
  if (format === 'epub') {
    try {
      await deps.backfillTitle(hash);
    } catch {
      // 回填失败不阻塞阅读器打开。
    }
  }
}
