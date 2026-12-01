/**
 * 新手示例画布：串行、并联、多输入、抓取、串行多段与全局检索六组示例。
 *
 * 硬约束：示例完全活在画布内——素材是普通文本节点，绝不在知识库里新建任何文件；
 * 目标画布已存在时只返回 exists，绝不覆盖任何既有画布。
 *
 * 2026-12-02：布局与内容采用用户在应用内手工调整后的最终版本（30 节点 / 15 连线），
 * 项目与发布包中的示例画布均以这一版为准。
 */
import { CANVAS_SCHEMA_VERSION, type CanvasDocument } from '#canvas-format';
import { serializeCanvasDocument } from './format.ts';
import type { CanvasOpenResult } from '../../core/canvas/ports.ts';

export const SAMPLE_CANVAS_ID = 'Ember-StartHere';
/** 画布清单变更事件：帮助页新建/删除示例后，左侧清单即时刷新。 */
export const CANVASES_CHANGED_EVENT = 'ember:canvases-changed';

interface SampleStore {
  readonly open: (id: string) => Promise<CanvasOpenResult>;
  readonly save: (id: string, text: string) => Promise<unknown>;
}

interface SampleNode {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly type: string;
  readonly [key: string]: unknown;
}

interface SampleEdge {
  readonly id: string;
  readonly from: { readonly nodeId: string; readonly portId: string };
  readonly to: { readonly nodeId: string; readonly portId: string };
  readonly [key: string]: unknown;
}

/** 画布内的假素材正文：首行即节点标题，不产生任何文件。 */
const MATERIAL =
  'Ember-新手示例\n这是一段画布内的示例素材，不会在你的知识库里生成任何文件。\n把它连给 AI，点运行就能看到结果。';

