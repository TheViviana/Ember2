# Ember 2.0 全量重写方案（v2.0 基线 · 历史文档）

> 入库说明（2026-12-22）：本文件由原根目录 `PLAN.md` 去敏后移入仓库，保留 2026-11-15 定稿原文作为历史基线；其中已生效的硬性约束已提炼到 [contract.md](contract.md) §0，当前进度与里程碑见 [roadmap.md](roadmap.md)。新变更不再修改本文件，改走契约与规格流程（见 [AGENTS.md](../AGENTS.md)）。

> 定稿日期：2026-11-15。本文件是重写的唯一方案源，**写死**；实现过程中改方案必须先改本文件并经用户确认。
> 用户已批准的全部决策见 §0；执行纪律见 §11；未来功能预留位见 §10。
> 旧仓库（已封存，仅本地只读参考）的旧版诊断结论（A1~A7 推倒 / B1~B6 简化 / C1~C10 保留）已并入本方案各节。

---

## 0. 已确认决策（用户拍板，不再讨论）

| # | 决策 |
|---|---|
| D1 | 全部推倒重写，新建独立仓库（本仓库 Ember2），旧仓库封存只读参考 |
| D2 | 技术栈：Tauri 2 + Rust + React 19 + TypeScript + Vite + pnpm workspace |
| D3 | 数据格式：保留明文 `.md` + frontmatter id + `.workbench/` + `media/`，直接打开旧库 |
| D4 | 产品定位：**画布为中心**，画布是主工作区 |
| D5 | 画布形态：ComfyUI 式**端口连线**（严格端口制、固定方向 out→in、v1 固定 1入1出、组不连线；数据流执行为远期预留） |
| D6 | 文档编辑：**浮窗编辑器保留但彻底重做**（WindowManager；痛点：多窗管理混乱、布局/几何问题） |
| D7 | 视觉：保留现有 Futuristic 黑底设计语言（tokens.css/global.css/字体/图标已迁移） |
| D8 | 功能：现有全部功能保留 + 本方案新增项（媒体库/快捷键/多库/自动更新） |
| D9 | AI：面板先行，架构上预留画布节点化 |
| D10 | 用户定位：自用 + 对外发布（PolyForm 非商用），版本 **1.0.0** 起；bundle identifier 沿用 `app.ember.desktop`（直接覆盖安装旧版，TCC/钥匙串身份沿用） |
| D11 | 库规模未定 → 按中库设计（500~5000 篇），架构留大库余量（增量索引、虚拟化渲染） |
| D12 | 状态管理：zustand 仅 app/features 层；core 层用实例字段+事件；禁模块级可变导出 |
| D13 | Git：首个 commit 直接进 main；GitHub 新仓库 `TheViviana/Ember2` |
| D14 | 补充要求三件套：§9.1 双向秒级同步、§9.2 拖拽全覆盖、§9.3 快捷键板块 |
| D15 | 硬性检查三项：§9.4（异步回调丢失+写权限校验 / 依赖漏洞 / 异常场景数据安全） |

## 1. 架构总览

```
Ember2/
├── PLAN.md                    # 本文件（唯一方案源）
├── docs/                      # contract.md（唯一契约）、vault-format.md、canvas-format.md、ui-spec.md、phase-0-report.md（一页化当前状态）
├── packages/
│   ├── doc-model/             # 纯逻辑：ULID/路径/frontmatter/wikilink/markdown 管线（无 IO、Result 仅限内部）
│   └── canvas-format/         # 画布文件格式 v2（端口连线 schema + v1 自动升级）
├── src/
│   ├── core/                  # TS 核：显式 EmberCore 实例，禁模块级可变单例
│   ├── canvas/                # 画布引擎：CanvasEngine 单交互状态机
│   ├── windows/               # WindowManager：浮窗唯一管理者
│   ├── editor/                # CodeMirror 编辑器挂载物（被窗口挂载，不自管几何）
│   ├── features/              # ai/ media-library/ collect/ replace/ import/ backup/ health/ tools/ settings/
│   ├── data/                  # IPC 适配层（唯一可 import @tauri-apps/api 的层）
│   └── app/                   # App 壳、启动流、布局路由、zustand store
├── src-tauri/                 # Rust：存储核 + 原语 IPC（只做「开/读/写/删/列/听」）
├── tests/                     # node --test（无第三方框架）
├── scripts/gates/             # 三个门禁脚本：bans / layers / mutable-exports（依赖审计走 package.json 的 audit:deps / audit:cargo）
└── .github/workflows/         # CI：push/PR 全量跑 pnpm check（macOS runner）
```

