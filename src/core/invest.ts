import { fold } from "./classify.ts";
import { addMonths, diffMonths, formatMonthYear } from "./dates.ts";
import { rateFor } from "./forecast.ts";
import type { AssetClass, Goal, Holding, Market, RiskProfile, Snapshot } from "./types.ts";
import type { View } from "./view.ts";

/**
 * Where to put money for the medium and long run.
 *
 * 1. Expected returns for five asset classes come from today's Banco Central data (the Focus
 *    survey for the CDI, inflation and the dollar), after Brazilian income tax and inflation. Half
 *    of each estimate is pulled toward an "equal Sharpe ratio" prior, so a single optimistic guess
 *    cannot take over the portfolio.
 * 2. How much goes to risky assets follows Merton's rule, extended with human capital (Bodie,
 *    Merton and Samuelson): a stable CLT salary behaves like a bond you already own, which makes
 *    room for more stocks. That is then held under a target-date glide path and the risk profile.
 * 3. The mix inside that share is a resampled mean-variance optimization (Michaud): the expected
 *    returns are shaken many times within their uncertainty and the winning portfolios averaged.
 * 4. Outcomes come from a Monte Carlo with fat tails (multivariate Student-t, 5 degrees of
 *    freedom), in today's money, so a bad year is as bad as real markets make it.
 *
 * Everything here is an estimate for planning, not a promise or an individual recommendation.
 */

export type AssetId = AssetClass;
export const ASSET_IDS: AssetId[] = ["pos", "ipca", "fii", "br", "global"];

export interface Asset {
  id: AssetId;
  name: string;
  how: string;
  /** Expected yearly return before tax, nominal, in percent. */
  nominal: number;
  /** Expected yearly return after tax and inflation, in percent. Used to choose. */
  real: number;
  /** Yearly volatility in percent, over a long holding period. */
  vol: number;
}

export interface CapitalMarket {
  assets: Asset[];
  /** Covariance of yearly real returns, as fractions. */
  cov: number[][];
  /** Average CDI and IPCA expected over the next ten years, in percent. */
  cdi: number;
  inflation: number;
  /** Expected yearly change of the dollar against the real, in percent. */
  dollar: number;
}

/** Long-run correlations of yearly returns in reais, in the order of ASSET_IDS. */
const CORRELATION = [
  [1, 0.05, 0, 0, 0],
  [0.05, 1, 0.45, 0.4, -0.05],
  [0, 0.45, 1, 0.55, 0.05],
  [0, 0.4, 0.55, 1, 0.15],
  [0, -0.05, 0.05, 0.15, 1],
];

/** Share of the return left after income tax over a long holding period. */
const AFTER_TAX: Record<AssetId, number> = {
  // Renda fixa: 15% after two years.
  pos: 0.85,
  ipca: 0.85,
  // FII income is tax-free for individuals; only the smaller price gain pays 20%.
  fii: 0.97,
  // 15% on gains, paid only when selling, which defers it for years.
  br: 0.88,
  global: 0.88,
};

/** Volatility of real returns for someone who holds for years. IPCA+ held to maturity barely moves. */
const VOLATILITY: Record<AssetId, number> = { pos: 2, ipca: 3.5, fii: 14, br: 26, global: 16 };

const NAMES: Record<AssetId, { name: string; how: string }> = {
  pos: {
    name: "Pós-fixado",
    how: "Tesouro Selic ou CDB de liquidez diária pagando 100% do CDI ou mais",
  },
  ipca: {
    name: "IPCA+ e prefixados",
    how: "Tesouro IPCA+ ou prefixado com vencimento perto de quando vai usar, levado até o fim",
  },
  fii: {
    name: "Fundos imobiliários",
    how: "Um ETF de FIIs ou uma carteira de 8 a 12 fundos de tijolo e papel",
  },
  br: { name: "Ações Brasil", how: "Um ETF amplo de ações brasileiras, com taxa baixa" },
  global: {
    name: "Ações globais",
    how: "ETF de ações globais ou do S&P 500 negociado na B3, sem proteção cambial",
  },
};

/** Expected premium of Brazilian stocks over the CDI, before tax. Conservative next to history. */
const BRAZIL_PREMIUM = 3;
/** Long-run return of global stocks in dollars, nominal. */
const GLOBAL_USD = 6.5;
/** Long-run US policy rate, for how much of the rate gap the real tends to give back. */
const US_RATE = 3.5;
const US_INFLATION = 2.3;
/** Sharpe ratio of the prior every class is pulled toward. */
const PRIOR_SHARPE = 0.2;

const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;

