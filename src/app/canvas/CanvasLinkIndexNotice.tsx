/**
 * 画布链接索引失败的就地恢复提示。
 *
 * 链接索引只影响卡片出链/反链与看板关系，不阻断画布编辑，因此不使用全局 toast。
 * idle 的自动重建由独立后续项处理；这里只提供失败后的显式重试入口。
 */
import type { ReactElement } from 'react';
import { useVaultIndexStore } from '../stores/vault-index-store.ts';
import type { LinkIndexStatus } from '../panels/backlinks-flow.ts';
import styles from './CanvasView.module.css';

export interface CanvasLinkIndexNoticeProps {
  readonly status: LinkIndexStatus;
  readonly error: string | null;
  readonly onRetry: () => void;
}

export function CanvasLinkIndexNoticeView({
  status,
  error,
  onRetry,
}: CanvasLinkIndexNoticeProps): ReactElement | null {
  if (status !== 'error') return null;
  return (
    <section className={styles.linkIndexNotice} role="alert" aria-label="链接索引状态">
      <p>链接索引建立失败，出链与反链可能不完整。</p>
      {error !== null && error !== '' ? (
        <p className={styles.linkIndexErrorDetail}>{error}</p>
      ) : null}
      <div className={styles.linkIndexActions}>
        <button type="button" className={styles.fatalButton} onClick={onRetry}>
          重试
        </button>
      </div>
    </section>
  );
}

export function CanvasLinkIndexNotice(): ReactElement | null {
  const status = useVaultIndexStore((state) => state.linkIndexStatus);
  const error = useVaultIndexStore((state) => state.linkIndexError);
  return (
    <CanvasLinkIndexNoticeView
      status={status}
      error={error}
      onRetry={() => useVaultIndexStore.getState().ensureLinkIndex()}
    />
  );
}
