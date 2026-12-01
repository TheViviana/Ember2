/**
 * CR-20261122-62：AI 节点执行纯逻辑——文档有向收集与消息构造。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AI_RUN_MAX_CHARS,
  buildAiRunMessages,
  collectAiNeighbors,
  countAiInputs,
  findPromptAiNode,
} from '../../../src/app/canvas/ai-node-execution.ts';

const nodes: readonly unknown[] = [
  { id: 'doc1', type: 'document', docPath: '/docs/a.md', label: '甲文' },
  { id: 'doc2', type: 'document', docPath: '/docs/b.md', label: '乙文' },
  { id: 'prompt1', type: 'prompt', text: '检测关联性' },
  { id: 'promptEmpty', type: 'prompt', text: '   ' },
  { id: 'out1', type: 'text', label: '输出一' },
  { id: 'out2', type: 'text', label: '输出二' },
  { id: 'ai', type: 'ai', model: 'qwen3:8b', text: '先比较主题，再深化分析' },
];

function edge(id: string, from: string, to: string): unknown {
  return { id, from: { nodeId: from }, to: { nodeId: to } };
}

void test('findPromptAiNode：无连接或只连接非 AI 节点时返回 null', () => {
  assert.equal(findPromptAiNode(nodes, [], 'prompt1'), null);
  assert.equal(
    findPromptAiNode(nodes, [edge('e1', 'prompt1', 'out1')], 'prompt1'),
    null,
  );
});

void test('findPromptAiNode：多连接按边顺序取首个 AI，方向无关', () => {
  const withSecondAi = [...nodes, { id: 'ai2', type: 'ai' }];
  const edges = [
    edge('e1', 'prompt1', 'out1'),
    edge('e2', 'ai2', 'prompt1'),
    edge('e3', 'prompt1', 'ai'),
  ];
  assert.equal(findPromptAiNode(withSecondAi, edges, 'prompt1'), 'ai2');
});

void test('findPromptAiNode：自环不算 AI 连接，也不阻断后续有效边', () => {
  const selfLoop = edge('loop', 'prompt1', 'prompt1');
  assert.equal(findPromptAiNode(nodes, [selfLoop], 'prompt1'), null);
  assert.equal(
    findPromptAiNode(nodes, [selfLoop, edge('e1', 'prompt1', 'ai')], 'prompt1'),
    'ai',
  );
});

void test('文档按方向区分素材与出边；提示词保持方向无关', () => {
  const edges: readonly unknown[] = [
    edge('e1', 'doc1', 'ai'),
    edge('e2', 'ai', 'doc2'),
    edge('e3', 'prompt1', 'ai'),
    edge('e4', 'promptEmpty', 'ai'),
    edge('e5', 'ai', 'out2'),
    edge('e6', 'out1', 'ai'),
    edge('e7', 'ai', 'doc1'),
  ];
  const collected = collectAiNeighbors(nodes, edges, 'ai');
  assert.deepEqual(collected.docs.map((doc) => doc.docPath), ['/docs/a.md']);
  assert.deepEqual(collected.docs.map((doc) => doc.label), ['甲文']);
  assert.deepEqual(
    collected.prompts,
    ['先比较主题，再深化分析', '检测关联性'],
    'AI 自身提示词优先，其后按原连线顺序追加旧提示词并跳过空文本',
  );
  assert.equal(collected.model, 'qwen3:8b');
});

void test('重复素材文档去重；AI → 文档的出边不参与收集', () => {
  const edges: readonly unknown[] = [
    edge('e1', 'doc1', 'ai'),
    edge('e2', 'ai', 'doc1'),
    edge('e3', 'ai', 'out1'),
  ];
  const collected = collectAiNeighbors(nodes, edges, 'ai');
  assert.equal(collected.docs.length, 1);
  assert.equal(collected.model, 'qwen3:8b');

  const bare = collectAiNeighbors([{ id: 'ai2', type: 'ai' }], [], 'ai2');
  assert.deepEqual(bare, {
    docs: [],
    prompts: [],
    texts: [],
    model: null,
    output: 'text',
    refContext: null,
  });
});

void test('文本节点只认「文本 → AI」入边：出边文本与空文本都不算输入', () => {
  const edges: readonly unknown[] = [
    edge('e1', 'out1', 'ai'),
    edge('e2', 'ai', 'out2'),
    edge('e3', 'out1', 'ai'),
  ];
  const collected = collectAiNeighbors(nodes, edges, 'ai');
  assert.deepEqual(collected.texts, [{ nodeId: 'out1', content: '输出一' }], '同一节点按入边去重');

  const emptyText = collectAiNeighbors(
    [{ id: 'ai4', type: 'ai' }, { id: 'blank', type: 'text', label: '   ' }],
    [edge('e5', 'blank', 'ai4')],
    'ai4',
  );
  assert.deepEqual(emptyText.texts, []);
});

void test('countAiInputs：文本入边计入，AI 出边文本不计入', () => {
  assert.equal(
    countAiInputs(nodes, [edge('e1', 'out1', 'ai')], 'ai'),
    2,
    'AI 自身提示词 1 + 文本入边 1',
  );
  assert.equal(countAiInputs(nodes, [edge('e2', 'ai', 'out2')], 'ai'), 1);
});

void test('countAiInputs：自身提示词、素材文档与提示词邻居分别计入', () => {
  assert.equal(countAiInputs([{ id: 'ai2', type: 'ai', text: '写一首短诗' }], [], 'ai2'), 1);
  assert.equal(countAiInputs([{ id: 'ai2', type: 'ai', text: '   ' }], [], 'ai2'), 0);
  assert.equal(
    countAiInputs(
      nodes,
      [edge('e1', 'doc1', 'ai'), edge('e3', 'prompt1', 'ai'), edge('e4', 'promptEmpty', 'ai')],
      'ai',
    ),
    3,
    '自身提示词 1 + 文档 1 + 非空提示词邻居 1；空提示词不计',
  );
});

void test('countAiInputs：AI 出边不构成输入，空节点为 0', () => {
  const bare = [{ id: 'ai3', type: 'ai', text: '' }];
  assert.equal(
    countAiInputs(
      bare,
      [
        { id: 'e1', from: { nodeId: 'ai3' }, to: { nodeId: 'doc1' } },
        { id: 'e2', from: { nodeId: 'ai3' }, to: { nodeId: 'out1' } },
      ],
      'ai3',
    ),
    0,
  );
  assert.equal(countAiInputs(bare, [], 'ai3'), 0);
});

void test('buildAiRunMessages：提示词=system、文章分节=user', () => {
  const built = buildAiRunMessages({
    docs: [
      { title: '甲文', content: '内容甲' },
      { title: '乙文', content: '内容乙' },
    ],
    prompts: ['检测两篇文章的关联性'],
  });
  assert.deepEqual(built, {
    ok: true,
    system: '检测两篇文章的关联性',
    user: '【文章 1：甲文】\n\n内容甲\n\n【文章 2：乙文】\n\n内容乙',
  });

  const fallback = buildAiRunMessages({ docs: [{ title: '甲', content: 'c' }], prompts: [] });
  assert.ok(fallback.ok && fallback.system.length > 0, '无提示词回退内置指令');
});

void test('buildAiRunMessages：全局与画布上下文按序拼接在节点指令之前', () => {
  const built = buildAiRunMessages({
    docs: [{ title: '甲', content: 'c' }],
    prompts: ['节点任务'],
    context: { global: '始终用中文', canvas: '需求评审画布' },
  });
  assert.ok(built.ok);
  assert.equal(
    built.system,
    '【工作台规范】\n始终用中文\n\n【画布背景】\n需求评审画布\n\n【节点指令】\n节点任务',
  );
});

void test('buildAiRunMessages：无上下文时保持单层旧输出', () => {
  const built = buildAiRunMessages({
    docs: [{ title: '甲', content: 'c' }],
    prompts: ['节点任务'],
    context: { global: '  ', canvas: '' },
  });
  assert.ok(built.ok);
  assert.equal(built.system, '节点任务');
});

void test('buildAiRunMessages：超长拒绝、空输入拒绝、纯提示词可独立生成', () => {
  const tooLong = buildAiRunMessages({
    docs: [{ title: '甲', content: 'x'.repeat(AI_RUN_MAX_CHARS) }],
    prompts: [],
  });
  assert.deepEqual(tooLong, { ok: false, reason: 'too_long' });
  assert.deepEqual(buildAiRunMessages({ docs: [], prompts: [] }), {
    ok: false,
    reason: 'empty_input',
  });
  assert.deepEqual(buildAiRunMessages({ docs: [], prompts: ['写一首短诗'] }), {
    ok: true,
    system: '',
    user: '写一首短诗',
  });
});

void test('collectAiNeighbors：读取 ai.output，缺省/非法回退 text', () => {
  assert.equal(
    collectAiNeighbors([{ id: 'ai', type: 'ai', output: 'json' }], [], 'ai').output,
    'json',
  );
  assert.equal(
    collectAiNeighbors([{ id: 'ai', type: 'ai', output: 'table' }], [], 'ai').output,
    'table',
  );
  assert.equal(
    collectAiNeighbors([{ id: 'ai', type: 'ai', output: 'yaml' }], [], 'ai').output,
    'text',
  );
});

void test('buildAiRunMessages：json/table 追加输出契约，text 不追加', () => {
  const base = { docs: [{ title: '甲', content: 'c' }], prompts: ['任务'] };
  const text = buildAiRunMessages(base);
  const json = buildAiRunMessages({ ...base, output: 'json' });
  const table = buildAiRunMessages({ ...base, output: 'table' });
  assert.ok(text.ok && json.ok && table.ok);
  assert.equal(text.system, '任务');
  assert.match(json.system, /^任务\n\n【输出格式】只输出一个 JSON 对象或数组/);
  assert.match(table.system, /^任务\n\n【输出格式】只输出一个 Markdown 表格/);
});

void test('检索上下文：meta.aiRefContext 进入 system，且计入可运行输入', () => {
  const nodes = [
    {
      id: 'ai',
      type: 'ai',
      text: '回答这个问题',
      meta: { aiRefContext: '【参考上下文 1】甲\n片段', aiRefCount: 1 },
    },
  ];
  const collected = collectAiNeighbors(nodes, [], 'ai');
  assert.equal(collected.refContext, '【参考上下文 1】甲\n片段');
  assert.equal(countAiInputs(nodes, [], 'ai'), 2);

  // 只有隐藏上下文、没有提示词时也必须可运行。
  const onlyContext = collectAiNeighbors(
    [{ id: 'ai2', type: 'ai', meta: { aiRefContext: '【参考上下文 1】乙' } }],
    [],
    'ai2',
  );
  assert.equal(countAiInputs([{ id: 'ai2', type: 'ai', meta: { aiRefContext: '【参考上下文 1】乙' } }], [], 'ai2'), 1);
  const built = buildAiRunMessages({
    docs: [],
    prompts: onlyContext.prompts,
    refContext: onlyContext.refContext,
  });
  assert.ok(built.ok);
  assert.match(built.system, /【参考上下文 1】乙/);
  assert.doesNotMatch(built.user, /【参考上下文 1】乙/);
});
