/**
 * 连续滚动视口：只渲染可见页（IntersectionObserver + 占位），并回报当前页。
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { clampScale } from '../../../features/reading/pdf-reader-state.ts';
import type { PageRect } from '../../../core/reading/pdf-anchor.ts';
import type { ReadingAnnotationV1 } from '../../../types/ipc.ts';
import { PdfPage } from './PdfPage.tsx';
import styles from './reader.module.css';

export interface PdfViewportProps {
  readonly pdf: PDFDocumentProxy;
  readonly baseWidth: number;
  readonly baseHeight: number;
  readonly scale: number;
  readonly fitWidth: boolean;
  readonly page: number;
  /** 侧栏跳转时递增；只用于触发滚动，不参与渲染判断。 */
  readonly jumpToken: number;
  readonly annotations: readonly ReadingAnnotationV1[];
  readonly onPageChange: (page: number) => void;
  readonly onSelect: (page: number, rects: readonly PageRect[], quote: string) => void;
  readonly onWarning: (message: string) => void;
  /** 上报当前视口宽度对应的适宽比例，供缩放状态机选首档。 */
  readonly onFitScale: (scale: number) => void;
}

const PAGE_GAP = 16;

/** 让目标页顶部对齐视口（兼容 offsetParent 不是滚动容器的情况）。 */
function scrollToPage(root: HTMLDivElement, element: HTMLDivElement): void {
  const top =
    element.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop;
  root.scrollTop = Math.max(0, top - 8);
}

