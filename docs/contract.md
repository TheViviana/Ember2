# Ember 2.0 内核契约（骨架 · 随阶段填充）

> 本文件是 v2 重写的唯一契约源：与代码不一致时以本文件为准，代码是 bug；改行为必须先改本文件并经用户确认。
> 上位方案：[plan-v2-rewrite.md](plan-v2-rewrite.md)（2026-11-15 定稿的 v2.0 重写基线，已入库）；其中已生效的硬性约束已提炼到 §0，契约不依赖该文件。

## 0. 方案基准（自 plan-v2-rewrite.md 提炼的生效约束）

> 下列约束已生效，实现与复检以本节与 §I 为准；历史基线见 [plan-v2-rewrite.md](plan-v2-rewrite.md)。

- **技术栈与分层**：Tauri 2 + Rust + React 19 + TypeScript + Vite + pnpm workspace；依赖方向 `app → features → core → packages`，`core` / `packages` 不依赖 React / zustand / `@tauri-apps/*`，`@tauri-apps/*` 仅 `src/data` 可引，zustand 仅 `app` / `features` 可引（D12，门禁见 I11）。app 对 features 的引用由 `gate:app-features-deps` 校验：`src/app/canvas/**` 与 `src/app/stores/**` 的目标是只经各 feature 的 `public.ts`（既有 `backup/index.ts` 为例外），迁移期由 `strictScopes` 逐步收紧；其余 app 组合根/宿主按「具体 app 文件 → 具体 feature 模块」冻结存量，新增内部模块必须显式审查，过期规则必须删除，不支持目录或 feature 通配。Rust 侧跨顶层模块依赖由 `gate:rust-module-deps` 按显式允许表校验：默认拒绝新方向，普通错误/DTO 可按域冻结方向，关键领域耦合按具体路径前缀窄化；同域内部依赖不在该门禁范围，IPC 厚度仍单独审查。
- **数据格式**：明文 `.md` + frontmatter `id`（ULID）+ `.workbench/` + `media/`，可直接打开旧库；库布局见 `vault-format.md`，画布文件见 `canvas-format.md`。
- **常量单源（I8）**：16 MiB 文档上限、20 MiB 单图、500 MiB 单音/视频、历史 KEEP=20 版 / BUDGET=64 MiB、trash 保留 7 天、watcher 防抖 500 ms 等只在 Rust 定义，经 `vault_constants` 下发；前端与文档不再另写数值。
- **端口连线（I9）**：每节点默认左 1 输入、右 1 输出；连线必须 `out → in`（out 为源）；同一端口对唯一，同一输出可多分叉、同一输入可多汇入；组不参与连线；`Port { id, dir, name? }` 的 `name` 与边上的 `flow?` 仅为远期预留，当前恒空 / 不实现。
- **浮窗（I10）**：WindowManager 唯一拥有窗口列表、z 序、几何（含屏幕边界约束）与平铺/层叠布局；编辑器 / AI / 媒体库等只挂载内容，不自管几何；默认位置水平居中、垂直中心落在视口 45% 处并按视口钳制；保存三态（已保存 / 保存中 / 待保存）与异常退出恢复检测由其统一负责。
- **删除（I4）**：默认直达系统回收站；回收站不可用（TCC 拒绝 / 卷不支持）才落 `.workbench/trash/<ULID>/` 暂存，7 天自动清扫；旧库 trash 存量只在健康面板提示，不自动处理。
- **媒体（I7）**：图像 jpg/png/webp/gif/avif/heic（20 MiB，不收 SVG）；音频 mp3/wav/flac/m4a/ogg；视频 mp4/mov/webm/m4v（500 MiB）；一律 magic bytes 判型，扩展名不作准；`media/image|audio|video` 内容寻址，旧平铺 `media/` 兼容读。
- **同步与数据安全（I5 / I6 / I12）**：磁盘是唯一真相源，外部变更 ≤1 s 反映到界面、软件改动原子写回、禁止导入副本 / 镜像 / 缓存正文；每处磁盘写入必须有权限校验与失败显式上报，禁止静默吞错；写入前磁盘空间预检，损坏文件只读降级不覆写。
- **执行纪律**：改行为先改本契约并经用户确认；`pnpm check`（typecheck + lint + gate + test + audit:deps + check:rust）全绿才进入下一阶段；复检报告不写易漂移的静态计数。

## I. 不变量（随实现逐条激活，激活阶段见右列）

| # | 不变量 | 激活阶段 |
|---|---|---|
| I1 | 一切磁盘写入走 Rust `vault/atomic.rs::write_atomic`（temp+fsync+rename+目录 fsync）；TS 不直接落盘库内文件 | P1 |
| I2 | 文档身份 = frontmatter `id`（ULID），与路径解耦 | P2 |
| I3 | 单一 Markdown 解析管线：全库仅 `packages/doc-model/src/markdown/pipeline.ts` 一套 unified/remark | P2 |
| I4 | 删除语义：直达系统回收站；先检查失败才落 `.workbench/trash/<ULID>/` 暂存，7 天清扫（见 §0 删除） | P1 |
| I5 | 唯一真相源双向秒级同步：外部改 ≤1s 界面同步；软件改原子写回；无导入副本（见 §0 同步与数据安全） | P1/P2 |
| I6 | 写入前磁盘空间预检；损坏文件只读降级不覆写（见 §0 同步与数据安全） | P1 |
| I7 | 媒体 `media/image|audio|video` 类型分目录内容寻址；旧平铺兼容读；magic bytes 判型（见 §0 媒体） | P1 |
| I8 | 常量单源：全部数值上限/周期只在 Rust 定义，`vault_constants` 启动下发（见 §0 常量单源） | P1 |
| I9 | 端口连线：严格端口制、out→in、同端口对唯一、组不连线（见 §0 端口连线） | P4 |
| I10 | WindowManager 是浮窗几何/z 序唯一管理者，内容组件不自管几何（见 §0 浮窗） | P5 |
| I11 | 禁模块级可变导出；EmberCore 显式实例传递（见 §0 技术栈与分层） | P2 |
| I12 | 异步路径零吞错：每个回调/事件/写失败必须显式上报（见 §0 同步与数据安全） | P1 起 |

## II. 错误码表（P1 已填充）

IPC 失败统一返回 `ErrorPayload { code, message }`：`code` 是稳定枚举（前端只认它，改动必须走 CR），`message` 仅供日志与展示、允许调整。单源实现见 `src-tauri/src/ipc/error.rs`（`VaultError::code()`）、`src-tauri/src/ai/error.rs`（`AiError::code()`）与 `src-tauri/src/translate.rs`（`TranslateErrorPayload`，联网翻译专用六码）。

例外：`canvas_read` / `canvas_write` 返回 `CanvasErrorPayload`（`ErrorPayload` + 可选 `currentSha` / `cause`，见 §III「canvas」）；`code` 集合与共享载荷一致。`list_canvases` 仍返回共享 `ErrorPayload`。

