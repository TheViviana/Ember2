import { MAX_NODE_DIMENSION, inspect } from './document.ts';
import type {
  CanvasAiOutput,
  CanvasCommand,
  CanvasCommandError,
  CanvasDocument,
  CanvasEdgeInput,
  CanvasMoveEntry,
  CanvasMutateResult,
  CanvasNodeInput,
  CanvasRecallEvidence,
  CanvasSplitMode,
} from './types.ts';

type RawRecord = Readonly<Record<string, unknown>>;
type MutableChanges = {
  label?: string | null;
  docPath?: string | null;
  w?: number | null;
  h?: number | null;
  /** CR-20261121-53：prompt 节点正文。 */
  text?: string | null;
  /** CR-20261121-53：ai 节点选用模型；null=未选择。 */
  model?: string | null;
  /** split 节点的分块方式；null=缺省 split。 */
  mode?: CanvasSplitMode | null;
  /** split 节点的目标块大小；null=按预算。 */
  chunkChars?: number | null;
  /** ai 节点的输出形态；null=缺省 text。 */
  output?: CanvasAiOutput | null;
  /** route 节点的判定方式；null=缺省 keyword。 */
  match?: 'keyword' | 'ai' | null;
  /** route 节点是否去重；null=缺省 false。 */
  dedupe?: boolean | null;
  /** fetch 节点目标 URL；null=删除字段。 */
  url?: string | null;
  /** recall 节点问题文本；null=删除字段。 */
  query?: string | null;
  /** recall 节点证据快照；null=删除字段。 */
  evidence?: readonly CanvasRecallEvidence[] | null;
  /** 节点级 meta 整体替换；null=删除字段。 */
  meta?: Record<string, unknown> | null;
};
const TEXT_CHANGE_KEYS = ['label', 'docPath', 'text', 'model', 'url', 'query'] as const;
const SIZE_CHANGE_KEYS = ['w', 'h'] as const;
const MODE_CHANGE_KEYS = ['mode'] as const;
const CHUNK_CHANGE_KEYS = ['chunkChars'] as const;
const OUTPUT_CHANGE_KEYS = ['output'] as const;
const MATCH_CHANGE_KEYS = ['match'] as const;
const DEDUPE_CHANGE_KEYS = ['dedupe'] as const;
const EVIDENCE_CHANGE_KEYS = ['evidence'] as const;
const META_CHANGE_KEYS = ['meta'] as const;

interface Draft {
  nodes: unknown[];
  edges: unknown[];
  /** 顶层非 nodes/edges/schemaVersion 字段，承载 aiContext 等画布级元信息。 */
  meta: Record<string, unknown>;
}

type CommandApplication =
  | { readonly ok: true; readonly inverse: readonly CanvasCommand[] }
  | { readonly ok: false; readonly error: CanvasCommandError };

