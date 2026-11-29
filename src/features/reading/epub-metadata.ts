/**
 * EPUB OPF 元数据读取（features 层，运行时依赖 epub-ts / WKWebView）。
 *
 * 只打开归档读 `book.loaded.metadata`：不创建 rendition、不挂 iframe。
 * 任何失败或超时都返回空值，调用方回退文件名，导入流程不得因此失败。
 *
 * P1 修复在复用路径上仍生效：`openEpubBook` 内部保留 4s 超时（AbortController），
 * `disposeEpubBook` 仍等 `book.loaded.navigation` 落地后再 `destroy`。
 */
import type { Book } from '@likecoin/epub-ts';
import type { OpfMetadata } from '../../core/reading/epub-meta.ts';
import { disposeEpubBook, openEpubBook } from './epub-book.ts';

const EMPTY: OpfMetadata = { title: '', author: '' };
const DEFAULT_TIMEOUT_MS = 4000;

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

export async function readEpubMetadata(
  url: string,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): Promise<OpfMetadata> {
  let book: Book | null = null;
  try {
    book = await openEpubBook(url, { timeoutMs, replacements: 'none' });
    const metadata = await book.loaded.metadata;
    return { title: text(metadata.title), author: text(metadata.creator) };
  } catch {
    return EMPTY;
  } finally {
    if (book !== null) disposeEpubBook(book);
  }
}