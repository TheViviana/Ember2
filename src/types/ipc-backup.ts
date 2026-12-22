/**
 * §III backup 的 IPC 载荷（从 `types/ipc.ts` 拆出，控制单文件行数；`types/ipc.ts` 统一再导出）。
 *
 * 命名与契约见 `docs/contract.md` §III backup：请求/响应字段 camelCase，
 * 备份目录路径为宿主绝对路径（不受库内相对路径规则约束）。
 */


export interface BackupDestinationDto {
  path: string;
}

export interface BackupReportDto {
  path: string;
  files: number;
  bytes: number;
  /** ISO 8601 时间串（manifest.json 原样）。 */
  createdAt: string;
}

export interface BackupInspectDto {
  path: string;
  version: number;
  createdAt: string;
  sourceRoot: string;
  files: number;
  bytes: number;
}

export interface BackupDestinationRequest {
  destination: string;
}

export interface BackupExportRequest {
  /** 最终备份目录，必须不存在（已存在返回 E_INVALID_ARG）。 */
  destination: string;
}

export interface BackupInspectRequest {
  destination: string;
}

/** `backup_restore` 的结果：`snapshotPath` 是恢复前的现场，`files = added + overwritten`。 */
export interface BackupRestoreReportDto {
  path: string;
  snapshotPath: string;
  backupCreatedAt: string;
  files: number;
  added: number;
  overwritten: number;
  bytes: number;
  createdAt: string;
}
