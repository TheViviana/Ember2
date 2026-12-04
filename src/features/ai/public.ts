/**
 * features/ai 对 app 画布暴露的公共入口。
 *
 * 只转出跨层消费的配置、会话编排与提示词/预算纯函数；AI 设置面板、聊天视图
 * 和 reducer 等 UI 内部实现不在此全量导出。
 */
export {
  useAiChatStore,
  type AiChatConfig,
} from './ai-chat-store.ts';
export {
  startChatSession,
  type ChatSession,
  type ChatSessionDeps,
} from './chat-session.ts';
export type { AiProvider } from './ai-endpoint.ts';
export {
  createChatRequestId,
  type ChatRequestConfig,
} from './ai-chat-request.ts';
export { charBudgetFor, clampChunkChars } from './model-budget.ts';
export {
  composePromptSections,
  composeSystemPrompt,
  renderSystemPrompt,
  type PromptSection,
} from './system-prompt.ts';
