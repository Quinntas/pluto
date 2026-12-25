/** Starts a separate copy with invented data, so the app can be shown without showing your money. */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { classify, pairTransfers } from "../src/core/classify.ts";
import {
  addDays,
  addMonths,
  dayOf,
  daysInMonth,
  monthOf,
  shiftDate,
  todayIn,
} from "../src/core/dates.ts";
import type { Account, Bill, Payslip, Recurring, Transaction } from "../src/core/types.ts";
import { openDb, ROOT } from "../src/server/db/client.ts";
import * as t from "../src/server/db/schema.ts";
import { Auth } from "../src/server/auth.ts";
import { Store } from "../src/server/store.ts";

const path = join(ROOT, "data", "demo.db");
for (const suffix of ["", "-wal", "-shm"]) rmSync(path + suffix, { force: true });

const today = todayIn();
const thisMonth = monthOf(today);
let state = 7;
const random = () => {
  state = (state * 48271) % 2147483647;
  return state / 2147483647;
};
const between = (low: number, high: number) => Math.round((low + random() * (high - low)) * 100);
const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)] as T;

const account = (
  value: Pick<Account, "id" | "name" | "institution" | "type" | "owner"> & Partial<Account>,
) => ({
  connectionId: value.institution === "C6 Bank" ? "demo-c6" : "demo-inter",
  source: "pluggy" as const,
  last4: null,
  balance: 0,
  creditLimit: null,
  dueDate: null,
  hidden: false,
  ...value,
});
const accounts: Account[] = [
  account({
    id: "c6",
    name: "C6 Conta corrente",
    institution: "C6 Bank",
    type: "checking",
    owner: "alex",
    last4: "8841",
  }),
  account({
    id: "inter",
    name: "Inter Conta corrente",
    institution: "Inter",
    type: "checking",
    owner: "alex",
    last4: "2207",
  }),
  account({
    id: "card",
    name: "Inter Gold",
    institution: "Inter",
    type: "credit",
    owner: "alex",
    last4: "5512",
    creditLimit: 1_200_000,
    dueDate: shiftDate(`${thisMonth}-10`, 1),
  }),
  account({
    id: "carbon",
    name: "C6 Carbon",
    institution: "C6 Bank",
    type: "credit",
    owner: "alex",
    last4: "3090",
    creditLimit: 800_000,
    dueDate: shiftDate(`${thisMonth}-12`, 1),
  }),
  account({
    id: "bia",
    name: "Nubank",
    institution: "Nubank",
    type: "checking",
    owner: "bia",
    last4: "0913",
  }),
];

const txs: Transaction[] = [];
const bills: Bill[] = [];
const types = new Map(accounts.map((item) => [item.id, item.type]));
function add(
  accountId: string,
  date: string,
  amount: number,
  raw: string,
  installment: string | null = null,
) {
  // Banks list the installments of the next months ahead of time.
  if (date > today && !installment) return;
  txs.push({
    id: `demo-${txs.length}`,
    accountId,
    date,
    amount,
    raw,
    ...classify({ raw, amount, accountType: types.get(accountId) ?? "checking" }),
    pending: accountId === "card" && date >= addDays(today, -1),
    installment,
    billId: null,
    note: null,
    edited: false,
  });
}

const FOOD = [
  "IFD*IFOOD SAO PAULO",
  "PADARIA SANTA CLARA",
  "RESTAURANTE SABOR MINEIRO",
  "BURGER KING BRASIL",
  "IFD*IFOOD SAO PAULO",
  "CAFE DO PONTO",
];
const MARKET = ["SUPERMERCADO BH", "CARREFOUR HIPER", "HORTIFRUTI CENTRAL", "ATACADAO 221"];
const RIDES = [
  "UBER *TRIP HELP.UBER.COM",
  "99APP *99APP",
  "POSTO IPIRANGA BR 040",
  "UBER *TRIP HELP.UBER.COM",
];
const SHOP = [
  "MERCADOLIVRE*3PRODUTOS",
  "AMAZON BR",
  "SHOPEE *LOJA",
  "KABUM COMERCIO",
  "RENNER 112",
];

