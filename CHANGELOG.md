# Changelog

本项目所有值得注意的变更都记录在此文件。

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

## [1.7.0] - 2026-12-23

### Added

- 启动失败页新增「切换库…」入口：列出已登记知识库并可直接切换到可用库后重建内核重新启动，库权限损坏时不再只能反复重试
- 外观页新增「强调色」五档（火焰橙 / 琥珀蓝 / 瓷青 / 苔绿 / 梅粉），色卡单选即写 `ember.accent` 并即时切换全局强调色，默认火焰橙
- 备份页新增「从备份恢复」：两步确认（选备份目录 → 展示备份时间与文件数 → 确认恢复），恢复前自动导出一份库外快照，只覆盖备份中存在的文件，并回报新增/覆盖条数
- 健康页新增「库体检」三件套：孤立媒体、缺失附件、索引一致性（`doc-missing` / `doc-invisible` / `canvas-ref`），只读扫描，结果按三类分组展示
- 效率工具补全：番茄钟长休（默认 15 分钟）与长休间隔（默认每 4 轮）、白噪音四场景（雨声 / 篝火 / 咖啡馆 / 海浪）、「今日回顾」当日专注轮次 / 专注分钟 / 白噪音时长，全部随偏好持久化
- 新增事件中心：宿主事件记录（最近 50 条，`ember.events.v1`）与顶栏事件按钮（未读角标）；事件卡是浮在主卡片右侧的独立小卡（320px，全部 / 未读 / 已读 + 按来源筛选 + 今天 / 昨天 / 日期分组，点击标记已读、可全部已读与清空）；提示通道、备份导出/恢复、库体检都会写入事件

### Changed

- 壳层按界面原型做「全档」重构：顶栏改为贯通标题栏（品牌 · 画布/看板胶囊开关 · 我的知识库 · 搜索条 · AI/知识库/事件/说明/连接/设置），工作区收进一张带圆角与描边的主卡片，卡片内是 238px「目录与画布」静态列 + 舞台，状态栏独立成第二张小卡
- 底部知识库抽屉由全窗固定浮层改为停靠在主卡片底沿（随卡片裁切与圆角），热区与拖高逻辑不变
- 设置页由贴右全高侧栏改回居中窗口（920×700 上限）：42px 标题栏 + 208px 导航（搜索 / 最近 / 分区条目）+ 右侧标题与滚动内容，首页为「一键进入」概览行
- 看板撤回为顶栏让位的顶部内边距与 sticky 偏移（顶栏已在卡片外）
- 深色主题改为中性纯黑阶（`#0b0b0b` 底 / `#111111` 铬面 / `#1a1a1a` 卡片 …），去掉原深色偏蓝的 slate 倾向；看板棋盘、文章正文、画布底、节点、端口与菜单的深侧取值同步中性化
- 按钮交互态补齐：顶栏（图标按钮 / 我的知识库 / 画布选择器 / 搜索条）、状态栏缩放、设置窗口（导航 / 返回 / 关闭 / 概览行 / 最近项）、目录列（新建画布 / 画布行 / 空态动作）、看板筛选均补 `:active` 与 `:disabled`；`aria-pressed` 按下态统一为火焰弱底 + 强调色；`⌘K` 提示做成键帽

- 浮窗窗框对齐原型 `.fwin`：标题栏 44px → 36px 并加「比窗身深一档」的栏底（`--ember-float-bar-bg`），描边取 `--ember-border-strong`、阴影换成窗级档（`--ember-window-shadow`），标题改 12px/600，关闭钮悬停改红底；新开窗口与已开窗口完全重合时按 28px 阶梯向右下避让（`offsetToFreeSlot`），不再叠成一张
- 设置窗口信息架构重组：左侧导航由 8 分区 18 条收敛为「外观与阅读 / 内容与库 / AI 与语言 / 系统 / 开发」五区 10 条；效率工具、空间工作区、导入文档、收集箱、搜索替换、历史版本这 6 个「动作/面板」移出导航，改到设置首页的「快捷动作」区，且仍能被设置搜索命中
- 设置首页概览行改为「一组一张卡 + 行间发丝线」的行式语言（原型 `.set-row`），不再是每行一张独立小卡；打开设置时焦点落在窗口容器，不再落到关闭钮上亮出一圈焦点框
- 画布节点补「类型色语」：类型点、类型徽标与 step 卡片标题按 `data-node-type` 取色（文档 / 抓取 = chart-1 蓝，分块 / 汇总 / 全局检索 = chart-2 青，路由 = chart-3 琥珀，提示词 / 媒体 = chart-4 粉，AI = 强调色），节点卡面仍是中性纸面，颜色只出现在「这是什么」那一处；新增 `--node-type-ink` 局部变量承接
- 深色阶差加深一档（`#0a0a0a` 底 / `#121212` 铬面 / `#1d1d1d` 卡片 / `#252525` 浮窗），发丝线 subtle 由 0.05 提到 0.06，画布探针 fallback 的 `canvasBg` / `labelBg` 同步到新阶；浅色冷灰不动