export function capitalMarket(market: Market, today: string): CapitalMarket {
  const start = Number(today.slice(0, 4));
  const years = Array.from({ length: 10 }, (_, index) => start + index);
  const cdi =
    mean(years.map((year) => rateFor(market.focus.selic, year, market.selic).median)) - 0.1;
  const inflation = mean(
    years.map((year) => rateFor(market.focus.ipca, year, market.ipca12m).median),
  );
  // The real tends to lose value somewhere between the inflation gap (purchasing power parity) and
  // the interest gap (uncovered interest parity), and the survey has its own view for the next years.
  const lastUsd = market.focus.usd.at(-1);
  const surveyed =
    lastUsd && market.usd > 0 && lastUsd.year > start
      ? ((lastUsd.median / market.usd) ** (1 / (lastUsd.year - start + 1)) - 1) * 100
      : null;
  const parity = ((1 + inflation / 100) / (1 + US_INFLATION / 100) - 1) * 100;
  const interest = ((1 + cdi / 100) / (1 + US_RATE / 100) - 1) * 100;
  const dollar = mean([parity, (parity + interest) / 2, surveyed ?? parity]);

  const realRate = ((1 + cdi / 100) / (1 + inflation / 100) - 1) * 100;
  const grow = (a: number, b: number) => ((1 + a / 100) * (1 + b / 100) - 1) * 100;
  const nominal: Record<AssetId, number> = {
    pos: cdi,
    ipca: grow(inflation, Math.max(4, realRate + 0.5)),
    fii: grow(inflation, 5.5),
    br: cdi + BRAZIL_PREMIUM,
    global: grow(GLOBAL_USD, dollar),
  };
  const toReal = (id: AssetId) =>
    ((1 + (nominal[id] * AFTER_TAX[id]) / 100) / (1 + inflation / 100) - 1) * 100;
  const safe = toReal("pos");
  const assets = ASSET_IDS.map((id): Asset => {
    const vol = VOLATILITY[id];
    const estimate = toReal(id);
    const prior = safe + PRIOR_SHARPE * vol;
    return {
      id,
      ...NAMES[id],
      nominal: nominal[id],
      real: id === "pos" ? estimate : (estimate + prior) / 2,
      vol,
    };
  });
  const cov = CORRELATION.map((row, i) =>
    row.map((value, j) => (value * VOLATILITY[ASSET_IDS[i]!] * VOLATILITY[ASSET_IDS[j]!]) / 10_000),
  );
  return { assets, cov, cdi, inflation, dollar };
}

/** Lower-triangular L with L·Lᵀ = matrix. Throws if the matrix is not positive definite. */
export function cholesky(matrix: number[][]): number[][] {
  const n = matrix.length;
  const out = Array.from({ length: n }, () => Array.from({ length: n }, () => 0));
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j <= i; j += 1) {
      let sum = matrix[i]![j]!;
      for (let k = 0; k < j; k += 1) sum -= out[i]![k]! * out[j]![k]!;
      if (i === j) {
        if (sum <= 0) throw new Error("Matrix is not positive definite");
        out[i]![j] = Math.sqrt(sum);
      } else out[i]![j] = sum / out[j]![j]!;
    }
  }
  return out;
}

/** Small, fast and seeded, so the same data always gives the same advice. */
function generator(seed: number) {
  let state = seed >>> 0;
  const uniform = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  let spare: number | null = null;
  const normal = () => {
    if (spare !== null) {
      const value = spare;
      spare = null;
      return value;
    }
    const radius = Math.sqrt(-2 * Math.log(1 - uniform()));
    const angle = 2 * Math.PI * uniform();
    spare = radius * Math.sin(angle);
    return radius * Math.cos(angle);
  };
  return { uniform, normal };
}

const STEP = 5;
const UNITS = 100 / STEP;

/** Every portfolio on a 5% grid with the given risky share, within diversification limits. */
function grid(riskyShare: number): number[][] {
  const risky = Math.round(riskyShare * UNITS);
  const safe = UNITS - risky;
  const out: number[][] = [];
  for (let ipca = 0; ipca <= safe; ipca += 1) {
    for (let fii = 0; fii <= risky; fii += 1) {
      for (let br = 0; br <= risky - fii; br += 1) {
        const global = risky - fii - br;
        // No single risky class above 60% of the risky part, and FIIs at most 35% of it.
        if (risky >= 4 && (fii > risky * 0.35 || br > risky * 0.6 || global > risky * 0.6))
          continue;
        out.push([safe - ipca, ipca, fii, br, global].map((units) => units / UNITS));
      }
    }
  }
  return out;
}

const variance = (weights: number[], cov: number[][]) => {
  let sum = 0;
  for (let i = 0; i < weights.length; i += 1)
    for (let j = 0; j < weights.length; j += 1) sum += weights[i]! * weights[j]! * cov[i]![j]!;
  return sum;
};

/**
 * Resampled mean-variance: draw plausible expected returns around the estimates, pick the
 * portfolio with the best certainty equivalent for each draw, and average the winners.
 */
