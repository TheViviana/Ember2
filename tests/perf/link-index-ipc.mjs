#!/usr/bin/env node
/* global Buffer, console, process */
/**
 * 链接索引重建基准：对比 67e3d9a^ 的逐篇 vault_read 与当前批量
 * vault_read_many。不接入 pnpm test / gate / CI。
 *
 * 每版 3 个独立 Node 进程；fake Tauri invoke 读取临时 fixture 并计数。
 * 结果写 /tmp，不写仓库。
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const CHILD = join(HERE, 'link-index-ipc-child.ts');
const CSS_HOOK = join(ROOT, 'tests/helpers/css-hooks.mjs');
const RESULT_PATH = '/tmp/ember-link-index-perf-result.json';
const RUN_ID = new Date().toISOString().replace(/[:.]/g, '-');
const LOG_DIR = `/tmp/ember-link-index-perf-logs-${RUN_ID}`;
const DOCS = 2000;
const DOCS_BYTES = 4096;
const ITERATIONS = 3;
const VERSIONS = ['before_67e3d9a', 'current_head'];

mkdirSync(LOG_DIR, { recursive: true });
const fixtureRoot = mkdtempSync(join(tmpdir(), 'ember-link-index-fixture-'));
const documents = join(fixtureRoot, 'documents');
mkdirSync(documents, { recursive: true });

const linkTarget = 'documents/doc-0002';
for (let index = 1; index <= DOCS; index += 1) {
  const path = `documents/doc-${String(index).padStart(4, '0')}.md`;
  const prefix = `# doc-${index}\n\n参看 [[${linkTarget}]]\n\n`;
  if (Buffer.byteLength(prefix, 'utf8') >= DOCS_BYTES) {
    throw new Error('fixture prefix exceeds DOCS_BYTES');
  }
  const text = prefix + 'a'.repeat(DOCS_BYTES - Buffer.byteLength(prefix, 'utf8'));
  if (Buffer.byteLength(text, 'utf8') !== DOCS_BYTES) {
    throw new Error(`fixture size mismatch for ${path}`);
  }
  writeFileSync(join(fixtureRoot, path), text, 'utf8');
}

function median(values) {
  const sorted = [...values].sort((left, right) => left - right);
  if (sorted.length === 0) throw new Error('median of empty list');
  return sorted[Math.floor(sorted.length / 2)];
}

function summarize(samples) {
  const ipcKeys = ['vault_read', 'vault_read_many', 'totalCalls', 'requestedDocs'];
  const ipc = {};
  for (const key of ipcKeys) ipc[key] = median(samples.map((sample) => sample.ipc[key]));
  return {
    source: samples[0]?.source ?? null,
    sampleCount: samples.length,
    ipc,
    medianMaxInflightIpc: median(samples.map((sample) => sample.maxInflightIpc)),
    medianHarnessElapsedMs: median(samples.map((sample) => sample.harnessElapsedMs)),
    medianSampledPeakHeapUsedBytes: median(
      samples.map((sample) => sample.sampledPeakHeapUsedBytes),
    ),
    medianPeakHeapDeltaBytes: median(samples.map((sample) => sample.peakHeapDeltaBytes)),
    medianHeapAfterReadyBytes: median(samples.map((sample) => sample.heapAfterReadyBytes)),
    medianHeapAfterGcBytes: median(samples.map((sample) => sample.heapAfterGcBytes)),
    samples,
  };
}

const byVersion = Object.fromEntries(VERSIONS.map((version) => [version, []]));

try {
  for (let round = 1; round <= ITERATIONS; round += 1) {
    // 交替版本先后，降低持续系统噪声的方向性影响。
    const order = round % 2 === 1 ? VERSIONS : [...VERSIONS].reverse();
    for (const version of order) {
      const label = `${version}-round-${round}`;
      const run = spawnSync(
        process.execPath,
        [
          '--expose-gc',
          `--import=${pathToFileURL(CSS_HOOK).href}`,
          CHILD,
          '--root', fixtureRoot,
          '--version', version,
          '--docs', String(DOCS),
          '--bytes', String(DOCS_BYTES),
        ],
        {
          cwd: ROOT,
          encoding: 'utf8',
          timeout: 120_000,
          maxBuffer: 16 * 1024 * 1024,
        },
      );
      writeFileSync(join(LOG_DIR, `${label}.stdout`), run.stdout ?? '');
      writeFileSync(join(LOG_DIR, `${label}.stderr`), run.stderr ?? '');

      if (run.error) throw run.error;
      if (run.status !== 0) {
        throw new Error(
          `${label} exited ${run.status}\nstdout:\n${run.stdout}\nstderr:\n${run.stderr}`,
        );
      }
      const marker = (run.stdout ?? '')
        .split('\n')
        .find((line) => line.startsWith('EMBER_PERF_RESULT:'));
      if (marker === undefined) {
        throw new Error(`${label} missing result marker\nstdout:\n${run.stdout}`);
      }
      const sample = JSON.parse(marker.slice('EMBER_PERF_RESULT:'.length));
      byVersion[version].push(sample);
      console.error(
        `[sample] ${label} ipc=${sample.ipc.totalCalls} ` +
        `(read=${sample.ipc.vault_read}, readMany=${sample.ipc.vault_read_many}) ` +
        `maxInflight=${sample.maxInflightIpc} ` +
        `peakHeap=${sample.sampledPeakHeapUsedBytes}`,
      );
    }
  }

  const result = {
    scope: 'link_index_rebuild',
    docs: DOCS,
    docsBytes: DOCS_BYTES,
    iterations: ITERATIONS,
    independentProcesses: true,
    endToEndCoreReady: false,
    cache: 'not_controlled_for_fake_ipc',
    ipc: 'fake_tauri_invoke; real docApi/readMany, ipcClient and ensureLinkIndex; fixture reads from temporary disk',
    heap: 'sampled process.memoryUsage().heapUsed at 1ms plus IPC boundaries; high-water estimate, not exact allocation peak',
    fixture: {
      layout: 'documents/doc-0001.md through doc-2000.md',
      content: 'deterministic wiki link + ASCII padding; exactly 4096 UTF-8 bytes',
      location: 'temporary directory outside the repository',
    },
    assertions: {
      before_67e3d9a: 'vault_read=2000, vault_read_many=0, maxInflightIpc=2000',
      current_head: 'vault_read=0, vault_read_many=63, every batch <=32, union=2000 unique paths, maxInflightIpc=4',
      batchOrder: 'not asserted; worker shared cursor means arrival order is not guaranteed',
    },
    logDir: LOG_DIR,
    versions: Object.fromEntries(
      VERSIONS.map((version) => [version, summarize(byVersion[version])]),
    ),
  };

  const json = `${JSON.stringify(result, null, 2)}\n`;
  writeFileSync(RESULT_PATH, json, 'utf8');
  process.stdout.write(json);
  console.error(`== JSON saved to ${RESULT_PATH} ==`);
  console.error(`== raw child logs retained in ${LOG_DIR} ==`);
} finally {
  rmSync(fixtureRoot, { recursive: true, force: true });
}
