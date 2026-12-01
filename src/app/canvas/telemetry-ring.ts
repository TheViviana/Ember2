/** 固定容量采样环：超过容量时丢弃最旧样本，避免长期运行无限增长。 */
export function pushSample(target: number[], value: number, max: number): void {
  target.push(value);
  const overflow = target.length - max;
  if (overflow > 0) target.splice(0, overflow);
}

export const TELEMETRY_MAX_SAMPLES = 2000;