/**
 * 路由节点卡片（M2-a 骨架）：模式摘要、规则条数、上游段数占位与运行钮。
 * M2-b 接执行链，M2-c 补可切换 chip 与命中状态行。
 */
import type { CanvasRouteMatch } from '#canvas-format';
import { parseKeywordRule } from './route-config.ts';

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
}

export interface RouteNodeCardView {
  readonly id: string;
  readonly text?: string;
  readonly match?: CanvasRouteMatch;
  readonly model?: string;
  readonly dedupe?: boolean;
}

export interface RouteNodeCard {
  readonly root: HTMLElement;
  update(node: RouteNodeCardView, running: boolean): void;
  setRunning(running: boolean): void;
}

interface RouteNodeCardOptions {
  readonly id: string;
  readonly match?: CanvasRouteMatch;
  readonly classNames: RouteNodeCardClassNames;
  readonly createElement: (tag: 'div' | 'span' | 'button') => HTMLElement;
  readonly onRun: (id: string) => void;
  readonly onCancel: () => void;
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
  const mode = createElement('span');
  mode.className = classes.chip;
  mode.dataset.routeChip = 'match';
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
  const meta = createElement('div');
  meta.className = classes.meta;
  body.append(meta);

  const footer = createElement('div');
  footer.className = classes.footer;
  const status = createElement('span');
  status.className = classes.status;
  status.dataset.empty = 'true';
  footer.append(status);

  let running = false;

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
  };

  root.append(header, body, footer);

  return {
    root,
    update(node: RouteNodeCardView, isRunning: boolean): void {
      const match = node.match === 'ai' ? 'ai' : 'keyword';
      const modeLabel = match === 'ai' ? 'AI 判定' : '关键词';
      if (mode.textContent !== modeLabel) mode.textContent = modeLabel;
      if (match === 'ai') mode.dataset.active = 'true';
      else delete mode.dataset.active;

      const modelText = node.model ?? '未选择模型';
      if (model.textContent !== modelText) model.textContent = modelText;
      if (match === 'ai') delete model.dataset.disabled;
      else model.dataset.disabled = 'true';

      const ruleCount = parseKeywordRule(node.text ?? '').length;
      const summary = match === 'ai' ? 'AI 判定' : `规则 ${ruleCount} 条`;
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