import { and, eq, gte, inArray } from "drizzle-orm";
import { classify, findCardRefunds, findReimbursements, pairTransfers } from "../core/classify.ts";
import { addDays, diffDays } from "../core/dates.ts";
import type { Account, Bill, Transaction } from "../core/types.ts";
import * as t from "./db/schema.ts";
import type {
  Pluggy,
  PluggyAccount,
  PluggyBill,
  PluggyInvestment,
  PluggyItem,
  PluggyTransaction,
} from "./pluggy.ts";
import { PluggyError } from "./pluggy.ts";
import { chunk, excluded, type Store } from "./store.ts";

const cents = (value: number) => Math.round(value * 100);
const HISTORY_DAYS = 365;
/** Banks revise recent entries, so each sync re-reads the last three weeks. */
const OVERLAP_DAYS = 21;
/** A purchase learns its bill only once that bill is due, which can be over a month later. */
const CARD_OVERLAP_DAYS = 75;

export function toAccount(item: PluggyItem, source: PluggyAccount, owner: string): Account {
  const credit = source.type === "CREDIT";
  const name = source.marketingName || source.name;
  return {
    id: source.id,
    connectionId: item.id,
    source: "pluggy",
    name,
    institution: institutionName(item, source),
    type: credit ? "credit" : /SAVINGS/i.test(source.subtype ?? "") ? "savings" : "checking",
    last4: source.number?.replace(/\D/g, "").slice(-4) || null,
    // What you owe on a card is debt whichever way the bank signs it.
    balance: credit ? -Math.abs(cents(source.balance)) : cents(source.balance),
    creditLimit: source.creditData?.creditLimit ? cents(source.creditData.creditLimit) : null,
    dueDate: source.creditData?.balanceDueDate?.slice(0, 10) ?? null,
    owner,
    hidden: false,
  };
}

function institutionName(item: PluggyItem, account?: PluggyAccount): string {
  const connector = item.connector?.name ?? "Bank";
  // Meu Pluggy sits in front of every bank, so the account tells us which one it is.
  if (!/meu ?pluggy/i.test(connector)) return connector;
  const label = `${account?.marketingName ?? ""} ${account?.name ?? ""}`;
  if (/\bc6\b/i.test(label)) return "C6 Bank";
  if (/\binter\b/i.test(label)) return "Inter";
  return account?.name ?? connector;
}

/**
 * Purchases far outnumber bill payments and refunds on a card, so the sign most of its
 * transactions share is the sign of a purchase.
 */
export function cardConvention(
  list: Pick<PluggyTransaction, "amount" | "amountInAccountCurrency">[],
): boolean {
  let positive = 0;
  for (const tx of list) if ((tx.amountInAccountCurrency ?? tx.amount) > 0) positive += 1;
  return list.length === 0 || positive * 2 >= list.length;
}

export function toTransaction(
  source: PluggyTransaction,
  account: Account,
  ownName: string | null,
  rules: Parameters<typeof classify>[1],
  cardSide = true,
): Transaction {
  const value = source.amountInAccountCurrency ?? source.amount;
  // Bank amounts are signed from your side: money out is negative. Pluggy documents card amounts
  // from the card's side, a purchase positive, but its sandbox signs them like a bank account and
  // labels purchases CREDIT. `cardSide` says which one this card uses; see `cardConvention`.
  const outflow = account.type === "credit" && cardSide ? value > 0 : value < 0;
  const amount = cents(Math.abs(value)) * (outflow ? -1 : 1);
  const raw = (source.descriptionRaw || source.description || "No description").trim();
  const card = source.creditCardMetadata;
  const total = card?.totalInstallments ?? 0;
  return {
    id: source.id,
    accountId: account.id,
    date: source.date.slice(0, 10),
    amount,
    raw,
    ...classify(
      {
        raw,
        amount,
        accountType: account.type,
        operation: source.operationType,
        bankCategory: source.category,
        ownName,
      },
      rules,
    ),
    pending: source.status === "PENDING",
    installment: total > 1 ? `${card?.installmentNumber ?? 1}/${total}` : null,
    billId: card?.billId ?? null,
    note: null,
    edited: false,
  };
}

