/** 画布 v4 的无损原文、渲染投影与可逆命令公共类型。 */

export interface CanvasDocument {
  readonly schemaVersion: 4;
  readonly nodes: readonly unknown[];
  readonly edges: readonly unknown[];
  readonly [key: string]: unknown;
}

export type CanvasSchemaIssueCode =
  | 'E_SCHEMA_FIELD'
  | 'E_SCHEMA_ID_DUP'
  | 'E_SCHEMA_EDGE_REF'
  | 'E_SCHEMA_PORT_DIR'
  | 'E_SCHEMA_GROUP'
  | 'E_SCHEMA_PATH_REF';

export interface CanvasSchemaIssue {
  readonly code: CanvasSchemaIssueCode;
  readonly path: string;
  readonly message: string;
  readonly nodeIndex?: number;
  readonly nodeId?: string;
  readonly edgeIndex?: number;
  readonly edgeId?: string;
}

export type CanvasPortDirection = 'in' | 'out';

export interface CanvasPort {
  readonly id: string;
  readonly dir: CanvasPortDirection;
  readonly name?: string;
  readonly [key: string]: unknown;
}

export interface CanvasEndpoint {
  readonly nodeId: string;
  readonly portId: string;
  readonly [key: string]: unknown;
}

/** 节点级元信息（无损扩展）：系统产出的结果来源、生成时间与历史版本标记。 */
export interface CanvasNodeMeta {
  /** 生成该结果节点的 AI 节点 id；链识别据此穿透「A → 结果文本 → B」。 */
  readonly generatedBy?: string;
  /** ISO 8601 时间戳，记录结果首次落地时间。 */
  readonly generatedAt?: string;
  /** true=已被重跑后的新结果取代；节点保留并灰化展示。 */
  readonly historical?: boolean;
  /** 2026-12-02：检索节点送入的隐藏参考上下文（只进 AI system，不显示在提示词）。 */
  readonly aiRefContext?: string;
  /** 2026-12-02：该上下文来自多少篇笔记；用于 AI 卡片徽章。 */
  readonly aiRefCount?: number;
  readonly [key: string]: unknown;
}

interface CanvasNodeBase {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  /** 可选节点宽高；缺失时渲染层回退默认 160×96，不由投影补值。 */
  readonly w?: number;
  readonly h?: number;
  readonly ports: readonly CanvasPort[];
  readonly label?: string;
  readonly parentId?: string;
  readonly meta?: CanvasNodeMeta;
  readonly [key: string]: unknown;
}

export interface CanvasDocumentNode extends CanvasNodeBase {
  readonly type: 'document';
  readonly docPath: string;
}

export interface CanvasMediaNode extends CanvasNodeBase {
  readonly type: 'media';
  readonly kind: 'image' | 'audio' | 'video' | 'doc';
}

export interface CanvasTextNode extends CanvasNodeBase {
  readonly type: 'text';
  /** 分块子块元数据：仅 split 生成的块携带，chunkIndex/sourceNodeId 成对出现。 */
  readonly chunkIndex?: number;
  readonly sourceNodeId?: string;
}

export interface CanvasGroupNode extends CanvasNodeBase {
  readonly type: 'group';
}

/** AI 节点输出形态：纯文本、JSON、Markdown 表格；缺省 text。 */
export type CanvasAiOutput = 'text' | 'json' | 'table';

export interface CanvasAiNode extends CanvasNodeBase {
  readonly type: 'ai';
  /** 本节点提示词正文；缺省视为空提示词。 */
  readonly text?: string;
  /** CR-20261121-53：本节点选用的模型 id；未选择时缺省。 */
  readonly model?: string;
  /** 结构化输出形态；缺省 text。 */
  readonly output?: CanvasAiOutput;
}

export interface CanvasPromptNode extends CanvasNodeBase {
  readonly type: 'prompt';
  /** CR-20261121-53：提示词正文（多行）；缺省视为空提示词。 */
  readonly text?: string;
}

/** 分块方式：只切分，或切分后逐块提炼。 */
export type CanvasSplitMode = 'split' | 'refine';

export interface CanvasSplitNode extends CanvasNodeBase {
  readonly type: 'split';
  /** 缺省视为 'split'。 */
  readonly mode?: CanvasSplitMode;
  /** 目标块大小（字符）；缺省时由调用方按 provider 预算决定。 */
  readonly chunkChars?: number;
  /** refine 模式的提炼提示词；缺省用内置默认指令。 */
  readonly text?: string;
  /** 提炼选用的模型 id；缺省用全局模型。 */
  readonly model?: string;
}

