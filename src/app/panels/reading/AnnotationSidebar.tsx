/**
 * 标注侧栏：按页分组，支持跳转、编辑备注、删除。
 */
import { useEffect, useState } from 'react';
import type { ReadingAnnotationV1 } from '../../../types/ipc.ts';
import { useAnnotationSidebarWidth } from './use-annotation-sidebar-width.ts';
import styles from './reader.module.css';

export interface AnnotationSidebarProps {
  readonly annotations: readonly ReadingAnnotationV1[];
  readonly currentPage: number;
  readonly pendingNoteId: string | null;
  readonly onJump: (page: number) => void;
  readonly onUpdateNote: (id: string, note: string) => void;
  readonly onDelete: (id: string) => void;
  readonly onClose: () => void;
}

function dotClass(color: ReadingAnnotationV1['color']): string {
  switch (color) {
    case 'green':
      return styles.swatchGreen ?? '';
    case 'blue':
      return styles.swatchBlue ?? '';
    case 'pink':
      return styles.swatchPink ?? '';
    default:
      return styles.swatchYellow ?? '';
  }
}

function pdfPageOf(annotation: ReadingAnnotationV1): number {
  return annotation.anchor.type === 'pdf' ? annotation.anchor.page : 0;
}

export function AnnotationSidebar({
  annotations,
  currentPage,
  pendingNoteId,
  onJump,
  onUpdateNote,
  onDelete,
  onClose,
}: AnnotationSidebarProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const sidebarWidth = useAnnotationSidebarWidth();

  useEffect(() => {
    if (pendingNoteId !== null) setEditingId(pendingNoteId);
  }, [pendingNoteId]);

  const groups = new Map<number, ReadingAnnotationV1[]>();
  for (const annotation of annotations) {
    const page = pdfPageOf(annotation);
    const list = groups.get(page);
    if (list === undefined) groups.set(page, [annotation]);
    else list.push(annotation);
  }
  const pages = [...groups.keys()].sort((a, b) => a - b);

  return (
    <aside
      className={styles.sidebar}
      style={{ width: sidebarWidth.width }}
      role="complementary"
      aria-label="标注列表"
    >
      <div
        className={styles.sidebarResizer}
        role="separator"
        aria-orientation="vertical"
        aria-label="调整标注栏宽度"
        data-resizing={sidebarWidth.resizing}
        {...sidebarWidth.handleProps}
      />
      <div className={styles.sidebarHead}>
        <strong>标注</strong>
        <span className={styles.sidebarCount}>{annotations.length}</span>
        <button type="button" className={styles.textButton} aria-label="关闭标注侧栏" onClick={onClose}>
          关闭
        </button>
      </div>

      {pages.length === 0 ? (
        <p className={styles.sidebarEmpty}>选中文字即可高亮；也可以给当前页加一条页备注。</p>
      ) : (
        <div className={styles.sidebarList}>
          {pages.map((page) => (
            <section key={page} className={styles.sidebarGroup}>
              <button
                type="button"
                className={styles.pageHeading}
                data-current={page === currentPage}
                onClick={() => onJump(page)}
              >
                第 {page} 页
              </button>
              {(groups.get(page) ?? []).map((annotation) => (
                <article key={annotation.id} className={styles.annotationItem}>
                  <span
                    className={`${styles.dot} ${dotClass(annotation.color)}`}
                    aria-hidden="true"
                  />
                  {annotation.quote !== undefined && annotation.quote !== '' ? (
                    <blockquote className={styles.quote}>{annotation.quote}</blockquote>
                  ) : (
                    <p className={styles.pageNoteLabel}>页备注</p>
                  )}

                  {editingId === annotation.id ? (
                    <textarea
                      className={styles.noteInput}
                      aria-label="备注内容"
                      autoFocus
                      defaultValue={annotation.note ?? ''}
                      onBlur={(event) => {
                        onUpdateNote(annotation.id, event.target.value);
                        setEditingId(null);
                      }}
                    />
                  ) : (
                    <button
                      type="button"
                      className={styles.noteButton}
                      onClick={() => setEditingId(annotation.id)}
                    >
                      {annotation.note !== undefined && annotation.note.trim() !== ''
                        ? annotation.note
                        : '添加备注'}
                    </button>
                  )}

                  <button
                    type="button"
                    className={styles.deleteButton}
                    aria-label="删除标注"
                    onClick={() => onDelete(annotation.id)}
                  >
                    删除
                  </button>
                </article>
              ))}
            </section>
          ))}
        </div>
      )}
    </aside>
  );
}