### 1.1 分层规则（唯一保留的门禁，写死）

1. `gate:bans`（扫描 .ts/.tsx/.mjs/.mts/.cts/.rs）：禁 `any` 全形态（`: any`/`as any`/`<any>`/`any[]`/`any>`/`type X = any`）、`@ts-ignore`/`@ts-expect-error`/`@ts-nocheck`、`eslint-disable`、Rust `#[allow]`/`#![allow]`/`#[expect]`/`#![expect]`、`TODO/FIXME/HACK` 注释；门禁脚本自测于 `tests/gates.test.ts`（夹具字面量拼接构造，测试文件本身不得自排除）；
2. `gate:layers`：依赖方向 `app → features → core → packages`；`core`/`packages` 禁 import react/react-dom/zustand/@tauri-apps；`packages` 之间禁止互相引用；**`features` 禁止越层直引 packages（须经 core）**；`canvas` 仅允许直引 `canvas-format`（P4，§7），`windows`/`editor` 禁直引 packages；`data` 禁引 features/app；**zustand 仅 app/features 可引（D12，其余全部 src 层禁引）**；`@tauri-apps/*` 仅 `src/data` 可引；**`app` 为组装根，可引任意下层（含 packages 直引）**；`#` 别名与 `@ember/*` 以 package.json imports 为唯一权威源（layers 动态读取，未登记别名 fail-closed）；
2b. `gate:mutable-exports`：禁模块级可变导出（export let/var；export const 以 new Map/Set/Date 或数组/对象字面量初始化；Object.freeze 字面量放行、freeze(new Map) 仍拦）——I11/D12 的门禁落地（P0 即拦截）；
2c. `gate:rust-module-deps`：扫描 `src-tauri/src` 的 `crate::` / 可还原 `super::` / `use` 分组及表达式路径，按 `scripts/gates/rust-module-deps-allowlist.json` 校验 Rust 跨顶层域依赖；未登记方向或窄目标、过期规则、重复/损坏配置均失败。普通错误与 DTO 可按域冻结方向，`recall→vault`、`ipc→vault`、`ai→vault`、`net→ai` 及 `crate-root→ai/recall` 等关键边按具体路径前缀窄化；同域内部依赖不限制，`generate_handler!` 注册参数区由 `command-registry` 单独负责；
3. `audit:deps`：`pnpm audit --audit-level=high` + `cargo audit`（P1 起），高危漏洞未修复不得通过任何复检。

旧 8 个门禁中 size/csp 登记表/compat/alias-drift/offline/runtime-network/selftest 全部砍掉。

### 1.2 TypeScript 严格度（B4 已确认）

`strict` + `noUncheckedIndexedAccess` + `noUnusedLocals/Parameters` + `verbatimModuleSyntax`；**砍掉 `exactOptionalPropertyTypes`**。

## 2. Rust 侧设计（边界收缩）

