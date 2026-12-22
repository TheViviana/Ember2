/**
 * IPC DTO 契约双侧校验（ADR 0003 决策一）。
 *
 * Rust 侧 `src-tauri/tests/ipc_dto_snapshot.rs` 用完整结构体字面量生成快照；
 * 这里用 `satisfies` 做编译期校验（新鲜对象字面量 ⇒ 缺字段、多字段、类型不符都会报错），
 * 再用深度比较把样本与 Rust 快照绑定。任一侧单独改动都会红。
 *
 * 快照更新：`UPDATE_IPC_SNAPSHOTS=1 cargo test --test ipc_dto_snapshot`。
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type {
  BackupRestoreReportDto,
  ConflictCopyDto,
  DirEntryDto,
  FileChangedDto,
  OcrLineDto,
  ReadDocDto,
  RecallBuildDto,
  RecallEngineDto,
  RecallEvidenceDto,
  RecallProgressDto,
  RecallSearchDto,
  RecallStatusDto,
  ReadingReadDto,
  ReadingSummaryDto,
  ReadingWriteDto,
  ScanDocDto,
  ScanMetaDto,
  ScanPageDto,
  StatDto,
  HealthFileDto,
  IndexIssueDto,
  MissingAttachmentDto,
  TrashResultDto,
  VaultConstantsDto,
  VaultHealthReportDto,
  VaultIdentityDto,
  WatchErrorPayload,
  WebFetchDto,
  WriteDocDto,
} from '../../src/types/ipc.ts';

const ROOT = fileURLToPath(new URL('../..', import.meta.url));
const FIXTURES = join(ROOT, 'tests', 'fixtures', 'ipc');

/** 第一批覆盖 VaultPort 用到的 10 个载荷（ADR 0003 决策一）。 */
const samples = {
  VaultIdentityDto: {
    vaultId: '01J8Z9K3Q7V5N2M4X6C8B0D1F2',
    root: '/Users/zero/EmberVault',
    schemaVersion: 2,
    readonly: false,
    readonlyReason: 'filesystemReadonly',
  } satisfies VaultIdentityDto,
  VaultConstantsDto: {
    maxDocBytes: 16_777_216,
    maxImageBytes: 33_554_432,
    maxMediaBytes: 209_715_200,
    historyKeep: 50,
    historyBudgetBytes: 52_428_800,
    trashRetentionDays: 7,
    watcherDebounceMs: 200,
    maxScanDepth: 32,
  } satisfies VaultConstantsDto,
  ReadDocDto: {
    path: 'documents/note.md',
    text: '# 标题\n正文\n',
    bytes: 24,
    sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    modifiedMs: 1_763_000_000_000,
  } satisfies ReadDocDto,
  WriteDocDto: {
    path: 'documents/note.md',
    bytes: 24,
    sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  } satisfies WriteDocDto,
  ConflictCopyDto: {
    path: '.workbench/conflicts/documents/note.conflict-20261127-101530-123.md',
    bytes: 24,
    sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  } satisfies ConflictCopyDto,
  StatDto: {
    path: 'documents/note.md',
    bytes: 24,
    sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    modifiedMs: 1_763_000_000_000,
  } satisfies StatDto,
  DirEntryDto: {
    name: 'note.md',
    path: 'documents/note.md',
    kind: 'file',
    bytes: 24,
    modifiedMs: 1_763_000_000_000,
  } satisfies DirEntryDto,
  ScanDocDto: {
    path: 'documents/note.md',
    bytes: 24,
    sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    modifiedMs: 1_763_000_000_000,
  } satisfies ScanDocDto,
  ScanMetaDto: {
    path: 'documents/note.md',
    bytes: 24,
    modifiedMs: 1_763_000_000_000,
  } satisfies ScanMetaDto,
  ScanPageDto: {
    items: [{
      path: 'documents/note.md',
      bytes: 24,
      sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
      modifiedMs: 1_763_000_000_000,
    }],
    nextCursor: 'v1.c2Nhbi12MToy',
  } satisfies ScanPageDto,
  TrashResultDto: {
    via: 'workbench',
    trashId: '01J8Z9K3Q7V5N2M4X6C8B0D1F2',
  } satisfies TrashResultDto,
  FileChangedDto: {
    changes: [
      {
        kind: 'renamed',
        path: 'documents/b.md',
        from: 'documents/a.md',
        bytes: 24,
        sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        modifiedMs: 1_763_000_000_000,
      },
      {
        kind: 'removed',
        path: 'documents/c.md',
      },
    ],
  } satisfies FileChangedDto,
  WatchErrorPayload: {
    code: 'E_IO',
    message: 'I/O 失败：permission denied',
  } satisfies WatchErrorPayload,
  WebFetchDto: {
    url: 'https://example.com/post',
    status: 200,
    contentType: 'text/html; charset=utf-8',
    text: '# 标题\n\n正文\n',
    bytes: 20,
    truncated: false,
  } satisfies WebFetchDto,
  ReadingReadDto: {
    hash: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    record: {
      schemaVersion: 1,
      media: {
        hash: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
        path: 'media/doc/ab/book.pdf',
        format: 'pdf',
        title: '书名',
        bytes: 24,
        importedAt: '2026-11-29T00:00:00Z',
      },
      annotations: [],
    },
    bytes: 128,
    sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    modifiedMs: 1_763_000_000_000,
  } satisfies ReadingReadDto,
  ReadingWriteDto: {
    hash: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    bytes: 128,
    sha256: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
  } satisfies ReadingWriteDto,
  ReadingSummaryDto: {
    hash: '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef',
    mediaPath: 'media/doc/ab/book.epub',
    format: 'epub',
    title: '书名',
    author: null,
    bytes: 24,
    annotationCount: 2,
    progressPercent: null,
    orphan: false,
    modifiedMs: 1_763_000_000_000,
  } satisfies ReadingSummaryDto,
  OcrLineDto: {
    text: '扫描文字',
    confidence: 0.98,
    x: 0.1,
    y: 0.2,
    w: 0.3,
    h: 0.04,
  } satisfies OcrLineDto,
  RecallStatusDto: {
    state: 'building',
    engine: 'bge-zh',
    dim: 512,
    docsTotal: 8,
    docsIndexed: 3,
    staleDocs: 0,
    builtAtMs: null,
    progress: { done: 3, total: 8 },
    error: null,
    modelAvailable: true,
    rebuildRequired: false,
  } satisfies RecallStatusDto,
  RecallProgressDto: {
    done: 3,
    total: 8,
  } satisfies RecallProgressDto,
  RecallBuildDto: {
    started: true,
    reason: null,
  } satisfies RecallBuildDto,
  RecallEvidenceDto: {
    chunkId: 'chunk-001',
    docPath: 'documents/note.md',
    title: '笔记',
    heading: '背景',
    snippet: '检索命中的片段',
    score: 0.5,
  } satisfies RecallEvidenceDto,
  RecallSearchDto: {
    results: [
      {
        chunkId: 'chunk-001',
        docPath: 'documents/note.md',
        title: '笔记',
        heading: '背景',
        snippet: '检索命中的片段',
        score: 0.5,
      },
    ],
    tookMs: 12,
    engine: 'bge-zh',
  } satisfies RecallSearchDto,
  RecallEngineDto: {
    engine: 'bge-zh',
    dim: 512,
    modelAvailable: true,
  } satisfies RecallEngineDto,
  BackupRestoreReportDto: {
    path: '/Users/zero/EmberVault',
    snapshotPath: '/Users/zero/EmberVault-restore-snapshot-1763000000000',
    backupCreatedAt: '2026-11-30T00:00:00Z',
    files: 12,
    added: 2,
    overwritten: 10,
    bytes: 4096,
    createdAt: '2026-12-23T00:00:00Z',
  } satisfies BackupRestoreReportDto,
  HealthFileDto: {
    path: 'media/ab/cd.png',
    bytes: 24,
  } satisfies HealthFileDto,
  MissingAttachmentDto: {
    docPath: 'documents/note.md',
    target: 'media/ab/cd.png',
  } satisfies MissingAttachmentDto,
  IndexIssueDto: {
    path: 'documents/note.md',
    kind: 'doc-missing',
    detail: '磁盘存在但索引缺失',
  } satisfies IndexIssueDto,
  VaultHealthReportDto: {
    docs: 3,
    media: 2,
    orphanMedia: [{ path: 'media/ab/cd.png', bytes: 24 }],
    missingAttachments: [{ docPath: 'documents/note.md', target: 'media/ab/cd.png' }],
    indexIssues: [{
      path: 'documents/note.md',
      kind: 'doc-missing',
      detail: '磁盘存在但索引缺失',
    }],
  } satisfies VaultHealthReportDto,
};