for (let back = 13; back >= 0; back -= 1) {
  const month = addMonths(thisMonth, -back);
  const last = daysInMonth(month);
  const on = (day: number) => `${month}-${String(Math.min(day, last)).padStart(2, "0")}`;
  const pay = 1_640_000 + between(-600, 900);
  add("c6", on(5), pay, "PIX RECEBIDO - DEEL BRASIL PAGAMENTOS LTDA");
  add("c6", on(6), -1_100_000, "PIX ENVIADO - ALEX MOURA - BANCO INTER");
  add("inter", on(6), 1_100_000, "PIX RECEBIDO - ALEX MOURA - C6");
  add("c6", on(7), -300_000, "APLICACAO CDB C6 LIQUIDEZ DIARIA");
  add("bia", on(1), 520_000, "SALARIO MENSAL");
  add("bia", on(3), -140_000, "PIX ENVIADO - IMOBILIARIA LAR");
  add("inter", on(8), -235_000, "PAGAMENTO DE BOLETO - IMOBILIARIA HORIZONTE ALUGUEL");
  add("inter", on(12), -between(168, 246), "DEBITO AUTOMATICO - CEMIG DISTRIBUICAO");
  add("inter", on(14), -11_990, "DEBITO AUTOMATICO - VIVO FIBRA");
  add("card", on(2), -55_000, "ANTHROPIC CLAUDE MAX");
  add("card", on(17), back <= 1 ? -7_190 : -5_990, "NETFLIX.COM");
  add("card", on(21), -2_390, "SPOTIFY BRASIL");
  add("card", on(9), -2_690, "GOOGLE *YOUTUBEPREMIUM");
  add("card", on(11), -12_990, "SMART FIT ACADEMIA");
  if (back <= 8) add("card", on(19), -9_700, "CURSOR AI POWERED IDE");
  if (month.endsWith("-01") || month.endsWith("-12"))
    add("card", on(1), -17_500, "EXITLAG SOLO ANUAL");
  if (back <= 7)
    add(
      "card",
      on(15),
      -38_990,
      `KABUM COMERCIO ELETRONICO PARCELA ${8 - back}/10`,
      `${8 - back}/10`,
    );
  const carbon = txs
    .filter(
      (tx) =>
        tx.accountId === "carbon" && monthOf(tx.date) === addMonths(month, -1) && tx.amount < 0,
    )
    .reduce((sum, tx) => sum + tx.amount, 0);
  if (carbon) {
    add("c6", on(8), carbon, "PAGAMENTO FATURA CARTAO C6");
    add("carbon", on(8), -carbon, "PAGAMENTO RECEBIDO");
  }
  add("carbon", on(4), -4_990, "AMAZON PRIME BR");
  add("carbon", on(13), -18_900, "POSTO SHELL BR 262");
  if (back % 4 === 0) add("carbon", on(20), -46_500, "DECOLAR.COM");
  if (back === 4) add("card", on(18), -between(1480, 1500), "LATAM AIRLINES BR");
  if (back === 4) add("card", on(22), -between(890, 900), "AIRBNB * HMQ2");
  if (back % 5 === 2) add("inter", on(23), -between(140, 260), "DROGARIA ARAUJO 88");
  if (back % 3 === 0) add("inter", on(25), -between(18, 46), "TARIFA SAQUE BANCO24H");
  if (back === 0) add("inter", on(16), -48_000, "PIX ENVIADO - MARCOS V TEIXEIRA");
  const heat = month.endsWith("-12") ? 1.35 : 1;
  for (let day = 1; day <= last; day += 1) {
    if (random() < 0.5 * heat) add("card", on(day), -between(24, 118), pick(FOOD));
    if (random() < 0.22) add("card", on(day), -between(60, 320), pick(MARKET));
    if (random() < 0.4) add("card", on(day), -between(11, 62), pick(RIDES));
    if (random() < 0.08 * heat) add("card", on(day), -between(45, 390), pick(SHOP));
    if (random() < 0.2) add("bia", on(day), -between(20, 130), pick([...FOOD, ...MARKET]));
  }
  const bill = txs
    .filter(
      (tx) => tx.accountId === "card" && monthOf(tx.date) === addMonths(month, -1) && tx.amount < 0,
    )
    .reduce((sum, tx) => sum + tx.amount, 0);
  if (bill) {
    add("inter", on(10), bill, "PAGAMENTO FATURA CARTAO INTER");
    add("card", on(10), -bill, "PAGAMENTO RECEBIDO");
    if (on(10) <= today) {
      const id = `demo-bill-${month}`;
      bills.push({
        id,
        accountId: "card",
        dueDate: on(10),
        closeDate: on(1),
        total: -bill,
        minimum: Math.round(-bill * 0.15),
      });
      for (const tx of txs)
        if (tx.accountId === "card" && monthOf(tx.date) === addMonths(month, -1)) tx.billId = id;
    }
  }
}
for (const ahead of [1, 2])
  add(
    "card",
    `${addMonths(thisMonth, ahead)}-15`,
    -38_990,
    `KABUM COMERCIO ELETRONICO PARCELA ${8 + ahead}/10`,
    `${8 + ahead}/10`,
  );
