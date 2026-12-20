import { parseMoney } from "./money.ts";

/**
 * Brazilian payslips (recibo de pagamento), such as the ones Deel issues through its local
 * employer. The PDF text keeps labels and numbers in a fixed order, which is what this reads.
 */
export type PayslipKind = "salary" | "thirteenth" | "thirteenth-advance" | "vacation" | "other";

export interface Payslip {
  id: string;
  /** Reference month, YYYY-MM. */
  month: string;
  kind: PayslipKind;
  employer: string;
  /** All amounts in cents. */
  gross: number;
  inss: number;
  irrf: number;
  /** Deductions other than INSS and IRRF, like advances already paid or union fees. */
  otherDeductions: number;
  net: number;
  /** Paid earlier as an advance and deducted here, like vacation pay or the first 13th installment. */
  advances: number;
  /** Employer deposit into your FGTS account for this payslip. */
  fgts: number;
  baseSalary: number;
  owner: string;
}

const MONTHS = [
  "JANEIRO",
  "FEVEREIRO",
  "MARCO",
  "ABRIL",
  "MAIO",
  "JUNHO",
  "JULHO",
  "AGOSTO",
  "SETEMBRO",
  "OUTUBRO",
  "NOVEMBRO",
  "DEZEMBRO",
];
const MONEY = /\d{1,3}(?:\.\d{3})*,\d{2}/g;
const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase();
const cents = (text: string | undefined) => (text ? Math.abs(parseMoney(text) ?? 0) : 0);

function kindOf(label: string): PayslipKind {
  if (/ADIANT/.test(label) && /13/.test(label)) return "thirteenth-advance";
  if (/13/.test(label)) return "thirteenth";
  if (/FERIAS/.test(label)) return "vacation";
  if (/MENSAL|FOLHA/.test(label)) return "salary";
  return "other";
}

/** Returns null when the text is not a payslip this reader understands. */
export function parsePayslip(text: string, owner = "me"): Payslip | null {
  // Payslip PDFs usually hold two copies, one for each side. Only the first one is read.
  const folded = fold(text);
  const body =
    folded.split("RECIBO DE PAGAMENTO").find((part) => part.includes("TOTAL DE PROVENTOS")) ??
    folded;
  const reference = new RegExp(
    `(${MONTHS.join("|")})\\/(\\d{4})\\s+([^\\n]*?)\\s+\\d+\\/\\d+`,
  ).exec(body);
  if (!reference) return null;
  const month = `${reference[2]}-${String(MONTHS.indexOf(reference[1] as string) + 1).padStart(2, "0")}`;
  const kind = kindOf(reference[3] ?? "");

  // After the totals labels come, in order: gross, deductions, net, and the five base values.
  // Some payslips glue a greeting to the net amount, so only the numbers are read.
  const at = body.indexOf("TOTAL DE PROVENTOS");
  if (at < 0) return null;
  const numbers = body.slice(at, at + 400).match(MONEY) ?? [];
  const [gross, deductions, net] = numbers.slice(0, 3).map(cents) as [number, number, number];
  const bases = numbers.slice(3, 8);
  const sum = (pattern: RegExp) =>
    [...body.slice(0, at).matchAll(pattern)].reduce((total, match) => total + cents(match[1]), 0);
  const inss = sum(/\bINSS\b[^,\n]*?(\d{1,3}(?:\.\d{3})*,\d{2})/g);
  const irrf = sum(/\bIRRF\b[^,\n]*?(\d{1,3}(?:\.\d{3})*,\d{2})/g);
  // Advances already paid on an earlier date, such as vacation pay or the first half of the 13th.
  const advances = sum(/DESC\.? ?(?:AD|ADT)\b[^\n]*?(\d{1,3}(?:\.\d{3})*,\d{2})/g);
  const employer =
    /\b([A-Z][A-Z0-9 &.]*? (?:LTDA|S\.?A\.?|EIRELI))\b/.exec(body)?.[1]?.trim() ?? "Employer";
  if (!gross || !net) return null;
  return {
    id: `${month}:${kind}:${net}`,
    month,
    kind,
    employer,
    gross,
    inss,
    irrf,
    otherDeductions: Math.max(0, deductions - inss - irrf - advances),
    advances,
    net,
    fgts: cents(bases[3]),
    baseSalary: cents(bases[0]),
    owner,
  };
}

export interface PayslipSummary {
  /** Latest regular monthly payslip. */
  latest: Payslip | null;
  /** Yearly raise between the first and latest regular salary, in percent. */
  raise: number | null;
  /** Net extras (13th salary, vacation bonus) per calendar month over the last year. Index 0 is January. */
  extras: number[];
  fgtsTotal: number;
  taxesLastYear: number;
  /** Net pay of an ordinary month. */
  typical: number;
}

/** What the payslips say about the future: the regular salary, raises, and the yearly extras. */
export function summarizePayslips(list: Payslip[], today: string): PayslipSummary {
  const sorted = list.toSorted((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));
  const regular = sorted.filter((slip) => slip.kind === "salary");
  const latest = regular.at(-1) ?? null;
  const oldest = regular[0];
  let raise: number | null = null;
  if (latest && oldest && latest.month !== oldest.month && oldest.baseSalary > 0) {
    const years =
      (Number(latest.month.slice(0, 4)) - Number(oldest.month.slice(0, 4))) * 12 +
      Number(latest.month.slice(5)) -
      Number(oldest.month.slice(5));
    if (years >= 6) raise = ((latest.baseSalary / oldest.baseSalary) ** (12 / years) - 1) * 100;
  }
  const yearAgo = `${Number(today.slice(0, 4)) - 1}-${today.slice(5, 7)}`;
  const recent = sorted.filter((slip) => slip.month >= yearAgo && slip.month <= today.slice(0, 7));
  // An ordinary month is the latest payslip with nothing paid ahead of time.
  const plain = regular.filter((slip) => slip.advances === 0);
  const typical = plain.at(-1)?.net ?? latest?.net ?? 0;
  const extras = Array.from({ length: 12 }, () => 0);
  for (const slip of recent) {
    const slot = Number(slip.month.slice(5)) - 1;
    // The same calendar month a year apart: keep only the newer one.
    if (
      slip.month.slice(0, 4) !== today.slice(0, 4) &&
      recent.some((other) => other.month === `${today.slice(0, 4)}-${slip.month.slice(5)}`)
    )
      continue;
    // Money that arrived for this month, including advances paid on an earlier date.
    const cash = slip.net + slip.advances;
    const extra =
      slip.kind === "thirteenth" || slip.kind === "thirteenth-advance"
        ? cash
        : Math.max(0, cash - typical);
    if (extra < typical * 0.03) continue;
    extras[slot] = (extras[slot] as number) + extra;
  }
  return {
    latest,
    raise,
    extras,
    fgtsTotal: sorted.reduce((sum, slip) => sum + slip.fgts, 0),
    taxesLastYear: recent.reduce((sum, slip) => sum + slip.inss + slip.irrf, 0),
    typical,
  };
}
