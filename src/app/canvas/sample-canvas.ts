/**
 * 新手示例画布：一条串行线（示例素材 → AI → 文本）+ 一条并联线（同一段示例素材分发到 2 个独立 AI）。
 *
 * 硬约束：示例完全活在画布内——素材是普通文本节点，绝不在知识库里新建任何文件；
 * 目标画布已存在时只返回 exists，绝不覆盖任何既有画布。并联刻意不让 AI 分叉到下游 AI，
 * 避免触发单链路置灰规则。说明文字用 meta.tutorial 节点承载，渲染层去卡片化、极淡显示。
 */
import { CANVAS_SCHEMA_VERSION, type CanvasDocument } from '#canvas-format';
import { serializeCanvasDocument } from './format.ts';
import type { CanvasOpenResult } from '../../core/canvas/ports.ts';

export const SAMPLE_CANVAS_ID = 'Ember-StartHere';
/** 画布清单变更事件：帮助页新建/删除示例后，左侧清单即时刷新。 */
export const CANVASES_CHANGED_EVENT = 'ember:canvases-changed';

/** 画布内的假素材正文：首行即节点标题，不产生任何文件。 */
const SAMPLE_MATERIAL_TEXT = [
  'Ember-新手示例',
  '这是一段画布内的示例素材，不会在你的知识库里生成任何文件。',
  '把它连给 AI，点运行就能看到结果。',
].join('\n');

interface SampleStore {
  readonly open: (id: string) => Promise<CanvasOpenResult>;
  readonly save: (id: string, text: string) => Promise<unknown>;
}

interface SampleNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly type: string;
  readonly label: string;
  readonly w?: number;
  readonly h?: number;
  readonly text?: string;
  readonly meta?: Readonly<Record<string, unknown>>;
}

interface SampleEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
}

/**
 * 2026-12-02 重排：三组之间至少留 96px 空白，同组节点按 60px 横向间距排布，
 * caption 统一 h=44 单行显示，避免文本溢出与节点重叠。
 */
const NODES: readonly SampleNode[] = [
  {
    id: 'tutorial-serial-caption',
    x: 40,
    y: 0,
    w: 760,
    h: 44,
    type: 'text',
    label: '① 串行：示例素材 → AI → 文本。点 AI 上的运行按钮才会发起请求。',
    meta: { tutorial: true },
  },
  {
    id: 'tutorial-serial-source',
    x: 40,
    y: 72,
    w: 240,
    h: 150,
    type: 'text',
    label: SAMPLE_MATERIAL_TEXT,
  },
  { id: 'tutorial-serial-ai', x: 340, y: 72, type: 'ai', label: '串行 AI · 总结', text: '把素材总结成三句话。' },
  {
    id: 'tutorial-serial-result',
    x: 760,
    y: 72,
    w: 260,
    h: 110,
    type: 'text',
    label: '结果会追加在 AI 右侧；这里是示例终点文本。',
  },
  {
    id: 'tutorial-rerun-caption',
    x: 40,
    y: 260,
    w: 760,
    h: 44,
    type: 'text',
    label: '重跑不会覆盖旧结果：旧结果会保留并灰化为历史版本，撤销一次可整体还原。',
    meta: { tutorial: true },
  },
  {
    id: 'tutorial-parallel-caption',
    x: 40,
    y: 344,
    w: 820,
    h: 44,
    type: 'text',
    label: '② 并联分发：一份素材分发给两个独立 AI，多路同时开工、互不干扰。',
    meta: { tutorial: true },
  },
  {
    id: 'tutorial-parallel-source',
    x: 40,
    y: 416,
    w: 240,
    h: 150,
    type: 'text',
    label: SAMPLE_MATERIAL_TEXT,
  },
  { id: 'tutorial-parallel-ai-1', x: 360, y: 400, type: 'ai', label: '并联 A · 关键词', text: '提炼三个关键词。' },
  { id: 'tutorial-parallel-ai-2', x: 360, y: 572, type: 'ai', label: '并联 B · 摘要', text: '写成一句不超过 30 字的摘要。' },
  {
    id: 'tutorial-chain-caption',
    x: 40,
    y: 800,
    w: 900,
    h: 44,
    type: 'text',
    label: '③ 串行多段：系统生成的结果可以直接穿透给下一个 AI，实现连环工作。',
    meta: { tutorial: true },
  },
  {
    id: 'tutorial-chain-source',
    x: 40,
    y: 872,
    w: 240,
    h: 150,
    type: 'text',
    label: SAMPLE_MATERIAL_TEXT,
  },
  { id: 'tutorial-chain-ai-a', x: 340, y: 872, type: 'ai', label: '串联 AI-A · 提纲', text: '把素材整理成三点提纲。' },
  {
    id: 'tutorial-chain-result-a',
    x: 740,
    y: 872,
    w: 220,
    h: 110,
    type: 'text',
    label: '（AI-A 的结果示例。系统结果节点会穿透给下一个 AI，不需要手工再接。）',
    meta: { generatedBy: 'tutorial-chain-ai-a', generatedAt: '2026-01-01T00:00:00.000Z' },
  },
  { id: 'tutorial-chain-ai-b', x: 1000, y: 872, type: 'ai', label: '串联 AI-B · 扩写', text: '把提纲扩写成一段话。' },
  {
    id: 'tutorial-chain-result-b',
    x: 1400,
    y: 872,
    w: 220,
    h: 110,
    type: 'text',
    label: '（AI-B 的结果示例。整链到这里结束。）',
    meta: { generatedBy: 'tutorial-chain-ai-b', generatedAt: '2026-01-01T00:00:00.000Z' },
  },
];