- **IPC 全部 serde 强类型 JSON**：正文 UTF-8 字符串直接传（不再 base64 分块）；媒体二进制走 `media://` 自定义协议流式读取。
- **常量单源下发**：16MiB 正文上限、20MiB 图上限、500MiB 音/视频上限、KEEP=20、BUDGET=64MiB、trash 暂存 7 天、清扫周期等只在 Rust 定义，启动时 `vault_constants` 一条命令下发，前端不手写数字。
- **watcher 用 notify crate**（macOS FSEvents，debounce 500ms），事件载荷强类型，不再自制轮询。
- **保留并迁移**（C2/C4/C6/C8）：write_atomic（temp+fsync+rename+目录 fsync）、路径越界防护（逐段 symlink 探测+保留名黑名单）、库锁+失效认领+只读观察者、备份 staging+sha256 双向复核。删除语义按 §9.6 新规。
- **AI 传输层**（C7 原样重写）：SSRF 防护（端点白名单校验/DNS 钉死/拒重绑定）、macOS 钥匙串（失败降级内存 TTL 8h）、字节级 SSE/NDJSON 解析、Tauri Channel 推流、requestId 取消。
- **媒体存储**（§9.5）：`media/image|audio|video` 按类型分目录，内容寻址不变；旧平铺 `media/` 兼容读取；magic bytes 判型（图像沿旧规含 AVIF ISO-BMFF 解析；音视频按 ftyp/ID3/RIFF/OggS/FLAC 魔数判型）；配额软上限沿旧机制。
- 命令清单（约 32 条）：vault（identity/constants/read/write/remove/rename/list/scan/list_canvases/stat）、media（list/delete/save）、machine（ui_read/ui_write/ai_read/ai_write）、backup（destination/export/inspect）、window（resize_frame）、ai（key_save/key_status/key_delete/test_connection/list_models/chat_stream/chat_cancel/translate_public）、library（list/add/remove/current）。
- `vault_purge` 无前端入口（仅内核回滚内部用）。

## 3. 画布引擎（D4/D5）

### 3.1 CanvasEngine 单交互状态机

一个 `CanvasEngine` 类拥有：viewport（缩放 0.05–8 / 平移）、selection、hover、连线草稿、手势阶段、撤销栈。所有 DOM 事件只进状态机；渲染层是状态机的纯函数投影（transform + 可见节点集合，transform 合成层动画，60fps）。删除旧架构 view-store/signal/capture/clipboard 四套中间载体。空格/中键平移、空白拖拽框选、网格吸附、双击自由文本就地编辑、⌥拖复制，全部走状态机单实现。

### 3.2 端口连线规则（写死）

- 节点五类：文档、**媒体（`kind: image|audio|video`，见 docs/canvas-format.md）**、自由文本、组、`ai`（预留槽位，P6 不实现渲染）；音频/视频即媒体节点的 kind。
- 每节点默认输入端口（左）与输出端口（右）各 1；`Port { id, dir: 'in'|'out', name? }`（name 字段预留，v1 恒空）。
- 连线从端口拖到端口生成；两端必须 out→in（out 为源）；同两端口间不重复；同一输出可分叉多条、同一输入可汇入多条；组不参与连线。
- 连线数据 `{ id, from: {nodeId, portId}, to: {nodeId, portId}, label?, flow? }`——`flow` 为远期数据流预留字段。
- 视觉：1.5px 贝塞尔、胶囊标签沿旧 token；端口新增 `--ember-port-*` token 组（idle/hover/active/连线中）。

### 3.3 画布文件格式 v2（packages/canvas-format）

- `.workbench/canvas/<id>.canvas.json`，`schemaVersion: 2`，节点/边带端口字段；`document.ts` 以 inspection 单规则源产出结构化 issues 与只读投影，`validate.ts` 只包装同一结果，`mutate.ts` 复用同一门禁执行六类可逆命令与整批 inverse（id 唯一、端口存在、out→in、同端口对唯一、组与路径约束；坏条目只从投影隔离且原文保留，R8 整幅只读）；zoom 为 viewport-only，实现范围 0.05–8，不参与文件校验；v1→v2 升级维持 Backlog，不提供 `upgrade.ts`。

### 3.4 撤销栈（§9.10 默认项）

CanvasEngine 经 controller 使用统一可逆命令栈（move/addNode/removeNode/addEdge/removeEdge/updateNode 等原子操作成组），⌘Z/⇧⌘Z；undo 直接整批重放已按逆序排列的 inverse，redo 按原序重放原命令；历史跨画布不共享。

## 4. WindowManager（D6）

