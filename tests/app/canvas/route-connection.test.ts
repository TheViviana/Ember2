/**
 * route/fetch 连线可用性：创建即带 in/out 端口、端口命中锚点与卡片尺寸一致、
 * 新节点可直接建立 out→in 连线且通过 I9 校验。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspect, mutate, type CanvasDocument } from '#canvas-format';
import {
  createAddFetchNodeCommand,
  createAddRouteNodeCommand,
  inspectConnectionCandidate,
} from '../../../src/app/canvas/canvas-interactions.ts';
import { collectRouteTarget } from '../../../src/app/canvas/route-config.ts';
import {
  extractNodeViews,
  hitTestPortAt,
  nodeScreenRect,
} from '../../../src/app/canvas/node-layout.ts';

const TRANSFORM = { tx: 0, ty: 0, scale: 1, originX: 0, originY: 0 };

void test('新建 route 节点显式带 in/out 端口', () => {
  const command = createAddRouteNodeCommand(10, 20);
  assert.equal(command.kind, 'addNode');
  if (command.kind !== 'addNode') return;
  assert.deepEqual(command.node.ports, [
    { id: 'in', dir: 'in' },
    { id: 'out', dir: 'out' },
  ]);
});

void test('新建 fetch 节点显式带 in/out 端口', () => {
  const command = createAddFetchNodeCommand(10, 20);
  assert.equal(command.kind, 'addNode');
  if (command.kind !== 'addNode') return;
  assert.deepEqual(command.node.ports, [
    { id: 'in', dir: 'in' },
    { id: 'out', dir: 'out' },
  ]);
});

void test('route 端口命中锚点与 320×170 卡片边缘一致', () => {
  const views = extractNodeViews([{ id: 'r', x: 100, y: 100, type: 'route' }]);
  const view = views[0];
  assert.ok(view !== undefined);
  assert.deepEqual(nodeScreenRect(view, TRANSFORM), {
    left: 100,
    top: 100,
    right: 420,
    bottom: 270,
  });
  assert.deepEqual(hitTestPortAt(views, TRANSFORM, { x: 420, y: 185 }), {
    nodeId: 'r',
    portId: 'out',
    dir: 'out',
  });
  assert.deepEqual(hitTestPortAt(views, TRANSFORM, { x: 100, y: 185 }), {
    nodeId: 'r',
    portId: 'in',
    dir: 'in',
  });
  // 热区 ±12：边缘外 12px 仍命中，再外 1px 落空。
  assert.equal(hitTestPortAt(views, TRANSFORM, { x: 432, y: 185 })?.portId, 'out');
  assert.equal(hitTestPortAt(views, TRANSFORM, { x: 433, y: 185 }), null);
});

void test('fetch 端口命中锚点与 320×150 卡片边缘一致', () => {
  const views = extractNodeViews([{ id: 'f', x: 0, y: 0, type: 'fetch' }]);
  const out = hitTestPortAt(views, TRANSFORM, { x: 320, y: 75 });
  assert.deepEqual(out, { nodeId: 'f', portId: 'out', dir: 'out' });
});

void test('文本 out → fetch in 的连线预检通过并可写入', () => {
  const document: CanvasDocument = {
    schemaVersion: 4,
    nodes: [
      { id: 't', x: 0, y: 0, type: 'text', label: '上游' },
      { id: 'f', x: 400, y: 0, type: 'fetch', url: 'https://example.com/' },
    ],
    edges: [],
  };
  const candidate = {
    from: { nodeId: 't', portId: 'out' },
    to: { nodeId: 'f', portId: 'in' },
  };
  assert.deepEqual(inspectConnectionCandidate(document, candidate), []);

  const result = mutate(document, [
    { kind: 'addEdge', edge: { id: 'e1', ...candidate } },
  ]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.document.edges.length, 1);
  assert.deepEqual(inspect(result.document).issues, []);
});

void test('fetch 同时有 in/out 边时仍只解析出唯一下游文本目标', () => {
  const nodes = [
    { id: 'a', x: 0, y: 0, type: 'text' as const, label: '上游' },
    { id: 'f', x: 300, y: 0, type: 'fetch' as const, url: 'https://example.com/' },
    { id: 'b', x: 600, y: 0, type: 'text' as const, label: '' },
  ];
  const edges = [
    { id: 'e1', from: { nodeId: 'a', portId: 'out' as const }, to: { nodeId: 'f', portId: 'in' as const } },
    { id: 'e2', from: { nodeId: 'f', portId: 'out' as const }, to: { nodeId: 'b', portId: 'in' as const } },
  ];
  assert.deepEqual(collectRouteTarget('f', nodes, edges), { targetId: 'b', count: 1 });
});

void test('route out → 文本 in 的连线预检通过并可写入', () => {
  const document: CanvasDocument = {
    schemaVersion: 4,
    nodes: [
      { id: 'r', x: 0, y: 0, type: 'route' },
      { id: 't', x: 400, y: 0, type: 'text', label: '' },
    ],
    edges: [],
  };
  const candidate = {
    from: { nodeId: 'r', portId: 'out' },
    to: { nodeId: 't', portId: 'in' },
  };
  assert.deepEqual(inspectConnectionCandidate(document, candidate), []);

  const result = mutate(document, [
    { kind: 'addEdge', edge: { id: 'e1', ...candidate } },
  ]);
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.equal(result.document.edges.length, 1);
  assert.deepEqual(inspect(result.document).issues, []);
});