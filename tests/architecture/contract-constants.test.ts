import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

/**
 * contract §0「常量单源（I8）」与 Rust `vault/constants.rs` 的机械对账。
 *
 * 双向约束：只改 Rust 常量而不同步 contract §0，或只改 contract §0 而不同步
 * Rust 常量，本测试都会变红。两侧来源直接读文件，不维护第三份数字。
 */
const CONTRACT = new URL('../../docs/contract.md', import.meta.url);
const RUST_CONSTANTS = new URL('../../src-tauri/src/vault/constants.rs', import.meta.url);

const MIB = 1024 * 1024;

interface Mirror {
  /** 失败信息里的人类可读名称。 */
  readonly label: string;
  /** Rust 侧 `pub const` 名称。 */
  readonly constName: string;
  /** contract §0 里该常量的锚点表达式（第 1 个捕获组为数值）。 */
  readonly docPattern: RegExp;
  /** 文档数值换算到 Rust 单位的倍数（MiB→字节为 1024*1024，其余为 1）。 */
  readonly unit: number;
  /** 失败信息里的文档单位后缀。 */
  readonly unitLabel: string;
}

const MIRRORS: readonly Mirror[] = [
  { label: '文档写入上限', constName: 'MAX_DOC_BYTES', docPattern: /(\d+)\s*MiB 文档上限/, unit: MIB, unitLabel: ' MiB' },
  { label: '单图上限', constName: 'MAX_IMAGE_BYTES', docPattern: /(\d+)\s*MiB 单图/, unit: MIB, unitLabel: ' MiB' },
  { label: '音视频单文件上限', constName: 'MAX_MEDIA_BYTES', docPattern: /(\d+)\s*MiB 单音\/视频/, unit: MIB, unitLabel: ' MiB' },
  { label: '历史保留份数', constName: 'HISTORY_KEEP', docPattern: /KEEP=(\d+)\s*版/, unit: 1, unitLabel: ' 版' },
  { label: '历史总量预算', constName: 'HISTORY_BUDGET_BYTES', docPattern: /BUDGET=(\d+)\s*MiB/, unit: MIB, unitLabel: ' MiB' },
  { label: '回收站保留天数', constName: 'TRASH_RETENTION_DAYS', docPattern: /trash 保留 (\d+) 天/, unit: 1, unitLabel: ' 天' },
  { label: 'watcher 防抖窗口', constName: 'WATCHER_DEBOUNCE_MS', docPattern: /watcher 防抖 (\d+)\s*ms/, unit: 1, unitLabel: ' ms' },
];

function readDoc(): string {
  return readFileSync(CONTRACT, 'utf8');
}

function readRust(): string {
  return readFileSync(RUST_CONSTANTS, 'utf8');
}

/** 只取 contract §0 的「常量单源（I8）」条目，避免误命中别处的数字。 */
function constantsBullet(doc: string): string {
  const section = doc.match(/## 0\. 方案基准[\s\S]*?(?=\n## I\.)/)?.[0];
  assert.ok(section, 'contract.md 必须保留「§0 方案基准」（对账测试的文档侧来源）');
  const bullet = section.match(/- \*\*常量单源（I8）\*\*：[^\n]*/)?.[0];
  assert.ok(bullet, 'contract §0 必须保留「常量单源（I8）」条目');
  return bullet;
}

function docValue(bullet: string, mirror: Mirror): number {
  const matched = bullet.match(mirror.docPattern)?.[1];
  assert.ok(
    matched,
    `contract §0 缺少「${mirror.label}」或写法已漂移（期望匹配 ${mirror.docPattern}）`,
  );
  return Number(matched);
}

/** 解析 Rust `pub const NAME: u64 = 16 * 1024 * 1024;` 的字面乘法表达式。 */
function rustValue(source: string, name: string): number {
  const expression = source.match(new RegExp(`pub const ${name}: \\w+ = ([^;]+);`))?.[1];
  assert.ok(expression, `src-tauri/src/vault/constants.rs 缺少 pub const ${name}`);
  assert.match(
    expression,
    /^\s*\d+(\s*\*\s*\d+)*\s*$/,
    `${name} 必须是由整数字面量与 * 组成的常量表达式（对账测试不执行任意 Rust 代码）`,
  );
  return expression
    .split('*')
    .reduce((product, part) => product * Number(part.trim()), 1);
}

void test('contract §0 常量与 Rust vault/constants.rs 双向一致', () => {
  const bullet = constantsBullet(readDoc());
  const rust = readRust();

  for (const mirror of MIRRORS) {
    const inDoc = docValue(bullet, mirror);
    const inRust = rustValue(rust, mirror.constName);
    assert.equal(
      inRust,
      inDoc * mirror.unit,
      `${mirror.label}对账失败：contract §0 写 ${String(inDoc)}${mirror.unitLabel}，` +
        `Rust ${mirror.constName} = ${String(inRust)}；改一侧必须同步另一侧`,
    );
  }
});

void test('对账锚点覆盖 contract §0 列出的全部常量', () => {
  const bullet = constantsBullet(readDoc());
  for (const mirror of MIRRORS) {
    assert.match(bullet, mirror.docPattern, `contract §0 应列出「${mirror.label}」`);
  }
  assert.equal(MIRRORS.length, 7, 'contract §0 的常量清单固定为 7 项；新增常量须同步本测试');
});