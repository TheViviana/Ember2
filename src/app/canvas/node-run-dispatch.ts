/**
 * M3-pre：节点运行入口按类型分派。
 *
 * 只负责把点击转给对应 runner；未接入的类型返回 false，不产生副作用。
 * fetch 在 M3-node 接入时在这里加分支，避免 engine 继续膨胀 route 专用选项。
 */
import type { CanvasNodeType } from '#canvas-format';

export interface NodeRunHandlers {
  readonly route?: (id: string) => void;
  readonly fetch?: (id: string) => void;
}

export function dispatchNodeRun(
  type: CanvasNodeType,
  id: string,
  handlers: NodeRunHandlers,
): boolean {
  if (type === 'route') {
    const run = handlers.route;
    if (run === undefined) return false;
    run(id);
    return true;
  }
  if (type === 'fetch') {
    const run = handlers.fetch;
    if (run === undefined) return false;
    run(id);
    return true;
  }
  return false;
}