export function optimize(
  cm: CapitalMarket,
  riskyShare: number,
  gamma: number,
  draws = 96,
  seed = 7,
): number[] {
  const options = grid(riskyShare);
  const risk = options.map((weights) => (gamma / 2) * variance(weights, cm.cov));
  const random = generator(seed);
  const total = Array.from({ length: ASSET_IDS.length }, () => 0);
  for (let draw = 0; draw < draws; draw += 1) {
    // Expected returns are known to about a quarter of each class's volatility.
    const mu = cm.assets.map((asset) => (asset.real + random.normal() * asset.vol * 0.25) / 100);
    let best = 0;
    let bestScore = -Infinity;
    for (const [index, weights] of options.entries()) {
      let score = -risk[index]!;
      for (let i = 0; i < weights.length; i += 1) score += weights[i]! * mu[i]!;
      if (score > bestScore) {
        bestScore = score;
        best = index;
      }
    }
    for (const [i, weight] of options[best]!.entries()) total[i]! += weight / draws;
  }
  return roundWeights(total);
}

/** Whole percents that still add up to 100 (largest remainder). */
function roundWeights(weights: number[]): number[] {
  const raw = weights.map((weight) => weight * 100);
  const floors = raw.map(Math.floor);
  let left = 100 - floors.reduce((sum, value) => sum + value, 0);
  const order = raw.map((value, index) => [value - Math.floor(value), index] as const);
  order.sort((a, b) => b[0] - a[0]);
  for (const [, index] of order) {
    if (left <= 0) break;
    floors[index]! += 1;
    left -= 1;
  }
  return floors.map((value) => value / 100);
}

export const portfolioReturn = (cm: CapitalMarket, weights: number[]) =>
  weights.reduce((sum, weight, index) => sum + weight * cm.assets[index]!.real, 0);
export const portfolioVol = (cm: CapitalMarket, weights: number[]) =>
  Math.sqrt(variance(weights, cm.cov)) * 100;

export interface Scenario {
  id: "now" | "pos" | "plan";
  label: string;
  /** Final value in today's money after the horizon. */
  p10: number;
  p50: number;
  p90: number;
  /** One point per year, starting today. */
  years: { year: number; p10: number; p50: number; p90: number }[];
  /** Chance of reaching the net worth goal by its date, when there is a goal. */
  reach: number | null;
  /** Median month (from now) the goal is reached, null if most paths miss it within the horizon. */
  eta: number | null;
}

/** Money with its own mix. Idle money sits in a checking account and loses to inflation. */
export interface Sleeve {
  amount: number;
  weights: number[];
  idle?: boolean;
}

export interface Mix {
  sleeves: Sleeve[];
  /** The sleeve that receives the monthly savings. */
  into: number;
}

interface SimulationInput {
  cm: CapitalMarket;
  monthly: number;
  months: number;
  mixes: Mix[];
  target: { amount: number; month: number } | null;
  paths?: number;
}

const NU = 5;

/**
 * Monthly paths in today's money. Every mix sees the same market, so the difference between two
 * of them is the decision and not luck. Returns get fat tails from a shared Student-t shock.
 */
