/**
 * 画布数据流 v2（手动走子）：多 AI 线性链的静态预检与连线改写。
 *
 * 零 React、零 IPC：只读 document 原始节点/连线，沿「AI → AI」直连边向两侧
 * 补齐整条链，判断是否满足单入单出的串行口径，并给出预检卡所需步骤与阻断原因。
 * 连线本身不触发任何计算，只有用户确认后才进入执行。
 *
 * 链的定义：连续若干个由 AI→AI 边直连的 AI 节点。上游素材（文档/提示词/文本）
 * 不是链的步骤，只作为链路头 AI 的输入。结果文本节点在运行时才产生，因此
 * 预检阶段不出现；执行时上游 AI → 结果文本 → 下游 AI 的改写见 chainRelinkCommands。
 */
import type { CanvasCommand } from '#canvas-format';

export type ChainBlockReason =
  | 'readonly'
  | 'not_ai'
  | 'not_found'
  | 'branch'
  | 'cycle'
  | 'no_model'
  | 'empty_input';

export interface ChainAiStep {
  readonly id: string;
  readonly title: string;
  /** 节点自身模型；未指定时回落到全局模型。 */
  readonly model: string;
}

export interface ChainPlanOk {
  readonly ok: true;
  /** 右键触发整链的锚点 AI（可以是链中任一 AI）。 */
  readonly aiNodeId: string;
  /** 从左到右的执行顺序（最多 8 步按预检卡排版，超出仍可运行）。 */
  readonly aiSteps: readonly ChainAiStep[];
  /** aiEdges[i] 连接 aiSteps[i] → aiSteps[i+1]；长度 = aiSteps.length - 1。 */
  readonly aiEdges: readonly string[];
  /** 链路头 AI 唯一的输入边（供首段火焰）；零条或多条素材时为 null。 */
  readonly headInputEdgeId: string | null;
  /** 链路头 AI 的直连素材数（文档/非空提示词/文本）。 */
  readonly inputCount: number;
  /** 素材短标题，供预检卡溯源。 */
  readonly inputTitles: readonly string[];
  /** 无外部素材、仅靠头节点自身指令启动。 */
  readonly promptOnly: boolean;
}

export interface ChainPlanReject {
  readonly ok: false;
  readonly reason: ChainBlockReason;
  readonly message: string;
}

export type ChainPlan = ChainPlanOk | ChainPlanReject;

export interface ChainPlanOptions {
  readonly readOnly: boolean;
  /** 节点未单独指定模型时，runner 会回落到全局模型；空串视为未配置。 */
  readonly defaultModel: string;
}

interface RawNode {
  readonly id: string;
  readonly type: string;
  readonly label: string;
  /** AI 节点的节点指令（runner 侧字段名为 text）。 */
  readonly instruction: string;
  /** 文本节点正文与标签同源（画布把正文存在 label 字段）。 */
  readonly text: string;
  readonly docPath: string;
  readonly model: string;
}

interface RawEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null;
}

function readNode(value: unknown): RawNode | null {
  const raw = asRecord(value);
  if (raw === null || typeof raw.id !== 'string') return null;
  return {
    id: raw.id,
    type: typeof raw.type === 'string' ? raw.type : 'unknown',
    label: typeof raw.label === 'string' ? raw.label : '',
    instruction: typeof raw.text === 'string' ? raw.text : '',
    text: typeof raw.label === 'string' ? raw.label : '',
    docPath: typeof raw.docPath === 'string' ? raw.docPath : '',
    model: typeof raw.model === 'string' ? raw.model : '',
  };
}

function readEdge(value: unknown): RawEdge | null {
  const raw = asRecord(value);
  if (raw === null || typeof raw.id !== 'string') return null;
  const from = asRecord(raw.from);
  const to = asRecord(raw.to);
  if (from === null || to === null) return null;
  if (typeof from.nodeId !== 'string' || typeof to.nodeId !== 'string') return null;
  return { id: raw.id, from: from.nodeId, to: to.nodeId };
}

