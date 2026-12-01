import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAiNodeCard } from '../../../src/app/canvas/ai-node-card.ts';

interface FakeEventInit {
  readonly key?: string;
  readonly metaKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly isComposing?: boolean;
}

interface FakeElement {
  readonly tag: string;
  className: string;
  textContent: string;
  value: string;
  placeholder: string;
  title: string;
  hidden: boolean;
  disabled: boolean;
  spellcheck: boolean;
  readonly dataset: Record<string, string>;
  readonly attributes: Record<string, string>;
  readonly children: FakeElement[];
  readonly listeners: Map<string, ((event: Event) => void)[]>;
  readonly classList: { add(name: string): void };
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
    value: '',
    placeholder: '',
    title: '',
    hidden: false,
    disabled: false,
    spellcheck: true,
    dataset: {},
    attributes: {},
    children: [],
    listeners,
    classList: { add: () => undefined },
    append(...children): void { this.children.push(...children); },
    setAttribute(name, value): void {
      this.attributes[name] = value;
      if (name === 'disabled') this.disabled = true;
    },
    addEventListener(type, listener): void {
      const existing = listeners.get(type) ?? [];
      existing.push(listener);
      listeners.set(type, existing);
    },
  };
}

function descendants(root: FakeElement): FakeElement[] {
  return root.children.flatMap((child) => [child, ...descendants(child)]);
}

function fire(element: FakeElement, type: string, init: FakeEventInit = {}): void {
  const event = {
    ...init,
    preventDefault: () => undefined,
    stopPropagation: () => undefined,
  } as unknown as Event;
  for (const listener of element.listeners.get(type) ?? []) listener(event);
}

const classNames = {
  root: 'root', header: 'header', title: 'title', model: 'model', output: 'output', prompt: 'prompt',
  footer: 'footer', run: 'run', runner: 'runner',
  runnerGlow: 'runner-glow', runnerCore: 'runner-core', refBadge: 'ref-badge',
} as const;

function fixture(overrides: {
  readonly text?: string;
  readonly hasInput?: boolean;
  readonly output?: 'text' | 'json' | 'table';
  readonly refCount?: number;
  readonly onCommit?: (id: string, text: string) => boolean;
  readonly onRun?: (id: string) => void;
  readonly onCancel?: () => void;
  readonly onOpenModel?: (id: string) => void;
  readonly onCycleOutput?: (id: string, next: 'text' | 'json' | 'table') => void;
} = {}) {
  const rootElements: FakeElement[] = [];
  const card = createAiNodeCard({
    id: 'ai1',
    text: overrides.text ?? '已保存',
    model: 'qwen3:8b',
    output: overrides.output,
    hasInput: overrides.hasInput,
    refCount: overrides.refCount,
    classNames,
    createElement: (tag) => {
      const element = fakeElement(tag);
      rootElements.push(element);
      return element as unknown as HTMLElement;
    },
    createSvgElement: (tag) => fakeElement(tag) as unknown as SVGElement,
    onCommit: overrides.onCommit ?? (() => true),
    onRun: overrides.onRun ?? (() => undefined),
    onCancel: overrides.onCancel ?? (() => undefined),
    onOpenModel: overrides.onOpenModel,
    onCycleOutput: overrides.onCycleOutput,
  });
  const root = card.root as unknown as FakeElement;
  const all = descendants(root);
  const textarea = all.find((element) => element.tag === 'textarea');
  const run = all.find((element) => element.tag === 'button' && element.className === 'run');
  assert.ok(textarea !== undefined && run !== undefined);
  return { card, root, all, textarea, run, rootElements };
}

void test('2026-11-24：单击右上角模型字段直接打开模型选择（无需双击节点）', () => {
  const calls: string[] = [];
  const { all } = fixture({ onOpenModel: (id) => { calls.push(id); } });
  const model = all.find((element) => element.className === 'model');
  assert.ok(model !== undefined);
  assert.equal(model.attributes['data-node-control'], 'true', '派发到 engine 前必须让出按压，否则 click 被拖拽手势吞掉');
  assert.equal(model.attributes.role, 'button');
  fire(model, 'click');
  fire(model, 'keydown', { key: 'Enter' });
  assert.deepEqual(calls, ['ai1', 'ai1'], '单击与回车都应打开模型选择');
});

void test('AI 卡片只保留执行钮与左中点向下的逆时针路径；旧的四个占位 chip 已移除', () => {
  const { all } = fixture();
  const chips = all.filter((element) => element.tag === 'button' && element.attributes.title?.includes('待上线'));
  assert.deepEqual(chips, [], '简化/分割/要点/总结 已由显式分块/汇总节点取代');
  const svg = all.find((element) => element.tag === 'svg');
  assert.ok(svg !== undefined);
  assert.equal(svg.attributes['aria-hidden'], 'true');
  const paths = svg.children;
  assert.equal(paths.length, 2);
  assert.match(paths[0]?.attributes.d ?? '', /^M1 95V177.*H13Q1 1 1 13V95Z$/);
  assert.equal(paths[0]?.attributes.pathLength, '100');
});

void test('2026-12-02：检索上下文徽章显示「基于 N 篇笔记」并可清除', () => {
  const { card, all } = fixture({ refCount: 3 });
  const badge = all.find((element) => element.className === 'ref-badge');
  assert.ok(badge !== undefined);
  assert.equal(badge.hidden, false);
  assert.equal(badge.textContent, '基于 3 篇笔记');

  card.setRefCount(undefined);
  assert.equal(badge.hidden, true);
  assert.equal(badge.textContent, '');
});

