/**
 * 节点类型覆盖断言（ADR 0003 决策三 / ADR 0002 决策二观测项）。
 *
 * 这是一张**测试内的声明表**，强迫新增节点类型时逐个确认全部 12 个真实触点
 * （口径来自终极验收报告 §3.4 的逐文件清点），避免「加了 schema 却忘了渲染/菜单/运行」。
 *
 * 新增节点类型时，按顺序确认并回填 `COVERAGE`：
 * 1. schema：`packages/canvas-format/src/types.ts` 的节点接口；`document.ts` 的解析/校验规则；
 * 2. nodeTypes：`packages/canvas-format/src/node-types.ts` 的 `CANVAS_NODE_TYPES` 字面量；
 * 3. sizeSpec：`src/app/canvas/node-size-spec.ts` 的 `NODE_BOX_SIZE`；
 * 4. registry：`src/app/canvas/node-registry.ts` 的 `NodeTypeSpec`；
 * 5. projection：`src/app/canvas/node-layout.ts#extractNodeViews`；
 * 6. factory：`src/app/canvas/canvas-interactions.ts` / `use-connection-node-choice.ts`（新建入口）；
 * 7. render：`src/app/canvas/node-layer.ts` 的注册表分派；
 * 8. card：专属卡片模块（如 `*-node-card.ts`）与 `canvas.module.css` 样式；
 * 9. runDispatch：`src/app/canvas/node-run-dispatch.ts` 按 `runKind` 分派；
 * 10. runner：专属 runner（如 `*-node-run.ts`）；
 * 11. runWiring：`src/app/canvas/use-canvas-ai-runs.ts` 的运行接线；
 * 12. menu：`src/app/canvas/CanvasMenus.tsx` 的菜单项。
 *
 * 不参与运行的类型（runKind=none）在 runDispatch/runner/runWiring 三处用
 * `files: []` + 「无…」说明显式豁免，而不是留空绕过断言。
 *
 * 触发升级门槛（ADR 0003 决策三）：漏改 ≥2 处，或单次改动 ≥6 文件且跨层，才另立 ADR 讨论注册表。
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { CANVAS_NODE_TYPES, type CanvasNodeType } from '#canvas-format';
import { createAddNodeCommand } from '../../../src/app/canvas/canvas-interactions.ts';
import {
  CONNECTION_MENU_SPECS,
  NODE_TYPE_SPEC,
  nodeTypeSpec,
} from '../../../src/app/canvas/node-registry.ts';
import { NODE_BOX_SIZE } from '../../../src/app/canvas/node-size-spec.ts';

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));

const TOUCHPOINTS = [
  'schema',
  'nodeTypes',
  'sizeSpec',
  'registry',
  'projection',
  'factory',
  'render',
  'card',
  'runDispatch',
  'runner',
  'runWiring',
  'menu',
] as const;
type Touchpoint = (typeof TOUCHPOINTS)[number];

interface Landing {
  /** 触点所在文件（仓库相对路径）；空数组表示该触点当前无落点，必须在 note 说明。 */
  readonly files: readonly string[];
  /** 该类型在这个触点上的具体处理方式；不留空。 */
  readonly note: string;
}

/** 注册表与卡片的共同文件（多数类型的卡片实现仍落在 node-layer）。 */
const REGISTRY_FILE = 'src/app/canvas/node-registry.ts';
const NODE_TYPES_FILE = 'packages/canvas-format/src/node-types.ts';
const SIZE_SPEC_FILE = 'src/app/canvas/node-size-spec.ts';
const NODE_LAYER_FILE = 'src/app/canvas/node-layer.ts';
const CANVAS_CSS_FILE = 'src/app/canvas/canvas.module.css';
const RUN_WIRING_FILE = 'src/app/canvas/use-canvas-ai-runs.ts';

/** 无运行语义的类型共用的三条豁免说明（runKind=none）。 */
function noRunLanding(scope: 'dispatch' | 'runner' | 'wiring'): Landing {
  if (scope === 'dispatch') {
    return {
      files: [],
      note: '无专属运行分派：runKind=none，dispatchNodeRun 直接返回 false',
    };
  }
  if (scope === 'runner') {
    return { files: [], note: '无 runner：该类型不参与自动执行链' };
  }
  return {
    files: [],
    note: '无运行接线：不进入 use-canvas-ai-runs 的 runAiNode / runStepNode / runRoute / runFetch',
  };
}

