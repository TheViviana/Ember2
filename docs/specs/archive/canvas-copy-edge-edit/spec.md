# Spec：画布节点复制与连线增强

来源：使用者反馈 1、2。反馈 3（AI 系统提示词）明确排除，待后续单独讨论。

## 1. 范围

| 编号 | 需求 | 本轮处理 |
| --- | --- | --- |
| F1 | 节点卡片可复制 | 右键「创建副本」+ ⌘C/⌘V；保留既有 ⌥ 拖动复制 |
| F2a | 左侧 in 端口可拖出连线 | in 端口按下即开始反向连线手势 |
| F2b | 连线可编辑 | 右键连线「编辑连线标签」 |
| F2c | 连线上可加状态 | 状态 = 自由文本，写入既有 `edge.label`，画布中点显示 |
| F2d | 可调转数据流向 | 右键连线「反转方向」 |
| F3 | AI 系统提示词 | 不做 |

## 2. 决策

- D1 复制入口双通道：右键「创建副本」与 ⌘C/⌘V；两者都生成新 id，不复制源节点 id。
- D2 不扩展多端口：仍是左 in / 右 out 各一个，只补反向拉线。
- D3 连线状态直接复用 `CanvasEdge.label`（string），不改 `packages/canvas-format` 的 schema 与投影。
- D4 反转 = 同批 `removeEdge` + `addEdge`（同 id、同数组下标、保留未知字段），保证 undo/redo 原子可逆。
- D5 只读画布：复制、连线标签、反转、反向拉线全部禁止。
- D6 纯逻辑下沉：命令生成放 `canvas-interactions.ts`，手势状态放 `interaction.ts`；React 组件只做入口与渲染。

## 3. 改动清单

### 3.1 `src/app/canvas/canvas-interactions.ts`

新增纯函数：

- `collectNodeSnapshots(nodes, ids)`：按 id 取原始节点快照（复用 `isCanvasNodeInput` 守卫），保持传入顺序，缺失 id 跳过。
- `createPasteNodeCommands(snapshots, offset)`：每条快照生成 `addNode`，新 `makeNodeId()`，`x + offset.dx`、`y + offset.dy`，其余字段原样保留。
- `createSetEdgeLabelCommands(document, edgeId, label)`：`label.trim()` 为空时生成删除 `label` 字段的命令（`undefined`），否则写入 trim 后文本；边不存在返回 `null`。
- `createReverseEdgeCommands(document, edgeId)`：边不存在返回 `null`；否则返回 `[removeEdge, addEdge]`，`addEdge` 使用原 id、`from/to` 互换、保留其余字段，并携带原数组下标以保证位置不变。
- `createConnectNewNodeCommands(node, from, reverse = false)`：`reverse` 为真时边为 `新节点.out → from`，否则维持 `from → 新节点.in`。

### 3.2 `src/app/canvas/interaction.ts`

- `ConnectionGesture` 增加 `reverse: boolean`。
- `pointerDown`：`in` 端口按下（非只读）开始连线手势，`reverse = true`；`out` 端口为 `false`。
- `pointerMove` 的 `connectionDraft` effect 携带 `reverse`。
- `pointerUp` 连线分支：
  - `reverse = false`：维持现有 out→in / out→节点 / 空白 / 取消分支。
  - `reverse = true`：
    - 落在其他节点的 `out` 端口 → `connectionCommit`，`from = 目标 out`，`to = 起点 in`；
    - 落在其他节点主体 → `connectionCommit`，`from = 目标节点 out`，`to = 起点 in`；
    - 落在空白 → `connectionDropEmpty`，携带 `reverse: true` 与起点；
    - 落在自身节点、in 端口或非法目标 → `connectionCancel`。
- `connectionDropEmpty` effect 增加 `reverse: boolean`。

### 3.3 `src/app/canvas/engine.ts`

- 工厂内部状态新增 `clipboard: readonly CanvasNodeInput[]` 与 `pasteCount: number`，不用模块级可变变量。
- `onKeyDown`：
  - ⌘C：非文本编辑目标、有节点选中、非只读时，写入选中节点快照，重置 `pasteCount`，不弹提示。
  - ⌘V：非文本编辑目标、剪贴板非空、非只读时，`pasteCount += 1`，按 `+24 * pasteCount` 偏移生成命令并执行，选中集切换为粘贴出的新节点。
