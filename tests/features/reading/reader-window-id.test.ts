/**
 * reader-window-id：`reader/<sha256>` 的构造与解析。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  readerHashFromWindowId,
  readerWindowId,
} from '../../../src/features/reading/reader-window-id.ts';

const HASH = '60d240170fe4f18c13076c62752a6e48ed885ac8c592e2a1c6f9985f22971856';

void test('构造并解析', () => {
  assert.equal(readerWindowId(HASH), `reader/${HASH}`);
  assert.equal(readerHashFromWindowId(readerWindowId(HASH)), HASH);
});

void test('非阅读器窗口 / 非法 hash → null', () => {
  assert.equal(readerHashFromWindowId('media/doc/a.pdf'), null);
  assert.equal(readerHashFromWindowId('reader/'), null);
  assert.equal(readerHashFromWindowId(`reader/${HASH.toUpperCase()}`), null);
  assert.equal(readerHashFromWindowId(`reader/${HASH.slice(1)}`), null);
  assert.equal(readerHashFromWindowId(`reader/${HASH}x`), null);
});