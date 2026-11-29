/**
 * 单页 PDF 渲染：canvas + 文本层 + 高亮层 + 选区。
 *
 * - 只在可见时挂载 canvas / 文本层，离开视口即释放像素内存；
 * - 占位尺寸先按首页比例估算，页面加载后换成真实尺寸；
 * - 高亮用归一化坐标的百分比定位，缩放不需要重算。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { createTextLayer } from '../../../features/reading/pdfjs-loader.ts';
import { recognizePdfPage } from '../../../features/reading/pdf-ocr.ts';
import { normalizeRects, annotationQuote } from '../../../core/reading/pdf-anchor.ts';
import type { PageRect } from '../../../core/reading/pdf-anchor.ts';
import { layoutOcrGlyphs, pdfPageNeedsOcr } from '../../../core/reading/pdf-ocr.ts';
import type { OcrLine } from '../../../core/reading/pdf-ocr.ts';
import type { ReadingAnnotationV1 } from '../../../types/ipc.ts';
import styles from './reader.module.css';

export interface PdfPageProps {
  readonly pdf: PDFDocumentProxy;
  readonly pageNumber: number;
  readonly effectiveScale: number;
  readonly baseWidth: number;
  readonly baseHeight: number;
  readonly active: boolean;
  readonly annotations: readonly ReadingAnnotationV1[];
  readonly registerPage: (page: number, element: HTMLDivElement | null) => void;
  readonly onSelect: (page: number, rects: readonly PageRect[], quote: string) => void;
  readonly onWarning: (message: string) => void;
}

interface PageSize {
  readonly width: number;
  readonly height: number;
}

function colorClass(color: ReadingAnnotationV1['color']): string {
  switch (color) {
    case 'green':
      return styles.hlGreen ?? '';
    case 'blue':
      return styles.hlBlue ?? '';
    case 'pink':
      return styles.hlPink ?? '';
    default:
      return styles.hlYellow ?? '';
  }
}

/**
 * 把 OCR 行渲染成透明可选文本：逐字一个绝对定位 span。
 * 行内按实际字宽分配，行尾留白不生成选区；上下各内缩，避免相邻行命中框重叠。
 */
function renderOcrTextLayer(
  container: HTMLDivElement,
  lines: readonly OcrLine[],
  pageWidth: number,
  pageHeight: number,
): void {
  container.replaceChildren();
  if (lines.length === 0 || pageWidth <= 0 || pageHeight <= 0) return;
  const context = document.createElement('canvas').getContext('2d');
  const family = window.getComputedStyle(container).fontFamily || 'sans-serif';
  const measure = (text: string, fontSize: number): number => {
    if (context === null) return fontSize * Array.from(text).length * 0.55;
    context.font = `${fontSize}px ${family}`;
    return context.measureText(text).width;
  };
  for (const glyph of layoutOcrGlyphs(lines, pageWidth, pageHeight, measure)) {
    const span = document.createElement('span');
    span.textContent = glyph.text;
    span.style.left = `${glyph.x * 100}%`;
    span.style.top = `${glyph.y * 100}%`;
    span.style.width = `${glyph.w * 100}%`;
    span.style.height = `${glyph.h * 100}%`;
    span.style.fontSize = `${glyph.fontSize}px`;
    span.style.lineHeight = '1';
    span.style.display = 'block';
    span.style.overflow = 'hidden';
    container.appendChild(span);
  }
}