export function simulate(input: SimulationInput) {
  const { cm, months, mixes } = input;
  const paths = input.paths ?? 800;
  const lower = cholesky(cm.cov);
  const random = generator(42);
  const n = ASSET_IDS.length;
  const drift = cm.assets.map((asset) => Math.log(1 + asset.real / 100) / 12);
  const halfVar = cm.cov.map((row, i) => row[i]! / 24);
  const idleGrowth = 1 / (1 + cm.inflation / 100) ** (1 / 12);
  const inflationAt = (month: number) => (1 + cm.inflation / 100) ** (month / 12);
  const years = Math.floor(months / 12);
  const finals = mixes.map(() => new Float64Array(paths));
  const firsts = mixes.map(() => new Float64Array(paths));
  const yearly = mixes.map(() => Array.from({ length: years + 1 }, () => new Float64Array(paths)));
  const tScale = Math.sqrt((NU - 2) / NU);
  const z = Array.from({ length: n }, () => 0);
  const growth = Array.from({ length: n }, () => 0);
  const total = (values: number[]) => values.reduce((sum, value) => sum + value, 0);

  for (let path = 0; path < paths; path += 1) {
    const values = mixes.map((mix) => mix.sleeves.map((sleeve) => sleeve.amount));
    const first = mixes.map(() => Infinity);
    for (const [index, sleeves] of values.entries()) yearly[index]![0]![path] = total(sleeves);
    for (let month = 1; month <= months; month += 1) {
      let chi = 0;
      for (let k = 0; k < NU; k += 1) chi += random.normal() ** 2;
      const shock = Math.sqrt(NU / chi) * tScale;
      for (let i = 0; i < n; i += 1) z[i] = random.normal();
      for (let i = 0; i < n; i += 1) {
        let x = 0;
        for (let k = 0; k <= i; k += 1) x += lower[i]![k]! * z[k]!;
        growth[i] = Math.exp(drift[i]! - halfVar[i]! + (x / Math.sqrt(12)) * shock);
      }
      for (const [index, mix] of mixes.entries()) {
        const sleeves = values[index]!;
        for (const [at, sleeve] of mix.sleeves.entries()) {
          let factor = 0;
          if (sleeve.idle) factor = idleGrowth;
          else for (let i = 0; i < n; i += 1) factor += sleeve.weights[i]! * growth[i]!;
          sleeves[at] = sleeves[at]! * factor + (at === mix.into ? input.monthly : 0);
        }
        const sum = total(sleeves);
        if (
          input.target &&
          first[index] === Infinity &&
          sum * inflationAt(month) >= input.target.amount
        )
          first[index] = month;
        if (month % 12 === 0) yearly[index]![month / 12]![path] = sum;
      }
    }
    for (const [index, sleeves] of values.entries()) {
      finals[index]![path] = total(sleeves);
      firsts[index]![path] = first[index]!;
    }
  }
  const quantile = (column: Float64Array, q: number) => {
    const sorted = column.toSorted();
    return sorted[Math.min(paths - 1, Math.floor(q * paths))]!;
  };
  return mixes.map((_, index) => {
    const median = quantile(firsts[index]!, 0.5);
    const target = input.target;
    return {
      p10: quantile(finals[index]!, 0.1),
      p50: quantile(finals[index]!, 0.5),
      p90: quantile(finals[index]!, 0.9),
      years: yearly[index]!.map((column, year) => ({
        year,
        p10: quantile(column, 0.1),
        p50: quantile(column, 0.5),
        p90: quantile(column, 0.9),
      })),
      reach: target
        ? firsts[index]!.reduce((count, month) => count + (month <= target.month ? 1 : 0), 0) /
          paths
        : null,
      eta: target && Number.isFinite(median) ? median : null,
      finals: finals[index]!,
    };
  });
}

/** Average loss in the worst 5% of years (expected shortfall), in percent, with fat tails. */
export function shortfall(cm: CapitalMarket, weights: number[], draws = 20_000): number {
  const lower = cholesky(cm.cov);
  const random = generator(99);
  const tScale = Math.sqrt((NU - 2) / NU);
  const results = new Float64Array(draws);
  for (let draw = 0; draw < draws; draw += 1) {
    let chi = 0;
    for (let k = 0; k < NU; k += 1) chi += random.normal() ** 2;
    const shock = Math.sqrt(NU / chi) * tScale;
    const z = weights.map(() => random.normal());
    let total = 0;
    for (let i = 0; i < weights.length; i += 1) {
      let x = 0;
      for (let k = 0; k <= i; k += 1) x += lower[i]![k]! * z[k]!;
      const mu = Math.log(1 + cm.assets[i]!.real / 100);
      total += weights[i]! * Math.exp(mu - cm.cov[i]![i]! / 2 + x * shock);
    }
    results[draw] = (total - 1) * 100;
  }
  results.sort();
  const tail = Math.max(1, Math.floor(draws * 0.05));
  let sum = 0;
  for (let index = 0; index < tail; index += 1) sum += results[index]!;
  return sum / tail;
}

/** Which class a holding belongs to, from its type, rate and name. */
export function assetOf(holding: Pick<Holding, "name" | "type" | "rateType">): AssetId {
  const name = fold(holding.name);
  const type = holding.type.toUpperCase();
  const rate = (holding.rateType ?? "").toUpperCase();
  if (/ivvb|wrld|nasd|spxi|acwi|bdr|exterior|global|s&p|sp500|nasdaq/.test(name)) return "global";
  if (/\bfii\b|imobiliari|xfix|ifix/.test(name)) return "fii";
  if (type === "EQUITY" || type === "ETF") return "br";
  if (rate === "IPCA" || rate === "PRE" || /ipca|ntn-?b|prefixad/.test(name)) return "ipca";
  return "pos";
}

export interface Risk {
  profile: RiskProfile;
  gamma: number;
  /** Risky share chosen for the long-term money. */
  share: number;
  /** Merton's share with human capital counted as a bond. */
  theory: number;
  /** Target-date glide path for the years left to retirement. */
  glide: number;
  /** The profile's ceiling. */
  cap: number;
  /** What decided the share. */
  limit: "profile" | "horizon" | "theory";
  humanCapital: number;
  yearsToRetire: number;
  ageKnown: boolean;
}

export const PROFILES: Record<RiskProfile, { gamma: number; cap: number; label: string }> = {
  conservador: { gamma: 8, cap: 0.25, label: "Conservador" },
  moderado: { gamma: 4, cap: 0.55, label: "Moderado" },
  arrojado: { gamma: 2.5, cap: 0.85, label: "Arrojado" },
};

