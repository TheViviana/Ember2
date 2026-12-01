/**
 * C2 节点 DOM 层单测：挂载点唯一（只挂 `world-layer.getWorldElement()`）、
 * left/top = absolute - origin、增量更新与 dispose。
 *
 * 用可注入的假元素避免引入 DOM 依赖；真实 DOM 的「viewport 内唯一挂载点」归 C2 浏览器测试。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { CanvasNodeView } from '../../../src/app/canvas/node-layout.ts';
import { createNodeLayer, type NodeLayerParent } from '../../../src/app/canvas/node-layer.ts';
import { readFileSync } from 'node:fs';
import { createViewportTransform } from '../../../src/app/canvas/viewport.ts';
import type { SplitPreview } from '../../../src/app/canvas/split-preview.ts';
import type { StepProgressView } from '../../../src/app/canvas/step-node-card.ts';
import type { RouteOutcomeUpdate } from '../../../src/app/canvas/canvas-transient-store.ts';
import { CanvasInteractionController } from '../../../src/app/canvas/document-controller.ts';
import { countMergeInputs } from '../../../src/app/canvas/split-node-execution.ts';
import { createSplitNodeRunner, type SplitRunDeps } from '../../../src/app/canvas/split-node-run.ts';
import { AI_CHAT_CONFIG_INITIAL } from '../../../src/features/ai/ai-chat-store.ts';
import type { CanvasDocument } from '../../../src/app/canvas/format.ts';

interface FakeElement {
  className: string;
  textContent: string;
  style: { left: string; top: string };
  dataset: Record<string, string>;
  attributes: Record<string, string>;
  parent: FakeElement | null;
  children: FakeElement[];
  removed: number;
  append(...children: FakeElement[]): void;
  remove(): void;
  setAttribute(name: string, value: string): void;
}

function fakeElement(): FakeElement {
  const element: FakeElement = {
    className: '',
    textContent: '',
    style: { left: '', top: '' },
    dataset: {},
    attributes: {},
    parent: null,
    children: [],
    removed: 0,
    append(...children: FakeElement[]): void {
      for (const child of children) {
        child.parent = element;
        element.children.push(child);
      }
    },
    remove(): void {
      element.removed += 1;
      if (element.parent === null) return;
      const index = element.parent.children.indexOf(element);
      if (index >= 0) element.parent.children.splice(index, 1);
      element.parent = null;
    },
    setAttribute(name: string, value: string): void {
      element.attributes[name] = value;
    },
  };
  return element;
}

/** 假世界层挂载点：只实现 append，与 NodeLayerParent 结构一致。 */
function fakeWorld(): { element: FakeElement; getWorldElement(): HTMLElement } {
  const element = fakeElement();
  return {
    element,
    getWorldElement(): HTMLElement {
      return element as unknown as HTMLElement;
    },
  };
}

function createLayer(
  world: { element: FakeElement; getWorldElement(): HTMLElement },
  extraOptions: {
    measureAutoHeight?: (id: string, h: number) => void;
    getOffsetHeightForTest?: (el: HTMLElement) => number;
    readMergeInputCount?: (id: string) => number;
    readMergeOutputIsDocument?: (id: string) => boolean;
    readSplitPreview?: (id: string) => SplitPreview | null;
    readStepProgress?: (id: string) => StepProgressView | null;
    readStepFailed?: (id: string) => boolean;
    readRunOutcome?: (id: string) => RouteOutcomeUpdate | null;
    glowClassName?: string;
  } = {},
) {
  const parent = world.getWorldElement() as unknown as NodeLayerParent;
  return createNodeLayer(parent, {
    className: 'node-layer',
    nodeClassName: 'node',
    createElement: () => fakeElement() as unknown as HTMLElement,
    // CR-20261121-59：文本/提示词/AI 卡片走 createChild 部件——注入假元素避免依赖 DOM。
    createChildElement: () => fakeElement() as unknown as HTMLElement,
    ...extraOptions,
  });
}

const nodes: readonly CanvasNodeView[] = [
  { type: 'text', id: 'a', label: '草稿', x: 2412, y: -470.5 },
  { type: 'text', id: 'b', label: 'b', x: 2400, y: -480 },
];

