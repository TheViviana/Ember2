/**
 * 媒体条目的展示名（与媒体库列表同源）。
 *
 * PDF/EPUB 的库内路径是内容寻址的 `media/doc/<2位>/<hash>.<ext>`：直接取文件名
 * 会把一串 hash 显示到画布节点上。这里优先取阅读记录标题，记录缺失/读取失败
 * 时才回退库内文件名，保证画布与媒体库显示一致。
 */
import { fileNameFromPath, hashFromMediaPath } from '../../core/media-kind.ts';
import { readingApi } from '../../data/app-api.ts';
import { readingFormatForPath } from './reading-record.ts';

export async function mediaDisplayTitle(path: string): Promise<string> {
  const fallback = fileNameFromPath(path);
  if (readingFormatForPath(path) === null) return fallback;
  const hash = hashFromMediaPath(path);
  if (hash === null) return fallback;
  try {
    const { record } = await readingApi.read(hash);
    const title = record.media.title.trim();
    return title === '' ? fallback : title;
  } catch {
    // 记录缺失/读取失败不阻塞建节点：回退库内文件名。
    return fallback;
  }
}