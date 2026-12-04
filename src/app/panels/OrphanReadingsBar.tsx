import type { ReactElement } from 'react';
import styles from './knowledge-library.module.css';

export interface OrphanReadingsBarProps {
  readonly count: number;
  readonly busy: boolean;
  readonly onCleanup: () => void;
}

/** 仅在 reading 摘要完整时挂载；摘要失败期间由降级提示替代。 */
export function OrphanReadingsBar({
  count,
  busy,
  onCleanup,
}: OrphanReadingsBarProps): ReactElement {
  return (
    <p className={styles.orphanBar} role="status">
      有 {count} 条孤立阅读记录（原文件已删除）
      <button
        type="button"
        className={styles.toolButton}
        disabled={busy}
        onClick={onCleanup}
      >
        {busy ? '清理中…' : '清理'}
      </button>
    </p>
  );
}
