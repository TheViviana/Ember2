/**
 * 翻译 store 的 app 唯一组合根：真实 AI 配置、流式传输、取消与联网翻译 IPC。
 * 状态机实现位于 features/translate；此处只创建一次 Zustand 单例。
 */
import { aiApi, translateApi } from '../../data/app-api.ts';
import { useAiChatStore } from '../../features/ai/public.ts';
import { createTranslateStore } from '../../features/translate/public.ts';

export const useTranslateStore = createTranslateStore({
  readConfig: () => useAiChatStore.getState().config,
  stream: (request, handlers) => aiApi.chatStream(request, {
    onDelta: (event) => handlers.onDelta(event.text),
    onDone: () => handlers.onDone(),
    onError: (_error, event) => handlers.onError(event.code, event.message),
  }),
  cancel: (requestId) => aiApi.cancel(requestId),
  translateOnline: (args, onEvent) => translateApi.online(args, onEvent),
});

export type {
  TranslateFailure,
  TranslateFailureKind,
  TranslatePair,
  TranslateStartArgs,
  TranslateStore,
  TranslationStatus,
} from '../../features/translate/public.ts';
