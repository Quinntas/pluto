import { CATEGORIES } from "./categories.ts";
import { diffMonths, monthOf } from "./dates.ts";
import { monthlyRate, project, rateFor, type PlanInput, type Projection } from "./forecast.ts";
import { capitalMarket, goalAmount, withdrawalRateOf } from "./invest.ts";
import { brl0, pct } from "./money.ts";
import { monthlyCost, yearlyCost } from "./recurring.ts";
import type { Goal, Snapshot } from "./types.ts";
import { categoryAverage, goalStart, idleCash, planInput, yearlyYield, type View } from "./view.ts";

export interface Move {
  id: string;
  title: string;
  why: string;
  effort: "Fácil" | "Média" | "Difícil";
  /** Cents freed per month. Zero for moves that only change returns. */
  monthly: number;
  apply: (input: PlanInput) => PlanInput;
}

const OVERLAPS: { name: string; match: RegExp }[] = [
  { name: "assistentes de IA", match: /claude|chatgpt|openai|gemini|google ai|copilot|cursor/i },
  {
    name: "streaming de vídeo",
    match: /netflix|disney|hbo|\bmax$|prime|globoplay|crunchyroll|youtube|paramount/i,
  },
  { name: "música", match: /spotify|deezer|apple music|tidal/i },
];

const spendLess = (amount: number) => (input: PlanInput) => ({
  ...input,
  variable: Math.max(0, input.variable - amount),
});

function dropYearly(yearly: number[], amount: number): number[] {
  const copy = [...yearly];
  const slot = copy.findIndex((value) => value >= amount);
  if (slot >= 0) copy[slot] = (copy[slot] as number) - amount;
  return copy;
}

/** Every change worth considering, built from your own numbers. */
export function listMoves(snapshot: Snapshot, view: View): Move[] {
  const moves: Move[] = [];
  const { assumptions } = snapshot.settings;

  const subs = view.recurring
    .map((state) => state.item)
    .filter((item) => item.kind === "subscription" && item.status === "active")
    .filter((item) => !item.essential && !item.endDate);
  for (const item of subs) {
    const monthly = monthlyCost(item);
    const overlap = OVERLAPS.find(
      ({ match }) => match.test(item.name) && subs.filter((sub) => match.test(sub.name)).length > 1,
    );
    const year = brl0(yearlyCost(item));
    moves.push({
      id: `sub:${item.id}`,
      title: `Cancelar ${item.name}`,
      why: overlap
        ? `Você paga mais de um serviço de ${overlap.name}. Este custa ${year} por ano.`
        : `Custa ${year} por ano. Marque como essencial para tirar desta lista.`,
      effort: "Fácil",
      monthly,
      apply: (input) =>
        item.cadence === "yearly"
          ? { ...input, yearly: dropYearly(input.yearly, item.amount) }
          : { ...input, fixed: input.fixed - monthly },
    });
  }

  const past = view.months.slice(1, -1).slice(-6);
  for (const item of CATEGORIES) {
    if (item.essential || ["subscriptions", "work", "fees", "other"].includes(item.id)) continue;
    const average = categoryAverage(view, item.id);
    const lows = past
      .map((month) => month.byCategory.get(item.id) ?? 0)
      .filter((value) => value > 0);
    if (average < 10_000 || lows.length < 2) continue;
    const best = Math.min(...lows);
    const aim = Math.ceil(Math.max(average * 0.65, best) / 1000) * 1000;
    const monthly = Math.round(average - aim);
    if (monthly < 3_000) continue;
    moves.push({
      id: `cat:${item.id}`,
      title: `Manter ${item.name.toLowerCase()} perto de ${brl0(aim)}`,
      why: `Sua média é ${brl0(average)} por mês, e o menor mês recente foi ${brl0(best)}.`,
      effort: monthly / average > 0.28 ? "Difícil" : "Média",
      monthly,
      apply: spendLess(monthly),
    });
  }

  const fees = Math.round(categoryAverage(view, "fees") * 0.7);
  if (fees > 1_000) {
    moves.push({
      id: "fees",
      title: "Parar de pagar tarifas evitáveis",
      why: `Juros, IOF e tarifas somam em média ${brl0(fees / 0.7)} por mês. Quase tudo dá para evitar.`,
      effort: "Fácil",
      monthly: fees,
      apply: spendLess(fees),
    });
  }

  const idle = idleCash(view);
  if (idle > 100_000) {
    moves.push({
      id: "idle",
      title: `Colocar ${brl0(idle)} parados num CDB de liquidez diária`,
      why: `Com o CDI a ${pct(snapshot.market.cdi)}, rende cerca de ${brl0(yearlyYield(snapshot, idle))} por ano já sem IR, e continua disponível.`,
      effort: "Fácil",
      monthly: 0,
      apply: (input) => {
        const shift = Math.min(idle, Math.max(0, input.cash));
        return { ...input, cash: input.cash - shift, invested: input.invested + shift };
      },
    });
  }
  if (assumptions.investShare < 95) {
    moves.push({
      id: "invest",
      title: "Investir a sobra no dia do pagamento",
      why: `Só ${assumptions.investShare}% da sua sobra está indo para investimentos. O resto não rende nada.`,
      effort: "Fácil",
      monthly: 0,
      apply: (input) => ({ ...input, assumptions: { ...input.assumptions, investShare: 100 } }),
    });
  }

  const raise = Math.round((view.plan.income * 0.1) / 1000) * 1000;
  if (raise > 0) {
    moves.push({
      id: "raise",
      title: "Negociar 10% de aumento",
      why: `Vale ${brl0(raise)} por mês. Leve para a próxima conversa de reajuste.`,
      effort: "Difícil",
      monthly: raise,
      apply: (input) => ({ ...input, income: input.income + raise }),
    });
  }
  return moves;
}