void test('只向 world-layer.getWorldElement() 返回的容器挂一次', () => {
  const world = fakeWorld();
  const layer = createLayer(world);

  assert.equal(world.element.children.length, 1);
  assert.equal(world.element.children[0], layer.element as unknown as FakeElement);
  assert.equal(layer.element.className, 'node-layer');
});

void test('节点 left/top = absolute - origin', () => {
  const world = fakeWorld();
  const layer = createLayer(world);
  layer.setNodes(nodes, createViewportTransform(0, 0, 1, 2400, -480));

  const children = world.element.children[0]?.children ?? [];
  assert.equal(children.length, 2);
  // 2026-11-25：文本节点新增底部固定信息，dataset.simple 标记卡片形态（外层 CSS 依赖）。
  assert.deepEqual(children[0]?.dataset, { nodeId: 'a', simple: 'text' });
  // CR-20261121-59：文本节点=卡片结构（标题「文本」+ 内容），label 在内容子元素上。
  assert.equal(children[0]?.children[0]?.textContent, '文本');
  assert.equal(children[0]?.children[1]?.textContent, '草稿');
  assert.deepEqual(
    { left: children[0]?.style.left, top: children[0]?.style.top },
    { left: '12px', top: '9.5px' },
  );
  assert.deepEqual(
    { left: children[1]?.style.left, top: children[1]?.style.top },
    { left: '0px', top: '0px' },
  );
});

void test('重复 setNodes 复用元素；移除的节点从 DOM 消失', () => {
  const world = fakeWorld();
  const layer = createLayer(world);
  const transform = createViewportTransform(0, 0, 1, 2400, -480);

  layer.setNodes(nodes, transform);
  const container = world.element.children[0];
  const first = container?.children[0];
  layer.setNodes(nodes.slice(0, 1), createViewportTransform(0, 0, 1, 2412, -470));

  assert.equal(container?.children.length, 1);
  assert.equal(container?.children[0], first, '复用同一元素，不重建');
  assert.equal(first?.style.left, '0px');
  assert.equal(first?.style.top, '-0.5px');
});

void test('L1 同 ID 节点标签更新时复用元素并刷新文本', () => {
  const world = fakeWorld();
  const layer = createLayer(world);
  const transform = createViewportTransform();

  layer.setNodes([{ type: 'text', id: 'a', label: '旧标签', x: 0, y: 0 }], transform);
  const first = world.element.children[0]?.children[0];
  layer.setNodes([{ type: 'text', id: 'a', label: '新标签', x: 0, y: 0 }], transform);

  assert.equal(world.element.children[0]?.children[0], first, '复用同一元素，不重建');
  assert.equal(first?.children[1]?.textContent, '新标签');
});

void test('L2 标签未变的复用轮次保持元素引用与文本', () => {
  const world = fakeWorld();
  const layer = createLayer(world);
  const transform = createViewportTransform();

  layer.setNodes([{ type: 'text', id: 'a', label: '稳定标签', x: 0, y: 0 }], transform);
  const first = world.element.children[0]?.children[0];
  layer.setNodes([{ type: 'text', id: 'a', label: '稳定标签', x: 0, y: 0 }], transform);

  assert.equal(world.element.children[0]?.children[0], first);
  assert.equal(first?.children[1]?.textContent, '稳定标签');
});

void test('L3 标签变更同轮仍更新坐标并保留选中态', () => {
  const world = fakeWorld();
  const layer = createLayer(world);
  layer.setNodes([{ type: 'text', id: 'a', label: '旧标签', x: 0, y: 0 }], createViewportTransform());
  layer.setSelectedNodes(new Set(['a']));
  const first = world.element.children[0]?.children[0];

  layer.setNodes(
    [{ type: 'text', id: 'a', label: '新标签', x: 10, y: 20 }],
    createViewportTransform(0, 0, 1, 0, 0),
  );

  assert.equal(first?.children[1]?.textContent, '新标签');
  assert.deepEqual(first?.style, { left: '10px', top: '20px' });
  assert.equal(first?.className, 'node selected');
  assert.equal(first?.dataset.selected, 'true');
});

void test('C4 多选只切换 selected 类与标记，复用节点元素且不写盒尺寸', () => {
  const world = fakeWorld();
  const layer = createLayer(world);
  layer.setNodes(nodes, createViewportTransform());
  const first = world.element.children[0]?.children[0];

  layer.setSelectedNodes(new Set(['a', 'b']));
  assert.equal(first?.className, 'node selected');
  assert.equal(first?.dataset.selected, 'true');
  assert.deepEqual(first?.style, { left: '2412px', top: '-470.5px' });
  layer.setSelectedNodes(new Set());
  assert.equal(first?.className, 'node');
  assert.equal(first?.dataset.selected, undefined);
});

