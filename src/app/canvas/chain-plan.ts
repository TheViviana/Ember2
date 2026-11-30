/**
 * 画布数据流 v2（手动走子）：多 AI 线性链的静态预检与连线改写。
 *
 * 零 React、零 IPC：只读 document 原始节点/连线，沿「AI → AI」直连边或
 * 「AI → 系统结果文本 → AI」穿透边补齐整条链，判断是否满足单入单出的串行口径。
 * 连线本身不触发任何计算，只有用户确认后才进入执行。
 *
 * 穿透只认系统产物：结果文本节点的 meta.generatedBy 必须等于上游 AI 的 id；
 * 用户手工放入的普通文本节点（无标记/标记不匹配）会让链在此断开。
 * 每次执行的旧结果不覆盖：改接新结果并把旧节点灰化为历史版本，见 chainRelinkCommands。
 */
import type { CanvasCommand } from '#canvas-format';

export type ChainBlockReason =
  | 'readonly'
  | 'not_ai'
  | 'not_found'
  | 'branch'
  | 'cycle'
  | 'multi_input'
  | 'no_model'
  | 'empty_input';

export interface ChainAiStep {
  readonly id: string;
  readonly title: string;
  /** 节点自身模型；未指定时回落到全局模型。 */
  readonly model: string;
}

/** 相邻两个 AI 之间的链路段。 */
export interface ChainLink {
  readonly fromAiId: string;
  readonly toAiId: string;
  /** 需要替换的旧边：直连时是 A→B；穿透时是 结果文本→B。 */
  readonly edgeId: string;
  /** 穿透经过的系统结果节点 id；直连为 null。 */
  readonly viaNodeId: string | null;
  /** 穿透节点的 generatedAt（升级历史版本时保留原时间）。 */
  readonly viaGeneratedAt: string | null;
}

