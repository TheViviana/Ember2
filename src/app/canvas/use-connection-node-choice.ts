/**
 * 拉线落空菜单的「新建并连边」选择。
 * 统一从菜单落点经节点注册表构造输入，不再逐类型堆叠近似回调。
 */
import { useCallback } from 'react';
import type { CanvasNodeInput, CanvasNodeType } from '#canvas-format';
import type { ConnectionMenuState } from './CanvasMenus.tsx';
import { documentTitleFromPath, nodeCreateContext } from './canvas-interactions.ts';
import { nodeTypeSpec, type NodeCreateExtra } from './node-registry.ts';

export interface ConnectionNodeChoice {
  /** 按注册表类型创建节点；菜单条目由注册表 `connection` 字段驱动。 */
  readonly chooseNode: (type: CanvasNodeType) => void;
  readonly chooseDoc: (path: string) => void;
}

interface ChoicePoint {
  readonly x: number;
  readonly y: number;
}

/** 经注册表构造节点输入；label 可选覆盖默认标题。 */
function buildNodeInput(
  type: CanvasNodeType,
  point: ChoicePoint,
  label?: string,
  extra?: NodeCreateExtra,
): CanvasNodeInput {
  const node = nodeTypeSpec(type).createInput(point, nodeCreateContext, extra);
  return label === undefined ? node : { ...node, label };
}

export function useConnectionNodeChoice(
  current: ConnectionMenuState | null,
  commit: (node: CanvasNodeInput) => void,
): ConnectionNodeChoice {
  const choose = useCallback(
    (build: (point: ChoicePoint) => CanvasNodeInput): void => {
      if (current === null) return;
      commit(build(current.worldPoint));
    },
    [commit, current],
  );

  const chooseNode = useCallback(
    (type: CanvasNodeType): void => {
      choose((point) => buildNodeInput(type, point));
    },
    [choose],
  );

  const chooseDoc = useCallback(
    (path: string): void => {
      choose((point) =>
        buildNodeInput('document', point, documentTitleFromPath(path), { docPath: path }),
      );
    },
    [choose],
  );

  return { chooseNode, chooseDoc };
}