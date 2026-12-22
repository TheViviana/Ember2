/**
 * 「今日回顾」的当日计数（2026-12-23）：按本地日期归档的专注轮次与白噪音时长。
 *
 * 只做两件事：读写一个 `{ date, focusRounds, focusMinutes, noiseSeconds }` 记录，
 * 以及「跨天自动归零」。日期用本地时区的 YYYY-MM-DD，不做时区换算——
 * 用户的「今天」就是他电脑上的今天。
 */

export const DAILY_REVIEW_KEY = 'ember.tools.daily.v1';

export interface DailyReview {
  /** 本地日期 `YYYY-MM-DD`。 */
  readonly date: string;
  readonly focusRounds: number;
  readonly focusMinutes: number;
  readonly noiseSeconds: number;
}

export const EMPTY_DAY: Omit<DailyReview, 'date'> = Object.freeze({
  focusRounds: 0,
  focusMinutes: 0,
  noiseSeconds: 0,
});

/** 本地日期键（`YYYY-MM-DD`）；入参是 Date 以保持纯函数。 */
export function localDateKey(now: Date): string {
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${String(now.getFullYear()).padStart(4, '0')}-${month}-${day}`;
}

/** 读到的记录若不是今天的，一律视为空（跨天归零，不需要定时器）。 */
export function reviewForDate(stored: DailyReview | null, now: Date): DailyReview {
  const date = localDateKey(now);
  if (stored === null || stored.date !== date) {
    return Object.freeze({ date, ...EMPTY_DAY });
  }
  return stored;
}

export function addFocusRound(review: DailyReview, minutes: number): DailyReview {
  return Object.freeze({
    ...review,
    focusRounds: review.focusRounds + 1,
    focusMinutes: review.focusMinutes + Math.max(0, Math.round(minutes)),
  });
}

export function addNoiseSeconds(review: DailyReview, seconds: number): DailyReview {
  if (seconds <= 0) return review;
  return Object.freeze({ ...review, noiseSeconds: review.noiseSeconds + Math.round(seconds) });
}

function defaultStorage(): Storage | null {
  return typeof window === 'undefined' ? null : window.localStorage;
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

export function readDailyReview(
  now: Date,
  storage?: Storage | null,
): DailyReview {
  const target = storage ?? defaultStorage();
  if (target === null) return reviewForDate(null, now);
  try {
    const raw = target.getItem(DAILY_REVIEW_KEY);
    if (raw === null) return reviewForDate(null, now);
    const parsed: unknown = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object') return reviewForDate(null, now);
    const record = parsed as Record<string, unknown>;
    if (typeof record.date !== 'string') return reviewForDate(null, now);
    if (!isCount(record.focusRounds) || !isCount(record.focusMinutes) || !isCount(record.noiseSeconds)) {
      return reviewForDate(null, now);
    }
    return reviewForDate(
      {
        date: record.date,
        focusRounds: record.focusRounds,
        focusMinutes: record.focusMinutes,
        noiseSeconds: record.noiseSeconds,
      },
      now,
    );
  } catch {
    return reviewForDate(null, now);
  }
}

export function writeDailyReview(review: DailyReview, storage?: Storage | null): void {
  const target = storage ?? defaultStorage();
  if (target === null) return;
  try {
    target.setItem(DAILY_REVIEW_KEY, JSON.stringify(review));
  } catch {
    /* 本地存储不可用时只影响跨启动记忆，不阻断计时 */
  }
}

/** 面板展示用的一句话：不堆指标，只讲今天发生了什么。 */
export function describeDailyReview(review: DailyReview): string {
  if (review.focusRounds === 0 && review.noiseSeconds === 0) {
    return '今天还没有记录。开一轮专注，或放一段白噪音。';
  }
  const parts: string[] = [];
  if (review.focusRounds > 0) {
    parts.push(`专注 ${review.focusRounds} 轮 · ${review.focusMinutes} 分钟`);
  }
  if (review.noiseSeconds > 0) {
    const minutes = Math.round(review.noiseSeconds / 60);
    parts.push(`白噪音 ${minutes > 0 ? `${minutes} 分钟` : `${review.noiseSeconds} 秒`}`);
  }
  return `今天已${parts.join('，')}。`;
}
