# Spec：AI 三层系统提示词 v1

状态：已实现并完成手动走查（2026-11-28），可随下次发版。
来源：反馈 3 讨论定稿。采用「全局 → 画布 → 节点」固定拼接，不做覆盖开关。

## 1. 范围

| 层 | 定位 | 存储 | 生效调用 |
| --- | --- | --- | --- |
| 全局 | 工作台人格、语言、输出规范 | `AiChatConfig.systemPrompt`（localStorage） | AI 对话 + 所有画布 AI |
| 画布 | 当前画布的领域/项目背景 | 画布 JSON 顶层 `aiContext` | 所有画布 AI |
| 节点 | 本次具体任务指令 | AI 节点 `text` + 相连 prompt 节点 | 该 AI 节点 |

分块/汇总节点的现有 system 视为节点指令，继续排最后。

## 2. 决策

- D1 固定拼接，顺序：全局 → 画布 → 节点。节点指令放最后。
- D2 空层跳过；只有一个非空层时不加标题，保持现有单节点行为不变。
- D3 节点指令为空时回退 `DEFAULT_AI_INSTRUCTION`。
- D4 不做「覆盖/忽略」开关；resolver 预留多来源接口，后续可加 mode。
- D5 画布背景写入画布文件，必须可撤销、随保存/同步；用新增 `updateCanvasMeta` 命令，不走旁路写文档。
- D6 全局提示词沿用现有 localStorage 键与 Key 纪律；老数据缺字段自动回退空串。
- D7 只读画布禁止编辑画布背景，但运行 AI 时照常读取已有背景。
- D8 长度仍按 `AI_RUN_MAX_CHARS` 约束 system + user 总长，不新增分层硬上限。

## 3. 改动清单

### 3.1 共享格式包：画布级 meta 命令

`packages/canvas-format/src/types.ts`

新增：

- `CanvasMetaChanges { aiContext?: string | null }`
- `CanvasCommand` 联合增加 `{ kind: 'updateCanvasMeta'; changes: CanvasMetaChanges }`

`packages/canvas-format/src/mutate.ts`

- `Draft` 增加 `meta: Record<string, unknown>`，初始化时承接 `document` 除 `nodes/edges/schemaVersion` 外的顶层键。
- `current` 重建改为 `{ ...draft.meta, schemaVersion: 3, nodes, edges }`。
- 新增 `applyUpdateCanvasMeta`：
  - 仅允许 `aiContext` 键，值只能是 string 或 null；
  - null 删除字段；
  - inverse 返回修改前的 `aiContext`（缺失时为 null）。
- `applyCommand` 增加分支。
- 顶层未知键在 set/clear 后仍原样保留。

### 3.2 纯提示词合成器

新增 `src/features/ai/system-prompt.ts`（纯逻辑，不碰 store/DOM）：

```ts
export interface LayeredPromptSources {
  readonly global?: string;
  readonly canvas?: string;
  readonly node?: readonly string[];
  readonly fallback: string;
}
export function composeSystemPrompt(sources: LayeredPromptSources): string
```

- trim、去空、按顺序拼接；
- 多于一层时加标题：`【工作台规范】`、`【画布背景】`、`【节点指令】`；
- 只有一层时直接返回该层文本；
- 全部为空返回 `fallback`。

同文件提供聊天请求注入 helper：

```ts
export function withSystemPrompt(request: AiChatRequest, system: string | undefined): AiChatRequest
```

空串/纯空白时不改请求。

### 3.3 全局设置

`src/features/ai/ai-chat-store.ts`

- `AiChatConfig` 增加 `systemPrompt: string`；
- `AI_CHAT_CONFIG_INITIAL` 为 `''`；
- `loadAiChatConfig` 缺失或非 string 回退 `''`；
- `saveAiChatConfig` 写入该字段。

`src/features/ai/AiSettingsBody.tsx`

- 新增「全局系统提示词」多行输入 section；
- 本地草稿 + 失焦写回 `setChatConfig`，避免每次按键写 localStorage；
- 文案说明：会拼接在画布背景与节点指令之前。

### 3.4 AI 节点与分块/汇总

`src/app/canvas/ai-node-execution.ts`

- `buildAiRunMessages` 增加可选 `context?: { global?: string; canvas?: string }`；
- 节点提示词保持 `prompts` 语义，最终 system 交给 `composeSystemPrompt`，fallback 用 `DEFAULT_AI_INSTRUCTION`。

`src/app/canvas/ai-node-run.ts`

- `AiNodeRunDeps` 增加 `systemContext: { global: string; canvas: string }`，传给 `buildAiRunMessages`。

`src/app/canvas/split-node-run.ts` / `merge-node-run.ts`

- 各自 deps 增加 `systemContext`；
- 现有 `buildRefineSystem` / `buildMergeSystem` 产物作为 `node` 层，再与全局、画布合成。

`src/app/canvas/use-canvas-ai-runs.ts`

- 三个 runner 创建时注入 `systemContext`：
  - global：`useAiChatStore.getState().config.systemPrompt`
  - canvas：`readCanvasAiContext(engine.getDocument())`

`src/app/canvas/canvas-interactions.ts`

- 新增 `readCanvasAiContext(document): string`（非 string/空串返回 `''`）；
- 新增 `createUpdateCanvasAiContextCommand(text: string | null): CanvasCommand`，trim 后空串转为 null。

### 3.5 AI 对话

`src/features/ai/AiChatView.tsx`

- 发送与重试两处 `chatStream` 前统一包一层 `withSystemPrompt(built.request, config.systemPrompt)`；
- 不改现有消息列表展示，system 不进入对话历史。

### 3.6 画布背景 UI

新增 `src/app/canvas/CanvasAiContextDialog.tsx` + 对应 CSS Module：

- 多行 textarea、当前值、保存/取消/清空；
- 保存执行 `createUpdateCanvasAiContextCommand`；
- 只读时禁用保存/清空。

`src/app/canvas/CanvasMenus.tsx`

- 空白右键菜单新增「画布 AI 背景…」→ `editCanvasContext`。

`src/app/canvas/CanvasView.tsx`

- `canvasContextOpen` 状态；
- 菜单动作打开弹窗；
- 保存走 `engine.executeCommands`，失败提示；
- 弹窗渲染放在图片查看器之前。

### 3.7 UI 文案

- AI 节点卡片文本框 placeholder 改为「节点指令（可选，优先级最高）」；
- 画布背景弹窗说明：会拼接到全局提示词之后、节点指令之前。

## 4. 合成示例

```
【工作台规范】
始终用中文，输出结构化 Markdown。

【画布背景】
这是一个产品需求评审画布，请围绕需求完整性回答。

【节点指令】
请汇总这三篇文章并指出冲突点。
```

只有节点指令时输出保持现状，不加标题。

## 5. 验证

- `pnpm typecheck`、`pnpm lint`、`pnpm test`。
- 新增 `tests/features/ai/system-prompt.test.ts`：顺序、空层、单层无标题、fallback。
- 新增 `tests/app/canvas/canvas-ai-context.test.ts`：设置/清空/undo/redo、未知顶层键保留。
- 新增 `tests/features/ai/ai-chat-config.test.ts`：旧数据缺 `systemPrompt` 兼容、保存回读。
- 新增/扩展 AI 运行测试：三层合成顺序、对话 system 注入。
- 手工：设置全局提示词 → 画布背景 → AI 节点执行；对话验证全局注入；只读画布不可编辑背景。

## 6. 非目标

- 覆盖/忽略开关、每层独立启停。
- 提示词变量、模板、版本管理。
- 分块/汇总单独的背景配置。
- 修改 AI 节点卡片布局。