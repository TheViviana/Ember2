/**
 * 启动时的画布引导：清单为空时创建并打开默认画布「Zero」；
 * 已有画布时默认打开 Zero（不存在则第一个有效画布），避免停在空工作区。
 *
 * 首次引导是「整机一次性」：标记存于应用级状态目录，不绑定 vaultId。
 * 只有标记缺失且当前库完全空白时才生成示例；之后新建/切换的库保持空白。
 */
import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { CanvasEntryDto } from '../../types/ipc';
import type {
  CanvasOpenResult,
  CanvasSaveOptions,
  CanvasSaveSuccess,
} from '../../core/canvas/ports';
import { createCanvasSession } from '../canvas/canvas-open.ts';
import {
  CANVASES_CHANGED_EVENT,
  SAMPLE_CANVAS_ID,
  ensureSampleCanvas,
} from '../canvas/sample-canvas.ts';
import { onboardingApi } from '../../data/app-api.ts';
import { pushNotice } from '../stores/notice-store';
import type { WorkspaceMode } from '../stores/canvas-session-store';

export const DEFAULT_CANVAS_ID = 'Zero';

interface StartupCanvasOptions {
  readonly canvases: readonly CanvasEntryDto[];
  readonly canvasesLoadedRef: MutableRefObject<boolean>;
  /** 保险库已打开（identity 非空）。未就绪时画布清单请求会失败，引导必须等它变成 true。 */
  readonly ready: boolean;
  readonly activeCanvasId: string | null;
  readonly openCanvas: (id: string) => Promise<CanvasOpenResult>;
  readonly saveCanvas: (
    id: string,
    text: string,
    options?: CanvasSaveOptions,
  ) => Promise<CanvasSaveSuccess>;
  readonly refreshCanvases: () => Promise<void>;
  readonly setActiveCanvasId: (id: string | null) => void;
  readonly setMode: (mode: WorkspaceMode) => void;
}

export function useStartupCanvas(options: StartupCanvasOptions): void {
  const {
    canvases,
    canvasesLoadedRef,
    ready,
    activeCanvasId,
    openCanvas,
    saveCanvas,
    refreshCanvases,
    setActiveCanvasId,
    setMode,
  } = options;
  const zeroAttemptedRef = useRef(false);
  const defaultOpenAttemptedRef = useRef(false);
  const onboardingAttemptedRef = useRef(false);
  const onboardingPendingRef = useRef(false);
  // 首次引导决策完成前不创建 Zero，避免空库同时出现 Zero 与示例两张画布。
  const [onboardingSettled, setOnboardingSettled] = useState(false);

  // 新手引导：整机标记缺失且当前库完全空白时生成一次示例画布；绝不覆盖既有画布。
  useEffect(() => {
    if (!ready) return;
    if (!canvasesLoadedRef.current) return;
    if (onboardingAttemptedRef.current) return;
    onboardingAttemptedRef.current = true;
    void (async () => {
      let guided: boolean;
      try {
        guided = await onboardingApi.status();
      } catch {
        // 读不到标记时不打扰用户：按已引导处理，绝不冒险往库里写示例。
        setOnboardingSettled(true);
        return;
      }
      if (guided) {
        setOnboardingSettled(true);
        return;
      }
      // 标记缺失但库已有画布（升级用户）：只补标记，绝不塞示例。
      if (canvases.length > 0) {
        try {
          await onboardingApi.mark();
        } catch {
          // 标记失败下次启动会再尝试，但同样因库非空而不会创建。
        }
        setOnboardingSettled(true);
        return;
      }
      onboardingPendingRef.current = true;
      try {
        const result = await ensureSampleCanvas({ open: openCanvas, save: saveCanvas });
        if (result === 'failed') {
          // 示例创建失败时仍保留原有空库体验：补建默认 Zero，不标记已引导。
          const fallback = await createCanvasSession(DEFAULT_CANVAS_ID, {
            open: openCanvas,
            save: saveCanvas,
          });
          if (fallback.kind === 'created' || fallback.kind === 'exists') {
            await refreshCanvases();
            setActiveCanvasId(DEFAULT_CANVAS_ID);
            setMode('canvas');
          }
          return;
        }
        try {
          await onboardingApi.mark();
        } catch {
          // 标记失败时下次启动会因示例已存在而直接返回 exists，不会重复写盘。
        }
        await refreshCanvases();
        window.dispatchEvent(new CustomEvent(CANVASES_CHANGED_EVENT));
        setActiveCanvasId(SAMPLE_CANVAS_ID);
        setMode('canvas');
        pushNotice('已生成新手示例画布', 'info');
      } finally {
        onboardingPendingRef.current = false;
        setOnboardingSettled(true);
      }
    })();
  }, [
    canvases,
    canvasesLoadedRef,
    openCanvas,
    ready,
    refreshCanvases,
    saveCanvas,
    setActiveCanvasId,
    setMode,
  ]);

  // 首次启动且画布清单为空 → 自动创建默认画布「Zero」并打开。
  useEffect(() => {
    if (!ready) return;
    if (!onboardingSettled) return;
    if (onboardingPendingRef.current) return;
    if (zeroAttemptedRef.current) return;
    if (!canvasesLoadedRef.current) return;
    zeroAttemptedRef.current = true;
    if (canvases.length > 0) return;
    void (async () => {
      const result = await createCanvasSession(DEFAULT_CANVAS_ID, {
        open: openCanvas,
        save: saveCanvas,
      });
      if (result.kind === 'created' || result.kind === 'exists') {
        await refreshCanvases();
        setActiveCanvasId(DEFAULT_CANVAS_ID);
        setMode('canvas');
      }
    })();
  }, [
    canvases,
    canvasesLoadedRef,
    onboardingSettled,
    openCanvas,
    ready,
    refreshCanvases,
    saveCanvas,
    setActiveCanvasId,
    setMode,
  ]);

  // 启动后默认打开画布：优先「Zero」，否则第一个有效画布。
  useEffect(() => {
    if (!ready) return;
    if (defaultOpenAttemptedRef.current || !canvasesLoadedRef.current) return;
    if (canvases.length === 0) return;
    defaultOpenAttemptedRef.current = true;
    if (activeCanvasId !== null) return;
    const preferred =
      canvases.find((entry) => entry.valid && entry.id === DEFAULT_CANVAS_ID) ??
      canvases.find((entry) => entry.valid);
    if (preferred === undefined) return;
    setActiveCanvasId(preferred.id);
    setMode('canvas');
  }, [activeCanvasId, canvases, canvasesLoadedRef, ready, setActiveCanvasId, setMode]);
}