/** `Record<CanvasNodeType, …>` 让新增类型在 typecheck 阶段就报缺项。 */
const COVERAGE: Readonly<Record<CanvasNodeType, Readonly<Record<Touchpoint, Landing>>>> = {
  document: {
    schema: {
      files: ['packages/canvas-format/src/types.ts', 'packages/canvas-format/src/document.ts'],
      note: 'CanvasDocumentNode（docPath 必填）+ document.ts 的 docPath/路径校验',
    },
    nodeTypes: {
      files: [NODE_TYPES_FILE],
      note: 'CANVAS_NODE_TYPES 含 document 字面量，未登记则解析即拒绝',
    },
    sizeSpec: {
      files: [SIZE_SPEC_FILE],
      note: 'NODE_BOX_SIZE.document 一条；Record<CanvasNodeType> 强制补全',
    },
    registry: {
      files: [REGISTRY_FILE],
      note: 'document 一条 NodeTypeSpec；cardFactory 走 document 渲染器',
    },
    projection: {
      files: ['src/app/canvas/node-layout.ts'],
      note: 'extractNodeViews 读取 docPath；autoH 由测量回填',
    },
    factory: {
      files: ['src/app/canvas/canvas-interactions.ts'],
      note: 'createDocumentNode / 拉线落空新建文档节点',
    },
    render: {
      files: [NODE_LAYER_FILE],
      note: '注册表 cardFactory 分派到 renderDocument 文档卡片',
    },
    card: {
      files: [NODE_LAYER_FILE, CANVAS_CSS_FILE],
      note: '文档卡片：标题/摘要/正文预览 + 展开按钮；无独立 card 模块',
    },
    runDispatch: noRunLanding('dispatch'),
    runner: noRunLanding('runner'),
    runWiring: noRunLanding('wiring'),
    menu: {
      files: ['src/app/canvas/CanvasMenus.tsx'],
      note: '通用节点菜单；「展开」走 onOpenReadMode',
    },
  },
  media: {
    schema: {
      files: ['packages/canvas-format/src/types.ts', 'packages/canvas-format/src/document.ts'],
      note: 'CanvasMediaNode（kind=image|audio|video|doc + path 必填）',
    },
    nodeTypes: {
      files: [NODE_TYPES_FILE],
      note: 'CANVAS_NODE_TYPES 含 media 字面量',
    },
    sizeSpec: {
      files: [SIZE_SPEC_FILE],
      note: 'NODE_BOX_SIZE.media 一条（默认盒由注册表 mediaDefaultSize 按 kind 覆盖）',
    },
    registry: {
      files: [REGISTRY_FILE],
      note: 'media 一条 NodeTypeSpec；cardFactory 走 media 渲染器',
    },
    projection: {
      files: ['src/app/canvas/node-layout.ts'],
      note: 'readMediaView 产出 view.media；非法 kind/path 降级为通用卡片',
    },
    factory: {
      files: ['src/app/canvas/canvas-interactions.ts'],
      note: '媒体节点新建/拖入 Finder 路径',
    },
    render: {
      files: [NODE_LAYER_FILE],
      note: '注册表 cardFactory 分派到 renderMedia 媒体卡片',
    },
    card: {
      files: [NODE_LAYER_FILE, CANVAS_CSS_FILE],
      note: '图片/音频/视频/文档四类媒体卡与播放控件；无独立 card 模块',
    },
    runDispatch: noRunLanding('dispatch'),
    runner: noRunLanding('runner'),
    runWiring: noRunLanding('wiring'),
    menu: {
      files: ['src/app/canvas/CanvasMenus.tsx'],
      note: '通用节点菜单；无媒体专属项',
    },
  },
  text: {
    schema: {
      files: ['packages/canvas-format/src/types.ts', 'packages/canvas-format/src/document.ts'],
      note: 'CanvasTextNode；也是历史坏节点投影时的兜底 type',
    },
    nodeTypes: {
      files: [NODE_TYPES_FILE],
      note: 'CANVAS_NODE_TYPES 含 text 字面量',
    },
    sizeSpec: {
      files: [SIZE_SPEC_FILE],
      note: 'NODE_BOX_SIZE.text 一条（内容态高度由测量回填）',
    },
    registry: {
      files: [REGISTRY_FILE],
      note: 'text 一条 NodeTypeSpec；cardFactory 走 simple 渲染器',
    },
    projection: {
      files: ['src/app/canvas/node-layout.ts'],
      note: 'extractNodeViews 的默认 kind（无专属字段）',
    },
    factory: {
      files: [
        'src/app/canvas/canvas-interactions.ts',
        'src/app/canvas/use-connection-node-choice.ts',
      ],
      note: '右键/拉线落空新建文本节点',
    },
    render: {
      files: [NODE_LAYER_FILE],
      note: '注册表 cardFactory 分派到 renderSimpleCard（kind=text）',
    },
    card: {
      files: [NODE_LAYER_FILE, CANVAS_CSS_FILE],
      note: '通用文本卡片；无独立 card 模块',
    },
    runDispatch: noRunLanding('dispatch'),
    runner: noRunLanding('runner'),
    runWiring: noRunLanding('wiring'),
    menu: {
      files: ['src/app/canvas/CanvasMenus.tsx'],
      note: '「编辑文本」而非「修改标题」',
    },
  },
  group: {
    schema: {
      files: ['packages/canvas-format/src/types.ts', 'packages/canvas-format/src/document.ts'],
      note: 'CanvasGroupNode；parentId 必须引用存在的 group，组不参与连线',
    },
    nodeTypes: {
      files: [NODE_TYPES_FILE],
      note: 'CANVAS_NODE_TYPES 含 group 字面量',
    },
    sizeSpec: {
      files: [SIZE_SPEC_FILE],
      note: 'NODE_BOX_SIZE.group 一条',
    },
    registry: {
      files: [REGISTRY_FILE],
      note: 'group 一条 NodeTypeSpec；cardFactory 内联写 label 文本',
    },
    projection: {
      files: ['src/app/canvas/node-layout.ts'],
      note: 'extractNodeViews 写入 view.group 标记',
    },
    factory: {
      files: [],
      note: '当前无新建入口：group 只做解析/投影，不提供创建命令',
    },
    render: {
      files: [NODE_LAYER_FILE],
      note: '无专用分支，复用通用卡片（cardFactory 内联实现）',
    },
    card: {
      files: [REGISTRY_FILE, NODE_LAYER_FILE],
      note: '无独立卡片模块：cardFactory 内联写 label，复用通用盒',
    },
    runDispatch: noRunLanding('dispatch'),
    runner: noRunLanding('runner'),
    runWiring: noRunLanding('wiring'),
    menu: {
      files: ['src/app/canvas/CanvasMenus.tsx'],
      note: '通用节点菜单；无 group 专属项',
    },
  },
  ai: {
    schema: {
      files: ['packages/canvas-format/src/types.ts', 'packages/canvas-format/src/document.ts'],
      note: 'CanvasAiNode（固定盒尺寸，自环不触发执行）',
    },
    nodeTypes: {
      files: [NODE_TYPES_FILE],
      note: 'CANVAS_NODE_TYPES 含 ai 字面量',
    },
    sizeSpec: {
      files: [SIZE_SPEC_FILE],
      note: 'NODE_BOX_SIZE.ai 一条（固定尺寸 AI_NODE_WIDTH/HEIGHT）',
    },
    registry: {
      files: [REGISTRY_FILE],
      note: 'ai 一条 NodeTypeSpec；runKind=none，运行由 CanvasView 直接接 runAiNode',
    },
    projection: {
      files: ['src/app/canvas/node-layout.ts'],
      note: 'extractNodeViews 写入 kind=ai；固定尺寸 AI_NODE_WIDTH/HEIGHT',
    },
    factory: {
      files: [
        'src/app/canvas/canvas-interactions.ts',
        'src/app/canvas/use-connection-node-choice.ts',
      ],
      note: '新建 AI 节点',
    },
    render: {
      files: [NODE_LAYER_FILE],
      note: '注册表 cardFactory 分派到 renderAiCard',
    },
    card: {
      files: ['src/app/canvas/ai-node-card.ts', NODE_LAYER_FILE, CANVAS_CSS_FILE],
      note: 'AI 卡片：模型选择 + 执行状态 + 右下角运行钮',
    },
    runDispatch: noRunLanding('dispatch'),
    runner: {
      files: ['src/app/canvas/ai-node-run.ts'],
      note: 'runAiNode 的请求构造与结果落盘（ai-result-apply）',
    },
    runWiring: {
      files: [RUN_WIRING_FILE],
      note: 'runAiNode / runAiNodeRef 接线（单节点直跑，不经 dispatchNodeRun）',
    },
    menu: {
      files: ['src/app/canvas/CanvasMenus.tsx'],
      note: 'AI 专属菜单项（模型/执行）',
    },
  },
  prompt: {
    schema: {
      files: ['packages/canvas-format/src/types.ts', 'packages/canvas-format/src/document.ts'],
      note: 'CanvasPromptNode（固定盒尺寸，可连接 AI 节点）',
    },
    nodeTypes: {
      files: [NODE_TYPES_FILE],
      note: 'CANVAS_NODE_TYPES 含 prompt 字面量',
    },
    sizeSpec: {
      files: [SIZE_SPEC_FILE],
      note: 'NODE_BOX_SIZE.prompt 一条（固定尺寸 PROMPT_NODE_WIDTH/HEIGHT）',
    },
    registry: {
      files: [REGISTRY_FILE],
      note: 'prompt 一条 NodeTypeSpec；cardFactory 走 simple(variant=prompt)',
    },
    projection: {
      files: ['src/app/canvas/node-layout.ts'],
      note: 'extractNodeViews 写入 kind=prompt；固定尺寸 PROMPT_NODE_WIDTH/HEIGHT',
    },
    factory: {
      files: ['src/app/canvas/canvas-interactions.ts'],
      note: '新建提示词节点',
    },
    render: {
      files: [NODE_LAYER_FILE],
      note: '注册表 cardFactory 分派到 renderSimpleCard(variant=prompt)',
    },
    card: {
      files: [NODE_LAYER_FILE, CANVAS_CSS_FILE],
      note: '提示词卡片 + 右下角「开始」钮；无独立 card 模块',
    },
    runDispatch: noRunLanding('dispatch'),
    runner: noRunLanding('runner'),
    runWiring: {
      files: [],
      note: '无独立运行接线：提示词作为 AI 节点输入，由 ai 节点运行时消费',
    },
    menu: {
      files: ['src/app/canvas/CanvasMenus.tsx'],
      note: '提示词专属菜单项（编辑提示词）',
    },
  },
  split: {
    schema: {
      files: ['packages/canvas-format/src/types.ts', 'packages/canvas-format/src/document.ts'],
      note: 'CanvasSplitNode：mode/chunkChars/text/model，仅 split 允许 mode/chunkChars',
    },
    nodeTypes: {
      files: [NODE_TYPES_FILE],
      note: 'CANVAS_NODE_TYPES 含 split 字面量',
    },
    sizeSpec: {
      files: [SIZE_SPEC_FILE],
      note: 'NODE_BOX_SIZE.split 一条（固定尺寸 SPLIT_NODE_WIDTH/HEIGHT）',
    },
    registry: {
      files: [REGISTRY_FILE],
      note: 'split 一条 NodeTypeSpec；runKind=none，由 use-canvas-ai-runs 的 runStepNode 驱动',
    },
    projection: {
      files: ['src/app/canvas/node-layout.ts'],
      note: 'extractNodeViews 写入 kind=split 与 splitMode/chunkChars/promptText/aiModel；固定尺寸 SPLIT_NODE_WIDTH/HEIGHT',
    },
    factory: {
      files: ['src/app/canvas/canvas-interactions.ts'],
      note: 'createAddSplitNodeCommand；拉线落空菜单可新建并连边',
    },
    render: {
      files: [NODE_LAYER_FILE],
      note: '注册表 cardFactory 分派到 renderStepCard(kind=split)',
    },
    card: {
      files: ['src/app/canvas/step-node-card.ts', NODE_LAYER_FILE, CANVAS_CSS_FILE],
      note: '分块卡片：模式/块大小 chip + 运行钮 + 运行/完成态',
    },
    runDispatch: noRunLanding('dispatch'),
    runner: {
      files: ['src/app/canvas/split-node-run.ts'],
      note: '分块执行（含 split-node-execution / split-failure-cleanup 辅助）',
    },
    runWiring: {
      files: [RUN_WIRING_FILE],
      note: 'runStepNode(kind=split) 接线与重跑队列',
    },
    menu: {
      files: ['src/app/canvas/CanvasMenus.tsx'],
      note: '右键/拉线菜单「分块节点」；节点菜单含选择模型与执行',
    },
  },
  merge: {
    schema: {
      files: ['packages/canvas-format/src/types.ts', 'packages/canvas-format/src/document.ts'],
      note: 'CanvasMergeNode：text/model，不接受 mode/chunkChars',
    },
    nodeTypes: {
      files: [NODE_TYPES_FILE],
      note: 'CANVAS_NODE_TYPES 含 merge 字面量',
    },
    sizeSpec: {
      files: [SIZE_SPEC_FILE],
      note: 'NODE_BOX_SIZE.merge 一条（固定尺寸 MERGE_NODE_WIDTH/HEIGHT）',
    },
    registry: {
      files: [REGISTRY_FILE],
      note: 'merge 一条 NodeTypeSpec；runKind=none，由 use-canvas-ai-runs 的 runStepNode 驱动',
    },
    projection: {
      files: ['src/app/canvas/node-layout.ts'],
      note: 'extractNodeViews 写入 kind=merge 与 promptText/aiModel；固定尺寸 MERGE_NODE_WIDTH/HEIGHT',
    },
    factory: {
      files: ['src/app/canvas/canvas-interactions.ts'],
      note: 'createAddMergeNodeCommand；拉线落空菜单可新建并连边',
    },
    render: {
      files: [NODE_LAYER_FILE],
      note: '注册表 cardFactory 分派到 renderStepCard(kind=merge)',
    },
    card: {
      files: ['src/app/canvas/step-node-card.ts', NODE_LAYER_FILE, CANVAS_CSS_FILE],
      note: '汇总卡片：说明 + 运行钮 + 运行/完成态',
    },
    runDispatch: noRunLanding('dispatch'),
    runner: {
      files: ['src/app/canvas/merge-node-run.ts'],
      note: '汇总执行：收集上游结果并写回 label',
    },
    runWiring: {
      files: [RUN_WIRING_FILE],
      note: 'runStepNode(kind=merge) 接线',
    },
    menu: {
      files: ['src/app/canvas/CanvasMenus.tsx'],
      note: '右键/拉线菜单「汇总节点」；节点菜单含选择模型与执行',
    },
  },
  route: {
    schema: {
      files: ['packages/canvas-format/src/types.ts', 'packages/canvas-format/src/document.ts'],
      note: 'CanvasRouteNode：text/match/model/dedupe；match/dedupe 仅 route，text/model 归属扩为 route',
    },
    nodeTypes: {
      files: [NODE_TYPES_FILE],
      note: 'CANVAS_NODE_TYPES 含 route 字面量',
    },
    sizeSpec: {
      files: [SIZE_SPEC_FILE],
      note: 'NODE_BOX_SIZE.route 一条（固定尺寸 ROUTE_NODE_WIDTH/HEIGHT）',
    },
    registry: {
      files: [REGISTRY_FILE],
      note: 'route 一条 NodeTypeSpec；runKind=route，由 node-run-dispatch 分派',
    },
    projection: {
      files: ['src/app/canvas/node-layout.ts'],
      note: 'extractNodeViews 写入 kind=route、routeMatch/routeDedupe 与 promptText/aiModel；固定尺寸 ROUTE_NODE_WIDTH/HEIGHT',
    },
    factory: {
      files: ['src/app/canvas/canvas-interactions.ts'],
      note: 'createAddRouteNodeCommand（默认 match=keyword）；拉线落空菜单可新建并连边',
    },
    render: {
      files: [NODE_LAYER_FILE],
      note: '注册表 cardFactory 分派到 renderRouteCard',
    },
    card: {
      files: ['src/app/canvas/route-node-card.ts', NODE_LAYER_FILE, CANVAS_CSS_FILE],
      note: '路由卡片：模式/规则摘要 + 运行钮',
    },
    runDispatch: {
      files: ['src/app/canvas/node-run-dispatch.ts'],
      note: 'runKind=route → handlers.route（无类型字面量分支）',
    },
    runner: {
      files: ['src/app/canvas/route-node-run.ts', 'src/app/canvas/route-ai-judge.ts'],
      note: '路由执行：关键词/AI 判定与分支产出',
    },
    runWiring: {
      files: [RUN_WIRING_FILE],
      note: 'runRoute / runRouteRef 接线',
    },
    menu: {
      files: ['src/app/canvas/CanvasMenus.tsx'],
      note: '右键/拉线菜单「路由节点」；节点菜单含执行/取消执行',
    },
  },
  fetch: {
    schema: {
      files: ['packages/canvas-format/src/types.ts', 'packages/canvas-format/src/document.ts'],
      note: 'CanvasFetchNode：url 仅 fetch 且存在时非空字符串；协议/主机不在 schema 校验',
    },
    nodeTypes: {
      files: [NODE_TYPES_FILE],
      note: 'CANVAS_NODE_TYPES 含 fetch 字面量',
    },
    sizeSpec: {
      files: [SIZE_SPEC_FILE],
      note: 'NODE_BOX_SIZE.fetch 一条（固定尺寸 FETCH_NODE_WIDTH/HEIGHT）',
    },
    registry: {
      files: [REGISTRY_FILE],
      note: 'fetch 一条 NodeTypeSpec；runKind=fetch，由 node-run-dispatch 分派',
    },
    projection: {
      files: ['src/app/canvas/node-layout.ts'],
      note: 'extractNodeViews 写入 kind=fetch 与 fetchUrl；固定尺寸 FETCH_NODE_WIDTH/HEIGHT',
    },
    factory: {
      files: [
        'src/app/canvas/canvas-interactions.ts',
        'src/app/canvas/use-connection-node-choice.ts',
      ],
      note: 'createAddFetchNodeCommand / chooseFetch；拉线落空菜单可新建并连边',
    },
    render: {
      files: [NODE_LAYER_FILE],
      note: '注册表 cardFactory 分派到 renderFetchCard',
    },
    card: {
      files: ['src/app/canvas/fetch-node-card.ts', NODE_LAYER_FILE, CANVAS_CSS_FILE],
      note: '抓取卡片：URL 输入 + 运行钮 + 最近一次结果状态行',
    },
    runDispatch: {
      files: ['src/app/canvas/node-run-dispatch.ts'],
      note: 'runKind=fetch → handlers.fetch（无类型字面量分支）',
    },
    runner: {
      files: ['src/app/canvas/fetch-node-run.ts'],
      note: '抓取执行：取 URL 正文并写回结果',
    },
    runWiring: {
      files: [RUN_WIRING_FILE],
      note: 'runFetch / runFetchRef 接线',
    },
    menu: {
      files: ['src/app/canvas/CanvasMenus.tsx'],
      note: '右键/拉线菜单「抓取节点」；节点菜单含执行/取消执行',
    },
  },
  recall: {
    schema: {
      files: ['packages/canvas-format/src/types.ts', 'packages/canvas-format/src/document.ts'],
      note: 'CanvasRecallNode：query/evidence 仅 recall；evidence 上限 50，逐项校验 chunkId/docPath/title/snippet/score/selected',
    },
    nodeTypes: {
      files: [NODE_TYPES_FILE],
      note: 'CANVAS_NODE_TYPES 含 recall 字面量',
    },
    sizeSpec: {
      files: [SIZE_SPEC_FILE],
      note: 'NODE_BOX_SIZE.recall 一条（固定尺寸 420×340）',
    },
    registry: {
      files: [REGISTRY_FILE],
      note: 'recall 一条 NodeTypeSpec；runKind=recall，cardFactory 走 recall 渲染器',
    },
    projection: {
      files: ['src/app/canvas/node-layout.ts'],
      note: 'extractNodeViews 宽松解析 recallQuery/recallEvidence，非法项与非法 score 过滤',
    },
    factory: {
      files: [
        'src/app/canvas/canvas-interactions.ts',
        'src/app/canvas/use-connection-node-choice.ts',
      ],
      note: 'createAddRecallNodeCommand；拉线落空菜单经注册表通用 chooseNode 新建',
    },
    render: {
      files: [NODE_LAYER_FILE],
      note: '注册表 cardFactory 分派到 renderRecallCard（缺省 runtime 为空状态）',
    },
    card: {
      files: ['src/app/canvas/recall-node-card.ts', NODE_LAYER_FILE, CANVAS_CSS_FILE],
      note: '检索卡片：问题输入 + 索引状态 + 证据包勾选 + 页脚操作',
    },
    runDispatch: {
      files: [],
      note: '无运行分派：runKind=recall 尚未接入 handlers.recall，dispatchNodeRun 返回 false（IPC 接线下一步）',
    },
    runner: {
      files: [],
      note: '无 runner：本步只做 UI 壳与 schema，检索 IPC 下一步接入',
    },
    runWiring: {
      files: [],
      note: '无运行接线：use-canvas-recall 由下一步接入',
    },
    menu: {
      files: ['src/app/canvas/CanvasMenus.tsx'],
      note: '注册表驱动右键/拉线菜单「全局检索」；动作 addRecall',
    },
  },
};

