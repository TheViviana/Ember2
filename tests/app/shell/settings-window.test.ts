/**
 * 2026-12-22 全档：设置页从「贴右全高侧栏」改回居中窗口（朋友原型的 #settingsWin 形态）。
 * 这里锁定窗口结构契约（标题栏 42px + 左 208px 导航 + 右标题/滚动内容），
 * 避免又滑回侧栏或丢失「修改即保存」的口径。
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const ROOT = process.cwd();
const css = readFileSync(join(ROOT, 'src/app/shell/SettingsShell.module.css'), 'utf8');
const shell = readFileSync(join(ROOT, 'src/app/shell/SettingsShell.tsx'), 'utf8');
const host = readFileSync(join(ROOT, 'src/app/shell/SettingsShellHost.tsx'), 'utf8');
const appShell = readFileSync(join(ROOT, 'src/app/shell/AppShell.tsx'), 'utf8');

function rule(selector: string): string {
  const index = css.indexOf(`${selector} {`);
  assert.ok(index >= 0, `缺少 ${selector} 规则`);
  return css.slice(index, css.indexOf('}', index) + 1);
}

void test('设置是居中窗口，不再贴右侧栏', () => {
  const hostRule = rule('.host');
  assert.match(hostRule, /position:\s*absolute/, '以 .shell 为包含块，落在窗口内边线内侧');
  assert.doesNotMatch(hostRule, /position:\s*fixed/, 'fixed 会盖住窗口外环与四角');
  assert.match(hostRule, /justify-content:\s*center/, '窗口水平居中');
  assert.match(hostRule, /align-items:\s*center/, '窗口垂直居中');

  const windowRule = rule('.window');
  assert.match(windowRule, /width:\s*min\(920px,\s*100%\)/, '宽随原型 920px，窄窗自缩');
  assert.match(windowRule, /height:\s*min\(700px,\s*100%\)/, '高随原型 700px，矮窗自缩');
  assert.doesNotMatch(windowRule, /height:\s*100%/, '不再占满窗口高度');
  assert.match(windowRule, /border-radius:\s*var\(--settings-radius\)/, '四角同圆角');
  assert.doesNotMatch(css, /justify-content:\s*flex-end/, '侧栏形态必须消失');
});

void test('窗口内是 42px 标题栏 + 208px 导航 + 内容列', () => {
  assert.match(rule('.titlebar'), /height:\s*42px/);
  assert.match(rule('.body'), /display:\s*flex/);
  assert.match(rule('.nav'), /width:\s*208px/, '导航列固定宽度');
  assert.match(rule('.navItem'), /min-height:\s*32px/);
  assert.match(rule('.scroll'), /overflow-y:\s*auto/, '只有内容列滚动');
});

void test('导航是分区条目清单，首页概览保留「修改即保存」', () => {
  assert.match(shell, /export const SETTINGS_HOME_ID = 'home'/);
  assert.match(shell, /className=\{styles\.groupLabel\}/, '分区标签');
  assert.match(shell, /className=\{styles\.navItem\}/, '导航条目');
  assert.match(shell, /aria-current=\{entry\.id === activeId \? 'page' : undefined\}/);
  assert.match(shell, /className=\{styles\.rowDescription\}/, '概览行说明文字');
  assert.match(shell, /aria-label="返回设置列表"/, '详情页可返回概览');
  assert.match(shell, /aria-label="关闭设置"/);
  assert.match(shell, /修改即保存，下次启动自动恢复/);
});

void test('入口默认进清单，返回首页不会被过滤掉', () => {
  assert.match(host, /id === SETTINGS_HOME_ID/);
  assert.match(appShell, /useState\('home'\)/);
  assert.match(appShell, /openSettingsAt\('home'\)/);
});
