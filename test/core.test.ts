import { describe, expect, test } from "bun:test";
import { applyCommand } from "../src/core/apply.ts";
import { aportesFor, assetFromText } from "../src/core/aportes.ts";
import {
  classify,
  findCardRefunds,
  findReimbursements,
  matchesText,
  merchantName,
  pairTransfers,
} from "../src/core/classify.ts";
import { addMonths, diffMonths, shiftDate } from "../src/core/dates.ts";
import { learnLevel, project, steadyLevel, type PlanInput } from "../src/core/forecast.ts";
import { projectSeries, theilSen } from "../src/core/outlook.ts";
import { parsePayslip, summarizePayslips, type Payslip } from "../src/core/payslips.ts";
import { trimOutliers, view } from "../src/core/view.ts";
import { DEFAULT_SETTINGS } from "../src/server/store.ts";
import {
  assetOf,
  capitalMarket,
  cholesky,
  goalAmount,
  investPlan,
  optimize,
  portfolioVol,
  simulate,
  withdrawalRateOf,
} from "../src/core/invest.ts";
import { changepoints, mannKendall } from "../src/core/stats.ts";
import { parseDate, parseDeel, parseStatement } from "../src/core/importers.ts";
import { statementsFor, usualBill } from "../src/core/cards.ts";
import { insights } from "../src/core/insights.ts";
import { brl, brlCompact, parseMoney } from "../src/core/money.ts";
import { plannedStates } from "../src/core/planned.ts";
import { detectRecurring, trackRecurring, upcoming } from "../src/core/recurring.ts";
import type {
  Account,
  Assumptions,
  Bill,
  Market,
  Recurring,
  Snapshot,
  Transaction,
} from "../src/core/types.ts";

const tx = (patch: Partial<Transaction>): Transaction => ({
  id: crypto.randomUUID(),
  accountId: "a",
  date: "2026-12-01",
  amount: -1000,
  raw: "",
  merchant: "",
  category: "other",
  kind: "expense",
  pending: false,
  installment: null,
  billId: null,
  note: null,
  edited: false,
  ...patch,
});

describe("money", () => {
  test("reads Brazilian and US amounts", () => {
    expect(parseMoney("1.234,56")).toBe(123_456);
    expect(parseMoney("1,234.56")).toBe(123_456);
    expect(parseMoney("R$ 20")).toBe(2_000);
    expect(parseMoney("-35,9")).toBe(-3_590);
    expect(parseMoney("1.500")).toBe(150_000);
    expect(parseMoney("abc")).toBeNull();
  });
  test("formats with a real minus sign", () => {
    expect(brl(-123_456)).toBe("−R$ 1.234,56");
    expect(brlCompact(1_820_000)).toBe("R$ 18,2 mil");
    expect(brlCompact(140_000_000)).toBe("R$ 1,4 mi");
  });
});

describe("dates", () => {
  test("month arithmetic", () => {
    expect(addMonths("2026-12", 1)).toBe("2027-01");
    expect(diffMonths("2026-12", "2028-03")).toBe(15);
    expect(shiftDate("2026-01-31", 1)).toBe("2026-02-28");
  });
  test("parses common statement dates", () => {
    expect(parseDate("20/12/2026")).toBe("2026-12-20");
    expect(parseDate("2026-12-20")).toBe("2026-12-20");
    expect(parseDate("20/12/26")).toBe("2026-12-20");
    expect(parseDate("Dec 20, 2026")).toBe("2026-12-20");
  });
});

describe("classify", () => {
  test("cleans merchant names", () => {
    expect(merchantName("COMPRA CARTAO - IFOOD *IFOOD")).toMatch(/ifood/i);
    expect(merchantName("PIX ENVIADO - MARIA SILVA")).not.toMatch(/pix/i);
  });
  test("salary from Deel is income", () => {
    const result = classify({
      raw: "TED RECEBIDA DEEL INC",
      amount: 1_800_000,
      accountType: "checking",
    });
    expect(result.kind).toBe("income");
    expect(result.category).toBe("salary");
  });
  test("known merchants get a category", () => {
    expect(
      classify({ raw: "IFOOD *RESTAURANTE", amount: -5_000, accountType: "credit" }).category,
    ).toBe("dining");
    expect(classify({ raw: "NETFLIX.COM", amount: -5_590, accountType: "credit" }).category).toBe(
      "subscriptions",
    );
  });
  test("card bill payments are transfers, not spending", () => {
    expect(
      classify({ raw: "PAGAMENTO FATURA CARTAO", amount: -200_000, accountType: "checking" }).kind,
    ).toBe("transfer");
  });
  test("investments are not spending", () => {
    expect(classify({ raw: "APLICACAO CDB", amount: -100_000, accountType: "checking" }).kind).toBe(
      "investment",
    );
  });
  test("a rule wins over the built-in list", () => {
    const rule = { id: "r", match: "ifood", category: "groceries" as const, kind: null };
    expect(
      classify({ raw: "IFOOD MERCADO", amount: -5_000, accountType: "credit" }, [rule]).category,
    ).toBe("groceries");
  });
  test("pairs a transfer between two of your accounts", () => {
    const out = tx({
      id: "out",
      accountId: "c6",
      date: "2026-12-05",
      amount: -500_000,
      raw: "PIX ENVIADO FULANO",
      kind: "expense",
    });
    const into = tx({
      id: "in",
      accountId: "inter",
      date: "2026-12-05",
      amount: 500_000,
      raw: "PIX RECEBIDO FULANO",
      kind: "income",
    });
    expect([...pairTransfers([out, into])].sort()).toEqual(["in", "out"]);
    const stranger = tx({
      id: "x",
      accountId: "inter",
      date: "2026-12-30",
      amount: 500_000,
      raw: "PIX RECEBIDO",
    });
    expect(pairTransfers([out, stranger]).size).toBe(0);
  });
});

