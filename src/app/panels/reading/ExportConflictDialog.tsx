/**
 * 重复导出三选一：目标笔记已被手改，不静默覆盖。
 * 默认焦点在「另存为新笔记」；覆盖必须由用户显式选择。
 */
import { useRef } from 'react';
import { useModalFocus } from '../../../ui/use-modal-focus.ts';
import styles from './reader.module.css';

export interface ExportConflictDialogProps {
  readonly docPath: string;
  readonly busy: boolean;
  readonly onChoose: (choice: 'save-as' | 'overwrite' | 'cancel') => void;
}

export function ExportConflictDialog({ docPath, busy, onChoose }: ExportConflictDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useModalFocus(true, panelRef);
  return (
    <div className={styles.exportScrim} role="presentation">
      <div
        ref={panelRef}
        tabIndex={-1}
        className={styles.exportDialog}
        role="alertdialog"
        aria-modal="true"
        aria-label="导出冲突"
      >
        <strong className={styles.exportTitle}>笔记已被修改</strong>
        <p className={styles.exportText}>
          <span className={styles.exportPath}>{docPath || '目标笔记'}</span>
          在上次导出后被手动修改。覆盖会丢失这些修改，建议另存为新笔记。
        </p>
        <div className={styles.exportActions}>
          <button
            type="button"
            className={styles.exportSecondary}
            disabled={busy}
            onClick={() => onChoose('cancel')}
          >
            取消
          </button>
          <button
            type="button"
            className={styles.exportDanger}
            disabled={busy}
            onClick={() => onChoose('overwrite')}
          >
            覆盖原笔记
          </button>
          <button
            type="button"
            className={styles.exportPrimary}
            disabled={busy}
            autoFocus
            data-autofocus=""
            onClick={() => onChoose('save-as')}
          >
            另存为新笔记
          </button>
        </div>
      </div>
    </div>
  );
}