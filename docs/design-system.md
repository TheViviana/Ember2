---
name: Chessboard
colors:
  primary: "#c2410c"
  success: "#166534"
  warning: "#92400e"
  danger: "#b91c1c"
  surface: "#f6f3ee"
  text: "#34302b"
  neutral: "#ebe4da"
typography:
  h1:
    fontFamily: "Geist Sans"
    fontSize: 3rem
  wordmark:
    fontFamily: "Source Serif 4"
    fontSize: 4.2rem
  body-md:
    fontFamily: "Roboto"
    fontSize: 1rem
  label-caps:
    fontFamily: "Anonymous Pro"
    fontSize: 0.75rem
  sourceScale: "desktop-first expressive scale"
  weights: "100, 200, 300, 400, 500, 600, 700, 800, 900"
rounded:
  sm: 4px
  md: 8px
spacing:
  sm: 4px
  md: 8px
  sourceScale: "4/8/12/16/24/32"
---

## Overview

国际象棋语言是 Ember2 的视觉身份（2026-11-30 用户定稿，替换 Futuristic / FlareMo 基调）。它不是把棋盘贴满界面，而是一套结构规则：

- **模式即格色**：浅色 = 白格暖纸，深色 = 黑格暖墨；主题切换用斜向扫光过渡。
- **火焰唯一**：橙色是全局唯一强调色，只表达主操作、激活与品牌落款，绝不参与黑白格语义。
- **棋子只给六个核心功能**：后=搜索、马=AI、车=画布、象=看板、王=设置、兵=新建；其余图标保持普通线性图标。
- **棋盘微纹理只进骨架**：侧栏缩进、空状态、选中反馈；画布背景保持纯色 + 功能点阵，不铺棋盘格。

## Style Foundations

- **Visual style:** chessboard / editorial（克制的棋盘骨架 + 暖纸暖墨 + 单一火焰）
- **Typography scale:** desktop-first expressive scale
- **Typography fonts:** primary=Roboto（正文回退）、display=Geist、serif=Source Serif 4（开屏字标）、mono=Anonymous Pro
- **Typography weights:** 100, 200, 300, 400, 500, 600, 700, 800, 900
- **Color palette:** flame（唯一强调）+ 中性纸墨 + 功能状态色
- **Spacing scale:** 4/8/12/16/24/32

## Colors