| code | 触发条件 | 默认 message |
|---|---|---|
| `E_VAULT_LOCKED` | 库被另一实例持有（保留码；当前启动期以只读态呈现而非直接抛出） | 库已被另一个实例占用 |
| `E_READONLY` | 只读态下的写请求：启动时锁被他人持有，或进程内 `FilesystemReadonly` 闩锁已点亮 | 库当前为只读状态 |
| `E_LOCK_LOST` | 运行期发现库锁丢失（保留码，T5 接线） | 库锁已丢失，写操作被拒绝 |
| `E_PATH_ESCAPE` | 绝对路径、`..`、盘符、symlink 越出库范围 | 路径越出库范围 |
| `E_RESERVED_PATH` | 路径组件命中 `.` 开头的保留名（含 `.workbench`） | 路径命中保留名 |
| `E_NOT_FOUND` | 目标不存在，或不是普通文件 / 目录 | 目标不存在 |
| `E_IO` | 其余磁盘 I/O 失败（含读取被 TCC 拒绝） | I/O 失败：`<详情>` |
| `E_DISK_FULL` | ENOSPC(28)，或写入前空间预检余量不足 | 磁盘空间不足 |
| `E_MEDIA_TYPE` | 媒体判型不在白名单（P1 定义，T3 接线） | 媒体类型不受支持 |
| `E_MEDIA_TOO_LARGE` | 媒体文件超过上限（P1 定义，T3 接线） | 媒体文件超过大小上限 |
| `E_TRASH_FAILED` | 移入回收站失败（P1 定义，T3 接线） | 移入回收站失败 |
| `E_INVALID_ARG` | 参数不合法：空路径、非 UTF-8、写入非 `.md`、rename 目标已存在、超长正文等 | 具体原因 |
| `E_BAD_ID` | 画布 id 不符合 `^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$`，或命中 Windows 保留名（`CON`/`PRN`/`AUX`/`NUL`/`COM1-9`/`LPT1-9`） | 画布 id 不合法 |
| `E_CONFLICT` | `reading_write` / `canvas_write` 的 `expectedSha` 与磁盘当前内容不符（`""` 表示期望不存在） | 阅读记录 / 画布已被外部修改 |
| `E_TOO_LARGE` | 画布读写超过 `MAX_DOC_BYTES`（16 MiB）：写按 `text` 字节数，读按 metadata 或实读字节数 | 画布超出大小上限 |
| `E_ENCODING` | 画布文件内容不是合法 UTF-8 | 画布内容编码非法 |
| `E_PERM` | 画布**写**路径上目标 / 画布目录为 symlink 或非普通文件，或剩余权限拒绝（`EPERM` 等；`EACCES` / `EROFS` 已先映射为 `E_READONLY`） | 画布文件不可写 |
| `E_BACKUP_FAILED` | `backupV1: true` 时写 `.v1.bak` 失败；附 `cause`（`EACCES` / `ENOSPC` / `E_IO`） | 画布备份失败 |
| `E_AI_NOT_CONFIGURED` | 尚未选择提供方/端点（保留码；当前 AI 配置由前端每次调用随请求传入，暂不抛出） | 尚未配置 AI 提供方 |
| `E_AI_INVALID_ENDPOINT` | 端点 URL 非法、协议不支持、主机解析到策略禁止的网段（公网 provider 拒绝回环/私网，本地 provider 额外放行回环/RFC1918），或明文 HTTP 指向非回环/非私网地址 | AI 端点非法：`<详情>` |
| `E_AI_KEY_MISSING` | 需要密钥的提供方没有可用密钥 | 缺少 API Key |
| `E_AI_KEYCHAIN_DENIED` | 本地文件持久化不可用或操作失败：保存时降级到进程内存（随 `ai_key_save.warningCode` 返回，不是命令失败），删除时作为命令失败上报；未持久化的 Key 重启需重填 | 写入本地失败，已降级到内存，重启后需重填 |
| `E_AI_UNAUTHORIZED` | 提供方返回 401 / 403 | 提供方拒绝了凭据 |
| `E_AI_RATE_LIMITED` | 提供方返回 429 | 提供方限流 |
| `E_AI_TIMEOUT` | 等待响应头或读取数据块超时 | 请求超时 |
| `E_AI_CONNECT_TIMEOUT` | 建立连接超时 | 连接服务超时 |
| `E_AI_NETWORK` | 其他传输失败、5xx（503 除外）、响应体截断 | 网络请求失败 |
| `E_AI_MODEL_UNAVAILABLE` | 提供方返回 503 / 507（模型未下载、名称不对，或内存不足无法加载）；507 的加载失败原因会随 `message` 透传 | 模型不可用：`<提供方原因>` |
| `E_AI_BAD_REQUEST` | 提供方返回其他 4xx（400 / 404 / 422 等）；响应正文中的 `error.message` / `detail` / `message` 提取后随 `message` 透传（上限 480 字符） | 提供方拒绝了请求：`<原因>` |
| `E_AI_UNSUPPORTED_PROVIDER` | `provider` 不是 `ollama` / `openai-compatible` / `openai-compatible-local` | 该提供方不支持获取模型列表 |
| `E_AI_INVALID_RESPONSE` | 响应不是预期 JSON/事件格式，或非 2xx 且不在上述映射内 | 提供方响应格式非法 |
| `E_AI_RESPONSE_TOO_LARGE` | 单次响应累计超过 64 MiB | 响应超出大小上限 |
| `E_AI_CANCELLED` | 用户主动取消，或流式通道已断开 | 请求已取消 |
| `E_TRANSLATE_EMPTY` | `translate_online` 的 `text` trim 后为空，或切分后无有效内容 | 没有可翻译的内容 |
| `E_TRANSLATE_TOO_LONG` | `translate_online` 的 `text` 超过 200,000 字符 | 单次联网翻译最多 200000 字符 |
| `E_TRANSLATE_LANGUAGE` | `target_lang` 不在支持的语言白名单 | 不支持的目标语言 |
| `E_TRANSLATE_NETWORK` | 翻译端点请求失败（含客户端初始化失败） | 联网翻译网络请求失败 |
| `E_TRANSLATE_HTTP` | 翻译端点返回非 2xx 状态 | 联网翻译服务返回错误状态 |
| `E_TRANSLATE_INVALID_RESPONSE` | 端点响应不是预期 JSON，或未包含译文 | 联网翻译响应格式非法 |
| `E_FETCH_INVALID_URL` | `web_fetch` 的 URL 解析失败、含 userinfo、非 `https` | URL 非法：`<原因>` |
| `E_FETCH_BLOCKED_HOST` | 首次解析的地址属于回环 / 私网 / link-local / 组播 / 未指定 / 保留段 | 目标主机不允许访问 |
| `E_FETCH_REDIRECT` | 重定向超过 5 次、缺少 Location、重定向到非 HTTPS，或重定向主机被禁 | 重定向被拒绝：`<原因>` |
| `E_FETCH_TIMEOUT` | 连接或读取超过 15s 总超时 | 请求超时 |
| `E_FETCH_TOO_LARGE` | 解压后正文超过 10 MiB（硬上限，超限不返回 DTO） | 响应超过 10 MiB 上限 |
| `E_FETCH_HTTP` | 最终响应非 2xx（`message` 带状态码） | 目标返回 HTTP `<状态码>` |
| `E_FETCH_NETWORK` | 其他传输失败 | 网络请求失败 |
| `E_FETCH_TYPE` | `content-type` 不在 `text/html` / `application/xhtml+xml` / `text/plain` / `text/markdown` 白名单 | 不支持的响应类型：`<media type>` |
| `E_ENCODING` | `content-type` 显式声明非 UTF-8 charset，或正文不是合法 UTF-8 | `暂不支持非 UTF-8 页面（charset=<值>）` / 页面不是合法 UTF-8 |
| `E_OCR_FAILED` | `ocr_image` 无法解码图片 / Vision 执行失败 / 当前平台不支持 | 图片文字识别失败 |
| `E_RECALL_NOT_INDEXED` | 当前库尚未建立检索索引时调用 `recall_search`；前端引导建立索引 | 当前库尚未建立检索索引 |
| `E_RECALL_CORRUPT` | 索引 schema / 维度 / 引擎与当前不一致或读取失败；前端提示重建 | 检索索引已损坏，需要重建 |

映射规则：

- AI 非 2xx 响应：最多读取 8 KiB 正文并提取提供方可读原因（`error.message` → `error` → `detail` → `message`，纯文本则截断），避免把「本地模型内存不足」这类真实原因显示成「响应格式非法」。
- errno：`EACCES(13)` / `EROFS(30)` 在写路径映射为 `E_READONLY`，同时点亮进程内 `FilesystemReadonly` 闩锁（`vaultIdentity.readonlyReason` 变为 `filesystemReadonly`，进程内不解除、重启复位）；读路径仍按 `E_IO` 上报。
- `ENOSPC(28)` → `E_DISK_FULL`（可恢复，前端提示清理空间）；其余 errno → `E_IO`。
- macOS TCC / 权限拒绝以底层 errno 呈现：命中上述 EACCES/EROFS 的走只读映射，其余按 `E_IO` 上报，不伪造错误码。
- `spawn_blocking` 的 JoinError 表示阻塞任务未成功完成（含 panic / 取消等），不表示索引内容损坏；本组命令统一复用 `E_IO`，`message` 保留“〈命令〉阻塞任务未能执行：〈JoinError〉”上下文。
- 错误码与 `message` 均通过 Serde 原样透传；P1 共享载荷不新增 `code` 之外的机器可读字段。画布扩展字段只存在于 `CanvasErrorPayload`，不适用时**键不出现**（不是 `null`）：`currentSha` 仅 `E_CONFLICT` 且磁盘存在版本时出现，缺失表示目标不存在；`cause` 仅 `E_BACKUP_FAILED` 出现，取值 `EACCES` / `ENOSPC` / `E_IO`。core 在边界把缺失键归一为 `null`（`EmberIpcError.currentSha` / `cause`），前端只读归一后的字段。
- `E_CLOSING` / `E_FLUSH_TIMEOUT` 由 core 产生，Rust 永不返回，**不进** `IPC_ERROR_CODES`（该数组只列 Rust 契约码）。
- history 命令不引入新错误码：`docId` 非 ULID / `version` 格式错 / `history_restore` 的 path↔docId 不一致 / `expectedSha` 与当前文件不符 → `E_INVALID_ARG`；版本或目标文件不存在 → `E_NOT_FOUND`；恢复写入遇只读 / 越界 / 保留名 / 磁盘满 / I/O → 复用对应既有码（与 `vault_write` 一致）。

## III. IPC 命令清单（P1 已填充）

约定：命令名 snake_case，请求/响应字段 camelCase（Rust DTO `#[serde(rename_all = "camelCase")]`）。所有库内路径为相对库根的**正斜杠**字符串（DTO 层保证，不随宿主平台变化）。失败统一 `ErrorPayload`（见 §II）；仅 `canvas_read` / `canvas_write` 用 `CanvasErrorPayload`（见 §III canvas）。`vault_*` / `media_*` / `backup_*` 均作用于**当前库**，当前库由 `library_current` 切换。

