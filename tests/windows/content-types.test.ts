/**
 * 窗口内容类型常量测试：字面值固定 + 可直接传给 registerWindowContent。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EDITOR_WINDOW_CONTENT,
  READER_WINDOW_CONTENT,
} from '../../src/windows/content-types.ts';

void test('窗口内容类型常量：字面值保持不变', () => {
  assert.equal(EDITOR_WINDOW_CONTENT, 'editor');
  assert.equal(READER_WINDOW_CONTENT, 'reader');
});