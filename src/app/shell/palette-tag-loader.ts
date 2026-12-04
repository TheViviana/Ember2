/**
 * 命令面板标签批量读取：纯 I/O 编排与失败归类，不依赖 React。
 *
 * E_NOT_FOUND 通常是索引与磁盘之间的瞬时竞态，按“本次无标签”忽略；
 * 其它失败单独计数，不能伪装成该文档确实没有 frontmatter tags。
 */
import { parseFrontmatter } from '../../core/markdown.ts';
import { toIpcError } from '../../core/errors.ts';
import { normalizeTagList } from '../../core/tag-path.ts';
import type { DocMeta } from '../../core/vault-index.ts';

export interface PaletteTagCacheEntry {
  readonly sha256: string;
  readonly tags: readonly string[];
}

export type PaletteTagCache = Map<string, PaletteTagCacheEntry>;

export interface PaletteTagLoadResult {
  readonly tags: ReadonlyMap<string, readonly string[]>;
  readonly failedPaths: readonly string[];
  readonly notFoundPaths: readonly string[];
}

export type PaletteTagReader = (path: string) => Promise<string>;

export async function loadPaletteTags(
  docs: readonly DocMeta[],
  cache: PaletteTagCache,
  readText: PaletteTagReader,
): Promise<PaletteTagLoadResult> {
  const tags = new Map<string, readonly string[]>();
  const failedPaths: string[] = [];
  const notFoundPaths: string[] = [];

  await Promise.all(docs.map(async (doc) => {
    const cached = cache.get(doc.path);
    if (cached?.sha256 === doc.sha256) {
      tags.set(doc.path, cached.tags);
      return;
    }
    try {
      const text = await readText(doc.path);
      const parsed = normalizeTagList(parseFrontmatter(text).frontmatter?.tags ?? []);
      cache.set(doc.path, { sha256: doc.sha256, tags: parsed });
      tags.set(doc.path, parsed);
    } catch (error) {
      if (toIpcError('vault_read', error).code === 'E_NOT_FOUND') {
        notFoundPaths.push(doc.path);
        tags.set(doc.path, []);
        return;
      }
      failedPaths.push(doc.path);
    }
  }));

  return { tags, failedPaths, notFoundPaths };
}