void test('AI 运行与完成状态写根节点 dataset，可随时清除', () => {
  const world = fakeWorld();
  const layer = createLayer(world);
  layer.setNodes(
    [{ type: 'ai', id: 'ai', kind: 'ai', label: 'qwen3:8b', x: 0, y: 0 }],
    createViewportTransform(),
  );
  const item = world.element.children[0]?.children[0];

  layer.setAiRunning('ai');
  assert.equal(item?.dataset.aiRunning, 'true');
  layer.setAiFlash({ id: 'ai', kind: 'ok' });
  assert.equal(item?.dataset.aiFlash, 'ok');
  layer.setAiRunning(null);
  layer.setAiFlash(null);
  assert.equal(item?.dataset.aiRunning, undefined);
  assert.equal(item?.dataset.aiFlash, undefined);

  layer.setAiFlash({ id: 'ai', kind: 'error' });
  assert.equal(item?.dataset.aiFlash, 'error');
});

void test('编辑态只切换 data-editing，切换与清除后保留 selected/AI 状态', () => {
  const world = fakeWorld();
  const layer = createLayer(world);
  layer.setNodes(
    [
      { type: 'ai', id: 'a', kind: 'ai', label: '模型 A', x: 0, y: 0 },
      { type: 'prompt', id: 'b', kind: 'prompt', label: '提示词', x: 200, y: 0 },
    ],
    createViewportTransform(),
  );
  const first = world.element.children[0]?.children[0];
  const second = world.element.children[0]?.children[1];
  layer.setSelectedNodes(new Set(['a']));
  layer.setAiRunning('a');
  layer.setAiFlash({ id: 'a', kind: 'ok' });

  layer.setEditingNode('a');
  assert.equal(first?.dataset.editing, 'true');
  assert.equal(first?.dataset.selected, 'true');
  assert.equal(first?.dataset.aiRunning, 'true');
  assert.equal(first?.dataset.aiFlash, 'ok');
  assert.equal(second?.dataset.editing, undefined);

  layer.setEditingNode('b');
  assert.equal(first?.dataset.editing, undefined);
  assert.equal(first?.dataset.selected, 'true');
  assert.equal(first?.dataset.aiRunning, 'true');
  assert.equal(second?.dataset.editing, 'true');

  layer.setEditingNode(null);
  assert.equal(second?.dataset.editing, undefined);
  assert.equal(first?.dataset.selected, 'true');
  assert.equal(first?.dataset.aiFlash, 'ok');
});

void test('编辑节点时隐藏选中环境光斑（原位编辑无框）', () => {
  const world = fakeWorld();
  const layer = createLayer(world, { glowClassName: 'ambient-glow' });
  const glow = world.element.children[0]?.children[0] as unknown as {
    className: string;
    style: { opacity?: string };
  };
  assert.equal(glow.className, 'ambient-glow', '环境光层应是节点层第一个子元素');

  layer.setNodes(nodes, createViewportTransform());
  layer.setSelectedNodes(new Set(['a']));
  assert.equal(glow.style.opacity, '1', '单选时应显示环境光');

  layer.setEditingNode('a');
  assert.equal(glow.style.opacity, '0', '原位编辑必须隐藏橙色光斑');

  layer.setEditingNode(null);
  assert.equal(glow.style.opacity, '1', '退出编辑后恢复环境光');
});

void test('dispose 只摘除自身容器，不触碰挂载点本身', () => {
  const world = fakeWorld();
  const layer = createLayer(world);

  layer.dispose();
  layer.dispose();

  assert.equal((layer.element as unknown as FakeElement).removed, 2);
  assert.equal(world.element.children.length, 0, '挂载点仍在，只摘掉节点层');
  assert.equal(world.element.removed, 0);
});

// ---------------------------------------------------------------- CR-20261119-09：ghost 修复的 node-layer 层验收