export function PdfPage({
  pdf,
  pageNumber,
  effectiveScale,
  baseWidth,
  baseHeight,
  active,
  annotations,
  registerPage,
  onSelect,
  onWarning,
}: PdfPageProps) {
  const pageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textRef = useRef<HTMLDivElement | null>(null);
  const ocrRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState<PageSize | null>(null);
  const [hasText, setHasText] = useState(true);
  const [rotated, setRotated] = useState(false);
  const [scanHint, setScanHint] = useState(false);
  const [renderError, setRenderError] = useState(false);
  const [ocrLines, setOcrLines] = useState<readonly OcrLine[]>([]);
  const [ocrBusy, setOcrBusy] = useState(false);
  const [ocrError, setOcrError] = useState<string | null>(null);

  const setPageElement = useCallback(
    (element: HTMLDivElement | null): void => {
      pageRef.current = element;
      registerPage(pageNumber, element);
    },
    [pageNumber, registerPage],
  );

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let renderTask: { cancel(): void; promise: Promise<void> } | null = null;
    let textLayer: { cancel(): void } | null = null;

    void (async () => {
      try {
        const page = await pdf.getPage(pageNumber);
        if (cancelled) return;
        // 1.5.0 不支持旋转页的重锚：保留渲染，但退出标注模式并提示。
        const rotatedPage = page.rotate % 360 !== 0;
        setRotated(rotatedPage);
        const cssViewport = page.getViewport({ scale: effectiveScale });
        // 只记录 scale=1 的页面尺寸；实际显示尺寸由 effectiveScale 同步推导，
        // 保证缩放时容器尺寸当帧更新（锚点恢复依赖同步布局）。
        const base = page.getViewport({ scale: 1 });
        setSize({ width: base.width, height: base.height });

        const canvas = canvasRef.current;
        if (canvas === null) return;
        const dpr = window.devicePixelRatio || 1;
        const deviceViewport = page.getViewport({ scale: effectiveScale * dpr });
        canvas.width = Math.max(1, Math.floor(deviceViewport.width));
        canvas.height = Math.max(1, Math.floor(deviceViewport.height));
        canvas.style.width = `${cssViewport.width}px`;
        canvas.style.height = `${cssViewport.height}px`;
        renderTask = page.render({ canvas, viewport: deviceViewport });
        await renderTask.promise;
        if (cancelled) return;
        if (rotatedPage) {
          setHasText(false);
          setOcrLines([]);
          setOcrBusy(false);
          return;
        }

        const textContent = await page.getTextContent();
        if (cancelled) return;
        const textItems = textContent.items.filter((item) => {
          const value = (item as { str?: string }).str;
          return typeof value === 'string' && value.trim() !== '';
        });
        // 文本层很少（整页图片 + 一行标题、页脚页码等）同样按图片页处理：
        // 只渲染原生文本层的话，图片里的正文依然选不到。
        const needsOcr = pdfPageNeedsOcr(textContent.items);

        const container = textRef.current;
        if (container !== null) container.replaceChildren();
        setOcrLines([]);
        setOcrError(null);
        setHasText(textItems.length > 0);

        const renderNativeTextLayer = async (): Promise<void> => {
          if (container === null) return;
          container.replaceChildren();
          const layer = await createTextLayer({
            textContentSource: textContent,
            container,
            viewport: cssViewport,
          });
          if (cancelled) return;
          textLayer = layer;
          await layer.render();
        };

        if (!needsOcr) {
          await renderNativeTextLayer();
        } else {
          // 扫描版/图片页：系统 OCR 生成透明可选文本，选区与标注坐标不变。
          setScanHint(false);
          setOcrBusy(true);
          try {
            const lines = await recognizePdfPage(pdf, pageNumber);
            if (cancelled) return;
            if (lines.length > 0) {
              setOcrLines(lines);
              setHasText(true);
            } else if (textItems.length > 0) {
              // 没识别出结果时不能比修复前更差：仍保留原生文本层。
              await renderNativeTextLayer();
            }
          } catch (error) {
            if (cancelled) return;
            console.error('[PdfPage] 文字识别失败', pageNumber, error);
            setOcrError(
              error instanceof Error && error.message.trim() !== ''
                ? error.message
                : '未知错误',
            );
            if (textItems.length > 0) await renderNativeTextLayer();
          } finally {
            if (!cancelled) setOcrBusy(false);
          }
        }
      } catch (error) {
        if (cancelled) return;
        // 渲染被取消是正常路径（滚动/缩放）；只有真实失败才提示。
        if ((error as { name?: string }).name === 'RenderingCancelledException') return;
        console.error('[PdfPage] 渲染失败', pageNumber, error);
        setRenderError(true);
      }
    })();

    return () => {
      cancelled = true;
      try {
        renderTask?.cancel();
      } catch {
        // 已完成的渲染任务取消失败可忽略。
      }
      try {
        textLayer?.cancel();
      } catch {
        // 同上。
      }
    };
  }, [active, baseHeight, effectiveScale, pageNumber, pdf]);

  function captureSelection(pageElement: HTMLDivElement): void {
    if (rotated) return;
    const selection = window.getSelection();
    if (selection === null || selection.rangeCount === 0 || selection.isCollapsed) {
      if (!hasText && !ocrBusy && ocrError === null) setScanHint(true);
      return;
    }
    const range = selection.getRangeAt(0);
    const anchorInside = selection.anchorNode !== null && pageElement.contains(selection.anchorNode);
    const focusInside = selection.focusNode !== null && pageElement.contains(selection.focusNode);
    if (!anchorInside && !focusInside) return;
    if (!anchorInside || !focusInside) {
      setScanHint(false);
      onWarning('暂不支持跨页选择，请在单页内选择文字');
      return;
    }
    setScanHint(false);
    const box = pageElement.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) return;
    const raw = Array.from(range.getClientRects()).map((rect) => ({
      x: rect.left - box.left,
      y: rect.top - box.top,
      w: rect.width,
      h: rect.height,
    }));
    const rects = normalizeRects(raw, box.width, box.height);
    const quote = annotationQuote(range.toString());
    if (rects.length === 0 || quote === '') return;
    onSelect(pageNumber, rects, quote);
  }

  function handlePointerUp(): void {
    const pageElement = pageRef.current;
    if (pageElement === null) return;
    // WebKit 的多击选区在 pointerup 之后才最终展开；延后一个任务再读，
    // 保证 rects 与 quote 来自同一份已稳定的选区（否则会出现高亮只盖住行首）。
    window.setTimeout(() => {
      if (pageRef.current !== pageElement) return;
      captureSelection(pageElement);
    }, 0);
  }

  const width = (size?.width ?? baseWidth) * effectiveScale;
  const height = (size?.height ?? baseHeight) * effectiveScale;

  // OCR 文本层依赖页面像素尺寸；缩放变化后按新字号重建 span。
  useEffect(() => {
    const container = ocrRef.current;
    if (container === null || !active) return;
    renderOcrTextLayer(container, ocrLines, width, height);
  }, [active, ocrLines, width, height]);

  const highlightRects = rotated
    ? []
    : annotations.flatMap((annotation) => {
        if (annotation.anchor.type !== 'pdf' || annotation.anchor.page !== pageNumber) return [];
        return annotation.anchor.rects.map((rect, index) => ({
          key: `${annotation.id}:${index}`,
          rect,
          className: colorClass(annotation.color),
        }));
      });

  return (
    <div
      ref={setPageElement}
      className={styles.page}
      data-page={pageNumber}
      style={
        {
          width: `${width}px`,
          height: `${height}px`,
          '--total-scale-factor': String(effectiveScale),
        } as CSSProperties
      }
      onPointerUp={handlePointerUp}
    >
      {active ? (
        <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
      ) : (
        <span className={styles.pageIndex} aria-hidden="true">
          {pageNumber}
        </span>
      )}
      {active ? <div ref={textRef} className={`${styles.textLayer} textLayer`} /> : null}
      {active && ocrLines.length > 0 ? (
        <div ref={ocrRef} className={`${styles.textLayer} textLayer`} />
      ) : null}
      <div className={styles.highlightLayer} aria-hidden="true">
        {highlightRects.map(({ key, rect, className }) => (
          <span
            key={key}
            className={`${styles.highlight} ${className}`}
            style={{
              left: `${rect.x * 100}%`,
              top: `${rect.y * 100}%`,
              width: `${rect.w * 100}%`,
              height: `${rect.h * 100}%`,
            }}
          />
        ))}
      </div>
      {renderError ? <p className={styles.pageError}>该页渲染失败</p> : null}
      {active && rotated ? (
        <p className={styles.scanHint} role="status">
          该页已旋转，暂不支持标注
        </p>
      ) : null}
      {scanHint ? (
        <p className={styles.scanHint} role="status">
          该页无可选文本，可能是扫描版
        </p>
      ) : null}
      {active && ocrBusy ? (
        <p className={styles.scanHint} role="status">
          正在识别图片文字…
        </p>
      ) : null}
      {active && ocrError !== null ? (
        <p className={styles.scanHint} role="status">
          图片文字识别失败：{ocrError}
        </p>
      ) : null}
    </div>
  );
}