export function PdfViewport({
  pdf,
  baseWidth,
  baseHeight,
  scale,
  fitWidth,
  page,
  jumpToken,
  annotations,
  onPageChange,
  onSelect,
  onWarning,
  onFitScale,
}: PdfViewportProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const observerRef = useRef<IntersectionObserver | null>(null);
  const elementsRef = useRef(new Map<number, HTMLDivElement>());
  const ratiosRef = useRef(new Map<number, number>());
  const pageRef = useRef(page);
  pageRef.current = page;
  const [width, setWidth] = useState(0);
  const restoredRef = useRef(false);
  /** 缩放前记录的「可见页 + 页内偏移比例」，缩放后据此恢复滚动位置。 */
  const anchorRef = useRef<{ page: number; ratio: number }>({ page: 1, ratio: 0 });

  const fitScale = width > 0 ? clampScale((width - 48) / Math.max(1, baseWidth)) : 1;
  const effectiveScale = fitWidth ? clampScale(fitScale) : scale;

  useEffect(() => {
    const element = scrollRef.current;
    if (element === null) return;
    const observer = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry !== undefined) setWidth(entry.contentRect.width);
    });
    observer.observe(element);
    setWidth(element.clientWidth);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (width > 0) onFitScale(fitScale);
  }, [fitScale, width, onFitScale]);

  useEffect(() => {
    const root = scrollRef.current;
    if (root === null) return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const target = entry.target as HTMLElement;
          const number = Number(target.dataset.page);
          if (Number.isFinite(number)) ratiosRef.current.set(number, entry.intersectionRatio);
        }
        let best = pageRef.current;
        let bestRatio = 0;
        for (const [number, ratio] of ratiosRef.current) {
          if (ratio > bestRatio) {
            best = number;
            bestRatio = ratio;
          }
        }
        if (bestRatio > 0 && best !== pageRef.current && restoredRef.current) onPageChange(best);
      },
      { root, threshold: [0, 0.1, 0.25, 0.5, 0.75, 1], rootMargin: '240px 0px' },
    );
    observerRef.current = observer;
    for (const element of elementsRef.current.values()) observer.observe(element);
    return () => {
      observer.disconnect();
      observerRef.current = null;
    };
  }, [onPageChange]);

  const registerPage = useCallback((number: number, element: HTMLDivElement | null): void => {
    const previous = elementsRef.current.get(number);
    if (previous !== undefined && previous !== element) {
      observerRef.current?.unobserve(previous);
      ratiosRef.current.delete(number);
      elementsRef.current.delete(number);
    }
    if (element !== null) {
      elementsRef.current.set(number, element);
      observerRef.current?.observe(element);
    }
  }, []);

  /** 记录视口顶部所在的页与页内偏移比例（0=页顶，1=页底）。 */
  const captureAnchor = useCallback((): void => {
    const root = scrollRef.current;
    if (root === null) return;
    const rootTop = root.getBoundingClientRect().top;
    // 页按顺序排列，二分找第一个 bottom > rootTop 的页，避免每次滚动遍历 300 个节点。
    let target: HTMLDivElement | null = null;
    let low = 1;
    let high = pdf.numPages;
    while (low <= high) {
      const middle = (low + high) >> 1;
      const element = elementsRef.current.get(middle);
      if (element === undefined) {
        target = null;
        break;
      }
      if (element.getBoundingClientRect().bottom <= rootTop) low = middle + 1;
      else {
        target = element;
        high = middle - 1;
      }
    }
    if (target === null) {
      let best: { page: number; ratio: number; distance: number } | null = null;
      for (const [number, element] of elementsRef.current) {
        const rect = element.getBoundingClientRect();
        if (rect.height <= 0) continue;
        const ratio = Math.min(1, Math.max(0, (rootTop - rect.top) / rect.height));
        const distance = Math.abs(rect.top + ratio * rect.height - rootTop);
        if (
          best === null ||
          distance < best.distance ||
          (distance === best.distance && number < best.page)
        ) {
          best = { page: number, ratio, distance };
        }
      }
      if (best !== null) anchorRef.current = { page: best.page, ratio: best.ratio };
      return;
    }
    const rect = target.getBoundingClientRect();
    const page = Number(target.dataset.page);
    if (!Number.isFinite(page) || rect.height <= 0) return;
    anchorRef.current = {
      page,
      ratio: Math.min(1, Math.max(0, (rootTop - rect.top) / rect.height)),
    };
  }, [pdf.numPages]);

  // 滚动事件按帧合并，避免高频滚动时重复测量。
  const scrollFrameRef = useRef<number | null>(null);
  const handleScroll = useCallback((): void => {
    if (scrollFrameRef.current !== null) return;
    scrollFrameRef.current = window.requestAnimationFrame(() => {
      scrollFrameRef.current = null;
      captureAnchor();
    });
  }, [captureAnchor]);

  useEffect(
    () => () => {
      if (scrollFrameRef.current !== null) window.cancelAnimationFrame(scrollFrameRef.current);
    },
    [],
  );

  // 缩放 / 适宽 / 侧栏开合改变布局时，保持缩放前的可见页锚点，而不是绝对滚动像素。
  const lastScaleRef = useRef(effectiveScale);
  useLayoutEffect(() => {
    if (lastScaleRef.current === effectiveScale) return;
    lastScaleRef.current = effectiveScale;
    const root = scrollRef.current;
    const element = elementsRef.current.get(anchorRef.current.page);
    if (root === null || element === undefined) return;
    const top =
      element.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop;
    root.scrollTop = Math.max(0, top + anchorRef.current.ratio * element.offsetHeight - 8);
    captureAnchor();
  }, [effectiveScale, captureAnchor]);

  // 初次定位用 layout effect：在首帧绘制前完成滚动，避免 IntersectionObserver
  // 先把「页面顶部 = 第 1 页」回报上去、覆盖保存的页码。
  useLayoutEffect(() => {
    if (restoredRef.current) return;
    // 等视口宽度量出、适宽比例确定后再定位，避免先按 scale=1 定位再被缩放校正。
    if (fitWidth && width === 0) return;
    const element = elementsRef.current.get(page);
    const root = scrollRef.current;
    if (element === undefined || root === null) return;
    restoredRef.current = true;
    scrollToPage(root, element);
    captureAnchor();
  }, [page, pdf, captureAnchor, fitWidth, width]);

  useEffect(() => {
    if (jumpToken === 0) return;
    const element = elementsRef.current.get(page);
    const root = scrollRef.current;
    if (element === undefined || root === null) return;
    scrollToPage(root, element);
    captureAnchor();
  }, [jumpToken, page, captureAnchor]);

  const pages = Array.from({ length: pdf.numPages }, (_, index) => index + 1);

  return (
    <div className={styles.viewport} ref={scrollRef} onScroll={handleScroll}>
      <div className={styles.pages} style={{ gap: `${PAGE_GAP}px` }}>
        {pages.map((number) => (
          <PdfPage
            key={number}
            pdf={pdf}
            pageNumber={number}
            effectiveScale={effectiveScale}
            baseWidth={baseWidth}
            baseHeight={baseHeight}
            active={Math.abs(number - page) <= 1}
            annotations={annotations}
            registerPage={registerPage}
            onSelect={onSelect}
            onWarning={onWarning}
          />
        ))}
      </div>
    </div>
  );
}