describe("importers", () => {
  test("Inter style CSV with separate columns", () => {
    const csv =
      "Data Lançamento;Descrição;Valor;Saldo\n01/12/2026;Pix enviado: Padaria;-12,50;100,00\n02/12/2026;Pix recebido: Deel;1.000,00;1.100,00\n";
    const rows = parseStatement(csv);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ date: "2026-12-01", amount: -1_250 });
    expect(rows[1]?.amount).toBe(100_000);
  });
  test("card CSV flips purchases to money out", () => {
    const rows = parseStatement("date,title,amount\n2026-12-03,Uber,23.90\n", true);
    expect(rows[0]?.amount).toBe(-2_390);
  });
  test("OFX", () => {
    const ofx =
      "<OFX><STMTTRN><DTPOSTED>20261210<TRNAMT>-45.90<FITID>1<MEMO>SPOTIFY</STMTTRN></OFX>";
    expect(parseStatement(ofx)).toEqual([
      expect.objectContaining({ date: "2026-12-10", amount: -4_590, raw: "SPOTIFY" }),
    ]);
  });
  test("the same file gives the same ids", () => {
    const csv = "Data;Descrição;Valor\n01/12/2026;Café;-5,00\n01/12/2026;Café;-5,00\n";
    const first = parseStatement(csv).map((row) => row.id);
    expect(parseStatement(csv).map((row) => row.id)).toEqual(first);
    expect(new Set(first).size).toBe(2);
  });
  test("Deel payments CSV", () => {
    const csv =
      "Payment date,Description,Amount,Currency,Fee,Status\n2026-11-28,Invoice 12,3500.00,USD,5.00,Paid\n2026-11-29,Invoice 13,10,USD,0,Cancelled\n";
    expect(parseDeel(csv)).toEqual([
      expect.objectContaining({ date: "2026-11-28", gross: 350_000, fee: 500, currency: "USD" }),
    ]);
  });
});

describe("recurring", () => {
  const monthly = (merchant: string, amount: number, months: number, from = "2026-06-10") =>
    Array.from({ length: months }, (_, index) =>
      tx({
        date: shiftDate(from, index),
        amount: -amount,
        raw: merchant.toUpperCase(),
        merchant,
        category: "subscriptions",
      }),
    );

  test("finds a steady monthly charge", () => {
    const found = detectRecurring(monthly("Spotify", 2_190, 7), [], "2026-12-15");
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ cadence: "monthly", amount: 2_190, next: "2027-01-10" });
  });
  test("ignores spending with changing totals", () => {
    const groceries = [3_000, 12_000, 4_500, 9_000, 2_000].map((amount, index) =>
      tx({
        date: shiftDate("2026-07-03", index),
        amount: -amount,
        merchant: "Carrefour",
        raw: "CARREFOUR",
      }),
    );
    expect(detectRecurring(groceries, [], "2026-12-15")).toHaveLength(0);
  });
  test("tracks next date and a price rise", () => {
    const charges = [
      ...monthly("Netflix", 5_590, 4, "2026-08-17"),
      tx({ date: "2026-12-17", amount: -7_190, raw: "NETFLIX", merchant: "Netflix" }),
    ];
    const item: Recurring = {
      id: "n",
      name: "Netflix",
      kind: "subscription",
      amount: 7_190,
      cadence: "monthly",
      nextDate: null,
      endDate: null,
      category: "subscriptions",
      owner: "me",
      match: "netflix",
      status: "active",
      essential: false,
      note: null,
      source: "manual",
    };
    const [state] = trackRecurring([item], charges.toReversed(), "2026-12-20");
    expect(state?.next).toBe("2027-01-17");
    expect(state?.change).toMatchObject({ from: 5_590, to: 7_190 });
  });
});

const assumptions: Assumptions = {
  incomeGrowth: 5,
  investShare: 100,
  equityShare: 0,
  cdiMultiple: 100,
  taxOnGains: 15,
  incomeRisk: 10,
  gapMonths: 3,
  variableSpend: null,
  reserveMonths: 6,
};
const market: Market = {
  asOf: null,
  live: false,
  cdi: 13.65,
  selic: 13.75,
  ipca12m: 4.8,
  usd: 5.6,
  focus: { selic: [], ipca: [], usd: [] },
};
const input = (patch: Partial<PlanInput> = {}): PlanInput => ({
  startMonth: "2026-12",
  months: 120,
  cash: 1_000_000,
  invested: 5_000_000,
  income: 1_800_000,
  fixed: 400_000,
  yearly: Array.from({ length: 12 }, () => 0),
  ending: [],
  variable: 500_000,
  variableCv: 0.15,
  share: 1,
  events: [],
  assumptions,
  market,
  ...patch,
});

