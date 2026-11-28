/**
 * 路由节点执行：预检 → 关键词/AI 判定 → 去重 → 拼接 → 单条 label 写回。
 * 零 React / 零 IPC；AI 判定与写回均经 DI，node 下可测。
 */
import type { CanvasCommand } from '#canvas-format';
import { AI_RUN_MAX_CHARS } from './ai-node-execution.ts';
import { SPLIT_MAX_TOTAL_CHARS } from './split-node-execution.ts';
import {
  dedupeFragments,
  joinFragments,
  matchByKeyword,
  parseKeywordRule,
} from './route-config.ts';

export type RouteRunOutcome =
  | {
      readonly kind: 'matched';
      readonly inputCount: number;
      readonly hitCount: number;
      readonly targetNodeId: string;
    }
  | { readonly kind: 'no-match'; readonly inputCount: number }
  | {
      readonly kind: 'failed';
      readonly reason:
        | 'no-input'
        | 'no-target'
        | 'empty-rule'
        | 'too-long'
        | 'ai-parse'
        | 'cancelled'
        | 'apply';
    };

export interface RouteRunNode {
  readonly id: string;
  readonly type?: unknown;
  readonly label?: unknown;
  readonly text?: unknown;
  readonly match?: unknown;
  readonly model?: unknown;
  readonly dedupe?: unknown;
}

export interface RouteRunInputs {
  readonly fragments: readonly string[];
  readonly targetId: string | null;
}

export interface RouteRunJudgeResult {
  readonly ok: true;
  readonly hits: readonly number[];
}

export interface RouteRunDeps {
  readonly isReadOnly: () => boolean;
  /** 读取路由节点自身配置；不存在时返回 null。 */
  readonly readNode: (nodeId: string) => RouteRunNode | null;
  readonly collectInputs: (nodeId: string) => RouteRunInputs;
  readonly judgeByAi: (
    rule: string,
    fragments: readonly string[],
    model?: string,
    signal?: AbortSignal,
  ) => Promise<RouteRunJudgeResult | { readonly ok: false }>;
  readonly notice: (message: string) => void;
  readonly flash: (nodeId: string, kind: 'ok' | 'fail') => void;
  readonly executeCommands: (commands: readonly CanvasCommand[]) => void;
  /** 取消信号：中止后不写、不闪。 */
  readonly signal?: AbortSignal;
}

function nodeModel(node: RouteRunNode): string | undefined {
  return typeof node.model === 'string' && node.model !== '' ? node.model : undefined;
}

/**
 * 执行顺序固定：预检 → 判定 → 去重 → 拼接 → 超长检查 → 单条写回。
 * 无命中、失败、取消一律不写目标；本函数不做任何静默清空。
 */
export async function runRouteNode(
  nodeId: string,
  deps: RouteRunDeps,
): Promise<RouteRunOutcome> {
  const cancelled = (): boolean => deps.signal?.aborted === true;
  const fail = (
    reason: Extract<RouteRunOutcome, { kind: 'failed' }>['reason'],
    message: string,
  ): RouteRunOutcome => {
    if (reason !== 'cancelled') {
      deps.notice(message);
      deps.flash(nodeId, 'fail');
    }
    return { kind: 'failed', reason };
  };

  const noMatch = (): RouteRunOutcome => {
    deps.notice('无命中片段，目标保持不变');
    deps.flash(nodeId, 'fail');
    return { kind: 'no-match', inputCount: fragments.length };
  };

  if (cancelled()) return { kind: 'failed', reason: 'cancelled' };
  if (deps.isReadOnly()) return fail('apply', '画布只读，无法运行路由');

  const node = deps.readNode(nodeId);
  if (node === null || node.type !== 'route') {
    return fail('apply', '路由节点不存在或已失效');
  }

  const { fragments, targetId } = deps.collectInputs(nodeId);
  if (targetId === null || targetId === nodeId) {
    return fail('no-target', '路由需要唯一的文本输出目标');
  }
  if (fragments.length === 0) {
    return fail('no-input', '请把文本块连到路由节点');
  }
  const inputChars = fragments.reduce((sum, fragment) => sum + fragment.length, 0);
  if (inputChars > SPLIT_MAX_TOTAL_CHARS) {
    return fail(
      'too-long',
      `上游文本超过 ${SPLIT_MAX_TOTAL_CHARS} 字符，请先分块或减少输入`,
    );
  }

  const rule = typeof node.text === 'string' ? node.text : '';
  const mode = node.match === 'ai' ? 'ai' : 'keyword';
  const keywords = mode === 'keyword' ? parseKeywordRule(rule) : [];
  if (mode === 'keyword' ? keywords.length === 0 : rule.trim() === '') {
    return fail('empty-rule', '请填写关键词或改 AI 判定');
  }

  let hits: readonly number[];
  if (mode === 'ai') {
    if (cancelled()) return { kind: 'failed', reason: 'cancelled' };
    const judged = await deps.judgeByAi(rule, fragments, nodeModel(node), deps.signal);
    if (cancelled()) return { kind: 'failed', reason: 'cancelled' };
    if (!judged.ok) return fail('ai-parse', 'AI 判定结果无法解析');
    hits = judged.hits;
  } else {
    hits = matchByKeyword(fragments, keywords);
  }

  if (hits.length === 0) return noMatch();
  if (cancelled()) return { kind: 'failed', reason: 'cancelled' };

  const selected = hits.map((index) => fragments[index] ?? '');
  const unique = node.dedupe === true ? dedupeFragments(selected) : selected;
  const joined = joinFragments(unique);
  if (joined.trim() === '') return noMatch();
  if (joined.length > AI_RUN_MAX_CHARS) {
    return fail('too-long', `筛选结果超过 ${AI_RUN_MAX_CHARS} 字符，请减少输入`);
  }

  try {
    deps.executeCommands([{ kind: 'updateNode', id: targetId, changes: { label: joined } }]);
  } catch {
    return fail('apply', '写入失败，未做任何修改');
  }
  deps.flash(nodeId, 'ok');
  return {
    kind: 'matched',
    inputCount: fragments.length,
    hitCount: hits.length,
    targetNodeId: targetId,
  };
}