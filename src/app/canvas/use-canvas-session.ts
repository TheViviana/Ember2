/**
 * 画布挂载会话：打开 / 切换 / 关闭画布、冲突处理与致命错误状态。
 *
 * 从 CanvasView.tsx 物理拆出：只搬移生命周期编排，不改任何状态流转与命令语义。
 * 外层仍持有 sessionRef / readOnly（useCanvasEditing 需要先于本 hook 使用），
 * 本 hook 负责 guard、串行队列、挂载/卸载副作用与冲突解析。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import type { CanvasAiOutput } from '#canvas-format';
import { pushNotice } from '../stores/notice-store';
import { useDocSessionStore } from '../stores/doc-session-store';
import { useVaultIndexStore } from '../stores/vault-index-store';
import { formatUnknownError } from '../../core/errors.ts';
import {
  resolveCanvasConflictAfterInspection,
  type CanvasOpenResult,
} from './document-controller.ts';
import { CanvasEngine } from './engine.ts';
import type { CanvasDocumentStore, CanvasEngineEvent, CanvasNotice } from './engine.ts';
import { classifyCanvasOpen } from './canvas-open.ts';
import { createCanvasSwitchDisposer } from './lifecycle.ts';
import type { CanvasEngineRegistry } from './registry.ts';
import { createCanvasMountGuard } from './view-sync.ts';
import { startSplitPreviewProjection } from './split-preview-projection.ts';
import { dispatchNodeRun } from './node-run-dispatch.ts';
import { useCanvasRecall } from './use-canvas-recall.ts';
import { createUpdateSplitConfigCommand } from './canvas-interactions.ts';
import { healMediaNodeLabels } from './media-node-labels.ts';
import { findPromptAiNode } from './ai-node-execution.ts';
import type { CanvasAiRuns } from './use-canvas-ai-runs.ts';
import type { CanvasEditState, CanvasModelPickerState } from './CanvasMenus.tsx';

const SWITCH_FLUSH_TIMEOUT_MS = 5000;

export interface MountedSession {
  readonly canvasId: string;
  readonly engine: CanvasEngine;
  unsubscribe: () => void;
}

export interface UseCanvasSessionOptions {
  readonly active: boolean;
  readonly canvasId: string | null;
  readonly store: CanvasDocumentStore;
  readonly registry: CanvasEngineRegistry;
  /** 切换失败时把 UI 恢复到仍挂载的画布。 */
  readonly onSwitchFailure: (canvasId: string) => void;
  readonly hostRef: RefObject<HTMLDivElement | null>;
  readonly sessionRef: RefObject<MountedSession | null>;
  readonly setReadOnly: (readOnly: boolean) => void;
  readonly setEditing: Dispatch<SetStateAction<CanvasEditState | null>>;
  readonly setModelPicker: Dispatch<SetStateAction<CanvasModelPickerState | null>>;
  readonly handleEngineEvent: (event: CanvasEngineEvent, engine: CanvasEngine) => void;
  readonly onOpenReadMode?: (payload: {
    readonly docPath: string;
    readonly title: string;
    readonly sourceNodeId: string;
  }) => void;
  readonly runAiNodeRef: CanvasAiRuns['runAiNodeRef'];
  readonly runStepNodeRef: CanvasAiRuns['runStepNodeRef'];
  readonly runRouteRef: CanvasAiRuns['runRouteRef'];
  readonly runFetchRef: CanvasAiRuns['runFetchRef'];
  readonly retryStepBlockRef: CanvasAiRuns['retryStepBlockRef'];
  readonly cancelAiRun: CanvasAiRuns['cancelAiRun'];
  readonly cancelStepRun: CanvasAiRuns['cancelStepRun'];
  readonly cancelRouteRun: CanvasAiRuns['cancelRouteRun'];
  readonly cancelFetchRun: CanvasAiRuns['cancelFetchRun'];
  readonly updateAiNodeText: (id: string, text: string) => boolean;
  readonly updateAiNodeOutput: (id: string, output: CanvasAiOutput) => void;
  readonly updateRouteMatch: (id: string, match: 'keyword' | 'ai') => void;
  readonly updateRouteText: (id: string, text: string) => boolean;
  readonly updateFetchUrl: (id: string, url: string) => void;
}

