/**
 * 节点盒尺寸唯一事实来源（纯数据，零 DOM / 零 React）。
 *
 * `node-layout` 的 `nodeSizeOf` 与 `node-registry` 的 `width/height` 都从这里
 * 取值，避免「固定尺寸表」与「注册表尺寸」各写一份。本文件只 type-import
 * `#canvas-format`，可被任意层引用而不产生运行时环。
 */
import type { CanvasNodeType } from '#canvas-format';

export interface NodeBoxSize {
  readonly width: number;
  readonly height: number;
}

/** 全部节点类型的默认盒尺寸（世界单位，scale = 1 时即 CSS px）。 */
export const NODE_BOX_SIZE: Readonly<Record<CanvasNodeType, NodeBoxSize>> = Object.freeze({
  document: { width: 160, height: 96 },
  media: { width: 280, height: 180 },
  text: { width: 160, height: 96 },
  group: { width: 160, height: 96 },
  ai: { width: 360, height: 140 },
  prompt: { width: 280, height: 116 },
  split: { width: 264, height: 124 },
  merge: { width: 264, height: 100 },
  route: { width: 280, height: 128 },
  fetch: { width: 280, height: 128 },
  recall: { width: 420, height: 340 },
});

/** 尺寸固定、不可拖拽改变的节点种类。 */
export type FixedSizeNodeKind = 'ai' | 'prompt' | 'split' | 'merge' | 'route' | 'fetch' | 'recall';

export function isFixedSizeNodeKind(kind: string | undefined): kind is FixedSizeNodeKind {
  return (
    kind === 'ai' ||
    kind === 'prompt' ||
    kind === 'split' ||
    kind === 'merge' ||
    kind === 'route' ||
    kind === 'fetch' ||
    kind === 'recall'
  );
}