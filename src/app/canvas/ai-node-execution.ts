/**
 * CR-20261121-53：AI 节点执行的前置纯逻辑——邻居收集与消息构造（零 DOM / 零 IPC）。
 *
 * 文档只认「文档 → AI」为素材；AI 出边不写入任何既有文档或文本节点，结果恒为新节点。
 * 提示词节点=指令（方向无关，按连线顺序拼接，空提示词跳过）；无素材时节点指令直接
 * 作为独立生成器的输入，只有指令与素材皆空才算空输入。
 */
import { composeSystemPrompt } from '../../features/ai/system-prompt.ts';
import type { CanvasAiOutput } from '#canvas-format';

export interface AiNeighborDoc {
  readonly nodeId: string;
  readonly docPath: string;
  readonly label: string;
}

/** 上游 AI 落地为文本节点后的输入：人可手动改这段正文再触发下游。 */
export interface AiNeighborText {
  readonly nodeId: string;
  /** 文本节点正文（画布把正文存在 label 字段）。 */
  readonly content: string;
}

export interface AiNeighborCollect {
  readonly docs: readonly AiNeighborDoc[];
  /** 非空提示词正文列表（按连线顺序）。 */
  readonly prompts: readonly string[];
  /** 「文本 → AI」方向直连的文本节点正文（只认入边，AI 自己的出边结果不算输入）。 */
  readonly texts: readonly AiNeighborText[];
  /** AI 节点已选模型；未选择为 null。 */
  readonly model: string | null;
  /** 结构化输出形态；缺省 text。 */
  readonly output: CanvasAiOutput;
  /** 2026-12-02：检索节点送入的隐藏参考上下文（meta.aiRefContext）；没有为 null。 */
  readonly refContext: string | null;
}

type RawRecord = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is RawRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function endpointNodeId(value: unknown): string | null {
  if (!isRecord(value)) return null;
  const nodeId = value.nodeId;
  return typeof nodeId === 'string' && nodeId !== '' ? nodeId : null;
}

/** 提示词「开始」：按连线顺序找首个直连 AI，方向无关；自环与非 AI 邻居忽略。 */
export function findPromptAiNode(
  nodes: readonly unknown[],
  edges: readonly unknown[],
  promptId: string,
): string | null {
  const aiNodeIds = new Set<string>();
  for (const raw of nodes) {
    if (!isRecord(raw) || raw.type !== 'ai') continue;
    if (typeof raw.id === 'string' && raw.id !== '') aiNodeIds.add(raw.id);
  }
  for (const edge of edges) {
    if (!isRecord(edge)) continue;
    const from = endpointNodeId(edge.from);
    const to = endpointNodeId(edge.to);
    const other = from === promptId ? to : to === promptId ? from : null;
    // 有意收紧：自环一律视为未连接，避免异常重复 ID 将 Prompt 自身作为 AI 执行。
    if (other === null || other === promptId || !aiNodeIds.has(other)) continue;
    return other;
  }
  return null;
}

/** 邻居收集：nodes/edges 为画布原始文档条目（engine.getDocument() 形状）。 */
export function collectAiNeighbors(
  nodes: readonly unknown[],
  edges: readonly unknown[],
  aiNodeId: string,
): AiNeighborCollect {
  const nodesById = new Map<string, RawRecord>();
  for (const raw of nodes) {
    if (!isRecord(raw)) continue;
    const id = raw.id;
    if (typeof id === 'string' && id !== '') nodesById.set(id, raw);
  }

  const docs: AiNeighborDoc[] = [];
  const seenDocIds = new Set<string>();
  const texts: AiNeighborText[] = [];
  const seenTextIds = new Set<string>();
  const aiNode = nodesById.get(aiNodeId);
  const ownPrompt = typeof aiNode?.text === 'string' && aiNode.text.trim() !== '' ? aiNode.text : null;
  const prompts: string[] = ownPrompt === null ? [] : [ownPrompt];

  for (const edge of edges) {
    if (!isRecord(edge)) continue;
    const from = endpointNodeId(edge.from);
    const to = endpointNodeId(edge.to);
    const other = from === aiNodeId ? to : to === aiNodeId ? from : null;
    if (other === null) continue;
    const node = nodesById.get(other);
    if (node === undefined) continue;
    // 只有「文档 → AI」是素材；AI 出边不写入任何既有节点（结果恒为新节点）。
    if (node.type === 'document' && to === aiNodeId) {
      const docPath = node.docPath;
      if (typeof docPath !== 'string' || docPath === '') continue;
      if (seenDocIds.has(other)) continue;
      seenDocIds.add(other);
      docs.push({
        nodeId: other,
        docPath,
        label: typeof node.label === 'string' && node.label !== '' ? node.label : docPath,
      });
    } else if (node.type === 'prompt') {
      if (typeof node.text === 'string' && node.text.trim() !== '') prompts.push(node.text);
    } else if (node.type === 'text' && to === aiNodeId) {
      // 只认「文本 → AI」：AI 自己产出的下游结果节点（AI → 文本）绝不能被当作输入。
      const content = typeof node.label === 'string' ? node.label : '';
      if (content.trim() === '' || seenTextIds.has(other)) continue;
      seenTextIds.add(other);
      texts.push({ nodeId: other, content });
    }
  }

  const model =
    typeof aiNode?.model === 'string' && aiNode.model !== '' ? aiNode.model : null;
  const output: CanvasAiOutput =
    aiNode?.output === 'json' || aiNode?.output === 'table' ? aiNode.output : 'text';
  const meta = isRecord(aiNode?.meta) ? aiNode.meta : null;
  const refContext =
    typeof meta?.aiRefContext === 'string' && meta.aiRefContext.trim() !== ''
      ? meta.aiRefContext
      : null;
  return { docs, prompts, texts, model, output, refContext };
}

