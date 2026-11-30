/**
 * 手动走子 v1：单 AI 线性链预检口径。
 * 覆盖纯提示词链、标准单入单出链，以及多 AI / 分支 / 环 / 只读 / 空输入等阻断。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { planChain } from '../../../src/app/canvas/chain-plan.ts';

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

void test('纯提示词链：没有连线也成立，链路只有 AI 一步', () => {
  const nodes: NodeLike[] = [{ id: 'ai', type: 'ai', text: '写一首短诗', model: 'm1' }];
  const plan = planChain(nodes, [], 'ai', OPTIONS);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.deepEqual(plan.steps.map((step) => step.id), ['ai']);
  assert.equal(plan.aiIndex, 0);
  assert.equal(plan.edgeIds.length, 0);
  assert.equal(plan.promptOnly, true);
  assert.equal(plan.model, 'm1');
});

void test('标准单入单出链：文档 → AI → 文本，步骤与边一一对应', () => {
  const nodes: NodeLike[] = [
    { id: 'doc', type: 'document', label: '素材', docPath: 'a.md' },
    { id: 'ai', type: 'ai', model: 'm1' },
    { id: 'out', type: 'text', label: '结果位' },
  ];
  const edges = rawEdges([edge('e1', 'doc', 'ai'), edge('e2', 'ai', 'out')]);
  const plan = planChain(nodes, edges, 'ai', OPTIONS);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.deepEqual(plan.steps.map((step) => step.id), ['doc', 'ai', 'out']);
  assert.equal(plan.aiIndex, 1);
  assert.deepEqual(plan.edgeIds, ['e1', 'e2']);
  assert.equal(plan.inputCount, 1);
  assert.equal(plan.promptOnly, false);
});

void test('多 AI 串联：首版阻断', () => {
  const nodes: NodeLike[] = [
    { id: 'ai0', type: 'ai', text: '上游', model: 'm' },
    { id: 'ai1', type: 'ai', text: '下游', model: 'm' },
  ];
  const plan = planChain(nodes, rawEdges([edge('e1', 'ai0', 'ai1')]), 'ai1', OPTIONS);
  assert.equal(plan.ok, false);
  if (plan.ok) return;
  assert.equal(plan.reason, 'multi_ai');
});

void test('链路分支：任一节点出现两条出边即阻断', () => {
  const nodes: NodeLike[] = [
    { id: 'doc', type: 'document', docPath: 'a.md' },
    { id: 'ai', type: 'ai', text: 'p', model: 'm' },
    { id: 'out', type: 'text' },
    { id: 'other', type: 'text' },
  ];
  const edges = rawEdges([
    edge('e1', 'doc', 'ai'),
    edge('e2', 'ai', 'out'),
    edge('e3', 'ai', 'other'),
  ]);
  const plan = planChain(nodes, edges, 'ai', OPTIONS);
  assert.equal(plan.ok, false);
  if (plan.ok) return;
  assert.equal(plan.reason, 'branch');
});

void test('链路存在环：阻断而不是死循环', () => {
  const nodes: NodeLike[] = [
    { id: 'ai', type: 'ai', text: 'p', model: 'm' },
    { id: 't1', type: 'text' },
  ];
  const edges = rawEdges([edge('e1', 'ai', 't1'), edge('e2', 't1', 'ai')]);
  const plan = planChain(nodes, edges, 'ai', OPTIONS);
  assert.equal(plan.ok, false);
  if (plan.ok) return;
  assert.equal(plan.reason, 'cycle');
});

void test('只读画布：预检直接阻断', () => {
  const nodes: NodeLike[] = [{ id: 'ai', type: 'ai', text: 'p', model: 'm' }];
  const plan = planChain(nodes, [], 'ai', { readOnly: true, defaultModel: 'm' });
  assert.equal(plan.ok, false);
  if (plan.ok) return;
  assert.equal(plan.reason, 'readonly');
});

void test('未选择模型：节点与全局都为空时阻断', () => {
  const nodes: NodeLike[] = [{ id: 'ai', type: 'ai', text: 'p' }];
  const plan = planChain(nodes, [], 'ai', { readOnly: false, defaultModel: '  ' });
  assert.equal(plan.ok, false);
  if (plan.ok) return;
  assert.equal(plan.reason, 'no_model');
});

void test('空输入：提示词为空且无上游素材时阻断', () => {
  const nodes: NodeLike[] = [{ id: 'ai', type: 'ai', model: 'm' }];
  const plan = planChain(nodes, [], 'ai', OPTIONS);
  assert.equal(plan.ok, false);
  if (plan.ok) return;
  assert.equal(plan.reason, 'empty_input');
});

void test('链路包含暂不支持整链的节点：阻断', () => {
  const nodes: NodeLike[] = [
    { id: 'split', type: 'split' },
    { id: 'ai', type: 'ai', text: 'p', model: 'm' },
  ];
  const plan = planChain(nodes, rawEdges([edge('e1', 'split', 'ai')]), 'ai', OPTIONS);
  assert.equal(plan.ok, false);
  if (plan.ok) return;
  assert.equal(plan.reason, 'unsupported');
});

void test('非 AI 节点不能作为整链起点', () => {
  const nodes: NodeLike[] = [{ id: 'doc', type: 'document', docPath: 'a.md' }];
  const plan = planChain(nodes, [], 'doc', OPTIONS);
  assert.equal(plan.ok, false);
  if (plan.ok) return;
  assert.equal(plan.reason, 'not_ai');
});

void test('节点标题回落到类型名，供预检卡展示', () => {
  const nodes: NodeLike[] = [
    { id: 'doc', type: 'document', docPath: 'a.md' },
    { id: 'ai', type: 'ai', model: 'm' },
  ];
  const plan = planChain(nodes, rawEdges([edge('e1', 'doc', 'ai')]), 'ai', OPTIONS);
  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.equal(plan.steps[0]?.title, '文档');
  assert.equal(plan.steps[1]?.title, 'AI');
});