/** Calendar helpers on plain `YYYY-MM-DD` and `YYYY-MM` strings, so time zones never shift a day. */

const DAY = 86_400_000;
const toUtc = (date: string) => Date.parse(`${date}T00:00:00Z`);
const fromUtc = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const monthOf = (date: string) => date.slice(0, 7);
export const dayOf = (date: string) => Number(date.slice(8, 10));
export const addDays = (date: string, days: number) => fromUtc(toUtc(date) + days * DAY);
export const diffDays = (from: string, to: string) => Math.round((toUtc(to) - toUtc(from)) / DAY);

export function addMonths(month: string, count: number): string {
  const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + count;
  return `${Math.floor(index / 12)}-${String((index % 12) + 1).padStart(2, "0")}`;
}

export function diffMonths(from: string, to: string): number {
  return (
    (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 +
    Number(to.slice(5, 7)) -
    Number(from.slice(5, 7))
  );
}

export function daysInMonth(month: string): number {
  return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
}

/** Same day next month, held to the last day when the month is shorter. */
export function shiftDate(date: string, months: number): string {
  const month = addMonths(monthOf(date), months);
  return `${month}-${String(Math.min(dayOf(date), daysInMonth(month))).padStart(2, "0")}`;
}

/** Today in São Paulo, whatever the server's clock zone is. */
export function todayIn(zone = "America/Sao_Paulo", now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: zone }).format(now);
}

export const MONTHS = [
  "janeiro",
  "fevereiro",
  "março",
  "abril",
  "maio",
  "junho",
  "julho",
  "agosto",
  "setembro",
  "outubro",
  "novembro",
  "dezembro",
];
export const MONTHS_SHORT = MONTHS.map((name) => name.slice(0, 3));
export const WEEKDAYS_SHORT = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const WEEKDAYS = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];

const monthName = (month: string, short = true) =>
  (short ? MONTHS_SHORT : MONTHS)[Number(month.slice(5, 7)) - 1] ?? "";
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** 20 dez */
export const formatDay = (date: string) => `${dayOf(date)} ${monthName(date)}`;
/** 20 dez 2026 */
export const formatDate = (date: string) => `${formatDay(date)} ${date.slice(0, 4)}`;
/** Domingo, 20 de dezembro */
export const formatWeekday = (date: string) =>
  `${capital(WEEKDAYS[new Date(toUtc(date)).getUTCDay()] ?? "")}, ${dayOf(date)} de ${monthName(date, false)}`;
/** dez */
export const formatMonthShort = (month: string) => monthName(month);
/** dez 2026 */
export const formatMonthYear = (month: string) => `${monthName(month)} ${month.slice(0, 4)}`;
/** Dezembro de 2026 */
export const formatMonthLong = (month: string) =>
  `${capital(monthName(month, false))} de ${month.slice(0, 4)}`;

export function relativeDay(today: string, date: string): string {
  const days = diffDays(today, date);
  if (days === 0) return "Hoje";
  if (days === 1) return "Amanhã";
  if (days === -1) return "Ontem";
  if (days > 1 && days <= 14) return `Em ${days} dias`;
  return formatDay(date);
}

/** The same words for use mid-sentence: "em 3 dias", "amanhã", "20 dez". */
export const relativeDayInline = (today: string, date: string) => {
  const text = relativeDay(today, date);
  return text.charAt(0).toLowerCase() + text.slice(1);
};

export function durationLabel(months: number): string {
  const total = Math.round(Math.abs(months));
  if (total < 12) return `${total} ${total === 1 ? "mês" : "meses"}`;
  const years = Math.floor(total / 12);
  const rest = total % 12;
  return rest === 0 ? `${years} ${years === 1 ? "ano" : "anos"}` : `${years}a ${rest}m`;
}
