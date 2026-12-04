/**
 * 兼容出口：P1-07 后索引状态与链接索引已迁入 vault-index-store。
 *
 * 保留本文件与 useEmberStore 名称有两个原因：
 * 1. 历史链接索引性能基准会从固定路径加载旧版 ember-store.ts；
 * 2. 现有基准/测试仍通过 EmberAppState 类型驱动该切片。
 *
 * 新生产代码请直接依赖职责明确的 store，不要在这里重新聚合所有状态。
 */
import { useVaultIndexStore, type VaultIndexState } from './vault-index-store';

export type { LinkIndexReader, LinkIndexSource } from './vault-index-store';

/** @deprecated 使用 VaultIndexState；此别名仅为固定基准入口保留。 */
export type EmberAppState = VaultIndexState;

/** @deprecated 使用 useVaultIndexStore。 */
export const useEmberStore = useVaultIndexStore;