### vault / media / backup

| 命令 | 请求 | 响应 | 可能错误 |
|---|---|---|---|
| `vault_identity` | 无 | `VaultIdentityDto { vaultId, root, schemaVersion, readonly, readonlyReason? }` | 启动失败载荷（`E_IO` / `E_INVALID_ARG` / `E_NOT_FOUND` / `E_DISK_FULL`） |
| `vault_constants` | 无 | `VaultConstantsDto { maxDocBytes, maxImageBytes, maxMediaBytes, historyKeep, historyBudgetBytes, trashRetentionDays, watcherDebounceMs, maxScanDepth }` | 无 |
| `vault_read` | `{ path }` | `ReadDocDto { path, text, bytes, sha256, modifiedMs }` | `E_PATH_ESCAPE` `E_RESERVED_PATH` `E_NOT_FOUND` `E_INVALID_ARG` `E_IO` |
| `vault_read_many` | `{ paths: string[] }`（≤32） | `ReadDocDto[]`，顺序与请求一致；任一篇失败整体失败 | `E_INVALID_ARG`（超过 32 条）`E_PATH_ESCAPE` `E_RESERVED_PATH` `E_NOT_FOUND` `E_IO` |
| `vault_reveal` | `{ path }`（当前库内 `.md` 文章相对路径） | `null`（成功） | `E_PATH_ESCAPE` `E_RESERVED_PATH` `E_NOT_FOUND` `E_INVALID_ARG` `E_IO` |
| `vault_write` | `{ path, text, expectedSha? }` | `WriteDocDto { path, bytes, sha256 }` | `E_READONLY` `E_INVALID_ARG`（含条件 SHA 不匹配）`E_PATH_ESCAPE` `E_RESERVED_PATH` `E_DISK_FULL` `E_IO` |
| `conflict_save` | `{ path, text, stamp }` | `ConflictCopyDto { path, bytes, sha256 }` | `E_READONLY` `E_INVALID_ARG`（stamp 非法 / 非 `.md` / 正文超限 / 重名耗尽）`E_PATH_ESCAPE` `E_RESERVED_PATH` `E_DISK_FULL` `E_IO` |
| `vault_rename` | `{ from, to }` | `WriteDocDto { path, bytes, sha256 }` | `E_READONLY` `E_INVALID_ARG`（目标已存在 / 文件非 `.md` / 移入自身）`E_PATH_ESCAPE` `E_RESERVED_PATH` `E_NOT_FOUND` `E_DISK_FULL` `E_IO` |
| `vault_list` | `{ path? }`（缺省为库根） | `DirEntryDto[] { name, path, kind: "dir"\|"file", bytes, modifiedMs }` | `E_PATH_ESCAPE` `E_RESERVED_PATH` `E_NOT_FOUND` `E_INVALID_ARG` `E_IO` |
| `vault_scan` | 无 | `ScanDocDto[] { path, bytes, sha256, modifiedMs }` | `E_PATH_ESCAPE` `E_IO`（遇 I/O 错误整体失败，不静默跳过） |
| `vault_scan_page` | `{ cursor?: string \| null, limit?: number \| null }`（`vault_scan` 的按偏移分页变体） | `ScanPageDto { items: ScanDocDto[], nextCursor: string \| null }` | `E_PATH_ESCAPE` `E_IO`（扫描 I/O 或 JoinError）`E_INVALID_ARG`（cursor 非法 / 超出扫描范围，或 limit 不在 1–500）；完整扫描后按偏移切片，不降低扫描总成本 |
| `vault_scan_meta` | 无 | `ScanMetaDto[] { path, bytes, modifiedMs }`（只读元数据，不读正文、不算 SHA） | `E_PATH_ESCAPE` `E_IO`（遇 I/O 错误整体失败，不静默跳过） |
| `vault_stat` | `{ path }` | `StatDto { path, bytes, sha256, modifiedMs }` | `E_PATH_ESCAPE` `E_RESERVED_PATH` `E_NOT_FOUND` `E_INVALID_ARG` `E_IO` |
| `list_canvases` | 无 | `CanvasEntryDto[] { id, valid, reason?, path?, bytes?, modifiedMs? }`（见 §III canvas） | `E_IO` |
| `media_save` | `{ sourcePath }`（绝对路径） | `MediaSaveDto { path, hash, kind: "image"\|"audio"\|"video"\|"doc", bytes, deduped }` | `E_READONLY` `E_MEDIA_TYPE` `E_MEDIA_TOO_LARGE` `E_INVALID_ARG` `E_DISK_FULL` `E_IO` |
| `media_save_bytes` | `{ data }`（标准 base64，不含 `data:` 前缀；用于粘贴截图等内存字节） | `MediaSaveDto { path, hash, kind: "image"\|"audio"\|"video"\|"doc", bytes, deduped }` | `E_READONLY` `E_MEDIA_TYPE` `E_MEDIA_TOO_LARGE` `E_INVALID_ARG`（非法 base64）`E_DISK_FULL` `E_IO` |
| `media_list` | 无 | `MediaEntryDto[] { path, hash, kind: "image"\|"audio"\|"video"\|"doc", bytes, modifiedMs }` | `E_IO` |
| `reading_read` | `{ hash }` | `ReadingReadDto { hash, record, bytes, sha256, modifiedMs }`（`record` 为磁盘 JSON 原样） | `E_INVALID_ARG` `E_NOT_FOUND` `E_TOO_LARGE` `E_IO` |
| `reading_write` | `{ hash, record, expectedSha? }` | `ReadingWriteDto { hash, bytes, sha256 }` | `E_READONLY` `E_INVALID_ARG` `E_CONFLICT` `E_TOO_LARGE` `E_PATH_ESCAPE` `E_DISK_FULL` `E_IO` |
| `reading_list` | 无 | `ReadingSummaryDto[] { hash, mediaPath, format: "pdf"\|"epub", title, author, bytes, annotationCount, progressPercent, orphan, modifiedMs }` | `E_PATH_ESCAPE` `E_IO` |
| `reading_delete` | `{ hash }` | `null`（幂等） | `E_READONLY` `E_INVALID_ARG` `E_PATH_ESCAPE` `E_IO` |
| `ocr_image` | `{ imageBase64 }`（页面 JPEG/PNG 的 base64，不含 `data:` 前缀） | `OcrLineDto[] { text, confidence, x, y, w, h }`（坐标 0..1，原点左上） | `E_INVALID_ARG`（空图 / 非 base64）`E_OCR_FAILED` |
| `vault_mkdir` | `{ path }` | `null`（成功） | `E_PATH_ESCAPE` `E_INVALID_ARG` `E_READONLY` `E_IO` |
| `vault_remove` | `{ path }` | `TrashResultDto { via: "system"\|"workbench", trashId }` | `E_PATH_ESCAPE` `E_RESERVED_PATH` `E_NOT_FOUND` `E_INVALID_ARG` `E_READONLY` `E_TRASH_FAILED` `E_DISK_FULL` `E_IO` |
| `media_delete` | `{ path }`（必须 `media/` 前缀） | `TrashResultDto { via: "system"\|"workbench", trashId }` | 同 `vault_remove`，前缀不符报 `E_INVALID_ARG` |
| `backup_destination` | `{ destination }`（存放备份的目录） | `BackupDestinationDto { path }` | `E_INVALID_ARG` |
| `backup_export` | `{ destination }`（最终备份目录，必须不存在） | `BackupReportDto { path, files, bytes, createdAt }` | `E_INVALID_ARG` `E_DISK_FULL` `E_IO` |
| `backup_inspect` | `{ destination }` | `BackupInspectDto { path, version, createdAt, sourceRoot, files, bytes }` | `E_NOT_FOUND` `E_INVALID_ARG` `E_PATH_ESCAPE` `E_IO` |
| `backup_restore` | `{ destination }`（一次 `backup_export` 的产物目录） | `BackupRestoreReportDto { path, snapshotPath, backupCreatedAt, files, added, overwritten, bytes, createdAt }` | `E_INVALID_ARG` `E_NOT_FOUND` `E_PATH_ESCAPE` `E_READONLY` `E_DISK_FULL` `E_IO` |

