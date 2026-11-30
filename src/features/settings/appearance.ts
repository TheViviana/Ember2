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
