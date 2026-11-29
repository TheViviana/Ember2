# M3 验收记录（EPUB 阅读 + 标注）

> 规格：`.trae/specs/m3-epub-reader/spec.md`
> 环境：macOS arm64，Tauri 2.12.5，`@likecoin/epub-ts@0.7.4`，库 `/Users/zero/Documents/EmberVault`。
> 使用构建：`pnpm tauri build --debug --bundles app`（内嵌生产 CSP）。
> 本文只记录 P3（CFI 高亮骨架）阶段的手工验证与验收门补证；P1/P2 结论见 `m0-reading-validation.md` 与 M3 `tasks.md`。

## 1. P3 各阶段验证

### P3-1 损坏 / 截断 EPUB 错误态

| 断言 | 结果 |
|---|---|
| 截断文件（保留 ZIP 头、截掉尾部）导入 | 导入成功入库，标题回退为文件名（OPF 不可解析） |
| 打开阅读器 | 显示可读错误「无法打开这本 EPUB（文件可能损坏或格式不受支持）」+「重试」 |
| 重试 | 连续重试稳定复现同一错误态，不崩溃、不白屏 |
| 全局异常 | 无 `unhandledrejection` / 未捕获异常；Promise 拒绝被会话层消费 |
| 加载超时 | 由 `tests/features/reading/epub-book.test.ts` 覆盖（`timeoutMs: 60`，AbortSignal 触发中止） |

### P3-2 测试库清理

本轮验证用的 P2 测试书（`media/doc/30/…`，1 条标注）通过「媒体库 → 删除 → 确认删除」移入回收站，媒体库计数回到 `全部（2）`。对应的 `reading/309f05…json` 未被自动删除，已手工移除；同时清掉导入失败留下的空目录（`media/doc/09`、`30`、`45`）。

最终库内只保留：P1 测试书名（OPF）EPUB + M2 `ember-big300` PDF，两者的 reading 记录各一条。

> 观察：媒体删除不级联删除 reading 记录（orphan）。这是当前设计，M4 前需决定清理入口——见 §4。

### P3-3 CFI 重锚单测

`tests/core/reading/epub-anchor.test.ts`（7 条，假 DOM + 引擎 `EpubCFI` 交叉验证）：

- 同一 CFI 在字号变化后解析到同一文本节点/偏移（样式变化不改 DOM 结构）；
- 窗口 resize 后重复解析幂等；
- 章节切换后 `spineIndex` 归属正确、跨章排序正确；
- 跨章 range（端点含 `!`）被 `normalizeEpubCfi` 拒绝。

单测验证的是 **DOM 层等价**，不覆盖「高亮矩形视觉对齐」，后者见 §2 P3-G1。

### P3-4 选区 → 高亮骨架

| 断言 | 结果 |
|---|---|
| 选区 → 工具条 → 落盘 | 通过：选中文字出现 4 色工具条，点色后写入 `annotations`，`progress.cfi` 与标注同一写路径 |
| 备注 | 通过：侧栏 textarea 编辑后防抖保存，重开保留 |
| 重开重放 | 通过：关闭阅读器再打开，高亮与备注均恢复 |
| 同 CFI 去重 | 通过：重复选择同一段文字复用已有标注，不产生重叠高亮/重复侧栏项 |
| 跨章选择 | 通过：`normalizeEpubCfi` 返回 null，只提示「跨章节选择暂不支持，请分章高亮」，不落标注 |

### P3-5 P1 修复确认

`openEpubBook` 复用路径仍保留 4s 加载超时与「等导航落地再 `destroy`」；`epub-metadata.ts` 注释已标注，`epub-book.test.ts` 的超时/截断用例覆盖，导入与阅读器首开两条路径均未回归。

## 2. M3 验收门补证（P3 收口，编号 P3-G1/G2/G3/G5）

> 命名约定：本节 G 编号是 **P3 收口补证门**，不是 P4 的门。P4 的门是 TOC、翻页、侧栏分组/跳转、删除标注、字号 UI（见 `tasks.md` 的 P4a/P4b）。

### P3-G1 布局重排后高亮不偏

字号 UI 属于 P4，本轮以**同一重排路径**（窗口宽度变化 → rendition resize → 重新分页）验证：

