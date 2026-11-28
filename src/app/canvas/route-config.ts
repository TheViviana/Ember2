/**
 * 路由节点纯逻辑：收集直连文本、关键词匹配、AI 判定消息与解析、去重拼接。
 * 零 React / 零 IPC / 零 store，可直接在 node 下测试。
 */

export interface RouteNodeLike {
  readonly id?: unknown;
  readonly type?: unknown;
  readonly label?: unknown;
}

export interface RouteEdgeLike {
  readonly from?: { readonly nodeId?: unknown };
  readonly to?: { readonly nodeId?: unknown };
}

export interface RouteTarget {
  readonly targetId: string | null;
  /** 唯一的文本下游数量；0=无目标，>1=目标不唯一。 */
  readonly count: number;
}

function asRecord(value: unknown): Readonly<Record<string, unknown>> | null {
  return typeof value === 'object' && value !== null
    ? (value as Readonly<Record<string, unknown>>)
    : null;
}

function nodeById(nodes: readonly unknown[], id: string): RouteNodeLike | null {
  for (const value of nodes) {
    const node = asRecord(value);
    if (node !== null && node.id === id) return node;
  }
  return null;
}

/**
 * 直连入边上的 text 节点正文，按连线在文档中的顺序；同一源节点只取一次，自环忽略。
 */
export function collectRouteInputs(
  nodeId: string,
  nodes: readonly unknown[],
  edges: readonly unknown[],
): readonly string[] {
  const fragments: string[] = [];
  const seen = new Set<string>();
  for (const value of edges) {
    const edge = asRecord(value);
    if (edge === null) continue;
    const to = asRecord(edge.to);
    if (to?.nodeId !== nodeId) continue;
    const from = asRecord(edge.from);
    const sourceId = from?.nodeId;
    if (typeof sourceId !== 'string' || sourceId === nodeId || seen.has(sourceId)) continue;
    const source = nodeById(nodes, sourceId);
    if (source === null || source.type !== 'text') continue;
    seen.add(sourceId);
    fragments.push(typeof source.label === 'string' ? source.label : '');
  }
  return fragments;
}

/** 直连出边上的唯一 text 目标；0 个或多于 1 个时 targetId=null。 */
export function collectRouteTarget(
  nodeId: string,
  nodes: readonly unknown[],
  edges: readonly unknown[],
): RouteTarget {
  const targetIds = new Set<string>();
  for (const value of edges) {
    const edge = asRecord(value);
    if (edge === null) continue;
    const from = asRecord(edge.from);
    if (from?.nodeId !== nodeId) continue;
    const to = asRecord(edge.to);
    const targetId = to?.nodeId;
    if (typeof targetId !== 'string' || targetId === nodeId) continue;
    const target = nodeById(nodes, targetId);
    if (target === null || target.type !== 'text') continue;
    targetIds.add(targetId);
  }
  const [only] = targetIds;
  return { targetId: targetIds.size === 1 && only !== undefined ? only : null, count: targetIds.size };
}

/** 关键词规则：换行 / 英文逗号 / 中文逗号 / 竖线切分，trim + lowercase + 丢弃空串。 */
export function parseKeywordRule(text: string): readonly string[] {
  return text
    .split(/[\n\r,，|]+/)
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part !== '');
}

/** 命中 = 片段小写文本包含任一关键词；返回 0-based 索引。 */
export function matchByKeyword(
  fragments: readonly string[],
  keywords: readonly string[],
): readonly number[] {
  const hits: number[] = [];
  for (let index = 0; index < fragments.length; index += 1) {
    const text = (fragments[index] ?? '').toLowerCase();
    if (keywords.some((keyword) => text.includes(keyword))) hits.push(index);
  }
  return hits;
}

/** AI 判定消息：system=规则 + 1-based 编号数组契约，user=带编号的片段清单。 */
export function buildAiJudgeMessages(
  rule: string,
  fragments: readonly string[],
): { readonly system: string; readonly user: string } {
  return {
    system: `${rule}\n\n只返回命中片段的编号 JSON 数组（从 1 开始），例如 [1,3]；不要输出解释、Markdown 围栏或其它文字。`,
    user: fragments.map((fragment, index) => `【${index + 1}】${fragment}`).join('\n'),
  };
}

function stripFence(text: string): string {
  const trimmed = text.trim();
  if (!trimmed.startsWith('```')) return trimmed;
  const firstLineEnd = trimmed.indexOf('\n');
  if (firstLineEnd < 0) return trimmed.replace(/^```[a-zA-Z0-9_-]*\s*/, '').replace(/```$/, '').trim();
  const body = trimmed.slice(firstLineEnd + 1);
  const closing = body.lastIndexOf('```');
  return (closing >= 0 ? body.slice(0, closing) : body).trim();
}

/** 解析 AI 编号数组：1-based → 0-based，升序去重；非数组/非整数/越界 → ok:false。 */
export function parseAiJudgeResponse(
  text: string,
  total: number,
): { readonly ok: true; readonly hits: readonly number[] } | { readonly ok: false } {
  let value: unknown;
  try {
    value = JSON.parse(stripFence(text));
  } catch {
    return { ok: false };
  }
  if (!Array.isArray(value)) return { ok: false };
  const indexes = new Set<number>();
  for (const item of value) {
    if (typeof item !== 'number' || !Number.isInteger(item) || item < 1 || item > total) {
      return { ok: false };
    }
    indexes.add(item - 1);
  }
  return { ok: true, hits: [...indexes].sort((a, b) => a - b) };
}

/** 空白折叠 + 小写归一后去重，保留首次出现顺序。 */
export function dedupeFragments(fragments: readonly string[]): readonly string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const fragment of fragments) {
    const key = fragment.replace(/\s+/g, ' ').trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(fragment);
  }
  return result;
}

/** 命中段按原顺序拼接。 */
export function joinFragments(fragments: readonly string[]): string {
  return fragments.join('\n\n');
}