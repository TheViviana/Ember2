import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { positionDocSubmenu } from '../../../src/app/canvas/doc-submenu-model.ts';

void test('子面板 portal 到 body，直接写视口坐标（不再量包含块原点）', () => {
  const source = readFileSync(
    join(process.cwd(), 'src/app/canvas/DocSubmenu.tsx'),
    'utf8',
  );
  // portal 到 document.body：脱离父菜单 DOM，fixed 包含块即视口。
  assert.match(source, /createPortal\(/);
  assert.match(source, /document\.body/);
  // 直接用 positionDocSubmenu 的视口结果写 left/top。
  assert.match(source, /panel\.style\.left = `\$\{target\.left\}px`;/);
  assert.match(source, /panel\.style\.top = `\$\{target\.top\}px`;/);
  assert.match(source, /panel\.style\.visibility = 'visible';/);
  // 旧的包含块原点补偿 hack（CR-20261122-64）应已移除。
  assert.doesNotMatch(source, /panel\.style\.left = '0px';/);
  assert.doesNotMatch(source, /const origin = panel\.getBoundingClientRect\(\);/);
  // 每一级只按当前触发项定位：不得再回退到父菜单顶边对齐。
  assert.doesNotMatch(source, /closest\('ul'\)/);
  assert.doesNotMatch(source, /parentTop/);
  assert.doesNotMatch(source, /alignTop/);
});

void test('视口空间不足时仍翻转并夹紧，避免子菜单跑出屏幕', () => {
  const anchor = { left: 700, top: 500, right: 780, bottom: 530 };
  const size = { width: 220, height: 120 };
  const viewport = { width: 800, height: 600 };
  const positioned = positionDocSubmenu(anchor, size, viewport);
  assert.equal(positioned.left, 476);
  // 底缘不足：贴当前触发项底边上翻（530 - 120），而非父菜单顶边。
  assert.equal(positioned.top, 410);
});
