import { z } from "zod";
import { CATEGORY_IDS } from "./categories.ts";
import { fold } from "./classify.ts";

const id = z.string().min(1).max(120);
const name = z.string().trim().min(1).max(120);
const cents = z.number().int().min(-1e13).max(1e13);
const positive = z.number().int().min(0).max(1e13);
const day = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/);
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
const categoryId = z.enum(CATEGORY_IDS);
const kind = z.enum(["expense", "income", "transfer", "investment"]);
const accountType = z.enum(["checking", "savings", "credit", "cash"]);

export const recurringSchema = z.object({
  id,
  name,
  kind: z.enum(["income", "bill", "subscription"]),
  amount: positive,
  cadence: z.enum(["weekly", "monthly", "yearly"]),
  nextDate: day.nullable(),
  endDate: day.nullable(),
  category: categoryId,
  owner: id,
  match: z.string().max(120).transform(fold),
  status: z.enum(["active", "paused", "canceled"]),
  essential: z.boolean(),
  note: z.string().max(500).nullable(),
  source: z.enum(["sheet", "detected", "manual"]),
});

const goalSchema = z.object({
  id,
  name,
  kind: z.enum(["networth", "save", "income"]),
  target: positive,
  targetDate: day,
  saved: positive,
  share: z.number().min(0).max(100),
  moves: z.array(id).max(60),
  createdAt: day,
});

const settingsPatchSchema = z
  .object({
    people: z.array(z.object({ id, name })).min(1).max(6),
    me: id,
    assumptions: z.object({
      incomeGrowth: z.number().min(-50).max(100),
      investShare: z.number().min(0).max(100),
      equityShare: z.number().min(0).max(100),
      cdiMultiple: z.number().min(0).max(200),
      taxOnGains: z.number().min(0).max(50),
      incomeRisk: z.number().min(0).max(90),
      gapMonths: z.number().min(1).max(24),
      variableSpend: positive.nullable(),
      reserveMonths: z.number().min(0).max(36),
    }),
    budgets: z.partialRecord(categoryId, positive),
    saveFirst: positive,
    deel: z.object({
      match: z.string().max(80),
      currency: z.string().length(3),
      amount: positive.nullable(),
    }),
    autoLockMinutes: z.number().int().min(0).max(1440),
    ignoredMonths: z.array(month).max(240),
    repeatMonths: z.array(month).max(240),
    investor: z.object({
      profile: z.enum(["conservador", "moderado", "arrojado"]),
      birthYear: z.number().int().min(1920).max(2020).nullable(),
      retireAge: z.number().int().min(35).max(90),
    }),
    aportes: z.object({
      monthly: positive.nullable(),
      since: month.nullable(),
      done: z
        .record(month, z.array(z.enum(["pos", "ipca", "fii", "br", "global"])).max(5))
        .refine((value) => Object.keys(value).length <= 240, "Meses demais"),
    }),
    salaryPause: z
      .object({ owner: id, from: month, until: month })
      .refine((value) => value.from <= value.until, "O fim vem antes do começo")
      .nullable(),
    planned: z
      .array(z.object({ id, name, amount: positive, date: day, owner: id, done: z.boolean() }))
      .max(60),
    cards: z.record(
      id,
      z.object({ closeDay: z.int().min(1).max(31), dueDay: z.int().min(1).max(31) }),
    ),
  })
  .partial();

const holdingSchema = z.object({
  id,
  name,
  institution: z.string().max(120),
  type: z.string().min(1).max(40),
  balance: positive,
  cost: positive.nullable(),
  rate: z.number().min(0).max(1000).nullable(),
  rateType: z.string().max(20).nullable(),
  dueDate: day.nullable(),
  owner: id,
});

export const commandSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("tx.update"),
    id,
    category: categoryId.optional(),
    kind: kind.optional(),
    note: z.string().max(500).nullable().optional(),
  }),
  z.object({
    type: z.literal("rule.add"),
    id,
    match: z.string().min(2).max(120).transform(fold),
    category: categoryId,
    kind: kind.nullable(),
  }),
  z.object({ type: z.literal("rule.remove"), id }),
  z.object({ type: z.literal("recurring.save"), value: recurringSchema }),
  z.object({ type: z.literal("recurring.remove"), id }),
  z.object({ type: z.literal("goal.save"), value: goalSchema }),
  z.object({ type: z.literal("goal.remove"), id }),
  z.object({
    type: z.literal("event.save"),
    value: z.object({ id, name, month, amount: cents }),
  }),
  z.object({ type: z.literal("event.remove"), id }),
  z.object({ type: z.literal("settings.save"), value: settingsPatchSchema }),
  z.object({
    type: z.literal("account.update"),
    id,
    name: name.optional(),
    owner: id.optional(),
    hidden: z.boolean().optional(),
    balance: cents.optional(),
  }),
  z.object({ type: z.literal("account.add"), id, name, accountType, balance: cents, owner: id }),
  z.object({ type: z.literal("account.remove"), id }),
  z.object({ type: z.literal("holding.save"), value: holdingSchema }),
  z.object({ type: z.literal("holding.remove"), id }),
  z.object({ type: z.literal("connection.update"), id, owner: id }),
  z.object({ type: z.literal("payslip.remove"), id }),
]);

export type Command = z.infer<typeof commandSchema>;
