#!/usr/bin/env node
/**
 * 下载全局检索节点使用的中文本地 embedding 模型（BAAI/bge-small-zh-v1.5）。
 *
 * 模型约 96MB，不入库：脚本按需下载到 `src-tauri/resources/recall/`，
 * 该目录被 .gitignore 排除，并由 tauri.conf.json 的 bundle.resources 打进安装包。
 *
 * 用法：
 *   node scripts/recall/fetch-model.mjs           # 已存在且校验通过则跳过
 *   node scripts/recall/fetch-model.mjs --force   # 强制重新下载
 */
import { createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TARGET_DIR = join(repoRoot, 'src-tauri', 'resources', 'recall');
const BASE_URL = 'https://huggingface.co/BAAI/bge-small-zh-v1.5/resolve/main';

const MB = 1024 * 1024;
const SAFETENSORS_MIN_BYTES = 80 * MB;
const SAFETENSORS_MAX_BYTES = 110 * MB;
const HIDDEN_SIZE = 512;
const VOCAB_LINES = 21128;

function fail(message) {
  console.error(`[recall-model] ${message}`);
  process.exit(1);
}

function formatSize(bytes) {
  if (bytes >= MB) return `${(bytes / MB).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}

function formatDuration(startedAt) {
  return `${((Date.now() - startedAt) / 1000).toFixed(1)}s`;
}

async function statOrNull(path) {
  try {
    return await stat(path);
  } catch {
    return null;
  }
}

/** 各文件的校验规则：返回 ok=false 即视为损坏，需要重新下载。 */
const FILES = [
  {
    name: 'model.safetensors',
    async validate(path) {
      const info = await statOrNull(path);
      if (info === null) return { ok: false, reason: '文件不存在' };
      if (info.size < SAFETENSORS_MIN_BYTES || info.size > SAFETENSORS_MAX_BYTES) {
        return {
          ok: false,
          reason: `体积 ${formatSize(info.size)} 不在 80MB–110MB 范围内，疑似下载不完整`,
        };
      }
      return { ok: true, size: info.size, warnings: [] };
    },
  },
  {
    name: 'vocab.txt',
    async validate(path) {
      const info = await statOrNull(path);
      if (info === null) return { ok: false, reason: '文件不存在' };
      const content = await readFile(path, 'utf8');
      const lines = content.split('\n').length - (content.endsWith('\n') ? 1 : 0);
      if (lines !== VOCAB_LINES) {
        return { ok: false, reason: `为 ${lines} 行，期望 ${VOCAB_LINES} 行，疑似下载不完整` };
      }
      return { ok: true, size: info.size, warnings: [], lines };
    },
  },
  {
    name: 'config.json',
    async validate(path) {
      const info = await statOrNull(path);
      if (info === null) return { ok: false, reason: '文件不存在' };
      let config;
      try {
        config = JSON.parse(await readFile(path, 'utf8'));
      } catch {
        return { ok: false, reason: '不是合法 JSON' };
      }
      if (config?.hidden_size !== HIDDEN_SIZE) {
        return {
          ok: false,
          reason: `hidden_size 为 ${String(config?.hidden_size)}，期望 ${HIDDEN_SIZE}`,
        };
      }
      if (config?.vocab_size !== VOCAB_LINES) {
        return {
          ok: false,
          reason: `vocab_size 为 ${String(config?.vocab_size)}，期望 ${VOCAB_LINES}`,
        };
      }
      return { ok: true, size: info.size, warnings: [] };
    },
  },
];

async function download(file) {
  const finalPath = join(TARGET_DIR, file.name);
  const tempPath = `${finalPath}.part-${process.pid}`;
  const url = `${BASE_URL}/${file.name}`;
  const startedAt = Date.now();

  let response;
  try {
    response = await fetch(url, { redirect: 'follow' });
  } catch (error) {
    fail(`下载 ${file.name} 失败：${error instanceof Error ? error.message : String(error)}（${url}）`);
  }
  if (!response.ok || response.body === null) {
    fail(`下载 ${file.name} 失败：HTTP ${response.status}（${url}）`);
  }

  try {
    await pipeline(Readable.fromWeb(response.body), createWriteStream(tempPath));
    const result = await file.validate(tempPath);
    if (!result.ok) {
      await rm(tempPath, { force: true });
      fail(`下载 ${file.name} 后校验失败：${result.reason}（${url}）`);
    }
    await rename(tempPath, finalPath);
    for (const warning of result.warnings) console.warn(`[recall-model] 警告：${file.name} ${warning}`);
    console.log(`[recall-model] ${file.name} 已下载：${formatSize(result.size)}，用时 ${formatDuration(startedAt)}`);
  } catch (error) {
    await rm(tempPath, { force: true });
    if (error instanceof Error) fail(`下载 ${file.name} 失败：${error.message}（${url}）`);
    throw error;
  }
}

const args = process.argv.slice(2);
const unknown = args.filter((arg) => arg !== '--force');
if (unknown.length > 0) fail(`未知参数 ${unknown.join(' ')}（仅支持 --force）`);
const force = args.includes('--force');

await mkdir(TARGET_DIR, { recursive: true });

for (const file of FILES) {
  const finalPath = join(TARGET_DIR, file.name);
  if (!force) {
    const existing = await file.validate(finalPath);
    if (existing.ok) {
      for (const warning of existing.warnings) console.warn(`[recall-model] 警告：${file.name} ${warning}`);
      console.log(`[recall-model] 已跳过 ${file.name}（${formatSize(existing.size)}，校验通过）`);
      continue;
    }
    if (existing.reason !== '文件不存在') {
      console.warn(`[recall-model] ${file.name} 校验未通过（${existing.reason}），重新下载`);
    }
  }
  await download(file);
}

const summary = [];
for (const file of FILES) {
  const result = await file.validate(join(TARGET_DIR, file.name));
  if (!result.ok) fail(`下载结束后 ${file.name} 校验仍未通过：${result.reason}`);
  summary.push(`${file.name} ${formatSize(result.size)}`);
}
console.log(`[recall-model] 完成：${summary.join('，')} → ${TARGET_DIR}`);