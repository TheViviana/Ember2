import type { ReactElement } from 'react';
import type { LibraryDataStatus } from '../stores/library-data-store.ts';
import styles from './knowledge-library.module.css';

export interface LibraryDataWarningsProps {
  readonly readingStatus: LibraryDataStatus;
  readonly readingError: string | null;
  readonly mediaError: string | null;
  readonly retrying: boolean;
  readonly loading: boolean;
  readonly onRetry: () => void;
}

/** 知识库索引的局部降级提示：阅读摘要失败不阻断媒体浏览与删除。 */
export function LibraryDataWarnings({
  readingStatus,
  readingError,
  mediaError,
  retrying,
  loading,
  onRetry,
}: LibraryDataWarningsProps): ReactElement {
  return (
    <>
      {readingStatus === 'error' || (readingStatus === 'loading' && readingError !== null) ? (
        <p className={styles.warning} role="status">
          阅读摘要读取失败{readingError === null ? '' : `：${readingError}`}；标题与标注信息可能不完整，已暂停孤立记录清理。
          <button type="button" className={styles.toolButton} disabled={loading} onClick={onRetry}>
            {loading ? '重试中…' : '重试'}
          </button>
        </p>
      ) : null}
      {mediaError !== null || (retrying && loading) ? (
        <p className={styles.error} role="alert">
          {retrying ? '正在重新读取知识库索引…' : `媒体索引读取失败：${mediaError ?? ''}`}
          <button type="button" className={styles.toolButton} disabled={loading} onClick={onRetry}>
            {loading ? '重试中…' : '重试'}
          </button>
        </p>
      ) : null}
    </>
  );
}
