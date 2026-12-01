/**
 * 手动走子：整链预检卡（极简）。
 *
 * 通过时展示 1..N 的 AI 执行顺序与各自模型、调用次数、链路头输入、结果落位；
 * 不通过时（如多输入、分支、空输入）置灰并写明原因，不从菜单静默禁用。
 * 仓库未接入分词器，Token / 费用一律显式标注无法估算，不编数字。
 */
import { useEffect, useRef } from 'react';
import type { ChainPlan, ChainPlanOk } from './chain-plan.ts';
import { useModalFocus } from '../../ui/use-modal-focus.ts';
import styles from './CanvasView.module.css';

export interface ChainPreflightDialogProps {
  readonly plan: ChainPlan;
  readonly busy: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

function inputSummary(plan: ChainPlanOk): string {
  if (plan.promptOnly) return '仅节点指令';
  const shown = plan.inputTitles.slice(0, 2).join('、');
  const suffix = plan.inputTitles.length > 2 ? '…' : '';
  return shown === ''
    ? `${plan.inputCount} 份素材`
    : `${plan.inputCount} 份素材（${shown}${suffix}）`;
}

export function ChainPreflightDialog({
  plan,
  busy,
  onCancel,
  onConfirm,
}: ChainPreflightDialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  useModalFocus(true, panelRef);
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

  const blocked = !plan.ok;
  const multi = plan.ok && plan.aiSteps.length > 1;

  return (
    <div className={styles.aiContextOverlay} role="presentation" onPointerDown={onCancel}>
      <div
        ref={panelRef}
        tabIndex={-1}
        className={`${styles.aiContextPanel} ${styles.chainPreflightPanel}`}
        role="dialog"
        aria-modal="true"
        aria-label="运行整链"
        data-blocked={blocked ? 'true' : undefined}
        onPointerDown={(event) => event.stopPropagation()}
      >
        <h3 className={styles.aiContextTitle}>运行整链</h3>
        {plan.ok ? (
          <>
            <ol className={styles.chainPreflightPath} aria-label="执行顺序">
              {plan.aiSteps.map((step, index) => (
                <li key={step.id} className={styles.chainPreflightStep} data-ai="true">
                  <span className={styles.chainPreflightStepIndex}>{index + 1}</span>
                  <span className={styles.chainPreflightStepTitle}>{step.title}</span>
                  <span className={styles.chainPreflightStepModel}>{step.model}</span>
                </li>
              ))}
            </ol>
            {plan.aiSteps.length === 1 && plan.singleStepHint ? (
              <p className={styles.chainPreflightNotice} role="note">
                提示：本次仅运行当前 AI 节点。未检测到有效的上游 AI
                链路（可能因为中间有普通文本、文档阻隔，或来源标记不匹配）。
              </p>
            ) : null}
            <dl className={styles.chainPreflightMeta}>
              <div>
                <dt>调用</dt>
                <dd>{plan.aiSteps.length} 次</dd>
              </div>
              <div>
                <dt>输入</dt>
                <dd>{inputSummary(plan)}</dd>
              </div>
              <div>
                <dt>结果</dt>
                <dd>
                  {multi
                    ? '每步新建为右侧文本节点并接到下一个 AI；旧结果保留为历史版本，既有内容不改动'
                    : '新建为 AI 右侧的文本节点，既有内容不改动'}
                </dd>
              </div>
              <div>
                <dt>Token / 费用</dt>
                <dd className={styles.chainPreflightUnknown}>无法估算（未接入分词器）</dd>
              </div>
            </dl>
          </>
        ) : (
          <div className={styles.chainPreflightBlocked} role="alert">
            <strong className={styles.chainPreflightBlockedTitle}>预检未通过</strong>
            <p className={styles.chainPreflightBlockedText}>{plan.message}</p>
            <p className={styles.chainPreflightBlockedHint}>
              首版仅支持单入单出的线性链；调整连线后可再次运行。
            </p>
          </div>
        )}
        <div className={styles.aiContextActions}>
          <span className={styles.aiContextSpacer} />
          <button type="button" className={styles.aiContextGhost} onClick={onCancel} autoFocus>
            取消
          </button>
          <button
            type="button"
            className={styles.aiContextPrimary}
            onClick={onConfirm}
            disabled={busy || blocked}
          >
            开始运行
          </button>
        </div>
      </div>
    </div>
  );
}