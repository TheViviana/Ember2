/**
 * 设置壳（2026-12-22 全档）：居中窗口，尺寸与结构对齐朋友原型 #settingsWin。
 *
 *   .titlebar 42px（齿轮 + 「设置」+ 关闭）
 *   .body     左 208px 导航（搜索 + 最近 + 分组条目） ｜ 右 main（标题/说明 + 滚动内容）
 *
 * 纯展示组件：条目清单来自 SettingsShellHost，本组件只负责开合、焦点、搜索与关闭。
 * 首页（SETTINGS_HOME_ID）展示「当前配置」概览行，点行直接进对应页。
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { findSettingsNavEntry, type SettingsNavEntry, type SettingsNavSection } from './settings-nav.ts';
import { filterSettingsSections, findRecentEntries } from './settings-search.ts';
import { loadRecentSettings, recordRecentSetting } from './settings-recent.ts';
import { useModalFocus } from '../../ui/use-modal-focus.ts';
import { Icon } from '../../ui/icon.tsx';
import styles from './SettingsShell.module.css';

/** 隐私模式下 localStorage 可能抛错；失败时最近列表退化为空。 */
function settingsStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** 首页（设置清单）的保留 id；不是登记表条目。 */
export const SETTINGS_HOME_ID = 'home';

/** 窗口标题栏的齿轮（与顶栏设置按钮同形）。 */
const GEAR_ICON = (
  <Icon size={14}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 4.2v1.6M12 18.2v1.6M4.2 12h1.6M18.2 12h1.6" />
    <path d="M6.6 6.6l1.1 1.1M16.3 16.3l1.1 1.1M17.4 6.6l-1.1 1.1M7.7 16.3l-1.1 1.1" />
  </Icon>
);

export interface SettingsShellProps {
  readonly open: boolean;
  readonly sections: readonly SettingsNavSection[];
  readonly activeId: string;
  readonly onSelect: (id: string) => void;
  readonly onClose: () => void;
  /** 首页每行右侧的当前值摘要（主题、字号、模型、目标语言、库名）。 */
  readonly badges?: Readonly<Record<string, string>>;
  /** 快捷动作（surface: 'home'）：只出现在首页区块与搜索结果，不占左侧导航位。 */
  readonly shortcuts?: readonly SettingsNavEntry[];
  readonly children: ReactNode;
}

