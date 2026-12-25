import { fold, matchesText } from "./classify.ts";
import { addMonths, dayOf, daysInMonth, diffMonths, monthOf } from "./dates.ts";
import { steadyLevel, type PlanInput } from "./forecast.ts";
import {
  costInMonth,
  detectRecurring,
  monthlyCost,
  trackRecurring,
  type Candidate,
  type RecurringState,
} from "./recurring.ts";
import { summarizePayslips, type PayslipSummary } from "./payslips.ts";
import { plannedStates, type PlannedState } from "./planned.ts";
import {
  ALL,
  type Account,
  type CategoryId,
  type Goal,
  type Holding,
  type Payslip,
  type SalaryPause,
  type Scope,
  type Snapshot,
  type Transaction,
} from "./types.ts";

export interface MonthTotals {
  month: string;
  income: number;
  spent: number;
  invested: number;
  byCategory: Map<CategoryId, number>;
  /** Part of income that is salary. The rest is in otherIncome, by who sent it. */
  salary: number;
  otherIncome: Map<string, number>;
}

export interface Pace {
  day: number;
  days: number;
  /** Running day-to-day spending this month, one entry per elapsed day. */
  actual: number[];
  /** Average running total of up to three previous full months. */
  usual: number[] | null;
  spent: number;
  projected: number;
  /** Bills and subscriptions that belong to this month, paid or not. */
  committed: number;
  committedLeft: number;
  free: number;
  perDay: number;
}

export interface IncomeSource {
  id: "salary" | "recurring" | "other";
  amount: number;
  /** Where the number comes from, for the explanation on screen. */
  basis: "payslips" | "recurring" | "history";
}

/** One past month of day-to-day spending, and how the forecast used it. */
export interface SpendMonth {
  month: string;
  value: number;
  /** The value after trimming an outlier. Equal to value when nothing was trimmed. */
  used: number;
  ignored: boolean;
  capped: boolean;
}

export interface Plan {
  /** Typical monthly income: salary plus other income. Yearly extras are separate. */
  income: number;
  /** What this month should bring in: the typical income, less a salary that is paused. */
  incomeNow: number;
  /** A stretch without salary that is not over yet, and what stops coming in meanwhile. */
  pause: (SalaryPause & { amount: number; extras: number[] }) | null;
  sources: IncomeSource[];
  /** Net extras like the 13th salary and vacation pay, per calendar month. Index 0 is January. */
  extras: number[];
  /** Monthly bills and subscriptions, yearly plans excluded. */
  fixed: number;
  /** One twelfth of every yearly plan. */
  yearlyReserve: number;
  variable: number;
  variableCv: number;
  variableError: number | null;
  variableKnown: boolean;
  /** Months that taught the day-to-day level, oldest first. */
  variableMonths: SpendMonth[];
  /** Atypical months that repeat every year, and how much more than normal they cost. */
  yearlySpend: { month: string; extra: number }[];
  /** Income left out because that person has no connected accounts yet. */
  untracked: { owner: string; amount: number }[];
  surplus: number;
  /** Average monthly surplus over a year, counting the yearly extras. */
  surplusWithExtras: number;
}

export interface View {
  scope: Scope;
  today: string;
  month: string;
  accounts: Account[];
  holdings: Holding[];
  /** Newest first. */
  txs: Transaction[];
  months: MonthTotals[];
  monthMap: Map<string, MonthTotals>;
  recurring: RecurringState[];
  candidates: Candidate[];
  cash: number;
  debt: number;
  investedTotal: number;
  netWorth: number;
  netWorthSeries: { date: string; value: number }[];
  payslips: Payslip[];
  /** Months left out of what a normal month looks like. */
  ignored: Set<string>;
  /** Null when there are no payslips in this scope. */
  pay: PayslipSummary | null;
  /** Ids of transactions recognized as salary. */
  salaryTxs: Set<string>;
  /** Investments with a day set, soonest first. */
  planned: PlannedState[];
  plan: Plan;
  pace: Pace;
}

const add = <K>(map: Map<K, number>, key: K, value: number) =>
  map.set(key, (map.get(key) ?? 0) + value);
const sum = <T>(list: T[], pick: (item: T) => number) =>
  list.reduce((total, item) => total + pick(item), 0);

const median = (values: number[]) => {
  if (values.length === 0) return 0;
  const sorted = values.toSorted((a, b) => a - b);
  return (
    ((sorted[(sorted.length - 1) >> 1] as number) + (sorted[sorted.length >> 1] as number)) / 2
  );
};

