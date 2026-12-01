/**
 * 看板范围与建议条（H11）：纯函数行为断言，不再读取 BoardView.tsx / CSS 源码。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  boardRangeOf,
  buildSuggestions,
  rangeStart,
} from '../../../src/features/board/board-scope.ts';
import { DAY_MS } from '../../../src/features/board/model.ts';

void test('rangeStart：全部范围返回 null，30/90/182 按滚动窗口回退', () => {
  const now = new Date(2026, 5, 15, 10, 30);
  assert.equal(rangeStart(now, 'all'), null);
  for (const [range, days] of [
    ['30', 30],
    ['90', 90],
    ['182', 182],
  ] as const) {
    assert.equal(rangeStart(now, range)?.getTime(), now.getTime() - days * DAY_MS);
  }
});

void test('rangeStart：跨年与跨午夜都按毫秒精确回退，且不修改入参', () => {
  const newYear = new Date(2026, 0, 1, 0, 30);
  assert.equal(
    rangeStart(newYear, '30')?.getTime(),
    newYear.getTime() - 30 * DAY_MS,
    '跨年时仍是 30 天前同一时刻',
  );

  const nearMidnight = new Date(2026, 10, 2, 23, 59, 59, 500);
  const stamp = nearMidnight.getTime();
  assert.equal(rangeStart(nearMidnight, '90')?.getTime(), stamp - 90 * DAY_MS);
  assert.equal(nearMidnight.getTime(), stamp, '入参 Date 不被修改');
});

void test('boardRangeOf：持久化天数换算成展示范围', () => {
  assert.equal(boardRangeOf(null), 'all');
  assert.equal(boardRangeOf(30), '30');
  assert.equal(boardRangeOf(90), '90');
  assert.equal(boardRangeOf(182), '182');
  assert.equal(boardRangeOf(45), 'all', '未知天数按全部处理');
});

void test('buildSuggestions：五类计数按固定顺序返回，零项被隐藏', () => {
  assert.deepEqual(
    buildSuggestions({
      unclassified: 3,
      isolated: 2,
      broken: 1,
      stale: 4,
      uncovered: 5,
    }),
    [
      { kind: 'unclassified', count: 3 },
      { kind: 'isolated', count: 2 },
      { kind: 'broken', count: 1 },
      { kind: 'stale', count: 4 },
      { kind: 'uncovered', count: 5 },
    ],
  );

  assert.deepEqual(
    buildSuggestions({
      unclassified: 0,
      isolated: 0,
      broken: 2,
      stale: 0,
      uncovered: 1,
    }),
    [
      { kind: 'broken', count: 2 },
      { kind: 'uncovered', count: 1 },
    ],
  );
});

void test('buildSuggestions：全部健康时返回空清单', () => {
  assert.deepEqual(
    buildSuggestions({ unclassified: 0, isolated: 0, broken: 0, stale: 0, uncovered: 0 }),
    [],
  );
});