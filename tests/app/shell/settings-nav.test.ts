/**
 * 设置壳导航模型：分区顺序、dev 过滤、禁用规则与「快捷动作」露出位置。
 *
 * 2026-12-23 信息架构重组后：导航只剩配置五区（外观与阅读/内容与库/AI 与语言/系统/开发），
 * 导入、搜索替换、历史版本、收集箱、效率工具、空间工作区改由 surface: 'home' 落到首页快捷动作区。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { SETTINGS_ENTRIES } from '../../../src/app/shell/settings-registry.ts';
import {
  buildSettingsNav,
  collectSettingsShortcuts,
  findSettingsNavEntry,
  type SettingsNavOptions,
} from '../../../src/app/shell/settings-nav.ts';

const BASE: SettingsNavOptions = {
  vaultId: 'vault-1',
  readonly: false,
  activePath: 'notes/a.md',
  dev: false,
};

function build(overrides: Partial<SettingsNavOptions> = {}) {
  return buildSettingsNav(SETTINGS_ENTRIES, { ...BASE, ...overrides });
}

function shortcuts(overrides: Partial<SettingsNavOptions> = {}) {
  return collectSettingsShortcuts(SETTINGS_ENTRIES, { ...BASE, ...overrides });
}

function shortcut(overrides: Partial<SettingsNavOptions>, id: string) {
  return shortcuts(overrides).find((entry) => entry.id === id);
}

void test('分区顺序：非 DEV 为 appearance/library/ai/system', () => {
  assert.deepEqual(
    build().map((section) => section.id),
    ['appearance', 'library', 'ai', 'system'],
  );
  assert.deepEqual(
    build().map((section) => section.label),
    ['外观与阅读', '内容与库', 'AI 与语言', '系统'],
  );
});

void test('外观与阅读收纳外观 + 编辑器，内容与库收纳库/备份/健康', () => {
  const sections = build();
  assert.deepEqual(sections[0]?.entries.map((entry) => entry.id), ['appearance', 'editor']);
  assert.deepEqual(sections[1]?.entries.map((entry) => entry.id), ['library', 'backup', 'health']);
  assert.deepEqual(sections[2]?.entries.map((entry) => entry.id), ['ai', 'translate']);
  assert.deepEqual(sections[3]?.entries.map((entry) => entry.id), ['shortcuts', 'help', 'updater']);
});

void test('配置项全部落在导航里，动作项全部不进导航', () => {
  const navIds = build().flatMap((section) => section.entries.map((entry) => entry.id));
  for (const id of ['appearance', 'editor', 'library', 'backup', 'health', 'ai', 'translate', 'shortcuts', 'help', 'updater']) {
    assert.ok(navIds.includes(id), `${id} 应在导航`);
  }
  for (const id of ['tools', 'spatial', 'import', 'inbox', 'replace', 'history']) {
    assert.equal(navIds.includes(id), false, `${id} 不应占导航位`);
  }
});

void test('快捷动作按登记表顺序露出，且覆盖六项', () => {
  assert.deepEqual(
    shortcuts().map((entry) => entry.id),
    ['tools', 'spatial', 'import', 'inbox', 'replace', 'history'],
  );
});

void test('DEV 构建追加 dev 分区，且含两个开发入口', () => {
  const sections = build({ dev: true });
  assert.equal(sections.at(-1)?.id, 'dev');
  assert.deepEqual(
    sections.at(-1)?.entries.map((entry) => entry.id),
    ['recovery-demo', 'dev-render-fault'],
  );
});

void test('非 DEV 过滤 recovery-demo 与 dev-render-fault', () => {
  const ids = build().flatMap((section) => section.entries.map((entry) => entry.id));
  assert.equal(ids.includes('recovery-demo'), false);
  assert.equal(ids.includes('dev-render-fault'), false);
});

void test('无知识库时禁用 import/inbox/replace/health', () => {
  const sections = build({ vaultId: null, activePath: null });
  assert.equal(findSettingsNavEntry(sections, 'health')?.disabled, true);
  for (const id of ['import', 'inbox', 'replace']) {
    assert.equal(shortcut({ vaultId: null, activePath: null }, id)?.disabled, true, id);
  }
});

void test('无活动文档时禁用 history', () => {
  assert.equal(shortcut({ activePath: null }, 'history')?.disabled, true);
  assert.equal(shortcut({}, 'history')?.disabled, false);
});

void test('只读库禁用 import/replace，但 inbox/health 仍可用', () => {
  assert.equal(shortcut({ readonly: true }, 'import')?.disabled, true);
  assert.equal(shortcut({ readonly: true }, 'replace')?.disabled, true);
  assert.equal(shortcut({ readonly: true }, 'inbox')?.disabled, false);
  assert.equal(findSettingsNavEntry(build({ readonly: true }), 'health')?.disabled, false);
});

void test('无条件入口不带 disabled 键', () => {
  const sections = build();
  for (const id of ['appearance', 'editor', 'ai', 'translate', 'library', 'backup', 'shortcuts', 'updater']) {
    assert.equal(findSettingsNavEntry(sections, id)?.disabled, undefined, id);
  }
  for (const id of ['tools', 'spatial']) {
    assert.equal(shortcut({}, id)?.disabled, undefined, id);
  }
});

void test('快捷动作保留 page/action，供宿主分发', () => {
  assert.equal(shortcut({}, 'import')?.action, 'import');
  assert.equal(shortcut({}, 'replace')?.page, 'replace');
  assert.equal(shortcut({}, 'history')?.page, 'history');
});

void test('findSettingsNavEntry 找不到返回 null', () => {
  assert.equal(findSettingsNavEntry(build(), 'nope'), null);
  // 快捷动作不属于导航集合，宿主需走 collectSettingsShortcuts 兜底。
  assert.equal(findSettingsNavEntry(build(), 'import'), null);
});
