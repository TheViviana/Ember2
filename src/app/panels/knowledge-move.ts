/**
 * 知识库拖拽移动：把文档移动到目标文件夹。
 *
 * 与文档树拖拽同源：vault_rename → 主动对账 → 树/收藏同步，避免 watcher 漏事件。
 */
import { vaultApi } from '../../data/app-api.ts';
import { useVaultIndexStore } from '../stores/vault-index-store.ts';
import { useTreeStore } from '../stores/tree-store.ts';
import { useFavoritesStore } from '../stores/knowledge-favorites-store.ts';
import { pushNotice } from '../stores/notice-store.ts';
import { formatUnknownError } from '../../core/errors.ts';
import { renamedDocPaths } from './doc-index-sync.ts';

const SEP = '/';

function baseName(path: string): string {
  const cut = path.lastIndexOf(SEP);
  return cut < 0 ? path : path.slice(cut + 1);
}

export async function moveDocToFolder(from: string, targetDir: string): Promise<boolean> {
  const name = baseName(from);
  const to = targetDir === '' ? name : `${targetDir}${SEP}${name}`;
  if (to === from) return false;

  try {
    await vaultApi.rename(from, to);
  } catch (error: unknown) {
    pushNotice(`移动失败：${formatUnknownError(error, '未知错误')}`, 'error');
    return false;
  }

  const paths = [...useVaultIndexStore.getState().index.docs.keys()];
  const { stale, fresh } = renamedDocPaths(paths, from, to);
  try {
    await useVaultIndexStore.getState().reconcilePaths([...stale, ...fresh]);
  } catch (error: unknown) {
    pushNotice(`索引刷新失败：${formatUnknownError(error, '未知错误')}`, 'warning');
  }

  const tree = useTreeStore.getState();
  tree.renamePath(from, to);
  tree.expandAncestors(to);
  useFavoritesStore.getState().rename(from, to);
  pushNotice(`已移动：${name}`, 'info');
  return true;
}