void test('每个画布节点类型都声明了全部 12 个真实触点', () => {
  const declared = Object.keys(COVERAGE).sort();
  const actual = [...CANVAS_NODE_TYPES].sort();
  assert.deepEqual(
    declared,
    actual,
    'CANVAS_NODE_TYPES 与测试内声明表不一致：新增类型请回填 COVERAGE；删除类型请同步删表',
  );

  for (const type of CANVAS_NODE_TYPES) {
    const entry = COVERAGE[type];
    for (const touchpoint of TOUCHPOINTS) {
      const landing = entry[touchpoint];
      assert.ok(
        landing !== undefined,
        `${type} 缺少触点声明：${touchpoint}（十二触点：${TOUCHPOINTS.join(' / ')}）`,
      );
      assert.ok(
        landing.note.trim().length > 0,
        `${type}.${touchpoint} 必须写明落点；无落点时写「无 …」并说明原因`,
      );
      if (landing.files.length === 0) {
        assert.match(
          landing.note,
          /无/,
          `${type}.${touchpoint} 未列文件时，note 必须以「无…」说明原因`,
        );
      }
      for (const file of landing.files) {
        assert.ok(
          existsSync(join(ROOT, file)),
          `${type}.${touchpoint} 引用了不存在的文件：${file}`,
        );
      }
    }
  }
});

