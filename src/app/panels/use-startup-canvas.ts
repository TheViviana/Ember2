/**
 * 启动时的画布引导：清单为空时创建并打开默认画布「Zero」；
 * 已有画布时默认打开 Zero（不存在则第一个有效画布），避免停在空工作区。
 */
import { useEffect, useRef, type MutableRefObject } from 'react';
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
  ensureSampleDocument,
  hasCompletedOnboarding,
  markOnboardingComplete,
} from '../canvas/sample-canvas.ts';
import { docApi } from '../../data/app-api.ts';
import { useEmberStore } from '../stores/ember-store';
import { pushNotice } from '../stores/notice-store';
import type { WorkspaceMode } from '../stores/canvas-session-store';

export const DEFAULT_CANVAS_ID = 'Zero';

interface StartupCanvasOptions {
  readonly canvases: readonly CanvasEntryDto[];
  readonly canvasesLoadedRef: MutableRefObject<boolean>;
  /** 保险库已打开（identity 非空）。未就绪时画布清单请求会失败，引导必须等它变成 true。 */
  readonly ready: boolean;
  /** 库身份；新手引导的「已引导」标记按 vaultId 隔离。 */
  readonly vaultId: string | null;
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
    vaultId,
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

  // 新手引导：该库没有「已引导」标记时生成一次示例画布；绝不覆盖既有画布。
  useEffect(() => {
    if (!ready || vaultId === null) return;
    if (!canvasesLoadedRef.current) return;
    if (onboardingAttemptedRef.current) return;
    onboardingAttemptedRef.current = true;
    if (hasCompletedOnboarding(vaultId)) return;
    onboardingPendingRef.current = true;
    void (async () => {
      try {
        const store = useEmberStore.getState();
        await ensureSampleDocument({
          createDoc: store.createDoc,
          stat: docApi.stat,
          writeDocText: store.writeDocText,
        });
        const result = await ensureSampleCanvas({ open: openCanvas, save: saveCanvas });
        if (result === 'failed') {
          // 示例创建失败时仍保留原有空库体验：补建默认 Zero，不标记已引导。
          if (canvases.length === 0) {
            const fallback = await createCanvasSession(DEFAULT_CANVAS_ID, {
              open: openCanvas,
              save: saveCanvas,
            });
            if (fallback.kind === 'created' || fallback.kind === 'exists') {
              await refreshCanvases();
              setActiveCanvasId(DEFAULT_CANVAS_ID);
              setMode('canvas');
            }
          }
          return;
        }
        markOnboardingComplete(vaultId);
        await refreshCanvases();
        window.dispatchEvent(new CustomEvent(CANVASES_CHANGED_EVENT));
        if (canvases.length === 0) {
          setActiveCanvasId(SAMPLE_CANVAS_ID);
          setMode('canvas');
        }
        pushNotice('已生成新手示例画布', 'info');
      } finally {
        onboardingPendingRef.current = false;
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
    vaultId,
  ]);

  // 首次启动且画布清单为空 → 自动创建默认画布「Zero」并打开。
  useEffect(() => {
    if (!ready) return;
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
  }, [canvases, canvasesLoadedRef, openCanvas, ready, refreshCanvases, saveCanvas, setActiveCanvasId, setMode]);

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
