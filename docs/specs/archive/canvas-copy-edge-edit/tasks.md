# 画布节点复制与连线增强任务

> 依赖：spec.md 获批准后开始。
> 顺序：纯逻辑 → 手势 → 引擎 → UI → 测试与门禁。

## T1 纯命令层

- [x] `canvas-interactions.ts` 新增 `collectNodeSnapshots`、`createPasteNodeCommands`。
- [x] 新增 `createSetEdgeLabelCommands`、`createReverseEdgeCommands`（同 id、同下标、字段保留）。
- [x] `createConnectNewNodeCommands` 增加 `reverse` 参数。
- [x] 验收：`pnpm typecheck` 通过。

## T2 连线手势

- [x] `interaction.ts`：`ConnectionGesture.reverse`；in 端口起手、draft 透传、pointerUp 四分支、dropEmpty 携带 reverse。
- [x] `engine.ts`：draft 锚点按方向取 in/out；dropEmpty 事件透传 reverse。
- [x] 验收：新增反向连线单测通过。

## T3 引擎复制与菜单数据

- [x] `engine.ts`：实例内剪贴板与粘贴计数；⌘C / ⌘V 处理（文本编辑、只读、空选中跳过）。
- [x] 连线菜单数据补 `edgeLabel`。
- [x] 验收：粘贴单测通过；快捷键不干扰文本编辑。

## T4 菜单与视图

- [x] `CanvasMenus.tsx`：节点「创建副本」；连线「编辑连线标签」「反转方向」；内联标签输入。
- [x] `CanvasView.tsx`：`duplicateNode` / `editEdgeLabel` / `reverseEdge`；`commitConnectionNode` 透传 reverse。
- [x] `use-create-empty-article.ts`：透传 reverse。
- [x] 验收：typecheck + lint 通过；只读态入口禁用。

## T5 连线渲染

- [x] `edge-layout.ts`：`label` 透传与 `edgeMidpoint`。
- [x] `edge-layer.ts`：中点标签 pill，缺文本 API 时跳过。
- [x] `canvas-palette.ts`：标签文字/底色。
- [x] 验收：`edge-layer` / `edge-layout` 既有测试保持通过。

## T6 测试与门禁

- [x] 新增 `canvas-edge-edit.test.ts`、`canvas-paste.test.ts`、`interaction-reverse-connection.test.ts`。
- [x] 更新 `connection-new-node.test.ts`、`connection-menu-resume.test.ts` 受影响断言。
- [x] `pnpm typecheck && pnpm lint && pnpm test` 全绿。
- [x] 手工验证复制、反向连线、标签、反转与撤销重做。