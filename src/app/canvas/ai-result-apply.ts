/**
 * AI / 汇总结果落地（依赖注入，零 React）。
 *
 * - append：结果写入新建文本节点，并以 AI 节点 out → 新节点 in 连线接上；
 *   addNode + addEdge 作为同一批命令原子提交，连线失败则整批不应用，不留半成品。
 * - label / document：merge 等既有输出路径沿用条件写与预览失效。
 */
import type { CanvasCommand } from '#canvas-format';
import type { CanvasNodeView } from './node-layout.ts';
import { nodeSizeOf } from './node-layout.ts';
import { createUpdateLabelCommand, makeEdgeId, makeNodeId } from './canvas-interactions.ts';
import { planAiResultPlacement } from './ai-result-placement.ts';
import type { AiRunApplyResult, AiRunOutput } from './ai-node-run.ts';

export type AiDocWriteResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'dirty' | 'conflict' | 'io'; readonly error?: unknown };

export interface AiResultApplyDeps {
  readonly getNodeViews: () => readonly CanvasNodeView[];
  readonly isReadOnly: () => boolean;
  readonly executeCommands: (commands: readonly CanvasCommand[]) => boolean;
  readonly writeDocText: (
    path: string,
    text: string,
    expectedSha: string,
  ) => Promise<AiDocWriteResult>;
  readonly invalidateDocPreview: (path: string) => void;
  readonly refreshViews: () => void;
}

export async function applyAiRunOutput(
  deps: AiResultApplyDeps,
  output: AiRunOutput,
): Promise<AiRunApplyResult> {
  if (output.kind === 'append') {
    if (deps.isReadOnly()) return { ok: false, reason: 'readonly' };
    const rects = deps.getNodeViews().map((view) => {
      const size = nodeSizeOf(view);
      return { id: view.id, x: view.x, y: view.y, w: size.w, h: size.h };
    });
    const placement = planAiResultPlacement(rects, output.sourceNodeId);
    if (!placement.ok) return { ok: false, reason: 'space' };
    const nodeId = makeNodeId();
    const commands: CanvasCommand[] = [
      {
        kind: 'addNode',
        node: {
          id: nodeId,
          x: placement.x,
          y: placement.y,
          type: 'text',
          label: output.text,
          // 来源标记：链识别据此穿透「A → 结果文本 → B」，人可改正文但来源不变。
          meta: { generatedBy: output.sourceNodeId, generatedAt: new Date().toISOString() },
        },
      },
      {
        kind: 'addEdge',
        edge: {
          id: makeEdgeId(),
          from: { nodeId: output.sourceNodeId, portId: 'out' },
          to: { nodeId, portId: 'in' },
        },
      },
    ];
    if (!deps.executeCommands(commands)) {
      return { ok: false, reason: deps.isReadOnly() ? 'readonly' : 'command' };
    }
    return { ok: true, nodeId };
  }
  if (output.kind === 'label') {
    const ok = deps.executeCommands([createUpdateLabelCommand(output.nodeId, output.text)]);
    return ok ? { ok: true } : { ok: false, reason: deps.isReadOnly() ? 'readonly' : 'command' };
  }
  try {
    const result = await deps.writeDocText(output.docPath, output.text, output.expectedSha);
    if (!result.ok) {
      return result.reason === 'dirty'
        ? { ok: false, reason: 'dirty' }
        : { ok: false, reason: 'failed', error: result.error };
    }
    deps.invalidateDocPreview(output.docPath);
    deps.refreshViews();
    return { ok: true };
  } catch (error: unknown) {
    return { ok: false, reason: 'failed', error };
  }
}