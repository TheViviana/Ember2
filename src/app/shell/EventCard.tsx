/**
 * 右栏事件小卡（2026-12-23）：对齐朋友原型 `.right-card` 的独立小卡形态。
 *
 * 独立浮在主卡片右侧，不参与主卡片排版、不挤压画布：宽度 320px，顶部留出顶栏高度，
 * 高度自适应但不超过 64vh。卡内分「标题栏 / 筛选 / 分组列表」三段。
 *
 * 纯展示 + 受控：事件与筛选态由 store 提供，卡片只发动作回调，便于源码结构测试。
 */
import { useMemo } from 'react';
import {
  countEvents,
  EVENT_CATEGORIES,
  EVENT_CATEGORY_LABELS,
  EVENT_LEVEL_LABELS,
  filterEvents,
  formatEventTime,
  groupEventsByDay,
  type AppEvent,
  type EventCategory,
  type EventCategoryFilter,
  type EventLevel,
  type EventReadFilter,
} from '../events/event-log.ts';
import { Icon } from '../../ui/icon.tsx';
import styles from './EventCard.module.css';

export interface EventCardProps {
  readonly items: ReadonlyArray<AppEvent>;
  readonly readFilter: EventReadFilter;
  readonly categoryFilter: EventCategoryFilter;
  /** 当前时刻：由容器传入，保证分组标题（今天/昨天）可测且随会话刷新。 */
  readonly now: number;
  readonly onReadFilter: (filter: EventReadFilter) => void;
  readonly onCategoryFilter: (filter: EventCategoryFilter) => void;
  readonly onMarkRead: (id: string) => void;
  readonly onMarkAllRead: () => void;
  readonly onClear: () => void;
  readonly onClose: () => void;
}

const BELL_ICON = (
  <Icon size={14}>
    <path d="M6.5 9.5a5.5 5.5 0 0 1 11 0c0 2.2.7 3.5 1.5 4.3H5c.8-.8 1.5-2.1 1.5-4.3Z" />
    <path d="M10 17a2 2 0 0 0 4 0" />
  </Icon>
);

const CLOSE_ICON = (
  <Icon size={14} viewBox="0 0 16 16">
    <path d="m4 4 8 8" />
    <path d="m12 4-8 8" />
  </Icon>
);

const CHECK_ICON = (
  <Icon size={14} viewBox="0 0 16 16">
    <path d="m3.5 8.5 3 3 6-7" />
  </Icon>
);

const TRASH_ICON = (
  <Icon size={14} viewBox="0 0 16 16">
    <path d="M2.8 4.2h10.4" />
    <path d="M6.2 4.2V2.9h3.6v1.3" />
    <path d="M4.4 4.2l.7 8.5h5.8l.7-8.5" />
  </Icon>
);

const READ_FILTERS: ReadonlyArray<{ readonly id: EventReadFilter; readonly label: string }> =
  Object.freeze([
    { id: 'all', label: '全部' },
    { id: 'unread', label: '未读' },
    { id: 'read', label: '已读' },
  ] as const);

/** 语气 → 语义类名后缀（高=红、中=琥珀、完成=绿、普通=强调色）。 */
function levelClass(level: EventLevel): string {
  if (level === 'high') return `${styles.itemHigh}`;
  if (level === 'medium') return `${styles.itemMedium}`;
  if (level === 'ok') return `${styles.itemOk}`;
  return '';
}

function categoryLabel(category: EventCategory): string {
  return EVENT_CATEGORY_LABELS[category];
}

