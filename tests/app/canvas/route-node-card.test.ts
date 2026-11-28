import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRouteNodeCard } from '../../../src/app/canvas/route-node-card.ts';
import type { RouteOutcomeUpdate } from '../../../src/app/canvas/canvas-transient-store.ts';

interface FakeElement {
  readonly tag: string;
  className: string;
  textContent: string;
  title: string;
  readonly dataset: Record<string, string>;
  readonly attributes: Record<string, string>;
  readonly children: FakeElement[];
  readonly listeners: Map<string, ((event: Event) => void)[]>;
  append(...children: FakeElement[]): void;
  setAttribute(name: string, value: string): void;
  addEventListener(type: string, listener: (event: Event) => void): void;
}

function fakeElement(tag: string): FakeElement {
  const listeners = new Map<string, ((event: Event) => void)[]>();
  return {
    tag,
    className: '',
    textContent: '',
    title: '',
    dataset: {},
    attributes: {},
    children: [],
    listeners,
    append(...children): void {
      this.children.push(...children);
    },
    setAttribute(name, value): void {
      this.attributes[name] = value;
    },
    addEventListener(type, listener): void {
      const existing = listeners.get(type) ?? [];
      existing.push(listener);
      listeners.set(type, existing);
    },
  };
}

interface FakeEvent {
  readonly key?: string;
  readonly stopped: { value: boolean };
  preventDefault(): void;
  stopPropagation(): void;
}

function fire(element: FakeElement, type: string, key?: string): FakeEvent {
  const stopped = { value: false };
  const event: FakeEvent = {
    key,
    stopped,
    preventDefault: () => undefined,
    stopPropagation: () => {
      stopped.value = true;
    },
  };
  for (const listener of element.listeners.get(type) ?? []) {
    listener(event as unknown as Event);
  }
  return event;
}

const classNames = {
  root: 'root',
  header: 'header',
  title: 'title',
  model: 'model',
  chip: 'chip',
  body: 'body',
  meta: 'meta',
  footer: 'footer',
  status: 'status',
  run: 'run',
} as const;

interface CardFixture {
  readonly card: ReturnType<typeof createRouteNodeCard>;
  readonly header: FakeElement;
  readonly mode: FakeElement;
  readonly model: FakeElement;
  readonly run: FakeElement;
  readonly status: FakeElement;
  readonly updates: ('keyword' | 'ai')[];
  readonly opens: string[];
  cancelled: boolean;
}

function fixture(): CardFixture {
  const updates: ('keyword' | 'ai')[] = [];
  const opens: string[] = [];
  const fixtureState = { cancelled: false };
  const card = createRouteNodeCard({
    id: 'r1',
    classNames,
    createElement: (tag) => fakeElement(tag) as unknown as HTMLElement,
    onRun: () => undefined,
    onUpdateMatch: (_id, match) => updates.push(match),
    onOpenModel: (id) => opens.push(id),
    onCancel: () => {
      fixtureState.cancelled = true;
    },
  });
  const root = card.root as unknown as FakeElement;
  const header = root.children[0]!;
  const footer = root.children[2]!;
  return {
    card,
    header,
    mode: header.children[1]!,
    model: header.children[2]!,
    run: header.children[3]!,
    status: footer.children[0]!,
    updates,
    opens,
    get cancelled() {
      return fixtureState.cancelled;
    },
  };
}

void test('模式 chip 循环 keyword ↔ AI 并写入一次 match', () => {
  const f = fixture();
  f.card.update({ id: 'r1', text: '成本,预算', match: 'keyword' }, false);
  assert.equal(f.mode.textContent, '关键词');

  fire(f.mode, 'click', undefined);
  assert.deepEqual(f.updates, ['ai']);

  f.card.update({ id: 'r1', text: '判断相关性', match: 'ai' }, false);
  assert.equal(f.mode.textContent, 'AI 判定');
  fire(f.mode, 'click', undefined);
  assert.deepEqual(f.updates, ['ai', 'keyword']);
});

void test('关键词模式模型 chip 变灰但仍可点，只提示不打开选择', () => {
  const f = fixture();
  f.card.update({ id: 'r1', text: '成本', match: 'keyword', model: 'gpt-5' }, false);
  assert.equal(f.model.dataset.disabled, 'true');
  assert.match(f.model.title, /关键词模式不使用模型/);
  fire(f.model, 'click', undefined);
  assert.deepEqual(f.opens, []);

  f.card.update({ id: 'r1', text: '判断相关性', match: 'ai', model: 'gpt-5' }, false);
  assert.equal(f.model.dataset.disabled, undefined);
  fire(f.model, 'click', undefined);
  assert.deepEqual(f.opens, ['r1']);
});

void test('运行中 chip 保留但不可切换，模型不打开，运行钮走取消', () => {
  const f = fixture();
  f.card.update({ id: 'r1', text: '判断相关性', match: 'ai' }, true);
  assert.equal(f.mode.attributes['aria-disabled'], 'true');
  assert.equal(f.model.attributes['aria-disabled'], 'true');
  fire(f.mode, 'click', undefined);
  fire(f.model, 'click', undefined);
  assert.deepEqual(f.updates, []);
  assert.deepEqual(f.opens, []);
  fire(f.run, 'click', undefined);
  assert.equal(f.cancelled, true);
});

void test('双击 chip 阻止冒泡，不触发节点编辑', () => {
  const f = fixture();
  f.card.update({ id: 'r1', text: '成本', match: 'keyword' }, false);
  assert.equal(fire(f.mode, 'dblclick').stopped.value, true);
  assert.equal(fire(f.model, 'dblclick').stopped.value, true);
});

void test('状态行：命中显示上游/命中/目标，未命中与失败显示目标未变', () => {
  const f = fixture();
  const matched: RouteOutcomeUpdate = {
    nodeId: 'r1',
    outcome: { kind: 'matched', inputCount: 3, hitCount: 2, targetNodeId: 't1' },
    targetLabel: '筛选结果',
  };
  f.card.update({ id: 'r1', text: '成本', match: 'keyword', outcome: matched }, false);
  assert.equal(f.status.textContent, '上游 3 段 · 命中 2/3 · 已写入「筛选结果」');
  assert.equal(f.status.dataset.tone, 'ok');

  f.card.update(
    { id: 'r1', text: '成本', match: 'keyword', outcome: { nodeId: 'r1', outcome: { kind: 'no-match', inputCount: 3 } } },
    false,
  );
  assert.equal(f.status.textContent, '目标未变');
  assert.equal(f.status.dataset.tone, 'muted');

  f.card.update(
    { id: 'r1', text: '成本', match: 'keyword', outcome: { nodeId: 'r1', outcome: { kind: 'failed', reason: 'ai-parse' } } },
    false,
  );
  assert.equal(f.status.textContent, '目标未变');

  f.card.update({ id: 'r1', text: '成本', match: 'keyword', outcome: null }, false);
  assert.equal(f.status.textContent, '');
  assert.equal(f.status.dataset.empty, 'true');
});

void test('运行中状态行显示运行中', () => {
  const f = fixture();
  f.card.update({ id: 'r1', text: '成本', match: 'keyword' }, true);
  assert.equal(f.status.textContent, '运行中…');
  assert.equal(f.status.dataset.empty, 'false');
});