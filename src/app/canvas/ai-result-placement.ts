/**
 * AI 结果节点落位（纯几何，零 DOM / 零 React）。
 *
 * 规则：优先落在 AI 节点右侧一个间距处；右侧被占用时沿纵向让位——
 * 每次跳到所有阻塞节点的实际底边之下再加一个间距，不做固定步进的贴边试探。
 * 让位次数用尽仍无空位时显式失败，由调用方提示用户，不产生重叠或半成品。
 */
import { NODE_HEIGHT, NODE_WIDTH } from './node-layout.ts';

/** 结果节点按文本节点缺省尺寸参与占位计算。 */
export const AI_RESULT_NODE_WIDTH = NODE_WIDTH;
export const AI_RESULT_NODE_HEIGHT = NODE_HEIGHT;
/** 结果节点与右侧/上方阻塞节点之间的留白。 */
export const AI_RESULT_GAP = 48;
/** 纵向让位上限：防止病态画布上无限寻找。 */
const MAX_PLACEMENT_STEPS = 64;

export interface AiPlacementRect {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export type AiPlacementResult =
  | { readonly ok: true; readonly x: number; readonly y: number }
  | { readonly ok: false; readonly reason: 'no_space' };

function overlaps(x: number, y: number, rect: AiPlacementRect): boolean {
  return x < rect.x + rect.w && x + AI_RESULT_NODE_WIDTH > rect.x &&
    y < rect.y + rect.h && y + AI_RESULT_NODE_HEIGHT > rect.y;
}

/** 计算结果节点左上角坐标；源节点缺失或确实无空位都返回 no_space。 */
export function planAiResultPlacement(
  rects: readonly AiPlacementRect[],
  sourceNodeId: string,
): AiPlacementResult {
  const source = rects.find((rect) => rect.id === sourceNodeId);
  if (source === undefined) return { ok: false, reason: 'no_space' };

  const x = source.x + source.w + AI_RESULT_GAP;
  let y = source.y;
  for (let step = 0; step < MAX_PLACEMENT_STEPS; step += 1) {
    const blockers = rects.filter(
      (rect) => rect.id !== sourceNodeId && overlaps(x, y, rect),
    );
    if (blockers.length === 0) return { ok: true, x, y };
    y = Math.max(...blockers.map((rect) => rect.y + rect.h)) + AI_RESULT_GAP;
  }
  return { ok: false, reason: 'no_space' };
}