| 场景 | 结果 |
|---|---|
| 重开后 restore 高亮 | 通过：高亮覆盖原文「文，用来验证」，不偏行（`/tmp/p3-restore2.png`） |
| 阅读器窗口缩窄（1115→955） | 通过：重新分页后高亮仍对齐原文（`/tmp/p3-resize3.png`） |
| 恢复宽度 | 通过：高亮仍对齐（`/tmp/p3-resize-back.png`） |

**修复**（P3 收口新增）：0.7.4 的 `View.reframe` 在布局稳定前就 `pane.render()`，SVG rect 会偏一行；且 resize 后旧 mark 的 Range 指向已卸载章节，不会自行校正。处理为：

1. `rendition.on('rendered')` 后 rAF×2 对所有 view 的 `pane.render()` 重算；
2. resize 结束 300ms 后 `session.refreshHighlights()` 按当前 CFI 清空重建高亮。

属**应用层触发重放**，不是引擎自动重算。P4 接字号 UI 时用真实字号变化复验同一路径。

### P3-G2 部分文本选区（非 Cmd+A）

自动化拖拽在 iframe 内无法稳定建立选区（只出现光标），改用「单击定位 + Shift+Right×6」建立真实部分选区：

- 引文：「文，用来验证」（6 字）；
- `cfiRange`：`epubcfi(/6/2!/4/4,/1:13,/1:19)`；
- 对比 Cmd+A 的整章 range，偏移为字符级（13→19），**不是章节级 range**；
- 高亮矩形只覆盖选中 6 字，未覆盖整段/整章。

结论：`cfiFromRange` 在 srcdoc iframe 下对部分选区工作正常。

### P3-G3 章节切换后标注重放

1. 第 1 章建立高亮（CFI 起点 `/6/2`）；
2. 关闭阅读器，把 `progress.cfi` 改为第 2 章起点 `epubcfi(/6/4!/4/2/1:0)` 后重开；
3. 阅读器定位到第 2 章，侧栏仍列出第 1 章标注；
4. 点击侧栏引文 → `session.display(cfiRange)` 跳回第 1 章，高亮可见（`/tmp/p3-jump2.png`）。

结论：跨章标注重放与侧栏跳转均成立（引擎 `Annotations.inject` 按 chapter 重新注入 + 侧栏 CFI 跳转）。

### P3-G5 主题下高亮可读性

| 组合 | 结果 |
|---|---|
| OS 浅色 + 手动浅色 | 通过：黄/绿/蓝/粉 4 色在正文上清晰（`/tmp/p3-light.png`） |
| OS 浅色 + 手动深色 | 通过：4 色高亮在深底上仍可辨 |
| OS 深色 + 手动深色 | 本轮环境无法构造（OS 为浅色），留 P4 与字号复验同批补 |

## 3. 关键实测结论：WKWebView + srcdoc 下选区事件不派发

P3-4 实现时实测（0.7.4 IframeView + `srcdoc`）：

| 监听方式 | 是否触发 |
|---|---|
| `rendition.on('selected')` | 否 |
| iframe document 的 `selectionchange` | 否 |
| iframe window 的 `mouseup` / `keyup` | 否 |
| `contents.window.getSelection()`（轮询读取） | 是，能读到 range |
| `contents.cfiFromRange(range)` | 是，能生成 CFI |

因此选区获取改为 400ms 轮询（去重 key = `cfiRange\0quote`）。接入 Readium 或其他引擎时先查这条：**事件钩子可能静默失效，读选区本身仍可用**。

### 补充：删除按钮「点了没反应」的根因（P4a 定位）

先排除了命中测试/浮层覆盖：同一窗口内 PDF 侧栏的同款 `.deleteButton`（相同 CSS 与网格）删除正常；EPUB 删除按钮的 `:hover` 变色也生效。

真正根因在保存路径：`EpubReaderView` 每次渲染都把 `recordRef` / `shaRef` 重置为组件初次挂载时的 props。删除标注会触发重渲染，紧接着的 600ms 防抖写入携带**过期 sha** → `E_CONFLICT` → 冲突重试按 id 取并集，把刚删掉的标注又合并回状态与磁盘。新建标注同样走冲突重试，但并集保留了新标注，所以看起来正常；只有删除会被「复活」。

修复：`recordRef` / `shaRef` 只在 props 变化时通过 effect 同步，保存成功后由 `write` 返回的新 sha 更新。验证：删除后侧栏与磁盘均归零，真实高亮的 SVG 矩形同时消失。

