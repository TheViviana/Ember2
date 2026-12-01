/**
 * C0-D：画布交互命令映射与 dead-link 判断（纯逻辑，不碰 React/DOM/IO）。
 *
 * - 右键菜单 → CanvasCommand[] 映射；
 * - 节点 id 生成（递增 + 时间戳后缀）；
 * - dead-link 四分支：effectivePath = resolveDocPath(docPath) ?? docPath，
 *   再查 docs.has(effectivePath)；
 * - 所有命令经 engine.execute() → controller.execute() → mutate → 统一历史。
 */
import {
  inspect,
  type CanvasAiOutput,
  type CanvasCommand,
  type CanvasDocument,
  type CanvasEdgeArrow,
  type CanvasEdgeColor,
  type CanvasEdgeInput,
  type CanvasEdgeLine,
  type CanvasEdgeRoute,
  type CanvasNodeInput,
  type CanvasNodeType,
  type CanvasPortInput,
  type CanvasRecallEvidence,
  type CanvasSchemaIssue,
} from '#canvas-format';
import type { CanvasSelection, InteractionState } from './interaction.ts';
import { illegalSegment } from '../../core/path-segments.ts';
import { nodeTypeSpec, type NodeCreateContext, type NodeCreateExtra } from './node-registry.ts';

/** 模块级不能有 let/var（I11/D12），用 IIFE 封装计数器状态。 */
const nodeIdGen = (() => {
  let c = 0;
  return () => { c += 1; return c; };
})();
const edgeIdGen = (() => {
  let c = 0;
  return () => { c += 1; return c; };
})();

export function makeNodeId(): string {
  return `n_${nodeIdGen()}_${Date.now().toString(36)}`;
}

export function makeEdgeId(): string {
  return `e_${edgeIdGen()}_${Date.now().toString(36)}`;
}

/** 注册表工厂注入的依赖：id 生成与默认端口构造仍由本模块提供。 */
export const nodeCreateContext: NodeCreateContext = Object.freeze({
  makeId: makeNodeId,
  connectionPorts: () => createConnectionNodePorts(),
});

/**
 * 通用新建节点命令：已迁入注册表的类型统一由此构造，无需逐类型分支。
 * 未迁入返回 null，调用方保留各自的后备实现（零破坏）。
 */
export function createAddNodeCommand(
  type: CanvasNodeType,
  x: number,
  y: number,
  label?: string,
  extra?: NodeCreateExtra,
): CanvasCommand {
  const spec = nodeTypeSpec(type);
  const node = spec.createInput({ x, y }, nodeCreateContext, extra);
  return { kind: 'addNode', node: label === undefined ? node : { ...node, label } };
}

/** 新建文本节点命令：由注册表统一构造。 */
export function createAddTextNodeCommand(
  x: number,
  y: number,
  label = '文本节点',
): CanvasCommand {
  return createAddNodeCommand('text', x, y, label);
}

/** C1-D：编辑器选区拖入画布时的标签——首个非空行 trim 后截断 40 字符。 */
export function textLabelFromText(text: string): string {
  const firstLine = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line !== '');
  if (firstLine === undefined) return '文本节点';
  return firstLine.length > 40 ? firstLine.slice(0, 40) : firstLine;
}

/** 文档节点标题：取路径最后一段（含扩展名），找不到分隔符时回退原路径。 */
export function documentTitleFromPath(docPath: string): string {
  const normalized = docPath.replace(/\\/g, '/');
  const base = normalized.slice(normalized.lastIndexOf('/') + 1);
  return base === '' ? docPath : base;
}

export function createAddDocumentNodeCommand(
  x: number,
  y: number,
  docPath: string,
): CanvasCommand {
  return createAddNodeCommand('document', x, y, documentTitleFromPath(docPath), { docPath });
}

/**
 * CR-20261121-53：AI 节点 / 提示词节点最小合法形状。
 * ports 缺省由投影补 in/out（与文本节点同口径），可参与端口连线。
 */
