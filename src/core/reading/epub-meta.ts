/**
 * EPUB 书名回填判定（零 React / 零 IPC / 零 DOM）。
 *
 * 只在 title 仍属于「导入时自动生成的文件名族」时用 OPF 书名覆盖，
 * 用户手改过的标题永远不匹配，因此不会被覆盖。
 * 老记录没有 `sourceName` 时该字段不参与匹配（不能把 undefined 当成空串命中）。
 */

export interface OpfMetadata {
  readonly title: string;
  readonly author: string;
}

export interface TitleBackfillInput {
  readonly currentTitle: string;
  readonly currentAuthor: string;
  /** 库内文件名，如 `<hash>.epub`。 */
  readonly mediaFileName: string;
  /** 导入时原文件名（含扩展名）；M1/M2 老记录可能缺失。 */
  readonly sourceName?: string;
  readonly opf: OpfMetadata;
}

/** 需要写回 `media` 的字段；`author` 仅在原值为空时出现。 */
export interface TitleBackfillPatch {
  readonly title: string;
  readonly author?: string;
}

function fileStem(name: string): string {
  const normalized = name.replace(/\\/g, '/');
  const base = normalized.slice(normalized.lastIndexOf('/') + 1);
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(0, dot) : base;
}

/** 自动生成的标题候选：空标题、未命名回退、库内 hash 文件名，以及导入源文件名。
 *
 * 其中「未命名文档」与裸 hash 名属**对方案候选集的防御性扩展**（方案原文只列
 * sourceName / 去扩展名文件名 / `<hash>.<ext>` / 空串）：M1 早期记录可能没有
 * sourceName，标题会停在默认值或库内文件名族上，靠这两项才能继续回填，
 * 不代表方案原文如此。
 */
function titleCandidates(input: TitleBackfillInput): Set<string> {
  const names = new Set<string>([
    '',
    '未命名文档',
    input.mediaFileName,
    fileStem(input.mediaFileName),
  ]);
  const source = input.sourceName?.trim();
  if (source !== undefined && source !== '') {
    const normalized = source.replace(/\\/g, '/');
    const base = normalized.slice(normalized.lastIndexOf('/') + 1);
    names.add(source);
    names.add(base);
    names.add(fileStem(base));
  }
  return names;
}

/**
 * 返回需要写回的字段；返回 null 表示不满足条件（不覆盖手改、OPF 无书名、或已一致）。
 */
export function planTitleBackfill(input: TitleBackfillInput): TitleBackfillPatch | null {
  const opfTitle = input.opf.title.trim();
  if (opfTitle === '') return null;

  const currentTitle = input.currentTitle.trim();
  if (!titleCandidates(input).has(currentTitle)) return null;

  const opfAuthor = input.opf.author.trim();
  const currentAuthor = input.currentAuthor.trim();
  const author = opfAuthor !== '' && currentAuthor === '' ? opfAuthor : undefined;

  if (currentTitle === opfTitle && author === undefined) return null;
  return author === undefined ? { title: opfTitle } : { title: opfTitle, author };
}