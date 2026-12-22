# 全局检索节点（王）与本地向量索引 Spec

## Why

作者的问题答案散在库里几百上千篇文档中，当前只能在画布外搜索、复制、粘贴，且 AI 的输入不可见、不可回溯。本期先落地「能问、能搜、能列出证据包」的最小闭环：画布上新增一个全局检索节点（王），底层在 Rust 侧建立本地向量索引，检索结果以画布节点（证据包）形式呈现，供后续接入下游 AI 节点消费。

本 Spec 只覆盖检索节点与索引，不接真实 AI 节点。

## What Changes

- 新增画布节点类型 `recall`（第 11 种）：王图标、问题输入、索引状态、证据包列表与勾选。
- Rust 新增 `recall` 模块：Markdown 解析与切片、增量索引、向量落盘、语义检索 IPC。
- 内置本地 Embedding 引擎（candle + all-MiniLM-L6-v2），模型缺失时降级为确定性词法向量并在 UI 明示，不静默假装语义。
- 索引落在应用支持目录、按库 id 隔离（D2），绝不写入库目录或 iCloud 同步目录。
- 证据包默认全选前 5 条（D3）；最多选 10 条，超出时阻止并提示取消勾选（D5）；v1 仅语义召回，不做图谱一跳（D4）。
- **BREAKING**（对节点 schema）：`CanvasNodeType` 增加 `recall`，节点投影/校验/注册表/菜单必须同步穷尽。

## Impact

- 受影响能力：画布节点类型、画布持久化 schema、检索与索引 IPC、应用启动装配。
- 受影响代码：
  - Rust：`src-tauri/src/recall/{mod,chunk,embed,store,pipeline,state,commands}.rs`、`src-tauri/src/lib.rs`、`src-tauri/src/ipc/error.rs`、`src-tauri/Cargo.toml`、`src-tauri/tauri.conf.json`
  - 共享包：`packages/canvas-format/src/{node-types,types,document,mutate,index}.ts`
  - 画布前端：`src/app/canvas/{node-size-spec,node-registry,node-layer,node-class-names,node-run-dispatch,canvas-interactions,CanvasView,CanvasMenus,canvas.module.css}`、新增 `recall-node-card.ts`、`recall-node-run.ts`、`king-glyph.ts`、`use-canvas-recall.ts`
  - 纯逻辑：新增 `src/core/recall/selection.ts`
  - 数据层：`src/types/ipc.ts`、`src/data/app-api.ts`
  - 测试：`tests/app/canvas/node-type-coverage.test.ts`、`tests/packages/canvas-format/*`、`tests/app/canvas/recall-*`
  - 资源：`scripts/recall/fetch-model.mjs`、`src-tauri/resources/recall/`（模型文件不入库）

## ADDED Requirements

### Requirement: 本地增量向量索引

系统 SHALL 在 Rust 侧扫描当前库全部 Markdown（复用 `vault::scan` 的可见性规则：跳过隐藏项、符号链接、媒体目录），按标题层级切片并生成向量，索引持久化到 `app_support_dir()/recall/<vault_id>/`。

索引目录内 SHALL 包含：
- `manifest.json`：schema 版本、embedding 引擎 id、向量维度、构建时间、每篇文档的 `sha256/bytes/modifiedMs/chunkCount/title`。
- `chunks.jsonl`：每行一个切片 `{id, docPath, title, heading, text, startLine, endLine}`。
- `vectors.bin`：与 `chunks.jsonl` 同序的 f32 小端向量。

增量规则：
- 文档 `sha256` 未变 → 复用旧切片与向量；变更或新增 → 重新切片与嵌入；已删除 → 从索引移除。
- 构建中途取消或失败 → 保留上一版索引，不写半成品。
- 同一库同一时刻只允许一个构建任务。

#### Scenario: 首次建立索引
- **WHEN** 用户在有 500 篇 Markdown 的库中点击「建立索引」
- **THEN** 系统后台构建索引，UI 可轮询看到「已处理 / 总数」，完成后状态变为就绪并显示覆盖篇数

#### Scenario: 增量更新
- **WHEN** 用户修改了 1 篇、新增 2 篇文档后点击「更新索引」
- **THEN** 系统只重新嵌入这 3 篇，其余文档复用旧向量，构建耗时显著低于首次

#### Scenario: 取消构建
- **WHEN** 构建中用户点击「取消」
- **THEN** 构建立即停止，旧索引保持可用，状态回到取消前的就绪/过期态

#### Scenario: 索引不进入库目录
- **WHEN** 任意库完成索引
- **THEN** 库根下不出现任何索引文件；索引只存在于应用支持目录的 `recall/<vault_id>/`