describe("forecast", () => {
  test("bands are ordered and the median grows with a surplus", () => {
    const result = project(input());
    for (const band of result.bands) {
      expect(band.p10).toBeLessThanOrEqual(band.p50);
      expect(band.p50).toBeLessThanOrEqual(band.p90);
    }
    expect(result.final.p50).toBeGreaterThan(6_000_000 + 9_00_000 * 12 * 5);
    expect(result.finalReal.p50).toBeLessThan(result.final.p50);
  });
  test("more income never hurts", () => {
    expect(project(input({ income: 2_200_000 })).final.p50).toBeGreaterThan(
      project(input()).final.p50,
    );
  });
  test("spending more than you earn runs out", () => {
    expect(project(input({ income: 300_000, months: 240 })).ruin).toBeGreaterThan(0.9);
  });
  test("chance of reaching a target rises over time", () => {
    const result = project(input(), { target: 50_000_000 });
    expect(result.reach.at(-1)).toBeGreaterThan(result.reach[12] ?? 1);
    expect(result.eta).not.toBeNull();
  });
  test("a target in today's money is reached later than the same number in future reais", () => {
    const nominal = project(input(), { target: 50_000_000 });
    const real = project(input(), { target: 50_000_000, real: true });
    expect(real.eta).not.toBeNull();
    expect(real.eta as number).toBeGreaterThan(nominal.eta as number);
    // Where it says half the futures made it, the median in today's money has made it too.
    const band = real.real.find((item) => item.index >= (real.eta as number));
    expect(band?.p50).toBeGreaterThanOrEqual(50_000_000 * 0.97);
  });
  test("is deterministic, so two scenarios differ only by the decision", () => {
    expect(project(input()).final.p50).toBe(project(input()).final.p50);
  });
  test("a pause takes the salary out of its months only", () => {
    const calm = { ...assumptions, incomeRisk: 0 };
    const steady = { months: 6, variableCv: 0.02, invested: 0, assumptions: calm };
    const extras = Array.from({ length: 12 }, () => 0);
    const usual = project(input(steady)).final.p50;
    const pause = { from: 1, until: 3, amount: 1_800_000, extras };
    const lost = usual - project(input({ ...steady, pause })).final.p50;
    // Three salaries, plus a little for raises and the interest they would have earned.
    expect(lost).toBeGreaterThan(3 * 1_800_000);
    expect(lost).toBeLessThan(3 * 1_800_000 * 1.08);
    const over = { ...pause, from: -3, until: -1 };
    expect(project(input({ ...steady, pause: over })).final.p50).toBe(usual);
  });
  test("cash with a day to be invested earns from then on, and never more than there is", () => {
    const base = { months: 12, cash: 10_000_000, invested: 0 };
    const end = (transfers: PlanInput["transfers"]) =>
      project(input({ ...base, transfers })).final.p50;
    const now = end([{ index: 0, amount: 10_000_000 }]);
    expect(now).toBeGreaterThan(end([{ index: 6, amount: 10_000_000 }]));
    expect(end([{ index: 6, amount: 10_000_000 }])).toBeGreaterThan(end([]));
    expect(end([{ index: 0, amount: 90_000_000 }])).toBe(now);
  });
  test("learnLevel follows a flat history and reports its error", () => {
    const level = learnLevel([500_000, 520_000, 480_000, 510_000, 495_000, 505_000]);
    expect(Math.abs(level.level - 500_000)).toBeLessThan(20_000);
    expect(level.error).not.toBeNull();
    expect(learnLevel([]).level).toBe(0);
  });
});

describe("applyCommand", () => {
  const base = {
    accounts: [{ id: "a", type: "credit" }],
    transactions: [
      tx({ id: "1", raw: "IFOOD 1", merchant: "iFood", category: "dining" }),
      tx({ id: "2", raw: "IFOOD 2", merchant: "iFood", category: "travel", edited: true }),
    ],
    rules: [],
  } as unknown as Snapshot;
  test("a new rule recategorizes everything except hand edits", () => {
    const next = applyCommand(base, {
      type: "rule.add",
      id: "r",
      match: "iFood",
      category: "groceries",
      kind: null,
    });
    expect(next.transactions.map((item) => item.category)).toEqual(["groceries", "travel"]);
    expect(next.rules[0]?.match).toBe("ifood");
  });
  test("a category change marks the transaction as edited", () => {
    const next = applyCommand(base, { type: "tx.update", id: "1", category: "groceries" });
    expect(next.transactions[0]).toMatchObject({ category: "groceries", edited: true });
  });
});

const slipText = (reference: string, lines: string, totals: string) => `Recibo de Pagamento
Referência Folha Fls
LÍQUIDO A RECEBER
EXEMPLO SERVICOS LTDA
CNPJ: 00.000.000/0001-00 ${reference} 1/1
FULANO DE TAL
${lines}
TOTAL DE PROVENTOS TOTAL DE DESCONTOS ${totals}
Recibo de Pagamento
TOTAL DE PROVENTOS 1,00 1,00 1,00`;

