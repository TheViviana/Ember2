/**
 * 把 pdfjs-dist 的 cmaps / standard_fonts 复制到 public/pdfjs/。
 *
 * 这两个目录是 PDF.js 运行时资源（CJK 字体映射与标准字体），必须自托管，
 * 生产 CSP 不允许从网络加载。public/pdfjs/ 已加入 .gitignore，构建前自动生成。
 */
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const sourceRoot = join(repoRoot, 'node_modules', 'pdfjs-dist');
const targetRoot = join(repoRoot, 'public', 'pdfjs');
const ASSET_DIRS = ['cmaps', 'standard_fonts'];
const WORKER_FILE = join('legacy', 'build', 'pdf.worker.min.mjs');

const missing = ASSET_DIRS.filter((dir) => !existsSync(join(sourceRoot, dir)));
if (!existsSync(join(sourceRoot, WORKER_FILE))) missing.push(WORKER_FILE);
if (missing.length > 0) {
  console.error(`[pdfjs-assets] 缺少 pdfjs-dist 资源：${missing.join(', ')}（请先 pnpm install）`);
  process.exit(1);
}

rmSync(targetRoot, { recursive: true, force: true });
mkdirSync(targetRoot, { recursive: true });
for (const dir of ASSET_DIRS) {
  cpSync(join(sourceRoot, dir), join(targetRoot, dir), { recursive: true });
}
cpSync(join(sourceRoot, WORKER_FILE), join(targetRoot, 'pdf.worker.min.mjs'));
console.log(`[pdfjs-assets] 已复制 ${ASSET_DIRS.join(' + ')} 与 worker → public/pdfjs/`);