- 唯一拥有：窗口列表、z 序、几何（含屏幕边界约束）、平铺/层叠布局算法（一键整理，可绑快捷键）、批量最小化/关闭、打开动画。
- 编辑器、AI 面板、媒体库、图片大图都是「挂载到窗口的内容组件」，自身不自管几何。
- 位置记忆收敛到 WindowManager 一处（按内容类型默认几何 + 用户记忆几何）。
- **浮窗默认位置（UI 规范第 11 条）**：默认水平居中、垂直按顶部 45% / 底部 55% 偏移（略高于几何中线），超出视口按视口尺寸钳制；圆角/阴影/描边遵循 docs/ui-spec.md 第 1、3、4 条。
- 保存三态明确显示：已保存 / 保存中 / 待保存（n 处未落盘）；关窗统一 flush 显示进度；冲突副本窗口顶部横幅 + 一键查看。
- 异常退出恢复（§9.10）：下次启动检测未 flush 变更（history 末版 vs 磁盘 hash），列出提示逐条恢复或放弃。

## 5. 启动流程（A5）

1. `vault_identity` + `vault_scan` 一次返回全部元数据（路径/id/title/摘要）；
2. 界面立即可交互（文档列表、画布清单、媒体库清单用扫描元数据渲染）；
3. 全文索引/链接图后台增量构建，状态栏显示进度；索引未就绪时搜索降级为标题/标签/别名匹配并注明「全文索引构建中」；
4. watcher 就绪后接管外部变更（秒级同步，§9.1）。

## 6. 分阶段实施（写死 · 每阶段复检通过才进下一阶段）

| 阶段 | 内容 | 复检标准（全绿才过关） |
|---|---|---|
| **P0 仓库骨架** | 本文件 + 契约/格式文档骨架 + workspace/tsconfig/eslint/vite/tauri 脚手架 + tokens/global.css/字体/图标迁移 + 最小可运行窗口 + bans/layers 门禁 + `check:rust`（cargo check/test/audit 一键链）+ smoke 测试 | `pnpm check` 全绿（含 Rust 侧）；`pnpm audit` 无 high/critical；`cargo audit` 无漏洞；`pnpm tauri dev` 空窗口可跑；git 首提交 |
| **P1 Rust 存储核** | vault 全套（open/lock/paths/atomic/trash §9.6/media §9.5/backup）+ notify watcher + serde IPC + vault_constants + ai/ 迁移 + cargo audit 接入 + **Info.plist 补齐桌面/下载/外置盘 TCC 文案（用户裁决随 P1）** | `cargo test` 全绿；cargo audit 无 vuln；真旧库实测：打开/读/写/删（系统回收站）/备份/外部改文件事件 ≤1s；旧平铺 media 可读 |
| **P2 TS 核** | EmberCore 实例（doc-store ≤400 行：hash 校验+冲突副本+单写队列；history 默认开可关；settings；后台增量索引；事件总线）+ 内存 Vault fake 对齐 Rust 行为 | `pnpm test` 全绿；§9.1 验收：外部改/删/建 ≤1s 界面同步；磁盘逐字节符合预期 |
| **P3 应用壳** | 启动流程 §5、窗口 chrome（交通灯/拖拽/8向缩放）、文档列表/面板框架、画布↔面板切换、设置页、**多库切换 §9.7** | 真库启动 <1.5s 可交互；关窗 flush 不丢数据；库切换安全无残留锁 |
| **P4 画布引擎** | §3 全部：状态机、渲染、端口连线、手势、撤销栈（v1→v2 升级递延至 ⑬，见 CR-20261117-06） | 60fps 拖拽/缩放实测；v1 画布拒绝打开报 E_UNSUPPORTED_VERSION 且不改写字节（⑬ 挂 Backlog，CR-20261117-04 §11.1）；连线规则 §3.2 逐条演示 |
| **P5 浮窗编辑器** | WindowManager + CodeMirror 挂载 + 保存三态 + 关窗 flush + 异常退出恢复检测 | 多窗开/关/切换/平铺/层叠流畅；断电级退出不丢已显示保存的内容 |
| **P6 功能迁移** | AI 面板、**媒体库浮窗+音视频三处播放 §9.5**、收集箱、全局替换、导入、备份 UI、健康面板（trash 存量提示）、历史面板、番茄钟+白噪音、⌘K 命令面板、**快捷键板块 §9.3**、**拖拽全覆盖 §9.2**（实施前发完整清单给用户逐项确认） | 逐功能对照旧版验收清单；拖拽清单逐项演示；音视频三处播放实测 |
| **P7 收尾** | 审计（对照 A1~A7 逐条验证已消除）→ 死代码清理 → 复检 → **硬性检查三项 §9.4** → **自动更新 §9.8** → universal dmg 签名打包 → GitHub Ember2 推送 + v1.0.0 release（debug 重打包签名变化会致 TCC 反复弹授权：统一打包脚本）。UI 主题精修与浅色主题不在 P7（递延 v1.1，CR-20261119-01） | `pnpm check` + `cargo test` + 双 audit 全绿；§9.4 报告出具；真机安装验证；updater 签名验证通过 |