- `vault_write` 的 `expectedSha` 缺省或为 `null` 时保持原有无条件创建 / 覆盖语义；传入 SHA 时，Rust 在取得写许可后、原子写之前复核当前普通文件的 SHA，完全匹配才写入。传入空字符串 `""` 表示“期望目标不存在”：仅目标缺失时允许创建，目标已存在则拒绝。条件不匹配返回 `E_INVALID_ARG`，不得修改目标或登记 self-write；调用方不得自动重试，应重新 `vault_stat` 并重新裁决冲突。
- `conflict_save`（P2-9）：只把「冲突发生那一刻的本地草稿」快照到 `.workbench/conflicts/<源目录镜像>/<stem>.conflict-<stamp>[-N].md`，不复制磁盘版本。`path` 经 `paths::resolve` 校验且仅接受 `.md`，`text` 上限同 `vault_write`（16 MiB），`stamp` 必须为 `YYYYMMDD-HHmmss-SSS`（本地时区）。`.workbench`、`conflicts` 与镜像目录逐级拒绝 symlink；写入为 create-only 原子写，重名依次追加 `-2`…`-100`，绝不覆盖既有文件。该命令不登记 self-write；`.workbench` 被扫描与监听跳过，副本不进入索引。副本失败不阻断冲突裁决，但横幅会降级为「请手动备份」，避免用户误以为已保存。副本不自动清理（后续考虑 TTL 或容量上限），且路径仅在当前冲突会话的横幅可见；重启后需手动从 `.workbench/conflicts/` 找回。
- `vault_reveal` 是只读命令：复用 `paths::resolve` 拒绝越界、保留路径与 symlink，只接受已存在的普通 `.md` 文件；macOS 以 `/usr/bin/open` 参数数组执行 `-R <absolutePath>`，不经过 shell，启动失败或非零退出状态均返回 `E_IO`，只读库仍可使用。
- `vault_mkdir`（CR-20261121-57）：`paths::resolve` 防越界 + `gate.enter()` 拦只读；已存在同名条目（文件或目录）报 `E_IO`；父目录级联创建。空目录不进 `vault_scan` 索引；前端通过 `vault_list` 的 `knownDirs` 快照持续展示，`pendingDirs` 仅负责新建后的即时反馈。`.workbench/canvas/*.canvas.json` 属库内普通文件，可经 `vault_remove` 删除（CR-20261121-57 画布删除即此路径）。
- `vault_remove` / `media_delete`：先解析路径防越界，再 `gate.enter()`；只读态直接 `E_READONLY` 且不触碰磁盘。删除走系统废纸篓，失败降级到 `.workbench/trash/<ULID>/`，`via` 表示实际落点。
- `vault_remove` 可删除普通文件或普通目录（CR-20261122-63）。目录在系统回收/库内移动前先无跟随递归走查，根或后代出现 symlink、socket、FIFO、设备文件等一律拒绝且不删除；目录跨卷 `EXDEV` 安全失败并保留源目录，不进入仅支持单文件的复制+删除降级。
- 保留路径唯一例外（CR-20261122-63）：`vault_remove` 接受精确单层 `.workbench/canvas/<name>.canvas.json` 普通文件（含 `bad_id` 文件名），以便删除无效画布；隐藏名、额外路径段、`..`、反斜杠、其它 `.workbench` 内容仍按 `E_RESERVED_PATH` / `E_PATH_ESCAPE` 拒绝，画布父目录或目标为 symlink 时 fail closed。该例外只作用于 `vault_remove`，不改变通用 `paths::resolve`。
- `vault://trash-sweep`：启动时后台线程发一次，负载 `SweepReportDto { scanned, removed: string[], errors: { id, message }[], skipped?: "readonly"|"busy" }`；只读或写队列被占用时整轮跳过，单条失败只进 `errors` 不中断后续。
- `vault://file-changed`：库内 `.md` 的外部变更，负载 `FileChangedDto { changes: [{ kind: "created"|"updated"|"removed"|"renamed", path, from?, bytes?, sha256?, modifiedMs? }] }`。一次防抖冲刷对应一条事件（500 ms 尾沿，连续写入最多推迟 2 s），同一路径在窗口内只出现一次；`bytes`/`sha256`/`modifiedMs` 是冲刷时的落盘值，`removed` 不带。监听跳过隐藏项、`media/`、`history/`、`trash/` 与旧库 `settings.json` 的 `watcherIgnoreDirs`；自己通过 `vault_write` / `vault_rename` / `vault_remove` 造成的变更先登记，按内容 sha256 比对后不上报。
- 改名：只有拿到新旧两端路径时才发 `renamed`（`from` 为旧路径）。macOS FSEvents 通常只给出一端，此时按 `removed`（路径已不存在）或 `created`（路径已存在）兜底上报；前端可能需要把同一窗口内的 `removed` + `created` 推断为一次重命名。
- `vault://watch-error`：负载与命令错误同形 `{ code, message }`。监听启动失败时发一次；运行期 notify 自身报错（队列溢出、句柄失效）与取哈希失败也发此事件，绝不静默丢弃。取哈希失败的路径不进入同批 `vault://file-changed`（宁可让前端重扫，也不上报无 `sha256` 的变更）。监听失败不阻塞启动，其余命令不受影响。
- `reading_*`（M1 定稳，M2/M3 不改协议）：记录固定落 `<库根>/.workbench/reading/<hash>.json`，`hash` 必须是 64 位小写十六进制；单条上限 4 MiB。Rust 只做路径白名单、记录形状校验（`schemaVersion:1`、`media.hash` 与文件名一致、`media.path` 位于 `media/doc/`、`format` 为 `pdf`/`epub`、`annotations` 为数组、`progress.percent` 在 0..1）与原子写，未知字段原样保留。`.workbench` / `.workbench/reading` / 记录文件任一层为 symlink 均 `E_PATH_ESCAPE`。
- `reading_write` 的 `expectedSha` 与 `vault_write` 同三态：缺省 / `null` 无条件写；`""` 要求目标不存在；hex 要求当前内容精确匹配。条件不符返回 `E_CONFLICT`，调用方重新 `reading_read` 后裁决。M1 按「单书单窗口」设计，多窗口并发只保证最后写入者 + 冲突可检出，不做自动合并。
- `reading_list` 只读 `.workbench/reading/` 第一层；损坏 / 形状非法 / 超限记录跳过并 warn，不让整列表失败。`orphan: true` 表示 `mediaPath` 已不存在；`progressPercent` 为 `null` 表示未记录进度。前端读取失败时不得把失败等同于空列表：可保留上次成功摘要用于标题展示并显式标记不完整，但必须暂停依赖完整列表的孤立记录清理；无法确认标注数量时禁止勾选“同时删除阅读标注”，媒体文件本身的删除仍可继续。
- 旧媒体没有阅读记录时前端回退 `<hash>.<ext>`；新导入的 PDF/EPUB 在应用层建一条空记录（标题取源文件名），不批量补写历史媒体。M3 起 EPUB 记录额外写 `media.sourceName`（原文件名 basename）：导入与首次打开时异步读 OPF，仅当 `title` 仍属自动值族（空 / 未命名文档 / 源文件名去扩展名 / `<hash>.<ext>`）时回填书名，作者仅在原值为空时补；手改标题永不覆盖。PDF 记录形态不变。
- M2/M3 阅读器入口：窗口内容类型 `reader`，窗口 id 固定 `reader/<hash>`，同一 `hash` 复用同一窗口（单书单窗口）。媒体库「文档」页的 PDF 与 EPUB 都进入阅读器；HTML 仍走只读沙箱 iframe。画布媒体节点未接入阅读器，留 M4（见 roadmap §5）。EPUB 只走 IframeView（`srcdoc`、脚本与弹窗关闭），章节 Document 先经远程资源预清洗再渲染；正文样式为同源自托管的 light/dark 静态资产（`?no-inline`，符合生产 CSP `style-src-elem 'self'`），由应用解析后的主题选择并支持阅读中热切换；切换必须复用同一主题名（`ember`）只换 URL——用两个主题名会按不同 link id 残留旧样式。EPUB 进度写 `progress.cfi`（600 ms 防抖，`E_CONFLICT` 重读重试一次）；首次打开异步回填一次书名/作者。打开阅读器时有两轮 `reading_read`：一轮判 `media.format`、一轮载入内容，后续可合并为一次（只读，不写记录）。
- M2 保存语义：标注与进度在内存态合并后 600 ms 防抖写回；发送前按 `JSON.stringify` 的 UTF-8 字节数检查 4 MiB 上限，超限只提示不写。`E_CONFLICT` 时重新 `reading_read`，按标注 `id` 合并后重试一次：同 id 按 `updatedAt` **较新者胜**（last-write-wins，相等则本地优先），远端独有保留；若两端修改了同一条，UI 显示一行提示「另一窗口修改了同一条标注，已保留较新版本」，不静默吞改动。再次冲突则保留本地并提示。滚动停止 600 ms 后写 `progress { page, percent, updatedAt }`；窗口卸载时若 `dirty` 补写一次。
- M3/P4a 删除语义：标注删除写 `deletedAt` 墓碑并刷新 `updatedAt`，不把条目从数组移除；冲突合并沿用同 id `updatedAt` 较新者胜，因此「远端修改 + 本地删除」「远端删除 + 本地修改」都由较新一方决定，不会因并集把删除复活。渲染、侧栏计数与高亮注入跳过墓碑；墓碑随记录保留，由 M4 的 orphan/清理入口统一回收（清理策略须在 M4/M5 定，避免墓碑长期增长无声消耗 4 MiB 上限）。P4a 只在 EPUB 删除路径写墓碑，PDF 删除仍在 reducer 内移除（M4 统一）。保存失败（只读 / 磁盘满 / 重试仍冲突）时前端把标注回滚到上次成功写入的内容并提示，避免「界面已删、重开又出现」；删除失败文案为「已保留原标注」，与新建/改备注的「已恢复上次内容」区分。
- P4b 阅读字号：EPUB 字号是单一全局偏好（localStorage `ember.reader.fontSize`，档位 15/17/19/21/23，默认 17px），不写入 reading record、不占 4 MiB；设置面板与阅读器工具条写同一键，后写者生效（工具条调整会覆盖全局默认）。已打开的阅读器不做跨窗口实时推送，下次打开时读取；PDF 缩放是独立控件，不与此键关联。字号变化由 `themes.fontSize` 触发引擎重排（P4b-2 实测每页字数随档位变化），不额外调用 `rendition.resize`；高亮复用 resize 的 300ms 去抖重建。
- 扫描版 PDF 的 OCR：页面文本层为空或非空白字符少于 160（整页图片通常只带一行页眉/页码）时，阅读器把该页渲染成约 1600px 宽的 JPEG 调用 `ocr_image`，把识别行叠加为透明可选文本层；选区、高亮与引文沿用 PDF 归一化坐标，标注数据格式不变。识别结果只按「文档 + 页码」缓存在内存，不写回 PDF 或阅读记录；识别失败或无结果时保留原生文本层并提示原因，不阻塞阅读。`ocr_image` 只暴露系统能力（macOS Vision），其它平台返回 `E_OCR_FAILED`。
- M2 缩放与旋转语义：适宽 → 固定比例的首档 = 当前适宽比例 × 1.1；固定比例之间按 1.2 步进。缩放 / 适宽 / 侧栏开合改变布局时保持「当前可见页 + 页内偏移比例」锚点，不保留绝对滚动像素。旋转页（`page.rotate % 360 !== 0`）仍渲染 canvas，但隐藏该页高亮、不建文本层、不接受选区，并显示「该页已旋转，暂不支持标注」；1.5.0 不做旋转后重锚。
- 备份遍历跳过隐藏项与顶层 `history/`、`trash/`，包含 `media/` 与全部文档；唯一例外是 `.workbench/reading/<64hex>.json`（M1）。`manifest.json` 记录 `version / createdAt / sourceRoot / files[{ path, bytes, sha256 }]`。
- `backup_export` 先在目标同级 `.tmp_backup-*` 写全量文件，逐个流式复制（1 MiB 缓冲）并从落盘后的目标回读 sha256 复核，最后原子写 `manifest.json` 再回读校验，全部通过才 rename 成最终目录；任一步失败整目录清理，目标已存在一律 `E_INVALID_ARG`，绝不覆盖。
- 导出只读源库，不持 `WriteGate`，不阻塞正常编辑；`backup_inspect` 逐文件核对大小与 sha256，不符返回 `E_IO`。
- `backup_restore` 是**覆盖式恢复**，分三步且任一步失败都不写库：
  1. **预检**（不落盘）：manifest 必须存在且 `version == 1`；每个条目先按 `.workbench/reading` / `.workbench/canvas` 精确例外解析（其余走 `paths::resolve` 的库内边界，越界 `E_PATH_ESCAPE`），源必须是普通文件、大小与 sha256 都要与 manifest 一致，不符 `E_INVALID_ARG`（不是 `E_IO`：手动恢复时用户要看到「备份坏了」而不是「磁盘坏了」）；
  2. **恢复前快照**：用同一套导出逻辑把当前库整份写到库外同级目录 `<库名>-restore-snapshot-<timestamp>`，同名已存在则追加序号，绝不覆盖；快照失败整次恢复放弃；
  3. **写入**：保持 `WriteGate` 写闸，逐文件临时文件 → 原子发布 → 回读 sha256 复核，再与 manifest 比对；写成功后按文件登记自写，监听线程不会当成外部修改。
  恢复**只覆盖备份中存在的文件**，库内多出来的文件保持不动（不是整库替换），`added` / `overwritten` 分别计数返回。`E_READONLY` 来自写闸闩锁（ACL / 只读卷）。
