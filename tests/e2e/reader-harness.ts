/**
 * E2E 回归页：PDF 阅读器渲染与标注（由 tests/e2e/pdf-reader.spec.ts 驱动）。
 *
 * 不经 Tauri：直接加载 tests/e2e/fixtures/minimal.pdf，用真实 PdfPage 渲染
 * canvas + 文本层 + 既有高亮；再以程序化选区触发 onSelect，验证回调产出
 * 页面归一化矩形与引用文本，并把新标注渲染成第二个高亮块。
 */
import { createElement, useEffect, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { PdfPage } from '../../src/app/panels/reading/PdfPage.tsx';
import { loadPdfDocument } from '../../src/features/reading/pdfjs-loader.ts';
import type { PageRect } from '../../src/core/reading/pdf-anchor.ts';
import type { ReadingAnnotationV1 } from '../../src/types/ipc.ts';

const PDF_URL = '/tests/e2e/fixtures/minimal.pdf';

const SEED_ANNOTATION: ReadingAnnotationV1 = {
  id: 'seed-highlight',
  kind: 'highlight',
  color: 'yellow',
  quote: 'Ember reader end to end fixture',
  createdAt: '2026-12-22T00:00:00.000Z',
  updatedAt: '2026-12-22T00:00:00.000Z',
  anchor: {
    type: 'pdf',
    page: 1,
    rects: [{ x: 0.08, y: 0.07, w: 0.32, h: 0.025 }],
  },
};

interface SelectionRecord {
  readonly page: number;
  readonly rects: readonly PageRect[];
  readonly quote: string;
}

declare global {
  interface Window {
    __emberReaderE2e?: {
      selectText(): void;
    };
  }
}

function ReaderHarness(): ReturnType<typeof createElement> {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [size, setSize] = useState<{ readonly width: number; readonly height: number } | null>(null);
  const [annotations, setAnnotations] = useState<readonly ReadingAnnotationV1[]>([SEED_ANNOTATION]);
  const [selections, setSelections] = useState<readonly SelectionRecord[]>([]);
  const [warnings, setWarnings] = useState<readonly string[]>([]);

  useEffect(() => {
    let live = true;
    void loadPdfDocument(PDF_URL).then(async (loaded) => {
      const page = await loaded.pdf.getPage(1);
      const base = page.getViewport({ scale: 1 });
      if (!live) return;
      setSize({ width: base.width, height: base.height });
      setPdf(loaded.pdf);
    });
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => {
    window.__emberReaderE2e = {
      selectText: () => {
        const pageEl = document.querySelector('[data-page="1"]');
        if (!(pageEl instanceof HTMLDivElement)) return;
        const layer = pageEl.querySelector('.textLayer');
        if (!(layer instanceof HTMLDivElement)) return;
        const spans = Array.from(layer.querySelectorAll('span')).filter(
          (span) => (span.textContent ?? '').trim() !== '',
        );
        const first = spans[0];
        const last = spans[spans.length - 1];
        if (first === undefined || last === undefined) return;
        const range = document.createRange();
        range.setStartBefore(first);
        range.setEndAfter(last);
        const selection = window.getSelection();
        if (selection === null) return;
        selection.removeAllRanges();
        selection.addRange(range);
        pageEl.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
      },
    };
    return () => {
      delete window.__emberReaderE2e;
    };
  }, []);

  function handleSelect(page: number, rects: readonly PageRect[], quote: string): void {
    setSelections((prev) => [...prev, { page, rects, quote }]);
    setAnnotations((prev) => [
      ...prev,
      {
        id: `sel-${selections.length + 1}`,
        kind: 'highlight',
        color: 'green',
        quote,
        createdAt: '2026-12-22T00:00:00.000Z',
        updatedAt: '2026-12-22T00:00:00.000Z',
        anchor: { type: 'pdf', page, rects: [...rects] },
      },
    ]);
  }

  function handleWarning(message: string): void {
    setWarnings((prev) => [...prev, message]);
  }

  if (pdf === null || size === null) {
    return createElement('pre', { id: 'result' }, JSON.stringify({ ready: false }));
  }
  return createElement(
    'div',
    { style: { display: 'flex', gap: '12px', padding: '12px', alignItems: 'flex-start' } },
    createElement(
      'div',
      { style: { position: 'relative', flex: '0 0 auto' } },
      createElement(PdfPage, {
        pdf,
        pageNumber: 1,
        effectiveScale: 1,
        baseWidth: size.width,
        baseHeight: size.height,
        active: true,
        annotations,
        registerPage: () => undefined,
        onSelect: handleSelect,
        onWarning: handleWarning,
      }),
    ),
    createElement('pre', { id: 'result' }, JSON.stringify({ ready: true, selections, warnings })),
  );
}

const container = document.querySelector<HTMLDivElement>('#root');
if (container === null) throw new Error('缺少 #root');
const root = createRoot(container);
flushSync(() => {
  root.render(createElement(ReaderHarness));
});