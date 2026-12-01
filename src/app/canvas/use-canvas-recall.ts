/**
 * 全局检索节点接线：索引状态、构建轮询、检索与证据勾选。
 *
 * runner 零 React；本 hook 只负责把 IPC、画布命令与瞬态视图组装起来。
 * 瞬态证据存在内存 Map（按节点 id），命中卡片后由 engine.requestRedraw 重绘；
 * 可写时再经命令写回节点，只读时只留在内存并提示。
 */
import { useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { recallApi } from '../../data/app-api.ts';
import { EmberIpcError, formatUnknownError } from '../../core/errors.ts';
import {
  applyDefaultSelection,
  toggleEvidenceSelection,
} from '../../core/recall/selection.ts';
import type { RecallEvidenceDto, RecallStatusDto } from '../../types/ipc.ts';
import {
  createAddAiNodeCommand,
  createConnectNewNodeCommands,
  createConnectionNodePorts,
  createUpdateAiRefContextCommand,
  createUpdateRecallEvidenceCommand,
  createUpdateRecallQueryCommand,
} from './canvas-interactions.ts';
import { NODE_BOX_SIZE } from './node-size-spec.ts';
import type { CanvasEngine } from './engine.ts';
import type { RecallEvidenceView, RecallRuntimeView } from './recall-node-card.ts';

const POLL_INTERVAL_MS = 800;
const SEARCH_LIMIT = 12;
const EVIDENCE_MAX = 50;

export type RecallNoticeTone = 'info' | 'warning' | 'error';
export type RecallNoticePush = (message: string, tone?: RecallNoticeTone) => void;

interface RecallRuntimeEntry {
  /** 本次检索的瞬态结果；null 表示尚未检索（卡片回退到节点证据）。 */
  results: RecallEvidenceView[] | null;
  searching: boolean;
  error: string | null;
  notice: string | null;
}

export interface CanvasRecall {
  readonly readRuntime: (id: string) => RecallRuntimeView;
  readonly updateQuery: (id: string, query: string) => void;
  readonly search: (id: string) => Promise<void>;
  readonly toggle: (id: string, chunkId: string) => void;
  /** 勾选证据 → 新建下游 AI 节点并写入上下文。 */
  readonly sendToAi: (id: string) => void;
  readonly buildIndex: () => Promise<void>;
  readonly cancelIndex: () => Promise<void>;
  readonly refreshStatus: () => Promise<void>;
}

function emptyEntry(): RecallRuntimeEntry {
  return { results: null, searching: false, error: null, notice: null };
}

function readRecallNode(engine: CanvasEngine, id: string): Record<string, unknown> | null {
  for (const value of engine.getDocument().nodes) {
    if (typeof value !== 'object' || value === null) continue;
    const node = value as Record<string, unknown>;
    if (node.id === id) return node;
  }
  return null;
}

/** 2026-12-02：检索节点右侧已连接的 AI；有则复用，不重复新建。 */
function findDownstreamAi(
  engine: CanvasEngine,
  recallId: string,
): { readonly id: string; readonly meta: Readonly<Record<string, unknown>> } | null {
  const doc = engine.getDocument();
  const aiIds = new Set<string>();
  for (const value of doc.nodes) {
    if (typeof value !== 'object' || value === null) continue;
    const node = value as Record<string, unknown>;
    if (node.type === 'ai' && typeof node.id === 'string') aiIds.add(node.id);
  }
  for (const value of doc.edges) {
    if (typeof value !== 'object' || value === null) continue;
    const edge = value as {
      readonly from?: { readonly nodeId?: unknown };
      readonly to?: { readonly nodeId?: unknown };
    };
    const from = typeof edge.from?.nodeId === 'string' ? edge.from.nodeId : null;
    const to = typeof edge.to?.nodeId === 'string' ? edge.to.nodeId : null;
    const target = from === recallId ? to : to === recallId ? from : null;
    if (target === null || !aiIds.has(target)) continue;
    const node = doc.nodes.find(
      (item) =>
        typeof item === 'object' &&
        item !== null &&
        (item as { readonly id?: unknown }).id === target,
    ) as Record<string, unknown> | undefined;
    const meta =
      typeof node?.meta === 'object' && node.meta !== null
        ? (node.meta as Record<string, unknown>)
        : {};
    return { id: target, meta };
  }
  return null;
}

function readRecallQuery(engine: CanvasEngine, id: string): string {
  const node = readRecallNode(engine, id);
  return typeof node?.query === 'string' ? node.query : '';
}

function readNodeEvidence(engine: CanvasEngine, id: string): readonly RecallEvidenceView[] {
  const node = readRecallNode(engine, id);
  const evidence = node?.evidence;
  return Array.isArray(evidence) ? (evidence as readonly RecallEvidenceView[]) : [];
}

function toEvidenceView(dto: RecallEvidenceDto): RecallEvidenceView {
  const view: RecallEvidenceView = {
    chunkId: dto.chunkId,
    docPath: dto.docPath,
    title: dto.title,
    snippet: dto.snippet,
    score: dto.score,
    selected: false,
  };
  // heading 为 null 时不能留下 `heading: undefined` 的自有属性：
  // schema 用 hasOwn 判定「存在即必须是字符串」，会误判整包证据非法。
  return dto.heading === null || dto.heading === undefined ? view : { ...view, heading: dto.heading };
}

function recallFailure(error: unknown): { readonly code: string; readonly message: string } {
  if (error instanceof EmberIpcError) return { code: error.code, message: error.message };
  return { code: 'E_UNKNOWN', message: formatUnknownError(error, '检索失败') };
}

export function useCanvasRecall(
  sessionRef: RefObject<{ readonly engine: CanvasEngine } | null>,
  push: RecallNoticePush,
): CanvasRecall {
  const statusRef = useRef<RecallStatusDto | null>(null);
  const entriesRef = useRef<Map<string, RecallRuntimeEntry>>(new Map());
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const redraw = useCallback((): void => {
    sessionRef.current?.engine.requestRedraw();
  }, [sessionRef]);

  const entryOf = useCallback((id: string): RecallRuntimeEntry => {
    const entries = entriesRef.current;
    const existing = entries.get(id);
    if (existing !== undefined) return existing;
    const created = emptyEntry();
    entries.set(id, created);
    return created;
  }, []);

  const stopPolling = useCallback((): void => {
    if (pollTimerRef.current === null) return;
    clearInterval(pollTimerRef.current);
    pollTimerRef.current = null;
  }, []);

  const readRuntime = useCallback(
    (id: string): RecallRuntimeView => {
      const entry = entriesRef.current.get(id);
      return {
        status: statusRef.current,
        searching: entry?.searching ?? false,
        error: entry?.error ?? null,
        notice: entry?.notice ?? null,
        evidence: entry?.results ?? undefined,
      };
    },
    [],
  );

  const refreshStatus = useCallback(async (): Promise<void> => {
    try {
      const status = await recallApi.status();
      statusRef.current = status;
      redraw();
    } catch (error) {
      push(`读取索引状态失败：${formatUnknownError(error, '未知错误')}`, 'warning');
    }
  }, [push, redraw]);

  const startPolling = useCallback((): void => {
    if (pollTimerRef.current !== null) return;
    pollTimerRef.current = setInterval(() => {
      void (async () => {
        try {
          const status = await recallApi.status();
          statusRef.current = status;
          if (status.state !== 'building') stopPolling();
        } catch {
          stopPolling();
        } finally {
          redraw();
        }
      })();
    }, POLL_INTERVAL_MS);
  }, [redraw, stopPolling]);

  useEffect(
    () => () => {
      stopPolling();
    },
    [stopPolling],
  );

  const updateQuery = useCallback(
    (id: string, query: string): void => {
      const session = sessionRef.current;
      if (session === null) return;
      if (session.engine.isReadOnly()) {
        push('画布只读，无法保存问题', 'warning');
        return;
      }
      if (!session.engine.executeCommands([createUpdateRecallQueryCommand(id, query)])) {
        push('问题保存失败，请查看画布通知', 'error');
      }
    },
    [push, sessionRef],
  );

  const search = useCallback(
    async (id: string): Promise<void> => {
      const session = sessionRef.current;
      if (session === null) return;
      const engine = session.engine;
      const query = readRecallQuery(engine, id).trim();
      const entry = entryOf(id);

      if (query === '') {
        entry.notice = '先输入问题';
        entry.error = null;
        redraw();
        return;
      }
      const status = statusRef.current;
      if (status !== null && (status.state === 'missing' || status.state === 'error')) {
        entry.notice = '先建立索引';
        entry.error = null;
        redraw();
        return;
      }

      entry.searching = true;
      entry.error = null;
      entry.notice = null;
      redraw();
      try {
        const dto = await recallApi.search({ query, limit: SEARCH_LIMIT });
        const results = applyDefaultSelection(dto.results.map(toEvidenceView)).slice(
          0,
          EVIDENCE_MAX,
        );
        entry.results = results;
        if (engine.isReadOnly()) {
          entry.notice = '库为只读，证据不会保存到画布';
        } else if (!engine.executeCommands([createUpdateRecallEvidenceCommand(id, results)])) {
          push('证据保存失败，请查看画布通知', 'error');
        }
      } catch (error) {
        const failure = recallFailure(error);
        if (failure.code === 'E_RECALL_NOT_INDEXED') {
          entry.error = '索引不存在或已失效，请先建立索引';
          void refreshStatus();
        } else if (failure.code === 'E_RECALL_CORRUPT') {
          entry.error = '索引已损坏，请重建索引';
          void refreshStatus();
        } else {
          entry.error = failure.message;
        }
      } finally {
        entry.searching = false;
        redraw();
      }
    },
    [entryOf, push, redraw, refreshStatus, sessionRef],
  );

  const toggle = useCallback(
    (id: string, chunkId: string): void => {
      const session = sessionRef.current;
      if (session === null) return;
      const engine = session.engine;
      const entry = entryOf(id);
      const current: readonly RecallEvidenceView[] = entry.results ?? readNodeEvidence(engine, id);
      const { items, blocked } = toggleEvidenceSelection(current, chunkId);
      if (blocked) {
        entry.notice = '最多 10 篇，请先取消勾选';
        redraw();
        return;
      }
      entry.results = items.slice(0, EVIDENCE_MAX);
      entry.notice = null;
      if (engine.isReadOnly()) {
        entry.notice = '库为只读，勾选不会保存到画布';
      } else if (!engine.executeCommands([createUpdateRecallEvidenceCommand(id, entry.results)])) {
        push('证据保存失败，请查看画布通知', 'error');
      }
      redraw();
    },
    [entryOf, push, redraw, sessionRef],
  );

  const sendToAi = useCallback(
    (id: string): void => {
      const session = sessionRef.current;
      if (session === null) return;
      const engine = session.engine;
      if (engine.isReadOnly()) {
        push('画布只读，无法新建 AI 节点', 'warning');
        return;
      }
      const entry = entryOf(id);
      const current: readonly RecallEvidenceView[] =
        entry.results ?? readNodeEvidence(engine, id);
      const selected = current.filter((item) => item.selected);
      if (selected.length === 0) {
        entry.notice = '先勾选证据';
        redraw();
        return;
      }
      entry.notice = null;
      const query = readRecallQuery(engine, id).trim();
      // 2026-12-02：勾选证据整理成隐藏参考上下文，只进入 AI 的 system，不显示在提示词里。
      const context = selected
        .map((item, index) => {
          const heading = item.heading === undefined || item.heading === ''
            ? ''
            : ` · ${item.heading}`;
          return `【参考上下文 ${index + 1}】${item.title}${heading}\n来源：${item.docPath}\n${item.snippet}`;
        })
        .join('\n\n');

      const downstream = findDownstreamAi(engine, id);
      if (downstream !== null) {
        if (
          !engine.executeCommands([
            createUpdateAiRefContextCommand(downstream.id, context, selected.length, downstream.meta),
          ])
        ) {
          push('送入 AI 失败，请查看画布通知', 'error');
          return;
        }
        push(`已把 ${selected.length} 篇笔记送入右侧 AI`, 'info');
        redraw();
        return;
      }

      const recallNode = readRecallNode(engine, id);
      const x =
        typeof recallNode?.x === 'number'
          ? recallNode.x + NODE_BOX_SIZE.recall.width + 64
          : NODE_BOX_SIZE.recall.width + 64;
      const y = typeof recallNode?.y === 'number' ? recallNode.y : 0;

      const add = createAddAiNodeCommand(x, y, 'AI · 检索上下文');
      if (add.kind !== 'addNode') return;
      const node = {
        ...add.node,
        ports: createConnectionNodePorts(),
        text: query === '' ? '请基于选中的参考上下文继续工作。' : query,
        meta: { ...add.node.meta, aiRefContext: context, aiRefCount: selected.length },
      };
      const commands = createConnectNewNodeCommands(node, { nodeId: id, portId: 'out' });
      if (!engine.executeCommands(commands)) {
        push('送入 AI 失败，请查看画布通知', 'error');
        return;
      }
      push(`已把 ${selected.length} 篇笔记送入新的 AI 节点`, 'info');
      redraw();
    },
    [entryOf, push, redraw, sessionRef],
  );

  const buildIndex = useCallback(async (): Promise<void> => {
    try {
      const dto = await recallApi.build();
      if (!dto.started) {
        push(dto.reason ?? '索引构建未能启动', 'warning');
        return;
      }
    } catch (error) {
      push(`建立索引失败：${formatUnknownError(error, '未知错误')}`, 'error');
      return;
    }
    await refreshStatus();
    startPolling();
  }, [push, refreshStatus, startPolling]);

  const cancelIndex = useCallback(async (): Promise<void> => {
    try {
      await recallApi.cancel();
    } catch (error) {
      push(`取消索引构建失败：${formatUnknownError(error, '未知错误')}`, 'error');
      return;
    }
    stopPolling();
    await refreshStatus();
    startPolling();
  }, [push, refreshStatus, startPolling, stopPolling]);

  return {
    readRuntime,
    updateQuery,
    search,
    toggle,
    sendToAi,
    buildIndex,
    cancelIndex,
    refreshStatus,
  };
}