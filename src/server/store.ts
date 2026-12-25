import { asc, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { getColumns } from "drizzle-orm/utils";
import type { SQLiteTable } from "drizzle-orm/sqlite-core";
import { applyRule } from "../core/apply.ts";
import type { Command } from "../core/commands.ts";
import { todayIn } from "../core/dates.ts";
import type { Market, Payslip, Settings, Snapshot, Transaction } from "../core/types.ts";
import type { Db } from "./db/client.ts";
import * as t from "./db/schema.ts";
import { FALLBACK_MARKET } from "./market.ts";

export const DEFAULT_SETTINGS: Settings = {
  people: [{ id: "me", name: "Me" }],
  me: "me",
  assumptions: {
    incomeGrowth: 5,
    investShare: 100,
    equityShare: 0,
    cdiMultiple: 100,
    taxOnGains: 15,
    incomeRisk: 10,
    gapMonths: 3,
    variableSpend: null,
    reserveMonths: 6,
  },
  budgets: {},
  saveFirst: 0,
  deel: { match: "deel", currency: "USD", amount: null },
  autoLockMinutes: 30,
  ignoredMonths: [],
  repeatMonths: [],
  investor: { profile: "moderado", birthYear: null, retireAge: 65 },
  aportes: { monthly: null, since: null, done: {} },
  salaryPause: null,
  planned: [],
  cards: {},
};

export interface StoreFlags {
  demo: boolean;
  bankReady: boolean;
  today?: string;
}

/** Sets every column except the key to the incoming value, for upserts. */
export function excluded(table: SQLiteTable, keep: string[] = []): Record<string, SQL> {
  const entries = Object.entries(getColumns(table)).filter(
    ([key]) => key !== "id" && key !== "key" && !keep.includes(key),
  );
  return Object.fromEntries(
    entries.map(([key, column]) => [key, sql.raw(`excluded."${column.name}"`)]),
  );
}

export const chunk = <T>(list: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(list.length / size) }, (_, index) =>
    list.slice(index * size, (index + 1) * size),
  );

export class Store {
  syncing = false;
  private body: Promise<{ plain: string; gzip: Uint8Array<ArrayBuffer> }> | null = null;
  private bodyDay = "";
  private listeners = new Set<() => void>();

  constructor(
    readonly db: Db,
    readonly flags: StoreFlags,
  ) {}

  onChange(listener: () => void) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** Drops the cached snapshot and tells open tabs to refresh. */
  changed() {
    this.body = null;
    for (const listener of this.listeners) listener();
  }

  /**
   * Notices writes from another process on the same database file, like the MCP server, and
   * refreshes open tabs. SQLite bumps `data_version` only for changes made by other connections.
   */
  watchExternal(every = 2_000) {
    let last: number | null = null;
    const check = async () => {
      const [row] = await this.db.all<{ data_version: number }>(sql`PRAGMA data_version`);
      const version = row?.data_version ?? null;
      if (last !== null && version !== last) this.changed();
      last = version;
    };
    const timer = setInterval(() => void check().catch(() => {}), every);
    void check().catch(() => {});
    return () => clearInterval(timer);
  }

  get today() {
    return this.flags.today ?? todayIn();
  }

  async getMeta<T>(key: string): Promise<T | null> {
    const [row] = await this.db.select().from(t.meta).where(eq(t.meta.key, key));
    return row ? (row.value as T) : null;
  }

  async setMeta(key: string, value: unknown) {
    await this.db
      .insert(t.meta)
      .values({ key, value })
      .onConflictDoUpdate({ target: t.meta.key, set: { value } });
  }

  async settings(): Promise<Settings> {
    const saved = await this.getMeta<Partial<Settings>>("settings");
    return {
      ...DEFAULT_SETTINGS,
      ...saved,
      assumptions: { ...DEFAULT_SETTINGS.assumptions, ...saved?.assumptions },
      deel: { ...DEFAULT_SETTINGS.deel, ...saved?.deel },
      investor: { ...DEFAULT_SETTINGS.investor, ...saved?.investor },
      aportes: { ...DEFAULT_SETTINGS.aportes, ...saved?.aportes },
    };
  }

