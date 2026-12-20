import {
  ArrowDownLeft,
  ArrowUpRight,
  Briefcase,
  Coins,
  Ellipsis,
  Scale,
  TrendingUp,
} from "lucide-react";
import type { ReactNode } from "react";
import { category } from "@core/categories.ts";
import { daysInMonth, dayOf, formatMonthLong, formatMonthYear, MONTHS } from "@core/dates.ts";
import { brl0 } from "@core/money.ts";
import type { CategoryId } from "@core/types.ts";
import type { MonthTotals, View } from "@core/view.ts";
import { useView } from "@web/lib/data.ts";
import { href, Link, setQuery, useLocation } from "@web/lib/router.tsx";
import { CategoryIcon } from "@web/ui/bits.tsx";
import { cx, Empty, Money, Page, Panel, Pill } from "@web/ui/kit.tsx";
import { MonthSwitch } from "./spending.tsx";

/** How many rows each list shows before folding the rest into one line. */
const TOP = 6;
/** A category is called out only when it beats its normal by this much, in share and in reais. */
const ABOVE_SHARE = 1.25;
const ABOVE_CENTS = 15_000;

const monthName = (month: string) => MONTHS[Number(month.slice(5, 7)) - 1] ?? "";

/** Median of the full months before this one, leaving out the ones marked as atypical. */
function normalOf(current: View, month: string, pick: (totals: MonthTotals) => number) {
  const before = current.months
    .slice(1)
    .filter((item) => item.month < month && item.month < current.month)
    .filter((item) => !current.ignored.has(item.month))
    .slice(-6)
    .map(pick)
    .sort((a, b) => a - b);
  if (before.length < 2) return null;
  const middle = before.length >> 1;
  return before.length % 2
    ? (before[middle] as number)
    : ((before[middle - 1] as number) + (before[middle] as number)) / 2;
}

interface Row {
  id: string;
  label: string;
  value: number;
  icon: ReactNode;
  note?: ReactNode;
  to?: string;
}

/** Keeps the biggest rows and folds the rest into one, so the list stays short. */
function fold(rows: Row[], rest: Omit<Row, "value">): Row[] {
  const sorted = rows.toSorted((a, b) => b.value - a.value);
  if (sorted.length <= TOP) return sorted;
  const shown = sorted.slice(0, TOP - 1);
  const value = sorted.slice(TOP - 1).reduce((total, row) => total + row.value, 0);
  return [...shown, { ...rest, value }];
}

