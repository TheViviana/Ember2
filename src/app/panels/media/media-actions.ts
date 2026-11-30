/**
 * 知识库媒体动作（app 层编排）：导入文件 / 删除媒体 / 清理孤立阅读记录。
 *
 * 系统选择器、media_save、阅读记录补建等细节集中在模块里；组件只负责
 * 按钮状态与错误展示，纯逻辑仍留在 features/media（gate:layers 允许 app→data）。
 */
import { mediaApi, readingApi } from '../../../data/app-api.ts';
import { openMediaFiles } from '../../../data/dialog.ts';
import {
  baseFileName,
  initialReadingRecord,
  readingFormatForPath,
} from '../../../features/media/reading-record.ts';
import { mapMediaErrorCode } from '../../../features/media/media-errors.ts';
import { backfillEpubTitle } from '../../../features/reading/epub-title-backfill.ts';

export interface MediaImportResult {
  /** 成功入库的文件数（含去重命中）。 */
  readonly imported: number;
  /** 逐文件失败文案；空数组表示全部成功。 */
  readonly failures: readonly string[];
}

/** 打开系统选择器并逐个入库；PDF/EPUB 补建初始阅读记录。选择器异常向上抛。 */
export async function importMediaFiles(): Promise<MediaImportResult> {
  const paths = await openMediaFiles();
  if (paths.length === 0) return { imported: 0, failures: [] };

  let imported = 0;
  const failures: string[] = [];
  for (const sourcePath of paths) {
    const name = baseFileName(sourcePath);
    try {
      const saved = await mediaApi.save(sourcePath);
      imported += 1;

      const format = readingFormatForPath(saved.path);
      if (format === null) continue;

      let exists = true;
      try {
        await readingApi.read(saved.hash);
      } catch (error) {
        if ((error as { code?: string }).code !== 'E_NOT_FOUND') throw error;
        exists = false;
      }
      if (exists) continue;

      const record = initialReadingRecord({
        hash: saved.hash,
        path: saved.path,
        bytes: saved.bytes,
        sourceName: sourcePath,
        format,
        now: new Date().toISOString(),
      });
      try {
        await readingApi.write(saved.hash, record, '');
        if (format === 'epub') {
          void backfillEpubTitle(saved.hash).catch(() => undefined);
        }
      } catch (error) {
        // 并发窗口已建记录时以已有记录为准，不把导入判为失败。
        if ((error as { code?: string }).code !== 'E_CONFLICT') throw error;
      }
    } catch (error) {
      const err = error as { code?: string; message?: string };
      failures.push(`${name}：${mapMediaErrorCode(err.code, err.message ?? '导入失败').text}`);
    }
  }
  return { imported, failures };
}

export interface MediaDeleteResult {
  /** 回收站去向（系统 / 库内）。 */
  readonly via: string;
  /** 媒体已删但阅读标注清理失败；调用方据此提示，不反向判删除失败。 */
  readonly cleanupFailed: boolean;
}

/** 删除媒体文件；可按需同时清理该书的阅读记录（标注）。 */
export async function deleteMediaEntry(
  path: string,
  hash: string | undefined,
  cleanupAnnotations: boolean,
): Promise<MediaDeleteResult> {
  const result = await mediaApi.remove(path);
  let cleanupFailed = false;
  if (cleanupAnnotations && hash !== undefined) {
    try {
      await readingApi.remove(hash);
    } catch (error) {
      if ((error as { code?: string }).code !== 'E_NOT_FOUND') cleanupFailed = true;
    }
  }
  return { via: result.via, cleanupFailed };
}

/** 清理孤立阅读记录（原文件已删除）；返回失败条数，不阻塞其它条目。 */
export async function cleanupOrphanReadings(hashes: readonly string[]): Promise<number> {
  const results = await Promise.allSettled(hashes.map((hash) => readingApi.remove(hash)));
  return results.filter((result) => result.status === 'rejected').length;
}