void test('input 只改草稿，blur 规范化换行并提交一次；外部更新刷新非聚焦值', () => {
  const commits: [string, string][] = [];
  const { card, textarea } = fixture({ onCommit: (id, text) => { commits.push([id, text]); return true; } });
  fire(textarea, 'focus');
  textarea.value = '第一行\r\n第二行';
  fire(textarea, 'input');
  assert.deepEqual(commits, []);
  card.setText('外部撤销值');
  assert.equal(textarea.value, '第一行\r\n第二行', '聚焦时不覆盖草稿');
  fire(textarea, 'blur');
  assert.deepEqual(commits, [['ai1', '第一行\n第二行']]);
  card.setText('外部撤销值');
  assert.equal(textarea.value, '外部撤销值');
});

void test('空输入：无提示词且无上游时运行钮禁用，输入后恢复', () => {
  const { textarea, run } = fixture({ text: '', hasInput: false });
  assert.equal(textarea.placeholder, '写一句要做的事，或接入文档');
  assert.equal(run.disabled, true);
  assert.equal(run.dataset.ready, 'false');
  textarea.value = '写一句要做的事';
  fire(textarea, 'input');
  assert.equal(run.disabled, false);
  assert.equal(run.dataset.ready, 'true');
});

void test('上游已有素材时，即使本地提示词为空也可运行', () => {
  const { run } = fixture({ text: '', hasInput: true });
  assert.equal(run.disabled, false);
  assert.equal(run.title, '运行');
});

void test('运行钮：空闲提交并执行，运行中再次点击取消', () => {
  const calls: string[] = [];
  const { card, textarea, run } = fixture({
    onCommit: (_id, text) => { calls.push(`commit:${text}`); return true; },
    onRun: (id) => { calls.push(`run:${id}`); },
    onCancel: () => { calls.push('cancel'); },
  });
  textarea.value = '最新提示词';
  fire(textarea, 'input');
  fire(run, 'click');
  assert.deepEqual(calls, ['commit:最新提示词', 'run:ai1']);
  card.setRunning(true);
  assert.equal(run.dataset.running, 'true');
  assert.equal(run.attributes['aria-label'], '停止 AI 运行');
  fire(run, 'click');
  assert.deepEqual(calls, ['commit:最新提示词', 'run:ai1', 'cancel'], '运行中点击只取消，不重复提交或执行');
  card.setRunning(false);
  assert.equal(run.dataset.running, 'false');
  assert.equal(run.attributes['aria-label'], '运行 AI 节点');
});

void test('Escape 恢复已保存值，Cmd/Ctrl+Enter 提交，IME 快捷键不抢先提交', () => {
  const commits: string[] = [];
  const { textarea } = fixture({ onCommit: (_id, text) => { commits.push(text); return true; } });
  textarea.value = '未完成草稿';
  fire(textarea, 'input');
  fire(textarea, 'keydown', { key: 'Escape' });
  assert.equal(textarea.value, '已保存');
  assert.deepEqual(commits, []);

  textarea.value = '快捷键提交';
  fire(textarea, 'input');
  fire(textarea, 'keydown', { key: 'Enter', ctrlKey: true });
  assert.deepEqual(commits, ['快捷键提交']);
  textarea.value = '输入法草稿';
  fire(textarea, 'input');
  fire(textarea, 'keydown', { key: 'Enter', metaKey: true, isComposing: true });
  assert.deepEqual(commits, ['快捷键提交']);
  fire(textarea, 'blur');
  assert.deepEqual(commits, ['快捷键提交', '输入法草稿']);
});

void test('只读提交失败时不执行 AI', () => {
  let runs = 0;
  const { textarea, run } = fixture({ onCommit: () => false, onRun: () => { runs += 1; } });
  textarea.value = '不能保存';
  fire(textarea, 'input');
  fire(run, 'click');
  assert.equal(runs, 0);
});

void test('输出 chip：单击/回车按 text→json→table→text 循环', () => {
  const calls: string[] = [];
  const { card, all } = fixture({
    output: 'text',
    onCycleOutput: (id, next) => calls.push(`${id}:${next}`),
  });
  const chip = all.find((element) => element.className === 'output');
  assert.ok(chip !== undefined);
  assert.equal(chip.attributes['data-node-control'], 'true');
  assert.equal(chip.attributes.role, 'button');
  assert.equal(chip.textContent, '文本');
  assert.equal(chip.dataset.output, 'text');

  fire(chip, 'click');
  card.setOutput('json');
  assert.equal(chip.textContent, 'JSON');
  fire(chip, 'click');
  card.setOutput('table');
  fire(chip, 'keydown', { key: 'Enter' });
  assert.deepEqual(calls, ['ai1:json', 'ai1:table', 'ai1:text']);
});

void test('输出 chip：运行中不响应且标记 disabled', () => {
  const calls: string[] = [];
  const { card, all } = fixture({
    output: 'json',
    onCycleOutput: (_id, next) => calls.push(next),
  });
  const chip = all.find((element) => element.className === 'output');
  assert.ok(chip !== undefined);

  card.setRunning(true);
  assert.equal(chip.attributes['aria-disabled'], 'true');
  assert.match(chip.title, /运行中不可切换/);
  fire(chip, 'click');
  fire(chip, 'keydown', { key: ' ' });
  assert.deepEqual(calls, []);

  card.setRunning(false);
  assert.equal(chip.attributes['aria-disabled'], 'false');
  fire(chip, 'click');
  assert.deepEqual(calls, ['table'], 'JSON 的下一个是表格');
});
