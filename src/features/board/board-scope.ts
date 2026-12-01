/**
 * 看板纯计算层：时间范围起点与「建议处理」清单。
 *
 * 与 React 无关，BoardView 只负责把计数喂进来并渲染/绑定点击动作；
 * 范围换算与建议排序都在这里单测，避免再对 TSX 源码做正则断言。
 */
import { DAY_MS } from './model.ts';

export type BoardRange = 'all' | '30' | '90' | '182';

const RANGE_DAYS: Record<Exclude<BoardRange, 'all'>, number> = {
  '30': 30,
  '90': 90,
  '182': 182,
};

/** 全局范围起点：'all' 返回 null；其余按滚动窗口回退对应天数。 */
export function rangeStart(now: Date, range: BoardRange): Date | null {
  if (range === 'all') return null;
  return new Date(now.getTime() - RANGE_DAYS[range] * DAY_MS);
}

/** 持久化层存的是 30/90/182/null，换算成展示范围。 */
export function boardRangeOf(rangeDays: number | null): BoardRange {
  switch (rangeDays) {
    case 30:
      return '30';
    case 90:
      return '90';
    case 182:
      return '182';
    default:
      return 'all';
  }
}

export type BoardSuggestionKind =
  | 'unclassified'
  | 'isolated'
  | 'broken'
  | 'stale'
  | 'uncovered';

export interface BoardSuggestion {
  readonly kind: BoardSuggestionKind;
  readonly count: number;
}

export interface BoardScopeInput {
  readonly unclassified: number;
  readonly isolated: number;
  readonly broken: number;
  readonly stale: number;
  readonly uncovered: number;
}

/** 建议条固定顺序；只保留计数 > 0 的项。 */
const SUGGESTION_ORDER: readonly BoardSuggestionKind[] = [
  'unclassified',
  'isolated',
  'broken',
  'stale',
  'uncovered',
];

export function buildSuggestions(input: BoardScopeInput): readonly BoardSuggestion[] {
  const out: BoardSuggestion[] = [];
  for (const kind of SUGGESTION_ORDER) {
    const count = input[kind];
    if (count > 0) out.push({ kind, count });
  }
  return out;
}