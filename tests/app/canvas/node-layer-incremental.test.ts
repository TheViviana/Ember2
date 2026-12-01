/**
 * C2：节点层增量同步。
 *
 * 断言脏增量帧只对 dirtyIds 内的节点写 DOM；未变节点零写入，
 * 同一节点内容与坐标都没变时也不重复写。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CanvasNodeView } from '../../../src/app/canvas/node-layout.ts';
import { createNodeLayer, type NodeLayerParent } from '../../../src/app/canvas/node-layer.ts';
import { createViewportTransform } from '../../../src/app/canvas/viewport.ts';

interface WriteCounts {
  className: number;
  left: number;
  top: number;
  width: number;
  height: number;
  setAttribute: number;
}

interface FakeStyle {
  left: string;
  top: string;
  width: string;
  height: string;
  fontSize: string;
}

interface FakeElement {
  className: string;
  textContent: string;
  innerHTML: string;
  tabIndex: number;
  style: FakeStyle;
  dataset: Record<string, string>;
  attributes: Record<string, string>;
  parent: FakeElement | null;
  children: FakeElement[];
  writes: WriteCounts;
  append(...children: FakeElement[]): void;
  remove(): void;
  setAttribute(name: string, value: string): void;
  addEventListener(): void;
  removeEventListener(): void;
}

function countingElement(): FakeElement {
  const writes: WriteCounts = {
    className: 0,
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    setAttribute: 0,
  };
  let className = '';
  const style = { fontSize: '' } as FakeStyle;
  for (const key of ['left', 'top', 'width', 'height'] as const) {
    let value = '';
    Object.defineProperty(style, key, {
      enumerable: true,
      get: () => value,
      set: (next: string) => {
        if (next === value) return;
        value = next;
        writes[key] += 1;
      },
    });
  }
  const element: FakeElement = {
    className: '',
    textContent: '',
    innerHTML: '',
    tabIndex: -1,
    style,
    dataset: {},
    attributes: {},
    parent: null,
    children: [],
    writes,
    append(...children: FakeElement[]): void {
      for (const child of children) {
        child.parent = element;
        element.children.push(child);
      }
    },
    remove(): void {
      if (element.parent === null) return;
      const index = element.parent.children.indexOf(element);
      if (index >= 0) element.parent.children.splice(index, 1);
      element.parent = null;
    },
    setAttribute(name: string, value: string): void {
      writes.setAttribute += 1;
      element.attributes[name] = value;
    },
    addEventListener(): void {},
    removeEventListener(): void {},
  };
  Object.defineProperty(element, 'className', {
    enumerable: true,
    get: () => className,
    set: (next: string) => {
      if (next === className) return;
      className = next;
      writes.className += 1;
    },
  });
  return element;
}

function fakeWorld(): FakeElement {
  return countingElement();
}

function createLayer(world: FakeElement) {
  return createNodeLayer(world as unknown as NodeLayerParent, {
    className: 'node-layer',
    nodeClassName: 'node',
    createElement: () => countingElement() as unknown as HTMLElement,
    createChildElement: () => countingElement() as unknown as HTMLElement,
  });
}

function totalWrites(el: FakeElement): number {
  const { className, left, top, width, height, setAttribute } = el.writes;
  return className + left + top + width + height + setAttribute;
}

const TRANSFORM = createViewportTransform(0, 0, 1, 0, 0);

function makeNodes(count: number): CanvasNodeView[] {
  return Array.from({ length: count }, (_, index) => ({
    type: 'text' as const,
    id: `n${index}`,
    label: `t${index}`,
    x: index,
    y: index,
  }));
}

void test('500 节点：脏增量帧只写 dirty 节点，其余节点零写入', () => {
  const world = fakeWorld();
  const layer = createLayer(world);
  const nodes = makeNodes(500);
  layer.setNodes(nodes, TRANSFORM);

  const nodeElements = (layer.element as unknown as FakeElement).children.filter(
    (child) => child.dataset.nodeId !== undefined,
  );
  assert.equal(nodeElements.length, 500);
  const firstNode = nodeElements[0];
  assert.ok(firstNode !== undefined);
  const baseline = nodeElements.map(totalWrites);
  const baselineWrites = nodeElements.map((element) => ({ ...element.writes }));

  for (let frame = 0; frame < 60; frame += 1) {
    const moved = nodes.map((node) =>
      node.id === 'n0' ? { ...node, x: node.x + frame + 1 } : node,
    );
    layer.setNodes(moved, TRANSFORM, undefined, new Set(['n0']));
  }

  const firstBaseline = baselineWrites[0];
  assert.ok(firstBaseline !== undefined);
  assert.ok(firstNode.writes.left > firstBaseline.left, 'dirty 节点的 left 应被写入');
  assert.equal(
    firstNode.writes.className,
    firstBaseline.className,
    '仅移动的脏节点不应重写 className',
  );
  assert.equal(firstNode.writes.width, firstBaseline.width, '未变尺寸不重写 width');
  assert.equal(firstNode.writes.height, firstBaseline.height, '未变尺寸不重写 height');
  for (let index = 1; index < nodeElements.length; index += 1) {
    const element = nodeElements[index];
    assert.ok(element !== undefined);
    assert.deepEqual(
      element.writes,
      baselineWrites[index],
      `n${index} 不在 dirtyIds 内，className/位置/尺寸都应零写入`,
    );
    assert.equal(
      totalWrites(element),
      baseline[index],
      `n${index} 不在 dirtyIds 内，不应产生任何 DOM 写入`,
    );
  }
});

void test('dirty 但内容与坐标都没变时不再写 DOM', () => {
  const world = fakeWorld();
  const layer = createLayer(world);
  const nodes = makeNodes(3);
  layer.setNodes(nodes, TRANSFORM);

  const nodeElements = (layer.element as unknown as FakeElement).children.filter(
    (child) => child.dataset.nodeId !== undefined,
  );
  // 首帧是全量，paintState 只记录了保守值；先跑一次脏帧建立真实指纹。
  layer.setNodes(nodes, TRANSFORM, undefined, new Set(['n1']));
  const baseline = nodeElements.map(totalWrites);

  layer.setNodes(nodes, TRANSFORM, undefined, new Set(['n1']));
  for (let index = 0; index < nodeElements.length; index += 1) {
    const element = nodeElements[index];
    assert.ok(element !== undefined);
    assert.equal(
      totalWrites(element),
      baseline[index],
      `n${index} 内容/坐标未变，不应重复写 DOM`,
    );
  }
});