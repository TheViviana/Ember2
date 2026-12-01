import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countVisibleChars } from '../../../src/app/canvas/text-metrics.ts';

void test('去掉半角空白、换行与制表符后计长度', () => {
  assert.equal(countVisibleChars('a b\nc\td'), 4);
});

void test('全角空格属于 \\s，按旧实现一并忽略', () => {
  assert.equal(countVisibleChars('a\u3000b'), 2);
});

void test('空串与纯空白返回 0', () => {
  assert.equal(countVisibleChars(''), 0);
  assert.equal(countVisibleChars(' \n\t '), 0);
});