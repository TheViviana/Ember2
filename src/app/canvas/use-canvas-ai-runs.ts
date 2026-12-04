/**
 * 画布 AI / 分块 / 汇总节点的执行接线（React 侧薄层）。
 *
 * runner 本身零 React、零 IPC；本 hook 只负责把 store、IPC、engine 与通知
 * 组装成 runner 依赖，并持有运行态与取消入口。CanvasView 因此不再承载
 * 三段近似的执行编排。
 */
import { useCallback, useRef, useState, type RefObject } from 'react';
import { aiApi, docApi, webApi } from '../../data/app-api.ts';
import { htmlToArticle } from '../../core/html-to-markdown.ts';
import { useAiChatStore } from '../../features/ai/ai-chat-store.ts';
import { pushNotice } from '../stores/notice-store';
import { useDocSessionStore } from '../stores/doc-session-store';
import {
  makeEdgeId,
  makeNodeId,
  readCanvasAiContext,
} from './canvas-interactions.ts';
import { nodeSizeOf } from './node-layout.ts';
import type { CanvasEngine } from './engine.ts';
import { applyAiRunOutput } from './ai-result-apply.ts';
import { createAiAnswerArticle } from './use-create-empty-article.ts';
import {
  buildSplitRerunConfirmMessage,
  retryConfirmForBlock,
  splitRerunConflictFromSignal,
  type RetryBlockConfirm,
  type SplitRerunConflict,
} from './split-rerun-confirm.ts';
import {
  createAiNodeRunner,
  type AiRunApplyResult,
  type AiRunOutput,
} from './ai-node-run.ts';
import { createMergeNodeRunner } from './merge-node-run.ts';
import { createSplitNodeRunner } from './split-node-run.ts';
import { createSplitFailureCleanup, finishRetryBlock } from './split-failure-cleanup.ts';
import {
  collectRouteInputs,
  collectRouteTarget,
} from './route-config.ts';
import { runRouteNode } from './route-node-run.ts';
import { runFetchNode } from './fetch-node-run.ts';
import { createRouteAiJudge } from './route-ai-judge.ts';

function readRawNode(nodes: readonly unknown[], id: string): Record<string, unknown> | null {
  for (const value of nodes) {
    if (typeof value !== 'object' || value === null) continue;
    const node = value as Record<string, unknown>;
    if (node.id === id) return node;
  }
  return null;
}

export interface RunningAiState {
  readonly nodeId: string;
  readonly requestId: string;
}

/** 手动走子：单节点执行结果（'skipped' = 未进入生成，如只读/空输入/已有执行）。 */
export type AiRunOutcome = 'ok' | 'error' | 'skipped';

/** 手动走子：串链时接收上游新建的结果节点 id（仅成功落地时回调）。 */
export interface AiRunOptions {
  readonly onResultNode?: (nodeId: string) => void;
}

/** 运行期读取三层来源中的全局与画布层；节点层由各 runner 自行收集。 */
function readSystemContext(engine: CanvasEngine): { readonly global: string; readonly canvas: string } {
  return {
    global: useAiChatStore.getState().config.systemPrompt,
    canvas: readCanvasAiContext(engine.getDocument()),
  };
}

export interface UseCanvasAiRunsOptions {
  readonly getEngine: () => CanvasEngine | null;
  readonly readOnly: boolean;
  readonly clearAiFlash: () => void;
  readonly flashAiResult: (engine: CanvasEngine, nodeId: string, kind: 'ok' | 'error') => void;
}

export interface SplitConfirmState {
  readonly nodeId: string;
  readonly message: string;
}

/** M2：split 运行态 k/N（只记录当前正在运行的分块节点）。 */
export interface StepProgressState {
  readonly nodeId: string;
  readonly done: number;
  readonly total: number;
}

