/**
 * CR-R4-2：AI 节点执行编排（依赖注入，零 React / 零 IPC）。
 *
 * 编排链：收集有向素材 → 读文档素材 → 构造消息 → chatStream → 结果追加为新节点。
 * 提示词单独存在时作为独立生成器运行；结果绝不写回既有文档或文本节点。
 * 所有外部能力经 deps 注入，失败路径可在 node 下用 fake deps 覆盖。
 */
import { formatUnknownError } from '../../core/errors.ts';
import type { AiChatConfig } from '../../features/ai/ai-chat-store.ts';
import { startChatSession, type ChatSession } from '../../features/ai/chat-session.ts';
import type { AiChatRequest } from '../../types/ipc.ts';
import {
  AI_RUN_MAX_CHARS,
  buildAiRunMessages,
  collectAiNeighbors,
  textNodeTitle,
} from './ai-node-execution.ts';
import {
  AI_OUTPUT_MALFORMED_NOTICE,
  AI_OUTPUT_TRUNCATED_NOTICE,
  finalizeAiOutput,
} from './ai-output-format.ts';

export interface AiRunSnapshot {
  readonly text: string;
  readonly sha256: string;
}

export interface AiStreamHandlers {
  readonly onDelta: (text: string) => void;
  readonly onDone: () => void;
  readonly onError: (code: string, message: string) => void;
}

export type AiRunOutput =
  | { readonly kind: 'append'; readonly sourceNodeId: string; readonly text: string }
  | { readonly kind: 'label'; readonly nodeId: string; readonly text: string }
  | {
      readonly kind: 'document';
      readonly docPath: string;
      readonly label: string;
      readonly text: string;
      readonly expectedSha: string;
    };

/** 结果落地失败原因：只读/schema 锁、无空位、命令失败与文档条件写各有独立提示。 */
export type AiRunApplyFailureReason = 'readonly' | 'space' | 'command' | 'dirty' | 'failed';

export type AiRunApplyResult =
  | { readonly ok: true; /** append 成功后新建的结果节点 id（手动走子据此接下一段）。 */ readonly nodeId?: string }
  | {
      readonly ok: false;
      readonly reason: AiRunApplyFailureReason;
      readonly error?: unknown;
    };

export function aiResultFailureNotice(reason: AiRunApplyFailureReason): string {
  if (reason === 'readonly') return '画布只读或存在格式问题，结果未生成';
  if (reason === 'space') return 'AI 节点右侧没有可用空位，结果未生成；请先腾出空间';
  return '画布已切换，结果未生成';
}

export interface AiNodeRunDeps {
  readonly getDocument: () => {
    readonly nodes: readonly unknown[];
    readonly edges: readonly unknown[];
  };
  readonly liveText: (path: string) => string | null;
  readonly readSnapshot: (path: string) => Promise<AiRunSnapshot>;
  readonly aiConfig: AiChatConfig;
  /** 全局与画布层提示词；节点指令仍取自 prompts。 */
  readonly systemContext?: { readonly global: string; readonly canvas: string };
  readonly stream: (request: AiChatRequest, handlers: AiStreamHandlers) => Promise<void>;
  readonly cancel: (requestId: string) => void;
  readonly notice: (message: string, tone: 'info' | 'warning' | 'error') => void;
  readonly execute: (output: AiRunOutput) => Promise<AiRunApplyResult>;
  readonly flash: (nodeId: string, kind: 'ok' | 'error') => void;
  /** 手动走子：把本次执行结果回传给调用方（未进入生成即不回调）。 */
  readonly outcome?: (kind: 'ok' | 'error') => void;
  /** 手动走子：返回本次新建的结果节点 id（仅 append 成功时回调）。 */
  readonly resultNode?: (nodeId: string) => void;
}

export interface AiNodeRunner {
  readonly start: (nodeId: string) => Promise<void>;
  readonly cancel: () => void;
}