export interface RankedMove extends Move {
  /** Months sooner the goal is reached. Null when there is no date to compare with. */
  sooner: number | null;
  /** Change in the chance of making the date, from 0 to 1. */
  lift: number;
}

/** Yearly share of the money a passive income goal lives on, from today's market. */
export const withdrawalRate = (snapshot: Pick<Snapshot, "market" | "today">) =>
  withdrawalRateOf(capitalMarket(snapshot.market, snapshot.today));

/** The amount a goal has to reach. For a passive income goal, in today's money. */
export const goalCapital = (snapshot: Pick<Snapshot, "market" | "today">, goal: Goal) =>
  goalAmount(goal, capitalMarket(snapshot.market, snapshot.today));

export interface GoalPlan {
  goal: Goal;
  /** What the goal has to reach: the target, or for passive income the money that pays it. */
  capital: number;
  start: number;
  months: number;
  projection: Projection;
  chance: number;
  eta: number | null;
  /** Monthly amount that would reach the target at the expected return. */
  needed: number;
  contributing: number;
  status: "done" | "on-track" | "tight" | "off-track";
  moves: RankedMove[];
}

const HORIZON = 480;
const PATHS = 300;

export function planGoal(
  snapshot: Snapshot,
  view: View,
  goal: Goal,
  selected: string[] = goal.moves,
  withMoves = true,
): GoalPlan {
  const months = Math.max(1, diffMonths(view.month, monthOf(goal.targetDate)));
  const start = goalStart(goal, view);
  const networth = goal.kind !== "save";
  const real = goal.kind === "income";
  const capital = goalCapital(snapshot, goal);
  // Idle cash sits outside a savings pot, so that move only applies to net worth goals.
  const usable = listMoves(snapshot, view).filter((move) => networth || move.id !== "idle");
  const chosen = usable.filter((move) => selected.includes(move.id));
  // Look past the deadline too, so a late goal still gets an honest date.
  const horizon = Math.min(HORIZON, Math.max(months + 24, months * 2));
  const input = planInput(snapshot, view, horizon, {
    share: goal.share / 100,
    ...(networth ? {} : { cash: 0, invested: goal.saved, events: [], transfers: [] }),
  });
  const run = (moves: Move[]) =>
    project(
      moves.reduce((current, move) => move.apply(current), input),
      { paths: PATHS, target: capital, real },
    );
  const base = run(chosen);
  const chance = base.reach[months] ?? 0;

  const moves = (withMoves ? usable : [])
    .map((move): RankedMove => {
      const on = chosen.includes(move);
      const other = run(on ? chosen.filter((item) => item !== move) : [...chosen, move]);
      const before = on ? other : base;
      const after = on ? base : other;
      return {
        ...move,
        lift: (after.reach[months] ?? 0) - (before.reach[months] ?? 0),
        sooner: before.eta !== null && after.eta !== null ? before.eta - after.eta : null,
      };
    })
    .filter((move) => move.lift > 0 || (move.sooner ?? 0) > 0 || move.monthly > 0)
    .sort((a, b) => b.lift - a.lift || (b.sooner ?? 0) - (a.sooner ?? 0) || b.monthly - a.monthly);

  const freed = chosen.reduce((total, move) => total + move.monthly, 0);
  const done = start >= capital;
  return {
    goal,
    capital,
    start,
    months,
    projection: base,
    chance: done ? 1 : chance,
    eta: done ? 0 : base.eta,
    needed: neededPerMonth(snapshot, capital, start, months, real),
    contributing: Math.round(((view.plan.surplus + freed) * goal.share) / 100),
    status: done ? "done" : chance >= 0.75 ? "on-track" : chance >= 0.4 ? "tight" : "off-track",
    moves,
  };
}

