# Spec：M4a 导出地基（纯函数）

> 状态：已批准并实施（A1–A4 完成，等待验收）。
> 上游：`docs/roadmap-v1.5.md` §3.5（重复导出规则）、§4.8（Markdown 格式）、§5 M4。
> 范围边界：本阶段只做 `src/core` 纯逻辑与单测；**不做**阅读器按钮、画布入口、删除清理、UI 修复（这些属 M4b）。

## 1. 目标

交付两个零 React / 零 IPC / 零 IO 的纯函数，并用单测钉死行为：

1. `buildReadingMarkdown(record, options?)`：把 `ReadingRecordV1` 的标注渲染为可写入知识库的 Markdown 全文（含 frontmatter）。
2. `decideReadingExport(input)`：根据标注数量、`lastExport` 记录与当前文档 SHA，判定首次导出 / 静默覆盖 / 三选一 / 禁用。

## 2. 文件与导出

### 2.1 新增 `src/core/reading/export-markdown.ts`

只依赖类型与 `yaml`（`src/core/frontmatter-edit.ts` 已使用同一依赖），复用 `./epub-anchor.ts` 的 `compareEpubCfi`。

```ts
import type {
  ReadingAnnotationV1,
  ReadingExportV1,
  ReadingRecordV1,
} from '../../types/ipc.ts';

export interface ReadingExportOptions {
  /** 覆盖 frontmatter id；缺省用 deriveReadingNoteId(record)。 */
  readonly noteId?: string;
  /** 导出时刻；缺省 `new Date()`，测试必须注入。 */
  readonly now?: Date;
  /** EPUB spine 顺序（href 数组）；缺省按 href 字典序。 */
  readonly chapterOrder?: readonly string[];
  /** 章节 href → 展示标题；缺省用 anchor.chapterLabel，再回退 href。 */
  readonly chapterTitles?: Readonly<Record<string, string>>;
  /** 本地时间格式化；缺省 zh-CN 24 小时制。测试可注入固定串。 */
  readonly formatLocalTime?: (date: Date) => string;
}

export function deriveReadingNoteId(record: ReadingRecordV1): string;
export function buildReadingMarkdown(
  record: ReadingRecordV1,
  options?: ReadingExportOptions,
): string;

export type ReadingExportAction = 'create' | 'overwrite' | 'prompt' | 'disabled';
export type ReadingExportReason =
  | 'no-annotations'
  | 'no-previous-export'
  | 'previous-missing'
  | 'unchanged'
  | 'user-edited';

export interface ReadingExportDecision {
  readonly action: ReadingExportAction;
  readonly reason: ReadingExportReason;
}

export interface ReadingExportDecisionInput {
  /** 可导出的标注数（已排除墓碑与格式不符项）。 */
  readonly annotationCount: number;
  readonly lastExport?: ReadingExportV1 | null;
  /** 目标文档当前 SHA；`null` 表示 lastExport.docPath 已不存在。 */
  readonly currentDocSha: string | null;
}

export function decideReadingExport(
  input: ReadingExportDecisionInput,
): ReadingExportDecision;
```

### 2.2 新增 `tests/core/reading/export-markdown.test.ts`

`node:test` + `node:assert/strict`，所有涉及时间的用例注入固定 `now` / `formatLocalTime`。覆盖：

- PDF：按页升序、同页按 `createdAt`、页备注排在同页高亮之后；墓碑剔除。
- EPUB：按 `chapterOrder`（缺失时 href 字典序）、章内按 `compareEpubCfi`、章备注排后、章节标题回退顺序（chapterTitles → chapterLabel → href）。
- 转义：引文含 `>`、CRLF、首尾空白；多行引文每行都有 `> `；书名/作者含 Markdown 特殊字符不破坏结构。
- frontmatter：字段集合与顺序、`summary` 为「N 条标注」、`source/sourceHash/sourceFormat`、`created = media.importedAt`、`updated = now.toISOString()`、`id` 稳定（同一 record 两次调用一致）。
- 空标注（全部墓碑 / 无标注）→ 返回空串。
- `decideReadingExport` 五种分支各一条，外加边界：`lastExport` 存在但 `currentDocSha === null` → `create`。

