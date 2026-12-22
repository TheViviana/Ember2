# Tasks：M3 EPUB 阅读 + 标注

> 规格：`docs/roadmap-v1.5.md` §4（EPUB 判型 / 渲染选型 / CSP / 数据模型）与 §5.3 M3 里程碑；P2 定稿见同目录 `spec.md`。
> 状态：P1 已完成并验收；P2 按 spec.md §4 的 P2-G1→G5 顺序执行，G1/G2 失败即停下报告。

## T0 入口门与基础

- [x] G1–G4 复核（M2 数据补齐、旋转页提示、缩放锚点、同 id 冲突）——见 M2 记录 §4。
- [x] 缩放状态模型决策：PDF 采用「可见页锚点 + 适宽首档 ×1.1」；EPUB 字号/缩放复用同一锚点模型（以 CFI/可见位置为锚，不保留绝对滚动像素）。
- [x] M3 Day-1 定稿 spec：EPUB 判型、记录字段、CSP、错误码、验收矩阵 → `spec.md`（P2 定稿）。

## P2 实施（IframeView + `media://` + CSP）

- [x] `src/core/reading/epub-sanitize.ts` + `tests/core/reading/epub-sanitize.test.ts`（假 DOM，9 条规则断言）。
- [x] `src/features/reading/epub-book.ts`（`openEpubBook` / `disposeEpubBook`），`epub-metadata.ts` 改为复用且行为等价。
- [x] `src/features/reading/epub-session.ts`（包装 `book.load` 清洗 → `renderTo` IframeView/srcdoc → themes → relocated → destroy）。
- [x] `src/app/panels/reading/EpubReaderView.tsx` + `epub-content.css`（`?no-inline` 静态资产）；`ReaderWindow.tsx` 按 `media.format` 分支；最小 `progress.cfi` 防抖保存 + `E_CONFLICT` 重试一次。
- [x] `SettingsShellHost` → `LibrarySettingsBody` → `MediaLibraryBody` 透传 `onCloseSettings`；EPUB/PDF 打开阅读器前收起设置（H4）。
- [x] `epub-meta.ts` 顶部注释补「防御性扩展」口径，单测描述同步。
- [x] 全量验证：typecheck / lint / test（1981）/ gate / build 全绿；产物无 `node:` import（P2-G4）。
- [x] P2-G1：真实 EPUB（中文/图片/3 章）在 debug 包 + 生产 CSP 下：iframe 创建、归档图片渲染 160×101、CFI 生成并落盘、改 CFI 后重开定位到第 2 章。
- [x] P2-G2：远程资源样例书：0 次外部请求、0 条 CSP 拒绝、远程 img 仅剩 alt 占位、脚本未执行。
- [x] P2-G3：iframe 计数：导入后主 WebArea=1（0 个阅读 iframe）→ 阅读器=2（1 个）→ 关闭=1（0 个）。
- [x] P2-G5：H2 样式策略实测 **通过（P2 收口修复后）**——light/dark 两份静态资产 + 单主题名换 URL；打包版四场景：OS 深/跟随=深、OS 深/手动浅=浅（阅读中热切换、未重建）、OS 浅/手动深=深（原缺陷场景）、OS 浅/跟随=浅，均无暗底暗字。
- [x] P2 报告：改动清单（含「PDF 分支无行为变化」）+ 测试 + 验证结果 + 未覆盖项 + 是否触碰 M2。

## T1 引擎与安全边界

- [x] 锁定引擎版本：`@likecoin/epub-ts` 0.7.4（P1 起使用，不新增依赖）。
- [x] **只用 IframeView**，禁用 InlineView；`allowScriptedContent: false`、沙箱 `allow-same-origin` 仅在 M0 已验证的 `srcdoc` 形态下使用。（P2 完成，G1）
- [x] **EPUB 资源预清洗**：解包/读入时剥离或改写远程图片/字体/CSS 引用，阻断外链；规则必须与 M0「零外部请求」验证口径一致，不直接复用 M0 结论。（P2 完成，`epub-sanitize.ts` + G2）
- [x] 生产 CSP 复核：iframe 内资源、字体、样式来源逐项验证；不放宽 `unsafe-inline`。（P2-G1/G2：样式走 `'self'` 静态资产，远程资源零请求）
- [x] 安全验收：带远程资源样例书在 Console/Network 零外部请求；脚本始终关闭。（P2-G2）

