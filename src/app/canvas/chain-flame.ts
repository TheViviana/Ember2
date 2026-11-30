/**
 * 手动走子：火焰沿单条连线推进的独立 Canvas 层（零 React、零 IPC）。
 *
 * 只负责"当前这一段"的视觉：travel 期间从 p0 推进到 p3，到达后转为端点余烬，
 * 成功后由调用方 stop() 淡出；失败时调用方先 hold() 让火焰停在断点。
 * 与常驻的 edge-pulse 光段互不复用，避免链路执行时整张画布一起抢戏。
 */
import type { ScreenEdge } from './edge-layout.ts';
import { sampleScreenEdge, sliceEdgeSample, type EdgeSample } from './edge-pulse.ts';
import { themeColors } from './canvas-palette.ts';
import type { Point, ViewportSize } from './viewport.ts';

export const CHAIN_FLAME_TRAVEL_MS = 460;
export const CHAIN_FLAME_SEGMENT_PX = 72;
export const CHAIN_FLAME_FADE_MS = 180;
const HOLD_RADIUS_PX = 3.2;
const HOLD_GLOW_RADIUS_PX = 10;

export function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  const inverse = 1 - clamped;
  return 1 - inverse * inverse * inverse;
}

/** 0..1 的推进比例；duration<=0 视为立即完成。 */
export function chainFlameProgress(elapsedMs: number, durationMs: number): number {
  if (durationMs <= 0) return 1;
  return easeOutCubic(elapsedMs / durationMs);
}

/** 当前可见的火焰段（弧长窗口），保证与 edge-pulse 相同的端点裁剪语义。 */
export function chainFlameSegment(
  sample: EdgeSample,
  progress: number,
  segmentPx: number = CHAIN_FLAME_SEGMENT_PX,
): readonly Point[] {
  const head = sample.length * Math.max(0, Math.min(1, progress));
  return sliceEdgeSample(sample, Math.max(0, head - segmentPx), head);
}

export interface ChainFlameLayer {
  readonly element: HTMLCanvasElement;
  resize(size: ViewportSize, dpr: number): void;
  /** 从连线起点推进到终点；到达或降级完成时 resolve(true)，找不到边 resolve(false)。 */
  start(edgeId: string, durationMs?: number): Promise<boolean>;
  /** 停在当前端点，保留微弱余烬。 */
  hold(): void;
  /** 淡出并清空。 */
  stop(): void;
  dispose(): void;
}

type Phase = 'idle' | 'travel' | 'hold' | 'fade';

