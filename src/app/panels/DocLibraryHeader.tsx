/**
 * 文档库区头：当前文档浮窗 + 文档计数。
 *
 * 独立组件用于保持 DocumentList 的行数预算，并让入口共用同一布局。
 */
import styles from './DocumentList.module.css';

export interface DocLibraryHeaderProps {
  readonly docCount: number;
  readonly activePath: string | null;
  readonly onOpenActiveDoc: () => void;
}

export function DocLibraryHeader({
  docCount,
  activePath,
  onOpenActiveDoc,
}: DocLibraryHeaderProps) {
  return (
    <div className={styles.header}>
      <span className={styles.title}>文档库</span>
      <div className={styles.headerActions}>
        <button
          type="button"
          className={styles.headerAction}
          onClick={onOpenActiveDoc}
          disabled={activePath === null}
          title={activePath === null ? '先在文档树中选择文档' : `在浮窗中打开 ${activePath}`}
        >
          浮窗
        </button>
        <span className={`${styles.count} tabular-nums`}>{docCount}</span>
      </div>
    </div>
  );
}