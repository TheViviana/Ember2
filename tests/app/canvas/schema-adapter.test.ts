/**
 * C0-B B4：app 适配层必须复用 #canvas-format 的唯一规则源。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CanvasDocument } from '../../../src/app/canvas/format.ts';
import { inspectCanvasDocument } from '../../../src/app/canvas/schema-adapter.ts';

function validDocument(): CanvasDocument {
  return {
    schemaVersion: 4,
    nodes: [
      { id: 'a', label: 'A', x: 0, y: 0 },
      { id: 'b', label: 'B', x: 100, y: 0 },
    ],
    edges: [
      { id: 'e1', from: { nodeId: 'a' }, to: { nodeId: 'b' } },
    ],
  };
}

void test('合法文档：无 issues、不锁写，投影补默认 type/ports/portId', () => {
  const state = inspectCanvasDocument(validDocument());
  assert.deepEqual(state.issues, []);
  assert.equal(state.readOnly, false);

  const [node] = state.projection.nodes;
  assert.equal(node?.type, 'text');
  assert.deepEqual(
    node?.ports.map((port) => port.id),
    ['in', 'out'],
  );
  const [edge] = state.projection.edges;
  assert.equal(edge?.from.portId, 'out');
  assert.equal(edge?.to.portId, 'in');
});

void test('非法条目：issues 与 readOnly 同源，投影隔离但原文不变', () => {
  const document: CanvasDocument = {
    schemaVersion: 4,
    nodes: [
      { id: 'a', label: 'A', x: 0, y: 0 },
      { id: 'bad', label: 'Bad', x: 'nope', y: 0 },
    ],
    edges: [],
  };
  const state = inspectCanvasDocument(document);
  assert.equal(state.readOnly, true);
  assert.ok(state.issues.length >= 1);
  assert.deepEqual(
    state.projection.nodes.map((node) => node.id),
    ['a'],
  );
  // 原文（含坏条目）不被投影过滤改写。
  assert.equal(document.nodes.length, 2);
});