export function createChainFlameLayer(
  className: string,
  readEdge: (edgeId: string) => ScreenEdge | null,
): ChainFlameLayer {
  const element = document.createElement('canvas');
  element.className = className;
  element.dataset.layer = 'chain-flame';
  element.setAttribute('aria-hidden', 'true');
  const context = element.getContext('2d');
  if (context === null) throw new Error('无法创建链路火焰 Canvas 2D 上下文');
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');

  let size: ViewportSize = { width: 1, height: 1 };
  let dpr = 1;
  let phase: Phase = 'idle';
  let edge: ScreenEdge | null = null;
  let sample: EdgeSample | null = null;
  let startedAt = 0;
  let duration = CHAIN_FLAME_TRAVEL_MS;
  let fadeAt = 0;
  let frame: number | null = null;
  let resolveTravel: ((reached: boolean) => void) | null = null;

  const clear = (): void => {
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    context.clearRect(0, 0, size.width, size.height);
  };

  const finishTravel = (): void => {
    phase = 'hold';
    startedAt = performance.now();
    const resolve = resolveTravel;
    resolveTravel = null;
    resolve?.(true);
  };

  const drawTravel = (elapsedMs: number): void => {
    if (edge === null) return;
    sample ??= sampleScreenEdge(edge);
    const progress = chainFlameProgress(elapsedMs, duration);
    const points = chainFlameSegment(sample, progress);
    if (points.length < 2) {
      if (progress >= 1) finishTravel();
      return;
    }
    const colors = themeColors();
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.beginPath();
    const first = points[0];
    if (first === undefined) return;
    context.moveTo(first.x, first.y);
    for (let index = 1; index < points.length; index += 1) {
      const point = points[index];
      if (point !== undefined) context.lineTo(point.x, point.y);
    }
    context.strokeStyle = colors.flameGlow;
    context.lineWidth = 9;
    context.stroke();
    context.strokeStyle = colors.flame;
    context.lineWidth = 2.4;
    context.stroke();
    if (progress >= 1) finishTravel();
  };

  const drawHold = (elapsedMs: number, alpha = 1): void => {
    if (edge === null) return;
    const colors = themeColors();
    const end = edge.straight || edge.points === undefined ? edge.p3 : (edge.points.at(-1) ?? edge.p3);
    const pulse = 0.55 + 0.25 * Math.sin(elapsedMs / 240);
    context.beginPath();
    context.arc(end.x, end.y, HOLD_GLOW_RADIUS_PX, 0, Math.PI * 2);
    context.fillStyle = colors.flameGlow;
    context.globalAlpha = pulse * alpha;
    context.fill();
    context.beginPath();
    context.arc(end.x, end.y, HOLD_RADIUS_PX, 0, Math.PI * 2);
    context.fillStyle = colors.flame;
    context.globalAlpha = Math.min(1, pulse + 0.2) * alpha;
    context.fill();
    context.globalAlpha = 1;
  };

  const step = (timestamp: number): void => {
    frame = null;
    if (phase === 'idle') return;
    clear();
    const elapsed = Math.max(0, timestamp - startedAt);
    if (phase === 'travel') {
      drawTravel(elapsed);
    } else if (phase === 'hold') {
      drawHold(elapsed);
    } else if (phase === 'fade') {
      const ratio = Math.min(1, Math.max(0, (timestamp - fadeAt) / CHAIN_FLAME_FADE_MS));
      drawHold(timestamp, 1 - ratio);
      if (ratio >= 1) {
        phase = 'idle';
        edge = null;
        sample = null;
        clear();
        return;
      }
    }
    frame = requestAnimationFrame(step);
  };

  const schedule = (): void => {
    if (frame === null && phase !== 'idle') frame = requestAnimationFrame(step);
  };

  return {
    element,
    resize(next, nextDpr): void {
      size = next;
      dpr = Math.max(1, nextDpr);
      const width = Math.max(1, Math.round(next.width * dpr));
      const height = Math.max(1, Math.round(next.height * dpr));
      if (element.width !== width) element.width = width;
      if (element.height !== height) element.height = height;
      clear();
      if (phase === 'hold') drawHold(0);
    },
    start(edgeId, durationMs = CHAIN_FLAME_TRAVEL_MS): Promise<boolean> {
      const next = readEdge(edgeId);
      if (next === null) return Promise.resolve(false);
      resolveTravel?.(false);
      resolveTravel = null;
      edge = next;
      sample = null;
      clear();
      if (motion.matches) {
        // 降低动效：不推进，直接在终点亮起余烬。
        phase = 'hold';
        startedAt = performance.now();
        drawHold(0);
        schedule();
        return Promise.resolve(true);
      }
      phase = 'travel';
      duration = Math.max(1, durationMs);
      startedAt = performance.now();
      schedule();
      return new Promise<boolean>((resolve) => {
        resolveTravel = resolve;
      });
    },
    hold(): void {
      if (phase === 'travel') finishTravel();
      if (phase === 'idle' || phase === 'fade') return;
      phase = 'hold';
      startedAt = performance.now();
      schedule();
    },
    stop(): void {
      if (phase === 'idle' || phase === 'fade') return;
      phase = 'fade';
      fadeAt = performance.now();
      schedule();
    },
    dispose(): void {
      phase = 'idle';
      if (frame !== null) cancelAnimationFrame(frame);
      frame = null;
      resolveTravel?.(false);
      resolveTravel = null;
      element.remove();
    },
  };
}