export function createAddAiNodeCommand(x: number, y: number, label = 'AI 节点'): CanvasCommand {
  return createAddNodeCommand('ai', x, y, label);
}

/** 分块节点：把文章切成块，可选逐块提炼；配置内联在卡片上。 */
export function createAddSplitNodeCommand(
  x: number,
  y: number,
  label = '分块节点',
): CanvasCommand {
  return createAddNodeCommand('split', x, y, label);
}

/** 汇总节点：把上游块合并为一份结果。 */
export function createAddMergeNodeCommand(
  x: number,
  y: number,
  label = '汇总节点',
): CanvasCommand {
  return createAddNodeCommand('merge', x, y, label);
}

/** 路由节点：按关键词或 AI 判定筛选上游文本并写回唯一目标。 */
export function createAddRouteNodeCommand(
  x: number,
  y: number,
  label = '路由节点',
): CanvasCommand {
  return createAddNodeCommand('route', x, y, label);
}

/** 抓取节点：抓取 HTTPS 页面正文并写回唯一文本目标；URL 在卡片上填写。 */
export function createAddFetchNodeCommand(
  x: number,
  y: number,
  label = '抓取节点',
): CanvasCommand {
  return createAddNodeCommand('fetch', x, y, label);
}

/** 全局检索节点（王）：问题输入 + 证据包；索引与检索由运行时提供。 */
export function createAddRecallNodeCommand(
  x: number,
  y: number,
  label = '全局检索',
): CanvasCommand {
  return createAddNodeCommand('recall', x, y, label);
}

/** recall：更新问题文本；空串也写回（卡片显示占位）。 */
export function createUpdateRecallQueryCommand(id: string, query: string): CanvasCommand {
  return { kind: 'updateNode', id, changes: { query } };
}

/** recall：整体替换证据快照（含勾选状态）；空数组也写回。 */
export function createUpdateRecallEvidenceCommand(
  id: string,
  evidence: readonly CanvasRecallEvidence[],
): CanvasCommand {
  return { kind: 'updateNode', id, changes: { evidence } };
}

/** 分组框包围盒（世界坐标）：由选中节点集合计算得到。 */
export interface GroupFrameBounds {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** 单个矩形（世界坐标）；用于把选中节点包围盒收敛为分组框。 */
export interface GroupFrameRect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

/** 计算分组框包围盒：左右各扩 40，顶部预留 56 的标题区，底部扩 40。 */
export function groupFrameBounds(rects: readonly GroupFrameRect[]): GroupFrameBounds {
  if (rects.length === 0) return { x: 0, y: 0, w: 120, h: 96 };
  let left = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const rect of rects) {
    left = Math.min(left, rect.x);
    right = Math.max(right, rect.x + rect.w);
    top = Math.min(top, rect.y);
    bottom = Math.max(bottom, rect.y + rect.h);
  }
  const pad = 40;
  const titleSpace = 56;
  return {
    x: left - pad,
    y: top - titleSpace,
    w: right - left + pad * 2,
    h: bottom - top + titleSpace + pad,
  };
}

/**
 * 新建分组框：复用 group 节点类型，写入包围盒尺寸与标题。
 * 外框在渲染层置底（z-index 0），不会遮挡被框住的节点。
 */
export function createGroupFrameCommand(
  bounds: GroupFrameBounds,
  label = '分组框',
): CanvasCommand {
  const node = nodeTypeSpec('group').createInput({ x: bounds.x, y: bounds.y }, nodeCreateContext);
  return {
    kind: 'addNode',
    node: { ...node, label, w: Math.max(120, bounds.w), h: Math.max(96, bounds.h) },
  };
}

/** fetch：更新目标 URL；空串删除字段（卡片显示占位）。 */
export function createUpdateFetchUrlCommand(id: string, url: string): CanvasCommand {
  const trimmed = url.trim();
  return { kind: 'updateNode', id, changes: { url: trimmed === '' ? null : trimmed } };
}

