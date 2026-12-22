# M1 任务清单：连线样式基础（类型 + 命令 + 线型/箭头/颜色 + 菜单）

状态：已完成（M1 全绿；M2 关联高亮、M3 直角折线未做）
对应规格：[spec.md](./spec.md) §5.1–5.4、§5.5、§5.7–5.10

## 0. 实施边界

- 不升 schema 版本、不改 Rust/IPC、不改 `inspectEdge` 运行时校验。
- 几何仍为贝塞尔；不在 M1 引入 `route/orthogonal` 几何，仅透传样式键并在菜单中把「直角」置灰。
- 默认样式渲染必须与当前逐调用一致：默认用例的 stroke/fill 次数不变。
- 只读画布：入口禁用、命令不执行、不弹错误。

## 1. 数据模型（`packages/canvas-format/src/types.ts`）

- [x] 新增 `CanvasEdgeLine`、`CanvasEdgeArrow`、`CanvasEdgeColor`、`CanvasEdgeRoute`。
- [x] 新增 `CanvasEdgeStyle`（四个可选键 + `[key: string]: unknown`）。
- [x] `CanvasEdge` 与 `CanvasEdgeInput` 增加可选 `style?: CanvasEdgeStyle`。
- [x] 不改 `document.ts` / `validate.ts` / `mutate.ts`。

## 2. 屏幕几何与样式读取（`src/app/canvas/edge-layout.ts`）

- [x] 新增 `EdgeStyleView`（四键归一后必填）与 `DEFAULT_EDGE_STYLE`。
- [x] 新增 `readEdgeStyle(raw: unknown): EdgeStyleView`：逐键白名单校验，非法值回退默认，不抛错。
- [x] `CanvasEdgeView` 增加 `style: EdgeStyleView`；`extractEdgeViews` 读取 `raw.style` 并归一。
- [x] `ScreenEdge` 增加可选 `style?: EdgeStyleView`；`buildScreenEdge` 透传。
- [x] 新增 `EDGE_DASH_PATTERN = [7, 5]` 常量（供渲染层消费）。
- [x] M1 不新增 `route/points/incidentEdgeIds`。

## 3. 调色板（`src/app/canvas/canvas-palette.ts`）

- [x] `ThemeColors` 增加 `edgePrimary/edgeSuccess/edgeWarning/edgeDanger`。
- [x] `themeColors()` 增加令牌探针：`--ember-primary/-success/-warning/-danger`。
- [x] `FALLBACK` 补深色档字面量，保证 node 单测可导入。

## 4. 渲染（`src/app/canvas/edge-layer.ts`）

- [x] `EdgeContext` 增加可选 `setLineDash?(segments: readonly number[]): void` 与 `globalAlpha?: number`。
- [x] `EdgePalette` 增加可选 `colorPrimary/colorSuccess/colorWarning/colorDanger`；默认调色板映射主题令牌。
- [x] `drawEdgePlan` 按 `line|color` 分组，每组一条 Path2D 一次 stroke；默认组行为与当前一致。
- [x] 虚线组 stroke 前 `setLineDash(EDGE_DASH_PATTERN)`，描边后复位 `setLineDash([])`；柔光仅实线组。
- [x] 端点圆点按颜色分组 fill：`end` 画 p3、`both` 再画 p0、`none` 不画；LOD 仍不画箭头。
- [x] 标签 pill 与文字保持现有中性色，不跟随连线颜色。
- [x] `drawEdgeHighlight` 适配虚线；新增可选第 5 参数 `related?: readonly ScreenEdge[]`（M1 仅预留，不接 engine）。
- [x] `EdgeLayer.drawHighlight` 透传 `related`。

## 5. 命令（`src/app/canvas/canvas-interactions.ts`）

- [x] 新增 `EdgeStylePatch`（四个键，值为新值或 `null` 表示删除）。
- [x] 新增 `createSetEdgeStyleCommands(document, edgeId, patch)`：
  - 边不存在返回 `null`；
  - 只改 patch 出现的键，`null` 删键；
  - 结果为空对象时删除整个 `style` 字段；
  - 保留未知子键、边上其他未知字段、原 id 与原下标；
  - 走 `rebuildEdgeCommands`，undo/redo 原子。

## 6. 菜单与视图

### 6.1 `src/app/canvas/CanvasMenus.tsx`

- [x] `CanvasMenu` 增加 `edgeStyle: EdgeStyleView | null`。
- [x] 连线菜单新增「连线样式…」入口，`readOnly` 时禁用并显示「只读」。

### 6.2 新文件 `src/app/canvas/EdgeStyleMenu.tsx`

- [x] 轻量浮层，复用菜单视觉；四组选项：
  - 线型：实线 / 虚线
  - 箭头：单向 / 双向 / 无
  - 颜色：默认 / 强调 / 成功 / 警告 / 危险（色块圆点 + 名称，当前项高亮 ✓）
  - 走线：曲线（可选）/ 直角（M1 置灰，注明 M3）
- [x] 选择默认值（solid/end/default/curve）时向命令层传 `null`，删除对应键，避免落盘冗余。
- [x] 点击项保持浮层打开；Esc / 点击外部关闭；不参与画布手势。

### 6.3 `src/app/canvas/CanvasView.module.css`

- [x] 新增 `.edgeStyleMenu`、`.edgeStyleGroup`、`.edgeStyleGroupLabel`、`.edgeStyleOptions`、`.edgeStyleOption`、`.edgeStyleSwatch` 及选中态样式。

### 6.4 `src/app/canvas/CanvasView.tsx`

- [x] 新增 `edgeStyleMenu: { edgeId, x, y, style } | null` 状态。
- [x] `handleEngineEvent` 的 `contextMenu` 分支写入 `edgeStyle`（读文档原始边后 `readEdgeStyle`），并关闭已开的样式浮层。
- [x] `executeMenuAction` 新增 `editEdgeStyle`：只读不打开；打开浮层后关闭右键菜单。
- [x] 样式变更回调：`createSetEdgeStyleCommands` → `engine.executeCommands`；失败派发 notice 并保留原样式；成功后从文档重读样式刷新浮层高亮。
- [x] 渲染 `<EdgeStyleMenu />`。

## 7. 测试

- [x] 新增 `tests/packages/canvas-format/edge-style-tolerance.test.ts`：未知子键、非法枚举、缺省键原样保留且零 issue。
- [x] 新增 `tests/app/canvas/canvas-edge-style.test.ts`：设置/清空/部分更新、保留 id/下标/未知字段、undo/redo、边不存在返回 `null`。
- [x] 更新 `tests/app/canvas/edge-layout.test.ts`：`edgeView` 工厂补默认 `style`；`extractEdges` 期望补归一后 `style`；补 `readEdgeStyle` 非法值回退用例。
- [x] 更新 `tests/app/canvas/edge-layer.test.ts`：虚线 `setLineDash` 与复位、双向/无箭头、颜色分组；默认用例 stroke/fill 次数保持不变。

## 8. 验收门禁

```bash
pnpm typecheck
pnpm lint
pnpm test
```

必要时补跑 `pnpm build`。全绿后汇报 M1 完成与关键改动，不继续 M2/M3。

## 9. 明确不做（本轮）

- M2：选中节点关联边弱高亮、`incidentEdgeIds`、engine 高亮分组。
- M3：直角折线几何、`points`、命中/标签/脉冲适配、拖拽节流。
- 逐边线宽、箭头形状库、标签样式、多选边批量改样式。