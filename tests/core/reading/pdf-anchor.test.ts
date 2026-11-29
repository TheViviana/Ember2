/**
 * pdf-anchor：PDF 标注坐标归一化、行合并、引文清洗。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  annotationQuote,
  clampRect,
  mergeLineRects,
  normalizeQuote,
  normalizeRects,
  sortRects,
} from '../../../src/core/reading/pdf-anchor.ts';

void test('归一化与缩放无关：scale=1 与 scale=2 得到同一结果', () => {
  const base = normalizeRects([{ x: 100, y: 50, w: 200, h: 20 }], 600, 800);
  const scaled = normalizeRects([{ x: 200, y: 100, w: 400, h: 40 }], 1200, 1600);
  assert.deepEqual(base, scaled);
  assert.deepEqual(base, [{ x: 0.1667, y: 0.0625, w: 0.3333, h: 0.025 }]);
});

void test('DPR 只影响像素，不影响归一化结果', () => {
  const css = normalizeRects([{ x: 10, y: 20, w: 30, h: 40 }], 600, 800);
  const dpr2 = normalizeRects([{ x: 20, y: 40, w: 60, h: 80 }], 1200, 1600);
  assert.deepEqual(css, dpr2);
});

void test('退化矩形与非法数值被丢弃', () => {
  const rects = normalizeRects(
    [
      { x: 10, y: 10, w: 0, h: 20 },
      { x: 10, y: 10, w: 20, h: 0 },
      { x: Number.NaN, y: 10, w: 20, h: 20 },
      { x: 10, y: 10, w: 20, h: 20 },
    ],
    100,
    100,
  );
  assert.equal(rects.length, 1);
});

void test('同行的相邻矩形合并，跨行不合并', () => {
  const merged = mergeLineRects([
    { x: 0.1, y: 0.1, w: 0.1, h: 0.02 },
    { x: 0.21, y: 0.1, w: 0.1, h: 0.02 },
    { x: 0.1, y: 0.2, w: 0.1, h: 0.02 },
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0]?.x, 0.1);
  assert.equal(merged[0]?.w, 0.21);
  assert.equal(merged[1]?.y, 0.2);
});

void test('同行间距过大不合并', () => {
  const merged = mergeLineRects([
    { x: 0.1, y: 0.1, w: 0.05, h: 0.02 },
    { x: 0.8, y: 0.1, w: 0.05, h: 0.02 },
  ]);
  assert.equal(merged.length, 2);
});

void test('排序 + 重叠去重', () => {
  const sorted = sortRects([
    { x: 0.5, y: 0.5, w: 0.1, h: 0.1 },
    { x: 0.1, y: 0.1, w: 0.2, h: 0.2 },
    { x: 0.101, y: 0.101, w: 0.2, h: 0.2 },
  ]);
  assert.equal(sorted.length, 2);
  assert.deepEqual(sorted[0], { x: 0.1, y: 0.1, w: 0.2, h: 0.2 });
});

void test('越界裁剪与完全越界', () => {
  assert.deepEqual(clampRect({ x: -0.1, y: -0.1, w: 0.3, h: 0.3 }), {
    x: 0,
    y: 0,
    w: 0.2,
    h: 0.2,
  });
  assert.equal(clampRect({ x: 1.2, y: 0.2, w: 0.1, h: 0.1 }), null);
  assert.equal(clampRect({ x: 0.2, y: 0.2, w: 0, h: 0.1 }), null);
});

void test('引文规范化：空白折叠、CJK 不插空格、英文保留空格', () => {
  assert.equal(normalizeQuote('  hello   world \n next '), 'hello world next');
  assert.equal(normalizeQuote('你 好\n世 界'), '你好世界');
  assert.equal(normalizeQuote('你好。 世界！'), '你好。世界！');
  assert.equal(normalizeQuote('中文 hello 世界'), '中文 hello 世界');
  assert.equal(normalizeQuote('第\u2f00章'), '第一章');
});

void test('引文截断按字符数并补省略号', () => {
  assert.equal(annotationQuote('一二三四五', 3), '一二三…');
  assert.equal(annotationQuote('一二三', 3), '一二三');
  assert.equal(annotationQuote('', 10), '');
  assert.equal(annotationQuote('abc', 0), '');
});