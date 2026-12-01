/**
 * CanvasEngine 的遥测采样：帧分档计时、拖拽输入/绘制耗时、命中耗时环形缓冲。
 *
 * 纯物理搬迁自 engine.ts，行为与原实现一致：
 * - hitTestSamples 与 dragJsSamples 均走固定容量环（telemetry-ring），长期运行不无限增长；
 * - dragJsSamples 只在「节点拖拽帧」落定后记录一次（输入回调 JS + draw JS）；
 * - frameState 由 draw / applyTransform 共享，getFrameStats 只读快照。
 */
import { createFrameState, type CanvasFrameStats, type FrameState } from './frame-state.ts';
import { pushSample, TELEMETRY_MAX_SAMPLES } from './telemetry-ring.ts';

export interface CanvasDragTelemetry {
  /** 节点拖拽输入对应的绘制帧：输入回调 JS + draw JS，单位 ms。 */
  readonly dragJsSamples: readonly number[];
  /** 每次 hitTarget 的端口→节点→连线命中总耗时，单位 ms。 */
  readonly hitTestSamples: readonly number[];
  readonly dragFrames: number;
}

export class CanvasEngineTelemetry {
  /** 分档计时（grid/world/edges/nodes）与退化帧计数；draw 与 applyTransform 共用。 */
  readonly frameState: FrameState = createFrameState();

  private dragMeasuring = false;
  private dragInputMs = 0;
  private dragFramePending = false;
  private readonly dragJsSamples: number[] = [];
  private readonly hitTestSamples: number[] = [];

  /** pointerdown 命中节点：开始累计拖拽输入耗时。 */
  beginNodeDrag(): void {
    this.dragMeasuring = true;
    this.dragInputMs = 0;
  }

  /** pointerdown/move/up 的输入回调耗时；非拖拽期不计入。 */
  addInput(ms: number): void {
    if (this.dragMeasuring) this.dragInputMs += ms;
  }

  /** 本帧是节点拖拽帧：draw 结束时采样 dragJs。 */
  markDragFrame(): void {
    this.dragFramePending = true;
  }

  /** pointerup 收尾：停止累计拖拽输入。 */
  endNodeDrag(): void {
    this.dragMeasuring = false;
  }

  /** 手势取消：保留一次拖拽帧采样，停止累计输入。 */
  cancelNodeDrag(): void {
    this.dragFramePending = true;
    this.dragMeasuring = false;
  }

  recordHitTest(ms: number): void {
    pushSample(this.hitTestSamples, ms, TELEMETRY_MAX_SAMPLES);
  }

  /** draw 收尾：若本帧是拖拽帧，记录「输入 JS + draw JS」。 */
  recordDraw(drawMs: number): void {
    if (!this.dragFramePending) return;
    pushSample(this.dragJsSamples, this.dragInputMs + drawMs, TELEMETRY_MAX_SAMPLES);
    this.dragInputMs = 0;
    this.dragFramePending = false;
  }

  getFrameStats(): CanvasFrameStats {
    return this.frameState.getStats();
  }

  getDragTelemetry(): CanvasDragTelemetry {
    return {
      dragJsSamples: [...this.dragJsSamples],
      hitTestSamples: [...this.hitTestSamples],
      dragFrames: this.dragJsSamples.length,
    };
  }
}
