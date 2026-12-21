import { Flag, Pencil, Plus, Sparkles, Wand2 } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { addMonths, durationLabel, formatMonthYear, monthOf } from "@core/dates.ts";
import { brl0, brlCompact, pct } from "@core/money.ts";
import {
  buildPlan,
  comfortableMonths,
  goalCapital,
  planGoal,
  withdrawalRate,
  type GoalPlan,
} from "@core/moves.ts";
import type { Goal } from "@core/types.ts";
import { Legend, TimeChart, TipRows } from "@web/charts/time-chart.tsx";
import { newId, run, useSnapshot, useView } from "@web/lib/data.ts";
import { setQuery, useLocation } from "@web/lib/router.tsx";
import {
  Button,
  Confirm,
  cx,
  Dialog,
  Empty,
  Field,
  Input,
  Meter,
  Money,
  MoneyInput,
  Page,
  Panel,
  Pill,
  Segmented,
  Slider,
  Stat,
  Switch,
} from "@web/ui/kit.tsx";
import { MonthPicker } from "@web/ui/pickers.tsx";

const STATUS: Record<
  GoalPlan["status"],
  { label: string; tone: "jade" | "warn" | "bad" | "quiet" }
> = {
  done: { label: "Alcançada", tone: "jade" },
  "on-track": { label: "No caminho", tone: "jade" },
  tight: { label: "Apertada", tone: "warn" },
  "off-track": { label: "Fora do caminho", tone: "bad" },
};

const KIND_NOTE: Record<Goal["kind"], string> = {
  save: "Dinheiro separado para uma coisa, abastecido pela sobra do mês.",
  networth: "Tudo o que você tem menos as faturas, incluindo investimentos.",
  income:
    "Quanto você quer receber por mês dos investimentos, em dinheiro de hoje, sem gastar o que juntou.",
};

/** The goal's target as people say it: a passive income is per month. */
function TargetLabel({ goal }: { goal: Goal }) {
  return (
    <>
      <Money value={goal.target} cents={false} />
      {goal.kind === "income" && "/mês"}
    </>
  );
}

const chanceTone = (chance: number) =>
  chance >= 0.75 ? "text-jade-ink" : chance >= 0.4 ? "text-warn" : "text-bad";

