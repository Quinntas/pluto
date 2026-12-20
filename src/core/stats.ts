import { fold } from "./classify.ts";
import { addDays, diffDays } from "./dates.ts";
import { steadyLevel } from "./forecast.ts";
import { outlooks, theilSen } from "./outlook.ts";
import type { CategoryId, Transaction } from "./types.ts";
import type { View } from "./view.ts";

/**
 * Statistics on your own history, with methods that hold up on short, noisy series:
 * exact change-point segmentation, robust outlier scores, conformal forecast intervals and the
 * Mann–Kendall trend test. Every number here is computed from transactions; nothing is assumed.
 */

const median = (values: number[]) => {
  if (values.length === 0) return 0;
  const sorted = values.toSorted((a, b) => a - b);
  return ((sorted[(sorted.length - 1) >> 1]! + sorted[sorted.length >> 1]!) / 2) as number;
};
const mad = (values: number[], center = median(values)) =>
  median(values.map((value) => Math.abs(value - center)));
const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

/** Standard normal CDF (Abramowitz and Stegun 26.2.17). */
export function normalCdf(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const poly = t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  const tail = 0.3989423 * Math.exp((-z * z) / 2) * poly;
  return z > 0 ? 1 - tail : tail;
}

/**
 * Where a series changes level, by exact optimal partitioning (the same answer PELT finds, fine
 * for a few dozen points). Each new segment costs a penalty of 3·σ²·ln n, with σ from the
 * month-to-month differences, so only shifts larger than the usual noise count.
 * Returns the index where each segment starts, the first being 0.
 */
export function changepoints(values: number[], minSize = 3): number[] {
  const n = values.length;
  if (n < minSize * 2) return [0];
  const diffs = values.slice(1).map((value, index) => value - values[index]!);
  const sigma = Math.max((1.4826 * median(diffs.map(Math.abs))) / Math.SQRT2, 1e-9);
  const penalty = 3 * sigma * sigma * Math.log(n);
  const prefix = [0];
  const prefixSq = [0];
  for (const value of values) {
    prefix.push(prefix.at(-1)! + value);
    prefixSq.push(prefixSq.at(-1)! + value * value);
  }
  // Sum of squared distances from the mean of values[from..to).
  const cost = (from: number, to: number) => {
    const sum = prefix[to]! - prefix[from]!;
    return prefixSq[to]! - prefixSq[from]! - (sum * sum) / (to - from);
  };
  const best = Array.from({ length: n + 1 }, () => Infinity);
  const last = Array.from({ length: n + 1 }, () => 0);
  best[0] = -penalty;
  for (let to = minSize; to <= n; to += 1) {
    for (let from = 0; from <= to - minSize; from += 1) {
      if (from !== 0 && from < minSize) continue;
      if (!Number.isFinite(best[from]!)) continue;
      const score = best[from]! + cost(from, to) + penalty;
      if (score < best[to]!) {
        best[to] = score;
        last[to] = from;
      }
    }
  }
  const starts: number[] = [];
  for (let cursor = n; cursor > 0; cursor = last[cursor]!) starts.unshift(last[cursor]!);
  return starts.length ? starts : [0];
}

/** Mann–Kendall test: is there a steady upward or downward trend? Two-sided p-value. */
export function mannKendall(values: number[]): { s: number; p: number } {
  const n = values.length;
  if (n < 4) return { s: 0, p: 1 };
  let s = 0;
  for (let a = 0; a < n; a += 1)
    for (let b = a + 1; b < n; b += 1) s += Math.sign(values[b]! - values[a]!);
  const variance = (n * (n - 1) * (2 * n + 5)) / 18;
  const z = s === 0 ? 0 : (s - Math.sign(s)) / Math.sqrt(variance);
  return { s, p: 2 * (1 - normalCdf(Math.abs(z))) };
}

export interface Shift {
  id: CategoryId | "total";
  /** First month at the new level. */
  month: string;
  before: number;
  after: number;
  history: { month: string; value: number }[];
  /** Level of each month's segment, aligned with history. */
  levels: number[];
}