export interface ChainPlanOk {
  readonly ok: true;
  /** 右键触发整链的锚点 AI（可以是链中任一 AI）。 */
  readonly aiNodeId: string;
  /** 从左到右的执行顺序。 */
  readonly aiSteps: readonly ChainAiStep[];
  /** aiLinks[i] 连接 aiSteps[i] → aiSteps[i+1]；长度 = aiSteps.length - 1。 */
  readonly aiLinks: readonly ChainLink[];
  /** 链路头 AI 唯一的输入边（供首段火焰）；零条或多条素材时为 null。 */
  readonly headInputEdgeId: string | null;
  /** 链路头 AI 的直连素材数（文档/非空提示词/文本）。 */
  readonly inputCount: number;
  /** 素材短标题，供预检卡溯源。 */
  readonly inputTitles: readonly string[];
  /** 无外部素材、仅靠头节点自身指令启动。 */
  readonly promptOnly: boolean;
  /**
   * 看似在长链里、实际只跑当前一步：上游隔着普通文本/文档，或结果来源标记不匹配。
   * 预检卡据此显示中性提示，避免用户误以为整链在跑。
   */
  readonly singleStepHint: boolean;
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

/** 历史版本结果相对原位的推移量（像素）：向左上微移，避开当前结果链路。 */
export const CHAIN_HISTORY_NUDGE = { dx: -16, dy: -16 } as const;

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
  /** 系统产出的结果节点：生成它的 AI 节点 id。 */
  readonly generatedBy: string;
  readonly generatedAt: string;
  /** 已被重跑取代的历史版本。 */
  readonly historical: boolean;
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
  const meta = asRecord(raw.meta);
  return {
    id: raw.id,
    type: typeof raw.type === 'string' ? raw.type : 'unknown',
    label: typeof raw.label === 'string' ? raw.label : '',
    instruction: typeof raw.text === 'string' ? raw.text : '',
    text: typeof raw.label === 'string' ? raw.label : '',
    docPath: typeof raw.docPath === 'string' ? raw.docPath : '',
    model: typeof raw.model === 'string' ? raw.model : '',
    generatedBy:
      meta !== null && typeof meta.generatedBy === 'string' ? meta.generatedBy : '',
    generatedAt:
      meta !== null && typeof meta.generatedAt === 'string' ? meta.generatedAt : '',
    historical: meta !== null && meta.historical === true,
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
 * 枚举所有可走的链路段：
 * - 直连：A→B 的 AI 边；
 * - 穿透：A→R→B，且 R 是 text、meta.generatedBy === A、R 恰好单入（来自 A）单出（到 B）。
 * 手工文本/标记不匹配/多入多出的结果节点都不会成为链路段，链在这里断开。
 */
function collectLinks(
  byId: ReadonlyMap<string, RawNode>,
  edges: readonly RawEdge[],
): readonly ChainLink[] {
  const isAi = (id: string): boolean => byId.get(id)?.type === 'ai';
  const links: ChainLink[] = [];
  for (const edge of edges) {
    if (!isAi(edge.from) || !isAi(edge.to)) continue;
    links.push({
      fromAiId: edge.from,
      toAiId: edge.to,
      edgeId: edge.id,
      viaNodeId: null,
      viaGeneratedAt: null,
    });
  }
  for (const node of byId.values()) {
    if (node.type !== 'text' || node.generatedBy === '' || node.historical) continue;
    const source = byId.get(node.generatedBy);
    if (source === undefined || source.type !== 'ai') continue;
    const inbound = edges.filter((edge) => edge.to === node.id);
    const outbound = edges.filter((edge) => edge.from === node.id);
    if (inbound.length !== 1 || outbound.length !== 1) continue;
    if (inbound[0]?.from !== source.id) continue;
    const target = outbound[0]?.to ?? '';
    if (!isAi(target)) continue;
    links.push({
      fromAiId: source.id,
      toAiId: target,
      edgeId: outbound[0]?.id ?? '',
      viaNodeId: node.id,
      viaGeneratedAt: node.generatedAt === '' ? null : node.generatedAt,
    });
  }
  return links;
}

/**
 * 单步预检的中性提示判定：锚点 AI 的上游如果是被上游 AI 喂过的文本/文档，
 * 或带 generatedBy 的结果文本（标记不匹配/非单入），说明它看起来在长链里但链已断。
 * 单纯接一份素材文档（库里的文档、无 AI 上游）不算"看似长链"。
 */
function looksLikeBrokenChain(
  byId: ReadonlyMap<string, RawNode>,
  edges: readonly RawEdge[],
  anchorId: string,
): boolean {
  const inbound = edges.filter((edge) => edge.to === anchorId);
  for (const edge of inbound) {
    const other = byId.get(edge.from);
    if (other === undefined) continue;
    if (other.type !== 'text' && other.type !== 'document') continue;
    if (other.type === 'text' && other.generatedBy !== '') return true;
    const fedByAi = edges.some(
      (entry) => entry.to === other.id && byId.get(entry.from)?.type === 'ai',
    );
    if (fedByAi) return true;
  }
  return false;
}

/**
 * 以锚点 AI 为起点向左右补齐整条链。
 * 多个 AI 入边/出边、或任一 AI 有多条入边（含素材）都判定不满足首版单输入口径。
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

  const links = collectLinks(byId, edgeList);

  const upstreamIds: string[] = [];
  const upstreamLinks: ChainLink[] = [];
  const seen = new Set<string>([aiNodeId]);
  let cursor = aiNodeId;
  for (;;) {
    const incoming = links.filter((link) => link.toAiId === cursor);
    if (incoming.length === 0) break;
    if (incoming.length > 1) {
      return reject(
        'branch',
        `「${titleOf(byId.get(cursor) ?? anchor)}」有多条 AI 输入，首版仅支持单链路`,
      );
    }
    const link = incoming[0];
    if (link === undefined) break;
    if (seen.has(link.fromAiId)) return reject('cycle', '链路存在环，无法运行');
    const source = byId.get(link.fromAiId);
    if (source === undefined) return reject('not_found', '链路引用了不存在的节点');
    if (links.filter((entry) => entry.fromAiId === source.id).length > 1) {
      return reject('branch', `「${titleOf(source)}」有多条 AI 输出，首版仅支持单链路`);
    }
    seen.add(source.id);
    upstreamIds.unshift(source.id);
    upstreamLinks.unshift(link);
    cursor = source.id;
  }

  const downstreamIds: string[] = [];
  const downstreamLinks: ChainLink[] = [];
  cursor = aiNodeId;
  for (;;) {
    const outgoing = links.filter((link) => link.fromAiId === cursor);
    if (outgoing.length === 0) break;
    if (outgoing.length > 1) {
      return reject(
        'branch',
        `「${titleOf(byId.get(cursor) ?? anchor)}」有多条 AI 输出，首版仅支持单链路`,
      );
    }
    const link = outgoing[0];
    if (link === undefined) break;
    if (seen.has(link.toAiId)) return reject('cycle', '链路存在环，无法运行');
    const target = byId.get(link.toAiId);
    if (target === undefined) return reject('not_found', '链路引用了不存在的节点');
    if (links.filter((entry) => entry.toAiId === target.id).length > 1) {
      return reject('branch', `「${titleOf(target)}」有多条 AI 输入，首版仅支持单链路`);
    }
    seen.add(target.id);
    downstreamIds.push(target.id);
    downstreamLinks.push(link);
    cursor = target.id;
  }

  const aiIds = [...upstreamIds, aiNodeId, ...downstreamIds];
  const aiSteps: ChainAiStep[] = [];
  for (const id of aiIds) {
    const node = byId.get(id);
    if (node === undefined) return reject('not_found', '链路引用了不存在的节点');
    // 首版口径：每个 AI 只允许一条入边，多输入必须显式阻断并在预检卡说明。
    const inboundCount = edgeList.filter((edge) => edge.to === id).length;
    if (inboundCount > 1) {
      return reject(
        'multi_input',
        `「${titleOf(node)}」有 ${inboundCount} 条入边；首版仅支持单输入，请只保留一条连线`,
      );
    }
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
    aiLinks: [...upstreamLinks, ...downstreamLinks],
    headInputEdgeId: materials.inboundEdges.length === 1 ? materials.inboundEdges[0]?.id ?? null : null,
    inputCount: materials.count,
    inputTitles: materials.titles,
    promptOnly,
    singleStepHint: aiIds.length === 1 && looksLikeBrokenChain(byId, edgeList, aiNodeId),
  };
}

export interface ChainRelinkArchive {
  readonly nodeId: string;
  /** 旧 meta 快照；追加 historical:true 后整体写回。 */
  readonly meta: Readonly<Record<string, unknown>>;
  readonly dx: number;
  readonly dy: number;
}

export interface ChainRelinkInput {
  readonly oldEdgeId: string;
  readonly newEdgeId: string;
  readonly resultNodeId: string;
  readonly nextAiNodeId: string;
  /** 穿透旧结果时：推离原位 + 持久化历史版本标记（与改线同批原子提交）。 */
  readonly archive?: ChainRelinkArchive;
}

/**
 * 原子改写单段链路：
 * - 直连：删除 A→B，新增 新结果→B；
 * - 穿透：删除 旧结果→B，新增 新结果→B，并把旧结果微移 + meta.historical=true。
 * 全部命令一批提交，撤销一次整体还原（含位置与 meta）。
 */
export function chainRelinkCommands(input: ChainRelinkInput): readonly CanvasCommand[] {
  const commands: CanvasCommand[] = [];
  if (input.archive !== undefined) {
    commands.push({
      kind: 'move',
      entries: [{ id: input.archive.nodeId, dx: input.archive.dx, dy: input.archive.dy }],
    });
    commands.push({
      kind: 'updateNode',
      id: input.archive.nodeId,
      changes: { meta: { ...input.archive.meta, historical: true } },
    });
  }
  commands.push({ kind: 'removeEdge', id: input.oldEdgeId });
  commands.push({
    kind: 'addEdge',
    edge: {
      id: input.newEdgeId,
      from: { nodeId: input.resultNodeId, portId: 'out' },
      to: { nodeId: input.nextAiNodeId, portId: 'in' },
    },
  });
  return commands;
}