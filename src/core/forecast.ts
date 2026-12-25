import { addMonths } from "./dates.ts";
import type { Assumptions, Market, YearRate } from "./types.ts";

/**
 * Monte Carlo projection of your money, month by month.
 *
 * Every path draws its own interest rate, inflation, stock returns, spending and income gaps.
 * Rates start from today's CDI and follow the Banco Central's Focus survey, with the survey's own
 * disagreement as the spread. All scenarios share the same random draws, so the difference between
 * two of them is the decision and not luck.
 */
export interface PlanInput {
  startMonth: string;
  months: number;
  cash: number;
  invested: number;
  income: number;
  fixed: number;
  /** Extra cents due in a calendar month, index 0 is January. */
  yearly: number[];
  /** Extra income in a calendar month, like the 13th salary. Grows with raises. */
  yearlyIncome?: number[];
  /** Known charges that stop: cents per month until the given month index. Included in `fixed`. */
  ending: { amount: number; until: number }[];
  variable: number;
  /** Month-to-month variation of day-to-day spending, as a fraction. */
  variableCv: number;
  /** Fraction of the surplus that counts toward this projection. */
  share: number;
  events: { index: number; amount: number }[];
  /** Months without a salary: what stops coming in, from one month index to another, inclusive. */
  pause?: { from: number; until: number; amount: number; extras: number[] };
  /** Cash that moves into investments in a month, already decided. */
  transfers?: { index: number; amount: number }[];
  assumptions: Assumptions;
  market: Market;
}

export interface Band {
  index: number;
  month: string;
  p10: number;
  p25: number;
  p50: number;
  p75: number;
  p90: number;
}

export interface Projection {
  bands: Band[];
  /** Same, in today's money. */
  real: Band[];
  final: Band;
  finalReal: Band;
  /** Chance that cash and investments both run out at some point. */
  ruin: number;
  /** Chance of having reached the target by each month. Empty without a target. */
  reach: number[];
  /** Median month index that reaches the target, null if half the paths never do. */
  eta: number | null;
}

const TABLE = 1 << 16;
const normals = (() => {
  let state = 0x9e3779b9;
  const random = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const table = new Float64Array(TABLE);
  for (let index = 0; index < TABLE; index += 2) {
    const radius = Math.sqrt(-2 * Math.log(1 - random()));
    const angle = 2 * Math.PI * random();
    table[index] = radius * Math.cos(angle);
    table[index + 1] = radius * Math.sin(angle);
  }
  return table;
})();

/** Normal CDF, so the same table can also drive yes/no draws. */
function uniform(z: number): number {
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const poly = t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  const tail = 0.3989423 * Math.exp((-z * z) / 2) * poly;
  return z > 0 ? 1 - tail : tail;
}

export function rateFor(rates: YearRate[], year: number, fallback: number): YearRate {
  const exact = rates.find((rate) => rate.year === year);
  if (exact) return exact;
  const last = rates.at(-1);
  return last && year > last.year ? last : { year, median: fallback, sd: 0.8 };
}

export const monthlyRate = (yearlyPercent: number) => (1 + yearlyPercent / 100) ** (1 / 12) - 1;

const EQUITY_PREMIUM = 4;
const EQUITY_VOL = 0.22 / Math.sqrt(12);

