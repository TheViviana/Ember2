/**
 * 手动走子 v2：多 AI 线性链预检、系统结果穿透与连线原子改写。
 *
 * 覆盖 A→B→C 顺序、锚点居中、直连/穿透两种路段、手工文本断链、多输入置灰原因、
 * 分支/汇合/环/模型缺失阻断，以及重跑时旧结果的推移 + 历史标记可整体撤销。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mutate, type CanvasDocument } from '#canvas-format';
import {
  CHAIN_HISTORY_NUDGE,
  chainRelinkCommands,
  planChain,
} from '../../../src/app/canvas/chain-plan.ts';

interface NodeLike {
  readonly id: string;
  readonly type: string;
  readonly label?: string;
  readonly text?: string;
  readonly docPath?: string;
  readonly model?: string;
  readonly meta?: Readonly<Record<string, unknown>>;
  readonly x?: number;
  readonly y?: number;
}

interface EdgeLike {
  readonly id: string;
  readonly from: string;
  readonly to: string;
}

function edge(id: string, from: string, to: string): EdgeLike {
  return { id, from, to };
}

function rawEdges(list: readonly EdgeLike[]): unknown[] {
  return list.map((item) => ({
    id: item.id,
    from: { nodeId: item.from, portId: 'out' },
    to: { nodeId: item.to, portId: 'in' },
  }));
}

const OPTIONS = { readOnly: false, defaultModel: 'model-default' };

function chainNodes(): NodeLike[] {
  return [
    { id: 'doc', type: 'document', label: '素材', docPath: 'a.md' },
    { id: 'a', type: 'ai', label: 'AI-A', model: 'm1' },
    { id: 'b', type: 'ai', label: 'AI-B', model: 'm2' },
    { id: 'c', type: 'ai', label: 'AI-C', model: 'm3' },
  ];
}

/** 一次完整运行后的画布：A→R1→B→R2→C，结果节点带 generatedBy。 */
function materializedNodes(): NodeLike[] {
  return [
    ...chainNodes(),
    { id: 'r1', type: 'text', label: 'A 的结果', meta: { generatedBy: 'a', generatedAt: '2026-12-01T00:00:00.000Z' } },
    { id: 'r2', type: 'text', label: 'B 的结果', meta: { generatedBy: 'b', generatedAt: '2026-12-01T00:01:00.000Z' } },
  ];
}

function materializedEdges(): unknown[] {
  return rawEdges([
    edge('e0', 'doc', 'a'),
    edge('x1', 'a', 'r1'),
    edge('x2', 'r1', 'b'),
    edge('y1', 'b', 'r2'),
    edge('y2', 'r2', 'c'),
  ]);
}

void test('纯提示词单 AI：链路只有一步，不需要任何连线', () => {
  const nodes: NodeLike[] = [{ id: 'ai', type: 'ai', text: '写一首短诗', model: 'm1' }];
  const plan = planChain(nodes, [], 'ai', OPTIONS);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.deepEqual(plan.aiSteps, [{ id: 'ai', title: 'AI', model: 'm1' }]);
  assert.deepEqual(plan.aiLinks, []);
  assert.equal(plan.headInputEdgeId, null);
  assert.equal(plan.promptOnly, true);
  assert.equal(plan.inputCount, 0);
});

void test('A→B→C：锚点取中间的 B 也能补齐整条链与两段直连路段', () => {
  const edges = rawEdges([edge('e0', 'doc', 'a'), edge('e1', 'a', 'b'), edge('e2', 'b', 'c')]);
  const plan = planChain(chainNodes(), edges, 'b', OPTIONS);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.deepEqual(plan.aiSteps.map((step) => step.id), ['a', 'b', 'c']);
  assert.deepEqual(plan.aiSteps.map((step) => step.model), ['m1', 'm2', 'm3']);
  assert.deepEqual(
    plan.aiLinks.map((link) => [link.edgeId, link.viaNodeId]),
    [
      ['e1', null],
      ['e2', null],
    ],
  );
  assert.equal(plan.headInputEdgeId, 'e0');
  assert.equal(plan.inputCount, 1);
});

void test('穿透：系统结果节点 A→R1→B→R2→C 仍识别为 3 步链', () => {
  const plan = planChain(materializedNodes(), materializedEdges(), 'c', OPTIONS);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.deepEqual(plan.aiSteps.map((step) => step.id), ['a', 'b', 'c']);
  assert.deepEqual(
    plan.aiLinks.map((link) => [link.edgeId, link.viaNodeId, link.viaGeneratedAt]),
    [
      ['x2', 'r1', '2026-12-01T00:00:00.000Z'],
      ['y2', 'r2', '2026-12-01T00:01:00.000Z'],
    ],
    '穿透路段改接的是 结果→下游AI 的边',
  );
  assert.equal(plan.inputCount, 1);
});