/** 分块节点内联配置；chunkChars=null 删除字段（按 provider 预算自动）。 */
export function createUpdateSplitConfigCommand(
  id: string,
  patch: { readonly mode?: 'split' | 'refine'; readonly chunkChars?: number | null },
): CanvasCommand {
  return { kind: 'updateNode', id, changes: patch };
}

/** CR-20261121-53：提示词正文更新（空串=清空，卡片显示占位）。 */
export function createUpdatePromptTextCommand(id: string, text: string): CanvasCommand {
  return { kind: 'updateNode', id, changes: { text } };
}

/** AI 节点内联提示词更新；与旧提示词节点共用可逆 text 命令通道。 */
export function createUpdateAiTextCommand(id: string, text: string): CanvasCommand {
  return { kind: 'updateNode', id, changes: { text } };
}

/** 路由规则文本内联更新；与 AI 提示词共用 text 字段，维持 undo 可逆。 */
export function createUpdateRouteTextCommand(id: string, text: string): CanvasCommand {
  return { kind: 'updateNode', id, changes: { text } };
}

/** CR-20261121-53：AI 节点模型选择；null=未选择（删除字段）。 */
export function createUpdateAiModelCommand(id: string, model: string | null): CanvasCommand {
  return { kind: 'updateNode', id, changes: { model } };
}

/** AI 节点输出形态切换；显式写入 text 也保留 undo 记录。 */
export function createUpdateAiOutputCommand(id: string, output: CanvasAiOutput): CanvasCommand {
  return { kind: 'updateNode', id, changes: { output } };
}

/** 2026-12-02：检索证据作为隐藏参考上下文写入 AI 节点 meta；保留已有 meta 字段。 */
export function createUpdateAiRefContextCommand(
  id: string,
  context: string,
  count: number,
  previousMeta?: Readonly<Record<string, unknown>>,
): CanvasCommand {
  return {
    kind: 'updateNode',
    id,
    changes: { meta: { ...previousMeta, aiRefContext: context, aiRefCount: count } },
  };
}

/** M2-c：路由节点模式切换（关键词 ↔ AI 判定）；可撤销。 */
export function createUpdateRouteMatchCommand(
  id: string,
  match: 'keyword' | 'ai',
): CanvasCommand {
  return { kind: 'updateNode', id, changes: { match } };
}

export type FinderDocumentResolution =
  | { readonly kind: 'library'; readonly path: string }
  | { readonly kind: 'unindexed'; readonly path: string }
  | { readonly kind: 'external' };

/** Finder `.md` 绝对路径 → 库内相对路径；库根边界与索引均通过才允许建节点。 */
export function resolveFinderDocumentPath(
  path: string,
  libraryRoot: string | null,
  hasDoc: (relativePath: string) => boolean,
): FinderDocumentResolution {
  if (libraryRoot === null || libraryRoot === '') return { kind: 'external' };
  const absolute = path.replace(/\\/g, '/');
  const root = libraryRoot.replace(/\\/g, '/');
  const prefix = root.endsWith('/') ? root : `${root}/`;
  if (!absolute.startsWith(prefix)) return { kind: 'external' };

  const relative = absolute.slice(prefix.length);
  if (relative === '' || illegalSegment(relative) !== null) {
    return { kind: 'external' };
  }
  return hasDoc(relative) ? { kind: 'library', path: relative } : { kind: 'unindexed', path: relative };
}

/**
 * S4：应用内拖拽载荷是库内相对路径，复用与 Finder 通道同款的路径段纪律：
 * 非空、无 `.`/`..`/空段、且必须能在知识库索引中命中。
 */
export function isSafeLibraryDocPath(
  path: string,
  hasDoc: (relativePath: string) => boolean,
): boolean {
  const normalized = path.replace(/\\/g, '/');
  if (normalized === '' || illegalSegment(normalized) !== null) {
    return false;
  }
  return hasDoc(normalized);
}

/** C1-C：媒体节点。`path` 是库内媒体相对路径（schema 保留未知字段，非 document 禁 docPath）。 */
export function createAddMediaNodeCommand(
  x: number,
  y: number,
  path: string,
  kind: 'image' | 'audio' | 'video' | 'doc',
  label: string = documentTitleFromPath(path),
): CanvasCommand {
  return createAddNodeCommand('media', x, y, label, { kind, path });
}