## 7. 每阶段文件级任务清单（写死）

### P1（src-tauri/src/）
`vault/{mod,paths,atomic,lock,trash,media,backup,watch,identity,constants}.rs` + `ipc/{dto,error}.rs` + `ai/{config,endpoint,dns,client,sse,keychain,public_translate,error}.rs` + `library.rs`（多库） + `lib.rs/main.rs`（命令注册）。测试：`src-tauri/src/vault/tests.rs`（atomic 落盘字节/锁竞态/trash 失败降级/media 判型拒绝/越界路径）。

### P2（src/core/ + packages/doc-model/）
doc-model 迁移重写：`ids/ulid/path/frontmatter/summary/links/markdown/{pipeline,split,extract}`。core：`core.ts`（EmberCore 实例装配）、`store.ts`、`history.ts`、`settings.ts`、`index.ts`（后台增量 + CJK 二元组分词）、`events.ts`、`errors.ts`。tests：`tests/core/*.test.ts` + `tests/kernel/fakes.ts`（内存 VaultPort）。

### P3（src/app/ + src/data/）
`app/{main.tsx,App.tsx,boot.ts,splash}`、`app/chrome/{Topbar,WindowControls,resize,drag}`、`app/panels/{DocumentList,StatusBar}`、`data/{bootstrap,vault-port,media-port,machine-port,window-port,library-port}`、`features/settings/`（含 §9.3 快捷键板块框架）。zustand 仅 `app/stores/`。

### P4（src/canvas/ + packages/canvas-format/）
canvas-format：仅保留版本/schema 常量源（`CANVAS_FORMAT_VERSION` / `CANVAS_SCHEMA_VERSION`）；`types/validate/document/upgrade/mutate` 递延至 ⑬ 独立 CR（CR-20261117-06）。canvas：`engine.ts`（状态机）、`render/{layer-node,layer-edge,layer-port,layer-marquee,grid}`、`gestures.ts`、`undo.ts`、`CanvasView.tsx`。tests：undo 纯逻辑（格式升级/校验随 ⑬ 落地）。

### P5（src/windows/ + src/editor/）
windows：`manager.ts`（几何/z序/平铺/层叠/记忆）、`WindowFrame.tsx`、`focus.ts`。editor：`EditorView.tsx`（CodeMirror 6 装配）、`save-phases.ts`、`wiki-link/completion/outline/cm-theme`。tests：manager 几何纯函数/保存状态机。

### P6（src/features/）
`ai/{panel,proposal,context,translation,use-chat}`、`media-library/{LibraryWindow,thumbnails,preview-audio,preview-video}`、`collect/`、`replace/`、`import/`、`backup/`、`health/`、`history/`、`tools/{pomodoro,audio-engine}`、`commands/{bus,palette,bindings}`、拖拽层 `src/app/dnd/`（统一 drag-drop 协议：drag payload 类型 + 各落点 handler）。

### P7
`scripts/release/`（打包签名脚本）、updater 配置（tauri updater 插件 + 生成签名密钥）、`docs/audit-p7.md`、发布产物校验清单。

