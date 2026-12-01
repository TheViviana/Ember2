/**
 * 新手示例画布：串行/并联拓扑合法、不触发 AI 分叉置灰，且创建时绝不覆盖既有画布。
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { inspect } from '#canvas-format';
import { parseCanvasDocument } from '../../../src/app/canvas/format.ts';
import {
  SAMPLE_CANVAS_ID,
  buildSampleCanvasDocument,
  ensureSampleCanvas,
  sampleCanvasText,
} from '../../../src/app/canvas/sample-canvas.ts';
import { planChain } from '../../../src/app/canvas/chain-plan.ts';
import { NODE_BOX_SIZE } from '../../../src/app/canvas/node-size-spec.ts';
import type { CanvasOpenResult } from '../../../src/core/canvas/ports.ts';

interface ShapeNode {
  readonly id: string;
  readonly type: string;
  readonly x: number;
  readonly y: number;
  readonly w?: number;
  readonly h?: number;
  readonly meta?: Readonly<Record<string, unknown>>;
}

interface ShapeEdge {
  readonly id: string;
  readonly from: { readonly nodeId: string };
  readonly to: { readonly nodeId: string };
}

function sample(): { nodes: readonly ShapeNode[]; edges: readonly ShapeEdge[] } {
  const document = buildSampleCanvasDocument();
  return {
    nodes: document.nodes as unknown as readonly ShapeNode[],
    edges: document.edges as unknown as readonly ShapeEdge[],
  };
}

void test('示例序列化后可被正式解析与校验，没有 schema 问题', () => {
  const document = parseCanvasDocument(sampleCanvasText());
  const schema = inspect(document);
  assert.deepEqual(schema.issues, []);
});

void test('示例节点两两不重叠，说明文字高度足够单行显示', () => {
  const { nodes } = sample();
  const rectOf = (node: ShapeNode): { left: number; top: number; right: number; bottom: number } => {
    const box = NODE_BOX_SIZE[node.type as keyof typeof NODE_BOX_SIZE];
    return {
      left: node.x,
      top: node.y,
      right: node.x + (node.w ?? box.width),
      bottom: node.y + (node.h ?? box.height),
    };
  };
  for (let i = 0; i < nodes.length; i += 1) {
    for (let j = i + 1; j < nodes.length; j += 1) {
      const first = nodes[i];
      const second = nodes[j];
      if (first === undefined || second === undefined) continue;
      // 2026-12-02：新示例用分组框承载说明文字，分组框本来就包住内部节点。
      if (first.type === 'group' || second.type === 'group') continue;
      const a = rectOf(first);
      const b = rectOf(second);
      const overlap =
        a.left < b.right - 1 &&
        b.left < a.right - 1 &&
        a.top < b.bottom - 1 &&
        b.top < a.bottom - 1;
      assert.equal(overlap, false, `${first.id} 与 ${second.id} 不得重叠`);
    }
  }
  assert.equal(
    nodes.filter((node) => node.type === 'group').length,
    6,
    '六组示例各有一个分组框',
  );
});

void test('示例含串行线与并联线：1 份文本素材分发到 2 个独立 AI，没有 AI→AI 边', () => {
  const { nodes, edges } = sample();
  assert.equal(buildSampleCanvasDocument().schemaVersion, 4);
  const aiNodes = nodes.filter((node) => node.type === 'ai');
  assert.equal(aiNodes.length, 8, '串行 1 + 并联 2 + 多输入 1 + 抓取 1 + 串联多段 2 + 检索 1');
  const aiIds = new Set(aiNodes.map((node) => node.id));
  assert.equal(
    edges.filter((edge) => aiIds.has(edge.from.nodeId) && aiIds.has(edge.to.nodeId)).length,
    0,
    '示例不得出现 AI 分叉给下游 AI',
  );
  const parallelSource = nodes.find((node) => node.id === 'tutorial-parallel-source');
  assert.ok(parallelSource !== undefined);
  assert.equal(
    edges.filter((edge) => edge.from.nodeId === parallelSource.id).length,
    2,
    '并联必须由同一份素材分发',
  );
});

void test('示例素材只用画布文本节点，绝不产生 document 节点或文件引用', () => {
  const { nodes } = sample();
  assert.equal(
    nodes.some((node) => node.type === 'document'),
    false,
    '示例不得出现 document 节点',
  );
  assert.equal(
    nodes.some((node) => 'docPath' in node),
    false,
    '示例不得引用任何库内文档路径',
  );
  const serialSource = nodes.find((node) => node.id === 'tutorial-serial-source');
  assert.ok(serialSource !== undefined);
  assert.equal(serialSource.type, 'text');
});

void test('示例三个单步 AI 都按单步合法预检，不会被置灰', () => {
  const { nodes, edges } = sample();
  for (const id of ['tutorial-serial-ai', 'tutorial-parallel-ai-1', 'tutorial-parallel-ai-2']) {
    const plan = planChain(nodes, edges, id, { readOnly: false, defaultModel: 'm-default' });
    assert.equal(plan.ok, true, `${id} 应可运行`);
    if (!plan.ok) continue;
    assert.equal(plan.aiSteps.length, 1, `${id} 只跑当前一步`);
    assert.equal(plan.singleStepHint, false);
  }
});

void test('串行多段：结果A 带合法 generatedBy，点 AI-B 可穿透识别两段链', () => {
  const { nodes, edges } = sample();
  const resultA = nodes.find((node) => node.id === 'tutorial-chain-result-a');
  assert.ok(resultA !== undefined);
  assert.equal(resultA.meta?.generatedBy, 'tutorial-chain-ai-a', '结果A 必须指向 AI-A');
  const plan = planChain(nodes, edges, 'tutorial-chain-ai-b', {
    readOnly: false,
    defaultModel: 'm-default',
  });
  assert.equal(plan.ok, true, '穿透链应可通过预检');
  if (!plan.ok) return;
  assert.deepEqual(
    plan.aiSteps.map((step) => step.id),
    ['tutorial-chain-ai-a', 'tutorial-chain-ai-b'],
    '必须识别为 AI-A → AI-B 两段',
  );
  assert.equal(plan.singleStepHint, false);
});

void test('说明文字节点无人连线，不参与任何链路', () => {
  const { nodes, edges } = sample();
  for (const node of nodes) {
    if (node.meta?.tutorial !== true) continue;
    assert.equal(
      edges.some((edge) => edge.from.nodeId === node.id || edge.to.nodeId === node.id),
      false,
    );
  }
});

void test('创建示例画布：已存在只返回 exists 且绝不写盘', async () => {
  let saves = 0;
  const exists = await ensureSampleCanvas({
    open: (): Promise<CanvasOpenResult> => Promise.resolve({
      exists: true,
      text: '{"schemaVersion":4,"nodes":[],"edges":[]}',
      sha256: 'abc',
      modifiedMs: 1,
    }),
    save: (): Promise<unknown> => {
      saves += 1;
      return Promise.resolve({ id: SAMPLE_CANVAS_ID, sha256: 'new', modifiedMs: 2 });
    },
  });
  assert.equal(exists, 'exists');
  assert.equal(saves, 0);
});

void test('创建示例画布：缺失时写入用户调整后的最终版本', async () => {
  let written = '';
  const created = await ensureSampleCanvas({
    open: (): Promise<CanvasOpenResult> =>
      Promise.resolve({ exists: false, text: null, sha256: '', modifiedMs: null }),
    save: (_id: string, text: string): Promise<unknown> => {
      written = text;
      return Promise.resolve({ id: SAMPLE_CANVAS_ID, sha256: 'new', modifiedMs: 2 });
    },
  });
  assert.equal(created, 'created');
  const parsed = JSON.parse(written) as {
    schemaVersion: number;
    meta: { sampleVersion?: number };
    nodes: readonly ShapeNode[];
  };
  assert.equal(parsed.schemaVersion, 4);
  assert.equal(parsed.meta.sampleVersion, 2);
  assert.equal(parsed.nodes.length, 30);
  assert.equal(written, sampleCanvasText());
});

void test('写入失败返回 failed，调用方不得标记已引导', async () => {
  const result = await ensureSampleCanvas({
    open: (): Promise<CanvasOpenResult> =>
      Promise.resolve({ exists: false, text: null, sha256: '', modifiedMs: null }),
    save: (): Promise<unknown> => Promise.reject(new Error('disk full')),
  });
  assert.equal(result, 'failed');
});