/**
 * 抓取节点卡片：URL 输入、运行钮与最近一次结果状态行。
 * URL 输入带 `data-node-control`，失焦提交；运行中用只读锁住，避免改到进行中的请求。
 */
import type {
  FetchFailureReason,
  FetchOutcomeUpdate,
} from './canvas-transient-store.ts';

export interface FetchNodeCardClassNames {
  readonly root: string;
  readonly header: string;
  readonly title: string;
  readonly body: string;
  readonly meta: string;
  readonly footer: string;
  readonly status: string;
  readonly run: string;
  readonly url: string;
}

export interface FetchNodeCardView {
  readonly id: string;
  readonly url?: string;
  /** 最近一次运行结果（瞬态）；null/缺省时状态行隐藏。 */
  readonly outcome?: FetchOutcomeUpdate | null;
}

export interface FetchNodeCard {
  readonly root: HTMLElement;
  update(node: FetchNodeCardView, running: boolean): void;
  setRunning(running: boolean): void;
}

interface FetchNodeCardOptions {
  readonly id: string;
  readonly classNames: FetchNodeCardClassNames;
  readonly createElement: (tag: 'div' | 'span' | 'button' | 'input') => HTMLElement;
  readonly onRun: (id: string) => void;
  readonly onCancel: () => void;
  readonly onUpdateUrl: (id: string, url: string) => void;
}

const FAILURE_TEXT: Readonly<Record<FetchFailureReason, string>> = {
  readonly: '画布只读',
  'no-url': '请填写 HTTPS 链接',
  'invalid-url': '仅支持 HTTPS 链接',
  'no-target': '需要唯一的文本输出目标',
  'blocked-host': '目标主机不允许访问',
  redirect: '重定向被拒绝',
  timeout: '请求超时',
  'too-large': '响应超过 10 MiB',
  http: '目标返回错误状态',
  network: '网络请求失败',
  type: '不支持的响应类型',
  encoding: '页面编码不受支持',
  empty: '未抽取到正文',
  cancelled: '',
  apply: '写入失败',
};

export function formatFetchChars(chars: number): string {
  if (chars < 1000) return String(chars);
  return `${(chars / 1000).toFixed(1)}k`;
}

export function createFetchNodeCard(options: FetchNodeCardOptions): FetchNodeCard {
  const { classNames: classes, createElement } = options;
  const root = createElement('div');
  root.className = classes.root;

  const header = createElement('div');
  header.className = classes.header;
  const title = createElement('div');
  title.className = classes.title;
  title.textContent = '抓取';
  const run = createElement('button') as HTMLButtonElement;
  run.className = classes.run;
  run.setAttribute('type', 'button');
  run.setAttribute('data-node-control', 'true');
  header.append(title, run);

  const body = createElement('div');
  body.className = classes.body;
  const url = createElement('input') as HTMLInputElement;
  url.className = classes.url;
  url.setAttribute('type', 'text');
  url.setAttribute('data-node-control', 'true');
  url.placeholder = '粘贴 HTTPS 链接';
  const meta = createElement('div');
  meta.className = classes.meta;
  meta.textContent = 'HTTPS 页面 · 写入唯一文本目标';
  body.append(url, meta);

  const footer = createElement('div');
  footer.className = classes.footer;
  const status = createElement('span');
  status.className = classes.status;
  status.dataset.empty = 'true';
  footer.append(status);

  let running = false;
  let currentUrl = '';
  let currentOutcome: FetchOutcomeUpdate | null = null;

  const commitUrl = (): void => {
    if (running) return;
    const next = url.value.trim();
    if (next === currentUrl) return;
    currentUrl = next;
    options.onUpdateUrl(options.id, next);
  };

  if (typeof url.addEventListener === 'function') {
    url.addEventListener('blur', () => commitUrl());
    url.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      event.stopPropagation();
      commitUrl();
      url.blur();
    });
    url.addEventListener('dblclick', (event) => event.stopPropagation());
    url.addEventListener('pointerdown', (event) => event.stopPropagation());
  }

  if (typeof run.addEventListener === 'function') {
    run.addEventListener('click', (event) => {
      event.stopPropagation();
      if (running) {
        options.onCancel();
        return;
      }
      commitUrl();
      options.onRun(options.id);
    });
    run.addEventListener('dblclick', (event) => event.stopPropagation());
  }

  const renderStatus = (): void => {
    let text = '';
    let tone = '';
    if (running) {
      text = '抓取中…';
    } else if (currentOutcome?.outcome.kind === 'ok') {
      const { chars, truncated } = currentOutcome.outcome;
      // 文本节点的 label 就是整篇正文，不能当目标名展示；状态行只报字数。
      text = `已写入 ${formatFetchChars(chars)} 字${truncated ? ' · 已截断' : ''}`;
      tone = 'ok';
    } else if (currentOutcome !== null && currentOutcome.outcome.kind === 'failed') {
      text = FAILURE_TEXT[currentOutcome.outcome.reason];
      tone = 'fail';
    } else if (currentOutcome === null) {
      text = '待抓取';
    }
    if (status.textContent !== text) status.textContent = text;
    status.dataset.empty = text === '' ? 'true' : 'false';
    status.dataset.tone = tone;
  };

  const applyRunning = (value: boolean): void => {
    running = value;
    run.dataset.running = value ? 'true' : 'false';
    run.setAttribute('aria-label', value ? '停止抓取' : '运行抓取');
    run.title = value ? '停止' : '运行';
    url.readOnly = value;
    renderStatus();
  };

  root.append(header, body, footer);

  return {
    root,
    update(node: FetchNodeCardView, isRunning: boolean): void {
      currentUrl = node.url ?? '';
      currentOutcome = node.outcome ?? null;
      const focused =
        typeof document !== 'undefined' && document.activeElement === (url as unknown as Element);
      if (!focused && url.value !== currentUrl) url.value = currentUrl;
      applyRunning(isRunning);
    },
    setRunning(value: boolean): void {
      applyRunning(value);
    },
  };
}