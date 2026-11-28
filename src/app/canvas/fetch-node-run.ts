/**
 * 抓取节点执行：预检 → web_fetch → HTML→Markdown → 上限截断 → 单条 label 写回。
 * 零 React、零 IPC 细节：抓取、转换、写回全部经 DI，node 下可测。
 *
 * 取消口径与 route 一致：abort 后立即结算 `failed/cancelled`，晚到结果不写、不提示、不闪。
 */
import type { CanvasCommand } from '#canvas-format';
import type { HtmlArticle } from '../../core/html-to-markdown.ts';
import { EmberIpcError, formatUnknownError } from '../../core/errors.ts';
import type { WebFetchDto, WebFetchRequest } from '../../types/ipc.ts';
import { AI_RUN_MAX_CHARS } from './ai-node-execution.ts';
import type { FetchFailureReason, FetchRunOutcome } from './canvas-transient-store.ts';

export interface FetchRunNode {
  readonly id: string;
  readonly type?: unknown;
  readonly url?: unknown;
}

export interface FetchRunTarget {
  readonly targetId: string | null;
  /** 0=没有目标；>1=目标不唯一。 */
  readonly count: number;
}

export interface FetchRunDeps {
  readonly isReadOnly: () => boolean;
  /** 读取抓取节点；不存在或不是 fetch 时返回 null。 */
  readonly readNode: (nodeId: string) => Readonly<Pick<FetchRunNode, 'id' | 'type' | 'url'>> | null;
  /** 与 route 共用 collectRouteTarget，区分「没有目标」与「多个目标」。 */
  readonly findTarget: (nodeId: string) => FetchRunTarget;
  /** 晚到结果由调用侧吞掉；abort 后不得产生 unhandledRejection。 */
  readonly fetchUrl: (request: WebFetchRequest, signal?: AbortSignal) => Promise<WebFetchDto>;
  /** 转换器返回 title/body/markdown，runner 用 `body === ''` 判定正文为空。 */
  readonly convert: (html: string) => HtmlArticle;
  readonly notice: (message: string) => void;
  readonly flash: (nodeId: string, kind: 'ok' | 'fail') => void;
  readonly executeCommands: (commands: readonly CanvasCommand[]) => void;
  /** 取消信号：中止后不写、不闪。 */
  readonly signal?: AbortSignal;
}

const HTML_TYPES = ['text/html', 'application/xhtml+xml'];

function mediaType(contentType: string): string {
  return (contentType.split(';')[0] ?? '').trim().toLowerCase();
}

/** 截断到字符上限，不切开代理对。 */
function truncateSafe(text: string, limit: number): string {
  if (text.length <= limit) return text;
  let cut = limit;
  const prev = text.charCodeAt(cut - 1);
  const next = text.charCodeAt(cut);
  if (prev >= 0xd800 && prev <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) cut -= 1;
  return text.slice(0, cut);
}

function errorReason(error: unknown): { readonly reason: FetchFailureReason; readonly message: string } {
  if (error instanceof EmberIpcError) {
    switch (error.code) {
      case 'E_FETCH_INVALID_URL':
        return { reason: 'invalid-url', message: '仅支持 HTTPS 链接' };
      case 'E_FETCH_BLOCKED_HOST':
        return { reason: 'blocked-host', message: '目标主机不允许访问' };
      case 'E_FETCH_REDIRECT':
        return { reason: 'redirect', message: '重定向被拒绝' };
      case 'E_FETCH_TIMEOUT':
        return { reason: 'timeout', message: '请求超时' };
      case 'E_FETCH_TOO_LARGE':
        return { reason: 'too-large', message: '响应超过 10 MiB 上限' };
      case 'E_FETCH_HTTP':
        return { reason: 'http', message: error.message };
      case 'E_FETCH_TYPE':
        return { reason: 'type', message: '不支持的响应类型' };
      case 'E_ENCODING':
        return { reason: 'encoding', message: '暂不支持非 UTF-8 页面' };
      default:
        return { reason: 'network', message: '网络请求失败' };
    }
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return { reason: 'cancelled', message: '' };
  }
  return { reason: 'network', message: formatUnknownError(error, '抓取失败') };
}