export const toBill = (source: PluggyBill, accountId: string): Bill => ({
  id: source.id,
  accountId,
  dueDate: source.dueDate.slice(0, 10),
  closeDate: source.billClosingDate?.slice(0, 10) ?? null,
  total: cents(source.totalAmount),
  minimum: source.minimumPaymentAmount ? cents(source.minimumPaymentAmount) : null,
});

/** Saves the bills the bank reports. Older ones it no longer lists stay. */
async function saveBills(store: Store, accountId: string, bills: Bill[]) {
  const oldest = bills.map((bill) => bill.dueDate).toSorted()[0];
  if (!oldest) return;
  const { db } = store;
  await db.batch([
    db.delete(t.bills).where(and(eq(t.bills.accountId, accountId), gte(t.bills.dueDate, oldest))),
    ...chunk(bills, 200).map((part) =>
      db
        .insert(t.bills)
        .values(part)
        .onConflictDoUpdate({ target: t.bills.id, set: excluded(t.bills) }),
    ),
  ]);
}

const HOLDING_TYPES: Record<string, string> = {
  FIXED_INCOME: "Fixed income",
  MUTUAL_FUND: "Funds",
  EQUITY: "Stocks",
  ETF: "ETFs",
  SECURITY: "Pension",
  COE: "COE",
};

const toHolding = (item: PluggyItem, source: PluggyInvestment, owner: string) => ({
  id: source.id,
  connectionId: item.id,
  source: "pluggy" as const,
  name: source.name,
  institution: source.institution?.name ?? source.issuer ?? institutionName(item),
  type: HOLDING_TYPES[source.type] ?? "Other",
  balance: cents(source.balance ?? source.amount ?? 0),
  cost: source.amountOriginal === null ? null : cents(source.amountOriginal),
  rate: source.rate ?? source.fixedAnnualRate,
  rateType: source.rateType ?? (source.fixedAnnualRate ? "PRE" : null),
  dueDate: source.dueDate?.slice(0, 10) ?? null,
  owner,
});

