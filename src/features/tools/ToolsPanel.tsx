import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  AUDIO_SCENES,
  AUDIO_SCENE_LABELS,
  parseAudioScene,
  type AudioEngineController,
  type AudioEngineStatus,
  type AudioScene,
} from './audio-engine.ts';
import {
  MAX_DURATION_MINUTES,
  MAX_ROUNDS_BEFORE_LONG_BREAK,
  MIN_DURATION_MINUTES,
  MIN_ROUNDS_BEFORE_LONG_BREAK,
  type PomodoroController,
  type PomodoroPhase,
  type PomodoroStatus,
} from './pomodoro.ts';
import {
  addFocusRound,
  addNoiseSeconds,
  describeDailyReview,
  readDailyReview,
  writeDailyReview,
} from './daily-review.ts';
import { writeAudioScene, writeAudioVolume, writePomodoroDurations } from './tool-preferences.ts';
import styles from './tools.module.css';

export interface ToolsSettingsBodyProps {
  readonly pomodoro: PomodoroController;
  readonly audio: AudioEngineController;
}

const phaseLabels: Record<PomodoroPhase, string> = {
  focus: '专注',
  'short-break': '短休',
  'long-break': '长休',
};

const pomodoroStatusLabels: Record<PomodoroStatus, string> = {
  idle: '未开始',
  running: '进行中',
  paused: '已暂停',
};

const audioStatusLabels: Record<AudioEngineStatus, string> = {
  idle: '未播放',
  starting: '正在启动',
  running: '播放中',
  stopping: '正在停止',
  error: '播放失败',
};

