/* CR-20261121-45 项1：主题手动偏好（设置→常规→外观）。
 * 键 'ember.theme' 与 public/theme-init.js 的首帧恢复约定一致：
 * 'system'=移除键并摘 data-theme（跟随系统），'light'/'dark'=写键并钉 data-theme。 */

export type ThemePreference = 'system' | 'light' | 'dark';

/** 解析后的实际主题：手动偏好优先，`system` 时跟随系统深浅。 */
export type ResolvedTheme = 'light' | 'dark';

export const THEME_STORAGE_KEY = 'ember.theme';

export function readThemePreference(): ThemePreference {
  try {
    const value = localStorage.getItem(THEME_STORAGE_KEY);
    return value === 'light' || value === 'dark' ? value : 'system';
  } catch {
    /* localStorage 不可用：跟随系统 */
    return 'system';
  }
}

/** 纯函数：把「手动偏好 + 系统是否深色」解析成实际主题。 */
export function resolveTheme(preference: ThemePreference, systemPrefersDark: boolean): ResolvedTheme {
  if (preference === 'light' || preference === 'dark') return preference;
  return systemPrefersDark ? 'dark' : 'light';
}

/** 读取当前实际主题；系统偏好走 `prefers-color-scheme`，与宿主 `color-scheme` 同源。 */
export function readResolvedTheme(): ResolvedTheme {
  return resolveTheme(
    readThemePreference(),
    window.matchMedia('(prefers-color-scheme: dark)').matches,
  );
}

export function applyThemePreference(preference: ThemePreference): void {
  try {
    if (preference === 'system') localStorage.removeItem(THEME_STORAGE_KEY);
    else localStorage.setItem(THEME_STORAGE_KEY, preference);
  } catch {
    /* 隐私模式等：仅本次会话生效 */
  }
  const root = document.documentElement;
  if (preference === 'system') delete root.dataset.theme;
  else root.dataset.theme = preference;
  /* 切换助推：短窗颜色过渡 + 一道斜向扫光；结束后摘除，不常驻全局 transition。 */
  root.classList.add('theme-transition', 'theme-sweep');
  window.setTimeout(() => root.classList.remove('theme-transition'), 360);
  window.setTimeout(() => root.classList.remove('theme-sweep'), 700);
}

/* ---------- 强调色档位（tokens.css 五档，缺省火焰橙） ----------
 * 键 'ember.accent' 与 public/theme-init.js 的首帧约定一致：boot 时读该键设 data-accent，
 * 非法值回落 orange。此处只负责校验、读写与落到 documentElement。 */
export type AccentTier = 'orange' | 'blue' | 'teal' | 'green' | 'pink';

export const ACCENT_STORAGE_KEY = 'ember.accent';

export const DEFAULT_ACCENT: AccentTier = 'orange';

export const ACCENT_TIERS: readonly AccentTier[] = Object.freeze([
  'orange',
  'blue',
  'teal',
  'green',
  'pink',
] as const);

/** 色卡文案：只描述色相，不承诺语义（强调色作用于主按钮、选中态与运行中连线）。 */
export const ACCENT_LABELS: Readonly<Record<AccentTier, string>> = Object.freeze({
  orange: '火焰橙',
  blue: '琥珀蓝',
  teal: '瓷青',
  green: '苔绿',
  pink: '梅粉',
});

/** 纯函数：任意存储值 → 合法档位；缺失或非法一律回落到缺省档。 */
export function parseAccentTier(value: unknown): AccentTier {
  return ACCENT_TIERS.find((tier) => tier === value) ?? DEFAULT_ACCENT;
}

export function readAccentTier(): AccentTier {
  try {
    return parseAccentTier(localStorage.getItem(ACCENT_STORAGE_KEY));
  } catch {
    /* localStorage 不可用：缺省档 */
    return DEFAULT_ACCENT;
  }
}

export function applyAccentTier(tier: AccentTier): void {
  try {
    localStorage.setItem(ACCENT_STORAGE_KEY, tier);
  } catch {
    /* 隐私模式等：仅本次会话生效 */
  }
  document.documentElement.dataset.accent = tier;
}