- `media_save` 的 `sourcePath` 来自拖放/文件选择器，不经过库内 `resolve`；Rust 只接受普通文件（symlink 拒绝），流式复制 + 内容寻址去重，`deduped: true` 表示命中已有文件且未产生新文件。
- `media_save_bytes` 走同一条判型 / 去重 / 上限链路，只把来源换成内存中的 base64（粘贴截图、画布内生成图片）；非法 base64 返回 `E_INVALID_ARG`，成功语义与 `media_save` 完全一致。
- `media_list` 同时返回类型分目录与旧版平铺 `media/*`；路径一律正斜杠。
- CR-20261120-26 / M1：`media_save` 新增 Doc 判型——`%PDF-` 前缀 → `media/doc/<hash>.pdf`；忽略 BOM/前导空白与大小写后以 `<!doctype html` 或 `<html` 开头 → `media/doc/<hash>.html`；ZIP 本地头 + stored `mimetype` 条目内容 `application/epub+zip` → `media/doc/<hash>.epub`。单文件上限复用 500 MiB（与音视频同级，仅防御）；真实类型以 magic bytes / 归档结构为准，不只看扩展名。
- `media://localhost/` 对 `.html`/`.htm` 响应额外下发 `X-Content-Type-Options: nosniff` 与 `Content-Security-Policy: sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src media: data:`（无脚本、无外链、无表单）；`.pdf` 响应 `application/pdf`；`.epub` 响应 `application/epub+zip`；其余类型不带 CSP。
- `media://` 响应 CORS 使用来源白名单（`tauri://localhost`、`http://tauri.localhost`、`https://tauri.localhost`、dev `http://localhost:5173`、`http://127.0.0.1:5173`），不在名单内的 `Origin` 返回 403；所有响应带 `Vary: Origin`，`Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges, Content-Type`，并支持 `OPTIONS` preflight。
- `media://localhost/<相对路径>` 只读协议：仅暴露 `media/` 下文件，拒绝越界与 symlink；支持单段 `Range`（206），单次响应内存上限 20 MiB，无 Range 且超限时返回首段并带 `Content-Range`，超出范围返回 416。
- `vault_scan` 仅返回 `.md`；跳过 `.` 开头的隐藏项、symlink、顶层 `media/`，深度上限取 `vault_constants.maxScanDepth`。
- `vault_list` 只列单层、跳过隐藏项与 symlink；`vault_rename` 目标已存在固定报 `E_INVALID_ARG`，不覆盖。CR-20261122-64：`vault_rename` 同时接受普通目录（同库内 `rename`，不动内容、不跟随内部 symlink），目录结果的 `bytes=0`、`sha256=""`；目标存在、源为 symlink/特殊文件、或目标位于源目录内部时失败并保留源目录；跨卷失败同样保留源目录，不做递归复制。

### recall（已注册 5 条；作用于当前库）

| 命令 | 请求 | 响应 | 可能错误 |
|---|---|---|---|
| `recall_status` | 无 | `RecallStatusDto { state, engine, dim, docsTotal, docsIndexed, staleDocs, builtAtMs, progress, error, modelAvailable, rebuildRequired }` | `E_NOT_FOUND` `E_IO` |
| `recall_build` | 无 | `RecallBuildDto { started, reason }` | `E_NOT_FOUND` |
| `recall_cancel` | 无 | `null` | 无 |
| `recall_search` | `{ query, limit? }` | `RecallSearchDto { results, tookMs, engine }`（`results` 为 `RecallEvidenceDto[] { chunkId, docPath, title, heading, snippet, score }`） | `E_NOT_FOUND` `E_RECALL_NOT_INDEXED` `E_RECALL_CORRUPT` `E_IO` |
| `recall_engine` | 无 | `RecallEngineDto { engine, dim, modelAvailable }` | 无 |

### history（CR-20261119-21 已注册 5 条；作用于当前库）

历史版本落在 `.workbench/history/documents/<docId>/<version>.md`（`docs/vault-format.md` §1，随仓库维护）。
`<docId>` 与 `<version>` **一律 ULID**（26 字符 Crockford Base32）：`createdAt` 由 ULID 时间戳解码；
不建 sidecar 元数据文件，`bytes` 取文件大小，`sha256` 仅在 `history_read` 时计算。
快照在 `vault_write` 覆盖前自动写入旧内容（仅对 frontmatter `id` 为合法 ULID 的文档；id 缺失 /
非 ULID → 无历史，跳过不报错）；5 分钟合并：距最新快照（ULID 时间戳）不足
`SNAPSHOT_MIN_INTERVAL_SECS = 300` 秒则跳过本次快照；`history_restore` 的强制快照不受限。
写入后按每篇 KEEP=20 / BUDGET=64MiB 淘汰最旧版本（至少留最新 1 个）。
watcher 与 backup 均跳过 `history/`，快照不产生 `vault://file-changed` 事件、不进备份。
`vault_write` 的快照为 best-effort：失败仅记录日志，不闩锁全库、不阻塞主写入。