export interface CanvasAiRuns {
  readonly runningAi: RunningAiState | null;
  readonly stepProgress: StepProgressState | null;
  readonly splitConfirm: SplitConfirmState | null;
  /** B2：命中下游边时的单块重试确认。 */
  readonly retryConfirm: RetryBlockConfirm | null;
  readonly runAiNode: (aiNodeId: string, options?: AiRunOptions) => Promise<AiRunOutcome>;
  readonly cancelAiRun: () => void;
  readonly runStepNode: (
    kind: 'split' | 'merge',
    nodeId: string,
    options?: { readonly replace?: boolean },
  ) => Promise<void>;
  readonly cancelStepRun: () => void;
  /** 路由节点：预检 → 判定 → 单条 label 写回；与 AI/分块共用单任务锁。 */
  readonly runRoute: (nodeId: string) => Promise<void>;
  readonly cancelRouteRun: () => void;
  /** 抓取节点：预检 → web_fetch → 转换 → 单条 label 写回；与其它运行共用单任务锁。 */
  readonly runFetch: (nodeId: string) => Promise<void>;
  readonly cancelFetchRun: () => void;
  /** 确认覆盖：带 replace:true 重跑；取消则零命令、零历史。 */
  readonly confirmSplitRerun: () => Promise<void>;
  readonly cancelSplitRerun: () => void;
  /** 单块重试：只锁该块、成功写回一条历史。 */
  readonly retryStepBlock: (blockId: string) => Promise<void>;
  readonly confirmRetryBlock: () => Promise<void>;
  readonly cancelRetryBlock: () => void;
  /** engine 创建早于回调引用时，经 ref 调用避免 TDZ。 */
  readonly runAiNodeRef: RefObject<
    (aiNodeId: string, options?: AiRunOptions) => Promise<AiRunOutcome> | void
  >;
  readonly runStepNodeRef: RefObject<
    (kind: 'split' | 'merge', nodeId: string, options?: { readonly replace?: boolean }) => Promise<void> | void
  >;
  readonly retryStepBlockRef: RefObject<(blockId: string) => Promise<void> | void>;
  readonly runRouteRef: RefObject<(nodeId: string) => Promise<void> | void>;
  readonly runFetchRef: RefObject<(nodeId: string) => Promise<void> | void>;
}

interface ActiveRunner {
  cancel(): void;
}