function formatRemaining(remainingMs: number): string {
  const totalSeconds = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

function isRoundsDraftValid(value: string): boolean {
  if (value.trim() === '') return false;
  const rounds = Number(value);
  return Number.isInteger(rounds)
    && rounds >= MIN_ROUNDS_BEFORE_LONG_BREAK
    && rounds <= MAX_ROUNDS_BEFORE_LONG_BREAK;
}

function isDurationDraftValid(value: string): boolean {
  if (value.trim() === '') return false;
  const minutes = Number(value);
  return Number.isFinite(minutes)
    && minutes >= MIN_DURATION_MINUTES
    && minutes <= MAX_DURATION_MINUTES;
}

export function ToolsSettingsBody({ pomodoro, audio }: ToolsSettingsBodyProps) {
  const pomodoroSnapshot = useSyncExternalStore(pomodoro.subscribe, pomodoro.getSnapshot);
  const audioSnapshot = useSyncExternalStore(audio.subscribe, audio.getSnapshot);
  const [focusDraft, setFocusDraft] = useState(String(pomodoroSnapshot.focusMinutes));
  const [shortBreakDraft, setShortBreakDraft] = useState(String(pomodoroSnapshot.shortBreakMinutes));
  const [longBreakDraft, setLongBreakDraft] = useState(String(pomodoroSnapshot.longBreakMinutes));
  const [roundsDraft, setRoundsDraft] = useState(String(pomodoroSnapshot.roundsBeforeLongBreak));
  const [review, setReview] = useState(() => readDailyReview(new Date()));
  const lastRoundsRef = useRef(pomodoroSnapshot.completedRounds);

  useEffect(() => {
    setFocusDraft(String(pomodoroSnapshot.focusMinutes));
  }, [pomodoroSnapshot.focusMinutes]);

  useEffect(() => {
    setShortBreakDraft(String(pomodoroSnapshot.shortBreakMinutes));
  }, [pomodoroSnapshot.shortBreakMinutes]);

  useEffect(() => {
    setLongBreakDraft(String(pomodoroSnapshot.longBreakMinutes));
  }, [pomodoroSnapshot.longBreakMinutes]);

  useEffect(() => {
    setRoundsDraft(String(pomodoroSnapshot.roundsBeforeLongBreak));
  }, [pomodoroSnapshot.roundsBeforeLongBreak]);

  // 完成一轮专注即记一笔「今日回顾」；跨天时 readDailyReview 会自然归零。
  useEffect(() => {
    if (pomodoroSnapshot.completedRounds <= lastRoundsRef.current) {
      lastRoundsRef.current = pomodoroSnapshot.completedRounds;
      return;
    }
    const gained = pomodoroSnapshot.completedRounds - lastRoundsRef.current;
    lastRoundsRef.current = pomodoroSnapshot.completedRounds;
    let next = readDailyReview(new Date());
    for (let index = 0; index < gained; index += 1) {
      next = addFocusRound(next, pomodoroSnapshot.focusMinutes);
    }
    writeDailyReview(next);
    setReview(next);
  }, [pomodoroSnapshot.completedRounds, pomodoroSnapshot.focusMinutes]);

  // 白噪音每满 30 秒记一次时长（1 秒粒度会让 localStorage 写入过密）。
  useEffect(() => {
    if (audioSnapshot.status !== 'running') return;
    const timer = setInterval(() => {
      const next = addNoiseSeconds(readDailyReview(new Date()), 30);
      writeDailyReview(next);
      setReview(next);
    }, 30_000);
    return () => { clearInterval(timer); };
  }, [audioSnapshot.status]);

  const durationsValid = isDurationDraftValid(focusDraft)
    && isDurationDraftValid(shortBreakDraft)
    && isDurationDraftValid(longBreakDraft)
    && isRoundsDraftValid(roundsDraft);

  return (
    <div className={styles.body} data-tools-host="true">
          <section className={styles.section} aria-labelledby="tools-pomodoro-title">
            <div className={styles.sectionHeading}>
              <h3 id="tools-pomodoro-title">番茄钟</h3>
              <span>{pomodoroStatusLabels[pomodoroSnapshot.status]}</span>
            </div>
            <div className={styles.timer} role="timer" aria-label="番茄钟剩余时间">
              {formatRemaining(pomodoroSnapshot.remainingMs)}
            </div>
            <div className={styles.timerMeta}>
              <span>{phaseLabels[pomodoroSnapshot.phase]}</span>
              <span>已完成 {pomodoroSnapshot.completedRounds} 轮</span>
              <span>
                距长休还差 {pomodoroSnapshot.roundsBeforeLongBreak
                  - (pomodoroSnapshot.completedRounds % pomodoroSnapshot.roundsBeforeLongBreak)} 轮
              </span>
            </div>
            <div className={styles.actions}>
              {pomodoroSnapshot.status === 'idle' ? (
                <button type="button" className={styles.primary} onClick={pomodoro.start}>开始</button>
              ) : null}
              {pomodoroSnapshot.status === 'running' ? (
                <button type="button" className={styles.primary} onClick={pomodoro.pause}>暂停</button>
              ) : null}
              {pomodoroSnapshot.status === 'paused' ? (
                <button type="button" className={styles.primary} onClick={pomodoro.resume}>继续</button>
              ) : null}
              <button type="button" onClick={pomodoro.reset}>重置</button>
            </div>

            <form
              className={styles.durationForm}
              onSubmit={(event) => {
                event.preventDefault();
                if (!durationsValid) return;
                const next = {
                  focusMinutes: Number(focusDraft),
                  shortBreakMinutes: Number(shortBreakDraft),
                  longBreakMinutes: Number(longBreakDraft),
                  roundsBeforeLongBreak: Number(roundsDraft),
                };
                pomodoro.setDurations(next);
                writePomodoroDurations(next);
              }}
            >
              <label>
                <span>专注（分钟）</span>
                <input
                  type="number"
                  min={MIN_DURATION_MINUTES}
                  max={MAX_DURATION_MINUTES}
                  step="1"
                  value={focusDraft}
                  onChange={(event) => { setFocusDraft(event.target.value); }}
                  aria-label="专注时长（分钟）"
                />
              </label>
              <label>
                <span>短休（分钟）</span>
                <input
                  type="number"
                  min={MIN_DURATION_MINUTES}
                  max={MAX_DURATION_MINUTES}
                  step="1"
                  value={shortBreakDraft}
                  onChange={(event) => { setShortBreakDraft(event.target.value); }}
                  aria-label="短休时长（分钟）"
                />
              </label>
              <label>
                <span>长休（分钟）</span>
                <input
                  type="number"
                  min={MIN_DURATION_MINUTES}
                  max={MAX_DURATION_MINUTES}
                  step="1"
                  value={longBreakDraft}
                  onChange={(event) => { setLongBreakDraft(event.target.value); }}
                  aria-label="长休时长（分钟）"
                />
              </label>
              <label>
                <span>长休间隔（轮）</span>
                <input
                  type="number"
                  min={MIN_ROUNDS_BEFORE_LONG_BREAK}
                  max={MAX_ROUNDS_BEFORE_LONG_BREAK}
                  step="1"
                  value={roundsDraft}
                  onChange={(event) => { setRoundsDraft(event.target.value); }}
                  aria-label="长休间隔（轮）"
                />
              </label>
              <button type="submit" className={styles.primary} disabled={!durationsValid}>
                应用时长
              </button>
            </form>
            <p className={styles.hint}>
              {durationsValid
                ? '进行中的周期保持原时长，新时长用于后续未开始周期。'
                : `时长需为 ${MIN_DURATION_MINUTES}–${MAX_DURATION_MINUTES} 分钟，长休间隔需为 ${MIN_ROUNDS_BEFORE_LONG_BREAK}–${MAX_ROUNDS_BEFORE_LONG_BREAK} 轮。`}
            </p>
          </section>

          <section className={styles.section} aria-labelledby="tools-noise-title">
            <div className={styles.sectionHeading}>
              <h3 id="tools-noise-title">白噪音</h3>
              <span>{audioStatusLabels[audioSnapshot.status]}</span>
            </div>
            <div className={styles.sceneRow} role="radiogroup" aria-label="白噪音场景">
              {AUDIO_SCENES.map((scene) => (
                <button
                  key={scene}
                  type="button"
                  role="radio"
                  aria-checked={audioSnapshot.scene === scene}
                  className={audioSnapshot.scene === scene ? styles.sceneActive : undefined}
                  onClick={() => {
                    const next: AudioScene = parseAudioScene(scene);
                    audio.setScene(next);
                    writeAudioScene(next);
                  }}
                >
                  {AUDIO_SCENE_LABELS[scene]}
                </button>
              ))}
            </div>
            <div className={styles.actions}>
              <button
                type="button"
                className={styles.primary}
                onClick={() => { void audio.start(); }}
                disabled={audioSnapshot.status === 'starting'
                  || audioSnapshot.status === 'running'
                  || audioSnapshot.status === 'stopping'}
              >
                {audioSnapshot.status === 'starting' ? '正在启动…' : '开始'}
              </button>
              <button
                type="button"
                onClick={() => { void audio.stop(); }}
                disabled={audioSnapshot.status === 'idle' || audioSnapshot.status === 'stopping'}
              >
                停止
              </button>
            </div>
            <label className={styles.volumeRow}>
              <span>音量</span>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={audioSnapshot.volume}
                onChange={(event) => {
                  audio.setVolume(event.target.valueAsNumber);
                  writeAudioVolume(event.target.valueAsNumber);
                }}
                aria-label="白噪音音量"
              />
              <output>{Math.round(audioSnapshot.volume * 100)}%</output>
            </label>
            {audioSnapshot.error !== null ? (
              <p className={styles.error} role="alert">白噪音错误：{audioSnapshot.error}</p>
            ) : null}
          </section>

          <section className={styles.section} aria-labelledby="tools-review-title">
            <div className={styles.sectionHeading}>
              <h3 id="tools-review-title">今日回顾</h3>
              <span>本地日期 {review.date}</span>
            </div>
            <p className={styles.hint}>{describeDailyReview(review)}</p>
            <dl className={styles.reviewGrid}>
              <div>
                <dt>专注轮次</dt>
                <dd>{review.focusRounds}</dd>
              </div>
              <div>
                <dt>专注分钟</dt>
                <dd>{review.focusMinutes}</dd>
              </div>
              <div>
                <dt>白噪音</dt>
                <dd>{Math.round(review.noiseSeconds / 60)} 分</dd>
              </div>
            </dl>
            <p className={styles.hint}>按本地日期归档，跨天自动从零开始。</p>
          </section>
    </div>
  );
}