/** 删除选中节点：最小实现（engine 会同时处理 removeNode 级联边）。 */
export function createRemoveNodeCommands(ids: readonly string[]): readonly CanvasCommand[] {
  return ids.map((id) => ({ kind: 'removeNode', id }));
}

/** Delete 与连线右键菜单共用的删除命令；统一经 controller 写入可逆历史。 */
export function createRemoveEdgeCommands(ids: readonly string[]): readonly CanvasCommand[] {
  return ids.map((id) => ({ kind: 'removeEdge', id }));
}

/**
 * S1：按文档投影剔除已不存在的节点/边 id。
 *
 * 删除/撤销/外部替换后 selection 可能残留死 id；死 id 会让整批删除命令
 * 被 E_MUTATE_TARGET 原子拒绝并反复失败。无变化时返回原引用，避免无谓重渲染。
 */
export function pruneSelection(
  selection: CanvasSelection,
  document: CanvasDocument,
): CanvasSelection {
  const { nodes, edges } = inspect(document).projection;
  const liveNodes = new Set(nodes.map((node) => node.id));
  const liveEdges = new Set(edges.map((edge) => edge.id));
  const keptNodes = new Set([...selection.nodes].filter((id) => liveNodes.has(id)));
  const keptEdges = new Set([...selection.edges].filter((id) => liveEdges.has(id)));
  if (keptNodes.size === selection.nodes.size && keptEdges.size === selection.edges.size) {
    return selection;
  }
  return { nodes: keptNodes, edges: keptEdges };
}

/** S1：只同步选中集，保留 gesture；文档变更后由 engine 调用。 */
export function pruneInteraction(
  state: InteractionState,
  document: CanvasDocument,
): InteractionState {
  const selection = pruneSelection(state.selection, document);
  return selection === state.selection ? state : { ...state, selection };
}

/** 节点级联边不重复生成 removeEdge；其余选中边与节点合并为同一原子历史批。 */
export function createDeleteSelectionCommands(
  document: CanvasDocument,
  nodeIds: readonly string[],
  edgeIds: readonly string[],
): readonly CanvasCommand[] {
  // S1 双保险：生成时再过滤一层，文档中已不存在的 id 绝不进入命令批。
  const projection = inspect(document).projection;
  const liveNodes = new Set(projection.nodes.map((node) => node.id));
  const liveEdges = new Set(projection.edges.map((edge) => edge.id));
  const existingNodeIds = nodeIds.filter((id) => liveNodes.has(id));
  const existingEdgeIds = edgeIds.filter((id) => liveEdges.has(id));
  if (existingNodeIds.length === 0) return createRemoveEdgeCommands(existingEdgeIds);
  const selectedNodes = new Set(existingNodeIds);
  const cascadedEdges = new Set(
    projection.edges
      .filter((edge) => selectedNodes.has(edge.from.nodeId) || selectedNodes.has(edge.to.nodeId))
      .map((edge) => edge.id),
  );
  return [
    ...createRemoveNodeCommands(existingNodeIds),
    ...createRemoveEdgeCommands(existingEdgeIds.filter((id) => !cascadedEdges.has(id))),
  ];
}

export function createCanvasSelectAllSelection(document: CanvasDocument): {
  readonly nodes: ReadonlySet<string>;
  readonly edges: ReadonlySet<string>;
} {
  const { nodes, edges } = inspect(document).projection;
  return {
    nodes: new Set(nodes.map((node) => node.id)),
    edges: new Set(edges.map((edge) => edge.id)),
  };
}

/** 画布级 AI 背景：顶层 aiContext，缺失或非字符串返回空串。 */
export function readCanvasAiContext(document: CanvasDocument): string {
  const value = (document as { readonly aiContext?: unknown }).aiContext;
  return typeof value === 'string' ? value : '';
}

