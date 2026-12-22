/**
 * 事件中心纯逻辑（2026-12-23）：解析白名单、追加上限、已读、筛选、分组。
 * 事件是「发生过什么」的记录，因此解析失败一律丢弃该条，不捏造默认值。
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addEvent,
  countEvents,
  countUnread,
  EVENT_CATEGORY_LABELS,
  filterEvents,
  formatEventTime,
  groupEventsByDay,
  levelOfTone,
  localDateKey,
  markAllRead,
  markRead,
  MAX_EVENTS,
  parseEvents,
  serializeEvents,
  type AppEvent,
} from '../../../src/app/events/event-log.ts';

const NOW = new Date(2026, 11, 23, 15, 30, 0).getTime();
const MINUTE = 60 * 1000;

function event(overrides: Partial<AppEvent> = {}): AppEvent {
  return {
    id: 'e1',
    at: NOW,
    title: '标题',
    detail: '细节',
    category: 'system',
    level: 'normal',
    read: false,
    ...overrides,
  };
}

void test('解析：坏 JSON、非数组、字段越界整条丢弃', () => {
  assert.deepEqual(parseEvents(null), []);
  assert.deepEqual(parseEvents('not-json'), []);
  assert.deepEqual(parseEvents('{"a":1}'), []);
  const good = event();
  const raw = JSON.stringify([
    good,
    { ...good, id: '' },
    { ...good, id: 'e2', at: 0 },
    { ...good, id: 'e3', category: 'unknown' },
    { ...good, id: 'e4', level: 'fatal' },
    { ...good, id: 'e5', read: 'yes' },
    { ...good, id: 'e6', title: '' },
    null,
    'string',
  ]);
  const parsed = parseEvents(raw);
  assert.equal(parsed.length, 1, '只有合法条目被保留');
  assert.equal(parsed[0]?.id, 'e1');
});

void test('追加：置顶新事件，超过上限丢弃最旧一条', () => {
  const many: AppEvent[] = Array.from({ length: MAX_EVENTS }, (_, index) =>
    event({ id: `old-${index}`, at: NOW - index }),
  );
  const next = addEvent(many, {
    title: '备份完成',
    detail: '12 个文件',
    category: 'vault',
    level: 'ok',
  }, NOW);
  assert.equal(next.length, MAX_EVENTS);
  assert.equal(next[0]?.title, '备份完成');
  assert.equal(next[0]?.read, false);
  assert.equal(next[MAX_EVENTS - 1]?.id, `old-${MAX_EVENTS - 2}`, '最旧一条被挤出');
});

void test('已读：单条与全部，未命中时返回等价数组', () => {
  const items = [event({ id: 'a' }), event({ id: 'b' })];
  const one = markRead(items, 'a');
  assert.equal(countUnread(one), 1);
  assert.equal(one[0]?.read, true);
  assert.equal(one[1]?.read, false);
  assert.equal(markRead(items, 'missing')[0]?.read, false, '未命中不误标');

  const all = markAllRead(items);
  assert.equal(countUnread(all), 0);
});

void test('筛选与计数：已读三态 + 来源分类', () => {
  const items = [
    event({ id: 'a', category: 'system', read: false }),
    event({ id: 'b', category: 'vault', read: true }),
    event({ id: 'c', category: 'vault', read: false }),
    event({ id: 'd', category: 'tools', read: true }),
  ];
  const counts = countEvents(items);
  assert.deepEqual(counts, {
    all: 4,
    unread: 2,
    read: 2,
    byCategory: { system: 1, vault: 2, session: 0, tools: 1 },
  });
  assert.deepEqual(filterEvents(items, { read: 'unread', category: 'all' }).map((i) => i.id), ['a', 'c']);
  assert.deepEqual(filterEvents(items, { read: 'read', category: 'vault' }).map((i) => i.id), ['b']);
  assert.deepEqual(filterEvents(items, { read: 'all', category: 'tools' }).map((i) => i.id), ['d']);
});

void test('分组：今天 / 昨天 / 具体日期，组内保持倒序', () => {
  const items = [
    event({ id: 'a', at: NOW }),
    event({ id: 'b', at: NOW - MINUTE }),
    event({ id: 'c', at: NOW - 24 * 60 * MINUTE }),
    event({ id: 'd', at: NOW - 72 * 60 * MINUTE }),
  ];
  const groups = groupEventsByDay(items, NOW);
  assert.deepEqual(groups.map((g) => g.label), ['今天', '昨天', '12月20日']);
  assert.deepEqual(groups[0]?.items.map((i) => i.id), ['a', 'b']);
  assert.equal(localDateKey(NOW), '2026-12-23');
});

void test('序列化往返一致，时间列为两位本地时:分', () => {
  const items = [event({ at: new Date(2026, 11, 23, 9, 5, 0).getTime() })];
  assert.deepEqual(parseEvents(serializeEvents(items)), items);
  assert.equal(formatEventTime(items[0]?.at ?? 0), '09:05');
});

void test('提示语气映射与分类文案', () => {
  assert.equal(levelOfTone('error'), 'high');
  assert.equal(levelOfTone('warning'), 'medium');
  assert.equal(levelOfTone('info'), 'normal');
  assert.equal(EVENT_CATEGORY_LABELS.vault, '知识库');
});
