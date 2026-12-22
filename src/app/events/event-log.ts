/**
 * 事件中心（2026-12-23）：宿主事件日志的纯逻辑层。
 *
 * 对齐朋友原型右侧「事件面板」：事件分「高 / 中 / 普通 / 完成」四档语气，
 * 按来源分类（系统 / 知识库 / 会话 / 工具），按本地日期分组（今天 / 昨天 / 更早）。
 *
 * 全部为纯函数：解析、追加、已读、筛选、分组、计数。持久化与 React 绑定在
 * `src/app/stores/event-store.ts`，卡片渲染在 `src/app/shell/EventCard.tsx`。
 */

/** 事件语气：high=失败、medium=注意、ok=完成、normal=普通记录。 */
export type EventLevel = 'high' | 'medium' | 'normal' | 'ok';

/** 事件来源分类。 */
export type EventCategory = 'system' | 'vault' | 'session' | 'tools';

export interface AppEvent {
  readonly id: string;
  /** 发生时刻（毫秒时间戳）。 */
  readonly at: number;
  readonly title: string;
  readonly detail: string;
  readonly category: EventCategory;
  readonly level: EventLevel;
  readonly read: boolean;
}

/** 新增事件时用户提供的字段（id/at 由追加函数补齐）。 */
export interface EventInput {
  readonly title: string;
  readonly detail: string;
  readonly category: EventCategory;
  readonly level: EventLevel;
}

export const EVENT_STORAGE_KEY = 'ember.events.v1';

/** 内存与磁盘共用的事件条数上限：超出丢弃最旧一条。 */
export const MAX_EVENTS = 50;

export const EVENT_CATEGORY_LABELS: Readonly<Record<EventCategory, string>> = Object.freeze({
  system: '系统',
  vault: '知识库',
  session: '会话',
  tools: '工具',
});

/** 分类筛选按钮顺序。 */
export const EVENT_CATEGORIES: ReadonlyArray<EventCategory> = Object.freeze([
  'system',
  'vault',
  'session',
  'tools',
] as const);

export const EVENT_LEVEL_LABELS: Readonly<Record<EventLevel, string>> = Object.freeze({
  high: '高',
  medium: '中',
  normal: '',
  ok: '',
});

export type EventReadFilter = 'all' | 'unread' | 'read';
export type EventCategoryFilter = 'all' | EventCategory;

export interface EventFilter {
  readonly read: EventReadFilter;
  readonly category: EventCategoryFilter;
}

export interface EventCounts {
  readonly all: number;
  readonly unread: number;
  readonly read: number;
  /** 各分类条数；未出现的分类记 0。 */
  readonly byCategory: Readonly<Record<EventCategory, number>>;
}

export interface EventGroup {
  /** 分组标题：`今天` / `昨天` / `M月D日`。 */
  readonly label: string;
  readonly items: ReadonlyArray<AppEvent>;
}

const LEVELS: ReadonlyArray<EventLevel> = Object.freeze(['high', 'medium', 'normal', 'ok'] as const);
const CATEGORIES: ReadonlyArray<EventCategory> = EVENT_CATEGORIES;

function isLevel(value: unknown): value is EventLevel {
  return typeof value === 'string' && (LEVELS as ReadonlyArray<string>).includes(value);
}

function isCategory(value: unknown): value is EventCategory {
  return typeof value === 'string' && (CATEGORIES as ReadonlyArray<string>).includes(value);
}

