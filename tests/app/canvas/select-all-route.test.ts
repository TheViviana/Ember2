import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isTextEditingTarget } from '../../../src/app/canvas/select-all-route.ts';

void test('文本输入、可编辑区与 CodeMirror 保留原生 ⌘A', () => {
  assert.equal(isTextEditingTarget({ tagName: 'input' }), true);
  assert.equal(isTextEditingTarget({ tagName: 'TEXTAREA' }), true);
  assert.equal(isTextEditingTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(
    isTextEditingTarget({ tagName: 'DIV', closest: (selector: string) => (selector === '.cm-editor' ? {} : null) }),
    true,
  );
});

void test('普通按钮焦点与未定义目标不拦截', () => {
  assert.equal(isTextEditingTarget({ tagName: 'BUTTON' }), false);
  assert.equal(isTextEditingTarget(undefined), false);
});
