/**
 * 手动走子 v2：多 AI 线性链预检口径与连线改写。
 * 覆盖 A→B→C 顺序、锚点居中补齐整链、素材多入、分支/汇合/环/模型缺失/空输入阻断，
 * 以及「A → B」原子改写为「A → 结果文本 → B」后可整体撤销。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mutate, type CanvasDocument } from '#canvas-format';
import {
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

void test('纯提示词单 AI：链路只有一步，不需要任何连线', () => {
  const nodes: NodeLike[] = [{ id: 'ai', type: 'ai', text: '写一首短诗', model: 'm1' }];
  const plan = planChain(nodes, [], 'ai', OPTIONS);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.deepEqual(plan.aiSteps, [{ id: 'ai', title: 'AI', model: 'm1' }]);
  assert.deepEqual(plan.aiEdges, []);
  assert.equal(plan.headInputEdgeId, null);
  assert.equal(plan.promptOnly, true);
  assert.equal(plan.inputCount, 0);
});

void test('A→B→C：锚点取中间的 B 也能补齐整条链与两段 AI 连线', () => {
  const nodes = chainNodes();
  const edges = rawEdges([edge('e0', 'doc', 'a'), edge('e1', 'a', 'b'), edge('e2', 'b', 'c')]);
  const plan = planChain(nodes, edges, 'b', OPTIONS);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.deepEqual(plan.aiSteps.map((step) => step.id), ['a', 'b', 'c']);
  assert.deepEqual(plan.aiSteps.map((step) => step.title), ['AI-A', 'AI-B', 'AI-C']);
  assert.deepEqual(plan.aiSteps.map((step) => step.model), ['m1', 'm2', 'm3']);
  assert.deepEqual(plan.aiEdges, ['e1', 'e2']);
  assert.equal(plan.headInputEdgeId, 'e0');
  assert.equal(plan.inputCount, 1);
  assert.deepEqual(plan.inputTitles, ['素材']);
  assert.equal(plan.promptOnly, false);
});

void test('链路头多份素材不再判分支：文档 + 提示词 + 文本都计入输入', () => {
  const nodes: NodeLike[] = [
    { id: 'doc', type: 'document', label: '甲文', docPath: 'a.md' },
    { id: 'prompt', type: 'prompt', text: '润色' },
    { id: 'text', type: 'text', label: '上一版结果' },
    { id: 'a', type: 'ai', label: 'AI-A', model: 'm1' },
  ];
  const edges = rawEdges([
    edge('e1', 'doc', 'a'),
    edge('e2', 'prompt', 'a'),
    edge('e3', 'text', 'a'),
  ]);
  const plan = planChain(nodes, edges, 'a', OPTIONS);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.inputCount, 3);
  assert.deepEqual(plan.inputTitles, ['甲文', '润色', '上一版结果']);
  assert.equal(plan.headInputEdgeId, null, '多入边没有唯一首段可点火');
});

void test('分支：上游 AI 有两条 AI 出边时阻断', () => {
  const nodes = chainNodes();
  const edges = rawEdges([edge('e1', 'a', 'b'), edge('e2', 'a', 'c')]);
  const plan = planChain(nodes, edges, 'b', OPTIONS);
  assert.equal(plan.ok, false);
  if (plan.ok) return;
  assert.equal(plan.reason, 'branch');
  assert.match(plan.message, /AI-A/);
});

void test('汇合：下游 AI 有两条 AI 入边时阻断', () => {
  const nodes = chainNodes();
  const edges = rawEdges([edge('e1', 'a', 'c'), edge('e2', 'b', 'c')]);
  const plan = planChain(nodes, edges, 'c', OPTIONS);
  assert.equal(plan.ok, false);
  if (plan.ok) return;
  assert.equal(plan.reason, 'branch');
});

void test('环：A→B→A 阻断而不是死循环', () => {
  const nodes = chainNodes();
  const edges = rawEdges([edge('e1', 'a', 'b'), edge('e2', 'b', 'a')]);
  const plan = planChain(nodes, edges, 'b', OPTIONS);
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
  const nodes = chainNodes();
  const readOnly = planChain(nodes, [], 'a', { readOnly: true, defaultModel: 'm' });
  assert.equal(readOnly.ok, false);
  if (!readOnly.ok) assert.equal(readOnly.reason, 'readonly');

  const notAi = planChain(nodes, [], 'doc', OPTIONS);
  assert.equal(notAi.ok, false);
  if (!notAi.ok) assert.equal(notAi.reason, 'not_ai');
});

function documentOf(nodes: readonly unknown[], edges: readonly unknown[] = []): CanvasDocument {
  return { schemaVersion: 4, nodes, edges } as unknown as CanvasDocument;
}

void test('连线改写：单批删除 A→B 并接上 结果→B，撤销一次整体还原', () => {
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
  assert.equal(commands.length, 2, '两段改动必须在同一批命令里提交');

  const forward = mutate(documentOf(nodes, edges), commands);
  assert.equal(forward.ok, true);
  if (!forward.ok) return;
  const forwardEdges = forward.document.edges as readonly {
    readonly id: string;
    readonly from: { readonly nodeId: string };
    readonly to: { readonly nodeId: string };
  }[];
  assert.deepEqual(forwardEdges.map((item) => item.id), ['e1', 'e3']);
  const bridged = forwardEdges.find((item) => item.id === 'e3');
  assert.equal(bridged?.from.nodeId, 'r');
  assert.equal(bridged?.to.nodeId, 'b');

  const undone = mutate(forward.document, forward.inverse);
  assert.equal(undone.ok, true);
  if (!undone.ok) return;
  const restored = undone.document.edges as readonly { readonly id: string }[];
  assert.deepEqual(restored.map((item) => item.id), ['e1', 'e2'], '撤销后原始 A→B 连线回来');
});