/**
 * 路由纯逻辑：输入收集、关键词匹配、AI 判定消息/解析、去重拼接。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAiJudgeMessages,
  collectRouteInputs,
  collectRouteTarget,
  dedupeFragments,
  joinFragments,
  matchByKeyword,
  parseAiJudgeResponse,
  parseKeywordRule,
} from '../../../src/app/canvas/route-config.ts';

const nodes = [
  { id: 'r', type: 'route', label: '路由' },
  { id: 't1', type: 'text', label: '成本下降' },
  { id: 't2', type: 'text', label: '预算上调' },
  { id: 't3', type: 'text', label: '与成本无关' },
  { id: 'd1', type: 'document', label: '文档' },
  { id: 'out', type: 'text', label: '目标' },
];

void test('parseKeywordRule：换行/中英逗号/竖线切分，trim + 小写 + 去空', () => {
  assert.deepEqual(parseKeywordRule(' 成本 ,预算\n\n成本，|  COST  |'), [
    '成本',
    '预算',
    '成本',
    'cost',
  ]);
  assert.deepEqual(parseKeywordRule(' ,，|\n'), []);
});

void test('matchByKeyword：小写包含匹配，返回 0-based 索引', () => {
  const fragments = ['成本下降', 'Budget 上调', '无关'];
  assert.deepEqual(matchByKeyword(fragments, ['成本']), [0]);
  assert.deepEqual(matchByKeyword(fragments, ['budget', '无关']), [1, 2]);
  assert.deepEqual(matchByKeyword(fragments, []), []);
});

void test('collectRouteInputs：按入边顺序、仅 text、自环忽略、同源去重', () => {
  const edges = [
    { from: { nodeId: 't1' }, to: { nodeId: 'r' } },
    { from: { nodeId: 'd1' }, to: { nodeId: 'r' } },
    { from: { nodeId: 'r' }, to: { nodeId: 'r' } },
    { from: { nodeId: 't2' }, to: { nodeId: 'r' } },
    { from: { nodeId: 't1' }, to: { nodeId: 'r' } },
  ];
  assert.deepEqual(collectRouteInputs('r', nodes, edges), ['成本下降', '预算上调']);
});

void test('collectRouteTarget：唯一 text 目标；0/多个时 targetId=null', () => {
  assert.deepEqual(collectRouteTarget('r', nodes, [{ from: { nodeId: 'r' }, to: { nodeId: 'out' } }]), {
    targetId: 'out',
    count: 1,
  });
  assert.deepEqual(collectRouteTarget('r', nodes, []), { targetId: null, count: 0 });
  assert.deepEqual(
    collectRouteTarget('r', nodes, [
      { from: { nodeId: 'r' }, to: { nodeId: 'out' } },
      { from: { nodeId: 'r' }, to: { nodeId: 't1' } },
      { from: { nodeId: 'r' }, to: { nodeId: 'd1' } },
    ]),
    { targetId: null, count: 2 },
  );
});

void test('buildAiJudgeMessages：规则进 system，片段 1-based 编号进 user', () => {
  const messages = buildAiJudgeMessages('选出与成本有关的片段', ['甲', '乙']);
  assert.match(messages.system, /^选出与成本有关的片段\n\n只返回命中片段的编号 JSON 数组/);
  assert.equal(messages.user, '【1】甲\n【2】乙');
});

void test('parseAiJudgeResponse：1-based 转 0-based、升序去重、支持围栏', () => {
  assert.deepEqual(parseAiJudgeResponse('[3,1,3]', 3), { ok: true, hits: [0, 2] });
  assert.deepEqual(parseAiJudgeResponse('```json\n[2]\n```', 3), { ok: true, hits: [1] });
  assert.deepEqual(parseAiJudgeResponse('[]', 3), { ok: true, hits: [] });
});

void test('parseAiJudgeResponse：非数组/非整数/越界/解析失败 → ok:false', () => {
  for (const text of ['{"hit":1}', '["1"]', '[0]', '[4]', '[1.5]', '不是 JSON', '']) {
    assert.deepEqual(parseAiJudgeResponse(text, 3), { ok: false });
  }
});

void test('dedupeFragments：空白折叠 + 小写归一，保留首个原始文本', () => {
  assert.deepEqual(dedupeFragments(['A  b', 'a b', 'c', 'A\tB']), ['A  b', 'c']);
});

void test('joinFragments：空数组为空串，多段以 \\n\\n 拼接', () => {
  assert.equal(joinFragments([]), '');
  assert.equal(joinFragments(['甲', '乙']), '甲\n\n乙');
});