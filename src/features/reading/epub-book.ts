/**
 * EPUB 归档打开/销毁（features 层，零 React）。
 *
 * 元数据读取（`replacements: 'none'`）与阅读器（默认 `blobUrl`）共用：
 * 阅读器必须让引擎把归档内图片/CSS 资源改写为 blob URL，否则 iframe 取不到图片。
 *
 * 清理契约：epub-ts 的 `openPackaging` 以 `loadNavigation().then(...)` 收尾并访问
 * `this.loading`；若在导航解析前 `destroy()`，该回调会读到已清空的状态并抛未处理
 * Promise 拒绝。因此销毁必须等导航承诺落地（失败也吞掉）。
 */
import { Book } from '@likecoin/epub-ts';

export type EpubReplacements = 'none' | 'blobUrl' | 'base64';

export interface OpenEpubBookOptions {
  /** fetch + 解析的总超时；超时中止读取。默认 4s。 */
  readonly timeoutMs?: number;
  /** 归档内资源改写方式；阅读器用默认 `blobUrl`，元数据读取用 `none`。 */
  readonly replacements?: EpubReplacements;
}

const DEFAULT_TIMEOUT_MS = 4000;

/** 读取并打开 EPUB；失败抛错，由调用方决定回退。 */
export async function openEpubBook(
  url: string,
  opts: OpenEpubBookOptions = {},
): Promise<Book> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  let book: Book | null = null;
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`EPUB 读取失败（HTTP ${response.status}）`);
    const data = await response.arrayBuffer();
    book = new Book(undefined, { replacements: opts.replacements ?? 'blobUrl' });
    await book.open(data, 'binary');
    return book;
  } catch (error) {
    if (book !== null) disposeEpubBook(book);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

/** 等导航落地后销毁，避免 epub-ts 的未处理 Promise 拒绝（见文件头）。 */
export function disposeEpubBook(book: Book): void {
  const finish = (): void => {
    try {
      book.destroy();
    } catch {
      /* 损坏归档的销毁可能抛错，忽略 */
    }
  };
  const navigation = book.loaded?.navigation;
  if (navigation !== undefined && typeof navigation.catch === 'function') {
    void navigation.catch(() => undefined).then(finish);
  } else {
    finish();
  }
}