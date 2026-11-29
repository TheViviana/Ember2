/**
 * EPUB 书名/作者回填编排（features 层）。
 *
 * 导入后与首次打开时各调用一次：读取 OPF，按 `planTitleBackfill` 判定，
 * 只在 title 仍为自动生成值时写回；`E_CONFLICT` 重读后重判一次，仍不满足即放弃。
 * 所有失败都吞掉，返回是否真的写了记录。
 */
import { readingApi } from '../../data/app-api.ts';
import { mediaUrlForPath } from '../../core/media-url.ts';
import { planTitleBackfill } from '../../core/reading/epub-meta.ts';
import { baseFileName } from '../media/reading-record.ts';
import type { ReadingRecordV1 } from '../../types/ipc.ts';
import { readEpubMetadata } from './epub-metadata.ts';

export async function backfillEpubTitle(hash: string): Promise<boolean> {
  const first = await readingApi.read(hash).catch(() => null);
  if (first === null) return false;
  if (first.record.media.format !== 'epub') return false;

  const opf = await readEpubMetadata(mediaUrlForPath(first.record.media.path));
  if (opf.title === '') return false;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    let dto = first;
    if (attempt > 0) {
      try {
        dto = await readingApi.read(hash);
      } catch {
        return false;
      }
      if (dto.record.media.format !== 'epub') return false;
    }

    const patch = planTitleBackfill({
      currentTitle: dto.record.media.title,
      currentAuthor: dto.record.media.author ?? '',
      mediaFileName: baseFileName(dto.record.media.path),
      ...(dto.record.media.sourceName !== undefined
        ? { sourceName: dto.record.media.sourceName }
        : {}),
      opf,
    });
    if (patch === null) return false;

    const next: ReadingRecordV1 = {
      ...dto.record,
      media: {
        ...dto.record.media,
        title: patch.title,
        ...(patch.author !== undefined ? { author: patch.author } : {}),
      },
    };
    try {
      await readingApi.write(hash, next, dto.sha256);
      return true;
    } catch (error) {
      if ((error as { code?: string }).code !== 'E_CONFLICT' || attempt === 1) return false;
    }
  }
  return false;
}