void test('Rust 快照与 TS 类型样本逐字段一致', () => {
  for (const [name, sample] of Object.entries(samples)) {
    const actual: unknown = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), 'utf8'));
    assert.deepEqual(actual, sample, `${name}：Rust 快照与 TS 样本不一致`);
  }
});

const COVERED = new Set(Object.keys(samples));

/** 当前未覆盖的 `*Dto` struct 数量（58 个 struct - 已覆盖 27 个 = 31）；只允许下调。 */
const UNCOVERED_BASELINE = 31;

function rustFiles(dir: string): string[] {
  const files: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files.push(...rustFiles(path));
    else if (name.endsWith('.rs')) files.push(path);
  }
  return files;
}

void test('覆盖棘轮：未覆盖的 *Dto struct 数量只减不增', () => {
  const structs = new Set<string>();
  for (const file of rustFiles(join(ROOT, 'src-tauri', 'src'))) {
    for (const match of readFileSync(file, 'utf8').matchAll(/pub struct ([A-Za-z0-9_]+Dto)\b/g)) {
      const name = match[1];
      if (name !== undefined) structs.add(name);
    }
  }
  const uncovered = [...structs].filter((name) => !COVERED.has(name)).sort();
  assert.ok(
    uncovered.length <= UNCOVERED_BASELINE,
    `未覆盖 DTO ${uncovered.length} 个，超过基线 ${UNCOVERED_BASELINE}——新增 DTO 请补快照与 TS 样本：\n${uncovered.join(', ')}`,
  );
});