/** 画布级 AI 背景更新：trim 后空串等价删除字段。 */
export function createUpdateCanvasAiContextCommand(context: string | null): CanvasCommand {
  const trimmed = context?.trim() ?? '';
  return {
    kind: 'updateCanvasMeta',
    changes: { aiContext: trimmed === '' ? null : trimmed },
  };
}

export function createUpdateLabelCommand(id: string, label: string): CanvasCommand {
  return { kind: 'updateNode', id, changes: { label } };
}

export type CanvasTextEditKeyAction = 'newline' | 'submit' | 'cancel' | null;

/** 文本节点：Shift+Enter 显式换行，普通 Enter 提交，Escape 取消。 */
export function canvasTextEditKeyAction(event: {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly isComposing?: boolean;
}): CanvasTextEditKeyAction {
  if (event.isComposing === true) return null;
  if (event.key === 'Escape') return 'cancel';
  if (event.key === 'Enter' && event.shiftKey) return 'newline';
  if (event.key === 'Enter') return 'submit';
  return null;
}

/**
 * CR-20261118-05 §4.4：拉线落空新建节点的显式端口。
 * 这是调用方显式给出的字段，不是格式层在 addNode 时补默认值。
 */
export function createConnectionNodePorts(): readonly CanvasPortInput[] {
  return [
    { id: 'in', dir: 'in' },
    { id: 'out', dir: 'out' },
  ];
}

/**
 * 新节点 + 从源 out 端口连到新节点 `in` 端口；两条命令同批提交，undo/redo 原子。
 * 调用方须保证 `node.ports` 已显式包含 `{ id: 'in', dir: 'in' }`。
 */
export function createConnectNewNodeCommands(
  node: CanvasNodeInput,
  from: { readonly nodeId: string; readonly portId: string },
  reverse = false,
): readonly CanvasCommand[] {
  return [
    { kind: 'addNode', node },
    {
      kind: 'addEdge',
      edge: reverse
        ? { id: makeEdgeId(), from: { nodeId: node.id, portId: 'out' }, to: from }
        : { id: makeEdgeId(), from, to: { nodeId: node.id, portId: 'in' } },
    },
  ];
}

export interface CanvasConnectionCandidate {
  readonly from: { readonly nodeId: string; readonly portId: string };
  readonly to: { readonly nodeId: string; readonly portId: string };
}

/**
 * 连线 pointerUp 的交互层预检：把候选边交给唯一 I9 规则源，仅读取新边上的
 * group / 引用 / 端口方向 issues；不写文档，也不进入 mutate 或历史。
 */
export function inspectConnectionCandidate(
  document: CanvasDocument,
  candidate: CanvasConnectionCandidate,
): readonly CanvasSchemaIssue[] {
  const edgeIndex = document.edges.length;
  const inspection = inspect({
    ...document,
    edges: [
      ...document.edges,
      { id: '__interaction_precheck__', from: candidate.from, to: candidate.to },
    ],
  });
  return inspection.issues.filter(
    (issue) =>
      issue.edgeIndex === edgeIndex &&
      (issue.code === 'E_SCHEMA_GROUP' ||
        issue.code === 'E_SCHEMA_EDGE_REF' ||
        issue.code === 'E_SCHEMA_PORT_DIR'),
  );
}

export function createUpdateDocPathCommand(id: string, docPath: string): CanvasCommand {
  return { kind: 'updateNode', id, changes: { docPath } };
}

/** ⌥复制：拖动结束时目标节点 id 与落点世界坐标。 */
export interface CanvasDuplicatePlacement {
  readonly id: string;
  readonly x: number;
  readonly y: number;
}

/** 文档节点最小结构守卫：只有含合法 id/x/y 的对象才参与复制。 */
function isCanvasNodeInput(value: unknown): value is CanvasNodeInput {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  if (!('id' in value) || !('x' in value) || !('y' in value)) return false;
  return typeof value.id === 'string' && typeof value.x === 'number' && typeof value.y === 'number';
}