function titleOf(node: RawNode): string {
  if (node.label.trim() !== '') return node.label.trim();
  return node.type === 'ai' ? 'AI' : node.type;
}

/** 素材标题：文本节点的正文可能很长，只取首行并截断。 */
function truncateTitle(value: string, maxLength = 20): string {
  const firstLine = value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== '');
  if (firstLine === undefined) return '素材';
  return firstLine.length > maxLength ? `${firstLine.slice(0, maxLength)}…` : firstLine;
}

function reject(reason: ChainBlockReason, message: string): ChainPlanReject {
  return { ok: false, reason, message };
}

/**
 * 链路头 AI 的直连素材（与 runner 收集口径一致）：
 * 文档只认 document → AI；提示词方向无关；文本只认 text → AI（不把 AI 出边当成输入）。
 */
function collectMaterials(
  byId: ReadonlyMap<string, RawNode>,
  edges: readonly RawEdge[],
  headId: string,
): { readonly count: number; readonly titles: readonly string[]; readonly inboundEdges: readonly RawEdge[] } {
  const titles: string[] = [];
  const seen = new Set<string>();
  const inboundEdges = edges.filter((edge) => edge.to === headId);
  for (const edge of edges) {
    if (edge.from !== headId && edge.to !== headId) continue;
    const otherId = edge.from === headId ? edge.to : edge.from;
    const node = byId.get(otherId);
    if (node === undefined || seen.has(otherId)) continue;
    if (node.type === 'document' && edge.to === headId && node.docPath !== '') {
      titles.push(node.label.trim() !== '' ? truncateTitle(node.label) : truncateTitle(node.docPath));
    } else if (node.type === 'prompt' && node.instruction.trim() !== '') {
      titles.push(truncateTitle(node.instruction));
    } else if (node.type === 'text' && edge.to === headId && node.text.trim() !== '') {
      titles.push(truncateTitle(node.text));
    } else {
      continue;
    }
    seen.add(otherId);
  }
  return { count: titles.length, titles, inboundEdges };
}

/**
 * 以锚点 AI 为起点向左右补齐整条 AI→AI 链。
 * 每个 AI 至多一条 AI 入边/出边；出现汇合、分支或环即阻断。
 */
