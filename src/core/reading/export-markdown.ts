/**
 * 阅读标注导出为 Markdown（零 React / 零 IPC / 零 IO）。
 *
 * 两个纯函数：
 * - `buildReadingMarkdown`：把一本书的标注按页 / 章节渲染成可直接写入知识库的全文；
 * - `decideReadingExport`：根据 `lastExport` 与目标文档当前 SHA 判定导出动作。
 *
 * 复用 `compareEpubCfi` 做章内阅读顺序；frontmatter 用 `yaml` 生成，避免手写标量转义。
 */
import { stringify as stringifyYaml } from 'yaml';
import type {
  ReadingAnnotationV1,
  ReadingEpubAnchor,
  ReadingExportV1,
  ReadingPdfAnchor,
  ReadingRecordV1,
} from '../../types/ipc.ts';
import { compareEpubCfi } from './epub-anchor.ts';

// ---------------------------------------------------------------- options

export interface ReadingExportOptions {
  /** 覆盖 frontmatter id；缺省用 `deriveReadingNoteId(record)`。 */
  readonly noteId?: string;
  /** 导出时刻；缺省 `new Date()`，测试应注入固定值。 */
  readonly now?: Date;
  /** EPUB spine 顺序（章节 href 数组）；缺省按 href 字典序。 */
  readonly chapterOrder?: readonly string[];
  /** 章节 href → 展示标题；缺省用 anchor.chapterLabel，再回退 href。 */
  readonly chapterTitles?: Readonly<Record<string, string>>;
  /** 本地时间格式化；缺省 zh-CN 24 小时制。 */
  readonly formatLocalTime?: (date: Date) => string;
}

// ---------------------------------------------------------------- note id

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const MAX_TIME = 2 ** 48 - 1;

function encodeTime(ms: number): string {
  let value = Number.isFinite(ms) ? Math.trunc(ms) : 0;
  if (value < 0) value = 0;
  if (value > MAX_TIME) value = MAX_TIME;
  let out = '';
  for (let index = 0; index < 10; index += 1) {
    out = (CROCKFORD[value % 32] ?? '0') + out;
    value = Math.floor(value / 32);
  }
  return out;
}

/** 80 位熵：合法 SHA-256 取前 20 个十六进制字符；非法值按可打印字符降级，保持确定性。 */
function entropyHex(hash: string): string {
  const lower = hash.toLowerCase();
  if (/^[0-9a-f]{20,}$/.test(lower)) return lower.slice(0, 20);
  return lower
    .replace(/[^0-9a-f]/g, '')
    .padEnd(20, '0')
    .slice(0, 20);
}

function encodeEntropy(hash: string): string {
  let value = BigInt(`0x${entropyHex(hash)}`);
  let out = '';
  for (let index = 0; index < 16; index += 1) {
    out = (CROCKFORD[Number(value & 31n)] ?? '0') + out;
    value >>= 5n;
  }
  return out;
}

/**
 * 由书籍元数据派生稳定的 26 位 ULID：时间取 `importedAt`，熵取 `media.hash`。
 * 同一本书重复导出得到同一 id，避免破坏双链与历史版本关联。
 */
export function deriveReadingNoteId(record: ReadingRecordV1): string {
  const parsed = Date.parse(record.media.importedAt);
  return encodeTime(Number.isNaN(parsed) ? 0 : parsed) + encodeEntropy(record.media.hash);
}

// ---------------------------------------------------------------- escaping

/** 行内文本转义：折叠换行，并转义会改变结构的 Markdown 字符。 */
function escapeInline(value: string): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(/\s*\n\s*/g, ' ')
    .trim()
    .replace(/[\\`*_[\]<>]/g, '\\$&');
}

function inlineCode(value: string): string {
  return value.includes('`') ? `\`\` ${value} \`\`` : `\`${value}\``;
}

/** 引文块：每行 `> `，空行只保留 `>`，避免空行中断引用。 */
function quoteBlock(text: string): string {
  const lines = text
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''));
  while (lines.length > 0 && lines[0] === '') lines.shift();
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.map((line) => (line === '' ? '>' : `> ${line}`)).join('\n');
}

function noteBlock(note: string): string {
  return `**备注**：${note.replace(/\r\n?/g, '\n').trim()}`;
}