/**
 * ⌥复制：为每个落点生成 addNode 命令。
 *
 * - 复制源节点的全部字段（label/docPath/type/ports/parentId 等原样保留）；
 * - 只替换 id（新 id）与 x/y（落点）；
 * - 不自动补 schema 默认值（源节点没有的字段副本也没有）；
 * - 源节点不存在时跳过该落点，不伪造空节点。
 */
export function createDuplicateNodeCommands(
  entries: readonly CanvasDuplicatePlacement[],
  nodes: readonly unknown[],
): readonly CanvasCommand[] {
  const byId = new Map<string, CanvasNodeInput>();
  for (const node of nodes) {
    if (isCanvasNodeInput(node)) byId.set(node.id, node);
  }

  const commands: CanvasCommand[] = [];
  for (const entry of entries) {
    const source = byId.get(entry.id);
    if (source === undefined) continue;
    const node: CanvasNodeInput = { ...source, id: makeNodeId(), x: entry.x, y: entry.y };
    commands.push({ kind: 'addNode', node });
  }
  return commands;
}

/** 复制快照：按 id 顺序取原始节点，缺失或形状非法跳过。 */
export function collectNodeSnapshots(
  nodes: readonly unknown[],
  ids: Iterable<string>,
): readonly CanvasNodeInput[] {
  const byId = new Map<string, CanvasNodeInput>();
  for (const node of nodes) {
    if (isCanvasNodeInput(node)) byId.set(node.id, node);
  }
  const snapshots: CanvasNodeInput[] = [];
  for (const id of ids) {
    const node = byId.get(id);
    if (node !== undefined) snapshots.push(node);
  }
  return snapshots;
}

/** ⌘V：快照整体偏移后生成新节点，id 重生成，其余字段原样保留。 */
export function createPasteNodeCommands(
  snapshots: readonly CanvasNodeInput[],
  offset: { readonly dx: number; readonly dy: number },
): readonly CanvasCommand[] {
  return snapshots.map((snapshot) => ({
    kind: 'addNode' as const,
    node: { ...snapshot, id: makeNodeId(), x: snapshot.x + offset.dx, y: snapshot.y + offset.dy },
  }));
}

function rawRecord(value: unknown): Readonly<Record<string, unknown>> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  return value as Readonly<Record<string, unknown>>;
}

function findRawEdgeIndex(edges: readonly unknown[], edgeId: string): number {
  return edges.findIndex((edge) => rawRecord(edge)?.id === edgeId);
}

/** 用原 id 与下标重建一条边：removeEdge + addEdge 同批，undo/redo 原子。 */
function rebuildEdgeCommands(
  edgeId: string,
  index: number,
  next: Readonly<Record<string, unknown>>,
): readonly CanvasCommand[] {
  return [
    { kind: 'removeEdge', id: edgeId },
    { kind: 'addEdge', edge: next as unknown as CanvasEdgeInput, index },
  ];
}

/** 连线标签（复用 edge.label）：trim 后为空即删除字段；边不存在返回 null。 */
export function createSetEdgeLabelCommands(
  document: CanvasDocument,
  edgeId: string,
  label: string,
): readonly CanvasCommand[] | null {
  const index = findRawEdgeIndex(document.edges, edgeId);
  if (index < 0) return null;
  const raw = rawRecord(document.edges[index]);
  if (raw === null) return null;
  const trimmed = label.trim();
  const next: Record<string, unknown> = { ...raw };
  if (trimmed === '') delete next.label;
  else next.label = trimmed;
  return rebuildEdgeCommands(edgeId, index, next);
}

/** 在节点显式端口中找指定方向的端口 id；缺省回退标准 in/out。 */
function portIdWithDir(
  document: CanvasDocument,
  nodeId: unknown,
  dir: 'in' | 'out',
): string {
  if (typeof nodeId !== 'string') return dir;
  const node = document.nodes.find((candidate) => rawRecord(candidate)?.id === nodeId);
  const ports = rawRecord(node)?.ports;
  if (Array.isArray(ports)) {
    for (const port of ports) {
      const record = rawRecord(port);
      if (record?.dir === dir && typeof record.id === 'string' && record.id !== '') {
        return record.id;
      }
    }
  }
  return dir;
}

