/**
 * Plutus over the Model Context Protocol: the tools an assistant uses to read and organize your
 * finances. One factory serves both ways in: stdio on your machine (src/mcp/server.ts) and the
 * token-protected /mcp endpoint of the running app.
 *
 * Money in answers is in reais with two decimals. Dates are YYYY-MM-DD, months YYYY-MM.
 */
import { McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { aportesFor } from "../core/aportes.ts";
import { cardsFor } from "../core/cards.ts";
import { category, CATEGORY_IDS } from "../core/categories.ts";
import { commandSchema } from "../core/commands.ts";
import { fold } from "../core/classify.ts";
import { addMonths, monthOf } from "../core/dates.ts";
import { project } from "../core/forecast.ts";
import { insights } from "../core/insights.ts";
import { ASSET_IDS, investPlan } from "../core/invest.ts";
import { planGoal } from "../core/moves.ts";
import { outlooks } from "../core/outlook.ts";
import { monthlyCost } from "../core/recurring.ts";
import { stats } from "../core/stats.ts";
import { ALL, type Snapshot } from "../core/types.ts";
import { planInput, view, type View } from "../core/view.ts";
import type { Store } from "../server/store.ts";

const reais = (cents: number) => Math.round(cents) / 100;
const text = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
});

const scopeField = z
  .string()
  .optional()
  .describe('Person id from get_summary.people, or "all" for the whole household. Default: all.');

