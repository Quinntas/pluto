import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";
import type {
  AccountType,
  Cadence,
  CategoryId,
  Goal,
  Recurring,
  Source,
  TxKind,
} from "../../core/types.ts";
import type { PayslipKind } from "../../core/payslips.ts";

/** Money is always integer cents. Dates are `YYYY-MM-DD` text. */

export const meta = sqliteTable("meta", {
  key: text().primaryKey(),
  value: text({ mode: "json" }).$type<unknown>().notNull(),
});

export const sessions = sqliteTable("sessions", {
  id: text().primaryKey(),
  createdAt: integer("created_at").notNull(),
  lastSeen: integer("last_seen").notNull(),
});

export const connections = sqliteTable("connections", {
  id: text().primaryKey(),
  name: text().notNull(),
  status: text().notNull(),
  error: text(),
  lastSyncAt: integer("last_sync_at"),
  bankUpdatedAt: text("bank_updated_at"),
  consentExpiresAt: text("consent_expires_at"),
  owner: text().notNull(),
});

export const accounts = sqliteTable("accounts", {
  id: text().primaryKey(),
  connectionId: text("connection_id"),
  source: text().$type<Source>().notNull(),
  name: text().notNull(),
  institution: text().notNull(),
  type: text().$type<AccountType>().notNull(),
  last4: text(),
  balance: integer().notNull(),
  creditLimit: integer("credit_limit"),
  dueDate: text("due_date"),
  owner: text().notNull(),
  hidden: integer({ mode: "boolean" }).notNull().default(false),
});

export const transactions = sqliteTable(
  "transactions",
  {
    id: text().primaryKey(),
    accountId: text("account_id").notNull(),
    date: text().notNull(),
    amount: integer().notNull(),
    raw: text().notNull(),
    merchant: text().notNull(),
    category: text().$type<CategoryId>().notNull(),
    kind: text().$type<TxKind>().notNull(),
    pending: integer({ mode: "boolean" }).notNull().default(false),
    installment: text(),
    billId: text("bill_id"),
    note: text(),
    edited: integer({ mode: "boolean" }).notNull().default(false),
  },
  (table) => [
    index("transactions_date_idx").on(table.date),
    index("transactions_account_date_idx").on(table.accountId, table.date),
  ],
);

export const bills = sqliteTable("bills", {
  id: text().primaryKey(),
  accountId: text("account_id").notNull(),
  dueDate: text("due_date").notNull(),
  closeDate: text("close_date"),
  total: integer().notNull(),
  minimum: integer(),
});

export const holdings = sqliteTable("holdings", {
  id: text().primaryKey(),
  connectionId: text("connection_id"),
  source: text().$type<Source>().notNull(),
  name: text().notNull(),
  institution: text().notNull(),
  type: text().notNull(),
  balance: integer().notNull(),
  cost: integer(),
  rate: real(),
  rateType: text("rate_type"),
  dueDate: text("due_date"),
  owner: text().notNull(),
});

export const rules = sqliteTable("rules", {
  id: text().primaryKey(),
  match: text().notNull(),
  category: text().$type<CategoryId>().notNull(),
  kind: text().$type<TxKind>(),
  createdAt: integer("created_at").notNull(),
});

export const recurring = sqliteTable("recurring", {
  id: text().primaryKey(),
  name: text().notNull(),
  kind: text().$type<Recurring["kind"]>().notNull(),
  amount: integer().notNull(),
  cadence: text().$type<Cadence>().notNull(),
  nextDate: text("next_date"),
  endDate: text("end_date"),
  category: text().$type<CategoryId>().notNull(),
  owner: text().notNull(),
  match: text().notNull(),
  status: text().$type<Recurring["status"]>().notNull(),
  essential: integer({ mode: "boolean" }).notNull(),
  note: text(),
  source: text().$type<Recurring["source"]>().notNull(),
});

export const goals = sqliteTable("goals", {
  id: text().primaryKey(),
  name: text().notNull(),
  kind: text().$type<Goal["kind"]>().notNull(),
  target: integer().notNull(),
  targetDate: text("target_date").notNull(),
  saved: integer().notNull(),
  share: integer().notNull(),
  moves: text({ mode: "json" }).$type<string[]>().notNull(),
  createdAt: text("created_at").notNull(),
});

export const events = sqliteTable("events", {
  id: text().primaryKey(),
  name: text().notNull(),
  month: text().notNull(),
  amount: integer().notNull(),
});

export const deelPayments = sqliteTable("deel_payments", {
  id: text().primaryKey(),
  date: text().notNull(),
  description: text().notNull(),
  currency: text().notNull(),
  gross: integer().notNull(),
  fee: integer().notNull(),
  received: integer(),
});

export const payslips = sqliteTable("payslips", {
  id: text().primaryKey(),
  month: text().notNull(),
  kind: text().$type<PayslipKind>().notNull(),
  employer: text().notNull(),
  gross: integer().notNull(),
  inss: integer().notNull(),
  irrf: integer().notNull(),
  otherDeductions: integer("other_deductions").notNull(),
  net: integer().notNull(),
  advances: integer().notNull(),
  fgts: integer().notNull(),
  baseSalary: integer("base_salary").notNull(),
  owner: text().notNull(),
});
