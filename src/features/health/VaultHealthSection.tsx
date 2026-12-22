/**
 * 设置页「健康」上半块：库体检三件套（孤立媒体 / 缺失附件 / 索引一致性）。
 *
 * 纯 features 组件：I/O 由 props 注入（`HealthScanEffects`），不碰 src/data / src/app / zustand。
 * 体检是只读的，所以这里的按钮只有一个「开始检查」：不改文件，就不需要二次确认。
 */
import { useCallback, useMemo, useState } from 'react';
import type {
  HealthFileDto,
  IndexIssueDto,
  MissingAttachmentDto,
  VaultHealthReportDto,
} from '../../types/ipc-health.ts';
import {
  HEALTH_GROUPS,
  formatTrashBytes,
  summarizeVaultHealth,
} from './health-flow.ts';
import styles from './health.module.css';
import shared from '../settings/settings-shared.module.css';
import sharedStyles from './health-shared.module.css';

export interface HealthScanEffects {
  /** 跑一次全库体检（Rust `vault_health_scan`，只读）。 */
  scan(): Promise<VaultHealthReportDto>;
}

/** 三组的条目类型互不相同，遍历时用并集收窄。 */
type HealthGroupItem = HealthFileDto | MissingAttachmentDto | IndexIssueDto;

export interface VaultHealthSectionProps {
  readonly effects: HealthScanEffects;
  readonly onScanned?: (report: VaultHealthReportDto) => void;
}

export function VaultHealthSection({ effects, onScanned }: VaultHealthSectionProps) {
  const [report, setReport] = useState<VaultHealthReportDto | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (): Promise<void> => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const next = await effects.scan();
      setReport(next);
      onScanned?.(next);
    } catch (e) {
      // 异步零吞错：失败必须落到可见文案上。
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [busy, effects, onScanned]);

  const summary = useMemo(() => (report === null ? null : summarizeVaultHealth(report)), [report]);

  return (
    <section className={shared.card} aria-busy={busy} data-vault-health="true">
      <h2 className={shared.groupLabel}>库体检</h2>
      <p className={sharedStyles.hint}>
        只读检查，不改任何文件。检查范围：孤立媒体、缺失附件、索引一致性。
      </p>
      <div className={sharedStyles.toolbar}>
        <button
          type="button"
          className={sharedStyles.primary}
          onClick={() => { void run(); }}
          disabled={busy}
        >
          {busy ? '正在检查…' : '开始检查'}
        </button>
        {report !== null && summary !== null ? (
          <span className={sharedStyles.hint}>
            扫描 {report.docs} 份文档、{report.media} 个媒体：
            {summary.total === 0 ? '没有发现问题' : `发现 ${summary.total} 个问题`}
          </span>
        ) : null}
      </div>

      {error !== null ? <p className={styles.error}>{error}</p> : null}

      {report !== null ? (
        <div className={styles.groups}>
          {HEALTH_GROUPS.map((group) => {
            const items = report[group.key];
            return (
              <div key={group.key} className={styles.group} data-health-group={group.key}>
                <p className={styles.groupTitle}>
                  {group.title}（{items.length}）
                </p>
                {items.length === 0 ? (
                  <p className={styles.groupHint}>没有发现问题。{group.hint}</p>
                ) : (
                  <>
                    <p className={styles.groupHint}>{group.hint}</p>
                    <ul className={styles.issueList}>
                      {items.map((item) => (
                        <li key={`${group.key}-${itemLine(item)}`} className={styles.listItem}>
                          <code className={styles.path}>{itemLine(item)}</code>
                        </li>
                      ))}
                    </ul>
                  </>
                )}
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

/** 三类条目形状不同：统一在这里转成一行可读文本（列表 key 也用它）。 */
function itemLine(item: HealthGroupItem): string {
  if ('docPath' in item) return `${item.docPath} → ${item.target}`;
  if ('kind' in item) return `${item.path}（${item.kind}）：${item.detail}`;
  return `${item.path} · ${formatTrashBytes(item.bytes)}`;
}