void test('手工文本（无 generatedBy）不穿透：链在文本处断开', () => {
  const nodes: NodeLike[] = [
    { id: 'a', type: 'ai', label: 'AI-A', text: '提炼', model: 'm1' },
    { id: 't', type: 'text', label: '用户手写的一段' },
    { id: 'b', type: 'ai', label: 'AI-B', model: 'm2' },
  ];
  const edges = rawEdges([edge('e1', 'a', 't'), edge('e2', 't', 'b')]);
  const fromB = planChain(nodes, edges, 'b', OPTIONS);
  assert.equal(fromB.ok, true);
  if (!fromB.ok) return;
  assert.deepEqual(fromB.aiSteps.map((step) => step.id), ['b']);
  assert.equal(fromB.singleStepHint, true, '手工文本阻隔时给出单步中性提示');

  const fromA = planChain(nodes, edges, 'a', OPTIONS);
  assert.equal(fromA.ok, true);
  if (!fromA.ok) return;
  assert.deepEqual(fromA.aiSteps.map((step) => step.id), ['a']);
  assert.equal(fromA.singleStepHint, false, '锚点自身没有上游，不提示');
});

void test('generatedBy 不匹配上游 AI 时不穿透', () => {
  const nodes: NodeLike[] = [
    { id: 'a', type: 'ai', label: 'AI-A', text: '提炼', model: 'm1' },
    { id: 'r', type: 'text', label: '别处生成', meta: { generatedBy: 'other-ai' } },
    { id: 'b', type: 'ai', label: 'AI-B', model: 'm2' },
  ];
  const plan = planChain(nodes, rawEdges([edge('e1', 'a', 'r'), edge('e2', 'r', 'b')]), 'b', OPTIONS);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.deepEqual(plan.aiSteps.map((step) => step.id), ['b']);
  assert.equal(plan.singleStepHint, true, '标记不匹配同样提示链已断');
});

void test('A→文档→B：文档阻隔时单步预检给出中性提示', () => {
  const nodes: NodeLike[] = [
    { id: 'a', type: 'ai', label: 'AI-A', text: '写', model: 'm1' },
    { id: 'd', type: 'document', label: '中间文档', docPath: 'b.md' },
    { id: 'b', type: 'ai', label: 'AI-B', model: 'm2' },
  ];
  const plan = planChain(nodes, rawEdges([edge('e1', 'a', 'd'), edge('e2', 'd', 'b')]), 'b', OPTIONS);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.deepEqual(plan.aiSteps.map((step) => step.id), ['b']);
  assert.equal(plan.singleStepHint, true);
});

void test('生成结果非单入：不穿透，但单步预检提示链已断', () => {
  const nodes: NodeLike[] = [
    { id: 'a', type: 'ai', label: 'AI-A', text: '写', model: 'm1' },
    { id: 'r', type: 'text', label: '结果', meta: { generatedBy: 'a' } },
    { id: 'b', type: 'ai', label: 'AI-B', model: 'm2' },
    { id: 'd', type: 'document', label: '另一份', docPath: 'c.md' },
  ];
  const plan = planChain(
    nodes,
    rawEdges([edge('e1', 'a', 'r'), edge('e2', 'r', 'b'), edge('e3', 'd', 'r')]),
    'b',
    OPTIONS,
  );
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.deepEqual(plan.aiSteps.map((step) => step.id), ['b']);
  assert.equal(plan.singleStepHint, true);
});

void test('单 AI + 1 份素材文档：普通单步，不提示"看似长链"', () => {
  const nodes: NodeLike[] = [
    { id: 'a', type: 'ai', label: 'AI-A', model: 'm1' },
    { id: 'd', type: 'document', label: '文档', docPath: 'a.md' },
  ];
  const plan = planChain(nodes, rawEdges([edge('e1', 'd', 'a')]), 'a', OPTIONS);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.aiSteps.length, 1);
  assert.equal(plan.singleStepHint, false);
});

void test('多输入：任一 AI 有两条入边即阻断并写明数量与节点名', () => {
  const nodes: NodeLike[] = [
    { id: 'doc', type: 'document', label: '素材', docPath: 'a.md' },
    { id: 't', type: 'text', label: '另一个人工输入' },
    { id: 'a', type: 'ai', label: 'AI-A', model: 'm1' },
  ];
  const edges = rawEdges([edge('e1', 'doc', 'a'), edge('e2', 't', 'a')]);
  const plan = planChain(nodes, edges, 'a', OPTIONS);
  assert.equal(plan.ok, false);
  if (plan.ok) return;
  assert.equal(plan.reason, 'multi_input');
  assert.match(plan.message, /AI-A/);
  assert.match(plan.message, /2 条入边/);
});