/**
 * Trims months far from the rest (a trip, a move) to the edge of the normal range, so one odd month
 * cannot swing the forecast. The range is the median plus or minus three robust deviations (MAD).
 */
export function trimOutliers(values: number[]): { used: number[]; capped: boolean[] } {
  if (values.length < 4) return { used: values, capped: values.map(() => false) };
  const center = median(values);
  const spread = 1.4826 * median(values.map((value) => Math.abs(value - center)));
  // Mostly-empty series, like a yearly doctor visit, have no typical range to trim to.
  if (spread === 0) return { used: values, capped: values.map(() => false) };
  const high = center + 3 * Math.max(spread, center * 0.05);
  const low = Math.max(0, center - 3 * Math.max(spread, center * 0.05));
  const used = values.map((value) => Math.min(high, Math.max(low, value)));
  return { used, capped: used.map((value, index) => value !== values[index]) };
}

function build(snapshot: Snapshot, scope: Scope): View {
  const { today, settings } = snapshot;
  const month = monthOf(today);
  const visible = (owner: string) => scope === ALL || owner === scope;
  const accounts = snapshot.accounts.filter((item) => !item.hidden && visible(item.owner));
  const ids = new Set(accounts.map((account) => account.id));
  const txs = snapshot.transactions.filter((tx) => ids.has(tx.accountId));
  // Installments the bank already lists for later months have not happened yet.
  const past = txs.filter((tx) => tx.date <= today);
  const holdings = snapshot.holdings.filter((holding) => visible(holding.owner));
  const items = snapshot.recurring.filter((item) => visible(item.owner));
  const payslips = (snapshot.payslips ?? []).filter((slip) => visible(slip.owner));
  const ignored = new Set(settings.ignoredMonths ?? []);
  // Seen together, money between two people of the household only moves inside it.
  // Only between people whose accounts are both here; otherwise the money did leave.
  const owners = new Map(accounts.map((account) => [account.id, account.owner]));
  const tracked = new Set(owners.values());
  const names = settings.people
    .filter((person) => tracked.has(person.id))
    .map((person) => ({ id: person.id, word: fold(person.name).split(" ")[0] ?? "" }));
  const internal = (tx: Transaction) => {
    if (scope !== ALL || names.length < 2) return false;
    const text = ` ${fold(tx.raw)} `;
    const owner = owners.get(tx.accountId);
    return names.some(
      (person) =>
        person.id !== owner && person.word.length > 2 && text.includes(` ${person.word} `),
    );
  };

  const monthMap = new Map<string, MonthTotals>();
  const first = past.at(-1)?.date ?? today;
  for (let cursor = monthOf(first); cursor <= month; cursor = addMonths(cursor, 1)) {
    monthMap.set(cursor, {
      month: cursor,
      income: 0,
      spent: 0,
      invested: 0,
      byCategory: new Map(),
      salary: 0,
      otherIncome: new Map(),
    });
  }

  // Salary: anything that matches a payslip amount, the employer's name, or an income you track.
  const paidAmounts = payslips.flatMap((slip) => [
    slip.net,
    slip.advances,
    slip.net + slip.advances,
  ]);
  const employers = [
    ...new Set(payslips.map((slip) => fold(slip.employer).split(" ").slice(0, 2).join(" "))),
  ];
  const incomePatterns = items
    .filter((item) => item.kind === "income" && item.match.length > 1)
    .map((item) => item.match);
  const salaryTxs = new Set<string>();
  const patterns = items
    .filter((item) => item.kind !== "income" && item.match.length > 1)
    .map((item) => item.match);
  const committed = new Set<string>();
  const everyday = new Map<string, number>();
  const otherIncome = new Map<string, number>();
  for (const tx of past) {
    const key = monthOf(tx.date);
    const totals = monthMap.get(key);
    if (!totals || internal(tx)) continue;
    if (tx.kind === "income") {
      totals.income += tx.amount;
      const text = `${fold(tx.raw)} ${fold(tx.merchant)}`;
      const salary =
        tx.category === "salary" ||
        paidAmounts.some((amount) => amount > 0 && Math.abs(amount - tx.amount) <= 100) ||
        employers.some((name) => name.length > 3 && text.includes(name)) ||
        incomePatterns.some((pattern) => matchesText(text, pattern));
      if (salary) {
        salaryTxs.add(tx.id);
        totals.salary += tx.amount;
      } else {
        add(otherIncome, key, tx.amount);
        add(totals.otherIncome, tx.merchant, tx.amount);
      }
    } else if (tx.kind === "investment") totals.invested -= tx.amount;
    else if (tx.kind === "expense") {
      totals.spent -= tx.amount;
      add(totals.byCategory, tx.category, -tx.amount);
      const text = patterns.length ? `${fold(tx.raw)} ${fold(tx.merchant)}` : "";
      if (patterns.some((pattern) => matchesText(text, pattern))) committed.add(tx.id);
      else add(everyday, key, -tx.amount);
    }
  }
  const months = [...monthMap.values()];
  const recurring = trackRecurring(items, past, today);
  const candidates = detectRecurring(past, items, today);

  const cash = sum(accounts, (item) => (item.type === "credit" ? 0 : item.balance));
  const debt = sum(accounts, (item) => (item.type === "credit" ? item.balance : 0));
  const investedTotal = sum(holdings, (item) => item.balance);

  // The first month on record is usually partial and the current one is not over, so both are out.
  const full = months.slice(1, -1).slice(-12);
  const raw = full.map((item) => everyday.get(item.month) ?? 0);
  const kept = full.flatMap((item, index) =>
    ignored.has(item.month) ? [] : [raw[index] as number],
  );
  const trimmed = trimOutliers(kept);
  let cursor = 0;
  const variableMonths: SpendMonth[] = full.map((item, index) => {
    const value = raw[index] as number;
    if (ignored.has(item.month))
      return { month: item.month, value, used: value, ignored: true, capped: false };
    const at = cursor++;
    return {
      month: item.month,
      value,
      used: trimmed.used[at] as number,
      ignored: false,
      capped: trimmed.capped[at] as boolean,
    };
  });
  const learned = steadyLevel(trimmed.used);
  const override = settings.assumptions.variableSpend;
  const active = recurring.filter(
    ({ item }) => item.status === "active" && !(item.endDate && item.endDate < today),
  );

  // Income, one source at a time. Payslips beat a tracked income for the same person.
  // Someone whose accounts are not connected has income but no visible spending, which would
  // make the plan look better than it is, so their income waits until their banks are in.
  const paid = new Set(
    payslips.filter((slip) => tracked.has(slip.owner)).map((slip) => slip.owner),
  );
  const untracked = active.flatMap(({ item }) =>
    item.kind === "income" && !tracked.has(item.owner)
      ? [{ owner: item.owner, amount: monthlyCost(item) }]
      : [],
  );
  const bySlips = [...paid].map((owner) =>
    summarizePayslips(
      payslips.filter((slip) => slip.owner === owner),
      today,
    ),
  );
  const pay = payslips.length ? summarizePayslips(payslips, today) : null;
  const salary = sum(bySlips, (summary) => summary.typical);
  const extras = Array.from({ length: 12 }, (_, index) =>
    sum(bySlips, (summary) => summary.extras[index] ?? 0),
  );
  const planned = sum(active, ({ item }) =>
    item.kind === "income" && tracked.has(item.owner) && !paid.has(item.owner)
      ? monthlyCost(item)
      : 0,
  );
  const sources: IncomeSource[] = [];
  if (salary) sources.push({ id: "salary", amount: salary, basis: "payslips" });
  if (planned) sources.push({ id: "recurring", amount: planned, basis: "recurring" });
  const recent = full.filter((item) => !ignored.has(item.month)).slice(-6);
  // Without a salary on record, everything that came in is the best guess.
  const series = recent.map((item) =>
    salary || planned ? (otherIncome.get(item.month) ?? 0) : item.income,
  );
  const other = Math.round(median(series));
  if (other > 0) sources.push({ id: "other", amount: other, basis: "history" });
  const income = salary + planned + other;

  // Between jobs the salary stops, but a normal month keeps showing what it is worth.
  const gap = settings.salaryPause;
  let pause: Plan["pause"] = null;
  if (gap && gap.until >= month && tracked.has(gap.owner)) {
    const own = payslips.filter((slip) => slip.owner === gap.owner);
    const slips = own.length ? summarizePayslips(own, today) : null;
    const amount =
      slips?.typical ??
      sum(active, ({ item }) =>
        item.kind === "income" && item.owner === gap.owner ? monthlyCost(item) : 0,
      );
    pause = { ...gap, amount, extras: slips?.extras ?? [] };
  }
  const incomeNow = income - (pause && pause.from <= month ? pause.amount : 0);

  const bills = active.filter(({ item }) => item.kind !== "income" && !item.endDate);
  const fixed = sum(bills, ({ item }) => (item.cadence === "yearly" ? 0 : monthlyCost(item)));
  const yearlyReserve = sum(bills, ({ item }) =>
    item.cadence === "yearly" ? monthlyCost(item) : 0,
  );
  const variable = Math.round(override ?? learned.level);
  const repeats = new Set(settings.repeatMonths ?? []);
  const yearlySpend = variableMonths.flatMap((item) =>
    item.ignored && repeats.has(item.month)
      ? [{ month: item.month, extra: Math.max(0, item.value - variable) }]
      : [],
  );
  const surplus = income - fixed - yearlyReserve - variable;

  return {
    scope,
    today,
    month,
    accounts,
    holdings,
    txs,
    months,
    monthMap,
    recurring,
    candidates,
    cash,
    debt,
    investedTotal,
    netWorth: cash + debt + investedTotal,
    netWorthSeries: netWorthHistory(today, accounts, past, investedTotal),
    payslips,
    ignored,
    pay,
    salaryTxs,
    planned: plannedStates(
      (settings.planned ?? []).filter((item) => visible(item.owner)),
      past,
      today,
    ),
    plan: {
      income,
      incomeNow,
      pause,
      sources,
      extras,
      fixed,
      yearlyReserve,
      variable,
      variableCv: learned.cv,
      variableError: override === null ? learned.error : null,
      variableKnown: override !== null || kept.length > 0,
      variableMonths,
      yearlySpend,
      untracked,
      surplus,
      surplusWithExtras:
        surplus +
        Math.round((sum(extras, (value) => value) - sum(yearlySpend, (item) => item.extra)) / 12),
    },
    pace: buildPace({
      today,
      month,
      income: incomeNow,
      saveFirst: settings.saveFirst,
      level: variable,
      txs: past.filter((tx) => tx.kind === "expense" && !committed.has(tx.id)),
      past: months
        .slice(1, -1)
        .filter((item) => !ignored.has(item.month))
        .slice(-3)
        .map((item) => item.month),
      recurring,
    }),
  };
}