export function project(
  input: PlanInput,
  options: {
    paths?: number;
    target?: number;
    /** Compare the target in today's money instead of future reais. */
    real?: boolean;
  } = {},
): Projection {
  const { months, assumptions: a, market } = input;
  const paths = options.paths ?? 600;
  const { target } = options;
  const realTarget = options.real === true;
  const step = months <= 72 ? 1 : months <= 180 ? 3 : 6;
  const points: number[] = [];
  for (let index = 0; index <= months; index += step) points.push(index);
  if (points.at(-1) !== months) points.push(months);
  const slot = new Int32Array(months + 1).fill(-1);
  for (const [position, index] of points.entries()) slot[index] = position;

  const nominal = points.map(() => new Float64Array(paths));
  const real = points.map(() => new Float64Array(paths));
  const reached = new Int32Array(paths).fill(-1);
  let ruined = 0;

  const startYear = Number(input.startMonth.slice(0, 4));
  const startMonth = Number(input.startMonth.slice(5, 7)) - 1;
  const years = Math.ceil((months + startMonth) / 12) + 1;
  const { focus } = market;
  const byYear = (rates: YearRate[], fallback: number) =>
    Array.from({ length: years }, (_, index) => rateFor(rates, startYear + index, fallback));
  const selic = byYear(focus.selic, market.selic);
  const ipca = byYear(focus.ipca, market.ipca12m);

  const raise = monthlyRate(a.incomeGrowth);
  const gapStart = 1 - (1 - Math.min(0.95, a.incomeRisk / 100)) ** (1 / 12);
  const gapEnd = 1 / Math.max(1, a.gapMonths);
  const invest = a.investShare / 100;
  const stocks = a.equityShare / 100;
  const keep = 1 - a.taxOnGains / 100;
  const cv = Math.min(0.8, Math.max(0.02, input.variableCv));
  const center = -0.5 * cv * cv;
  const eventAt = new Float64Array(months + 1);
  for (const { index, amount } of input.events) {
    if (index >= 0 && index <= months) eventAt[index] = (eventAt[index] as number) + amount;
  }

  const transferAt = new Float64Array(months + 1);
  for (const { index, amount } of input.transfers ?? []) {
    if (index >= 0 && index <= months) transferAt[index] = (transferAt[index] as number) + amount;
  }
  const { pause } = input;

  for (let path = 0; path < paths; path += 1) {
    let cursor = (path * 6421) % TABLE;
    const draw = () => {
      cursor = (cursor + 1) & (TABLE - 1);
      return normals[cursor] as number;
    };
    let { cash, invested, income } = input;
    let price = 1;
    let rateDrift = 0;
    let priceDrift = 0;
    let mood = 0;
    let gap = false;
    let broke = false;
    let growth = 1;

    for (let index = 0; index <= months; index += 1) {
      const total = cash + invested;
      const position = slot[index] as number;
      if (position >= 0) {
        (nominal[position] as Float64Array)[path] = total;
        (real[position] as Float64Array)[path] = total / price;
      }
      const measured = realTarget ? total / price : total;
      if (target !== undefined && reached[path] === -1 && measured >= target) reached[path] = index;
      if (index === months) break;

      const calendar = startMonth + index;
      const year = Math.floor(calendar / 12);
      const selicYear = selic[year] as YearRate;
      const ipcaYear = ipca[year] as YearRate;
      // Interest and inflation share part of their shock, as they do in practice.
      const shock = draw();
      rateDrift = rateDrift * 0.97 + shock * Math.max(0.2, selicYear.sd) * 0.24;
      priceDrift =
        priceDrift * 0.97 + (shock * 0.4 + draw() * 0.92) * Math.max(0.2, ipcaYear.sd) * 0.24;
      const cdi = Math.max(1.5, selicYear.median - 0.1 + rateDrift);
      const inflation = monthlyRate(Math.max(-1, ipcaYear.median + priceDrift));

      const chance = uniform(draw());
      gap = gap ? chance > gapEnd : chance < gapStart;

      mood = mood * 0.3 + draw() * 0.954;
      const everyday = input.variable * Math.exp(cv * mood + center);
      let fixed = input.fixed + (input.yearly[calendar % 12] ?? 0);
      for (const item of input.ending) if (index > item.until) fixed -= item.amount;
      // Yearly extras like the 13th salary grow with raises, like the salary itself.
      let bonus = (input.yearlyIncome?.[calendar % 12] ?? 0) * growth;
      let pay = income;
      if (pause && index >= pause.from && index <= pause.until) {
        pay = Math.max(0, pay - pause.amount * growth);
        bonus = Math.max(0, bonus - (pause.extras[calendar % 12] ?? 0) * growth);
      }
      const surplus = (gap ? 0 : pay + bonus) - (fixed + everyday) * price;

      const bond = monthlyRate((cdi * a.cdiMultiple) / 100);
      const luck = draw();
      const stock = stocks > 0 ? monthlyRate(cdi + EQUITY_PREMIUM) + EQUITY_VOL * luck : 0;
      const gain = Math.max(0, invested) * (bond * (1 - stocks) + stock * stocks);
      invested += gain > 0 ? gain * keep : gain;

      const part = surplus * input.share + (eventAt[index] as number);
      if (part >= 0) {
        const refill = cash < 0 ? Math.min(part, -cash) : 0;
        cash += refill + (part - refill) * (1 - invest);
        invested += (part - refill) * invest;
      } else {
        cash += part;
        if (cash < 0 && invested > 0) {
          const pull = Math.min(invested, -cash);
          invested -= pull;
          cash += pull;
        }
      }
      const moved = Math.min(transferAt[index] as number, Math.max(0, cash));
      cash -= moved;
      invested += moved;
      if (!broke && cash + invested < 0) {
        broke = true;
        ruined += 1;
      }
      price *= 1 + inflation;
      income *= 1 + raise;
      growth *= 1 + raise;
    }
  }

  const toBands = (columns: Float64Array[]): Band[] =>
    columns.map((column, position) => {
      column.sort();
      const at = (q: number) => column[Math.min(paths - 1, Math.floor(q * paths))] as number;
      const index = points[position] as number;
      const month = addMonths(input.startMonth, index);
      return {
        index,
        month,
        p10: at(0.1),
        p25: at(0.25),
        p50: at(0.5),
        p75: at(0.75),
        p90: at(0.9),
      };
    });

  const bands = toBands(nominal);
  const realBands = toBands(real);
  const reach: number[] = [];
  let eta: number | null = null;
  if (target !== undefined) {
    const hits = new Int32Array(months + 1);
    for (const index of reached) if (index >= 0) hits[index] = (hits[index] as number) + 1;
    let sum = 0;
    for (const [index, count] of hits.entries()) {
      sum += count;
      reach.push(sum / paths);
      if (eta === null && sum * 2 >= paths) eta = index;
    }
  }
  return {
    bands,
    real: realBands,
    final: bands.at(-1) as Band,
    finalReal: realBands.at(-1) as Band,
    ruin: ruined / paths,
    reach,
    eta,
  };
}

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