void test('setNodes([]) 清空全部节点元素（CR-09 A1）', () => {
  const world = fakeWorld();
  const layer = createLayer(world);
  const transform = createViewportTransform();

  // 先塞 3 个节点
  layer.setNodes(
    [
      { type: 'text', id: 'a', label: 'A', x: 0, y: 0 },
      { type: 'text', id: 'b', label: 'B', x: 100, y: 0 },
      { type: 'text', id: 'c', label: 'C', x: 200, y: 0 },
    ],
    transform,
  );
  const container = world.element.children[0] as unknown as FakeElement;
  assert.equal(container.children.length, 3, '初始 3 个子元素');

  // 清空 → 移除循环必须把 3 个都清掉
  layer.setNodes([], transform);
  assert.equal(container.children.length, 0, 'setNodes([]) 后父容器 children=0');
});

void test('setNodes([]) 后级联清理（CR-09 A2）', () => {
  const world = fakeWorld();
  const layer = createLayer(world);
  const transform = createViewportTransform();

  // 创建节点并标记选中（选中态会在 setSelectedNodes 内产生可观测的 side effect：className + dataset）
  layer.setNodes(
    [
      { type: 'text', id: 'a', label: 'A', x: 0, y: 0 },
      { type: 'text', id: 'b', label: 'B', x: 100, y: 0 },
    ],
    transform,
  );
  layer.setSelectedNodes(new Set(['a']));
  const container = world.element.children[0] as unknown as FakeElement;
  assert.equal(container.children.length, 2);
  const firstChild = container.children[0]!;
  assert.equal(firstChild.className, 'node selected');
  assert.equal(firstChild.dataset.selected, 'true');

  // 全清
  layer.setNodes([], transform);
  assert.equal(container.children.length, 0, 'setNodes([]) 后所有节点元素连同选中态都被清掉');
  assert.equal(firstChild.parent, null, '被移除的节点元素 parent 已断链');
});

// ---- CR-20261119-12：measure(ids) 精确测量 ----
// 注意：不能用 docPath 节点——createDocParts 依赖真实 document.createElement，
// FakeElement 环境没有；这里测 measure(ids) 的行为本身，不涉及文档渲染

void test('A4 measure(ids) 只测指定 ids；未指定 / 无 item / h<=0 不回调', () => {
  const called: Array<{ id: string; h: number }> = [];
  const getH = (el: HTMLElement): number => {
    const fake = el as unknown as FakeElement;
    const id = fake.dataset.nodeId ?? '';
    if (id === 'a') return 120;
    if (id === 'b') return 80;
    if (id === 'c') return 40;
    return 50;
  };
  const world = fakeWorld();
  const layer = createLayer(world, {
    measureAutoHeight: (id, h) => called.push({ id, h }),
    getOffsetHeightForTest: getH,
  });

  const transform = createViewportTransform(0, 0, 1, 1000, 1000);
  const views: readonly CanvasNodeView[] = [
    { type: 'text', id: 'a', label: 'A', x: 0, y: 0 },
    { type: 'text', id: 'b', label: 'B', x: 100, y: 0 },
    { type: 'text', id: 'c', label: 'C', x: 200, y: 0 },
  ];
  layer.setNodes(views, transform);

  // 1. 空 ids → 零回调
  layer.measure(new Set());
  assert.equal(called.length, 0);

  // 2. 只指定 a → 只回调 a
  layer.measure(new Set(['a']));
  assert.deepEqual(called, [{ id: 'a', h: 120 }]);
  called.length = 0;

  // 3. 指定 a + b + c → 都回调
  layer.measure(new Set(['a', 'b', 'c']));
  assert.deepEqual(called.sort((x, y) => x.id.localeCompare(y.id)), [
    { id: 'a', h: 120 },
    { id: 'b', h: 80 },
    { id: 'c', h: 40 },
  ]);
  called.length = 0;

  // 4. 指定不存在的 id → 零回调
  layer.measure(new Set(['nonexistent']));
  assert.equal(called.length, 0);
});

void test('A4b measure 里 callback 未注入时零行为、h<=0 零回调', () => {
  const world = fakeWorld();
  // 不传 measureAutoHeight —— measure 内部 guard，直接 return 零报错
  const layer = createLayer(world, { getOffsetHeightForTest: () => 0 });
  const transform = createViewportTransform(0, 0, 1, 1000, 1000);
  layer.setNodes([{ type: 'text', id: 'a', label: 'A', x: 0, y: 0 }], transform);
  layer.measure(new Set(['a']));  // 无 callback → 零报错、零行为
});


