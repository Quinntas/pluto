import { ArrowRight, CalendarClock, Landmark, Lightbulb, Plug } from "lucide-react";
import { useMemo } from "react";
import { category } from "@core/categories.ts";
import {
  formatDay,
  formatMonthLong,
  formatMonthYear,
  formatWeekday,
  MONTHS,
  monthOf,
  relativeDay,
} from "@core/dates.ts";
import { ALL } from "@core/types.ts";
import { insights, type Insight } from "@core/insights.ts";
import { brl0, pct } from "@core/money.ts";
import { planGoal } from "@core/moves.ts";
import { upcoming } from "@core/recurring.ts";
import { categoryAverage } from "@core/view.ts";
import { Spark } from "@web/charts/blocks.tsx";
import { Legend, TimeChart, TipRows } from "@web/charts/time-chart.tsx";
import { connectBank } from "@web/lib/connect.ts";
import { useSnapshot, useView } from "@web/lib/data.ts";
import { href, Link } from "@web/lib/router.tsx";
import { CategoryIcon } from "@web/ui/bits.tsx";
import { Button, cx, Empty, Meter, Money, Page, Panel, Pill } from "@web/ui/kit.tsx";
import { AportesBanner } from "./aportes.tsx";

const TONE: Record<Insight["tone"], string> = {
  act: "bg-jade",
  good: "bg-jade",
  warn: "bg-warn",
  info: "bg-line-strong",
};

