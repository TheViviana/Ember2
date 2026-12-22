# Prompt 预览 + 默认提示词 + 常用库任务

> 依赖：spec.md 获批准后开始。
> 顺序：合成器 → 预览 → 默认值 → 提示词库 → 测试门禁。

## T1 合成器与默认值

- [x] `system-prompt.ts` 拆出 `composePromptSections`，`composeSystemPrompt` 基于 sections，现有行为不变。
- [x] 新增 `default-system-prompt.ts`，`AI_CHAT_CONFIG_INITIAL` 与缺字段加载使用默认值；显式空串保持为空。
- [x] 验收：sections 单测与配置兼容单测通过。

## T2 预览数据与入口

- [x] 导出 `DEFAULT_AI_INSTRUCTION`；新增 `prompt-preview.ts` 的 `buildAiNodePromptPreview`。
- [x] AI 节点菜单新增「查看完整 Prompt」，非 AI 节点不显示。
- [x] CanvasView 接线：读取全局/画布层并构造预览，node 不存在时提示。
- [x] 验收：预览构造单测通过；typecheck 通过。

## T3 预览弹窗

- [x] 新增 `CanvasPromptPreviewDialog.tsx` 与样式：分层视图、原文切换、复制、字数与约 token 数、无素材提示。
- [x] 只读画布可打开；Esc/遮罩关闭；不写文档、不进历史。
- [x] 验收：弹窗独立组件，CanvasView 仅接线。

## T4 设置页默认与常用库

- [x] 新增 `prompt-library.ts`：加载/保存/新增/删除/改名/长度与容量校验。
- [x] 新增 `PromptLibrary.tsx`：条目展示、套用、改名、删除、内联保存表单。
- [x] `AiSettingsBody` 接入「恢复默认」（二次确认）与「＋ 保存」。
- [x] 体验细节：列表 `max-height: 180px` + 纵向滚动；套用后出现「已套用」提示并提供「撤销」。
- [x] 验收：库单测通过；50 条上限与损坏数据容错。

## T4.5 内置提示词

- [x] `prompt-library.ts` 新增 `BUILTIN_PROMPTS`（10 条，名称 ≤ 24 字）。
- [x] `loadPromptLibrary` 仅在 key 完全不存在时注入并落盘；key 存在时尊重真实数据，删光后不复活。
- [x] 内置项生成标准 `SavedPrompt`（随机 ID + 时间戳），可改名、删除、套用。
- [x] 单测：首次注入 10 条、再次加载不重复、删光后刷新为空。

## T5 测试与门禁

- [x] 新增 `prompt-preview.test.ts`、`prompt-library.test.ts`，更新 system-prompt 与配置测试。
- [x] `pnpm typecheck && pnpm lint && pnpm test` 全绿：1760 项通过，0 失败。
- [x] 行数棘轮同步：CanvasView 2025 → 2055（预览接线），DocumentList 700 → 707。
- [x] `pnpm build` 通过。

## 收尾归档（2026-11-28）

- 状态：T1–T5 完成，代码未提交，等统一发版节奏。
- 发版提醒：Release Note 需注明「新增默认系统提示词底座」，老用户升级后全局层会带上内置默认文本。
- 范围外观察：侧栏「新建画布」入口已单独改为常驻整行按钮，未混入本里程碑。