## P2 复核裁决（收口遗留，P3/M5 执行）

- [x] **G5 修复方案决策**：选定 A。最小探针确认 0.7.4 的 `registerUrl(同名, 新URL)` 会对已渲染 contents 触发 `update → addStylesheet`，同一 link id 替换；不重建 rendition。
- [x] **G5 修复落地**：`resolveTheme`（手动偏好 + 系统深浅）+ light/dark 两份 CSS + `EpubSession.setTheme` 热切换；已重跑 G5 四场景实测。
- [x] **setTheme 去重与约束文档化**：`setTheme` 比较目标 URL，重复调用直接返回；「切换必须复用同一主题名 `ember`」写入 `epub-session.ts` 注释与 contract.md。
- [ ] **`epub-content.css` 颜色来源审查**（P3/P4）：两套主题资产色值从设计 token 派生或逐项列明；smoke 豁免仅限该文件并写明理由，不得扩大。（P3 部分：高亮 4 色已在 `EpubReaderView.tsx` 的 `HIGHLIGHT_STYLES` 对应 token 浅色档；两份正文 CSS 的逐项对照仍待 P4）
- [x] **损坏/截断 EPUB 错误态实测**（P3）：截断文件导入成功、标题回退文件名，阅读器给出可读错误与「重试」，无全局未处理拒绝/未捕获异常。
- [x] **P1 超时与 dispose 修复确认**（P3）：复用 `openEpubBook` 后 4s 超时与「等 navigation 落地再 destroy」仍生效（`epub-metadata.ts` 注释 + `tests/features/reading/epub-book.test.ts` 超时/截断用例）。
- [x] **测试库清理**（P3 收口）：P2 两本测试书、P3 截断样书及对应 reading 记录已移除；媒体库仅剩 P1 样书与 M2 PDF。
- [ ] **G2 清洗器独立生效隔离验证**（M5 前）：本地临时关闭 CSP 远程拦截（不提交），只靠清洗器跑同一本远程样书，确认仍 0 请求。
- [ ] **真实出版物冒烟**（M5 前）：一本真实 EPUB（含复杂 XHTML/CSS、较大体积）验证打开、翻章与资源加载。（P3 仅用样书验证，真实出版物仍待 M5）
- [x] **P3 验收补证**：暗色主题（当前 OS 浅色 + 手动深色）与浅色主题下高亮均清晰可读；`SelectionToolbar` 仅收窄入参类型，PDF 分支行为不变、M2 既有测试全绿。

## T2 领域纯逻辑（core）

- [ ] `src/core/reading/epub-anchor.ts`：CFI range 规范化、章节 href 解析、标注排序；零 React / 零 IPC。
- [x] P3-3：`epub-anchor.ts`（CFI 解析/规范化/章节归属/排序/跨章拒绝）+ 固定样例单测（字号变化、窗口 resize、章节切换），先用假 DOM 与引擎 `EpubCFI` 交叉验证，再接真实 EPUB。
- [ ] `src/core/reading/epub-meta.ts`：OPF `title` / `author` 解析与回退原文件名（含多语言 dc:title 选择规则）。
- [ ] 单测：CFI 往返、缺失 OPF 字段、非 UTF-8/实体转义、远程资源清洗规则。

## T3 记录与 IPC

- [ ] 复用 `reading_read/write/list/delete`（Rust 无业务改动）；`format: 'epub'`、`progress.cfi`、`anchor.type: 'epub'` 走既有 schema。
- [x] 导入 EPUB 时**回填 OPF 书名/作者**，缺失才回退文件名；导入不得因元数据缺失失败。（P1 完成：导入后与媒体库首次打开各尝试一次；阅读器内首次打开的回填随 P2 接入）
- [ ] 4 MiB 上限与 `E_CONFLICT` 合并复用 M2 语义（同 id `updatedAt` 较新者胜）。

## T4 阅读器 UI