describe("payslips", () => {
  const regular = slipText(
    "OUTUBRO/2026 MENSAL",
    "SALARIO  30,00    10.000,00 INSS MES       900,00\nIRRF MES     1.500,00",
    "10.000,00     2.400,00\n   7.600,00Feliz Aniversário\n   10.000,00     9.000,00    10.000,00     800,00    8.000,00",
  );
  test("reads gross, taxes, net and FGTS from the first copy", () => {
    expect(parsePayslip(regular, "eu")).toMatchObject({
      month: "2026-10",
      kind: "salary",
      employer: "EXEMPLO SERVICOS LTDA",
      gross: 1_000_000,
      inss: 90_000,
      irrf: 150_000,
      net: 760_000,
      fgts: 80_000,
      baseSalary: 1_000_000,
      advances: 0,
      owner: "eu",
    });
  });
  test("vacation advances count as money received that month", () => {
    const vacation = slipText(
      "NOVEMBRO/2026 MENSAL",
      "SALARIO  30,00    20.000,00 INSS MES       900,00\nDESC AD FER     8.000,00",
      "20.000,00     8.900,00\n   11.100,00\n   10.000,00     9.000,00    20.000,00     1.600,00    8.000,00",
    );
    const slip = parsePayslip(vacation) as Payslip;
    expect(slip.advances).toBe(800_000);
    expect(slip.otherDeductions).toBe(0);
    const summary = summarizePayslips([parsePayslip(regular) as Payslip, slip], "2026-12-20");
    expect(summary.typical).toBe(760_000);
    // 11.100 + 8.000 received, minus a normal 7.600 month.
    expect(summary.extras[10]).toBe(1_150_000);
  });
  test("text that is not a payslip is ignored", () => {
    expect(parsePayslip("Fatura do cartão\nTotal 1.000,00")).toBeNull();
  });
});

describe("card refunds", () => {
  const raw = "LOJA EXEMPLO     SAO PAULO  BRA";
  const cards = new Set(["a"]);
  const refund = (patch: Partial<Transaction>) =>
    tx({ id: "r", date: "2026-11-20", amount: 2_900, kind: "transfer", raw, ...patch });
  const bought = tx({ id: "p", date: "2026-11-10", amount: -3_000, raw, category: "shopping" });

  test("a refund the bank calls a payment points to its latest purchase", () => {
    const older = tx({ id: "o", date: "2026-10-10", amount: -900, raw });
    const txs = [bought, older, refund({ raw: "Loja Exemplo Sao Paulo Bra" })];
    expect([...findCardRefunds(txs, cards, new Set())]).toEqual([["r", bought]]);
  });
  test("payments, edits, other accounts and pairs that cancel out stay as they are", () => {
    const none = (patch: Partial<Transaction>, on = cards, paired = new Set<string>()) =>
      expect(findCardRefunds([bought, refund(patch)], on, paired).size).toBe(0);
    none({ raw: "PAGAMENTO ON LINE" });
    none({ edited: true });
    none({ accountId: "b" }, new Set(["a", "b"]));
    none({}, new Set());
    none({}, cards, new Set(["r"]));
  });
});

describe("model", () => {
  test("a charge and its same-day reversal cancel out", () => {
    const charge = tx({ id: "c", accountId: "c6", amount: -756_000, raw: "BANCO INTER SA" });
    const back = tx({
      id: "b",
      accountId: "c6",
      amount: 756_000,
      raw: "BANCO INTER SA",
      kind: "income",
    });
    expect([...pairTransfers([charge, back])].sort()).toEqual(["b", "c"]);
    const later = tx({
      id: "l",
      accountId: "c6",
      amount: 756_000,
      raw: "SALARIO",
      date: "2026-12-20",
    });
    expect(pairTransfers([charge, later]).size).toBe(0);
  });
  test("match text accepts alternatives", () => {
    expect(matchesText("ted recebida acme tecnologia", "deel|acme")).toBe(true);
    expect(matchesText("pix enviado", "deel|acme")).toBe(false);
    expect(matchesText("anything", "|")).toBe(false);
  });
  test("a month's income splits into salary and who sent the rest, adding up to the total", () => {
    const snapshot = {
      today: "2026-12-20",
      settings: { ...DEFAULT_SETTINGS, people: [{ id: "me", name: "Fulano" }], me: "me" },
      accounts: [{ id: "a", type: "checking", owner: "me", balance: 0, hidden: false }],
      transactions: [
        tx({ id: "s", amount: 900_000, kind: "income", category: "salary", merchant: "Acme" }),
        tx({ id: "p1", amount: 20_000, kind: "income", category: "income", merchant: "Pix Ana" }),
        tx({ id: "p2", amount: 5_000, kind: "income", category: "income", merchant: "Pix Ana" }),
        tx({ id: "x", amount: -30_000, category: "dining", merchant: "iFood" }),
      ],
      holdings: [],
      recurring: [],
      payslips: [],
      events: [],
    } as unknown as Snapshot;
    const month = view(snapshot, "all").monthMap.get("2026-12");
    expect(month?.salary).toBe(900_000);
    expect(month?.otherIncome.get("Pix Ana")).toBe(25_000);
    expect(month?.income).toBe(925_000);
    expect(month?.spent).toBe(30_000);
  });
  test("an outlier month is trimmed to the edge of the normal range", () => {
    const { used, capped } = trimOutliers([100, 110, 95, 105, 102, 400]);
    expect(capped).toEqual([false, false, false, false, false, true]);
    expect(used[5]).toBeLessThan(200);
    // Mostly empty series are left alone.
    expect(trimOutliers([0, 0, 0, 500, 0]).used).toEqual([0, 0, 0, 500, 0]);
  });
  test("the steady level does not chase one recent month", () => {
    const flat = [100, 100, 100, 100, 100, 100, 100, 100];
    expect(steadyLevel([...flat, 200]).level).toBeLessThan(learnLevel([...flat, 200]).level + 1);
    expect(steadyLevel(flat).level).toBeCloseTo(100);
  });
  test("category outlook follows a trend but damps it", () => {
    expect(theilSen([10, 20, 30, 40, 50])).toBe(10);
    expect(theilSen([10, 20, 30, 40, 500])).toBe(10);
    const { points } = projectSeries([100, 110, 120, 130, 140, 150], 6);
    const last = points.at(-1) as { p10: number; p50: number; p90: number };
    expect(last.p50).toBeGreaterThan(points[0]?.p50 ?? 0);
    expect(last.p50).toBeLessThan(150 + 6 * 10);
    expect(last.p10).toBeLessThanOrEqual(last.p50);
    expect(last.p90).toBeGreaterThanOrEqual(last.p50);
  });
});

