import type { ReactElement } from 'react';
import type { DocSubmenuStatus } from './doc-submenu-status.ts';
import styles from './DocSubmenu.module.css';

export function DocSubmenuStatusRow({
  status,
  onRetry,
}: {
  readonly status: DocSubmenuStatus;
  readonly onRetry?: () => void;
}): ReactElement {
  return (
    <li className={styles.statusRow} role="status">
      <span className={status.kind === 'error' ? styles.statusError : styles.empty}>
        {status.label}
      </span>
      {status.kind === 'error' && onRetry !== undefined ? (
        <button type="button" className={styles.retry} onClick={onRetry}>重试</button>
      ) : null}
    </li>
  );
}