function isRecord(value: unknown): value is RawRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function hasOwn(record: RawRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

function isDeepFrozen(value: unknown): boolean {
  if (!Array.isArray(value) && !isRecord(value)) return true;
  return Object.isFrozen(value) && Object.values(value).every((entry) => isDeepFrozen(entry));
}

/** addNode/addEdge 切断可变输入别名；深冻结 inverse 条目可安全保持原引用。 */
function cloneStructure(value: unknown): unknown {
  if (isDeepFrozen(value)) return value;
  if (Array.isArray(value)) return value.map((entry) => cloneStructure(entry));
  if (!isRecord(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [key, cloneStructure(entry)]),
  );
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function failure(
  commandIndex: number,
  code: 'E_MUTATE_COMMAND' | 'E_MUTATE_TARGET',
  path: string,
  message: string,
): CommandApplication {
  return { ok: false, error: { commandIndex, code, path, message } };
}

function success(inverse: readonly CanvasCommand[]): CommandApplication {
  return { ok: true, inverse };
}

function findNodeIndex(nodes: readonly unknown[], id: string): number {
  return nodes.findIndex((node) => isRecord(node) && node.id === id);
}

function findEdgeIndex(edges: readonly unknown[], id: string): number {
  return edges.findIndex((edge) => isRecord(edge) && edge.id === id);
}

function insertionIndex(command: RawRecord, length: number): number | null {
  if (!hasOwn(command, 'index')) return length;
  const index = command.index;
  return typeof index === 'number' && Number.isInteger(index) && index >= 0 && index <= length ? index : null;
}

/**
 * 按原文档键序重建：nodes/edges 用草稿，顶层 meta 从草稿取值并跳过已删除键，
 * 新写入的 meta 键追加在末尾；保证未触碰命令的 JSON 字节完全不变。
 */
function materialize(document: CanvasDocument, draft: Draft): CanvasDocument {
  const next: Record<string, unknown> = {};
  for (const key of Object.keys(document)) {
    if (key === 'nodes') next.nodes = draft.nodes;
    else if (key === 'edges') next.edges = draft.edges;
    else if (key === 'schemaVersion') next.schemaVersion = document.schemaVersion;
    else if (hasOwn(draft.meta, key)) next[key] = draft.meta[key];
  }
  for (const [key, value] of Object.entries(draft.meta)) {
    if (!(key in next)) next[key] = value;
  }
  return next as CanvasDocument;
}

function applyMove(draft: Draft, command: RawRecord, commandIndex: number): CommandApplication {
  if (!Array.isArray(command.entries)) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', `/commands/${commandIndex}/entries`, 'move.entries 必须是数组');
  }

  const plans: { readonly index: number; readonly entry: CanvasMoveEntry }[] = [];
  for (const [entryIndex, value] of command.entries.entries()) {
    const basePath = `/commands/${commandIndex}/entries/${entryIndex}`;
    if (!isRecord(value)) {
      return failure(commandIndex, 'E_MUTATE_COMMAND', basePath, 'move 条目必须是对象');
    }
    const id = nonEmptyString(value.id);
    const dx = finiteNumber(value.dx);
    const dy = finiteNumber(value.dy);
    if (id === null) {
      return failure(commandIndex, 'E_MUTATE_COMMAND', `${basePath}/id`, 'move 条目 id 必须是非空字符串');
    }
    if (dx === null) {
      return failure(commandIndex, 'E_MUTATE_COMMAND', `${basePath}/dx`, 'move.dx 必须是有限数');
    }
    if (dy === null) {
      return failure(commandIndex, 'E_MUTATE_COMMAND', `${basePath}/dy`, 'move.dy 必须是有限数');
    }
    const index = findNodeIndex(draft.nodes, id);
    if (index < 0) {
      return failure(commandIndex, 'E_MUTATE_TARGET', `${basePath}/id`, `目标节点不存在：${id}`);
    }
    plans.push({ index, entry: { id, dx, dy } });
  }

  for (const plan of plans) {
    const node = draft.nodes[plan.index];
    if (!isRecord(node) || typeof node.x !== 'number' || typeof node.y !== 'number') continue;
    draft.nodes[plan.index] = {
      ...node,
      x: node.x + plan.entry.dx,
      y: node.y + plan.entry.dy,
    };
  }
  return success([
    {
      kind: 'move',
      entries: plans.map(({ entry }) => ({ id: entry.id, dx: -entry.dx, dy: -entry.dy })),
    },
  ]);
}

function applyAddNode(draft: Draft, command: RawRecord, commandIndex: number): CommandApplication {
  const path = `/commands/${commandIndex}/node`;
  const node = command.node;
  if (!isRecord(node)) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', path, 'addNode.node 必须是对象');
  }
  const id = nonEmptyString(node.id);
  if (id === null) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', `${path}/id`, 'addNode 要求非空字符串 id');
  }
  if (finiteNumber(node.x) === null) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', `${path}/x`, 'addNode 要求有限数 x');
  }
  if (finiteNumber(node.y) === null) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', `${path}/y`, 'addNode 要求有限数 y');
  }
  const index = insertionIndex(command, draft.nodes.length);
  if (index === null) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', `/commands/${commandIndex}/index`, 'addNode.index 超出数组范围');
  }

  draft.nodes.splice(index, 0, cloneStructure(node));
  return success([{ kind: 'removeNode', id }]);
}

