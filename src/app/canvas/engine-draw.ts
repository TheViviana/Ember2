/**
 * CanvasEngine 的渲染编排：一帧内 grid → nodes → edges → highlight 的顺序。
 *
 * 纯物理搬迁自 engine.ts，行为与原 draw() 一致：
 * - grid 只在失效时重绘（Canvas 2D 背景是绘制时快照）；
 * - nodes 在 setNodes 之后才执行测量，autoH 变化的节点并入本帧往返算端点；
 * - 初始适配发生在测量之后、屏幕连线之前；
 * - 帧尾统一结算 frameState 与拖拽采样。
 */
import { drawGrid, type GridPalette } from './grid.ts';
import {
  planEdgeDraw,
  type CanvasEdgeView,
  type EdgeDrawWarning,
  type ScreenEdge,
} from './edge-layout.ts';
import type { EdgeLayer } from './edge-layer.ts';
import type { EdgePulseLayer } from './edge-pulse.ts';
import type { GridInvalidation } from './frame-state.ts';
import type { CanvasSelection } from './interaction.ts';
import type { CanvasNodeView } from './node-layout.ts';
import type { NodeLayer } from './node-layer.ts';
import { shouldSyncNodeLayer } from './node-sync.ts';
import type { ViewportSize, ViewportTransform } from './viewport.ts';
import type { CanvasEngineTelemetry } from './engine-telemetry.ts';

/** 一帧绘制所需引擎状态与动作；由 engine 以组合方式提供。 */
export interface DrawContext {
  readonly ctx: CanvasRenderingContext2D;
  readonly nodes: NodeLayer;
  readonly edges: EdgeLayer;
  readonly pulse: EdgePulseLayer;
  readonly highlight: EdgeLayer;
  readonly gridInvalidation: GridInvalidation;
  readonly telemetry: CanvasEngineTelemetry;
  readonly dirtyNodeIds: Set<string>;
  readonly pendingMeasureIds: Set<string>;
  readonly pendingAutoEdgeIds: Set<string>;
  /** 帧号 +1：指针命中缓存据此跨帧失效。 */
  beginFrame(): void;
  /** 每次 resize 会重读 dpr，绘制时必须取当前值。 */
  getDpr(): number;
  getTransform(): ViewportTransform;
  getSize(): ViewportSize;
  getNodeViews(): readonly CanvasNodeView[];
  getEdgeViews(): readonly CanvasEdgeView[];
  getScreenEdges(): readonly ScreenEdge[];
  getSelection(): CanvasSelection;
  getGridPalette(): GridPalette;
  isNodeLayerDirty(): boolean;
  setNodeLayerDirty(dirty: boolean): void;
  setEdgeWarning(warning: EdgeDrawWarning | null): void;
  updateScreenEdges(movedNodeIds: ReadonlySet<string>): boolean;
  syncDocPreviews(): void;
  syncPortHighlight(): void;
  applyInitialFit(): void;
}

export function drawCanvas(context: DrawContext): void {
  context.beginFrame();
  const drawStarted = performance.now();
  context.syncDocPreviews();
  let gridMs = 0;
  const gridDrawn = context.gridInvalidation.consume();
  if (gridDrawn) {
    const gridStart = performance.now();
    context.ctx.setTransform(context.getDpr(), 0, 0, context.getDpr(), 0, 0);
    drawGrid(
      context.ctx,
      context.getTransform(),
      context.getSize(),
      context.getDpr(),
      context.getGridPalette(),
    );
    gridMs = performance.now() - gridStart;
  }

  context.syncPortHighlight();
  const movedNodeIds = new Set(context.dirtyNodeIds);
  // CR-20261119-09：nodeLayerDirty 让非空→空 场景也触发 setNodes([])，清 node-layer ghost。
  if (shouldSyncNodeLayer(context.isNodeLayerDirty(), movedNodeIds.size)) {
    // C2：视图整体重建（nodeLayerDirty）时走全量；仅少数节点 dirty 时只重绘这些节点。
    const dirty = context.isNodeLayerDirty() ? undefined : movedNodeIds;
    context.telemetry.frameState.measureNodes(() => {
      context.nodes.setNodes(
        context.getNodeViews(),
        context.getTransform(),
        context.getSize(),
        dirty,
      );
    });
    // 只有 setNodes 成功后才复位；抛错时保留 dirty，让下一帧重试。
    context.setNodeLayerDirty(false);
  }

  // CR-20261119-12：测量相位——独立于 shouldSyncNodeLayer，pending 非空就必跑。
  // 字体加载 / 仅元数据到达 这些路径没有 dirty，这里也能消费 pendingMeasureIds。
  if (context.pendingMeasureIds.size > 0) {
    const toMeasure = context.pendingMeasureIds;
    context.telemetry.frameState.measureNodes(() => {
      context.nodes.measure(toMeasure);
    });
    context.pendingMeasureIds.clear();
  }

  // CR-20261119-12：autoH 变化的 id 并入本帧 movedNodeIds——不拖到下一帧。
  if (context.pendingAutoEdgeIds.size > 0) {
    for (const id of context.pendingAutoEdgeIds) movedNodeIds.add(id);
    context.pendingAutoEdgeIds.clear();
  }

  // CR-20261122-63：autoH 已合入 nodeViews，先适配再用新 transform 计算连线。
  context.applyInitialFit();

  const edgeStart = performance.now();
  const degenerated = context.updateScreenEdges(movedNodeIds);
  const plan = planEdgeDraw(context.getScreenEdges(), context.getSize());
  context.edges.draw(plan);
  context.pulse.setEdges(plan.edges);
  context.setEdgeWarning(plan.warning);
  context.highlight.drawSelectionHighlight(
    context.getScreenEdges(),
    context.getEdgeViews(),
    context.getSelection(),
  );
  const edgeMs = performance.now() - edgeStart;

  context.dirtyNodeIds.clear();
  context.telemetry.frameState.completeFrame(gridMs, edgeMs, gridDrawn, degenerated);
  context.telemetry.recordDraw(performance.now() - drawStarted);
}
