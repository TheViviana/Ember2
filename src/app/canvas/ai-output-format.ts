/**
 * AI 节点结构化输出的确定性后处理：围栏剥离、JSON 规范化、数组→Markdown 表格、失败归类。
 * 纯函数模块：不依赖 React / Tauri / IPC，便于逐条单测。
 */
import type { CanvasAiOutput } from '#canvas-format';

export type AiFinalizeResult =
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly reason: 'truncated' | 'malformed'; readonly text: string };

export const AI_OUTPUT_TRUNCATED_NOTICE = '输出可能被截断（接近模型上限），已写入原文';
export const AI_OUTPUT_MALFORMED_NOTICE = '模型未按 JSON 输出，已写入原文';

/** 仅用于 JSON 失败文案归类：100k 写回上限的 95%，不改变写回行为。 */
export const AI_OUTPUT_TRUNCATION_GUARD_CHARS = 95_000;

type StructureScan = 'balanced' | 'unterminated' | 'invalid';

function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 剥离包裹整段输出的 Markdown 代码围栏；非围栏内容原样返回（仅 trim）。 */
export function stripCodeFence(raw: string): string {
  const text = raw.trim();
  if (!text.startsWith('```')) return text;
  const firstLineEnd = text.indexOf('\n');
  if (firstLineEnd < 0) {
    return text.replace(/^```[a-zA-Z0-9_-]*\s*/, '').replace(/```$/, '').trim();
  }
  const body = text.slice(firstLineEnd + 1);
  const closing = body.lastIndexOf('```');
  return (closing >= 0 ? body.slice(0, closing) : body).trim();
}

function scanJsonStructure(text: string): StructureScan {
  const stack: string[] = [];
  let inString = false;
  let escaped = false;
  for (const char of text) {
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{' || char === '[') {
      stack.push(char);
      continue;
    }
    if (char === '}' || char === ']') {
      const open = stack.pop();
      if ((char === '}' && open !== '{') || (char === ']' && open !== '[')) return 'invalid';
    }
  }
  if (inString || escaped || stack.length > 0) return 'unterminated';
  return 'balanced';
}

/** JSON 解析失败归类：结构未闭合或触达长度阈值 → truncated，其余 → malformed。 */
export function classifyJsonFailure(raw: string): 'truncated' | 'malformed' {
  const text = stripCodeFence(raw);
  if (!text.startsWith('{') && !text.startsWith('[')) return 'malformed';
  if (text.length >= AI_OUTPUT_TRUNCATION_GUARD_CHARS) return 'truncated';
  return scanJsonStructure(text) === 'unterminated' ? 'truncated' : 'malformed';
}

function formatCell(value: unknown): string {
  let text: string;
  if (value === null || value === undefined) {
    text = '';
  } else if (typeof value === 'string') {
    text = value;
  } else if (typeof value === 'number' || typeof value === 'boolean') {
    text = String(value);
  } else {
    text = JSON.stringify(value) ?? '';
  }
  return text.replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

/**
 * 仅当“非空数组且元素全为 plain object、首对象键数 > 0”时转换；否则返回 null 走 text 路径。
 * 表头取首对象键序，后续对象缺键填空、多键忽略。
 */
export function jsonToMarkdownTable(value: unknown): string | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  if (!value.every(isPlainObject)) return null;
  const first = value[0];
  if (first === undefined) return null;
  const headers = Object.keys(first);
  if (headers.length === 0) return null;

  const headerLine = `| ${headers.map(formatCell).join(' | ')} |`;
  const divider = `| ${headers.map(() => '---').join(' | ')} |`;
  const body = value
    .map((row) => `| ${headers.map((key) => formatCell(row[key])).join(' | ')} |`)
    .join('\n');
  return [headerLine, divider, body].join('\n');
}

function parseJson(text: string): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false };
  }
}

/** 按 output 契约后处理模型原文；失败时仍返回可写入的文本。 */
export function finalizeAiOutput(raw: string, output: CanvasAiOutput): AiFinalizeResult {
  if (output === 'text') return { ok: true, text: raw.trim() };

  const text = stripCodeFence(raw);
  if (output === 'table') {
    const parsed = parseJson(text);
    if (parsed.ok) {
      const table = jsonToMarkdownTable(parsed.value);
      if (table !== null) return { ok: true, text: table };
    }
    return { ok: true, text: raw };
  }

  const parsed = parseJson(text);
  if (parsed.ok) return { ok: true, text: JSON.stringify(parsed.value, null, 2) };
  return { ok: false, reason: classifyJsonFailure(raw), text: raw };
}