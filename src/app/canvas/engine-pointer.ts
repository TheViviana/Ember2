/**
 * CanvasEngine 的指针交互层：pointerdown/move/up/cancel/leave、命中缓存、
 * 缩放热区与屏幕坐标换算。
 *
 * 纯物理搬迁自 engine.ts，行为与原实现一致：
 * - 命中缓存按 draw 帧号失效（beginFrame 由 draw 每帧调用）；
 * - 节点拖拽只在 pointerup 交给 engine 的 applyEffects 写文档；
 * - 媒体控件区（data-media-player）与节点内置控件（data-node-control）按压让给控件。
 */
import {
  isMediaChromePress,
  reduceInteraction,
  type CanvasHitTarget,
  type CanvasPortHit,
  type InteractionEffect,
  type InteractionState,
} from './interaction.ts';
import {
  hitTestNodes,
  hitTestPortAt,
  isFixedSizeNodeKind,
  marqueeNodeIds,
  nodeScreenRect,
  type CanvasNodeView,
} from './node-layout.ts';
import type { EdgeHit } from './edge-layout.ts';
import type { NodeLayer } from './node-layer.ts';
import type { Point, ViewportTransform } from './viewport.ts';
import { RESIZE_HANDLE_HIT } from './consts.ts';
import { cursorForResizeDir, resolveResizeZone, type ResizeDir } from './resize-math.ts';
import type { CanvasEngineTelemetry } from './engine-telemetry.ts';

/** 指针层从 engine 读取的状态与动作（组合而非继承，公开 API 不变）。 */
export interface PointerControllerDeps {
  readonly host: HTMLElement;
  readonly nodes: NodeLayer;
  readonly telemetry: CanvasEngineTelemetry;
  isMounted(): boolean;
  isInteractionLocked(): boolean;
  isReadOnly(): boolean;
  getInteraction(): InteractionState;
  setInteraction(state: InteractionState): void;
  getNodeViews(): readonly CanvasNodeView[];
  getTransform(): ViewportTransform;
  applyEffects(effects: readonly InteractionEffect[]): void;
  finishInitialFit(): void;
  hitTestEdge(point: Point): EdgeHit | null;
}

/** CR-20261121-48：媒体画面单击切换播放。pointerup 属于用户激活事件，play() 可正常启动。 */
function toggleMediaPlayback(media: HTMLMediaElement): void {
  if (!media.paused) {
    media.pause();
    return;
  }
  const started: Promise<void> | undefined = media.play();
  // 解码/加载失败由元素自身 error 事件回退为占位，这里只吞掉未处理的 Promise 拒绝。
  void started?.catch(() => undefined);
}

export class CanvasPointerController {
  private activePointerId: number | null = null;
  /** CR-20261121-48：媒体画面按压快照。press 落在播放器画面（非控件条）时记录，
   *  pointerup 位移未超阈值即视为单击，由画布层切换播放/暂停（pointerdown 的
   *  preventDefault + pointer capture 会吞掉原生 click，不能依赖原生播放封面按钮）。 */
  private mediaPress: {
    readonly player: HTMLMediaElement;
    readonly x: number;
    readonly y: number;
    moved: boolean;
  } | null = null;
  /** CR-20261121-45 项4：最近悬停节点 id；只在变化时下发 hover 状态。 */
  private lastHoverNodeId: string | null = null;
  private spaceDown = false;
  /** H4：命中结果短时缓存，同一帧内 pointermove / hover / 光标复用同一结果。 */
  private frameSeq = 0;
  private hitCache: { frame: number; point: Point; result: CanvasHitTarget } | null = null;

  private readonly deps: PointerControllerDeps;

  constructor(deps: PointerControllerDeps) {
    this.deps = deps;
  }

  /** draw 每帧开头调用：命中缓存跨帧失效。 */
  beginFrame(): void {
    this.frameSeq += 1;
  }

  setSpaceDown(down: boolean): void {
    this.spaceDown = down;
  }

  hasActiveGesture(): boolean {
    return this.deps.getInteraction().gesture !== null;
  }

  /** 有指针按下（用于右键菜单等入口拦截进行中的手势）。 */
  isPointerActive(): boolean {
    return this.activePointerId !== null;
  }

  /** 外部文档替换时清空活动指针（不主动 release capture，与原实现一致）。 */
  resetActivePointer(): void {
    this.activePointerId = null;
  }

