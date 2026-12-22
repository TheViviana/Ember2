import { formatUnknownError } from '../../core/errors.ts';
import type { VaultHealthReportDto } from '../../types/ipc-health.ts';

/** 三类问题的中文名与排查建议，UI 与测试共用同一份措辞。 */
export const HEALTH_GROUPS = Object.freeze([
  {
    key: 'orphanMedia',
    title: '孤立媒体',
    hint: '没有任何文档、画布或阅读记录引用，可以手动清理以回收空间。',
  },
  {
    key: 'missingAttachments',
    title: '缺失附件',
    hint: '文档里写着引用，但文件不在库里；通常是导入或手动删文件造成的断链。',
  },
  {
    key: 'indexIssues',
    title: '索引一致性',
    hint: '磁盘与文档扫描口径对不上，或画布引用的文件已不存在。',
  },
] as const);

export interface HealthSummary {
  readonly total: number;
  readonly orphanMedia: number;
  readonly missingAttachments: number;
  readonly indexIssues: number;
}

export function summarizeVaultHealth(report: VaultHealthReportDto): HealthSummary {
  const orphanMedia = report.orphanMedia.length;
  const missingAttachments = report.missingAttachments.length;
  const indexIssues = report.indexIssues.length;
  return {
    total: orphanMedia + missingAttachments + indexIssues,
    orphanMedia,
    missingAttachments,
    indexIssues,
  };
}


export interface WorkbenchTrashEntry {
  readonly id: string;
  readonly path: string | null;
  readonly bytes: number;
  readonly deletedAt: string | null;
}

export interface WorkbenchTrashCleanupError {
  readonly id: string;
  readonly code: string;
  readonly message: string;
}

export interface WorkbenchTrashCleanupResult {
  readonly removedIds: readonly string[];
  readonly errors: readonly WorkbenchTrashCleanupError[];
}

export interface HealthPanelEffects {
  list(): Promise<readonly WorkbenchTrashEntry[]>;
  cleanup(ids: readonly string[]): Promise<WorkbenchTrashCleanupResult>;
  /** 全库体检（只读）：孤立媒体 / 缺失附件 / 索引一致性。 */
  scan(): Promise<VaultHealthReportDto>;
}

export interface TrashSummary {
  readonly count: number;
  readonly totalBytes: number;
}

export type HealthFlowResult<T> =
  | { readonly status: 'ok'; readonly value: T }
  | { readonly status: 'cancelled'; readonly value: T }
  | { readonly status: 'error'; readonly error: string; readonly value: T };

export interface TrashCleanupOutcome {
  readonly entries: readonly WorkbenchTrashEntry[];
  readonly cleanup: WorkbenchTrashCleanupResult | null;
}

export function summarizeTrash(entries: readonly WorkbenchTrashEntry[]): TrashSummary {
  return {
    count: entries.length,
    totalBytes: entries.reduce((total, entry) => total + entry.bytes, 0),
  };
}

export function formatTrashBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'] as const;
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return unit === 0 ? `${Math.round(value)} B` : `${value.toFixed(1)} ${units[unit]}`;
}

export async function loadWorkbenchTrash(
  effects: HealthPanelEffects,
): Promise<HealthFlowResult<readonly WorkbenchTrashEntry[]>> {
  try {
    return { status: 'ok', value: await effects.list() };
  } catch (error: unknown) {
    return {
      status: 'error',
      error: `读取 Workbench 回收站失败：${formatUnknownError(error, String(error))}`,
      value: [],
    };
  }
}

function applyCleanup(
  current: readonly WorkbenchTrashEntry[],
  refreshed: readonly WorkbenchTrashEntry[],
  result: WorkbenchTrashCleanupResult,
): readonly WorkbenchTrashEntry[] {
  const failedIds = new Set(result.errors.map((error) => error.id));
  const removedIds = new Set(result.removedIds.filter((id) => !failedIds.has(id)));
  const entries = refreshed.filter((entry) => !removedIds.has(entry.id));
  const present = new Set(entries.map((entry) => entry.id));
  for (const entry of current) {
    if (failedIds.has(entry.id) && !present.has(entry.id)) {
      entries.push(entry);
      present.add(entry.id);
    }
  }
  return entries;
}

export async function cleanupWorkbenchTrash(
  current: readonly WorkbenchTrashEntry[],
  selectedIds: readonly string[],
  effects: HealthPanelEffects,
  confirm: (summary: TrashSummary) => boolean,
): Promise<HealthFlowResult<TrashCleanupOutcome>> {
  const selected = new Set(selectedIds);
  const entries = current.filter((entry) => selected.has(entry.id));
  if (entries.length === 0) {
    return { status: 'cancelled', value: { entries: current, cleanup: null } };
  }
  if (!confirm(summarizeTrash(entries))) {
    return { status: 'cancelled', value: { entries: current, cleanup: null } };
  }

  let cleanup: WorkbenchTrashCleanupResult;
  try {
    cleanup = await effects.cleanup(entries.map((entry) => entry.id));
  } catch (error: unknown) {
    return {
      status: 'error',
      error: `整理 Workbench 回收站失败：${formatUnknownError(error, String(error))}`,
      value: { entries: current, cleanup: null },
    };
  }

  try {
    const refreshed = await effects.list();
    return {
      status: 'ok',
      value: { entries: applyCleanup(current, refreshed, cleanup), cleanup },
    };
  } catch (error: unknown) {
    return {
      status: 'error',
      error: `整理已返回，但刷新 Workbench 回收站失败：${formatUnknownError(error, String(error))}`,
      value: { entries: applyCleanup(current, current, cleanup), cleanup },
    };
  }
}