function applyAddEdge(draft: Draft, command: RawRecord, commandIndex: number): CommandApplication {
  const path = `/commands/${commandIndex}/edge`;
  const edge = command.edge;
  if (!isRecord(edge)) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', path, 'addEdge.edge 必须是对象');
  }
  const id = nonEmptyString(edge.id);
  if (id === null) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', `${path}/id`, 'addEdge 要求非空字符串 id');
  }
  if (!isRecord(edge.from) || nonEmptyString(edge.from.nodeId) === null) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', `${path}/from/nodeId`, 'addEdge.from 要求非空 nodeId');
  }
  if (!isRecord(edge.to) || nonEmptyString(edge.to.nodeId) === null) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', `${path}/to/nodeId`, 'addEdge.to 要求非空 nodeId');
  }
  const index = insertionIndex(command, draft.edges.length);
  if (index === null) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', `/commands/${commandIndex}/index`, 'addEdge.index 超出数组范围');
  }

  draft.edges.splice(index, 0, cloneStructure(edge));
  return success([{ kind: 'removeEdge', id }]);
}

function endpointNodeId(value: unknown): string | null {
  return isRecord(value) ? nonEmptyString(value.nodeId) : null;
}

function applyRestoreNode(draft: Draft, command: RawRecord, commandIndex: number): CommandApplication {
  const path = `/commands/${commandIndex}/entry`;
  const entry = command.entry;
  if (!isRecord(entry)) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', path, 'restoreNode.entry 必须是对象');
  }
  const id = nonEmptyString(entry.id);
  if (id === null) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', `${path}/id`, 'restoreNode 要求非空字符串 id');
  }
  if (finiteNumber(entry.x) === null) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', `${path}/x`, 'restoreNode 要求有限数 x');
  }
  if (finiteNumber(entry.y) === null) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', `${path}/y`, 'restoreNode 要求有限数 y');
  }
  const index = command.index;
  if (
    typeof index !== 'number' ||
    !Number.isInteger(index) ||
    index < 0 ||
    index > draft.nodes.length
  ) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', `/commands/${commandIndex}/index`, 'restoreNode.index 超出数组范围');
  }

  const existingIndex = findNodeIndex(draft.nodes, id);
  if (existingIndex >= 0 && existingIndex !== index) {
    return failure(commandIndex, 'E_MUTATE_TARGET', `/commands/${commandIndex}/index`, 'restoreNode 目标节点不在原索引');
  }
  if (existingIndex === index) {
    const current = draft.nodes[index];
    if (!isRecord(current)) {
      return failure(commandIndex, 'E_MUTATE_TARGET', `${path}/id`, `目标节点不可读取：${id}`);
    }
    draft.nodes[index] = entry;
    return success([{ kind: 'restoreNode', entry: current as CanvasNodeInput, index }]);
  }

  draft.nodes.splice(index, 0, entry);
  return success([{ kind: 'removeNode', id }]);
}

function applyRemoveNode(draft: Draft, command: RawRecord, commandIndex: number): CommandApplication {
  const id = nonEmptyString(command.id);
  if (id === null) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', `/commands/${commandIndex}/id`, 'removeNode.id 必须是非空字符串');
  }
  const index = findNodeIndex(draft.nodes, id);
  if (index < 0) {
    return failure(commandIndex, 'E_MUTATE_TARGET', `/commands/${commandIndex}/id`, `目标节点不存在：${id}`);
  }
  const node = draft.nodes[index];
  if (!isRecord(node)) {
    return failure(commandIndex, 'E_MUTATE_TARGET', `/commands/${commandIndex}/id`, `目标节点不可读取：${id}`);
  }

  const removedEdges: { readonly edge: CanvasEdgeInput; readonly index: number }[] = [];
  const keptEdges: unknown[] = [];
  for (const [edgeIndex, value] of draft.edges.entries()) {
    const incident =
      isRecord(value) &&
      (endpointNodeId(value.from) === id || endpointNodeId(value.to) === id);
    if (incident && isRecord(value)) {
      removedEdges.push({ edge: value as CanvasEdgeInput, index: edgeIndex });
    } else {
      keptEdges.push(value);
    }
  }

  draft.nodes.splice(index, 1);
  draft.edges = keptEdges;
  return success([
    { kind: 'restoreNode', entry: node as CanvasNodeInput, index },
    ...removedEdges.map(({ edge, index: edgeIndex }): CanvasCommand => ({
      kind: 'addEdge',
      edge,
      index: edgeIndex,
    })),
  ]);
}

