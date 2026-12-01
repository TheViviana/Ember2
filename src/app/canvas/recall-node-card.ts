/**
 * 全局检索节点卡片：问题输入、索引状态、证据包列表与勾选。
 *
 * 纯 DOM、无 React；所有交互元素带 `data-node-control`，避免画布拖拽吞掉
 * 点击/输入。证据勾选的上限与默认值来自 `src/core/recall/selection.ts`。
 */
import { RECALL_MAX_SELECTED } from '../../core/recall/selection.ts';
import { createKingGlyph } from './king-glyph.ts';

export interface RecallIndexStatusView {
  readonly state: 'missing' | 'building' | 'ready' | 'stale' | 'error';
  readonly engine: 'bge-zh' | 'lexical';
  readonly dim: number;
  readonly docsTotal: number;
  readonly docsIndexed: number;
  readonly staleDocs: number;
  readonly builtAtMs: number | null;
  readonly progress: { readonly done: number; readonly total: number } | null;
  readonly error: string | null;
  readonly modelAvailable: boolean;
  readonly rebuildRequired: boolean;
}

export interface RecallEvidenceView {
  readonly chunkId: string;
  readonly docPath: string;
  readonly title: string;
  readonly heading?: string;
  readonly snippet: string;
  readonly score: number;
  readonly selected: boolean;
}

export interface RecallRuntimeView {
  readonly status: RecallIndexStatusView | null;
  readonly searching: boolean;
  readonly error: string | null;
  readonly notice: string | null;
  /** 本次检索的瞬态证据；缺省回退到节点自身快照。 */
  readonly evidence?: readonly RecallEvidenceView[];
}

export interface RecallNodeCardClassNames {
  readonly root: string;
  readonly header: string;
  readonly kicker: string;
  readonly title: string;
  readonly statusDot: string;
  readonly body: string;
  readonly query: string;
  readonly evidence: string;
  readonly row: string;
  readonly rowSelected: string;
  readonly check: string;
  readonly rowMain: string;
  readonly rowTitle: string;
  readonly rowPath: string;
  readonly rowSnippet: string;
  readonly score: string;
  readonly empty: string;
  readonly footer: string;
  readonly count: string;
  readonly action: string;
  readonly run: string;
  readonly sendAi: string;
  readonly scan: string;
  /** 页脚上方的瞬态提示（只读 / 超出上限）；缺省复用空态样式。 */
  readonly notice?: string;
}

export interface RecallNodeCardOptions {
  readonly id: string;
  readonly classNames: RecallNodeCardClassNames;
  readonly createElement: (
    tag: 'div' | 'span' | 'button' | 'input' | 'textarea',
  ) => HTMLElement;
  readonly onQuery: (id: string, query: string) => void;
  readonly onSearch: (id: string) => void;
  readonly onToggle: (id: string, chunkId: string) => void;
  readonly onBuildIndex: () => void;
  readonly onCancelIndex: () => void;
  /** 2026-12-02：把勾选证据作为上下文新建下游 AI 节点。 */
  readonly onSendToAi: (id: string) => void;
}

export interface RecallNodeCard {
  readonly root: HTMLElement;
  update(
    node: {
      readonly id: string;
      readonly query?: string;
      readonly evidence?: readonly RecallEvidenceView[];
    },
    runtime: RecallRuntimeView,
  ): void;
}

export function formatRecallScore(score: number): string {
  if (!Number.isFinite(score)) return '—';
  if (score <= 1) return `${Math.round(score * 100)}%`;
  return score.toFixed(2);
}

function engineLabel(engine: 'bge-zh' | 'lexical'): string {
  return engine === 'bge-zh' ? '内置 BGE 中文' : '词法模式（模型未就绪）';
}

function clearChildren(element: HTMLElement): void {
  while (element.firstChild !== null) element.removeChild(element.firstChild);
}