> 后续（P4a）：删除改为写 `deletedAt` 墓碑并刷新 `updatedAt`，冲突合并按时间较新者胜，多窗口下的删除不再被并集复活；见 §5。

## 4. 已知缺口与技术债

| # | 项 | 处置 |
|---|---|---|
| 1 | 400ms 轮询边界：阅读器隐藏/失焦是否暂停、<400ms 内快速选择是否漏报、引擎 `selected` 事件实际派发条件 | 登记技术债（`tasks.md` T5）；P4 优先评估 `Contents.on('selected')` / `rendition.on('selected')` |
| 2 | 删除标注 | P4a 已定位并修复（sha 过期 + 冲突并集复活，见 §3 补充）；侧栏入口已在真实包验证 |
| 3 | 媒体删除后 reading 记录残留 | 本次实测确认不级联；P3 手工清理。**M4 前定入口**：随媒体删除询问，或设置项「清理孤儿记录」 |
| 4 | 暗色第二组合（OS 深 + 手动深） | P4b-3 与 P3-G5 同口径补 |
| 5 | 字号变化视觉复验 | 字号 UI 在 P4b；目前以窗口重排覆盖同一路径，P4b-2 必须用真实字号变化复验 |

## 5. P4a：目录 / 翻页 / 侧栏分组 / 删除语义

### 目录（TOC）

- 会话层读取 `book.loaded.navigation.toc`，深度优先扁平化并保留 `depth`；目录 href 先直接查 `spine.get`，失败再按导航文档目录拼接、再按规范化路径/文件名唯一匹配兜底，命中后统一改写为 spine 的 section href，保证 `display(href)` 可用；无法对齐的条目置 `spineIndex: -1` 并禁用。
- 当前章用 `relocated` 的 `location.start.index`（spine 位置）对齐目录，不依赖 href 字符串；同一 section 的多个子条目只高亮第一个。
- 专项单测 `tests/features/reading/epub-toc.test.ts`（7 条）：直查命中、导航文档目录拼接命中、规范化路径唯一匹配、三路未命中 `-1`、同名文件不唯一不猜测、`#fragment` 子条目基线（只跳文件起点）、嵌套 `depth` 与空 label 回退。
- P4b 拆出 `epub-toc.ts` 后，`createEpubSession` 只把调用位置迁到新模块（`flattenEpubToc(navigation.toc, book.spine, navPath)`），TOC 路径无行为变化。
- 实测（3 章测试书）：目录列出 3 章 → 点击第 2/3 章正文切换、当前章高亮跟随；关闭重开后定位第 3 章，目录高亮第三章。单章书 TOC 正常显示 1 项，无回归。

### 上一章 / 下一章

- 章级列表由目录按 `spineIndex` 去重得到；按当前 spine 位置取前/后一项，首章禁用「上一章」、末章禁用「下一章」。
- 实测：第 3 章点「下一章」无变化；连点「上一章」到第 1 章后再点无变化；反向逐章返回正常。

### 侧栏按章节分组

- 分组键优先用标注的 `anchor.chapterHref`，缺失时用 CFI 的章节段；组标题取目录同 spine 的顶层条目，找不到则回退「第 N 章」。
- 组内按 `createdAt` 升序（同时间再按 `compareEpubCfi`）；组按 spine 阅读顺序排列。
- 实测：第 1 章黄高亮 + 第 2 章绿高亮 → 侧栏两组、组标题为目录名、当前章组标题高亮；点组标题跳回第 1 章，黄色高亮可见；删除第 2 章标注后分组消失、计数归零。

### 删除的并发语义（墓碑）

- `ReadingAnnotationV1` 新增可选 `deletedAt`；删除写墓碑并刷新 `updatedAt`，不从数组移除。合并沿用同 id `updatedAt` 较新者胜，因此「远端修改 + 本地删除」「远端删除 + 本地修改」都由较新一方决定。
- 渲染、计数、高亮注入过滤墓碑；墓碑留在记录里由 M4 的 orphan/清理入口回收。
- 单测：`tests/features/reading/annotation-merge.test.ts` 新增两条「删除 vs 修改」用例；`pnpm test` 1994 pass。
- 范围：P4a 只改 EPUB 删除路径；PDF 删除仍在 reducer 内移除（`docs/contract.md` 已注明，M4 统一）。

### 删除保存失败的反馈

