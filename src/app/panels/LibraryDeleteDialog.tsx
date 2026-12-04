import type { ReactElement } from 'react';
import type { LibraryItemKind } from '../../features/knowledge/library-model.ts';
import { DeleteConfirmDialog } from './media/DeleteConfirmDialog.tsx';

export interface LibraryDeleteDialogTarget {
  readonly path: string;
  readonly title: string;
  readonly kind: LibraryItemKind;
  readonly annotationCount: number | null;
}

export interface LibraryDeleteDialogProps {
  readonly target: LibraryDeleteDialogTarget | null;
  readonly deleting: boolean;
  readonly readingComplete: boolean;
  readonly cleanupChecked: boolean;
  readonly onCleanupChange: (checked: boolean) => void;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/** 删除确认的知识库适配层；reading 不完整时禁止清理未知标注。 */
export function LibraryDeleteDialog({
  target,
  deleting,
  readingComplete,
  cleanupChecked,
  onCleanupChange,
  onCancel,
  onConfirm,
}: LibraryDeleteDialogProps): ReactElement | null {
  if (target === null) return null;
  const documentLike = target.kind === 'doc' || target.kind === 'canvas';
  return (
    <DeleteConfirmDialog
      path={target.path}
      deleting={deleting}
      title={
        target.kind === 'doc'
          ? '确认删除文章'
          : target.kind === 'canvas'
            ? '确认删除画布'
            : '确认删除媒体'
      }
      message={
        target.kind === 'doc'
          ? `确认删除「${target.title}」？文件将移入回收站。`
          : target.kind === 'canvas'
            ? `确认删除画布「${target.title}」？将移入回收站。`
            : undefined
      }
      cleanupCount={documentLike ? 0 : readingComplete ? target.annotationCount : null}
      cleanupChecked={readingComplete && cleanupChecked}
      onCleanupChange={onCleanupChange}
      onCancel={onCancel}
      onConfirm={onConfirm}
    />
  );
}
