/**
 * OCR 文本行的纯逻辑：过滤噪声并钳制到页面范围（零 React / 零 IPC）。
 *
 * 坐标与 PDF 标注一致：归一化到未旋转、scale=1 的页面视口 0..1，原点左上。
 * 识别结果只用于阅读器选区，不写回 PDF，也不进入阅读记录。
 */
import { clampRect } from './pdf-anchor.ts';

export interface OcrLine {
  readonly text: string;
  readonly confidence: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** 低于该置信度的行多为图片纹理误识别；宁可少识别，也不要污染选区。 */
const MIN_CONFIDENCE = 0.2;

/**
 * 原生文本少于该字符数时按图片页处理并走 OCR。
 * 整页图片 + 一行标题/页码的页面通常只有几十个字符，只看「有没有文本」会漏掉图片正文。
 */
export const OCR_SPARSE_TEXT_CHARS = 160;

/** 统计文本层非空白字符数（pdf.js 的 TextItem / TextMarkedContent 混合数组）。 */
export function countPdfTextChars(items: readonly unknown[]): number {
  let total = 0;
  for (const item of items) {
    const value = (item as { str?: unknown }).str;
    if (typeof value === 'string') total += value.replace(/\s+/g, '').length;
  }
  return total;
}

/** 页面是否以图片为主（文本层稀疏），需要 OCR 补一层可选文本。 */
export function pdfPageNeedsOcr(items: readonly unknown[]): boolean {
  return countPdfTextChars(items) < OCR_SPARSE_TEXT_CHARS;
}

/**
 * 过滤空文本 / 低置信度 / 非有限坐标，并把越界矩形钳回页面。
 * 完全落在页面外的行被丢弃；返回顺序与输入一致（Vision 已按阅读顺序给出）。
 */
export function sanitizeOcrLines(lines: readonly OcrLine[]): OcrLine[] {
  const out: OcrLine[] = [];
  for (const line of lines) {
    const text = line.text.trim();
    if (text === '') continue;
    if (!Number.isFinite(line.confidence) || line.confidence < MIN_CONFIDENCE) continue;
    if (![line.x, line.y, line.w, line.h].every(Number.isFinite)) continue;
    const rect = clampRect({ x: line.x, y: line.y, w: line.w, h: line.h });
    if (rect === null) continue;
    out.push({ text, confidence: line.confidence, ...rect });
  }
  return out;
}

/** 一个可见字形的透明选区盒（页面归一化坐标 + 渲染字号）。 */
export interface OcrGlyphBox {
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly fontSize: number;
}

/** 识别框通常比文字高度略大，字号取 0.88 倍贴合字形。 */
const OCR_FONT_HEIGHT_RATIO = 0.88;
/** 上下各内缩 4%，避免相邻行的命中框互相覆盖导致选到上一行。 */
const OCR_GLYPH_TOP_INSET = 0.04;
const OCR_GLYPH_HEIGHT_RATIO = 0.92;
/** 空白字符的最小推进宽度（相对字号），否则空格无法被选中。 */
const OCR_MIN_ADVANCE_RATIO = 0.05;

/**
 * 把 OCR 行拆成逐字选区盒：按视觉顺序（上→下、左→右）排列，
 * 行内按测量宽度分配，文字短于识别框时行尾留白不生成可选区域。
 *
 * `measure` 由调用方注入（Canvas measureText），纯函数便于单测。
 */
export function layoutOcrGlyphs(
  lines: readonly OcrLine[],
  pageWidth: number,
  pageHeight: number,
  measure: (text: string, fontSize: number) => number,
): OcrGlyphBox[] {
  if (!(pageWidth > 0) || !(pageHeight > 0)) return [];
  const ordered = [...lines].sort((a, b) => (a.y !== b.y ? a.y - b.y : a.x - b.x));
  const glyphs: OcrGlyphBox[] = [];
  for (const line of ordered) {
    if (!(line.w > 0) || !(line.h > 0)) continue;
    const chars = Array.from(line.text);
    if (chars.length === 0) continue;
    const fontSize = Math.max(1, line.h * pageHeight * OCR_FONT_HEIGHT_RATIO);
    const advances = chars.map((char) =>
      Math.max(measure(char, fontSize), fontSize * OCR_MIN_ADVANCE_RATIO),
    );
    const naturalWidth = advances.reduce((sum, advance) => sum + advance, 0);
    if (!(naturalWidth > 0)) continue;
    // 只有文字超出识别框时才横向压缩；文字比框短时保留真实宽度，行尾不产生选区。
    const scale = Math.min(1, (line.w * pageWidth) / naturalWidth);
    const glyphHeight = line.h * OCR_GLYPH_HEIGHT_RATIO;
    const top = line.y + line.h * OCR_GLYPH_TOP_INSET;
    let offset = 0;
    for (let index = 0; index < chars.length; index += 1) {
      const advance = (advances[index] ?? 0) * scale;
      glyphs.push({
        text: chars[index] ?? '',
        x: line.x + offset / pageWidth,
        y: top,
        w: advance / pageWidth,
        h: glyphHeight,
        fontSize,
      });
      offset += advance;
    }
  }
  return glyphs;
}