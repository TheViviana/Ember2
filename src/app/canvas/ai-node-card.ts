/** AI 节点内联提示词卡片：草稿编辑、同步提交、输出形态切换与周边运行流光。 */

import type { CanvasAiOutput } from '#canvas-format';

export interface AiNodeCardClassNames {
  readonly root: string;
  readonly header: string;
  readonly title: string;
  readonly model: string;
  readonly output: string;
  readonly prompt: string;
  readonly footer: string;
  readonly run: string;
  readonly runner: string;
  readonly runnerGlow: string;
  readonly runnerCore: string;
  /** 2026-12-02：检索上下文徽章「基于 N 篇笔记」。 */
  readonly refBadge?: string;
}

export interface AiNodeCard {
  readonly root: HTMLElement;
  setText(text: string): void;
  setModel(model: string | undefined): void;
  setOutput(output: CanvasAiOutput): void;
  setRunning(running: boolean): void;
  /** 上游是否已有素材文档或提示词；与本地输入共同决定运行钮可用性。 */
  setInputAvailable(hasInput: boolean): void;
  /** 2026-12-02：显示/隐藏「基于 N 篇笔记」徽章。 */
  setRefCount(count: number | undefined): void;
}

interface AiNodeCardOptions {
  readonly id: string;
  readonly text: string;
  readonly model?: string;
  readonly output?: CanvasAiOutput;
  /** 节点当前是否已有上游素材/提示词（决定运行钮初值）。 */
  readonly hasInput?: boolean;
  /** 2026-12-02：已接入的检索笔记数。 */
  readonly refCount?: number;
  readonly classNames: AiNodeCardClassNames;
  readonly createElement: (tag: 'div' | 'span' | 'textarea' | 'button') => HTMLElement;
  readonly createSvgElement?: (tag: 'svg' | 'path') => SVGElement;
  readonly onCommit: (id: string, text: string) => boolean;
  readonly onRun: (id: string) => void;
  /** 运行中再次点击圆钮 → 取消当前执行。 */
  readonly onCancel: () => void;
  /** 2026-11-24：单击右上角模型直接打开模型选择，不再要求双击节点。 */
  readonly onOpenModel?: (id: string) => void;
  /** 单击输出 chip → 循环 text → json → table；运行中不响应。 */
  readonly onCycleOutput?: (id: string, next: CanvasAiOutput) => void;
}

const OUTPUT_LABELS: Record<CanvasAiOutput, string> = {
  text: '文本',
  json: 'JSON',
  table: '表格',
};

const NEXT_OUTPUT: Record<CanvasAiOutput, CanvasAiOutput> = {
  text: 'json',
  json: 'table',
  table: 'text',
};

const RUNNER_PATH =
  'M1 95V177Q1 189 13 189H407Q419 189 419 177V13Q419 1 407 1H13Q1 1 1 13V95Z';