function shiftOf(id: Shift["id"], history: { month: string; value: number }[]): Shift | null {
  if (history.length < 6) return null;
  const values = history.map((item) => item.value);
  // Lumpy series (a trip, a course paid at once) have no level to shift from.
  const center = median(values);
  if (values.filter((value) => value <= 0).length > 1 || mad(values, center) > center * 0.45)
    return null;
  const starts = changepoints(values);
  if (starts.length < 2) return null;
  const levels = Array.from({ length: values.length }, () => 0);
  for (const [index, start] of starts.entries()) {
    const end = starts[index + 1] ?? values.length;
    const level = median(values.slice(start, end));
    for (let at = start; at < end; at += 1) levels[at] = level;
  }
  const start = starts.at(-1)!;
  const before = levels[start - 1]!;
  const after = levels[start]!;
  // Small moves are not worth a line, however clean they are.
  if (Math.abs(after - before) < 10_000 || Math.abs(after - before) < Math.max(before, after) * 0.2)
    return null;
  return { id, month: history[start]!.month, before, after, history, levels };
}

export interface Unusual {
  tx: Transaction;
  /** Other unusual charges at the same merchant in the same window. */
  more: number;
  /** What a charge like this usually costs. */
  typical: number;
  /** Robust z-score on the log of the amount. */
  score: number;
  basis: "merchant" | "category";
  seen: number;
}

/**
 * Charges far above what that merchant (or, for new merchants, that category) usually costs.
 * Amounts are compared on a log scale with the median and MAD, so one earlier spike does not hide
 * the next one.
 */
function unusual(view: View): Unusual[] {
  const since = addDays(view.today, -60);
  const expenses = view.txs.filter(
    (tx) => tx.kind === "expense" && tx.amount < 0 && tx.date <= view.today,
  );
  const byMerchant = new Map<string, Transaction[]>();
  const byCategory = new Map<CategoryId, Transaction[]>();
  for (const tx of expenses) {
    const key = fold(tx.merchant);
    byMerchant.set(key, [...(byMerchant.get(key) ?? []), tx]);
    byCategory.set(tx.category, [...(byCategory.get(tx.category) ?? []), tx]);
  }
  const earlier = (list: Transaction[], tx: Transaction) =>
    list.filter(
      (other) => other.id !== tx.id && other.date < tx.date && diffDays(other.date, tx.date) <= 400,
    );
  const out: Unusual[] = [];
  for (const tx of expenses) {
    if (tx.date < since || tx.category === "housing" || view.ignored.has(tx.date.slice(0, 7)))
      continue;
    const amount = -tx.amount;
    const own = earlier(byMerchant.get(fold(tx.merchant)) ?? [], tx);
    const peers = own.length >= 4 ? own : earlier(byCategory.get(tx.category) ?? [], tx);
    const basis = own.length >= 4 ? "merchant" : "category";
    if (peers.length < (basis === "merchant" ? 4 : 15)) continue;
    const logs = peers.map((other) => Math.log(-other.amount));
    const center = median(logs);
    const spread = Math.max(1.4826 * mad(logs, center), basis === "merchant" ? 0.15 : 0.35);
    const score = (Math.log(amount) - center) / spread;
    const typical = Math.exp(center);
    if (score < 3.5 || amount - typical < (basis === "merchant" ? 5_000 : 20_000)) continue;
    if (basis === "category" && amount < typical * 4) continue;
    out.push({ tx, more: 0, typical: Math.round(typical), score, basis, seen: peers.length });
  }
  // One line per merchant: the biggest charge, and how many more there were.
  const byName = new Map<string, Unusual>();
  for (const item of out.toSorted((a, b) => a.tx.amount - b.tx.amount)) {
    const key = fold(item.tx.merchant);
    const kept = byName.get(key);
    if (kept) kept.more += 1;
    else byName.set(key, item);
  }
  return [...byName.values()]
    .toSorted((a, b) => -a.tx.amount - a.typical - (-b.tx.amount - b.typical))
    .slice(0, 6);
}

export interface Backtest {
  points: { month: string; actual: number; predicted: number; low: number; high: number }[];
  /** Mean absolute percentage error of the model, and of "same as last month". */
  error: number | null;
  naiveError: number | null;
  /** Share of months inside the 80% interval. */
  coverage: number | null;
  /** Next month's 80% interval, from the same method. */
  next: { predicted: number; low: number; high: number } | null;
}

/**
 * Walks forward through past months: each month is predicted only from the months before it, as
 * the app would have done then. Intervals are split-conformal: the 80th percentile of the misses
 * so far, so they are as wide as your history says, not as a formula assumes.
 */
