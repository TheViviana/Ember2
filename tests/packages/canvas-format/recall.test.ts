/**
 * recall 节点 schema：合法往返、跨类型携带、evidence 上限与逐项校验、updateNode 增删。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  inspect,
  mutate,
  type CanvasDocument,
  type CanvasRecallEvidence,
} from '#canvas-format';

function documentWith(node: Readonly<Record<string, unknown>>): CanvasDocument {
  return { schemaVersion: 4, nodes: [node], edges: [] };
}

function evidence(index: number): CanvasRecallEvidence {
  return {
    chunkId: `chunk-${index}`,
    docPath: `notes/${index}.md`,
    title: `文档 ${index}`,
    heading: '小节',
    snippet: '片段正文',
    score: 0.87,
    selected: index < 5,
  };
}

void test('recall 合法往返：query/evidence 通过校验并保留', () => {
  const doc = documentWith({
    id: 'r',
    x: 0,
    y: 0,
    type: 'recall',
    query: '库里有哪些关于索引的笔记',
    evidence: [evidence(0), evidence(1)],
  });
  const result = inspect(doc);
  assert.deepEqual(result.issues, []);
  assert.equal(result.projection.nodes.length, 1);
  assert.equal(result.projection.nodes[0]?.type, 'recall');
});

void test('仅 recall 可携带 query / evidence，其他类型报 E_SCHEMA_FIELD', () => {
  const queryIssue = inspect(documentWith({ id: 't', x: 0, y: 0, type: 'text', query: 'q' }));
  assert.ok(
    queryIssue.issues.some((issue) => issue.code === 'E_SCHEMA_FIELD' && issue.path.endsWith('/query')),
  );

  const evidenceIssue = inspect(
    documentWith({ id: 'a', x: 0, y: 0, type: 'ai', evidence: [evidence(0)] }),
  );
  assert.ok(
    evidenceIssue.issues.some(
      (issue) => issue.code === 'E_SCHEMA_FIELD' && issue.path.endsWith('/evidence'),
    ),
  );
});

void test('evidence 超过 50 项报 E_SCHEMA_FIELD', () => {
  const items = Array.from({ length: 51 }, (_, index) => evidence(index));
  const result = inspect(documentWith({ id: 'r', x: 0, y: 0, type: 'recall', evidence: items }));
  assert.ok(
    result.issues.some(
      (issue) => issue.code === 'E_SCHEMA_FIELD' && issue.path.endsWith('/evidence'),
    ),
  );
});

void test('evidence 的 score 非有限数、chunkId 为空均报错', () => {
  const result = inspect(
    documentWith({
      id: 'r',
      x: 0,
      y: 0,
      type: 'recall',
      evidence: [
        { chunkId: '', docPath: 'a.md', title: 'A', snippet: 's', score: Number.NaN, selected: true },
      ],
    }),
  );
  const paths = result.issues.filter((issue) => issue.code === 'E_SCHEMA_FIELD').map((i) => i.path);
  assert.ok(paths.some((path) => path.endsWith('/chunkId')));
  assert.ok(paths.some((path) => path.endsWith('/score')));
});

void test('evidence 的 heading 为 undefined 视为缺省，null 仍报错', () => {
  const ok = inspect(
    documentWith({
      id: 'r',
      x: 0,
      y: 0,
      type: 'recall',
      evidence: [{ ...evidence(0), heading: undefined }],
    }),
  );
  assert.deepEqual(ok.issues, []);

  const bad = inspect(
    documentWith({
      id: 'r',
      x: 0,
      y: 0,
      type: 'recall',
      evidence: [{ ...evidence(0), heading: null }],
    }),
  );
  assert.ok(
    bad.issues.some(
      (issue) => issue.code === 'E_SCHEMA_FIELD' && issue.path.endsWith('/heading'),
    ),
  );
});

void test('updateNode 可增删 query / evidence，null 删除字段', () => {
  const base = documentWith({ id: 'r', x: 0, y: 0, type: 'recall' });
  const added = mutate(base, [
    { kind: 'updateNode', id: 'r', changes: { query: '问题', evidence: [evidence(0)] } },
  ]);
  assert.equal(added.ok, true);
  if (!added.ok) return;
  const addedNode = added.document.nodes[0] as Readonly<Record<string, unknown>>;
  assert.equal(addedNode['query'], '问题');
  assert.equal((addedNode['evidence'] as readonly unknown[]).length, 1);

  const removed = mutate(added.document, [
    { kind: 'updateNode', id: 'r', changes: { query: null, evidence: null } },
  ]);
  assert.equal(removed.ok, true);
  if (!removed.ok) return;
  const removedNode = removed.document.nodes[0] as Readonly<Record<string, unknown>>;
  assert.equal('query' in removedNode, false);
  assert.equal('evidence' in removedNode, false);
});

void test('updateNode 的 evidence 深拷贝不共享输入引用', () => {
  const base = documentWith({ id: 'r', x: 0, y: 0, type: 'recall' });
  const source = [evidence(0)];
  const result = mutate(base, [{ kind: 'updateNode', id: 'r', changes: { evidence: source } }]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  const node = result.document.nodes[0] as Readonly<Record<string, unknown>>;
  assert.notEqual(node['evidence'], source);
  assert.notEqual((node['evidence'] as readonly unknown[])[0], source[0]);
});