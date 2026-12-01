/**
 * 底部知识库抽屉：底部边缘纯热区触发，从下方滑出；顶部边缘可上下拖拽调高。
 * 内容复用 KnowledgeLibraryBody（分类 + 条目 + 导入/删除）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { useKnowledgeDrawerStore } from '../stores/knowledge-drawer-store.ts';
import { KnowledgeLibraryBody } from './KnowledgeLibraryBody.tsx';
import styles from './knowledge-drawer.module.css';

const MIN_HEIGHT = 200;
/** 2026-12-02：默认高度由 380 提高到 480，首屏可多显示一排卡片。 */
const DEFAULT_HEIGHT = 480;
const MAX_RATIO = 0.8;
const KEY_STEP = 24;
/** 鼠标离开后的缓冲收起时间，避免擦边即消失。 */
const CLOSE_DELAY_MS = 450;

function maxHeight(): number {
  return Math.max(MIN_HEIGHT, Math.round(window.innerHeight * MAX_RATIO));
}

function clampHeight(value: number): number {
  return Math.min(Math.max(value, MIN_HEIGHT), maxHeight());
}

interface ResizeState {
  readonly startY: number;
  readonly startHeight: number;
}

export function KnowledgeDrawer() {
  const open = useKnowledgeDrawerStore((state) => state.open);
  const requestOpen = useKnowledgeDrawerStore((state) => state.requestOpen);
  const close = useKnowledgeDrawerStore((state) => state.close);
  const [height, setHeight] = useState(() => clampHeight(DEFAULT_HEIGHT));
  const [resizing, setResizing] = useState(false);
  const resizeRef = useRef<ResizeState | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const cancelScheduledClose = useCallback((): void => {
    if (closeTimerRef.current === null) return;
    window.clearTimeout(closeTimerRef.current);
    closeTimerRef.current = null;
  }, []);

  useEffect(() => cancelScheduledClose, [cancelScheduledClose]);

  useEffect(() => {
    if (!open) cancelScheduledClose();
  }, [open, cancelScheduledClose]);

  // 视口变小时把抽屉高度收回上限，避免超出窗口。
  useEffect(() => {
    const onResize = (): void => setHeight((current) => clampHeight(current));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Esc 收起抽屉（内容里的预览优先由自身处理，二者同时生效不会互相阻塞）。
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      close();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, close]);

  const handleResizeStart = (event: ReactPointerEvent<HTMLDivElement>): void => {
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    resizeRef.current = { startY: event.clientY, startHeight: height };
    setResizing(true);
  };

  const handleResizeMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const start = resizeRef.current;
    if (start === null) return;
    setHeight(clampHeight(start.startHeight + (start.startY - event.clientY)));
  };

  const handleResizeEnd = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (resizeRef.current === null) return;
    resizeRef.current = null;
    setResizing(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <>
      <div
        className={styles.hotzone}
        role="button"
        tabIndex={0}
        aria-label="打开知识库"
        onMouseEnter={() => requestOpen()}
        onFocus={() => requestOpen()}
      />
      <section
        className={styles.drawer}
        data-open={open}
        data-resizing={resizing}
        style={{ height }}
        aria-label="知识库"
        aria-hidden={!open}
        onMouseEnter={cancelScheduledClose}
        onMouseLeave={() => {
          if (resizeRef.current !== null) return;
          cancelScheduledClose();
          closeTimerRef.current = window.setTimeout(() => {
            closeTimerRef.current = null;
            close();
          }, CLOSE_DELAY_MS);
        }}
      >
        <div
          className={styles.resizeBar}
          role="separator"
          aria-orientation="horizontal"
          aria-label="调整知识库高度"
          tabIndex={open ? 0 : -1}
          onPointerDown={handleResizeStart}
          onPointerMove={handleResizeMove}
          onPointerUp={handleResizeEnd}
          onPointerCancel={handleResizeEnd}
          onDoubleClick={() => setHeight(clampHeight(DEFAULT_HEIGHT))}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            const delta = event.key === 'ArrowUp' ? KEY_STEP : -KEY_STEP;
            setHeight((current) => clampHeight(current + delta));
          }}
        >
          <span className={styles.grip} aria-hidden="true" />
        </div>
        <div className={styles.content}>
          <KnowledgeLibraryBody />
        </div>
      </section>
    </>
  );
}