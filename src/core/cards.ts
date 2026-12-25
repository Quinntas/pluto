import { fold } from "./classify.ts";
import { addDays, addMonths, daysInMonth, diffDays, monthOf, shiftDate } from "./dates.ts";
import type { Account, Bill, CardDates, CategoryId, Snapshot, Transaction } from "./types.ts";
import type { View } from "./view.ts";

/** How a bill stands. `past` is one from before the history starts, so its payment is unknown. */
export type StatementStatus = "future" | "open" | "closed" | "paid" | "unpaid" | "past";

/** One bill (fatura) of one card. */
export interface Statement {
  /** The month it is due, which is how banks name a bill. */
  month: string;
  /** Null when nothing says when this card is due, so calendar months stand in for bills. */
  due: string | null;
  /** First and last day whose purchases land on this bill. */
  from: string;
  until: string;
  status: StatementStatus;
  /** What there is to pay: the bank's own total when it sent one, or the purchases so far. */
  total: number;
  official: boolean;
  minimum: number | null;
  /** Purchases minus refunds. Differs from `total` with interest, credit or an earlier balance. */
  spent: number;
  /** Part of `spent` that is installments. */
  installments: number;
  /** Paid towards this bill after it closed. */
  paid: number;
  byCategory: Map<CategoryId, number>;
  /** Purchases and refunds, newest first. */
  txs: Transaction[];
}

export interface Card {
  account: Account;
  /** Oldest first, up to the last one with an installment already on it. */
  statements: Statement[];
  /** The bill purchases land on today. */
  open: Statement;
  /**
   * Where the dates come from: the bank's own bills, you, a due date from the bank with a closing
   * day worked out from it, or nowhere.
   */
  dates: "bank" | "yours" | "guess" | "none";
}

/** Days between the last purchase day and the due date, when no bill tells us better. */
const USUAL_GAP = 8;

/** Of the gaps that explain the data equally well, the one closest to what banks usually do. */
const mostUsual = (gaps: number[]) =>
  gaps.toSorted((a, b) => Math.abs(a - USUAL_GAP) - Math.abs(b - USUAL_GAP))[0] as number;

const isLaterInstallment = (tx: Transaction) =>
  tx.installment !== null && !tx.installment.startsWith("1/");

const atDay = (month: string, day: number) =>
  `${month}-${String(Math.min(day, daysInMonth(month))).padStart(2, "0")}`;

/**
 * Learns how long before the due date a bill stops taking purchases, from purchases whose bill the
 * bank told us. Picks the gap that explains the most of them; `choose` settles a tie.
 */
function learnGap(
  linked: { date: string; due: string }[],
  low: number,
  high: number,
  choose: (gaps: number[]) => number,
) {
  if (linked.length === 0) return null;
  const days = linked.map((item) => ({
    before: diffDays(item.date, item.due),
    // The bill before this one was due about a month earlier.
    cycle: diffDays(shiftDate(item.due, -1), item.due),
  }));
  let best = Infinity;
  let gaps: number[] = [];
  for (let gap = low; gap <= high; gap += 1) {
    const misses = days.filter(({ before, cycle }) => before < gap || before >= gap + cycle).length;
    if (misses < best) {
      best = misses;
      gaps = [gap];
    } else if (misses === best) gaps.push(gap);
  }
  return choose(gaps);
}

/** The first bill still taking purchases on a date. */
function firstMonth(date: string, until: (month: string) => string) {
  let month = addMonths(monthOf(date), -1);
  while (until(month) < date) month = addMonths(month, 1);
  return month;
}

/**
 * Without bills from the bank, what you paid still gives the closing day away: with the right one,
 * the purchases of a bill add up to a payment made soon after, to the cent.
 */
