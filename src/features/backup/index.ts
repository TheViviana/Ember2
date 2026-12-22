/**
 * CR-20261119-22：features/backup 对外出口。AppShell 仅从此处消费，
 * backup 内部模块不得被 app 层深引（传输边界见 CR §3 D1）。
 */
export { BackupSettingsBody } from './BackupPanel.tsx';
export type { BackupPanelEffects, BackupSettingsBodyProps } from './BackupPanel.tsx';
export { RestoreSection } from './RestoreSection.tsx';
export type { RestoreEffects, RestoreSectionProps } from './RestoreSection.tsx';
export {
  INITIAL_RESTORE_STATE,
  canConfirmRestore,
  describeRestoreReport,
  isRestoreBusy,
  restoreReducer,
} from './restore-flow.ts';
export type {
  RestoreAction,
  RestoreError,
  RestorePhase,
  RestoreState,
  RestoreStatus,
} from './restore-flow.ts';