- `connectionDraft` effect：把 `reverse` 传给 `updateDraftLine`，起点锚点为 `edgeAnchor(node, reverse ? 'in' : 'out')`。
- `connectionDropEmpty`：事件透传 `reverse`，供新建并连接菜单使用。
- 连线右键菜单数据补 `edgeLabel`（原始 `edge.label ?? ''`）。

### 3.4 `src/app/canvas/CanvasMenus.tsx`

- 节点菜单新增「创建副本」→ `duplicateNode`。
- 连线菜单新增「编辑连线标签」与「反转方向」，只读时禁用；保留「删除连线」。
- `ConnectionMenuState` 增加 `reverse: boolean`。
- `CanvasMenu` 增加 `edgeLabel: string | null`。
- 新增轻量内联标签输入（复用现有 `styles.editInput`），回车提交、Esc 取消、失焦取消。

### 3.5 `src/app/canvas/CanvasView.tsx`

- 右键菜单构建时写入 `edgeLabel`；连线菜单状态保存 `reverse`。
- `executeMenuAction` 新增：
  - `duplicateNode`：`createDuplicateNodeCommands([{ id, x: raw.x + 24, y: raw.y + 24 }], doc.nodes)`。
  - `editEdgeLabel`：打开标签输入态。
  - `reverseEdge`：执行 `createReverseEdgeCommands`，失败派发 notice。
- 标签提交执行 `createSetEdgeLabelCommands`，成功后关闭输入态。
- `commitConnectionNode` 透传 `reverse` 到 `createConnectNewNodeCommands`。
- 新建并连接路径同样支持 `reverse`。

### 3.6 `src/app/canvas/use-create-empty-article.ts`

- 接受 `reverse`，调用 `createConnectNewNodeCommands` 时透传。

### 3.7 `src/app/canvas/edge-layout.ts`

- `CanvasEdgeView` / `ScreenEdge` 增加可选 `label?: string`。
- `extractEdgeViews` 读取原始 `edge.label`（trim 后非空才保留）。
- `buildScreenEdge` 透传 `label`。
- 新增 `edgeMidpoint(screenEdge)` 返回沿线中点（复用 `cubicAt(0.5)`）。

### 3.8 `src/app/canvas/edge-layer.ts`

- `EdgeContext` 增加可选 `fillText` / `measureText` / `fillRect` / `font` / `textAlign` / `textBaseline`。
- 调色板增加可选 `labelText` / `labelBg`，缺省回退当前主题 `edgeSelected` / `canvasBg`。
- `drawEdgePlan` 在中点上方绘制标签 pill；上下文缺少文本 API 时跳过（现有测试 fake context 不受影响）。
- 只绘制一次，选中高亮层不重复画标签。

### 3.9 `src/app/canvas/canvas-palette.ts`

- `ThemeColors` 增加 `labelText` / `labelBg`，按主题给值。

### 3.10 `tests/app/canvas/*`

新增：

- `canvas-edge-edit.test.ts`：标签设置/清空/缺失边返回 null；反转交换 from/to、保留 id 与位置；undo/redo。
- `canvas-paste.test.ts`：快照收集、偏移、新 id、字段保留。
- `interaction-reverse-connection.test.ts`：in 端口起手、落在 out/节点/空白/自身四种分支。

同步更新：

- `connection-new-node.test.ts`：`connectionDropEmpty` 新字段。
- `connection-menu-resume.test.ts`：源码断言随签名调整。
- `edge-layout.test.ts` / `edge-layer.test.ts`：标签透传与无文本 API 时跳过。

## 4. 行为细则

- 复制偏移：每次粘贴相对源坐标 `+24 * 第 n 次粘贴`，同一剪贴板连续粘贴逐次错开。
- 复制保留字段：`type/label/text/docPath/ports/parentId/w/h/model/...` 原样；不补 schema 默认值。
- 标签：trim 后为空即删除 `label`；显示最多单行，超长省略；不改动数据流向。
- 反转：视觉箭头与端点同时反转，标签保留。
- 只读：所有写入口静默拒绝，不弹错。

## 5. 验证

- `pnpm typecheck`
- `pnpm lint`
- `pnpm test`
- 手工：复制（菜单/快捷键）、in 端口反向拉线到节点与 out 端口、空白反向新建、连线标签设置与清空、反转后撤销重做。

## 6. 非目标

- 多端口 / 端口类型系统。
- 连线状态枚举、颜色或条件分支。
- AI 系统提示词（F3）。
- 修改 `packages/canvas-format` 公开格式。