export interface Move {
  id: string;
  title: string;
  body: string;
  /** Cents a year this is worth, when it can be estimated. */
  worth: number | null;
}

export interface InvestPlan {
  cm: CapitalMarket;
  risk: Risk;
  /** Long-term mix, fractions in the order of ASSET_IDS. */
  weights: number[];
  /** Money to plan with: accounts, cards and investments, without FGTS. */
  investable: number;
  /** Kept in the checking account for this month's bills. */
  buffer: number;
  /** Essential monthly cost: bills plus three quarters of day-to-day spending. */
  essential: number;
  reserveMonths: number;
  reserveTarget: number;
  longTerm: number;
  /** Amount per class now and in the plan, idle cash included. */
  rows: { id: AssetId | "idle"; now: number; target: number }[];
  /** Amount to invest each month, and where each real of it goes. */
  monthly: number;
  /** True when you set the monthly amount; otherwise it is a normal month's surplus. */
  monthlyChosen: boolean;
  /** Last month (YYYY-MM) without a salary, when there is a pause ahead or going on. */
  pausedUntil: string | null;
  monthlySplit: { id: AssetId; amount: number }[];
  /** Months of saving until the reserve is full, when it is not. */
  reserveMonthsLeft: number | null;
  expected: { real: number; nominal: number; vol: number; shortfall: number };
  /** Chance the plan ends ahead of keeping everything in the pós-fixado after the horizon. */
  beatsSafe: number;
  horizonYears: number;
  scenarios: Scenario[];
  goal: Goal | null;
  frontier: { share: number; real: number; vol: number; weights: number[] }[];
  moves: Move[];
  pgbl: { base: number; limit: number; saving: number } | null;
  fgts: number;
}

const cache = new WeakMap<View, Map<string, InvestPlan>>();

/** The full plan for a view. Cached, since the optimization and simulation take a moment. */
export function investPlan(
  view: View,
  snapshot: Pick<Snapshot, "settings" | "market" | "goals">,
): InvestPlan {
  const { settings, market } = snapshot;
  const key = `${JSON.stringify(settings.investor)}|${settings.assumptions.reserveMonths}|${settings.aportes?.monthly}|${market.asOf}|${JSON.stringify(snapshot.goals)}`;
  let byKey = cache.get(view);
  if (!byKey) cache.set(view, (byKey = new Map()));
  const hit = byKey.get(key);
  if (hit) return hit;
  const plan = buildPlan(view, snapshot);
  byKey.set(key, plan);
  return plan;
}