- [ ] EPUB 阅读窗口（contentType `reader`，窗口 id `reader/<hash>`），与 PDF 共用工具条/侧栏壳。
- [ ] 章节导航（TOC）、上一章/下一章、进度百分比与 CFI 持久化。（P4a：TOC、上一章/下一章与 CFI 持久化已完成；进度百分比待 P4b/收口）
- [ ] 字号调整 / 窗口 resize 后高亮重锚：以 CFI 为锚，改变布局后重新定位，不出现页码/位置漂移。
- [ ] 加载失败、加密/DRM EPUB、损坏 OPF 的可读错误态。（P3 已覆盖「损坏/截断 EPUB」：可读文案 + 重试 + 无未处理拒绝；DRM 与损坏 OPF 未测）
- [x] 窗口层级：从设置面板打开阅读器时置顶阅读器或先收起面板（M2 遗留 UX）。（P2 完成：EPUB/PDF 打开前 `onCloseSettings`）

## T5 标注与导出

- [x] P3-4 骨架：选区 → CFI range → 4 色高亮 → 备注；跨章选择在校验层拒绝。（选区经 400ms 轮询获取，原因见 `epub-session.ts` 注释）
- [x] P3 验收补证：部分文本选区（键盘扩选 6 字，`/1:13,/1:19`）与章节切换后标注重放（第 2 章打开 → 侧栏点击跳回第 1 章、高亮可见）均实测通过。
- [x] P3 验收补证：窗口宽度变化（布局重排）后高亮视觉对齐，缩窄/恢复各一次；修复为 `rendered` 后两帧重算 pane + resize 结束重建高亮。字号 UI 本身在 P4，届时用真实字号变化复验同一路径。
- [x] 删除标注（P4a-4）；侧栏按章节分组 + 创建时间，跳转定位到 CFI（P4a-3）。
- [ ] 导出 Markdown 复用 M2 格式（章节标题 + 引文 + 备注）（P5）。
- [ ] 技术债：选区 400ms 轮询的边界——阅读器隐藏/失焦是否暂停、<400ms 快速选择是否漏报、P4 重新评估 `Contents.on('selected')` / `rendition.on('selected')` 的实际派发条件。
- [ ] 技术债：媒体删除后 reading 记录保留（orphan 设计）；M4 前确认清理入口（随删除询问或设置项「清理孤儿记录」）。
- [ ] 技术债：墓碑数组长期增长——删除写 `deletedAt` 不物理移除，频繁增删会持续放大记录并向 4 MiB 上限施压；M4/M5 定清理策略（如保存时物理移除超过 N 天或 M 次写入的墓碑）。
- [ ] 技术债：TOC 同 XHTML 内 `#fragment` 子条目当前只跳到文件起点；M5 冒烟清单必须包含至少一本**多级嵌套目录**的真实 EPUB（depth 缩进、父级条目跳转、当前章对齐）。

## P4a 实施（导航 / 侧栏 / 删除）

> 命名约定：`P3-G1/G2/G3` 是 **P3 收口补证门**（已通过）；P4 的门是本节的 P4a/P4b 项，不要把 P3 补证记成「P4 已过门」。