/** A fresh server with every tool, bound to one store. */
export function createPlutusServer(store: Store): McpServer {
  async function load(scope?: string): Promise<{ snapshot: Snapshot; current: View }> {
    const snapshot = await store.snapshot();
    const known = scope && snapshot.settings.people.some((person) => person.id === scope);
    return { snapshot, current: view(snapshot, known ? scope : ALL) };
  }

  const server = new McpServer(
    { name: "plutus", version: "0.1.0" },
    {
      instructions:
        "Plutus is a personal finance dashboard for a Brazilian household. Start with get_summary. " +
        "Amounts are in reais. Spending excludes transfers and investments. Use run_command to " +
        "change things; every change also shows in the app.",
    },
  );

  server.registerTool(
    "get_summary",
    {
      description:
        "Net worth, cash, card debt, investments, the monthly plan (income by source, bills, " +
        "day-to-day spending, surplus with and without the 13th salary and vacation pay), this " +
        "month's pace, and the alerts the app shows. Also lists people and accounts.",
      inputSchema: z.object({ scope: scopeField }),
    },
    async ({ scope }) => {
      const { snapshot, current } = await load(scope);
      const { plan, pace } = current;
      return text({
        today: snapshot.today,
        scope: current.scope,
        people: snapshot.settings.people,
        me: snapshot.settings.me,
        netWorth: reais(current.netWorth),
        cash: reais(current.cash),
        cardDebt: reais(current.debt),
        invested: reais(current.investedTotal),
        fgtsDeposited: current.pay ? reais(current.pay.fgtsTotal) : null,
        plan: {
          income: reais(plan.income),
          sources: plan.sources.map((item) => ({ ...item, amount: reais(item.amount) })),
          yearlyExtrasByMonth: plan.extras.map(reais),
          billsAndSubscriptions: reais(plan.fixed),
          yearlyRenewalsPerMonth: reais(plan.yearlyReserve),
          dayToDay: reais(plan.variable),
          dayToDayTypicalMissPercent:
            plan.variableError === null ? null : Math.round(plan.variableError * 100),
          surplus: reais(plan.surplus),
          surplusWithYearlyExtras: reais(plan.surplusWithExtras),
          atypicalMonths: snapshot.settings.ignoredMonths,
          atypicalMonthsThatRepeat: plan.yearlySpend.map((item) => ({
            month: item.month,
            extraOverNormal: reais(item.extra),
          })),
          incomeLeftOutUntilAccountsConnect: plan.untracked.map((item) => ({
            owner: item.owner,
            amount: reais(item.amount),
          })),
        },
        salaryPause: snapshot.settings.salaryPause,
        plannedInvestments: current.planned.map(({ item, done }) => ({
          ...item,
          amount: reais(item.amount),
          done,
        })),
        thisMonth: {
          month: current.month,
          spentDayToDay: reais(pace.spent),
          projectedDayToDay: reais(pace.projected),
          billsDue: reais(pace.committed),
          billsStillToCome: reais(pace.committedLeft),
          freeToSpend: reais(pace.free),
          perDayLeft: reais(pace.perDay),
        },
        months: current.months.slice(-13).map((item) => ({
          month: item.month,
          income: reais(item.income),
          spent: reais(item.spent),
          invested: reais(item.invested),
        })),
        accounts: current.accounts.map((account) => ({
          id: account.id,
          name: account.name,
          institution: account.institution,
          type: account.type,
          owner: account.owner,
          balance: reais(account.balance),
        })),
        alerts: insights(snapshot, current).map(({ title, body, tone }) => ({ tone, title, body })),
      });
    },
  );

  server.registerTool(
    "query_transactions",
    {
      description:
        "Find transactions, newest first, with totals. Every filter is optional. Amounts are signed: " +
        "money out is negative.",
      inputSchema: z.object({
        scope: scopeField,
        from: z.string().optional().describe("First day, YYYY-MM-DD"),
        to: z.string().optional().describe("Last day, YYYY-MM-DD"),
        search: z.string().optional().describe("Text in the merchant, bank description or note"),
        category: z.enum(CATEGORY_IDS).optional(),
        kind: z.enum(["expense", "income", "transfer", "investment"]).optional(),
        accountId: z.string().optional(),
        minAbsAmount: z.number().optional().describe("In reais"),
        limit: z.number().int().min(1).max(500).optional().describe("Default 50"),
      }),
    },
    async (input) => {
      const { snapshot, current } = await load(input.scope);
      const needle = input.search ? fold(input.search) : "";
      const accounts = new Map(snapshot.accounts.map((account) => [account.id, account.name]));
      const found = current.txs.filter(
        (tx) =>
          (!input.from || tx.date >= input.from) &&
          (!input.to || tx.date <= input.to) &&
          (!input.category || tx.category === input.category) &&
          (!input.kind || tx.kind === input.kind) &&
          (!input.accountId || tx.accountId === input.accountId) &&
          (input.minAbsAmount === undefined || Math.abs(tx.amount) >= input.minAbsAmount * 100) &&
          (!needle || fold(`${tx.merchant} ${tx.raw} ${tx.note ?? ""}`).includes(needle)),
      );
      const sum = (kind: string) =>
        reais(found.filter((tx) => tx.kind === kind).reduce((total, tx) => total + tx.amount, 0));
      return text({
        count: found.length,
        totals: { expense: sum("expense"), income: sum("income"), transfer: sum("transfer") },
        transactions: found.slice(0, input.limit ?? 50).map((tx) => ({
          id: tx.id,
          date: tx.date,
          future: tx.date > snapshot.today,
          amount: reais(tx.amount),
          merchant: tx.merchant,
          description: tx.raw,
          category: tx.category,
          kind: tx.kind,
          account: accounts.get(tx.accountId) ?? tx.accountId,
          installment: tx.installment,
          note: tx.note,
          salary: current.salaryTxs.has(tx.id),
          editedByUser: tx.edited,
        })),
      });
    },
  );

  server.registerTool(
    "list_card_bills",
    {
      description:
        "Credit cards with their bills (faturas), oldest first, named by the month they are due. " +
        "total is what the bank charged, or the purchases so far on an open bill; spent is purchases " +
        "minus refunds. Pass a month to also get that bill's purchases.",
      inputSchema: z.object({
        scope: scopeField,
        accountId: z.string().optional().describe("One card. Default: all"),
        month: z.string().optional().describe("Month the bill is due, YYYY-MM"),
      }),
    },
    async ({ scope, accountId, month }) => {
      const { snapshot, current } = await load(scope);
      return text(
        cardsFor(snapshot, current)
          .filter((card) => !accountId || card.account.id === accountId)
          .map(({ account, statements, open, dates }) => ({
            accountId: account.id,
            name: account.name,
            institution: account.institution,
            limit: account.creditLimit === null ? null : reais(account.creditLimit),
            openBill: open.month,
            datesFrom: dates,
            bills: statements
              .filter((bill) => !month || bill.month === month)
              .map((bill) => ({
                month: bill.month,
                due: bill.due,
                purchasesFrom: bill.from,
                purchasesUntil: bill.until,
                status: bill.status,
                total: reais(bill.total),
                totalFromBank: bill.official,
                spent: reais(bill.spent),
                installments: reais(bill.installments),
                paid: reais(bill.paid),
                purchases: month
                  ? bill.txs.map((tx) => ({
                      id: tx.id,
                      date: tx.date,
                      amount: reais(-tx.amount),
                      merchant: tx.merchant,
                      category: tx.category,
                      installment: tx.installment,
                    }))
                  : bill.txs.length,
              })),
          })),
      );
    },
  );

  server.registerTool(
    "spending_by_category",
    {
      description: "Spending per category for each month in a range. Excludes transfers.",
      inputSchema: z.object({
        scope: scopeField,
        months: z
          .number()
          .int()
          .min(1)
          .max(36)
          .optional()
          .describe("How many recent months. Default 6"),
      }),
    },
    async ({ scope, months }) => {
      const { current } = await load(scope);
      return text(
        current.months.slice(-(months ?? 6)).map((item) => ({
          month: item.month,
          total: reais(item.spent),
          atypical: current.ignored.has(item.month),
          categories: Object.fromEntries(
            [...item.byCategory.entries()]
              .sort((a, b) => b[1] - a[1])
              .map(([id, value]) => [id, reais(value)]),
          ),
        })),
      );
    },
  );

  server.registerTool(
    "category_outlook",
    {
      description:
        "For each spending category: its normal monthly level, the trend, and a forecast for the " +
        "current and next five months with an 80% range (p10 to p90).",
      inputSchema: z.object({ scope: scopeField }),
    },
    async ({ scope }) => {
      const { current } = await load(scope);
      return text(
        outlooks(current).map((item) => ({
          category: item.id,
          name: category(item.id).name,
          normalPerMonth: reais(item.level),
          trendPerMonth: reais(item.trend),
          shareOfSpending: Math.round(item.share * 1000) / 10,
          spentThisMonth: reais(item.current),
          forecast: item.projection.map((point) => ({
            month: point.month,
            p10: reais(point.p10),
            p50: reais(point.p50),
            p90: reais(point.p90),
          })),
        })),
      );
    },
  );

  server.registerTool(
    "run_forecast",
    {
      description:
        "Monte Carlo projection of net worth. Optional overrides test a decision, like spending " +
        "less or earning more. Returns yearly percentiles and the chance of running out of money.",
      inputSchema: z.object({
        scope: scopeField,
        years: z.number().int().min(1).max(40).optional().describe("Default 10"),
        income: z
          .number()
          .optional()
          .describe("Monthly income in reais, instead of the learned one"),
        dayToDay: z.number().optional().describe("Monthly day-to-day spending in reais"),
        todaysMoney: z.boolean().optional().describe("Adjust for inflation. Default false"),
        target: z
          .number()
          .optional()
          .describe("Net worth target in reais, for the chance of reaching it"),
      }),
    },
    async (input) => {
      const { snapshot, current } = await load(input.scope);
      const months = (input.years ?? 10) * 12;
      const plan = planInput(snapshot, current, months, {
        ...(input.income === undefined ? {} : { income: input.income * 100 }),
        ...(input.dayToDay === undefined ? {} : { variable: input.dayToDay * 100 }),
      });
      const result = project(plan, {
        paths: 800,
        target: input.target === undefined ? undefined : input.target * 100,
        // The target is read in the same money as the table it comes with.
        real: input.todaysMoney === true,
      });
      const bands = input.todaysMoney ? result.real : result.bands;
      return text({
        startMonth: current.month,
        monthlyIncome: reais(plan.income),
        monthlyDayToDay: reais(plan.variable),
        chanceOfRunningOut: Math.round(result.ruin * 1000) / 10,
        targetMedianMonth:
          result.eta === null ? null : input.target ? addMonths(current.month, result.eta) : null,
        byYear: bands
          .filter((band) => band.index % 12 === 0 || band.index === months)
          .map((band) => ({
            month: band.month,
            p10: reais(band.p10),
            p50: reais(band.p50),
            p90: reais(band.p90),
          })),
      });
    },
  );

  server.registerTool(
    "list_recurring",
    {
      description:
        "Bills, subscriptions and income that repeat, with the last charge and next date, plus " +
        "charges that look like subscriptions but are not tracked yet.",
      inputSchema: z.object({ scope: scopeField }),
    },
    async ({ scope }) => {
      const { current } = await load(scope);
      return text({
        tracked: current.recurring.map(({ item, next, lastCharge, change }) => ({
          ...item,
          amount: reais(item.amount),
          perMonth: reais(monthlyCost(item)),
          next,
          lastCharge: lastCharge && { date: lastCharge.date, amount: reais(lastCharge.amount) },
          priceChange: change && {
            date: change.date,
            from: reais(change.from),
            to: reais(change.to),
          },
        })),
        suggested: current.candidates.map((item) => ({
          name: item.name,
          cadence: item.cadence,
          amount: reais(item.amount),
          next: item.next,
          charges: item.charges.length,
        })),
      });
    },
  );

  server.registerTool(
    "list_goals",
    {
      description:
        "Goals with the chance of reaching each one and the monthly amount needed. A goal of kind " +
        "income targets a monthly passive income in today's money; capitalNeeded is what pays it.",
      inputSchema: z.object({ scope: scopeField }),
    },
    async ({ scope }) => {
      const { snapshot, current } = await load(scope);
      return text(
        snapshot.goals.map((goal) => {
          const plan = planGoal(snapshot, current, goal);
          return {
            ...goal,
            target: reais(goal.target),
            ...(goal.kind === "income"
              ? { targetIs: "monthly income, today's money", capitalNeeded: reais(plan.capital) }
              : {}),
            saved: reais(goal.saved),
            status: plan.status,
            chance: Math.round(plan.chance * 100),
            medianMonth: plan.eta === null ? null : addMonths(current.month, plan.eta),
            neededPerMonth: reais(plan.needed),
            contributingPerMonth: reais(plan.contributing),
          };
        }),
      );
    },
  );

  server.registerTool(
    "list_payslips",
    {
      description:
        "Payslips read from PDFs: gross, INSS, income tax, net, advances (vacation, 13th), FGTS. " +
        "Plus the summary the forecast uses.",
      inputSchema: z.object({ scope: scopeField }),
    },
    async ({ scope }) => {
      const { current } = await load(scope);
      const pay = current.pay;
      return text({
        summary: pay && {
          typicalNet: reais(pay.typical),
          yearlyRaisePercent: pay.raise === null ? null : Math.round(pay.raise * 10) / 10,
          yearlyExtrasByMonth: pay.extras.map(reais),
          fgtsDeposited: reais(pay.fgtsTotal),
          taxesLast12Months: reais(pay.taxesLastYear),
        },
        payslips: current.payslips.map((slip) => ({
          id: slip.id,
          month: slip.month,
          kind: slip.kind,
          owner: slip.owner,
          employer: slip.employer,
          baseSalary: reais(slip.baseSalary),
          gross: reais(slip.gross),
          inss: reais(slip.inss),
          incomeTax: reais(slip.irrf),
          otherDeductions: reais(slip.otherDeductions),
          advances: reais(slip.advances),
          net: reais(slip.net),
          fgts: reais(slip.fgts),
        })),
      });
    },
  );

  server.registerTool(
    "run_command",
    {
      description:
        "Changes data through the same validated commands the app uses. Amounts here are in CENTS. " +
        "Common ones: {type:'tx.update', id, category?, kind?, note?}; {type:'rule.add', id, match, " +
        "category, kind:null} to categorize every matching transaction; {type:'settings.save', " +
        "value:{ignoredMonths:['2026-11'], repeatMonths:[]}} to mark atypical months; " +
        "{type:'settings.save', value:{salaryPause:{owner, from:'2027-01', until:'2027-03'}}} for months " +
        "without a salary (null ends it); {type:'settings.save', value:{planned:[{id, name, amount, " +
        "date, owner, done:false}]}} for investments with a day set (send the whole list); " +
        "{type:'recurring.save', value:{...}}; {type:'goal.save', value:{...}}; " +
        "{type:'event.save', value:{id, name, month, amount}}; {type:'connection.update', id, owner}. " +
        "Read the current values first and send whole objects for *.save commands.",
      inputSchema: z.object({ command: commandSchema }),
    },
    async ({ command }) => {
      await store.run(command);
      return text({ ok: true, type: command.type });
    },
  );

  server.registerTool(
    "month_history",
    {
      description: "Which months had the most income or spending, to spot outliers.",
      inputSchema: z.object({ scope: scopeField }),
    },
    async ({ scope }) => {
      const { current } = await load(scope);
      const full = current.plan.variableMonths;
      return text({
        dayToDayLevel: reais(current.plan.variable),
        months: full.map((item) => ({
          month: item.month,
          dayToDay: reais(item.value),
          usedInAverage: item.ignored ? null : reais(item.used),
          atypical: item.ignored,
          trimmedAsOutlier: item.capped,
          total: reais(current.monthMap.get(item.month)?.spent ?? 0),
          income: reais(current.monthMap.get(item.month)?.income ?? 0),
        })),
        currentMonth: monthOf(current.today),
      });
    },
  );

  server.registerTool(
    "investment_plan",
    {
      description:
        "Medium and long-term investment plan: emergency reserve, suggested mix across five asset " +
        "classes (pós-fixado, IPCA+/prefixados, FIIs, ações Brasil, ações globais) from Focus " +
        "survey data, the risk profile behind it, current vs target amounts, step-by-step moves, how " +
        "to split the monthly amount (the surplus, or settings.aportes.monthly when set), this " +
        "month's investing checklist, PGBL tax savings and 15-year simulations against keeping " +
        "money idle or all in pós-fixado. Returns are after tax and inflation unless marked nominal.",
      inputSchema: z.object({ scope: scopeField }),
    },
    async ({ scope }) => {
      const { snapshot, current } = await load(scope);
      const plan = investPlan(current, snapshot);
      const round = (value: number) => Math.round(value * 100) / 100;
      return text({
        profile: snapshot.settings.investor,
        risk: {
          riskyShare: plan.risk.share,
          theoryShare: round(plan.risk.theory),
          limitedBy: plan.risk.limit,
          humanCapital: reais(plan.risk.humanCapital),
          yearsToRetire: plan.risk.yearsToRetire,
        },
        assumptions: {
          cdi: round(plan.cm.cdi),
          inflation: round(plan.cm.inflation),
          dollarPerYear: round(plan.cm.dollar),
          classes: plan.cm.assets.map((asset, index) => ({
            id: asset.id,
            name: asset.name,
            how: asset.how,
            nominalPercent: round(asset.nominal),
            realAfterTaxPercent: round(asset.real),
            volatilityPercent: asset.vol,
            longTermWeight: plan.weights[index],
          })),
        },
        expected: {
          realPercent: round(plan.expected.real),
          nominalPercent: round(plan.expected.nominal),
          volatilityPercent: round(plan.expected.vol),
          worst5PercentYearsPercent: round(plan.expected.shortfall),
          chanceBeatsPosFixado: round(plan.beatsSafe),
          horizonYears: plan.horizonYears,
        },
        reserve: {
          months: plan.reserveMonths,
          essentialPerMonth: reais(plan.essential),
          target: reais(plan.reserveTarget),
          monthsUntilFull: plan.reserveMonthsLeft,
        },
        investable: reais(plan.investable),
        longTerm: reais(plan.longTerm),
        allocation: plan.rows.map((row) => ({
          id: row.id,
          now: reais(row.now),
          target: reais(row.target),
        })),
        monthly: {
          amount: reais(plan.monthly),
          setByUser: plan.monthlyChosen,
          split: plan.monthlySplit.map((item) => ({ id: item.id, amount: reais(item.amount) })),
        },
        thisMonth: (() => {
          const aportes = aportesFor(current, plan, snapshot.settings);
          return {
            month: aportes.month,
            salaryArrived: aportes.salaryDay,
            invested: reais(aportes.applied),
            investedWithoutClass: reais(aportes.unknown),
            done: aportes.done,
            checklist: aportes.items.map((item) => ({
              id: item.id,
              planned: reais(item.amount),
              seen: reais(item.applied),
              tickedByHand: item.ticked,
              done: item.done,
            })),
            missedLastMonth: aportes.missed && {
              month: aportes.missed.month,
              planned: reais(aportes.missed.planned),
              invested: reais(aportes.missed.applied),
            },
          };
        })(),
        moves: plan.moves.map((move) => ({
          title: move.title,
          detail: move.body,
          worthPerYear: move.worth === null ? null : reais(move.worth),
        })),
        pgbl: plan.pgbl && {
          taxableIncomePerYear: reais(plan.pgbl.base),
          maxDeductiblePerYear: reais(plan.pgbl.limit),
          taxSaved: reais(plan.pgbl.saving),
        },
        scenarios: plan.scenarios.map((item) => ({
          id: item.id,
          label: item.label,
          finalTodayMoney: { p10: reais(item.p10), p50: reais(item.p50), p90: reais(item.p90) },
          goal: plan.goal
            ? {
                name: plan.goal.name,
                chanceByDate: item.reach,
                likelyMonth: item.eta === null ? null : addMonths(current.month, item.eta),
              }
            : null,
        })),
        classOrder: ASSET_IDS,
      });
    },
  );

  server.registerTool(
    "statistics",
    {
      description:
        "Statistics on the household's own history: savings rate per month with a Mann–Kendall " +
        "trend test, fixed-cost share, runway in months, categories that changed level " +
        "(change-point detection), unusual charges in the last 60 days, and a walk-forward " +
        "backtest of the spending forecast with conformal 80% intervals.",
      inputSchema: z.object({ scope: scopeField }),
    },
    async ({ scope }) => {
      const { current } = await load(scope);
      const data = stats(current);
      const round = (value: number | null) =>
        value === null ? null : Math.round(value * 1000) / 1000;
      return text({
        savingsRateMedian: round(data.savingsMedian),
        savingsTrend: data.savingsTrend && {
          percentagePointsPerYear: round(data.savingsTrend.slope),
          pValue: round(data.savingsTrend.p),
        },
        savingsByMonth: data.savings.map((item) => ({
          month: item.month,
          rate: round(item.rate),
          atypical: item.ignored,
        })),
        fixedShareOfIncome: round(data.fixedShare),
        runwayMonths: round(data.runway),
        spendingVolatility: round(data.volatility),
        levelShifts: data.shifts.map((shift) => ({
          category: shift.id === "total" ? "total" : category(shift.id).name,
          since: shift.month,
          before: reais(shift.before),
          after: reais(shift.after),
        })),
        unusualCharges: data.unusual.map((item) => ({
          date: item.tx.date,
          merchant: item.tx.merchant,
          amount: reais(-item.tx.amount),
          typical: reais(item.typical),
          comparedWith: item.basis,
          moreLikeThis: item.more,
        })),
        forecastBacktest: {
          meanAbsoluteError: round(data.backtest.error),
          naiveError: round(data.backtest.naiveError),
          intervalCoverage80: round(data.backtest.coverage),
          nextMonth: data.backtest.next && {
            predicted: reais(data.backtest.next.predicted),
            low: reais(data.backtest.next.low),
            high: reais(data.backtest.next.high),
          },
        },
      });
    },
  );
  return server;
}
