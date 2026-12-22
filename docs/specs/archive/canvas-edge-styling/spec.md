# Spec：画布连线样式、直角排版与选中关联高亮

状态：M1/M2/M3 已实现并全绿（待整体手动走查）
来源：Sprint「画布表达力与上下文增强」方向 1。
范围取舍见 §1；本轮只做本文件定义的内容。

## 1. 背景与取舍

三个候选方向的改动面（按现有代码实测）：

| 方向 | 主要触点 | 预估源文件 | 风险 | 结论 |
| --- | --- | --- | --- | --- |
| 1 连线样式与排版 | 格式类型、edge-layout、edge-layer、engine、菜单/视图 | 9–11 + 5 测试 | 低-中（纯渲染与命令，无迁移） | **本轮做** |
| 2 AI 进阶引用 | ai-node-execution/run、prompt-preview、ai-node-card、schema 可选字段、@ 选择器 | 8–10 + 4–6 测试 | 中-高（新语义 + 输入交互） | 下一轮 |
| 3 多端口 | engine.hitTestPort、node-layer 端口渲染、edgeAnchor、interaction、命令层、端口编辑 UX | 11–14 + 6–8 测试 | 高（跨层回归 + 交互歧义） | 评估后延后 |

选方向 1 的理由：连线格式本来就把未知字段原样保留（[types.ts](../../../../packages/canvas-format/src/types.ts#L124-L131)、[document.ts](../../../../packages/canvas-format/src/document.ts#L400-L436)），样式可以作为可选渲染提示增量落地，**不升 schema 版本、不写迁移、不碰 Rust/IPC**；同时直角折线被隔离在屏幕几何层（[edge-layout.ts](../../../../src/app/canvas/edge-layout.ts#L168-L207)），可以独立验收。

方向 2/3 的问题与成本已记在 §10，供下一次排期直接引用。

## 2. 范围

| 编号 | 功能 | 本轮 |
| --- | --- | --- |
| F1 | 实线 / 虚线 | 做 |
| F2 | 单向 / 双向 / 无箭头（实心三角，沿路径切线放置） | 做 |
| F3 | 连线颜色（语义色，跟随主题） | 做 |
| F4 | 选中节点时，关联连线高亮 | 做 |
| F5 | 曲线 / 直角折线（Orthogonal）切换 | 做（独立里程碑 M3） |
| F6 | 多端口、AI 节点引用、逐边线宽/动画 | 不做（见 §10） |

## 3. 决策

- **D1 样式是可选渲染提示，不是结构字段。** 边新增可选 `style` 对象；缺省 = 实线 / 单向 / 默认色 / 曲线，渲染与当前完全一致。
- **D2 不升 schema 版本、不新增 `updateEdge` 命令。** 复用现有「removeEdge + addEdge（同 id、同数组下标、保留其余字段）」的重建模式，与连线标签/反转一致（[canvas-interactions.ts](../../../../src/app/canvas/canvas-interactions.ts#L475-L542)）。
- **D3 校验从宽。** `packages/canvas-format` 只补类型声明，不在 `inspectEdge` 新增 `style` 校验；渲染端逐键归一，非法值回退默认。理由：样式是纯外观，坏值不应把整幅画布打成只读。
- **D4 颜色存语义令牌，不存 hex。** 取值 `default | primary | success | warning | danger`，由 `canvas-palette.ts` 在绘制时解析为主题色，切换主题自动生效。
- **D5 直角折线只做确定性三点/五点路由，不做避障。** 端点仍是 out 右边缘中点 → in 左边缘中点；正交路径只按相对位置选择前向或绕行两种形态。
- **D6 关联高亮与选中边高亮同层。** 选中边用现有强高亮；选中节点的 incident 边用同一颜色、透明度 0.4 弱高亮，绘制顺序：关联边在下，选中边在上。
- **D7 纯逻辑下沉。** 样式命令生成放 `canvas-interactions.ts`；几何与命中放 `edge-layout.ts`；React 只做菜单入口与渲染。
- **D8 只读画布禁止改样式。** 菜单项禁用，命令入口不执行、不弹错。
- **D9 样式修改必须可撤销。** 每条修改是一批可逆命令，undo 回到原样式；清空全部样式等于删除 `style` 字段。
- **D10 默认样式保持批量绘制。** 无样式边仍合并成一条 Path2D 一次 stroke；只有非默认样式才增加分组。

## 4. 数据模型

`packages/canvas-format/src/types.ts`：

```ts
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
  readonly style?: CanvasEdgeStyle;
  readonly [key: string]: unknown;
}
```

`CanvasEdgeInput` 同样补可选 `style`。`document.ts` / `mutate.ts` 不改行为：未知字段与嵌套未知键原样保留，旧版 Ember 读到 `style` 会忽略并原样写回。

示例（落盘）：

```json
{
  "id": "e_1",
  "from": { "nodeId": "a", "portId": "out" },
  "to": { "nodeId": "b", "portId": "in" },
  "style": { "line": "dashed", "arrow": "both", "color": "primary", "route": "orthogonal" }
}
```

缺省键不写；全默认时整个 `style` 字段删除。

## 5. 改动清单

### 5.1 `packages/canvas-format/src/types.ts`

- 新增 §4 的类型与 `CanvasEdge.style?` / `CanvasEdgeInput.style?`。
- 不改 `document.ts` / `validate.ts` / `mutate.ts` 的运行时规则。

### 5.2 `src/app/canvas/edge-layout.ts`

- `CanvasEdgeView` 增加：
  - `style: EdgeStyleView`（归一后的四个键，缺省值在解析时补齐）。
  - `fromPortId` / `toPortId`：本轮仍只用于保留原始端点，几何仍按左右边缘中点；为多端口预留。
- 新增 `readEdgeStyle(raw: unknown): EdgeStyleView`：逐键校验，非法值回退默认；不抛错。
- `extractEdgeViews` 读取 `raw.style` 与端点 `portId`，坏值忽略。
- `ScreenEdge` 增加：
  - `route: 'curve' | 'orthogonal'`
  - `style: EdgeStyleView`
  - `points?: readonly Point[]`（仅直角折线）
- 新增常量：`EDGE_ORTHOGONAL_STUB = 24`、`EDGE_ORTHOGONAL_CORNER = 8`、`EDGE_DASH_PATTERN = [7, 5]`。
- 新增 `buildOrthogonalPoints(p0, p3)`：
  - `p3.x - p0.x >= 2 * STUB`：`[p0, (midX,p0.y), (midX,p3.y), p3]`；
  - 否则绕行：`[p0, (p0.x+STUB,p0.y), (p0.x+STUB,midY), (p3.x-STUB,midY), (p3.x-STUB,p3.y), p3]`，`midY=(p0.y+p3.y)/2`；
  - `|p3.y-p0.y| < 0.5` 时退化为直线 `[p0,p3]`。
- `buildScreenEdge` 按 `style.route` 生成 `points` 与对应 `aabb`（取全部点的包围盒）。
- `edgeSamples`：直角折线直接返回 `points`（命中距离精确，不做贝塞尔采样）。
- `edgeMidpoint`：直角折线按折线弧长取中点。
- 新增 `incidentEdgeIds(edges, nodeIds): ReadonlySet<string>`（自环只计一次）。
- 缓存（`createScreenEdgeCache`）把 `style` 视为边身份的一部分：`sourceEdges` 引用变化即全量重建，无需额外失效。

### 5.3 `src/app/canvas/edge-layer.ts`

- `EdgeContext` 增加可选 `setLineDash?(segments: readonly number[]): void` 与 `globalAlpha?: number`。
- `EdgePalette` 增加 `colorPrimary/colorSuccess/colorWarning/colorDanger`；`canvas-palette.ts` 用令牌探针解析 `--ember-primary/-success/-warning/-danger`（缺失回退现有兜底色）。
- `drawEdgePlan` 改为按 `styleKey = line|color|width` 分组：
  - 每组一条 Path2D、一次 stroke；默认组行为与当前一致（既有测试的 stroke/fill 次数不变）。
  - 虚线组绘制前 `setLineDash(EDGE_DASH_PATTERN)`，绘制后复位 `setLineDash([])`；只有实线组绘制柔光层。
  - 箭头（实心三角）按组颜色 fill：`arrow='end'` 画终点，`both` 再画起点，`none` 不画；LOD（`straight`）仍然不画箭头。
  - 直角折线绘制：`appendEdge` 按 `points` 走 `lineTo`，相邻段之间用 `bezierCurveTo` 做 `EDGE_ORTHOGONAL_CORNER` 圆角。
- `drawEdgeHighlight` 增加可选第 5 参数 `related?: readonly ScreenEdge[]`：先以 `globalAlpha=0.4` 画关联边，再复位 alpha 画选中边；没有 `globalAlpha` 能力时按不透明画（测试假上下文兼容）。
- `EdgeLayer.drawHighlight` 透传 `related`。

### 5.4 `src/app/canvas/edge-pulse.ts`

- `sampleScreenEdge` 支持 `edge.points`：直角折线直接按折线累计弧长采样；曲线逻辑不变。
- 若直角折线光段成本异常，可仅对直角折线关闭 pulse（保底方案，不阻塞 M1/M2）。

### 5.5 `src/app/canvas/canvas-interactions.ts`

新增纯函数：

```ts
export interface EdgeStylePatch {
  readonly line?: CanvasEdgeLine | null;
  readonly arrow?: CanvasEdgeArrow | null;
  readonly color?: CanvasEdgeColor | null;
  readonly route?: CanvasEdgeRoute | null;
}

export function createSetEdgeStyleCommands(
  document: CanvasDocument,
  edgeId: string,
  patch: EdgeStylePatch,
): readonly CanvasCommand[] | null;
```

- 边不存在返回 `null`。
- 读取原始 `style`，只改动 patch 中出现的键；`null` 表示删除该键。
- 结果 `style` 为空对象时删除整个 `style` 字段。
- 始终保留未知子键与边上的其他未知字段；用 `removeEdge` + `addEdge`（同 id、原下标）提交，undo/redo 原子。

### 5.6 `src/app/canvas/engine.ts`

- 渲染高亮改为两组：
  - `primary`：`selection.edges`；
  - `related`：`incidentEdgeIds(edgeViews, selection.nodes)` 去掉 primary。
  - 只在选中集非空时计算；用 `selectionKey` 记忆化，避免每帧 O(E)。
- 调用 `this.highlight.drawHighlight(primaryEdges, relatedEdges)`。
- 端口高亮逻辑不变（仍跟随选中边；选中节点的端口暂不额外高亮）。
- 右键菜单事件数据补 `edgeStyle`（原始 `style`，仅供菜单显示当前值；命令仍以文档为准）。

### 5.7 `src/app/canvas/CanvasMenus.tsx` + 新文件 `EdgeStyleMenu.tsx`

- 连线右键菜单新增「连线样式…」入口（只读禁用）。
- 新组件 `EdgeStyleMenu`（轻量浮层，复用 `CanvasView.module.css` 的菜单样式）：
  - 线型：实线 / 虚线；
  - 箭头：单向 / 双向 / 无；
  - 颜色：默认 / 强调 / 成功 / 警告 / 危险（色块 + 名称双通道）；
  - 走线：曲线 / 直角。
- 点击任一项立即执行命令并保持浮层打开（便于连续调整）；Esc / 点击外部 / 再次右键关闭。
- 浮层不参与画布手势，不改变当前选中集。

### 5.8 `src/app/canvas/CanvasView.tsx`

- 新增 `edgeStyleMenu: { edgeId, x, y, style } | null` 状态。
- 菜单动作 `editEdgeStyle`：打开浮层（读取文档中该边的当前 `style`）。
- 浮层变更回调：`createSetEdgeStyleCommands` → `engine.executeCommands`；失败派发 notice 并保留原样式。
- 只读时不打开浮层。
- 右键菜单构建时写入 `edgeStyle`。

### 5.9 `src/app/canvas/canvas-palette.ts`

- `ThemeColors` 增加 `edgePrimary/edgeSuccess/edgeWarning/edgeDanger`，`themeColors()` 补齐探针；FALLBACK 给定深色档字面量。

### 5.10 测试

新增：

- `tests/packages/canvas-format/edge-style-tolerance.test.ts`：`style` 未知子键、非法枚举值、缺省键均原样保留且不产生 issue。
- `tests/app/canvas/canvas-edge-style.test.ts`：设置/清空/部分更新、保留 id/下标/未知字段、undo/redo、边不存在返回 null。
- `tests/app/canvas/edge-orthogonal.test.ts`：前向/绕行/水平退化三种点集、aabb、midpoint、`edgeSamples` 命中距离。
- `tests/app/canvas/edge-incident-highlight.test.ts`：`incidentEdgeIds` 自环/重复/缺失节点；高亮分组与 alpha 顺序。

同步更新：

- `tests/app/canvas/edge-layer.test.ts`：虚线 `setLineDash`、双向/无箭头、样式分组；默认用例的绘制次数保持不变。
- `tests/app/canvas/edge-layout.test.ts`：`CanvasEdgeView` 新字段缺省。
- `tests/app/canvas/port-anchor.test.ts`：仍只校验左右中点，不受直角折线影响。
- 如 `CanvasEdgeView` 成为必填字段导致测试 fixture 报错，优先给工厂函数补默认值，不复制粘贴新字段。

## 6. 行为细则

- **缺省**：没有 `style` 或键缺失 → `solid / end / default / curve`，外观与 1.3.0 完全一致。
- **线型**：虚线 `[7,5]`，线宽不变；柔光层只给实线。
- **箭头**：10×10px 实心三角，沿实际路径（曲线为 t 参数点切线、折线为首/末段）向内缩进 13px 放置；`both` 在两端各一个，低缩放（LOD）不画。
- **颜色**：只换 stroke 与端点颜色；标签 pill、柔光、高亮色不跟随（避免可读性下降）。
- **直角折线**：端点仍为右边缘中点 → 左边缘中点；拐角圆角 8px；目标在左侧时走中线下绕，保证不与源节点重叠；不做节点避障。
- **关联高亮**：选中 1..N 个节点时，所有 incident 边一起弱高亮；同时选中边时，边的高亮优先。取消选中即恢复。
- **撤销**：一次样式修改 = 一条历史；连续调整产生多条历史，不做合并。
- **只读**：入口禁用，命令不执行。
- **旧文件**：v3 无 `style` 读入零变化；新增 `style` 后旧版 Ember 忽略样式并原样保留字段；首次保存仍写 v3。

## 7. 性能与降级

- 默认边仍单 Path2D 批量 stroke；样式分组只增加组数，不逐边建路径（同一组内仍合并）。
- 关联高亮只在有选中时计算，并按选中集 key 缓存；无选中时零额外开销。
- 直角折线每边最多 6 个点，命中/标签/脉冲均为 O(点数)。
- 沿用现有降级链：视口裁剪 → LOD → 可见边 > 5000 只告警；样式不改变该顺序。

## 8. 验收

命令门禁：

```bash
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

手工场景：

| 场景 | 期望 |
| --- | --- |
| 默认画布打开 | 外观与 1.3.0 一致，无 schema 变化 |
| 单边切虚线 | 线变虚线，undo 恢复实线 |
| 切双向箭头 | 两端各一个点，undo 恢复单点 |
| 切颜色 | 线与端点变色，切主题后颜色跟随 |
| 切直角折线 | 目标在右/左两种布局均不穿过源节点，命中与标签位置正确 |
| 选中节点 | 关联边弱高亮；再点边，边强高亮 |
| 只读画布 | 菜单项禁用，无命令、无提示错误 |
| 旧 v3 文件 | 读入零 issue；保存后仍为 v3，未改动的边字节不变 |

## 9. 里程碑

| 里程碑 | 内容 | 依赖 | 独立验收 |
| --- | --- | --- | --- |
| M1 | 样式类型 + 命令 + 线型/箭头/颜色渲染 + 菜单 | 无 | 默认外观零变化；三条样式命令可撤销 |
| M2 | 选中节点关联边弱高亮 | M1（复用高亮层） | 选中/取消选中高亮正确，无选中零开销 |
| M3 | 直角折线几何 + 命中/标签/脉冲 + 菜单入口 | M1（样式通道） | 前向/绕行/水平退化与命中测试全绿 |

默认按 M1 → M2 → M3 实施；若 M3 的脉冲改造超预期，先关闭直角折线的 pulse，不阻塞发布。

## 10. 本轮不做 / 后续评估结论

### 10.1 本轮不做

- 多端口 / 端口名称编辑 / 端口类型系统。
- AI 节点 @ 引用、局部文本引用。
- 直角折线的节点避障、自动分层（Sugiyama）排版。
- 逐边线宽、渐变/流光、箭头形状库、标签样式。
- 多选边批量改样式（入口只作用于右键命中的单条边）。

### 10.2 方向 2（AI 进阶引用）成本记录

- 需要新增「引用来源」数据（建议 `ai.refs?: { nodeId, excerpt? }[]`，按 id 而非标题，避免改名/重名歧义）并在 `collectAiNeighbors` 合并、去重、排序（[ai-node-execution.ts](../../../../src/app/canvas/ai-node-execution.ts#L64-L117)）。
- `ai-node-run.ts` 需读取被引用文档/文本并处理死引用、删除节点后的悬空引用。
- UI 需在 [ai-node-card.ts](../../../../src/app/canvas/ai-node-card.ts) 的 textarea 上做 @ 触发、候选列表、键盘导航；或退化为「引用节点」选择器 + 只读 chip。
- 局部文本引用需要明确的摘录来源（文档选区偏移 / 文本节点子串 / 手动引用块），否则无法确定性复现。
- 预估 8–10 源文件、4–6 测试；风险集中在新语义与输入交互，不在数据迁移。

### 10.3 方向 3（多端口）成本记录

现状：schema 已允许 1..N 端口（[types.ts](../../../../packages/canvas-format/src/types.ts#L28-L35)），但交互层写死：
- 命中固定左 in / 右 out：[engine.ts](../../../../src/app/canvas/engine.ts#L922-L944)；
- 端口圆点只有 CSS `::before/::after` 两个：[canvas.module.css](../../../../src/app/canvas/canvas.module.css#L701-L745)；
- 连线创建与落空新建固定 `portId: 'in'/'out'`：[interaction.ts](../../../../src/app/canvas/interaction.ts#L470-L572)、[canvas-interactions.ts](../../../../src/app/canvas/canvas-interactions.ts#L336-L361)；
- 边锚点固定左右中点：[edge-layout.ts](../../../../src/app/canvas/edge-layout.ts#L134-L147)；
- `CanvasEdgeView` 丢弃 `portId`，渲染与命中拿不到端口身份。
- 还需新增「增删端口/命名」命令（`updateNode` 目前不允许改 `ports`），并解决「拖到节点主体默认连哪个 in 端口」的交互歧义。
- 预估 11–14 源文件、6–8 测试，跨 schema/命令/渲染/命中/UX；回归面明显大于方向 1，建议单独立项。