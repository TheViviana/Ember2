/**
 * 节点类型注册表（D4 全量）。
 *
 * 所有 11 种画布节点都由此表管理：新增节点类型只需
 * 1) 在 `packages/canvas-format` 增加 schema（如需新持久字段）；
 * 2) 在本表增加一条 `NodeTypeSpec`；
 * 3) 如需新卡片结构，新增一个 card 模块并在 `cardFactory` 中调用。
 * 分发生命周期（创建命令、卡片渲染、运行分派、菜单元数据）不再改动。
 *
 * 分层说明：cardFactory / createInput 需要 DOM 与 id 生成，故本表驻
 * `src/app/canvas`；纯静态字段（type/label/width/height/menu）后续可上提到
 * `packages/canvas-format`。
 */
import type { CanvasNodeInput, CanvasNodeType, CanvasPortInput } from '#canvas-format';
import type { CanvasNodeView } from './node-layout.ts';
import { NODE_BOX_SIZE } from './node-size-spec.ts';
import type { ViewportSize, ViewportTransform } from './viewport.ts';
import type { Point } from './viewport.ts';

/** class 名分组（与 node-class-names 的键一致；此处本地声明以避免包间循环）。 */
export type NodeClassNameGroup = 'media' | 'doc' | 'simple' | 'ai' | 'step' | 'fetch' | 'recall';

/** 运行管线种类：'none' 不参与自动执行；其余对应各自的 runner。 */
export type NodeRunKind = 'none' | 'route' | 'fetch' | 'recall';

export type NodeMenuGroup = 'basic' | 'text' | 'flow' | 'ai';

export interface NodeMenuSpec {
  readonly group: NodeMenuGroup;
  readonly label: string;
  /** 右键「新建」菜单的动作 id；缺省表示不提供右键新建入口。 */
  readonly action?: string;
}

/** 拉线落空菜单条目：order 决定展示顺序；未登记的类型不出现在该菜单。 */
export interface NodeConnectionMenuSpec {
  readonly order: number;
  readonly label: string;
}

/** 创建节点时的外部依赖（由 canvas-interactions 注入，避免注册表反向依赖工厂模块）。 */
export interface NodeCreateContext {
  readonly makeId: () => string;
  readonly connectionPorts: () => readonly CanvasPortInput[];
}

/** 类型专属创建参数：各工厂按需取用，未用到的字段忽略。 */
export interface NodeCreateExtra {
  readonly docPath?: string;
  readonly kind?: 'image' | 'audio' | 'video' | 'doc';
  readonly path?: string;
  readonly match?: 'keyword' | 'ai';
  readonly ports?: readonly CanvasPortInput[];
  readonly w?: number;
  readonly h?: number;
}

/** 卡片渲染原语；由 node-layer 注入，注册表不直接持有 DOM 实现。 */
export interface NodeCardRenderers {
  readonly simple: (
    item: HTMLElement,
    node: CanvasNodeView,
    variant?: 'text' | 'prompt',
  ) => void;
  readonly document: (
    item: HTMLElement,
    node: CanvasNodeView,
    transform: ViewportTransform,
    viewport: ViewportSize | undefined,
  ) => void;
  readonly media: (item: HTMLElement, node: CanvasNodeView) => void;
  readonly ai: (item: HTMLElement, node: CanvasNodeView) => void;
  readonly step: (
    item: HTMLElement,
    node: CanvasNodeView,
    kind: 'split' | 'merge',
  ) => void;
  readonly route: (item: HTMLElement, node: CanvasNodeView) => void;
  readonly fetch: (item: HTMLElement, node: CanvasNodeView) => void;
  readonly recall: (item: HTMLElement, node: CanvasNodeView) => void;
  readonly group: (item: HTMLElement, node: CanvasNodeView) => void;
}

export interface NodeCardRenderContext {
  readonly item: HTMLElement;
  readonly node: CanvasNodeView;
  readonly transform: ViewportTransform;
  readonly viewport: ViewportSize | undefined;
  readonly renderers: NodeCardRenderers;
}

export interface NodeTypeSpec {
  readonly type: CanvasNodeType;
  /** 新建时的默认标题。 */
  readonly label: string;
  /** 世界单位盒尺寸（与 node-layout 的 nodeSizeOf 对齐）。 */
  readonly width: number;
  readonly height: number;
  readonly createInput: (
    point: Point,
    ctx: NodeCreateContext,
    extra?: NodeCreateExtra,
  ) => CanvasNodeInput;
  readonly cardFactory: (ctx: NodeCardRenderContext) => void;
  readonly runKind: NodeRunKind;
  readonly menu: NodeMenuSpec;
  /** 拉线落空菜单条目；缺省表示该类型不在此菜单出现（文档走文件选择器等特殊流）。 */
  readonly connection?: NodeConnectionMenuSpec;
  /** class 名分组（node-class-names 的键），供未来按类型取样式。 */
  readonly classNames: NodeClassNameGroup;
  /**
   * 写回 `item.dataset.nodeType` 的标记；null 表示保持旧文本/组节点行为（不设置该属性）。
   */
  readonly cardTag: string | null;
}