| 命令 | 请求 | 响应 | 可能错误 |
|---|---|---|---|
| `history_list` | `{ docId }` | `HistoryVersionDto[] { version, createdAt, bytes }`（按时间升序） | `E_INVALID_ARG`（非 ULID docId）`E_IO` |
| `history_read` | `{ docId, version }` | `HistoryReadDto { docId, version, text, sha256, bytes, createdAt }` | `E_INVALID_ARG` `E_NOT_FOUND`（docId/version 不存在）`E_IO` |
| `history_restore` | `{ path, docId, version, expectedSha }` | `WriteDocDto { path, bytes, sha256 }`（同 `vault_write`） | `E_INVALID_ARG`（含 path↔docId 不一致 / `expectedSha` 与当前不符 / 目标非 `.md`）`E_READONLY` `E_PATH_ESCAPE` `E_RESERVED_PATH` `E_NOT_FOUND` `E_DISK_FULL` `E_IO` |
| `history_delete` | `{ docId, version }` | `{ deleted: boolean }` | `E_INVALID_ARG` `E_NOT_FOUND` `E_IO` |
| `history_purge` | `{ docId }` | `{ deleted: number }` | `E_INVALID_ARG` `E_IO` |

- `history_restore` 需 **path↔docId 一致**：读当前 `path` 的 frontmatter `id`，缺失 / 非 ULID /
  与请求 `docId` 不匹配 → `E_INVALID_ARG`；目标文件不存在 → `E_NOT_FOUND`——防止把 A 的版本写进 B
  的文档。恢复前强制快照当前内容（保证可撤销，不受 5 分钟合并限制）；快照失败中止恢复，当前文件不动。
- `history_list` / `history_read` 只读不持写闸门；`history_delete` / `history_purge` 持写闸门。

### import / replace / trash（P6 已注册 4 条；CR-20261120-29）

| 命令 | 请求 | 响应 | 可能错误 |
|---|---|---|---|
| `vault_import` | `{ sourcePath, targetDir, conflict: "skip"\|"rename" }` | `ImportDocDto { status: "imported"\|"skipped", path, bytes, sha }`（skipped 时 `path`/`sha` 为 `null`、`bytes` 为 0） | `E_READONLY` `E_INVALID_ARG` `E_PATH_ESCAPE` `E_RESERVED_PATH` `E_TOO_LARGE` `E_ENCODING` `E_DISK_FULL` `E_IO` |
| `vault_replace` | `{ items: [{ path, expectedSha, text }] }` | `ReplaceDocDto { status: "applied"\|"rolledBack"\|"partial", written, restored, failure, rollbackErrors }` | 预检失败（含 SHA 不符）返回 `E_INVALID_ARG`/`E_NOT_FOUND`/`E_TOO_LARGE` 等既有结构化错误，零写入；空 `items` 为 `E_INVALID_ARG` |
| `trash_list` | 无 | `TrashListDto { entries: [{ id, path, bytes, deletedAt }] }`（deletedAt 新到旧、再按 id） | `E_IO` |
| `trash_cleanup` | `{ ids }` | `TrashCleanupDto { removedIds, errors: [{ id, code, message }] }` | 空 `ids` 为 `E_INVALID_ARG`；单条失败只进 `errors` |

- `vault_import` 只接受常规、UTF-8、`.md` 源文件并复用文档大小上限；原始字节逐字节复制，不解析、不补写 frontmatter。`targetDir` 为库内相对目录（空串为库根），越界/反斜杠/保留路径拒绝。`skip` 遇到同名直接返回 skipped；`rename` 依次尝试 `name 2.md`、`name 3.md`…，写入使用 create-only，并发下名称突然出现则继续下一序号，绝不覆盖。
- `vault_replace` 在单个 `WritePermit` 内完成全部预检与提交：任一 path/大小/`expectedSha` 失配在首写前返回错误，零写入；每个文件仍走原子写、写前历史快照与 self-write 登记。第 N 次写失败时按逆序回滚已写文件，每次回滚以“新内容 SHA”为条件，防止覆盖回滚期间的外部改动。全部回滚成功返回 `rolledBack`，任一回滚失败返回 `partial` 并逐项列出 `rollbackErrors`。**不保证进程崩溃/断电时的跨文件原子性，不提供持久化崩溃日志**；前端收到 `partial` 必须显著列出未恢复路径并立即 `reconcilePaths`，禁止盲目重试。
- `trash_list` 只列 `.workbench/trash/<合法 ULID>/` 下同时具备有效 `meta.json` 与真实 `item` 的 Workbench 条目；meta-only 记录（系统废纸篓残留）不列出、也不删除系统回收站内容。该命令只读，不持写闸门，不按 retention 年龄过滤，启动 sweep 语义不变。
- `trash_cleanup` 重新验证每个 id 与目录边界，只删除本次列出的合法条目，逐项报告失败；不做全量清空。

### canvas（P4 已注册 2 条；`list_canvases` 扩展）

画布文件固定落在 `.workbench/canvas/<id>.canvas.json`；命令只按 `id` 定址，不接受路径参数。响应中的 `path` 是**相对库根的正斜杠路径**（如 `.workbench/canvas/c1.canvas.json`），不是绝对路径。`id` 白名单与 `E_BAD_ID` 见 §II。

| 命令 | 请求 | 响应 | 可能错误 |
|---|---|---|---|
| `list_canvases` | 无 | `CanvasEntryDto[]`：合法条目 `{ id, valid: true, path, bytes, modifiedMs }`；非法条目 `{ id, valid: false, reason, path, modifiedMs? }` | `E_IO` |
| `canvas_read` | `{ id }` | `ReadCanvasDto { id, path, text, bytes, sha256, modifiedMs }` | `E_BAD_ID` `E_NOT_FOUND` `E_TOO_LARGE` `E_ENCODING` `E_PERM` `E_READONLY` `E_IO` |
| `canvas_write` | `{ id, text, expectedSha?, backupV1? }` | `WriteCanvasDto { id, path, bytes, sha256, modifiedMs }` | `E_BAD_ID` `E_CONFLICT` `E_TOO_LARGE` `E_READONLY` `E_PERM` `E_BACKUP_FAILED` `E_DISK_FULL` `E_IO` |
| `canvas_rename` | `{ id, newId }`（CR-20261121-58） | `ReadCanvasDto { id, path, text, bytes, sha256, modifiedMs }`（新画布） | `E_BAD_ID`（含 newId）`E_NOT_FOUND` `E_INVALID_ARG`（目标已存在）`E_READONLY` `E_IO` |
| `canvas_restore_backup` | `{ id }` | `boolean`：`.v1.bak` 可用并完成恢复为 `true`；备份不存在、为空、为 symlink 或非普通文件为 `false` | `E_BAD_ID` `E_TOO_LARGE` `E_READONLY` `E_PERM` `E_DISK_FULL` `E_IO`；使用 `CanvasErrorPayload`，`currentSha` / `cause` 不出现 |

- `list_canvases` 的 `valid:false` 带 `id` / `valid` / `reason` / `path`（可含 `modifiedMs`）：`reason` 固定四值 `bad_id` / `symlink` / `not_regular_file` / `io_error`，`path` 只用于受控删除定位，**不带** `bytes` / `sha256` / `text`，且无效条目仍不可打开。实现只做一次 `symlink_metadata`，不读内容、不算 sha；单个非法条目不得使整个列表失败。合法条目在 P1 四键之外仅新增 `valid:true`，其余字段名、类型与顺序不变。
- 路径口径（逐命令）：`list_canvases[].path`、`canvas_read.path`、`canvas_write.path` 三者均为**相对库根的正斜杠路径**（如 `.workbench/canvas/c1.canvas.json`），**不是绝对路径**；`valid:false` 条目同样带真实相对 `path`，但不带 `bytes`。
- `expectedSha` 三态（`None` 只存在于 Rust 边界）：缺省 / `null` → 不校验，无条件创建或覆盖；`""` → 期望目标不存在（目标已存在即 `E_CONFLICT`）；hex → 与磁盘当前普通文件内容精确匹配（不符即 `E_CONFLICT`）。core 永不发送 `None`：未 `open` 直接 `save` 在本地被拒绝，正常路径只发 `""` 或该 id 最近一次已知 sha。
- `E_CONFLICT` 附 `currentSha`：磁盘存在版本时为该内容的 sha256；目标不存在时 Rust 不输出该键，core 归一为 `null`。调用方不得自动重试，应重新读取并重新裁决冲突。
- `backupV1` 缺省 `false`；`true` 时在写主文件前把旧内容备份到同目录 `<id>.canvas.json.v1.bak`（只增不删，已存在则保留首份），失败返回 `E_BACKUP_FAILED` + `cause`（`EACCES` / `ENOSPC` / `E_IO`），主文件不变。
- 写入顺序（`WriteGate` 内）：`expectedSha` 复核 → 备份（可选）→ 原子写主文件。主文件走 `write_atomic`（temp + fsync + rename + 目录 fsync），返回落盘后的 `bytes` / `sha256` / `modifiedMs`。
- 读：目标不存在、为 symlink 或非普通文件一律 `E_NOT_FOUND`（不跟随、不写穿）；超过 `MAX_DOC_BYTES`（16 MiB，先看 metadata 再看实读字节）为 `E_TOO_LARGE`；非 UTF-8 为 `E_ENCODING`。写：目标或画布目录为 symlink / 非普通文件按 `E_PERM` 拒绝。`modifiedMs` 为 Unix epoch 毫秒。
- 失败载荷：两命令均返回 `CanvasErrorPayload`（§II 例外）；`currentSha` / `cause` 不适用时键不出现，core 归一为 `null`。**Q1 口径：Rust wire 不出键；core 归一为 `null`；TS 消费方只见 `null`，不见 `undefined` 或缺键。**

