# Tasks

- [x] Task 1: Rust 检索基础模块与 Markdown 切片
  - [x] 新建 `src-tauri/src/recall/`，在 `vault/mod.rs` 或 `lib.rs` 注册模块（与现有模块风格一致）
  - [x] `chunk.rs`：解析 frontmatter、一级标题与 `#` 层级；按标题分段，单段超 480 字按段落再切，仍超则硬切（60 字重叠）；短于 40 字的段并入相邻段
  - [x] 切片记录 `{id, docPath, title, heading, text, startLine, endLine}`；`id` 由 `docPath + startLine + text` 的 sha256 前缀生成
  - [x] 单测：多级标题、超长段落、空文档、frontmatter title 优先级

- [x] Task 2: Embedding 抽象与两种引擎
  - [x] `embed.rs`：`Embedder` trait（`id()`、`dim()`、`embed(&[String])`、`embed_query(&str)`）
  - [x] `LexicalEmbedder`：确定性哈希 unigram + 中文 bigram，L2 归一化，默认 256 维
  - [x] `CandleEmbedder`：`Cargo.toml` 引入 `candle-core`/`candle-nn`/`candle-transformers`/`safetensors`；加载 `model.safetensors` + `config.json`，自实现 WordPiece（小写、去重音、CJK 逐字切、`##` 续词、[CLS]/[SEP]、截断 512），CLS 池化 + L2 归一化；查询侧加 BGE 检索指令
  - [x] 模型目录解析顺序：`EMBER_RECALL_MODEL_DIR` → Tauri 资源目录 `recall/` → 编译期 `CARGO_MANIFEST_DIR/resources/recall` → 应用支持目录 `models/recall`
  - [x] 模型缺失时 `available()` 为 false，不 panic、不下载
  - [x] 单测只覆盖 `LexicalEmbedder`（确定性、维度、归一化）；Candle 路径用「文件缺失即降级」测试 + `--ignored` 真实模型冒烟

- [x] Task 3: 索引存储与增量构建
  - [x] `store.rs`：`manifest.json` / `chunks.jsonl` / `vectors.bin` 读写；向量小端 f32；使用 `vault::atomic::write_atomic` 落盘；`schemaVersion` 不符或维度不符返回损坏/需重建
  - [x] `pipeline.rs`：调用 `vault::scan::scan` 取得 `{path, bytes, sha256, modifiedMs}`；按 sha 复用旧切片与向量，删除项移除，变更项重嵌入
  - [x] 索引目录 `app_support_dir()/recall/<vault_id>/`；vault_id 取自当前 `Session.identity`
  - [x] 单测：首次构建、增量只嵌入变更项、删除文档、取消时旧索引不变、索引目录不在库内

- [x] Task 4: 后台任务状态与 IPC 命令
  - [x] `state.rs`：`RecallState` 持有构建任务（vault_id、取消标志、进度、最近错误）；同库只允许一个任务
  - [x] `commands.rs`：`recall_status` / `recall_build` / `recall_cancel` / `recall_search` / `recall_engine`，DTO 用 camelCase
  - [x] `ipc/error.rs` 增加 `E_RECALL_NOT_INDEXED`、`E_RECALL_CORRUPT`（含 `code()` 映射与单测）
  - [x] `lib.rs` 注册命令并在 `setup` 中 `manage(RecallState)`
  - [x] 构建用 `std::thread::spawn`，不阻塞 IPC；取消后安全退出且不写半成品
  - [x] 检索：加载当前库索引 → 嵌入 query → 余弦相似度 → top `limit`（默认 12）→ snippet 截 160 字并归一空白

- [x] Task 5: 画布 schema 扩展
  - [x] `packages/canvas-format/src/node-types.ts` 增加 `recall`
  - [x] `types.ts` 增加 `CanvasRecallNode`、`CanvasRecallEvidence`、`CanvasNodeInput` 字段、`CanvasCommand` 的 `updateNode.changes` 字段
  - [x] `document.ts`：`query` 字符串、`evidence` 数组形状/上限 50/score 有限数/selected 布尔；仅 `recall` 可携带，其余类型携带即 `E_SCHEMA_FIELD`
  - [x] `mutate.ts`：允许 `query`、`evidence` 更新（null 删除），并补命令错误文案
  - [x] 单测：合法往返、跨类型携带报错、超长 evidence 报错、updateNode 增删字段