const NODE_LAYER_SOURCE = readFileSync(join(ROOT, 'src/app/canvas/node-layer.ts'), 'utf8');
const RUN_DISPATCH_SOURCE = readFileSync(
  join(ROOT, 'src/app/canvas/node-run-dispatch.ts'),
  'utf8',
);
const INTERACTIONS_SOURCE = readFileSync(
  join(ROOT, 'src/app/canvas/canvas-interactions.ts'),
  'utf8',
);

void test('注册表：全部节点类型均具备 schema / 渲染 / 运行 / 菜单能力', () => {
  assert.equal(
    Object.keys(NODE_TYPE_SPEC).length,
    CANVAS_NODE_TYPES.length,
    '注册表必须穷尽所有节点类型',
  );
  for (const type of CANVAS_NODE_TYPES) {
    const spec = nodeTypeSpec(type);
    assert.equal(spec.type, type, `${type} 的 spec.type 必须自洽`);
    assert.ok(spec.label.trim().length > 0, `${type} 缺少默认 label`);
    assert.ok(spec.width > 0 && spec.height > 0, `${type} 盒尺寸非法`);
    assert.equal(typeof spec.createInput, 'function', `${type} 缺少 createInput（schema/工厂）`);
    assert.equal(typeof spec.cardFactory, 'function', `${type} 缺少 cardFactory（渲染工厂）`);
    assert.ok(
      spec.runKind === 'none' || spec.runKind === 'route' || spec.runKind === 'fetch' || spec.runKind === 'recall',
      `${type} runKind 非法：${String(spec.runKind)}`,
    );
    assert.ok(spec.menu.group.length > 0, `${type} 缺少菜单分组`);
    assert.ok(spec.menu.label.trim().length > 0, `${type} 缺少菜单标题`);
    assert.ok(spec.classNames.length > 0, `${type} 缺少 class 分组`);
    assert.ok(spec.cardTag === null || spec.cardTag.length > 0, `${type} cardTag 非法`);
  }
});

