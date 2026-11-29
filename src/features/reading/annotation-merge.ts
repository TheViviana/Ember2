/**
 * 标注合并（零 React / 零 IPC）。
 *
 * 冲突写回时使用：同 id 按 `updatedAt` 较新者胜（last-write-wins），
 * `updatedAt` 相同时本地优先；远端独有保留。记录里的其它字段由调用方
 * 在展开原 record 时保留。
 *
 * 删除用墓碑（`deletedAt`）表达：删除不把条目从数组移除，而是保留并刷新
 * `updatedAt`。因此「远端修改 + 本地删除」与「远端删除 + 本地修改」都由
 * 时间较新的一方决定，不会因并集把删除静默复活。渲染层负责过滤墓碑。
 */
import type { ReadingAnnotationV1 } from '../../types/ipc.ts';

function compare(a: ReadingAnnotationV1, b: ReadingAnnotationV1): number {
  if (a.createdAt !== b.createdAt) return a.createdAt < b.createdAt ? -1 : 1;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function pickLatest(
  local: ReadingAnnotationV1,
  remote: ReadingAnnotationV1,
): ReadingAnnotationV1 {
  if (local.updatedAt !== remote.updatedAt) {
    return local.updatedAt > remote.updatedAt ? local : remote;
  }
  return local;
}

export function mergeAnnotations(
  local: readonly ReadingAnnotationV1[],
  remote: readonly ReadingAnnotationV1[],
): ReadingAnnotationV1[] {
  const byId = new Map<string, ReadingAnnotationV1>();
  for (const annotation of remote) byId.set(annotation.id, annotation);
  for (const annotation of local) {
    const existing = byId.get(annotation.id);
    byId.set(
      annotation.id,
      existing === undefined ? annotation : pickLatest(annotation, existing),
    );
  }
  return [...byId.values()].sort(compare);
}

/** 两端是否修改了同一条标注（`updatedAt` 不同），用于冲突提示。 */
export function sameIdConflicts(
  local: readonly ReadingAnnotationV1[],
  remote: readonly ReadingAnnotationV1[],
): boolean {
  const remoteById = new Map(remote.map((annotation) => [annotation.id, annotation]));
  return local.some((annotation) => {
    const other = remoteById.get(annotation.id);
    return other !== undefined && other.updatedAt !== annotation.updatedAt;
  });
}