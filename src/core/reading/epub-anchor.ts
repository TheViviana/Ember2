/**
 * EPUB CFI 锚点纯逻辑（零 React / 零 IPC / 零 DOM，仅解析字符串）。
 *
 * 为什么不用引擎的 EpubCFI：core 只放领域规则，CFI 的**结构校验、章节归属、
 * 排序与跨章拒绝**是我们自己的契约；引擎只负责把 CFI 映射到 DOM。
 * 单测里再用引擎的 EpubCFI 对合法样例做交叉验证（见 epub-anchor.test.ts）。
 *
 * CFI 形状（简式范围）：
 *   epubcfi(/6/4[chap01ref]!/4[body01]/10[para05]/2/1:3)
 *   epubcfi(/6/4[chap01ref]!/4[body01]/10[para05],/2/1:1,/3:4)
 * 第一个 `!` 之前是章节组件（spine 定位），之后是章节内路径；范围的两个
 * 端点若再次出现 `!`，说明选择跨越了章节——骨架阶段明确拒绝。
 */

/** 组件里的单个步：数字 + 可选 `[id]`，末尾可带 `:offset` 与断言。 */
const STEP = String.raw`\d+(?:\[[^\]]*\])?`;
const COMPONENT = String.raw`(?:/${STEP})+(?::\d+(?:\[[^\]]*\])?)?`;
const COMPONENT_RE = new RegExp(`^${COMPONENT}$`);
const STEP_RE = /(\d+)(?:\[[^\]]*\])?/g;

export interface ParsedEpubCfi {
  /** 规范化后的完整 CFI 字符串。 */
  readonly cfi: string;
  /** 章节组件，如 `/6/4[chap01ref]`。 */
  readonly chapter: string;
  /** 章节在 spine 中的位置（0 起，与引擎 `spinePos` 一致）。 */
  readonly spineIndex: number;
  /** 章节内路径（位置 CFI 的字符偏移包含在内），如 `/4[body01]/10[para05]/2/1:3`。 */
  readonly path: string;
  readonly isRange: boolean;
  readonly start: string | null;
  readonly end: string | null;
  /** 范围端点自带 `!`（跨章节）；骨架阶段不允许。 */
  readonly crossChapter: boolean;
}

function componentSteps(component: string): number[] {
  const steps: number[] = [];
  for (const match of component.matchAll(STEP_RE)) {
    steps.push(Number.parseInt(match[1] ?? '', 10));
  }
  return steps;
}

function terminalOffset(component: string): number {
  const colon = component.indexOf(':');
  if (colon < 0) return 0;
  const value = Number.parseInt(component.slice(colon + 1), 10);
  return Number.isFinite(value) ? value : 0;
}

/** spine 位置：第二个步（`/6/4` → 4 → 4/2-1 = 1），与引擎 parseStep 一致。 */
function spineIndexFromChapter(chapter: string): number {
  const step = componentSteps(chapter)[1];
  if (step === undefined) return -1;
  return step % 2 === 0 ? step / 2 - 1 : (step - 1) / 2;
}

export function parseEpubCfi(raw: string): ParsedEpubCfi | null {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('epubcfi(') || !trimmed.endsWith(')')) return null;
  const body = trimmed.slice('epubcfi('.length, -1);
  const parts = body.split(',').map((part) => part.trim());
  if (parts.length !== 1 && parts.length !== 3) return null;

  const main = parts[0] ?? '';
  const bang = main.indexOf('!');
  if (bang <= 0) return null;
  const chapter = main.slice(0, bang);
  const path = main.slice(bang + 1);
  if (!COMPONENT_RE.test(chapter) || !COMPONENT_RE.test(path)) return null;
  if (componentSteps(chapter).length < 2) return null;

  const spineIndex = spineIndexFromChapter(chapter);
  if (spineIndex < 0) return null;

  if (parts.length === 1) {
    return {
      cfi: `epubcfi(${chapter}!${path})`,
      chapter,
      spineIndex,
      path,
      isRange: false,
      start: null,
      end: null,
      crossChapter: false,
    };
  }

  const start = parts[1] ?? '';
  const end = parts[2] ?? '';
  // 端点自带章节组件 = 选择跨章；先返回 crossChapter 让调用方给出明确拒绝，
  // 而不是笼统的「格式错误」。
  const crossChapter = start.includes('!') || end.includes('!');
  if (!crossChapter && (!COMPONENT_RE.test(start) || !COMPONENT_RE.test(end))) return null;

  return {
    cfi: `epubcfi(${chapter}!${path},${start},${end})`,
    chapter,
    spineIndex,
    path,
    isRange: true,
    start,
    end,
    crossChapter,
  };
}

/** 合法且不跨章时返回规范化字符串；否则 null。 */
export function normalizeEpubCfi(raw: string): string | null {
  const parsed = parseEpubCfi(raw);
  if (parsed === null || parsed.crossChapter) return null;
  return parsed.cfi;
}

export function epubCfiChapter(raw: string): string | null {
  return parseEpubCfi(raw)?.chapter ?? null;
}

export function isSameEpubChapter(a: string, b: string): boolean {
  const chapterA = epubCfiChapter(a);
  const chapterB = epubCfiChapter(b);
  return chapterA !== null && chapterA === chapterB;
}

export function isCrossChapterCfi(raw: string): boolean {
  return parseEpubCfi(raw)?.crossChapter === true;
}

/** 章节内比较用的步序列：范围取起点（路径 + 起点），位置取路径。 */
function compareSteps(parsed: ParsedEpubCfi): { steps: number[]; offset: number } {
  if (!parsed.isRange) {
    return { steps: componentSteps(parsed.path), offset: terminalOffset(parsed.path) };
  }
  const start = parsed.start ?? '';
  return {
    steps: componentSteps(parsed.path).concat(componentSteps(start)),
    offset: terminalOffset(start),
  };
}

/**
 * 阅读顺序比较：先章节，再路径步，最后字符偏移。
 * 任意一侧无法解析时返回 0（排序保持不变，不抛错）。
 */
export function compareEpubCfi(a: string, b: string): number {
  const first = parseEpubCfi(a);
  const second = parseEpubCfi(b);
  if (first === null || second === null) return 0;
  if (first.spineIndex !== second.spineIndex) {
    return first.spineIndex < second.spineIndex ? -1 : 1;
  }
  const left = compareSteps(first);
  const right = compareSteps(second);
  const length = Math.max(left.steps.length, right.steps.length);
  for (let index = 0; index < length; index += 1) {
    const l = left.steps[index];
    const r = right.steps[index];
    if (l === undefined) return -1;
    if (r === undefined) return 1;
    if (l !== r) return l < r ? -1 : 1;
  }
  if (left.offset !== right.offset) return left.offset < right.offset ? -1 : 1;
  return 0;
}