- [x] Task 6: 注册表与新建入口
  - [x] `node-size-spec.ts`：`recall: {width: 420, height: 340}`，加入 `FixedSizeNodeKind`
  - [x] `node-registry.ts`：`recall` 一条 spec（王图标卡片、`runKind:'recall'`、`menu:{group:'ai',label:'全局检索',action:'addRecall'}`、`cardTag:'recall'`、`classNames:'recall'`）
  - [x] `canvas-interactions.ts`：`createAddRecallNodeCommand`、`createUpdateRecallQueryCommand`、`createUpdateRecallEvidenceCommand`
  - [x] `CanvasView.tsx`：`addRecall` 分支；`CanvasMenus.tsx` 自动出现菜单项（经 `menu.action`）
  - [x] `node-class-names.ts` 增加 `recall` 类名分组

- [x] Task 7: 检索节点卡片 UI
  - [x] 新增 `king-glyph.ts`（DOM 版王棋子线稿，复用 `piece-icons.tsx` 的路径与 24 坐标系）
  - [x] 新增 `recall-node-card.ts`：问题输入（`data-node-control`）、检索按钮、索引状态点、证据行（勾选/标题/路径/片段/相似度）、底部计数与索引操作
  - [x] 八类状态渲染：未建 / 构建中（x/y + 取消）/ 就绪 / 过期（落后 N 篇）/ 检索中（一次性扫描 class）/ 无结果 / 失败 / 只读
  - [x] `node-layer.ts` 增加 `renderRecallCard` 与 `recallParts` 缓存，按 `readRecallRuntime(id)` 更新
  - [x] `canvas.module.css` 增加 `recallCard` 系列样式：火橙仅用于主操作与状态强调，证据行选中态用描边而非大色块；扫描动画遵守 `prefers-reduced-motion`
  - [x] 新增 `src/core/recall/selection.ts`：默认取前 5、上限 10、计数摘要
  - [x] 单测：默认 5 条、上限 10 条阻止、少于 5 条全选

- [x] Task 8: 前端数据接线
  - [x] `src/types/ipc.ts` 增加 6 个 `Recall*Dto` 与错误码
  - [x] `src/data/app-api.ts` 增加 `recallApi`（status/build/cancel/search/engine）
  - [x] 新增 `use-canvas-recall.ts`：状态轮询（构建中 800ms）、检索、写回节点、瞬态结果（只读时仅内存）、只读提示
  - [x] `node-run-dispatch.ts` 支持 `runKind:'recall'` 与 `handlers.recall`；`node-type-coverage.test.ts` 同步并补 `recall` 的 12 触点
  - [x] 错误处理：`E_RECALL_NOT_INDEXED` → 显示建立索引引导；`E_RECALL_CORRUPT` → 显示重建

- [x] Task 9: 模型资源与打包
  - [x] 新增 `scripts/recall/fetch-model.mjs`：下载 `model.safetensors` / `vocab.txt` / `config.json` 到 `src-tauri/resources/recall/`，校验体积与配置并支持已存在跳过
  - [x] `.gitignore` 排除 `src-tauri/resources/recall/*`，保留目录占位
  - [x] `tauri.conf.json` 的 `bundle.resources` 增加 `resources/recall`
  - [x] 本地执行脚本后 `pnpm tauri build`，确认 `.app` 内含模型资源，检索显示「内置 BGE 中文」

- [x] Task 10: 全量验证与打包交付
  - [x] `pnpm typecheck`、`pnpm lint`、`pnpm gate`、`pnpm test`、`pnpm build` 通过
  - [x] `cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings && cargo test` 通过
  - [x] 临时库端到端：真实 BGE 模型建索引并检索命中 `backup.md`（0.636）；真实 62 篇库实测首建约 4 分钟，增量按 sha 只重嵌入变更文档
  - [x] 打包并在运行中的应用里通过命令面板实际新建检索节点，确认卡片与未建索引空态；报告 `.app` 与 `.dmg` 路径与交互说明

# Task Dependencies

- Task 2 依赖 Task 1（切片类型）
- Task 3 依赖 Task 1、Task 2
- Task 4 依赖 Task 3
- Task 6 依赖 Task 5
- Task 7 依赖 Task 6
- Task 8 依赖 Task 4、Task 5、Task 7
- Task 9 依赖 Task 2、Task 3
- Task 10 依赖全部任务

# 明确不做（本 Spec 范围外）

- 不接下游 AI 节点、不实现「送入 AI」
- 不做图谱一跳扩展（D4）
- 不做证据行「在画布中定位 / 添加到画布」
- 不做多轮对话、检索历史、看板、媒体/附件全文索引、跨库联合检索
- 不做 watch 事件自动重建索引（仅手动建立/更新）