function applyRemoveEdge(draft: Draft, command: RawRecord, commandIndex: number): CommandApplication {
  const id = nonEmptyString(command.id);
  if (id === null) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', `/commands/${commandIndex}/id`, 'removeEdge.id 必须是非空字符串');
  }
  const index = findEdgeIndex(draft.edges, id);
  if (index < 0) {
    return failure(commandIndex, 'E_MUTATE_TARGET', `/commands/${commandIndex}/id`, `目标连线不存在：${id}`);
  }
  const edge = draft.edges[index];
  if (!isRecord(edge)) {
    return failure(commandIndex, 'E_MUTATE_TARGET', `/commands/${commandIndex}/id`, `目标连线不可读取：${id}`);
  }

  draft.edges.splice(index, 1);
  return success([{ kind: 'addEdge', edge: edge as CanvasEdgeInput, index }]);
}

function applyUpdateNode(draft: Draft, command: RawRecord, commandIndex: number): CommandApplication {
  const id = nonEmptyString(command.id);
  if (id === null) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', `/commands/${commandIndex}/id`, 'updateNode.id 必须是非空字符串');
  }
  const changes = command.changes;
  const changesPath = `/commands/${commandIndex}/changes`;
  if (!isRecord(changes)) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', changesPath, 'updateNode.changes 必须是对象');
  }
  const keys = Object.keys(changes);
  const isAllowedKey = (key: string): boolean =>
    key === 'label' ||
    key === 'docPath' ||
    key === 'w' ||
    key === 'h' ||
    key === 'text' ||
    key === 'model' ||
    key === 'mode' ||
    key === 'chunkChars' ||
    key === 'output' ||
    key === 'match' ||
    key === 'dedupe' ||
    key === 'url' ||
    key === 'query' ||
    key === 'evidence' ||
    key === 'meta';
  if (keys.length === 0 || !keys.every(isAllowedKey)) {
    return failure(
      commandIndex,
      'E_MUTATE_COMMAND',
      changesPath,
      'updateNode.changes 至少含一个 label/docPath/w/h/text/model/mode/chunkChars/output/match/dedupe/url/query/evidence/meta，且不得夹带其他键',
    );
  }

  const updates: MutableChanges = {};
  for (const key of TEXT_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = changes[key];
    if (value !== null && typeof value !== 'string') {
      return failure(commandIndex, 'E_MUTATE_COMMAND', `${changesPath}/${key}`, `${key} 只能是 string 或 null`);
    }
    updates[key] = value;
  }
  for (const key of SIZE_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = changes[key];
    if (value === null) {
      updates[key] = null;
      continue;
    }
    if (
      typeof value !== 'number' ||
      !Number.isFinite(value) ||
      value <= 0 ||
      value > MAX_NODE_DIMENSION
    ) {
      return failure(
        commandIndex,
        'E_MUTATE_COMMAND',
        `${changesPath}/${key}`,
        `${key} 只能是 (0, ${MAX_NODE_DIMENSION}] 的有限数或 null`,
      );
    }
    updates[key] = value;
  }
  for (const key of MODE_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = changes[key];
    if (value !== null && value !== 'split' && value !== 'refine') {
      return failure(commandIndex, 'E_MUTATE_COMMAND', `${changesPath}/${key}`, "mode 只能是 'split'、'refine' 或 null");
    }
    updates.mode = value;
  }
  for (const key of CHUNK_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = changes[key];
    if (value === null) {
      updates.chunkChars = null;
      continue;
    }
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
      return failure(
        commandIndex,
        'E_MUTATE_COMMAND',
        `${changesPath}/${key}`,
        'chunkChars 只能是正的有限数或 null',
      );
    }
    updates.chunkChars = value;
  }
  for (const key of OUTPUT_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = changes[key];
    if (value === null || value === 'text' || value === 'json' || value === 'table') {
      updates.output = value;
      continue;
    }
    return failure(
      commandIndex,
      'E_MUTATE_COMMAND',
      `${changesPath}/${key}`,
      "output 只能是 'text'、'json'、'table' 或 null",
    );
  }
  for (const key of MATCH_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = changes[key];
    if (value === null || value === 'keyword' || value === 'ai') {
      updates.match = value;
      continue;
    }
    return failure(
      commandIndex,
      'E_MUTATE_COMMAND',
      `${changesPath}/${key}`,
      "match 只能是 'keyword'、'ai' 或 null",
    );
  }
  for (const key of DEDUPE_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = changes[key];
    if (value === null || typeof value === 'boolean') {
      updates.dedupe = value;
      continue;
    }
    return failure(
      commandIndex,
      'E_MUTATE_COMMAND',
      `${changesPath}/${key}`,
      'dedupe 只能是 boolean 或 null',
    );
  }
  for (const key of META_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = changes[key];
    if (value === null || isRecord(value)) {
      updates.meta = value === null ? null : value;
      continue;
    }
    return failure(
      commandIndex,
      'E_MUTATE_COMMAND',
      `${changesPath}/${key}`,
      'meta 只能是对象或 null',
    );
  }
  for (const key of EVIDENCE_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = changes[key];
    if (value === null || Array.isArray(value)) {
      updates.evidence = value as readonly CanvasRecallEvidence[] | null;
      continue;
    }
    return failure(
      commandIndex,
      'E_MUTATE_COMMAND',
      `${changesPath}/${key}`,
      'evidence 只能是数组或 null',
    );
  }

  const index = findNodeIndex(draft.nodes, id);
  if (index < 0) {
    return failure(commandIndex, 'E_MUTATE_TARGET', `/commands/${commandIndex}/id`, `目标节点不存在：${id}`);
  }
  const node = draft.nodes[index];
  if (!isRecord(node)) {
    return failure(commandIndex, 'E_MUTATE_TARGET', `/commands/${commandIndex}/id`, `目标节点不可读取：${id}`);
  }

  const next: Record<string, unknown> = { ...node };
  for (const key of TEXT_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = updates[key];
    if (value === null) {
      delete next[key];
    } else if (typeof value === 'string') {
      next[key] = value;
    }
  }
  for (const key of SIZE_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = updates[key];
    if (value === null) {
      delete next[key];
    } else if (typeof value === 'number') {
      next[key] = value;
    }
  }
  for (const key of MODE_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = updates[key];
    if (value === null) {
      delete next[key];
    } else if (typeof value === 'string') {
      next[key] = value;
    }
  }
  for (const key of CHUNK_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = updates[key];
    if (value === null) {
      delete next[key];
    } else if (typeof value === 'number') {
      next[key] = value;
    }
  }
  for (const key of OUTPUT_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = updates[key];
    if (value === null) {
      delete next[key];
    } else if (typeof value === 'string') {
      next[key] = value;
    }
  }
  for (const key of MATCH_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = updates[key];
    if (value === null) {
      delete next[key];
    } else if (typeof value === 'string') {
      next[key] = value;
    }
  }
  for (const key of DEDUPE_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = updates[key];
    if (value === null) {
      delete next[key];
    } else if (typeof value === 'boolean') {
      next[key] = value;
    }
  }
  for (const key of META_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = updates[key];
    if (value === null) {
      delete next[key];
    } else if (isRecord(value)) {
      next[key] = cloneStructure(value);
    }
  }
  for (const key of EVIDENCE_CHANGE_KEYS) {
    if (!hasOwn(changes, key)) continue;
    const value = updates.evidence;
    if (value === null) {
      delete next.evidence;
    } else if (Array.isArray(value)) {
      next.evidence = cloneStructure(value);
    }
  }
  draft.nodes[index] = next;
  return success([{ kind: 'restoreNode', entry: node as CanvasNodeInput, index }]);
}

