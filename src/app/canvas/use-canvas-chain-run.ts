/**
 * 手动走子 v2：多 AI 线性链的预检 → 逐段火焰 → 串行执行 → 原子改写连线。
 *
 * 连线保持静默：本 hook 只在用户确认预检后动作。每个上游 AI 跑完仍按原逻辑
 * 在右侧新建文本节点，随后把「上游 AI → 下游 AI」原始连线替换为
 * 「结果文本 → 下游 AI」，整条链在画布上可见、可溯源。
 *
 * 失败时火焰停在断点；失败前已产出的中间结果节点全部保留（只追加不回写），
 * 由通知如实说明数量，不静默删除。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAiChatStore } from '../../features/ai/ai-chat-store.ts';
import { pushNotice } from '../stores/notice-store';
import { makeEdgeId } from './canvas-interactions.ts';
import {
  CHAIN_HISTORY_NUDGE,
  chainRelinkCommands,
  planChain,
  type ChainAiStep,
  type ChainLink,
  type ChainPlan,
  type ChainRelinkArchive,
} from './chain-plan.ts';
import type { AiRunOptions, AiRunOutcome } from './use-canvas-ai-runs.ts';
import type { CanvasEngine } from './engine.ts';

export const CHAIN_FAILURE_HOLD_MS = 1200;

export interface UseCanvasChainRunOptions {
  readonly getEngine: () => CanvasEngine | null;
  readonly readOnly: boolean;
  readonly runAiNode: (
    aiNodeId: string,
    options?: AiRunOptions,
  ) => Promise<AiRunOutcome>;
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

/** 等画布把新连线画进 screenEdges 后再点火；窗口不可见时 rAF 会挂起，用定时器兜底。 */
function waitForPaint(): Promise<void> {
  return new Promise<void>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = (): void => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(finish, 150);
    if (typeof globalThis.requestAnimationFrame !== 'function') {
      finish();
      return;
    }
    globalThis.requestAnimationFrame(() => {
      globalThis.requestAnimationFrame(finish);
    });
  });
}

/** 读取旧结果节点的 meta 快照；穿透链路升级历史版本时保留 generatedBy/generatedAt。 */
function readArchivedMeta(engine: CanvasEngine, link: ChainLink): Readonly<Record<string, unknown>> {
  if (link.viaNodeId === null) return {};
  const document = engine.getDocument();
  for (const value of document.nodes) {
    if (typeof value !== 'object' || value === null) continue;
    const node = value as Record<string, unknown>;
    if (node.id !== link.viaNodeId) continue;
    const meta = node.meta;
    if (typeof meta === 'object' && meta !== null && !Array.isArray(meta)) {
      return { ...(meta as Record<string, unknown>) };
    }
    break;
  }
  return link.viaGeneratedAt === null
    ? { generatedBy: link.fromAiId }
    : { generatedBy: link.fromAiId, generatedAt: link.viaGeneratedAt };
}

/** 原子改写单段链路；穿透旧结果时同批完成推移与历史版本标记。失败整批回滚。 */
function relink(engine: CanvasEngine, link: ChainLink, resultNodeId: string): string | null {
  const newEdgeId = makeEdgeId();
  let archive: ChainRelinkArchive | undefined;
  if (link.viaNodeId !== null) {
    archive = {
      nodeId: link.viaNodeId,
      meta: readArchivedMeta(engine, link),
      dx: CHAIN_HISTORY_NUDGE.dx,
      dy: CHAIN_HISTORY_NUDGE.dy,
    };
  }
  const ok = engine.executeCommands(
    chainRelinkCommands({
      oldEdgeId: link.edgeId,
      newEdgeId,
      resultNodeId,
      nextAiNodeId: link.toAiId,
      ...(archive === undefined ? {} : { archive }),
    }),
  );
  return ok ? newEdgeId : null;
}

function chainStopNotice(
  step: ChainAiStep,
  index: number,
  total: number,
  produced: number,
): string {
  const where = `整链在第 ${index + 1}/${total} 步「${step.title}」中断`;
  return produced === 0
    ? `${where}；未生成中间结果`
    : `${where}；此前 ${produced} 个中间结果已保留在画布上`;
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
      // 口径不满足也要开卡：预检卡置灰并写明原因，而不是只在菜单里禁用按钮。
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
    const total = plan.aiSteps.length;
    let produced = 0;
    let inboundEdgeId = plan.headInputEdgeId;
    try {
      for (let index = 0; index < total; index += 1) {
        const step = plan.aiSteps[index];
        if (step === undefined) break;
        if (inboundEdgeId !== null) {
          const reached = await engine.playChainFlame(inboundEdgeId);
          // 视口切换导致连线暂不可见时也要继续执行，只是没有火焰段可画。
          if (!reached) engine.stopChainFlame();
        }
        let resultNodeId: string | null = null;
        const outcome = await runAiNode(step.id, {
          onResultNode: (nodeId) => {
            resultNodeId = nodeId;
          },
        });
        if (outcome === 'ok') {
          produced += 1;
          engine.stopChainFlame();
          if (index === total - 1) break;
          const link = plan.aiLinks[index];
          const next = plan.aiSteps[index + 1];
          if (link === undefined || next === undefined || resultNodeId === null) {
            pushNotice(
              `第 ${index + 1} 步「${step.title}」已产出结果，但缺少可接的下一段连线，整链停在这里`,
              'warning',
            );
            return;
          }
          const nextEdgeId = relink(engine, link, resultNodeId);
          if (nextEdgeId === null) {
            pushNotice(
              `第 ${index + 1} 步「${step.title}」的结果已生成，但连线改写失败，整链停在这里`,
              'error',
            );
            return;
          }
          inboundEdgeId = nextEdgeId;
          await waitForPaint();
          continue;
        }
        if (outcome === 'error') {
          flashFailure(step.id);
          engine.holdChainFlame();
          holdTimerRef.current = setTimeout(() => {
            holdTimerRef.current = null;
            engine.stopChainFlame();
          }, CHAIN_FAILURE_HOLD_MS);
          if (total > 1) {
            pushNotice(chainStopNotice(step, index, total, produced), 'error');
          }
          return;
        }
        // skipped：未进入生成（只读/空输入/已有执行），runner 已给出原因。
        engine.stopChainFlame();
        if (total > 1 && produced > 0) {
          pushNotice(
            `整链在第 ${index + 1} 步「${step.title}」停止；此前 ${produced} 个中间结果已保留在画布上`,
            'warning',
          );
        }
        return;
      }
      if (total > 1) {
        pushNotice(
          `整链完成：${total} 个 AI 节点依次运行，${produced - 1} 个中间结果已保留在画布上`,
          'info',
        );
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }, [clearHoldTimer, flashFailure, getEngine, preflight, runAiNode]);

  return { preflight, busy, openChain, closePreflight, confirmPreflight };
}