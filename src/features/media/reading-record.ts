/**
 * 阅读记录初始化纯逻辑（零 React / 零 IPC）。
 *
 * M1 只在媒体导入后建一条空记录；标题来自源文件名。
 * M3 起 EPUB 可用 OPF 书名/作者覆盖（`titleOverride`/`author`），并记录
 * 原始文件名 basename（`sourceName`）供回填判定；PDF 记录形态不变。
 */
import type { ReadingFormat, ReadingRecordV1 } from '../../types/ipc';

export interface InitialReadingInput {
  readonly hash: string;
  /** 库内相对路径，固定 media/doc/。 */
  readonly path: string;
  readonly bytes: number;
  /** Finder / 文件选择器里的原始文件名。 */
  readonly sourceName: string;
  readonly format: ReadingFormat;
  /** ISO 8601。 */
  readonly now: string;
  /** OPF 书名；为空/缺省时回退文件名。 */
  readonly titleOverride?: string;
  /** OPF 作者；为空/缺省时不写。 */
  readonly author?: string;
}

export function initialReadingRecord(input: InitialReadingInput): ReadingRecordV1 {
  const override = input.format === 'epub' ? input.titleOverride?.trim() : undefined;
  const author = input.format === 'epub' ? input.author?.trim() : undefined;
  return {
    schemaVersion: 1,
    media: {
      hash: input.hash,
      path: input.path,
      format: input.format,
      title: override !== undefined && override !== '' ? override : titleFromSourceName(input.sourceName),
      ...(author !== undefined && author !== '' ? { author } : {}),
      ...(input.format === 'epub' ? { sourceName: baseFileName(input.sourceName) } : {}),
      bytes: input.bytes,
      importedAt: input.now,
    },
    annotations: [],
  };
}

/** 扩展名判定；大小写不敏感，非 PDF/EPUB 返回 null。 */
export function readingFormatForPath(path: string): ReadingFormat | null {
  const normalized = path.replace(/\\/g, '/');
  const base = normalized.slice(normalized.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return null;
  const extension = base.slice(dot + 1).toLowerCase();
  if (extension === 'pdf') return 'pdf';
  if (extension === 'epub') return 'epub';
  return null;
}

/** 书名回退：去目录、去扩展名；空名给「未命名文档」。 */
export function titleFromSourceName(sourceName: string): string {
  const base = baseFileName(sourceName);
  const dot = base.lastIndexOf('.');
  const title = dot > 0 ? base.slice(0, dot) : base;
  return title.trim() === '' ? '未命名文档' : title.trim();
}

/** 取路径最后一段（兼容 `/` 与 `\`），保留扩展名。 */
export function baseFileName(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  return normalized.slice(normalized.lastIndexOf('/') + 1);
}