/** 与 abort 竞速：中止时立即 resolve null，晚到结果由调用侧丢掉。 */
function raceAbort<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T | null> {
  if (signal === undefined) return pending;
  if (signal.aborted) return Promise.resolve(null);
  return new Promise<T | null>((resolve, reject) => {
    const onAbort = (): void => resolve(null);
    signal.addEventListener('abort', onAbort, { once: true });
    pending.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

/** 前端预检：仅 HTTPS 且不含 userinfo；协议/主机策略仍以 Rust 为准。 */
function urlProblem(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return '仅支持 HTTPS 链接';
  }
  if (parsed.protocol !== 'https:') return '仅支持 HTTPS 链接';
  if (parsed.username !== '' || parsed.password !== '') return 'URL 不能包含凭据';
  return null;
}

export async function runFetchNode(
  nodeId: string,
  deps: FetchRunDeps,
): Promise<FetchRunOutcome> {
  const cancelled = (): boolean => deps.signal?.aborted === true;
  const fail = (reason: FetchFailureReason, message: string): FetchRunOutcome => {
    if (reason !== 'cancelled') {
      deps.notice(message);
      deps.flash(nodeId, 'fail');
    }
    return { kind: 'failed', reason };
  };

  if (cancelled()) return { kind: 'failed', reason: 'cancelled' };
  if (deps.isReadOnly()) return fail('readonly', '画布只读，无法运行抓取');

  const node = deps.readNode(nodeId);
  if (node === null || node.type !== 'fetch') {
    return fail('apply', '抓取节点不存在或已失效');
  }

  const url = typeof node.url === 'string' ? node.url.trim() : '';
  if (url === '') return fail('no-url', '请先填写 HTTPS 链接');
  const problem = urlProblem(url);
  if (problem !== null) return fail('invalid-url', problem);

  const target = deps.findTarget(nodeId);
  if (target.targetId === null || target.targetId === nodeId) {
    return fail(
      'no-target',
      target.count > 1 ? '抓取节点的文本输出目标不唯一，请只连一个' : '抓取节点需要连接一个文本输出目标',
    );
  }

  let dto: WebFetchDto | null;
  try {
    const pending = deps.fetchUrl({ url }, deps.signal);
    // 晚到拒绝必须被消费，避免 unhandledRejection。
    void pending.catch(() => undefined);
    dto = await raceAbort(pending, deps.signal);
  } catch (error: unknown) {
    if (cancelled()) return { kind: 'failed', reason: 'cancelled' };
    const mapped = errorReason(error);
    return fail(mapped.reason, mapped.message);
  }
  if (dto === null || cancelled()) return { kind: 'failed', reason: 'cancelled' };

  let output: string;
  const type = mediaType(dto.contentType);
  if (HTML_TYPES.includes(type)) {
    const article = deps.convert(dto.text);
    if (article.body === '') {
      if (article.title === '') return fail('empty', '未抽取到正文，目标保持不变');
      output = article.markdown;
      deps.notice('未抽取到正文，已写入页面标题');
    } else {
      output = article.markdown;
    }
  } else {
    output = dto.text.trim();
    if (output === '') return fail('empty', '未抽取到正文，目标保持不变');
  }

  const truncated = output.length > AI_RUN_MAX_CHARS;
  if (truncated) {
    output = truncateSafe(output, AI_RUN_MAX_CHARS);
    deps.notice(`抓取结果超过 ${AI_RUN_MAX_CHARS} 字符，已截断`);
  }

  try {
    deps.executeCommands([{ kind: 'updateNode', id: target.targetId, changes: { label: output } }]);
  } catch {
    return fail('apply', '写入失败，未做任何修改');
  }
  deps.flash(nodeId, 'ok');
  return {
    kind: 'ok',
    targetNodeId: target.targetId,
    chars: output.length,
    truncated,
  };
}