/** 卡片就绪判定：有素材文档/文本，或至少一条非空指令（含 AI 自身提示词）。 */
export function countAiInputs(
  nodes: readonly unknown[],
  edges: readonly unknown[],
  aiNodeId: string,
): number {
  const collected = collectAiNeighbors(nodes, edges, aiNodeId);
  return (
    collected.docs.length +
    collected.prompts.length +
    collected.texts.length +
    (collected.refContext === null ? 0 : 1)
  );
}

/** 文本节点正文的短标题：首行截断，供 prompt 预览与分节展示。 */
export function textNodeTitle(content: string, maxLength = 20): string {
  const firstLine = content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== '');
  if (firstLine === undefined) return '文本';
  return firstLine.length > maxLength ? `${firstLine.slice(0, maxLength)}…` : firstLine;
}

/** 无提示词节点时的内置默认指令（D4：无提示词直接生成汇总/深化）。 */
export const DEFAULT_AI_INSTRUCTION =
  '请汇总并分析以下文章内容：提炼核心论点与关键信息，做深化解读；若有多篇文章，请指出它们之间的关联。';

/** 素材总字符上限（含标题分节头）；与 CR-53 方案 §4 一致。 */
export const AI_RUN_MAX_CHARS = 100_000;

export type AiRunMessages =
  | { readonly ok: true; readonly system: string; readonly user: string }
  | { readonly ok: false; readonly reason: 'empty_input' | 'too_long' };

const OUTPUT_CONTRACTS = {
  json: '【输出格式】只输出一个 JSON 对象或数组；不要输出解释、Markdown 围栏或任何多余文字。',
  table: '【输出格式】只输出一个 Markdown 表格：第一行表头、第二行分隔线；不要输出解释或代码围栏。',
} as const;

/** 消息构造：全局/画布作为上下文，提示词节点=节点指令（缺省用内置指令），文章分节=user。
 *  无上游文档时，节点指令本身作为 user，充当独立生成器；两者皆空才拒绝。 */
export function buildAiRunMessages(args: {
  readonly docs: readonly { readonly title: string; readonly content: string }[];
  readonly prompts: readonly string[];
  readonly context?: { readonly global?: string; readonly canvas?: string };
  /** 2026-12-02：检索证据整理成的隐藏参考上下文，只进入 system，不显示在节点提示词里。 */
  readonly refContext?: string | null;
  /** 结构化输出契约；缺省 text（不追加任何内容）。 */
  readonly output?: CanvasAiOutput;
}): AiRunMessages {
  const nodePrompt = args.prompts
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
    .join('\n\n');
  const refContext =
    typeof args.refContext === 'string' && args.refContext.trim() !== ''
      ? args.refContext.trim()
      : '';
  if (args.docs.length === 0 && nodePrompt === '' && refContext === '') {
    return { ok: false, reason: 'empty_input' };
  }
  const sections = args.docs.map(
    (doc, index) => `【文章 ${index + 1}：${doc.title}】\n\n${doc.content}`,
  );
  const base = composeSystemPrompt(
    args.docs.length === 0
      ? { global: args.context?.global, canvas: args.context?.canvas, node: [], fallback: '' }
      : {
          global: args.context?.global,
          canvas: args.context?.canvas,
          node: args.prompts,
          fallback: DEFAULT_AI_INSTRUCTION,
        },
  );
  const user =
    args.docs.length === 0
      ? nodePrompt !== ''
        ? nodePrompt
        : DEFAULT_AI_INSTRUCTION
      : sections.join('\n\n');
  const contract =
    args.output === 'json' || args.output === 'table' ? `\n\n${OUTPUT_CONTRACTS[args.output]}` : '';
  const refSection = refContext === '' ? '' : `\n\n${refContext}`;
  const system = `${base}${refSection}${contract}`;
  if (user.length + system.length > AI_RUN_MAX_CHARS) {
    return { ok: false, reason: 'too_long' };
  }
  return { ok: true, system, user };
}