function gapFromPayments(txs: Transaction[], dueIn: (month: string) => string) {
  const byDay = new Map<string, number>();
  const payments: Transaction[] = [];
  for (const tx of txs) {
    if (tx.kind !== "transfer") byDay.set(tx.date, (byDay.get(tx.date) ?? 0) - tx.amount);
    else if (tx.amount > 0) payments.push(tx);
  }
  let best = 0;
  let gaps: number[] = [];
  for (let gap = 0; gap <= 21; gap += 1) {
    const until = (month: string) => addDays(dueIn(month), -gap);
    const spent = new Map<string, number>();
    for (const [date, amount] of byDay) {
      const month = firstMonth(date, until);
      spent.set(month, (spent.get(month) ?? 0) + amount);
    }
    const hits = [...spent].filter(([month, total]) => {
      const closed = until(month);
      return payments.some(
        (tx) => tx.amount === total && tx.date > closed && diffDays(closed, tx.date) <= 45,
      );
    }).length;
    if (hits > best) {
      best = hits;
      gaps = [gap];
    } else if (hits === best) gaps.push(gap);
  }
  return best > 0 ? mostUsual(gaps) : null;
}

/**
 * Some banks label a refund as a bill payment. It carries the same text as the purchase it returns,
 * which a payment never does, so it goes back to being a refund.
 */
function withRefunds(txs: Transaction[]) {
  const textOf = (tx: Transaction) => fold(tx.raw).replace(/\s+/g, " ").trim();
  const bought = new Map<string, Transaction>();
  for (const tx of txs) if (tx.kind === "expense" && tx.amount < 0) bought.set(textOf(tx), tx);
  return txs.map((tx): Transaction => {
    if (tx.kind !== "transfer" || tx.amount <= 0 || tx.edited || !tx.raw) return tx;
    const purchase = bought.get(textOf(tx));
    if (!purchase) return tx;
    return { ...tx, kind: "expense", merchant: purchase.merchant, category: purchase.category };
  });
}

