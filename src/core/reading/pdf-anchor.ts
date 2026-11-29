/**
 * PDF 标注坐标与引文纯逻辑（零 React / 零 IPC）。
 *
 * 坐标统一归一化到「未旋转、scale=1 的页面视口」的 0..1：
 * 页面缩放只改变渲染尺寸，不改变这里的值，高亮层因此天然对齐。
 */

export interface RawRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface PageRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** 归一化后小于该尺寸的矩形视为选区噪声。 */
const MIN_SIZE = 0.001;

/** 同一行判定：中心 y 差 < 0.4×行高。 */
const SAME_LINE_RATIO = 0.4;

/** 同一行合并判定：水平间距 < 0.6×行高。 */
const MERGE_GAP_RATIO = 0.6;

/** 去重阈值：重叠 IoU 大于它视为同一块。 */
const DEDUPE_IOU = 0.9;

const CJK_CHAR =
  '[\\u3000-\\u303f\\u3040-\\u30ff\\u3400-\\u4dbf\\u4e00-\\u9fff\\uf900-\\ufaff\\uff00-\\uffef\\uac00-\\ud7af]';

function round4(value: number): number {
  const rounded = Math.round(value * 10_000) / 10_000;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function finiteRect(rect: RawRect): boolean {
  return (
    Number.isFinite(rect.x) &&
    Number.isFinite(rect.y) &&
    Number.isFinite(rect.w) &&
    Number.isFinite(rect.h)
  );
}

/** 与 [0,1] 求交；完全越界或退化返回 null。 */
export function clampRect(rect: PageRect): PageRect | null {
  if (!finiteRect(rect)) return null;
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(1, rect.x + rect.w);
  const y1 = Math.min(1, rect.y + rect.h);
  if (x1 - x0 <= 0 || y1 - y0 <= 0) return null;
  return { x: round4(x0), y: round4(y0), w: round4(x1 - x0), h: round4(y1 - y0) };
}

function iou(a: PageRect, b: PageRect): number {
  const x0 = Math.max(a.x, b.x);
  const y0 = Math.max(a.y, b.y);
  const x1 = Math.min(a.x + a.w, b.x + b.w);
  const y1 = Math.min(a.y + a.h, b.y + b.h);
  if (x1 <= x0 || y1 <= y0) return 0;
  const intersection = (x1 - x0) * (y1 - y0);
  const union = a.w * a.h + b.w * b.h - intersection;
  return union <= 0 ? 0 : intersection / union;
}

/** 先 y 后 x 排序，并丢弃与前序块 IoU 过高的重复矩形。 */
export function sortRects(rects: readonly PageRect[]): PageRect[] {
  const sorted = [...rects].sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));
  const out: PageRect[] = [];
  for (const rect of sorted) {
    if (out.some((kept) => iou(kept, rect) > DEDUPE_IOU)) continue;
    out.push(rect);
  }
  return out;
}

/** 页面 CSS px → 0..1 归一化；丢弃退化矩形并按行归并。 */
export function normalizeRects(
  raw: readonly RawRect[],
  pageWidth: number,
  pageHeight: number,
): PageRect[] {
  if (!(pageWidth > 0) || !(pageHeight > 0)) return [];
  const normalized: PageRect[] = [];
  for (const rect of raw) {
    if (!finiteRect(rect)) continue;
    if (rect.w / pageWidth <= MIN_SIZE || rect.h / pageHeight <= MIN_SIZE) continue;
    const clamped = clampRect({
      x: rect.x / pageWidth,
      y: rect.y / pageHeight,
      w: rect.w / pageWidth,
      h: rect.h / pageHeight,
    });
    if (clamped === null) continue;
    normalized.push(clamped);
  }
  return sortRects(mergeLineRects(normalized));
}

/**
 * 同一行的相邻矩形合并；跨行绝不合并（避免把两行并成一块）。
 *
 * 先按中心 y 分行，再在行内按 x 合并，保证行序与阅读顺序一致。
 */
export function mergeLineRects(rects: readonly PageRect[]): PageRect[] {
  const sorted = [...rects].sort(
    (a, b) => a.y + a.h / 2 - (b.y + b.h / 2) || a.x - b.x,
  );
  const lines: PageRect[][] = [];
  for (const rect of sorted) {
    const line = lines[lines.length - 1];
    if (line !== undefined) {
      const head = line[0];
      if (head !== undefined) {
        const height = Math.max(head.h, rect.h);
        const sameLine =
          Math.abs(rect.y + rect.h / 2 - (head.y + head.h / 2)) < SAME_LINE_RATIO * height;
        if (sameLine) {
          line.push(rect);
          continue;
        }
      }
    }
    lines.push([rect]);
  }
  const merged: PageRect[] = [];
  for (const line of lines) {
    let current: PageRect | null = null;
    for (const rect of line) {
      if (current === null) {
        current = rect;
        continue;
      }
      const height = Math.max(current.h, rect.h);
      const gap = rect.x - (current.x + current.w);
      // 负间距（重叠）也合并；只有超过阈值才断开。
      if (gap < MERGE_GAP_RATIO * height) {
        const x0 = Math.min(current.x, rect.x);
        const y0 = Math.min(current.y, rect.y);
        const x1 = Math.max(current.x + current.w, rect.x + rect.w);
        const y1 = Math.max(current.y + current.h, rect.y + rect.h);
        current = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
      } else {
        merged.push(current);
        current = rect;
      }
    }
    if (current !== null) merged.push(current);
  }
  return merged.map((rect) => ({
    x: round4(rect.x),
    y: round4(rect.y),
    w: round4(rect.w),
    h: round4(rect.h),
  }));
}

/** 只折叠康熙部首/CJK 兼容表意字；保留原文标点与全角形态。 */
function foldCompatibility(text: string): string {
  return Array.from(text)
    .map((char) => {
      const code = char.codePointAt(0) ?? 0;
      const compatibility =
        (code >= 0x2f00 && code <= 0x2fdf) || (code >= 0xf900 && code <= 0xfaff);
      return compatibility ? char.normalize('NFKC') : char;
    })
    .join('');
}

/** 合并连续空白；CJK 字符之间不保留换行/空格；兼容字符（如康熙部首）做定向折叠。 */
export function normalizeQuote(text: string): string {
  const collapsed = foldCompatibility(text).replace(/\s+/g, ' ').trim();
  if (collapsed === '') return '';
  const cjkSpace = new RegExp(`(${CJK_CHAR})\\s+(?=${CJK_CHAR})`, 'g');
  // 循环替换处理「A  B  C」这类连续命中；正则已全局，但相邻对重叠时需再跑一次。
  let prev: string;
  let out = collapsed;
  do {
    prev = out;
    out = out.replace(cjkSpace, '$1');
  } while (out !== prev);
  return out;
}

/** 侧栏/导出用引文：规范化后按字符截断（默认 200 字）。 */
export function annotationQuote(text: string, maxLength = 200): string {
  const normalized = normalizeQuote(text);
  if (maxLength <= 0) return '';
  const chars = Array.from(normalized);
  if (chars.length <= maxLength) return normalized;
  return `${chars.slice(0, maxLength).join('')}…`;
}