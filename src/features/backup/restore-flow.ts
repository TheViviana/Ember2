/**
 * 从备份恢复的纯流程函数（零 React / 零 IPC / 零时钟副作用）。
 *
 * 语义（契约 `docs/contract.md` §III backup 的 `backup_restore`）：
 * - 恢复只**覆盖**备份里存在的文件，库内多出来的文件保留（不是整库替换）；
 * - Rust 侧在写任何文件之前会：预检 manifest 与逐文件 sha256 → 把当前库整份导到库外
 *   同级快照目录；任一步失败都不写库；
 * - 因此 UI 必须把「会发生什么、快照在哪」提前说清，并在成功后回显快照路径。
 */

import type { BackupInspectDto, BackupRestoreReportDto } from '../../types/ipc.ts';

/** 恢复面板的四个阶段：选目录 → 已识别备份 → 恢复中 → 完成/失败。 */
export type RestoreStatus = 'idle' | 'inspecting' | 'ready' | 'restoring' | 'done' | 'error';

export type RestorePhase = 'inspect' | 'restore';

export interface RestoreError {
  readonly code: string | undefined;
  readonly message: string;
  readonly phase: RestorePhase;
}

export interface RestoreState {
  readonly status: RestoreStatus;
  /** 用户选中的备份目录（可能是任意目录，靠 inspect 判定是否 Ember 备份）。 */
  readonly source: string | null;
  readonly inspect: BackupInspectDto | null;
  readonly report: BackupRestoreReportDto | null;
  readonly error: RestoreError | null;
}

export type RestoreAction =
  | { readonly type: 'PICK'; readonly dir: string | null }
  | { readonly type: 'PICK_ERR'; readonly code: string | undefined; readonly message: string }
  | { readonly type: 'INSPECT_OK'; readonly inspect: BackupInspectDto }
  | { readonly type: 'INSPECT_ERR'; readonly code: string | undefined; readonly message: string }
  | { readonly type: 'CONFIRM' }
  | { readonly type: 'RESTORE_OK'; readonly report: BackupRestoreReportDto }
  | { readonly type: 'RESTORE_ERR'; readonly code: string | undefined; readonly message: string }
  | { readonly type: 'RESET' };

export const INITIAL_RESTORE_STATE: RestoreState = Object.freeze({
  status: 'idle',
  source: null,
  inspect: null,
  report: null,
  error: null,
});

/** 在途阶段：UI 据此禁用所有按钮，避免二次触发。 */
export function isRestoreBusy(status: RestoreStatus): boolean {
  return status === 'inspecting' || status === 'restoring';
}

/** 恢复按钮的可用性：只有「已识别备份」才允许确认；在途与完成态都禁用。 */
export function canConfirmRestore(state: RestoreState): boolean {
  return state.status === 'ready' && state.inspect !== null && state.source !== null;
}

export function restoreReducer(state: RestoreState, action: RestoreAction): RestoreState {
  if (isRestoreBusy(state.status)) {
    // 在途只接受本阶段的 resolver：避免用户中途换目录导致结果错配。
    if (state.status === 'inspecting') {
      if (action.type === 'INSPECT_OK') {
        return Object.freeze({
          ...state,
          status: 'ready',
          inspect: action.inspect,
          error: null,
        });
      }
      if (action.type === 'INSPECT_ERR') {
        return Object.freeze({
          ...state,
          status: 'error',
          inspect: null,
          error: Object.freeze({ code: action.code, message: action.message, phase: 'inspect' }),
        });
      }
    }
    if (state.status === 'restoring') {
      if (action.type === 'RESTORE_OK') {
        return Object.freeze({
          ...state,
          status: 'done',
          report: action.report,
          error: null,
        });
      }
      if (action.type === 'RESTORE_ERR') {
        return Object.freeze({
          ...state,
          status: 'error',
          error: Object.freeze({ code: action.code, message: action.message, phase: 'restore' }),
        });
      }
    }
    return state;
  }

  switch (action.type) {
    case 'PICK':
      if (action.dir === null) return state; // 用户取消：不进 error、保留上次结果
      return Object.freeze({
        status: 'inspecting',
        source: action.dir,
        inspect: null,
        report: null,
        error: null,
      });
    case 'PICK_ERR':
      return Object.freeze({
        ...state,
        status: 'error',
        error: Object.freeze({ code: action.code, message: action.message, phase: 'inspect' }),
      });
    case 'CONFIRM':
      if (!canConfirmRestore(state)) return state;
      return Object.freeze({ ...state, status: 'restoring', report: null, error: null });
    case 'RESET':
      return INITIAL_RESTORE_STATE;
    default:
      return state; // 非在途态的 resolver 动作：防御性忽略
  }
}

/** 恢复结果的文案：先说清「改了什么」，再说「原始现场在哪」。 */
export function describeRestoreReport(report: BackupRestoreReportDto): string {
  return `已恢复 ${report.files} 个文件（覆盖 ${report.overwritten}、新增 ${report.added}），恢复前快照：${report.snapshotPath}`;
}