- **Flame / Primary (#c2410c):** 全局唯一强调色（浅色档；深色档 `#fb923c`）。用于主操作、激活态、端口/连线激活、开屏落款「2」与主题扫光；不用于棋盘格、画布底色、空状态或选中底纹。
- **Success (#166534):** 正向绿，仅状态语义。
- **Warning (#92400e):** 警示琥珀，仅状态语义。
- **Danger (#b91c1c):** 负向红，仅状态语义。
- **Surface (#fbf9f5):** 浅色节点卡片；深色档见 tokens。
- **Text (#34302b):** 浅色正文；深色档 `#e5e1da`。
- **Neutral (#ebe4da):** 白格模式下的暗格；黑格模式见 `--ember-square-dark`。

## 运行时主题（`tokens.css` 为唯一来源）

- 窗口底色：`--ember-bg-void` = 浅色 `#f6f3ee` / 深色 `#161412`（暖黑），无边框窗口启动无白闪（index.html 首屏同色）。
- 画布底色：`--ember-canvas-base` = 浅色 `#f6f3ee` / 深色 `#100e0d`。画布只保留这一层纯色 + 功能点阵；不叠暖色光晕、照片、暗角或颗粒。
- 模式即格色：`--ember-square-light` / `--ember-square-dark` 是中性纸张语义。浅色档 `#f6f3ee` / `#ebe4da`，深色档 `#1c1916` / `#12100e`。格色永远不带火焰色。
- 主题切换：`appearance.ts` 依次加 `theme-transition`（360ms 颜色过渡）与 `theme-sweep`（640ms 斜向扫光），结束后摘除；扫光用 `--ease-in-out`，由宽 `--ember-sweep-bloom` 光晕 + 窄 `--ember-sweep-core` 亮核组成轻微 bloom；`prefers-reduced-motion: reduce` 时关闭扫光。
- 所有颜色、尺寸、层级优先通过 token 引用；组件 CSS Module 中禁止新增裸色值（`var(--token, fallback)` 的回落值除外），禁止在组件中新增裸 `blur()` 半径，禁止新增跨组件裸 `z-index`（局部层叠上下文内的相对层序可用 1/2，但跨组件层级必须使用 `--layer-*`）；内联 `style` 仅允许窗口几何与画布 CSS 变量（`--node-*` / `--viewport-*` 等）。
- 字体仅本地 `@font-face`（Geist / Roboto / Anonymous Pro / Source Serif 4），禁止任何远程字体或图标库。

## 棋盘语言

### 微纹理层级

- 令牌：`--board-square`（8px 微格）、`--board-texture`（≈3% 中性格纹）、`--board-texture-strong`（≈8% 中性格纹）、`--ember-board-check` / `--ember-board-check-strong`。
- **允许**：
  - 侧栏缩进：目录树每一层在缩进槽放一枚 6px 棋盘坐标点（`TreeRow` 的 `--tree-depth`），深度 0 不显示。
  - 空状态：文档树与画布空态共用一枚 24px 的 2×2 棋盘格标记。
  - 选中反馈：目录行、画册行、文档树行用格纹底 + 中性色指示条；不使用火焰色。
- **禁止**：把棋盘纹理当墙面铺满侧栏或画布；用格纹做装饰边框；让火焰色进入格色或选中底纹；给格纹加随滚动方向的视差（阅读层保持静止，避免运动敏感与合成开销）。

### 火焰唯一

- 令牌：`--ember-flame`、`--ember-flame-hover`、`--ember-flame-pressed`、`--ember-flame-bright`、`--ember-flame-veil`、`--ember-flame-glow`、`--ember-flame-glow-soft`。
- 允许：主按钮/主操作、端口与连线激活、AI 运行时焦点、开屏火焰与字标「2」、主题扫光。
- 禁止：黑白格纹理、画布底色、空状态图标、选中行底纹、普通信息图标。功能状态色（成功/警告/危险/信息）保留语义，不视为第二强调色。

### 开屏动画

- 触发：每次应用进程启动播放一次；系统开启「减少动态效果」时直接呈现终帧，停留 700ms 后淡出。
- 镜头：140vmax 棋盘平面从 `rotateX(62deg)` 高角度俯瞰推进到 `rotateX(16deg)` 低角度贴地，用时 2800ms，缓动 `--ease-cinematic`（慢起、长收）；远端以顶部 horizon 渐隐 + 暗角收边，读成有纵深的桌面而不是墙纸。
- 火焰：视口坐标下的一条斜向拉长火线（外焰 + 亮核两层径向色），从右下角扫到左上角，2800ms 内横穿并淡出；不随棋盘透视被推到画面外。
- 余烬：6 枚 3–6px 火焰色方块，上浮时长 1400–2300ms 不等，轻旋转消散；随机感来自尺寸/时长/延迟差异，不依赖运行时 JS。
- 落款：1350ms 后「Ember2」以衬线字 + 10px 模糊升起，火焰色上标「2」，下方接 8px 高棋盘格横线与等宽字标签「本地知识画布」。
- 计时：最短停留 2600ms，淡出 560ms；启动失败时同样播完再显示错误，不用开屏遮挡错误。

## 图标

- **核心六枚棋子线稿**（`src/ui/piece-icons.tsx`）：24 坐标系、1.25px 有效描边、`currentColor`、无填充，与普通线性图标同规格；轮廓以 Lucide 棋子图标（ISC）为基准，按 Ember 的描边与按钮尺寸重新取景。
  - 后 = 搜索（`QueenIcon`，Topbar 搜索）
  - 马 = AI（`KnightIcon`，AI 浮窗入口关闭态）
  - 车 = 画布（`RookIcon`，Topbar 画布）
  - 象 = 看板（`BishopIcon`，Topbar 看板）
  - 王 = 设置（`KingIcon`，Topbar 设置）
  - 兵 = 新建（`PawnIcon`，空状态「新建文档」与侧栏「新建画布」）
- 除这六处外，其余功能一律使用原有普通线性图标；不得把棋子扩展到工具栏、菜单或状态栏。
- AI 按钮开启态仍为普通 ×，两态都保持 16px，不出现 18px 断档。

## 应用图标

- **2026-11-15 用户提供新图标（Ember Notes 2），以下为现行规范，不随棋盘语言更换**：
  - 纯黑背景，居中组合字标：「Ember」白色 + 上标「Notes」青色 + 大号青色「2」+「Ember」下青色下划线（青色为图内主色）；
  - 源稿 512×512（用户手稿，存 `src-tauri/icons/source-512.png`），1024 档由源稿上采样生成；
  - 导出 16 / 32 / 64 / 128 / 256 / 512 / 1024 PNG + `icon.icns` + **`icon.ico`（16~256 PNG 压缩条目，Windows 缺口已补）**。

## 窗口边框

- 无系统外框（`decorations: false`），窗口底色 `--ember-bg-base`（#0a0a0a），四角为直角。
- 自绘交通灯：直径 `--window-control-size`（12px），间距 8px，距左上 `--window-controls-inset`（14px），层级 `--layer-chrome`。
- 拖拽区 = 顶栏整条（按钮与输入区除外），走 Tauri `data-tauri-drag-region`；双击拖拽区切换最大化由应用自己处理 —— Tauri 内置的双击路径调用 `internal_toggle_maximize`，它会先查 `is_maximizable()`，无边框窗口没有 zoom button 因而恒为 false，结果是静默无反应。
- 缩放热区：四边 + 四角共 8 处，宽 `--window-resize-grip`（6px）；最小尺寸 960 × 640。
- macOS 上 `startResizeDragging` 在 tao 0.37 返回 `NotSupported` 且被运行时吞掉，**不得使用**；缩放走自实现（Rust 侧 `window_resize_frame` 命令，见 src-tauri/src/commands/window.rs；P3 chrome 接线）。

## 无限画布

- 绘制层级：网格 → 连线 → 节点（组在节点层内部排序沉底）→ 框选 → 画布工具条（过滤/书签/最近编辑）→ 引线菜单/右键菜单 → 浮窗层 → 图片大图浮层 → 窗口 chrome（用 `--layer-*`）。
- 背景：纯色 `--ember-canvas-base` + 功能点阵 `--ember-canvas-grid`；不铺棋盘格，不叠氛围层。棋盘语言只存在于侧栏、空状态与选中反馈。
- 节点默认 160 × 96（`.node` 盒），最小 160 × 100 为旧文档兼容下界；圆角 `--ember-node-radius`（18px），1px 边框 `--ember-node-border`，选中用灰系 `--ember-border-focus`（去发光），阴影 `--ember-node-shadow`。
- 文章节点内容：标题单行省略、标签 chips 最多 6 个（多余显示 `+n`）、简介最多 4 行省略；简介为空不显示文案，CSS `.docSummary:empty` 以 `min-height` 保留两行空白占位；标签自然换行不裁行。（CR-20261119-12 取代 CR-05 卡片三件套）
- 文档节点内容模式：**只看显式 `h > 96px`** 才展开正文（零 schema 变更，状态由既有 `w/h` 表达）——autoH 自动撑高卡片但不触发模式切换；标题保持单行，其余高度为只读纯文本滚动区（`overflow-y: auto`、`overscroll-behavior: contain`），滚轮在内容区消费、不缩放画布；缩回 96px 恢复卡片三件套。正文与元数据均为预览数据：已打开文档取编辑器 live text，否则一次性 `vault_read` 快照（尾部标注「预览快照」），单篇截断 20000 字符并提示；正文 LRU ≤8 篇、元数据 LRU ≤32 篇，内容滚动 DOM 仅对视口内可见节点挂载。
- 自由文本节点：正文就地编辑，底色 `--ember-node-bg-note`。
- 连线：1.5px 贝塞尔曲线，默认 `--ember-edge`，激活 `--ember-edge-active`（火焰色）；关系标签以胶囊渲染。
- 手势：滚轮以光标为锚点缩放（夹紧 0.05–8）；空格或中键拖拽平移；空白处拖拽框选（相交即选中，组不参与框选）；拖动节点按 `ui.canvasGrid` 吸附；双击自由文本节点就地编辑；单选节点右下角提供 12 CSS px 缩放手柄，自由调整宽高，最小 80×48、单边上限 10000，Esc 还原；显式 `w/h` 经统一状态机、`updateNode` 与统一历史持久化，未显式设置时不向旧文档补字段。
- 落格反馈：节点拖拽提交后加 180ms `data-settle` 微回弹（先抬 1px、再下沉 0.5px，`scale 1.012 → 0.998 → 1`），只改 transform、不碰 left/top；`prefers-reduced-motion` 时关闭。
- 画布几何只能通过 CSS 变量传给组件（`--node-*` / `--viewport-*` / `--canvas-grid-*` / `--marquee-*`），组件内联 `style` 只允许出现这些变量名，颜色 / 字体 / 间距仍必须来自 `tokens.css`。
- 框选：填充 `--ember-marquee-fill`，描边 `--ember-marquee-border`。
- 右键菜单：宽 `--menu-width`（220px），行高 `--menu-item-height`（30px），底色 `--ember-menu-bg`，悬停 `--ember-menu-hover`，分隔线 `--ember-menu-separator`；支持 ↑↓ / Enter / Esc。
- 外观设置不再提供「动态背景」开关；旧的氛围栈（wash / 照片 / 暗角 / 颗粒）已移除。

## 背景

- 删除全局 `body::before` 网格；网格由画布自绘（`--ember-canvas-grid` / `--ember-canvas-grid-major` / `--ember-canvas-grid-gap`），避免与画布网格叠加。
- 主题切换扫光由 `html.theme-sweep::after` 绘制，使用 `--ember-theme-sweep` 与 `--layer-theme-sweep`，不进入任何组件层。