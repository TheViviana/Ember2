# AI 三层系统提示词 v1 任务

> 依赖：spec.md 获批准后开始。
> 顺序：格式命令 → 纯合成器 → 全局设置 → 运行接入 → UI → 测试与门禁。

## T1 画布 meta 命令

- [x] `packages/canvas-format/src/types.ts` 增加 `CanvasMetaChanges` 与 `updateCanvasMeta` 命令。
- [x] `packages/canvas-format/src/mutate.ts` 的 Draft 承接顶层 meta，新增 `applyUpdateCanvasMeta` 与 inverse。
- [x] 验收：设置/清空 `aiContext`、undo/redo、未知顶层键保留的单测通过。

## T2 纯提示词合成器

- [x] 新增 `src/features/ai/system-prompt.ts`：`composeSystemPrompt`、`withSystemPrompt`、标题常量。
- [x] 规则：trim、空层跳过、单层无标题、全部为空用 fallback。
- [x] 验收：`tests/features/ai/system-prompt.test.ts` 通过。

## T3 全局设置

- [x] `AiChatConfig` 增加 `systemPrompt`，读写兼容旧 localStorage。
- [x] `AiSettingsBody` 增加全局系统提示词多行输入（失焦提交）。
- [x] 验收：配置兼容与回读单测通过；typecheck 通过。

## T4 AI 运行接入

- [x] `buildAiRunMessages` 支持 `context` 并调用合成器。
- [x] AI 节点 / 分块 / 汇总 runner 增加 `systemContext`，三层合成。
- [x] `use-canvas-ai-runs` 注入全局与画布背景。
- [x] `AiChatView` 发送与重试注入全局 system。
- [x] 验收：AI 节点与对话 system 合成单测通过。

## T5 画布背景 UI

- [x] `canvas-interactions.ts` 增加 `readCanvasAiContext` 与 `createUpdateCanvasAiContextCommand`。
- [x] 新增 `CanvasAiContextDialog.tsx` 及样式：保存/取消/清空，只读禁用。
- [x] 空白右键菜单增加「画布 AI 背景…」，CanvasView 接线执行命令。
- [x] AI 节点 placeholder 改为「节点指令（可选，优先级最高）」。
- [x] 验收：typecheck + lint 通过；只读态不可编辑。

## T6 测试与门禁

- [x] 新增 `canvas-ai-context.test.ts`、`ai-chat-config.test.ts`，扩展 AI 运行断言。
- [x] `pnpm typecheck && pnpm lint && pnpm test` 全绿。
- [x] 行数棘轮按实际增长同步，UI 尽量拆到独立文件。
- [x] 手工验证：全局 → 画布 → 节点三层顺序、对话注入、撤销与只读。

## 收尾归档（2026-11-28）

- 状态：T1–T6 全部完成，功能闭环，可随下次发版。
- 自动化：`pnpm typecheck`、`pnpm lint` 通过；`pnpm test` 1743 项全绿。
- 手动走查：用 v1.3.0 debug bundle + 本地 mock 端点走通「新建文档 → AI 节点 → 文本输出」，输出中按序出现 `【工作台规范】GLOBAL_MARK_123`、`【画布背景】CANVAS_MARK_456`、`【节点指令】NODE_MARK_789`；webview Reload 后全局提示词、画布背景、节点指令、3 节点 2 连线全部保留。
- 清理：测试写入的 `Zero.canvas.json` 已还原为空画布，测试文档已删除，mock 端点已停止；AI 设置已恢复为本机 `127.0.0.1:8000` + `主力：编程/写作/看图`，全局提示词已清空。
- 观察项（不在本次范围）：v1.3 侧栏未找到旧版 1.2.1 的「新建画布」入口，建议单独确认是否为预期 UI 变更。