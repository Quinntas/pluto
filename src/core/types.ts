/** Domain types shared by the server and the browser. All money is integer cents (BRL). */

import type { Payslip } from "./payslips.ts";

export type { Payslip };

export type CategoryId =
  | "housing"
  | "utilities"
  | "groceries"
  | "dining"
  | "transport"
  | "health"
  | "personal"
  | "shopping"
  | "subscriptions"
  | "work"
  | "education"
  | "entertainment"
  | "travel"
  | "family"
  | "fees"
  | "other"
  | "salary"
  | "income";

export type TxKind = "expense" | "income" | "transfer" | "investment";
export type AccountType = "checking" | "savings" | "credit" | "cash";
export type Cadence = "weekly" | "monthly" | "yearly";
export type Source = "pluggy" | "import" | "manual";
/** A person id, or "all" for everyone together. */
export type Scope = string;
export const ALL = "all";

export interface Person {
  id: string;
  name: string;
}

export interface Connection {
  id: string;
  name: string;
  status: string;
  error: string | null;
  lastSyncAt: number | null;
  bankUpdatedAt: string | null;
  consentExpiresAt: string | null;
  owner: string;
}

export interface Account {
  id: string;
  connectionId: string | null;
  source: Source;
  name: string;
  institution: string;
  type: AccountType;
  last4: string | null;
  /** Positive is money you have. A credit card carries its open balance as a negative number. */
  balance: number;
  creditLimit: number | null;
  dueDate: string | null;
  owner: string;
  hidden: boolean;
}

export interface Transaction {
  id: string;
  accountId: string;
  date: string;
  /** Signed from your point of view: money out is negative. */
  amount: number;
  raw: string;
  merchant: string;
  category: CategoryId;
  kind: TxKind;
  pending: boolean;
  installment: string | null;
  /** The card bill it was charged on. The bank only says so once that bill is due. */
  billId: string | null;
  note: string | null;
  /** True when you set the category or kind by hand, so a sync never changes it back. */
  edited: boolean;
}

/** A credit card bill (fatura) as the bank closed it. */
export interface Bill {
  id: string;
  accountId: string;
  dueDate: string;
  closeDate: string | null;
  total: number;
  minimum: number | null;
}

/** The days a card closes and is due, for cards whose bank does not say. */
export interface CardDates {
  /** Purchases from this day on go to the next bill. */
  closeDay: number;
  dueDay: number;
}

export interface Holding {
  id: string;
  source: Source;
  name: string;
  institution: string;
  type: string;
  balance: number;
  cost: number | null;
  rate: number | null;
  rateType: string | null;
  dueDate: string | null;
  owner: string;
}

export interface Rule {
  id: string;
  match: string;
  category: CategoryId;
  kind: TxKind | null;
}

export type RecurringKind = "income" | "bill" | "subscription";

export interface Recurring {
  id: string;
  name: string;
  kind: RecurringKind;
  /** Positive cents per charge. */
  amount: number;
  cadence: Cadence;
  /** Next expected date, when known. */
  nextDate: string | null;
  endDate: string | null;
  category: CategoryId;
  owner: string;
  /** Lowercase text looked up in the bank description. */
  match: string;
  status: "active" | "paused" | "canceled";
  essential: boolean;
  note: string | null;
  source: "sheet" | "detected" | "manual";
}

export interface Goal {
  id: string;
  name: string;
  /**
   * networth: everything you have reaches the target. save: a pot fed by part of the surplus.
   * income: enough invested to live on, where target is the monthly income in today's money.
   */
  kind: "networth" | "save" | "income";
  target: number;
  targetDate: string;
  saved: number;
  /** Percent of the monthly surplus that goes to this goal. */
  share: number;
  /** Ids of adopted moves. */
  moves: string[];
  createdAt: string;
}

export interface LifeEvent {
  id: string;
  name: string;
  month: string;
  /** Signed cents. */
  amount: number;
}