/** 媒体节点默认盒尺寸（与 canvas-interactions 历史默认值一致）。 */
function mediaDefaultSize(kind: 'image' | 'audio' | 'video' | 'doc'): {
  readonly w: number;
  readonly h: number;
} {
  if (kind === 'audio') return { w: 300, h: 132 };
  if (kind === 'video') return { w: 320, h: 180 };
  if (kind === 'doc') return { w: 280, h: 132 };
  return { w: 280, h: 180 };
}

/** 全部节点类型的唯一事实来源；新增类型必须在此登记（Record 保证编译期穷尽）。 */
export const NODE_TYPE_SPEC: Readonly<Record<CanvasNodeType, NodeTypeSpec>> = Object.freeze({
  document: {
    type: 'document',
    label: '文档节点',
    width: NODE_BOX_SIZE.document.width,
    height: NODE_BOX_SIZE.document.height,
    createInput: (point, ctx, extra) => ({
      id: ctx.makeId(),
      x: point.x,
      y: point.y,
      type: 'document',
      docPath: extra?.docPath ?? '',
      label: '文档节点',
    }),
    cardFactory: (ctx) =>
      ctx.node.docPath === undefined
        ? ctx.renderers.simple(ctx.item, ctx.node)
        : ctx.renderers.document(ctx.item, ctx.node, ctx.transform, ctx.viewport),
    runKind: 'none',
    menu: { group: 'basic', label: '文档节点' },
    classNames: 'doc',
    cardTag: 'document',
  },
  media: {
    type: 'media',
    label: '媒体节点',
    width: NODE_BOX_SIZE.media.width,
    height: NODE_BOX_SIZE.media.height,
    createInput: (point, ctx, extra) => {
      const kind = extra?.kind ?? 'image';
      const size =
        extra?.w !== undefined && extra?.h !== undefined
          ? { w: extra.w, h: extra.h }
          : mediaDefaultSize(kind);
      return {
        id: ctx.makeId(),
        x: point.x,
        y: point.y,
        type: 'media',
        kind,
        path: extra?.path ?? '',
        label: '媒体节点',
        w: size.w,
        h: size.h,
      };
    },
    cardFactory: (ctx) =>
      ctx.node.media === undefined
        ? ctx.renderers.simple(ctx.item, ctx.node)
        : ctx.renderers.media(ctx.item, ctx.node),
    runKind: 'none',
    menu: { group: 'basic', label: '媒体节点' },
    classNames: 'media',
    cardTag: 'media',
  },
  text: {
    type: 'text',
    label: '文本节点',
    width: NODE_BOX_SIZE.text.width,
    height: NODE_BOX_SIZE.text.height,
    createInput: (point, ctx) => ({
      id: ctx.makeId(),
      x: point.x,
      y: point.y,
      type: 'text',
      label: '文本节点',
    }),
    cardFactory: (ctx) => ctx.renderers.simple(ctx.item, ctx.node),
    runKind: 'none',
    menu: { group: 'text', label: '文本节点', action: 'addText' },
    connection: { order: 10, label: '新建文本节点' },
    classNames: 'simple',
    cardTag: null,
  },
  group: {
    type: 'group',
    label: '分组',
    width: NODE_BOX_SIZE.group.width,
    height: NODE_BOX_SIZE.group.height,
    createInput: (point, ctx) => ({
      id: ctx.makeId(),
      x: point.x,
      y: point.y,
      type: 'group',
      label: '分组',
    }),
    cardFactory: (ctx) => ctx.renderers.group(ctx.item, ctx.node),
    runKind: 'none',
    menu: { group: 'basic', label: '分组' },
    classNames: 'simple',
    cardTag: 'group',
  },
  ai: {
    type: 'ai',
    label: 'AI 节点',
    width: NODE_BOX_SIZE.ai.width,
    height: NODE_BOX_SIZE.ai.height,
    createInput: (point, ctx) => ({
      id: ctx.makeId(),
      x: point.x,
      y: point.y,
      type: 'ai',
      label: 'AI 节点',
      text: '',
    }),
    cardFactory: (ctx) => ctx.renderers.ai(ctx.item, ctx.node),
    runKind: 'none',
    menu: { group: 'ai', label: 'AI 节点', action: 'addAi' },
    connection: { order: 30, label: '新建 AI 节点' },
    classNames: 'ai',
    cardTag: 'ai',
  },
  prompt: {
    type: 'prompt',
    label: '提示词',
    width: NODE_BOX_SIZE.prompt.width,
    height: NODE_BOX_SIZE.prompt.height,
    createInput: (point, ctx) => ({
      id: ctx.makeId(),
      x: point.x,
      y: point.y,
      type: 'prompt',
      label: '提示词',
      text: '',
    }),
    cardFactory: (ctx) => ctx.renderers.simple(ctx.item, ctx.node, 'prompt'),
    runKind: 'none',
    menu: { group: 'ai', label: '提示词节点' },
    classNames: 'simple',
    cardTag: 'prompt',
  },
  split: {
    type: 'split',
    label: '分块节点',
    width: NODE_BOX_SIZE.split.width,
    height: NODE_BOX_SIZE.split.height,
    createInput: (point, ctx) => ({
      id: ctx.makeId(),
      x: point.x,
      y: point.y,
      type: 'split',
      label: '分块节点',
    }),
    cardFactory: (ctx) => ctx.renderers.step(ctx.item, ctx.node, 'split'),
    runKind: 'none',
    menu: { group: 'flow', label: '分块节点', action: 'addSplit' },
    connection: { order: 40, label: '新建分块节点' },
    classNames: 'step',
    cardTag: 'split',
  },
  merge: {
    type: 'merge',
    label: '汇总节点',
    width: NODE_BOX_SIZE.merge.width,
    height: NODE_BOX_SIZE.merge.height,
    createInput: (point, ctx) => ({
      id: ctx.makeId(),
      x: point.x,
      y: point.y,
      type: 'merge',
      label: '汇总节点',
    }),
    cardFactory: (ctx) => ctx.renderers.step(ctx.item, ctx.node, 'merge'),
    runKind: 'none',
    menu: { group: 'flow', label: '汇总节点', action: 'addMerge' },
    connection: { order: 50, label: '新建汇总节点' },
    classNames: 'step',
    cardTag: 'merge',
  },
  route: {
    type: 'route',
    label: '路由节点',
    width: NODE_BOX_SIZE.route.width,
    height: NODE_BOX_SIZE.route.height,
    createInput: (point, ctx, extra) => ({
      id: ctx.makeId(),
      x: point.x,
      y: point.y,
      type: 'route',
      label: '路由节点',
      match: extra?.match ?? 'keyword',
      ports: extra?.ports ?? ctx.connectionPorts(),
    }),
    cardFactory: (ctx) => ctx.renderers.route(ctx.item, ctx.node),
    runKind: 'route',
    menu: { group: 'flow', label: '路由节点', action: 'addRoute' },
    connection: { order: 60, label: '新建路由节点' },
    classNames: 'step',
    cardTag: 'route',
  },
  fetch: {
    type: 'fetch',
    label: '抓取节点',
    width: NODE_BOX_SIZE.fetch.width,
    height: NODE_BOX_SIZE.fetch.height,
    createInput: (point, ctx, extra) => ({
      id: ctx.makeId(),
      x: point.x,
      y: point.y,
      type: 'fetch',
      label: '抓取节点',
      ports: extra?.ports ?? ctx.connectionPorts(),
    }),
    cardFactory: (ctx) => ctx.renderers.fetch(ctx.item, ctx.node),
    runKind: 'fetch',
    menu: { group: 'flow', label: '抓取节点', action: 'addFetch' },
    connection: { order: 70, label: '新建抓取节点' },
    classNames: 'fetch',
    cardTag: 'fetch',
  },
  recall: {
    type: 'recall',
    label: '全局检索',
    width: NODE_BOX_SIZE.recall.width,
    height: NODE_BOX_SIZE.recall.height,
    createInput: (point, ctx) => ({
      id: ctx.makeId(),
      x: point.x,
      y: point.y,
      type: 'recall',
      label: '全局检索',
    }),
    cardFactory: (ctx) => ctx.renderers.recall(ctx.item, ctx.node),
    runKind: 'recall',
    menu: { group: 'ai', label: '全局检索', action: 'addRecall' },
    connection: { order: 80, label: '新建检索节点' },
    classNames: 'recall',
    cardTag: 'recall',
  },
});

/**
 * 拉线落空菜单的节点条目，按 `connection.order` 排序；未登记 `connection` 的类型
 * 不出现（文章/文档走文件选择器等特殊流，由调用方另行渲染）。
 */
export const CONNECTION_MENU_SPECS: readonly NodeTypeSpec[] = Object.freeze(
  Object.values(NODE_TYPE_SPEC)
    .filter((spec) => spec.connection !== undefined)
    .sort((a, b) => (a.connection?.order ?? 0) - (b.connection?.order ?? 0)),
);

/** 取节点规格；表为穷尽 Record，返回必定非空。 */
export function nodeTypeSpec(type: CanvasNodeType): NodeTypeSpec {
  return NODE_TYPE_SPEC[type];
}