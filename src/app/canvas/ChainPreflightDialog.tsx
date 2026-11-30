/**
 * 手动走子：整链预检卡（极简）。
 *
 * 只展示"将要发生什么"：链路顺序、模型、一次调用、输入、结果落位与估算能力。
 * 仓库未接入分词器，Token / 费用一律显式标注无法估算，不编数字。
 */
import { useEffect } from 'react';
import type { ChainPlanOk } from './chain-plan.ts';
import styles from './CanvasView.module.css';

export interface ChainPreflightDialogProps {
  readonly plan: ChainPlanOk;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

export function ChainPreflightDialog({
  plan,
  busy,
  onCancel,
  onConfirm,
}: ChainPreflightDialogProps) {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.preventDefault();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onCancel]);

  return (
    <div className={styles.aiContextOverlay} role="presentation" onPointerDown={onCancel}>
      <div
        className={`${styles.aiContextPanel} ${styles.chainPreflightPanel}`}
        role="dialog"
        aria-modal="true"
        aria-label="运行整链"
        onPointerDown={(event) => event.stopPropagation()}
      >
        <h3 className={styles.aiContextTitle}>运行整链</h3>
        <ol className={styles.chainPreflightPath} aria-label="执行路径">
          {plan.steps.map((step, index) => (
            <li
              key={step.id}
              className={styles.chainPreflightStep}
              data-ai={step.id === plan.aiNodeId ? 'true' : undefined}
              aria-current={step.id === plan.aiNodeId ? 'step' : undefined}
            >
              <span className={styles.chainPreflightStepIndex}>{index + 1}</span>
              <span className={styles.chainPreflightStepTitle}>{step.title}</span>
            </li>
          ))}
        </ol>
        <dl className={styles.chainPreflightMeta}>
          <div>
            <dt>模型</dt>
            <dd>{plan.model}</dd>
          </div>
          <div>
            <dt>调用</dt>
            <dd>1 次</dd>
          </div>
          <div>
            <dt>输入</dt>
            <dd>{plan.promptOnly ? '仅节点指令' : `${plan.inputCount} 份素材`}</dd>
          </div>
          <div>
            <dt>结果</dt>
            <dd>新建为 AI 右侧的文本节点，既有内容不改动</dd>
          </div>
          <div>
            <dt>Token / 费用</dt>
            <dd className={styles.chainPreflightUnknown}>无法估算（未接入分词器）</dd>
          </div>
        </dl>
        <div className={styles.aiContextActions}>
          <span className={styles.aiContextSpacer} />
          <button type="button" className={styles.aiContextGhost} onClick={onCancel} autoFocus>
            取消
          </button>
          <button
            type="button"
            className={styles.aiContextPrimary}
            onClick={onConfirm}
            disabled={busy}
          >
            开始运行
          </button>
        </div>
      </div>
    </div>
  );
}