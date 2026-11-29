/**
 * PDF.js 6.5.438 legacy build 的懒加载入口。
 *
 * - 动态 import：阅读器打开前不进入主入口包；
 * - worker 自托管在 `/pdfjs/pdf.worker.min.mjs`（由脚本复制，M0 已验证打包版可加载）；
 * - `useWorkerFetch: false`：网络读取放主线程，避免 worker 里 `media://` 的 Origin 不确定；
 * - cmaps / standard_fonts 由 `scripts/copy-pdfjs-assets.mjs` 复制到 `/pdfjs/`。
 */
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';

interface PdfTextLayerHandle {
  render(): Promise<void>;
  cancel(): void;
}

/** 只声明用到的成员，避免把 PDF.js 全部内部类型引进来。 */
interface PdfjsModule {
  readonly GlobalWorkerOptions: { workerSrc: string };
  getDocument(src: {
    url: string;
    useWorkerFetch?: boolean;
    cMapUrl?: string;
    cMapPacked?: boolean;
    standardFontDataUrl?: string;
    /** 生产 CSP 不含 'unsafe-eval'；关闭 eval 路径避免控制台 unsafe-eval 警告。 */
    isEvalSupported?: boolean;
  }): PDFDocumentLoadingTask;
  readonly TextLayer: new (params: {
    textContentSource: unknown;
    container: HTMLElement;
    viewport: unknown;
  }) => PdfTextLayerHandle;
}

const WORKER_URL = '/pdfjs/pdf.worker.min.mjs';

/** 模块级懒加载缓存（门禁禁止顶层 let，用常量持有）。 */
const cache: { promise: Promise<PdfjsModule> | null } = { promise: null };

export function loadPdfjs(): Promise<PdfjsModule> {
  cache.promise ??= import('pdfjs-dist/legacy/build/pdf.mjs').then((module) => {
    const typed = module as unknown as PdfjsModule;
    typed.GlobalWorkerOptions.workerSrc = WORKER_URL;
    return typed;
  });
  return cache.promise;
}

export async function createTextLayer(params: {
  textContentSource: unknown;
  container: HTMLElement;
  viewport: unknown;
}): Promise<PdfTextLayerHandle> {
  const module = await loadPdfjs();
  return new module.TextLayer(params);
}

export interface LoadedPdf {
  loadingTask: { destroy(): Promise<void> };
  pdf: PDFDocumentProxy;
}

export async function loadPdfDocument(url: string): Promise<LoadedPdf> {
  const pdfjs = await loadPdfjs();
  const loadingTask = pdfjs.getDocument({
    url,
    useWorkerFetch: false,
    cMapUrl: '/pdfjs/cmaps/',
    cMapPacked: true,
    standardFontDataUrl: '/pdfjs/standard_fonts/',
    isEvalSupported: false,
  });
  const pdf = await loadingTask.promise;
  return { loadingTask, pdf };
}