function applyUpdateCanvasMeta(
  draft: Draft,
  command: RawRecord,
  commandIndex: number,
): CommandApplication {
  const changes = command.changes;
  const changesPath = `/commands/${commandIndex}/changes`;
  if (!isRecord(changes)) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', changesPath, 'updateCanvasMeta.changes 必须是对象');
  }
  const keys = Object.keys(changes);
  if (keys.length === 0 || !keys.every((key) => key === 'aiContext')) {
    return failure(
      commandIndex,
      'E_MUTATE_COMMAND',
      changesPath,
      'updateCanvasMeta.changes 只支持 aiContext',
    );
  }
  const value = changes.aiContext;
  if (value !== null && typeof value !== 'string') {
    return failure(
      commandIndex,
      'E_MUTATE_COMMAND',
      `${changesPath}/aiContext`,
      'aiContext 只能是 string 或 null',
    );
  }

  const previous = draft.meta.aiContext;
  if (value === null) {
    delete draft.meta.aiContext;
  } else {
    draft.meta.aiContext = value;
  }
  return success([
    {
      kind: 'updateCanvasMeta',
      changes: { aiContext: typeof previous === 'string' ? previous : null },
    },
  ]);
}

function applyCommand(draft: Draft, command: unknown, commandIndex: number): CommandApplication {
  if (!isRecord(command)) {
    return failure(commandIndex, 'E_MUTATE_COMMAND', `/commands/${commandIndex}`, '命令必须是对象');
  }
  switch (command.kind) {
    case 'move':
      return applyMove(draft, command, commandIndex);
    case 'addNode':
      return applyAddNode(draft, command, commandIndex);
    case 'removeNode':
      return applyRemoveNode(draft, command, commandIndex);
    case 'restoreNode':
      return applyRestoreNode(draft, command, commandIndex);
    case 'addEdge':
      return applyAddEdge(draft, command, commandIndex);
    case 'removeEdge':
      return applyRemoveEdge(draft, command, commandIndex);
    case 'updateNode':
      return applyUpdateNode(draft, command, commandIndex);
    case 'updateCanvasMeta':
      return applyUpdateCanvasMeta(draft, command, commandIndex);
    default:
      return failure(commandIndex, 'E_MUTATE_COMMAND', `/commands/${commandIndex}/kind`, '未知画布命令');
  }
}