async function syncItem(store: Store, pluggy: Pluggy, item: PluggyItem) {
  const { db } = store;
  const settings = await store.settings();
  const [[known], savedAccounts, rules] = await db.batch([
    db.select().from(t.connections).where(eq(t.connections.id, item.id)),
    db.select().from(t.accounts).where(eq(t.accounts.connectionId, item.id)),
    db.select().from(t.rules),
  ]);
  const owners = (await store.getMeta<Record<string, string>>("itemOwners")) ?? {};
  const owner = owners[item.id] ?? known?.owner ?? settings.me;
  const [sources, investments] = await Promise.all([
    pluggy.accounts(item.id),
    pluggy.investments(item.id).catch((error: unknown) => {
      // Not every bank shares investments.
      if (error instanceof PluggyError && error.status < 500) return null;
      throw error;
    }),
  ]);

  const firstTime = !known?.lastSyncAt;
  for (const source of sources) {
    const saved = savedAccounts.find((account) => account.id === source.id);
    const account = toAccount(item, source, saved?.owner ?? owner);
    await db
      .insert(t.accounts)
      .values(account)
      .onConflictDoUpdate({
        target: t.accounts.id,
        // Your own name, owner and visibility choices survive every sync.
        set: excluded(t.accounts, ["name", "owner", "hidden"]),
      });
    const credit = account.type === "credit";
    const bills = credit
      ? // Not every bank shares its bills, and the purchases matter more than they do.
        await pluggy.bills(source.id).catch((): PluggyBill[] => [])
      : [];
    // The first time a card has bills, its whole history is read again to learn which purchase
    // belongs to which.
    const linkedKey = `cardBills:${account.id}`;
    const linkNow = bills.length > 0 && !(await store.getMeta<boolean>(linkedKey));
    const since = addDays(
      store.today,
      -(!saved || firstTime || linkNow ? HISTORY_DAYS : credit ? CARD_OVERLAP_DAYS : OVERLAP_DAYS),
    );
    const fetched = await pluggy.transactions(source.id, since);
    // A short sync window can hold only a bill payment, so the convention learned from a fuller
    // window is remembered per card.
    let cardSide = true;
    if (credit) {
      const key = `cardSide:${account.id}`;
      const remembered = await store.getMeta<boolean>(key);
      cardSide = remembered !== null && fetched.length < 8 ? remembered : cardConvention(fetched);
      if (remembered !== cardSide) await store.setMeta(key, cardSide);
    }
    const rows = fetched.map((tx) => toTransaction(tx, account, source.owner, rules, cardSide));
    await mergeWindow(store, account.id, since, rows);
    await saveBills(
      store,
      account.id,
      bills.map((bill) => toBill(bill, account.id)),
    );
    if (linkNow) await store.setMeta(linkedKey, true);
  }

  if (investments) {
    const rows = investments
      .filter((source) => source.status !== "TOTAL_WITHDRAWAL")
      .map((source) => toHolding(item, source, owner))
      .filter((holding) => holding.balance > 0);
    await db.batch([
      db.delete(t.holdings).where(eq(t.holdings.connectionId, item.id)),
      ...chunk(rows, 200).map((part) => db.insert(t.holdings).values(part)),
    ]);
  }

  const failed = /ERROR/.test(item.status) ? (item.error?.message ?? item.executionStatus) : null;
  const connection = {
    id: item.id,
    name: institutionName(item, sources[0]),
    status: item.status,
    error: failed ?? null,
    lastSyncAt: Date.now(),
    bankUpdatedAt: item.lastUpdatedAt,
    consentExpiresAt: item.consentExpiresAt ?? null,
    owner,
  };
  await db
    .insert(t.connections)
    .values(connection)
    .onConflictDoUpdate({ target: t.connections.id, set: excluded(t.connections, ["owner"]) });
}

/**
 * Replaces one account's recent window with what the bank reports now. Banks often swap a pending
 * entry for a new one once it settles, so your edits move to the replacement.
 */
export async function mergeWindow(
  store: Store,
  accountId: string,
  since: string,
  rows: Transaction[],
) {
  const { db } = store;
  const before = await db
    .select()
    .from(t.transactions)
    .where(and(eq(t.transactions.accountId, accountId), gte(t.transactions.date, since)));
  const old = new Map(before.map((tx) => [tx.id, tx]));
  const incoming = new Set(rows.map((tx) => tx.id));
  const gone = before.filter((tx) => !incoming.has(tx.id));
  const orphans = gone.filter((tx) => tx.edited || tx.note);
  const merged = rows.map((tx) => {
    let kept = old.get(tx.id);
    if (!kept) {
      const index = orphans.findIndex(
        (item) => item.amount === tx.amount && Math.abs(diffDays(item.date, tx.date)) <= 5,
      );
      if (index >= 0) [kept] = orphans.splice(index, 1);
    }
    if (!kept) return tx;
    const choice = kept.edited ? { category: kept.category, kind: kept.kind, edited: true } : {};
    return { ...tx, ...choice, note: kept.note };
  });
  for (const part of chunk(gone, 500)) {
    await db.delete(t.transactions).where(
      inArray(
        t.transactions.id,
        part.map((tx) => tx.id),
      ),
    );
  }
  await store.saveTransactions(merged);
}

/**
 * Marks both sides of moves between your own accounts, across every bank, card refunds the bank
 * called payments, and money people send back after you paid for them as reimbursements.
 */