export function Overview() {
  const snapshot = useSnapshot();
  const current = useView();
  const { pace, plan } = current;
  const hasTxs = current.txs.length > 0;
  const list = useMemo(() => insights(snapshot, current).slice(0, 5), [snapshot, current]);
  const soon = useMemo(
    () => upcoming(current.recurring, current.today, 14, plan.pause),
    [current, plan],
  );
  const thisMonth = current.monthMap.get(current.month);
  const last = current.months.at(-2);
  const networth = current.netWorthSeries.slice(-120).map((point) => point.value);

  return (
    <Page title="Visão geral" lead={formatWeekday(current.today)}>
      {!hasTxs && <Onboarding />}

      <section className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <Panel>
          <div className="eyebrow uppercase">
            Livre para gastar · {formatMonthLong(current.month).split(" ")[0]}
          </div>
          <div
            className={cx(
              "mt-2 text-[2.6rem] leading-none font-semibold tracking-tight max-md:text-4xl",
              pace.free < 0 ? "text-bad" : "text-ink",
            )}
          >
            <Money value={pace.free} cents={false} />
          </div>
          <p className="mt-2 text-soft">
            {pace.free >= 0 ? (
              <>
                Cerca de <Money value={pace.perDay} cents={false} className="text-ink" /> por dia
                nos {pace.days - pace.day + 1} dias que faltam.
              </>
            ) : (
              <>
                {plan.incomeNow < plan.income
                  ? "Sem salário este mês, isto sai do que você tem guardado."
                  : "Você já passou da renda do mês, depois das contas e da reserva."}
              </>
            )}
          </p>
          <dl className="mt-5 space-y-2 border-t pt-4 text-13">
            <Line
              label="Renda esperada"
              value={plan.incomeNow}
              note={plan.incomeNow < plan.income ? "Sem salário este mês" : undefined}
            />
            <Line
              label="Contas e assinaturas"
              value={-pace.committed}
              note={pace.committedLeft ? `${brl0(pace.committedLeft)} ainda por vir` : "Tudo pago"}
            />
            {snapshot.settings.saveFirst > 0 && (
              <Line label="Guardar primeiro" value={-snapshot.settings.saveFirst} />
            )}
            <Line label="Gasto do dia a dia" value={-pace.spent} />
          </dl>
          {plan.income === 0 && (
            <p className="mt-4 rounded-lg bg-sunken px-3 py-2 text-13 text-soft">
              Envie seus holerites em{" "}
              <Link to="/cash-flow" className="text-jade-ink underline-offset-2 hover:underline">
                Renda e fluxo
              </Link>{" "}
              para este número saber o que entra.
            </p>
          )}
        </Panel>

        <Panel
          title="Ritmo deste mês"
          aside={
            pace.usual && (
              <span className="max-sm:hidden">
                <Legend
                  items={[
                    { label: "Este mês", color: "var(--ink)" },
                    { label: "Mês normal", color: "var(--spend)", dash: true },
                  ]}
                />
              </span>
            )
          }
        >
          {hasTxs ? (
            <>
              <TimeChart
                label="Gasto do dia a dia deste mês comparado com um mês normal"
                count={pace.days}
                height={200}
                lines={[
                  ...(pace.usual
                    ? [{ id: "usual", values: pace.usual, color: "var(--spend)", dash: true }]
                    : []),
                  {
                    id: "actual",
                    values: [
                      ...pace.actual,
                      ...Array.from({ length: pace.days - pace.actual.length }, () => null),
                    ],
                    color: "var(--ink)",
                    end: true,
                  },
                ]}
                xTicks={[1, 8, 15, 22, pace.days].map((day) => ({
                  at: day - 1,
                  label: String(day),
                }))}
                tooltip={(index) => (
                  <TipRows
                    title={`Dia ${index + 1}`}
                    rows={[
                      ...(index < pace.actual.length
                        ? [
                            {
                              label: "Este mês",
                              value: <Money value={pace.actual[index] ?? 0} cents={false} />,
                              color: "var(--ink)",
                            },
                          ]
                        : []),
                      ...(pace.usual
                        ? [
                            {
                              label: "Normal",
                              value: <Money value={pace.usual[index] ?? 0} cents={false} />,
                              color: "var(--spend)",
                            },
                          ]
                        : []),
                    ]}
                  />
                )}
              />
              {pace.usual && (
                <div className="mt-2 sm:hidden">
                  <Legend
                    items={[
                      { label: "Este mês", color: "var(--ink)" },
                      { label: "Mês normal", color: "var(--spend)", dash: true },
                    ]}
                  />
                </div>
              )}
              <p className="mt-3 text-13 text-soft">
                No ritmo de <Money value={pace.projected} cents={false} className="text-ink" /> de
                gasto do dia a dia
                {pace.usual ? (
                  <>
                    , {pace.projected <= (pace.usual.at(-1) ?? 0) ? "abaixo" : "acima"} do normal de{" "}
                    <Money value={pace.usual.at(-1) ?? 0} cents={false} />.
                  </>
                ) : (
                  "."
                )}
              </p>
            </>
          ) : (
            <div className="grid h-[200px] place-items-center rounded-xl bg-sunken text-center text-soft">
              <p className="max-w-[40ch] px-4">
                O gráfico de ritmo aparece quando um banco for conectado. Até lá o Plutus usa o seu
                plano.
              </p>
            </div>
          )}
        </Panel>
      </section>

      <AportesBanner />

      <section className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Tile label="Patrimônio" to="/investments" aside={<Spark values={networth} />}>
          <Money value={current.netWorth} cents={false} />
        </Tile>
        <Tile label="Entrou este mês" to="/cash-flow">
          <Money value={thisMonth?.income ?? 0} cents={false} />
        </Tile>
        <Tile label="Gasto este mês" to="/spending">
          <Money value={thisMonth?.spent ?? 0} cents={false} />
        </Tile>
        <Tile
          label={last ? `Sobrou em ${MONTHS[Number(last.month.slice(5)) - 1]}` : "Sobra mensal"}
          to="/cash-flow"
        >
          {last && last.income > 0 ? (
            <span className={last.income - last.spent < 0 ? "text-bad" : "text-jade-ink"}>
              {pct(Math.round(((last.income - last.spent) / last.income) * 100))}
            </span>
          ) : (
            <Money value={plan.surplus} cents={false} />
          )}
        </Tile>
      </section>

      <section className="mt-4 grid gap-4 lg:grid-cols-2">
        <Panel title="Vale olhar" flush>
          {list.length === 0 ? (
            <Empty icon={<Lightbulb />} title="Nada precisa de você">
              O Plutus confere preços, renovações, renda atrasada e dinheiro parado todo dia.
            </Empty>
          ) : (
            <ul className="divide-y px-5 pb-2 max-md:px-4">
              {list.map((item) => (
                <li key={item.id} className="flex items-start gap-3 py-3">
                  <span className={cx("mt-2 size-1.5 shrink-0 rounded-full", TONE[item.tone])} />
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{item.title}</div>
                    <p className="text-13 text-soft">{item.body}</p>
                  </div>
                  <Link
                    to={item.to}
                    className="mt-0.5 shrink-0 rounded-md px-2 py-1 text-13 text-jade-ink hover:bg-jade-wash max-md:py-2"
                  >
                    {item.action}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <Panel
          title="Próximos dias"
          aside={
            soon.length > 0 && (
              <Money
                value={soon.reduce(
                  (sum, item) => sum + (item.item.kind === "income" ? 0 : item.amount),
                  0,
                )}
                cents={false}
              />
            )
          }
          flush
        >
          {soon.length === 0 ? (
            <Empty icon={<CalendarClock />} title="Nada nas próximas duas semanas" />
          ) : (
            <ul className="px-5 pb-3 max-md:px-4">
              {soon.slice(0, 7).map((item) => (
                <li key={item.id} className="flex items-center gap-3 py-2">
                  <CategoryIcon
                    id={item.item.category}
                    kind={item.item.kind === "income" ? "income" : "expense"}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1 truncate">{item.name}</div>
                  <span className="w-24 shrink-0 text-right text-13 text-faint">
                    {relativeDay(current.today, item.date)}
                  </span>
                  <span
                    className={cx(
                      "tab w-24 shrink-0 text-right",
                      item.item.kind === "income" && "text-jade-ink",
                    )}
                  >
                    <Money
                      value={item.item.kind === "income" ? item.amount : -item.amount}
                      plus={item.item.kind === "income"}
                      cents={false}
                    />
                  </span>
                </li>
              ))}
              {soon.length > 7 && (
                <li className="pt-1">
                  <Link to="/subscriptions" className="text-13 text-soft hover:text-ink">
                    mais {soon.length - 7}
                  </Link>
                </li>
              )}
            </ul>
          )}
        </Panel>
      </section>

      <section className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <TopCategories />
        <div className="grid content-start gap-4">
          <GoalsSummary />
          <Accounts />
        </div>
      </section>
    </Page>
  );
}

function Line({ label, value, note }: { label: string; value: number; note?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="text-soft">
        {label}
        {note && <span className="ml-2 text-faint max-sm:ml-0 max-sm:block">{note}</span>}
      </dt>
      <dd className="tab">
        <Money value={value} cents={false} />
      </dd>
    </div>
  );
}

function Tile({
  label,
  to,
  aside,
  children,
}: {
  label: string;
  to: string;
  aside?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Link
      to={to}
      className="group min-w-0 rounded-2xl border bg-panel p-4 transition-colors hover:border-line-strong"
    >
      <div className="flex items-center justify-between gap-2 text-13 text-soft">
        <span className="truncate">{label}</span>
        <ArrowRight className="size-3.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100" />
      </div>
      <div className="mt-1.5 flex items-end justify-between gap-2">
        <div className="truncate text-xl font-medium tracking-tight">{children}</div>
        <span className="max-sm:hidden">{aside}</span>
      </div>
    </Link>
  );
}

function TopCategories() {
  const current = useView();
  const month = current.monthMap.get(current.month);
  const rows = [...(month?.byCategory.entries() ?? [])].sort((a, b) => b[1] - a[1]).slice(0, 6);
  const top = Math.max(
    1,
    ...rows.map(([id, value]) => Math.max(value, categoryAverage(current, id))),
  );
  return (
    <Panel
      title="Para onde foi este mês"
      aside={
        <Link to="/spending" className="hover:text-ink">
          Todas as categorias
        </Link>
      }
    >
      {rows.length === 0 ? (
        <Empty icon={<Landmark />} title="Nenhum gasto ainda este mês" />
      ) : (
        <ul className="space-y-3.5">
          {rows.map(([id, value]) => {
            const usual = categoryAverage(current, id);
            return (
              <li key={id}>
                <Link
                  to={href("/transactions", { cat: id, m: current.month })}
                  className="flex items-center gap-3 rounded-lg"
                >
                  <CategoryIcon id={id} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="truncate">{category(id).name}</span>
                      <span className="tab">
                        <Money value={value} cents={false} />
                      </span>
                    </div>
                    <div className="relative mt-1.5 h-1.5 rounded-full bg-sunken">
                      <div
                        className="h-full rounded-full bg-spend"
                        style={{ width: `${(value / top) * 100}%` }}
                      />
                      {usual > 0 && (
                        <div
                          className="absolute -top-0.5 h-2.5 w-0.5 rounded-full bg-ink/70"
                          style={{ left: `${Math.min(99.5, (usual / top) * 100)}%` }}
                          title={`Normal ${brl0(usual)}`}
                        />
                      )}
                    </div>
                  </div>
                </Link>
              </li>
            );
          })}
          <li className="pt-1 text-13 text-faint">O traço em cada barra é um mês normal.</li>
        </ul>
      )}
    </Panel>
  );
}

function GoalsSummary() {
  const snapshot = useSnapshot();
  const current = useView();
  const plans = useMemo(
    () =>
      snapshot.goals
        .slice(0, 3)
        .map((goal) => planGoal(snapshot, current, goal, goal.moves, false)),
    [snapshot, current],
  );
  if (plans.length === 0) {
    return (
      <Panel title="Metas">
        <p className="text-soft">
          Defina um alvo e o Plutus calcula a chance de chegar lá e as decisões que aumentam essa
          chance.
        </p>
        <Link
          to={href("/goals", { new: "1" })}
          className="mt-3 inline-flex h-9 items-center rounded-lg bg-jade px-3.5 font-medium text-on-jade hover:brightness-110"
        >
          Criar uma meta
        </Link>
      </Panel>
    );
  }
  return (
    <Panel
      title="Metas"
      aside={
        <Link to="/goals" className="hover:text-ink">
          Todas as metas
        </Link>
      }
    >
      <ul className="space-y-4">
        {plans.map((plan) => (
          <li key={plan.goal.id}>
            <Link to={href("/goals", { g: plan.goal.id })} className="block">
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate font-medium">{plan.goal.name}</span>
                <span className="shrink-0 text-13 text-soft">
                  {plan.status === "done"
                    ? "Alcançada"
                    : `${Math.round(plan.chance * 100)}% até ${formatMonthYear(monthOf(plan.goal.targetDate))}`}
                </span>
              </div>
              <div className="mt-2">
                <Meter value={Math.max(0, plan.start)} max={plan.capital} />
              </div>
              <div className="mt-1 flex justify-between gap-3 text-13 text-faint">
                <Money value={plan.start} cents={false} />
                <span className="truncate">
                  {plan.goal.kind === "income" && (
                    <>
                      <Money value={plan.goal.target} cents={false} />
                      /mês ·{" "}
                    </>
                  )}
                  <Money value={plan.capital} cents={false} />
                </span>
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Accounts() {
  const snapshot = useSnapshot();
  const current = useView();
  if (current.accounts.length === 0) return null;
  return (
    <Panel
      title="Contas"
      aside={
        <Link to="/settings" className="hover:text-ink">
          Gerenciar
        </Link>
      }
    >
      <ul className="space-y-2.5">
        {current.accounts.map((account) => (
          <li key={account.id} className="flex items-center gap-3">
            <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-sunken text-2xs font-semibold text-soft">
              {account.institution.slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate">{account.name}</div>
              <div className="truncate text-13 text-faint">
                {account.institution}
                {account.type === "credit" && account.dueDate
                  ? ` · vence ${formatDay(account.dueDate)}`
                  : ""}
                {snapshot.settings.people.length > 1 && current.scope === ALL
                  ? ` · ${snapshot.settings.people.find((person) => person.id === account.owner)?.name ?? ""}`
                  : ""}
              </div>
            </div>
            <span className={cx("tab", account.balance < 0 && "text-soft")}>
              <Money value={account.balance} cents={false} />
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Onboarding() {
  const snapshot = useSnapshot();
  return (
    <div className="mb-4 flex items-start gap-4 rounded-2xl border border-jade/40 bg-jade-wash p-5 max-md:flex-col max-md:p-4">
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-jade text-on-jade">
        <Plug className="size-5" />
      </span>
      <div className="min-w-0 flex-1">
        <div className="font-medium">Conecte o C6 e o Inter para ver os gastos reais</div>
        <p className="mt-0.5 max-w-[70ch] text-soft">
          Por enquanto o Plutus usa o seu plano: salário, contas e assinaturas. O gasto do dia a dia
          só conta depois que um banco é conectado, então o valor livre para gastar é um teto.
          Conecte pelo Meu Pluggy (grátis, Open Finance) ou importe um extrato.
        </p>
      </div>
      <div className="flex shrink-0 gap-2">
        {snapshot.bankReady ? (
          <Button variant="primary" onClick={() => void connectBank({ sandbox: snapshot.demo })}>
            Conectar um banco
          </Button>
        ) : (
          <Pill tone="warn">Coloque as chaves da Pluggy no .env</Pill>
        )}
        <Link
          to="/settings"
          className="inline-flex h-9 items-center rounded-lg border border-line-strong/70 bg-panel px-3.5 hover:bg-sunken max-md:h-11"
        >
          Importar
        </Link>
      </div>
    </div>
  );
}
