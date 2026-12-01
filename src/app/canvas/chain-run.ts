/**
 * 整链编排（纯逻辑，零 React / 零 IPC）。
 *
 * 把 `useCanvasChainRun` 里的 for 循环搬出来：按预检顺序逐段点火、执行、
 * 成功后原子改写连线，失败时把火焰停在断点并如实上报已保留的中间结果数。
 * hook 只负责 busy 置位、定时器引用与把 engine / runner 适配成这里的依赖。
 */
import type { ChainAiStep, ChainLink, ChainPlanOk } from './chain-plan.ts';

/** 失败火焰停留时长，给用户看清断点后再熄灭。 */
export const CHAIN_FAILURE_HOLD_MS = 1200;

export type ChainStepOutcome = 'ok' | 'error' | 'skipped';

export interface ChainStepResult {
  readonly outcome: ChainStepOutcome;
  readonly resultNodeId: string | null;
}

export interface ChainRunDeps {
  readonly playFlame: (edgeId: string) => Promise<boolean>;
  readonly stopFlame: () => void;
  readonly holdFlame: () => void;
  readonly waitForPaint: () => Promise<void>;
  readonly runStep: (aiNodeId: string) => Promise<ChainStepResult>;
  readonly relink: (link: ChainLink, resultNodeId: string) => string | null;
  readonly notify: (message: string, tone: 'info' | 'warning' | 'error') => void;
  /** 链路中断时把 AI 节点标成中性危险色（与单节点执行同一闪态）。 */
  readonly flashFailure: (aiNodeId: string) => void;
  readonly holdMs: number;
  readonly schedule: (fn: () => void, ms: number) => void;
}

export interface ChainRunResult {
  readonly produced: number;
  /** 提前停止时的步下标；完整跑完为 null。 */
  readonly stoppedAt: number | null;
}

/** 整链同一时刻只允许一条；busy 由调用方（hook）持有。 */
export function canStartChain(busy: boolean): boolean {
  return !busy;
}

function stepStopNotice(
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

export async function runChain(plan: ChainPlanOk, deps: ChainRunDeps): Promise<ChainRunResult> {
  const total = plan.aiSteps.length;
  let produced = 0;
  let inboundEdgeId = plan.headInputEdgeId;
  for (let index = 0; index < total; index += 1) {
    const step = plan.aiSteps[index];
    if (step === undefined) break;
    if (inboundEdgeId !== null) {
      const reached = await deps.playFlame(inboundEdgeId);
      // 视口切换导致连线暂不可见时也要继续执行，只是没有火焰段可画。
      if (!reached) deps.stopFlame();
    }
    const result = await deps.runStep(step.id);
    if (result.outcome === 'ok') {
      produced += 1;
      deps.stopFlame();
      if (index === total - 1) break;
      const link = plan.aiLinks[index];
      const next = plan.aiSteps[index + 1];
      if (link === undefined || next === undefined || result.resultNodeId === null) {
        deps.notify(
          `第 ${index + 1} 步「${step.title}」已产出结果，但缺少可接的下一段连线，整链停在这里`,
          'warning',
        );
        return { produced, stoppedAt: index };
      }
      const nextEdgeId = deps.relink(link, result.resultNodeId);
      if (nextEdgeId === null) {
        deps.notify(
          `第 ${index + 1} 步「${step.title}」的结果已生成，但连线改写失败，整链停在这里`,
          'error',
        );
        return { produced, stoppedAt: index };
      }
      inboundEdgeId = nextEdgeId;
      await deps.waitForPaint();
      continue;
    }
    if (result.outcome === 'error') {
      deps.flashFailure(step.id);
      deps.holdFlame();
      deps.schedule(() => deps.stopFlame(), deps.holdMs);
      if (total > 1) {
        deps.notify(stepStopNotice(step, index, total, produced), 'error');
      }
      return { produced, stoppedAt: index };
    }
    // skipped：未进入生成（只读/空输入/已有执行），runner 已给出原因。
    deps.stopFlame();
    if (total > 1 && produced > 0) {
      deps.notify(
        `整链在第 ${index + 1} 步「${step.title}」停止；此前 ${produced} 个中间结果已保留在画布上`,
        'warning',
      );
    }
    return { produced, stoppedAt: index };
  }
  if (total > 1) {
    deps.notify(
      `整链完成：${total} 个 AI 节点依次运行，${produced - 1} 个中间结果已保留在画布上`,
      'info',
    );
  }
  return { produced, stoppedAt: null };
}