void test('CR-20261121-59：提示词卡片结构 = 标题/内容/开始钮，开始钮带控件标记', () => {
  const world = fakeWorld();
  const layer = createLayer(world);
  layer.setNodes(
    [
      {
        type: 'prompt',
        id: 'p',
        label: '提示词',
        x: 0,
        y: 0,
        kind: 'prompt',
        promptText: '比对两篇文章的差异',
      },
    ],
    createViewportTransform(),
  );
  const item = world.element.children[0]?.children[0];
  const title = item?.children[0];
  const content = item?.children[1];
  const run = item?.children[2];
  assert.equal(title?.textContent, '提示词');
  assert.equal(content?.textContent, '比对两篇文章的差异');
  assert.equal(content?.dataset.simpleKind, 'prompt');
  assert.equal(run?.attributes['data-node-control'], 'true', 'engine.onPointerDown 靠此标记放行按压');
  assert.equal(run?.className, 'node-run-btn');
  assert.equal(run?.textContent, '\u25B6\uFE0E');
});

void test('2026-11-28：AI 卡片 = 模型头 + 运行圆钮 + 内联提示词', () => {
  const world = fakeWorld();
  const layer = createLayer(world);
  layer.setNodes(
    [
      {
        type: 'ai',
        id: 's',
        label: 'AI',
        x: 0,
        y: 0,
        kind: 'ai',
        aiModel: 'gpt-5',
        promptText: '总结输入文章',
      },
    ],
    createViewportTransform(),
  );
  const item = world.element.children[0]?.children[0];
  const card = item?.children[0];
  const header = card?.children[0];
  assert.equal(header?.children[0]?.textContent, 'AI 步骤');
  assert.deepEqual(header?.children[1]?.dataset, { aiOutput: 'true', output: 'text' });
  assert.equal(header?.children[1]?.textContent, '文本');
  assert.deepEqual(header?.children[2]?.dataset, { aiModel: 'true' });
  assert.equal(header?.children[2]?.textContent, 'gpt-5');
  const run = header?.children[3];
  assert.equal(run?.className, 'ai-run');
  assert.equal(run?.attributes['data-node-control'], 'true');
  assert.equal(run?.attributes['aria-label'], '运行 AI 节点');

  const prompt = card?.children[1];
  assert.equal(prompt?.attributes['aria-label'], 'AI 节点指令');
  assert.equal(prompt?.attributes['data-node-control'], 'true');
  const footer = card?.children[2];
  assert.equal(footer?.children.length, 1, '底部状态区只保留隐藏的检索徽章');
  assert.equal(footer?.children[0]?.textContent, '');
});

void test('AI 卡片：aiOutput 投影到输出 chip，缺省为文本', () => {
  const world = fakeWorld();
  const layer = createLayer(world);
  layer.setNodes(
    [
      { type: 'ai', id: 'a', kind: 'ai', label: 'AI', x: 0, y: 0, aiOutput: 'table' },
      { type: 'ai', id: 'b', kind: 'ai', label: 'AI', x: 200, y: 0 },
    ],
    createViewportTransform(),
  );
  const firstHeader = world.element.children[0]?.children[0]?.children[0]?.children[0];
  const secondHeader = world.element.children[0]?.children[1]?.children[0]?.children[0];
  assert.equal(firstHeader?.children[1]?.textContent, '表格');
  assert.equal(firstHeader?.children[1]?.dataset.output, 'table');
  assert.equal(secondHeader?.children[1]?.textContent, '文本');
  assert.equal(secondHeader?.children[1]?.dataset.output, 'text');
});