### Removed

- 顶栏「当前画布 Zero ⌄」入口：与「我的知识库 N 篇」绑同一 `onToggleDocuments`，属重复入口，连同 `.canvasPicker` 样式与 ≤1000px 的让位规则一并删除
- 旧边缘面板：删除 `EdgePanel` 组件、`edge-panel-state` 控制器与 `AppShell.module.css` 中全部 `.edge*` 规则及其契约测试，右栏只保留事件小卡
- 选中节点时的画布背景环境光斑（`.ambientGlow`）：整层删除节点层的光斑元素、`updateGlow` 与节点中心追踪，选中反馈只保留节点的 1px 描边

### Fixed

- Windows 磁盘空间预检改走 `GetDiskFreeSpaceExW`，不再因 `df` 不可用而静默跳过
- exFAT / FAT32 等无硬链接文件系统：新建文档、库锁与文档改名在 `hard_link` 失败时回退 `O_EXCL` 独占创建 + 流式复制，目标已存在仍原子失败且绝不覆盖
- 修复 macOS 打包失败：`startup_scan_bench` 基准工具从 `src-tauri/src/bin/` 移至 `src-tauri/examples/`，不再被 Tauri bundler 误当作应用二进制复制（`scripts/bench/startup-scan.sh` 同步改用 `--example`）
- 顶栏搜索条与「我的知识库」在窄窗被挤出视口：模式开关移出可裁切插槽，搜索条改为可收缩（96–220px）；≤1000px 时搜索条收成图标按钮，右侧操作簇与设置按钮不再被卡片圆角裁切

### Internal

- 依赖审计清零：`serde` / `serde_core` / `serde_derive` 1.0.229 → 1.0.230、`pin-project-lite` 0.2.17 → 0.2.19（消除 yanked 警告）；`minimatch` override 11.0.8 → 11.0.10（修 GHSA-3924-r96c-gp9w，`pnpm audit` 现无已知漏洞）；`cargo audit` 仅剩 `candle` 传递依赖 `paste` 的 unmaintained 提示（无修复版本）
- 补写 ADR 0004（阅读器选型、标注存储与导出语义）与 ADR 0005（跳过 1.4.1 并入 1.5.0）；更正 1.4.0 CHANGELOG 遗留行与 `docs/specs/node-extension/plan.md` 状态
- Windows 实机验收口径：Docker 不能承载 WebView2 桌面应用，实机清单仍需 Windows 设备补跑；代码签名按决策不购买证书
- 新增 `updater_local_e2e` 集成测试：本地 HTTP 提供 `latest.json` 与签名产物，验证 updater 插件的 `check → download → minisign 验签` 与篡改拒绝
- 覆盖率 job 可诊断性：`scripts/run-coverage.mjs` 把完整运行输出落到 `coverage-report/test-run.log`（已 gitignore），失败时由 workflow 上传为 `coverage-log` artifact，spawn 失败也会输出 `::error::` 注解；匿名读不到 job 日志时也能定位
- CI 入口：`check.yml` 的 `pnpm check` 矩阵在 push 到 main 时只跑 Windows——GitHub 托管的 macOS runner 长时间排队后会被直接取消（零 steps、`Cancelled after ~15m`），与代码无关却把每次 push 判红；macOS 改由 PR、夜间 `schedule`（UTC 19:00）与手动 `workflow_dispatch` 覆盖，加上发版本机 macOS 的 `pnpm check`
- 备份恢复：新增 `vault::restore`（预检 manifest → 库外快照 → 持写闸逐文件恢复并复验哈希）与 IPC `backup_restore`；`docs/contract.md` §III 补充错误码与三段式语义
- 库体检：新增 `vault::health` 与 IPC `vault_health_scan`；`ipc → vault::restore` / `vault::health` 登记进 `gate:rust-module-deps` 允许表
- 新增 IPC DTO 快照与 TS 样本：`BackupRestoreReportDto`、`HealthFileDto`、`MissingAttachmentDto`、`IndexIssueDto`、`VaultHealthReportDto`
- 前端控行：`src/types/ipc.ts` 拆出 `ipc-backup.ts` / `ipc-health.ts`，`AppShell` 拆出 `backup-effects.ts` / `health-effects.ts`；新增 `features/health/public.ts` 公共出口，避免新增 app→features 深引
- 新增 Playwright 浏览器回归（`pnpm test:e2e`，`tests/e2e/`）：画布拖拽节点生成、编辑器输入写回与自动保存三态及冲突裁决（保留本地 / 重新加载）、PDF 阅读器渲染与选区标注；CI 新增 Ubuntu `e2e` job
- 覆盖率门禁由软门槛转为硬门槛：`pnpm test:coverage` 经 `scripts/run-coverage.mjs` 校验行/分支/函数下限（`@playwright/test@1.66.1`，引入理由：浏览器 e2e 回归）
- 覆盖率硬门槛改在 Ubuntu `e2e` job 上度量（`check` job 的 macOS/Windows 只保留 `pnpm check`）：阈值按 macOS/Linux 基线标定，Windows 的 V8 分支统计与无 POSIX 权限位分支会让同一份代码算出不同百分比，导致 `check (windows-latest)` 假红
- 覆盖率硬门槛拆为独立 `coverage` job（Ubuntu，20 分钟预算），与 `e2e` 并行；`scripts/run-coverage.mjs` 失败时把结论与输出末尾写成 `::error::` 注解，CI 日志匿名不可读也能通过 check-runs API 定位

