const full = new Intl.NumberFormat("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
const percent = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 1 });

const sign = (value: number) => (value < 0 ? "−" : "");

/** R$ 1.234,56 */
export const brl = (cents: number) => `${sign(cents)}R$ ${full.format(Math.abs(cents) / 100)}`;
/** R$ 1.235 */
export const brl0 = (cents: number) => {
  const rounded = Math.round(cents / 100);
  return `${sign(rounded)}R$ ${whole.format(Math.abs(rounded))}`;
};

/** R$ 18,2 mil / R$ 1,4 mi, for axes and tight spots. */
export function brlCompact(cents: number): string {
  const value = Math.abs(cents) / 100;
  const body =
    value >= 1e6
      ? `${percent.format(value / 1e6)} mi`
      : value >= 1e4
        ? `${percent.format(value / 1e3)} mil`
        : whole.format(value);
  return `${sign(cents)}R$ ${body}`;
}

export const pct = (value: number) => `${sign(value)}${percent.format(Math.abs(value))}%`;

/** Splits an amount so the symbol and cents can be set quieter than the digits. */
export function moneyParts(cents: number): { sign: string; whole: string; cents: string } {
  const [int = "0", dec = "00"] = full.format(Math.abs(cents) / 100).split(",");
  return { sign: sign(cents), whole: int, cents: dec };
}

/** Reads "1.234,56", "1,234.56", "R$ 20" or "-35,9" into cents. Null when it is not a number. */
export function parseMoney(text: string): number | null {
  const negative = /^\s*[-−(]/.test(text.replace(/R\$\s*/i, "")) || /-\s*$/.test(text);
  let body = text.replace(/[^\d.,]/g, "");
  if (!/\d/.test(body)) return null;
  const comma = body.lastIndexOf(",");
  const dot = body.lastIndexOf(".");
  if (comma >= 0 && dot >= 0) {
    body = comma > dot ? body.replaceAll(".", "").replace(",", ".") : body.replaceAll(",", "");
  } else if (comma >= 0) {
    body = body
      .replaceAll(".", "")
      .replace(/,(?=\d{1,2}$)/, ".")
      .replaceAll(",", "");
  } else if (dot >= 0 && (/\.\d{3}$/.test(body) || body.split(".").length > 2)) {
    body = body.replaceAll(".", "");
  }
  const value = Math.round(Number(body) * 100);
  return Number.isFinite(value) ? (negative ? -value : value) : null;
}
