/**
 * annotation-sidebar-width：拖拽宽度夹取与非法值回退。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ANNOTATION_SIDEBAR_DEFAULT,
  ANNOTATION_SIDEBAR_MAX,
  ANNOTATION_SIDEBAR_MIN,
  clampAnnotationSidebarWidth,
} from '../../../src/app/panels/reading/use-annotation-sidebar-width.ts';

void test('宽度夹在最小/最大之间并取整', () => {
  assert.equal(clampAnnotationSidebarWidth(300), 300);
  assert.equal(clampAnnotationSidebarWidth(ANNOTATION_SIDEBAR_MIN - 50), ANNOTATION_SIDEBAR_MIN);
  assert.equal(clampAnnotationSidebarWidth(ANNOTATION_SIDEBAR_MAX + 50), ANNOTATION_SIDEBAR_MAX);
  assert.equal(clampAnnotationSidebarWidth(300.6), 301);
});

void test('非法值回退默认宽度', () => {
  assert.equal(clampAnnotationSidebarWidth(Number.NaN), ANNOTATION_SIDEBAR_DEFAULT);
  assert.equal(clampAnnotationSidebarWidth(Number.POSITIVE_INFINITY), ANNOTATION_SIDEBAR_DEFAULT);
});