## 8. 已知注意事项（沿旧仓库经验）

- debug 重打包签名变化 → TCC 反复弹授权；发布统一打包脚本（P7）。
- CSP 沿用「script-src 'self' + 编译期固定内联样式 sha256 + 固定 nonce」（CodeMirror style-mod 约束），写成一条普通测试而非门禁脚本。
- media 白名单不含 SVG、magic bytes 判型等安全设计不变。
- 数值常量只在 Rust（§2 单源下发）。
- `data-tauri-drag-region` 与自实现缩放沿旧方案（tao 0.37 `startResizeDragging` 不可用）。

## 9. 补充要求（用户 2026-11-15 追加，与 §0 同级效力）

### 9.1 知识库双向实时同步（唯一真相源硬性化）
磁盘库是唯一真相源，软件是真相的实时视图，双向秒级同步，永不产生第二套内容。外部改磁盘 ≤1 秒反映到界面（notify+防抖）；软件改动原子写回；禁止导入副本/镜像/缓存正文。验收（P1/P2）：外部改/删/建 ≤1s 界面更新；软件写入后磁盘逐字节符合预期。

### 9.2 拖拽全覆盖
初步清单（P6 实施前发完整清单给用户逐项确认）：Finder→画布（.md→文档节点/图片→入库+节点/其它→收集箱）、Finder→文档列表（导入）、文档列表→画布（生成节点）、画布内（拖动/框选拖动/端口拉线/⌥复制）、编辑器（拖图插入/拖选区到画布）、收集箱（拖文本/链接/文件）、窗口（标题栏拖动/8向缩放）、浮窗（移动/缩放/标题对调）、媒体库浮窗拖出应用（画布→媒体节点、编辑器→嵌入引用）。

### 9.3 设置「快捷键」一级板块
全命令键位展示+搜索；可改键，冲突检测阻止保存；持久化到机器状态；支持恢复默认。

### 9.4 硬性检查三项（每阶段复检 + P7 全量检查，缺一不通过）
1. **异步回调静默丢失**：排查 AI 流回调/watcher 事件/IPC 拒绝/Promise rejection 是否有吞错无反馈；每处磁盘写入必须有权限校验与失败显式上报，禁止静默忽略写失败。
2. **第三方依赖漏洞**：`pnpm audit --audit-level=high` 与 `cargo audit` 每阶段必跑；已知未修复高危漏洞不得发布；结果写入复检报告。
3. **异常场景数据安全**：笔记文件损坏 / 磁盘空间不足 / 写入中断——写入前磁盘空间预检；损坏文件不静默覆写（只读降级+健康面板提示）；history/backup/.v1.bak 恢复路径逐项验证；有数据丢失风险即不通过。

### 9.5 媒体：图像/音频/视频一等公民
图像沿旧规（jpg/png/webp/gif/avif/heic，20MiB，不收 SVG）；音频 mp3/wav/flac/m4a/ogg、视频 mp4/mov/webm/m4v，单文件 500MiB；magic bytes 判型。`media/image|audio|video` 分目录内容寻址；旧平铺 media 兼容读，整理迁移仅健康面板手动触发。媒体库浮窗（分类展示/内预览/播放/拖出应用）。播放三处：画布节点内、文章 `![[…]]` 内联、媒体库内。WKWebView 视频解码以 h264/aac mp4/mov 为主，webm 尽力支持（P6 实测标注）。

### 9.6 删除语义（取代旧三级降级）
删除默认直达 macOS 系统回收站；先检查失败（TCC 拒绝/卷不支持）才落库内 `.workbench/trash/<ULID>/` 暂存，7 天自动清扫；旧库存量 trash 只在健康面板提示，不自动处理。

### 9.7 多库切换
窗口内管理库列表（添加/移除/切换）；切换走安全关库流程（flush→释放锁→开新库→重载），不重启应用；「库列表+当前库」存库外机器状态；机器状态按 vaultId 隔离。

### 9.8 自动更新
Tauri 2 updater 插件 + GitHub Releases 分发 + 更新签名验证；设置「检查更新」+ 启动静默检查（可关）。

