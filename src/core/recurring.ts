import { fold, matchesText } from "./classify.ts";
import { addDays, diffDays, monthOf, shiftDate } from "./dates.ts";
import type { Cadence, Recurring, SalaryPause, Transaction } from "./types.ts";

type Priced = Pick<Recurring, "amount" | "cadence">;

export const monthlyCost = (item: Priced) =>
  item.cadence === "yearly"
    ? Math.round(item.amount / 12)
    : item.cadence === "weekly"
      ? Math.round((item.amount * 52) / 12)
      : item.amount;

export const yearlyCost = (item: Priced) =>
  item.cadence === "yearly"
    ? item.amount
    : item.cadence === "weekly"
      ? item.amount * 52
      : item.amount * 12;

export const advance = (date: string, cadence: Cadence) =>
  cadence === "weekly" ? addDays(date, 7) : shiftDate(date, cadence === "yearly" ? 12 : 1);

const textOf = (tx: Pick<Transaction, "raw" | "merchant">) =>
  `${fold(tx.raw)} ${fold(tx.merchant)}`;

export interface RecurringState {
  item: Recurring;
  /** Newest first. */
  charges: Transaction[];
  lastCharge: Transaction | null;
  next: string | null;
  /** Latest charge compared with the one before, when it moved by more than 3%. */
  change: { from: number; to: number; date: string } | null;
}

/** Joins each known bill or subscription with its bank charges and works out the next date. */
export function trackRecurring(
  items: Recurring[],
  txs: Transaction[],
  today: string,
): RecurringState[] {
  const texts = txs.map(textOf);
  return items.map((item) => {
    const wanted = item.kind === "income" ? 1 : -1;
    const charges: Transaction[] = [];
    if (item.match.length > 1) {
      for (const [index, tx] of txs.entries()) {
        const counts = tx.kind === "expense" || tx.kind === "income";
        if (
          counts &&
          Math.sign(tx.amount) === wanted &&
          matchesText(texts[index] ?? "", item.match)
        ) {
          charges.push(tx);
        }
      }
    }
    charges.sort((a, b) => (a.date < b.date ? 1 : -1));
    const last = charges[0] ?? null;
    let next = last ? advance(last.date, item.cadence) : item.nextDate;
    // An overdue date stays visible for a week, then rolls to the following cycle.
    while (next && diffDays(next, today) > 7) next = advance(next, item.cadence);
    if (next && item.endDate && next > item.endDate) next = null;
    if (item.status !== "active") next = null;
    const previous = charges[1];
    const moved =
      last && previous
        ? Math.abs(last.amount - previous.amount) > Math.abs(previous.amount) * 0.03
        : false;
    const change =
      moved && last && previous
        ? { from: Math.abs(previous.amount), to: Math.abs(last.amount), date: last.date }
        : null;
    return { item, charges, lastCharge: last, next, change };
  });
}

const median = (values: number[]) => {
  const sorted = values.toSorted((a, b) => a - b);
  const low = sorted[(sorted.length - 1) >> 1] as number;
  const high = sorted[sorted.length >> 1] as number;
  return (low + high) / 2;
};

const CADENCES: { cadence: Cadence; days: number; slack: number; min: number }[] = [
  { cadence: "weekly", days: 7, slack: 1.5, min: 5 },
  { cadence: "monthly", days: 30.4, slack: 4, min: 3 },
  { cadence: "yearly", days: 365, slack: 12, min: 2 },
];

export interface Candidate {
  key: string;
  name: string;
  amount: number;
  cadence: Cadence;
  next: string;
  charges: Transaction[];
}

/**
 * Looks for charges that repeat on a steady rhythm at a steady price. Both have to hold, so a
 * weekly supermarket run with changing totals is not mistaken for a subscription.
 */
export function detectRecurring(
  txs: Transaction[],
  known: Recurring[],
  today: string,
): Candidate[] {
  const groups = new Map<string, Transaction[]>();
  for (const tx of txs) {
    if (tx.kind !== "expense" || tx.amount >= 0 || tx.installment) continue;
    const key = fold(tx.merchant);
    const list = groups.get(key);
    if (list) list.push(tx);
    else groups.set(key, [tx]);
  }
  const patterns = known.map((item) => item.match).filter((match) => match.length > 1);
  const found: Candidate[] = [];
  for (const [key, list] of groups) {
    if (list.length < 2) continue;
    const text = textOf(list[0] as Transaction);
    if (patterns.some((pattern) => matchesText(text, pattern))) continue;
    const charges = list.toSorted((a, b) => (a.date < b.date ? -1 : 1));
    const gaps = charges
      .slice(1)
      .map((tx, index) => diffDays((charges[index] as Transaction).date, tx.date));
    const gap = median(gaps);
    const shape = CADENCES.find((item) => Math.abs(gap - item.days) <= item.slack);
    if (!shape || charges.length < shape.min) continue;
    const onTime = gaps.filter((value) => Math.abs(value - shape.days) <= shape.slack + 1);
    const amounts = charges.map((tx) => Math.abs(tx.amount));
    const typical = median(amounts);
    const onPrice = amounts.filter((value) => Math.abs(value - typical) <= typical * 0.12);
    const steady = onTime.length / gaps.length >= 0.7 && onPrice.length / amounts.length >= 0.7;
    const last = charges.at(-1) as Transaction;
    const lapsed = diffDays(last.date, today) > shape.days * 1.6;
    if (!steady || lapsed) continue;
    found.push({
      key,
      name: last.merchant,
      amount: Math.abs(last.amount),
      cadence: shape.cadence,
      next: advance(last.date, shape.cadence),
      charges: charges.toReversed(),
    });
  }
  return found.sort((a, b) => yearlyCost(b) - yearlyCost(a));
}

export interface Upcoming {
  id: string;
  name: string;
  date: string;
  amount: number;
  item: Recurring;
}

export function upcoming(
  states: RecurringState[],
  today: string,
  days: number,
  pause: SalaryPause | null = null,
): Upcoming[] {
  const until = addDays(today, days);
  const list: Upcoming[] = [];
  for (const { item, next } of states) {
    let date = next;
    while (date && date <= until && !(item.endDate && date > item.endDate)) {
      const month = monthOf(date);
      const paused =
        item.kind === "income" &&
        item.owner === pause?.owner &&
        month >= pause.from &&
        month <= pause.until;
      if (!paused)
        list.push({ id: `${item.id}:${date}`, name: item.name, date, amount: item.amount, item });
      date = advance(date, item.cadence);
    }
  }
  return list.sort((a, b) => (a.date === b.date ? b.amount - a.amount : a.date < b.date ? -1 : 1));
}

/** What a recurring item costs inside one calendar month. Yearly plans land in their own month. */
export function costInMonth(state: RecurringState, month: string): number {
  const { item, next, lastCharge } = state;
  if (item.status !== "active") return 0;
  if (item.endDate && monthOf(item.endDate) < month) return 0;
  if (item.cadence !== "yearly") return monthlyCost(item);
  if (lastCharge && monthOf(lastCharge.date) === month) return item.amount;
  return next && monthOf(next) === month ? item.amount : 0;
}
