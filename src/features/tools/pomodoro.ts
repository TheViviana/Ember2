export const DEFAULT_FOCUS_MINUTES = 25;
export const DEFAULT_SHORT_BREAK_MINUTES = 5;
export const DEFAULT_LONG_BREAK_MINUTES = 15;
/** 每完成 N 轮专注进入一次长休（经典番茄工作法为 4 轮）。 */
export const DEFAULT_ROUNDS_BEFORE_LONG_BREAK = 4;
export const MIN_ROUNDS_BEFORE_LONG_BREAK = 2;
export const MAX_ROUNDS_BEFORE_LONG_BREAK = 8;
export const MIN_DURATION_MINUTES = 1;
export const MAX_DURATION_MINUTES = 180;

const MINUTE_MS = 60_000;
const DISPLAY_TICK_MS = 250;

export type PomodoroPhase = 'focus' | 'short-break' | 'long-break';
export type PomodoroStatus = 'idle' | 'running' | 'paused';

export interface PomodoroSnapshot {
  readonly phase: PomodoroPhase;
  readonly status: PomodoroStatus;
  readonly remainingMs: number;
  readonly focusMinutes: number;
  readonly shortBreakMinutes: number;
  readonly longBreakMinutes: number;
  /** 每完成 N 轮专注进一次长休。 */
  readonly roundsBeforeLongBreak: number;
  readonly completedRounds: number;
}

export interface PomodoroDurations {
  readonly focusMinutes?: number;
  readonly shortBreakMinutes?: number;
  readonly longBreakMinutes?: number;
  readonly roundsBeforeLongBreak?: number;
}

export interface PomodoroClock {
  now(): number;
}

export interface PomodoroScheduler {
  setInterval(callback: () => void, intervalMs: number): unknown;
  clearInterval(handle: unknown): void;
}

export interface PomodoroControllerOptions {
  readonly clock?: PomodoroClock;
  readonly scheduler?: PomodoroScheduler;
  readonly focusMinutes?: number;
  readonly shortBreakMinutes?: number;
  readonly longBreakMinutes?: number;
  readonly roundsBeforeLongBreak?: number;
}

export type PomodoroSubscriber = (snapshot: PomodoroSnapshot) => void;

export interface PomodoroController {
  getSnapshot(this: void): PomodoroSnapshot;
  subscribe(this: void, subscriber: PomodoroSubscriber): () => void;
  start(this: void): void;
  pause(this: void): void;
  resume(this: void): void;
  reset(this: void): void;
  setDurations(this: void, durations: PomodoroDurations): void;
  dispose(this: void): void;
}

const systemClock: PomodoroClock = {
  now: () => Date.now(),
};

const systemScheduler: PomodoroScheduler = {
  setInterval: (callback, intervalMs) => globalThis.setInterval(callback, intervalMs),
  clearInterval: (handle) => { globalThis.clearInterval(handle as ReturnType<typeof setInterval>); },
};

function validateMinutes(value: number, name: string): void {
  if (
    !Number.isFinite(value)
    || value < MIN_DURATION_MINUTES
    || value > MAX_DURATION_MINUTES
  ) {
    throw new RangeError(`${name}需为 ${MIN_DURATION_MINUTES}–${MAX_DURATION_MINUTES} 分钟`);
  }
}

function validateRounds(value: number): void {
  if (
    !Number.isInteger(value)
    || value < MIN_ROUNDS_BEFORE_LONG_BREAK
    || value > MAX_ROUNDS_BEFORE_LONG_BREAK
  ) {
    throw new RangeError(
      `长休间隔需为 ${MIN_ROUNDS_BEFORE_LONG_BREAK}–${MAX_ROUNDS_BEFORE_LONG_BREAK} 轮整数`,
    );
  }
}

/** 本轮结束后的下一阶段：专注 → 休息；休息（短/长）→ 专注。 */
function nextPhaseAfterFocus(completedRounds: number, roundsBeforeLongBreak: number): PomodoroPhase {
  return completedRounds > 0 && completedRounds % roundsBeforeLongBreak === 0
    ? 'long-break'
    : 'short-break';
}

function minutesForPhase(
  phase: PomodoroPhase,
  focusMinutes: number,
  shortBreakMinutes: number,
  longBreakMinutes: number,
): number {
  if (phase === 'focus') return focusMinutes;
  return phase === 'long-break' ? longBreakMinutes : shortBreakMinutes;
}

function durationForPhase(
  phase: PomodoroPhase,
  focusMinutes: number,
  shortBreakMinutes: number,
  longBreakMinutes: number,
): number {
  return minutesForPhase(phase, focusMinutes, shortBreakMinutes, longBreakMinutes) * MINUTE_MS;
}