### Requirement: 本地 Embedding 引擎与降级

系统 SHALL 提供统一的 `Embedder` 抽象，并实现两种引擎：
- `minilm`：candle（纯 Rust）+ `all-MiniLM-L6-v2`（384 维，均值池化 + L2 归一化），模型文件从 `src-tauri/resources/recall/`（打包后为应用资源目录）加载。
- `lexical`：纯 Rust 确定性哈希向量（默认 256 维），零外部依赖，用于测试与模型缺失时的降级。

manifest SHALL 记录 `engine` 与 `dim`；引擎或维度不一致时 SHALL 要求重建，不得混用向量。

UI SHALL 明示当前引擎：模型就绪显示「内置 MiniLM」，降级显示「词法模式（模型未就绪）」。不得把词法结果标称为语义结果。

#### Scenario: 模型文件缺失
- **WHEN** 打包产物未携带模型文件，用户建立索引并检索
- **THEN** 系统使用词法引擎完成索引与检索，卡片状态明示降级，功能不中断

#### Scenario: 引擎切换后检索
- **WHEN** 旧索引为 lexical，本次运行检测到 MiniLM 可用
- **THEN** 状态显示需要重建；在重建完成前不返回混维度的检索结果

### Requirement: 检索 IPC 与状态机

Rust SHALL 暴露以下命令：
- `recall_status`：当前库索引状态 `{state: missing|building|ready|stale|error, engine, dim, docsTotal, docsIndexed, staleDocs, builtAtMs?, progress?, error?}`。
- `recall_build`：启动后台构建并立即返回；重复调用时返回「已在构建」。
- `recall_cancel`：请求取消当前构建。
- `recall_search({ query, limit? })`：返回 `{results, tookMs, engine}`，每条结果含 `chunkId/docPath/title/heading/snippet/score`。
- `recall_engine`：返回引擎可用性 `{engine, dim, modelAvailable}`。

未建立索引时 `recall_search` SHALL 返回稳定错误码 `E_RECALL_NOT_INDEXED`，前端据此展示「先建立索引」。索引损坏或版本不兼容时返回 `E_RECALL_CORRUPT`，并允许重建。

#### Scenario: 未建索引即检索
- **WHEN** 用户在未建索引的库中点击检索
- **THEN** 卡片显示「需要先建立库索引」与「建立索引」主操作，不显示空结果

#### Scenario: 状态过期检测
- **WHEN** 索引就绪后用户修改了文档
- **THEN** 下一次读取状态返回 `stale` 与落后篇数，检索仍可用旧索引

### Requirement: 画布节点类型 recall

`packages/canvas-format` SHALL 增加 `recall` 节点类型与持久字段：
- `query?: string`：问题文本。
- `evidence?: readonly RecallEvidence[]`：证据快照；每项 `{chunkId, docPath, title, heading?, snippet, score, selected}`，数组上限 50。
- schema SHALL 只允许 `recall` 携带 `query`/`evidence`，其余类型携带即报错。
- `updateNode.changes` SHALL 支持 `query`、`evidence`（null 删除字段）。

节点默认盒尺寸 420×340，固定尺寸不可缩放；端口沿用默认 `in`/`out`，`out` 为证据包输出口。

#### Scenario: 持久化与重载
- **WHEN** 用户检索并勾选证据后重启应用
- **THEN** 检索节点恢复问题文本、证据列表与勾选状态，不重新检索

#### Scenario: 非法字段
- **WHEN** 文档中 `text` 节点携带 `query` 字段
- **THEN** schema 校验报 `E_SCHEMA_FIELD`，不静默丢弃

### Requirement: 检索节点卡片交互

新建入口：画布空白处右键菜单与命令面板「全局检索」；节点落在光标处并聚焦问题输入。

卡片结构（自上而下）：
1. 顶部：`EMBER / RECALL` + 王图标 + 索引状态点。
2. 问题输入：多行文本框，内部滚动，不撑高卡片。
3. 证据区：可滚动列表，每行含勾选框、标题、路径、2–3 行片段、相似度。
4. 底部：命中数 / 已选数、索引操作（建立/更新索引）、检索按钮。

状态：索引未建 / 构建中 / 就绪 / 过期 / 检索中 / 无结果 / 失败 / 只读。

交互：
- 空问题禁用检索；`⌘↩` 触发检索。
- 检索中显示一次性扫描动效与「正在巡库」，不显示假进度。
- 成功后默认勾选前 5 条（D3）；选中超过 10 条时阻止勾选并提示「请先取消勾选」（D5），不得静默截断。
- 检索结果与勾选写回画布节点；库只读时允许检索与查看，但明示「证据不会保存到画布」。

