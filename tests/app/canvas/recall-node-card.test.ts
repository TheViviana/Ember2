/**
 * recall 卡片：索引状态空态、检索禁用/启用、证据行与勾选、⌘Enter、notice。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createRecallNodeCard,
  type RecallEvidenceView,
  type RecallIndexStatusView,
  type RecallNodeCardClassNames,
  type RecallRuntimeView,
} from '../../../src/app/canvas/recall-node-card.ts';

interface FakeElement {
  readonly tag: string;
  className: string;
  textContent: string;
  title: string;
  value: string;
  placeholder: string;
  disabled: boolean;
  checked: boolean;
  readonly dataset: Record<string, string>;
  readonly attributes: Record<string, string>;
  readonly children: FakeElement[];
  readonly listeners: Map<string, ((event: Event) => void)[]>;
  readonly focusCount: { value: number };
  readonly firstChild: FakeElement | null;
  append(...children: FakeElement[]): void;
  setAttribute(name: string, value: string): void;
  addEventListener(type: string, listener: (event: Event) => void): void;
  removeChild(child: FakeElement): void;
  focus(): void;
  blur(): void;
}

function fakeElement(tag: string): FakeElement {
  const listeners = new Map<string, ((event: Event) => void)[]>();
  const focusCount = { value: 0 };
  const element: FakeElement = {
    tag,
    className: '',
    textContent: '',
    title: '',
    value: '',
    placeholder: '',
    disabled: false,
    checked: false,
    dataset: {},
    attributes: {},
    children: [],
    listeners,
    focusCount,
    get firstChild(): FakeElement | null {
      return element.children[0] ?? null;
    },
    append(...children): void {
      element.children.push(...children);
    },
    setAttribute(name, value): void {
      element.attributes[name] = value;
    },
    addEventListener(type, listener): void {
      const existing = listeners.get(type) ?? [];
      existing.push(listener);
      listeners.set(type, existing);
    },
    removeChild(child): void {
      const index = element.children.indexOf(child);
      if (index >= 0) element.children.splice(index, 1);
    },
    focus(): void {
      focusCount.value += 1;
    },
    blur(): void {
      for (const listener of element.listeners.get('blur') ?? []) {
        listener({} as Event);
      }
    },
  };
  return element;
}

function fire(element: FakeElement, type: string, extra: Record<string, unknown> = {}): void {
  const event = {
    stopPropagation: () => undefined,
    preventDefault: () => undefined,
    ...extra,
  } as unknown as Event;
  for (const listener of element.listeners.get(type) ?? []) listener(event);
}

const classNames: RecallNodeCardClassNames = {
  root: 'root',
  header: 'header',
  kicker: 'kicker',
  title: 'title',
  statusDot: 'dot',
  body: 'body',
  query: 'query',
  evidence: 'evidence',
  row: 'row',
  rowSelected: 'row-selected',
  check: 'check',
  rowMain: 'row-main',
  rowTitle: 'row-title',
  rowPath: 'row-path',
  rowSnippet: 'row-snippet',
  score: 'score',
  empty: 'empty',
  footer: 'footer',
  count: 'count',
  action: 'action',
  run: 'run',
  sendAi: 'send-ai',
  scan: 'scan',
  notice: 'notice',
};

function status(partial: Partial<RecallIndexStatusView>): RecallIndexStatusView {
  return {
    state: 'ready',
    engine: 'bge-zh',
    dim: 512,
    docsTotal: 10,
    docsIndexed: 10,
    staleDocs: 0,
    builtAtMs: 1,
    progress: null,
    error: null,
    modelAvailable: true,
    rebuildRequired: false,
    ...partial,
  };
}

function runtime(partial: Partial<RecallRuntimeView> = {}): RecallRuntimeView {
  return { status: null, searching: false, error: null, notice: null, ...partial };
}

function evidenceItem(index: number, selected: boolean): RecallEvidenceView {
  return {
    chunkId: `c${index}`,
    docPath: `notes/${index}.md`,
    title: `文档 ${index}`,
    heading: '小节',
    snippet: '一段很长的片段正文',
    score: 0.87,
    selected,
  };
}

interface Fixture {
  readonly card: ReturnType<typeof createRecallNodeCard>;
  readonly root: FakeElement;
  readonly query: FakeElement;
  readonly evidence: FakeElement;
  readonly empty: FakeElement;
  readonly notice: FakeElement;
  readonly count: FakeElement;
  readonly action: FakeElement;
  readonly run: FakeElement;
  readonly sendAi: FakeElement;
  readonly statusDot: FakeElement;
  readonly calls: {
    readonly queries: string[];
    readonly searches: string[];
    readonly toggles: string[];
    readonly builds: number;
    readonly cancels: number;
    readonly sends: string[];
  };
}

function at(list: readonly FakeElement[], index: number): FakeElement {
  const element = list[index];
  assert.ok(element !== undefined, `缺少子元素 #${index}`);
  return element;
}

function fixture(): Fixture {
  const calls = {
    queries: [] as string[],
    searches: [] as string[],
    toggles: [] as string[],
    builds: 0,
    cancels: 0,
    sends: [] as string[],
  };
  const card = createRecallNodeCard({
    id: 'r',
    classNames,
    createElement: (tag) => fakeElement(tag) as unknown as HTMLElement,
    onQuery: (_id, query) => calls.queries.push(query),
    onSearch: (id) => calls.searches.push(id),
    onToggle: (_id, chunkId) => calls.toggles.push(chunkId),
    onBuildIndex: () => {
      calls.builds += 1;
    },
    onCancelIndex: () => {
      calls.cancels += 1;
    },
    onSendToAi: (id) => calls.sends.push(id),
  });
  const root = card.root as unknown as FakeElement;
  const header = at(root.children, 0);
  const body = at(root.children, 1);
  const evidence = at(root.children, 2);
  const empty = at(root.children, 3);
  const notice = at(root.children, 4);
  const footer = at(root.children, 5);
  const statusDot = at(header.children, 2);
  const query = at(body.children, 0);
  const count = at(footer.children, 0);
  const sendAi = at(footer.children, 1);
  const action = at(footer.children, 2);
  const run = at(footer.children, 3);
  return {
    card,
    root,
    query,
    evidence,
    empty,
    notice,
    count,
    sendAi,
    action,
    run,
    statusDot,
    calls,
  };
}

void test('index missing：提示建立索引并可点击', () => {
  const f = fixture();
  f.card.update({ id: 'r' }, runtime({ status: status({ state: 'missing' }) }));
  assert.equal(f.empty.dataset['empty'], 'false');
  assert.equal(f.empty.children[0]?.textContent, '需要先建立库索引');
  const button = at(f.empty.children, 1);
  assert.equal(button.textContent, '建立索引');
  fire(button, 'click');
  assert.equal(f.calls.builds, 1);
});

void test('building：显示已处理 / 总数，取消按钮生效', () => {
  const f = fixture();
  f.card.update(
    { id: 'r' },
    runtime({ status: status({ state: 'building', progress: { done: 3, total: 10 } }) }),
  );
  assert.equal(f.empty.children[0]?.textContent, '正在建立索引 3 / 10');
  const cancel = at(f.empty.children, 1);
  assert.equal(cancel.textContent, '取消');
  fire(cancel, 'click');
  assert.equal(f.calls.cancels, 1);
});

void test('ready：空问题禁用检索，有查询后启用并派发', () => {
  const f = fixture();
  f.card.update({ id: 'r', query: '' }, runtime({ status: status({}) }));
  assert.equal(f.run.disabled, true);
  assert.equal(f.run.textContent, '检索');

  f.card.update({ id: 'r', query: '索引原理' }, runtime({ status: status({}) }));
  assert.equal(f.run.disabled, false);
  fire(f.run, 'click');
  assert.deepEqual(f.calls.searches, ['r']);

  // 未失焦直接输入也应即时启用检索。
  f.card.update({ id: 'r', query: '' }, runtime({ status: status({}) }));
  f.query.value = '直接输入';
  fire(f.query, 'input');
  assert.equal(f.run.disabled, false);
});

void test('证据行渲染、选中态与勾选回调', () => {
  const f = fixture();
  const items = [evidenceItem(0, true), evidenceItem(1, false)];
  f.card.update({ id: 'r', query: 'q', evidence: items }, runtime({ status: status({}) }));
  assert.equal(f.evidence.dataset['empty'], 'false');
  assert.equal(f.evidence.children.length, 2);
  assert.match(f.evidence.children[0]?.className ?? '', /row-selected/);
  assert.equal(f.evidence.children[0]?.children[2]?.textContent, '87%');

  const check = f.evidence.children[1]?.children[0];
  assert.equal((check as FakeElement).checked, false);
  fire(check as FakeElement, 'change');
  assert.deepEqual(f.calls.toggles, ['c1']);
  assert.equal(f.count.textContent, '命中 2 · 已选 1 / 10');
});

void test('证据区声明为滚动区与节点控件：滚轮不缩放、按滚动条不拖节点', () => {
  const f = fixture();
  assert.equal(f.evidence.attributes['data-node-scroll'], 'true');
  assert.equal(f.evidence.attributes['data-node-control'], 'true');
});

void test('问题失焦提交；⌘Enter 触发检索', () => {
  const f = fixture();
  f.card.update({ id: 'r' }, runtime({ status: status({}) }));
  f.query.value = '  新问题  ';
  fire(f.query, 'keydown', { key: 'Enter', metaKey: true, ctrlKey: false });
  assert.deepEqual(f.calls.queries, ['新问题']);
  assert.deepEqual(f.calls.searches, ['r']);
});

void test('首次 update 且问题为空时聚焦输入框', () => {
  const f = fixture();
  f.card.update({ id: 'r' }, runtime({ status: status({}) }));
  assert.equal(f.query.focusCount.value, 1);

  const second = fixture();
  second.card.update({ id: 'r', query: '已有问题' }, runtime({ status: status({}) }));
  assert.equal(second.query.focusCount.value, 0);
});

void test('notice 显示与清除', () => {
  const f = fixture();
  f.card.update(
    { id: 'r' },
    runtime({ status: status({}), notice: '最多 10 篇，请先取消勾选' }),
  );
  assert.equal(f.notice.textContent, '最多 10 篇，请先取消勾选');
  assert.equal(f.notice.dataset['empty'], 'false');

  f.card.update({ id: 'r' }, runtime({ status: status({}) }));
  assert.equal(f.notice.dataset['empty'], 'true');
});

void test('ready 且已检索为空：显示换说法提示', () => {
  const f = fixture();
  f.card.update({ id: 'r', query: 'q', evidence: [] }, runtime({ status: status({}) }));
  assert.equal(f.empty.children[0]?.textContent, '库里没有找到相关片段，换个说法试试');
});

void test('空态区分「从未检索」与「检索后 0 条」', () => {
  // 无节点证据、runtime 未携带 evidence：视为从未检索。
  const fresh = fixture();
  fresh.card.update({ id: 'r', query: '' }, runtime({ status: status({}) }));
  assert.equal(fresh.empty.dataset['empty'], 'false');
  assert.equal(fresh.empty.children[0]?.textContent, '输入问题，检索整个库');

  // 节点证据为空数组：检索过但无命中。
  const nodeEmpty = fixture();
  nodeEmpty.card.update({ id: 'r', query: 'q', evidence: [] }, runtime({ status: status({}) }));
  assert.equal(nodeEmpty.empty.children[0]?.textContent, '库里没有找到相关片段，换个说法试试');

  // runtime 瞬态证据为空数组：同上。
  const runtimeEmpty = fixture();
  runtimeEmpty.card.update(
    { id: 'r', query: 'q' },
    runtime({ status: status({}), evidence: [] }),
  );
  assert.equal(runtimeEmpty.empty.children[0]?.textContent, '库里没有找到相关片段，换个说法试试');
});

void test('searching：显示巡库中且主按钮禁用', () => {
  const f = fixture();
  f.card.update(
    { id: 'r', query: 'q', evidence: [] },
    runtime({ status: status({}), searching: true }),
  );
  assert.equal(f.run.textContent, '巡库中');
  assert.equal(f.run.disabled, true);
  assert.equal(f.root.dataset['scanning'], 'true');
  assert.equal(f.empty.children[0]?.textContent, '正在巡库…');
});

void test('送入 AI：无选中禁用，有选中点击后回调节点 id', () => {
  const f = fixture();
  f.card.update(
    { id: 'r', query: 'q', evidence: [evidenceItem(1, false), evidenceItem(2, false)] },
    runtime({ status: status({}) }),
  );
  assert.equal(f.sendAi.disabled, true);
  assert.equal(f.sendAi.textContent, '送入 AI');

  f.card.update(
    { id: 'r', query: 'q', evidence: [evidenceItem(1, true), evidenceItem(2, false)] },
    runtime({ status: status({}) }),
  );
  assert.equal(f.sendAi.disabled, false);
  fire(f.sendAi, 'click', {});
  assert.deepEqual(f.calls.sends, ['r']);
});