/** 在结构共享草稿上原子应用命令；inverse 已按整批 undo 顺序排列。 */
export function mutate(document: CanvasDocument, commands: readonly CanvasCommand[]): CanvasMutateResult {
  const initialInspection = inspect(document);
  if (commands.length === 0) {
    return { ok: true, document, inverse: [], inspection: initialInspection };
  }
  if (initialInspection.issues.length > 0) {
    return { ok: false, kind: 'document', issues: initialInspection.issues };
  }

  const meta = Object.fromEntries(
    Object.entries(document).filter(
      ([key]) => key !== 'nodes' && key !== 'edges' && key !== 'schemaVersion',
    ),
  );
  const draft: Draft = { nodes: [...document.nodes], edges: [...document.edges], meta };
  const inverses: CanvasCommand[][] = [];
  let current = document;
  let inspection = initialInspection;

  for (const [commandIndex, command] of commands.entries()) {
    const application = applyCommand(draft, command, commandIndex);
    if (!application.ok) return { ok: false, kind: 'command', errors: [application.error] };

    current = materialize(document, draft);
    inspection = inspect(current);
    if (inspection.issues.length > 0) {
      return {
        ok: false,
        kind: 'command',
        errors: inspection.issues.map((issue) => ({
          commandIndex,
          code: issue.code,
          message: issue.message,
          path: issue.path,
        })),
      };
    }
    inverses.push([...application.inverse]);
  }

  return {
    ok: true,
    document: current,
    inverse: inverses.reverse().flat(),
    inspection,
  };
}