  localPoint(event: PointerEvent | WheelEvent): Point {
    const rect = this.deps.host.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  /** 公开命中入口：供 pointermove、hover 与浏览器基准共用。 */
  hitTest(point: Point): CanvasHitTarget {
    return this.hitTarget(point);
  }

  hitTarget(point: Point, allowResize = false): CanvasHitTarget {
    if (
      !allowResize &&
      this.hitCache !== null &&
      this.hitCache.frame === this.frameSeq &&
      this.hitCache.point.x === point.x &&
      this.hitCache.point.y === point.y
    ) {
      return this.hitCache.result;
    }
    const result = this.hitTargetUncached(point, allowResize);
    if (!allowResize) this.hitCache = { frame: this.frameSeq, point, result };
    return result;
  }

  private hitTargetUncached(point: Point, allowResize = false): CanvasHitTarget {
    const started = performance.now();
    try {
      // CR-20261119-11：8 方向缩放 zone 优先于端口/节点命中。
      if (allowResize) {
        const zone = this.hitResizeHandle(point);
        if (zone !== null) return { kind: 'resize', id: zone.id, direction: zone.dir };
      }
      // C0-D：port 在 node 和 edge 前查，因为端口在节点边缘上。
      const port = this.hitTestPort(point);
      if (port !== null) return { kind: 'port', port };
      const node = hitTestNodes(this.deps.getNodeViews(), this.deps.getTransform(), point);
      if (node !== null) return { kind: 'node', id: node.id };
      const edge = this.deps.hitTestEdge(point);
      return edge === null ? { kind: 'blank' } : { kind: 'edge', id: edge.edgeId };
    } finally {
      this.deps.telemetry.recordHitTest(performance.now() - started);
    }
  }

  /** CR-20261119-11：8 方向无边框缩放 zone；只读/多选不命中；端口 zone 让给 hitTarget 的 port 分支。 */
  private hitResizeHandle(point: Point): { readonly id: string; readonly dir: ResizeDir } | null {
    if (this.deps.isReadOnly()) return null;
    const selection = this.deps.getInteraction().selection.nodes;
    if (selection.size !== 1) return null;
    const id = [...selection][0];
    if (id === undefined) return null;
    const node = this.deps.getNodeViews().find((item) => item.id === id);
    if (node === undefined) return null;
    // 用户 2026-11-23：AI / 提示词节点尺寸固定，不提供缩放手柄。
    if (isFixedSizeNodeKind(node.kind)) return null;
    const rect = nodeScreenRect(node, this.deps.getTransform());
    const zone = resolveResizeZone(rect, point, RESIZE_HANDLE_HIT);
    if (zone.dir === null) return null;  // 端口 zone 或无 zone
    return { id, dir: zone.dir };
  }

  /** CR-20261119-11：8 方向光标。hover 时按 resolveResizeZone 拿方向，拖拽时按 gesture.direction。 */
  private updateResizeCursor(point: Point | null, allowHover: boolean): void {
    const gesture = this.deps.getInteraction().gesture;
    if (gesture !== null && gesture.kind === 'resize') {
      this.deps.host.style.cursor = cursorForResizeDir(gesture.direction);
      return;
    }
    if (allowHover && gesture === null && point !== null) {
      const zone = this.hitResizeHandle(point);
      if (zone !== null) {
        this.deps.host.style.cursor = cursorForResizeDir(zone.dir);
        return;
      }
    }
    this.deps.host.style.cursor = '';
  }

  /** C0-D：默认端口位置（in 左 / out 右），热区 ±PORT_HALF_HIT。 */
  hitTestPort(point: Point): CanvasPortHit | null {
    return hitTestPortAt(this.deps.getNodeViews(), this.deps.getTransform(), point);
  }

  /** CR-20261121-45 项4：命中最上层节点（屏幕矩形包含点）。 */
  private hitNode(point: Point): CanvasNodeView | null {
    const nodes = this.deps.getNodeViews();
    for (let i = nodes.length - 1; i >= 0; i--) {
      const node = nodes[i];
      if (node === undefined) continue;
      const rect = nodeScreenRect(node, this.deps.getTransform());
      if (point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom) {
        return node;
      }
    }
    return null;
  }

  /**
   * CR-20261121-46：媒体播放控件区命中（DOM 提取部分，纯判定在 interaction.isMediaChromePress）。
   * node-layer 在控件区标 `data-media-player`：视频在 `<video>` 元素上（只让出底部
   * 控件条），CR-20261121-56 起音频在自定义控件条容器上（条形区域整行让位）。
   * 命中 → 控件接管（不建手势/不捕获/不 preventDefault）；其余放行给画布手势。
   */
  private isMediaChromePress(event: PointerEvent): boolean {
    const region = this.mediaPlayerRegion(event);
    if (region === null) return false;
    const kind = region.getAttribute('data-media-player');
    const rect = region.getBoundingClientRect();
    // width/height 全 0 = 测试假 DOM 或未布局元素，视为拿不到 rect。
    const hasRect = rect.width > 0 || rect.height > 0;
    return isMediaChromePress(
      kind,
      hasRect ? { top: rect.top, bottom: rect.bottom } : null,
      event.clientY,
    );
  }

  /** 事件目标所在的控件区元素（node-layer 的 data-media-player 标记；任意元素）。 */
  private mediaPlayerRegion(event: PointerEvent): Element | null {
    const target = event.target;
    if (!(target instanceof Element)) return null;
    return target.closest('[data-media-player]');
  }

  /** CR-48 视频画面本体的待单击判定：仍是 HTMLMediaElement 能力判定（音频条容器会被排除）。 */
  private mediaPlayerElement(event: PointerEvent): HTMLMediaElement | null {
    const region = this.mediaPlayerRegion(event);
    if (region === null) return null;
    // 用能力判定代替 HTMLMediaElement instanceof：无 DOM 全局的测试环境安全。
    return typeof (region as Partial<HTMLMediaElement>).play === 'function'
      ? (region as HTMLMediaElement)
      : null;
  }

  readonly onPointerDown = (event: PointerEvent): void => {
    if (
      !this.deps.isMounted() ||
      this.deps.isInteractionLocked() ||
      this.activePointerId !== null ||
      (event.button !== 0 && event.button !== 1)
    ) {
      return;
    }
    this.deps.finishInitialFit();
    // CR-20261121-46：控件区按压交给原生播放控件；必须在 preventDefault 之前早退。
    if (this.isMediaChromePress(event)) {
      this.mediaPress = null;
      return;
    }
    // CR-20261121-59：节点内置控件（提示词 ▶ 开始钮等，data-node-control 标记）——
    // 按压让给控件自身：不早退会建节点拖拽手势，click 被手势吞掉、按钮失灵。
    if (event.target instanceof Element && event.target.closest('[data-node-control]') !== null) {
      return;
    }
    // CR-20261121-48：画面本体按压记为「待单击」，pointerup 未拖拽时切换播放。
    const player = event.button === 0 ? this.mediaPlayerElement(event) : null;
    this.mediaPress =
      player === null
        ? null
        : { player, x: event.clientX, y: event.clientY, moved: false };
    const started = performance.now();
    try {
      event.preventDefault();
      this.deps.host.focus({ preventScroll: true });
      const point = this.localPoint(event);
      const pan = event.button === 1 || (event.button === 0 && this.spaceDown);
      const allowResize =
        event.button === 0 &&
        !event.shiftKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey;
      const target: CanvasHitTarget = pan ? { kind: 'blank' } : this.hitTarget(point, allowResize);
      if (target.kind === 'node') {
        this.deps.telemetry.beginNodeDrag();
      }
      const result = reduceInteraction(this.deps.getInteraction(), {
        type: 'pointerDown',
        point,
        button: event.button,
        shiftKey: event.shiftKey,
        toggleKey: event.metaKey || event.ctrlKey,
        altKey: event.altKey,
        pan,
        target,
        nodes: this.deps.getNodeViews(),
        readOnly: this.deps.isReadOnly(),
      });
      this.deps.setInteraction(result.state);
      this.deps.applyEffects(result.effects);
      this.updateResizeCursor(point, false);
      this.activePointerId = event.pointerId;
      this.deps.host.setPointerCapture(event.pointerId);
    } finally {
      this.deps.telemetry.addInput(performance.now() - started);
    }
  };

  readonly onPointerMove = (event: PointerEvent): void => {
    if (!this.deps.isMounted()) return;
    const point = this.localPoint(event);
    if (event.pointerId !== this.activePointerId) {
      if (this.activePointerId === null && !this.deps.isInteractionLocked()) {
        this.updateResizeCursor(point, true);
        // CR-20261121-45 项4：悬停节点 → 端口圆点显现（仅 hover 集变化时下发）
        const node = this.hitNode(point);
        const hoverId = node?.id ?? null;
        if (hoverId !== this.lastHoverNodeId) {
          this.lastHoverNodeId = hoverId;
          this.deps.nodes.setHoverNode(hoverId);
        }
      }
      return;
    }
    if (this.lastHoverNodeId !== null) {
      this.lastHoverNodeId = null;
      this.deps.nodes.setHoverNode(null);
    }
    // 媒体画面按压超过 3px 视为拖拽，pointerup 不再触发播放切换。
    const press = this.mediaPress;
    if (press !== null && !press.moved) {
      const dx = event.clientX - press.x;
      const dy = event.clientY - press.y;
      if (dx * dx + dy * dy > 9) press.moved = true;
    }
    const started = performance.now();
    try {
      const nodeDrag = this.deps.getInteraction().gesture?.kind === 'node';
      const result = reduceInteraction(this.deps.getInteraction(), {
        type: 'pointerMove',
        point,
        scale: this.deps.getTransform().scale,
        // C0-D：连线过程中实时检查指针下方是否有端口。
        target: this.hitTarget(point),
      });
      this.deps.setInteraction(result.state);
      this.deps.applyEffects(result.effects);
      this.updateResizeCursor(point, false);
      if (nodeDrag) this.deps.telemetry.markDragFrame();
    } finally {
      this.deps.telemetry.addInput(performance.now() - started);
    }
  };

  readonly onPointerUp = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) return;
    const mediaPress = this.mediaPress;
    this.mediaPress = null;
    const started = performance.now();
    const nodeDrag = this.deps.getInteraction().gesture?.kind === 'node';
    try {
      const gesture = this.deps.getInteraction().gesture;
      const point = this.localPoint(event);
      const marquee = gesture?.kind === 'marquee' && gesture.active
        ? marqueeNodeIds(
            this.deps.getNodeViews(),
            this.deps.getTransform(),
            {
              left: Math.min(gesture.start.x, point.x),
              top: Math.min(gesture.start.y, point.y),
              right: Math.max(gesture.start.x, point.x),
              bottom: Math.max(gesture.start.y, point.y),
            },
          )
        : [];
      const editorWindowId = document
        .elementFromPoint(event.clientX, event.clientY)
        ?.closest<HTMLElement>('[data-editor-window-id]')?.dataset.editorWindowId;
      const result = reduceInteraction(this.deps.getInteraction(), {
        type: 'pointerUp',
        point,
        scale: this.deps.getTransform().scale,
        target: this.hitTarget(point),
        marqueeNodeIds: marquee,
        ...(gesture?.kind === 'node' && editorWindowId !== undefined
          ? {
              editorDrop: {
                windowId: editorWindowId,
                clientPoint: { x: event.clientX, y: event.clientY },
              },
            }
          : {}),
      });
      this.deps.setInteraction(result.state);
      this.deps.applyEffects(result.effects);
      // CR-20261121-48：画面单击（未拖拽）切换播放/暂停；拖拽节点不触发。
      if (mediaPress !== null && !mediaPress.moved) toggleMediaPlayback(mediaPress.player);
      this.updateResizeCursor(point, !this.deps.isInteractionLocked());
      if (nodeDrag) this.deps.telemetry.markDragFrame();
    } finally {
      this.deps.telemetry.addInput(performance.now() - started);
      if (nodeDrag) this.deps.telemetry.endNodeDrag();
      this.releasePointer(event.pointerId);
    }
  };

  /**
   * 2026-11-23：host 的 pointerup 没收到（指针在画布 DOM 外松开）时的兜底。
   * host 已处理时 activePointerId 已在 releasePointer 中清空，这里直接跳过。
   */
  readonly onWindowPointerUp = (event: PointerEvent): void => {
    if (!this.deps.isMounted() || event.pointerId !== this.activePointerId) return;
    if (this.deps.getInteraction().gesture?.kind !== 'connection') return;
    const point = this.localPoint(event);
    const result = reduceInteraction(this.deps.getInteraction(), {
      type: 'pointerUp',
      point,
      scale: this.deps.getTransform().scale,
      target: { kind: 'blank' },
    });
    this.deps.setInteraction(result.state);
    this.deps.applyEffects(result.effects);
    this.releasePointer(event.pointerId);
  };

  readonly onPointerCancel = (event: PointerEvent): void => {
    if (event.pointerId !== this.activePointerId) return;
    this.cancelGesture();
    this.releasePointer(event.pointerId);
  };

  readonly onPointerLeave = (): void => {
    // 空闲离开即还原；resize 捕获指针期间即使移出热区也保持 nwse-resize。
    this.updateResizeCursor(null, false);
    // 用户 2026-11-24：指针离画布后不再有 move 事件把 hover 清掉，显式复位，
    // 否则最后悬停节点的端口常亮（data-hover 与拖拽悬停同款式）。
    if (this.lastHoverNodeId !== null) {
      this.lastHoverNodeId = null;
      this.deps.nodes.setHoverNode(null);
    }
  };

  private releasePointer(pointerId: number): void {
    if (this.deps.host.hasPointerCapture(pointerId)) this.deps.host.releasePointerCapture(pointerId);
    this.activePointerId = null;
  }

  /** @internal CR-20261119-13：命令总线可调用；暴露给 CanvasViewController 委托层。 */
  cancelGesture(): void {
    this.mediaPress = null;
    const nodeDrag = this.deps.getInteraction().gesture?.kind === 'node';
    const result = reduceInteraction(this.deps.getInteraction(), { type: 'cancel' });
    this.deps.setInteraction(result.state);
    this.deps.applyEffects(result.effects);
    this.updateResizeCursor(null, false);
    if (nodeDrag) {
      this.deps.telemetry.cancelNodeDrag();
    }
    if (this.activePointerId !== null && this.deps.host.hasPointerCapture(this.activePointerId)) {
      this.deps.host.releasePointerCapture(this.activePointerId);
    }
    this.activePointerId = null;
  }
}
