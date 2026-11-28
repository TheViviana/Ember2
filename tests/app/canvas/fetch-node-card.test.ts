/**
 * fetch 卡片：URL 失焦提交、运行/取消切换与结果状态文案（含截断与 cancelled 隐藏）。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createFetchNodeCard,
  formatFetchChars,
  type FetchNodeCardClassNames,
} from '../../../src/app/canvas/fetch-node-card.ts';

interface FakeElement {
  readonly tag: string;
  className: string;
  textContent: string;
  title: string;
  value: string;
  readOnly: boolean;
  placeholder: string;
  readonly dataset: Record<string, string>;
  readonly attributes: Record<string, string>;
  readonly children: FakeElement[];
  readonly listeners: Map<string, ((event: Event) => void)[]>;
  append(...children: FakeElement[]): void;
  setAttribute(name: string, value: string): void;
  addEventListener(type: string, listener: (event: Event) => void): void;
  blur(): void;
}

function fakeElement(tag: string): FakeElement {
  const listeners = new Map<string, ((event: Event) => void)[]>();
  return {
    tag,
    className: '',
    textContent: '',
    title: '',
    value: '',
    readOnly: false,
    placeholder: '',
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
    blur(): void {
      for (const listener of this.listeners.get('blur') ?? []) {
        listener({} as Event);
      }
    },
  };
}

function fire(element: FakeElement, type: string): void {
  for (const listener of element.listeners.get(type) ?? []) {
    listener({ stopPropagation: () => undefined } as unknown as Event);
  }
}

const classNames: FetchNodeCardClassNames = {
  root: 'root',
  header: 'header',
  title: 'title',
  body: 'body',
  meta: 'meta',
  footer: 'footer',
  status: 'status',
  run: 'run',
  url: 'url',
};

function fixture(): {
  readonly card: ReturnType<typeof createFetchNodeCard>;
  readonly url: FakeElement;
  readonly run: FakeElement;
  readonly status: FakeElement;
  readonly updates: string[];
  readonly runs: string[];
  cancelled: boolean;
} {
  const updates: string[] = [];
  const runs: string[] = [];
  const state = {
    card: null as unknown as ReturnType<typeof createFetchNodeCard>,
    url: null as unknown as FakeElement,
    run: null as unknown as FakeElement,
    status: null as unknown as FakeElement,
    updates,
    runs,
    cancelled: false,
  };
  state.card = createFetchNodeCard({
    id: 'f',
    classNames,
    createElement: (tag) => fakeElement(tag) as unknown as HTMLElement,
    onRun: (id) => runs.push(id),
    onCancel: () => {
      state.cancelled = true;
    },
    onUpdateUrl: (id, url) => updates.push(`${id}:${url}`),
  });
  const root = state.card.root as unknown as FakeElement;
  const [header, body] = root.children;
  const [, run] = header?.children ?? [];
  const [url] = body?.children ?? [];
  const [footer] = root.children.slice(2);
  const [status] = footer?.children ?? [];
  state.run = run as FakeElement;
  state.url = url as FakeElement;
  state.status = status as FakeElement;
  return state;
}

void test('URL 失焦只提交变化值，重复失焦不重复发命令', () => {
  const f = fixture();
  f.card.update({ id: 'f', url: 'https://a.test/' }, false);
  assert.equal(f.url.value, 'https://a.test/');
  f.url.blur();
  assert.deepEqual(f.updates, []);

  f.url.value = ' https://b.test/ ';
  f.url.blur();
  assert.deepEqual(f.updates, ['f:https://b.test/']);
  f.url.blur();
  assert.deepEqual(f.updates, ['f:https://b.test/']);
});

void test('运行中 URL 输入只读且失焦不提交', () => {
  const f = fixture();
  f.card.update({ id: 'f', url: 'https://a.test/' }, true);
  assert.equal(f.url.readOnly, true);
  assert.equal(f.run.dataset['running'], 'true');
  f.url.value = 'https://b.test/';
  f.url.blur();
  assert.deepEqual(f.updates, []);
});

void test('运行钮：待机点击执行，运行中点击取消', () => {
  const f = fixture();
  f.card.update({ id: 'f' }, false);
  fire(f.run, 'click');
  assert.deepEqual(f.runs, ['f']);
  assert.equal(f.cancelled, false);

  f.card.setRunning(true);
  fire(f.run, 'click');
  assert.equal(f.cancelled, true);
});

void test('成功状态行：字符数与截断标记，不把正文 label 当目标名', () => {
  const f = fixture();
  f.card.update(
    {
      id: 'f',
      outcome: {
        nodeId: 'f',
        targetLabel: '# Example Domain\n\nThis domain is for use...',
        outcome: { kind: 'ok', targetNodeId: 'out', chars: 12_400, truncated: true },
      },
    },
    false,
  );
  assert.equal(f.status.textContent, '已写入 12.4k 字 · 已截断');
  assert.equal(f.status.dataset['tone'], 'ok');
  assert.equal(f.status.dataset['empty'], 'false');
});

void test('待机状态行显示「待抓取」，运行中显示「抓取中…」', () => {
  const f = fixture();
  f.card.update({ id: 'f' }, false);
  assert.equal(f.status.textContent, '待抓取');
  assert.equal(f.status.dataset['empty'], 'false');

  f.card.setRunning(true);
  assert.equal(f.status.textContent, '抓取中…');
  assert.equal(f.run.dataset['running'], 'true');
});

void test('失败状态行与 cancelled 隐藏', () => {
  const f = fixture();
  f.card.update(
    { id: 'f', outcome: { nodeId: 'f', outcome: { kind: 'failed', reason: 'no-target' } } },
    false,
  );
  assert.equal(f.status.textContent, '需要唯一的文本输出目标');
  assert.equal(f.status.dataset['tone'], 'fail');

  f.card.update(
    { id: 'f', outcome: { nodeId: 'f', outcome: { kind: 'failed', reason: 'cancelled' } } },
    false,
  );
  assert.equal(f.status.textContent, '');
  assert.equal(f.status.dataset['empty'], 'true');
});

void test('formatFetchChars：千位以下整数，千位以上保留一位', () => {
  assert.equal(formatFetchChars(0), '0');
  assert.equal(formatFetchChars(999), '999');
  assert.equal(formatFetchChars(1000), '1.0k');
  assert.equal(formatFetchChars(12_400), '12.4k');
});