void test('分支：上游 AI 有两条 AI 出边时阻断', () => {
  const edges = rawEdges([edge('e1', 'a', 'b'), edge('e2', 'a', 'c')]);
  const plan = planChain(chainNodes(), edges, 'b', OPTIONS);
  assert.equal(plan.ok, false);
  if (plan.ok) return;
  assert.equal(plan.reason, 'branch');
  assert.match(plan.message, /AI-A/);
});

void test('汇合：下游 AI 有两条 AI 入边时阻断', () => {
  const edges = rawEdges([edge('e1', 'a', 'c'), edge('e2', 'b', 'c')]);
  const plan = planChain(chainNodes(), edges, 'c', OPTIONS);
  assert.equal(plan.ok, false);
  if (plan.ok) return;
  assert.equal(plan.reason, 'branch');
});

void test('环：A→B→A 阻断而不是死循环', () => {
  const edges = rawEdges([edge('e1', 'a', 'b'), edge('e2', 'b', 'a')]);
  const plan = planChain(chainNodes(), edges, 'b', OPTIONS);
  assert.equal(plan.ok, false);
  if (plan.ok) return;
  assert.equal(plan.reason, 'cycle');
});

void test('下游 AI 未选模型时阻断并点名该节点', () => {
  const nodes: NodeLike[] = [
    { id: 'a', type: 'ai', label: 'AI-A', text: '写', model: 'm1' },
    { id: 'b', type: 'ai', label: 'AI-B' },
  ];
  const plan = planChain(nodes, rawEdges([edge('e1', 'a', 'b')]), 'a', {
    readOnly: false,
    defaultModel: '',
  });
  assert.equal(plan.ok, false);
  if (plan.ok) return;
  assert.equal(plan.reason, 'no_model');
  assert.match(plan.message, /AI-B/);
});

void test('下游 AI 无指令无素材仍可运行：它会读取上游结果', () => {
  const nodes: NodeLike[] = [
    { id: 'a', type: 'ai', label: 'AI-A', text: '写', model: 'm1' },
    { id: 'b', type: 'ai', label: 'AI-B', model: 'm2' },
  ];
  const plan = planChain(nodes, rawEdges([edge('e1', 'a', 'b')]), 'a', OPTIONS);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.deepEqual(plan.aiSteps.map((step) => step.id), ['a', 'b']);
});

void test('空输入只看链路头：头节点无素材无指令即阻断', () => {
  const nodes: NodeLike[] = [
    { id: 'a', type: 'ai', label: 'AI-A', model: 'm1' },
    { id: 'b', type: 'ai', label: 'AI-B', text: '总结', model: 'm2' },
  ];
  const plan = planChain(nodes, rawEdges([edge('e1', 'a', 'b')]), 'b', OPTIONS);
  assert.equal(plan.ok, false);
  if (plan.ok) return;
  assert.equal(plan.reason, 'empty_input');
  assert.match(plan.message, /AI-A/);
});

void test('只读画布与非 AI 起点：预检直接阻断', () => {
  const readOnly = planChain(chainNodes(), [], 'a', { readOnly: true, defaultModel: 'm' });
  assert.equal(readOnly.ok, false);
  if (!readOnly.ok) assert.equal(readOnly.reason, 'readonly');

  const notAi = planChain(chainNodes(), [], 'doc', OPTIONS);
  assert.equal(notAi.ok, false);
  if (!notAi.ok) assert.equal(notAi.reason, 'not_ai');
});

function documentOf(nodes: readonly unknown[], edges: readonly unknown[] = []): CanvasDocument {
  return { schemaVersion: 4, nodes, edges } as unknown as CanvasDocument;
}

interface ShapeEdge {
  readonly id: string;
  readonly from: { readonly nodeId: string };
  readonly to: { readonly nodeId: string };
}

interface ShapeNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly meta?: Readonly<Record<string, unknown>>;
}