- [x] **P4a-0 删除按钮根因定位（先于实现）**：排除命中测试/覆盖（同窗口 PDF 同款 `.deleteButton` 正常，EPUB 按钮 hover 生效）。根因是 `EpubReaderView` 每次渲染把 `shaRef`/`recordRef` 重置为初始值：删除触发重渲染 → 防抖写入带过期 sha → `E_CONFLICT` → 冲突合并按 id 取并集，把已删标注合并回来。修复为仅在 props 变化时同步 ref；添加操作因并集保留而看不出，删除则表现为「点了没反应」。
- [x] P4a-1 TOC 工具条：`book.loaded.navigation` 扁平化 + href 对齐 spine；点击 `session.display(href)`；`relocated.start.index` 对齐当前章高亮。3 章测试书实测跳转、当前章跟随、重开定位均正常。
- [x] P4a-2 翻页：上一章 / 下一章按目录去重后的 spine 列表导航，首尾禁用；实测边界正确。
- [x] P4a-3 侧栏按章节分组 + 组内按创建时间排序；组标题取目录名并支持点击跳转（复用 `epubCfiChapter` / `compareEpubCfi`）；当前章组标题高亮。
- [x] P4a-4 删除标注入口：侧栏删除按钮 + `session.removeHighlight`（状态先落、引擎移除兜底）；真实包验证删除后侧栏/磁盘均归零，真实高亮的 SVG 矩形一并消失。
- [x] P4a-5 P4a GUI 冒烟 + 报告：TOC、翻页、分组跳转、删除四项各一轮；报告见 `docs/m3-epub-validation.md` §5，含「PDF 分支无行为变化」与未覆盖项。
- [x] **P4a-6 删除的并发合并语义（M4 前必须定）**：删除写 `deletedAt` 墓碑并刷新 `updatedAt`，合并按同 id `updatedAt` 较新者胜；`contract.md` 已写明，`annotation-merge.test.ts` 新增「远端修改 + 本地删除」「远端删除 + 本地修改」两条用例。P4a 只在 EPUB 删除路径写墓碑，PDF 留 M4 统一。
- [x] **P4a-7 删除保存失败的反馈与一致性**：保存失败回滚标注到上次成功写入内容并重建高亮，提示「已恢复上次内容」；用 `chflags uchg` 实测只读失败（计数先 0 后回 1、高亮恢复、记录未变、提示可见）。
- [x] **P4a-8 ref 审计**：grep `useRef` + 渲染体赋值，仅 `EpubReaderView` 存在「初始 props 重置」问题（已修）；其余为事件/effect 赋值或从当前 state 同步，属正常模式。
- [x] **P4a-9 PDF 保存路径审计**：`ReaderWindow` 的 `recordRef` 由读取与写入响应更新，未从初始 props 重置；`annotationsRef/pageRef` 每渲染从 reducer state 同步，不构成过期 sha 隐患。

## P4b 实施（字号 UI + 视觉复验）

- [x] **P4b-0 字号方案（先出方案再编码）**：全局偏好（localStorage，不进 record）、设置面板不实时推送、档位 15/17/19/21/23 默认 17px、`themes.fontSize` + 复用 300ms 高亮重锚、与 PDF 缩放分离；方案已确认。
- [x] P4b-1 字号 UI：`features/reading/epub-font-size.ts`（偏好读写/档位/clamp + 7 条单测）+ 阅读器工具条 A−/A+ + 设置→外观的 EPUB 字号五档；`session.setFontSize` 走 `themes.fontSize`，不重建 rendition。实测设置写 21 → 打开阅读器读到 21（跨窗口同存储）；工具条 21→23 立即重排；关重开保持；设置文案明确「工具条调整会同步此值」（优先级 A）。
- [x] **P4b-2 真实字号变化后高亮视觉复验（P3-G1 的承诺，必须做）**：15/17/19/21/23 五档在 `P4b 长文分页测试书` 上逐档验证（部分文本选区 10 字高亮）。每页可见字数随档位单调变化（约 290→95 字，15px 页 1 含 P01/P02/P03，21/23px 仅 P01），说明引擎确实重算分页；五档高亮矩形均精确覆盖原文，无整行偏移，23px 无横向溢出，侧栏引文/分组/计数不变。resize+字号组合与 300ms 内重叠各两次，无重复/漏刷新。结论：**不需要 `rendition.resize` 兜底**。详见 `m3-epub-validation.md` §7。
- [x] P4b-3 暗色补验：OS 深色（`AppleInterfaceStyle=Dark`）+ 手动深色下，17px 黄色高亮对比清晰、高亮内文字可读；与 P3-G5 的浅+浅、浅+手动深合并，三个组合全部闭环。详见 `m3-epub-validation.md` §8。
- [x] P4b-4 P4b GUI 冒烟 + 报告：媒体库恢复 P1 EPUB + PDF（全部（2））、reading 仅两条记录；P1 阅读器标题/17px/目录 3 章/上一章→下一章正常，关闭无崩溃；字号偏好 17；P4b 测试书与 orphan 记录已清理。详见 `m3-epub-validation.md` §9。

## T6 验证与文档

- [ ] 真实 EPUB（含图 / 中文 / 多章 / 远程资源）验收：章节切换、CFI 重开不丢、字号变化高亮不偏。
- [ ] `pnpm check` 全绿；`pnpm tauri build --debug --bundles app` 后复跑关键项。
- [ ] 同步 `contract.md`（EPUB 契约增量）、`roadmap-v1.5.md` §13（P4）；`docs/m3-epub-validation.md` 已建（P3 收口）。
- [ ] 测试数据清理；不单独切版本 / 打 tag。