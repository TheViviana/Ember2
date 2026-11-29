/**
 * 扫描版 PDF 页面 OCR：pdf.js 渲染页面 → JPEG → 系统识别 → 归一化文本行。
 *
 * 只在页面没有可用文本层时调用。结果按「文档 + 页码」缓存：缩放、来回滚动
 * 都不会重复识别。失败不写缓存，离开后重新进入可重试。
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { sanitizeOcrLines, type OcrLine } from '../../core/reading/pdf-ocr.ts';
import { ocrApi } from '../../data/app-api.ts';

/** OCR 目标宽度：约 1600px 对扫描件足够，同时限制 IPC 载荷。 */
const OCR_TARGET_WIDTH = 1600;
/** 最多放大 3 倍，避免小尺寸页面生成过大的图像。 */
const MAX_OCR_SCALE = 3;

const cache = new WeakMap<PDFDocumentProxy, Map<number, Promise<readonly OcrLine[]>>>();

/** 识别一页；同一页并发调用共享同一个 Promise。 */
export function recognizePdfPage(
  pdf: PDFDocumentProxy,
  pageNumber: number,
): Promise<readonly OcrLine[]> {
  let pages = cache.get(pdf);
  if (pages === undefined) {
    pages = new Map();
    cache.set(pdf, pages);
  }
  const cached = pages.get(pageNumber);
  if (cached !== undefined) return cached;

  const pending = (async (): Promise<readonly OcrLine[]> => {
    const image = await renderPageForOcr(pdf, pageNumber);
    if (image === null) return [];
    return sanitizeOcrLines(await ocrApi.recognizeImage(image));
  })();
  const guarded = pending.catch((error: unknown) => {
    pages.delete(pageNumber);
    throw error;
  });
  pages.set(pageNumber, guarded);
  return guarded;
}

/** 以固定宽度重新渲染该页并编码为 JPEG base64（不含 data URL 前缀）。 */
async function renderPageForOcr(
  pdf: PDFDocumentProxy,
  pageNumber: number,
): Promise<string | null> {
  const page = await pdf.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(MAX_OCR_SCALE, Math.max(1, OCR_TARGET_WIDTH / Math.max(1, base.width)));
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.floor(viewport.width));
  canvas.height = Math.max(1, Math.floor(viewport.height));
  const context = canvas.getContext('2d');
  if (context === null) return null;
  // 扫描件常见透明区域，先铺白底，避免透明被当成深色背景干扰识别。
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, canvas.width, canvas.height);

  try {
    await page.render({ canvas, viewport }).promise;
  } catch (error) {
    if ((error as { name?: string }).name === 'RenderingCancelledException') return null;
    throw error;
  }

  const url = canvas.toDataURL('image/jpeg', 0.9);
  const comma = url.indexOf(',');
  return comma === -1 ? null : url.slice(comma + 1);
}