export async function linkTransfers(store: Store) {
  const all = await store.db.select().from(t.transactions);
  const accounts = await store.db.select().from(t.accounts);
  const cards = new Set(accounts.filter((a) => a.type === "credit").map((a) => a.id));
  const paired = pairTransfers(all);
  const returned = findCardRefunds(all, cards, paired);
  const linked = all.map((tx): Transaction => {
    if (paired.has(tx.id) && tx.kind !== "transfer")
      return { ...tx, kind: "transfer", category: "other" };
    const purchase = returned.get(tx.id);
    if (!purchase) return tx;
    return { ...tx, kind: "expense", merchant: purchase.merchant, category: purchase.category };
  });
  const refunds = findReimbursements(linked);
  const changed = linked.flatMap((tx, index): Transaction[] => {
    const category = refunds.get(tx.id);
    if (category) return [{ ...tx, kind: "expense", category }];
    return tx === all[index] ? [] : [tx];
  });
  await store.saveTransactions(changed);
}

export interface SyncResult {
  connections: number;
  errors: string[];
}

export function createSync(store: Store, pluggy: Pluggy | null, extraIds: string[] = []) {
  let running: Promise<SyncResult> | null = null;

  async function run(): Promise<SyncResult> {
    if (!pluggy) throw new Error("Coloque PLUGGY_CLIENT_ID e PLUGGY_SECRET no .env primeiro");
    const found = await pluggy.items();
    // Pluggy's item list can miss items made through Connect, so every id we know of is asked for.
    const saved = await store.db.select({ id: t.connections.id }).from(t.connections);
    const known = new Set([
      ...extraIds,
      ...saved.map((row) => row.id),
      ...((await store.getMeta<string[]>("itemIds")) ?? []),
    ]);
    const missing = [...known].filter((id) => !found.some((item) => item.id === id));
    const errors: string[] = [];
    const extra = await Promise.allSettled(missing.map((id) => pluggy.item(id)));
    for (const result of extra) {
      if (result.status === "fulfilled") found.push(result.value);
      else errors.push(String(result.reason));
    }
    for (const item of found) {
      try {
        await syncItem(store, pluggy, item);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push(message);
        await store.db
          .update(t.connections)
          .set({ error: message })
          .where(eq(t.connections.id, item.id));
      }
    }
    await linkTransfers(store);
    if (found.length > 0) await store.setMeta("lastSyncAt", Date.now());
    return { connections: found.length, errors };
  }

  return {
    /** Runs once at a time. A second call joins the one in progress. */
    now(): Promise<SyncResult> {
      running ??= (async () => {
        store.syncing = true;
        store.changed();
        try {
          return await run();
        } finally {
          running = null;
          store.syncing = false;
          store.changed();
        }
      })();
      return running;
    },

    /** Remembers an item made in the Connect widget, then syncs it. */
    async remember(id: string, owner?: string) {
      const ids = (await store.getMeta<string[]>("itemIds")) ?? [];
      if (!ids.includes(id)) await store.setMeta("itemIds", [...ids, id]);
      if (owner) {
        const owners = (await store.getMeta<Record<string, string>>("itemOwners")) ?? {};
        await store.setMeta("itemOwners", { ...owners, [id]: owner });
      }
      return this.now();
    },

    async disconnect(id: string) {
      const ids = (await store.getMeta<string[]>("itemIds")) ?? [];
      await store.setMeta(
        "itemIds",
        ids.filter((item) => item !== id),
      );
      await pluggy?.removeItem(id).catch((error: unknown) => {
        if (!(error instanceof PluggyError && error.status === 404)) throw error;
      });
      const { db } = store;
      const owned = db
        .select({ id: t.accounts.id })
        .from(t.accounts)
        .where(eq(t.accounts.connectionId, id));
      await db.batch([
        db.delete(t.transactions).where(inArray(t.transactions.accountId, owned)),
        db.delete(t.bills).where(inArray(t.bills.accountId, owned)),
        db.delete(t.accounts).where(eq(t.accounts.connectionId, id)),
        db.delete(t.holdings).where(eq(t.holdings.connectionId, id)),
        db.delete(t.connections).where(eq(t.connections.id, id)),
      ]);
      store.changed();
    },
  };
}

export type Sync = ReturnType<typeof createSync>;
