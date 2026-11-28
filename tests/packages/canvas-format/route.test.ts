/**
 * route 节点 schema：match/dedupe 归属与枚举、text/model 归属扩展、updateNode 可逆命令。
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

function route(id: string, extra: Readonly<Record<string, unknown>> = {}): Readonly<Record<string, unknown>> {
  return { id, type: 'route', x: 0, y: 0, label: '路由', ...extra };
}

function succeed(result: CanvasMutateResult): MutateSuccess {
  if (!result.ok) assert.fail(`预期 mutate 成功，实际：${JSON.stringify(result)}`);
  return result;
}

void test('route：text/match/model/dedupe 合法组合通过，端口缺省 in/out', () => {
  const inspection = inspect(
    document([route('r', { text: '成本,预算', match: 'ai', model: 'm1', dedupe: true })]),
  );
  assert.deepEqual(inspection.issues, []);
  const node = inspection.projection.nodes[0] as {
    readonly match?: string;
    readonly dedupe?: boolean;
    readonly ports?: readonly { readonly dir: string }[];
  };
  assert.equal(node.match, 'ai');
  assert.equal(node.dedupe, true);
  assert.deepEqual(node.ports?.map((port) => port.dir), ['in', 'out']);
});

void test('route：match 非法枚举被拒绝', () => {
  const inspection = inspect(document([route('r', { match: 'regex' })]));
  assert.equal(inspection.issues.length, 1);
  assert.equal(inspection.issues[0]?.code, 'E_SCHEMA_FIELD');
  assert.equal(inspection.issues[0]?.path, '/nodes/0/match');
});

void test('route：dedupe 非 boolean 被拒绝', () => {
  const inspection = inspect(document([route('r', { dedupe: 'yes' })]));
  assert.equal(inspection.issues.length, 1);
  assert.equal(inspection.issues[0]?.path, '/nodes/0/dedupe');
});

void test('match/dedupe：非 route 节点携带被拒绝', () => {
  for (const extra of [{ match: 'keyword' }, { dedupe: true }]) {
    const inspection = inspect(document([{ id: 'a', type: 'ai', x: 0, y: 0, ...extra }]));
    assert.equal(inspection.issues.length, 1);
    assert.equal(inspection.issues[0]?.code, 'E_SCHEMA_FIELD');
  }
});

void test('text/model 归属扩展：route 可携带，media/text 仍被拒绝', () => {
  assert.deepEqual(inspect(document([route('r', { text: 'x', model: 'm' })])).issues, []);
  for (const node of [
    { id: 't', type: 'text', x: 0, y: 0, text: 'x' },
    { id: 't', type: 'text', x: 0, y: 0, model: 'm' },
  ]) {
    const inspection = inspect(document([node]));
    assert.equal(inspection.issues.length, 1);
    assert.equal(inspection.issues[0]?.code, 'E_SCHEMA_FIELD');
  }
});

void test('updateNode.match/dedupe：写入后 undo 恢复缺失状态', () => {
  const original = document([route('r')]);
  const applied = succeed(
    mutate(original, [{ kind: 'updateNode', id: 'r', changes: { match: 'ai', dedupe: true } }]),
  );
  const node = applied.document.nodes[0] as { readonly match?: string; readonly dedupe?: boolean };
  assert.equal(node.match, 'ai');
  assert.equal(node.dedupe, true);

  const undone = succeed(mutate(applied.document, applied.inverse));
  assert.equal('match' in (undone.document.nodes[0] as object), false);
  assert.equal('dedupe' in (undone.document.nodes[0] as object), false);
});

void test('updateNode.match/dedupe：null 删除字段，inverse 恢复旧值', () => {
  const applied = succeed(
    mutate(document([route('r', { match: 'ai', dedupe: true })]), [
      { kind: 'updateNode', id: 'r', changes: { match: null, dedupe: null } },
    ]),
  );
  assert.equal('match' in (applied.document.nodes[0] as object), false);
  assert.equal('dedupe' in (applied.document.nodes[0] as object), false);

  const restored = succeed(mutate(applied.document, applied.inverse));
  const node = restored.document.nodes[0] as { readonly match?: string; readonly dedupe?: boolean };
  assert.equal(node.match, 'ai');
  assert.equal(node.dedupe, true);
});

void test('updateNode.match/dedupe：非法值在命令层拒绝', () => {
  const matchResult = mutate(document([route('r')]), [
    { kind: 'updateNode', id: 'r', changes: { match: 'regex' as never } },
  ]);
  assert.equal(matchResult.ok, false);
  if (!matchResult.ok && matchResult.kind === 'command') {
    assert.equal(matchResult.errors[0]?.code, 'E_MUTATE_COMMAND');
  }

  const dedupeResult = mutate(document([route('r')]), [
    { kind: 'updateNode', id: 'r', changes: { dedupe: 'yes' as never } },
  ]);
  assert.equal(dedupeResult.ok, false);
  if (!dedupeResult.ok && dedupeResult.kind === 'command') {
    assert.equal(dedupeResult.errors[0]?.path, '/commands/0/changes/dedupe');
  }
});