/** Splits one card's transactions into its bills. */
export function statementsFor(
  account: Account,
  listed: Transaction[],
  bills: Bill[],
  today: string,
  yours: CardDates | null = null,
): Card {
  const txs = withRefunds(listed);
  const billMonth = new Map(bills.map((bill) => [bill.id, monthOf(bill.dueDate)]));
  const dueOf = new Map(bills.map((bill) => [bill.id, bill.dueDate]));
  const last = bills.toSorted((a, b) => (a.dueDate < b.dueDate ? -1 : 1)).at(-1);
  const dates = last ? "bank" : yours ? "yours" : account.dueDate ? "guess" : "none";
  const anchor = last?.dueDate ?? account.dueDate;
  const dueDay = last || !yours ? Number(anchor?.slice(8, 10) ?? 31) : yours.dueDay;

  const charges = txs.filter((tx) => tx.kind !== "transfer");
  const linked = charges.flatMap((tx) => {
    const due = tx.billId ? dueOf.get(tx.billId) : undefined;
    return due ? [{ date: tx.date, due, later: isLaterInstallment(tx) }] : [];
  });

  const dueIn = (month: string) => {
    const sent = bills.filter((bill) => monthOf(bill.dueDate) === month).map((b) => b.dueDate);
    if (sent.length) return sent.toSorted().at(-1) as string;
    if (last && account.dueDate && monthOf(account.dueDate) === month) return account.dueDate;
    return atDay(month, dueDay);
  };
  const closing = last?.closeDate ? diffDays(last.closeDate, last.dueDate) + 1 : null;
  const gap =
    learnGap(
      linked.filter((item) => !item.later),
      0,
      21,
      mostUsual,
    ) ??
    closing ??
    (dates === "guess" ? gapFromPayments(txs, dueIn) : null) ??
    USUAL_GAP;
  // Banks date the second installment onwards by the bill, not by the purchase, so they keep
  // their own distance to the due date. Any nearby gap may fit them; the middle one is safest.
  const laterGap =
    learnGap(
      linked.filter((item) => item.later),
      -21,
      21,
      (gaps) => gaps[Math.floor(gaps.length / 2)] as number,
    ) ?? gap;

  /** Last day that lands on the bill due in a month. */
  const until = (month: string, later = false) => {
    if (dates === "none") return atDay(month, 31);
    if (dates === "yours" && yours) {
      const closes = yours.closeDay < yours.dueDay ? month : addMonths(month, -1);
      return addDays(atDay(closes, yours.closeDay), -1);
    }
    return addDays(dueIn(month), -(later ? laterGap : gap));
  };
  const monthFor = (date: string, later = false) =>
    firstMonth(date, (month) => until(month, later));

  const byMonth = new Map<string, Transaction[]>();
  for (const tx of charges) {
    const month =
      (tx.billId && billMonth.get(tx.billId)) || monthFor(tx.date, isLaterInstallment(tx));
    const list = byMonth.get(month);
    if (list) list.push(tx);
    else byMonth.set(month, [tx]);
  }
  const openMonth = monthFor(today);
  const months = [...byMonth.keys(), ...billMonth.values(), openMonth].toSorted();
  const first = months[0] as string;
  const end = months.at(-1) as string;

  // A reversed purchase shows up as two opposite transfers, so the signed sum leaves it out.
  const paidIn = new Map<string, number>();
  for (const tx of txs) {
    if (tx.kind !== "transfer" || tx.date > today) continue;
    const month = monthFor(tx.date);
    paidIn.set(month, (paidIn.get(month) ?? 0) + tx.amount);
  }

  const statements: Statement[] = [];
  for (let month = first; month <= end; month = addMonths(month, 1)) {
    const sent = bills.filter((bill) => monthOf(bill.dueDate) === month);
    const list = (byMonth.get(month) ?? []).toSorted((a, b) => (a.date < b.date ? 1 : -1));
    const byCategory = new Map<CategoryId, number>();
    let spent = 0;
    let installments = 0;
    for (const tx of list) {
      spent -= tx.amount;
      if (tx.installment) installments -= tx.amount;
      byCategory.set(tx.category, (byCategory.get(tx.category) ?? 0) - tx.amount);
    }
    const official = sent.length > 0;
    const total = official ? sent.reduce((sum, bill) => sum + bill.total, 0) : spent;

    const due = dates === "none" ? null : dueIn(month);
    const paid = Math.max(0, paidIn.get(addMonths(month, 1)) ?? 0);
    // Our own sum can miss a purchase or two around the closing day, so it gets more slack.
    const covered = total <= 0 || paid >= total - Math.max(100, total * (official ? 0.01 : 0.1));
    const status: StatementStatus =
      month > openMonth
        ? "future"
        : month === openMonth
          ? "open"
          : covered
            ? "paid"
            : statements.length === 0 && !official
              ? "past"
              : due && due >= today
                ? "closed"
                : due
                  ? "unpaid"
                  : "past";
    statements.push({
      month,
      due,
      from: addDays(until(addMonths(month, -1)), 1),
      until: until(month),
      status,
      total,
      official,
      minimum: sent.at(-1)?.minimum ?? null,
      spent,
      installments,
      paid,
      byCategory,
      txs: list,
    });
  }
  const open = statements.find((item) => item.month === openMonth) as Statement;
  return { account, statements, open, dates };
}

/** Every credit card in view with its bills, the ones used the most first. */
export function cardsFor(snapshot: Snapshot, view: View): Card[] {
  const bills = snapshot.bills ?? [];
  return view.accounts
    .filter((account) => account.type === "credit")
    .map((account) =>
      statementsFor(
        account,
        view.txs.filter((tx) => tx.accountId === account.id),
        bills.filter((bill) => bill.accountId === account.id),
        view.today,
        snapshot.settings.cards?.[account.id] ?? null,
      ),
    )
    .toSorted((a, b) => b.open.spent - a.open.spent);
}

/** Average spent on up to three finished bills before this one. Null without any. */
export function usualBill(card: Card, month: string): number | null {
  const whole = card.statements.filter(
    (item, index) =>
      item.month < month && item.month < card.open.month && (index > 0 || item.official),
  );
  const recent = whole.slice(-3);
  return recent.length
    ? Math.round(recent.reduce((sum, item) => sum + item.spent, 0) / recent.length)
    : null;
}