export function createAiNodeCard(options: AiNodeCardOptions): AiNodeCard {
  const { classNames: classes, createElement } = options;
  const createSvg = options.createSvgElement ?? ((tag: 'svg' | 'path'): SVGElement => {
    if (typeof document === 'undefined') throw new Error('SVG unavailable');
    return document.createElementNS('http://www.w3.org/2000/svg', tag);
  });
  const root = createElement('div');
  root.className = classes.root;
  const header = createElement('div');
  header.className = classes.header;
  const title = createElement('span');
  title.className = classes.title;
  title.textContent = 'AI 步骤';
  const model = createElement('span');
  model.className = classes.model;
  model.dataset.aiModel = 'true';
  // engine.onPointerDown 见到此标记即把按压让给控件，否则拖拽手势吞掉 click。
  model.setAttribute('data-node-control', 'true');
  model.setAttribute('role', 'button');
  const output = createElement('span');
  output.className = classes.output;
  output.dataset.aiOutput = 'true';
  output.setAttribute('data-node-control', 'true');
  output.setAttribute('role', 'button');
  output.setAttribute('aria-label', '输出格式');
  const run = createElement('button') as HTMLButtonElement;
  run.className = classes.run;
  run.setAttribute('type', 'button');
  run.setAttribute('data-node-control', 'true');
  run.setAttribute('aria-label', '运行 AI 节点');
  run.title = '运行';
  header.append(title, output, model, run);

  const textarea = createElement('textarea') as HTMLTextAreaElement;
  textarea.className = classes.prompt;
  textarea.value = options.text;
  textarea.placeholder = '写一句要做的事，或接入文档';
  textarea.setAttribute('aria-label', 'AI 节点指令');
  textarea.setAttribute('data-node-control', 'true');
  textarea.setAttribute('data-node-scroll', 'true');
  textarea.spellcheck = false;

  const footer = createElement('div');
  footer.className = classes.footer;
  const refBadge = createElement('span');
  if (classes.refBadge !== undefined) refBadge.className = classes.refBadge;
  refBadge.hidden = true;
  footer.append(refBadge);

  let runner: SVGElement | null = null;
  try {
    runner = createSvg('svg');
    runner.setAttribute('viewBox', '0 0 420 190');
    runner.setAttribute('preserveAspectRatio', 'none');
    runner.setAttribute('aria-hidden', 'true');
    runner.classList.add(classes.runner);
    for (const className of [classes.runnerGlow, classes.runnerCore]) {
      const path = createSvg('path');
      path.setAttribute('d', RUNNER_PATH);
      path.setAttribute('pathLength', '100');
      path.classList.add(className);
      runner.append(path);
    }
  } catch {
    // 无 SVG 的测试替身仍保留完整编辑与执行功能。
  }
  root.append(header, textarea, footer);
  if (runner !== null) root.append(runner);

  let committed = options.text;
  let dirty = false;
  let focused = false;
  let running = false;
  let inputAvailable = options.hasInput ?? false;
  let outputMode: CanvasAiOutput = options.output ?? 'text';
  const updateRunState = (): void => {
    const ready = inputAvailable || textarea.value.trim() !== '';
    run.disabled = !ready && !running;
    run.dataset.ready = ready ? 'true' : 'false';
    if (!running) run.title = ready ? '运行' : '写一句要做的事，或接入文档';
  };
  const commit = (): boolean => {
    if (!dirty) return true;
    const next = textarea.value.replace(/\r\n?/g, '\n');
    if (next === committed) {
      dirty = false;
      return true;
    }
    if (!options.onCommit(options.id, next)) return false;
    committed = next;
    dirty = false;
    return true;
  };
  if (typeof textarea.addEventListener === 'function') {
    textarea.addEventListener('focus', () => { focused = true; });
    textarea.addEventListener('blur', () => {
      focused = false;
      commit();
    });
    textarea.addEventListener('input', () => {
      dirty = true;
      updateRunState();
    });
    textarea.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        textarea.value = committed;
        dirty = false;
      } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        commit();
      }
    });
    textarea.addEventListener('dblclick', (event) => event.stopPropagation());
    model.addEventListener('click', (event) => {
      event.stopPropagation();
      options.onOpenModel?.(options.id);
    });
    model.addEventListener('dblclick', (event) => event.stopPropagation());
    model.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      options.onOpenModel?.(options.id);
    });
    output.addEventListener('click', (event) => {
      event.stopPropagation();
      if (running) return;
      options.onCycleOutput?.(options.id, NEXT_OUTPUT[outputMode]);
    });
    output.addEventListener('dblclick', (event) => event.stopPropagation());
    output.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      if (running) return;
      options.onCycleOutput?.(options.id, NEXT_OUTPUT[outputMode]);
    });
    run.addEventListener('click', (event) => {
      event.stopPropagation();
      if (running) {
        options.onCancel();
        return;
      }
      if (commit()) options.onRun(options.id);
    });
    run.addEventListener('dblclick', (event) => event.stopPropagation());
  }
  const card: AiNodeCard = {
    root,
    setText(text): void {
      if (focused) return;
      committed = text;
      dirty = false;
      if (textarea.value !== text) textarea.value = text;
      updateRunState();
    },
    setInputAvailable(hasInput): void {
      inputAvailable = hasInput;
      updateRunState();
    },
    setRefCount(count): void {
      const visible = count !== undefined && count > 0;
      refBadge.hidden = !visible;
      refBadge.textContent = visible ? `基于 ${count} 篇笔记` : '';
      refBadge.title = visible ? `已接入 ${count} 篇检索笔记作为隐藏上下文` : '';
    },
    setModel(value): void {
      const display = value ?? '未选择模型';
      if (model.textContent !== display) model.textContent = display;
      model.title = value === undefined ? '单击选择模型' : `模型：${value}（单击切换）`;
    },
    setOutput(value): void {
      outputMode = value;
      const label = OUTPUT_LABELS[value];
      if (output.textContent !== label) output.textContent = label;
      output.dataset.output = value;
      output.setAttribute('aria-disabled', running ? 'true' : 'false');
      output.title = running ? '运行中不可切换输出格式' : `输出格式：${label}（单击切换）`;
    },
    setRunning(value): void {
      running = value;
      run.dataset.running = value ? 'true' : 'false';
      const label = value ? '停止 AI 运行' : '运行 AI 节点';
      run.setAttribute('aria-label', label);
      run.title = value ? '停止' : '运行';
      output.setAttribute('aria-disabled', value ? 'true' : 'false');
      output.title = value
        ? '运行中不可切换输出格式'
        : `输出格式：${OUTPUT_LABELS[outputMode]}（单击切换）`;
      updateRunState();
    },
  };
  card.setModel(options.model);
  card.setOutput(outputMode);
  card.setRefCount(options.refCount);
  updateRunState();
  return card;
}