export function Summary() {
  const current = useView();
  const { query } = useLocation();
  const first = current.months[0]?.month ?? current.month;
  const month = query.m && current.monthMap.has(query.m) ? query.m : current.month;
  const totals = current.monthMap.get(month);
  const open = month === current.month;
  const income = totals?.income ?? 0;
  const spent = totals?.spent ?? 0;
  const invested = totals?.invested ?? 0;
  const left = income - spent;

  const normalSpent = normalOf(current, month, (item) => item.spent);
  const daysLeft = open ? daysInMonth(month) - dayOf(current.today) : 0;

  const sources: Row[] = [];
  if (totals?.salary)
    sources.push({ id: "salary", label: "Salário", value: totals.salary, icon: <Briefcase /> });
  for (const [name, value] of totals?.otherIncome ?? [])
    if (value > 0) sources.push({ id: `in:${name}`, label: name, value, icon: <Coins /> });
  const sourceRows = fold(sources, { id: "in:rest", label: "Outras entradas", icon: <Coins /> });

  const targets: Row[] = [...(totals?.byCategory ?? [])]
    .filter(([, value]) => value > 0)
    .map(([id, value]) => {
      const normal = normalOf(current, month, (item) => item.byCategory.get(id) ?? 0);
      const above =
        normal !== null && value > normal * ABOVE_SHARE && value - normal >= ABOVE_CENTS;
      return {
        id,
        label: category(id).name,
        value,
        icon: <CategoryIcon id={id as CategoryId} size="sm" />,
        to: href("/transactions", { cat: id, m: month }),
        note: above ? (
          <span className="text-warn">
            {brl0(value - (normal ?? 0))} acima do normal{open ? " até agora" : ""}
          </span>
        ) : undefined,
      };
    });
  const targetRows = fold(targets, {
    id: "out:rest",
    label: "Todo o resto",
    icon: (
      <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-sunken text-soft [&_svg]:size-3.5">
        <Ellipsis />
      </span>
    ),
    to: href("/transactions", { m: month, kind: "expense" }),
  });

  const recent = current.months.slice(-6).toReversed();
  const nothing = income === 0 && spent === 0 && invested === 0;

  return (
    <Page
      title="Resumo"
      lead="O que entrou, o que saiu e o que sobrou."
      actions={
        <MonthSwitch month={month} first={first} last={current.month} today={current.today} />
      }
    >
      <Panel>
        {nothing ? (
          <Empty icon={<Scale />} title={`Nada entrou nem saiu em ${monthName(month)} ainda`}>
            Assim que as contas sincronizarem, o resumo aparece aqui.
          </Empty>
        ) : (
          <>
            <Verdict month={month} open={open} left={left} />
            <p className="mt-1 text-soft">
              Entrou <Money value={income} cents={false} /> e saiu{" "}
              <Money value={spent} cents={false} />
              {open && daysLeft > 0
                ? `. Faltam ${daysLeft} ${daysLeft === 1 ? "dia" : "dias"} para o mês fechar.`
                : "."}
            </p>

            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              <Big
                label="Entrou"
                icon={<ArrowDownLeft />}
                tone="jade"
                value={income}
                note={
                  !totals?.salary
                    ? undefined
                    : totals.salary === income
                      ? "Tudo de salário"
                      : `${brl0(totals.salary)} de salário`
                }
              />
              <Big
                label="Saiu"
                icon={<ArrowUpRight />}
                value={spent}
                note={spentNote(spent, normalSpent, open)}
              />
              <Big
                label={left < 0 ? "Faltou" : "Sobrou"}
                icon={<Scale />}
                tone={left < 0 ? "bad" : "jade"}
                value={Math.abs(left)}
                note={
                  left < 0
                    ? "Saiu mais do que entrou. A diferença veio do saldo."
                    : invested > 0
                      ? `${brl0(invested)} disso foi investido`
                      : income > 0
                        ? `${Math.round((left / income) * 100)}% do que entrou`
                        : undefined
                }
              />
            </div>

            <Balance income={income} spent={spent} />
          </>
        )}
      </Panel>

      {!nothing && (
        <div className="mt-4 grid items-start gap-4 lg:grid-cols-2">
          <Panel
            title="De onde veio"
            aside={<Money value={income} cents={false} className="text-ink" />}
          >
            <List rows={sourceRows} total={income} tone="jade" empty="Nada entrou neste mês." />
          </Panel>
          <Panel
            title="Para onde foi"
            aside={<Money value={spent} cents={false} className="text-ink" />}
          >
            <List rows={targetRows} total={spent} tone="spend" empty="Nenhum gasto neste mês." />
            {invested > 0 && (
              <div className="mt-3 flex items-center gap-3 border-t pt-3">
                <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-jade-wash text-jade-ink [&_svg]:size-3.5">
                  <TrendingUp />
                </span>
                <div className="min-w-0 flex-1">
                  <div>Investido</div>
                  <div className="text-13 text-faint">Não é gasto. Continua sendo seu.</div>
                </div>
                <Money value={invested} cents={false} className="tab" />
              </div>
            )}
          </Panel>
        </div>
      )}

      <Panel title="Mês a mês" className="mt-4" flush>
        <History months={recent} selected={month} current={current} />
      </Panel>
    </Page>
  );
}