void test('直连改写：单批删除 A→B 并接上 结果→B，撤销一次整体还原', () => {
  const nodes = [
    { id: 'a', type: 'ai', x: 0, y: 0 },
    { id: 'r', type: 'text', x: 400, y: 0, label: '结果' },
    { id: 'b', type: 'ai', x: 800, y: 0 },
  ];
  const edges = [
    { id: 'e1', from: { nodeId: 'a', portId: 'out' }, to: { nodeId: 'r', portId: 'in' } },
    { id: 'e2', from: { nodeId: 'a', portId: 'out' }, to: { nodeId: 'b', portId: 'in' } },
  ];
  const commands = chainRelinkCommands({
    oldEdgeId: 'e2',
    newEdgeId: 'e3',
    resultNodeId: 'r',
    nextAiNodeId: 'b',
  });
  assert.deepEqual(commands.map((command) => command.kind), ['removeEdge', 'addEdge']);

  const forward = mutate(documentOf(nodes, edges), commands);
  assert.equal(forward.ok, true);
  if (!forward.ok) return;
  const forwardEdges = forward.document.edges as readonly ShapeEdge[];
  assert.deepEqual(forwardEdges.map((item) => item.id), ['e1', 'e3']);
  assert.equal(forwardEdges.find((item) => item.id === 'e3')?.from.nodeId, 'r');
  assert.equal(forwardEdges.find((item) => item.id === 'e3')?.to.nodeId, 'b');

  const undone = mutate(forward.document, forward.inverse);
  assert.equal(undone.ok, true);
  if (!undone.ok) return;
  assert.deepEqual(
    (undone.document.edges as readonly ShapeEdge[]).map((item) => item.id),
    ['e1', 'e2'],
  );
});

void test('穿透重跑：旧结果推移 + meta.historical 与新连线同批提交，撤销整体还原', () => {
  const nodes = [
    { id: 'a', type: 'ai', x: 0, y: 0 },
    { id: 'r1', type: 'text', x: 400, y: 0, label: '旧结果', meta: { generatedBy: 'a', generatedAt: 'old' } },
    { id: 'r2', type: 'text', x: 400, y: 140, label: '新结果', meta: { generatedBy: 'a', generatedAt: 'new' } },
    { id: 'b', type: 'ai', x: 800, y: 0 },
  ];
  const edges = [
    { id: 'e1', from: { nodeId: 'a', portId: 'out' }, to: { nodeId: 'r1', portId: 'in' } },
    { id: 'e2', from: { nodeId: 'r1', portId: 'out' }, to: { nodeId: 'b', portId: 'in' } },
    { id: 'e3', from: { nodeId: 'a', portId: 'out' }, to: { nodeId: 'r2', portId: 'in' } },
  ];
  const commands = chainRelinkCommands({
    oldEdgeId: 'e2',
    newEdgeId: 'e4',
    resultNodeId: 'r2',
    nextAiNodeId: 'b',
    archive: {
      nodeId: 'r1',
      meta: { generatedBy: 'a', generatedAt: 'old' },
      dx: CHAIN_HISTORY_NUDGE.dx,
      dy: CHAIN_HISTORY_NUDGE.dy,
    },
  });
  assert.deepEqual(
    commands.map((command) => command.kind),
    ['move', 'updateNode', 'removeEdge', 'addEdge'],
    '推移、历史标记与改线必须在同一批命令里',
  );

  const before = documentOf(nodes, edges);
  const forward = mutate(before, commands);
  assert.equal(forward.ok, true);
  if (!forward.ok) return;
  const archived = (forward.document.nodes as readonly ShapeNode[]).find((node) => node.id === 'r1');
  assert.equal(archived?.x, 400 + CHAIN_HISTORY_NUDGE.dx);
  assert.equal(archived?.y, CHAIN_HISTORY_NUDGE.dy);
  assert.equal(archived?.meta?.historical, true);
  assert.equal(archived?.meta?.generatedBy, 'a', '历史标记不得丢失来源');
  assert.equal(archived?.meta?.generatedAt, 'old');
  const bridged = (forward.document.edges as readonly ShapeEdge[]).find((item) => item.id === 'e4');
  assert.equal(bridged?.from.nodeId, 'r2');
  assert.equal(bridged?.to.nodeId, 'b');
  assert.equal(
    (forward.document.edges as readonly ShapeEdge[]).some((item) => item.id === 'e2'),
    false,
  );

  const undone = mutate(forward.document, forward.inverse);
  assert.equal(undone.ok, true);
  if (!undone.ok) return;
  const restored = (undone.document.nodes as readonly ShapeNode[]).find((node) => node.id === 'r1');
  assert.equal(restored?.x, 400);
  assert.equal(restored?.y, 0);
  assert.equal(restored?.meta?.historical, undefined, '撤销后历史标记消失');
  assert.equal(
    (undone.document.edges as readonly ShapeEdge[]).some((item) => item.id === 'e2'),
    true,
  );
});