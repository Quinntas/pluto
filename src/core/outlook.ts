import { CATEGORIES } from "./categories.ts";
import { addMonths, dayOf, daysInMonth } from "./dates.ts";
import { steadyLevel } from "./forecast.ts";
import type { CategoryId } from "./types.ts";
import { trimOutliers, type View } from "./view.ts";

export interface OutlookPoint {
  month: string;
  p10: number;
  p50: number;
  p90: number;
}

/** Where one spending category has been and where it is heading. */
export interface Outlook {
  id: CategoryId;
  /** Full months, oldest first, up to twelve. */
  history: { month: string; value: number; ignored: boolean }[];
  /** What a normal month costs now. */
  level: number;
  /** Change per month, in cents, after damping. */
  trend: number;
  /** The next months, starting with the current one. */
  projection: OutlookPoint[];
  /** Spent so far this month. */
  current: number;
  /** Part of all spending, 0 to 1. */
  share: number;
  /** Where the next six months land against the level, in percent. */
  direction: number;
}

const median = (values: number[]) => {
  if (values.length === 0) return 0;
  const sorted = values.toSorted((a, b) => a - b);
  return (
    ((sorted[(sorted.length - 1) >> 1] as number) + (sorted[sorted.length >> 1] as number)) / 2
  );
};

/** Theil–Sen slope: the median of the slopes between every pair of months. One odd month barely moves it. */
export function theilSen(values: number[]): number {
  const slopes: number[] = [];
  for (let a = 0; a < values.length; a += 1) {
    for (let b = a + 1; b < values.length; b += 1) {
      slopes.push(((values[b] as number) - (values[a] as number)) / (b - a));
    }
  }
  return median(slopes);
}

const DAMPING = 0.8;
const Z90 = 1.2816;

/**
 * Projects one series a few months ahead: a robust level, a damped Theil–Sen trend (a trend that
 * fades instead of running forever), and a band from how far past months strayed from that line.
 */
export function projectSeries(values: number[], horizon: number) {
  const { used } = trimOutliers(values);
  const level = steadyLevel(used).level;
  const raw = used.length >= 4 ? theilSen(used) : 0;
  // A slope the noise could explain is cut in half.
  const residuals = used.map((value, index) => value - (level + raw * (index - (used.length - 1))));
  const mad = 1.4826 * median(residuals.map((value) => Math.abs(value - median(residuals))));
  // Lumpy categories have no typical miss, so the plain standard deviation stands in.
  const deviation = Math.sqrt(
    residuals.reduce((sum, value) => sum + value * value, 0) / Math.max(1, residuals.length),
  );
  const spread = mad > 0 ? mad : deviation;
  const trend = Math.abs(raw) * Math.sqrt(used.length) < spread ? raw / 2 : raw;
  const points: { p10: number; p50: number; p90: number }[] = [];
  let drift = 0;
  for (let step = 1; step <= horizon; step += 1) {
    drift += trend * DAMPING ** step;
    const middle = Math.max(0, level + drift);
    const width = Z90 * spread * Math.sqrt(1 + step / Math.max(1, used.length));
    points.push({
      p10: Math.max(0, middle - width),
      p50: middle,
      p90: middle + width,
    });
  }
  return { level, trend, points };
}

const cache = new WeakMap<View, Outlook[]>();

/** One outlook per spending category that had money in the last year, biggest first. */
export function outlooks(view: View, horizon = 6): Outlook[] {
  const saved = cache.get(view);
  if (saved) return saved;
  const full = view.months.slice(1, -1).slice(-12);
  const current = view.monthMap.get(view.month);
  const total = full.reduce(
    (sum, item) => sum + (view.ignored.has(item.month) ? 0 : item.spent),
    0,
  );
  const list: Outlook[] = [];
  for (const { id, income } of CATEGORIES) {
    if (income) continue;
    const history = full.map((item) => ({
      month: item.month,
      value: item.byCategory.get(id) ?? 0,
      ignored: view.ignored.has(item.month),
    }));
    const used = history.flatMap((item) => (item.ignored ? [] : [item.value]));
    const spent = used.reduce((sum, value) => sum + value, 0);
    if (spent <= 0 && !(current?.byCategory.get(id) ?? 0)) continue;
    const { level, trend, points } = projectSeries(used, horizon);
    const projection = points.map((point, index) => ({
      month: addMonths(view.month, index),
      ...point,
    }));
    const ahead = points.reduce((sum, point) => sum + point.p50, 0) / Math.max(1, points.length);
    list.push({
      id,
      history,
      level,
      trend,
      projection,
      current: current?.byCategory.get(id) ?? 0,
      share: total > 0 ? spent / total : 0,
      direction: level > 0 ? ((ahead - level) / level) * 100 : 0,
    });
  }
  list.sort((a, b) => b.level - a.level);
  cache.set(view, list);
  return list;
}

/** Where this month ends for one category: what is spent plus the usual share of the days left. */
export function monthPace(view: View, spent: number, level: number): number {
  const left = 1 - dayOf(view.today) / daysInMonth(view.month);
  return Math.round(spent + level * left);
}
