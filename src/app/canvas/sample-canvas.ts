/**
 * 新手示例画布：一条串行线（文档 → AI → 文本）+ 一条并联线（1 份文档分发到 2 个独立 AI）。
 *
 * 硬约束：只在库级「已引导」标记缺失时创建一次；目标画布已存在时只返回 exists，
 * 绝不覆盖任何既有画布。并联示例刻意不让 AI 分叉到下游 AI，避免触发单链路置灰规则。
 * 说明文字用 meta.tutorial 节点承载，渲染层去卡片化、极淡显示。
 */
import { CANVAS_SCHEMA_VERSION, type CanvasDocument } from '#canvas-format';
import { serializeCanvasDocument } from './format.ts';
import type { CanvasOpenResult } from '../../core/canvas/ports.ts';

export const SAMPLE_CANVAS_ID = 'Ember-StartHere';
export const SAMPLE_DOC_PATH = 'Ember-新手示例.md';
/** 画布清单变更事件：新手页删除/重建示例后，左侧清单即时刷新。 */
export const CANVASES_CHANGED_EVENT = 'ember:canvases-changed';
const GUIDED_PREFIX = 'ember.canvasOnboarding.v1.';

export const SAMPLE_DOC_TEXT = `# 欢迎来到 Ember

这是一份新手示例素材，用来演示画布上的 AI 工作流。

- 把这份文档连到一个 AI 节点，它会读取这里的文字。
- AI 的结果会作为新的文本节点追加在右侧，不会覆盖原文。
- 每次重跑都会保留旧结果，并把它们标成灰色的历史版本。

你可以直接修改这段文字，再点 AI 节点上的运行按钮。
`;

interface SampleStore {
  readonly open: (id: string) => Promise<CanvasOpenResult>;
  readonly save: (id: string, text: string) => Promise<unknown>;
}

interface SampleDocResult {
  readonly ok: boolean;
}

export interface SampleDocDeps {
  readonly createDoc: (rel: string) => Promise<SampleDocResult>;
  readonly stat: (path: string) => Promise<{ readonly sha256: string }>;
  readonly writeDocText: (
    path: string,
    text: string,
    expectedSha: string,
  ) => Promise<SampleDocResult>;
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
  readonly docPath?: string;
  readonly meta?: Readonly<Record<string, unknown>>;
}

interface SampleEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
}

const NODES: readonly SampleNode[] = [
  {
    id: 'tutorial-serial-caption',
    x: 40,
    y: 0,
    w: 560,
    h: 52,
    type: 'text',
    label: '① 串行：文档 → AI → 文本。右键 AI 选「运行整链」；只有点运行才会请求。',
    meta: { tutorial: true },
  },
  { id: 'tutorial-serial-doc', x: 40, y: 80, w: 180, h: 120, type: 'document', label: '示例素材', docPath: SAMPLE_DOC_PATH },
  { id: 'tutorial-serial-ai', x: 300, y: 48, type: 'ai', label: '串行 AI · 总结', text: '把素材总结成三句话。' },
  {
    id: 'tutorial-serial-result',
    x: 760,
    y: 80,
    w: 260,
    h: 96,
    type: 'text',
    label: '结果会追加在 AI 右侧；这里是示例终点文本。',
  },
  {
    id: 'tutorial-rerun-caption',
    x: 40,
    y: 240,
    w: 560,
    h: 52,
    type: 'text',
    label: '重跑不会覆盖旧结果：旧结果会保留并灰化为历史版本，撤销一次可整体还原。',
    meta: { tutorial: true },
  },
  {
    id: 'tutorial-parallel-caption',
    x: 40,
    y: 320,
    w: 560,
    h: 52,
    type: 'text',
    label: '② 并联：同一份文档分发给两个独立 AI。各自运行只跑当前一步；不要用 AI 分叉给两个 AI。',
    meta: { tutorial: true },
  },
  { id: 'tutorial-parallel-doc', x: 40, y: 400, w: 180, h: 120, type: 'document', label: '示例素材', docPath: SAMPLE_DOC_PATH },
  { id: 'tutorial-parallel-ai-1', x: 320, y: 360, type: 'ai', label: '并联 A · 关键词', text: '提炼三个关键词。' },
  { id: 'tutorial-parallel-ai-2', x: 320, y: 560, type: 'ai', label: '并联 B · 摘要', text: '写成一句不超过 30 字的摘要。' },
];

const EDGES: readonly SampleEdge[] = [
  { id: 'tutorial-edge-serial-doc', from: 'tutorial-serial-doc', to: 'tutorial-serial-ai' },
  { id: 'tutorial-edge-serial-result', from: 'tutorial-serial-ai', to: 'tutorial-serial-result' },
  { id: 'tutorial-edge-parallel-a', from: 'tutorial-parallel-doc', to: 'tutorial-parallel-ai-1' },
  { id: 'tutorial-edge-parallel-b', from: 'tutorial-parallel-doc', to: 'tutorial-parallel-ai-2' },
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

export function hasCompletedOnboarding(vaultId: string): boolean {
  try {
    return window.localStorage.getItem(`${GUIDED_PREFIX}${vaultId}`) === '1';
  } catch {
    // 存储不可用时宁可视为已完成，避免每次启动重复创建。
    return true;
  }
}

export function markOnboardingComplete(vaultId: string): void {
  try {
    window.localStorage.setItem(`${GUIDED_PREFIX}${vaultId}`, '1');
  } catch {
    // 标记失败不影响当前会话；下次启动可能再次尝试，但目标画布已存在时不会覆盖。
  }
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

/** 示例素材只在新文档创建成功时写入正文；已存在一律不改写。 */
export async function ensureSampleDocument(deps: SampleDocDeps): Promise<void> {
  try {
    const created = await deps.createDoc(SAMPLE_DOC_PATH);
    if (!created.ok) return;
    const info = await deps.stat(SAMPLE_DOC_PATH);
    await deps.writeDocText(SAMPLE_DOC_PATH, SAMPLE_DOC_TEXT, info.sha256);
  } catch {
    // 素材创建失败不阻断示例画布；用户仍可打开画布查看连线规则。
  }
}