- 保存失败（只读 / 磁盘满 / 重试仍冲突）时回滚标注到上次成功写入的内容，并重建高亮，提示「标注保存失败，已恢复上次内容」（只读时为「知识库为只读，本次标注修改未保存，已恢复上次内容」）。
- 实测：用 `chflags uchg` 冻结 reading 目录后删除标注 → 侧栏计数先 0、约 0.6s 后回到 1，高亮矩形恢复，记录文件未变，底部出现上述提示；解冻后删除恢复正常。
- 环境坑：macOS 会把 `~/Documents` 下目录的权限自动重置为 700，`chmod 555` 无法稳定构造只读场景，必须用 `chflags uchg`。

### 清理

- P4a 使用的 3 章测试书已从媒体库删除，对应 reading 记录（orphan）手工移除；媒体库恢复为 P1 EPUB + M2 PDF 两本。

### 登记（M4/M5）

- 墓碑数组长期增长：删除不物理移除，频繁增删会持续放大记录并向 4 MiB 上限施压；M4/M5 定清理策略。
- 多级嵌套目录：`depth` 缩进、父级条目跳转、当前章对齐需在 M5 用至少一本真实多级目录 EPUB 冒烟（简单书覆盖不到）。

## 6. P4b-1 字号偏好与工具条

- 偏好：`features/reading/epub-font-size.ts`，localStorage 键 `ember.reader.fontSize`，档位 15/17/19/21/23，默认 17px（与正文 CSS 基准一致）；缺失/非法/存储异常回落默认。单测 7 条。
- 优先级：单一全局偏好（A）。设置→外观与阅读器工具条写同一键，后写者生效；设置项文案明确「工具条调整会同步此值」。
- 跨窗口：设置面板写 21 → 打开 P1 阅读器，工具条显示 21，正文按 21px 渲染（同一 localStorage 分区，验证通过）；工具条 A+ 21→23 立即生效，A− 回 21；关闭重开仍为 21。验证后已恢复 17。
- 渲染：`session.setFontSize` 调 `rendition.themes.fontSize`，不重建 rendition；首屏即重排（标题/正文 AX 尺寸随字号变化），未额外调用 `resize`。分页边界与高亮重锚的结论留给 P4b-2。
- 范围：PDF 缩放未改动；设置面板只新增 EPUB 字号行。
- 复核确认（库切换）：设置→知识库与媒体库只有「切换 → 确定切换」两步用户操作，代码无自动切换路径；验收期间切到 iCloud 库为手动操作。已切回 EmberVault；`reading/` 仍为 P1（`b1cd…`）与 PDF（`f854…`）两条记录，文件名（内容 sha）与 `media.hash` 一致，P1 标注仍为 0、进度 CFI 仍在第 2 章，PDF 页码/比例保持。未留存切换前的记录文件级 sha，无法逐字节比对，但未发现字段改写或记录缺失。
- 复核确认（高亮重锚抽取）：`scheduleHighlightRefresh` 使用单一定时器 + `clearTimeout`，字号与 resize 共用；resize 路径行为不变（P3-G1 仍生效），组合与重叠触发见 §7。

## 7. P4b-2 字号变化后的分页与高亮复验

> 口径：真实字号变化，不以窗口 resize 代替。测试书「P4b 长文分页测试书」（`long1.xhtml` 80 段，段长一致），高亮为 P02 开头 10 字的**部分文本选区**（`epubcfi(/6/2!/4/6,/1:0,/1:10)`），标注侧栏全程打开以固定内容宽度。每页字数按截图行数 × 每行可见字数估算。

| 字号 | 页 1 可见内容（标题除外） | 估算可见字数 | 高亮矩形 |
|---|---|---|---|
| 15px | P01 全（3 行）+ P02 全（3 行）+ P03 前 2 行 | ~8 行 / ~290 字 | 精确覆盖，无横向溢出（`/tmp/p4b2-15.png`） |
| 17px（基准） | P01 全（4 行）+ P02 前 3 行 | ~7 行 / ~190 字 | 精确覆盖（`/tmp/p4b2-17-sidebar.png`、`p4b2-combo-17.png`） |
| 19px | P01 全（4 行）+ P02 前 2 行 | ~6 行 / ~150 字 | 精确覆盖（`/tmp/p4b2-19.png`） |
| 21px | P01 全（5 行），P02 移到页 2 | ~5 行 / ~105 字 | 点侧栏引文跳转后精确覆盖（`/tmp/p4b2-21-jump.png`） |
| 23px | P01（4–5 行），P02 移到页 2 | ~4–5 行 / ~95 字 | 跳转后精确覆盖，无横向溢出（`/tmp/p4b2-23-jump.png`） |

