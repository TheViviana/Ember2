/**
 * 库健康检查（`vault_health_scan`）的 IPC 载荷。
 *
 * 契约见 `docs/contract.md` §III vault：只读体检，三类结果各自独立返回，
 * 前端不做二次过滤——Rust 侧返回什么就展示什么。
 */

export interface HealthFileDto {
  /** 库内相对路径（正斜杠）。 */
  path: string;
  bytes: number;
}

export interface MissingAttachmentDto {
  docPath: string;
  /** 文档里写下的引用（`media/...`）。 */
  target: string;
}

/** `kind`：`doc-missing` / `doc-invisible` / `canvas-ref`。 */
export interface IndexIssueDto {
  path: string;
  kind: string;
  detail: string;
}

export interface VaultHealthReportDto {
  docs: number;
  media: number;
  orphanMedia: HealthFileDto[];
  missingAttachments: MissingAttachmentDto[];
  indexIssues: IndexIssueDto[];
}
