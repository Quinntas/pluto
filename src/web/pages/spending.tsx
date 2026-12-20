import {
  ChevronLeft,
  ChevronRight,
  PieChart,
  Target,
  TrendingDown,
  TrendingUp,
} from "lucide-react";
import { useMemo, useState } from "react";
import { category } from "@core/categories.ts";
import { addMonths, dayOf, daysInMonth, formatMonthLong, monthOf } from "@core/dates.ts";
import { brl0, pct } from "@core/money.ts";
import type { CategoryId } from "@core/types.ts";
import { MonthColumns, SpendCalendar } from "@web/charts/blocks.tsx";
import { OutlookChart } from "@web/charts/outlook-chart.tsx";
import { monthPace, outlooks, type Outlook } from "@core/outlook.ts";
import { MonthPicker } from "@web/ui/pickers.tsx";
import { run, useSnapshot, useView } from "@web/lib/data.ts";
import { href, Link, navigate, setQuery, useLocation } from "@web/lib/router.tsx";
import { CategoryIcon, Delta, spendCategories } from "@web/ui/bits.tsx";
import {
  Button,
  cx,
  Dialog,
  Empty,
  Field,
  Meter,
  Money,
  MoneyInput,
  Page,
  Panel,
  Stat,
} from "@web/ui/kit.tsx";

export function MonthSwitch({
  month,
  first,
  last,
  today,
}: {
  month: string;
  first: string;
  last: string;
  today: string;
}) {
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon"
        aria-label="Mês anterior"
        disabled={month <= first}
        onClick={() => setQuery({ m: addMonths(month, -1) })}
      >
        <ChevronLeft />
      </Button>
      <MonthPicker
        compact
        className="min-w-40 justify-center"
        value={month}
        today={today}
        min={first}
        max={last}
        onChange={(value) => setQuery({ m: value === last ? null : value })}
      />
      <Button
        variant="ghost"
        size="icon"
        aria-label="Próximo mês"
        disabled={month >= last}
        onClick={() => setQuery({ m: month === addMonths(last, -1) ? null : addMonths(month, 1) })}
      >
        <ChevronRight />
      </Button>
    </div>
  );
}