export function createRecallNodeCard(options: RecallNodeCardOptions): RecallNodeCard {
  const { classNames: classes, createElement } = options;
  const root = createElement('div');
  root.className = classes.root;

  const header = createElement('div');
  header.className = classes.header;
  const kicker = createElement('span');
  kicker.className = classes.kicker;
  kicker.textContent = 'EMBER / RECALL';
  const glyph = createKingGlyph();
  if (glyph !== null) header.append(glyph);
  const title = createElement('div');
  title.className = classes.title;
  title.textContent = '全局检索';
  const statusDot = createElement('span');
  statusDot.className = classes.statusDot;
  statusDot.dataset.state = 'idle';
  header.append(kicker, title, statusDot);

  const body = createElement('div');
  body.className = classes.body;
  const query = createElement('textarea') as HTMLTextAreaElement;
  query.className = classes.query;
  query.setAttribute('data-node-control', 'true');
  query.placeholder = '问一句你想从库里找什么';
  body.append(query);

  const evidence = createElement('div');
  evidence.className = classes.evidence;
  evidence.dataset.empty = 'true';
  // 名单内滚轮交原生滚动，不缩放画布；按压（含右侧滚动条）不建节点拖拽手势。
  evidence.setAttribute('data-node-scroll', 'true');
  evidence.setAttribute('data-node-control', 'true');

  const empty = createElement('div');
  empty.className = classes.empty;

  const notice = createElement('div');
  notice.className = classes.notice ?? classes.empty;
  notice.dataset.empty = 'true';

  const footer = createElement('div');
  footer.className = classes.footer;
  const count = createElement('span');
  count.className = classes.count;
  const action = createElement('button') as HTMLButtonElement;
  action.className = classes.action;
  action.setAttribute('type', 'button');
  action.setAttribute('data-node-control', 'true');
  const run = createElement('button') as HTMLButtonElement;
  run.className = classes.run;
  run.setAttribute('type', 'button');
  run.setAttribute('data-node-control', 'true');
  const sendAi = createElement('button') as HTMLButtonElement;
  sendAi.className = classes.sendAi;
  sendAi.setAttribute('type', 'button');
  sendAi.setAttribute('data-node-control', 'true');
  sendAi.textContent = '送入 AI';
  footer.append(count, sendAi, action, run);

  const scan = createElement('span');
  scan.className = classes.scan;

  root.append(header, body, evidence, empty, notice, footer, scan);

  let currentQuery = '';
  let currentSearching = false;
  let currentEvidence: readonly RecallEvidenceView[] | undefined;
  let hasSnapshot = false;
  let evidenceSignature = '';
  let firstUpdate = true;

  const syncRunState = (): void => {
    const disabled = currentSearching || query.value.trim() === '';
    run.disabled = disabled;
    run.setAttribute('aria-disabled', String(disabled));
    run.textContent = currentSearching ? '巡库中' : '检索';
  };

  const clearGraphSelectionDraft = (): void => {
    clearChildren(evidence);
    evidence.dataset.empty = 'true';
  };

  const commitQuery = (): void => {
    const next = query.value.trim();
    if (next === currentQuery) return;
    currentQuery = next;
    options.onQuery(options.id, next);
  };

  if (typeof query.addEventListener === 'function') {
    query.addEventListener('blur', () => commitQuery());
    query.addEventListener('input', () => syncRunState());
    query.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || (!event.metaKey && !event.ctrlKey)) return;
      event.preventDefault();
      event.stopPropagation();
      commitQuery();
      if (currentQuery !== '') options.onSearch(options.id);
    });
    query.addEventListener('dblclick', (event) => event.stopPropagation());
    query.addEventListener('pointerdown', (event) => event.stopPropagation());
  }

  if (typeof run.addEventListener === 'function') {
    run.addEventListener('click', (event) => {
      event.stopPropagation();
      if (run.disabled) return;
      commitQuery();
      options.onSearch(options.id);
    });
    run.addEventListener('dblclick', (event) => event.stopPropagation());
  }
  if (typeof action.addEventListener === 'function') {
    action.addEventListener('click', (event) => {
      event.stopPropagation();
      if (action.dataset.visible === 'false') return;
      options.onBuildIndex();
    });
    action.addEventListener('dblclick', (event) => event.stopPropagation());
  }
  if (typeof sendAi.addEventListener === 'function') {
    sendAi.addEventListener('click', (event) => {
      event.stopPropagation();
      if (sendAi.disabled) return;
      options.onSendToAi(options.id);
    });
    sendAi.addEventListener('dblclick', (event) => event.stopPropagation());
  }

  const renderEvidence = (): void => {
    clearGraphSelectionDraft();
    const items = currentEvidence;
    if (items === undefined || items.length === 0) return;
    evidence.dataset.empty = 'false';
    for (const item of items) {
      const row = createElement('div');
      row.className = item.selected ? `${classes.row} ${classes.rowSelected}` : classes.row;
      row.dataset.selected = item.selected ? 'true' : 'false';
      row.setAttribute('data-node-control', 'true');

      const check = createElement('input') as HTMLInputElement;
      check.className = classes.check;
      check.setAttribute('type', 'checkbox');
      check.setAttribute('data-node-control', 'true');
      check.checked = item.selected;
      if (typeof check.addEventListener === 'function') {
        check.addEventListener('change', (event) => {
          event.stopPropagation();
          options.onToggle(options.id, item.chunkId);
          // 被上限阻止时父层不会回写；立即恢复视觉状态，避免假勾选。
          check.checked = item.selected;
        });
      }

      const main = createElement('div');
      main.className = classes.rowMain;
      const rowTitle = createElement('span');
      rowTitle.className = classes.rowTitle;
      rowTitle.textContent = item.title;
      const rowPath = createElement('span');
      rowPath.className = classes.rowPath;
      rowPath.textContent = item.heading === undefined || item.heading === ''
        ? item.docPath
        : `${item.docPath} · ${item.heading}`;
      const rowSnippet = createElement('span');
      rowSnippet.className = classes.rowSnippet;
      rowSnippet.textContent = item.snippet;
      main.append(rowTitle, rowPath, rowSnippet);

      const score = createElement('span');
      score.className = classes.score;
      score.textContent = formatRecallScore(item.score);

      row.append(check, main, score);
      if (typeof row.addEventListener === 'function') {
        row.addEventListener('pointerdown', (event) => event.stopPropagation());
        row.addEventListener('dblclick', (event) => event.stopPropagation());
      }
      evidence.append(row);
    }
  };

  const renderEmpty = (runtime: RecallRuntimeView): void => {
    clearChildren(empty);
    const status = runtime.status;
    let message = '';
    let tone = '';
    let actionLabel: string | null = null;
    let onAction: (() => void) | null = null;

    if (runtime.error !== null && runtime.error !== '') {
      message = runtime.error;
      tone = 'error';
    } else if (status === null) {
      message = '读取索引状态…';
    } else if (status.state === 'missing') {
      message = '需要先建立库索引';
      actionLabel = '建立索引';
      onAction = options.onBuildIndex;
    } else if (status.state === 'building') {
      message = status.progress === null
        ? '正在建立索引…'
        : `正在建立索引 ${status.progress.done} / ${status.progress.total}`;
      actionLabel = '取消';
      onAction = options.onCancelIndex;
    } else if (status.state === 'stale') {
      message = status.rebuildRequired ? '索引引擎已变化，需要重建' : `索引落后 ${status.staleDocs} 篇`;
      actionLabel = '更新索引';
      onAction = options.onBuildIndex;
    } else if (status.state === 'error') {
      message = status.error ?? '索引不可用';
      tone = 'error';
      actionLabel = '重试建立索引';
      onAction = options.onBuildIndex;
    } else if (runtime.searching) {
      message = '正在巡库…';
    } else if (!hasSnapshot) {
      message = '输入问题，检索整个库';
    } else if (currentEvidence !== undefined && currentEvidence.length === 0) {
      message = '库里没有找到相关片段，换个说法试试';
    }

    if (message === '') {
      empty.dataset.empty = 'true';
      return;
    }
    empty.dataset.empty = 'false';
    empty.dataset.tone = tone;
    const text = createElement('div');
    text.textContent = message;
    empty.append(text);
    if (actionLabel !== null && onAction !== null) {
      const button = createElement('button') as HTMLButtonElement;
      button.className = classes.action;
      button.setAttribute('type', 'button');
      button.setAttribute('data-node-control', 'true');
      button.textContent = actionLabel;
      if (typeof button.addEventListener === 'function') {
        button.addEventListener('click', (event) => {
          event.stopPropagation();
          onAction();
        });
      }
      empty.append(button);
    }
  };

  const renderFooter = (runtime: RecallRuntimeView): void => {
    const status = runtime.status;
    const total = currentEvidence?.length ?? 0;
    const selected = currentEvidence?.reduce(
      (sum, item) => sum + (item.selected ? 1 : 0),
      0,
    ) ?? 0;
    count.textContent = `命中 ${total} · 已选 ${selected} / ${RECALL_MAX_SELECTED}`;
    sendAi.disabled = total === 0 || selected === 0;
    // 2026-12-02：勾选证据后才出现「送入 AI」，避免未选时空按钮占位。
    sendAi.hidden = selected === 0;
    sendAi.setAttribute('aria-disabled', String(sendAi.disabled));

    let showAction = false;
    if (status !== null && status.state !== 'building') {
      showAction = true;
      action.textContent = status.state === 'error'
        ? '重试建立索引'
        : status.state === 'missing'
          ? '建立索引'
          : '更新索引';
    }
    action.dataset.visible = showAction ? 'true' : 'false';

    currentSearching = runtime.searching;
    syncRunState();

    const noticeText = runtime.notice ?? '';
    notice.textContent = noticeText;
    notice.dataset.empty = noticeText === '' ? 'true' : 'false';
  };

  return {
    root,
    update(node, runtime): void {
      currentQuery = node.query ?? '';
      const runtimeEvidence = runtime.evidence;
      const nodeEvidence = node.evidence;
      hasSnapshot = runtimeEvidence !== undefined || nodeEvidence !== undefined;
      currentEvidence = runtimeEvidence ?? nodeEvidence ?? [];
      const focused = typeof document !== 'undefined' && document.activeElement === query;
      if (!focused && query.value !== currentQuery) query.value = currentQuery;

      const status = runtime.status;
      statusDot.dataset.state = status === null ? 'idle' : status.state;
      statusDot.setAttribute('title', status === null ? '' : engineLabel(status.engine));

      const nextSignature = JSON.stringify(currentEvidence ?? null);
      if (nextSignature !== evidenceSignature) {
        evidenceSignature = nextSignature;
        renderEvidence();
      }
      renderEmpty(runtime);
      renderFooter(runtime);
      root.dataset.scanning = runtime.searching ? 'true' : 'false';

      if (firstUpdate) {
        firstUpdate = false;
        if (currentQuery === '' && typeof query.focus === 'function') query.focus();
      }
    },
  };
}