/**
 * 画布 / 媒体库的文档 → 独立阅读器窗口。
 *
 * 保留既有调用签名；真实依赖由 app/panels/media 的装配模块提供，
 * 业务顺序与错误分支由 features/reading/reader-launch 承接。
 */
import { launchReader } from '../../features/reading/public.ts';
import { createReaderLaunchDeps } from '../panels/media/reader-launch-deps.ts';

export async function openMediaReader(mediaPath: string, title: string): Promise<boolean> {
  return launchReader(createReaderLaunchDeps(), mediaPath, title);
}