function Verdict({ month, open, left }: { month: string; open: boolean; left: number }) {
  const name = monthName(month);
  const amount = <Money value={Math.abs(left)} cents={false} />;
  return (
    <h2 className="text-2xl font-semibold tracking-tight max-md:text-xl">
      {left === 0 ? (
        <>Em {name}, entrou exatamente o que saiu.</>
      ) : left > 0 ? (
        <>
          {open ? "Até agora, sobram " : "Sobraram "}
          <span className="text-jade-ink">{amount}</span> em {name}.
        </>
      ) : (
        <>
          {open ? "Até agora, faltam " : "Faltaram "}
          <span className="text-bad">{amount}</span> em {name}.
        </>
      )}
    </h2>
  );
}

function spentNote(spent: number, normal: number | null, open: boolean): string | undefined {
  if (normal === null || normal <= 0) return undefined;
  const gap = spent - normal;
  if (open) {
    return gap > 0 ? `Já passou ${brl0(gap)} do normal` : `Um mês normal fica em ${brl0(normal)}`;
  }
  if (Math.abs(gap) < normal * 0.08) return "Perto de um mês normal";
  return gap > 0 ? `${brl0(gap)} acima do normal` : `${brl0(-gap)} abaixo do normal`;
}

function Big({
  label,
  icon,
  value,
  note,
  tone,
}: {
  label: string;
  icon: ReactNode;
  value: number;
  note?: string;
  tone?: "jade" | "bad";
}) {
  return (
    // A row on phones (name and note left, amount right), a tile from sm up.
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 rounded-xl bg-sunken/60 px-4 py-3 sm:block sm:py-3.5">
      <div className="flex items-center gap-1.5 text-13 text-soft [&_svg]:size-3.5">
        {icon}
        {label}
      </div>
      <div
        className={cx(
          "row-span-2 truncate text-xl font-medium tracking-tight sm:mt-1 md:text-2xl",
          tone === "jade" && "text-jade-ink",
          tone === "bad" && "text-bad",
        )}
      >
        <Money value={value} cents={false} />
      </div>
      {note && <div className="mt-0.5 text-13 text-faint">{note}</div>}
    </div>
  );
}