const middle = (values: number[]) => {
  const sorted = values.toSorted((a, b) => a - b);
  return (
    ((sorted[(sorted.length - 1) >> 1] as number) + (sorted[sorted.length >> 1] as number)) / 2
  );
};

const MODELS: ((values: number[]) => number)[] = [
  (values) => middle(values.slice(-3)),
  (values) => mean(values.slice(-6)),
  (values) => values.reduce((level, value) => level + 0.35 * (value - level)),
];

/**
 * The level to plan years ahead with: a weighted average of up to twelve months where each month
 * counts a little less than the one after it (half-life of six months). Short-run estimators chase
 * the last few months; this one follows a real change in habits without overreacting to one month.
 * `error` is how far it missed each next month when tested on your own history.
 */
export function steadyLevel(series: number[]): { level: number; cv: number; error: number | null } {
  const base = learnLevel(series);
  if (series.length < 3) return base;
  const weighted = (values: number[]) => {
    let total = 0;
    let weights = 0;
    for (const [index, value] of values.entries()) {
      const weight = 0.5 ** ((values.length - 1 - index) / 6);
      total += value * weight;
      weights += weight;
    }
    return total / weights;
  };
  const misses: number[] = [];
  for (let cut = 3; cut < series.length; cut += 1) {
    const actual = series[cut] as number;
    if (actual > 0) misses.push(Math.abs(weighted(series.slice(0, cut)) - actual) / actual);
  }
  return { level: weighted(series), cv: base.cv, error: misses.length ? mean(misses) : null };
}

/**
 * Learns a monthly level from history. Each estimator is scored on your own past months and the
 * ones that missed less get more weight. `error` is the typical miss of that blend, tested only on
 * months it had not seen. It needs four months; before that it uses the median and says so.
 */
export function learnLevel(series: number[]): { level: number; cv: number; error: number | null } {
  if (series.length === 0) return { level: 0, cv: 0.2, error: null };
  const average = mean(series);
  const spread = Math.sqrt(mean(series.map((value) => (value - average) ** 2)));
  const cv =
    series.length >= 3 && average > 0 ? Math.min(0.6, Math.max(0.06, spread / average)) : 0.2;
  if (series.length < 4) return { level: middle(series), cv, error: null };

  const misses = MODELS.map(() => [] as number[]);
  const weigh = () => misses.map((list) => (list.length ? 1 / Math.max(0.02, mean(list)) ** 2 : 1));
  const blend = (values: number[]) => {
    const weights = weigh();
    const total = weights.reduce((sum, weight) => sum + weight, 0);
    return MODELS.reduce(
      (sum, model, index) => sum + (model(values) * (weights[index] as number)) / total,
      0,
    );
  };
  const blendMisses: number[] = [];
  for (let cut = 2; cut < series.length; cut += 1) {
    const actual = series[cut] as number;
    if (actual <= 0) continue;
    const seen = series.slice(0, cut);
    blendMisses.push(Math.abs(blend(seen) - actual) / actual);
    for (const [index, model] of MODELS.entries()) {
      misses[index]?.push(Math.abs(model(seen) - actual) / actual);
    }
  }
  return { level: blend(series), cv, error: blendMisses.length ? mean(blendMisses) : null };
}