void test('路由卡片：标题、模式、规则条数、上游段数占位与命中状态行', () => {
  const world = fakeWorld();
  const layer = createLayer(world, {
    readRunOutcome: (id) =>
      id === 'r'
        ? {
            nodeId: 'r',
            outcome: { kind: 'matched', inputCount: 3, hitCount: 2, targetNodeId: 't' },
            targetLabel: '筛选结果',
          }
        : null,
  });
  layer.setNodes(
    [
      {
        type: 'route',
        id: 'r',
        label: '路由',
        x: 0,
        y: 0,
        kind: 'route',
        promptText: '成本,预算',
        routeMatch: 'keyword',
        routeDedupe: true,
      },
      {
        type: 'route',
        id: 'a',
        label: '路由',
        x: 200,
        y: 0,
        kind: 'route',
        promptText: '判断相关性',
        routeMatch: 'ai',
        aiModel: 'gpt-5',
      },
    ],
    createViewportTransform(),
  );
  const keywordCard = world.element.children[0]?.children[0]?.children[0];
  const keywordHeader = keywordCard?.children[0];
  assert.equal(keywordHeader?.children[0]?.textContent, '路由');
  assert.equal(keywordHeader?.children[1]?.textContent, '关键词');
  assert.equal(keywordHeader?.children[2]?.textContent, '未选择模型');
  assert.equal(keywordHeader?.children[3]?.attributes['aria-label'], '运行路由');
  assert.equal(keywordCard?.children[1]?.children[1]?.textContent, '上游 — 段 · 规则 2 条 · 去重');
  assert.equal(
    keywordCard?.children[2]?.children[0]?.textContent,
    '上游 3 段 · 命中 2/3 · 已写入「筛选结果」',
  );

  const aiCard = world.element.children[0]?.children[1]?.children[0];
  const aiHeader = aiCard?.children[0];
  assert.equal(aiHeader?.children[1]?.textContent, 'AI 判定');
  assert.equal(aiHeader?.children[2]?.textContent, 'gpt-5');
  assert.equal(aiCard?.children[1]?.children[1]?.textContent, '上游 — 段 · AI 判定');
});

void test('汇总卡片：输出到 document 时显示撤销提示，非 document 时隐藏', () => {
  const world = fakeWorld();
  let outputsToDocument = true;
  const layer = createLayer(world, {
    readMergeOutputIsDocument: () => outputsToDocument,
  });
  layer.setNodes(
    [{ type: 'merge', kind: 'merge', id: 'm1', label: '汇总', x: 0, y: 0 }],
    createViewportTransform(),
  );
  const item = world.element.children[0]?.children[0];
  const card = item?.children[0];
  const body = card?.children[1];
  const hint = body?.children[1];
  assert.equal(hint?.dataset.mergeHint, 'true');
  assert.equal(hint?.textContent, '文档写入不进入画布撤销');

  outputsToDocument = false;
  layer.setNodes(
    [{ type: 'merge', kind: 'merge', id: 'm1', label: '汇总', x: 0, y: 0 }],
    createViewportTransform(),
  );
  assert.equal(hint?.textContent, '', '输出非 document 时不显示提示');
});

void test('分块子块：编辑/重试按钮随所属分块运行锁定，结束后恢复', () => {
  const world = fakeWorld();
  const layer = createLayer(world);
  layer.setNodes(
    [
      {
        type: 'text',
        id: 'b1',
        label: '块内容',
        x: 0,
        y: 0,
        chunkIndex: 0,
        sourceNodeId: 's1',
      },
    ],
    createViewportTransform(),
  );
  const item = world.element.children[0]?.children[0];
  assert.equal(item?.children[0]?.textContent, '块 1', '块序号升到卡片标题，避免只在页脚小字里');
  const footer = item?.children[2];
  assert.equal(footer?.children[0]?.textContent, '3 字', '页脚只保留字数，序号已在标题');
  const edit = footer?.children[1];
  const retry = footer?.children[2];
  assert.equal(edit?.textContent, '编辑块内容');
  assert.equal(retry?.textContent, '重试提炼');

  layer.setAiRunning('s1');
  assert.equal(edit?.dataset.locked, 'true', '分块运行期整批块只读');
  assert.equal(retry?.dataset.locked, 'true');
  layer.setAiRunning(null);
  assert.equal(edit?.dataset.locked, 'false', '运行结束后恢复可编辑');
});

void test('CR-20261121-59：.nodeRunBtn 必须显式放开 pointer-events + engine 注入哈希类（回归钉）', () => {
  const css = readFileSync(
    new URL('../../../src/app/canvas/canvas.module.css', import.meta.url),
    'utf8',
  );
  const rule = /\.nodeRunBtn\s*\{[\s\S]*?\}/.exec(css)?.[0] ?? '';
  assert.match(rule, /pointer-events:\s*auto/, 'nodeLayer 为 none，交互子元素必须显式放开');

  const engine = readFileSync(
    new URL('../../../src/app/canvas/node-class-names.ts', import.meta.url),
    'utf8',
  );
  assert.match(engine, /run:\s*classOf\('nodeRunBtn'\)/, '类名映射必须注入哈希后的开始钮类');
});

