/**
 * epub-font-size：全局字号偏好的读写与档位加减。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_EPUB_FONT_SIZE,
  EPUB_FONT_SIZE_STORAGE_KEY,
  readEpubFontSize,
  stepEpubFontSize,
  writeEpubFontSize,
} from '../../../src/features/reading/epub-font-size.ts';

function fakeStorage(initial: Record<string, string> = {}): {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  readonly map: Map<string, string>;
} {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    map,
  };
}

void test('缺失时回落默认 17', () => {
  assert.equal(readEpubFontSize(fakeStorage()), DEFAULT_EPUB_FONT_SIZE);
});

void test('合法档位原样读出', () => {
  for (const value of [15, 17, 19, 21, 23]) {
    assert.equal(
      readEpubFontSize(fakeStorage({ [EPUB_FONT_SIZE_STORAGE_KEY]: String(value) })),
      value,
    );
  }
});

void test('非法值回落默认（非档位数字、空串、非数字）', () => {
  for (const raw of ['18', '0', '999', 'abc', '']) {
    assert.equal(
      readEpubFontSize(fakeStorage({ [EPUB_FONT_SIZE_STORAGE_KEY]: raw })),
      DEFAULT_EPUB_FONT_SIZE,
      raw,
    );
  }
});

void test('写入只接受合法档位', () => {
  const storage = fakeStorage();
  writeEpubFontSize(21, storage);
  assert.equal(storage.map.get(EPUB_FONT_SIZE_STORAGE_KEY), '21');
  writeEpubFontSize(18, storage);
  assert.equal(storage.map.get(EPUB_FONT_SIZE_STORAGE_KEY), '21');
});

void test('存储抛错时不崩溃并回落默认', () => {
  const throwing = {
    getItem(): string | null {
      throw new Error('denied');
    },
    setItem(): void {
      throw new Error('denied');
    },
  };
  assert.equal(readEpubFontSize(throwing), DEFAULT_EPUB_FONT_SIZE);
  assert.doesNotThrow(() => writeEpubFontSize(15, throwing));
});

void test('档位加减：正常步进与首尾钳制', () => {
  assert.equal(stepEpubFontSize(17, 1), 19);
  assert.equal(stepEpubFontSize(17, -1), 15);
  assert.equal(stepEpubFontSize(15, -1), 15);
  assert.equal(stepEpubFontSize(23, 1), 23);
  assert.equal(stepEpubFontSize(21, 1), 23);
});

void test('当前值非法时从默认值起算', () => {
  assert.equal(stepEpubFontSize(18, 1), 19);
  assert.equal(stepEpubFontSize(999, -1), 15);
});