/**
 * The steady monthly saving that reaches the target at the expected after-tax return. A target in
 * today's money grows only by the return above inflation, and the savings are taken to keep pace.
 */
function neededPerMonth(
  snapshot: Snapshot,
  target: number,
  start: number,
  months: number,
  real = false,
) {
  const { cdiMultiple, taxOnGains } = snapshot.settings.assumptions;
  const { market } = snapshot;
  const firstYear = Number(snapshot.today.slice(0, 4));
  const years = Array.from(
    { length: Math.max(1, Math.ceil(months / 12)) },
    (_, i) => firstYear + i,
  );
  const average = (pick: (year: number) => number) =>
    years.reduce((total, year) => total + pick(year), 0) / years.length;
  const cdi = average((year) => rateFor(market.focus.selic, year, market.selic).median);
  const net = (cdi * cdiMultiple * (1 - taxOnGains / 100)) / 10_000;
  const inflation =
    average((year) => rateFor(market.focus.ipca, year, market.ipca12m).median) / 100;
  const rate = monthlyRate((real ? (1 + net) / (1 + inflation) - 1 : net) * 100);
  const growth = (1 + rate) ** months;
  const missing = target - start * growth;
  if (missing <= 0) return 0;
  return Math.round(rate > 0 ? (missing * rate) / (growth - 1) : missing / months);
}

const EFFORT = { Fácil: 0, Média: 1, Difícil: 2 } as const;

/**
 * The smallest set of moves that brings the goal to a comfortable chance, easiest first. When even
 * all of them fall short, it returns every move that still helps.
 */
export function buildPlan(snapshot: Snapshot, view: View, goal: Goal, comfort = 0.8): string[] {
  const picked: string[] = [];
  let plan = planGoal(snapshot, view, goal, picked);
  while (plan.chance < comfort && picked.length < 8) {
    const next = plan.moves
      .filter((move) => !picked.includes(move.id))
      .filter((move) => move.lift > 0.004 || (move.sooner ?? 0) > 0)
      .sort((a, b) => EFFORT[a.effort] - EFFORT[b.effort] || b.lift - a.lift)[0];
    if (!next) break;
    picked.push(next.id);
    plan = planGoal(snapshot, view, goal, picked);
  }
  return picked;
}

/** Months from now until the goal could comfortably be promised. */
export function comfortableMonths(plan: GoalPlan, comfort = 0.8): number | null {
  const index = plan.projection.reach.findIndex((value) => value >= comfort);
  return index >= 0 ? index : null;
}