### Known Limitations

- Windows WebView2 实机验收仍未执行（Docker 不可替代），正式宣称 Windows 验收前需在 Windows 设备按 `docs/release-windows.md` §4 补跑。
- macOS / Windows 安装包均未做代码签名（按决策不购买证书）；macOS 未公证，Windows 首次运行需 SmartScreen 放行。
- 阅读器边界：旋转页与跨页 PDF 不支持标注、EPUB 不支持跨章节选择、书内字体不加载、网页抓取仅支持 UTF-8。
- 本地自动更新链路已用测试密钥与本地清单验证（见 `docs/updater.md`）；线上更新仍需发布正式密钥签名的产物。

## [1.6.1] - 2026-12-02

### Fixed

- macOS 安装包 DMG 加入 Applications 快捷方式（ditto 复制 Ember.app + 指向 /Applications 的符号链接），修复直接运行只读 DMG 导致的启动台缺少条目与每次挂载重复 Gatekeeper 校验

### Internal

- 版本号统一升至 1.6.1；发布脚本补充 Applications 快捷方式与重复校验修复

## [1.6.0] - 2026-12-02

### Added

- 全局检索节点：本地 BGE 中文 embedding 索引、证据勾选与「送入 AI」新建下游 AI 节点
- 检索上下文接入下游 AI：勾选证据整理为【参考上下文 N】写入 AI 节点隐藏 meta（仅进入 system），AI 卡片显示「基于 N 篇笔记」徽章
- 知识库支持拖到桌面、删除文章、+ 号方格子新建文章；右键「新建分组框」支持多选跨分支套框

### Changed

- 帮助入口迁到顶栏搜索旁；加高顶栏拖拽区与知识库默认高度；设置界面分组卡片化
- 文本节点编辑外框改为中性细线；示例画布重排为 30 节点 / 15 连线定稿版，消除溢出与重叠

### Fixed

- 知识库拖入画布无响应：改用指针拖拽通道并兼容共享 DND
- 文本节点编辑 / 阅读时的滚轮滚动与外框表现

### Internal

- 新增 `tauri-plugin-drag` 与 recall 系列 IPC 契约快照；升级 candle 0.11.1 消除 zip 安全告警
- 画布增量节点同步与派生缓存、命中帧缓存、遥测环形缓冲；节点层与引擎拆分模块
- 弹窗接入 Tab 焦点陷阱与背景隔离；日志桥、请求日志、日志轮转与 panic hook
- 备份收集画布文件并支持从 v1 备份恢复；目录 fsync 失败只告警不阻断已完成原子写；`ai-keys.json` 权限收紧到 0600
- macOS 构建启用 hardened runtime，接入签名、公证与 DMG 产物流程
- 补齐 Windows 下 Rust 测试断言、路径与换行处理
- 版本号统一升至 1.6.0

## [1.5.1] - 2026-12-01

### Added

- 新手引导：示例画布与「帮助与画布规则」页（设置 → 关于）；引导标记存 App Support，示例不写盘；空库不再自动生成示例，仅手动打开示例时写入标记
- 画布多 AI 串联：支持中间结果插链与原子改写连线
- 结果来源标记与穿透式整链重跑：重跑不覆盖旧结果，旧结果推移并标记历史版本，单批命令一次撤销
- 手动走子 v1：预检卡、火焰推进与失败断点
- AI 节点紧凑落位（64×64 呼吸方块，点击或连线后展开）与结果追加落位（追加为新文本节点并原子连线）
- 棋盘语言 replace-world：开屏 3D 棋盘推进、模式即格色、斜向扫光与余烬字标、六枚棋子图标；知识库抽屉、媒体入口收敛与行内媒体预览

