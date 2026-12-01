/**
 * M3-pre：节点运行入口按类型分派。
 *
 * 只负责把点击转给对应 runner；未接入的类型返回 false，不产生副作用。
 * fetch 在 M3-node 接入时在这里加分支，避免 engine 继续膨胀 route 专用选项。
 */
import type { CanvasNodeType } from '#canvas-format';
import { nodeTypeSpec } from './node-registry.ts';

export interface NodeRunHandlers {
  readonly route?: (id: string) => void;
  readonly fetch?: (id: string) => void;
  readonly recall?: (id: string) => void;
}

export function dispatchNodeRun(
  type: CanvasNodeType,
  id: string,
  handlers: NodeRunHandlers,
): boolean {
  // 全部类型由注册表 runKind 驱动，不再有逐类型后备分支。
  const spec = nodeTypeSpec(type);
  if (spec.runKind === 'fetch') {
    const run = handlers.fetch;
    if (run === undefined) return false;
    run(id);
    return true;
  }
  if (spec.runKind === 'route') {
    const run = handlers.route;
    if (run === undefined) return false;
    run(id);
    return true;
  }
  if (spec.runKind === 'recall') {
    const run = handlers.recall;
    if (run === undefined) return false;
    run(id);
    return true;
  }
  return false;
}