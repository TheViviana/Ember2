/**
 * 开屏动画：棋盘语言的第一幕。
 *
 * 3D 棋盘从高角度俯瞰推进到低角度贴地，火焰从右下角烧过棋盘，
 * 余烬中浮现 Ember2 字标。每次应用进程启动播放一次；减少动态效果时
 * 直接呈现终帧。动画只活在启动层，不进入主界面。
 */
import styles from './SplashScreen.module.css';

export interface SplashScreenProps {
  readonly leaving: boolean;
}

export function SplashScreen({ leaving }: SplashScreenProps) {
  return (
    <div
      className={styles.splash}
      data-leaving={leaving ? 'true' : 'false'}
      role="status"
      aria-label="Ember 正在启动"
    >
      <div className={styles.scene} aria-hidden="true">
        <div className={styles.board}>
          <div className={styles.squares} />
        </div>
      </div>
      <div className={styles.horizon} aria-hidden="true" />
      <div className={styles.burn} aria-hidden="true" />
      <div className={styles.embers} aria-hidden="true">
        <span />
        <span />
        <span />
        <span />
        <span />
        <span />
      </div>
      <div className={styles.vignette} aria-hidden="true" />
      <div className={styles.wordmark}>
        <p className={styles.word}>
          Ember<span className={styles.wordTwo}>2</span>
        </p>
        <span className={styles.rule} aria-hidden="true" />
        <p className={styles.tagline}>本地知识画布</p>
      </div>
    </div>
  );
}