#### Scenario: 首次检索
- **WHEN** 索引就绪后用户输入问题并点「检索」
- **THEN** 证据区列出命中，前 5 条已勾选，底部显示「命中 N · 已选 5」

#### Scenario: 超出选择上限
- **WHEN** 已选 10 条时用户勾选第 11 条
- **THEN** 勾选不生效，卡片提示「最多 10 篇，请先取消勾选」

#### Scenario: 画布只读
- **WHEN** 当前库为只读状态，用户检索
- **THEN** 结果正常展示，节点不写入画布，并显示只读提示

### Requirement: 运行分派与注册表穷尽

`recall` SHALL 走既有节点注册表：
- `NODE_TYPE_SPEC.recall`：`runKind: 'recall'`、`classNames: 'recall'`、`cardTag: 'recall'`、菜单分组 `ai`、动作 `addRecall`。
- `dispatchNodeRun` SHALL 支持 `handlers.recall`，由 `use-canvas-recall` 接线。
- `tests/app/canvas/node-type-coverage.test.ts` SHALL 增加 `recall` 的 12 触点声明，并允许 `runKind: 'recall'`。

#### Scenario: 注册表穷尽
- **WHEN** 运行 `pnpm test` 的节点类型覆盖测试
- **THEN** `CANVAS_NODE_TYPES` 与注册表、尺寸表、12 触点声明完全一致

### Requirement: 跨平台与 CI 约束

索引实现 SHALL 只在 Rust 标准库 + 纯 Rust 依赖范围内运行，不得新增 POSIX-only 调用；向量文件读写使用小端字节序。

测试 SHALL 使用 `lexical` 引擎或内存桩，不下载模型、不访问网络、不读取真实用户库。

#### Scenario: Windows CI
- **WHEN** GitHub Actions 在 Windows 运行 `pnpm check`
- **THEN** `cargo test`、`clippy -D warnings` 全绿，无新增平台门控失败

### Requirement: 可打包的模型资源

仓库 SHALL 提供 `scripts/recall/fetch-model.mjs`，把 `all-MiniLM-L6-v2` 的 `model.safetensors`、`vocab.txt`、`config.json` 下载到 `src-tauri/resources/recall/`；模型文件不得入库。

Tauri 打包 SHALL 将 `resources/recall` 作为应用资源；运行时按「环境变量 → 应用资源目录 → 编译期 `CARGO_MANIFEST_DIR` → 应用支持目录」顺序定位模型。缺少模型时构建与运行仍成功（走降级）。

#### Scenario: 带模型打包
- **WHEN** 执行下载脚本后运行 `pnpm tauri build`
- **THEN** 打包产物的应用资源内包含模型，启动后检索节点显示「内置 MiniLM」并返回语义结果

## MODIFIED Requirements

### Requirement: 画布节点类型清单

`CANVAS_NODE_TYPES` 由 10 种扩展为 11 种，新增 `recall`；所有 `Record<CanvasNodeType, …>` 的映射必须补全，否则类型检查失败。

## REMOVED Requirements

无。

## 实现备注（2026-12-01）

原计划使用的 `all-MiniLM-L6-v2` 词表不含任何中文汉字（`grep "^备$" vocab.txt` 为 0），中文输入全部落入 `[UNK]`，语义排序失效。经真实模型冒烟验证后改用中文同体积模型 `BAAI/bge-small-zh-v1.5`：

- 模型约 95.8MB（`model.safetensors`），包增重仍在 ≤100MB 预算内；
- 512 维、中文词表 21128、BERT 架构（4 层 / hidden 512），candle 的 `BertModel` 可直接加载；
- 池化由 mask 均值改为 **CLS**，`MAX_SEQ_LEN` 调整为 512，切片上限随之收紧为 480 字 / 60 字重叠；
- 检索查询前拼接 BGE 指令 `为这个句子生成表示以用于检索相关文章：`（文档切片不加）；
- 引擎标识改为 `bge-zh`，维度 512。

其余决策 D1–D5 不变，索引隔离、增量构建、降级与 IPC 契约维持原设计。

性能实测（2026-12-01，Apple Silicon，release）：62 篇 / 约 226 万字 / 约 4.7k 个切片，首次建索引约 4 分钟；之后按 sha256 增量更新，只重嵌入变更文档。首个可交互版本接受该一次性成本（构建在后台线程，逐篇上报进度，可取消）。后续优化方向：ONNX Runtime + int8 量化模型、跨文档批量分桶、CPU 并行；不改变 IPC 与索引格式（manifest 的 `engine/dim` 负责重建判定）。