interface PaceContext {
  today: string;
  month: string;
  income: number;
  saveFirst: number;
  level: number;
  txs: Transaction[];
  past: string[];
  recurring: RecurringState[];
}

function buildPace(context: PaceContext): Pace {
  const { today, month, txs, past, recurring } = context;
  const day = dayOf(today);
  const days = daysInMonth(month);
  const daily = new Map([month, ...past].map((key) => [key, new Float64Array(32)]));
  for (const tx of txs) {
    const line = daily.get(monthOf(tx.date));
    const at = dayOf(tx.date);
    if (line) line[at] = (line[at] as number) - tx.amount;
  }
  for (const line of daily.values()) {
    for (let at = 1; at < 32; at += 1) line[at] = (line[at] as number) + (line[at - 1] as number);
  }
  const at = (key: string, index: number) => daily.get(key)?.[index] ?? 0;
  const actual = Array.from({ length: day }, (_, index) => at(month, index + 1));
  const usual = past.length
    ? Array.from({ length: days }, (_, index) => {
        // The last day also collects days 29 to 31 of longer months.
        const point = index === days - 1 ? 31 : index + 1;
        return sum(past, (key) => at(key, point)) / past.length;
      })
    : null;
  const spent = actual.at(-1) ?? 0;
  const rest = usual
    ? (usual.at(-1) as number) - (usual[day - 1] as number)
    : (context.level * (days - day)) / days;

  let due = 0;
  let left = 0;
  for (const state of recurring) {
    if (state.item.kind === "income") continue;
    const cost = costInMonth(state, month);
    due += cost;
    const paid = state.lastCharge !== null && monthOf(state.lastCharge.date) === month;
    if (!paid && (!state.next || monthOf(state.next) === month)) left += cost;
  }
  const free = context.income - due - context.saveFirst - spent;
  return {
    day,
    days,
    actual,
    usual,
    spent,
    projected: Math.round(spent + Math.max(0, rest)),
    committed: due,
    committedLeft: left,
    free,
    perDay: Math.round(free / Math.max(1, days - day + 1)),
  };
}