export function createPomodoroController(
  options: PomodoroControllerOptions = {},
): PomodoroController {
  const clock = options.clock ?? systemClock;
  const scheduler = options.scheduler ?? systemScheduler;
  const focusMinutes = options.focusMinutes ?? DEFAULT_FOCUS_MINUTES;
  const shortBreakMinutes = options.shortBreakMinutes ?? DEFAULT_SHORT_BREAK_MINUTES;
  const longBreakMinutes = options.longBreakMinutes ?? DEFAULT_LONG_BREAK_MINUTES;
  const roundsBeforeLongBreak = options.roundsBeforeLongBreak ?? DEFAULT_ROUNDS_BEFORE_LONG_BREAK;
  validateMinutes(focusMinutes, '专注时长');
  validateMinutes(shortBreakMinutes, '短休时长');
  validateMinutes(longBreakMinutes, '长休时长');
  validateRounds(roundsBeforeLongBreak);

  let snapshot: PomodoroSnapshot = {
    phase: 'focus',
    status: 'idle',
    remainingMs: focusMinutes * MINUTE_MS,
    focusMinutes,
    shortBreakMinutes,
    longBreakMinutes,
    roundsBeforeLongBreak,
    completedRounds: 0,
  };
  let deadlineMs: number | null = null;
  let timerHandle: unknown = null;
  let disposed = false;
  const subscribers = new Set<PomodoroSubscriber>();

  const publish = (next: PomodoroSnapshot): void => {
    snapshot = next;
    for (const subscriber of [...subscribers]) subscriber(snapshot);
  };

  const patch = (next: Partial<PomodoroSnapshot>): void => {
    publish({ ...snapshot, ...next });
  };

  const clearDisplayTimer = (): void => {
    if (timerHandle === null) return;
    const handle = timerHandle;
    timerHandle = null;
    scheduler.clearInterval(handle);
  };

  const ensureDisplayTimer = (): void => {
    if (disposed || timerHandle !== null || snapshot.status !== 'running') return;
    timerHandle = scheduler.setInterval(() => {
      if (!disposed) advance();
    }, DISPLAY_TICK_MS);
  };

  const advance = (): void => {
    if (snapshot.status !== 'running' || deadlineMs === null) return;
    const now = clock.now();
    let nextDeadline = deadlineMs;
    let phase = snapshot.phase;
    let completedRounds = snapshot.completedRounds;
    let phaseChanged = false;

    // 从旧 deadline 接续下一周期；后台跳时只经过这里校准，不按 tick 次数扣时。
    while (now >= nextDeadline) {
      phaseChanged = true;
      if (phase === 'focus') {
        completedRounds += 1;
        phase = nextPhaseAfterFocus(completedRounds, snapshot.roundsBeforeLongBreak);
        nextDeadline += minutesForPhase(
          phase,
          snapshot.focusMinutes,
          snapshot.shortBreakMinutes,
          snapshot.longBreakMinutes,
        ) * MINUTE_MS;
      } else {
        phase = 'focus';
        nextDeadline += snapshot.focusMinutes * MINUTE_MS;
      }
    }

    deadlineMs = nextDeadline;
    const remainingMs = Math.max(0, nextDeadline - now);
    if (phaseChanged) {
      patch({ phase, completedRounds, remainingMs });
    } else if (remainingMs !== snapshot.remainingMs) {
      patch({ remainingMs });
    }
  };

  const start = (): void => {
    if (disposed || snapshot.status !== 'idle') return;
    deadlineMs = clock.now() + snapshot.remainingMs;
    patch({ status: 'running' });
    ensureDisplayTimer();
  };

  const pause = (): void => {
    if (disposed || snapshot.status !== 'running') return;
    advance();
    if (snapshot.status !== 'running' || deadlineMs === null) return;
    const remainingMs = snapshot.remainingMs;
    deadlineMs = null;
    clearDisplayTimer();
    patch({ status: 'paused', remainingMs });
  };

  const resume = (): void => {
    if (disposed || snapshot.status !== 'paused') return;
    deadlineMs = clock.now() + snapshot.remainingMs;
    patch({ status: 'running' });
    ensureDisplayTimer();
  };

  const reset = (): void => {
    if (disposed) return;
    clearDisplayTimer();
    deadlineMs = null;
    patch({
      status: 'idle',
      remainingMs: durationForPhase(
        snapshot.phase,
        snapshot.focusMinutes,
        snapshot.shortBreakMinutes,
        snapshot.longBreakMinutes,
      ),
    });
  };

  const setDurations = (durations: PomodoroDurations): void => {
    if (disposed) return;
    const nextFocus = durations.focusMinutes ?? snapshot.focusMinutes;
    const nextShortBreak = durations.shortBreakMinutes ?? snapshot.shortBreakMinutes;
    const nextLongBreak = durations.longBreakMinutes ?? snapshot.longBreakMinutes;
    const nextRounds = durations.roundsBeforeLongBreak ?? snapshot.roundsBeforeLongBreak;
    validateMinutes(nextFocus, '专注时长');
    validateMinutes(nextShortBreak, '短休时长');
    validateMinutes(nextLongBreak, '长休时长');
    validateRounds(nextRounds);
    const unchanged = nextFocus === snapshot.focusMinutes
      && nextShortBreak === snapshot.shortBreakMinutes
      && nextLongBreak === snapshot.longBreakMinutes
      && nextRounds === snapshot.roundsBeforeLongBreak;
    if (unchanged) return;

    advance();
    const runningOrPaused = snapshot.status !== 'idle';
    patch({
      focusMinutes: nextFocus,
      shortBreakMinutes: nextShortBreak,
      longBreakMinutes: nextLongBreak,
      roundsBeforeLongBreak: nextRounds,
      remainingMs: runningOrPaused
        ? snapshot.remainingMs
        : durationForPhase(snapshot.phase, nextFocus, nextShortBreak, nextLongBreak),
    });
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    clearDisplayTimer();
    deadlineMs = null;
    subscribers.clear();
  };

  return {
    getSnapshot: () => snapshot,
    subscribe: (subscriber) => {
      if (disposed) return () => undefined;
      subscribers.add(subscriber);
      return () => { subscribers.delete(subscriber); };
    },
    start,
    pause,
    resume,
    reset,
    setDurations,
    dispose,
  };
}