function collectText(element: FakeElement | undefined): string {
  if (element === undefined) return '';
  return `${element.textContent}${element.children.map((child) => collectText(child)).join('')}`;
}

void test('M4：split 卡片块数预览三态与隐藏', () => {
  const world = fakeWorld();
  let preview: SplitPreview | null = { kind: 'count', count: 3 };
  const layer = createLayer(world, { readSplitPreview: () => preview });
  const split = { type: 'split' as const, kind: 'split' as const, id: 's1', label: '分块', x: 0, y: 0 };

  layer.setNodes([split], createViewportTransform());
  assert.match(collectText(world.element), /预计 3 块/);

  preview = { kind: 'pending' };
  layer.setNodes([split], createViewportTransform());
  assert.match(collectText(world.element), /块数待计算/);

  preview = { kind: 'too-long' };
  layer.setNodes([split], createViewportTransform());
  assert.match(collectText(world.element), /素材过长/);

  preview = null;
  layer.setNodes([split], createViewportTransform());
  assert.doesNotMatch(collectText(world.element), /预计|待计算|素材过长/);
});

void test('S1：merge 卡片上游段数复用去重后的输入计数', () => {
  const world = fakeWorld();
  const nodes = [
    { id: 'm1', type: 'merge' },
    { id: 'b1', type: 'text', label: 'A' },
    { id: 'b2', type: 'text', label: 'B' },
    { id: 'd1', type: 'document', docPath: 'a.md', label: 'A' },
  ];
  const edges = [
    { from: { nodeId: 'b1' }, to: { nodeId: 'm1' } },
    { from: { nodeId: 'b2' }, to: { nodeId: 'm1' } },
    { from: { nodeId: 'b1' }, to: { nodeId: 'm1' } },
    { from: { nodeId: 'd1' }, to: { nodeId: 'm1' } },
  ];
  const layer = createLayer(world, {
    readMergeInputCount: (id) => countMergeInputs(nodes, edges, id),
  });
  layer.setNodes([{ type: 'merge', kind: 'merge', id: 'm1', label: '汇总', x: 0, y: 0 }], createViewportTransform());

  assert.match(collectText(world.element), /上游 2 段/, '去重后 2 个 text 上游');
  assert.match(collectText(world.element), /上游 2 段 · 按连线顺序 1…2/, '段数与序号区间一致');
  assert.doesNotMatch(collectText(world.element), /上游 3 段|上游 4 段/);
});

void test('M2：split 运行态在 footer 显示 k/N，body 始终保留块数预览', () => {
  const world = fakeWorld();
  let progress: StepProgressView | null = null;
  const layer = createLayer(world, {
    readSplitPreview: () => ({ kind: 'count', count: 13 }),
    readStepProgress: () => progress,
  });
  const split = { type: 'split' as const, kind: 'split' as const, id: 's1', label: '分块', x: 0, y: 0 };
  const run = (): FakeElement | undefined =>
    world.element.children[0]?.children[0]?.children[0]?.children[0]?.children[2];

  layer.setNodes([split], createViewportTransform());
  assert.match(collectText(world.element), /预计 13 块/);
  assert.doesNotMatch(collectText(world.element), /\d+\/\d+/, '非运行态 footer 状态为空');
  assert.equal(run()?.dataset.running, 'false');
  assert.equal(run()?.attributes['aria-label'], '运行分块');

  progress = { done: 3, total: 13 };
  layer.setAiRunning('s1');
  layer.setNodes([split], createViewportTransform());
  const runningText = collectText(world.element);
  assert.match(runningText, /3\/13/);
  assert.match(runningText, /预计 13 块/, '运行中 body 仍保留块数预览');
  assert.equal(run()?.dataset.running, 'true', '运行中圆钮切换停止图标');
  assert.equal(run()?.attributes['aria-label'], '停止分块');

  progress = { done: 7, total: 13 };
  layer.setNodes([split], createViewportTransform());
  assert.match(collectText(world.element), /7\/13/);

  progress = null;
  layer.setAiRunning(null);
  layer.setNodes([split], createViewportTransform());
  const idleText = collectText(world.element);
  // 运行结束/失败/取消在 hook 侧统一落入 progress=null + 非运行态。
  assert.match(idleText, /预计 13 块/);
  assert.doesNotMatch(idleText, /3\/13|7\/13/);
  assert.equal(run()?.dataset.running, 'false');
});

