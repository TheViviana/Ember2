/**
 * route 执行链：无目标/无输入/空规则/无命中/解析失败/超长/取消/只读/撤销恢复。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mutate, type CanvasCommand, type CanvasDocument } from '#canvas-format';
import { runRouteNode, type RouteRunNode } from '../../../src/app/canvas/route-node-run.ts';
import {
  collectRouteInputs,
  collectRouteTarget,
} from '../../../src/app/canvas/route-config.ts';

interface HarnessResult {
  readonly outcome: Awaited<ReturnType<typeof runRouteNode>>;
  readonly notices: readonly string[];
  readonly flashes: readonly ('ok' | 'fail')[];
  readonly commands: readonly CanvasCommand[];
  readonly judged: number;
}

async function run(overrides: {
  readonly node?: Partial<RouteRunNode>;
  readonly fragments?: readonly string[];
  readonly targetId?: string | null;
  readonly readOnly?: boolean;
  readonly signal?: AbortSignal;
  readonly judge?: () => Promise<{ readonly ok: true; readonly hits: readonly number[] } | { readonly ok: false }>;
} = {}): Promise<HarnessResult> {
  const notices: string[] = [];
  const flashes: ('ok' | 'fail')[] = [];
  const commands: CanvasCommand[] = [];
  let judged = 0;
  const node: RouteRunNode = {
    id: 'r',
    type: 'route',
    label: '路由',
    text: '成本',
    ...overrides.node,
  };
  const outcome = await runRouteNode('r', {
    isReadOnly: () => overrides.readOnly === true,
    signal: overrides.signal,
    readNode: (id) => (id === 'r' ? node : null),
    collectInputs: () => ({
      fragments: overrides.fragments ?? ['成本下降', '预算是另一回事'],
      targetId: overrides.targetId === undefined ? 'out' : overrides.targetId,
    }),
    judgeByAi: () => {
      judged += 1;
      return overrides.judge?.() ?? Promise.resolve({ ok: true, hits: [0] });
    },
    notice: (message) => notices.push(message),
    flash: (_id, kind) => flashes.push(kind),
    executeCommands: (cmds) => {
      commands.push(...cmds);
    },
  });
  return { outcome, notices, flashes, commands, judged };
}

void test('无输出目标：不发起 AI 请求，只提示且不写', async () => {
  const result = await run({ targetId: null, node: { match: 'ai', text: '判断' } });
  assert.deepEqual(result.outcome, { kind: 'failed', reason: 'no-target' });
  assert.equal(result.judged, 0);
  assert.equal(result.commands.length, 0);
  assert.equal(result.notices[0], '路由需要唯一的文本输出目标');
});

void test('AI 判定解析失败：目标不变 + 警告', async () => {
  const result = await run({
    node: { match: 'ai', text: '判断相关性' },
    judge: () => Promise.resolve({ ok: false }),
  });
  assert.deepEqual(result.outcome, { kind: 'failed', reason: 'ai-parse' });
  assert.equal(result.commands.length, 0);
  assert.equal(result.notices[0], 'AI 判定结果无法解析');
  assert.deepEqual(result.flashes, ['fail']);
});

void test('关键词规则为空：拒绝执行', async () => {
  const result = await run({ node: { text: ' ,，|\n' } });
  assert.deepEqual(result.outcome, { kind: 'failed', reason: 'empty-rule' });
  assert.equal(result.commands.length, 0);
  assert.equal(result.notices[0], '请填写关键词或改 AI 判定');
});

void test('命中 0 段：目标不变 + 提示', async () => {
  const result = await run({ node: { text: '不存在' } });
  assert.deepEqual(result.outcome, { kind: 'no-match', inputCount: 2 });
  assert.equal(result.commands.length, 0);
  assert.equal(result.notices[0], '无命中片段，目标保持不变');
});

void test('输出超长：拒绝并提示', async () => {
  const result = await run({ fragments: [`成本${'x'.repeat(100_001)}`] });
  assert.deepEqual(result.outcome, { kind: 'failed', reason: 'too-long' });
  assert.equal(result.commands.length, 0);
  assert.match(result.notices[0] ?? '', /筛选结果超过 100000 字符/);
});

// 口径：runner 取消仍返回 failed/cancelled（与 plan §4.5 一致）；
// UI 层对 cancelled 不展示状态、不记录可展示 outcome，所以场景日志里看到的是 [null]。
void test('取消：不写、不闪、不新增历史', async () => {
  const controller = new AbortController();
  controller.abort();
  const result = await run({ signal: controller.signal });
  assert.deepEqual(result.outcome, { kind: 'failed', reason: 'cancelled' });
  assert.equal(result.commands.length, 0);
  assert.deepEqual(result.flashes, []);
  assert.deepEqual(result.notices, []);
});

void test('只读画布：运行前拒绝', async () => {
  const result = await run({ readOnly: true });
  assert.deepEqual(result.outcome, { kind: 'failed', reason: 'apply' });
  assert.equal(result.commands.length, 0);
  assert.equal(result.notices[0], '画布只读，无法运行路由');
});

void test('多下游文本：提示不写', async () => {
  const result = await run({ targetId: null });
  assert.deepEqual(result.outcome, { kind: 'failed', reason: 'no-target' });
  assert.equal(result.commands.length, 0);
});

void test('命中后单条写回，撤销一次恢复目标全文', async () => {
  let doc: CanvasDocument = {
    schemaVersion: 4,
    nodes: [
      { id: 't1', type: 'text', x: 0, y: 0, label: '成本下降' },
      { id: 'r', type: 'route', x: 100, y: 0, label: '路由', text: '成本' },
      { id: 'out', type: 'text', x: 200, y: 0, label: '旧文' },
    ],
    edges: [
      { id: 'e1', from: { nodeId: 't1', portId: 'out' }, to: { nodeId: 'r', portId: 'in' } },
      { id: 'e2', from: { nodeId: 'r', portId: 'out' }, to: { nodeId: 'out', portId: 'in' } },
    ],
  };
  const notices: string[] = [];
  let inverse: readonly CanvasCommand[] = [];
  const outcome = await runRouteNode('r', {
    isReadOnly: () => false,
    readNode: () => ({ id: 'r', type: 'route', label: '路由', text: '成本' }),
    collectInputs: () => ({
      fragments: collectRouteInputs('r', doc.nodes, doc.edges),
      targetId: collectRouteTarget('r', doc.nodes, doc.edges).targetId,
    }),
    judgeByAi: () => Promise.resolve({ ok: false }),
    notice: (message) => notices.push(message),
    flash: () => undefined,
    executeCommands: (commands) => {
      const applied = mutate(doc, commands);
      assert.equal(applied.ok, true);
      if (!applied.ok) return;
      doc = applied.document;
      inverse = applied.inverse;
    },
  });

  assert.deepEqual(outcome, {
    kind: 'matched',
    inputCount: 1,
    hitCount: 1,
    targetNodeId: 'out',
  });
  assert.equal((doc.nodes[2] as { label?: string }).label, '成本下降');
  assert.deepEqual(notices, []);

  const undone = mutate(doc, inverse);
  assert.equal(undone.ok, true);
  if (undone.ok) {
    assert.equal((undone.document.nodes[2] as { label?: string }).label, '旧文');
  }
});