/** Walks balances backwards through the transactions, so history exists from the first sync. */
function netWorthHistory(today: string, accounts: Account[], txs: Transaction[], invested: number) {
  if (accounts.length === 0 && invested === 0) return [];
  const moved = new Map<string, number>();
  const applied = new Map<string, number>();
  for (const tx of txs) {
    add(moved, tx.date, tx.amount);
    if (tx.kind === "investment") add(applied, tx.date, -tx.amount);
  }
  let cash = sum(accounts, (account) => account.balance);
  let principal = invested;
  const series = [{ date: today, value: cash + invested }];
  for (const date of [...moved.keys()].sort().reverse()) {
    cash -= moved.get(date) ?? 0;
    principal -= applied.get(date) ?? 0;
    series.push({ date, value: cash + Math.max(0, principal) });
  }
  return series.reverse();
}

const cache = new WeakMap<Snapshot, Record<Scope, View>>();

/** All derived numbers for a scope, computed once per snapshot. */
export function view(snapshot: Snapshot, scope: Scope): View {
  const entry = cache.get(snapshot) ?? {};
  cache.set(snapshot, entry);
  return (entry[scope] ??= build(snapshot, scope));
}

/** Everything the projection needs, taken from your own accounts, bills and settings. */
export function planInput(
  snapshot: Snapshot,
  current: View,
  months: number,
  changes: Partial<PlanInput> = {},
): PlanInput {
  const yearly = Array.from({ length: 12 }, () => 0);
  const ending: PlanInput["ending"] = [];
  for (const { month, extra } of current.plan.yearlySpend) {
    const slot = Number(month.slice(5, 7)) - 1;
    yearly[slot] = (yearly[slot] as number) + extra;
  }
  for (const { item, next } of current.recurring) {
    if (item.kind === "income" || item.status !== "active") continue;
    if (item.endDate) {
      const until = diffMonths(current.month, monthOf(item.endDate));
      if (until >= 0) ending.push({ amount: monthlyCost(item), until });
    } else if (item.cadence === "yearly") {
      const slot = next ? Number(next.slice(5, 7)) - 1 : 0;
      yearly[slot] = (yearly[slot] as number) + item.amount;
    }
  }
  const { pause } = current.plan;
  return {
    startMonth: current.month,
    months,
    cash: current.cash + current.debt,
    invested: current.investedTotal,
    income: current.plan.income,
    fixed: current.plan.fixed + sum(ending, (item) => item.amount),
    yearly,
    yearlyIncome: current.plan.extras,
    ending,
    variable: current.plan.variable,
    variableCv: current.plan.variableCv,
    share: 1,
    events: snapshot.events.map((event) => ({
      index: diffMonths(current.month, event.month),
      amount: event.amount,
    })),
    pause: pause
      ? {
          from: diffMonths(current.month, pause.from),
          until: diffMonths(current.month, pause.until),
          amount: pause.amount,
          extras: pause.extras,
        }
      : undefined,
    transfers: current.planned.flatMap(({ item, done }) =>
      done
        ? []
        : [
            {
              index: Math.max(0, diffMonths(current.month, monthOf(item.date))),
              amount: item.amount,
            },
          ],
    ),
    assumptions: snapshot.settings.assumptions,
    market: snapshot.market,
    ...changes,
  };
}

/** Average of the last full months for one category. */
export function categoryAverage(current: View, id: CategoryId, count = 3): number {
  const past = current.months.slice(1, -1).slice(-count);

  return past.length ? sum(past, (item) => item.byCategory.get(id) ?? 0) / past.length : 0;
}

/**
 * Cash above one month of spending, which is the part that could be earning interest. Money with a
 * day set to be invested already has a destination, so it does not count.
 */
export function idleCash(current: View): number {
  const { fixed, yearlyReserve, variable } = current.plan;
  const buffer = Math.max(200_000, fixed + yearlyReserve + variable);
  const reserved = sum(current.planned, ({ item, done }) => (done ? 0 : item.amount));
  return Math.max(0, current.cash + current.debt - buffer - reserved);
}

/** What an amount earns in a year at the configured CDI multiple, after tax. */
export function yearlyYield(snapshot: Snapshot, amount: number): number {
  const { cdiMultiple, taxOnGains } = snapshot.settings.assumptions;
  return (amount * snapshot.market.cdi * cdiMultiple * (1 - taxOnGains / 100)) / 10_000;
}

export const goalStart = (goal: Goal, current: View) =>
  goal.kind === "save" ? goal.saved : current.netWorth;