  async snapshot(): Promise<Snapshot> {
    const { db } = this;
    const [
      metaRows,
      connections,
      accounts,
      transactions,
      bills,
      holdings,
      rules,
      recurring,
      goals,
      events,
      deelPayments,
      payslips,
    ] = await db.batch([
      db
        .select()
        .from(t.meta)
        .where(inArray(t.meta.key, ["market", "lastSyncAt"])),
      db.select().from(t.connections).orderBy(asc(t.connections.name)),
      db.select().from(t.accounts).orderBy(asc(t.accounts.institution), asc(t.accounts.name)),
      db.select().from(t.transactions).orderBy(desc(t.transactions.date), asc(t.transactions.id)),
      db.select().from(t.bills).orderBy(asc(t.bills.dueDate)),
      db.select().from(t.holdings).orderBy(desc(t.holdings.balance)),
      db.select().from(t.rules).orderBy(desc(t.rules.createdAt)),
      db.select().from(t.recurring).orderBy(asc(t.recurring.name)),
      db.select().from(t.goals).orderBy(asc(t.goals.targetDate)),
      db.select().from(t.events).orderBy(asc(t.events.month)),
      db.select().from(t.deelPayments).orderBy(desc(t.deelPayments.date)),
      db.select().from(t.payslips).orderBy(asc(t.payslips.month)),
    ]);
    const extra = new Map(metaRows.map((row) => [row.key, row.value]));
    return {
      today: this.today,
      demo: this.flags.demo,
      bankReady: this.flags.bankReady,
      syncing: this.syncing,
      lastSyncAt: (extra.get("lastSyncAt") as number | undefined) ?? null,
      settings: await this.settings(),
      market: (extra.get("market") as Market | undefined) ?? FALLBACK_MARKET,
      connections,
      accounts: accounts.map(({ ...account }) => account),
      transactions,
      bills,
      holdings: holdings.map(({ connectionId: _connectionId, ...holding }) => holding),
      rules: rules.map(({ createdAt: _createdAt, ...rule }) => rule),
      recurring,
      goals,
      events,
      deelPayments,
      payslips,
    };
  }

  /** The snapshot as JSON, built once and reused until something changes or the day turns. */
  json() {
    if (!this.body || this.bodyDay !== this.today) {
      this.bodyDay = this.today;
      const pending = this.snapshot().then((snapshot) => {
        const plain = JSON.stringify(snapshot);
        return { plain, gzip: Bun.gzipSync(plain, { level: 6 }) };
      });
      pending.catch(() => {
        if (this.body === pending) this.body = null;
      });
      this.body = pending;
    }
    return this.body;
  }

