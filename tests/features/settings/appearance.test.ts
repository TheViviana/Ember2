/**
 * 主题解析：手动偏好优先，`system` 跟随系统深浅。
 *
 * iframe 内正文样式不再自行读 OS 偏好，而是消费这里解析出的实际主题，
 * 避免「OS 浅色 + 应用手动深色」时暗底暗字。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ACCENT_LABELS,
  ACCENT_TIERS,
  DEFAULT_ACCENT,
  parseAccentTier,
  resolveTheme,
} from '../../../src/features/settings/appearance.ts';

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
/** 强调色档位：非法/缺失一律回落缺省，五档与 tokens.css 一致。 */
void test('强调色档位：五档齐全且缺省为火焰橙', () => {
  assert.deepEqual([...ACCENT_TIERS], ['orange', 'blue', 'teal', 'green', 'pink']);
  assert.equal(DEFAULT_ACCENT, 'orange');
  for (const tier of ACCENT_TIERS) {
    assert.equal(typeof ACCENT_LABELS[tier], 'string');
    assert.ok(ACCENT_LABELS[tier].length > 0, `${tier} 必须有中文文案`);
  }
});

void test('强调色档位：只接受白名单，其余回落缺省', () => {
  assert.equal(parseAccentTier('teal'), 'teal');
  assert.equal(parseAccentTier('pink'), 'pink');
  assert.equal(parseAccentTier('purple'), 'orange');
  assert.equal(parseAccentTier(''), 'orange');
  assert.equal(parseAccentTier(null), 'orange');
  assert.equal(parseAccentTier(undefined), 'orange');
  assert.equal(parseAccentTier(42), 'orange');
});
