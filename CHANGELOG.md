# Changelog

本项目所有值得注意的变更都记录在此文件。

格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。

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
- 各节点状态行提示色尚未统一（路由/汇总、分块、抓取分别使用不同语义色），计划 1.4.1 统一调整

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

## [Unreleased]
