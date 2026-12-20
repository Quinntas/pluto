import { describe, expect, test } from "bun:test";
import { applyCommand } from "../src/core/apply.ts";
import { classify, matchesText, merchantName, pairTransfers } from "../src/core/classify.ts";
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
  optimize,
  portfolioVol,
  simulate,
} from "../src/core/invest.ts";
import { changepoints, mannKendall } from "../src/core/stats.ts";
import { parseDate, parseDeel, parseStatement } from "../src/core/importers.ts";
import { brl, brlCompact, parseMoney } from "../src/core/money.ts";
import { detectRecurring, trackRecurring } from "../src/core/recurring.ts";
import type { Assumptions, Market, Recurring, Snapshot, Transaction } from "../src/core/types.ts";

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
  test("is deterministic, so two scenarios differ only by the decision", () => {
    expect(project(input()).final.p50).toBe(project(input()).final.p50);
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
