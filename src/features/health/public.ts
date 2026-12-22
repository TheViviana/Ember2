/**
 * health 公共出口（2026-12-23）：app 层只从这里取健康域的类型与面板。
 *
 * 拆分理由：设置壳把体检 effects 装配在 `src/app/shell/health-effects.ts`，
 * 该文件不应成为新的 `health-flow` 深引存量（gate:app-features-deps 只减不增）。
 */
export { HealthSettingsBody } from './HealthPanel.tsx';
export type { HealthPanelEffects, WorkbenchTrashEntry } from './HealthPanel.tsx';