  async run(command: Command) {
    const { db } = this;
    switch (command.type) {
      case "tx.update": {
        const { category, kind, note } = command;
        const changed = category !== undefined || kind !== undefined;
        if (!changed && note === undefined) break;
        await db
          .update(t.transactions)
          .set({ category, kind, note, ...(changed ? { edited: true } : {}) })
          .where(eq(t.transactions.id, command.id));
        break;
      }
      case "rule.add": {
        const { type: _, ...rule } = command;
        const [accounts, before] = await db.batch([
          db.select().from(t.accounts),
          db.select().from(t.transactions),
        ]);
        const after = applyRule(rule, before, accounts);
        await db
          .insert(t.rules)
          .values({ ...rule, createdAt: Date.now() })
          .onConflictDoUpdate({ target: t.rules.id, set: excluded(t.rules) });
        await this.saveTransactions(after.filter((tx, index) => tx !== before[index]));
        break;
      }
      case "rule.remove":
        await db.delete(t.rules).where(eq(t.rules.id, command.id));
        break;
      case "recurring.save":
        await db
          .insert(t.recurring)
          .values(command.value)
          .onConflictDoUpdate({ target: t.recurring.id, set: excluded(t.recurring) });
        break;
      case "recurring.remove":
        await db.delete(t.recurring).where(eq(t.recurring.id, command.id));
        break;
      case "goal.save":
        await db
          .insert(t.goals)
          .values({ ...command.value, share: Math.round(command.value.share) })
          .onConflictDoUpdate({ target: t.goals.id, set: excluded(t.goals) });
        break;
      case "goal.remove":
        await db.delete(t.goals).where(eq(t.goals.id, command.id));
        break;
      case "event.save":
        await db
          .insert(t.events)
          .values(command.value)
          .onConflictDoUpdate({ target: t.events.id, set: excluded(t.events) });
        break;
      case "event.remove":
        await db.delete(t.events).where(eq(t.events.id, command.id));
        break;
      case "settings.save":
        await this.setMeta("settings", { ...(await this.settings()), ...command.value });
        break;
      case "account.update": {
        const { type: _, id, ...changes } = command;
        if (Object.keys(changes).length === 0) break;
        await db.update(t.accounts).set(changes).where(eq(t.accounts.id, id));
        break;
      }
      case "account.add":
        await db.insert(t.accounts).values({
          id: command.id,
          source: "manual",
          name: command.name,
          institution: "Manual",
          type: command.accountType,
          balance: command.balance,
          owner: command.owner,
        });
        break;
      case "account.remove": {
        // Bank accounts come back on the next sync, so only local ones can be deleted.
        const [account] = await db.select().from(t.accounts).where(eq(t.accounts.id, command.id));
        if (!account || account.source === "pluggy") break;
        await db.batch([
          db.delete(t.transactions).where(eq(t.transactions.accountId, command.id)),
          db.delete(t.accounts).where(eq(t.accounts.id, command.id)),
        ]);
        break;
      }
      case "holding.save":
        await db
          .insert(t.holdings)
          .values({ ...command.value, source: "manual" })
          .onConflictDoUpdate({
            target: t.holdings.id,
            set: excluded(t.holdings, ["source", "connectionId"]),
          });
        break;
      case "holding.remove":
        await db.delete(t.holdings).where(eq(t.holdings.id, command.id));
        break;
      case "connection.update":
        await db.batch([
          db
            .update(t.connections)
            .set({ owner: command.owner })
            .where(eq(t.connections.id, command.id)),
          db
            .update(t.accounts)
            .set({ owner: command.owner })
            .where(eq(t.accounts.connectionId, command.id)),
          db
            .update(t.holdings)
            .set({ owner: command.owner })
            .where(eq(t.holdings.connectionId, command.id)),
        ]);
        await this.setMeta("itemOwners", {
          ...(await this.getMeta<Record<string, string>>("itemOwners")),
          [command.id]: command.owner,
        });
        break;
      case "payslip.remove":
        await db.delete(t.payslips).where(eq(t.payslips.id, command.id));
        break;
    }
    this.changed();
  }

  /** Saves payslips. The same payslip read twice keeps one row. */
  async savePayslips(rows: Payslip[]) {
    const statements = chunk(rows, 100).map((part) =>
      this.db
        .insert(t.payslips)
        .values(part)
        .onConflictDoUpdate({ target: t.payslips.id, set: excluded(t.payslips) }),
    );
    const [first, ...rest] = statements;
    if (first) await this.db.batch([first, ...rest]);
  }

  async saveTransactions(rows: Transaction[]) {
    const statements = chunk(rows, 200).map((part) =>
      this.db
        .insert(t.transactions)
        .values(part)
        .onConflictDoUpdate({ target: t.transactions.id, set: excluded(t.transactions) }),
    );
    const [first, ...rest] = statements;
    if (first) await this.db.batch([first, ...rest]);
  }
}
