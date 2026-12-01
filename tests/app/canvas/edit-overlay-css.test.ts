import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const ROOT = process.cwd();

/**
 * CR-20261121-52：文本编辑输入框的节点定位完全依赖 inline style 的 left/top——
 * 只有 `.editInput` 自带 position:absolute 才会生效。C0-D 的 .editOverlay 包装层
 * 从未被 TSX 使用（死类），裸 input 掉进文档流停在画布左上角，即建即编与双击
 * 改名的编辑框视觉上不存在。此文件钉住定位声明并防止死类回潮。
 */
void test('editInput 必须自带绝对定位与层级（回归钉子）', () => {
  const css = readFileSync(join(ROOT, 'src/app/canvas/CanvasView.module.css'), 'utf8');
  const rule = css.match(/\.editInput\s*\{[^}]*\}/);
  assert.ok(rule !== null, 'CanvasView.module.css 应包含 .editInput 规则');
  assert.match(rule[0], /position:\s*absolute/, 'inline left/top 只对定位元素生效');
  assert.match(rule[0], /z-index:/, '编辑框必须浮在画布之上');
});

void test('自由文本编辑区从左上开始并保留多行', () => {
  const css = readFileSync(join(ROOT, 'src/app/canvas/CanvasView.module.css'), 'utf8');
  const rule = css.match(/\.editNodeText\s*\{[^}]*\}/)?.[0] ?? '';
  assert.match(rule, /box-sizing:\s*border-box/);
  assert.match(rule, /text-align:\s*left/);
  assert.match(rule, /vertical-align:\s*top/);
  const canvasCss = readFileSync(join(ROOT, 'src/app/canvas/canvas.module.css'), 'utf8');
  const displayRule = canvasCss.match(/\.nodeCardContent\[data-simple-kind='text'\]\s*\{[^}]*\}/)?.[0] ?? '';
  assert.match(displayRule, /white-space:\s*pre-wrap/, '提交后的文本节点也必须保留换行');
  // 2026-12-02：节点内滚轮滚动上下文，不把滚轮冒泡成画布缩放。
  assert.match(displayRule, /overflow-y:\s*auto/);
  assert.match(displayRule, /overscroll-behavior:\s*contain/);
  // node/nodeLayer 都是 pointer-events:none；内容区必须自己接收滚轮。
  assert.match(displayRule, /pointer-events:\s*auto/);
});

void test('独立标题改名在原文字位置编辑，不画框也不铺底', () => {
  const css = readFileSync(join(ROOT, 'src/app/canvas/CanvasView.module.css'), 'utf8');
  const rule = css.match(/\.editTitleInput\s*\{[^}]*\}/)?.[0] ?? '';
  assert.match(rule, /min-width:\s*0/);
  assert.match(rule, /padding:\s*0/);
  assert.match(rule, /border:\s*0/);
  assert.match(rule, /background:\s*transparent/);
  assert.match(rule, /outline:\s*none/);
  assert.doesNotMatch(rule, /outline:\s*1px solid/, '纯文本标签不得再出现编辑框描边');
});

void test('原位编辑隐藏底层同一份文本，避免输入层与原文重影', () => {
  const canvasCss = readFileSync(join(ROOT, 'src/app/canvas/canvas.module.css'), 'utf8');
  assert.match(canvasCss, /\.nodeLabel\[data-edit-mode\]/);
  assert.match(canvasCss, /\.node\[data-edit-mode\] \.mediaLabel/);
  assert.match(canvasCss, /\.node\[data-edit-mode='text'\] \.nodeCardContent/);
});

void test('未被 TSX 使用的 .editOverlay 包装死类不得回潮', () => {
  const css = readFileSync(join(ROOT, 'src/app/canvas/CanvasView.module.css'), 'utf8');
  // 只禁规则定义本身；注释中说明历史原因的提及不受影响。
  assert.doesNotMatch(css, /\.editOverlay\s*\{/);
});

void test('编辑中的底层节点保留圆角卡片外框，只去掉焦点环', () => {
  const css = readFileSync(join(ROOT, 'src/app/canvas/canvas.module.css'), 'utf8');
  const rule = css.match(/\.node\[data-editing='true'\][\s\S]*?\{[^}]*\}/);
  assert.ok(rule !== null, 'canvas.module.css 应包含编辑态规则');
  assert.match(rule[0], /outline:\s*none/);
  assert.match(rule[0], /animation:\s*none/);
  // 2026-12-02：编辑时保留原本的圆角卡片外框，不能再把边框/底色/阴影抹掉。
  assert.doesNotMatch(rule[0], /border-color:\s*transparent/);
  assert.doesNotMatch(rule[0], /background:\s*transparent/);
  assert.doesNotMatch(rule[0], /box-shadow:\s*none/);
});

void test('单行改名输入保留中性细边框；文本/提示词原位编辑完全无框', () => {
  const css = readFileSync(join(ROOT, 'src/app/canvas/CanvasView.module.css'), 'utf8');
  const input = css.match(/\.editInput\s*\{[^}]*\}/)?.[0] ?? '';
  assert.match(input, /border:\s*1px solid var\(--ember-border-subtle\)/);
  assert.match(input, /box-shadow:\s*0 0 0 3px var\(--ember-primary-tint-soft\)/);
  assert.doesNotMatch(input, /border:\s*1px solid var\(--ember-primary\)/);

  const textarea = css.match(/\.editTextarea\s*\{[^}]*\}/)?.[0] ?? '';
  assert.match(textarea, /border:\s*0/);
  assert.match(textarea, /box-shadow:\s*none/);
  assert.match(textarea, /background:\s*transparent/);
  const menu = css.match(/\.modelMenu\s*\{[^}]*\}/)?.[0] ?? '';
  assert.match(menu, /position:\s*absolute/, '模型菜单必须锚定模型框');
  assert.match(menu, /overflow-y:\s*auto/, '模型多时菜单内部滚动');
  assert.doesNotMatch(css, /\.modelSelect\s*\{/, '旧的铺满节点 select 样式应删除');

  // 2026-12-02：文本节点原位编辑永远不得出现任何外框/焦点环，并允许内部滚动。
  const inlineText = css.match(/\.editTextarea\.editNodeText\s*\{[^}]*\}/)?.[0] ?? '';
  assert.match(inlineText, /border:\s*0/);
  assert.match(inlineText, /box-shadow:\s*none/);
  assert.match(inlineText, /outline:\s*none/);
  assert.match(inlineText, /overflow-y:\s*auto/);
  assert.match(inlineText, /overscroll-behavior:\s*contain/);
});


void test('画布视口 keyboard 焦点不再画整窗外框（用户截图 #3）', () => {
  const css = readFileSync(join(ROOT, 'src/app/canvas/canvas.module.css'), 'utf8');
  const rule = css.match(/\.viewport:focus-visible\s*\{[^}]*\}/)?.[0] ?? '';
  assert.match(rule, /outline:\s*none/, '整窗大面积焦点目标不显示外框');
});
