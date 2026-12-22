/**
 * 设置壳「同步」页第二块：从备份恢复。
 *
 * 纯 features 组件（零 @tauri-apps / 零 src/data / 零 src/app / 零 zustand）。
 * I/O 全部由 `RestoreEffects` 注入；流程与判定在同目录 `restore-flow.ts` 里，组件只负责渲染与转发。
 *
 * 两段式确认，别把恢复做成一次点击：
 *   选择备份目录 → inspectBackup（识别 manifest、核对哈希）→ 展示「会覆盖什么」+
 *   「恢复前自动快照」说明 → 用户点「确认恢复」→ restoreBackup → 回显报告与快照路径。
 */
import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import type { BackupInspectDto, BackupRestoreReportDto } from '../../types/ipc.ts';
import { formatBytes, formatTime } from './backup-format.ts';
import { normalizeFailure } from './backup-flow.ts';
import {
  INITIAL_RESTORE_STATE,
  canConfirmRestore,
  describeRestoreReport,
  isRestoreBusy,
  restoreReducer,
} from './restore-flow.ts';
import styles from './backup.module.css';

export interface RestoreEffects {
  /** 系统文件夹选择器；用户取消返回 null（非错误）。 */
  pickDirectory(): Promise<string | null>;
  /** 识别一份备份（manifest + 逐文件哈希）；非备份目录返回 E_INVALID_ARG。 */
  inspectBackup(destination: string): Promise<BackupInspectDto>;
  /** 真正恢复：Rust 侧先预检、再落快照、最后逐文件原子覆盖。 */
  restoreBackup(source: string): Promise<BackupRestoreReportDto>;
}

export interface RestoreSectionProps {
  readonly effects: RestoreEffects;
}

/** 恢复期的人话说明：先讲覆盖规则，再讲兜底快照。 */
const RESTORE_RULES: readonly string[] = [
  '只覆盖备份里存在的文件，库内多出来的文件保持不动。',
  '开始前会把当前库整份导出到库外同级目录（恢复前快照），失败或误恢复时可从这里取回。',
  '预检会逐文件核对 sha256；备份损坏或被改动过时一个字节都不会写进库里。',
];

export function RestoreSection({ effects }: RestoreSectionProps) {
  const [state, dispatch] = useReducer(restoreReducer, INITIAL_RESTORE_STATE);
  const pickingRef = useRef(false);
  const busy = isRestoreBusy(state.status);

  // inspect 在途 → IPC；卸载后只 console.error，不 setState。
  useEffect(() => {
    if (state.status !== 'inspecting' || state.source === null) return;
    let live = true;
    void effects.inspectBackup(state.source)
      .then((inspect) => {
        if (live) dispatch({ type: 'INSPECT_OK', inspect });
      })
      .catch((e: unknown) => {
        if (!live) {
          console.error('[RestoreSection] inspectBackup 失败（面板已卸载）', e);
          return;
        }
        const failure = normalizeFailure(e);
        dispatch({ type: 'INSPECT_ERR', code: failure.code, message: failure.message });
      });
    return () => {
      live = false;
    };
  }, [effects, state.status, state.source]);

  // 确认后在途 → IPC。
  useEffect(() => {
    if (state.status !== 'restoring' || state.source === null) return;
    let live = true;
    void effects.restoreBackup(state.source)
      .then((report) => {
        if (live) dispatch({ type: 'RESTORE_OK', report });
      })
      .catch((e: unknown) => {
        if (!live) {
          console.error('[RestoreSection] restoreBackup 失败（面板已卸载）', e);
          return;
        }
        const failure = normalizeFailure(e);
        dispatch({ type: 'RESTORE_ERR', code: failure.code, message: failure.message });
      });
    return () => {
      live = false;
    };
  }, [effects, state.status, state.source]);

  const handlePick = useCallback(async (): Promise<void> => {
    if (pickingRef.current) return;
    pickingRef.current = true;
    try {
      const dir = await effects.pickDirectory();
      dispatch({ type: 'PICK', dir });
    } catch (e) {
      const failure = normalizeFailure(e);
      dispatch({ type: 'PICK_ERR', code: failure.code, message: failure.message });
    } finally {
      pickingRef.current = false;
    }
  }, [effects]);

  const handleConfirm = useCallback((): void => {
    dispatch({ type: 'CONFIRM' });
  }, []);

  const handleReset = useCallback((): void => {
    dispatch({ type: 'RESET' });
  }, []);

  const errorText = useMemo(() => {
    if (state.error === null) return null;
    if (state.error.phase === 'restore') {
      return `恢复未完成：${state.error.message}`;
    }
    return `这不是可用的 Ember 备份：${state.error.message}`;
  }, [state.error]);

  return (
    <section
      className={`${styles.section} ${styles.sectionDivider}`}
      aria-busy={busy}
      data-restore-host="true"
    >
      <h3 className={styles.sectionLabel}>从备份恢复</h3>
      <ul className={styles.hint}>
        {RESTORE_RULES.map((rule) => (
          <li key={rule}>{rule}</li>
        ))}
      </ul>

      <div className={styles.dirRow}>
        <button
          type="button"
          className={styles.ghostBtn}
          onClick={() => { void handlePick(); }}
          disabled={busy}
        >
          {state.inspect === null ? '选择备份目录…' : '换一个备份…'}
        </button>
        <span className={styles.dirValue}>
          {state.source ?? '未选择（选中一次 backup_export 生成的备份目录）'}
        </span>
      </div>

      {state.status === 'inspecting' ? (
        <p className={styles.infoBox}>正在核对该备份的 manifest 与逐文件哈希…</p>
      ) : null}

      {state.inspect !== null && state.status !== 'done' ? (
        <div className={styles.resultBox}>
          <p className={styles.resultTitle}>已识别的备份</p>
          <p>来源库：{state.inspect.sourceRoot}</p>
          <p>备份时间：{formatTime(state.inspect.createdAt)}</p>
          <p>文件数：{state.inspect.files}</p>
          <p>大小：{formatBytes(state.inspect.bytes)}</p>
          <p>校验：全部文件大小与 sha256 一致</p>
        </div>
      ) : null}

      {state.status === 'restoring' ? (
        <p className={styles.infoBox}>正在恢复：先落恢复前快照，再逐文件写入…</p>
      ) : null}

      {state.report !== null ? (
        <div className={styles.resultBox} aria-live="polite">
          <p className={styles.resultTitle}>恢复完成</p>
          <p>{describeRestoreReport(state.report)}</p>
          <p>恢复时间：{formatTime(state.report.createdAt)}</p>
        </div>
      ) : null}

      {errorText !== null ? <p className={styles.errorBox}>{errorText}</p> : null}
      {state.error !== null && state.error.message.length > 0 && errorText !== state.error.message ? (
        <p className={styles.errorDetail}>{state.error.message}</p>
      ) : null}

      <div className={styles.actions}>
        {state.status === 'done' || state.status === 'error' ? (
          <button type="button" className={styles.ghostBtn} onClick={handleReset} disabled={busy}>
            重新选择
          </button>
        ) : null}
        <span className={styles.actionsSpacer} />
        <button
          type="button"
          className={styles.primaryBtn}
          onClick={handleConfirm}
          disabled={!canConfirmRestore(state) || busy}
        >
          确认恢复
        </button>
      </div>
    </section>
  );
}
