/**
 * 主题解析：手动偏好优先，`system` 跟随系统深浅。
 *
 * iframe 内正文样式不再自行读 OS 偏好，而是消费这里解析出的实际主题，
 * 避免「OS 浅色 + 应用手动深色」时暗底暗字。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolveTheme } from '../../../src/features/settings/appearance.ts';

void test('手动偏好覆盖系统深浅', () => {
  assert.equal(resolveTheme('light', true), 'light');
  assert.equal(resolveTheme('dark', false), 'dark');
  assert.equal(resolveTheme('light', false), 'light');
  assert.equal(resolveTheme('dark', true), 'dark');
});

void test('system 跟随系统偏好', () => {
  assert.equal(resolveTheme('system', true), 'dark');
  assert.equal(resolveTheme('system', false), 'light');
});