const NODES: readonly SampleNode[] = [
  // ① 串行：示例素材 → AI → 文本
  { id: 'tutorial-serial-source', x: 46.84073305591547, y: -31.837166538811363, w: 240, h: 150, type: 'text', label: MATERIAL },
  { id: 'tutorial-serial-ai', x: 337.71413607891753, y: -26.46664196389924, type: 'ai', label: '串行 AI · 总结', text: '把素材总结成三句话。' },
  { id: 'tutorial-serial-result', x: 762.4311919172095, y: -11.56865303574317, w: 260, h: 110, type: 'text', label: '结果会追加在 AI 右侧；这里是示例终点文本。' },
  {
    id: 'n_13_mx5awzfe', x: 6.8407330559154715, y: -87.83716653881136, type: 'group',
    label: '串行：示例素材 → AI → 文本。点 AI 上的运行按钮才会发起请求。',
    w: 1055.5904588612939, h: 246,
  },

  // ② 并联分发
  { id: 'tutorial-parallel-source', x: 1122.0139875180334, y: 62.21638429126574, w: 240, h: 150, type: 'text', label: MATERIAL },
  { id: 'tutorial-parallel-ai-1', x: 1413.508473133198, y: -31.623274041433206, type: 'ai', label: '并联 A · 关键词', text: '提炼三个关键词。' },
  { id: 'tutorial-parallel-ai-2', x: 1414.1619418698183, y: 153.2264473341234, type: 'ai', label: '并联 B · 摘要', text: '写成一句不超过 30 字的摘要。' },
  {
    id: 'n_14_mx5axsi1', x: 1082.0139875180334, y: -87.6232740414332, type: 'group',
    label: '并联分发：一份素材分发给两个独立 AI，多路同时开工、互不干扰。',
    w: 732.1479543517848, h: 420.8497213755566,
  },

  // ③ 多文本或文章节点输入
  { id: 'n_8_mx5aum2v', x: 47.64863250657952, y: 240.5225863326853, w: 240, h: 150, type: 'text', label: MATERIAL },
  { id: 'n_9_mx5aupu2', x: 49.37291135782942, y: 411.69932516536954, w: 240, h: 150, type: 'text', label: MATERIAL },
  {
    id: 'n_10_mx5av005', x: 340.5701757784453, y: 331.251385478469, type: 'ai',
    label: 'AI 节点', text: '',
    ports: [{ id: 'in', dir: 'in' }, { id: 'out', dir: 'out' }],
  },
  {
    id: 'n_15_mx5ayemh', x: 759.154294257544, y: 242.8662820571745, type: 'text',
    label: '文本节点',
    ports: [{ id: 'in', dir: 'in' }, { id: 'out', dir: 'out' }],
    w: 248.19400898200624, h: 317.3028356086609,
  },
  {
    id: 'n_16_mx5ays12', x: 7.648632506579517, y: 184.5225863326853, type: 'group',
    label: '多文本或文章节点输入',
    w: 1039.6996707329708, h: 417.17673883268424,
  },

  // ④ 抓取数据节点的使用
  {
    id: 'n_18_mx5b03l0', x: 1123.0147604011531, y: 427.74080305238647, type: 'fetch',
    label: '抓取节点',
    ports: [{ id: 'in', dir: 'in' }, { id: 'out', dir: 'out' }],
  },
  {
    id: 'n_19_mx5b07n9', x: 1443.7097281521515, y: 426.91261374144676, type: 'text',
    label: '文本节点',
    ports: [{ id: 'in', dir: 'in' }, { id: 'out', dir: 'out' }],
    w: 160, h: 129.4508054621636,
  },
  {
    id: 'n_20_mx5b0i4k', x: 1651.0557644437233, y: 422.1715450442383, type: 'ai',
    label: 'AI 节点', text: '',
    ports: [{ id: 'in', dir: 'in' }, { id: 'out', dir: 'out' }],
  },
  {
    id: 'n_21_mx5b0v5b', x: 1083.0147604011531, y: 366.1715450442383, type: 'group',
    label: '抓取数据节点的使用',
    w: 968.0410040425701, h: 236,
  },

  // ⑤ 串行多段
  { id: 'tutorial-chain-source', x: 46.964068154349484, y: 691.7822242297707, w: 240, h: 150, type: 'text', label: MATERIAL },
  { id: 'tutorial-chain-ai-a', x: 323.20130474560693, y: 696.5481455547872, type: 'ai', label: '串联 AI-A · 提纲', text: '把素材整理成三点提纲。' },
  {
    id: 'tutorial-chain-result-a', x: 724.9771133441476, y: 711.4350553954707, w: 220, h: 110, type: 'text',
    label: '（AI-A 的结果示例。系统结果节点会穿透给下一个 AI，不需要手工再接。）',
    meta: { generatedBy: 'tutorial-chain-ai-a', generatedAt: '2026-01-01T00:00:00.000Z' },
  },
  { id: 'tutorial-chain-ai-b', x: 991.8215772816277, y: 696.4495164871341, type: 'ai', label: '串联 AI-B · 扩写', text: '把提纲扩写成一段话。' },
  {
    id: 'tutorial-chain-result-b', x: 1393.8470059970873, y: 710.8958972837352, w: 220, h: 110, type: 'text',
    label: '（AI-B 的结果示例。整链到这里结束。）',
    meta: { generatedBy: 'tutorial-chain-ai-b', generatedAt: '2026-01-01T00:00:00.000Z' },
  },
  {
    id: 'n_5_mx5at1sn', x: 1698.1375379762273, y: 636.1112477654349, type: 'text',
    label: '重跑不会覆盖旧结果：旧结果会保留并灰化为历史版本，撤销一次可整体还原。',
    w: 219.27015689018702, h: 247.07821584108598,
  },
  {
    id: 'n_17_mx5azu8o', x: 6.964068154349486, y: 635.7822242297707, type: 'group',
    label: '串行多段：系统生成的结果可以直接穿透给下一个 AI，实现连环工作。',
    w: 1646.8829378427376, h: 246,
  },

  // ⑥ 全局检索
  { id: 'n_23_mx5b22pl', x: 45.83811348457252, y: 977.6259789865151, type: 'recall', label: '全局检索' },
  {
    id: 'n_25_mx5b2gpa', x: 538.6687216910326, y: 981.650515168785, type: 'route',
    label: '路由节点', match: 'keyword',
    ports: [{ id: 'in', dir: 'in' }, { id: 'out', dir: 'out' }],
  },
  {
    id: 'n_27_mx5b2t7r', x: 539.2311808791737, y: 1177.0679612966915, type: 'ai',
    label: 'AI 节点', text: '',
    ports: [{ id: 'in', dir: 'in' }, { id: 'out', dir: 'out' }],
  },
  {
    id: 'n_28_mx5b3aro', x: 977.9388913533174, y: 976.2806551863972, type: 'text',
    label: '文本节点',
    ports: [{ id: 'in', dir: 'in' }, { id: 'out', dir: 'out' }],
    w: 292.7770388469156, h: 341.8949753170974,
  },
  {
    id: 'n_30_mx5b5xg9', x: 1338.7552954702555, y: 920.2197529124094, type: 'text',
    label: '当连接不正确时，AI节点按钮是灰色的无法实现链路的正常使用，望请悉知。',
    w: 219.27015689018702, h: 247.07821584108598,
  },
  {
    id: 'n_31_mx5b8axd', x: 5.838113484572515, y: 920.2806551863972, type: 'group',
    label: '全局检索使用 内置到本地的语义模型（BAAI/bge-small-zh-v1.5），中文识别友好。以及路由节点，可自由搭配。',
    w: 1304.8778167156606, h: 437.89497531709753,
  },
];