export function createAiNodeRunner(deps: AiNodeRunDeps): AiNodeRunner {
  let active: { readonly nodeId: string } | null = null;
  let activeSession: ChatSession | null = null;
  let settleOutput: (() => void) | null = null;

  const start = async (aiNodeId: string): Promise<void> => {
    if (active !== null) {
      deps.notice('已有 AI 节点在执行，请先取消', 'warning');
      return;
    }
    const raw = deps.getDocument();
    const collected = collectAiNeighbors(raw.nodes, raw.edges, aiNodeId);
    const sections: { readonly title: string; readonly content: string }[] = [];
    for (const doc of collected.docs) {
      try {
        const live = deps.liveText(doc.docPath);
        const content = live !== null ? live : (await deps.readSnapshot(doc.docPath)).text;
        sections.push({ title: doc.label, content });
      } catch (error: unknown) {
        deps.notice(
          `读取文章失败：${doc.label}：${formatUnknownError(error, '未知画布错误')}`,
          'error',
        );
        deps.outcome?.('error');
        return;
      }
    }
    // 上游 AI 的落地结果就是普通文本节点：按「文本 → AI」入边读入，人改后再跑同样生效。
    for (const text of collected.texts) {
      sections.push({ title: textNodeTitle(text.content), content: text.content });
    }
    const messages = buildAiRunMessages({
      docs: sections,
      prompts: collected.prompts,
      context: deps.systemContext,
      refContext: collected.refContext,
      output: collected.output,
    });
    if (!messages.ok) {
      deps.notice(
        messages.reason === 'empty_input'
          ? '写一句要做的事，或把文章连到 AI 节点'
          : `素材过长（上限 ${AI_RUN_MAX_CHARS} 字符），请减少文章`,
        'warning',
      );
      deps.outcome?.('error');
      return;
    }
    const aiConfig = deps.aiConfig;
    const run = { nodeId: aiNodeId };
    const isActive = (): boolean => active === run;
    active = run;
    let full = '';
    const finishRun = (): void => {
      if (isActive()) {
        active = null;
        activeSession = null;
      }
    };
    const finishWithFlash = (kind: 'ok' | 'error'): void => {
      finishRun();
      deps.flash(aiNodeId, kind);
      deps.outcome?.(kind);
    };
    const completeOutput = async (): Promise<void> => {
      if (!isActive()) return;
      try {
        const output = full.trim();
        if (output === '') {
          finishWithFlash('error');
          deps.notice('AI 未返回内容', 'warning');
          return;
        }
        const finalized = finalizeAiOutput(full, collected.output);
        const finalizeWarning = finalized.ok
          ? null
          : finalized.reason === 'truncated'
            ? AI_OUTPUT_TRUNCATED_NOTICE
            : AI_OUTPUT_MALFORMED_NOTICE;
        // 结果只以新节点落地，绝不写回任何既有文档或文本节点。
        const result = await deps.execute({
          kind: 'append',
          sourceNodeId: aiNodeId,
          text: finalized.text,
        });
        if (!isActive()) return;
        if (result.ok && result.nodeId !== undefined) deps.resultNode?.(result.nodeId);
        finishWithFlash(result.ok && finalized.ok ? 'ok' : 'error');
        if (!result.ok) {
          deps.notice(aiResultFailureNotice(result.reason), 'error');
        } else if (finalizeWarning !== null) {
          deps.notice(finalizeWarning, 'warning');
        } else {
          deps.notice('结果已生成，已追加为新节点', 'info');
        }
      } catch (error: unknown) {
        if (!isActive()) return;
        finishWithFlash('error');
        deps.notice(
          `生成 AI 结果失败：${formatUnknownError(error, '未知画布错误')}`,
          'error',
        );
      }
    };
    let markOutputSettled: () => void = () => undefined;
    const outputSettled = new Promise<void>((resolve) => {
      markOutputSettled = resolve;
    });
    settleOutput = markOutputSettled;
    let buildFailure = false;
    let started = false;
    const notifyStarted = (): void => {
      if (started) return;
      started = true;
      deps.notice('AI 节点执行中…', 'info');
    };
    const session = startChatSession(
      {
        config: { ...aiConfig, model: collected.model ?? aiConfig.model },
        messages: [{ id: 'ai-node-input', role: 'user', content: messages.user, completed: true }],
        system: messages.system === '' ? undefined : messages.system,
      },
      {
        onDelta: (text) => {
          notifyStarted();
          if (isActive()) full = text;
        },
        onDone: () => {
          notifyStarted();
          void completeOutput().finally(markOutputSettled);
        },
        onError: (failure) => {
          if (failure.kind === 'build') {
            buildFailure = true;
            deps.notice(
              failure.reason === 'invalid_base_url'
                ? '请先在设置中配置 AI 端点'
                : failure.reason === 'missing_model'
                  ? '请先点击节点上的模型标签选择模型'
                  : 'AI 请求构造失败',
              'warning',
            );
            markOutputSettled();
            return;
          }
          if (!isActive()) return;
          notifyStarted();
          finishWithFlash('error');
          deps.notice(failure.text, 'error');
          markOutputSettled();
        },
      },
      { stream: deps.stream, cancel: (requestId) => deps.cancel(requestId) },
    );
    if (buildFailure) {
      active = null;
      settleOutput = null;
      return;
    }
    activeSession = session;
    notifyStarted();
    try {
      await outputSettled;
    } finally {
      settleOutput = null;
    }
  };

  return Object.freeze({
    start,
    cancel: (): void => {
      const current = active;
      if (current === null) return;
      active = null;
      const session = activeSession;
      activeSession = null;
      session?.cancel();
      settleOutput?.();
      settleOutput = null;
    },
  });
}
