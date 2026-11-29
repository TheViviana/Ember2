/**
 * 设置壳「外观」页：主题三选 + 动态背景三档。
 *
 * 不含宿主 / 遮罩 / 标题 / 关闭按钮，外框由 SettingsShell 提供。
 */
import { useState } from 'react';
import { applyThemePreference, readThemePreference, type ThemePreference } from './appearance.ts';
import {
  readAmbientMotionPreference,
  writeAmbientMotionPreference,
  type AmbientMotionPreference,
} from './ambient-motion.ts';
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

const AMBIENT_OPTIONS: ReadonlyArray<{
  readonly value: AmbientMotionPreference;
  readonly label: string;
}> = [
  { value: 'off', label: '关闭' },
  { value: 'static', label: '静态' },
  { value: 'dynamic', label: '动态' },
];

export function AppearanceSettingsBody() {
  const [preference, setPreference] = useState<ThemePreference>(() => readThemePreference());
  const [ambient, setAmbient] = useState<AmbientMotionPreference>(() =>
    readAmbientMotionPreference(),
  );
  const [fontSize, setFontSize] = useState<number>(() => readEpubFontSize());

  const savedFlash = useSavedFlash();

  const select = (value: ThemePreference): void => {
    setPreference(value);
    applyThemePreference(value);
    savedFlash.flash();
  };

  const selectAmbient = (value: AmbientMotionPreference): void => {
    setAmbient(value);
    writeAmbientMotionPreference(value);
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
          「跟随系统」时主题随 macOS 外观自动切换；手动选择立即生效并记住偏好。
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

      <section className={shared.card}>
        <h3 className={shared.groupLabel}>动态背景</h3>
        <div className={styles.segmented} role="radiogroup" aria-label="动态背景">
          {AMBIENT_OPTIONS.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={ambient === option.value}
              className={`${styles.option} ${ambient === option.value ? styles.optionActive : ''}`}
              onClick={() => selectAmbient(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className={styles.hint}>
          「动态」会跟随画布上选中的图片节点缓慢换色；关闭后仍保留底色、点阵、暗角与颗粒。
          系统开启「减少动态效果」时自动按静态显示。
        </p>
      </section>
      <p className={shared.saved} role="status" aria-live="polite">
        {savedFlash.visible ? '已保存' : ''}
      </p>
    </div>
  );
}