export function Goals() {
  const snapshot = useSnapshot();
  const current = useView();
  const { query } = useLocation();
  const [editing, setEditing] = useState<Goal | null>(null);
  const goals = snapshot.goals;
  const selected = goals.find((goal) => goal.id === query.g) ?? goals[0] ?? null;
  const summaries = useMemo(
    () => goals.map((goal) => planGoal(snapshot, current, goal, goal.moves, false)),
    [snapshot, current, goals],
  );
  const { plan } = current;
  const monthlySpend = plan.fixed + plan.yearlyReserve + plan.variable;

  const blank = (patch: Partial<Goal> = {}): Goal => ({
    id: newId(),
    name: "",
    kind: "save",
    target: 0,
    targetDate: `${addMonths(current.month, 24)}-01`,
    saved: 0,
    share: 100,
    moves: [],
    createdAt: current.today,
    ...patch,
  });

  // The command palette opens this page with ?new=1 to start a goal right away.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const fresh = useMemo(() => (query.new === "1" ? blank() : null), [query.new]);
  const shown = editing ?? fresh;
  const close = () => {
    setEditing(null);
    if (query.new) setQuery({ new: null });
  };

  const templates = [
    {
      name: "Reserva de emergência",
      kind: "save" as const,
      target:
        Math.round((monthlySpend * snapshot.settings.assumptions.reserveMonths) / 100_000) *
          100_000 || 3_000_000,
      months: 12,
      note: `${snapshot.settings.assumptions.reserveMonths} meses de gastos`,
    },
    {
      name: "Primeiro R$ 1 milhão",
      kind: "networth" as const,
      target: 100_000_000,
      months: 120,
      note: "Tudo o que você tem",
    },
    {
      name: "Renda passiva",
      kind: "income" as const,
      target: 500_000,
      months: 120,
      note: "Viver do que os investimentos rendem",
    },
    {
      name: "Algo grande",
      kind: "save" as const,
      target: 5_000_000,
      months: 24,
      note: "Um carro, uma viagem, uma entrada",
    },
  ];

  return (
    <Page
      title="Metas"
      lead="A chance de chegar lá e as decisões que mais aumentam essa chance."
      actions={
        goals.length > 0 && (
          <Button variant="primary" onClick={() => setEditing(blank())}>
            <Plus />
            Nova meta
          </Button>
        )
      }
    >
      {goals.length === 0 ? (
        <Panel>
          <Empty icon={<Flag />} title="Crie sua primeira meta">
            O Plutus simula centenas de futuros para cada meta e ordena cada mudança possível pelo
            quanto ela ajuda.
          </Empty>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {templates.map((template) => (
              <button
                key={template.name}
                type="button"
                onClick={() =>
                  setEditing(
                    blank({
                      name: template.name,
                      kind: template.kind,
                      target: template.target,
                      targetDate: `${addMonths(current.month, template.months)}-01`,
                    }),
                  )
                }
                className="rounded-xl border p-4 text-left hover:border-jade/50 hover:bg-jade-wash"
              >
                <div className="font-medium">{template.name}</div>
                <div className="mt-0.5 text-13 text-soft">{template.note}</div>
                <div className="mt-3 text-lg font-medium">
                  <Money value={template.target} cents={false} />
                  {template.kind === "income" && "/mês"}
                </div>
              </button>
            ))}
          </div>
        </Panel>
      ) : (
        <div className="grid items-start gap-4 lg:grid-cols-[280px_minmax(0,1fr)]">
          <nav
            aria-label="Metas"
            className="grid gap-2 max-lg:grid-flow-col max-lg:auto-cols-[minmax(220px,1fr)] max-lg:overflow-x-auto max-lg:pb-1"
          >
            {summaries.map((summary) => (
              <button
                key={summary.goal.id}
                type="button"
                onClick={() => setQuery({ g: summary.goal.id })}
                aria-current={summary.goal.id === selected?.id ? "true" : undefined}
                className={cx(
                  "rounded-xl border bg-panel p-4 text-left hover:border-line-strong",
                  summary.goal.id === selected?.id &&
                    "border-jade/60 shadow-[inset_0_0_0_1px_var(--jade)]",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-medium">{summary.goal.name}</span>
                  <Pill tone={STATUS[summary.status].tone}>{STATUS[summary.status].label}</Pill>
                </div>
                <div className="mt-3">
                  <Meter value={Math.max(0, summary.start)} max={summary.capital} />
                </div>
                <div className="mt-1.5 flex justify-between text-13 text-faint">
                  <span>
                    <TargetLabel goal={summary.goal} />
                  </span>
                  <span>{formatMonthYear(monthOf(summary.goal.targetDate))}</span>
                </div>
              </button>
            ))}
          </nav>
          {selected && (
            <Detail key={selected.id} goal={selected} onEdit={() => setEditing(selected)} />
          )}
        </div>
      )}
      {shown && <GoalDialog key={shown.id} value={shown} onClose={close} />}
    </Page>
  );
}

function Detail({ goal, onEdit }: { goal: Goal; onEdit: () => void }) {
  const snapshot = useSnapshot();
  const current = useView();
  const [building, setBuilding] = useState(false);
  const { moves } = goal;
  // Switches flip at once; the heavier simulation follows a frame later.
  const later = useDeferredValue(snapshot);
  const laterView = useDeferredValue(current);
  const laterGoal = useDeferredValue(goal);
  const plan = useMemo(() => planGoal(later, laterView, laterGoal), [later, laterView, laterGoal]);
  const comfortable = comfortableMonths(plan);
  // A passive income goal is measured in today's money, so its chart is too.
  const income = goal.kind === "income";
  const bands = (income ? plan.projection.real : plan.projection.bands).filter(
    (band) => band.index <= Math.max(plan.months + 12, (plan.eta ?? 0) + 6),
  );
  const save = (next: string[]) => run({ type: "goal.save", value: { ...goal, moves: next } });

  const build = () => {
    setBuilding(true);
    // Let the button show its state before the work starts.
    setTimeout(() => {
      const picked = buildPlan(snapshot, current, { ...goal, moves: [] });
      setBuilding(false);
      run(
        { type: "goal.save", value: { ...goal, moves: picked } },
        {
          message: picked.length
            ? `Plano montado com ${picked.length} ${picked.length === 1 ? "decisão" : "decisões"}`
            : "Nenhuma decisão muda as chances o suficiente",
          undo: { type: "goal.save", value: goal },
        },
      );
    }, 30);
  };

  const date = formatMonthYear(monthOf(goal.targetDate));
  return (
    <div className="grid min-w-0 gap-4">
      <Panel>
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold tracking-tight">{goal.name}</h2>
            <p className="text-soft">
              <TargetLabel goal={goal} /> até {date} ·{" "}
              {goal.kind === "networth"
                ? "patrimônio"
                : goal.kind === "income"
                  ? "renda passiva"
                  : `caixinha, ${goal.share}% da sobra`}
            </p>
            {income && (
              <p className="mt-1 text-13 text-faint">
                Pede <Money value={plan.capital} cents={false} /> investidos em dinheiro de hoje,
                tirando {pct(withdrawalRate(snapshot) * 100)} ao ano acima da inflação, o que o
                Tesouro IPCA+ deve pagar depois do IR.
              </p>
            )}
          </div>
          <Button variant="ghost" size="icon" aria-label="Editar meta" onClick={onEdit}>
            <Pencil />
          </Button>
        </div>

        <div className="mt-5 grid gap-x-8 gap-y-5 md:grid-cols-[auto_minmax(0,1fr)]">
          <div>
            <div
              className={cx(
                "text-5xl leading-none font-semibold tracking-tight max-md:text-4xl",
                plan.status === "done" ? "text-jade-ink" : chanceTone(plan.chance),
              )}
            >
              {plan.status === "done" ? "Feito" : `${Math.round(plan.chance * 100)}%`}
            </div>
            <p className="mt-2 text-soft">
              {plan.status === "done" ? "Você já chegou lá." : `de chance de chegar até ${date}`}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-3">
            <Stat
              label="Mais provável"
              note={
                plan.eta === null || plan.eta === plan.months
                  ? undefined
                  : plan.eta > plan.months
                    ? `${durationLabel(plan.eta - plan.months)} depois`
                    : `${durationLabel(plan.months - plan.eta)} antes`
              }
            >
              <span className="text-xl">
                {plan.eta === null
                  ? "Fora de vista"
                  : formatMonthYear(addMonths(current.month, plan.eta))}
              </span>
            </Stat>
            <Stat label="Aposta segura" note="8 em 10 futuros">
              <span className="text-xl">
                {comfortable === null
                  ? "Fora de vista"
                  : formatMonthYear(addMonths(current.month, comfortable))}
              </span>
            </Stat>
            <Stat
              label="Necessário por mês"
              note={
                <>
                  Você coloca <Money value={plan.contributing} cents={false} />
                </>
              }
            >
              <span className={cx("text-xl", plan.needed > plan.contributing ? "text-warn" : "")}>
                <Money value={plan.needed} cents={false} />
              </span>
            </Stat>
          </div>
        </div>

        <div className="mt-6">
          <div className="mb-2 flex items-center justify-between gap-3">
            <Legend
              items={[
                { label: "Mais provável", color: "var(--jade)" },
                { label: "8 em 10 futuros", color: "var(--jade)", wash: true },
                { label: "Alvo", color: "var(--soft)", dash: true },
              ]}
            />
          </div>
          <TimeChart
            label={`Projeção de ${goal.name}`}
            height={240}
            xs={bands.map((band) => band.index)}
            count={bands.length}
            bands={[
              {
                low: bands.map((band) => band.p10),
                high: bands.map((band) => band.p90),
                opacity: 0.12,
              },
            ]}
            lines={[
              {
                id: "median",
                values: bands.map((band) => band.p50),
                color: "var(--jade)",
                end: true,
              },
            ]}
            reference={{ value: plan.capital, label: brlCompact(plan.capital) }}
            marks={[{ at: plan.months, label: date }]}
            xTicks={xTicksFor(bands.at(-1)?.index ?? 12, current.month)}
            tooltip={(index) => {
              const band = bands[index];
              if (!band) return null;
              const chance = plan.projection.reach[band.index] ?? 0;
              return (
                <TipRows
                  title={formatMonthYear(band.month)}
                  rows={[
                    {
                      label: "Mais provável",
                      value: <Money value={band.p50} cents={false} />,
                      color: "var(--jade)",
                    },
                    { label: "Faixa", value: `${brlCompact(band.p10)} – ${brlCompact(band.p90)}` },
                    { label: "Já alcançou", value: `${Math.round(chance * 100)}%` },
                  ]}
                />
              );
            }}
          />
        </div>
      </Panel>

      <Panel
        title="Decisões que ajudam"
        aside={
          plan.status !== "done" && (
            <Button
              size="sm"
              variant={moves.length ? "plain" : "primary"}
              disabled={building}
              onClick={build}
            >
              <Wand2 />
              {building ? "Calculando…" : moves.length ? "Refazer plano" : "Montar meu plano"}
            </Button>
          )
        }
        flush
      >
        {plan.moves.length === 0 ? (
          <Empty
            icon={<Sparkles />}
            title={plan.status === "done" ? "Nada a fazer" : "Nenhuma decisão encontrada ainda"}
          >
            {plan.status === "done"
              ? "Aumente o alvo ou crie uma nova meta."
              : "As decisões vêm das assinaturas, dos gastos e do dinheiro parado. Aparecem quando houver algum histórico."}
          </Empty>
        ) : (
          <>
            <p className="px-5 pb-2 text-13 text-soft max-md:px-4">
              Ordenadas pelo quanto cada uma aumenta a chance de chegar até {date}. Ligar uma a
              coloca no plano desta meta. Nada muda nas suas contas.
            </p>
            <ul className="divide-y px-5 pb-2 max-md:px-4">
              {plan.moves.map((move) => {
                const on = moves.includes(move.id);
                return (
                  <li key={move.id} className="flex items-start gap-4 py-3.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className={cx("font-medium", on && "text-jade-ink")}>
                          {move.title}
                        </span>
                        <Pill>{move.effort}</Pill>
                      </div>
                      <p className="mt-0.5 text-13 text-soft">{move.why}</p>
                      <div className="mt-1.5 flex flex-wrap gap-x-4 text-13">
                        {move.lift >= 0.005 && (
                          <span className="text-jade-ink">+{Math.round(move.lift * 100)} pts</span>
                        )}
                        {(move.sooner ?? 0) > 0 && (
                          <span className="text-ink">{durationLabel(move.sooner ?? 0)} antes</span>
                        )}
                        {move.monthly > 0 && (
                          <span className="text-faint">libera {brl0(move.monthly)}/mês</span>
                        )}
                      </div>
                    </div>
                    <Switch
                      checked={on}
                      label={move.title}
                      onChange={(value) =>
                        save(value ? [...moves, move.id] : moves.filter((id) => id !== move.id))
                      }
                    />
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Panel>
    </div>
  );
}

function xTicksFor(last: number, month: string) {
  const startYear = Number(month.slice(0, 4));
  const offset = 13 - Number(month.slice(5, 7));
  const years = Math.ceil(last / 12);
  const step = years <= 4 ? 1 : years <= 10 ? 2 : 5;
  const ticks = [{ at: 0, label: "Hoje" }];
  for (let year = 1; year <= years; year += 1) {
    const at = offset + (year - 1) * 12;
    if (year % step === 0 && at <= last && at > 4)
      ticks.push({ at, label: String(startYear + year) });
  }
  return ticks;
}

function GoalDialog({ value, onClose }: { value: Goal; onClose: () => void }) {
  const snapshot = useSnapshot();
  const exists = snapshot.goals.some((goal) => goal.id === value.id);
  const [draft, setDraft] = useState(value);
  const [removing, setRemoving] = useState(false);
  const set = <K extends keyof Goal>(key: K, next: Goal[K]) =>
    setDraft((old) => ({ ...old, [key]: next }));
  const valid =
    draft.name.trim() &&
    draft.target > 0 &&
    draft.targetDate.slice(0, 7) > snapshot.today.slice(0, 7);
  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title={exists ? `Editar ${value.name}` : "Nova meta"}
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
              disabled={!valid}
              onClick={() => {
                run(
                  { type: "goal.save", value: { ...draft, name: draft.name.trim() } },
                  { message: exists ? "Meta salva" : `${draft.name} criada` },
                );
                setQuery({ g: draft.id });
                onClose();
              }}
            >
              {exists ? "Salvar" : "Criar meta"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Segmented
            label="Tipo"
            className="flex w-full"
            value={draft.kind}
            onChange={(kind) => set("kind", kind)}
            options={[
              { value: "save", label: "Caixinha" },
              { value: "networth", label: "Patrimônio" },
              { value: "income", label: "Renda passiva" },
            ]}
          />
          <p className="-mt-2 text-13 text-faint">{KIND_NOTE[draft.kind]}</p>
          <Field label="Nome">
            {(id) => (
              <Input
                id={id}
                value={draft.name}
                onChange={(event) => set("name", event.target.value)}
                placeholder="Reserva de emergência"
              />
            )}
          </Field>
          <div className="grid grid-cols-2 gap-4">
            <Field label={draft.kind === "income" ? "Renda por mês" : "Alvo"}>
              {(id) => (
                <MoneyInput
                  id={id}
                  value={draft.target || null}
                  onChange={(amount) => set("target", Math.abs(amount ?? 0))}
                />
              )}
            </Field>
            <Field label="Até">
              {(id) => (
                <MonthPicker
                  id={id}
                  value={draft.targetDate.slice(0, 7)}
                  today={snapshot.today}
                  min={addMonths(snapshot.today.slice(0, 7), 1)}
                  onChange={(month) => set("targetDate", `${month}-01`)}
                />
              )}
            </Field>
          </div>
          {draft.kind === "income" && draft.target > 0 && (
            <p className="text-13 text-soft">
              Pede cerca de <Money value={goalCapital(snapshot, draft)} cents={false} /> investidos,
              em dinheiro de hoje.
            </p>
          )}
          {draft.kind === "save" && (
            <>
              <Field label="Já guardado">
                {(id) => (
                  <MoneyInput
                    id={id}
                    value={draft.saved || null}
                    onChange={(amount) => set("saved", Math.abs(amount ?? 0))}
                  />
                )}
              </Field>
              <Slider
                label="Parte da sobra do mês"
                value={draft.share}
                min={5}
                max={100}
                step={5}
                format={(share) => `${share}%`}
                onChange={(share) => set("share", share)}
              />
            </>
          )}
        </div>
      </Dialog>
      <Confirm
        open={removing}
        onClose={() => setRemoving(false)}
        title={`Excluir ${value.name}?`}
        action="Excluir meta"
        onConfirm={() => {
          run(
            { type: "goal.remove", id: value.id },
            { message: `${value.name} excluída`, undo: { type: "goal.save", value } },
          );
          setQuery({ g: null });
          onClose();
        }}
      >
        O plano e as decisões vão junto.
      </Confirm>
    </>
  );
}