/** 样式补丁：`null` 表示删除该键；未出现的键保持不变。 */
export interface EdgeStylePatch {
  readonly line?: CanvasEdgeLine | null;
  readonly arrow?: CanvasEdgeArrow | null;
  readonly color?: CanvasEdgeColor | null;
  readonly route?: CanvasEdgeRoute | null;
}

const EDGE_STYLE_KEYS = ['line', 'arrow', 'color', 'route'] as const;

/**
 * 修改连线样式：只改 `patch` 出现的键，`null` 删除该键；结果为空对象时删除整个
 * `style` 字段。保留未知子键与边上其他未知字段，用 removeEdge + addEdge（同 id、
 * 原下标）提交，undo/redo 原子。边不存在返回 null。
 */
export function createSetEdgeStyleCommands(
  document: CanvasDocument,
  edgeId: string,
  patch: EdgeStylePatch,
): readonly CanvasCommand[] | null {
  const index = findRawEdgeIndex(document.edges, edgeId);
  if (index < 0) return null;
  const raw = rawRecord(document.edges[index]);
  if (raw === null) return null;
  const current = rawRecord(raw.style) ?? {};
  const nextStyle: Record<string, unknown> = { ...current };
  for (const key of EDGE_STYLE_KEYS) {
    const value = patch[key];
    if (value === undefined) continue;
    if (value === null) delete nextStyle[key];
    else nextStyle[key] = value;
  }
  const next: Record<string, unknown> = { ...raw };
  if (Object.keys(nextStyle).length === 0) delete next.style;
  else next.style = nextStyle;
  return rebuildEdgeCommands(edgeId, index, next);
}

/** 反转连线方向：交换两端节点并按方向取端口，保留 id、下标与其余字段。 */
export function createReverseEdgeCommands(
  document: CanvasDocument,
  edgeId: string,
): readonly CanvasCommand[] | null {
  const index = findRawEdgeIndex(document.edges, edgeId);
  if (index < 0) return null;
  const raw = rawRecord(document.edges[index]);
  if (raw === null) return null;
  const from = rawRecord(raw.from);
  const to = rawRecord(raw.to);
  if (from === null || to === null) return null;
  const next = {
    ...raw,
    from: { ...to, portId: portIdWithDir(document, to.nodeId, 'out') },
    to: { ...from, portId: portIdWithDir(document, from.nodeId, 'in') },
  };
  return rebuildEdgeCommands(edgeId, index, next);
}

/**
 * R5=A：effectivePath 计算与死链判断。
 *
 * 四分支：
 * 1. resolveDocPath 返回非 null → 别名命中（会话内可解析的外部改名，不是死链）
 * 2. resolveDocPath 返回 null 且 docs.has(docPath) → 直接索引命中，有效
 * 3. resolveDocPath 返回 null 且 !docs.has(docPath) → 死链
 * 4. docPath 为空 → 未绑定文档（新节点/重绑前），不算死链（不阻塞创建）
 */
export function resolveEffectivePath(
  docPath: string,
  resolveDocPath: (from: string) => string | null,
): string | null {
  if (docPath === '') return null;
  const resolved = resolveDocPath(docPath);
  return resolved ?? docPath;
}

export type DocLinkStatus =
  | { readonly kind: 'unbound' }
  | { readonly kind: 'ok'; readonly effectivePath: string }
  | { readonly kind: 'dead'; readonly effectivePath: string };

export function classifyDocLink(
  docPath: string,
  resolveDocPath: (from: string) => string | null,
  hasDoc: (path: string) => boolean,
): DocLinkStatus {
  if (docPath === '') return { kind: 'unbound' };
  const effectivePath = resolveEffectivePath(docPath, resolveDocPath);
  if (effectivePath === null) return { kind: 'unbound' };
  if (hasDoc(effectivePath)) return { kind: 'ok', effectivePath };
  return { kind: 'dead', effectivePath };
}