export function EventCard({
  items,
  readFilter,
  categoryFilter,
  now,
  onReadFilter,
  onCategoryFilter,
  onMarkRead,
  onMarkAllRead,
  onClear,
  onClose,
}: EventCardProps) {
  const counts = useMemo(() => countEvents(items), [items]);
  const visible = useMemo(
    () => filterEvents(items, { read: readFilter, category: categoryFilter }),
    [items, readFilter, categoryFilter],
  );
  const groups = useMemo(() => groupEventsByDay(visible, now), [visible, now]);

  return (
    <aside className={styles.card} aria-label="事件面板">
      <header className={styles.head}>
        <span className={styles.headIcon} aria-hidden="true">{BELL_ICON}</span>
        <h3 className={styles.title}>事件</h3>
        <button
          type="button"
          className={styles.headButton}
          onClick={onMarkAllRead}
          disabled={counts.unread === 0}
          title="全部标为已读"
          aria-label="全部标为已读"
        >
          {CHECK_ICON}
        </button>
        <button
          type="button"
          className={styles.headButton}
          onClick={onClear}
          disabled={counts.all === 0}
          title="清空事件"
          aria-label="清空事件"
        >
          {TRASH_ICON}
        </button>
        <button
          type="button"
          className={styles.headButton}
          onClick={onClose}
          title="关闭事件面板"
          aria-label="关闭事件面板"
        >
          {CLOSE_ICON}
        </button>
      </header>

      <div className={styles.filters}>
        <div className={styles.seg} role="group" aria-label="按已读状态筛选">
          {READ_FILTERS.map((item) => (
            <button
              key={item.id}
              type="button"
              className={styles.chip}
              aria-pressed={readFilter === item.id}
              onClick={() => onReadFilter(item.id)}
            >
              {item.label}
              <span className={styles.chipCount}>
                {item.id === 'all' ? counts.all : item.id === 'unread' ? counts.unread : counts.read}
              </span>
            </button>
          ))}
        </div>
        <div className={styles.cats} role="group" aria-label="按来源筛选">
          <button
            type="button"
            className={styles.type}
            aria-pressed={categoryFilter === 'all'}
            onClick={() => onCategoryFilter('all')}
          >
            全部<span className={styles.typeCount}>{counts.all}</span>
          </button>
          {EVENT_CATEGORIES.map((category) => (
            <button
              key={category}
              type="button"
              className={styles.type}
              aria-pressed={categoryFilter === category}
              onClick={() => onCategoryFilter(category)}
            >
              {categoryLabel(category)}
              <span className={styles.typeCount}>{counts.byCategory[category]}</span>
            </button>
          ))}
        </div>
      </div>

      <div className={styles.body}>
        {visible.length === 0 ? (
          <p className={styles.empty}>
            {counts.all === 0 ? '还没有事件。备份、体检与异常会记在这里。' : '当前筛选下没有事件。'}
          </p>
        ) : (
          groups.map((group) => (
            <section key={group.label} className={styles.group} aria-label={group.label}>
              <div className={styles.groupHead}>
                {group.label}
                <span className={styles.groupCount}>{group.items.length}</span>
              </div>
              {group.items.map((event) => {
                const level = EVENT_LEVEL_LABELS[event.level];
                return (
                  <article
                    key={event.id}
                    className={`${styles.item} ${levelClass(event.level)} ${
                      event.read ? '' : styles.itemUnread
                    }`}
                    data-level={event.level}
                  >
                    <button
                      type="button"
                      className={styles.itemHead}
                      onClick={() => onMarkRead(event.id)}
                      aria-label={`标记已读：${event.title}`}
                    >
                      <span className={styles.itemMain}>
                        <span className={styles.itemTitle}>
                          {event.title}
                          {level === '' ? null : (
                            <span className={styles.pri} aria-label={`优先级${level}`}>{level}</span>
                          )}
                        </span>
                        <span className={styles.itemDetail}>
                          {formatEventTime(event.at)} · {event.detail}
                        </span>
                        <span className={styles.itemMeta}>
                          <span className={styles.cat}>{categoryLabel(event.category)}</span>
                          {event.read ? <span>已读</span> : <span className={styles.unreadDot}>未读</span>}
                        </span>
                      </span>
                    </button>
                  </article>
                );
              })}
            </section>
          ))
        )}
      </div>
    </aside>
  );
}