/** 本地日期键（YYYY-MM-DD），用于分组与跨天判定。 */
export function localDateKey(at: number): string {
  const date = new Date(at);
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * 解析磁盘上的事件列表。
 *
 * 逐条做白名单校验：字段缺失、类型不符、分类/语气越界的条目整条丢弃，
 * 而不是伪造默认值——事件是「发生过什么」的记录，捏造比缺失更糟。
 */
export function parseEvents(raw: string | null): AppEvent[] {
  if (raw === null || raw === '') return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const events: AppEvent[] = [];
  for (const entry of parsed) {
    if (entry === null || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const { id, at, title, detail, category, level, read } = item;
    if (typeof id !== 'string' || id === '') continue;
    if (typeof at !== 'number' || !Number.isFinite(at) || at <= 0) continue;
    if (typeof title !== 'string' || title === '') continue;
    if (typeof detail !== 'string') continue;
    if (!isCategory(category)) continue;
    if (!isLevel(level)) continue;
    if (typeof read !== 'boolean') continue;
    events.push({ id, at, title, detail, category, level, read });
  }
  return events.slice(0, MAX_EVENTS);
}

export function serializeEvents(events: ReadonlyArray<AppEvent>): string {
  return JSON.stringify(events);
}

/** 追加一条事件：置顶、越过上限时丢弃最旧一条。 */
export function addEvent(
  events: ReadonlyArray<AppEvent>,
  input: EventInput,
  at: number,
): AppEvent[] {
  const event: AppEvent = {
    id: `${at}-${events.length}-${input.title}`,
    at,
    title: input.title,
    detail: input.detail,
    category: input.category,
    level: input.level,
    read: false,
  };
  return [event, ...events].slice(0, MAX_EVENTS);
}

export function markRead(events: ReadonlyArray<AppEvent>, id: string): AppEvent[] {
  let changed = false;
  const next = events.map((event) => {
    if (event.id !== id || event.read) return event;
    changed = true;
    return { ...event, read: true };
  });
  return changed ? next : [...events];
}

export function markAllRead(events: ReadonlyArray<AppEvent>): AppEvent[] {
  if (events.every((event) => event.read)) return [...events];
  return events.map((event) => (event.read ? event : { ...event, read: true }));
}

export function countUnread(events: ReadonlyArray<AppEvent>): number {
  let unread = 0;
  for (const event of events) if (!event.read) unread += 1;
  return unread;
}

export function countEvents(events: ReadonlyArray<AppEvent>): EventCounts {
  const byCategory: Record<EventCategory, number> = {
    system: 0,
    vault: 0,
    session: 0,
    tools: 0,
  };
  let unread = 0;
  for (const event of events) {
    byCategory[event.category] += 1;
    if (!event.read) unread += 1;
  }
  return {
    all: events.length,
    unread,
    read: events.length - unread,
    byCategory,
  };
}

export function filterEvents(
  events: ReadonlyArray<AppEvent>,
  filter: EventFilter,
): AppEvent[] {
  return events.filter((event) => {
    if (filter.read === 'unread' && event.read) return false;
    if (filter.read === 'read' && !event.read) return false;
    if (filter.category !== 'all' && event.category !== filter.category) return false;
    return true;
  });
}

/**
 * 按本地日期分组（今天 / 昨天 / 更早具体日期）。
 *
 * 输入需已按时间倒序；分组保持该顺序，空组不产生。
 */
export function groupEventsByDay(
  events: ReadonlyArray<AppEvent>,
  now: number,
): EventGroup[] {
  const todayKey = localDateKey(now);
  const yesterdayKey = localDateKey(now - 24 * 60 * 60 * 1000);
  const groups: EventGroup[] = [];
  for (const event of events) {
    const key = localDateKey(event.at);
    const label = key === todayKey ? '今天' : key === yesterdayKey ? '昨天' : dayLabel(event.at);
    const last = groups[groups.length - 1];
    if (last !== undefined && last.label === label) {
      (last.items as AppEvent[]).push(event);
      continue;
    }
    groups.push({ label, items: [event] });
  }
  return groups;
}

function dayLabel(at: number): string {
  const date = new Date(at);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

/** 时间列：HH:MM（本地 24 小时制）。 */
export function formatEventTime(at: number): string {
  const date = new Date(at);
  const hour = String(date.getHours()).padStart(2, '0');
  const minute = String(date.getMinutes()).padStart(2, '0');
  return `${hour}:${minute}`;
}

/** 语气映射：提示条 tone → 事件 level（error=高、warning=中、info=普通）。 */
export function levelOfTone(tone: 'info' | 'warning' | 'error'): EventLevel {
  if (tone === 'error') return 'high';
  if (tone === 'warning') return 'medium';
  return 'normal';
}