void test('注册表：尺寸由 NODE_BOX_SIZE 单一事实来源驱动，拉线菜单有序且唯一', () => {
  for (const type of CANVAS_NODE_TYPES) {
    const spec = nodeTypeSpec(type);
    const box = NODE_BOX_SIZE[type];
    assert.equal(spec.width, box.width, `${type} width 必须取自 NODE_BOX_SIZE`);
    assert.equal(spec.height, box.height, `${type} height 必须取自 NODE_BOX_SIZE`);
  }
  const orders = CONNECTION_MENU_SPECS.map((spec) => spec.connection?.order ?? -1);
  assert.deepEqual(orders, [...orders].sort((a, b) => a - b), '拉线菜单必须按 order 升序');
  assert.equal(new Set(orders).size, orders.length, '拉线菜单 order 不得重复');
  for (const spec of CONNECTION_MENU_SPECS) {
    assert.ok(spec.connection !== undefined, `${spec.type} 缺少 connection 配置`);
    assert.ok(spec.connection.label.trim().length > 0, `${spec.type} 拉线菜单标题为空`);
  }
});

void test('注册表：新增节点只需一条配置，分发核心无类型字面量分支', () => {
  // 1) 通用 add 工厂对任意节点类型生效，不依赖逐类型分支。
  for (const type of CANVAS_NODE_TYPES) {
    const command = createAddNodeCommand(type, 12, 34);
    assert.equal(command.kind, 'addNode', `${type} 通用工厂不生效`);
  }
  // 2) 三个分发生命周期核心文件都从注册表读取。
  assert.match(NODE_LAYER_SOURCE, /nodeTypeSpec/, 'node-layer 必须从注册表读取渲染工厂');
  assert.match(RUN_DISPATCH_SOURCE, /nodeTypeSpec/, 'node-run-dispatch 必须从注册表读取运行逻辑');
  assert.match(INTERACTIONS_SOURCE, /nodeTypeSpec/, 'canvas-interactions 必须从注册表构造节点');
  // 3) 旧脚手架已拆除：渲染分派块内不再有 node.kind / payload 后备分支。
  const dispatchStart = NODE_LAYER_SOURCE.indexOf('if (shouldRender) {');
  const dispatchEnd = NODE_LAYER_SOURCE.indexOf('// 外标题', dispatchStart);
  assert.ok(dispatchStart >= 0 && dispatchEnd > dispatchStart, '未找到渲染分派块');
  const dispatchSource = NODE_LAYER_SOURCE.slice(dispatchStart, dispatchEnd);
  assert.match(dispatchSource, /spec\.cardFactory\(/, '渲染分派必须走注册表 cardFactory');
  assert.equal(/node\.kind ===/.test(dispatchSource), false, '渲染分派不应再有 node.kind 分支');
  assert.equal(
    /node\.(media|docPath) !== undefined/.test(dispatchSource),
    false,
    '渲染分派不应再有 payload 后备分支',
  );
  assert.equal(
    /type === '(route|fetch)'/.test(RUN_DISPATCH_SOURCE),
    false,
    'node-run-dispatch 不应再有 type 分支',
  );
});