void test('A1：运行中取消 → 运行态清除、旧块可编辑、无新块、历史不增', async () => {
  const before: CanvasDocument = {
    schemaVersion: 4,
    nodes: [
      { id: 'd1', type: 'document', docPath: 'a.md', label: 'A', x: 0, y: 0 },
      { id: 's1', type: 'split', mode: 'refine', x: 200, y: 0 },
      { id: 'c1', type: 'text', label: '旧块', chunkIndex: 0, sourceNodeId: 's1', x: 400, y: 0 },
    ],
    edges: [
      { id: 'e1', from: { nodeId: 'd1' }, to: { nodeId: 's1' } },
      { id: 'e2', from: { nodeId: 's1' }, to: { nodeId: 'c1' } },
    ],
  };
  const instance = new CanvasInteractionController({
    canvasId: 'cancel',
    document: before,
    store: {
      save: () => Promise.resolve({}),
      open: () => Promise.resolve({ exists: true, text: null, sha256: 'sha', modifiedMs: null }),
    },
    applyPositions: () => undefined,
    onConflict: () => undefined,
    onCommandError: () => undefined,
    schedule: () => 1,
    cancelSchedule: () => undefined,
  });
  let finish: () => void = () => undefined;
  let executeCalls = 0;
  const runner = createSplitNodeRunner({
    getDocument: () => instance.getDocument(),
    liveText: () => null,
    readSnapshot: () => Promise.resolve({ text: 'x'.repeat(20), sha256: 's' }),
    aiConfig: { ...AI_CHAT_CONFIG_INITIAL, model: 'test-model' },
    stream: () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
    cancel: () => undefined,
    notice: () => undefined,
    executeCommands: (commands) => {
      executeCalls += 1;
      return instance.execute(commands);
    },
    createNodeId: () => 'new1',
    createEdgeId: () => 'newEdge1',
    occupiedRects: () => [],
    progress: () => undefined,
    flash: () => undefined,
  } satisfies SplitRunDeps);

  const world = fakeWorld();
  const layer = createLayer(world);
  layer.setNodes(
    [
      {
        type: 'text',
        id: 'c1',
        label: '旧块',
        x: 0,
        y: 0,
        chunkIndex: 0,
        sourceNodeId: 's1',
      },
    ],
    createViewportTransform(),
  );
  const item = world.element.children[0]?.children[0];
  const footer = item?.children[2];
  const edit = footer?.children[1];

  const started = runner.start('s1', { replace: true });
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  layer.setAiRunning('s1');
  assert.equal(edit?.dataset.locked, 'true', '运行中旧块只读');

  runner.cancel();
  finish();
  await started;

  layer.setAiRunning(null);
  assert.equal(edit?.dataset.locked, 'false', '取消后旧块恢复可编辑');
  const after = instance.getDocument();
  assert.equal(executeCalls, 0, '取消零命令');
  assert.equal(after.nodes.some((node) => (node as { id: string }).id === 'c1'), true);
  assert.equal(after.nodes.length, before.nodes.length, '无新块残留');
  assert.equal(after.edges.length, before.edges.length, '无新连线残留');
  assert.equal(instance.getHistory().past.length, 0, '历史不增');
});

void test('B1：失败块标记持续到重试，不随 setNodes 消失', () => {
  const world = fakeWorld();
  let failed = true;
  const layer = createLayer(world, { readStepFailed: () => failed });
  const block = {
    type: 'text' as const,
    id: 'b1',
    label: '失败块',
    x: 0,
    y: 0,
    chunkIndex: 0,
    sourceNodeId: 's1',
  };
  layer.setNodes([block], createViewportTransform());
  const item = world.element.children[0]?.children[0];
  assert.equal(item?.dataset.stepFailed, 'true');

  layer.setNodes([block], createViewportTransform());
  assert.equal(item?.dataset.stepFailed, 'true', '重绘后标记仍在');

  failed = false;
  layer.setNodes([block], createViewportTransform());
  assert.equal(item?.dataset.stepFailed, undefined, '重试后清除标记');
});