export function SettingsShell({
  open,
  sections,
  activeId,
  onSelect,
  onClose,
  badges,
  shortcuts,
  children,
}: SettingsShellProps) {
  // 稳定引用：默认空数组不能每次渲染都新建，否则下游 useMemo 依赖每次失效。
  const shortcutEntries = useMemo<readonly SettingsNavEntry[]>(
    () => shortcuts ?? [],
    [shortcuts],
  );
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const panelRef = useRef<HTMLElement>(null);
  useModalFocus(open, panelRef);
  const active = findSettingsNavEntry(sections, activeId);
  const isHome = activeId === SETTINGS_HOME_ID || active === null;
  const [query, setQuery] = useState('');
  const [recent, setRecent] = useState<readonly string[]>(() => {
    const storage = settingsStorage();
    return storage === null ? [] : loadRecentSettings(storage);
  });
  const filteredSections = useMemo(
    () => filterSettingsSections(sections, query),
    [query, sections],
  );
  const recentEntries = useMemo(
    () => (query.trim() === '' ? findRecentEntries(sections, recent) : []),
    [query, recent, sections],
  );
  // 搜索命中快捷动作时，把它们作为独立分组并到导航结果里，避免「导入文档」这类词搜不到。
  const shortcutMatches = useMemo(
    () =>
      query.trim() === ''
        ? []
        : filterSettingsSections([{ id: 'actions', label: '快捷动作', entries: shortcutEntries }], query),
    [query, shortcutEntries],
  );
  // 首页概览：每个分区第一条可进入的页，带上当前值，点一行即进对应页。
  const overviewEntries = useMemo(
    () =>
      sections
        .map((section) => section.entries.find((entry) => entry.disabled !== true))
        .filter((entry) => entry !== undefined),
    [sections],
  );

  const handleEntry = (id: string): void => {
    const entry = findSettingsNavEntry(sections, id);
    if (entry === null || entry.disabled === true) return;
    if (entry.page !== undefined) {
      const storage = settingsStorage();
      if (storage !== null) setRecent(recordRecentSetting(storage, id));
    }
    setQuery('');
    onSelect(id);
  };

  useEffect(() => {
    if (!open) return;
    // 焦点先给当前分区条目；停在首页时给面板容器本身——不要落到关闭钮上（打开即亮一圈焦点框）。
    const frame = requestAnimationFrame(() => {
      const target: HTMLElement | null = activeRef.current ?? panelRef.current;
      target?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [open, activeId]);

  // 打开壳时重读最近列表（可能在别处清理过）；进入详情页时收起搜索。
  useEffect(() => {
    if (!open) return;
    const storage = settingsStorage();
    if (storage !== null) setRecent(loadRecentSettings(storage));
  }, [open]);

  useEffect(() => {
    if (!isHome) setQuery('');
  }, [isHome]);

  useEffect(() => {
    if (!open) return;
    // 冒泡阶段监听：快捷键录制等子页在 window 捕获阶段 stopPropagation + preventDefault 后，
    // 事件不会到达这里，录制态 Esc 只取消录制、不关闭设置壳。
    const handleKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      onClose();
    };
    document.addEventListener('keydown', handleKey);
    return () => document.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  const headTitle = isHome ? '设置' : (active?.title ?? '设置');
  const headDescription = isHome
    ? '修改即保存，下次启动自动恢复'
    : (active?.description ?? '');

  return (
    <div className={styles.host} role="presentation">
      <div
        className={styles.backdrop}
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) onClose();
        }}
      />
      <section ref={panelRef} tabIndex={-1} className={styles.window} role="dialog" aria-modal="true" aria-label="设置">
        <header className={styles.titlebar}>
          <span className={styles.titlebarIcon} aria-hidden="true">{GEAR_ICON}</span>
          <h2 className={styles.windowTitle}>设置</h2>
          <span className={styles.titlebarSpacer} />
          <button type="button" className={styles.closeButton} onClick={onClose} aria-label="关闭设置">
            ×
          </button>
        </header>
        <div className={styles.body}>
          <nav className={styles.nav} aria-label="设置导航">
            <div className={styles.navSearch}>
              <input
                className={styles.searchInput}
                type="search"
                value={query}
                placeholder="搜索设置项"
                aria-label="搜索设置项"
                onChange={(event) => setQuery(event.currentTarget.value)}
              />
            </div>
            {recentEntries.length > 0 ? (
              <div className={styles.recent} aria-label="最近使用">
                <span className={styles.recentLabel}>最近</span>
                <div className={styles.recentChips}>
                  {recentEntries.map((entry) => (
                    <button
                      key={entry.id}
                      type="button"
                      className={styles.recentChip}
                      onClick={() => handleEntry(entry.id)}
                    >
                      {entry.title}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
            <div className={styles.navList}>
              {filteredSections.length === 0 && shortcutMatches.length === 0 ? (
                <div className={styles.searchEmpty}>
                  <p>没有匹配的设置项</p>
                  <button
                    type="button"
                    className={styles.searchClear}
                    onClick={() => setQuery('')}
                  >
                    清除搜索
                  </button>
                </div>
              ) : null}
              {[...filteredSections, ...shortcutMatches].map((section) => (
                <div className={styles.navGroup} key={section.id}>
                  <div className={styles.groupLabel}>{section.label}</div>
                  {section.entries.map((entry) => (
                    <button
                      key={entry.id}
                      ref={entry.id === activeId ? activeRef : undefined}
                      type="button"
                      className={styles.navItem}
                      aria-current={entry.id === activeId ? 'page' : undefined}
                      disabled={entry.disabled}
                      title={entry.description}
                      onClick={() => handleEntry(entry.id)}
                    >
                      <span className={styles.navItemTitle}>{entry.title}</span>
                      {badges?.[entry.id] === undefined ? null : (
                        <span className={styles.navBadge}>{badges[entry.id]}</span>
                      )}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </nav>
          <div className={styles.main}>
            <div className={styles.head}>
              {isHome ? null : (
                <button
                  type="button"
                  className={styles.backButton}
                  aria-label="返回设置列表"
                  onClick={() => onSelect(SETTINGS_HOME_ID)}
                >
                  ←
                </button>
              )}
              <div className={styles.headingText}>
                <h3 className={styles.title}>{headTitle}</h3>
                <p className={styles.subtitle}>{headDescription}</p>
              </div>
            </div>
            <div className={styles.scroll}>
              {isHome ? (
                <div className={styles.overview}>
                  {/* 概览行：整组一张卡片、行间发丝线分隔（原型 .set-row），不再是每行一张小卡。 */}
                  <div className={styles.rowCard}>
                    {overviewEntries.map((entry) => (
                      <button
                        key={entry.id}
                        type="button"
                        className={styles.row}
                        disabled={entry.disabled}
                        onClick={() => handleEntry(entry.id)}
                      >
                        <span className={styles.rowBody}>
                          <span className={styles.rowTitle}>{entry.title}</span>
                          <span className={styles.rowDescription}>{entry.description}</span>
                        </span>
                        <span className={styles.rowMeta}>
                          {badges?.[entry.id] === undefined ? null : (
                            <span className={styles.rowBadge} title={badges[entry.id]}>
                              {badges[entry.id]}
                            </span>
                          )}
                          <span className={styles.rowChevron} aria-hidden="true">
                            ›
                          </span>
                        </span>
                      </button>
                    ))}
                  </div>
                  {shortcutEntries.length === 0 ? null : (
                    <div className={styles.shortcutGroup}>
                      <div className={styles.shortcutLabel}>快捷动作</div>
                      <div className={styles.rowCard}>
                        {shortcutEntries.map((entry) => (
                          <button
                            key={entry.id}
                            type="button"
                            className={styles.row}
                            disabled={entry.disabled}
                            onClick={() => handleEntry(entry.id)}
                          >
                            <span className={styles.rowBody}>
                              <span className={styles.rowTitle}>{entry.title}</span>
                              <span className={styles.rowDescription}>{entry.description}</span>
                            </span>
                            <span className={styles.rowMeta}>
                              <span className={styles.rowChevron} aria-hidden="true">
                                ›
                              </span>
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className={styles.contentBody}>{children}</div>
              )}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
