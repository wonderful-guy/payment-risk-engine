import type { RunningStats } from './types.js';

export const emptyStats = (): RunningStats => ({ count: 0, mean: 0, m2: 0 });

/** Welford's online update: one pass, numerically stable, O(1) memory per customer. */
export function addSample(stats: RunningStats, x: number): RunningStats {
  const count = stats.count + 1;
  const delta = x - stats.mean;
  const mean = stats.mean + delta / count;
  return { count, mean, m2: stats.m2 + delta * (x - mean) };
}

/** Sample standard deviation, 0 with fewer than two samples. */
export function stdDev(stats: RunningStats): number {
  return stats.count < 2 ? 0 : Math.sqrt(stats.m2 / (stats.count - 1));
}
