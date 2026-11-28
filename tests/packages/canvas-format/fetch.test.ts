/**
 * fetch schema 边界：url 仅 fetch、存在时必须非空；清空走 null 删除而不是空字符串。
 * 后者若被误写成 `url: ''`，加载时 E_SCHEMA_FIELD 会让整幅画布进 R8 只读。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  inspect,
  mutate,
  type CanvasDocument,
  type CanvasMutateResult,
} from '#canvas-format';

function document(nodes: readonly unknown[] = []): CanvasDocument {
  return { schemaVersion: 4, nodes, edges: [] };
}

function fetchNode(extra: Readonly<Record<string, unknown>> = {}): Readonly<Record<string, unknown>> {
  return { id: 'f', type: 'fetch', x: 0, y: 0, ...extra };
}

function succeed(result: CanvasMutateResult): Extract<CanvasMutateResult, { readonly ok: true }> {
  if (!result.ok) assert.fail(`预期 mutate 成功，实际：${JSON.stringify(result)}`);
  return result;
}

function issueCodes(value: CanvasDocument): readonly string[] {
  return inspect(value).issues.map((issue) => issue.code);
}

void test('清空 URL 提交 null：字段删除且画布仍可写', () => {
  const original = document([fetchNode({ url: 'https://a.test/' })]);
  const cleared = succeed(mutate(original, [{ kind: 'updateNode', id: 'f', changes: { url: null } }]));
  const node = cleared.document.nodes[0] as Record<string, unknown>;
  assert.equal('url' in node, false);
  assert.deepEqual(issueCodes(cleared.document), []);
});

void test('空字符串 URL 会被 schema 拒绝（因此命令层必须映射为 null）', () => {
  const empty = document([fetchNode({ url: '' })]);
  assert.deepEqual(issueCodes(empty), ['E_SCHEMA_FIELD']);
});

void test('url 只属于 fetch，text 节点携带即报错', () => {
  const misplaced = document([{ id: 't', type: 'text', x: 0, y: 0, url: 'https://a.test/' }]);
  assert.deepEqual(issueCodes(misplaced), ['E_SCHEMA_FIELD']);
});

void test('url 非字符串或空串同属 schema 错误', () => {
  assert.deepEqual(issueCodes(document([fetchNode({ url: 42 })])), ['E_SCHEMA_FIELD']);
});

void test('撤销清空后 URL 恢复原文', () => {
  const original = document([fetchNode({ url: 'https://a.test/' })]);
  const cleared = succeed(mutate(original, [{ kind: 'updateNode', id: 'f', changes: { url: null } }]));
  const restored = succeed(mutate(cleared.document, cleared.inverse));
  const node = restored.document.nodes[0] as Record<string, unknown>;
  assert.equal(node.url, 'https://a.test/');
  assert.deepEqual(issueCodes(restored.document), []);
});