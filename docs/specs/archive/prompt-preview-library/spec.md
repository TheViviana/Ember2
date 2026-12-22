# Spec：System Prompt 预览 + 默认提示词 + 常用提示词库

状态：已实现（2026-11-28），typecheck/lint/test/build 全绿，待统一发版。
来源：AI 三层提示词完成后的下一个里程碑。四项决策：预览仅 System、默认可清空关闭、库存 localStorage、v1 仅全局提示词。

## 1. 范围

| 功能 | 内容 |
| --- | --- |
| P1 Prompt 预览 | AI 节点右键「查看完整 Prompt」，展示分层 System 与最终原文 |
| P2 默认提示词 | 内置默认文本；可编辑、可恢复默认；清空=不注入 |
| P3 常用提示词库 | 手动点「＋」保存当前全局提示词，可命名、套用、删除 |

## 2. 决策

- D1 预览只展示 System Prompt，不读文档正文，不展示 user 消息。
- D2 预览只对 AI 节点开放；分块/汇总复用同一弹窗留到后续。
- D3 默认提示词只影响全局层；清空仍表示不注入。
- D4 提示词库存 localStorage，独立 key，不随画布文件同步。
- D5 库 v1 只出现在设置页全局提示词区域；组件保持可复用。
- D6 保存必须手动触发，不做自动历史记录。
- D7 预览只读，不影响撤销、保存或只读画布。

## 3. P1 完整 Prompt 预览

### 3.1 合成器重构

`src/features/ai/system-prompt.ts`

新增：

```ts
export type PromptSource = 'global' | 'canvas' | 'node';

export interface PromptSection {
  readonly source: PromptSource;
  readonly label: string;
  readonly text: string;
}

export function composePromptSections(sources: LayeredPromptSources): readonly PromptSection[];
```

- 分层规则与现有 `composeSystemPrompt` 完全一致：trim、空层跳过、节点为空用 fallback。
- `composeSystemPrompt` 改为基于 sections 输出，保持现有单层无标题行为与全部测试不变。

### 3.2 预览数据构造

新增 `src/app/canvas/prompt-preview.ts`（纯逻辑）：

```ts
export interface AiPromptPreview {
  readonly sections: readonly PromptSection[];
  readonly system: string;
  readonly model: string | null;
  readonly promptCount: number;
  readonly docCount: number;
}

export function buildAiNodePromptPreview(
  document: CanvasDocument,
  nodeId: string,
  context: { readonly global?: string; readonly canvas?: string },
): AiPromptPreview | null;
```

- 复用 `collectAiNeighbors(document.nodes, document.edges, nodeId)`。
- 节点层使用其 `prompts`；为空时 fallback 到 `DEFAULT_AI_INSTRUCTION`。
- 节点不存在或不是 AI 节点返回 null。
- 导出 `DEFAULT_AI_INSTRUCTION` 供预览复用，避免复制文案。

### 3.3 菜单与弹窗

`src/app/canvas/CanvasMenus.tsx`

- `nodeKind === 'ai'` 时新增「查看完整 Prompt」，放在「选择模型 / 执行」区域。

`src/app/canvas/CanvasView.tsx`

- 新增 `promptPreview` 状态与 `previewPrompt` 菜单动作：
  - 读取全局 `useAiChatStore.getState().config.systemPrompt`；
  - 读取画布 `readCanvasAiContext(engine.getDocument())`；
  - 调用 `buildAiNodePromptPreview`；null 时提示「节点不存在或不是 AI 节点」。

新增 `src/app/canvas/CanvasPromptPreviewDialog.tsx` + 样式：

- 顶部：生效层摘要、模型名、总字符数。
- 分层列表：来源徽标（全局/画布/节点）、字数、正文只读展示。
- 「查看原文 / 查看分层」切换；原文区提供「复制」。
- 未连接素材时提示「仅能预览 System Prompt，运行前请连接文档」。
- 节点层显示「来自 N 条提示词」。
- 只读弹窗；Esc / 点击遮罩关闭。

## 4. P2 默认系统提示词

### 4.1 常量与初始值

新增 `src/features/ai/default-system-prompt.ts`：

```ts
export const DEFAULT_GLOBAL_SYSTEM_PROMPT = `你是一名严谨、结构化的中文助手。
优先基于用户提供的材料回答；不确定时明确说明，不要编造。
输出使用简洁的 Markdown，必要时分点，避免冗长套话。`;
```

`src/features/ai/ai-chat-store.ts`

- `AI_CHAT_CONFIG_INITIAL.systemPrompt` 使用默认文本。
- `loadAiChatConfig`：字段缺失或非 string → 默认文本；显式空串保持空串。
- 保存逻辑不变。

