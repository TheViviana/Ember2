#!/usr/bin/env node
/**
 * 全量单测 + 覆盖率硬门槛。
 *
 * 阈值略低于本地实测基线（行 84.9% / 分支 83.9% / 函数 85.2%，2026-12-22 macOS），
 * 为 macOS 与 Linux CI 之间的平台分支差异留出余量；覆盖率下降将直接使门禁失败。
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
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

const escapeCommand = (text) =>
  text.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');

// 运行日志落盘：CI 失败时由 workflow 作为 artifact 上传，否则匿名读不到 job 日志。
const logDir = path.join(root, 'coverage-report');
const logPath = path.join(logDir, 'test-run.log');

const result = spawnSync(process.execPath, args, { cwd: root, stdio: 'pipe', encoding: 'utf8' });
if (result.error) {
  mkdirSync(logDir, { recursive: true });
  writeFileSync(logPath, `spawn 失败：${String(result.error)}`, 'utf8');
  const code = result.error.code ?? 'UNKNOWN';
  process.stdout.write(`::error::覆盖率运行无法启动（${code}）：${escapeCommand(String(result.error))}\n`);
  process.exit(1);
}

const stdout = result.stdout ?? '';
const stderr = result.stderr ?? '';
process.stdout.write(stdout);
process.stderr.write(stderr);

mkdirSync(logDir, { recursive: true });
writeFileSync(logPath, `${stdout}\n${stderr}`, 'utf8');

const status = result.status;
const failed = status !== 0 || result.signal !== null;
if (failed) {
  // 失败时把结论与输出末尾转成 GitHub Actions 注解：CI 日志匿名不可读时，
  // 注解仍可通过 /commits/{sha}/check-runs/{id}/annotations 读到，便于定位。
  const reason = result.signal
    ? `覆盖率运行被信号 ${result.signal} 终止（通常是超时或内存不足，而非阈值未达标）`
    : `覆盖率门禁失败（exit ${status}）`;
  process.stdout.write(`::error::${escapeCommand(reason)}\n`);
  const tail = `${stdout}\n${stderr}`.trimEnd().split('\n').slice(-40);
  for (const line of tail) {
    if (line.trim() === '') continue;
    process.stdout.write(`::error::${escapeCommand(line.slice(0, 400))}\n`);
  }
  // 用 exitCode 而不是 process.exit()，避免 stdout 管道缓冲未刷新时注解被截断丢失。
  process.exitCode = typeof status === 'number' && status !== 0 ? status : 1;
}