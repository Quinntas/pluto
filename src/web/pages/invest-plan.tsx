import { useState } from "react";
import { addMonths, formatMonthYear } from "@core/dates.ts";
import { ASSET_IDS, investPlan, PROFILES, type InvestPlan } from "@core/invest.ts";
import { pct } from "@core/money.ts";
import type { Investor, RiskProfile } from "@core/types.ts";
import {
  ASSET_COLOR,
  FrontierChart,
  IDLE_COLOR,
  Legend,
  ScenarioChart,
  scenarioColor,
} from "@web/charts/stat-charts.tsx";
import { run, useSnapshot, useView } from "@web/lib/data.ts";
import { Field, Input, Money, Panel, Segmented, Select, Stat } from "@web/ui/kit.tsx";

const pp = (value: number, digits = 1) =>
  `${value.toFixed(digits).replace(".", ",").replace("-", "−")}%`;

const LIMIT_TEXT: Record<InvestPlan["risk"]["limit"], string> = {
  profile: "o seu perfil",
  horizon: "o tempo até a aposentadoria",
  theory: "a própria teoria",
};

export function PlanView() {
  const snapshot = useSnapshot();
  const current = useView();
  const plan = investPlan(current, snapshot);
  const { risk, cm } = plan;
  const name = (id: (typeof plan.rows)[number]["id"]) =>
    id === "idle" ? "Parado na conta" : cm.assets[ASSET_IDS.indexOf(id)]!.name;
  const color = (id: (typeof plan.rows)[number]["id"]) =>
    id === "idle" ? IDLE_COLOR : ASSET_COLOR[ASSET_IDS.indexOf(id)]!;
  const planScenario = plan.scenarios.find((item) => item.id === "plan")!;
  const startYear = Number(current.today.slice(0, 4));

  return (
    <div className="space-y-4">
      <Profile />

      <Panel>
        <div className="grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div>
            <div className="font-mono text-2xs tracking-wider text-faint uppercase">
              Carteira sugerida · {PROFILES[risk.profile].label.toLowerCase()}
            </div>
            <h2 className="mt-2 text-2xl font-medium tracking-tight text-balance">
              {Math.round(risk.share * 100)}% em ativos de risco no longo prazo, rendendo cerca de{" "}
              <span className="text-jade-ink">{pp(plan.expected.real)}</span> ao ano acima da
              inflação
            </h2>
            <p className="mt-3 text-soft">
              Já descontado o IR. Seu salário CLT funciona como uma renda fixa que você já tem
              {risk.humanCapital > 0 && (
                <>
                  {" "}
                  (vale uns <Money value={risk.humanCapital} cents={false} /> em{" "}
                  {risk.yearsToRetire} anos)
                </>
              )}
              , então a teoria aceitaria até {Math.round(risk.theory * 100)}% em risco. Quem limitou
              foi {LIMIT_TEXT[risk.limit]}.
              {!risk.ageKnown && " Informe seu ano de nascimento acima para ajustar o prazo."}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-5 self-start">
            <Stat label="Retorno esperado" note={`${pp(cm.inflation)} de inflação esperada`}>
              {pp(plan.expected.nominal)} ao ano
            </Stat>
            <Stat label="Oscilação típica" note="Desvio padrão de um ano">
              ±{pp(plan.expected.vol)}
            </Stat>
            <Stat label="Num ano ruim" note="Média dos 5% piores anos, já com caudas gordas">
              <span className="text-warn">{pp(plan.expected.shortfall)}</span>
            </Stat>
            <Stat
              label={`Supera o pós-fixado em ${plan.horizonYears} anos`}
              note="Nos futuros simulados, com os mesmos aportes"
            >
              {pct(Math.round(plan.beatsSafe * 100))} das vezes
            </Stat>
          </div>
        </div>
      </Panel>

      <Panel title="Hoje e no plano">
        <div className="space-y-2">
          {(["now", "target"] as const).map((key) => {
            const total = plan.rows.reduce((sum, row) => sum + Math.max(0, row[key]), 0);
            return (
              <div key={key} className="flex items-center gap-3">
                <span className="w-20 shrink-0 text-13 text-soft">
                  {key === "now" ? "Hoje" : "No plano"}
                </span>
                <div className="flex h-7 flex-1 gap-0.5" aria-hidden="true">
                  {plan.rows
                    .filter((row) => row[key] > 0)
                    .map((row) => (
                      <div
                        key={row.id}
                        className="rounded-sm first:rounded-l-lg last:rounded-r-lg"
                        style={{
                          width: `${(row[key] / Math.max(1, total)) * 100}%`,
                          minWidth: 4,
                          background: color(row.id),
                        }}
                      />
                    ))}
                </div>
              </div>
            );
          })}
        </div>
        <div className="relative mt-5 overflow-x-auto">
          <table className="w-full min-w-[560px] text-left">
            <thead className="text-13 text-faint">
              <tr>
                <th className="pb-2 font-normal">Classe</th>
                <th className="pb-2 text-right font-normal">Hoje</th>
                <th className="pb-2 text-right font-normal">No plano</th>
                <th className="pb-2 text-right font-normal">Mover</th>
              </tr>
            </thead>
            <tbody>
              {plan.rows.map((row) => {
                const move = row.target - row.now;
                const index = ASSET_IDS.indexOf(row.id as never);
                return (
                  <tr key={row.id} className="border-t align-top">
                    <td className="py-2.5 pr-4">
                      <div className="flex items-center gap-2.5">
                        <span
                          className="size-2.5 shrink-0 rounded-[3px]"
                          style={{ background: color(row.id) }}
                        />
                        {name(row.id)}
                        {index >= 0 && (
                          <span className="text-13 text-faint">
                            {Math.round(plan.weights[index]! * 100)}% do longo prazo
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 pl-5 text-13 text-faint">
                        {row.id === "idle" ? "Para as contas do mês" : cm.assets[index]!.how}
                        {row.id === "pos" && plan.reserveTarget > 0 && " · inclui a reserva"}
                      </div>
                    </td>
                    <td className="tab py-2.5 pr-4 text-right whitespace-nowrap">
                      <Money value={row.now} cents={false} />
                    </td>
                    <td className="tab py-2.5 pr-4 text-right whitespace-nowrap">
                      <Money value={row.target} cents={false} />
                    </td>
                    <td
                      className={`tab py-2.5 text-right whitespace-nowrap ${Math.abs(move) < 10_000 ? "text-faint" : move > 0 ? "text-jade-ink" : "text-soft"}`}
                    >
                      {Math.abs(move) < 10_000 ? "—" : <Money value={move} plus cents={false} />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Panel title="Passo a passo">
          <ol className="space-y-4">
            {plan.moves.map((move, index) => (
              <li key={move.id} className="flex gap-3">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-sunken text-13 font-medium tab">
                  {index + 1}
                </span>
                <div className="min-w-0">
                  <div className="font-medium">
                    {move.title}
                    {move.worth !== null && move.worth > 0 && (
                      <span className="ml-2 text-13 font-normal text-jade-ink">
                        +<Money value={move.worth} cents={false} /> por ano
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-13 text-soft">{move.body}</p>
                </div>
              </li>
            ))}
          </ol>
        </Panel>
        <Panel
          title="Todo mês"
          aside={plan.monthly > 0 ? <Money value={plan.monthly} cents={false} /> : undefined}
        >
          {plan.monthly <= 0 ? (
            <p className="text-soft">
              Num mês normal não sobra dinheiro para investir. Comece pelos gastos na página de
              Metas.
            </p>
          ) : (
            <>
              <p className="mb-4 text-13 text-soft">
                A sobra de um mês normal.{" "}
                {plan.reserveMonthsLeft
                  ? `Vai toda para a reserva por ${plan.reserveMonthsLeft} ${plan.reserveMonthsLeft === 1 ? "mês" : "meses"}, depois segue o plano.`
                  : "Cada parte vai para onde a carteira está mais longe do alvo, então quase nunca é preciso vender para rebalancear."}
              </p>
              <ul className="space-y-2.5">
                {plan.monthlySplit.map((item) => (
                  <li key={item.id} className="flex items-center gap-2.5">
                    <span
                      className="size-2.5 shrink-0 rounded-[3px]"
                      style={{ background: color(item.id) }}
                    />
                    <span className="min-w-0 flex-1 truncate">{name(item.id)}</span>
                    <span className="tab">
                      <Money value={item.amount} cents={false} />
                    </span>
                  </li>
                ))}
              </ul>
              {current.plan.extras.some((value) => value > 0) && (
                <p className="mt-4 text-13 text-faint">
                  O 13º e as férias (
                  <Money
                    value={current.plan.extras.reduce((sum, value) => sum + value, 0)}
                    cents={false}
                  />{" "}
                  por ano) seguem a mesma divisão, ou vão para uma meta.
                </p>
              )}
            </>
          )}
        </Panel>
      </div>

      <Panel title={`Os próximos ${plan.horizonYears} anos, em dinheiro de hoje`}>
        <div className="mb-4">
          <Legend
            items={plan.scenarios.map((item) => ({
              label: item.label,
              color: scenarioColor(item.id),
            }))}
          />
        </div>
        <ScenarioChart scenarios={plan.scenarios} startYear={startYear} />
        <div className="mt-4 grid gap-4 sm:grid-cols-3">
          {plan.scenarios.map((item) => (
            <div key={item.id} className="rounded-xl bg-sunken/60 px-4 py-3">
              <div className="flex items-center gap-2 text-13 text-soft">
                <span
                  className="size-2 rounded-full"
                  style={{ background: scenarioColor(item.id) }}
                />
                {item.label}
              </div>
              <div className="mt-1 text-lg font-medium tab">
                <Money value={item.p50} cents={false} />
              </div>
              {plan.goal && (
                <div className="mt-0.5 text-13 text-faint">
                  {plan.goal.name}:{" "}
                  {item.eta === null
                    ? `depois de ${startYear + plan.horizonYears}`
                    : `por volta de ${formatMonthYear(addMonths(current.month, item.eta))}`}
                  {item.reach !== null &&
                    item.reach >= 0.01 &&
                    ` (${pct(Math.round(item.reach * 100))} até a data)`}
                </div>
              )}
            </div>
          ))}
        </div>
        <p className="mt-4 text-13 text-faint">
          Mediana de 800 futuros simulados mês a mês, investindo a sobra média de{" "}
          <Money value={Math.max(0, current.plan.surplusWithExtras)} cents={false} /> por mês. A
          faixa verde mostra 8 em cada 10 futuros da carteira sugerida
          {planScenario.p10 > 0 && (
            <>
              {" "}
              (de <Money value={planScenario.p10} cents={false} /> a{" "}
              <Money value={planScenario.p90} cents={false} /> no fim)
            </>
          )}
          .
        </p>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Panel title="Como a carteira foi escolhida">
          <FrontierChart
            frontier={plan.frontier}
            assets={cm.assets}
            chosen={{ real: plan.expected.real, vol: plan.expected.vol, share: risk.share }}
          />
          <p className="mt-3 text-13 text-soft">
            A linha é a melhor mistura para cada nível de oscilação. Os retornos esperados foram
            sorteados centenas de vezes dentro da sua incerteza e as carteiras vencedoras foram
            somadas (otimização reamostrada), para não apostar tudo numa estimativa. Nenhuma classe
            de risco passa de 60% da parte de risco.
          </p>
        </Panel>
        <Panel
          title="Premissas"
          aside={snapshot.market.live ? "Banco Central, Focus" : "Valores padrão"}
        >
          <table className="w-full text-left">
            <thead className="text-13 text-faint">
              <tr>
                <th className="pb-2 font-normal">Classe</th>
                <th className="pb-2 text-right font-normal">Bruto</th>
                <th className="pb-2 text-right font-normal">Real líq.</th>
                <th className="pb-2 text-right font-normal">Oscila</th>
              </tr>
            </thead>
            <tbody className="text-13">
              {cm.assets.map((asset, index) => (
                <tr key={asset.id} className="border-t">
                  <td className="py-2 pr-2">
                    <span className="flex items-center gap-2">
                      <span
                        className="size-2 shrink-0 rounded-full"
                        style={{ background: ASSET_COLOR[index] }}
                      />
                      {asset.name}
                    </span>
                  </td>
                  <td className="tab py-2 text-right">{pp(asset.nominal)}</td>
                  <td className="tab py-2 text-right">{pp(asset.real)}</td>
                  <td className="tab py-2 text-right text-soft">±{pp(asset.vol, 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="mt-3 text-13 text-faint">
            Bruto é antes do IR; real líquido, depois do IR e da inflação, e é o que decide. CDI
            médio de {pp(cm.cdi)} e IPCA de {pp(cm.inflation)} nos próximos 10 anos, pelo boletim
            Focus. Dólar subindo {pp(cm.dollar)} ao ano. Ações Brasil: CDI + 3%. Metade de cada
            estimativa de risco é puxada para um prêmio igual por unidade de risco. Isto é
            planejamento, não recomendação individual de investimento.
          </p>
        </Panel>
      </div>
    </div>
  );
}

function Profile() {
  const snapshot = useSnapshot();
  const { investor, assumptions } = snapshot.settings;
  const save = (patch: Partial<Investor>) =>
    run({ type: "settings.save", value: { investor: { ...investor, ...patch } } });
  const [birth, setBirth] = useState(investor.birthYear ? String(investor.birthYear) : "");
  const year = Number(snapshot.today.slice(0, 4));
  return (
    <Panel>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <Field label="Perfil de risco">
          {() => (
            <Segmented<RiskProfile>
              label="Perfil de risco"
              value={investor.profile}
              onChange={(profile) => save({ profile })}
              options={(Object.keys(PROFILES) as RiskProfile[]).map((value) => ({
                value,
                label: PROFILES[value].label,
              }))}
            />
          )}
        </Field>
        <Field label="Ano de nascimento">
          {(id) => (
            <Input
              id={id}
              inputMode="numeric"
              className="w-28"
              placeholder="1994"
              value={birth}
              onChange={(event) => setBirth(event.target.value.replace(/\D/g, "").slice(0, 4))}
              onBlur={() => {
                const value = Number(birth);
                if (!birth) save({ birthYear: null });
                else if (value >= 1920 && value <= year - 16) save({ birthYear: value });
                else setBirth(investor.birthYear ? String(investor.birthYear) : "");
              }}
            />
          )}
        </Field>
        <Field label="Aposentar aos">
          {(id) => (
            <Select
              id={id}
              value={String(investor.retireAge)}
              onChange={(value) => save({ retireAge: Number(value) })}
              options={[45, 50, 55, 60, 65, 70].map((age) => ({
                value: String(age),
                label: `${age} anos`,
              }))}
            />
          )}
        </Field>
        <Field label="Reserva">
          {(id) => (
            <Select
              id={id}
              value={String(assumptions.reserveMonths)}
              onChange={(value) =>
                run({
                  type: "settings.save",
                  value: { assumptions: { ...assumptions, reserveMonths: Number(value) } },
                })
              }
              options={[3, 4, 6, 9, 12].map((months) => ({
                value: String(months),
                label: `${months} meses`,
              }))}
            />
          )}
        </Field>
      </div>
      <p className="mt-4 text-13 text-faint">
        Conservador aceita até 25% em risco, moderado 55%, arrojado 85%. Num ano ruim, a carteira
        pode cair; o perfil certo é o que você mantém sem vender no pior momento.
      </p>
    </Panel>
  );
}
