/**
 * 健康与回收站面板的 effects 装配（从 AppShell 抽出的纯装配，便于 AppShell 控行数）。
 *
 * 2026-12-23 事件中心：体检完成后写一条知识库事件——发现问题记「中」，
 * 全绿记「完成」，用户在事件面板里能回看上次体检结果。
 */
import { healthApi, trashApi } from '../../data/app-api.ts';
import type { HealthPanelEffects } from '../../features/health/public.ts';
import { recordEvent } from '../stores/event-store.ts';

export function createHealthEffects(): HealthPanelEffects {
  return Object.freeze<HealthPanelEffects>({
    list: async () => (await trashApi.list()).entries,
    cleanup: (ids) => trashApi.cleanup(ids),
    scan: async () => {
      const report = await healthApi.scan();
      const issues =
        report.orphanMedia.length + report.missingAttachments.length + report.indexIssues.length;
      recordEvent({
        title: issues === 0 ? '知识库体检通过' : '知识库体检发现问题',
        detail:
          issues === 0
            ? `文档 ${report.docs} 篇 · 媒体 ${report.media} 个 · 三类检查全绿`
            : `文档 ${report.docs} 篇 · 孤立媒体 ${report.orphanMedia.length} · 缺失附件 ${report.missingAttachments.length} · 索引问题 ${report.indexIssues.length}`,
        category: 'vault',
        level: issues === 0 ? 'ok' : 'medium',
      });
      return report;
    },
  });
}
