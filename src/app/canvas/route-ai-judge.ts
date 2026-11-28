/**
 * route AI 判定会话适配：单次流式请求累积到 done 再解析；取消经 AbortSignal 结算，
 * 同时取消底层会话。零 React / 零 IPC，传输由调用方注入，node 下可测。
 */
import type { AiChatConfig } from '../../features/ai/ai-chat-store.ts';
import {
  startChatSession,
  type ChatSession,
  type ChatSessionDeps,
} from '../../features/ai/chat-session.ts';
import { buildAiJudgeMessages, parseAiJudgeResponse } from './route-config.ts';
import type { RouteRunJudgeResult } from './route-node-run.ts';

export type RouteAiJudgeResult = RouteRunJudgeResult | { readonly ok: false };

export interface RouteAiJudgeDeps {
  readonly readConfig: () => AiChatConfig;
  readonly stream: ChatSessionDeps['stream'];
  readonly cancel: ChatSessionDeps['cancel'];
}

export type RouteAiJudge = (
  rule: string,
  fragments: readonly string[],
  model?: string,
  signal?: AbortSignal,
) => Promise<RouteAiJudgeResult>;

export function createRouteAiJudge(deps: RouteAiJudgeDeps): RouteAiJudge {
  return (rule, fragments, model, signal) =>
    new Promise<RouteAiJudgeResult>((resolve) => {
      if (signal?.aborted === true) {
        resolve({ ok: false });
        return;
      }
      const config = deps.readConfig();
      const messages = buildAiJudgeMessages(rule, fragments);
      let full = '';
      let settled = false;
      let session: ChatSession | null = null;
      const settle = (value: RouteAiJudgeResult): void => {
        if (settled) return;
        settled = true;
        signal?.removeEventListener('abort', onAbort);
        resolve(value);
      };
      // 取消只 abort 信号时也必须结算，否则 runner 永远停在 await，锁不释放。
      const onAbort = (): void => {
        session?.cancel();
        settle({ ok: false });
      };
      signal?.addEventListener('abort', onAbort, { once: true });
      session = startChatSession(
        {
          config: { ...config, model: model ?? config.model },
          messages: [
            { id: 'route-judge', role: 'user', content: messages.user, completed: true },
          ],
          system: messages.system,
        },
        {
          onDelta: (text) => {
            full = text;
          },
          onDone: () => {
            settle(
              signal?.aborted === true
                ? { ok: false }
                : parseAiJudgeResponse(full, fragments.length),
            );
          },
          onError: () => settle({ ok: false }),
        },
        { stream: deps.stream, cancel: deps.cancel },
      );
    });
}