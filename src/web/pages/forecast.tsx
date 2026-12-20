import { CalendarPlus, RotateCcw } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { addMonths, diffMonths, formatMonthShort, formatMonthYear } from "@core/dates.ts";
import { project, type Band } from "@core/forecast.ts";
import { brl0, brlCompact, pct } from "@core/money.ts";
import type { Assumptions, LifeEvent, Snapshot } from "@core/types.ts";
import { planInput, type View } from "@core/view.ts";
import { Legend, TimeChart, TipRows } from "@web/charts/time-chart.tsx";
import { newId, run, useSnapshot, useView } from "@web/lib/data.ts";
import { setQuery, useLocation } from "@web/lib/router.tsx";
import { MonthPicker } from "@web/ui/pickers.tsx";
import {
  Button,
  Confirm,
  cx,
  Dialog,
  Field,
  Input,
  Money,
  MoneyInput,
  Page,
  Panel,
  Segmented,
  Slider,
  Stat,
  Switch,
  Tip,
} from "@web/ui/kit.tsx";

const RANGES = ["1", "5", "10", "20", "30"] as const;
type Range = (typeof RANGES)[number];

interface Levers {
  income: number;
  variable: number;
  investShare: number;
  equityShare: number;
  incomeGrowth: number;
  cdiMultiple: number;
}

const firstAt = (bands: Band[], target: number, key: "p50" | "p10") =>
  bands.find((band) => band[key] >= target) ?? null;

function savedLevers(snapshot: Snapshot, current: View): Levers {
  const a = snapshot.settings.assumptions;
  return {
    income: current.plan.income,
    variable: current.plan.variable,
    investShare: a.investShare,
    equityShare: a.equityShare,
    incomeGrowth: a.incomeGrowth,
    cdiMultiple: a.cdiMultiple,
  };
}

function withLevers(snapshot: Snapshot, current: View, months: number, value: Levers) {
  const assumptions: Assumptions = {
    ...snapshot.settings.assumptions,
    investShare: value.investShare,
    equityShare: value.equityShare,
    incomeGrowth: value.incomeGrowth,
    cdiMultiple: value.cdiMultiple,
  };
  return planInput(snapshot, current, months, {
    income: value.income,
    variable: value.variable,
    assumptions,
  });
}

