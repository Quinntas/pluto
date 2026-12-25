import { addDays, diffDays } from "./dates.ts";
import type { PlannedInvestment, Transaction } from "./types.ts";

/** An investment you set a day for, and whether it already happened. */
export interface PlannedState {
  item: PlannedInvestment;
  /** Days until the date. Negative once it has passed. */
  days: number;
  done: boolean;
  /** Done because the money showed up in the accounts, not because you ticked it. */
  seen: boolean;
}

/** An application a few days early still counts as the planned one. */
const EARLY = 7;
/** Nearly the whole amount is enough, so rounding does not leave it open. */
const ENOUGH = 0.95;

/**
 * Matches each planned investment with one application in the accounts. The largest plan picks
 * first and takes the smallest application that covers it, so one deposit never settles two plans.
 */
export function plannedStates(
  items: PlannedInvestment[],
  txs: Transaction[],
  today: string,
): PlannedState[] {
  const applied = txs
    .filter((tx) => tx.kind === "investment" && tx.amount < 0 && tx.date <= today)
    .toSorted((a, b) => b.amount - a.amount);
  const used = new Set<string>();
  const seen = new Set<string>();
  for (const item of items.toSorted((a, b) => b.amount - a.amount)) {
    if (item.done) continue;
    const from = addDays(item.date, -EARLY);
    const match = applied.find(
      (tx) => !used.has(tx.id) && tx.date >= from && -tx.amount >= item.amount * ENOUGH,
    );
    if (!match) continue;
    used.add(match.id);
    seen.add(item.id);
  }
  return items
    .toSorted((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((item) => ({
      item,
      days: diffDays(today, item.date),
      done: item.done || seen.has(item.id),
      seen: seen.has(item.id),
    }));
}