describe("reimbursements", () => {
  test("money a person sends back after you paid them lowers spending instead of counting as income", () => {
    const txs = [
      tx({
        id: "out",
        date: "2026-11-02",
        amount: -250_000,
        merchant: "Beltrana Souza",
        category: "housing",
      }),
      tx({
        id: "back",
        date: "2026-12-05",
        amount: 120_000,
        kind: "income",
        category: "income",
        merchant: "Beltrana Souza",
        raw: "Pix recebido - Beltrana Souza",
      }),
      tx({
        id: "stranger",
        date: "2026-12-06",
        amount: 50_000,
        kind: "income",
        category: "income",
        merchant: "Ciclano Lima",
        raw: "Pix recebido - Ciclano Lima",
      }),
      tx({
        id: "salary",
        date: "2026-12-05",
        amount: 900_000,
        kind: "income",
        category: "salary",
        merchant: "Beltrana Souza",
        raw: "Pix recebido - Beltrana Souza",
      }),
    ];
    const found = findReimbursements(txs);
    expect([...found.entries()]).toEqual([["back", "housing"]]);
  });
  test("companies and hand edits are never reimbursements", () => {
    const txs = [
      tx({ id: "out", date: "2026-11-02", amount: -10_000, merchant: "Acme Tecnologia" }),
      tx({
        id: "in",
        date: "2026-12-05",
        amount: 10_000,
        kind: "income",
        category: "income",
        merchant: "Acme Tecnologia",
        raw: "Pix recebido - Acme Tecnologia",
      }),
      tx({ id: "out2", date: "2026-11-02", amount: -10_000, merchant: "Beltrana Souza" }),
      tx({
        id: "edited",
        date: "2026-12-05",
        amount: 10_000,
        kind: "income",
        category: "income",
        merchant: "Beltrana Souza",
        raw: "Pix recebido - Beltrana Souza",
        edited: true,
      }),
    ];
    expect(findReimbursements(txs).size).toBe(0);
  });
  test("a card returning a credit balance pairs with the deposit a week later", () => {
    const txs = [
      tx({
        id: "card",
        accountId: "card",
        date: "2026-10-15",
        amount: -156_139,
        raw: "DEVOLUCAO SALDO CREDOR",
      }),
      tx({
        id: "bank",
        accountId: "bank",
        date: "2026-10-23",
        amount: 156_139,
        kind: "income",
        raw: "Ressarcimento - pagamento cartão",
      }),
      // An ordinary Pix a week apart is not a pair.
      tx({ id: "p1", accountId: "card", date: "2026-10-01", amount: -5_000, raw: "Pix enviado" }),
      tx({
        id: "p2",
        accountId: "bank",
        date: "2026-10-09",
        amount: 5_000,
        kind: "income",
        raw: "Pix recebido",
      }),
    ];
    expect([...pairTransfers(txs)].sort()).toEqual(["bank", "card"]);
  });
});

describe("monthly investing", () => {
  const snapshot = (transactions: Transaction[], aportes = DEFAULT_SETTINGS.aportes) =>
    ({
      today: "2026-12-20",
      demo: false,
      settings: {
        ...DEFAULT_SETTINGS,
        people: [{ id: "me", name: "Fulano" }],
        investor: { profile: "moderado", birthYear: 1995, retireAge: 60 },
        aportes,
      },
      market,
      accounts: [{ id: "a", type: "checking", owner: "me", balance: 20_000_000, hidden: false }],
      transactions,
      holdings: [],
      recurring: [],
      payslips: [],
      events: [],
      goals: [],
    }) as unknown as Snapshot;
  const checklist = (state: Snapshot) => {
    const current = view(state, "all");
    return aportesFor(current, investPlan(current, state), state.settings);
  };
  test("reads the class from the bank text", () => {
    expect(assetFromText("APLICACAO CDB LIQUIDEZ DIARIA")).toBe("pos");
    expect(assetFromText("Tesouro IPCA+ 2035")).toBe("ipca");
    expect(assetFromText("COMPRA IVVB11")).toBe("global");
    expect(assetFromText("Transferência para corretora")).toBeNull();
  });
  test("splits the chosen amount and checks off what reached the investments", () => {
    const aportes = {
      monthly: 1_000_000,
      since: "2026-12",
      done: { "2026-12": ["global" as const] },
    };
    const state = snapshot(
      [
        tx({ id: "s", date: "2026-12-05", amount: 1_800_000, kind: "income", category: "salary" }),
        tx({
          id: "i",
          date: "2026-12-06",
          amount: -900_000,
          kind: "investment",
          raw: "Aplicacao CDB",
        }),
      ],
      aportes,
    );
    const result = checklist(state);
    expect(result.amount).toBe(1_000_000);
    expect(result.chosen).toBe(true);
    expect(result.salaryDay).toBe("2026-12-05");
    const sum = result.items.reduce((total, item) => total + item.amount, 0);
    expect(Math.abs(sum - 1_000_000)).toBeLessThan(10);
    expect(result.applied).toBe(900_000);
    expect(result.items.find((item) => item.id === "global")?.done).toBe(true);
  });
  test("flags last month only once you follow the routine", () => {
    const old = [
      tx({ id: "s", date: "2026-11-05", amount: 1_800_000, kind: "income", category: "salary" }),
    ];
    const off = checklist(snapshot(old, { monthly: 1_000_000, since: null, done: {} }));
    expect(off.missed).toBeNull();
    const on = checklist(snapshot(old, { monthly: 1_000_000, since: "2026-11", done: {} }));
    expect(on.missed).toEqual({ month: "2026-11", planned: 1_000_000, applied: 0 });
  });
  test("a passive income goal asks for what pays it from the real return", () => {
    const cm = capitalMarket(market, "2026-12-20");
    const rate = withdrawalRateOf(cm);
    expect(rate).toBeGreaterThanOrEqual(0.035);
    expect(rate).toBeLessThanOrEqual(0.06);
    const goal = {
      id: "g",
      name: "Renda",
      kind: "income" as const,
      target: 650_000,
      targetDate: "2031-12-01",
      saved: 0,
      share: 100,
      moves: [],
      createdAt: "2026-12-20",
    };
    expect(Math.abs(goalAmount(goal, cm) - (650_000 * 12) / rate)).toBeLessThanOrEqual(50_000);
    expect(goalAmount({ ...goal, kind: "networth" }, cm)).toBe(650_000);
  });
});

