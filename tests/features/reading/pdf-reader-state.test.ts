/**
 * pdf-reader-state：页码/缩放边界、标注动作与保存态。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  clampScale,
  createPdfReaderState,
  MAX_SCALE,
  MIN_SCALE,
  pdfReaderReducer,
} from '../../../src/features/reading/pdf-reader-state.ts';
import type { ReadingAnnotationV1 } from '../../../src/types/ipc.ts';

const AT = '2026-01-01T00:00:00.000Z';

function highlight(id: string): ReadingAnnotationV1 {
  return {
    id,
    kind: 'highlight',
    color: 'yellow',
    quote: 'q',
    createdAt: AT,
    updatedAt: AT,
    anchor: { type: 'pdf', page: 1, rects: [{ x: 0.1, y: 0.1, w: 0.1, h: 0.02 }] },
  };
}

void test('初始态', () => {
  const state = createPdfReaderState();
  assert.equal(state.status, 'loading');
  assert.equal(state.page, 1);
  assert.equal(state.scale, 1);
  assert.equal(state.fitScale, 1);
  assert.equal(state.fitWidth, true);
  assert.equal(state.sidebarOpen, true);
  assert.equal(state.dirty, false);
});

void test('LOAD_OK 夹紧页码并写入标注', () => {
  const state = pdfReaderReducer(
    { ...createPdfReaderState(), page: 99 },
    { type: 'LOAD_OK', numPages: 10, annotations: [highlight('a')] },
  );
  assert.equal(state.status, 'ready');
  assert.equal(state.page, 10);
  assert.equal(state.annotations.length, 1);
  assert.equal(state.dirty, false);
});

void test('SET_PAGE 边界', () => {
  let state = pdfReaderReducer(createPdfReaderState(), {
    type: 'LOAD_OK',
    numPages: 5,
    annotations: [],
  });
  state = pdfReaderReducer(state, { type: 'SET_PAGE', page: 0 });
  assert.equal(state.page, 1);
  state = pdfReaderReducer(state, { type: 'SET_PAGE', page: 99 });
  assert.equal(state.page, 5);
  state = pdfReaderReducer(state, { type: 'SET_PAGE', page: Number.NaN });
  assert.equal(state.page, 1);
});

void test('缩放上下限与 fitWidth', () => {
  let state = createPdfReaderState();
  for (let i = 0; i < 20; i += 1) state = pdfReaderReducer(state, { type: 'ZOOM_IN' });
  assert.equal(state.scale, MAX_SCALE);
  assert.equal(state.fitWidth, false);
  for (let i = 0; i < 40; i += 1) state = pdfReaderReducer(state, { type: 'ZOOM_OUT' });
  assert.equal(state.scale, MIN_SCALE);
  state = pdfReaderReducer(state, { type: 'SET_SCALE', scale: 9 });
  assert.equal(state.scale, MAX_SCALE);
  assert.equal(clampScale(Number.NaN), 1);
  state = pdfReaderReducer(state, { type: 'FIT_WIDTH', fit: true });
  assert.equal(state.fitWidth, true);
});

void test('适宽切固定比例首档取 fitScale×1.1，不跳到 120%', () => {
  let state = pdfReaderReducer(createPdfReaderState(), {
    type: 'SET_FIT_SCALE',
    fitScale: 0.63,
  });
  state = pdfReaderReducer(state, { type: 'ZOOM_IN' });
  assert.equal(state.fitWidth, false);
  assert.equal(state.scale, 0.69);
  assert.equal(clampScale(0.63 / 1.1), 0.57);
});

void test('固定比例后按 1.2 步进', () => {
  const state = pdfReaderReducer(
    { ...createPdfReaderState(), fitWidth: false, scale: 1 },
    { type: 'ZOOM_IN' },
  );
  assert.equal(state.scale, 1.2);
});

void test('侧栏与选区', () => {
  let state = createPdfReaderState();
  state = pdfReaderReducer(state, { type: 'TOGGLE_SIDEBAR' });
  assert.equal(state.sidebarOpen, false);
  state = pdfReaderReducer(state, {
    type: 'SET_SELECTION',
    selection: { page: 2, rects: [{ x: 0, y: 0, w: 0.1, h: 0.1 }], quote: 'q' },
  });
  assert.equal(state.selection?.page, 2);
  state = pdfReaderReducer(state, { type: 'CLEAR_SELECTION' });
  assert.equal(state.selection, null);
});

void test('标注增改删都置 dirty，新增后清空选区', () => {
  let state = pdfReaderReducer(createPdfReaderState(), {
    type: 'LOAD_OK',
    numPages: 3,
    annotations: [],
  });
  state = pdfReaderReducer(state, {
    type: 'SET_SELECTION',
    selection: { page: 1, rects: [], quote: 'q' },
  });
  state = pdfReaderReducer(state, { type: 'ADD_ANNOTATION', annotation: highlight('a') });
  assert.equal(state.annotations.length, 1);
  assert.equal(state.selection, null);
  assert.equal(state.dirty, true);

  state = pdfReaderReducer(state, { type: 'SAVE_START' });
  assert.equal(state.saving, true);
  state = pdfReaderReducer(state, { type: 'SAVE_OK' });
  assert.equal(state.saving, false);
  assert.equal(state.dirty, false);

  state = pdfReaderReducer(state, {
    type: 'UPDATE_NOTE',
    id: 'a',
    note: '备注',
    updatedAt: AT,
  });
  assert.equal(state.annotations[0]?.note, '备注');
  assert.equal(state.dirty, true);

  state = pdfReaderReducer(state, { type: 'DELETE_ANNOTATION', id: 'a', deletedAt: AT });
  assert.equal(state.annotations.length, 1);
  assert.equal(state.annotations[0]?.deletedAt, AT);
  assert.equal(state.annotations[0]?.updatedAt, AT);
  assert.equal(state.dirty, true);
});

void test('保存失败保留 dirty 并给错误', () => {
  const state = pdfReaderReducer(
    { ...createPdfReaderState(), dirty: true, saving: true },
    { type: 'SAVE_ERR', message: 'E_READONLY' },
  );
  assert.equal(state.saving, false);
  assert.equal(state.saveError, 'E_READONLY');
  assert.equal(state.dirty, true);
});

void test('ANNOTATIONS_REMOTE 替换并清 dirty', () => {
  const state = pdfReaderReducer(
    { ...createPdfReaderState(), dirty: true },
    { type: 'ANNOTATIONS_REMOTE', annotations: [highlight('r')] },
  );
  assert.equal(state.annotations[0]?.id, 'r');
  assert.equal(state.dirty, false);
});