import assert from 'node:assert/strict';
import { test } from 'node:test';
import { nextFocusIndex } from '../../src/ui/use-modal-focus.ts';

void test('Tab 在首尾循环，Shift+Tab 反向', () => {
  assert.equal(nextFocusIndex(3, 2, false), 0);
  assert.equal(nextFocusIndex(3, 0, true), 2);
  assert.equal(nextFocusIndex(3, 1, false), 2);
  assert.equal(nextFocusIndex(0, -1, false), -1);
});

void test('当前焦点不在列表内时，正向落到第一个、反向落到最后一个', () => {
  assert.equal(nextFocusIndex(3, -1, false), 0);
  assert.equal(nextFocusIndex(3, -1, true), 2);
});