### window（P0 已注册 1 条）

该命令早于 P1 契约，失败返回字符串而非 `ErrorPayload`，前端按字符串展示。

| 命令 | 请求 | 响应 | 可能错误 |
|---|---|---|---|
| `window_resize_frame` | `{ frame: { x, y, width, height } }` | 无 | 字符串（非有限值 / 超出合理范围 / 非正宽高 / 平台调用失败；宽高不足时钳制到最小尺寸） |

### frontend / onboarding（已注册 3 条）

`log_frontend` 是前端日志桥，不返回 IPC 错误；onboarding 标记落在应用级状态目录，不绑定 `vaultId`，新建或切换知识库不会重置。

| 命令 | 请求 | 响应 | 可能错误 |
|---|---|---|---|
| `log_frontend` | `{ level, message, stack? }` | `void` | 无错误返回；`error` / `warn` 分别记录，其余级别按 `info` |
| `onboarding_status` | 无 | `boolean` | 无（标记缺失、读取失败、JSON 损坏或 schema 不符均记录告警并返回 `false`） |
| `onboarding_mark` | 无 | `null` | `E_IO`（含权限 / 只读文件系统等未特判 I/O）`E_DISK_FULL`；另有 `E_INVALID_ARG` 序列化 / 缺父目录防御分支（当前固定结构与绝对路径通常不触发） |

### ai（T5b 已注册 7 条）

AI 配置（provider / baseUrl / allowInsecureHttp）不落盘，由前端每次调用随请求传入；密钥由 Rust 按 `{provider}:v1:{origin}` 写入本地文件 `<app_support_dir>/ai-keys.json`（持久，重启仍在），写入失败时降级到进程内存（8 小时）并在响应里带 `warningCode`。

| 命令 | 请求 | 响应 | 可能错误 |
|---|---|---|---|
| `ai_key_save` | `{ provider, baseUrl, allowInsecureHttp, key }` | `{ storage: "file"\|"memory", warningCode? }` | `E_AI_UNSUPPORTED_PROVIDER` `E_AI_INVALID_ENDPOINT` `E_AI_KEY_MISSING` |
| `ai_key_status` | `{ provider, baseUrl, allowInsecureHttp }` | `{ configured, keychainAvailable }` | `E_AI_UNSUPPORTED_PROVIDER` `E_AI_INVALID_ENDPOINT` |
| `ai_key_delete` | `{ provider, baseUrl, allowInsecureHttp }` | 无 | `E_AI_UNSUPPORTED_PROVIDER` `E_AI_INVALID_ENDPOINT` `E_AI_KEYCHAIN_DENIED` |
| `ai_test_connection` | `{ provider, baseUrl, allowInsecureHttp }` | `{ ok: true, models: string[] }` | `E_AI_*` |
| `ai_list_models` | `{ provider, baseUrl, allowInsecureHttp }` | `{ models: string[] }` | `E_AI_*` |
| `ai_chat_stream` | `{ request: { requestId, provider, baseUrl, allowInsecureHttp, model, messages: [{ role, content }] }, onEvent: Channel<AiChatEvent> }` | 无（流式，见 §III.1） | 首个 delta 前：`E_AI_*` `E_INVALID_ARG`；首个 delta 后：以 `error` 事件收尾 |
| `ai_chat_cancel` | `{ requestId }` | `{ cancelled: boolean }` | 无（未知 requestId 返回 `false`） |

- `provider` 只接受 `"ollama"` / `"openai-compatible"` / `"openai-compatible-local"`；其余一律 `E_AI_UNSUPPORTED_PROVIDER`。
- `openai-compatible-local` 面向本机/局域网 OpenAI 兼容运行时（oMLX、LM Studio、vLLM 等）：网段策略为 Local（放行回环与 RFC1918，仍拒绝 link-local / CGNAT / 保留段），Key 可选——有 Key 则携带 `Authorization`，没有也允许请求。公网 `openai-compatible` 的安全策略不变。
- 本地运行时（`ollama` / `openai-compatible-local`）的前端请求会在发送前按字符预算保留最近上下文（约 16000 字符，超出从最早轮次丢弃，最后一条用户消息始终保留），避免本地模型 prefill 超限；公网 provider 不裁剪。
- `ai_key_save.storage` 取值 `"file"`（持久，重启仍在）或 `"memory"`（落盘失败降级，仅本次运行）；降级时 `warningCode` 为 `E_AI_KEYCHAIN_DENIED`。
- `ai_key_status.keychainAvailable` 字段名保留（避免破坏契约形状），语义为「持久化存储（本地文件）可用」：文件模式为 `true`，纯内存降级为 `false`。
- `ai_key_delete`：内存项必删；持久化删除失败时返回 `E_AI_KEYCHAIN_DENIED`（不假装成功），删除不存在项幂等成功。
- `ai_chat_stream` 的 `requestId` 必须非空、≤128 字节、仅 `[A-Za-z0-9_-]`，且在途请求间唯一；不合法或重复返回 `E_INVALID_ARG`。

### library（T5b 已注册 4 条）

注册表 `libraries.json` 落在 `Application Support/Ember/`，库 id 复用库内 `.workbench/settings.json` 的 `vaultId`；切换是进程内热切换，无需重启，前端切库后自行重扫。

| 命令 | 请求 | 响应 | 可能错误 |
|---|---|---|---|
| `library_list` | 无 | `LibraryDto[] { id, name, path, current, available }` | `E_IO` |
| `library_add` | `{ path, name? }`（绝对路径） | `LibraryDto` | `E_INVALID_ARG`（重复 / 嵌套 / 非绝对）`E_NOT_FOUND` `E_IO` `E_DISK_FULL` |
| `library_remove` | `{ id }` | `LibraryDto[]` | `E_INVALID_ARG` `E_NOT_FOUND` `E_IO` `E_DISK_FULL` |
| `library_current` | `{ id }` | `{ library: LibraryDto, identity: VaultIdentityDto }` | `E_NOT_FOUND` `E_INVALID_ARG` `E_DISK_FULL` `E_IO` |

- `library_add` 只登记、不切换；目录不存在返回 `E_NOT_FOUND`，同一路径已注册或两库目录互相嵌套返回 `E_INVALID_ARG`。
- `library_remove` 只删注册项，不动磁盘任何文件；移除当前库固定 `E_INVALID_ARG`。
- `library_current`：新建会话 → 落盘 → 换 Slot → 显式释放旧 Slot（先排空写闸门，再停监听、放库锁）；落盘失败不改内存态。切库成功后前端应自行重扫。
- 启动失败页的「切换库」复用 `library_list` + `library_current`，成功后由前端重建内核并重新走启动流程；不新增 IPC 命令。
- `LibraryDto.available` 表示该目录当前是否存在；不可用的库仍保留在列表中，可移除但不建议切换。

### translate（CR-20261120-36 已注册 1 条；CR-20261120-39 补录契约；CR-20261121-50 双线路竞速）

联网翻译不依赖 AI Key：Rust 直接请求公开翻译端点（Google 与 MyMemory；首段真实任务竞速，单次任务内黏性首选并失败回退），不读密钥、不落盘、不经过 AI 配置。错误载荷与共享 `ErrorPayload` 同形（`TranslateErrorPayload { code, message }`）。

| 命令 | 请求 | 响应 | 可能错误 |
|---|---|---|---|
| `translate_online` | `{ text, targetLang, onEvent: Channel<TranslateEvent> }` | `string`（全文兜底；段落间 `\n\n` 连接，已 trim；展示以 segment 成对事件为准） | `E_TRANSLATE_EMPTY` `E_TRANSLATE_TOO_LONG`（含段数超 500）`E_TRANSLATE_LANGUAGE` `E_TRANSLATE_NETWORK` `E_TRANSLATE_HTTP` `E_TRANSLATE_INVALID_RESPONSE` |