export function useCanvasAiRuns(options: UseCanvasAiRunsOptions): CanvasAiRuns {
  const [runningAi, setRunningAi] = useState<RunningAiState | null>(null);
  const [stepProgress, setStepProgress] = useState<StepProgressState | null>(null);
  const [splitConfirm, setSplitConfirm] = useState<SplitConfirmState | null>(null);
  const [retryConfirm, setRetryConfirm] = useState<RetryBlockConfirm | null>(null);
  const aiRunnerRef = useRef<ActiveRunner | null>(null);
  const stepRunnerRef = useRef<ActiveRunner | null>(null);
  const routeRunnerRef = useRef<ActiveRunner | null>(null);
  const fetchRunnerRef = useRef<ActiveRunner | null>(null);
  const pendingSplitConflictRef = useRef<SplitRerunConflict | null>(null);
  const splitFailureCleanupRef = useRef(createSplitFailureCleanup());
  const { getEngine, readOnly, clearAiFlash, flashAiResult } = options;

  /** AI / 汇总共用的结果落地：AI 追加新节点，label / document 沿用既有路径。 */
  const applyAiOutput = useCallback(
    (engine: CanvasEngine, output: AiRunOutput): Promise<AiRunApplyResult> =>
      applyAiRunOutput(
        {
          getNodeViews: () => engine.getNodeViews(),
          isReadOnly: () => engine.isReadOnly(),
          executeCommands: (commands) => engine.executeCommands(commands),
          // H3：AI 回答先落成真实 Markdown，画布上挂 document 节点而不是把全文塞进 label。
          createResultDoc: async (text) => {
            const rel = await createAiAnswerArticle(text);
            return rel === null ? { ok: false, reason: 'failed' } : { ok: true, docPath: rel };
          },
          writeDocText: (path, text, expectedSha) =>
            useDocSessionStore.getState().writeDocText(path, text, expectedSha),
          invalidateDocPreview: (path) => engine.invalidateDocPreview(path),
          refreshViews: () => engine.refreshViews(),
        },
        output,
      ),
    [],
  );

  const runAiNodeRef = useRef<
    (aiNodeId: string, options?: AiRunOptions) => Promise<AiRunOutcome> | void
  >(() => undefined);
  const runAiNode = useCallback(
    async (aiNodeId: string, options?: AiRunOptions): Promise<AiRunOutcome> => {
      const engine = getEngine();
      if (engine === null) return 'skipped';
      if (readOnly) {
        pushNotice('画布只读，无法执行 AI 节点', 'warning');
        return 'skipped';
      }
      if (
        aiRunnerRef.current !== null ||
        stepRunnerRef.current !== null ||
        routeRunnerRef.current !== null ||
        fetchRunnerRef.current !== null
      ) {
        pushNotice('已有 AI 节点在执行，请先取消', 'warning');
        return 'skipped';
      }
      clearAiFlash();
      let outcome: AiRunOutcome = 'skipped';
      const runner = createAiNodeRunner({
        getDocument: () => engine.getDocument(),
        liveText: (path) => useDocSessionStore.getState().docs.get(path)?.text ?? null,
        readSnapshot: (path) => docApi.read(path),
        aiConfig: useAiChatStore.getState().config,
        systemContext: readSystemContext(engine),
        stream: (request, handlers) => {
          setRunningAi({ nodeId: aiNodeId, requestId: request.requestId });
          return aiApi.chatStream(request, {
            onDelta: (event) => handlers.onDelta(event.text),
            onDone: () => handlers.onDone(),
            onError: (_error, event) => handlers.onError(event.code, event.message),
          });
        },
        cancel: (requestId) => {
          void aiApi.cancel(requestId).catch(() => undefined);
        },
        notice: (message, tone) => pushNotice(message, tone),
        execute: (output) => applyAiOutput(engine, output),
        flash: (nodeId, kind) => flashAiResult(engine, nodeId, kind),
        outcome: (kind) => {
          outcome = kind;
        },
        resultNode: options?.onResultNode,
      });
      aiRunnerRef.current = runner;
      try {
        await runner.start(aiNodeId);
      } finally {
        if (aiRunnerRef.current === runner) {
          aiRunnerRef.current = null;
          setRunningAi(null);
        }
      }
      return outcome;
    },
    [applyAiOutput, clearAiFlash, flashAiResult, getEngine, readOnly],
  );
  runAiNodeRef.current = runAiNode;

  const cancelAiRun = useCallback((): void => {
    const runner = aiRunnerRef.current;
    if (runner === null) return;
    aiRunnerRef.current = null;
    setRunningAi(null);
    runner.cancel();
  }, []);

  const runStepNodeRef = useRef<
    (kind: 'split' | 'merge', nodeId: string, options?: { readonly replace?: boolean }) => Promise<void> | void
  >(() => undefined);
  const cancelStepRun = useCallback((): void => {
    const runner = stepRunnerRef.current;
    if (runner === null) return;
    stepRunnerRef.current = null;
    setRunningAi(null);
    setStepProgress(null);
    runner.cancel();
  }, []);

  const runRouteRef = useRef<(nodeId: string) => Promise<void> | void>(() => undefined);
  const cancelRouteRun = useCallback((): void => {
    const runner = routeRunnerRef.current;
    if (runner === null) return;
    routeRunnerRef.current = null;
    setRunningAi(null);
    runner.cancel();
  }, []);

  const runRoute = useCallback(
    async (nodeId: string): Promise<void> => {
      const engine = getEngine();
      if (engine === null) return;
      if (readOnly) {
        pushNotice('画布只读，无法运行路由', 'warning');
        return;
      }
      if (
        aiRunnerRef.current !== null ||
        stepRunnerRef.current !== null ||
        routeRunnerRef.current !== null ||
        fetchRunnerRef.current !== null
      ) {
        pushNotice('已有 AI 节点在执行，请先取消', 'warning');
        return;
      }
      clearAiFlash();
      engine.setRunOutcome(null);
      const controller = new AbortController();
      const runner: ActiveRunner = { cancel: () => controller.abort() };
      routeRunnerRef.current = runner;
      setRunningAi({ nodeId, requestId: 'route' });
      try {
        const outcome = await runRouteNode(nodeId, {
          isReadOnly: () => engine.isReadOnly(),
          signal: controller.signal,
          readNode: (id) => {
            const node = readRawNode(engine.getDocument().nodes, id);
            if (node === null || typeof node.id !== 'string') return null;
            return {
              id: node.id,
              type: node.type,
              label: node.label,
              text: node.text,
              match: node.match,
              model: node.model,
              dedupe: node.dedupe,
            };
          },
          collectInputs: (id) => {
            const doc = engine.getDocument();
            return {
              fragments: collectRouteInputs(id, doc.nodes, doc.edges),
              targetId: collectRouteTarget(id, doc.nodes, doc.edges).targetId,
            };
          },
          judgeByAi: createRouteAiJudge({
            readConfig: () => useAiChatStore.getState().config,
            stream: (request, handlers) =>
              aiApi.chatStream(request, {
                onDelta: (event) => handlers.onDelta(event.text),
                onDone: () => handlers.onDone(),
                onError: (_error, event) => handlers.onError(event.code, event.message),
              }),
            cancel: (requestId) => {
              void aiApi.cancel(requestId).catch(() => undefined);
            },
          }),
          notice: (message) => pushNotice(message, 'warning'),
          flash: (id, kind) =>
            flashAiResult(engine, id, kind === 'ok' ? 'ok' : 'error'),
          executeCommands: (commands) => {
            engine.executeCommands(commands);
          },
        });
        if (outcome.kind !== 'failed' || outcome.reason !== 'cancelled') {
          const target =
            outcome.kind === 'matched'
              ? readRawNode(engine.getDocument().nodes, outcome.targetNodeId)
              : null;
          const targetLabel = typeof target?.label === 'string' ? target.label : undefined;
          engine.setRunOutcome({ nodeId, outcome, targetLabel });
        }
      } finally {
        if (routeRunnerRef.current === runner) {
          routeRunnerRef.current = null;
          setRunningAi(null);
        }
      }
    },
    [clearAiFlash, flashAiResult, getEngine, readOnly],
  );
  runRouteRef.current = runRoute;

  const runFetchRef = useRef<(nodeId: string) => Promise<void> | void>(() => undefined);
  const cancelFetchRun = useCallback((): void => {
    const runner = fetchRunnerRef.current;
    if (runner === null) return;
    fetchRunnerRef.current = null;
    setRunningAi(null);
    runner.cancel();
  }, []);

  const runFetch = useCallback(
    async (nodeId: string): Promise<void> => {
      const engine = getEngine();
      if (engine === null) return;
      if (readOnly) {
        pushNotice('画布只读，无法运行抓取', 'warning');
        return;
      }
      if (
        aiRunnerRef.current !== null ||
        stepRunnerRef.current !== null ||
        routeRunnerRef.current !== null ||
        fetchRunnerRef.current !== null
      ) {
        pushNotice('已有 AI 节点在执行，请先取消', 'warning');
        return;
      }
      clearAiFlash();
      engine.setRunOutcome(null);
      const controller = new AbortController();
      const runner: ActiveRunner = { cancel: () => controller.abort() };
      fetchRunnerRef.current = runner;
      setRunningAi({ nodeId, requestId: 'fetch' });
      try {
        const outcome = await runFetchNode(nodeId, {
          isReadOnly: () => engine.isReadOnly(),
          signal: controller.signal,
          readNode: (id) => {
            const node = readRawNode(engine.getDocument().nodes, id);
            if (node === null || typeof node.id !== 'string') return null;
            return {
              id: node.id,
              type: node.type,
              url: typeof node.url === 'string' ? node.url : undefined,
            };
          },
          findTarget: (id) => {
            const doc = engine.getDocument();
            return collectRouteTarget(id, doc.nodes, doc.edges);
          },
          fetchUrl: (request) => webApi.fetch(request),
          convert: htmlToArticle,
          notice: (message) => pushNotice(message, 'warning'),
          flash: (id, kind) =>
            flashAiResult(engine, id, kind === 'ok' ? 'ok' : 'error'),
          executeCommands: (commands) => {
            if (!engine.executeCommands(commands)) throw new Error('画布命令执行失败');
          },
        });
        if (outcome.kind !== 'failed' || outcome.reason !== 'cancelled') {
          const target =
            outcome.kind === 'ok'
              ? readRawNode(engine.getDocument().nodes, outcome.targetNodeId)
              : null;
          const targetLabel = typeof target?.label === 'string' ? target.label : undefined;
          engine.setRunOutcome({ nodeId, outcome, targetLabel });
        }
      } finally {
        if (fetchRunnerRef.current === runner) {
          fetchRunnerRef.current = null;
          setRunningAi(null);
        }
      }
    },
    [clearAiFlash, flashAiResult, getEngine, readOnly],
  );
  runFetchRef.current = runFetch;

  const createSplitRunnerFor = useCallback(
    (engine: CanvasEngine, runNodeId: string, onCommitted?: () => void) =>
      createSplitNodeRunner({
      getDocument: () => engine.getDocument(),
      liveText: (path) => useDocSessionStore.getState().docs.get(path)?.text ?? null,
      readSnapshot: (path) => docApi.read(path),
      aiConfig: useAiChatStore.getState().config,
      systemContext: readSystemContext(engine),
      stream: (request, handlers) => {
        setRunningAi({ nodeId: runNodeId, requestId: request.requestId });
        return aiApi.chatStream(request, {
          onDelta: (event) => handlers.onDelta(event.text),
          onDone: () => handlers.onDone(),
          onError: (_error, event) => handlers.onError(event.code, event.message),
        });
      },
      cancel: (requestId) => {
        void aiApi.cancel(requestId).catch(() => undefined);
      },
      notice: (message, tone, signal) => {
        const conflict = splitRerunConflictFromSignal(signal);
        if (conflict !== null) {
          pendingSplitConflictRef.current = conflict;
          return;
        }
        pushNotice(message, tone);
      },
      executeCommands: (commands) => {
        const ok = engine.executeCommands(commands);
        if (ok) onCommitted?.();
        return ok;
      },
      createNodeId: makeNodeId,
      createEdgeId: makeEdgeId,
      occupiedRects: (excludeIds) =>
        engine
          .getNodeViews()
          .filter((view) => !excludeIds.includes(view.id))
          .map((view) => {
            const size = nodeSizeOf(view);
            return { x: view.x, y: view.y, w: size.w, h: size.h };
          }),
      progress: (progress) =>
        setStepProgress({ nodeId: runNodeId, done: progress.done, total: progress.total }),
      flash: (id, kind) => {
        if (kind === 'error') engine.setStepFailed(id, true);
        flashAiResult(engine, id, kind);
      },
    }),
    [flashAiResult],
  );

  const createMergeRunnerFor = useCallback(
    (engine: CanvasEngine, runNodeId: string) =>
      createMergeNodeRunner({
      getDocument: () => engine.getDocument(),
      aiConfig: useAiChatStore.getState().config,
      systemContext: readSystemContext(engine),
      stream: (request, handlers) => {
        setRunningAi({ nodeId: runNodeId, requestId: request.requestId });
        return aiApi.chatStream(request, {
          onDelta: (event) => handlers.onDelta(event.text),
          onDone: () => handlers.onDone(),
          onError: (_error, event) => handlers.onError(event.code, event.message),
        });
      },
      cancel: (requestId) => {
        void aiApi.cancel(requestId).catch(() => undefined);
      },
      notice: (message, tone) => pushNotice(message, tone),
      execute: (output) => applyAiOutput(engine, output),
      readSnapshot: (path) => docApi.read(path),
      flash: (id, kind) => flashAiResult(engine, id, kind),
    }),
    [applyAiOutput, flashAiResult],
  );
  const runStepNode = useCallback(
    async (
      kind: 'split' | 'merge',
      nodeId: string,
      options?: { readonly replace?: boolean },
    ): Promise<void> => {
      const engine = getEngine();
      if (engine === null) return;
      if (readOnly) {
        pushNotice('画布只读，无法执行节点', 'warning');
        return;
      }
      if (
        stepRunnerRef.current !== null ||
        aiRunnerRef.current !== null ||
        routeRunnerRef.current !== null ||
        fetchRunnerRef.current !== null
      ) {
        pushNotice('已有 AI 节点在执行，请先取消', 'warning');
        return;
      }
      clearAiFlash();
      pendingSplitConflictRef.current = null;
      setStepProgress(null);
      setRetryConfirm(null);
      if (kind === 'split') {
        splitFailureCleanupRef.current.collect(engine.getDocument().nodes, nodeId);
      } else {
        splitFailureCleanupRef.current.discard();
      }
      let committed = false;
      const runner =
        kind === 'split'
          ? createSplitRunnerFor(engine, nodeId, () => {
              committed = true;
            })
          : createMergeRunnerFor(engine, nodeId);
      stepRunnerRef.current = runner;
      // 分块模式不发流事件，也要在开始时点亮运行态（卡片切停止钮），否则只有 refine 才有指示。
      setRunningAi({ nodeId, requestId: kind });
      try {
        if (kind === 'split') await runner.start(nodeId, options);
        else await runner.start(nodeId);
      } finally {
        if (stepRunnerRef.current === runner) {
          stepRunnerRef.current = null;
          setRunningAi(null);
          setStepProgress(null);
        }
      }
      if (kind !== 'split') return;
      const conflict = pendingSplitConflictRef.current;
      pendingSplitConflictRef.current = null;
      if (conflict !== null) {
        setSplitConfirm({ nodeId, message: buildSplitRerunConfirmMessage(conflict) });
        return;
      }
      splitFailureCleanupRef.current.finish(committed, (id, failed) => engine.setStepFailed(id, failed));
    },
    [clearAiFlash, createMergeRunnerFor, createSplitRunnerFor, getEngine, readOnly],
  );
  runStepNodeRef.current = runStepNode;

  const confirmSplitRerun = useCallback(async (): Promise<void> => {
    const pending = splitConfirm;
    if (pending === null) return;
    setSplitConfirm(null);
    await runStepNodeRef.current('split', pending.nodeId, { replace: true });
  }, [splitConfirm]);
  const cancelSplitRerun = useCallback((): void => {
    splitFailureCleanupRef.current.discard();
    setSplitConfirm(null);
  }, []);

  const retryStepBlockRef = useRef<(blockId: string) => Promise<void> | void>(() => undefined);
  const retryStepBlockNow = useCallback(
    async (blockId: string): Promise<void> => {
      const engine = getEngine();
      if (engine === null) return;
      if (readOnly) {
        pushNotice('画布只读，无法重试', 'warning');
        return;
      }
      if (
        stepRunnerRef.current !== null ||
        aiRunnerRef.current !== null ||
        routeRunnerRef.current !== null ||
        fetchRunnerRef.current !== null
      ) {
        pushNotice('已有 AI 节点在执行，请先取消', 'warning');
        return;
      }
      clearAiFlash();
      let committed = false;
      const runner = createSplitRunnerFor(engine, blockId, () => {
        committed = true;
      });
      stepRunnerRef.current = runner;
      setRunningAi({ nodeId: blockId, requestId: 'retry' });
      try {
        await runner.retryBlock(blockId);
      } finally {
        if (stepRunnerRef.current === runner) {
          stepRunnerRef.current = null;
          setRunningAi(null);
        }
      }
      finishRetryBlock(committed, blockId, (id, failed) => engine.setStepFailed(id, failed));
    },
    [clearAiFlash, createSplitRunnerFor, getEngine, readOnly],
  );

  /** B2：有下游边时先确认；无下游保持原行为，直接重试。 */
  const retryStepBlock = useCallback(
    async (blockId: string): Promise<void> => {
      const engine = getEngine();
      if (engine === null) return;
      if (readOnly) {
        pushNotice('画布只读，无法重试', 'warning');
        return;
      }
      if (
        stepRunnerRef.current !== null ||
        aiRunnerRef.current !== null ||
        routeRunnerRef.current !== null ||
        fetchRunnerRef.current !== null
      ) {
        pushNotice('已有 AI 节点在执行，请先取消', 'warning');
        return;
      }
      const confirm = retryConfirmForBlock(engine.getDocument().edges, blockId);
      if (confirm !== null) {
        setRetryConfirm(confirm);
        return;
      }
      await retryStepBlockNow(blockId);
    },
    [getEngine, readOnly, retryStepBlockNow],
  );
  retryStepBlockRef.current = retryStepBlock;

  const confirmRetryBlock = useCallback(async (): Promise<void> => {
    const pending = retryConfirm;
    if (pending === null) return;
    setRetryConfirm(null);
    await retryStepBlockNow(pending.nodeId);
  }, [retryConfirm, retryStepBlockNow]);

  const cancelRetryBlock = useCallback((): void => setRetryConfirm(null), []);

  return {
    runningAi,
    stepProgress,
    splitConfirm,
    retryConfirm,
    runAiNode,
    cancelAiRun,
    runStepNode,
    cancelStepRun,
    runRoute,
    cancelRouteRun,
    runFetch,
    cancelFetchRun,
    confirmSplitRerun,
    cancelSplitRerun,
    retryStepBlock,
    confirmRetryBlock,
    cancelRetryBlock,
    runAiNodeRef,
    runStepNodeRef,
    runRouteRef,
    runFetchRef,
    retryStepBlockRef,
  };
}