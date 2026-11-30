/**
 * 画布数据流 v1（手动走子）：单 AI 线性链的静态预检。
 *
 * 零 React、零 IPC：只读 document 原始节点/连线，判断以某个 AI 节点为终点的
 * 链路是否满足"单入单出、含且仅含一个 AI"的首版口径，并给出预检卡所需的
 * 步骤与阻断原因。连线本身不触发任何计算，只有用户确认后才进入执行。
 */

export type ChainBlockReason =
  | 'readonly'
  | 'not_ai'
  | 'not_found'
  | 'multi_ai'
  | 'branch'
  | 'cycle'
  | 'unsupported'
  | 'no_model'
  | 'empty_input';

export interface ChainStep {
  readonly id: string;
  readonly type: string;
  readonly title: string;
}

export interface ChainPlanOk {
  readonly ok: true;
  readonly aiNodeId: string;
  readonly aiIndex: number;
  readonly steps: readonly ChainStep[];
  /** 与 steps 相邻边一一对应：edges[i] 连接 steps[i] → steps[i+1]。 */
  readonly edgeIds: readonly string[];
  readonly model: string;
  readonly inputCount: number;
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

const UNSUPPORTED_TYPES = new Set(['split', 'merge', 'route', 'fetch']);

const TYPE_TITLES: Readonly<Record<string, string>> = {
  document: '文档',
  text: '文本',
  prompt: '提示词',
  media: '媒体',
  ai: 'AI',
};

interface RawNode {
  readonly id: string;
  readonly type: string;
  readonly label: string;
  /** AI 节点的节点指令（runner 侧字段名为 text）。 */
  readonly instruction: string;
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
  return TYPE_TITLES[node.type] ?? node.type;
}

function reject(reason: ChainBlockReason, message: string): ChainPlanReject {
  return { ok: false, reason, message };
}

/** 与 runner 同口径：只有文档（需 docPath）与非空提示词节点算外部素材；节点自身指令不算。 */
function countMaterials(
  byId: ReadonlyMap<string, RawNode>,
  edges: readonly RawEdge[],
  aiNodeId: string,
): number {
  let count = 0;
  for (const edge of edges) {
    if (edge.from !== aiNodeId && edge.to !== aiNodeId) {
      // 只统计与 AI 直连的素材；链路更上游的文档由 runner 侧按有向边自行收集。
      continue;
    }
    const otherId = edge.from === aiNodeId ? edge.to : edge.from;
    const other = byId.get(otherId);
    if (other === undefined) continue;
    if (other.type === 'document') count += 1;
    else if (other.type === 'prompt' && other.instruction.trim() !== '') count += 1;
  }
  return count;
}

/**
 * 以 AI 节点为锚点向两侧走链：每一步只允许一条入边/一条出边，
 * 途中再遇到 AI 节点即视为多 AI 串联（首版不支持）。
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
  const inbound = (id: string): readonly RawEdge[] => edgeList.filter((edge) => edge.to === id);
  const outbound = (id: string): readonly RawEdge[] => edgeList.filter((edge) => edge.from === id);

  const ai = byId.get(aiNodeId);
  if (ai === undefined) return reject('not_found', '找不到这个节点');
  if (ai.type !== 'ai') return reject('not_ai', '只有 AI 节点可以作为整链起点');

  const model = ai.model.trim() !== '' ? ai.model.trim() : options.defaultModel.trim();
  if (model === '') return reject('no_model', '未选择模型，请先在 AI 节点里选一个模型');

  const inputCount = countMaterials(byId, edgeList, aiNodeId);
  const promptOnly = inputCount === 0;
  if (promptOnly && ai.instruction.trim() === '') {
    return reject('empty_input', '写一句要做的事，或接入文档');
  }

  const seen = new Set<string>([aiNodeId]);
  const upstream: ChainStep[] = [];
  const downstream: ChainStep[] = [];
  const edgeIds: string[] = [];

  let cursor = aiNodeId;
  for (;;) {
    const incoming = inbound(cursor);
    if (incoming.length === 0) break;
    if (incoming.length > 1) {
      return reject('branch', '链路存在汇合，首版仅支持单入单出');
    }
    const edge = incoming[0];
    if (edge === undefined) break;
    const source = byId.get(edge.from);
    if (source === undefined) return reject('unsupported', '链路引用了不存在的节点');
    if (seen.has(source.id)) return reject('cycle', '链路存在环，无法运行');
    if (source.type === 'ai') return reject('multi_ai', '首版仅支持单个 AI 节点的链路');
    if (UNSUPPORTED_TYPES.has(source.type)) {
      return reject('unsupported', '链路包含暂不支持整链运行的节点');
    }
    if (outbound(source.id).length > 1) {
      return reject('branch', '链路存在分支，首版仅支持单入单出');
    }
    seen.add(source.id);
    upstream.unshift({ id: source.id, type: source.type, title: titleOf(source) });
    edgeIds.unshift(edge.id);
    cursor = source.id;
  }

  cursor = aiNodeId;
  for (;;) {
    const outgoing = outbound(cursor);
    if (outgoing.length === 0) break;
    if (outgoing.length > 1) {
      return reject('branch', '链路存在分支，首版仅支持单入单出');
    }
    const edge = outgoing[0];
    if (edge === undefined) break;
    const target = byId.get(edge.to);
    if (target === undefined) return reject('unsupported', '链路引用了不存在的节点');
    if (seen.has(target.id)) return reject('cycle', '链路存在环，无法运行');
    if (target.type === 'ai') return reject('multi_ai', '首版仅支持单个 AI 节点的链路');
    if (UNSUPPORTED_TYPES.has(target.type)) {
      return reject('unsupported', '链路包含暂不支持整链运行的节点');
    }
    if (inbound(target.id).length > 1) {
      return reject('branch', '链路存在汇合，首版仅支持单入单出');
    }
    seen.add(target.id);
    downstream.push({ id: target.id, type: target.type, title: titleOf(target) });
    edgeIds.push(edge.id);
    cursor = target.id;
  }

  const steps: ChainStep[] = [...upstream, { id: ai.id, type: ai.type, title: titleOf(ai) }, ...downstream];
  return {
    ok: true,
    aiNodeId,
    aiIndex: upstream.length,
    steps,
    edgeIds,
    model,
    inputCount,
    promptOnly,
  };
}