- `text` 先 trim 再校验：空串返回 `E_TRANSLATE_EMPTY`；超过 200,000 字符返回 `E_TRANSLATE_TOO_LONG`。
- `targetLang` 白名单（中文名与语言码均接受）：`中文`/`zh`/`zh-CN`、`英文`/`en`、`日文`/`ja`、`韩文`/`ko`、`法文`/`fr`、`德文`/`de`、`西班牙文`/`es`；其余返回 `E_TRANSLATE_LANGUAGE`。
- 长文按段落规划对照翻译段（CR-20261121-42）：以空行为界分段，段内保留单换行；超过 1,800 字符的超长段落按句切到 1,800；**段数上限 500**（超出返回 `E_TRANSLATE_TOO_LONG`，message 注明段数上限）。Google 每个规划段请求一次；MyMemory 把该段再切小（450 字符）并顺序请求，子段共享段落序号，完整段译文以 `\n` 连接。单请求超时 30 秒，网络错误等待 500ms 后重试一次。
- 选路（CR-20261121-50）：每次命令仅对第一个规划段并发请求两条线路，以**完整译完该段**的首个成功响应为胜者；一路先失败则等待另一路，双败返回 Google 错误。后续段只请求首选线路，首选失败时回退另一线路，回退成功即切换后续首选，双败仍返回 Google 错误。首选仅保存在单次命令调用的局部状态中，不跨任务持久化；竞速成功的另一 Future 被丢弃，不发送额外测速请求。
- `onEvent` 事件（CR-20261120-40 引入、CR-20261121-41/42/43 演进为 tagged union，best-effort、不保证送达）：`{ type: "progress", done, total }` 报进度（首事件 `{0, 总段数}`；每完成一次**胜线**端点请求 `done` 递增；MyMemory 以多个子段完成时按子段数上调 `total`；`done`/`total` 只增不减）；`{ type: "segment", index, source, text }` 每译完一个胜线片段即成对推送——`index` 是所属段落序号（从 0 起，超长段落切分的子段共享同一序号），前端把 `text` **内联到阅读视图对应段落下方**（对照翻译，不集中成块、不重复原文）。只有完整成功的线路结果会提交事件，竞速败者和失败尝试（含其部分结果）不上屏。
- 分段口径由前端传入的正文决定：前端剥离 frontmatter 后按空行分段（围栏感知——代码/公式围栏内空行不切断段落），Rust `plan_segments` 与前端展示层使用同一算法与测试向量。
- 逐段推送不改变兜底语义：命令 resolve 的全文（段落间 `\n\n` 连接）是最终结果的兜底；前端展示以 `segment` 成对事件为准。取消仅前端丢弃结果，Rust 不中断已发起的请求；已送达的 segment 保留在界面上。
- 端点为公网 `https://translate.googleapis.com` 与 `https://api.mymemory.translated.net`；翻译内容以明文出网，含敏感内容的文档建议改用本地 AI 端点（前端 UI 已区分两种模式）。

### fetch（M3 已注册 1 条）

`web_fetch` 只做「受控取字节」：HTML→Markdown 属于业务格式转换，留在 TS；Rust 强制 SSRF、大小与编码策略，前端无法绕过。

| 命令 | 请求 | 响应 | 可能错误 |
|---|---|---|---|
| `web_fetch` | `{ url }` | `WebFetchDto { url, status, contentType, text, bytes, truncated }` | `E_FETCH_INVALID_URL` `E_FETCH_BLOCKED_HOST` `E_FETCH_REDIRECT` `E_FETCH_TIMEOUT` `E_FETCH_TOO_LARGE` `E_FETCH_HTTP` `E_FETCH_NETWORK` `E_FETCH_TYPE` `E_ENCODING` |

- `url` 必须是 `https`，且不得内嵌 userinfo；其余协议 / 无 scheme 一律 `E_FETCH_INVALID_URL`。
- SSRF：手动重定向（`redirect(Policy::none())` + 循环），**每一跳**重新解析 DNS、校验 IP，并用校验后的地址钉死连接（保留域名做 SNI / Host）；回环、私网、link-local、组播、未指定与保留段全部拒绝。任一跳解析到被禁地址即 `E_FETCH_REDIRECT`（首次 URL 则为 `E_FETCH_BLOCKED_HOST`）。
- 重定向最多 5 次，禁止跨协议；`no_proxy()`，不发送 Cookie，UA 固定 `Ember/<version>`。
- 总超时 15s（连接 + 重定向 + 读取）；流式读取，解压后累计超过 10 MiB 立即中止并 `E_FETCH_TOO_LARGE`，**不返回 DTO**。
- `content-type` 白名单：`text/html`、`application/xhtml+xml`、`text/plain`、`text/markdown`；二进制直接 `E_FETCH_TYPE`。
- charset 只看 HTTP 头：显式非 `utf-8`/`utf8` → `E_ENCODING`；缺失按 UTF-8 解码，非法序列同样 `E_ENCODING`；不读 HTML `<meta charset>`，解码前剥离 UTF-8 BOM。
- `truncated` 仅为契约稳定保留：Rust 不设额外文本上限，恒为 `false`；`AI_RUN_MAX_CHARS` 截断由前端 runner 负责（不进 DTO）。
- 调用点：`web_fetch` 的唯一直接 `invoke` 在 `src/data/app-api.ts`（IPC 收口适配层）。该层是允许直接 `invoke` 的收口点，不在 `gate:ipc-chokepoint` 的扫描范围（此门禁只保证 `src/**` 除 `data/` 外零直接 `invoke`，当前 0 处）；命令名与 TS 映射的一致性由 `gate:command-registry`（`lib.rs` 注册 ↔ `IpcCommandMap`）与 `tsc` 兜底。因此 `scripts/gates/ipc-allowlist.json` 不含 `web_fetch` 属预期，不要补登记（补了会判「白名单过期」）。

### III.1 流式对话通道契约（`ai_chat_stream`）

`onEvent` 是 `Channel<AiChatEvent>`，事件以 `type` 区分，字段 camelCase：

| type | 负载 | 含义 |
|---|---|---|
| `delta` | `{ type: "delta", requestId, text }` | 一段增量文本，按到达顺序推送 |
| `done` | `{ type: "done", requestId }` | 正常结束，之后不会再有事件 |
| `error` | `{ type: "error", requestId, code, message }` | 已产生过 delta 后的失败，之后不会再有事件 |

- 首个 delta 之前的失败（端点非法、缺密钥、鉴权/网络/状态码错误）直接以命令 `Err(ErrorPayload)` 返回，不推 `error` 事件。
- 首个 delta 之后的失败推一条 `error` 事件并以命令 `Ok(())` 返回；`code` 取自 §II。
- 取消：`ai_chat_cancel` 置位令牌并立即移除登记项，返回 `true`；流在 250 ms 内退出，已产生 delta 时推 `error { code: "E_AI_CANCELLED" }`。
- 清理：正常结束、用户取消、窗口销毁三条路径都会移除登记项；`Channel::send` 失败视为前端已断连，只取消并清理，不会 panic。
- 窗口 `Destroyed` 时，该窗口全部在途流被取消；窗口销毁路径不得 panic。

## IV. 媒体判型白名单（P1 已填充）

| 类型 | 扩展名 | magic bytes / 判定 | 上限 |
|---|---|---|---|
| image | jpg | `FF D8 FF` | 20 MiB |
| image | png | `89 50 4E 47 0D 0A 1A 0A` | 20 MiB |
| image | gif | `GIF87a` / `GIF89a` | 20 MiB |
| image | webp | `RIFF` + `WEBP`（offset 8） | 20 MiB |
| image | avif | ISO-BMFF `ftyp`，brand `avif` / `avis` | 20 MiB |
| image | heic | ISO-BMFF `ftyp`，brand `heic` / `heix` / `hevc` / `hevx` / `mif1` / `msf1` | 20 MiB |
| audio | mp3 | `ID3` 或 `FF Ex` / `FF Fx` 帧同步 | 500 MiB |
| audio | wav | `RIFF` + `WAVE`（offset 8） | 500 MiB |
| audio | flac | `fLaC` | 500 MiB |
| audio | m4a | ISO-BMFF `ftyp`，brand `M4A ` / `M4B ` | 500 MiB |
| audio | ogg | `OggS` | 500 MiB |
| video | mp4 | ISO-BMFF `ftyp`，brand `isom` / `iso2` / `iso5` / `iso6` / `mp41` / `mp42` / `avc1` / `dash` | 500 MiB |
| video | mov | ISO-BMFF `ftyp`，brand `qt  ` | 500 MiB |
| video | m4v | ISO-BMFF `ftyp`，brand `M4V ` / `M4VH` / `M4VP` | 500 MiB |
| video | webm | EBML `1A 45 DF A3` | 500 MiB |

- 只认内容，不认扩展名；最终落盘扩展名取判型结果（源文件叫 `photo.PNG` 也写 `.png`）。
- SVG、未知格式、伪装扩展名一律 `E_MEDIA_TYPE`；超过上限在读取前即 `E_MEDIA_TOO_LARGE`。
- `ftyp` 家族先读 major brand，再扫兼容 brand 列表；同族歧义按上述 brand 表优先，不做扩展名兜底。