### 4.2 设置页交互

`src/features/ai/AiSettingsBody.tsx`

- 全局提示词区域标题行增加「恢复默认」按钮。
- 当前值等于默认值时按钮禁用。
- 点击进入二次确认态（按钮变为「确认恢复？」），再次点击写回默认值并退出确认态；3 秒无操作或失焦取消确认。
- 清空输入仍表示不注入；现有说明文案保留。

## 5. P3 常用提示词库

### 5.1 数据与纯逻辑

新增 `src/features/ai/prompt-library.ts`：

```ts
export const PROMPT_LIBRARY_STORAGE_KEY = 'ember.ai.prompt-library.v1';
export const PROMPT_LIBRARY_MAX_ITEMS = 50;
export const PROMPT_NAME_MAX = 24;
export const PROMPT_CONTENT_MAX = 8000;

export interface SavedPrompt {
  readonly id: string;
  readonly name: string;
  readonly content: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}
```

函数：

- `loadPromptLibrary(storage)`：容错解析 `{ version: 1, items: [] }`，过滤非法条目。
- `savePromptLibrary(storage, items)`。
- `addPrompt(items, { name, content }, now?)`：trim、长度校验、容量校验，返回成功/失败原因。
- `removePrompt(items, id)`。
- `renamePrompt(items, id, name)`：trim，1–24 字。
- ID 使用 `crypto.randomUUID()`，不可用时回退时间戳 + 随机串。

校验规则：

- 名称 trim 后不能为空，≤ 24 字。
- 内容 trim 后不能为空，≤ 8000 字。
- 最多 50 条；超限返回明确原因。
- 允许重名，列表用名称 + 内容摘要区分。

### 5.2 UI

新增 `src/features/ai/PromptLibrary.tsx`（独立组件，含样式）：

- 输入框下方展示已保存条目：名称截断、内容单行摘要。
- 点击条目把内容套用到全局提示词输入框。
- hover 显示「改名 / 删除」；删除直接移除并保存。
- 「＋ 保存」展开内联表单：名称输入 + 保存/取消；内容取当前输入框，空内容禁用。
- 达到 50 条时禁用新增并提示上限。
- 空库时显示轻量提示「保存常用提示词，一键复用」。

`AiSettingsBody` 接线：

- 标题行「＋ 保存」按钮。
- 库状态由 `loadPromptLibrary` 初始化；新增/改名/删除后 `savePromptLibrary`。
- 套用只改配置里的 `systemPrompt`，不删除库条目。
- 组件 props 只依赖纯数据与回调，后续可直接放进画布背景弹窗。

### 5.3 内置提示词

- `prompt-library.ts` 导出 `BUILTIN_PROMPTS`，包含 10 条开箱即用提示词。
- 仅当 localStorage 中 `ember.ai.prompt-library.v1` 完全不存在时，加载器生成标准 `SavedPrompt`（随机 ID + 时间戳）并落盘。
- key 已存在（包括空数组）时按真实数据返回；用户删光内置词后刷新不复活。
- 内置项与普通提示词体验一致，可改名、删除、套用。

## 6. 文件清单

新增：

- `src/features/ai/default-system-prompt.ts`
- `src/features/ai/prompt-library.ts`
- `src/features/ai/PromptLibrary.tsx` + `PromptLibrary.module.css`
- `src/app/canvas/prompt-preview.ts`
- `src/app/canvas/CanvasPromptPreviewDialog.tsx` + 样式

修改：

- `src/features/ai/system-prompt.ts`
- `src/features/ai/ai-chat-store.ts`
- `src/features/ai/AiSettingsBody.tsx`
- `src/app/canvas/CanvasMenus.tsx`
- `src/app/canvas/CanvasView.tsx`
- `src/app/canvas/ai-node-execution.ts`（导出默认指令）

## 7. 测试

- `tests/features/ai/system-prompt.test.ts`：sections 顺序、空层、单层。
- `tests/features/ai/prompt-library.test.ts`：缺失/损坏数据容错、增删改、名称与长度校验、50 条上限、保存回读。
- `tests/features/ai/ai-config-persistence.test.ts`：默认初始化、缺字段回退默认、显式空串保持为空。
- `tests/app/canvas/prompt-preview.test.ts`：三层齐全、无画布、无节点指令 fallback、非 AI 节点返回 null、promptCount/docCount。
- 菜单源码断言：AI 节点出现「查看完整 Prompt」，非 AI 节点不出现。

## 8. 非目标

- 预览 user 素材与 token 精确估算。
- 提示词变量、模板语法、自动历史。
- 跨设备同步或仓库文件存储。
- 分块/汇总预览与三层通用提示词库。
- 修改三层拼接顺序或覆盖语义。