import { Activity, ScanSearch } from "lucide-react";
import { formatDate, formatMonthYear } from "@core/dates.ts";
import { stats, type Shift } from "@core/stats.ts";
import { BacktestChart, Legend, RateBars, ShiftSpark } from "@web/charts/stat-charts.tsx";
import { useView } from "@web/lib/data.ts";
import { href, Link } from "@web/lib/router.tsx";
import { CategoryIcon, categoryName } from "@web/ui/bits.tsx";
import { Empty, Money, Page, Panel, Stat, Tip } from "@web/ui/kit.tsx";

const pp = (value: number, digits = 0) =>
  `${value.toFixed(digits).replace(".", ",").replace("-", "−")}%`;

export function Insights() {
  const current = useView();
  const data = stats(current);
  const { backtest } = data;
  const skill =
    backtest.error !== null && backtest.naiveError
      ? 1 - backtest.error / backtest.naiveError
      : null;
  const trend = data.savingsTrend;

  return (
    <Page
      title="Análises"
      lead="Estatística feita só com o seu histórico: o que mudou de patamar, o que fugiu do padrão e o quanto dá para confiar nas previsões."
    >
      <Panel>
        <div className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4">
          <Stat
            label="Taxa de poupança"
            note={
              trend
                ? trend.p < 0.1
                  ? `${trend.slope > 0 ? "Subindo" : "Caindo"} ${pp(Math.abs(trend.slope))} por ano`
                  : "Sem tendência clara"
                : "Mediana dos últimos 12 meses"
            }
          >
            {data.savingsMedian === null ? "—" : pp(data.savingsMedian * 100)}
          </Stat>
          <Stat label="Custo fixo" note="Contas e assinaturas sobre a renda">
            {data.fixedShare === null ? "—" : pp(data.fixedShare * 100)}
          </Stat>
          <Stat label="Fôlego" note="Meses de custo essencial que o dinheiro cobre">
            {data.runway === null ? "—" : `${data.runway.toFixed(1).replace(".", ",")} meses`}
          </Stat>
          <Stat
            label="Acerto da previsão"
            note={
              skill === null
                ? "Precisa de mais meses"
                : `${skill > 0 ? `${pp(skill * 100)} melhor` : "Não supera"} que repetir o mês anterior`
            }
          >
            {backtest.error === null ? "—" : `±${pp(backtest.error * 100)}`}
          </Stat>
        </div>
      </Panel>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Panel
          title="Quanto da renda sobrou"
          aside={
            trend && (
              <Tip
                text={`Inclinação de Theil–Sen, teste de Mann–Kendall (p = ${trend.p.toFixed(2).replace(".", ",")}). Abaixo de 0,1, a tendência é provavelmente real.`}
              >
                <span className="cursor-help underline decoration-dotted underline-offset-4">
                  {trend.p < 0.1 ? "Tendência real" : "Oscilação normal"}
                </span>
              </Tip>
            )
          }
        >
          {data.savings.length < 3 ? (
            <Empty icon={<Activity />} title="Poucos meses ainda">
              Com três meses completos, a taxa de poupança aparece aqui.
            </Empty>
          ) : (
            <>
              <RateBars months={data.savings} median={data.savingsMedian} />
              <p className="mt-3 text-13 text-soft">
                Renda menos gastos, sem contar transferências e investimentos. Meses atípicos
                aparecem mais claros.
              </p>
            </>
          )}
        </Panel>

        <Panel title="O quanto a previsão acerta">
          {backtest.points.length < 2 ? (
            <Empty icon={<Activity />} title="Poucos meses ainda">
              O teste precisa de pelo menos seis meses de gastos.
            </Empty>
          ) : (
            <>
              <BacktestChart data={backtest} />
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
                <Legend
                  items={[
                    { label: "Gasto real", color: "var(--ink)" },
                    { label: "Previsto na época", color: "var(--jade)" },
                    {
                      label: "Faixa de 80%",
                      color: "color-mix(in oklab, var(--jade) 30%, transparent)",
                    },
                  ]}
                />
              </div>
              <p className="mt-3 text-13 text-soft">
                Cada mês foi previsto só com os meses anteriores, como o app faria na época. A faixa
                vem dos erros passados (previsão conformal), não de uma fórmula.
                {backtest.coverage !== null &&
                  ` O mês real caiu dentro dela em ${pp(backtest.coverage * 100)} das vezes.`}
                {backtest.next && (
                  <>
                    {" "}
                    O próximo mês normal deve ficar entre{" "}
                    <Money value={backtest.next.low} cents={false} /> e{" "}
                    <Money value={backtest.next.high} cents={false} />.
                  </>
                )}
              </p>
            </>
          )}
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Panel title="Mudanças de patamar" aside={data.shifts.length || undefined}>
          {data.shifts.length === 0 ? (
            <p className="text-soft">
              Nenhuma categoria mudou de nível de forma clara. Os gastos variam, mas em torno do
              mesmo patamar.
            </p>
          ) : (
            <ul className="space-y-5">
              {data.shifts.map((shift) => (
                <ShiftRow key={shift.id} shift={shift} />
              ))}
            </ul>
          )}
          <p className="mt-4 text-13 text-faint">
            Segmentação ótima da série mês a mês: um novo patamar só conta quando a diferença supera
            o ruído normal dos seus meses.
          </p>
        </Panel>

        <Panel title="Fora do padrão" aside="Últimos 60 dias">
          {data.unusual.length === 0 ? (
            <Empty icon={<ScanSearch />} title="Nada estranho">
              Nenhuma cobrança muito acima do que o mesmo lugar costuma cobrar.
            </Empty>
          ) : (
            <ul className="divide-y">
              {data.unusual.map((item) => (
                <li key={item.tx.id}>
                  <Link
                    to={href("/transactions", { q: item.tx.merchant })}
                    className="-mx-2 flex items-center gap-3 rounded-lg px-2 py-2.5 hover:bg-sunken/60"
                  >
                    <CategoryIcon id={item.tx.category} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate">{item.tx.merchant}</div>
                      <div className="text-13 text-faint">
                        {formatDate(item.tx.date)} ·{" "}
                        {item.basis === "merchant"
                          ? "costuma ser"
                          : `em ${categoryName(item.tx.category).toLowerCase()}, costuma ser`}{" "}
                        <Money value={item.typical} cents={false} />
                        {item.more > 0 && ` · e mais ${item.more}`}
                      </div>
                    </div>
                    <span className="tab font-medium">
                      <Money value={-item.tx.amount} cents={false} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          <p className="mt-4 text-13 text-faint">
            Comparado com as compras anteriores no mesmo lugar (ou na mesma categoria, para lugares
            novos) em escala logarítmica, com mediana e desvio absoluto. Meses atípicos ficam de
            fora.
          </p>
        </Panel>
      </div>
    </Page>
  );
}

function ShiftRow({ shift }: { shift: Shift }) {
  const up = shift.after > shift.before;
  const change = (shift.after / Math.max(1, shift.before) - 1) * 100;
  const name = shift.id === "total" ? "Gasto total" : categoryName(shift.id);
  return (
    <li className="grid grid-cols-[minmax(0,1fr)_120px] items-center gap-4">
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          {shift.id !== "total" && <CategoryIcon id={shift.id} />}
          <span className="truncate font-medium">{name}</span>
        </div>
        <p className="mt-1 text-13 text-soft">
          {up ? "Subiu" : "Caiu"} de <Money value={shift.before} cents={false} /> para{" "}
          <Money value={shift.after} cents={false} /> por mês desde {formatMonthYear(shift.month)}{" "}
          <span className={up ? "text-warn" : "text-jade-ink"}>
            ({up ? "+" : "−"}
            {pp(Math.abs(change))})
          </span>
        </p>
      </div>
      <ShiftSpark shift={shift} />
    </li>
  );
}
