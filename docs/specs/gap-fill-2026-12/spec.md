# 原型差距补齐（2026-12-23）

依据朋友原型的差距审查结论，按 ①→⑤ 的顺序补齐七项缺口。界面契约见
[ui-spec](../../ui-spec.md)，IPC 契约见 [contract](../../contract.md) §III。

## 目标

1. **强调色切换**：外观页五档色卡（火焰橙 / 琥珀蓝 / 瓷青 / 苔绿 / 梅粉），即选即生效并跨重启保留，默认火焰橙。
2. **备份恢复**：备份页可从一次导出产物恢复库内容，恢复前自动快照，只覆盖备份中存在的文件。
3. **库体检三件套**：孤立媒体、缺失附件、索引一致性，只读扫描并按三类分组展示。
4. **事件中心**：宿主事件日志（最近 50 条）+ 顶栏事件按钮 + 右栏独立事件小卡。
5. **效率工具补全**：番茄钟长休与长休间隔、白噪音四场景、今日回顾。

## 非目标

- 不做常驻 rail（用户裁定）。
- 不做插件事件总线：事件来源限定在宿主自身动作（提示通道、备份、体检）。
- 不改画布/知识库磁盘格式，事件只存本机 `localStorage`。

## 验收标准

- **①** `ember.accent` 写入后 `document.documentElement.dataset.accent` 同步；非法值回落 `orange`；重启后保持上次选择。
- **②** 备份目录缺 `manifest.json`、版本不符、条目越界、哈希不符均在写入前以 `E_INVALID_ARG` 失败；恢复成功后库外出现 `<库名>-restore-snapshot-<时间戳>`；`added` / `overwritten` 与磁盘结果一致。
- **③** 三类问题各自独立返回，前端不二次过滤；`.MD` 大写扩展名不产生假问题。
- **④** 事件按「全部/未读/已读 × 来源」筛选，按今天/昨天/日期分组；未读数与顶栏角标一致；点击条目置为已读；超过 50 条丢最旧；重载后事件仍在。
- **⑤** 长休时长与轮次可配且越界回落默认；白噪音四场景切换在播放中生效，非法场景回落雨声；今日回顾按本地日期归档，跨天归零。

## 已裁定事项

- 默认强调色为火焰橙（`data-accent="orange"`）。
- 右栏事件卡做成**独立小卡**（浮在主卡片右侧，不挤压画布），不做常驻右栏。
- 旧 `EdgePanel` 组件、`edge-panel-state` 控制器与全部 `.edge*` 样式删除，契约测试同步删除。

## 验证

- 自动化：`pnpm check`（typecheck / lint / 12 项门禁 / build / verify:spatial / node --test / audit / cargo 全套）、`pnpm test:e2e`。
- 新增单测：`tests/features/settings/appearance.test.ts`、`tests/features/backup/restore-flow.test.ts`、`tests/features/health/health-flow.test.ts`、`tests/features/tools/tool-preferences.test.ts`、`tests/app/events/event-log.test.ts`。
- Rust：`vault::restore` 12 例、`vault::health` 5 例、IPC 快照 29 例。
