/**
 * 画布瞬态状态：块数预览、运行进度、失败块标记。
 *
 * 只服务渲染投影，不写文档、不入历史；engine 只做转调与重绘调度。
 * 失败块在文档同步时按现存 nodeId 裁剪，避免手动删除后残留。
 */
import type { SplitPreview } from './split-preview.ts';
import type { RouteRunOutcome } from './route-node-run.ts';

/** 分块运行态进度：只做 k/N 文本，不引入进度条。 */
export interface StepProgressView {
  readonly done: number;
  readonly total: number;
}

export interface StepProgressUpdate extends StepProgressView {
  readonly nodeId: string;
}

/** 路由最近一次运行结果（瞬态，不落盘）。 */
export interface RouteOutcomeUpdate {
  readonly nodeId: string;
  readonly outcome: RouteRunOutcome;
  /** matched 时目标文本节点的 label，供状态行展示；其它情况缺省。 */
  readonly targetLabel?: string;
}

/** fetch 失败原因；Rust 错误码在 runner 内收敛到这里。 */
export type FetchFailureReason =
  | 'readonly'
  | 'no-url'
  | 'invalid-url'
  | 'no-target'
  | 'blocked-host'
  | 'redirect'
  | 'timeout'
  | 'too-large'
  | 'http'
  | 'network'
  | 'type'
  | 'encoding'
  | 'empty'
  | 'cancelled'
  | 'apply';

/** fetch 最近一次运行结果（瞬态，不落盘）。 */
export type FetchRunOutcome =
  | {
      readonly kind: 'ok';
      readonly targetNodeId: string;
      /** 写入的字符数，供「已写入 12.4k 字」状态行使用。 */
      readonly chars: number;
      /** TS 层按 AI_RUN_MAX_CHARS 截断时为 true。 */
      readonly truncated: boolean;
    }
  | { readonly kind: 'failed'; readonly reason: FetchFailureReason };

export interface FetchOutcomeUpdate {
  readonly nodeId: string;
  readonly outcome: FetchRunOutcome;
  /** 成功写入时的目标文本节点 label；其它情况缺省。 */
  readonly targetLabel?: string;
}

/** 单槽运行结果的联合：route 与 fetch 共用，不新增 engine 状态字段。 */
export type NodeRunOutcomeUpdate = RouteOutcomeUpdate | FetchOutcomeUpdate;

export interface CanvasTransientStore {
  /** 返回需要重绘的节点 id（新增/移除都算）。 */
  setSplitPreviews(previews: ReadonlyMap<string, SplitPreview>): readonly string[];
  readSplitPreview(id: string): SplitPreview | null;
  /** 返回旧/新进度对应的节点 id。 */
  setStepProgress(progress: StepProgressUpdate | null): readonly string[];
  readStepProgress(id: string): StepProgressView | null;
  /** 返回标记是否变化。 */
  setStepFailed(id: string, failed: boolean): boolean;
  readStepFailed(id: string): boolean;
  /** 单槽运行结果（route/fetch）：返回旧/新节点 id 供重绘。 */
  setRunOutcome(update: NodeRunOutcomeUpdate | null): readonly string[];
  readRunOutcome(id: string): NodeRunOutcomeUpdate | null;
  /** 按现存节点 id 裁掉已删除块的失败标记。 */
  pruneFailedBlocks(existingIds: ReadonlySet<string>): void;
  clear(): void;
}

export function createCanvasTransientStore(): CanvasTransientStore {
  let splitPreviews: ReadonlyMap<string, SplitPreview> = new Map();
  let stepProgress: StepProgressUpdate | null = null;
  let runOutcome: NodeRunOutcomeUpdate | null = null;
  const failedBlocks = new Set<string>();

  return {
    setSplitPreviews(previews: ReadonlyMap<string, SplitPreview>): readonly string[] {
      const changed: string[] = [];
      for (const id of previews.keys()) changed.push(id);
      for (const id of splitPreviews.keys()) {
        if (!previews.has(id)) changed.push(id);
      }
      splitPreviews = previews;
      return changed;
    },

    readSplitPreview(id: string): SplitPreview | null {
      return splitPreviews.get(id) ?? null;
    },

    setStepProgress(progress: StepProgressUpdate | null): readonly string[] {
      const changed: string[] = [];
      if (stepProgress !== null) changed.push(stepProgress.nodeId);
      if (progress !== null && !changed.includes(progress.nodeId)) changed.push(progress.nodeId);
      stepProgress = progress;
      return changed;
    },

    readStepProgress(id: string): StepProgressView | null {
      if (stepProgress === null || stepProgress.nodeId !== id) return null;
      return { done: stepProgress.done, total: stepProgress.total };
    },

    setStepFailed(id: string, failed: boolean): boolean {
      const changed = failed ? !failedBlocks.has(id) : failedBlocks.delete(id);
      if (changed && failed) failedBlocks.add(id);
      return changed;
    },

    readStepFailed(id: string): boolean {
      return failedBlocks.has(id);
    },

    setRunOutcome(update: NodeRunOutcomeUpdate | null): readonly string[] {
      const changed: string[] = [];
      if (runOutcome !== null) changed.push(runOutcome.nodeId);
      if (update !== null && !changed.includes(update.nodeId)) changed.push(update.nodeId);
      runOutcome = update;
      return changed;
    },

    readRunOutcome(id: string): NodeRunOutcomeUpdate | null {
      return runOutcome !== null && runOutcome.nodeId === id ? runOutcome : null;
    },

    pruneFailedBlocks(existingIds: ReadonlySet<string>): void {
      for (const id of failedBlocks) {
        if (!existingIds.has(id)) failedBlocks.delete(id);
      }
    },

    clear(): void {
      splitPreviews = new Map();
      stepProgress = null;
      runOutcome = null;
      failedBlocks.clear();
    },
  };
}