- 正向 17 → 19 → 21 与反向 21 → 19 → 17 的页 1 组成可逆；反向 17 与基准一致（`/tmp/p4b2-17-rev.png`）。
- 每页可见字数随字号单调变化（15→23 约 290→95 字），即引擎在 paginated 模式下重算了每页行数/列数，不是只放大字形。
- 侧栏引文、分组「长文第一章」与计数 1 全程不变；当前章标题未漂移。

### resize + 字号组合（`scheduleHighlightRefresh` 竞态）

- 17px 下窗口 720→560：高亮仍精确覆盖（`/tmp/p4b2-combo-resized.png`），resize 路径与 P3-G1 一致。
- 560 宽下快速连点 A+（17→19→21，间隔 150ms）：页 1 变为标题 + P01，无重复/残影高亮（`/tmp/p4b2-combo-21.png`）；点引文跳转后精确覆盖（`/tmp/p4b2-combo-21-jump.png`）。
- 拖宽（560→720）后立即 A+ 到 23：无重复高亮，跳转后精确覆盖（`/tmp/p4b2-race-a.png`、`p4b2-race-a-jump.png`）。
- A−（23→21）后立即拖窄（720→560）：字号定时器在拖拽期间触发，P02 仍在页首，高亮精确覆盖（`/tmp/p4b2-race-b.png`）。
- 代码：`scheduleHighlightRefresh` 单定时器 + `clearTimeout`，resize 与字号共用；卸载时清理。

### 结论

- 判定通过：每页字数随字号变化且高亮不偏 → 引擎自动重算分页，**不需要追加 `rendition.resize(w,h)` 兜底**。
- 观察（不阻塞）：字号变化保持的是「当前页/版位」而非高亮段落的 CFI；当高亮段靠近分页边界时，连续改字号可能让它落到相邻页（21/23 档需点侧栏引文回到高亮段）。点引文后矩形始终精确，属于翻页位置保持语义，不是 CFI 重锚失败；是否改为「改字号后按当前位置 CFI 回锚」留待后续 UX 决策。

## 8. P4b-3 暗色组合补验（OS 深 + 手动深）

- 环境：macOS `AppleInterfaceStyle=Dark`；设置→外观手动选「深色」（跟随系统、浅色均未选）。
- P4b 长文测试书、17px、黄色高亮「P02 这是用于验证」：亮黄底 + 深色字，在深底浅字的正文中对比清晰，无发灰或透明度过低；无遮挡（`/tmp/p4b3-dark-manual.png`）。
- 与 P3-G5 合并：浅 + 浅（通过）、浅 + 手动深（通过）、深 + 手动深（本轮通过），P3-G5 的待补项已闭环。
- 结束后恢复「跟随系统」（OS 仍为深色），字号 17。

## 9. P4b-4 GUI 冒烟与收尾

- 媒体库清理后「全部（2）」：仅 P1 EPUB + `ember-big300` PDF；`reading/` 仅 `b1cd…`、`f854…` 两条记录，P1 标注仍为 0、progress 仍在第 2 章（`epubcfi(/6/4!/4/2/1:0)`；冒烟导航后 `updatedAt` 刷新）。
- P1 阅读器：书名回填正常；工具条 17px；目录为 3 章且当前章第 2 章；上一章 → 第 1 章、下一章 → 第 2 章；关闭正常，无崩溃/白屏。
- 字号偏好：localStorage `ember.reader.fontSize = 17`（UTF-16LE `31 00 37 00`）。
- 测试数据：P4b 测试书经媒体库删除（移入系统回收站），orphan reading 记录与空的 `media/doc/72` 目录已清理。
- 结论：P4b 全部完成；P4b-1 复核两项（库切换为手动、`scheduleHighlightRefresh` 抽取）见 §6/§7。

## 10. 回归与构建

P3 收口代码：`pnpm typecheck` / `pnpm lint` / `pnpm test`（1992 pass）/ `pnpm gate` / `pnpm build` 全绿。`SelectionToolbar` 仅收窄入参类型（`PdfSelection` → `{ quote }`），PDF 分支无行为变化，M2 既有测试全绿。