const EDGES: readonly SampleEdge[] = [
  { id: 'tutorial-edge-serial-source', from: { nodeId: 'tutorial-serial-source', portId: 'out' }, to: { nodeId: 'tutorial-serial-ai', portId: 'in' } },
  { id: 'tutorial-edge-serial-result', from: { nodeId: 'tutorial-serial-ai', portId: 'out' }, to: { nodeId: 'tutorial-serial-result', portId: 'in' } },
  { id: 'tutorial-edge-parallel-a', from: { nodeId: 'tutorial-parallel-source', portId: 'out' }, to: { nodeId: 'tutorial-parallel-ai-1', portId: 'in' } },
  { id: 'tutorial-edge-parallel-b', from: { nodeId: 'tutorial-parallel-source', portId: 'out' }, to: { nodeId: 'tutorial-parallel-ai-2', portId: 'in' } },
  { id: 'tutorial-edge-chain-source', from: { nodeId: 'tutorial-chain-source', portId: 'out' }, to: { nodeId: 'tutorial-chain-ai-a', portId: 'in' } },
  { id: 'tutorial-edge-chain-a', from: { nodeId: 'tutorial-chain-ai-a', portId: 'out' }, to: { nodeId: 'tutorial-chain-result-a', portId: 'in' } },
  { id: 'tutorial-edge-chain-penetrate', from: { nodeId: 'tutorial-chain-result-a', portId: 'out' }, to: { nodeId: 'tutorial-chain-ai-b', portId: 'in' } },
  { id: 'tutorial-edge-chain-b', from: { nodeId: 'tutorial-chain-ai-b', portId: 'out' }, to: { nodeId: 'tutorial-chain-result-b', portId: 'in' } },
  { id: 'e_3_mx5av005', from: { nodeId: 'n_8_mx5aum2v', portId: 'out' }, to: { nodeId: 'n_10_mx5av005', portId: 'in' } },
  { id: 'e_4_mx5av2pz', from: { nodeId: 'n_9_mx5aupu2', portId: 'out' }, to: { nodeId: 'n_10_mx5av005', portId: 'in' } },
  { id: 'e_5_mx5ayemh', from: { nodeId: 'n_10_mx5av005', portId: 'out' }, to: { nodeId: 'n_15_mx5ayemh', portId: 'in' } },
  { id: 'e_6_mx5b07n9', from: { nodeId: 'n_18_mx5b03l0', portId: 'out' }, to: { nodeId: 'n_19_mx5b07n9', portId: 'in' } },
  { id: 'e_7_mx5b0i4k', from: { nodeId: 'n_19_mx5b07n9', portId: 'out' }, to: { nodeId: 'n_20_mx5b0i4k', portId: 'in' } },
  {
    id: 'e_9_mx5b2t7r', from: { nodeId: 'n_23_mx5b22pl', portId: 'out' }, to: { nodeId: 'n_27_mx5b2t7r', portId: 'in' },
    style: { route: 'orthogonal' },
  },
  {
    id: 'e_10_mx5b3aro', from: { nodeId: 'n_27_mx5b2t7r', portId: 'out' }, to: { nodeId: 'n_28_mx5b3aro', portId: 'in' },
    style: { route: 'orthogonal', line: 'dashed' },
  },
];

export function buildSampleCanvasDocument(): CanvasDocument {
  return {
    schemaVersion: CANVAS_SCHEMA_VERSION,
    // 用户手工调整后的最终示例：保持与库内 Ember-StartHere 一致。
    meta: { sampleVersion: 2 },
    nodes: NODES.map((node) => ({ ...node })),
    edges: EDGES.map((edge) => ({ ...edge, from: { ...edge.from }, to: { ...edge.to } })),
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