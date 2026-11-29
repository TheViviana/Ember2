/**
 * 标注侧栏宽度：拖动左边缘调整，宽度写入 localStorage，PDF 与 EPUB 共用同一个值。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';

const STORAGE_KEY = 'ember.reader.annotationSidebarWidth';

export const ANNOTATION_SIDEBAR_DEFAULT = 280;
export const ANNOTATION_SIDEBAR_MIN = 220;
export const ANNOTATION_SIDEBAR_MAX = 560;

export function clampAnnotationSidebarWidth(value: number): number {
  if (!Number.isFinite(value)) return ANNOTATION_SIDEBAR_DEFAULT;
  return Math.min(ANNOTATION_SIDEBAR_MAX, Math.max(ANNOTATION_SIDEBAR_MIN, Math.round(value)));
}

function readStoredWidth(): number {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (raw === null) return ANNOTATION_SIDEBAR_DEFAULT;
    return clampAnnotationSidebarWidth(Number(raw));
  } catch {
    return ANNOTATION_SIDEBAR_DEFAULT;
  }
}

export interface AnnotationSidebarResizeHandleProps {
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerMove: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerUp: (event: ReactPointerEvent<HTMLElement>) => void;
  readonly onPointerCancel: (event: ReactPointerEvent<HTMLElement>) => void;
}

export interface AnnotationSidebarWidth {
  readonly width: number;
  readonly resizing: boolean;
  readonly handleProps: AnnotationSidebarResizeHandleProps;
}

export function useAnnotationSidebarWidth(): AnnotationSidebarWidth {
  const [width, setWidth] = useState(readStoredWidth);
  const [resizing, setResizing] = useState(false);
  const drag = useRef<{ startX: number; startWidth: number } | null>(null);

  useEffect(() => {
    if (resizing) return;
    try {
      window.localStorage.setItem(STORAGE_KEY, String(width));
    } catch {
      // 隐私模式等写入失败不影响拖拽本身。
    }
  }, [resizing, width]);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>): void => {
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { startX: event.clientX, startWidth: width };
      setResizing(true);
    },
    [width],
  );

  const onPointerMove = useCallback((event: ReactPointerEvent<HTMLElement>): void => {
    const state = drag.current;
    if (state === null) return;
    // 侧栏在右侧：向左拖变宽。
    setWidth(clampAnnotationSidebarWidth(state.startWidth + (state.startX - event.clientX)));
  }, []);

  const onPointerUp = useCallback((event: ReactPointerEvent<HTMLElement>): void => {
    if (drag.current === null) return;
    drag.current = null;
    setResizing(false);
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
    } catch {
      // 指针已经释放。
    }
  }, []);

  return {
    width,
    resizing,
    handleProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
    },
  };
}