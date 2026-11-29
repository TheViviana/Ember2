/**
 * 路由节点卡片：模式与模型 chip、上游/规则摘要、命中状态行与运行钮。
 * M2-a 骨架，M2-b 接执行链，M2-c 补可切换 chip 与命中状态。
 */
import type { CanvasRouteMatch } from '#canvas-format';
import { parseKeywordRule } from './route-config.ts';
import type { NodeRunOutcomeUpdate } from './canvas-transient-store.ts';

export interface RouteNodeCardClassNames {
  readonly root: string;
  readonly header: string;
  readonly title: string;
  readonly model: string;
  readonly chip: string;
  readonly body: string;
  readonly meta: string;
  readonly footer: string;
  readonly status: string;
  readonly run: string;
  /** 路由规则 / AI 判定文本的内联输入框类名（与卡片同层，不再双击进入编辑）。 */
  readonly text?: string;
}

export interface RouteNodeCardView {
  readonly id: string;
  readonly text?: string;
  readonly match?: CanvasRouteMatch;
  readonly model?: string;
  readonly dedupe?: boolean;
  /** 最近一次运行结果（瞬态）；null/缺省时状态行隐藏。 */
  readonly outcome?: NodeRunOutcomeUpdate | null;
}

export interface RouteNodeCard {
  readonly root: HTMLElement;
  update(node: RouteNodeCardView, running: boolean): void;
  setRunning(running: boolean): void;
}

interface RouteNodeCardOptions {
  readonly id: string;
  readonly classNames: RouteNodeCardClassNames;
  readonly createElement: (tag: 'div' | 'span' | 'button' | 'textarea') => HTMLElement;
  readonly onRun: (id: string) => void;
  readonly onUpdateMatch: (id: string, match: CanvasRouteMatch) => void;
  readonly onOpenModel: (id: string) => void;
  readonly onCancel: () => void;
  /** 内联规则文本提交（失焦 / Cmd+Enter）；返回是否接受。 */
  readonly onCommitText: (id: string, text: string) => boolean;
}