export interface CanvasMergeNode extends CanvasNodeBase {
  readonly type: 'merge';
  /** 汇总提示词；缺省用内置默认指令。 */
  readonly text?: string;
  /** 汇总选用的模型 id；缺省用全局模型。 */
  readonly model?: string;
}

/** 路由判定方式：关键词包含匹配，或 AI 逐段判定。 */
export type CanvasRouteMatch = 'keyword' | 'ai';

export interface CanvasRouteNode extends CanvasNodeBase {
  readonly type: 'route';
  /** 规则正文：keyword=换行/逗号分隔关键词；ai=自然语言判定说明。 */
  readonly text?: string;
  /** 判定方式；缺省 keyword。 */
  readonly match?: CanvasRouteMatch;
  /** ai 判定选用的模型；keyword 模式忽略。 */
  readonly model?: string;
  /** 命中段拼接前按归一化文本去重；缺省 false。 */
  readonly dedupe?: boolean;
}

/** 抓取节点：把 HTTPS 页面正文写入唯一文本目标；协议/主机策略在运行时强制。 */
export interface CanvasFetchNode extends CanvasNodeBase {
  readonly type: 'fetch';
  /** 目标 URL；缺省视为未填写。schema 只校验非空字符串，不校验协议。 */
  readonly url?: string;
}

/** 检索证据快照：命中片段与其勾选状态。 */
export interface CanvasRecallEvidence {
  readonly chunkId: string;
  readonly docPath: string;
  readonly title: string;
  readonly heading?: string;
  readonly snippet: string;
  readonly score: number;
  readonly selected: boolean;
}

/** 全局检索节点：问题文本 + 证据包；索引与向量由运行时外部提供。 */
export interface CanvasRecallNode extends CanvasNodeBase {
  readonly type: 'recall';
  /** 问题文本；缺省视为未填写。 */
  readonly query?: string;
  /** 证据快照；最多 50 项。 */
  readonly evidence?: readonly CanvasRecallEvidence[];
}

export type CanvasNode =
  | CanvasDocumentNode
  | CanvasMediaNode
  | CanvasTextNode
  | CanvasGroupNode
  | CanvasAiNode
  | CanvasPromptNode
  | CanvasSplitNode
  | CanvasMergeNode
  | CanvasRouteNode
  | CanvasFetchNode
  | CanvasRecallNode;

/** 连线样式（纯渲染提示）：缺省键 = 实线 / 单向 / 默认色 / 曲线。 */
export type CanvasEdgeLine = 'solid' | 'dashed';
export type CanvasEdgeArrow = 'end' | 'both' | 'none';
export type CanvasEdgeColor = 'default' | 'primary' | 'success' | 'warning' | 'danger';
export type CanvasEdgeRoute = 'curve' | 'orthogonal';

export interface CanvasEdgeStyle {
  readonly line?: CanvasEdgeLine;
  readonly arrow?: CanvasEdgeArrow;
  readonly color?: CanvasEdgeColor;
  readonly route?: CanvasEdgeRoute;
  readonly [key: string]: unknown;
}

export interface CanvasEdge {
  readonly id: string;
  readonly from: CanvasEndpoint;
  readonly to: CanvasEndpoint;
  readonly label?: string;
  readonly flow?: string;
  /** 可选渲染样式；未知子键由旧版本原样保留。 */
  readonly style?: CanvasEdgeStyle;
  readonly [key: string]: unknown;
}

export interface CanvasProjection {
  readonly nodes: readonly CanvasNode[];
  readonly edges: readonly CanvasEdge[];
}

export interface CanvasInspection {
  readonly issues: readonly CanvasSchemaIssue[];
  readonly projection: CanvasProjection;
}

export interface CanvasValidation {
  readonly valid: boolean;
  readonly issues: readonly CanvasSchemaIssue[];
}

export interface CanvasPortInput {
  readonly id: string;
  readonly dir: CanvasPortDirection;
  readonly name?: string;
  readonly [key: string]: unknown;
}

export interface CanvasEndpointInput {
  readonly nodeId: string;
  readonly portId?: string;
  readonly [key: string]: unknown;
}