### 9.9 历史版本
保留（每篇 20 版 / 64MiB 预算），默认开启，设置可一键关闭。

### 9.10 默认执行项
画布可撤销栈（P4）；异常退出后下次启动检测未落盘变更并提示恢复（P5）。

### 9.11 UI 界面规范（用户 2026-11-15 提供，绑定 P3~P6 全部界面代码）

11 条硬性约束成文于 `docs/ui-spec.md`（同心圆角/光学对齐/单一光源阴影/随主题描边/字重分档/数字等宽/间距分组/热区/四态覆盖/双信息通道/浮窗默认位置），token 落在 tokens.css「UI 交互规范 token」节；第 5 条正文色按暗色主题等值执行（正文禁纯白，现值 #fafafa），第 8 条按桌面 ≥44px 等值；**两处等值裁决已于 2026-11-15 获用户确认生效**。P3~P6 每阶段复检逐条对照 ui-spec 检查表。

## 10. 预留扩展点（为未来功能写死的接口位，当前不实现）

| # | 扩展点 | 预留位（已写进 schema/接口） | 接入方式 |
|---|---|---|---|
| X1 | 画布数据流执行 | canvas-format v2 边 `flow?: string` 字段 | 未来按 flow 类型注册执行器，状态机新增 `runtime` 分支 |
| X2 | AI 节点化 | canvas-format v2 节点 type `'ai'` 校验器接受但 P6 不渲染；AiState 服务端已按 provider 会话化 | 新增 `features/ai/canvas-node/` 挂载 |
| X3 | 端口命名/多端口 | `Port.name?` 字段；校验器允许 1..N 端口 | UI 添加「添加端口」入口即可，引擎无改动 |
| X4 | 新媒体类型（如 PDF） | Rust media 注册表为 enum MediaType（image/audio/video/doc 预留位）+ `media/doc/` 目录位 | 加判型器+前端 subtype |
| X5 | 浅色主题 | tokens.css 全量 CSS 变量，无硬编码色值 | 追加 `[data-theme='light']` 变量组；**时机：v1.1（1.0.0 发布后首个自动更新，CR-20261119-01），不进 P7** |
| X6 | 多平台（Windows/Linux） | trash.rs 平台分支已显式 `cfg(target_os)`；Cargo 目标独立 | 各平台补 trash 实现即可 |
| X7 | i18n | UI 文案集中 `src/app/i18n/zh-CN.ts` 单源 | 加语言文件+切换设置 |

## 11. 执行纪律（写死）

1. 每阶段结束产出**复检报告**（`docs/phase-<N>-report.md`：检查项逐条结果 + 依赖审计输出摘录 + 遗留问题），**用户确认后**才进下一阶段；
2. 复检发现问题→继续修复→重跑复检，直到全绿，不允许带病进阶段；
3. 依赖引入规则：新依赖必须在当阶段复检报告中记录「包名/版本/引入理由/审计结果」；`pnpm audit --audit-level=high` 与 `cargo audit` 有 vuln 必须升级/替换后重跑；
4. 改方案先改本文件并经用户确认；代码与契约（docs/contract.md）不一致时以契约为准，代码是 bug；
5. 修完代码最低限度跑完整 `pnpm check`（= typecheck + lint + gate + test + audit:deps + **check:rust**：cargo check/cargo test/cargo audit）；
6. **工具链前置**（`check:rust` 依赖）：cargo-audit 安装于 PATH（`cargo install cargo-audit --locked`）、首次运行需联网刷新 advisory-db 与 crates.io index、Rust 标准工具链（rustup）；新克隆机器先 `pnpm install`；离线/受限环境的复检允许 cargo audit 降级为本地 advisory-db 并在复检报告注明，禁止静默跳过；
7. **报告不得写易漂移的静态计数**（如「测试 N/N」）：快照节只记录可复跑命令与稳定事实（日期/commit/特性状态），计数以最近一次 `pnpm check` 实际输出为准——七轮起生效（静态总数七轮内错 4 次，治本方案为删除而非追更）。