export interface Assumptions {
  /** Yearly raise in percent, nominal. */
  incomeGrowth: number;
  /** Percent of each month's surplus that gets invested. The rest stays idle. */
  investShare: number;
  /** Percent of the portfolio in stocks; the rest follows the CDI. */
  equityShare: number;
  /** Fixed income return as a percent of the CDI. */
  cdiMultiple: number;
  taxOnGains: number;
  /** Chance per year, in percent, of losing the income for a while. */
  incomeRisk: number;
  gapMonths: number;
  /** Monthly day-to-day spending in cents. Null means learn it from transactions. */
  variableSpend: number | null;
  /** Months of spending to keep as an emergency reserve. */
  reserveMonths: number;
}

export interface Deel {
  match: string;
  currency: string;
  /** Contract amount per month in the contract currency, in cents. */
  amount: number | null;
}

export type RiskProfile = "conservador" | "moderado" | "arrojado";

export interface Investor {
  profile: RiskProfile;
  /** Unknown until set; the plan then assumes 25 years to retirement. */
  birthYear: number | null;
  retireAge: number;
}

/** The five classes of the investment plan, from safest to riskiest. */
export type AssetClass = "pos" | "ipca" | "fii" | "br" | "global";

/** The monthly investing routine: how much goes in on salary day, and what was ticked off. */
export interface AporteSettings {
  /** Amount to invest each month in cents. Null means the surplus of a normal month. */
  monthly: number | null;
  /** First month (YYYY-MM) to follow, so a month skipped before it is not flagged. */
  since: string | null;
  /** Asset classes marked as done by hand, per month. */
  done: Record<string, AssetClass[]>;
}

/** A stretch without salary. Both months (YYYY-MM) are included. */
export interface SalaryPause {
  owner: string;
  from: string;
  until: string;
}

export interface PlannedInvestment {
  id: string;
  name: string;
  /** Cents. */
  amount: number;
  date: string;
  owner: string;
  /** Ticked by hand. Applications seen in the accounts count without it. */
  done: boolean;
}

export interface Settings {
  people: Person[];
  me: string;
  assumptions: Assumptions;
  budgets: Partial<Record<CategoryId, number>>;
  /** Amount to set aside each month before anything counts as free to spend. */
  saveFirst: number;
  deel: Deel;
  autoLockMinutes: number;
  /** Months (YYYY-MM) left out when learning what a normal month costs, like a trip. */
  ignoredMonths: string[];
  /** Of those, the ones that happen every year, like a vacation trip. Their extra cost repeats. */
  repeatMonths: string[];
  investor: Investor;
  aportes: AporteSettings;
  /** Months without a salary, like between two jobs. Null when the salary comes as usual. */
  salaryPause: SalaryPause | null;
  /** Investments with a day set to make them. */
  planned: PlannedInvestment[];
  /** Closing and due days you gave for a card, by account id. */
  cards: Record<string, CardDates>;
}

export interface YearRate {
  year: number;
  median: number;
  sd: number;
}

export interface Market {
  asOf: string | null;
  live: boolean;
  cdi: number;
  selic: number;
  ipca12m: number;
  usd: number;
  focus: { selic: YearRate[]; ipca: YearRate[]; usd: YearRate[] };
}

export interface DeelPayment {
  id: string;
  date: string;
  description: string;
  currency: string;
  gross: number;
  fee: number;
  received: number | null;
}

export interface Snapshot {
  today: string;
  demo: boolean;
  bankReady: boolean;
  syncing: boolean;
  lastSyncAt: number | null;
  settings: Settings;
  market: Market;
  connections: Connection[];
  accounts: Account[];
  transactions: Transaction[];
  bills: Bill[];
  holdings: Holding[];
  rules: Rule[];
  recurring: Recurring[];
  goals: Goal[];
  events: LifeEvent[];
  deelPayments: DeelPayment[];
  payslips: Payslip[];
}
