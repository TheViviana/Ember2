# Ember2 节点扩展可执行方案（v1.0）

状态：设计稿，待评审
上游：用户草案 v0.1（节点扩展简短方案）
定位：本文件是**可执行实施方案**，不是改动记录；实现完成后另记 CHANGELOG，冲突时以本文件与既有产品 spec 为准。

---

## 0. 一句话结论

P0 从「3 个新节点」收敛为 **2 个新节点类型 + 1 个 AI 节点扩展**：

| 交付物 | 形态 | 新增节点类型 | 新增 IPC |
|---|---|---|---|
| 结构化提取 | 扩展现有 `ai` 节点（`output` 字段） | 否 | 否 |
| 条件路由 | 新类型 `route`（单输出，筛选+拼接） | 是 | 否 |
| 网页抓取 | 新类型 `fetch` | 是 | 是（`web_fetch`） |

原 P0/P1 中的「内容变换、过滤/去重、人工确认/暂停、节点内联编辑」全部**合并或取消**；P2 整体延后。理由见 §6。

---

## 1. 决定设计边界的现状事实

先对齐四条硬约束，后面的设计都由此推导。

### 1.1 新增节点类型 = 五触点固定成本

节点类型是白名单，[node-types.ts](file:///Users/zero/Downloads/Ember2/packages/canvas-format/src/node-types.ts#L2-L11) 只有 8 类。新增一类必须逐项确认：

| 触点 | 落点 |
|---|---|
| schema | [types.ts](file:///Users/zero/Downloads/Ember2/packages/canvas-format/src/types.ts)、[document.ts](file:///Users/zero/Downloads/Ember2/packages/canvas-format/src/document.ts)、[mutate.ts](file:///Users/zero/Downloads/Ember2/packages/canvas-format/src/mutate.ts) |
| 投影 | [node-layout.ts](file:///Users/zero/Downloads/Ember2/src/app/canvas/node-layout.ts#L234-L303) `extractNodeViews` + 固定尺寸常量 |
| 工厂 | [canvas-interactions.ts](file:///Users/zero/Downloads/Ember2/src/app/canvas/canvas-interactions.ts) |
| 渲染 | [node-layer.ts](file:///Users/zero/Downloads/Ember2/src/app/canvas/node-layer.ts) |
| 菜单 | [CanvasMenus.tsx](file:///Users/zero/Downloads/Ember2/src/app/canvas/CanvasMenus.tsx) |

覆盖断言在 [node-type-coverage.test.ts](file:///Users/zero/Downloads/Ember2/tests/app/canvas/node-type-coverage.test.ts)，新增类型不回填即红。ADR 0002 明确**暂不引入注册表**，升级门槛是「漏改 ≥2 处或单次 ≥6 文件跨层」，见 [ADR 0002](file:///Users/zero/Downloads/Ember2/docs/adr/0002-ipc-thickness-and-canvas-extension.md#L27-L50)。

**结论**：每新增一个类型都要付一次固定成本，所以能复用 `ai` 节点语义的能力不新建类型。

### 1.2 连线是结构提示，不是数据流

画布没有数据载荷通道：runner 自己遍历邻居、读文档或读邻居 `label`，再写目标 `label`。证据：

- AI 节点：[collectAiNeighbors](file:///Users/zero/Downloads/Ember2/src/app/canvas/ai-node-execution.ts#L62-L116) + [ai-node-run.ts](file:///Users/zero/Downloads/Ember2/src/app/canvas/ai-node-run.ts#L72-L131)
- 分块/汇总：[collectSplitConfig](file:///Users/zero/Downloads/Ember2/src/app/canvas/split-node-execution.ts#L93-L124)、[collectMergeConfig](file:///Users/zero/Downloads/Ember2/src/app/canvas/split-node-execution.ts#L135-L178)

**结论**：所谓「逻辑节点」的唯一可落地语义，是**按规则决定把什么内容写进哪个文本节点**，而不是动态决定哪条边被激活。

### 1.3 执行是手动、单任务，没有自动传播

- 每个节点由用户点运行钮触发；`ai` / `split` / `merge` 共用一把单任务锁，见 [use-canvas-ai-runs.ts](file:///Users/zero/Downloads/Ember2/src/app/canvas/use-canvas-ai-runs.ts#L140-L144)。
- 运行结果写回后不会自动触发下游。

**结论**：「人工确认/暂停节点」没有可暂停的自动链条；「确认」已经由「结果是可编辑文本 + 下游需手动运行」天然实现。删除该节点类型。

### 1.4 端口是单 in/out 硬编码

端口 schema 支持多端口，但交互层写死单端口：

- 命中测试固定左 `in` / 右 `out`：[engine.ts](file:///Users/zero/Downloads/Ember2/src/app/canvas/engine.ts#L922-L944)
- 连线创建固定 `portId: 'in'/'out'`：[interaction.ts](file:///Users/zero/Downloads/Ember2/src/app/canvas/interaction.ts#L480-L570)
- 新建并连边同样写死：[canvas-interactions.ts](file:///Users/zero/Downloads/Ember2/src/app/canvas/canvas-interactions.ts#L334-L347)

**结论**：真正的「多路分支节点」需要改端口命中、端口渲染、边锚点与连线 UX，成本远大于一个节点。P0 用**单输出路由**，多端口分支延后（见 §9 决策点 2）。

### 1.5 外部网络必须走 Rust IPC

- CSP 只允许 `connect-src 'self' ipc:`，WebView 内不能直连外网：[tauri.conf.json](file:///Users/zero/Downloads/Ember2/src-tauri/tauri.conf.json#L29-L30)
- 网络能力已在 Rust 存在（AI 流式、联网翻译），依赖 `reqwest`：[Cargo.toml](file:///Users/zero/Downloads/Ember2/src-tauri/Cargo.toml#L29-L30)
- IPC 调用必须经 [app-api.ts](file:///Users/zero/Downloads/Ember2/src/data/app-api.ts) 收口，命令名受 IPC allowlist 门禁约束。

**结论**：URL 抓取必然新增一条 `web_fetch` IPC；HTML→Markdown 属于业务格式转换，留在 TS（`src/core`），Rust 只负责「受控取字节」。

### 1.6 schema 版本：新增节点类型应按前例升 v4，且一次批量

`CANVAS_SCHEMA_VERSION = 3`，v2 可读、首次保存升 v3；v3 的升级理由就是「新增 split/merge 节点类型」，见 [canvas-format.md](file:///Users/zero/Downloads/Ember2/docs/canvas-format.md#L9-L11)。信封只接受 2 与当前版本：[format.ts](file:///Users/zero/Downloads/Ember2/src/app/canvas/format.ts#L54-L61)。

**结论**：`route` 与 `fetch` 同批升 **v4**；v2/v3 读入并在首次保存写 v4。`ai.output` 是可选未知字段，旧版会原样保留，不单独触发版本变更。

**前提核实（2026-11-28，已验证为「宽容」）**：

- [document.ts](file:///Users/zero/Downloads/Ember2/packages/canvas-format/src/document.ts) 的 `inspectNode` 只对已知字段逐个 `hasOwn` 校验，**没有任何 `Object.keys` 遍历拒绝未知字段**。
- 测试已钉死该行为：未知节点字段 `customNode`、未知边字段 `customEdge`、未知顶层 `customRoot`、端口上的 `side` 均被保留并通过校验，见 [inspection.test.ts](file:///Users/zero/Downloads/Ember2/tests/packages/canvas-format/inspection.test.ts#L296-L323)。
- `mutate` 不触碰未修改条目，嵌套自定义字段原样保留，见 [mutate-input-copy.test.ts](file:///Users/zero/Downloads/Ember2/tests/packages/canvas-format/mutate-input-copy.test.ts#L37-L60)。
- 信封层 `parseCanvasDocument` 只做 `{ ...raw, schemaVersion, nodes, edges }`，同样保留未知字段，见 [format.ts](file:///Users/zero/Downloads/Ember2/src/app/canvas/format.ts#L69)。

因此：M1 写出的 `ai.output` 在 1.3.0 下是「未知字段」，被原样保留、渲染忽略、行为退化为 text，**不会触发 `E_SCHEMA_FIELD`**。M1 无需升版本。唯一边界：若历史画布在**非 `ai`** 节点上手写过 `output`，M1 的新规则会拒绝它；真实数据中不存在该字段，记录为已知边界，不做兼容垫片。

---

## 2. P0 总览

| 编号 | 节点 | 输入 | 输出 | AI | 写盘方式 | 风险 |
|---|---|---|---|---|---|---|
| P0-1 | `ai` + `output` | 文档素材 / 提示词 | 文本节点或空文档 | 是 | `updateNode.label` / 条件写文档 | 低 |
| P0-2 | `route` | 上游文本节点（多段） | 命中的文本 → 单个文本节点 | 可选 | `updateNode.label` | 中（语义误解） |
| P0-3 | `fetch` | URL | 正文 Markdown → 单个文本节点 | 否 | `updateNode.label` | 高（网络/安全/抽取质量） |

三者都遵守同一条不变量：**失败不写、无命中不写、不静默清空目标**。所有文本写回都是一条可撤销命令。

---

## 3. P0-1：AI 结构化输出（扩展 `ai`，不新增类型）

### 3.1 职责与非目标

职责：让现有 AI 节点在保留「文档进 → 文本/文档出」语义的前提下，把输出约束为 JSON / Markdown 表格，并做确定性后处理。

非目标：
- 不做字段级下游消费（画布没有数据通道）。
- 不做独立卡片、独立类型、独立模型选择。
- 不自动写入文档（仍只允许空 `.md`，沿用现有预检与 `expectedSha` 条件写）。

### 3.2 数据结构

```ts
// packages/canvas-format/src/types.ts
export type CanvasAiOutput = 'text' | 'json' | 'table';

export interface CanvasAiNode extends CanvasNodeBase {
  readonly type: 'ai';
  readonly text?: string;
  readonly model?: string;
  /** 结构化输出形态；缺省 text。 */
  readonly output?: CanvasAiOutput;
}
```

`CanvasCommand.updateNode.changes` 增加：

```ts
readonly output?: CanvasAiOutput | null; // null 删除字段（回退 text）
```

校验规则（`document.ts`）：
- `output` 仅允许出现在 `ai`；其它类型携带 → `E_SCHEMA_FIELD`。
- 值必须是 `text | json | table`。
- 现有「`text`/`model` 可携带类型集合」不变。

`mutate.ts` 的 `isAllowedKey` 与变更键白名单同步加入 `output`。

### 3.3 输入 / 输出 / 配置

| 项 | 定义 |
|---|---|
| 素材输入 | `document → ai`，按连线顺序、按节点去重，多篇可用（同现状） |
| 指令输入 | 节点自身 `text`，或 `prompt → ai` 的提示词（同现状） |
| 输出目标 | 首个直连 `text`（写 `label`），或 `ai → 空 document`（条件写）；两者同时存在时拒绝 |
| 配置项 | `output`：文本 / JSON / 表格；`model`：沿用 |
| 缺省 | `output` 缺省 = 文本，行为与现在完全一致 |

### 3.4 执行语义

1. 沿用 [ai-node-run.ts](file:///Users/zero/Downloads/Ember2/src/app/canvas/ai-node-run.ts) 的邻居收集、长度上限、失败提示、模型解析、取消与写回。
2. 新增纯函数 `finalizeAiOutput`，签名与返回类型**固定如下**（§3.4 的实现契约，不留解释空间）：

```ts
// src/app/canvas/ai-output-format.ts
export type AiFinalizeResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: 'truncated' | 'malformed'; readonly text: string };

export function finalizeAiOutput(raw: string, output: CanvasAiOutput): AiFinalizeResult;
```

   - `text`：trim → `{ ok: true, text }`。
   - `json`：去围栏 → `JSON.parse` → `JSON.stringify(value, null, 2)`；失败 → `{ ok: false, reason: classifyJsonFailure(raw), text: raw }`。
   - `table`：去围栏；可转则转 Markdown 表格；不可转 → `{ ok: true, text: raw }`（**table 模式永不报失败**）。

3. 写回仍是**一次性命令**：文本走 `updateNode.label`，文档走 `writeDocText` + `expectedSha`。

4. `classifyJsonFailure(text)` 判定规则（写死）：

   1. 去围栏 + trim；不以 `{` 或 `[` 开头 → `malformed`。
   2. `text.length >= AI_OUTPUT_TRUNCATION_GUARD_CHARS`（`95_000`，即 100k 写回上限的 95%，仅用于文案归类、不改变写回行为）→ `truncated`。
   3. 结构扫描：逐字符跟踪字符串/转义与 `{}`/`[]` 深度。EOF 时仍在字符串内或深度 > 0 → `truncated`；出现不匹配闭括号 → `malformed`。
   4. 结构已闭合但 `JSON.parse` 仍失败 → `malformed`。

5. 两种失败文案由 `reason` 选常量，`ai-node-run.ts` 不得自行拼字符串：

```ts
export const AI_OUTPUT_TRUNCATED_NOTICE = '输出可能被截断（接近模型上限），已写入原文';
export const AI_OUTPUT_MALFORMED_NOTICE = '模型未按 JSON 输出，已写入原文';
```

6. `table` 的 JSON→Markdown 规则（写死）：

   - 仅当值是**非空数组且元素全为 plain object**、且首对象键数 > 0 时转换；空数组、含非对象元素、首对象无键 → 原样走 text 路径，不报错。
   - 表头取**首个对象**的 `Object.keys` 顺序；后续对象缺失的键填空串，多出的键忽略。
   - 单元格：string 原样；number/boolean `String()`；`null` → 空串；嵌套 object/array → `JSON.stringify`；随后 `|` → `\|`，`\r?\n` → 单个空格（防止撑破表格）。
   - 表格代码块与转义规则由纯函数单测钉死，验收不再依赖主观判断。

   > 当前 AI 流只有 `delta/done/error`，**没有 `finish_reason`**（[ipc.ts](file:///Users/zero/Downloads/Ember2/src/types/ipc.ts#L571-L589)），因此步骤 4 是启发式。P1 若在 `done` 事件补 `finishReason`，只替换 `classifyJsonFailure` 的实现，返回类型与调用方不变。

### 3.5 失败处理矩阵

| 情况 | 行为 |
|---|---|
| 未配置模型 | 提示「请先双击 AI 节点选择模型」，不写 |
| 输出目标不唯一 / 缺失 | 提示，不写（沿用现状） |
| 素材为空 / 超长 | 提示，不写（沿用现状） |
| JSON 解析失败（截断） | 写入原文 + 「可能被截断」警告 + 红色闪态 |
| JSON 解析失败（格式不符） | 写入原文 + 「未按 JSON 输出」警告 + 红色闪态 |
| 用户取消 | 不写，不新增历史（沿用现状） |
| 画布只读 | 运行前拒绝（沿用现状） |

### 3.6 UI 交互

AI 卡片头部（[ai-node-card.ts](file:///Users/zero/Downloads/Ember2/src/app/canvas/ai-node-card.ts#L49-L66)）在模型左侧加一个 `data-node-control` 输出 chip：

```
┌ AI 步骤        [文本 ▾]  [模型]   ▶ ┐
│ （提示词 textarea）                  │
└──────────────────────────────────────┘
```

- 单击 chip 循环：文本 → JSON → 表格 → 文本；写入一条 `updateNode.output`。
- 双击 chip 不触发节点编辑。
- 运行时 chip 保留，但不可切换（避免运行中改语义）。

### 3.7 文件落点

| 文件 | 改动 |
|---|---|
| `packages/canvas-format/src/types.ts` | `CanvasAiOutput`、`CanvasAiNode.output`、命令字段 |
| `packages/canvas-format/src/document.ts` | `output` 类型/归属校验 |
| `packages/canvas-format/src/mutate.ts` | 白名单 + 变更校验 |
| `src/app/canvas/ai-output-format.ts`（新） | 纯函数：围栏剥离、JSON 规范化、数组→Markdown 表格 |
| `src/app/canvas/ai-node-execution.ts` | 输出契约拼进 system |
| `src/app/canvas/ai-node-run.ts` | 调用后处理，解析失败警告 |
| `src/app/canvas/ai-node-card.ts` | 输出 chip + `setOutput` |
| `src/app/canvas/node-layer.ts` | 注入 `onUpdateAiOutput`，投影 `output` |
| `src/app/canvas/canvas-interactions.ts` | `createUpdateAiOutputCommand` |
| `src/app/canvas/CanvasView.module.css` | chip 样式（复用 chip 令牌） |
| `tests/app/canvas/ai-output-format.test.ts`（新） | 围栏/JSON/表格/失败分类（truncated vs malformed） |
| `tests/app/canvas/ai-node-run.test.ts` | 三种 output 的写回与失败 |

### 3.8 验收

- 文档 → AI（JSON）→ 文本：结果写入合法 JSON，围栏被剥离。
- 同一流程切「表格」：写作 Markdown 表格。
- 模型返回非 JSON：目标写入原文，出现警告与红色闪态。
- 模型输出半截 JSON：文案为「可能被截断」，与格式不符文案区分。
- 撤销一次即回到运行前全文；重做一次得到相同结果。
- 旧画布（无 `output`）行为零变化。

### 3.9 何时才升级为独立 `extract` 类型

满足任一条件再立独立类型，否则维持扩展：
1. 卡片头部控件已超过 4 个，或 `output` 语义继续膨胀（字段选择、schema 编辑）。
2. 需要在卡片内**直接渲染表格/JSON 视图**，而不只是写文本。
3. 下游出现真正的结构化消费需求（这需要先有数据通道，属于架构级变更）。

独立类型的额外成本 = 五触点 + 一条 coverage 声明 + 一个卡片模块（约 8–10 个文件）。

---

## 4. P0-2：`route` 路由节点

### 4.1 语义（一句话）

把上游多段文本按规则筛出命中项，去重可选，拼成一段写入唯一的下游文本节点；**无命中不写**。

不叫 `branch` 的原因：画布没有多端口激活语义，叫 branch 会让人误以为能动态选边。P0 明确为「筛选 + 拼接 + 单目标写回」。

### 4.2 数据结构

```ts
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
```

字段命名刻意避开 `mode`：`mode` 目前只属于 `split`（`split | refine`），复用会迫使校验规则按类型分叉。`match` 是 route 专属。

校验规则：
- `match` 仅 `route`，枚举 `keyword | ai`。
- `dedupe` 仅 `route`，boolean。
- `model` 可携带类型扩为 `ai | split | merge | route`。
- `text` 可携带类型扩为 `ai | prompt | split | merge | route`。
- 缺省端口投影仍为 in/out 各 1。

### 4.3 输入 / 输出 / 配置

| 项 | 定义 |
|---|---|
| 输入 | 直连入边的 `text` 节点，按连线在文档中的顺序；多段去重（同节点只取一次） |
| 忽略 | 非 text 邻居（document 需先经 split 变块）；自环 |
| 输出 | 首个直连出边的 `text` 节点；不存在则运行前拒绝 |
| 配置 | `match`（关键词 / AI 判定）、`text`（关键词表或判定说明）、`dedupe`、`model`（仅 AI） |
| 上限 | 输入总字符沿用 `SPLIT_MAX_TOTAL_CHARS`；输出沿用 `AI_RUN_MAX_CHARS`（100k） |

### 4.4 执行语义

1. 运行前校验：有输入、有唯一文本输出、输出 ≠ 输入、非只读；否则提示并不执行。
2. 关键词模式（同步，零 AI）：
   - 规则按换行/英文逗号/中文逗号/`|` 切分，trim、小写、丢弃空串。
   - 命中 = 片段文本（小写）包含任一关键词。
   - 规则为空 → 拒绝执行并提示「请填写关键词或改 AI 判定」。
3. AI 判定模式：
   - 用 `startChatSession` 发起一次非流式（消费累积文本）判定。
   - system：规则 + 「只返回命中编号的 JSON 数组，例如 [1,3]；不要输出其它文字」。
   - user：`【1】片段…\n【2】片段…`。
   - 返回解析为编号数组；越界/非数组/解析失败 → **不写**，提示「AI 判定结果无法解析」。
   - 模型缺省用全局模型；节点 `model` 优先。
4. 后处理：
   - 按原顺序取命中片段；`dedupe=true` 时按「空白折叠 + 小写」归一化去重，保留首个。
   - 用 `\n\n` 拼接；超过输出上限 → 拒绝并提示。
5. 写回：一条 `updateNode { label }` 命令写目标文本节点；成功闪绿，失败闪红并提示「未做任何修改」。
6. 无命中：不写、不清空目标，提示「无命中片段，目标保持不变」。

路由运行依赖（与 `route-node-run.ts` 对齐）：

```ts
export interface RouteRunDeps {
  readonly isReadOnly: () => boolean;
  /** 返回路由节点的只读快照，不是画布文档节点引用。 */
  readonly readNode: (nodeId: string) => RouteRunNode | null;
  readonly collectInputs: (nodeId: string) => {
    readonly fragments: readonly string[];
    readonly targetId: string | null;
  };
  readonly judgeByAi: (
    rule: string,
    fragments: readonly string[],
    model?: string,
    signal?: AbortSignal,
  ) => Promise<RouteRunJudgeResult | { readonly ok: false }>;
  readonly notice: (message: string) => void;
  readonly flash: (nodeId: string, kind: 'ok' | 'fail') => void;
  readonly executeCommands: (commands: readonly CanvasCommand[]) => void;
  /** abort 后不写、不闪、不记录结果；AI 判定必须据此结算。 */
  readonly signal?: AbortSignal;
}
```

`readNode` 返回 `RouteRunNode` 只读快照（字段全为 `readonly`），不是文档节点引用；若后续改为直接暴露引用，必须收窄为 `Readonly<Pick<CanvasRouteNode, 'id' | 'label' | 'text' | 'match' | 'model' | 'dedupe'>>`。

### 4.5 运行结果（瞬态，不落盘）

```ts
export type RouteRunOutcome =
  | { readonly kind: 'matched'; readonly inputCount: number; readonly hitCount: number; readonly targetNodeId: string }
  | { readonly kind: 'no-match'; readonly inputCount: number }
  | { readonly kind: 'failed'; readonly reason: 'no-input' | 'no-target' | 'empty-rule' | 'too-long' | 'ai-parse' | 'cancelled' | 'apply' };
```

只存 engine 内存（同 split 的瞬态进度），不新增 schema 字段。`cancelled` 仍返回 `{ kind: 'failed', reason: 'cancelled' }`；UI 层不展示状态、不记录可展示 outcome。

### 4.6 失败处理矩阵

| 情况 | 行为 |
|---|---|
| 无上游文本 | 提示「请把文本块连到路由节点」，不写 |
| 无下游文本 / 多个下游 | 提示，不写（与 AI 的「输出目标不唯一」同口径） |
| 关键词规则为空 | 提示，不执行 |
| AI 判定解析失败 | 不写，警告 |
| 命中 0 段 | 不写，提示 |
| 输出超长 | 不写，提示减少输入 |
| 取消 | 不写，不新增历史 |
| 只读画布 | 运行前拒绝 |

### 4.7 UI

固定尺寸卡片（建议 320×170），复用 step 卡片的运行圆钮、模型 chip 与状态行：

```
┌ 路由                         [关键词 ▾]  [模型]  ▶ ┐
│ 上游 4 段 · 规则 2 条                              │
│ 命中 2/4 · 已写入「筛选结果」                       │
└────────────────────────────────────────────────────┘
```

- 模式 chip 点击循环「关键词 / AI 判定」；切到关键词时模型 chip 变灰但仍可点（仅提示不参与）。
- 状态行「已写入「X」」中的 `X` 恒为目标文本节点 label，用来显性化「单目标」；无命中或失败时改为「目标未变」，不显示写入文案。
- 运行中显示「运行中…」；完成后显示「命中 k/N」。逐段 AI 判定与运行中进度上报记为 P1，本批不做。
- 右键菜单：`执行 / 取消执行`、`选择模型`（仅 AI 模式显示）。

### 4.8 文件落点

| 层 | 文件 |
|---|---|
| schema | `types.ts`、`document.ts`、`mutate.ts`、`node-types.ts` |
| 投影 | `node-layout.ts`（`ROUTE_NODE_WIDTH/HEIGHT`、kind、match/dedupe/text） |
| 工厂 | `canvas-interactions.ts`（`createAddRouteNodeCommand`、配置命令） |
| 逻辑 | `src/app/canvas/route-config.ts`（收集/匹配/去重/拼接，纯函数） |
| 执行 | `src/app/canvas/route-node-run.ts`（DI，零 React/IPC） |
| 渲染 | `src/app/canvas/route-node-card.ts`（新）+ `node-layer.ts` + `node-class-names.ts` |
| 接线 | `use-canvas-ai-runs.ts`（并入单任务锁与运行态） |
| 菜单 | `CanvasMenus.tsx`（新建项 + 节点执行项） |
| 样式 | `CanvasView.module.css` |
| 测试 | `route-config.test.ts`、`route-node-run.test.ts`、`node-type-coverage.test.ts`、schema 测试 |

### 4.9 验收

- split 出 4 块 → route（关键词「成本|预算」）→ 文本：只写入命中块，按原顺序、`\n\n` 分隔。
- 改规则为无命中词：目标保持原内容，出现提示。
- 取消 AI 判定：目标不变，无历史。
- 撤销一次恢复目标全文；再撤销恢复规则变更（若同批）。
- 无下游文本时运行：只提示，不发起 AI 请求。

---

## 5. P0-3：`fetch` 网页抓取节点

### 5.1 边界

- 只做「URL → 正文 Markdown → 文本节点」。
- 不做：RSS、定时轮询、登录态、Cookie、POST、JSON API、脚本执行、图片下载。
- 只允许 HTTPS（MVP）；只解码 UTF-8。

### 5.2 数据结构

```ts
export interface CanvasFetchNode extends CanvasNodeBase {
  readonly type: 'fetch';
  /** 目标 URL；缺省表示未设置。 */
  readonly url?: string;
}
```

校验：`url` 仅 `fetch`；若存在必须是非空 string。**协议与主机策略不在 schema 校验**——否则一个 `http://` 手写值会让整幅画布进入 R8 只读；改为运行时预检 + Rust 强制。

### 5.3 IPC 契约

```ts
// src/types/ipc.ts
export interface WebFetchRequest {
  readonly url: string;
}

export interface WebFetchDto {
  /** 跟随重定向后的最终 URL。 */
  readonly url: string;
  readonly status: number;
  readonly contentType: string;
  /** 已按 UTF-8 解码的正文（可能被截断）。 */
  readonly text: string;
  readonly bytes: number;
  readonly truncated: boolean;
}
```

新增错误码（加入 `IPC_ERROR_CODES` 与 `docs/contract.md` §II）：

| code | 触发 |
|---|---|
| `E_FETCH_INVALID_URL` | URL 解析失败、含 userinfo、非 https |
| `E_FETCH_BLOCKED_HOST` | 解析到回环/私网/链路本地/组播/未指定地址 |
| `E_FETCH_REDIRECT` | 重定向超过 5 次，或重定向到非 https / 被禁主机 |
| `E_FETCH_TIMEOUT` | 连接或读取超过 15s |
| `E_FETCH_TOO_LARGE` | 正文超过 10 MiB |
| `E_FETCH_HTTP` | 非 2xx（`message` 带状态码） |
| `E_FETCH_NETWORK` | 其它传输失败 |
| `E_FETCH_TYPE` | `content-type` 不在白名单：`text/html`、`application/xhtml+xml`、`text/plain`、`text/markdown` |
| `E_ENCODING` | `content-type` 显式声明非 UTF-8 的 charset（如 `gbk`），或正文不是合法 UTF-8（MVP 限制） |

Rust 侧安全策略（必须在命令层强制，不依赖前端）：
1. 只允许 `https`；拒绝 URL 内嵌凭据。
2. DNS 解析后逐个校验 IP，拒绝 loopback / private / link-local / multicast / unspecified（IPv4 + IPv6）；**每次重定向后重新校验**。
3. 最多 5 次重定向；禁止跨协议。
4. 15s 总超时；流式读取，超过 10 MiB 立即中止。
5. 不发送 Cookie；固定 UA `Ember/<version>`；不跟随 `refresh`。
6. 只返回文本类 content-type；二进制直接拒绝。
7. charset 处理（只看 HTTP header，**不解析 HTML `<meta charset>`**）：
   - 只读 `content-type` 的 `charset` 参数（大小写不敏感，去掉可选引号）。
   - 显式且非 `utf-8`/`utf8`（如 `gbk`）→ 在读 body 前直接 `E_ENCODING`，文案「暂不支持非 UTF-8 页面（charset=gbk）」。
   - 缺失 → 按 UTF-8 解码，非法序列同样 `E_ENCODING`；解码前剥离 UTF-8 BOM。
   - 不读 meta、不做编码嗅探、不静默按 UTF-8 解 GBK；meta 探测属于 P2 以后的范围。

HTML→Markdown 留在 TS：新增 `src/core/html-to-markdown.ts`（零依赖、可单测），限定标签集：

`title`、`h1–h6`、`p`、`br`、`ul/ol/li`、`blockquote`、`pre/code`、`a`、`img`（只保留 alt）、`strong/em`。
丢弃 `script/style/noscript/iframe/svg`；未知标签按文本透传。正文容器优先 `article` → `main` → `body`。
**表格降级**：`table/thead/tbody/tr/th/td` 在 MVP 中按「单元格文本 + 换行」输出为纯文本，不生成 Markdown 表格；这是已接受的限制，列入 §8.4。

> 这是启发式抽取，不保证站点适配；结果写入文本节点后用户可直接编辑，这是 MVP 的质量兜底。

### 5.4 输入 / 输出 / 配置

| 项 | 定义 |
|---|---|
| 输入 | 无（URL 为配置） |
| 输出 | 首个直连 `text` 节点；无目标则**联网前**拒绝 |
| 配置 | `url`（卡片内联输入，失焦提交） |
| 结果格式 | `# 标题\n\n正文…`；正文为空则写入标题并提示「未抽取到正文」 |
| 上限 | 输出沿用 `AI_RUN_MAX_CHARS`；超出截断并提示 |

### 5.5 执行语义

1. 运行前：非只读、URL 非空且 https、有唯一文本目标；否则提示且不发起 IPC。
2. 调用 `webApi.fetch({ url })`；运行中卡片显示运行态并允许取消（MVP 取消仅忽略结果，Rust 请求按超时自然结束；Rust 侧主动 abort 记为 P1 可选，不阻塞本批）。
3. content-type 白名单外的响应直接提示，不写。
4. HTML → Markdown；纯文本原样；截断时附提示。
5. 单条 `updateNode { label }` 写回；成功后失效该路径预览缓存（若输出为文档时沿用，MVP 不写文档）。
6. 再次运行覆盖目标（用户显式点击才发生，无自动轮询）。

### 5.6 失败处理矩阵

| 情况 | 行为 |
|---|---|
| URL 为空 / 非 https | 提示，不联网 |
| 无输出文本节点 | 提示，不联网 |
| 只读画布 | 提示，不联网 |
| 私网/回环/重定向绕过 | Rust 返回 `E_FETCH_BLOCKED_HOST`/`E_FETCH_REDIRECT`，提示，不写 |
| 超时 / 过大 / 非 2xx | 提示对应文案，不写 |
| 非 HTML 文本类 | 按纯文本写入 |
| 二进制 / 非 UTF-8 | 提示，不写 |
| 正文抽取为空 | 写入标题，提示 |
| 取消 | 忽略结果，不写 |

### 5.7 UI

固定尺寸卡片（建议 320×150）：

```
┌ 网页                         HTTPS  ▶ ┐
│ https://example.com/post              │
│ 待抓取 · 目标「网页正文」              │
└───────────────────────────────────────┘
```

- URL 行是 `data-node-control` 输入框，失焦提交 `updateNode.url`；空值显示占位「粘贴 HTTPS 链接」。
- 运行中运行钮切停止；状态行显示「抓取中…」→「已写入 12.4k 字」或错误原因。
- 右键菜单：`执行 / 取消执行`。

### 5.8 文件落点

| 层 | 文件 |
|---|---|
| Rust | `src-tauri/src/net/fetch.rs`（策略 + 请求）、`commands.rs`（`web_fetch`）、`lib.rs` 注册 |
| 契约 | `src/types/ipc.ts`（DTO + 错误码）、`docs/contract.md`、`scripts/gates/ipc-allowlist.json` |
| 适配 | `src/data/app-api.ts`（`webApi.fetch`） |
| 转换 | `src/core/html-to-markdown.ts`（新，纯函数） |
| 节点 | 五触点同 route：`types/document/mutate/node-types`、`node-layout`、`canvas-interactions`、`node-layer`、`CanvasMenus` |
| 执行 | `src/app/canvas/fetch-node-run.ts`（DI：`fetchUrl`、`notice`、`executeCommands`、`flash`） |
| 接线 | `use-canvas-ai-runs.ts`（并入单任务锁） |
| 测试 | `tests/core/html-to-markdown.test.ts`、`tests/app/canvas/fetch-node-run.test.ts`、Rust 单元测试（IP 策略/重定向/大小）、coverage、schema |

### 5.9 验收

- 正常页面：写入标题 + 正文 Markdown，链接/列表/代码块结构正确。
- `content-type: text/html; charset=gbk`：`E_ENCODING`，文案含「暂不支持非 UTF-8 页面」，目标不变。
- `http://`、`javascript:`、含 `user@` 的 URL：前端拒绝，无 IPC。
- `https://127.0.0.1`、`https://10.0.0.1`、指向内网的重定向：Rust 拒绝。
- 2xx 但 `image/png`：`E_FETCH_TYPE`，目标不变。
- 20 MiB 页面：`E_FETCH_TOO_LARGE`，目标不变。
- 无输出目标：不发起网络请求。
- 撤销一次恢复目标原文。

---

## 6. P1 / P2 复核：合并、取消、延后

| 原项 | 原优先级 | 结论 | 理由 |
|---|---|---|---|
| 结构化提取 | P0 | **合并**进 `ai.output` | 输入/输出/模型/写回与 AI 完全同构，只差输出契约与后处理 |
| 内容变换（扩写/缩写/改写/摘要/问答） | P1 | **合并**进 AI（P2 再做预设 chip） | 现有 AI 已完整支持；预设只是提示词模板，不构成节点 |
| 过滤/去重 | P1 | **合并**进 `route` | 同一执行形态：读多段 → 规则 → 写一段 |
| 人工确认/暂停 | P1 | **取消** | 画布无自动传播，所有节点本就人工触发；结果可编辑 |
| 节点内联编辑 | P2 | **已完成**，无需新增 | 文本 `label`、AI 提示词、分块块编辑均已具备 |
| 条件分支（多端口） | P0 | **改语义 + 延后** | P0 用单输出 `route`；多端口需改端口命中/渲染/边锚点/连线 UX |
| 查询节点 | P1 | **延后到 P2** | 需批量读取全库正文；`vault_scan` 只有元数据，成本与性能风险高 |
| 节点模板 | P1 | **延后到 P2** | 是多选复制/实例化功能，不是节点类型；需模板存储与冲突策略 |
| 语义关联建议 | P2 | 延后 | 需全库索引 + 写入双链/标签的确认流；与 `route` 先验证多输入语义 |
| 嵌入向量 | P2 | 延后（P3） | 无 embedding 提供方契约、无向量存储、无检索 UI，工程量大 |
| RSS / 文件监视 | P2 | 延后 | 需常驻调度器；现有 watcher 只覆盖库内文件，RSS 要新增轮询与去重 |
| 通用 API 查询 / REST 字段映射 | P2 | 延后（P3） | SSRF + 凭据存储 + 字段映射 DSL，风险高于价值 |
| 延时 / 定时触发 | P2 | 延后 | 需调度器与睡眠唤醒策略，与「本地优先、按需运行」冲突 |
| 表格 / 图谱 / 仪表盘视图 | P2 | 延后，复用 board 纯函数 | [network.ts](file:///Users/zero/Downloads/Ember2/src/features/board/network.ts) 与 board 统计已有确定性实现，先别重写 |
| 子画布 / 节点组 | P2 | 延后（P3） | group 有 schema 无 UI；暴露端口需 schema 与执行语义扩展 |
| 运行历史 / 调试快照 | P2 | **降为 P0 支撑项（可选）** | 新 runner 在 engine 内存记录「最近一次：输入数/命中数/输出字数/错误」；**不进 schema、不落盘，随画布关闭即失**，避免被误解为持久化功能 |

**P1 复核结果**：P1 几乎被吸收或取消，剩下真正独立的是「运行历史（内存版）」与「模板（功能而非节点）」。不再单独排 P1 版本。

---

## 7. MVP 范围与实施顺序

### 范围

只做 §3、§4、§5；其余一律不做。单节点可运行、可串联、可撤销、失败不写，即达标。

### 阶段

| 阶段 | 内容 | 前置 | 产出文件量 |
|---|---|---|---|
| M1 | AI 结构化输出（`output`） | 无 | ~8 源文件 + 2 测试 |
| M2 | `route` 节点（v4 schema 批次起点） | M1（复用 AI 判定 session） | ~11 源文件 + 4 测试 |
| M3 | `fetch` 节点 + `web_fetch` IPC | M2（v4 已落地） | ~14 文件（含 Rust）+ 6 测试 |

顺序理由：M1 最小、可独立验证输出契约；M2 验证「五触点 + runner 接线」这套新类型流程；M3 风险最高（网络/安全/HTML），放最后，且安全策略必须在合并前完成单测。

### M1 的 PR 切分

M1 不做一个大 PR，拆成三个可独立合并、独立验收的 PR：

| PR | 范围 | 关键文件 | 独立验收 | 依赖 |
|---|---|---|---|---|
| M1-a | schema + 纯函数 | `packages/canvas-format/src/{types,document,mutate}.ts`、`src/app/canvas/ai-output-format.ts`、package 测试 + 纯函数测试 | 旧画布零变化；`output` 缺省即 text；未知字段宽容不误伤；JSON/表格/失败分类全绿 | 无 |
| M1-b | 执行链 | `ai-node-execution.ts`（system 契约）、`ai-node-run.ts`（后处理 + 两套文案）、runner 测试 | 三种 output 写回；truncated/malformed 文案分流；取消不写；撤销/重做 | M1-a |
| M1-c | 卡片 UI | `ai-node-card.ts`、`node-layer.ts`、`canvas-interactions.ts`、`CanvasView.module.css` + 卡片/命令测试 | chip 循环；运行中不可切换；双击不触发编辑；命令可撤销 | M1-b |

门禁：每个 PR 跑 `typecheck + lint + gate + test`；M1-c 合并前跑一次完整 `pnpm run check`。这样 schema、执行、UI 的 review 边界清晰，不会出现单 PR 跨 8 个文件无法评审。

### v4 版本批次

- **M1 不升版本**：`output` 是可选字段，v3 校验器不认识但会原样保留。
- **M2 起始升 v4**：`CANVAS_SCHEMA_VERSION = 4`，`format.ts` 接受 2/3/4 并统一写 4；`isLegacyCanvasText` 覆盖 2/3。
- **M3 同批**：`fetch` 直接进 v4，不再二次升版。
- 同步更新 `docs/canvas-format.md` §1/§3 与 fixtures 测试。
- **发布说明必须显式告知**：v4 画布在旧版 Ember 上会报「不支持的画布版本」，而不是整幅只读；首次保存即写 v4，升级不可逆。这是有意的取舍（明确失败优于静默降级）。

> 若产品决定 M2、M3 分开发版，则 M2 升 v4、M3 仍属 v4；禁止为单个节点再升 v5。

---

## 8. 验收标准

### 8.1 通用门禁

```bash
pnpm run typecheck
pnpm run lint
pnpm run gate
pnpm run test
pnpm run build
pnpm run verify:spatial
```

M3 额外：

```bash
pnpm run check:rust   # fmt + check + clippy -D warnings + test + audit
```

### 8.2 架构不变量

1. `src/core` 新代码不 import React / Tauri API（尤其 `html-to-markdown.ts`）。
2. 新 runner 零 React、零 IPC，全部依赖注入，可在 node 下用 fake 覆盖失败路径。
3. Rust 不承载业务规则：`web_fetch` 只做策略与取字节，HTML 转换在 TS。
4. 文本写回只经 `engine.executeCommands`（可撤销）；文档写回只经 `expectedSha` 条件写。
5. `node-type-coverage.test.ts` 为 `route`/`fetch` 回填五触点。
6. v3 画布读入不报错、首次保存写 v4；v2/v3 fixtures 通过。

### 8.3 场景验收（手工）

| 场景 | 期望 |
|---|---|
| 文档 → AI(JSON) → 文本 | 合法 JSON、可撤销 |
| split 4 块 → route(关键词) → 文本 | 仅命中块、按序拼接 |
| route 无命中 | 目标不变 + 提示 |
| fetch 正常文章 → 文本 | 标题 + 正文 Markdown |
| fetch 内网地址 | 前端/后端拒绝，目标不变 |
| 任意节点运行时再点另一个节点运行 | 被单任务锁拦截并提示 |
| 运行中切换画布 | 结果不写入，无残留历史 |

### 8.4 明确不验收（本批不做）

多端口分支、自动链式执行、定时轮询、写文档输出（fetch）、非 UTF-8 页面（显式 `E_ENCODING`）、登录态页面、HTML 表格转 Markdown 表格（MVP 降级为纯文本）。

---

## 9. 需确认的决策点

| # | 决策 | 推荐 | 备选与代价 |
|---|---|---|---|
| 1 | 结构化提取做扩展还是新类型 | **扩展 `ai`**（已验证 v3 校验器宽容，M1 不升版本） | 新类型 `extract`：+8~10 文件、+1 coverage 行，收益主要是卡片内表格渲染 |
| 2 | `route` 是否要多端口 | **不要**，单输出 | 多端口：改 `hitTestPort`、端口渲染、`edgeAnchor`、连线 UX、split 子块接线，至少 +5 文件且有回归面 |
| 3 | `fetch` 协议与编码 | **仅 HTTPS + UTF-8**；非 UTF-8 charset 显式 `E_ENCODING` | 放开 HTTP/GBK 需更复杂的策略与解码依赖 |
| 4 | HTML→Markdown 实现 | **零依赖手写限定标签集** | 引入解析库/HTML 清洗库：供应链与审计成本上升 |
| 5 | schema 版本 | **随 M2 升 v4，M3 复用** | 不升版本：旧版会整幅只读而非明确「不支持版本」，排障更差 |

默认按「推荐」执行；若某项要改，只需改对应小节，不影响其余设计。

---

## 10. 本方案不做

- 不引入工作流 DSL、表达式语言或自动执行链。
- 不引入节点注册表（维持 ADR 0002）。
- 不做后台常驻任务与调度器。
- 不做向量库、语义搜索、RAG。
- 不让 AI 静默写入用户已有内容的文档。
- 不为内部重构成因单独发版（遵守 [release.md](file:///Users/zero/Downloads/Ember2/.trae/rules/release.md)）。

---

## 11. 附：P0 落点速查

| 触点 | `ai.output` | `route` | `fetch` |
|---|---|---|---|
| node-types | 不改 | 加 `route` | 加 `fetch` |
| types/document/mutate | `output` | `match/text/model/dedupe` | `url` |
| node-layout | 透出 `output` | 固定尺寸 + 字段 | 固定尺寸 + `url` |
| canvas-interactions | 更新命令 | 新建/配置命令 | 新建/URL 命令 |
| node-layer | AI 卡片 chip | 新卡片 | 新卡片（URL 输入） |
| CanvasMenus | 无新项 | 新建/执行 | 新建/执行 |
| runner | 改 `ai-node-run` | `route-node-run` | `fetch-node-run` |
| IPC | 无 | 无 | `web_fetch` |
| schema 版本 | 不变 | v4 | v4 |