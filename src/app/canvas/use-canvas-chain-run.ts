/**
 * 手动走子 v1：单 AI 线性链的预检 → 火焰推进 → 执行 → 收束。
 *
 * 连线保持静默：本 hook 只在用户确认预检后动作。首版不支持分支/并发/重试，
 * 失败时火焰停在断点，结果节点由既有 runner 的"成功才追加"保证不凭空出现。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAiChatStore } from '../../features/ai/ai-chat-store.ts';
import { pushNotice } from '../stores/notice-store';
import { planChain, type ChainPlan } from './chain-plan.ts';
import type { AiRunOutcome } from './use-canvas-ai-runs.ts';
import type { CanvasEngine } from './engine.ts';

export const CHAIN_FAILURE_HOLD_MS = 1200;

export interface UseCanvasChainRunOptions {
  readonly getEngine: () => CanvasEngine | null;
  readonly readOnly: boolean;
  readonly runAiNode: (aiNodeId: string) => Promise<AiRunOutcome>;
  /** 链路中断时把 AI 节点标成中性危险色（与单节点执行同一闪态）。 */
  readonly flashFailure: (aiNodeId: string) => void;
}

export interface CanvasChainRun {
  readonly preflight: ChainPlan | null;
  readonly busy: boolean;
  /** 右键"运行整链"入口：口径不满足时只给一行原因，不进入预检。 */
  readonly openChain: (aiNodeId: string) => void;
  readonly closePreflight: () => void;
  readonly confirmPreflight: () => Promise<void>;
}

export function useCanvasChainRun(options: UseCanvasChainRunOptions): CanvasChainRun {
  const { getEngine, readOnly, runAiNode, flashFailure } = options;
  const [preflight, setPreflight] = useState<ChainPlan | null>(null);
  const [busy, setBusy] = useState(false);
  const holdTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const busyRef = useRef(false);
  /** getEngine 通常是内联箭头函数；卸载清理只取最后一次，避免每次渲染都熄火。 */
  const getEngineRef = useRef(getEngine);
  getEngineRef.current = getEngine;

  const clearHoldTimer = useCallback((): void => {
    if (holdTimerRef.current !== null) {
      clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearHoldTimer();
      getEngineRef.current()?.stopChainFlame();
    };
  }, [clearHoldTimer]);

  const openChain = useCallback(
    (aiNodeId: string): void => {
      const engine = getEngine();
      if (engine === null) return;
      if (readOnly) {
        pushNotice('画布只读，无法运行整链', 'warning');
        return;
      }
      if (busyRef.current) {
        pushNotice('已有整链在执行，请等待完成', 'warning');
        return;
      }
      const document = engine.getDocument();
      const plan = planChain(document.nodes, document.edges, aiNodeId, {
        readOnly,
        defaultModel: useAiChatStore.getState().config.model ?? '',
      });
      if (!plan.ok) {
        pushNotice(plan.message, 'warning');
        return;
      }
      setPreflight(plan);
    },
    [getEngine, readOnly],
  );

  const closePreflight = useCallback((): void => {
    setPreflight(null);
  }, []);

  const confirmPreflight = useCallback(async (): Promise<void> => {
    const plan = preflight;
    setPreflight(null);
    if (plan === null || !plan.ok) return;
    const engine = getEngine();
    if (engine === null) return;
    if (busyRef.current) {
      pushNotice('已有整链在执行，请等待完成', 'warning');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    clearHoldTimer();
    try {
      const inboundEdgeId = plan.edgeIds[plan.aiIndex - 1];
      if (inboundEdgeId !== undefined) {
        const reached = await engine.playChainFlame(inboundEdgeId);
        // 视口切换导致连线暂不可见时也要继续执行，只是没有火焰段可画。
        if (!reached) engine.stopChainFlame();
      }
      const outcome = await runAiNode(plan.aiNodeId);
      if (outcome === 'ok') {
        engine.stopChainFlame();
      } else if (outcome === 'error') {
        flashFailure(plan.aiNodeId);
        engine.holdChainFlame();
        holdTimerRef.current = setTimeout(() => {
          holdTimerRef.current = null;
          engine.stopChainFlame();
        }, CHAIN_FAILURE_HOLD_MS);
      } else {
        engine.stopChainFlame();
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [clearHoldTimer, flashFailure, getEngine, preflight, runAiNode]);

  return { preflight, busy, openChain, closePreflight, confirmPreflight };
}