const EDGES: readonly SampleEdge[] = [
  { id: 'tutorial-edge-serial-source', from: 'tutorial-serial-source', to: 'tutorial-serial-ai' },
  { id: 'tutorial-edge-serial-result', from: 'tutorial-serial-ai', to: 'tutorial-serial-result' },
  { id: 'tutorial-edge-parallel-a', from: 'tutorial-parallel-source', to: 'tutorial-parallel-ai-1' },
  { id: 'tutorial-edge-parallel-b', from: 'tutorial-parallel-source', to: 'tutorial-parallel-ai-2' },
  { id: 'tutorial-edge-chain-source', from: 'tutorial-chain-source', to: 'tutorial-chain-ai-a' },
  { id: 'tutorial-edge-chain-a', from: 'tutorial-chain-ai-a', to: 'tutorial-chain-result-a' },
  { id: 'tutorial-edge-chain-penetrate', from: 'tutorial-chain-result-a', to: 'tutorial-chain-ai-b' },
  { id: 'tutorial-edge-chain-b', from: 'tutorial-chain-ai-b', to: 'tutorial-chain-result-b' },
];

export function buildSampleCanvasDocument(): CanvasDocument {
  return {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    nodes: NODES.map((node) => ({ ...node })),
    edges: EDGES.map((edge) => ({
      id: edge.id,
      from: { nodeId: edge.from, portId: 'out' },
      to: { nodeId: edge.to, portId: 'in' },
    })),
  };
}

export function sampleCanvasText(): string {
  return serializeCanvasDocument(buildSampleCanvasDocument());
}

/**
 * 创建示例画布。已存在返回 exists 且不写盘；写入失败返回 failed，调用方不得标记已引导。
 */
export async function ensureSampleCanvas(
  store: SampleStore,
): Promise<'created' | 'exists' | 'failed'> {
  try {
    const opened = await store.open(SAMPLE_CANVAS_ID);
    if (opened.exists) return 'exists';
    await store.save(SAMPLE_CANVAS_ID, sampleCanvasText());
    return 'created';
  } catch {
    return 'failed';
  }
}