### 2.3 更新 `.trae/specs/m4-export-integration/tasks.md`

加入 M4a 任务清单与勾选状态；保留现有 UI-1～UI-4（M4b 阶段执行）。

## 3. 行为决策（需按此实现，不再另行发挥）

### 3.1 frontmatter

键顺序固定：`id`、`title`、`summary`、`tags`、`aliases`、`created`、`updated`、`source`、`sourceHash`、`sourceFormat`。

- `id`：`deriveReadingNoteId(record)`，从 `media.importedAt`（48 位毫秒时间戳）与 `media.hash`（取前 10 字节 = 80 位）确定性编码为 26 位 Crockford Base32 ULID。**同一书重复导出 id 不变**，避免破坏双链与历史。
- `title`：`record.media.title`。
- `summary`：`${N} 条标注`，N 为实际导出条数。
- `tags`：`['阅读笔记']`；`aliases`：`[]`。
- `created`：`record.media.importedAt`（稳定）；`updated`：`now.toISOString()`。
- `source`：`record.media.path`；`sourceHash`：`record.media.hash`；`sourceFormat`：`record.media.format`。
- 用 `yaml.stringify(data, { lineWidth: 0 })` 生成，避免长标题被折行；输出 `---\n…\n---\n\n`。

### 3.2 正文

```text
# <书名>

> 作者：<author 或「未知」>
> 来源：`<media.path>`
> 标注：<N> 条 · 导出于 <本地时间>

## <分组标题>

> <引文，每行加 "> ">

**备注**：<备注>        ← 仅当 note 非空

---

## <下一分组标题>
...
```

- 头部与第一个分组之间空一行；条目之间用 `\n\n---\n\n` 连接；文件以单个换行结尾。
- 分组标题：PDF `第 <page> 页`；EPUB 用 `options.chapterTitles[href] ?? anchor.chapterLabel ?? href`。
- 条目 = 引文块（若 `quote` 非空）+ 备注行（若 `note` 非空）。空备注的高亮只输出引文。
- 排序：
  - PDF：`page` 升序 → 组内 `createdAt` → `id`；`kind: 'note'` 统一排在 `highlight` 之后。
  - EPUB：章节按 `chapterOrder.indexOf(href)`（不在表内排末尾再按 href）→ 章内 `compareEpubCfi(cfiRange)` → `createdAt` → `id`；`kind: 'note'` 排后。
- 过滤：`deletedAt` 非空剔除；anchor 类型与 `media.format` 不符剔除；`quote` 与 `note` 都为空且 `kind === 'note'` 的条目剔除（无内容可导出）。
- 转义：
  - 引文：CRLF→LF，逐行 trim 尾部空白，每行前缀 `> `（空行输出 `>`）。
  - 书名/作者：换行折叠为空格；反斜杠与 Markdown 行内特殊字符加反斜杠转义。
  - 路径：放进反引号内；若路径含反引号则用双反引号包裹（理论上 media 路径不会出现）。
- 不导出颜色、进度、锚点坐标。

### 3.3 重复导出判定

按顺序短路返回：

| 条件 | action | reason |
|---|---|---|
| `annotationCount <= 0` | `disabled` | `no-annotations` |
| 无 `lastExport` | `create` | `no-previous-export` |
| `currentDocSha === null` | `create` | `previous-missing` |
| `currentDocSha === lastExport.docSha` | `overwrite` | `unchanged` |
| 其它（SHA 不同） | `prompt` | `user-edited` |

`prompt` 的「另存 / 覆盖 / 取消」由 M4b UI 呈现；本阶段不定义 UI 枚举。

## 4. 验证

```bash
node --import ./tests/helpers/css-hooks.mjs --test tests/core/reading/export-markdown.test.ts
pnpm typecheck
pnpm lint
pnpm test
```

全绿后提交 M4a 验收报告：格式样例（一段 PDF、一段 EPUB 的完整输出）、决策分支表、边界用例清单。

## 5. 明确不做

- 不新增 IPC、不改 Rust、不改 `ReadingRecordV1` 类型。
- 不接 `createDoc` / `writeDocText` / SHA 计算（调用方负责）。
- 不生成第二个 ULID 库或引入依赖。
- 不动 M4b 的 UI、画布入口、删除清理与状态色。