// ---------------------------------------------------------------- grouping

interface ExportEntry {
  readonly groupKey: string;
  readonly groupOrder: number;
  readonly heading: string;
  readonly kindRank: number;
  readonly cfi: string;
  readonly createdAt: string;
  readonly id: string;
  readonly annotation: ReadingAnnotationV1;
}

function hasContent(annotation: ReadingAnnotationV1): boolean {
  return (annotation.quote ?? '').trim() !== '' || (annotation.note ?? '').trim() !== '';
}

function isExportable(
  format: ReadingRecordV1['media']['format'],
  annotation: ReadingAnnotationV1,
): boolean {
  if (annotation.deletedAt !== undefined && annotation.deletedAt !== null) return false;
  if (annotation.anchor.type !== format) return false;
  return hasContent(annotation);
}

/**
 * 可导出标注数（墓碑、格式不符、空内容不计）。
 * 导出按钮的禁用态与 `lastExport.annotationCount` 共用同一口径。
 */
export function countExportableAnnotations(
  format: ReadingRecordV1['media']['format'],
  annotations: readonly ReadingAnnotationV1[],
): number {
  let count = 0;
  for (const annotation of annotations) {
    if (isExportable(format, annotation)) count += 1;
  }
  return count;
}

function chapterOrderIndex(href: string, order: readonly string[] | undefined): number {
  if (order === undefined) return Number.POSITIVE_INFINITY;
  const index = order.indexOf(href);
  return index < 0 ? Number.POSITIVE_INFINITY : index;
}

function chapterHeading(
  href: string,
  chapterLabel: string | undefined,
  titles: Readonly<Record<string, string>> | undefined,
): string {
  const title = titles?.[href]?.trim();
  const label = title !== undefined && title !== '' ? title : chapterLabel?.trim();
  return `## ${escapeInline(label !== undefined && label !== '' ? label : href)}`;
}

function pdfEntry(annotation: ReadingAnnotationV1, anchor: ReadingPdfAnchor): ExportEntry | null {
  if (!Number.isInteger(anchor.page) || anchor.page < 1) return null;
  return {
    groupKey: `pdf:${anchor.page}`,
    groupOrder: anchor.page,
    heading: `## 第 ${anchor.page} 页`,
    kindRank: annotation.kind === 'note' ? 1 : 0,
    cfi: '',
    createdAt: annotation.createdAt,
    id: annotation.id,
    annotation,
  };
}

function epubEntry(
  annotation: ReadingAnnotationV1,
  anchor: ReadingEpubAnchor,
  options: ReadingExportOptions,
): ExportEntry | null {
  const href = anchor.chapterHref.trim();
  if (href === '') return null;
  return {
    groupKey: `epub:${href}`,
    groupOrder: chapterOrderIndex(href, options.chapterOrder),
    heading: chapterHeading(href, anchor.chapterLabel, options.chapterTitles),
    kindRank: annotation.kind === 'note' ? 1 : 0,
    cfi: anchor.cfiRange,
    createdAt: annotation.createdAt,
    id: annotation.id,
    annotation,
  };
}

function collectEntries(
  record: ReadingRecordV1,
  options: ReadingExportOptions,
): ExportEntry[] {
  const entries: ExportEntry[] = [];
  for (const annotation of record.annotations) {
    if (!isExportable(record.media.format, annotation)) continue;
    const entry =
      annotation.anchor.type === 'pdf'
        ? pdfEntry(annotation, annotation.anchor)
        : epubEntry(annotation, annotation.anchor, options);
    if (entry !== null) entries.push(entry);
  }
  return entries;
}

function compareEntries(a: ExportEntry, b: ExportEntry, format: ReadingRecordV1['media']['format']): number {
  if (a.groupOrder !== b.groupOrder) return a.groupOrder < b.groupOrder ? -1 : 1;
  // 两章都不在 chapterOrder 中（或未提供顺序）时按 href 字典序，保证确定性。
  if (a.groupOrder === Number.POSITIVE_INFINITY && a.groupKey !== b.groupKey) {
    return a.groupKey < b.groupKey ? -1 : 1;
  }
  if (a.kindRank !== b.kindRank) return a.kindRank - b.kindRank;
  if (format === 'epub') {
    const byCfi = compareEpubCfi(a.cfi, b.cfi);
    if (byCfi !== 0) return byCfi;
  }
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

// ---------------------------------------------------------------- markdown

const DEFAULT_LOCAL_TIME = (date: Date): string =>
  new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date);