function buildPlan(view: View, snapshot: Pick<Snapshot, "settings" | "market" | "goals">) {
  const { settings, market } = snapshot;
  const cm = capitalMarket(market, view.today);
  const { plan } = view;
  const investor = settings.investor;
  const profile = PROFILES[investor.profile];

  // How much there is and how much must stay liquid.
  const spend = plan.fixed + plan.yearlyReserve + plan.variable;
  const essential = Math.round(plan.fixed + plan.yearlyReserve + plan.variable * 0.75);
  const reserveMonths = settings.assumptions.reserveMonths;
  const reserveTarget = essential * reserveMonths;
  const now = new Map<AssetId | "idle", number>();
  const put = (id: AssetId | "idle", amount: number) => now.set(id, (now.get(id) ?? 0) + amount);
  for (const account of view.accounts) {
    if (account.type === "savings") put("pos", account.balance);
    else put("idle", account.balance);
  }
  for (const holding of view.holdings) put(assetOf(holding), holding.balance);
  const investable = [...now.values()].reduce((sum, value) => sum + value, 0);
  const buffer = Math.max(0, Math.min(now.get("idle") ?? 0, Math.round(spend / 2)));
  const reserve = Math.max(0, Math.min(reserveTarget, investable - buffer));
  const longTerm = Math.max(0, investable - buffer - reserve);

  // How much risk.
  const birth = investor.birthYear;
  const age = birth ? Number(view.today.slice(0, 4)) - birth : null;
  const yearsToRetire = Math.max(1, age === null ? 25 : investor.retireAge - age);
  const glide = Math.min(0.9, Math.max(0.3, 0.3 + 0.024 * yearsToRetire));
  const realRate = Math.max(0.01, cm.assets[1]!.real / 100 + 0.01);
  const yearlyIncome = plan.income * 12 + plan.extras.reduce((sum, value) => sum + value, 0);
  // Present value of the salary until retirement, growing 1% a year above inflation.
  const humanCapital =
    plan.income > 0
      ? yearlyIncome *
        ((1 - ((1 + 0.01) / (1 + realRate)) ** yearsToRetire) / (realRate - 0.01 || 1e-9))
      : 0;
  const representative = optimize(cm, 1, profile.gamma, 32);
  const premium = (portfolioReturn(cm, representative) - cm.assets[0]!.real) / 100;
  const sigma = portfolioVol(cm, representative) / 100;
  const merton = Math.max(0, premium / (profile.gamma * sigma * sigma));
  const financial = Math.max(longTerm + reserve, plan.surplus * 12, 1);
  const theory = Math.min(1, merton * (1 + humanCapital / financial));
  const share = Math.min(theory, glide, profile.cap);
  const limit = share === profile.cap ? "profile" : share === glide ? "horizon" : "theory";
  const rounded = Math.round(share * UNITS) / UNITS;
  const weights = optimize(cm, rounded, profile.gamma);

  // Where the money is and where it should be.
  const target = new Map<AssetId | "idle", number>();
  target.set("idle", buffer);
  for (const [index, id] of ASSET_IDS.entries()) {
    target.set(id, Math.round(longTerm * weights[index]!) + (id === "pos" ? reserve : 0));
  }
  const rows = (["idle", ...ASSET_IDS] as const).map((id) => ({
    id,
    now: now.get(id) ?? 0,
    target: target.get(id) ?? 0,
  }));

  // Monthly saving: fill the reserve first, then send each real where the plan is furthest behind.
  // What you decided to invest each month wins over what a normal month leaves.
  const chosen = settings.aportes?.monthly ?? null;
  // Without a salary there is nothing new to invest.
  const paused = plan.pause !== null && plan.pause.from <= view.month;
  const monthly = paused ? 0 : Math.max(0, Math.round(chosen ?? plan.surplus));
  const reserveNow = Math.min(
    reserveTarget,
    (now.get("pos") ?? 0) + Math.max(0, (now.get("idle") ?? 0) - buffer),
  );
  const reserveGap = Math.max(0, reserveTarget - reserveNow);
  const reserveMonthsLeft = reserveGap > 0 && monthly > 0 ? Math.ceil(reserveGap / monthly) : null;
  const settled = Math.max(0, (now.get("idle") ?? 0) - buffer) < 100_000;
  const monthlySplit = splitMonthly(monthly, weights, settled ? rows : null, reserveGap);

  // Outcomes.
  const horizonYears = Math.min(15, Math.max(5, yearsToRetire));
  const months = horizonYears * 12;
  // The nearest net worth or passive income goal, to show its chance and likely date under each
  // choice. The simulation runs in today's money, which is how an income goal is measured too.
  const goal =
    snapshot.goals
      .filter((item) => item.kind !== "save" && item.targetDate.slice(0, 7) > view.month)
      .toSorted((a, b) => (a.targetDate < b.targetDate ? -1 : 1))[0] ?? null;
  const contribution = Math.max(0, Math.round(plan.surplusWithExtras));
  const only = (asset: AssetId) => ASSET_IDS.map((id) => (id === asset ? 1 : 0));
  const nowMix: Mix = {
    sleeves: [
      { amount: Math.max(0, now.get("idle") ?? 0), weights: only("pos"), idle: true },
      ...ASSET_IDS.map((id) => ({ amount: Math.max(0, now.get(id) ?? 0), weights: only(id) })),
    ],
    // Without a plan, savings pile up where most of the money already is.
    into: (now.get("idle") ?? 0) >= investable / 2 ? 0 : 1 + ASSET_IDS.indexOf("pos"),
  };
  const safeMix: Mix = {
    sleeves: [{ amount: Math.max(0, investable), weights: only("pos") }],
    into: 0,
  };
  const planMix: Mix = {
    sleeves: [
      { amount: buffer, weights: only("pos"), idle: true },
      { amount: reserve, weights: only("pos") },
      { amount: longTerm, weights },
    ],
    into: 2,
  };
  const outcome = simulate({
    cm,
    monthly: contribution,
    months,
    mixes: [nowMix, safeMix, planMix],
    target: goal
      ? {
          amount: goalAmount(goal, cm) - Math.max(0, view.netWorth - investable),
          month: Math.max(1, diffMonths(view.month, goal.targetDate.slice(0, 7))),
        }
      : null,
  });
  const [nowResult, safeResult, planResult] = outcome as [
    (typeof outcome)[number],
    (typeof outcome)[number],
    (typeof outcome)[number],
  ];
  let ahead = 0;
  for (let index = 0; index < planResult.finals.length; index += 1) {
    if (planResult.finals[index]! > safeResult.finals[index]!) ahead += 1;
  }
  const scenario = (id: Scenario["id"], label: string, result: typeof planResult): Scenario => ({
    id,
    label,
    p10: result.p10,
    p50: result.p50,
    p90: result.p90,
    years: result.years,
    reach: result.reach,
    eta: result.eta,
  });

  const frontier = [0, 0.15, 0.3, 0.45, 0.6, 0.75, 0.9].map((point) => {
    const mix = optimize(cm, point, profile.gamma, 32);
    return {
      share: point,
      real: portfolioReturn(cm, mix),
      vol: portfolioVol(cm, mix),
      weights: mix,
    };
  });

  // A pause lowers the year's taxable income, and a PGBL locks up money you may need.
  const pgbl = plan.pause ? null : pgblFor(view);
  const fgts = view.pay?.fgtsTotal ?? 0;
  const result: InvestPlan = {
    cm,
    risk: {
      profile: investor.profile,
      gamma: profile.gamma,
      share: rounded,
      theory,
      glide,
      cap: profile.cap,
      limit,
      humanCapital,
      yearsToRetire,
      ageKnown: age !== null,
    },
    weights,
    investable,
    buffer,
    essential,
    reserveMonths,
    reserveTarget,
    longTerm,
    rows,
    monthly,
    monthlyChosen: chosen !== null,
    pausedUntil: plan.pause?.until ?? null,
    monthlySplit,
    reserveMonthsLeft,
    expected: {
      real: portfolioReturn(cm, weights),
      nominal: ((1 + portfolioReturn(cm, weights) / 100) * (1 + cm.inflation / 100) - 1) * 100,
      vol: portfolioVol(cm, weights),
      shortfall: shortfall(cm, weights),
    },
    beatsSafe: ahead / planResult.finals.length,
    horizonYears,
    scenarios: [
      scenario("now", "Como está hoje", nowResult),
      scenario("pos", "Tudo no pós-fixado", safeResult),
      scenario("plan", "Carteira sugerida", planResult),
    ],
    goal,
    frontier,
    moves: [],
    pgbl,
    fgts,
  };
  result.moves = movesFor(result);
  return result;
}