describe("card bills", () => {
  const account = { id: "a", type: "credit", dueDate: null } as unknown as Account;
  const bill = (dueDate: string, total: number): Bill => ({
    id: `b-${dueDate}`,
    accountId: "a",
    dueDate,
    closeDate: null,
    total,
    minimum: null,
  });
  const buy = (date: string, amount: number, patch: Partial<Transaction> = {}) =>
    tx({ date, amount: -amount, ...patch });
  const pay = (date: string, amount: number) => tx({ date, amount, kind: "transfer" });
  const months = (card: ReturnType<typeof statementsFor>) =>
    Object.fromEntries(card.statements.map((item) => [item.month, item.spent]));

  test("learns the closing day from past bills and applies it to the open one", () => {
    // Due on the 10th and closing on the 3rd: a purchase on the 2nd is still in.
    const past = ["2026-10", "2026-11", "2026-12"].flatMap((month) => {
      const billId = `b-${month}-10`;
      return [
        buy(`${addMonths(month, -1)}-03`, 1_000, { billId }),
        buy(`${month}-02`, 2_000, { billId }),
      ];
    });
    const bills = ["2026-10-10", "2026-11-10", "2026-12-10"].map((due) => bill(due, 3_000));
    const recent = [buy("2026-12-20", 500), buy("2027-01-02", 700), buy("2027-01-03", 900)];
    const card = statementsFor(account, [...past, ...recent], bills, "2027-01-02");
    expect(card.open.month).toBe("2027-01");
    expect(card.open.due).toBe("2027-01-10");
    expect(card.open.from).toBe("2026-12-03");
    expect(card.open.until).toBe("2027-01-02");
    expect(months(card)).toEqual({
      "2026-10": 3_000,
      "2026-11": 3_000,
      "2026-12": 3_000,
      "2027-01": 1_200,
      "2027-02": 900,
    });
    expect(usualBill(card, "2027-01")).toBe(3_000);
  });
  test("later installments keep their own date and fall on their own bill", () => {
    // This bank dates them on the 5th, after the bill stopped taking purchases on the 2nd.
    const bills = ["2026-11-10", "2026-12-10"].map((due) => bill(due, 1_500));
    const txs = [
      buy("2026-10-03", 500, { billId: "b-2026-11-10" }),
      buy("2026-11-02", 500, { billId: "b-2026-11-10" }),
      buy("2026-11-05", 500, { billId: "b-2026-11-10", installment: "2/4" }),
      buy("2026-11-03", 500, { billId: "b-2026-12-10" }),
      buy("2026-12-02", 500, { billId: "b-2026-12-10" }),
      buy("2026-12-05", 500, { billId: "b-2026-12-10", installment: "3/4" }),
      buy("2026-12-05", 800),
      buy("2027-01-05", 500, { installment: "4/4" }),
    ];
    const card = statementsFor(account, txs, bills, "2026-12-25");
    expect(months(card)).toEqual({ "2026-11": 1_500, "2026-12": 1_500, "2027-01": 1_300 });
    expect(card.open.installments).toBe(500);
  });
  test("tells paid, waiting and unseen payments apart", () => {
    const bills = ["2026-10-10", "2026-11-10", "2026-12-28"].map((due) => bill(due, 10_000));
    const txs = [
      buy("2026-09-20", 10_000, { billId: "b-2026-10-10" }),
      buy("2026-10-20", 10_000, { billId: "b-2026-11-10" }),
      buy("2026-12-10", 10_000, { billId: "b-2026-12-28" }),
      pay("2026-10-09", 10_000),
    ];
    const status = (list: Transaction[]) =>
      statementsFor(account, list, bills, "2026-12-25").statements.map((item) => item.status);
    expect(status(txs).slice(0, 3)).toEqual(["paid", "unpaid", "closed"]);
    expect(status([...txs, pay("2026-11-10", 4_000)])[1]).toBe("unpaid");
    expect(status([...txs, pay("2026-11-10", 10_000)])[1]).toBe("paid");
  });
  test("without bills from the bank, payments give the closing day away", () => {
    // Due on the 14th. Only a bill running from the 5th to the 4th adds up to what was paid.
    const due = { ...account, dueDate: "2027-01-14" } as Account;
    const txs = [
      buy("2026-08-11", 2_270),
      buy("2026-08-13", 198),
      pay("2026-09-09", 2_468),
      buy("2026-09-05", 198),
      tx({ date: "2026-09-12", amount: 78 }),
      buy("2026-09-22", 409),
      pay("2026-10-05", 529),
      buy("2026-10-05", 651),
      buy("2026-10-17", 110),
      pay("2026-11-06", 761),
      buy("2026-12-05", 44),
    ];
    const card = statementsFor(due, txs, [], "2026-12-25");
    expect(card.dates).toBe("guess");
    expect(card.open).toMatchObject({ from: "2026-12-05", until: "2027-01-04", total: 44 });
    expect(months(card)).toMatchObject({ "2026-09": 2_468, "2026-10": 529, "2026-11": 761 });
    const status = card.statements.slice(0, 3).map((item) => item.status);
    expect(status).toEqual(["paid", "paid", "paid"]);
    // Nothing paid yet: fall back to what banks usually do.
    const fresh = statementsFor(due, [buy("2026-12-05", 44)], [], "2026-12-25");
    expect(fresh.open.until).toBe("2027-01-06");
  });
  test("a reversed purchase is neither spending nor a payment", () => {
    const txs = [
      buy("2026-11-10", 5_000),
      pay("2026-12-05", 5_000),
      tx({ date: "2026-12-13", amount: -900, kind: "transfer" }),
      tx({ date: "2026-12-13", amount: 900, kind: "transfer" }),
    ];
    const dates = { closeDay: 3, dueDay: 10 };
    const { open, statements } = statementsFor(account, txs, [], "2026-12-25", dates);
    expect(statements[0]).toMatchObject({ month: "2026-12", status: "paid", paid: 5_000 });
    expect(open.spent).toBe(0);
  });
  test("your dates place each purchase, and without any date the calendar month does", () => {
    const txs = [buy("2026-11-27", 100), buy("2026-11-28", 200), buy("2026-12-25", 300)];
    // Closes on the 28th for a bill due on the 5th of the next month.
    const yours = statementsFor(account, txs, [], "2026-12-25", { closeDay: 28, dueDay: 5 });
    expect(yours.dates).toBe("yours");
    expect(months(yours)).toEqual({ "2026-12": 100, "2027-01": 500 });
    const none = statementsFor(account, txs, [], "2026-12-25");
    expect(none.dates).toBe("none");
    expect(none.open.due).toBeNull();
    expect(months(none)).toEqual({ "2026-11": 300, "2026-12": 300 });
  });
});

