import type { EmberIpcError } from '../../data/ipc-client.ts';

/**
 * 把 IPC 错误转成普通 Error，保留 Rust 侧的原始码（E_AI_* 等）挂在 `code` 上，
 * 供 effects 层按码分支（见 backup-flow / ai 面板的判定）。
 */
export function rethrowIpc(e: unknown): Error {
  const err = e as EmberIpcError;
  const wrapped = new Error(err.message);
  (wrapped as { code?: string }).code = err.rawCode;
  return wrapped;
}