### Changed

- 单步预检增加「链已断」中性提示；AI 节点结果统一追加为真实 Markdown 文档节点（label 只留短标题）

### Fixed

- 紧凑态骑士图标不可见与端口抢色

### Internal

- 新增常量对账测试；清理残留 PLAN 引用；纳入磁盘格式契约并修复 contract 断链
- 版本号统一升至 1.5.1

## [1.5.0] - 2026-11-30

### Added

- PDF 阅读器：PDF.js 6 渲染、文本层选区、四色高亮与备注、页备注、标注侧栏；扫描/图片页用 macOS Vision 识别文字并生成可选文本层
- EPUB 阅读器：目录、进度记忆、字号与主题切换、四色高亮与备注、正文纵向连续滚动
- 阅读标注持久化到 `.workbench/reading/<hash>.json`，随备份一起导出
- 媒体库新增「文档」页：PDF / EPUB 可见、可打开、可删除；删除时询问是否清理阅读标注
- 「导入知识库」：把 PDF / EPUB 的标注导出为同名 Markdown 文档，同名文件提供覆盖 / 另存 / 取消三选一
- 画布上双击 PDF / EPUB 节点直接打开阅读器；EPUB 节点显示书名而非内容哈希

### Changed

- 路由、网页抓取节点改为在原节点内直接编辑，不再双击进入独立输入界面
- 阅读器文本选区改为橙色主题色，深色主题下不再出现白色选区
- PDF / EPUB 标注侧栏支持拖动左边缘自由调整宽度，宽度在两种阅读器间共享并记忆
- 各节点状态行提示色统一到同一套语义色

### Fixed

- 旧版本数据打开报错：历史库缺少索引时自动建档，不再阻断启动
- EPUB 正文无法滚轮翻阅：改为原生连续滚动，可跨章节一直滚到书末
- 图片型 PDF 无法提取文字标注：稀疏文本页自动 OCR；PDF 文本层因全局 `-webkit-user-select: none` 不可选的问题已修复
- PDF OCR 选区精度：由整行识别框改为逐字选区盒，行尾不再多选、相邻行不再误选

### Known Limitations

- 图片页 OCR 依赖 macOS Vision；Windows 构建暂不提供 OCR，会回退到 PDF 原生文本层并提示识别失败
- PDF 旋转页暂不支持标注；暂不支持跨页选择
- Windows WebView2 实机验收尚未执行（本轮仅有 macOS 环境），发版前需在 Windows 实机补跑

### Internal

- 版本号统一升至 1.5.0；IPC 契约 51 条命令与 `docs/contract.md` 对齐
- 新增 `ocr_image` 命令与 `OcrLineDto` 契约快照

## [1.4.0] - 2026-11-28

### Added

- 连线样式：可设置连线类型、箭头、颜色与走线方式
- 画布 AI 上下文：画布级 AI 上下文可在 AI 节点中复用
- AI 节点结构化输出：可切换「文本 / JSON / 表格」；JSON 解析失败时写入原文并提示
- 路由节点：按关键词或 AI 判定筛选上游文本，去重后拼接写入目标节点
- 网页抓取节点：输入 HTTPS URL，抓取正文并转为 Markdown 写入文本节点

### Changed

- 画布格式升至 v4，变更为新增路由、网页抓取两种节点类型（连线样式与 AI 上下文在 v3 下即有效，不触发升版）
- 新增 `web_fetch` 命令：仅 HTTPS，经 Rust 侧 SSRF 防护（禁私网/回环、手动重定向、解压后限 10 MiB）

### Upgrade Notes

- 旧画布可正常读入，首次保存后写为 v4
- **升级不可逆**：保存为 v4 的画布无法再用 1.3.x 及更早版本编辑；旧版打开会报 `E_UNSUPPORTED_VERSION` 并提示版本不支持，画布不会载入
- 若不希望升级，打开画布后不要保存

### Known Limitations

- 网页抓取仅支持 UTF-8 页面；显式非 UTF-8（如 `charset=gbk`）返回错误
- 网页抓取不支持登录态、Cookie、POST、JSON API、RSS、定时轮询
- HTML 表格降级为纯文本；图片仅保留 alt 文本
- 各节点状态行提示色尚未统一（路由/汇总、分块、抓取分别使用不同语义色），并入 1.5.0 统一调整

