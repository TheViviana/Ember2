/**
 * 画布 / 媒体库的文档 → 独立阅读器窗口。
 *
 * 阅读器窗口只带 `reader/<hash>`，因此先按库内路径在 media_list 中解析 hash。
 * 画布拖入的文档可能没有阅读记录（Finder 导入只写媒体库），这里按需补建，
 * 否则阅读器会报「找不到这本书的阅读记录」。
 * 返回 false 表示媒体索引里找不到该路径（调用方给提示）。
 */
import { mediaApi, readingApi } from '../../data/app-api.ts';
import { openWindow, getViewport } from '../../windows/use-window-manager.ts';
import { READER_WINDOW_CONTENT } from '../../windows/content-types.ts';
import { setWindowTitle } from '../../windows/window-titles.ts';
import { readerWindowId } from '../../features/reading/reader-window-id.ts';
import { initialReadingRecord, readingFormatForPath } from '../../features/media/reading-record.ts';
import { backfillEpubTitle } from '../../features/reading/epub-title-backfill.ts';

export async function openMediaReader(mediaPath: string, title: string): Promise<boolean> {
  const entries = await mediaApi.list();
  const entry = entries.find((item) => item.path === mediaPath);
  if (entry === undefined) return false;

  const format = readingFormatForPath(mediaPath);
  if (format !== null) {
    await ensureReadingRecord(entry.hash, mediaPath, entry.bytes, title, format);
  }

  const id = readerWindowId(entry.hash);
  setWindowTitle(id, title);
  openWindow(id, READER_WINDOW_CONTENT, getViewport());
  return true;
}

/** 缺失时补建初始阅读记录；并发窗口已建记录则沿用现有记录。 */
async function ensureReadingRecord(
  hash: string,
  path: string,
  bytes: number,
  sourceName: string,
  format: 'pdf' | 'epub',
): Promise<void> {
  try {
    await readingApi.read(hash);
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
    now: new Date().toISOString(),
  });
  try {
    await readingApi.write(hash, record, '');
  } catch (error) {
    if ((error as { code?: string }).code !== 'E_CONFLICT') throw error;
    return;
  }
  // EPUB 首次补记录时标题还是文件名，先回填 OPF 书名再开窗。
  if (format === 'epub') {
    try {
      await backfillEpubTitle(hash);
    } catch {
      // 回填失败不阻塞阅读器打开。
    }
  }
}