export function Spending() {
  const snapshot = useSnapshot();
  const current = useView();
  const { query } = useLocation();
  const [editing, setEditing] = useState(false);
  const first = current.months[0]?.month ?? current.month;
  const month = query.m && current.monthMap.has(query.m) ? query.m : current.month;
  const totals = current.monthMap.get(month);
  const index = current.months.findIndex((item) => item.month === month);
  const prior = current.months.slice(Math.max(1, index - 3), index);
  const usualOf = (id?: CategoryId) =>
    prior.length
      ? prior.reduce((sum, item) => sum + (id ? (item.byCategory.get(id) ?? 0) : item.spent), 0) /
        prior.length
      : 0;
  const usual = usualOf();
  const live = month === current.month;
  const progress = live ? dayOf(current.today) / daysInMonth(month) : 1;
  const budgets = snapshot.settings.budgets;

  const { merchants, byDay, count } = useMemo(() => {
    const byMerchant = new Map<string, { total: number; count: number; category: CategoryId }>();
    const days = new Map<string, number>();
    let n = 0;
    for (const tx of current.txs) {
      if (tx.kind !== "expense" || monthOf(tx.date) !== month) continue;
      n += 1;
      const entry = byMerchant.get(tx.merchant) ?? { total: 0, count: 0, category: tx.category };
      entry.total -= tx.amount;
      entry.count += 1;
      byMerchant.set(tx.merchant, entry);
      days.set(tx.date, (days.get(tx.date) ?? 0) - tx.amount);
    }
    return {
      merchants: [...byMerchant.entries()].sort((a, b) => b[1].total - a[1].total).slice(0, 8),
      byDay: days,
      count: n,
    };
  }, [current.txs, month]);

  const ids = new Set<CategoryId>([
    ...(totals?.byCategory.keys() ?? []),
    ...(Object.keys(budgets) as CategoryId[]),
  ]);
  const rows = [...ids]
    .map((id) => ({
      id,
      value: totals?.byCategory.get(id) ?? 0,
      usual: usualOf(id),
      budget: budgets[id] ?? null,
    }))
    .filter((row) => row.value > 0 || row.budget)
    .sort((a, b) => b.value - a.value);
  const top = Math.max(1, ...rows.map((row) => Math.max(row.value, row.usual, row.budget ?? 0)));
  const biggest = rows[0];

  return (
    <Page
      title="Gastos"
      lead="Tudo o que saiu das suas contas, sem transferências e investimentos."
      actions={
        <MonthSwitch month={month} first={first} last={current.month} today={current.today} />
      }
    >
      <Panel>
        <div className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4">
          <Stat
            label={live ? "Gasto até agora" : "Gasto"}
            note={
              <Delta
                value={
                  live ? current.pace.projected + current.pace.committed : (totals?.spent ?? 0)
                }
                usual={usual}
                prefix={live ? "No ritmo atual, " : ""}
              />
            }
          >
            <Money value={totals?.spent ?? 0} cents={false} />
          </Stat>
          <Stat
            label="Um mês normal"
            note={
              prior.length
                ? `Média ${prior.length === 1 ? "do mês anterior" : `dos ${prior.length} meses anteriores`}`
                : "Precisa de um mês completo"
            }
          >
            <Money value={usual} cents={false} />
          </Stat>
          <Stat label="Maior categoria" note={biggest ? category(biggest.id).name : "—"}>
            <Money value={biggest?.value ?? 0} cents={false} />
          </Stat>
          <Stat
            label="Compras"
            note={count ? `${brl0((totals?.spent ?? 0) / count)} em média` : undefined}
          >
            <span className="tab">{count}</span>
          </Stat>
        </div>
        <div className="mt-6">
          <MonthColumns
            months={current.months.slice(-12)}
            selected={month}
            onSelect={(value) => setQuery({ m: value === current.month ? null : value })}
            mode="spent"
            height={180}
          />
        </div>
      </Panel>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Panel
          title="Categorias"
          aside={
            <button
              type="button"
              className="inline-flex items-center gap-1.5 hover:text-ink"
              onClick={() => setEditing(true)}
            >
              <Target className="size-3.5" />
              Orçamentos
            </button>
          }
        >
          {rows.length === 0 ? (
            <Empty icon={<PieChart />} title={`Nenhum gasto em ${formatMonthLong(month)}`} />
          ) : (
            <ul className="space-y-4">
              {rows.map((row) => (
                <li key={row.id}>
                  <Link
                    to={href("/transactions", { cat: row.id, m: month })}
                    className="flex items-start gap-3"
                  >
                    <CategoryIcon id={row.id} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-3">
                        <span className="truncate">{category(row.id).name}</span>
                        <span className="tab shrink-0">
                          <Money value={row.value} cents={false} />
                          {row.budget !== null && (
                            <span className="text-faint">
                              {" "}
                              / <Money value={row.budget} cents={false} />
                            </span>
                          )}
                        </span>
                      </div>
                      <div className="mt-1.5">
                        {row.budget !== null ? (
                          <Meter
                            value={row.value}
                            max={row.budget}
                            mark={live ? progress : undefined}
                          />
                        ) : (
                          <div className="relative h-1.5 rounded-full bg-sunken">
                            <div
                              className="h-full rounded-full bg-spend"
                              style={{ width: `${(row.value / top) * 100}%` }}
                            />
                            {row.usual > 0 && (
                              <div
                                className="absolute -top-0.5 h-2.5 w-0.5 rounded-full bg-ink/70"
                                style={{ left: `${Math.min(99.5, (row.usual / top) * 100)}%` }}
                              />
                            )}
                          </div>
                        )}
                      </div>
                      <div className="mt-1 flex justify-between gap-3 text-13">
                        <span className="text-faint">
                          {row.usual > 0 ? `Normal ${brl0(row.usual)}` : "Novo neste mês"}
                        </span>
                        {row.budget !== null ? (
                          <span
                            className={
                              row.value > row.budget
                                ? "text-bad"
                                : live && row.value > row.budget * progress * 1.1
                                  ? "text-warn"
                                  : "text-soft"
                            }
                          >
                            {row.value > row.budget
                              ? `${brl0(row.value - row.budget)} acima`
                              : `${brl0(row.budget - row.value)} restantes`}
                          </span>
                        ) : (
                          // A month in progress only gets a verdict once it is already past a usual month.
                          (!live || row.value > row.usual) && (
                            <Delta value={row.value} usual={row.usual} />
                          )
                        )}
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <div className="grid content-start gap-4">
          <Panel title="Por dia">
            <SpendCalendar
              month={month}
              today={current.today}
              byDay={byDay}
              onPick={(date) => navigate(href("/transactions", { d: date, kind: "expense" }))}
            />
          </Panel>
          <Panel title="Onde mais gastou" flush>
            {merchants.length === 0 ? (
              <p className="px-5 pb-5 text-soft">Nenhuma compra neste mês.</p>
            ) : (
              <ul className="px-2 pb-2">
                {merchants.map(([name, entry]) => (
                  <li key={name}>
                    <Link
                      to={href("/transactions", { q: name, m: month })}
                      className="flex items-center gap-3 rounded-lg px-3 py-2 hover:bg-sunken"
                    >
                      <CategoryIcon id={entry.category} size="sm" />
                      <span className="min-w-0 flex-1 truncate">{name}</span>
                      <span className="text-13 text-faint">{entry.count}×</span>
                      <span className="tab w-24 text-right">
                        <Money value={entry.total} cents={false} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </div>

      <Trends />

      <BudgetDialog open={editing} onClose={() => setEditing(false)} />
    </Page>
  );
}

/** Where each category has been and where it is heading, as small multiples. */
function Trends() {
  const current = useView();
  const { query } = useLocation();
  const list = outlooks(current).filter((item) => item.level >= 3_000 || item.current > 0);
  const open = list.find((item) => item.id === query.c) ?? null;
  if (list.length === 0) return null;
  return (
    <>
      <Panel
        title="Para onde cada categoria vai"
        className="mt-4"
        aside={<span className="text-13 text-faint">Próximos 6 meses</span>}
      >
        <p className="-mt-1 mb-4 max-w-2xl text-13 text-soft">
          Cada gráfico mostra os últimos 12 meses e a previsão. A faixa verde é onde o gasto deve
          ficar em 8 de cada 10 meses. Meses atípicos aparecem apagados e não entram na conta.
        </p>
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {list.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => setQuery({ c: item.id })}
                className="w-full rounded-xl border p-3.5 text-left hover:border-line-strong hover:bg-sunken/50"
              >
                <div className="flex items-center gap-2.5">
                  <CategoryIcon id={item.id} size="sm" />
                  <span className="min-w-0 flex-1 truncate font-medium">
                    {category(item.id).name}
                  </span>
                  <Direction value={item.direction} />
                </div>
                <div className="mt-2 flex items-baseline justify-between gap-2 text-13">
                  <span className="tab text-base font-semibold">
                    <Money value={item.level} cents={false} />
                    <span className="text-13 font-normal text-faint"> /mês</span>
                  </span>
                  <span className="text-faint">{pct(item.share * 100)} do total</span>
                </div>
                <div className="mt-2">
                  <OutlookChart outlook={item} compact height={56} />
                </div>
              </button>
            </li>
          ))}
        </ul>
      </Panel>
      <Dialog
        open={open !== null}
        onClose={() => setQuery({ c: null })}
        title={open ? category(open.id).name : ""}
        wide
      >
        {open && <TrendDetail outlook={open} />}
      </Dialog>
    </>
  );
}

function Direction({ value }: { value: number }) {
  if (Math.abs(value) < 3) return <span className="text-13 text-faint">estável</span>;
  const up = value > 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span
      className={cx("inline-flex items-center gap-1 text-13", up ? "text-warn" : "text-jade-ink")}
    >
      <Icon className="size-3.5" />
      {up ? "+" : "−"}
      {pct(Math.abs(value)).replace("−", "")}
    </span>
  );
}

function TrendDetail({ outlook }: { outlook: Outlook }) {
  const current = useView();
  const [now] = outlook.projection;
  const heading = monthPace(current, outlook.current, outlook.level);
  const next = outlook.projection.slice(1);
  const total = next.reduce((sum, point) => sum + point.p50, 0);
  return (
    <div>
      <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
        <Stat label="Mês normal" note="Média recente, sem meses atípicos">
          <Money value={outlook.level} cents={false} />
        </Stat>
        <Stat label="Este mês" note={`Até agora ${brl0(outlook.current)}`}>
          <Money value={heading} cents={false} />
        </Stat>
        <Stat
          label="Tendência"
          note={Math.abs(outlook.trend) < 1_000 ? "Sem mudança clara" : "Por mês, perdendo força"}
        >
          <span className="tab">
            {outlook.trend >= 0 ? "+" : "−"}
            {brl0(Math.abs(outlook.trend))}
          </span>
        </Stat>
        <Stat
          label={`Próximos ${next.length} meses`}
          note={`${brl0(total / Math.max(1, next.length))} por mês`}
        >
          <Money value={total} cents={false} />
        </Stat>
      </div>
      <div className="mt-5">
        <OutlookChart outlook={outlook} height={240} />
      </div>
      <table className="mt-5 w-full text-13">
        <caption className="sr-only">Previsão por mês</caption>
        <thead>
          <tr className="text-left text-faint">
            <th className="pb-2 font-normal">Mês</th>
            <th className="pb-2 text-right font-normal">Previsto</th>
            <th className="pb-2 text-right font-normal">Faixa provável</th>
          </tr>
        </thead>
        <tbody>
          {outlook.projection.map((point) => (
            <tr key={point.month} className="border-t">
              <td className="py-1.5 capitalize">
                {formatMonthLong(point.month)}
                {point === now && <span className="text-faint"> · em andamento</span>}
              </td>
              <td className="tab py-1.5 text-right">{brl0(point.p50)}</td>
              <td className="tab py-1.5 text-right text-soft">
                {brl0(point.p10)} – {brl0(point.p90)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="mt-4 flex justify-end">
        <Link
          to={href("/transactions", { cat: outlook.id })}
          className="text-13 text-jade-ink hover:underline"
        >
          Ver transações
        </Link>
      </div>
    </div>
  );
}

function BudgetDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const snapshot = useSnapshot();
  const current = useView();
  const [draft, setDraft] = useState<Partial<Record<CategoryId, number | null>>>({});
  const value = (id: CategoryId) =>
    id in draft ? (draft[id] ?? null) : (snapshot.settings.budgets[id] ?? null);
  const average = (id: CategoryId) => {
    const past = current.months.slice(1, -1).slice(-3);
    return past.length
      ? past.reduce((sum, item) => sum + (item.byCategory.get(id) ?? 0), 0) / past.length
      : 0;
  };
  const save = () => {
    const budgets: Partial<Record<CategoryId, number>> = {};
    for (const item of spendCategories) {
      const amount = value(item.id);
      if (amount && amount > 0) budgets[item.id] = amount;
    }
    run({ type: "settings.save", value: { budgets } }, { message: "Orçamentos salvos" });
    setDraft({});
    onClose();
  };
  return (
    <Dialog
      open={open}
      onClose={() => {
        setDraft({});
        onClose();
      }}
      title="Orçamentos mensais"
      note="Deixe vazio para não ter orçamento. A dica é sua média dos últimos três meses."
      wide
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" onClick={save}>
            Salvar orçamentos
          </Button>
        </>
      }
    >
      <div className="grid gap-x-5 gap-y-4 sm:grid-cols-2">
        {spendCategories.map((item) => (
          <Field
            key={item.id}
            label={item.name}
            hint={average(item.id) > 0 ? `Costuma ser ${brl0(average(item.id))}` : undefined}
          >
            {(id) => (
              <MoneyInput
                id={id}
                value={value(item.id)}
                onChange={(amount) => setDraft((old) => ({ ...old, [item.id]: amount }))}
                placeholder="Sem orçamento"
                className={cx(value(item.id) && "border-jade/50")}
              />
            )}
          </Field>
        ))}
      </div>
    </Dialog>
  );
}