/** Two bars on one scale: what came in against what went out. */
function Balance({ income, spent }: { income: number; spent: number }) {
  const top = Math.max(income, spent, 1);
  const bars = [
    { label: "Entrou", value: income, className: "bg-jade" },
    { label: "Saiu", value: spent, className: "bg-spend" },
  ];
  return (
    <div className="mt-6 space-y-2" aria-hidden="true">
      {bars.map((bar) => (
        <div key={bar.label} className="flex items-center gap-3">
          <span className="w-12 shrink-0 text-13 text-faint">{bar.label}</span>
          <div className="h-2.5 min-w-0 flex-1 rounded-full bg-sunken">
            <div
              className={cx("h-full rounded-full", bar.className)}
              style={{ width: `${Math.max(bar.value > 0 ? 1.5 : 0, (bar.value / top) * 100)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function List({
  rows,
  total,
  tone,
  empty,
}: {
  rows: Row[];
  total: number;
  tone: "jade" | "spend";
  empty: string;
}) {
  if (rows.length === 0) return <p className="text-soft">{empty}</p>;
  const top = Math.max(...rows.map((row) => row.value), 1);
  return (
    <ul className="-mx-2 space-y-0.5">
      {rows.map((row) => {
        const share = total > 0 ? Math.round((row.value / total) * 100) : 0;
        const body = (
          <>
            {tone === "jade" ? (
              <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-jade-wash text-jade-ink [&_svg]:size-3.5">
                {row.icon}
              </span>
            ) : (
              row.icon
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="min-w-0 flex-1 truncate">{row.label}</span>
                <Money value={row.value} cents={false} className="tab" />
              </div>
              <div className="mt-1 flex items-center gap-2">
                <div className="h-1 min-w-0 flex-1 rounded-full bg-sunken">
                  <div
                    className={cx(
                      "h-full rounded-full",
                      tone === "jade" ? "bg-jade/70" : "bg-spend",
                    )}
                    style={{ width: `${(row.value / top) * 100}%` }}
                  />
                </div>
                <span className="tab w-9 shrink-0 text-right text-2xs text-faint">{share}%</span>
              </div>
              {row.note && <div className="mt-0.5 text-13">{row.note}</div>}
            </div>
          </>
        );
        const className = "flex items-start gap-3 rounded-lg px-2 py-2";
        return (
          <li key={row.id}>
            {row.to ? (
              <Link to={row.to} className={cx(className, "hover:bg-sunken")}>
                {body}
              </Link>
            ) : (
              <div className={className}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function History({
  months,
  selected,
  current,
}: {
  months: MonthTotals[];
  selected: string;
  current: View;
}) {
  const full = months.filter(
    (item) => item.month !== current.month && item.month !== current.months[0]?.month,
  );
  const typical = full.filter((item) => !current.ignored.has(item.month));
  const average = typical.length
    ? typical.reduce((total, item) => total + item.income - item.spent, 0) / typical.length
    : null;
  // Tight on phones so all four columns fit without scrolling sideways.
  const pad = "px-5 first:pl-5 last:pr-5 max-md:px-1.5 max-md:first:pl-4 max-md:last:pr-4";
  const head = cx(pad, "py-2 text-left text-13 font-normal text-faint");
  const cell = cx(pad, "py-3 max-md:text-13");
  return (
    <>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead className="border-b">
            <tr>
              <th className={head}>Mês</th>
              <th className={cx(head, "text-right")}>Entrou</th>
              <th className={cx(head, "text-right")}>Saiu</th>
              <th className={cx(head, "text-right")}>Sobrou</th>
            </tr>
          </thead>
          <tbody>
            {months.map((item) => {
              const left = item.income - item.spent;
              const active = item.month === selected;
              return (
                <tr
                  key={item.month}
                  className={cx(
                    "relative border-b last:border-b-0 hover:bg-sunken/60",
                    active && "bg-sunken",
                  )}
                >
                  <td className={cell}>
                    {/* The button stretches over the whole row, so any part of it picks the month. */}
                    <button
                      type="button"
                      aria-current={active ? "true" : undefined}
                      className={cx(
                        "text-left after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:rounded-sm focus-visible:after:ring-2 focus-visible:after:ring-jade/60",
                        active && "font-medium",
                      )}
                      onClick={() =>
                        setQuery({ m: item.month === current.month ? null : item.month })
                      }
                    >
                      <span className="max-md:hidden">{formatMonthLong(item.month)}</span>
                      <span className="md:hidden">{formatMonthYear(item.month)}</span>
                    </button>
                    {item.month === current.month && (
                      <span className="ml-2 align-middle max-md:mt-0.5 max-md:ml-0 max-md:block">
                        <Pill>em andamento</Pill>
                      </span>
                    )}
                    {current.ignored.has(item.month) && (
                      <span className="ml-2 align-middle max-md:mt-0.5 max-md:ml-0 max-md:block">
                        <Pill tone="warn">atípico</Pill>
                      </span>
                    )}
                  </td>
                  <td className={cx(cell, "tab text-right")}>
                    <Money value={item.income} cents={false} />
                  </td>
                  <td className={cx(cell, "tab text-right")}>
                    <Money value={item.spent} cents={false} />
                  </td>
                  <td
                    className={cx(
                      cell,
                      "tab text-right font-medium",
                      left < 0 ? "text-bad" : "text-jade-ink",
                    )}
                  >
                    <Money value={left} cents={false} plus />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {average !== null && (
        <p className="border-t px-5 py-3 text-13 text-soft max-md:px-4">
          {average >= 0 ? "Num mês normal, sobram " : "Num mês normal, faltam "}
          <Money value={Math.abs(average)} cents={false} className="font-medium text-ink" />.
          {current.ignored.size > 0 && " Meses atípicos ficam fora dessa média."}
        </p>
      )}
    </>
  );
}
