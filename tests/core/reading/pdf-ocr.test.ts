/**
 * pdf-ocr：OCR 文本行的噪声过滤与坐标钳制。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sanitizeOcrLines } from '../../../src/core/reading/pdf-ocr.ts';
import {
  countPdfTextChars,
  layoutOcrGlyphs,
  OCR_SPARSE_TEXT_CHARS,
  pdfPageNeedsOcr,
  type OcrLine,
} from '../../../src/core/reading/pdf-ocr.ts';

/** 单字宽度按 0.5em 估算，便于断言选区盒的横向分配。 */
const measure = (text: string, fontSize: number): number =>
  Array.from(text).length * fontSize * 0.5;

function line(overrides: Partial<{
  text: string;
  confidence: number;
  x: number;
  y: number;
  w: number;
  h: number;
}> = {}) {
  return {
    text: '正文',
    confidence: 0.9,
    x: 0.1,
    y: 0.2,
    w: 0.3,
    h: 0.05,
    ...overrides,
  };
}

void test('去掉首尾空白，空文本整行丢弃', () => {
  const lines = sanitizeOcrLines([line({ text: '  第一行  ' }), line({ text: '   ' })]);
  assert.equal(lines.length, 1);
  assert.equal(lines[0]?.text, '第一行');
});

void test('低置信度与非有限坐标丢弃', () => {
  const lines = sanitizeOcrLines([
    line({ confidence: 0.05 }),
    line({ confidence: Number.NaN }),
    line({ x: Number.POSITIVE_INFINITY }),
    line({ w: Number.NaN }),
  ]);
  assert.deepEqual(lines, []);
});

void test('越界矩形钳回页面，完全越界则丢弃', () => {
  const lines = sanitizeOcrLines([
    line({ x: -0.2, y: 0.9, w: 0.5, h: 0.4 }),
    line({ x: 1.2, y: 0.2, w: 0.3, h: 0.05 }),
  ]);
  assert.equal(lines.length, 1);
  assert.deepEqual(lines[0], {
    text: '正文',
    confidence: 0.9,
    x: 0,
    y: 0.9,
    w: 0.3,
    h: 0.1,
  });
});

void test('合法行原样保留顺序与置信度', () => {
  const lines = sanitizeOcrLines([
    line({ text: 'A', y: 0.1 }),
    line({ text: 'B', y: 0.3, confidence: 0.55 }),
  ]);
  assert.deepEqual(lines, [
    { text: 'A', confidence: 0.9, x: 0.1, y: 0.1, w: 0.3, h: 0.05 },
    { text: 'B', confidence: 0.55, x: 0.1, y: 0.3, w: 0.3, h: 0.05 },
  ]);
});

void test('文本层字符统计忽略空白项与 markedContent', () => {
  assert.equal(countPdfTextChars([]), 0);
  assert.equal(countPdfTextChars([{ str: '  ' }, { type: 'beginMarkedContent' }]), 0);
  assert.equal(countPdfTextChars([{ str: '演 讲 嘉 宾' }, { str: 'Speaker' }]), 11);
});

void test('图片为主的页面（只有几十字标题）也要走 OCR', () => {
  assert.equal(OCR_SPARSE_TEXT_CHARS, 160);
  assert.equal(pdfPageNeedsOcr([]), true);
  // 整页图片 + 页眉：真实样本约 32 个非空白字符。
  assert.equal(pdfPageNeedsOcr([{ str: '演讲嘉宾 - 奇点智能技术大会' }, { str: 'SITS Speakers' }, { str: '4' }]), true);
  // 正常文本页：几百字，保留原生文本层。
  assert.equal(pdfPageNeedsOcr([{ str: 'x'.repeat(OCR_SPARSE_TEXT_CHARS) }]), false);
});

function glyphLines(): OcrLine[] {
  return [
    { text: 'AB', confidence: 0.9, x: 0.5, y: 0.6, w: 0.4, h: 0.05 },
    { text: 'CD', confidence: 0.9, x: 0.1, y: 0.2, w: 0.4, h: 0.05 },
  ];
}

void test('OCR 逐字盒按视觉顺序排列，行尾留白不生成选区', () => {
  const glyphs = layoutOcrGlyphs(glyphLines(), 1000, 1000, measure);
  assert.deepEqual(glyphs.map((glyph) => glyph.text), ['C', 'D', 'A', 'B']);
  const last = glyphs[1];
  assert.ok(last !== undefined);
  // 识别框宽 0.4，但文字只占 0.044，行尾空白不参与选中。
  assert.ok(last.x + last.w < 0.5);
});

void test('文字超出识别框时横向压缩到框宽', () => {
  const glyphs = layoutOcrGlyphs(
    [{ text: 'ABCDEFGHIJ', confidence: 0.9, x: 0.1, y: 0.2, w: 0.1, h: 0.05 }],
    1000,
    1000,
    (text, fontSize) => Array.from(text).length * fontSize,
  );
  const last = glyphs[glyphs.length - 1];
  assert.ok(last !== undefined);
  assert.ok(Math.abs(last.x + last.w - 0.2) < 1e-6);
});

void test('字形盒上下内缩，仍覆盖行中心', () => {
  const glyph = layoutOcrGlyphs(
    [{ text: '正文', confidence: 0.9, x: 0.1, y: 0.2, w: 0.3, h: 0.05 }],
    1000,
    1000,
    measure,
  )[0];
  assert.ok(glyph !== undefined);
  assert.ok(glyph.y > 0.2);
  assert.ok(glyph.h < 0.05);
  assert.ok(Math.abs(glyph.y + glyph.h / 2 - 0.225) < 0.01);
});

void test('非法页面尺寸返回空', () => {
  assert.deepEqual(layoutOcrGlyphs(glyphLines(), 0, 1000, measure), []);
});