export interface UseCanvasSessionResult {
  readonly fatalCanvas: { readonly code: string; readonly message: string } | null;
  readonly nodeCount: number;
  readonly canvasStatus: CanvasNotice | null;
  readonly resolvingConflict: 'keep-local' | 'accept-external' | null;
  /** 重试打开：清掉致命态并递增 tick 重新触发挂载。 */
  readonly retryCanvasOpen: () => void;
  readonly deactivateSession: (session: MountedSession) => Promise<boolean>;
  readonly handleConflictAction: (action: 'keep-local' | 'accept-external') => void;
}

function noticeTone(notice: CanvasNotice): 'info' | 'warning' | 'error' {
  if (notice.code === 'E_SCHEMA' || notice.code === 'E_PRECISION') return 'warning';
  if (notice.code === 'E_CONFLICT' || notice.code === 'E_SAVE_FAILED') return 'error';
  return 'info';
}

export function useCanvasSession(options: UseCanvasSessionOptions): UseCanvasSessionResult {
  const {
    active,
    canvasId,
    store,
    registry,
    onSwitchFailure,
    hostRef,
    sessionRef,
    setReadOnly,
    setEditing,
    setModelPicker,
    handleEngineEvent,
    onOpenReadMode,
    runAiNodeRef,
    runStepNodeRef,
    runRouteRef,
    runFetchRef,
    retryStepBlockRef,
    cancelAiRun,
    cancelStepRun,
    cancelRouteRun,
    cancelFetchRun,
    updateAiNodeText,
    updateAiNodeOutput,
    updateRouteMatch,
    updateRouteText,
    updateFetchUrl,
  } = options;

  const guardRef = useRef(createCanvasMountGuard());
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  /* 全局检索：状态缓存、检索与证据勾选；engine 创建早于回调引用时经稳定回调转调。 */
  const {
    readRuntime: readRecallRuntime,
    updateQuery: updateRecallQuery,
    search: runRecall,
    toggle: toggleRecallEvidence,
    sendToAi: sendRecallToAi,
    buildIndex: buildRecallIndex,
    cancelIndex: cancelRecallIndex,
    refreshStatus: refreshRecallStatus,
  } = useCanvasRecall(sessionRef, pushNotice);
  /* 4.0：致命打开错误就地面板；retryTick 递增即重新触发挂载 effect。 */
  const [fatalCanvas, setFatalCanvas] = useState<{ code: string; message: string } | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [nodeCount, setNodeCount] = useState(1);
  const [canvasStatus, setCanvasStatus] = useState<CanvasNotice | null>(null);
  const [resolvingConflict, setResolvingConflict] = useState<
    'keep-local' | 'accept-external' | null
  >(null);

  const enqueue = useCallback((task: () => Promise<void>): void => {
    queueRef.current = queueRef.current.then(task, task).catch((error: unknown) => {
      pushNotice(`画布切换失败：${formatUnknownError(error, '未知画布错误')}`, 'error');
    });
  }, []);

  const deactivateSession = useCallback(
    async (session: MountedSession): Promise<boolean> => {
      const disposer = createCanvasSwitchDisposer({
        lockInteraction: () => {
          session.engine.lockInteraction();
        },
        resumeInteraction: () => {
          session.engine.resumeInteraction();
        },
        beforeFlush: () => session.engine.flushPending(),
        flush: () => store.flush({ timeoutMs: SWITCH_FLUSH_TIMEOUT_MS }),
        dispose: async () => {
          session.unsubscribe();
          if (sessionRef.current === session) sessionRef.current = null;
          await session.engine.dispose();
        },
      });
      try {
        await disposer();
        setReadOnly(false);
        setCanvasStatus(null);
        setResolvingConflict(null);
        return true;
      } catch (error: unknown) {
        pushNotice(`画布保存失败，已留在当前画布：${formatUnknownError(error, '未知画布错误')}`, 'error');
        return false;
      }
    },
    [setReadOnly, sessionRef, store],
  );

  const handleConflictAction = useCallback(
    (action: 'keep-local' | 'accept-external'): void => {
      const engine = sessionRef.current?.engine;
      if (engine === undefined) {
        pushNotice('画布尚未就绪，无法处理冲突', 'warning');
        return;
      }
      setResolvingConflict(action);
      void (async () => {
        try {
          const result = await resolveCanvasConflictAfterInspection(engine, action);
          if (!result.ok) pushNotice(result.reason, 'error');
        } catch (error: unknown) {
          pushNotice(`冲突处理失败：${formatUnknownError(error, '未知画布错误')}`, 'error');
        } finally {
          if (sessionRef.current?.engine === engine) {
            setReadOnly(engine.isReadOnly());
            setCanvasStatus(engine.getCanvasStatus());
            setResolvingConflict(null);
          }
        }
      })();
    },
    [sessionRef, setReadOnly],
  );

  const mountSession = useCallback(
    async (targetId: string, runId: number, host: HTMLElement): Promise<void> => {
      setEditing(null);
      setModelPicker(null);
      let opened: CanvasOpenResult;
      try {
        opened = await store.open(targetId);
      } catch (error: unknown) {
        if (guardRef.current.isCurrent(runId)) {
          const message = formatUnknownError(error, '未知画布错误');
          pushNotice(`打开画布失败：${message}`, 'error');
          setFatalCanvas({ code: 'E_OPEN_FAILED', message });
        }
        return;
      }
      if (!guardRef.current.isCurrent(runId)) return;

      const classification = classifyCanvasOpen(opened);
      if (classification.kind === 'missing') {
        setReadOnly(false);
        pushNotice('画布不存在，请刷新清单', 'warning');
        return;
      }
      if (classification.kind === 'fatal') {
        setReadOnly(false);
        pushNotice(`画布无法打开（${classification.code}）：${classification.message}`, 'error');
        setFatalCanvas({ code: classification.code, message: classification.message });
        return;
      }
      setFatalCanvas(null);

      const docSource = {
        readLiveText: (path: string) => useDocSessionStore.getState().docs.get(path)?.text ?? null,
        readSnapshot: (path: string) => useDocSessionStore.getState().readDocSnapshot(path),
      };
      const engine = new CanvasEngine({
        host,
        store,
        canvasId: targetId,
        registry,
        initialOpen: opened,
        // CR-20261119-05：已打开编辑器的 live text 优先，否则 vault_read 只读快照。
        docSource,
        // CR-20261121-56：卡片出链/反链（wiki 语义；索引未就绪返回 null，整行隐藏）。
        // CR-20261121-59：提示词右下角「开始」钮 → 找所连 AI 节点执行（未连接给出指引）。
        // 经 ref 调用（runAiNode 声明在本回调之后，避免 TDZ）。
        onRunPrompt: (promptId) => {
          const sessionNow = sessionRef.current;
          if (sessionNow === null) return;
          const raw = sessionNow.engine.getDocument();
          const aiNodeId = findPromptAiNode(raw.nodes, raw.edges, promptId);
          if (aiNodeId === null) {
            pushNotice('提示词未连接到 AI 节点：先把提示词节点连到一个 AI 节点', 'warning');
            return;
          }
          void runAiNodeRef.current(aiNodeId);
        },
        readDocLinkCounts: (path) => {
          const index = useVaultIndexStore.getState().linkIndex;
          if (index === null) return null;
          const entry = index.entries.get(path);
          return {
            out: entry === undefined ? 0 : new Set(entry.targets).size,
            back: index.backlinks.get(path)?.length ?? 0,
          };
        },
        onUpdateAiText: updateAiNodeText,
        onUpdateAiOutput: updateAiNodeOutput,
        onRunAi: (id) => { void runAiNodeRef.current(id); },
        onRunSplit: (id) => { void runStepNodeRef.current('split', id); }, onRunMerge: (id) => { void runStepNodeRef.current('merge', id); }, onRunNode: (id, type) => { dispatchNodeRun(type, id, { route: (nodeId) => { void runRouteRef.current(nodeId); }, fetch: (nodeId) => { void runFetchRef.current(nodeId); }, recall: (nodeId) => { void runRecall(nodeId); } }); },
        onUpdateRouteMatch: updateRouteMatch,
        onUpdateRouteText: updateRouteText,
        onUpdateFetchUrl: updateFetchUrl,
        onCancelRun: (kind) => { if (kind === 'ai') cancelAiRun(); else if (kind === 'route') cancelRouteRun(); else if (kind === 'fetch') cancelFetchRun(); else cancelStepRun(); },
        onRetryBlock: (id) => { void retryStepBlockRef.current(id); },
        readRecallRuntime,
        onRecallQuery: updateRecallQuery,
        onRecallSearch: (id) => { void runRecall(id); },
        onRecallToggle: toggleRecallEvidence,
        onRecallBuildIndex: () => { void buildRecallIndex(); },
        onRecallCancelIndex: () => { void cancelRecallIndex(); },
        onRecallSendToAi: sendRecallToAi,
        onUpdateSplitConfig: (id, patch) => {
          const sessionNow = sessionRef.current;
          if (sessionNow === null || sessionNow.engine.isReadOnly()) {
            pushNotice('画布只读，无法修改分块设置', 'warning');
            return;
          }
          if (!sessionNow.engine.executeCommands([createUpdateSplitConfigCommand(id, patch)])) {
            pushNotice('分块设置保存失败，请查看画布通知', 'error');
          }
        },
        onOpenReadMode,
      });
      const session: MountedSession = {
        canvasId: targetId,
        engine,
        unsubscribe: () => undefined,
      };
      const offNotices = engine.subscribeCanvasNotices((notice) => {
        setReadOnly(engine.isReadOnly());
        setCanvasStatus(engine.getCanvasStatus());
        pushNotice(notice.message, noticeTone(notice));
      });
      const syncNodeCount = () => setNodeCount(engine.getDocument().nodes.length);
      const offDocument = engine.subscribeDocumentChanges(syncNodeCount);
      const offEvents = engine.subscribeEngineEvents((event) => {
        handleEngineEvent(event, engine);
      });
      const stopSplitPreviews = startSplitPreviewProjection(engine, docSource);
      session.unsubscribe = () => {
        offNotices();
        offDocument();
        offEvents();
        stopSplitPreviews();
      };
      sessionRef.current = session;
      setReadOnly(classification.readOnly);
      setCanvasStatus(engine.getCanvasStatus());
      setResolvingConflict(null);

      try {
        await engine.mount();
      } catch (error: unknown) {
        session.unsubscribe();
        if (sessionRef.current === session) sessionRef.current = null;
        setReadOnly(false);
        setCanvasStatus(null);
        const message = formatUnknownError(error, '未知画布错误');
        pushNotice(`画布挂载失败：${message}`, 'error');
        setFatalCanvas({ code: 'E_MOUNT_FAILED', message });
        return;
      }

      if (!guardRef.current.isCurrent(runId)) {
        // 过期挂载：只清理本实例；registry token 不匹配，不会注销新实例。
        if (sessionRef.current === session) sessionRef.current = null;
        session.unsubscribe();
        await engine.dispose();
        return;
      }
      setReadOnly(engine.isReadOnly());
      setCanvasStatus(engine.getCanvasStatus());
      syncNodeCount(); // mount 前文档为空；挂载后重算，避免空态提示盖在节点上。
      // 旧画布兼容：把内容哈希占位 label 修成阅读记录标题（只改占位，不动用户命名）。
      void healMediaNodeLabels(engine).catch(() => undefined);
      void refreshRecallStatus();
    },
    [
      store, registry, handleEngineEvent, onOpenReadMode, setEditing, setModelPicker, sessionRef, setReadOnly,
      runAiNodeRef, runStepNodeRef, runRouteRef,
      runFetchRef, retryStepBlockRef, cancelAiRun, cancelStepRun, cancelRouteRun, cancelFetchRun,
      updateAiNodeText, updateAiNodeOutput, updateRouteMatch, updateRouteText, updateFetchUrl,
      readRecallRuntime, updateRecallQuery, runRecall, toggleRecallEvidence, sendRecallToAi, buildRecallIndex,
      cancelRecallIndex, refreshRecallStatus,
    ],
  );

  useEffect(() => {
    const host = hostRef.current;
    if (host === null) return;
    const runId = guardRef.current.begin();

    enqueue(async () => {
      if (!guardRef.current.isCurrent(runId)) return;
      const session = sessionRef.current;
      if (session !== null && (!active || session.canvasId !== canvasId)) {
        const ok = await deactivateSession(session);
        if (!ok) {
          onSwitchFailure(session.canvasId);
          return;
        }
      }
      if (!guardRef.current.isCurrent(runId)) return;
      if (!active || canvasId === null) {
        setFatalCanvas(null);
        return;
      }
      if (sessionRef.current !== null) return;
      await mountSession(canvasId, runId, host);
    });
  }, [active, canvasId, enqueue, deactivateSession, mountSession, onSwitchFailure, retryTick, hostRef, sessionRef]);

  useEffect(
    () => () => {
      guardRef.current.invalidate();
      const session = sessionRef.current;
      sessionRef.current = null;
      if (session !== null) {
        session.unsubscribe();
        void session.engine.dispose().catch((error: unknown) => {
          pushNotice(`画布清理失败：${formatUnknownError(error, '未知画布错误')}`, 'error');
        });
      }
    },
    [sessionRef],
  );

  const retryCanvasOpen = useCallback((): void => {
    setFatalCanvas(null);
    setRetryTick((tick) => tick + 1);
  }, []);

  return {
    fatalCanvas,
    nodeCount,
    canvasStatus,
    resolvingConflict,
    retryCanvasOpen,
    deactivateSession,
    handleConflictAction,
  };
}