export function planChain(
  nodes: readonly unknown[],
  edges: readonly unknown[],
  aiNodeId: string,
  options: ChainPlanOptions,
): ChainPlan {
  if (options.readOnly) return reject('readonly', '画布只读，无法运行整链');
  const byId = new Map<string, RawNode>();
  for (const value of nodes) {
    const node = readNode(value);
    if (node !== null) byId.set(node.id, node);
  }
  const edgeList: RawEdge[] = [];
  for (const value of edges) {
    const edge = readEdge(value);
    if (edge !== null) edgeList.push(edge);
  }

  const anchor = byId.get(aiNodeId);
  if (anchor === undefined) return reject('not_found', '找不到这个节点');
  if (anchor.type !== 'ai') return reject('not_ai', '只有 AI 节点可以作为整链起点');

  const isAi = (id: string): boolean => byId.get(id)?.type === 'ai';
  const aiEdges = edgeList.filter((edge) => isAi(edge.from) && isAi(edge.to));

  const upstreamIds: string[] = [];
  const upstreamEdgeIds: string[] = [];
  const seen = new Set<string>([aiNodeId]);
  let cursor = aiNodeId;
  for (;;) {
    const incoming = aiEdges.filter((edge) => edge.to === cursor);
    if (incoming.length === 0) break;
    if (incoming.length > 1) {
      return reject(
        'branch',
        `「${titleOf(byId.get(cursor) ?? anchor)}」有多条 AI 输入，首版仅支持单链路`,
      );
    }
    const edge = incoming[0];
    if (edge === undefined) break;
    if (seen.has(edge.from)) return reject('cycle', '链路存在环，无法运行');
    const source = byId.get(edge.from);
    if (source === undefined) return reject('not_found', '链路引用了不存在的节点');
    if (aiEdges.filter((entry) => entry.from === source.id).length > 1) {
      return reject('branch', `「${titleOf(source)}」有多条 AI 输出，首版仅支持单链路`);
    }
    seen.add(source.id);
    upstreamIds.unshift(source.id);
    upstreamEdgeIds.unshift(edge.id);
    cursor = source.id;
  }

  const downstreamIds: string[] = [];
  const downstreamEdgeIds: string[] = [];
  cursor = aiNodeId;
  for (;;) {
    const outgoing = aiEdges.filter((edge) => edge.from === cursor);
    if (outgoing.length === 0) break;
    if (outgoing.length > 1) {
      return reject(
        'branch',
        `「${titleOf(byId.get(cursor) ?? anchor)}」有多条 AI 输出，首版仅支持单链路`,
      );
    }
    const edge = outgoing[0];
    if (edge === undefined) break;
    if (seen.has(edge.to)) return reject('cycle', '链路存在环，无法运行');
    const target = byId.get(edge.to);
    if (target === undefined) return reject('not_found', '链路引用了不存在的节点');
    if (aiEdges.filter((entry) => entry.to === target.id).length > 1) {
      return reject('branch', `「${titleOf(target)}」有多条 AI 输入，首版仅支持单链路`);
    }
    seen.add(target.id);
    downstreamIds.push(target.id);
    downstreamEdgeIds.push(edge.id);
    cursor = target.id;
  }

  const aiIds = [...upstreamIds, aiNodeId, ...downstreamIds];
  const aiSteps: ChainAiStep[] = [];
  for (const id of aiIds) {
    const node = byId.get(id);
    if (node === undefined) return reject('not_found', '链路引用了不存在的节点');
    const model = node.model.trim() !== '' ? node.model.trim() : options.defaultModel.trim();
    if (model === '') {
      return reject('no_model', `「${titleOf(node)}」未选择模型，请先在 AI 节点里选一个模型`);
    }
    aiSteps.push({ id, title: titleOf(node), model });
  }

  const headId = aiIds[0] ?? aiNodeId;
  const head = byId.get(headId);
  if (head === undefined) return reject('not_found', '链路引用了不存在的节点');
  const materials = collectMaterials(byId, edgeList, headId);
  const promptOnly = materials.count === 0;
  if (promptOnly && head.instruction.trim() === '') {
    return reject('empty_input', `「${titleOf(head)}」没有输入：写一句要做的事，或接入文档`);
  }

  return {
    ok: true,
    aiNodeId,
    aiSteps,
    aiEdges: [...upstreamEdgeIds, ...downstreamEdgeIds],
    headInputEdgeId: materials.inboundEdges.length === 1 ? materials.inboundEdges[0]?.id ?? null : null,
    inputCount: materials.count,
    inputTitles: materials.titles,
    promptOnly,
  };
}

export interface ChainRelinkInput {
  readonly oldEdgeId: string;
  readonly newEdgeId: string;
  readonly resultNodeId: string;
  readonly nextAiNodeId: string;
}

/**
 * 原子改写：删除上游 AI → 下游 AI 的原始连线，改为「结果文本 → 下游 AI」。
 * 上游 AI → 结果文本的连线已由结果落地一并产生；两段合起来仍是 A → 结果 → B。
 * 单批命令提交，撤销一次即可整体还原。
 */
export function chainRelinkCommands(input: ChainRelinkInput): readonly CanvasCommand[] {
  return [
    { kind: 'removeEdge', id: input.oldEdgeId },
    {
      kind: 'addEdge',
      edge: {
        id: input.newEdgeId,
        from: { nodeId: input.resultNodeId, portId: 'out' },
        to: { nodeId: input.nextAiNodeId, portId: 'in' },
      },
    },
  ];
}