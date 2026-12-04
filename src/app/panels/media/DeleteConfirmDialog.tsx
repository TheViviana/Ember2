/**
 * 删除媒体确认框（受控）：不用 window.confirm（WKWebView 教训）。
 */
import { useRef } from 'react';
import { useModalFocus } from '../../../ui/use-modal-focus.ts';
import styles from '../media-library.module.css';

export interface DeleteConfirmDialogProps {
  readonly path: string;
  readonly deleting: boolean;
  readonly title?: string;
  readonly message?: string;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
  /** 有阅读标注时展示「同时清理」勾选；null 表示摘要不完整、数量未知。 */
  readonly cleanupCount?: number | null;
  readonly cleanupChecked?: boolean;
  readonly onCleanupChange?: (checked: boolean) => void;
}

export function DeleteConfirmDialog({
  path,
  deleting,
  title = '确认删除媒体',
  message,
  onCancel,
  onConfirm,
  cleanupCount = 0,
  cleanupChecked = false,
  onCleanupChange,
}: DeleteConfirmDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useModalFocus(true, panelRef);
  return (
    <div className={styles.confirmScrim} role="presentation">
      <div
        ref={panelRef}
        tabIndex={-1}
        className={styles.confirmBox}
        role="alertdialog"
        aria-modal="true"
        aria-label={title}
      >
        <p className={styles.confirmText}>
          {message ?? `确认删除 ${path} ？文件将移入回收站。`}
        </p>
        {cleanupCount === null ? (
          <p className={styles.confirmCheck} role="status">
            阅读标注数量未知，暂不可同时清理；媒体文件本身仍可删除。
          </p>
        ) : cleanupCount > 0 && onCleanupChange !== undefined ? (
          <label className={styles.confirmCheck}>
            <input
              type="checkbox"
              checked={cleanupChecked}
              disabled={deleting}
              onChange={(event) => onCleanupChange(event.target.checked)}
            />
            同时删除这本书的 {cleanupCount} 条阅读标注
          </label>
        ) : null}
        <div className={styles.confirmActions}>
          <button
            type="button"
            className={styles.confirmCancel}
            onClick={onCancel}
            disabled={deleting}
          >
            取消
          </button>
          <button
            type="button"
            className={styles.confirmDanger}
            onClick={onConfirm}
            disabled={deleting}
          >
            {deleting ? '删除中…' : '确认删除'}
          </button>
        </div>
      </div>
    </div>
  );
}
