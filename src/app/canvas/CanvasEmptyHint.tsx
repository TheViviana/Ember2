import styles from './CanvasView.module.css';

/**
 * 画布空态轻引导：未打开画布、或已打开但零节点。
 * 仅作提示，不拦截指针事件（.empty 已设 pointer-events: none）。
 */
export function CanvasEmptyHint({ hasCanvas }: { hasCanvas: boolean }) {
  return (
    <div className={styles.empty}>
      <span className={styles.emptyMark} aria-hidden="true" />
      <p className={styles.emptyTitle}>{hasCanvas ? '空白画布' : '还没有打开的画布'}</p>
      <p className={styles.emptyHint}>
        {hasCanvas
          ? '双击空白处新建文本节点，或把知识库文档拖进来；右键可添加 AI、提示词、分块等节点。'
          : '在左侧「画布」区段新建或选择画布。'}
      </p>
    </div>
  );
}