describe("between jobs", () => {
  const slip = (month: string): Payslip => ({
    id: month,
    month,
    kind: "salary",
    owner: "me",
    employer: "EMPRESA LTDA",
    baseSalary: 2_400_000,
    gross: 2_400_000,
    inss: 95_000,
    irrf: 500_000,
    otherDeductions: 0,
    advances: 0,
    net: 1_800_000,
    fgts: 192_000,
  });
  const snapshot = (patch: Partial<Snapshot["settings"]>, transactions: Transaction[] = []) =>
    ({
      today: "2026-12-25",
      settings: { ...DEFAULT_SETTINGS, people: [{ id: "me", name: "Fulano" }], ...patch },
      market,
      connections: [],
      accounts: [{ id: "a", type: "checking", owner: "me", balance: 16_400_000, hidden: false }],
      transactions,
      holdings: [],
      recurring: [],
      payslips: ["2026-08", "2026-09", "2026-10", "2026-11"].map(slip),
      events: [],
      goals: [],
    }) as unknown as Snapshot;
  const pause = (from: string, until: string) => ({ salaryPause: { owner: "me", from, until } });
  const planned = {
    id: "p",
    name: "CDB",
    amount: 16_000_000,
    date: "2027-01-18",
    owner: "me",
    done: false,
  };

  test("a paused salary leaves this month but a normal month keeps it", () => {
    const now = view(snapshot(pause("2026-12", "2027-03")), "all").plan;
    expect(now.income).toBe(1_800_000);
    expect(now.incomeNow).toBe(0);
    expect(view(snapshot(pause("2027-01", "2027-03")), "all").plan.incomeNow).toBe(1_800_000);
    expect(view(snapshot(pause("2026-08", "2026-11")), "all").plan.pause).toBeNull();
  });
  test("a paused salary is not promised in the next days, but the next one after it is", () => {
    const item = (patch: Partial<Recurring>): Recurring => ({
      id: "x",
      name: "x",
      kind: "bill",
      amount: 100_000,
      cadence: "monthly",
      nextDate: "2027-01-05",
      endDate: null,
      category: "other",
      owner: "me",
      match: "",
      status: "active",
      essential: false,
      note: null,
      source: "manual",
      ...patch,
    });
    const states = trackRecurring(
      [
        item({ id: "pay", kind: "income", owner: "me" }),
        item({ id: "hers", kind: "income", owner: "her" }),
        item({ id: "rent", owner: "me" }),
      ],
      [],
      "2026-12-25",
    );
    const { salaryPause } = pause("2027-01", "2027-01");
    const ids = (days: number) =>
      upcoming(states, "2026-12-25", days, salaryPause).map((next) => next.id);
    expect(ids(14).toSorted()).toEqual(["hers:2027-01-05", "rent:2027-01-05"]);
    expect(ids(45)).toContain("pay:2027-02-05");
  });
  test("without a salary nothing new is invested and the money stays liquid", () => {
    const aportes = { monthly: 1_000_000, since: null, done: {} };
    const plan = (state: Snapshot) => investPlan(view(state, "all"), state);
    const working = plan(snapshot({ aportes }));
    const paused = plan(snapshot({ aportes, ...pause("2026-12", "2027-03") }));
    expect(working.monthly).toBe(1_000_000);
    expect(working.pgbl).not.toBeNull();
    expect(paused.monthly).toBe(0);
    expect(paused.pgbl).toBeNull();
    expect(paused.moves[0]?.id).toBe("pause");
  });
  test("a month without salary is never a missed contribution", () => {
    const aportes = { monthly: 1_000_000, since: "2026-10", done: {} };
    const missed = (patch: Partial<Snapshot["settings"]>) => {
      const state = snapshot({ aportes, ...patch });
      const current = view(state, "all");
      return aportesFor(current, investPlan(current, state), state.settings).missed;
    };
    expect(missed({})?.month).toBe("2026-11");
    expect(missed(pause("2026-10", "2026-11"))).toBeNull();
  });
  test("a planned investment settles when the money reaches it, one deposit per plan", () => {
    const invest = (date: string, amount: number) => tx({ date, amount, kind: "investment" });
    const small = { ...planned, id: "s", amount: 2_000_000 };
    const done = (txs: Transaction[]) =>
      plannedStates([planned, small], txs, "2027-01-25").map((state) => state.done);
    expect(done([])).toEqual([false, false]);
    expect(done([invest("2027-01-18", -16_000_000)])).toEqual([true, false]);
    expect(done([invest("2027-01-18", -16_000_000), invest("2027-01-19", -2_000_000)])).toEqual([
      true,
      true,
    ]);
    // Long before the day, or money coming back, is something else.
    expect(done([invest("2027-01-02", -16_000_000), invest("2027-01-18", 16_000_000)])).toEqual([
      false,
      false,
    ]);
  });
  test("reminds before, on and after the day, instead of calling the money idle", () => {
    const ids = (today: string, patch = {}) => {
      const state = { ...snapshot({ planned: [{ ...planned, ...patch }] }), today };
      return insights(state, view(state, "all"));
    };
    const find = (list: ReturnType<typeof ids>) => list.find((item) => item.id === "planned:p");
    expect(find(ids("2026-12-25"))?.tone).toBe("info");
    expect(find(ids("2027-01-18"))?.tone).toBe("act");
    expect(find(ids("2027-01-20"))?.tone).toBe("warn");
    expect(ids("2026-12-25").some((item) => item.id === "idle")).toBe(false);
    expect(find(ids("2027-01-20", { done: true }))).toBeUndefined();
    expect(ids("2027-01-20", { done: true }).some((item) => item.id === "idle")).toBe(true);
  });
});