export function createRouteNodeCard(options: RouteNodeCardOptions): RouteNodeCard {
  const { classNames: classes, createElement } = options;
  const root = createElement('div');
  root.className = classes.root;

  const header = createElement('div');
  header.className = classes.header;
  const title = createElement('div');
  title.className = classes.title;
  title.textContent = '路由';
  const mode = createElement('button') as HTMLButtonElement;
  mode.className = classes.chip;
  mode.setAttribute('type', 'button');
  mode.dataset.routeChip = 'match';
  mode.setAttribute('data-node-control', 'true');
  const model = createElement('span');
  model.className = classes.model;
  model.dataset.aiModel = 'true';
  model.setAttribute('data-node-control', 'true');
  model.setAttribute('role', 'button');
  const run = createElement('button') as HTMLButtonElement;
  run.className = classes.run;
  run.setAttribute('type', 'button');
  run.setAttribute('data-node-control', 'true');
  run.title = '运行';
  header.append(title, mode, model, run);

  const body = createElement('div');
  body.className = classes.body;
  const text = createElement('textarea') as HTMLTextAreaElement;
  if (classes.text !== undefined) text.className = classes.text;
  text.placeholder = '关键词 / 判定规则（换行、逗号或 | 分隔）';
  text.setAttribute('aria-label', '路由规则');
  text.setAttribute('data-node-control', 'true');
  text.setAttribute('data-node-scroll', 'true');
  text.spellcheck = false;
  const meta = createElement('div');
  meta.className = classes.meta;
  body.append(text, meta);

  const footer = createElement('div');
  footer.className = classes.footer;
  const status = createElement('span');
  status.className = classes.status;
  status.dataset.empty = 'true';
  footer.append(status);

  let running = false;
  let currentMatch: CanvasRouteMatch = 'keyword';
  let currentModel: string | undefined;
  let currentOutcome: NodeRunOutcomeUpdate | null = null;
  let committedText = '';
  let dirty = false;
  let focused = false;

  const commitText = (): void => {
    if (!dirty) return;
    const next = text.value.replace(/\r\n?/g, '\n');
    if (next === committedText) {
      dirty = false;
      return;
    }
    if (!options.onCommitText(options.id, next)) return;
    committedText = next;
    dirty = false;
  };

  if (typeof text.addEventListener === 'function') {
    text.addEventListener('focus', () => {
      focused = true;
    });
    text.addEventListener('blur', () => {
      focused = false;
      commitText();
    });
    text.addEventListener('input', () => {
      dirty = true;
    });
    text.addEventListener('keydown', (event) => {
      if (event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        text.value = committedText;
        dirty = false;
        return;
      }
      if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        commitText();
      }
    });
    text.addEventListener('dblclick', (event) => event.stopPropagation());
    text.addEventListener('pointerdown', (event) => event.stopPropagation());
  }

  if (typeof mode.addEventListener === 'function') {
    mode.addEventListener('click', (event) => {
      event.stopPropagation();
      if (running) return;
      options.onUpdateMatch(options.id, currentMatch === 'ai' ? 'keyword' : 'ai');
    });
    mode.addEventListener('dblclick', (event) => event.stopPropagation());
    mode.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      if (running) return;
      options.onUpdateMatch(options.id, currentMatch === 'ai' ? 'keyword' : 'ai');
    });
  }

  if (typeof model.addEventListener === 'function') {
    model.addEventListener('click', (event) => {
      event.stopPropagation();
      if (running || currentMatch !== 'ai') return;
      options.onOpenModel(options.id);
    });
    model.addEventListener('dblclick', (event) => event.stopPropagation());
    model.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      if (running || currentMatch !== 'ai') return;
      options.onOpenModel(options.id);
    });
  }

  if (typeof run.addEventListener === 'function') {
    run.addEventListener('click', (event) => {
      event.stopPropagation();
      if (running) {
        options.onCancel();
        return;
      }
      options.onRun(options.id);
    });
    run.addEventListener('dblclick', (event) => event.stopPropagation());
  }

  const applyRunning = (value: boolean): void => {
    running = value;
    run.dataset.running = value ? 'true' : 'false';
    run.setAttribute('aria-label', value ? '停止路由' : '运行路由');
    run.title = value ? '停止' : '运行';
    mode.setAttribute('aria-disabled', value ? 'true' : 'false');
    mode.title = value
      ? '运行中不可切换判定方式'
      : `判定方式：${currentMatch === 'ai' ? 'AI 判定' : '关键词'}（单击切换）`;
    model.setAttribute('aria-disabled', value ? 'true' : 'false');
    text.readOnly = value;
    renderModelTitle();
    renderStatus();
  };

  const renderModelTitle = (): void => {
    if (running) {
      model.title = '运行中不可切换模型';
    } else if (currentMatch !== 'ai') {
      model.title = '关键词模式不使用模型（切换为 AI 判定后可选）';
    } else {
      model.title =
        currentModel === undefined ? '单击选择模型' : `模型：${currentModel}（单击切换）`;
    }
  };

  const renderStatus = (): void => {
    let text = '';
    let tone = '';
    if (running) {
      text = '运行中…';
    } else if (currentOutcome?.outcome.kind === 'matched') {
      const { inputCount, hitCount } = currentOutcome.outcome;
      text = `上游 ${inputCount} 段 · 命中 ${hitCount}/${inputCount} · 已写入「${currentOutcome.targetLabel ?? '目标文本'}」`;
      tone = 'ok';
    } else if (currentOutcome !== null) {
      text = '目标未变';
      tone = 'muted';
    }
    if (status.textContent !== text) status.textContent = text;
    status.dataset.empty = text === '' ? 'true' : 'false';
    status.dataset.tone = tone;
  };

  root.append(header, body, footer);

  return {
    root,
    update(node: RouteNodeCardView, isRunning: boolean): void {
      currentMatch = node.match === 'ai' ? 'ai' : 'keyword';
      currentModel = node.model;
      currentOutcome = node.outcome ?? null;
      const nextText = node.text ?? '';
      if (!focused) {
        committedText = nextText;
        dirty = false;
        if (text.value !== nextText) text.value = nextText;
      }
      const modeLabel = currentMatch === 'ai' ? 'AI 判定' : '关键词';
      if (mode.textContent !== modeLabel) mode.textContent = modeLabel;
      if (currentMatch === 'ai') mode.dataset.active = 'true';
      else delete mode.dataset.active;

      const modelText = node.model ?? '未选择模型';
      if (model.textContent !== modelText) model.textContent = modelText;
      if (currentMatch === 'ai') delete model.dataset.disabled;
      else model.dataset.disabled = 'true';

      const ruleCount = parseKeywordRule(node.text ?? '').length;
      const summary = currentMatch === 'ai' ? 'AI 判定' : `规则 ${ruleCount} 条`;
      const dedupe = node.dedupe === true ? ' · 去重' : '';
      const metaText = `上游 — 段 · ${summary}${dedupe}`;
      if (meta.textContent !== metaText) meta.textContent = metaText;

      applyRunning(isRunning);
    },
    setRunning(value: boolean): void {
      applyRunning(value);
    },
  };
}