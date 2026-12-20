import { fold } from "./classify.ts";
import { parseMoney } from "./money.ts";

export interface StatementRow {
  id: string;
  date: string;
  amount: number;
  raw: string;
}

export interface DeelRow {
  id: string;
  date: string;
  description: string;
  currency: string;
  gross: number;
  fee: number;
  received: number | null;
}

/** FNV-1a, enough to give the same row the same id every time a file is imported. */
function hash(text: string): string {
  let value = 0xcbf29ce484222325n;
  for (let index = 0; index < text.length; index += 1) {
    value = BigInt.asUintN(64, (value ^ BigInt(text.charCodeAt(index))) * 0x100000001b3n);
  }
  return value.toString(36);
}

const uniqueIds = () => {
  const seen = new Map<string, number>();
  return (key: string) => {
    const count = seen.get(key) ?? 0;
    seen.set(key, count + 1);
    return hash(`${key}|${count}`);
  };
};

/** Accepts 2026-12-20, 20/12/2026, 20/12/26, 20-12-2026, 20261220 and "Dec 20, 2026". */
export function parseDate(text: string): string | null {
  const value = text.trim();
  const iso = /^(\d{4})-?(\d{2})-?(\d{2})/.exec(value);
  const br = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})\b/.exec(value);
  let parts: [string, string, string] | null = null;
  if (iso) parts = [iso[1] as string, iso[2] as string, iso[3] as string];
  else if (br) {
    const year = br[3] as string;
    parts = [year.length === 2 ? `20${year}` : year, br[2] as string, br[1] as string];
  }
  if (!parts) {
    const time = /[a-z]{3}/i.test(value)
      ? Date.parse(`${value.replace(/T.*$/, "")} UTC`)
      : Number.NaN;
    return Number.isNaN(time) ? null : new Date(time).toISOString().slice(0, 10);
  }
  const [year, month, day] = parts;
  const date = `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  const check = new Date(`${date}T00:00:00Z`);
  return Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== date ? null : date;
}

export function parseCsv(text: string): string[][] {
  const body = text.replace(/^\uFEFF/, "");
  const sample = body.split(/\r?\n/).slice(0, 12).join("\n");
  const count = (mark: string) => sample.split(mark).length;
  const separator = [";", "\t", ","].sort((a, b) => count(b) - count(a))[0] as string;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < body.length; index += 1) {
    const char = body[index] as string;
    if (quoted) {
      if (char === '"' && body[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === separator) {
      row.push(cell.trim());
      cell = "";
    } else if (char === "\n") {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = "";
    } else if (char !== "\r") cell += char;
  }
  row.push(cell.trim());
  rows.push(row);
  return rows.filter((cells) => cells.some(Boolean));
}

/** Finds the header line, since bank exports often start with a few lines about the account. */
function table(text: string, required: RegExp[]) {
  const rows = parseCsv(text);
  const at = rows.findIndex((cells) =>
    required.every((pattern) => cells.some((cell) => pattern.test(fold(cell)))),
  );
  if (at < 0) return null;
  const header = (rows[at] as string[]).map(fold);
  const column = (...patterns: RegExp[]) => {
    for (const pattern of patterns) {
      const index = header.findIndex((name) => pattern.test(name));
      if (index >= 0) return index;
    }
    return -1;
  };
  return { column, rows: rows.slice(at + 1) };
}

const DATE = /^(data|date)|\b(data|date)\b/;
const VALUE = /valor|amount|quantia|entrada|saida|credito|debito|total|gross|net/;

function parseOfx(text: string): StatementRow[] {
  const id = uniqueIds();
  const tag = (block: string, name: string) =>
    new RegExp(`<${name}>([^<\\r\\n]*)`, "i").exec(block)?.[1]?.trim() ?? "";
  return text
    .split(/<STMTTRN>/i)
    .slice(1)
    .flatMap((block) => {
      const date = parseDate(tag(block, "DTPOSTED"));
      const amount = Math.round(Number(tag(block, "TRNAMT").replace(",", ".")) * 100);
      const raw = tag(block, "MEMO") || tag(block, "NAME") || "No description";
      if (!date || !Number.isFinite(amount) || amount === 0) return [];
      return [{ id: id(`${tag(block, "FITID")}|${date}|${amount}|${raw}`), date, amount, raw }];
    });
}

/** Reads an OFX or CSV statement. Amounts come back signed, money out negative. */
export function parseStatement(text: string, card = false): StatementRow[] {
  if (/<OFX>|<STMTTRN>/i.test(text)) return parseOfx(text);
  const data = table(text, [DATE, VALUE]);
  if (!data) return [];
  const { column } = data;
  const date = column(DATE);
  const single = column(/^valor( \(?r\$\)?| em r\$| \(em r\$\))?$/, /^(valor|amount|quantia)/);
  const credit = column(/entrada|credito/);
  const debit = column(/saida|debito/);
  const labels = [
    column(/descric|historico|estabelecimento|description|merchant/),
    column(/titulo|lancamento|detalhe|memo/),
  ].filter(
    (index, position, all) => index >= 0 && index !== date && all.indexOf(index) === position,
  );
  const id = uniqueIds();
  return data.rows.flatMap((cells) => {
    const when = parseDate(cells[date] ?? "");
    let amount: number | null = null;
    if (single >= 0) amount = parseMoney(cells[single] ?? "");
    else {
      const into = Math.abs(parseMoney(cells[credit] ?? "") ?? 0);
      const out = Math.abs(parseMoney(cells[debit] ?? "") ?? 0);
      amount = into - out;
    }
    if (!when || !amount) return [];
    // Card statements list purchases as positive numbers.
    if (card) amount = -amount;
    const raw =
      labels
        .map((index) => cells[index])
        .filter(Boolean)
        .join(" ") || "No description";
    return [{ id: id(`${when}|${amount}|${raw}`), date: when, amount, raw }];
  });
}

/** Reads a payments or invoices export from Deel. Column names are matched loosely. */
export function parseDeel(text: string): DeelRow[] {
  const data = table(text, [DATE, /amount|total|gross|net|valor/]);
  if (!data) return [];
  const { column } = data;
  const date = column(/paid|payment date|processed/, DATE);
  const amount = column(/^(gross|total|invoice|payment)? ?amount$/, /gross|total|amount|valor/);
  const currency = column(/^(payment |invoice )?currency$/, /currency|moeda/);
  const fee = column(/fee|taxa/);
  const received = column(/received|withdrawn|local amount|payout|net amount/);
  const label = column(/description|invoice (number|id|#)|contract|client|type/);
  const status = column(/status/);
  const id = uniqueIds();
  return data.rows.flatMap((cells) => {
    const when = parseDate(cells[date] ?? "");
    const value = parseMoney(cells[amount] ?? "");
    if (!when || !value || /cancel|declin|fail|reject/i.test(cells[status] ?? "")) return [];
    const code =
      /[A-Z]{3}/.exec((cells[currency] ?? cells[amount] ?? "").toUpperCase())?.[0] ?? "USD";
    const description = cells[label] || "Deel payment";
    const other = received >= 0 && received !== amount ? parseMoney(cells[received] ?? "") : null;
    return [
      {
        id: id(`deel|${when}|${value}|${description}`),
        date: when,
        description,
        currency: code,
        gross: Math.abs(value),
        fee: Math.abs(parseMoney(cells[fee] ?? "") ?? 0),
        received: other === null ? null : Math.abs(other),
      },
    ];
  });
}
