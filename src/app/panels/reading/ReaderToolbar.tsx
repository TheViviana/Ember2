/**
 * 阅读器工具条：页码、缩放、侧栏、页备注与保存状态。
 */
import { useEffect, useState } from 'react';
import styles from './reader.module.css';

export interface ReaderToolbarProps {
  readonly page: number;
  readonly numPages: number;
  readonly fitWidth: boolean;
  readonly effectiveScale: number;
  readonly saving: boolean;
  readonly dirty: boolean;
  readonly saveError: string | null;
  readonly onPrevPage: () => void;
  readonly onNextPage: () => void;
  readonly onPageSubmit: (page: number) => void;
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onToggleFitWidth: () => void;
  readonly onToggleSidebar: () => void;
  readonly onAddPageNote: () => void;
  /** 「导入知识库」：可导出标注数（0 禁用）与执行中状态。 */
  readonly exportCount: number;
  readonly exporting: boolean;
  readonly onExport: () => void;
}

export function ReaderToolbar({
  page,
  numPages,
  fitWidth,
  effectiveScale,
  saving,
  dirty,
  saveError,
  onPrevPage,
  onNextPage,
  onPageSubmit,
  onZoomIn,
  onZoomOut,
  onToggleFitWidth,
  onToggleSidebar,
  onAddPageNote,
  exportCount,
  exporting,
  onExport,
}: ReaderToolbarProps) {
  const [draft, setDraft] = useState(String(page));

  useEffect(() => {
    setDraft(String(page));
  }, [page]);

  const commit = (): void => {
    const next = Number.parseInt(draft, 10);
    if (Number.isFinite(next)) onPageSubmit(next);
    else setDraft(String(page));
  };

  const status = saveError !== null ? '保存失败' : saving ? '保存中…' : dirty ? '未保存' : '已保存';

  return (
    <div className={styles.toolbar}>
      <div className={styles.toolbarGroup}>
        <button
          type="button"
          className={styles.toolButton}
          aria-label="上一页"
          disabled={page <= 1}
          onClick={onPrevPage}
        >
          ‹
        </button>
        <label className={styles.pageField}>
          <input
            className={styles.pageInput}
            inputMode="numeric"
            aria-label="页码"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (event.key === 'Enter') commit();
            }}
          />
          <span className={styles.pageTotal}>/ {numPages}</span>
        </label>
        <button
          type="button"
          className={styles.toolButton}
          aria-label="下一页"
          disabled={page >= numPages}
          onClick={onNextPage}
        >
          ›
        </button>
      </div>

      <div className={styles.toolbarGroup}>
        <button type="button" className={styles.toolButton} aria-label="缩小" onClick={onZoomOut}>
          −
        </button>
        <button
          type="button"
          className={styles.zoomLabel}
          aria-label={fitWidth ? '当前为适宽，点击切换为固定比例' : '当前为固定比例，点击适宽'}
          onClick={onToggleFitWidth}
        >
          {fitWidth ? '适宽' : `${Math.round(effectiveScale * 100)}%`}
        </button>
        <button type="button" className={styles.toolButton} aria-label="放大" onClick={onZoomIn}>
          +
        </button>
      </div>

      <div className={styles.toolbarGroup}>
        <button type="button" className={styles.textButton} onClick={onAddPageNote}>
          页备注
        </button>
        <button
          type="button"
          className={styles.textButton}
          disabled={exportCount === 0 || exporting}
          title={exportCount === 0 ? '先添加标注再导入知识库' : '把标注导出为笔记'}
          onClick={onExport}
        >
          {exporting ? '导入中…' : '导入知识库'}
        </button>
        <button type="button" className={styles.textButton} onClick={onToggleSidebar}>
          标注
        </button>
        <span className={styles.saveStatus} role="status" data-error={saveError !== null}>
          {status}
        </span>
      </div>
    </div>
  );
}