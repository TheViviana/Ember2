/**
 * 备份面板的 effects 装配（从 AppShell 抽出的**纯装配**，便于 AppShell 控行数）。
 *
 * CR-20261119-22 §3 D1：destination 语义三分——
 * - `validateDestination` 收**已存在**的父目录；
 * - `exportBackup` / `inspectBackup` 收 `<父目录>/<backupName>` 子路径（export 须不存在、inspect 须存在）；
 * - `restoreBackup` 收一次 `backup_export` 的产物目录（含 manifest.json）。
 * 所有 reject 都经 `rethrowIpc` 还原成带 `code` 的 Error，面板据此分类文案。
 */
import { backupApi } from '../../data/app-api.ts';
import type { BackupPanelEffects } from '../../features/backup/index.ts';
import { recordEvent } from '../stores/event-store.ts';
import { rethrowIpc } from './ipc-rethrow.ts';

export interface BackupEffectsOptions {
  /** 系统文件夹选择器（app 层注入；取消返回 null）。 */
  readonly pickDirectory: () => Promise<string | null>;
}

export function createBackupEffects(options: BackupEffectsOptions): BackupPanelEffects {
  const wrap = <T,>(run: () => Promise<T>): Promise<T> =>
    run().catch((e: unknown) => {
      throw rethrowIpc(e);
    });
  const effects: BackupPanelEffects = {
    async pickDirectory() {
      return options.pickDirectory();
    },
    async validateDestination(parentDir) {
      return wrap(() => backupApi.destination(parentDir));
    },
    async exportBackup(destination) {
      const report = await wrap(() => backupApi.export(destination));
      recordEvent({
        title: '知识库备份完成',
        detail: `${report.files} 个文件 · ${report.path}`,
        category: 'vault',
        level: 'ok',
      });
      return report;
    },
    async inspectBackup(destination) {
      return wrap(() => backupApi.inspect(destination));
    },
    async restoreBackup(source) {
      const report = await wrap(() => backupApi.restore(source));
      recordEvent({
        title: '知识库已从备份恢复',
        detail: `覆盖 ${report.overwritten} 个、新增 ${report.added} 个文件 · 快照 ${report.snapshotPath}`,
        category: 'vault',
        level: 'ok',
      });
      return report;
    },
  };
  return Object.freeze(effects);
}