/**
 * What can be taken from investments each year without eating the principal: what IPCA+ is expected
 * to pay above inflation after tax, kept between 3.5% and 6%.
 */
export function withdrawalRateOf(cm: CapitalMarket): number {
  const real = cm.assets.find((asset) => asset.id === "ipca")?.real ?? 4.5;
  return Math.min(6, Math.max(3.5, real)) / 100;
}

/** The money a goal has to reach. A passive income goal asks for what pays it, in today's money. */
export function goalAmount(goal: Goal, cm: CapitalMarket): number {
  if (goal.kind !== "income") return goal.target;
  return Math.round((goal.target * 12) / withdrawalRateOf(cm) / 100_000) * 100_000;
}

/** New money goes where the plan is furthest behind, so rebalancing rarely needs a sale. */
function splitMonthly(
  monthly: number,
  weights: number[],
  rows: { id: AssetId | "idle"; now: number; target: number }[] | null,
  reserveGap: number,
): { id: AssetId; amount: number }[] {
  if (monthly <= 0) return [];
  if (reserveGap > 0) return [{ id: "pos", amount: monthly }];
  if (!rows) return toAmounts(monthly, weights);
  const gaps = ASSET_IDS.map((id) => {
    const row = rows.find((item) => item.id === id);
    return Math.max(0, (row?.target ?? 0) - (row?.now ?? 0));
  });
  const behind = gaps.reduce((sum, value) => sum + value, 0);
  return toAmounts(monthly, behind > 0 ? gaps.map((gap) => gap / behind) : weights);
}

const toAmounts = (monthly: number, shares: number[]) =>
  ASSET_IDS.map((id, index) => ({ id, amount: Math.round(monthly * shares[index]!) })).filter(
    (item) => item.amount > 0,
  );

/** Up to 12% of taxable income in a PGBL comes off the income tax base (declaração completa). */
function pgblFor(view: View): InvestPlan["pgbl"] {
  const yearAgo = addMonths(view.month, -12);
  const slips = view.payslips.filter(
    (slip) =>
      slip.month >= yearAgo &&
      slip.month < view.month &&
      (slip.kind === "salary" || slip.kind === "vacation"),
  );
  if (slips.length < 3) return null;
  const months = new Set(slips.map((slip) => slip.month)).size;
  const base = (slips.reduce((sum, slip) => sum + slip.gross, 0) / months) * 12;
  // Only worth it when the income reaches the 27.5% bracket.
  if (base / 12 < 500_000) return null;
  const limit = Math.round(base * 0.12);
  return { base: Math.round(base), limit, saving: Math.round(limit * 0.275) };
}

const brl = (cents: number) =>
  `R$ ${Math.round(cents / 100).toLocaleString("pt-BR", { maximumFractionDigits: 0 })}`;

/** "Ações Brasil" becomes "ações Brasil"; "IPCA+" stays as it is. */
const lower = (name: string) =>
  /^[A-Z]{2}/.test(name) ? name : name.charAt(0).toLowerCase() + name.slice(1);