describe("investment plan", () => {
  const cm = capitalMarket(market, "2026-12-20");
  test("the covariance is a valid one", () => {
    expect(() => cholesky(cm.cov)).not.toThrow();
  });
  test("optimal mixes add up to 100% and keep the risky share", () => {
    for (const share of [0, 0.25, 0.55, 0.85]) {
      const weights = optimize(cm, share, 4, 24);
      expect(weights.reduce((sum, value) => sum + value, 0)).toBeCloseTo(1, 6);
      expect(weights[2]! + weights[3]! + weights[4]!).toBeCloseTo(share, 1);
      expect(weights.every((value) => value >= 0)).toBe(true);
    }
  });
  test("more risk means more expected swing", () => {
    expect(portfolioVol(cm, optimize(cm, 0.8, 4, 24))).toBeGreaterThan(
      portfolioVol(cm, optimize(cm, 0.2, 4, 24)),
    );
  });
  test("idle cash loses to inflation and the same draws are used for every choice", () => {
    const only = [1, 0, 0, 0, 0];
    const [idle, safe] = simulate({
      cm,
      monthly: 0,
      months: 24,
      paths: 50,
      target: null,
      mixes: [
        { sleeves: [{ amount: 100_000, weights: only, idle: true }], into: 0 },
        { sleeves: [{ amount: 100_000, weights: only }], into: 0 },
      ],
    });
    expect(idle!.p50).toBeLessThan(100_000);
    expect(safe!.p50).toBeGreaterThan(100_000);
  });
  test("holdings fall into the right class", () => {
    expect(assetOf({ name: "IVVB11", type: "ETF", rateType: null })).toBe("global");
    expect(assetOf({ name: "BOVA11", type: "ETF", rateType: null })).toBe("br");
    expect(assetOf({ name: "Tesouro IPCA+ 2035", type: "FIXED_INCOME", rateType: "IPCA" })).toBe(
      "ipca",
    );
    expect(assetOf({ name: "CDB Inter", type: "FIXED_INCOME", rateType: "CDI" })).toBe("pos");
  });
});

describe("statistics", () => {
  test("finds a change of level and ignores noise", () => {
    const steady = [100, 104, 97, 101, 99, 103, 98, 102, 100, 101];
    expect(changepoints(steady)).toEqual([0]);
    const jump = [100, 104, 97, 101, 99, 160, 158, 163, 157, 161];
    expect(changepoints(jump)).toEqual([0, 5]);
  });
  test("Mann–Kendall tells a trend from a wobble", () => {
    expect(mannKendall([1, 2, 3, 4, 5, 6, 7, 8]).p).toBeLessThan(0.01);
    expect(mannKendall([3, 1, 4, 1, 5, 2, 6, 2]).p).toBeGreaterThan(0.1);
  });
});