export function Forecast() {
  const snapshot = useSnapshot();
  const current = useView();
  const { query } = useLocation();
  const range: Range = RANGES.includes(query.r as Range) ? (query.r as Range) : "10";
  const real = query.real === "1";
  const months = Number(range) * 12;
  const a = snapshot.settings.assumptions;

  const saved = savedLevers(snapshot, current);
  const [draft, setDraft] = useState<Partial<Levers>>({});
  const levers: Levers = { ...saved, ...draft };
  const changed = (Object.keys(draft) as (keyof Levers)[]).some((key) => draft[key] !== saved[key]);
  // Sliders move at once; the simulation catches up a frame later.
  const settled = useDeferredValue(JSON.stringify(levers));
  const paths = months > 120 ? 400 : 600;
  const projection = useMemo(
    () => project(withLevers(snapshot, current, months, JSON.parse(settled) as Levers), { paths }),
    [snapshot, current, months, settled, paths],
  );
  const baseline = useMemo(
    () =>
      changed
        ? project(withLevers(snapshot, current, months, savedLevers(snapshot, current)), { paths })
        : null,
    [snapshot, current, months, changed, paths],
  );

  const bands = real ? projection.real : projection.bands;
  const base = baseline ? (real ? baseline.real : baseline.bands) : null;
  const end = bands.at(-1) as Band;
  const yearStep = Number(range) <= 5 ? 1 : Number(range) <= 10 ? 2 : 5;
  const startYear = Number(current.month.slice(0, 4));
  const xTicks = [];
  for (let year = 0; year <= Number(range); year += yearStep) {
    const at = year * 12 - Number(current.month.slice(5, 7)) + 1;
    if (year === 0) xTicks.push({ at: 0, label: "Hoje" });
    else if (at > 0 && at <= months) xTicks.push({ at, label: String(startYear + year) });
  }
  const monthlySpend = current.plan.fixed + current.plan.yearlyReserve + levers.variable;
  const surplusYear =
    current.plan.surplusWithExtras +
    (levers.income - saved.income) -
    (levers.variable - saved.variable);
  const fi = monthlySpend * 12 * 25;
  const realBands = projection.real;
  const milestones = [10_000_000, 25_000_000, 50_000_000, 100_000_000, ...(fi > 0 ? [fi] : [])]
    .toSorted((x, y) => x - y)
    .map((target) => ({
      target,
      fi: target === fi,
      median: firstAt(realBands, target, "p50"),
      cautious: firstAt(realBands, target, "p10"),
    }));
  const events = snapshot.events.filter((event) => {
    const index = diffMonths(current.month, event.month);
    return index >= 0 && index <= months;
  });

  return (
    <Page
      title="Projeção"
      lead="Centenas de futuros possíveis para o seu dinheiro, a partir da sua renda, dos seus gastos e do boletim Focus do Banco Central."
      actions={
        <>
          <div className="flex items-center gap-2 text-13 text-soft">
            <Switch
              checked={real}
              onChange={(value) => setQuery({ real: value ? "1" : null })}
              label="Mostrar em dinheiro de hoje"
            />
            <span aria-hidden="true">Dinheiro de hoje</span>
          </div>
          <Segmented
            label="Horizonte"
            value={range}
            onChange={(value) => setQuery({ r: value === "10" ? null : value })}
            options={RANGES.map((value) => ({ value, label: `${value}a` }))}
          />
        </>
      }
    >
      <Summary ruin={baseline ? baseline.ruin : projection.ruin} />

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <Panel>
          <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
            <div>
              <div className="eyebrow uppercase">
                Patrimônio provável em {formatMonthYear(end.month)}
              </div>
              <div className="mt-1.5 text-4xl font-semibold tracking-tight text-jade-ink max-md:text-3xl">
                <Money value={end.p50} cents={false} />
              </div>
              <p className="mt-1 text-soft">
                8 em cada 10 futuros ficam entre{" "}
                <Money value={end.p10} cents={false} className="text-ink" /> e{" "}
                <Money value={end.p90} cents={false} className="text-ink" />
                {real ? ", em dinheiro de hoje." : "."}
              </p>
            </div>
            <Legend
              items={[
                { label: "Mais provável", color: "var(--jade)" },
                { label: "Metade dos futuros", color: "var(--jade)", wash: true },
                ...(base ? [{ label: "Seu plano salvo", color: "var(--soft)", dash: true }] : []),
              ]}
            />
          </div>
          <TimeChart
            className="mt-5"
            label="Patrimônio projetado"
            height={300}
            xs={bands.map((band) => band.index)}
            count={bands.length}
            bands={[
              {
                low: bands.map((band) => band.p10),
                high: bands.map((band) => band.p90),
                opacity: 0.1,
              },
              {
                low: bands.map((band) => band.p25),
                high: bands.map((band) => band.p75),
                opacity: 0.16,
              },
            ]}
            lines={[
              ...(base
                ? [
                    {
                      id: "saved",
                      values: base.map((band) => band.p50),
                      color: "var(--soft)",
                      dash: true,
                      width: 1.5,
                    },
                  ]
                : []),
              {
                id: "median",
                values: bands.map((band) => band.p50),
                color: "var(--jade)",
                end: true,
              },
            ]}
            marks={events.map((event) => ({
              at: diffMonths(current.month, event.month),
              label: event.name,
            }))}
            xTicks={xTicks}
            zero={false}
            tooltip={(index) => {
              const band = bands[index] as Band;
              return (
                <TipRows
                  title={formatMonthYear(band.month)}
                  rows={[
                    { label: "Cenário bom", value: <Money value={band.p90} cents={false} /> },
                    {
                      label: "Mais provável",
                      value: <Money value={band.p50} cents={false} />,
                      color: "var(--jade)",
                    },
                    { label: "Cenário ruim", value: <Money value={band.p10} cents={false} /> },
                    ...(base?.[index]
                      ? [
                          {
                            label: "Plano salvo",
                            value: <Money value={base[index].p50} cents={false} />,
                            color: "var(--soft)",
                          },
                        ]
                      : []),
                  ]}
                />
              );
            }}
          />
          <div className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 border-t pt-4 lg:grid-cols-4">
            <Stat label="Sobra por mês" note="média do ano, com 13º e férias">
              <span className={surplusYear < 0 ? "text-bad" : ""}>
                <Money value={surplusYear} cents={false} />
              </span>
            </Stat>
            <Stat label="Cenário ruim" note="1 em 10 futuros termina abaixo">
              <Money value={end.p10} cents={false} />
            </Stat>
            <Stat label="Cenário bom" note="1 em 10 termina acima">
              <Money value={end.p90} cents={false} />
            </Stat>
            <Stat label="Chance de zerar" note="dinheiro e investimentos em zero">
              <span className={projection.ruin > 0.05 ? "text-bad" : ""}>
                {projection.ruin < 0.01 ? "Menos de 1%" : pct(Math.round(projection.ruin * 100))}
              </span>
            </Stat>
          </div>
        </Panel>

        <Panel
          title="E se…"
          aside={
            changed && (
              <button
                type="button"
                className="inline-flex items-center gap-1 hover:text-ink"
                onClick={() => setDraft({})}
              >
                <RotateCcw className="size-3.5" />
                Voltar
              </button>
            )
          }
        >
          <div className="space-y-5">
            <Slider
              label="Renda por mês"
              value={levers.income}
              min={0}
              max={Math.max(2_000_000, saved.income * 2)}
              step={50_000}
              format={(value) => <Money value={value} cents={false} />}
              onChange={(income) => setDraft((old) => ({ ...old, income }))}
            />
            <Slider
              label="Gasto do dia a dia por mês"
              value={levers.variable}
              min={0}
              max={Math.max(1_000_000, saved.variable * 2)}
              step={10_000}
              format={(value) => <Money value={value} cents={false} />}
              onChange={(variable) => setDraft((old) => ({ ...old, variable }))}
            />
            <Slider
              label="Sobra investida"
              value={levers.investShare}
              min={0}
              max={100}
              step={5}
              format={(value) => `${value}%`}
              onChange={(investShare) => setDraft((old) => ({ ...old, investShare }))}
            />
            <Slider
              label="Em ações"
              value={levers.equityShare}
              min={0}
              max={100}
              step={5}
              format={(value) => `${value}%`}
              onChange={(equityShare) => setDraft((old) => ({ ...old, equityShare }))}
              hint="O resto acompanha o CDI."
            />
            <Slider
              label="Retorno da renda fixa"
              value={levers.cdiMultiple}
              min={80}
              max={130}
              step={1}
              format={(value) => `${value}% do CDI`}
              onChange={(cdiMultiple) => setDraft((old) => ({ ...old, cdiMultiple }))}
            />
            <Slider
              label="Reajuste por ano"
              value={levers.incomeGrowth}
              min={-5}
              max={15}
              step={0.5}
              format={(value) => pct(value)}
              onChange={(incomeGrowth) => setDraft((old) => ({ ...old, incomeGrowth }))}
            />
          </div>
          {changed && (
            <div className="mt-5 border-t pt-4">
              <p className="text-13 text-soft">
                Mais provável:{" "}
                <Money
                  value={end.p50 - ((base?.at(-1) as Band | undefined)?.p50 ?? end.p50)}
                  plus
                  cents={false}
                  className="text-ink"
                />{" "}
                em relação ao seu plano salvo.
              </p>
              <Button
                variant="primary"
                className="mt-3 w-full"
                onClick={() => {
                  run(
                    {
                      type: "settings.save",
                      value: {
                        assumptions: {
                          ...a,
                          investShare: levers.investShare,
                          equityShare: levers.equityShare,
                          incomeGrowth: levers.incomeGrowth,
                          cdiMultiple: levers.cdiMultiple,
                          variableSpend:
                            draft.variable !== undefined && draft.variable !== saved.variable
                              ? levers.variable
                              : a.variableSpend,
                        },
                      },
                    },
                    {
                      message: "Salvo como seu plano",
                      undo: { type: "settings.save", value: { assumptions: a } },
                    },
                  );
                  setDraft({});
                }}
              >
                Salvar como meu plano
              </Button>
              {draft.income !== undefined && draft.income !== saved.income && (
                <p className="mt-2 text-13 text-faint">
                  A renda vem dos holerites e do histórico. Este ajuste é só para simular.
                </p>
              )}
            </div>
          )}
        </Panel>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Panel title="Marcos" aside="Em dinheiro de hoje">
          <ul className="space-y-3">
            {milestones.map((item) => (
              <li key={item.target} className="flex items-center gap-3">
                <div className="min-w-0 flex-1">
                  <div className="font-medium">
                    {item.fi ? "Independência financeira" : brlCompact(item.target)}
                  </div>
                  <div className="text-13 text-faint">
                    {item.fi
                      ? `${brl0(item.target)}, 25 anos dos seus gastos`
                      : current.netWorth >= item.target
                        ? "Já chegou"
                        : item.cautious
                          ? `Mesmo no cenário ruim, até ${formatMonthYear(item.cautious.month)}`
                          : "Não chega no cenário ruim"}
                  </div>
                </div>
                <span className={item.median ? "text-right" : "text-right text-faint"}>
                  {current.netWorth >= item.target
                    ? "Alcançado"
                    : item.median
                      ? formatMonthYear(item.median.month)
                      : `Depois de ${startYear + Number(range)}`}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
        <Events />
      </div>

      <Panel title="Como funciona" className="mt-4">
        <div className="grid gap-x-8 gap-y-3 text-13 text-soft md:grid-cols-2">
          <p>
            Cada um dos {paths} futuros sorteia seus próprios juros, inflação, retorno da bolsa,
            gastos e a chance de passar alguns meses sem renda ({a.incomeRisk}% ao ano, por{" "}
            {a.gapMonths} meses). Os juros partem do CDI de hoje, {pct(snapshot.market.cdi)}, e
            seguem o boletim Focus{snapshot.market.asOf ? ` de ${snapshot.market.asOf}` : ""}, com a
            divergência entre os economistas como margem.
          </p>
          <p>
            O gasto do dia a dia de <Money value={current.plan.variable} cents={false} /> por mês é
            uma média dos últimos{" "}
            {current.plan.variableMonths.filter((item) => !item.ignored).length} meses normais, com
            mais peso para os recentes
            {current.plan.variableError !== null
              ? `. Testada no seu histórico, errou em média ${pct(Math.round(current.plan.variableError * 100))} por mês, por isso os futuros variam o gasto nessa medida.`
              : "."}{" "}
            Contas, renovações anuais e assinaturas que terminam entram nas datas reais. O 13º e as
            férias entram nos meses em que chegam. Ganhos pagam {a.taxOnGains}% de IR.
          </p>
        </div>
      </Panel>
    </Page>
  );
}

function Events() {
  const snapshot = useSnapshot();
  const current = useView();
  const [editing, setEditing] = useState<LifeEvent | null>(null);
  const events = snapshot.events.toSorted((x, y) => (x.month < y.month ? -1 : 1));
  return (
    <Panel
      title="Eventos"
      aside={
        <button
          type="button"
          className="inline-flex items-center gap-1.5 hover:text-ink"
          onClick={() =>
            setEditing({
              id: newId(),
              name: "",
              month: addMonths(current.month, 12),
              amount: -1_000_000,
            })
          }
        >
          <CalendarPlus className="size-3.5" />
          Adicionar
        </button>
      }
    >
      {events.length === 0 ? (
        <p className="text-soft">
          Um casamento, um carro, um bônus, uma mudança. Valores pontuais num mês mudam todos os
          futuros acima.
        </p>
      ) : (
        <ul className="space-y-1">
          {events.map((event) => (
            <li key={event.id}>
              <button
                type="button"
                onClick={() => setEditing(event)}
                className="-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-lg px-2 py-2 text-left hover:bg-sunken"
              >
                <div className="min-w-0 flex-1">
                  <div className="truncate">{event.name}</div>
                  <div className="text-13 text-faint">{formatMonthYear(event.month)}</div>
                </div>
                <span className={event.amount > 0 ? "tab text-jade-ink" : "tab"}>
                  <Money value={event.amount} plus cents={false} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing && <EventDialog key={editing.id} value={editing} onClose={() => setEditing(null)} />}
    </Panel>
  );
}

function EventDialog({ value, onClose }: { value: LifeEvent; onClose: () => void }) {
  const snapshot = useSnapshot();
  const exists = snapshot.events.some((event) => event.id === value.id);
  const [draft, setDraft] = useState(value);
  const [removing, setRemoving] = useState(false);
  const incoming = draft.amount > 0;
  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title={exists ? value.name : "Novo evento"}
        footer={
          <>
            {exists && (
              <Button
                variant="ghost"
                className="mr-auto text-bad"
                onClick={() => setRemoving(true)}
              >
                Excluir
              </Button>
            )}
            <Button onClick={onClose}>Cancelar</Button>
            <Button
              variant="primary"
              disabled={!draft.name.trim() || !draft.amount || !/^\d{4}-\d{2}$/.test(draft.month)}
              onClick={() => {
                run(
                  { type: "event.save", value: { ...draft, name: draft.name.trim() } },
                  { message: `${draft.name} entrou na projeção` },
                );
                onClose();
              }}
            >
              Salvar
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Segmented
            label="Sentido"
            className="flex w-full"
            value={incoming ? "in" : "out"}
            onChange={(direction) =>
              setDraft((old) => ({
                ...old,
                amount: Math.abs(old.amount) * (direction === "in" ? 1 : -1),
              }))
            }
            options={[
              { value: "out", label: "Saída" },
              { value: "in", label: "Entrada" },
            ]}
          />
          <Field label="O quê">
            {(id) => (
              <Input
                id={id}
                value={draft.name}
                onChange={(event) => setDraft((old) => ({ ...old, name: event.target.value }))}
                placeholder={incoming ? "Bônus de fim de ano" : "Carro novo"}
              />
            )}
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label="Valor">
              {(id) => (
                <MoneyInput
                  id={id}
                  value={Math.abs(draft.amount) || null}
                  onChange={(amount) =>
                    setDraft((old) => ({
                      ...old,
                      amount: Math.abs(amount ?? 0) * (incoming ? 1 : -1),
                    }))
                  }
                />
              )}
            </Field>
            <Field label="Quando">
              {(id) => (
                <MonthPicker
                  id={id}
                  value={draft.month}
                  today={snapshot.today}
                  min={snapshot.today.slice(0, 7)}
                  onChange={(month) => setDraft((old) => ({ ...old, month }))}
                />
              )}
            </Field>
          </div>
        </div>
      </Dialog>
      <Confirm
        open={removing}
        onClose={() => setRemoving(false)}
        title={`Excluir ${value.name}?`}
        action="Excluir"
        onConfirm={() => {
          run(
            { type: "event.remove", id: value.id },
            { message: `${value.name} excluído`, undo: { type: "event.save", value } },
          );
          onClose();
        }}
      >
        Ele sai da projeção e de todas as metas.
      </Confirm>
    </>
  );
}

/** The plain answer first: at this pace, do you keep money or lose it, and why. */
function Summary({ ruin }: { ruin: number }) {
  const snapshot = useSnapshot();
  const current = useView();
  const { plan } = current;
  const extras = plan.extras.reduce((sum, value) => sum + value, 0);
  const trips = plan.yearlySpend.reduce((sum, item) => sum + item.extra, 0);
  const salary = plan.sources.find((item) => item.id === "salary")?.amount ?? 0;
  const tracked = plan.sources.find((item) => item.id === "recurring")?.amount ?? 0;
  const other = plan.sources.find((item) => item.id === "other")?.amount ?? 0;
  const keeps = plan.surplus >= 0;
  const { incomeRisk, gapMonths } = snapshot.settings.assumptions;
  return (
    <Panel>
      <div className="grid gap-x-8 gap-y-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <div>
          <div className="eyebrow uppercase">No ritmo atual</div>
          <h2 className="mt-1.5 text-2xl font-semibold tracking-tight text-balance max-md:text-xl">
            {keeps ? "Você guarda cerca de " : "Você gasta "}
            <Money
              value={Math.abs(plan.surplus)}
              cents={false}
              className={keeps ? "text-jade-ink" : "text-bad"}
            />
            {keeps ? " num mês normal" : " a mais do que ganha num mês normal"}
          </h2>
          <p className="mt-2 text-soft">
            {extras > 0 || trips > 0 ? (
              <>
                Somando o 13º e as férias
                {trips > 0 ? " e tirando as viagens que se repetem" : ""}, a média do ano fica em{" "}
                <Money
                  value={plan.surplusWithExtras}
                  cents={false}
                  className={plan.surplusWithExtras >= 0 ? "text-ink" : "text-bad"}
                />{" "}
                por mês.{" "}
              </>
            ) : null}
            {ruin < 0.05
              ? `O dinheiro não acaba nesse ritmo: só ${ruin < 0.01 ? "menos de 1%" : pct(Math.round(ruin * 100))} dos futuros simulados chegam a zero, quase sempre por ficar ${gapMonths} meses sem renda (risco que a projeção supõe em ${incomeRisk}% ao ano).`
              : `Em ${pct(Math.round(ruin * 100))} dos futuros simulados o dinheiro chega a zero. Veja abaixo o que pesa mais.`}
          </p>

          <dl className="mt-5 space-y-1.5 text-13">
            <div className="eyebrow mb-2 uppercase">A conta de um mês normal</div>
            {salary > 0 && <Row label="Salário líquido" value={salary} />}
            {tracked > 0 && <Row label="Rendas cadastradas" value={tracked} />}
            {other > 0 && (
              <Row
                label="Outras entradas"
                hint="Mediana de 6 meses: Pix recebidos e reembolsos"
                value={other}
              />
            )}
            <Row label="Contas e assinaturas" value={-plan.fixed} />
            {plan.yearlyReserve > 0 && (
              <Row label="Renovações anuais, por mês" value={-plan.yearlyReserve} />
            )}
            <Row
              label="Dia a dia"
              hint="Mercado, restaurantes, compras, transporte e o resto"
              value={-plan.variable}
            />
            <Row label="Sobra" value={plan.surplus} total />
            {(extras > 0 || trips > 0) && (
              <>
                <div className="eyebrow mt-4 mb-2 uppercase">Ao longo do ano, por mês</div>
                {extras > 0 && (
                  <Row
                    label="13º e férias"
                    hint={`${brl0(extras)} por ano`}
                    value={Math.round(extras / 12)}
                  />
                )}
                {trips > 0 && (
                  <Row
                    label="Meses atípicos que se repetem"
                    hint={`${brl0(trips)} por ano acima do normal`}
                    value={-Math.round(trips / 12)}
                  />
                )}
                <Row label="Média do ano" value={plan.surplusWithExtras} total />
              </>
            )}
          </dl>
        </div>
        <SpendMonths />
      </div>
    </Panel>
  );
}

function Row({
  label,
  value,
  hint,
  total = false,
}: {
  label: string;
  value: number;
  hint?: string;
  total?: boolean;
}) {
  return (
    <div
      className={cx(
        "flex items-baseline justify-between gap-4",
        total && "border-t pt-2 font-medium",
      )}
    >
      <dt className="min-w-0">
        <span className={total ? "text-ink" : "text-soft"}>{label}</span>
        {hint && <span className="block text-2xs text-faint">{hint}</span>}
      </dt>
      <dd
        className={cx(
          "tab shrink-0",
          value < 0 && total ? "text-bad" : value > 0 && total ? "text-jade-ink" : "",
        )}
      >
        <Money value={value} plus={value > 0} cents={false} />
      </dd>
    </div>
  );
}

type MonthState = "normal" | "ignored" | "repeats";
const NEXT_STATE: Record<MonthState, MonthState> = {
  normal: "ignored",
  ignored: "repeats",
  repeats: "normal",
};
const STATE_LABEL: Record<MonthState, string> = {
  normal: "Normal",
  ignored: "Atípico",
  repeats: "Atípico, todo ano",
};

/** Each past month of day-to-day spending. Clicking one marks it as atypical, like a trip. */
function SpendMonths() {
  const snapshot = useSnapshot();
  const current = useView();
  const { plan } = current;
  const months = plan.variableMonths;
  const ignored = snapshot.settings.ignoredMonths ?? [];
  const repeats = snapshot.settings.repeatMonths ?? [];
  const stateOf = (month: string): MonthState =>
    repeats.includes(month) ? "repeats" : ignored.includes(month) ? "ignored" : "normal";
  const top = Math.max(1, plan.variable, ...months.map((item) => item.value));
  const used = months.filter((item) => !item.ignored);

  function cycle(month: string) {
    const next = NEXT_STATE[stateOf(month)];
    const without = (list: string[]) => list.filter((item) => item !== month);
    run(
      {
        type: "settings.save",
        value: {
          ignoredMonths: next === "normal" ? without(ignored) : [...without(ignored), month].sort(),
          repeatMonths: next === "repeats" ? [...without(repeats), month].sort() : without(repeats),
        },
      },
      {
        message:
          next === "normal"
            ? `${formatMonthYear(month)} volta a contar como normal`
            : next === "ignored"
              ? `${formatMonthYear(month)} fica fora da média`
              : `${formatMonthYear(month)} fica fora da média, mas o extra se repete todo ano`,
        undo: {
          type: "settings.save",
          value: { ignoredMonths: ignored, repeatMonths: repeats },
        },
      },
    );
  }

  if (months.length === 0) {
    return (
      <div className="grid place-items-center rounded-xl bg-sunken p-6 text-center text-13 text-soft">
        O gasto do dia a dia aparece aqui depois do primeiro mês completo de transações.
      </div>
    );
  }

  return (
    <div className="min-w-0">
      <div className="eyebrow uppercase">Gasto do dia a dia, mês a mês</div>
      <p className="mt-1.5 text-13 text-soft">
        A projeção usa os últimos {used.length} meses normais, não só o último, com mais peso para
        os recentes. Toque num mês fora do comum (uma viagem, uma mudança) para tirá-lo da média. Se
        ele se repete todo ano, toque de novo: o valor acima do normal vira um gasto anual.
      </p>
      <div className="mt-4" role="group" aria-label="Meses usados na média">
        <div className="relative flex h-36 items-end gap-1 border-b">
          <div
            className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-dashed border-jade"
            style={{ bottom: `${(plan.variable / top) * 100}%` }}
          >
            <span className="tab absolute right-0 bottom-1 rounded bg-panel px-1 text-2xs text-jade-ink">
              média {brl0(plan.variable)}
            </span>
          </div>
          {months.map((item) => {
            const state = stateOf(item.month);
            return (
              <Tip
                key={item.month}
                text={
                  <>
                    <span className="font-medium">{formatMonthYear(item.month)}</span>
                    <br />
                    {brl0(item.value)}
                    {item.capped && ` · conta como ${brl0(item.used)}`}
                    <br />
                    <span className="text-faint">{STATE_LABEL[state]}. Toque para mudar.</span>
                  </>
                }
              >
                <button
                  type="button"
                  onClick={() => cycle(item.month)}
                  aria-label={`${formatMonthYear(item.month)}, ${brl0(item.value)}, ${STATE_LABEL[state]}`}
                  className="flex h-full min-w-0 flex-1 items-end justify-center rounded-t-md hover:bg-sunken/70"
                >
                  <span
                    className={cx(
                      "block w-[62%] max-w-6 rounded-t-[4px]",
                      state === "normal"
                        ? "bg-spend"
                        : "bg-spend/20 outline-1 -outline-offset-1 outline-spend outline-dashed",
                    )}
                    style={{ height: `${(item.value / top) * 100}%` }}
                  />
                </button>
              </Tip>
            );
          })}
        </div>
        <div className="mt-1.5 flex gap-1" aria-hidden="true">
          {months.map((item) => {
            const state = stateOf(item.month);
            return (
              <div key={item.month} className="min-w-0 flex-1 text-center leading-none">
                <div className={cx("text-[11px]", state === "normal" ? "text-faint" : "text-warn")}>
                  {formatMonthShort(item.month)}
                </div>
                <div className="mt-1 h-3 text-[10px] text-warn">
                  {state === "repeats" ? "anual" : state === "ignored" ? "fora" : ""}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
