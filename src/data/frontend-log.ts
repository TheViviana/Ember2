/**
 * 前端 → Rust 日志桥。
 *
 * 只在有 Tauri 运行时可用；浏览器预览或 IPC 初始化失败时静默丢弃，
 * 日志失败绝不能反过来影响 UI。
 */
import { ipcClient } from './ipc-client.ts';

export type FrontendLogLevel = 'error' | 'warn' | 'info';

export function logFrontend(level: FrontendLogLevel, message: string, stack?: string): void {
  try {
    void ipcClient.invoke('log_frontend', { level, message, stack }).catch(() => undefined);
  } catch {
    // 无 Tauri 环境：忽略。
  }
}