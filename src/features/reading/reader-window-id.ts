/**
 * 阅读器浮窗 id：`reader/<sha256>`。
 *
 * 窗口系统只带 id / contentType，不放业务载荷，因此 hash 由 id 承载。
 */

export const READER_WINDOW_PREFIX = 'reader/';

const HASH_PATTERN = /^[0-9a-f]{64}$/;

export function readerWindowId(hash: string): string {
  return `${READER_WINDOW_PREFIX}${hash}`;
}

/** id → hash；不是阅读器窗口或格式非法时返回 null。 */
export function readerHashFromWindowId(id: string): string | null {
  if (!id.startsWith(READER_WINDOW_PREFIX)) return null;
  const hash = id.slice(READER_WINDOW_PREFIX.length);
  return HASH_PATTERN.test(hash) ? hash : null;
}