## [1.3.0] - 2026-11-28

### Added

- 画布新增 split（分块）与 merge（汇总）节点：文章按预算切块、逐块提炼、按连线顺序汇总，结果可写入文本节点或空文档。
- 分块卡片显示预计块数（「预计 N 块」「块数待计算」「素材过长」），运行中显示 k/N；失败块带标记并支持单块重试。
- AI 步骤、分块、汇总卡片统一运行圆钮：空闲为三角，运行中切换为三角 + 竖线并可停止。
- 分块子块标题显示块序号；竖排布局每列最多 8 块后向右换列，换列后继续避让已有节点。

### Changed

- 分批重跑与单块重试增加覆盖确认；merge 输出到文档时保留「文档写入不进入画布撤销」提示。

### Fixed

- 平台更新包缺失时返回可读提示，不再暴露底层 `TargetNotFound`。
- split 模式启动即进入运行态，停止钮与运行态指示不再缺失。

### Internal

- AI 请求按模型预算裁剪上下文，补齐 endpoint / error 映射与请求体测试。
- canvas-format 升级到 v3，新增 split / merge 节点与子块元数据校验。
- 新增画布瞬态状态存储、分块预览投影与浏览器验收 harness（不进 CI）。
- Windows 构建接入 updater 产物签名，并预留代码签名钩子（CI）。
- 空间工作区隔离骨架（为后续多空间准备）。

## [1.2.2] - 2026-11-28

### Added

- 外部修改导致冲突时，把冲突发生时的本地未保存草稿另存到 `.workbench/conflicts/`，并在冲突横幅展示副本路径；副本保存失败时提示手动备份，不会伪装成已保存。

### Internal

- 新增 `conflict_save` IPC 命令：create-only 原子写、逐级拒绝 symlink、复用路径解析防逃逸。
- IPC 入口/出口与统一错误载荷写入结构化日志（`~/Library/Logs/app.ember.desktop/ember.log`）。
- 发版脚本校验 tag 与版本号一致，不一致时拒绝生成 `latest.json`。

## [1.2.1] - 2026-11-26

### Fixed

- Windows 版启动即报「I/O 失败：拒绝访问」（目录 fsync 在 Windows 上不可用）。
- Windows 删除文件改走系统回收站，调用失败时仍回落库内回收站。
- Prompt 节点自环不再误触发 AI 执行（边缘输入下的行为收紧）。

### Internal

- Windows 应用状态目录改用 `%APPDATA%\Ember`，避免锁与库表落到临时目录被清理。
- 节点视图投影 `CanvasNodeView` 新增必填 `type` 字段（无用户可见变化）。
- IPC 命令名称门禁改为 AST 双向校验（仅开发期检查）。

## [1.2.0] - 2026-11-26

### Added

- 编辑器默认进入编辑模式，光标外隐藏 Markdown 符号；浮窗内查找替换（大小写/正则/整词）；粘贴截图自动入库并插入引用
- 画布节点标题原位改名；双击状态栏缩放适配全部节点；AI 回答支持复制、失败重试、加入画布
- 看板统一筛选条（范围、日期、快捷筛选、未分类）并记忆；未分类/孤立/断链/久未更新可展开定位文档
- 设置首页搜索、最近使用、当前值回显；主题缩略卡、字号预览、保存反馈、危险区；快捷键搜索空态与录制徽标
- 顶栏改为长椭圆滑动模式开关；图标统一 12/14/16 三档

### Internal

- 早期公开版本，补齐设置、看板与图标体验（源自 GitHub Release v1.2.0 说明回填）

## [1.1.0] - 2026-11-25

### Added

- 自动更新接入 GitHub Releases（Tauri updater）

### Changed

- 设置改为右侧栏；节点端点改为实色核心 + 半透明外圈；AI 节点模型切换改为下拉菜单

### Fixed

- 修复冷启动画布空白
- 补齐 AI 配置持久化；主题、行号、字号、翻译、快捷键重启后保持

## [1.0.0] - 2026-11-25

### Added

- 首个公开版本：本地优先、以画布为中心的 Markdown 笔记应用
- 画布工作流（文档 / 媒体 / AI 节点与连线）、明文知识库、wiki 链接 / 标签 / 反链
- 看板（KPI、八维覆盖、热力图、趋势、时间线、知识网络）
- 多库管理、导入、全文替换、历史版本、回收站、备份与健康检查
- 媒体与 AI（图片/附件、AI 浮窗、翻译）、命令面板、自定义快捷键、窗口平铺/层叠、默认画布 `Zero`