const paired = pairTransfers(txs);
for (const tx of txs) {
  if (paired.has(tx.id)) {
    tx.kind = "transfer";
    tx.category = "other";
  }
}
const opening: Record<string, number> = {
  c6: 640_000,
  inter: 910_000,
  card: 0,
  carbon: 0,
  bia: 380_000,
};
for (const item of accounts) {
  item.balance =
    (opening[item.id] ?? 0) +
    txs
      .filter((tx) => tx.accountId === item.id && tx.date <= today)
      .reduce((sum, tx) => sum + tx.amount, 0);
}

const recurring = (
  value: Pick<Recurring, "id" | "name" | "kind" | "amount" | "match" | "category"> &
    Partial<Recurring>,
): Recurring => ({
  cadence: "monthly",
  nextDate: null,
  endDate: null,
  owner: "alex",
  status: "active",
  essential: false,
  note: null,
  source: "manual",
  ...value,
});
const items: Recurring[] = [
  recurring({
    id: "deel",
    name: "Salário (Deel)",
    kind: "income",
    amount: 1_640_000,
    match: "deel",
    category: "salary",
    essential: true,
  }),
  recurring({
    id: "bia-pay",
    name: "Salário da Bia",
    kind: "income",
    amount: 520_000,
    match: "salario mensal",
    category: "salary",
    owner: "bia",
    essential: true,
  }),
  recurring({
    id: "rent",
    name: "Aluguel",
    kind: "bill",
    amount: 235_000,
    match: "imobiliaria horizonte",
    category: "housing",
    essential: true,
  }),
  recurring({
    id: "rent-b",
    name: "Parte da Bia no aluguel",
    kind: "bill",
    amount: 140_000,
    match: "imobiliaria lar",
    category: "housing",
    owner: "bia",
    essential: true,
  }),
  recurring({
    id: "power",
    name: "Luz",
    kind: "bill",
    amount: 21_000,
    match: "cemig",
    category: "utilities",
    essential: true,
  }),
  recurring({
    id: "net",
    name: "Internet",
    kind: "bill",
    amount: 11_990,
    match: "vivo",
    category: "utilities",
    essential: true,
  }),
  recurring({
    id: "claude",
    name: "Claude Max",
    kind: "subscription",
    amount: 55_000,
    match: "claude",
    category: "subscriptions",
    essential: true,
  }),
  recurring({
    id: "netflix",
    name: "Netflix",
    kind: "subscription",
    amount: 7_190,
    match: "netflix",
    category: "subscriptions",
  }),
  recurring({
    id: "youtube",
    name: "YouTube Premium",
    kind: "subscription",
    amount: 2_690,
    match: "youtube",
    category: "subscriptions",
  }),
  recurring({
    id: "spotify",
    name: "Spotify",
    kind: "subscription",
    amount: 2_390,
    match: "spotify",
    category: "subscriptions",
  }),
  recurring({
    id: "exitlag",
    name: "ExitLag",
    kind: "subscription",
    amount: 17_500,
    cadence: "yearly",
    match: "exitlag",
    category: "subscriptions",
  }),
  recurring({
    id: "host",
    name: "Hostinger",
    kind: "subscription",
    amount: 47_990,
    cadence: "yearly",
    nextDate: addDays(today, 24),
    match: "hostinger",
    category: "work",
  }),
];

const holding = (
  id: string,
  name: string,
  institution: string,
  type: string,
  balance: number,
  cost: number,
  rate: number | null,
  rateType: string | null,
  dueDate: string | null,
) => ({
  id,
  connectionId: "demo-c6",
  source: "pluggy" as const,
  name,
  institution,
  type,
  balance,
  cost,
  rate,
  rateType,
  dueDate,
  owner: "alex",
});

