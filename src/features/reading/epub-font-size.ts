/**
 * EPUB 阅读字号偏好（features 层，零 React / 零 IPC）。
 *
 * 全局偏好而不是每书记录：字号是用户/设备级设置，不占 4 MiB 记录空间，
 * 也不引入每书合并语义。默认 17px 与 `epub-content-light.css` 的正文基准一致，
 * 升级后不改变已有书的视觉。
 *
 * 存 localStorage 与主题偏好（`ember.theme`）同机制：阅读器挂载时读取；
 * 设置面板与阅读器工具条写同一键（单一全局偏好，后写者生效）。
 */
export const EPUB_FONT_SIZES = [15, 17, 19, 21, 23] as const;

export type EpubFontSize = (typeof EPUB_FONT_SIZES)[number];

export const DEFAULT_EPUB_FONT_SIZE: EpubFontSize = 17;

export const EPUB_FONT_SIZE_STORAGE_KEY = 'ember.reader.fontSize';

type ReadableStorage = Pick<Storage, 'getItem'>;
type WritableStorage = Pick<Storage, 'setItem'>;

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function isEpubFontSize(value: number): value is EpubFontSize {
  return (EPUB_FONT_SIZES as readonly number[]).includes(value);
}

/** 读偏好：缺失/非法/存储不可用一律回落默认值，不让字号破坏阅读。 */
export function readEpubFontSize(storage: ReadableStorage | null = defaultStorage()): EpubFontSize {
  try {
    const raw = storage?.getItem(EPUB_FONT_SIZE_STORAGE_KEY);
    if (raw === null || raw === undefined || raw === '') return DEFAULT_EPUB_FONT_SIZE;
    const value = Number(raw);
    return isEpubFontSize(value) ? value : DEFAULT_EPUB_FONT_SIZE;
  } catch {
    return DEFAULT_EPUB_FONT_SIZE;
  }
}

/** 写偏好：只接受合法档位，非法值静默忽略（UI 只传档位表内的值）。 */
export function writeEpubFontSize(
  value: number,
  storage: WritableStorage | null = defaultStorage(),
): void {
  if (!isEpubFontSize(value)) return;
  try {
    storage?.setItem(EPUB_FONT_SIZE_STORAGE_KEY, String(value));
  } catch {
    /* 隐私模式等：仅本次会话生效 */
  }
}

/** 档位内加减，首尾钳制；当前值非法时以默认值为起点。 */
export function stepEpubFontSize(current: number, direction: -1 | 1): EpubFontSize {
  const base = isEpubFontSize(current) ? current : DEFAULT_EPUB_FONT_SIZE;
  const index = EPUB_FONT_SIZES.findIndex((size) => size === base);
  const next = index + direction;
  return EPUB_FONT_SIZES[Math.min(Math.max(next, 0), EPUB_FONT_SIZES.length - 1)] ?? base;
}