function movesFor(plan: InvestPlan): Move[] {
  const moves: Move[] = [];
  const idle = plan.rows.find((row) => row.id === "idle")?.now ?? 0;
  const extra = Math.max(0, idle - plan.buffer);
  const pos = plan.cm.assets[0]!;
  if (plan.pausedUntil) {
    moves.push({
      id: "pause",
      title: "Sem salário: deixe tudo com liquidez diária",
      body: `Até ${formatMonthYear(plan.pausedUntil)}, guarde o dinheiro no pós-fixado com resgate diário e garantia do FGC. Ações, fundos imobiliários e títulos longos podem estar em baixa justo quando você precisar sacar.`,
      worth: null,
    });
  }
  if (extra > 100_000) {
    moves.push({
      id: "idle",
      title: `Tirar ${brl(extra)} da conta corrente`,
      body: `Conta corrente não rende. Deixe ${brl(plan.buffer)} para as contas do mês e aplique o resto como abaixo. Só isso rende cerca de ${brl((extra * pos.nominal * 0.85) / 100)} por ano.`,
      worth: Math.round((extra * pos.nominal * 0.85) / 100),
    });
  }
  const posNow = plan.rows.find((row) => row.id === "pos")?.now ?? 0;
  if (posNow + extra < plan.reserveTarget) {
    moves.push({
      id: "reserve",
      title: `Completar a reserva: ${brl(plan.reserveTarget)}`,
      body: `${plan.reserveMonths} meses do custo essencial (${brl(plan.essential)} por mês) em ${lower(pos.how)}. Ela vem antes de qualquer outro investimento.${plan.reserveMonthsLeft ? ` No ritmo atual, fica pronta em ${plan.reserveMonthsLeft} ${plan.reserveMonthsLeft === 1 ? "mês" : "meses"}.` : ""}`,
      worth: null,
    });
  } else {
    moves.push({
      id: "reserve",
      title: `Reserva de ${brl(plan.reserveTarget)} no pós-fixado`,
      body: `${plan.reserveMonths} meses do custo essencial, com liquidez diária e dentro da garantia do FGC (até R$ 250 mil por CPF e instituição).${plan.fgts > 0 ? ` Numa demissão sem justa causa, o FGTS (${brl(plan.fgts)} mais a multa de 40%) soma mais uma camada.` : ""}`,
      worth: null,
    });
  }
  if (plan.longTerm > 0) {
    const parts = ASSET_IDS.flatMap((id, index) =>
      plan.weights[index]! > 0
        ? [`${Math.round(plan.weights[index]! * 100)}% ${lower(plan.cm.assets[index]!.name)}`]
        : [],
    );
    moves.push({
      id: "long",
      title: `${plan.pausedUntil ? "Quando o salário voltar: investir" : "Investir"} ${brl(plan.longTerm)} para o longo prazo`,
      body: `${parts.join(", ")}. Aplique de uma vez ou em 3 a 6 parcelas mensais se a oscilação incomodar; no longo prazo, aplicar logo costuma render mais.`,
      worth: null,
    });
  }
  if (plan.pgbl) {
    moves.push({
      id: "pgbl",
      title: `PGBL de até ${brl(plan.pgbl.limit)} por ano`,
      body: `Você contribui para o INSS e está na faixa de 27,5%, então até 12% da renda tributável (${brl(plan.pgbl.base)} por ano) num PGBL sai da base do IR: até ${brl(plan.pgbl.saving)} de imposto a menos na declaração completa. Escolha a tabela regressiva (10% após 10 anos) e um fundo com taxa de administração abaixo de 1%.`,
      worth: plan.pgbl.saving,
    });
  }
  moves.push({
    id: "exempt",
    title: "Compare isentos pelo valor líquido",
    body: `LCI e LCA não pagam IR: uma LCI de 90% do CDI equivale a um CDB de ${Math.round(90 / 0.85)}% por mais de 2 anos (ou ${Math.round(90 / 0.8)}% entre 1 e 2 anos). Para renda fixa tributada, prefira prazos acima de 2 anos, quando o IR cai para 15%.`,
    worth: null,
  });
  if (plan.fgts > 0) {
    moves.push({
      id: "fgts",
      title: `FGTS de ${brl(plan.fgts)} já é renda fixa`,
      body: "Desde 2024 ele rende pelo menos a inflação. Fica preso, mas pode entrar na compra de um imóvel ou amortizar um financiamento. Por isso não conta como reserva de emergência.",
      worth: null,
    });
  }
  moves.push({
    id: "rebalance",
    title: "Rebalanceie só quando sair da faixa",
    body: "Use os aportes para trazer cada classe de volta ao alvo. Venda só se uma classe se afastar mais de 5 pontos percentuais ou 25% do próprio alvo, para não pagar IR à toa.",
    worth: null,
  });
  return moves;
}