export interface CanvasNodeInput {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly w?: number;
  readonly h?: number;
  readonly type?:
    | 'document'
    | 'media'
    | 'text'
    | 'group'
    | 'ai'
    | 'prompt'
    | 'split'
    | 'merge'
    | 'route'
    | 'fetch'
    | 'recall';
  readonly ports?: readonly CanvasPortInput[];
  readonly label?: string;
  readonly parentId?: string;
  readonly docPath?: string;
  readonly kind?: 'image' | 'audio' | 'video' | 'doc';
  readonly mode?: CanvasSplitMode;
  readonly chunkChars?: number;
  readonly output?: CanvasAiOutput;
  readonly match?: CanvasRouteMatch;
  readonly dedupe?: boolean;
  /** fetch 节点目标 URL；null 删除字段。 */
  readonly url?: string;
  /** recall 节点问题文本；null 删除字段。 */
  readonly query?: string;
  /** recall 节点证据快照；null 删除字段。 */
  readonly evidence?: readonly CanvasRecallEvidence[];
  readonly meta?: CanvasNodeMeta;
  readonly [key: string]: unknown;
}

export interface CanvasEdgeInput {
  readonly id: string;
  readonly from: CanvasEndpointInput;
  readonly to: CanvasEndpointInput;
  readonly label?: string;
  readonly flow?: string;
  readonly style?: CanvasEdgeStyle;
  readonly [key: string]: unknown;
}

export interface CanvasMoveEntry {
  readonly id: string;
  readonly dx: number;
  readonly dy: number;
}

/** 画布级元信息变更：目前只承载 AI 背景，null=删除字段。 */
export interface CanvasMetaChanges {
  readonly aiContext?: string | null;
}

export type CanvasCommand =
  | { readonly kind: 'move'; readonly entries: readonly CanvasMoveEntry[] }
  | { readonly kind: 'addNode'; readonly node: CanvasNodeInput; readonly index?: number }
  | { readonly kind: 'removeNode'; readonly id: string }
  | { readonly kind: 'restoreNode'; readonly entry: CanvasNodeInput; readonly index: number }
  | { readonly kind: 'addEdge'; readonly edge: CanvasEdgeInput; readonly index?: number }
  | { readonly kind: 'removeEdge'; readonly id: string }
  | { readonly kind: 'updateCanvasMeta'; readonly changes: CanvasMetaChanges }
  | {
      readonly kind: 'updateNode';
      readonly id: string;
      readonly changes: {
        readonly label?: string | null;
        readonly docPath?: string | null;
        readonly w?: number | null;
        readonly h?: number | null;
        /** ai/prompt/split/merge/route 节点正文；null 删除字段。 */
        readonly text?: string | null;
        /** CR-20261121-53：ai/split/merge/route 节点选用模型；null 删除字段（未选择）。 */
        readonly model?: string | null;
        /** split 节点的分块方式；null 删除字段（缺省 split）。 */
        readonly mode?: CanvasSplitMode | null;
        /** split 节点的目标块大小；null 删除字段（按预算）。 */
        readonly chunkChars?: number | null;
        /** ai 节点的输出形态；null 删除字段（缺省 text）。 */
        readonly output?: CanvasAiOutput | null;
        /** route 节点的判定方式；null 删除字段（缺省 keyword）。 */
        readonly match?: CanvasRouteMatch | null;
        /** route 节点是否按归一化文本去重；null 删除字段（缺省 false）。 */
        readonly dedupe?: boolean | null;
        /** fetch 节点目标 URL；null 删除字段。 */
        readonly url?: string | null;
        /** recall 节点问题文本；null 删除字段。 */
        readonly query?: string | null;
        /** recall 节点证据快照；null 删除字段。 */
        readonly evidence?: readonly CanvasRecallEvidence[] | null;
        /** 节点级 meta 整体替换；null 删除字段。用于结果来源与历史版本标记。 */
        readonly meta?: CanvasNodeMeta | null;
      };
    };

export interface CanvasCommandError {
  readonly commandIndex: number;
  readonly code: CanvasSchemaIssueCode | 'E_MUTATE_COMMAND' | 'E_MUTATE_TARGET';
  readonly message: string;
  readonly path?: string;
}

export type CanvasMutateResult =
  | {
      readonly ok: true;
      readonly document: CanvasDocument;
      /** 已按可直接整批 undo 的顺序排列，调用方不得再次反转。 */
      readonly inverse: readonly CanvasCommand[];
      readonly inspection: CanvasInspection;
    }
  | {
      readonly ok: false;
      readonly kind: 'document';
      readonly issues: readonly CanvasSchemaIssue[];
    }
  | {
      readonly ok: false;
      readonly kind: 'command';
      readonly errors: readonly CanvasCommandError[];
    };
