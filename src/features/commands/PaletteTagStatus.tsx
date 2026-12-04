import type { ReactElement } from 'react';
import styles from './palette.module.css';

export interface PaletteTagStatus {
  readonly failedCount: number;
  readonly loading: boolean;
  readonly retry: () => void;
}

/** 标签是搜索增强数据：失败只提示不完整，不进入命令/文档的键盘行列模型。 */
export function PaletteTagStatusNotice({
  status,
}: {
  readonly status: PaletteTagStatus | undefined;
}): ReactElement | null {
  if (status === undefined || status.failedCount === 0) return null;
  return (
    <p className={styles.tagStatus} role="status">
      部分文档标签读取失败，标签搜索可能不完整。
      <button
        type="button"
        className={styles.tagRetry}
        disabled={status.loading}
        onClick={status.retry}
      >
        {status.loading ? '重试中…' : '重试'}
      </button>
    </p>
  );
}
