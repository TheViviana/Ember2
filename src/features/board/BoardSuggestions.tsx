/**
 * 看板「建议处理」条：汇总未分类/孤立/断链/久未更新/未覆盖维度，并展开可执行清单。
 *
 * 只负责渲染与事件转发；计数与命中文档由 BoardView 装配后传入。
 * 从 BoardView.tsx 物理拆出，交互逻辑保持不变。
 */
import { BoardActionList, type BoardActionItem } from './BoardActionList.tsx';
import type { BoardSuggestion, BoardSuggestionKind } from './board-scope.ts';
import styles from './BoardView.module.css';

/** 建议条选中的处理项；只影响展开清单，不写持久化筛选。 */
export type BoardIssue = 'unclassified' | 'isolated' | 'broken' | 'stale' | null;

const ISSUE_TITLE: Record<Exclude<BoardIssue, null>, string> = {
  unclassified: '未分类文档',
  isolated: '孤立文档',
  broken: '断链来源',
  stale: '长期未更新',
};

const SUGGESTION_LABEL: Record<BoardSuggestionKind, string> = {
  unclassified: '未分类',
  isolated: '孤立',
  broken: '断链',
  stale: '90 天未更新',
  uncovered: '未覆盖维度',
};

export interface BoardSuggestionsProps {
  readonly suggestions: readonly BoardSuggestion[];
  readonly issue: BoardIssue;
  readonly actionTotal: number;
  readonly actionItems: readonly BoardActionItem[];
  readonly onFocus: (kind: BoardSuggestionKind) => void;
  readonly onSelect: (path: string) => void;
  readonly onReveal?: (path: string) => void;
  readonly onDismiss: () => void;
}

export function BoardSuggestions({
  suggestions,
  issue,
  actionTotal,
  actionItems,
  onFocus,
  onSelect,
  onReveal,
  onDismiss,
}: BoardSuggestionsProps) {
  return (
    <section className={styles.suggestions} aria-label="建议处理">
      <span className={styles.suggestionsTitle}>建议处理</span>
      <ul className={styles.suggestionList}>
        {suggestions.map((suggestion) => (
          <li key={suggestion.kind}>
            <button
              type="button"
              className={styles.suggestion}
              data-active={issue === suggestion.kind ? 'true' : 'false'}
              onClick={() => onFocus(suggestion.kind)}
            >
              {SUGGESTION_LABEL[suggestion.kind]} <strong>{suggestion.count}</strong>
            </button>
          </li>
        ))}
      </ul>
      {issue !== null && actionTotal > 0 ? (
        <BoardActionList
          title={ISSUE_TITLE[issue]}
          total={actionTotal}
          items={actionItems}
          onSelect={onSelect}
          onReveal={onReveal}
          onDismiss={onDismiss}
        />
      ) : null}
      {suggestions.length === 0 ? (
        <span className={styles.health}>结构健康，没有明显待处理项。</span>
      ) : null}
    </section>
  );
}
