/**
 * AI 结果节点落位纯几何：右侧优先、纵向按阻塞节点实际高度让位、无空位显式失败。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_RESULT_GAP,
  AI_RESULT_NODE_HEIGHT,
  AI_RESULT_NODE_WIDTH,
  planAiResultPlacement,
  type AiPlacementRect,
} from '../../../src/app/canvas/ai-result-placement.ts';

function rect(id: string, x: number, y: number, w = 160, h = AI_RESULT_NODE_HEIGHT): AiPlacementRect {
  return { id, x, y, w, h };
}

const SOURCE: AiPlacementRect = { id: 'ai1', x: 0, y: 0, w: 360, h: 140 };

void test('右侧空位：落在 AI 节点右缘外一个间距处，与源节点同顶', () => {
  assert.deepEqual(planAiResultPlacement([SOURCE], 'ai1'), {
    ok: true,
    x: SOURCE.x + SOURCE.w + AI_RESULT_GAP,
    y: SOURCE.y,
  });
});

void test('右侧被占：让到阻塞节点实际底边之下一个间距，不贴边', () => {
  const blocker = rect('t1', SOURCE.x + SOURCE.w + AI_RESULT_GAP, 0, 160, 96);
  const placed = planAiResultPlacement([SOURCE, blocker], 'ai1');
  assert.deepEqual(placed, { ok: true, x: blocker.x, y: blocker.y + blocker.h + AI_RESULT_GAP });
  assert.ok(placed.ok && placed.y > blocker.y + blocker.h, '与阻塞节点之间保留间距');
});

void test('连续阻塞：按每个阻塞节点的实际高度逐段下移', () => {
  const x = SOURCE.x + SOURCE.w + AI_RESULT_GAP;
  const first = rect('t1', x, 0, AI_RESULT_NODE_WIDTH, 96);
  const second = rect('t2', x, 96 + AI_RESULT_GAP, AI_RESULT_NODE_WIDTH, 200);
  const placed = planAiResultPlacement([SOURCE, first, second], 'ai1');
  assert.deepEqual(placed, { ok: true, x, y: second.y + second.h + AI_RESULT_GAP });
});

void test('同列但纵向不重叠：保持源节点顶部，不无谓下移', () => {
  const far = rect('t9', SOURCE.x + SOURCE.w + AI_RESULT_GAP, 1000, 160, 96);
  assert.deepEqual(planAiResultPlacement([SOURCE, far], 'ai1'), {
    ok: true,
    x: SOURCE.x + SOURCE.w + AI_RESULT_GAP,
    y: 0,
  });
});

void test('无空位：让位次数用尽后显式失败，而不是重叠落位', () => {
  const x = SOURCE.x + SOURCE.w + AI_RESULT_GAP;
  const stack = Array.from({ length: 300 }, (_, index) => rect(`t${index}`, x, index * AI_RESULT_NODE_HEIGHT));
  assert.deepEqual(planAiResultPlacement([SOURCE, ...stack], 'ai1'), {
    ok: false,
    reason: 'no_space',
  });
});

void test('源节点缺失：按无空位失败，不落在原点', () => {
  assert.deepEqual(planAiResultPlacement([], 'ghost'), { ok: false, reason: 'no_space' });
});