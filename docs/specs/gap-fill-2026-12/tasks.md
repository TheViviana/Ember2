# 原型差距补齐 · 任务清单

## ① 强调色

- [x] `features/settings/appearance.ts`：档位白名单、读写、应用
- [x] 外观页色卡（radiogroup，5 档）
- [x] `tokens.css` 五档采样色（纯 `:root`）
- [x] 单测：非法回落 / 应用写入

## ② 备份恢复

- [x] `vault/restore.rs`：预检 → 库外快照 → 持写闸恢复并复验
- [x] IPC `backup_restore` + DTO + 注册 + 契约 §III
- [x] 备份页两步确认（选目录 → 确认恢复 → 报告与快照路径）
- [x] 单测：`restore-flow`

## ③ 库体检

- [x] `vault/health.rs`：孤立媒体 / 缺失附件 / 索引一致性
- [x] IPC `vault_health_scan` + DTO + 注册
- [x] 健康页三组结果
- [x] 单测：汇总与分组文案

## ④ 事件中心

- [x] `app/events/event-log.ts`：解析、追加、已读、筛选、分组、计数
- [x] `app/stores/event-store.ts`：`ember.events.v1` 持久化（上限 50）
- [x] 顶栏事件按钮 + 未读角标
- [x] 右栏独立事件小卡（筛选 / 分组 / 已读 / 清空）
- [x] 事件来源接线：提示通道、备份导出、备份恢复、库体检
- [x] 单测：`tests/app/events/event-log.test.ts`
- [x] 删除 `EdgePanel` / `edge-panel-state` / `.edge*` / 契约测试

## ⑤ 效率工具

- [x] 番茄钟长休与长休间隔（含旧偏好补齐与越界回落）
- [x] 白噪音四场景（播放中重建音源）+ 场景持久化
- [x] 今日回顾（本地日期归档，跨天归零）
- [x] `tools.module.css` 场景行与回顾网格样式

## 收尾

- [x] `pnpm check`（typecheck / lint / 12 门禁 / build / verify:spatial / 2211 单测 / audit:deps / cargo fmt·check·clippy·test·audit 全绿）
- [x] `pnpm test:e2e`（canvas-drag / editor-save-conflict / pdf-reader，3 passed）
- [x] 真机 `pnpm tauri dev` 检验（`screencapture` 截窗口：新壳、顶栏铃铛与事件小卡实机确认）
- [x] 组件级视觉复验（深/浅两主题：事件卡、效率工具、库体检、从备份恢复）
- [x] 视觉缺陷修复：`.panel` 死选择器改 `.body`（主按钮恢复强调色）、时长表单四等列 + 按钮独占一行、体检结果列表脱离回收站 `.list` 的 `min-height`、恢复区加分隔线
