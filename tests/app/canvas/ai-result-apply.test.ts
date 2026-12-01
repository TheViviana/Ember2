/**
 * AI 结果落地：追加新文本节点 + out → in 连线、纵向让位、原子回滚与失败原因。
 * 用真实 mutate 驱动假 engine，覆盖 use-canvas-ai-runs 的关键行为。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mutate, type CanvasCommand, type CanvasDocument } from '#canvas-format';
import { extractNodeViews } from '../../../src/app/canvas/node-layout.ts';
import {
  AI_RESULT_GAP,
  AI_RESULT_NODE_HEIGHT,
} from '../../../src/app/canvas/ai-result-placement.ts';
import {
  applyAiRunOutput,
  type AiDocWriteResult,
  type AiResultApplyDeps,
  type AiResultDocResult,
} from '../../../src/app/canvas/ai-result-apply.ts';

interface ShapeNode {
  readonly id: string;
  readonly type: string;
  readonly label: string;
  readonly x: number;
  readonly y: number;
  readonly docPath?: string;
}

interface ShapeEdge {
  readonly from: { readonly nodeId: string; readonly portId?: string };
  readonly to: { readonly nodeId: string; readonly portId?: string };
}

const AI_X = 0;
const AI_Y = 0;
const AI_W = 360;

const AI_NODE = { id: 'ai1', x: AI_X, y: AI_Y, type: 'ai' as const, label: 'AI 节点', text: '写一首短诗' };

function documentOf(nodes: readonly unknown[], edges: readonly unknown[] = []): CanvasDocument {
  return { schemaVersion: 4, nodes, edges } as unknown as CanvasDocument;
}

interface Harness {
  readonly deps: AiResultApplyDeps;
  readonly batches: (readonly CanvasCommand[])[];
  readonly writes: { readonly path: string; readonly text: string; readonly expectedSha: string }[];
  readonly previews: string[];
  readonly docs: string[];
  state(): CanvasDocument;
}

function harness(
  initial: CanvasDocument,
  options: {
    readonly readOnly?: boolean;
    readonly writeResult?: AiDocWriteResult;
    readonly resultDoc?: AiResultDocResult;
    readonly views?: ReturnType<typeof extractNodeViews>;
  } = {},
): Harness {
  let document = initial;
  const batches: (readonly CanvasCommand[])[] = [];
  const writes: { readonly path: string; readonly text: string; readonly expectedSha: string }[] = [];
  const previews: string[] = [];
  const docs: string[] = [];
  const deps: AiResultApplyDeps = {
    getNodeViews: () => options.views ?? extractNodeViews(document.nodes),
    isReadOnly: () => options.readOnly === true,
    executeCommands: (commands) => {
      batches.push(commands);
      const result = mutate(document, commands);
      if (!result.ok) return false;
      document = result.document;
      return true;
    },
    createResultDoc: (text) => {
      docs.push(text);
      return Promise.resolve(options.resultDoc ?? { ok: true, docPath: 'AI 回答.md' });
    },
    writeDocText: (path, text, expectedSha) => {
      writes.push({ path, text, expectedSha });
      return Promise.resolve(options.writeResult ?? { ok: true });
    },
    invalidateDocPreview: (path) => previews.push(path),
    refreshViews: () => undefined,
  };
  return { deps, batches, writes, previews, docs, state: () => document };
}

void test('追加成功：先写真实 Markdown，再新建文档节点并以 out → in 接上，原节点不变', async () => {
  const h = harness(documentOf([AI_NODE]));
  const result = await applyAiRunOutput(h.deps, {
    kind: 'append',
    sourceNodeId: 'ai1',
    text: '结果',
  });
  assert.equal(result.ok, true);
  if (!result.ok) return;
  assert.ok(result.nodeId !== undefined, 'append 成功必须回传新节点 id');
  assert.deepEqual(h.docs, ['结果'], 'AI 全文写入真实 Markdown 文档');

  const doc = h.state();
  assert.equal(doc.nodes.length, 2, '只新增一个节点');
  const added = doc.nodes[1] as ShapeNode | undefined;
  assert.ok(added !== undefined);
  assert.equal(result.nodeId, added.id);
  assert.equal(added.type, 'document');
  assert.equal(added.docPath, 'AI 回答.md');
  assert.equal(added.label, 'AI 回答', 'label 只承载短标题，不进正文');
  const meta = (added as unknown as { readonly meta?: Record<string, unknown> }).meta;
  assert.equal(meta?.generatedBy, 'ai1', '结果节点必须带来源标记');
  assert.equal(typeof meta?.generatedAt, 'string', '结果节点必须带生成时间戳');
  assert.equal(added.x, AI_X + AI_W + AI_RESULT_GAP);
  assert.equal(added.y, AI_Y);

  assert.equal(doc.edges.length, 1, '只新增一条连线');
  const edge = doc.edges[0] as ShapeEdge | undefined;
  assert.ok(edge !== undefined);
  assert.deepEqual(edge.from, { nodeId: 'ai1', portId: 'out' });
  assert.deepEqual(edge.to, { nodeId: added.id, portId: 'in' });

  assert.deepEqual(doc.nodes[0], AI_NODE, '既有 AI 节点逐字段不变');
  assert.equal(h.batches.length, 1, '节点与连线在同一批命令里提交');
  assert.equal(h.batches[0]?.length, 2);
});

void test('右侧被占：结果节点纵向让到既有结果节点之下，保留间距', async () => {
  const occupied = {
    id: 't1',
    x: AI_X + AI_W + AI_RESULT_GAP,
    y: AI_Y,
    type: 'text',
    label: '上一次结果',
  };
  const h = harness(documentOf([AI_NODE, occupied]));
  const result = await applyAiRunOutput(h.deps, {
    kind: 'append',
    sourceNodeId: 'ai1',
    text: '新结果',
  });
  assert.equal(result.ok, true);
  const added = h.state().nodes[2] as ShapeNode | undefined;
  assert.ok(added !== undefined);
  assert.equal(added.x, occupied.x);
  assert.equal(added.y, occupied.y + AI_RESULT_NODE_HEIGHT + AI_RESULT_GAP);
});

void test('无空位：显式失败且不提交任何命令，画布保持原样', async () => {
  const x = AI_X + AI_W + AI_RESULT_GAP;
  const stack = Array.from({ length: 300 }, (_, index) => ({
    id: `t${index}`,
    x,
    y: index * AI_RESULT_NODE_HEIGHT,
    type: 'text',
    label: `旧结果 ${index}`,
  }));
  const initial = documentOf([AI_NODE, ...stack]);
  const h = harness(initial);
  const result = await applyAiRunOutput(h.deps, {
    kind: 'append',
    sourceNodeId: 'ai1',
    text: '结果',
  });
  assert.deepEqual(result, { ok: false, reason: 'space' });
  assert.equal(h.batches.length, 0, '未提交命令');
  assert.equal(h.state().nodes.length, initial.nodes.length);
});

void test('文档创建失败：整批不应用，画布保持原样', async () => {
  const h = harness(documentOf([AI_NODE]), { resultDoc: { ok: false, reason: 'failed' } });
  const result = await applyAiRunOutput(h.deps, {
    kind: 'append',
    sourceNodeId: 'ai1',
    text: '结果',
  });
  assert.deepEqual(result, { ok: false, reason: 'failed' });
  assert.equal(h.batches.length, 0, '未提交任何命令');
  assert.equal(h.state().nodes.length, 1);
});

void test('连线失败：节点与连线整批回滚，不留下半成品', async () => {
  // 模拟运行期间源节点已从文档消失：落位仍可见，但 addEdge 引用失效。
  const h = harness(documentOf([]), {
    views: [{ id: 'ai1', type: 'ai', label: 'AI 节点', x: 0, y: 0 }],
  });
  const result = await applyAiRunOutput(h.deps, {
    kind: 'append',
    sourceNodeId: 'ai1',
    text: '结果',
  });
  assert.deepEqual(result, { ok: false, reason: 'command' });
  assert.deepEqual(h.docs, ['结果'], '文档已创建（文件不回滚），但节点/连线必须回滚');
  assert.equal(h.state().nodes.length, 0, 'addNode 未残留');
  assert.equal(h.state().edges.length, 0);
});

void test('只读或 schema 锁：不提交命令并返回 readonly 原因', async () => {
  const h = harness(documentOf([AI_NODE]), { readOnly: true });
  const result = await applyAiRunOutput(h.deps, {
    kind: 'append',
    sourceNodeId: 'ai1',
    text: '结果',
  });
  assert.deepEqual(result, { ok: false, reason: 'readonly' });
  assert.equal(h.batches.length, 0);
});

void test('label 输出（merge 路径）：更新目标节点 label', async () => {
  const target = { id: 't1', x: 0, y: 0, type: 'text', label: '旧' };
  const h = harness(documentOf([target]));
  const result = await applyAiRunOutput(h.deps, { kind: 'label', nodeId: 't1', text: '新' });
  assert.deepEqual(result, { ok: true });
  const updated = h.state().nodes[0] as ShapeNode | undefined;
  assert.ok(updated !== undefined);
  assert.equal(updated.label, '新');
});

void test('document 输出（merge 路径）：dirty 时拒绝且不失效预览', async () => {
  const h = harness(documentOf([]), { writeResult: { ok: false, reason: 'dirty' } });
  const result = await applyAiRunOutput(h.deps, {
    kind: 'document',
    docPath: 'out.md',
    label: '输出',
    text: '结果',
    expectedSha: 'sha',
  });
  assert.deepEqual(result, { ok: false, reason: 'dirty' });
  assert.equal(h.writes.length, 1);
  assert.equal(h.previews.length, 0);
});

void test('document 输出（merge 路径）：成功后失效预览并刷新视图', async () => {
  const h = harness(documentOf([]));
  const result = await applyAiRunOutput(h.deps, {
    kind: 'document',
    docPath: 'out.md',
    label: '输出',
    text: '结果',
    expectedSha: 'sha',
  });
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(h.previews, ['out.md']);
});