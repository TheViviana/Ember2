/**
 * 设置壳「帮助与画布规则」页。
 *
 * 文案与真实规则同源：合法连法、置灰原因、预检卡、只追加与历史版本重跑。
 * 同时提供示例画布的重建/打开与删除入口；删除只动示例画布，不改任何既有画布与文档。
 */
import { useState } from 'react';
import {
  CANVASES_CHANGED_EVENT,
  SAMPLE_CANVAS_ID,
  ensureSampleCanvas,
} from '../canvas/sample-canvas.ts';
import { useEmberStore } from '../stores/ember-store';
import { useCanvasSessionStore } from '../stores/canvas-session-store';
import { onboardingApi, vaultApi } from '../../data/app-api.ts';
import { pushNotice } from '../stores/notice-store';
import { formatUnknownError } from '../../core/errors.ts';
import shared from '../../features/settings/settings-shared.module.css';
import styles from './help-settings.module.css';

export interface HelpSettingsBodyProps {
  readonly onClose: () => void;
}

export function HelpSettingsBody({ onClose }: HelpSettingsBodyProps) {
  const [busy, setBusy] = useState(false);

  const openSample = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const store = useEmberStore.getState();
      const result = await ensureSampleCanvas({ open: store.openCanvas, save: store.saveCanvas });
      if (result === 'failed') {
        pushNotice('示例画布生成失败，请稍后再试', 'error');
        return;
      }
      try {
        // 只有用户主动点击本按钮才写「已引导」标记；软件启动期从不写盘。
        await onboardingApi.mark();
      } catch {
        // 标记失败不阻断示例画布打开；下次点击会再次尝试。
      }
      window.dispatchEvent(new CustomEvent(CANVASES_CHANGED_EVENT));
      const session = useCanvasSessionStore.getState();
      session.setActiveCanvasId(SAMPLE_CANVAS_ID);
      session.setMode('canvas');
      onClose();
    } catch (error: unknown) {
      pushNotice(`打开示例画布失败：${formatUnknownError(error, '未知错误')}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  const deleteSample = async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    try {
      const store = useEmberStore.getState();
      const entries = await store.listCanvases();
      const sample = entries.find((entry) => entry.id === SAMPLE_CANVAS_ID);
      if (sample === undefined || sample.path === undefined || sample.path === '') {
        pushNotice('未找到示例画布，可能已被删除', 'info');
        return;
      }
      await vaultApi.remove(sample.path);
      const session = useCanvasSessionStore.getState();
      if (session.activeCanvasId === SAMPLE_CANVAS_ID) session.setActiveCanvasId(null);
      window.dispatchEvent(new CustomEvent(CANVASES_CHANGED_EVENT));
      pushNotice('示例画布已移入回收站', 'info');
    } catch (error: unknown) {
      pushNotice(`删除示例画布失败：${formatUnknownError(error, '未知错误')}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={styles.body}>
      <p className={styles.tagline}>把知识用起来，而不是让知识留在知识库</p>
      <button
        type="button"
        className={styles.primary}
        onClick={() => void openSample()}
        disabled={busy}
      >
        重新生成/打开示例画布
      </button>
      <section className={shared.card}>
        <h3 className={shared.groupLabel}>新手示例</h3>
        <p className={styles.text}>
          示例画布「{SAMPLE_CANVAS_ID}」完全活在画布里：素材是普通文本节点，
          不会在知识库中新建任何文件。新建的库默认完全空白，不会自动生成示例；
          只有点面板顶部的「重新生成/打开示例画布」才会在当前库创建或打开它。
        </p>
        <div className={styles.actions}>
          <button type="button" className={styles.ghost} onClick={() => void deleteSample()} disabled={busy}>
            删除示例画布
          </button>
        </div>
      </section>

      <section className={shared.card}>
        <h3 className={shared.groupLabel}>画布怎么运行</h3>
        <dl className={styles.definitions}>
          <div>
            <dt>静默连线</dt>
            <dd>拖线只建立结构，不发起任何 AI 请求；点 AI 的运行（或运行整链）才触发计算。</dd>
          </div>
          <div>
            <dt>单入单出</dt>
            <dd>
              每个 AI 只允许一条入边；链路头可以没有入边，但必须在节点里写一句指令。
              多个素材或上游 AI 同时接入会判定为多输入。
            </dd>
          </div>
          <div>
            <dt>预检卡</dt>
            <dd>
              运行前按 1..N 列出执行顺序与各自模型、调用次数、输入与结果落位；
              没有可靠分词器时明确写「Token / 费用无法估算」，不编数字。
            </dd>
          </div>
        </dl>
      </section>

      <section className={shared.card}>
        <h3 className={shared.groupLabel}>可以整链运行的连法</h3>
        <ol className={styles.list}>
          <li>
            <strong>单 AI</strong>：0 条入边（自身有指令），或恰好 1 条素材入边（文档、提示词、文本任选其一）。
          </li>
          <li>
            <strong>直连线性</strong>：A→B→C…；每个 AI 最多 1 条 AI 出边，除链路头外每个 AI 恰好 1 条 AI 入边。
          </li>
          <li>
            <strong>穿透线性</strong>：A→系统结果→B；结果节点的 <code>generatedBy</code> 必须等于 A，且该结果单入单出。
          </li>
          <li>
            <strong>混合线性</strong>：直连段与穿透段混用；链尾可以再接文本或文档，它们不参与执行。
          </li>
        </ol>
        <p className={styles.note}>
          文档与手工文本是素材，不是串联节点：中间夹了它们，链会在此断开。点下游 AI
          只会运行当前一步，预检卡会给出一条中性提示说明原因。
        </p>
      </section>

      <section className={shared.card}>
        <h3 className={shared.groupLabel}>会置灰的连法</h3>
        <ul className={styles.list}>
          <li>
            <strong>多输入</strong>：任一 AI 有 2 条以上入边。文案会点名节点与边数。
          </li>
          <li>
            <strong>分叉 / 汇合</strong>：一个 AI 有多条 AI 出边，或多个 AI 输入汇到同一个 AI。
          </li>
          <li>
            <strong>环</strong>：A→B→A 这类闭环。
          </li>
          <li>
            <strong>空输入 / 未选模型</strong>：链路头既没有素材也没有指令，或任一 AI
            没选模型且全局也没有默认模型。
          </li>
        </ul>
      </section>

      <section className={shared.card}>
        <h3 className={shared.groupLabel}>只追加，不覆盖</h3>
        <ul className={styles.list}>
          <li>AI 的输入来自节点连线，输出永远新建为文本节点；不改写任何既有文档或文本。</li>
          <li>
            重跑时，新结果落在旧结果旁，旧结果 → 下游 AI 的连线会原子改接到新结果；
            旧结果向左上微移 16px，灰化并持久化 <code>historical: true</code>。
          </li>
          <li>推移、历史标记与改线是同一批命令，撤销一次即可整体还原。</li>
        </ul>
      </section>
    </div>
  );
}