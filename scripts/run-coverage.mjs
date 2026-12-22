#!/usr/bin/env node
/**
 * 全量单测 + 覆盖率硬门槛。
 *
 * 阈值略低于本地实测基线（行 84.9% / 分支 83.9% / 函数 85.2%，2026-12-22 macOS），
 * 为 macOS 与 Linux CI 之间的平台分支差异留出余量；覆盖率下降将直接使门禁失败。
 */
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const COVERAGE_THRESHOLDS = Object.freeze({
  lines: 83,
  branches: 81,
  functions: 83,
});

const args = [
  '--import',
  path.join(root, 'tests/helpers/css-hooks.mjs'),
  '--test',
  '--experimental-test-coverage',
  `--test-coverage-lines=${COVERAGE_THRESHOLDS.lines}`,
  `--test-coverage-branches=${COVERAGE_THRESHOLDS.branches}`,
  `--test-coverage-functions=${COVERAGE_THRESHOLDS.functions}`,
  'tests/**/*.test.ts',
];

const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'inherit' });
if (result.error) throw result.error;
process.exit(result.status ?? 1);