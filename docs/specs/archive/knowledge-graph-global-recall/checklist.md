# Checklist

## 索引与引擎

- [x] 索引目录为 `app_support_dir()/recall/<vault_id>/`，库根下不存在任何索引文件
- [x] `manifest.json` 记录 `engine/dim/builtAtMs` 与每篇文档的 `sha256/bytes/modifiedMs/chunkCount/title`
- [x] `chunks.jsonl` 与 `vectors.bin` 行序一致，向量为小端 f32
- [x] 未变更文档复用旧向量；变更/新增文档重新嵌入；删除文档被移除
- [x] 取消或失败时保留上一版索引，不产生半成品文件
- [x] 同一库同时只运行一个构建任务
- [x] 索引状态能区分 `missing/building/ready/stale/error`，并可报告进度
- [x] 引擎为 `bge-zh`（512 维）或 `lexical`（256 维）；维度/引擎不一致时要求重建
- [x] 模型缺失时使用词法引擎，UI 明示降级，检索不中断
- [x] 检索未建索引返回 `E_RECALL_NOT_INDEXED`；索引损坏返回 `E_RECALL_CORRUPT`

## 画布 schema

- [x] `CANVAS_NODE_TYPES` 含 `recall`，`CanvasNodeType` 同步
- [x] `CanvasRecallNode` 支持 `query` 与 `evidence`（每项含 chunkId/docPath/title/heading/snippet/score/selected）
- [x] 仅 `recall` 可携带 `query`/`evidence`，跨类型携带报 `E_SCHEMA_FIELD`
- [x] `updateNode.changes` 支持 `query`、`evidence`，null 删除字段
- [x] evidence 数组超过 50 条或 score 非有限数时报 schema 错误

## 节点与卡片

- [x] 空白处右键与命令面板可见「全局检索」，新建后落在光标处并聚焦问题输入
- [x] 节点尺寸固定 420×340，不可缩放；`out` 端口为证据包输出
- [x] 卡片含 `EMBER / RECALL`、王图标、索引状态点、问题输入、证据列表、底部计数
- [x] 八类状态均有明确呈现：未建 / 构建中 / 就绪 / 过期 / 检索中 / 无结果 / 失败 / 只读
- [x] 构建中显示已处理/总数并可取消；检索中只播一次扫描动效，不显示假进度
- [x] 空问题禁用检索；`⌘↩` 可触发检索
- [x] 检索成功后默认勾选前 5 条（不足 5 条则全选）
- [x] 已选 10 条时勾选第 11 条被阻止并提示取消勾选，不发生静默截断
- [x] 检索结果与勾选写回节点，重启后完整恢复
- [x] 库只读时检索可用、结果可见，但不写入画布且有只读提示
- [x] `prefers-reduced-motion` 下扫描动效关闭

## 注册表与跨端

- [x] `NODE_TYPE_SPEC`、`NODE_BOX_SIZE`、`node-class-names`、`CanvasMenus`、`dispatchNodeRun` 均覆盖 `recall`
- [x] `node-type-coverage.test.ts` 为 `recall` 声明 12 个触点并通过
- [x] Rust 无新增 POSIX-only 调用；`cargo test` 在 macOS 与 Windows 语义下均可编译通过
- [x] 测试不下载模型、不访问网络、不读写真实用户库

## 资源与打包

- [x] `scripts/recall/fetch-model.mjs` 可下载并校验 `model.safetensors`/`vocab.txt`/`config.json`
- [x] 模型文件被 `.gitignore` 排除，仓库不含大文件
- [x] `tauri.conf.json` 打包 `resources/recall`；缺少模型时打包与运行仍成功
- [x] 带模型打包后，检索节点显示「内置 BGE 中文」并返回语义结果

## 质量门禁

- [x] `pnpm typecheck` 通过
- [x] `pnpm lint` 通过
- [x] `pnpm gate` 通过
- [x] `pnpm test` 通过
- [x] `cargo fmt --check`、`cargo clippy --all-targets -- -D warnings`、`cargo test` 通过
- [x] `pnpm tauri build` 产出可启动的 `.app` 与 `.dmg`
- [x] 临时库实机流程通过：建索引 → 检索 → 勾选 → 重启恢复

## 验证方式说明

- 索引/检索/增量/取消/错误码：Rust 单元与集成测试（395 + 22）。
- 真实模型：`recall_model_smoke` 的 `--ignored` 冒烟，BGE 中文相关句 0.640 vs 无关句 0.213；临时库端到端 top 命中 `backup.md`（0.636）。
- 画布与卡片：`pnpm test` 2115 项通过；打包应用内通过命令面板实际新建了检索节点，确认王图标、`EMBER / RECALL`、问题输入、未建索引空态与只读拦截。
- 打包：`.app` 114.46 MiB / `.dmg` 64.92 MiB，模型位于 `Contents/Resources/resources/recall/`，运行时同时兼容两种资源路径。
- Windows CI 未在本轮触发（功能改动未提交/未推送）；新增 Rust 代码为纯标准库 + 纯 Rust 依赖，无平台分支，待下次推送由 CI 复核。