function backtest(view: View): Backtest {
  const series = view.plan.variableMonths.filter((item) => !item.ignored);
  const points: Backtest["points"] = [];
  const misses: number[] = [];
  const naive: number[] = [];
  const interval = (predicted: number, seenMisses: number[], cv: number) => {
    const q =
      seenMisses.length >= 4
        ? (seenMisses.toSorted((a, b) => a - b)[Math.ceil(0.8 * (seenMisses.length + 1)) - 1] ??
          Math.max(...seenMisses))
        : 1.2816 * cv;
    return { low: predicted * Math.exp(-q), high: predicted * Math.exp(q) };
  };
  for (let cut = 4; cut < series.length; cut += 1) {
    const seen = series.slice(0, cut).map((item) => item.used);
    const actual = series[cut]!.value;
    const { level, cv } = steadyLevel(seen);
    if (actual <= 0 || level <= 0) continue;
    const { low, high } = interval(level, misses, cv);
    points.push({ month: series[cut]!.month, actual, predicted: level, low, high });
    misses.push(Math.abs(Math.log(actual / level)));
    naive.push(Math.abs(seen.at(-1)! - actual) / actual);
  }
  const all = series.map((item) => item.used);
  const nextLevel = all.length ? steadyLevel(all) : null;
  const relative = points.map((point) => Math.abs(point.predicted - point.actual) / point.actual);
  return {
    points,
    error: relative.length ? mean(relative) : null,
    naiveError: naive.length ? mean(naive) : null,
    coverage: points.length
      ? points.filter((point) => point.actual >= point.low && point.actual <= point.high).length /
        points.length
      : null,
    next:
      nextLevel && nextLevel.level > 0
        ? { predicted: nextLevel.level, ...interval(nextLevel.level, misses, nextLevel.cv) }
        : null,
  };
}

export interface SavingsMonth {
  month: string;
  income: number;
  spent: number;
  rate: number;
  ignored: boolean;
}

export interface Stats {
  savings: SavingsMonth[];
  /** Median savings rate of the last twelve full months, 0 to 1. */
  savingsMedian: number | null;
  /** Theil–Sen slope of the savings rate, in percentage points per year, and its Mann–Kendall p. */
  savingsTrend: { slope: number; p: number } | null;
  /** Bills and subscriptions as a share of income. */
  fixedShare: number | null;
  /** Months the money on hand covers the essential cost of living. */
  runway: number | null;
  /** Typical month-to-month swing of day-to-day spending. */
  volatility: number;
  shifts: Shift[];
  unusual: Unusual[];
  backtest: Backtest;
}

const cache = new WeakMap<View, Stats>();

export function stats(view: View): Stats {
  const hit = cache.get(view);
  if (hit) return hit;
  const result = build(view);
  cache.set(view, result);
  return result;
}

function build(view: View): Stats {
  const { plan } = view;
  // Full months only: the first on record is partial and the current one is not over.
  const full = view.months.slice(1).filter((item) => item.month < view.month);
  const savings = full
    .filter((item) => item.income > 0)
    .map((item) => ({
      month: item.month,
      income: item.income,
      spent: item.spent,
      rate: (item.income - item.spent) / item.income,
      ignored: view.ignored.has(item.month),
    }))
    .slice(-24);
  const lastYear = savings.slice(-12);
  const counted = savings.filter((item) => !item.ignored).map((item) => item.rate);
  const trend =
    counted.length >= 6 ? { slope: theilSen(counted) * 12 * 100, p: mannKendall(counted).p } : null;

  const essential = plan.fixed + plan.yearlyReserve + plan.variable * 0.75;
  const liquid = view.cash + view.debt + view.investedTotal;

  const shifts: Shift[] = [];
  const total = shiftOf(
    "total",
    full
      .filter((item) => !view.ignored.has(item.month))
      .map((item) => ({
        month: item.month,
        value: item.spent,
      })),
  );
  if (total) shifts.push(total);
  for (const outlook of outlooks(view)) {
    if (outlook.level < 20_000) continue;
    const shift = shiftOf(
      outlook.id,
      outlook.history.filter((item) => !item.ignored),
    );
    if (shift) shifts.push(shift);
  }
  shifts.sort((a, b) => (a.month < b.month ? 1 : a.month > b.month ? -1 : 0));

  return {
    savings,
    savingsMedian: lastYear.length >= 3 ? median(lastYear.map((item) => item.rate)) : null,
    savingsTrend: trend,
    fixedShare: plan.income > 0 ? (plan.fixed + plan.yearlyReserve) / plan.income : null,
    runway: essential > 0 ? liquid / essential : null,
    volatility: plan.variableCv,
    shifts,
    unusual: unusual(view),
    backtest: backtest(view),
  };
}
