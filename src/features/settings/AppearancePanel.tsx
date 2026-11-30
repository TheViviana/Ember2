/**
 * 设置壳「外观」页：主题三选（白格/黑格/跟随系统）+ EPUB 字号。
 *
 * 不含宿主 / 遮罩 / 标题 / 关闭按钮，外框由 SettingsShell 提供。
 */
import { useState } from 'react';
import { applyThemePreference, readThemePreference, type ThemePreference } from './appearance.ts';
import {
  EPUB_FONT_SIZES,
  readEpubFontSize,
  writeEpubFontSize,
} from '../reading/epub-font-size.ts';
import styles from './appearance-panel.module.css';
import shared from './settings-shared.module.css';
import { useSavedFlash } from './use-saved-flash.ts';

const OPTIONS: ReadonlyArray<{ readonly value: ThemePreference; readonly label: string }> = [
  { value: 'system', label: '跟随系统' },
  { value: 'light', label: '浅色' },
  { value: 'dark', label: '深色' },
];

export function AppearanceSettingsBody() {
  const [preference, setPreference] = useState<ThemePreference>(() => readThemePreference());
  const [fontSize, setFontSize] = useState<number>(() => readEpubFontSize());

  const savedFlash = useSavedFlash();

  const select = (value: ThemePreference): void => {
    setPreference(value);
    applyThemePreference(value);
    savedFlash.flash();
  };

  const selectFontSize = (value: number): void => {
    setFontSize(value);
    writeEpubFontSize(value);
    savedFlash.flash();
  };

  return (
    <div className={styles.body}>
      <section className={shared.card}>
        <h3 className={shared.groupLabel}>主题</h3>
        <div className={styles.themeGrid} role="radiogroup" aria-label="主题">
          {OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={preference === option.value}
              className={`${styles.themeCard} ${preference === option.value ? styles.themeCardActive : ''}`}
              onClick={() => select(option.value)}
            >
              <span
                className={styles.themePreview}
                data-theme-preview={option.value}
                aria-hidden="true"
              >
                <span className={styles.themeBar} />
                <span className={styles.themeLine} />
                <span className={styles.themeLineShort} />
              </span>
              <span className={styles.themeLabel}>{option.label}</span>
            </button>
          ))}
        </div>
        <p className={styles.hint}>
          「跟随系统」时主题随 macOS 外观自动切换。浅色为白格暖纸，深色为黑格暖墨；手动切换走斜向扫光过渡，并记住偏好。
        </p>
      </section>

      <section className={shared.card}>
        <h3 className={shared.groupLabel}>EPUB 字号</h3>
        <div className={styles.segmented} role="radiogroup" aria-label="EPUB 字号">
          {EPUB_FONT_SIZES.map((size) => (
            <button
              key={size}
              type="button"
              role="radio"
              aria-checked={fontSize === size}
              className={`${styles.option} ${fontSize === size ? styles.optionActive : ''}`}
              onClick={() => selectFontSize(size)}
            >
              {size}
            </button>
          ))}
        </div>
        <p className={styles.hint}>
          当前阅读字号（px）；阅读器工具条调整会同步此值。已打开的阅读器在下次打开时生效。
        </p>
      </section>

      <p className={shared.saved} role="status" aria-live="polite">
        {savedFlash.visible ? '已保存' : ''}
      </p>
    </div>
  );
}

