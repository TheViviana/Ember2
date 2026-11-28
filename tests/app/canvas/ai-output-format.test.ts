/**
 * AI 结构化输出纯函数：围栏、JSON 规范化、失败归类、数组→Markdown 表格。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_OUTPUT_TRUNCATION_GUARD_CHARS,
  classifyJsonFailure,
  finalizeAiOutput,
  jsonToMarkdownTable,
  stripCodeFence,
} from '../../../src/app/canvas/ai-output-format.ts';

void test('text：仅 trim，不做其它处理', () => {
  assert.deepEqual(finalizeAiOutput('  保留 *markdown*  \n', 'text'), {
    ok: true,
    text: '保留 *markdown*',
  });
});

void test('json：剥离围栏并规范化缩进', () => {
  const result = finalizeAiOutput('```json\n{"todos":[{"title":"写方案"}]}\n```', 'json');
  assert.deepEqual(result, {
    ok: true,
    text: '{\n  "todos": [\n    {\n      "title": "写方案"\n    }\n  ]\n}',
  });
});

void test('json：非 JSON 开头 → malformed，写入原文', () => {
  const raw = '抱歉，我无法完成。';
  assert.deepEqual(finalizeAiOutput(raw, 'json'), { ok: false, reason: 'malformed', text: raw });
});

void test('json：结构未闭合 → truncated', () => {
  const raw = '{"todos": [{"title": "写方案"';
  const result = finalizeAiOutput(raw, 'json');
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.reason, 'truncated');
  assert.equal(result.text, raw);
});

void test('json：不匹配的闭括号 → malformed', () => {
  assert.equal(classifyJsonFailure('{"a": 1]'), 'malformed');
});

void test('json：结构闭合但语法错误 → malformed', () => {
  assert.equal(classifyJsonFailure('{"a": 1,}'), 'malformed');
});

void test('json：长度达到阈值 → truncated', () => {
  const raw = `{"a": "${'x'.repeat(AI_OUTPUT_TRUNCATION_GUARD_CHARS)}"`;
  assert.equal(classifyJsonFailure(raw), 'truncated');
});

void test('table：数组对象转 Markdown 表格，表头取首对象键序', () => {
  const raw = '[{"a":1,"b":"x|y"},{"a":2,"c":true}]';
  assert.deepEqual(finalizeAiOutput(raw, 'table'), {
    ok: true,
    text: '| a | b |\n| --- | --- |\n| 1 | x\\|y |\n| 2 |  |',
  });
});

void test('table：嵌套对象 stringify，换行折成空格', () => {
  assert.equal(
    jsonToMarkdownTable([{ k: { x: 1 }, n: 'a\nb' }]),
    '| k | n |\n| --- | --- |\n| {"x":1} | a b |',
  );
});

void test('table：空值、布尔、数字的单元格规则', () => {
  assert.equal(
    jsonToMarkdownTable([{ s: null, b: false, n: 0 }]),
    '| s | b | n |\n| --- | --- | --- |\n|  | false | 0 |',
  );
});

void test('table：不可转换时按 text 路径写入原文且不报失败', () => {
  for (const raw of ['[]', '["a"]', '{"a":1}', 'plain text', '[{}]']) {
    assert.deepEqual(finalizeAiOutput(raw, 'table'), { ok: true, text: raw });
  }
});

void test('stripCodeFence：无换行的围栏也能剥离', () => {
  assert.equal(stripCodeFence('```json{"a":1}```'), '{"a":1}');
  assert.equal(stripCodeFence('普通文本'), '普通文本');
});