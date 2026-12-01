/**
 * 证据勾选纯逻辑：默认前 5、上限 10 阻止、取消后可再选。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  applyDefaultSelection,
  RECALL_DEFAULT_SELECTED,
  RECALL_MAX_SELECTED,
  selectionSummary,
  toggleEvidenceSelection,
} from '../../../src/core/recall/selection.ts';

interface Item {
  readonly chunkId: string;
  selected: boolean;
}

function items(count: number): Item[] {
  return Array.from({ length: count }, (_, index) => ({
    chunkId: `c${index}`,
    selected: false,
  }));
}

void test('默认勾选前 5 条，其余取消', () => {
  const result = applyDefaultSelection(items(8));
  assert.deepEqual(
    result.map((item) => item.selected),
    [true, true, true, true, true, false, false, false],
  );
  assert.equal(RECALL_DEFAULT_SELECTED, 5);
});

void test('不足 5 条时全部选中', () => {
  const result = applyDefaultSelection(items(3));
  assert.ok(result.every((item) => item.selected));
});

void test('达到上限 10 时新增被阻止，原数组不变', () => {
  const full = items(RECALL_MAX_SELECTED).map((item) => ({ ...item, selected: true }));
  const result = toggleEvidenceSelection(full, 'c0');
  // 已选目标取消不受上限影响。
  assert.equal(result.blocked, false);
  assert.equal(result.items[0]?.selected, false);

  const atLimit = items(RECALL_MAX_SELECTED + 1).map((item, index) => ({
    ...item,
    selected: index < RECALL_MAX_SELECTED,
  }));
  const blocked = toggleEvidenceSelection(atLimit, `c${RECALL_MAX_SELECTED}`);
  assert.equal(blocked.blocked, true);
  assert.deepEqual(blocked.items, atLimit);
});

void test('取消已选项后可勾选新项', () => {
  const source = items(12).map((item, index) => ({
    ...item,
    selected: index < RECALL_MAX_SELECTED,
  }));
  const afterCancel = toggleEvidenceSelection(source, 'c3');
  assert.equal(afterCancel.blocked, false);
  assert.equal(afterCancel.items[3]?.selected, false);

  const afterSelect = toggleEvidenceSelection(afterCancel.items, 'c11');
  assert.equal(afterSelect.blocked, false);
  assert.equal(afterSelect.items[11]?.selected, true);
  assert.deepEqual(selectionSummary(afterSelect.items), { total: 12, selected: 10 });
});