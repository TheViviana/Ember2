/**
 * ai 节点 output 字段：schema 归属/枚举校验与 updateNode 可逆命令。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  inspect,
  mutate,
  type CanvasDocument,
  type CanvasMutateResult,
} from '#canvas-format';

type MutateSuccess = Extract<CanvasMutateResult, { readonly ok: true }>;

function document(nodes: readonly unknown[], edges: readonly unknown[] = []): CanvasDocument {
  return { schemaVersion: 4, nodes, edges };
}

function ai(id: string, extra: Readonly<Record<string, unknown>> = {}): Readonly<Record<string, unknown>> {
  return { id, type: 'ai', x: 0, y: 0, ...extra };
}

function succeed(result: CanvasMutateResult): MutateSuccess {
  if (!result.ok) assert.fail(`预期 mutate 成功，实际：${JSON.stringify(result)}`);
  return result;
}

void test('ai.output：三种合法值均通过校验并保留在投影中', () => {
  for (const output of ['text', 'json', 'table']) {
    const inspection = inspect(document([ai('a', { output })]));
    assert.deepEqual(inspection.issues, []);
    assert.equal((inspection.projection.nodes[0] as { output?: string }).output, output);
  }
});

void test('ai.output：非法枚举被拒绝', () => {
  const inspection = inspect(document([ai('a', { output: 'yaml' })]));
  assert.equal(inspection.issues.length, 1);
  assert.equal(inspection.issues[0]?.code, 'E_SCHEMA_FIELD');
  assert.equal(inspection.issues[0]?.path, '/nodes/0/output');
  assert.equal(inspection.projection.nodes.length, 0);
});

void test('ai.output：非 ai 节点携带被拒绝', () => {
  const inspection = inspect(document([{ id: 't', type: 'text', x: 0, y: 0, output: 'json' }]));
  assert.equal(inspection.issues.length, 1);
  assert.equal(inspection.issues[0]?.code, 'E_SCHEMA_FIELD');
  assert.equal(inspection.issues[0]?.path, '/nodes/0/output');
});

void test('updateNode.output：写入后可整批 undo 回缺失状态', () => {
  const original = document([ai('a')]);
  const applied = succeed(mutate(original, [{ kind: 'updateNode', id: 'a', changes: { output: 'json' } }]));
  assert.equal((applied.document.nodes[0] as { output?: string }).output, 'json');

  const undone = succeed(mutate(applied.document, applied.inverse));
  assert.equal('output' in (undone.document.nodes[0] as object), false);
});

void test('updateNode.output：null 删除字段，inverse 恢复旧值', () => {
  const applied = succeed(
    mutate(document([ai('a', { output: 'table' })]), [
      { kind: 'updateNode', id: 'a', changes: { output: null } },
    ]),
  );
  assert.equal('output' in (applied.document.nodes[0] as object), false);

  const restored = succeed(mutate(applied.document, applied.inverse));
  assert.equal((restored.document.nodes[0] as { output?: string }).output, 'table');
});

void test('updateNode.output：非法枚举在命令层拒绝', () => {
  const result = mutate(document([ai('a')]), [
    { kind: 'updateNode', id: 'a', changes: { output: 'yaml' as never } },
  ]);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.kind, 'command');
  assert.equal(result.errors[0]?.code, 'E_MUTATE_COMMAND');
  assert.equal(result.errors[0]?.path, '/commands/0/changes/output');
});

void test('updateNode.output：写到 text 节点会被 schema 拒绝', () => {
  const result = mutate(document([{ id: 't', type: 'text', x: 0, y: 0 }]), [
    { kind: 'updateNode', id: 't', changes: { output: 'json' } },
  ]);
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.kind, 'command');
  assert.equal(result.errors[0]?.code, 'E_SCHEMA_FIELD');
  assert.equal(result.errors[0]?.path, '/nodes/0/output');
});

void test('旧画布无 output：空批次不产生任何变化', () => {
  const original = document([ai('a')]);
  const result = succeed(mutate(original, []));
  assert.equal(result.document, original);
  assert.deepEqual(result.inverse, []);
});