const db = await openDb({ url: path });
const store = new Store(db, { demo: true, bankReady: false });
await db.insert(t.accounts).values(accounts);
await store.saveTransactions(txs);
await db.insert(t.bills).values(bills);
await db.insert(t.recurring).values(items);
await db.insert(t.connections).values(
  [
    { id: "demo-c6", name: "C6 Bank" },
    { id: "demo-inter", name: "Inter" },
  ].map((item) => ({
    ...item,
    status: "UPDATED",
    error: null,
    lastSyncAt: Date.now() - 1_900_000,
    bankUpdatedAt: new Date().toISOString(),
    consentExpiresAt: null,
    owner: "alex",
  })),
);
await db
  .insert(t.holdings)
  .values([
    holding(
      "h1",
      "CDB Liquidez Diária",
      "C6 Bank",
      "Fixed income",
      4_512_300,
      4_200_000,
      102,
      "CDI",
      shiftDate(today, 20),
    ),
    holding(
      "h2",
      "LCI 360 dias",
      "Inter",
      "Fixed income",
      2_248_000,
      2_100_000,
      93,
      "CDI",
      shiftDate(today, 5),
    ),
    holding(
      "h3",
      "Tesouro IPCA+ 2035",
      "Inter",
      "Treasury",
      1_386_500,
      1_250_000,
      6.9,
      "IPCA",
      "2035-05-15",
    ),
    holding("h4", "IVVB11", "Inter", "ETFs", 918_700, 760_000, null, null, null),
  ]);
await db.insert(t.goals).values([
  {
    id: "g1",
    name: "Reserva de emergência",
    kind: "save",
    target: 6_000_000,
    targetDate: `${shiftDate(today, 10).slice(0, 7)}-28`,
    saved: 3_100_000,
    share: 35,
    moves: [],
    createdAt: today,
  },
  {
    id: "g2",
    name: "Primeiros R$ 500 mil",
    kind: "networth",
    target: 50_000_000,
    targetDate: `${shiftDate(today, 42).slice(0, 7)}-28`,
    saved: 0,
    share: 100,
    moves: [],
    createdAt: today,
  },
]);
await db
  .insert(t.events)
  .values([
    { id: "e1", name: "Viagem ao Japão", month: addMonths(thisMonth, 9), amount: -2_200_000 },
  ]);
await store.setMeta("settings", {
  people: [
    { id: "alex", name: "Alex" },
    { id: "bia", name: "Bia" },
  ],
  me: "alex",
  budgets: { dining: 110_000, transport: 45_000, shopping: 40_000, groceries: 110_000 },
  deel: { match: "deel", currency: "USD", amount: 300_000 },
  autoLockMinutes: 0,
  ignoredMonths: [],
  repeatMonths: [],
  investor: { profile: "moderado", birthYear: 1994, retireAge: 65 },
});
// Payslips for the last year: a regular salary, vacation with sold days, and the 13th.
const payslips: Payslip[] = Array.from({ length: 12 }, (_, index): Payslip => {
  const month = addMonths(thisMonth, index - 12);
  const base = index < 6 ? 2_200_000 : 2_310_000;
  const vacation = month.endsWith("-07");
  const net = Math.round(base * 0.745);
  return {
    id: `${month}:salary:${net}`,
    month,
    kind: "salary" as const,
    employer: "EXEMPLO TECNOLOGIA LTDA",
    gross: vacation ? base * 1.8 : base,
    inss: 98_807,
    irrf: Math.round(base * 0.2),
    otherDeductions: 3_500,
    net: vacation ? Math.round(net * 0.45) : net,
    advances: vacation ? Math.round(base * 1.18) : 0,
    fgts: Math.round(base * 0.08),
    baseSalary: base,
    owner: "alex",
  };
}).concat(
  [addMonths(thisMonth, -12).slice(0, 4), thisMonth.slice(0, 4)].flatMap((year) => {
    const month = `${year}-12`;
    if (month >= thisMonth || month < addMonths(thisMonth, -12)) return [];
    return [
      <Payslip>{
        id: `${month}:thirteenth:900000`,
        month,
        kind: "thirteenth" as const,
        employer: "EXEMPLO TECNOLOGIA LTDA",
        gross: 2_200_000,
        inss: 98_807,
        irrf: 400_000,
        otherDeductions: 0,
        net: 600_000,
        advances: 1_100_000,
        fgts: 176_000,
        baseSalary: 2_200_000,
        owner: "alex",
      },
    ];
  }),
);
await store.savePayslips(payslips);
await store.setMeta("lastSyncAt", Date.now() - 1_900_000);
await new Auth(store, false).setPassword("demo-demo");
db.close();

console.log(
  `Demo data ready: ${txs.length} transactions up to day ${dayOf(today)}. The password is demo-demo`,
);
if (!process.argv.includes("--only-data")) {
  process.env.PLUTUS_DEMO = "1";
  await import("../src/server/main.ts");
}
