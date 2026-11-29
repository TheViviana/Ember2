/**
 * 选区浮层：4 色高亮 + 取消。
 *
 * 固定贴在阅读区底部中央，避免跟随指针带来的坐标与遮挡问题。
 * PDF / EPUB 共用，只依赖 quote 字段。
 */
import type { ReadingAnnotationColor } from '../../../types/ipc.ts';
import styles from './reader.module.css';

const COLORS: ReadonlyArray<{ color: ReadingAnnotationColor; label: string; className: string }> = [
  { color: 'yellow', label: '黄色高亮', className: styles.swatchYellow ?? '' },
  { color: 'green', label: '绿色高亮', className: styles.swatchGreen ?? '' },
  { color: 'blue', label: '蓝色高亮', className: styles.swatchBlue ?? '' },
  { color: 'pink', label: '粉色高亮', className: styles.swatchPink ?? '' },
];

export interface SelectionToolbarProps {
  readonly selection: { readonly quote: string };
  readonly onPick: (color: ReadingAnnotationColor) => void;
  readonly onNote: () => void;
  readonly onCancel: () => void;
}

export function SelectionToolbar({ selection, onPick, onNote, onCancel }: SelectionToolbarProps) {
  return (
    <div className={styles.selectionBar} role="toolbar" aria-label="选区操作">
      <span className={styles.selectionQuote} title={selection.quote}>
        {selection.quote}
      </span>
      {COLORS.map(({ color, label, className }) => (
        <button
          key={color}
          type="button"
          className={`${styles.swatch} ${className}`}
          aria-label={label}
          title={label}
          onClick={() => onPick(color)}
        />
      ))}
      <button type="button" className={styles.textButton} onClick={onNote}>
        备注
      </button>
      <button type="button" className={styles.textButton} onClick={onCancel}>
        取消
      </button>
    </div>
  );
}