/** 单标量编码：交给 yaml 决定是否需要引号，避免手写转义漏掉边界。 */
function yamlScalar(value: string): string {
  return stringifyYaml(value, { lineWidth: 0 }).trimEnd();
}

function yamlFlowArray(values: readonly string[]): string {
  return stringifyYaml(values, {
    lineWidth: 0,
    collectionStyle: 'flow',
    flowCollectionPadding: false,
  }).trimEnd();
}

function frontmatter(record: ReadingRecordV1, count: number, now: Date, noteId: string): string {
  // 手写键序：yaml.stringify 整个对象会把顶层映射也转成 flow 风格。
  const lines = [
    `id: ${yamlScalar(noteId)}`,
    `title: ${yamlScalar(record.media.title)}`,
    `summary: ${yamlScalar(`${count} 条标注`)}`,
    `tags: ${yamlFlowArray(['阅读笔记'])}`,
    'aliases: []',
    `created: ${yamlScalar(record.media.importedAt)}`,
    `updated: ${yamlScalar(now.toISOString())}`,
    `source: ${yamlScalar(record.media.path)}`,
    `sourceHash: ${yamlScalar(record.media.hash)}`,
    `sourceFormat: ${yamlScalar(record.media.format)}`,
  ];
  return `---\n${lines.join('\n')}\n---\n\n`;
}

/**
 * 把一本书的全部有效标注渲染为 Markdown。
 * 没有任何可导出标注时返回空串（调用方据此禁用按钮）。
 */
export function buildReadingMarkdown(
  record: ReadingRecordV1,
  options: ReadingExportOptions = {},
): string {
  const entries = collectEntries(record, options).sort((a, b) =>
    compareEntries(a, b, record.media.format),
  );
  if (entries.length === 0) return '';

  const now = options.now ?? new Date();
  const formatTime = options.formatLocalTime ?? DEFAULT_LOCAL_TIME;
  const author = escapeInline(record.media.author?.trim() || '未知');

  const header =
    `# ${escapeInline(record.media.title)}\n\n` +
    `> 作者：${author}\n` +
    `> 来源：${inlineCode(record.media.path)}\n` +
    `> 标注：${entries.length} 条 · 导出于 ${formatTime(now)}`;

  const blocks: string[] = [];
  let currentGroup = '';
  for (const entry of entries) {
    const parts: string[] = [];
    const quote = (entry.annotation.quote ?? '').trim();
    if (quote !== '') parts.push(quoteBlock(quote));
    const note = (entry.annotation.note ?? '').trim();
    if (note !== '') parts.push(noteBlock(note));
    const body = parts.join('\n\n');
    blocks.push(entry.groupKey === currentGroup ? body : `${entry.heading}\n\n${body}`);
    currentGroup = entry.groupKey;
  }

  const body = blocks.join('\n\n---\n\n');
  return `${frontmatter(record, entries.length, now, options.noteId ?? deriveReadingNoteId(record))}${header}\n\n${body}\n`;
}

// ---------------------------------------------------------------- decision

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
  /** 目标文档当前 SHA；`null` 表示 `lastExport.docPath` 已不存在。 */
  readonly currentDocSha: string | null;
}

/**
 * 重复导出判定（roadmap §3.5）。顺序短路：
 * 无标注 → 无导出记录 → 目标已删 → SHA 一致（静默覆盖）→ 已手改（三选一）。
 */
export function decideReadingExport(input: ReadingExportDecisionInput): ReadingExportDecision {
  if (input.annotationCount <= 0) {
    return { action: 'disabled', reason: 'no-annotations' };
  }
  const last = input.lastExport;
  if (last === undefined || last === null) {
    return { action: 'create', reason: 'no-previous-export' };
  }
  if (input.currentDocSha === null) {
    return { action: 'create', reason: 'previous-missing' };
  }
  if (input.currentDocSha === last.docSha) {
    return { action: 'overwrite', reason: 'unchanged' };
  }
  return { action: 'prompt', reason: 'user-edited' };
}