import { Check, PiggyBank } from "lucide-react";
import { useState } from "react";
import { aportesFor, type Aportes } from "@core/aportes.ts";
import { formatDay, formatMonthLong, formatMonthYear } from "@core/dates.ts";
import { ASSET_IDS, investPlan, type AssetId } from "@core/invest.ts";
import type { AporteSettings } from "@core/types.ts";
import { ASSET_COLOR } from "@web/charts/stat-charts.tsx";
import { run, useSnapshot, useView } from "@web/lib/data.ts";
import { Link } from "@web/lib/router.tsx";
import { Button, cx, Meter, Money, MoneyInput, Panel } from "@web/ui/kit.tsx";

const monthName = (month: string) => formatMonthLong(month).split(" ")[0]?.toLowerCase() ?? "";

/** This month's checklist, from the plan and what already reached the investments. */
export function useAportes(): Aportes {
  const snapshot = useSnapshot();
  const current = useView();
  return aportesFor(current, investPlan(current, snapshot), snapshot.settings);
}

function save(settings: AporteSettings, patch: Partial<AporteSettings>, message: string) {
  run(
    { type: "settings.save", value: { aportes: { ...settings, ...patch } } },
    { message, undo: { type: "settings.save", value: { aportes: settings } } },
  );
}

function Tick({
  done,
  seen,
  label,
  onClick,
}: {
  done: boolean;
  /** Done because the money showed up in the accounts, so there is nothing to undo by hand. */
  seen: boolean;
  label: string;
  onClick: () => void;
}) {
  if (seen) {
    return (
      <span
        title="Visto nas suas contas"
        className="grid size-5 shrink-0 place-items-center rounded-md bg-jade text-on-jade max-md:size-6"
      >
        <Check className="size-3.5" strokeWidth={3} />
        <span className="sr-only">Visto nas suas contas</span>
      </span>
    );
  }
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={done}
      aria-label={label}
      onClick={onClick}
      className={cx(
        "grid size-5 shrink-0 place-items-center rounded-md border transition-colors max-md:size-6",
        done ? "border-jade bg-jade text-on-jade" : "border-line-strong hover:border-jade",
      )}
    >
      {done && <Check className="size-3.5" strokeWidth={3} />}
    </button>
  );
}

/** The full checklist, on the investment plan. */
export function AportesPanel() {
  const snapshot = useSnapshot();
  const aportes = useAportes();
  const { pause } = useView().plan;
  const settings = snapshot.settings.aportes;
  const [editing, setEditing] = useState<number | null>(null);
  const { month, items } = aportes;
  const since = settings.since ?? month;

  const toggle = (id: AssetId, on: boolean) => {
    const ticked = new Set(settings.done[month] ?? []);
    if (on) ticked.add(id);
    else ticked.delete(id);
    const done = { ...settings.done, [month]: ASSET_IDS.filter((asset) => ticked.has(asset)) };
    // Old months are dropped so the settings stay small.
    const kept = Object.fromEntries(
      Object.entries(done)
        .filter(([key]) => key >= since)
        .slice(-24),
    );
    save(settings, { done: kept, since }, on ? "Aporte marcado" : "Aporte desmarcado");
  };

  return (
    <Panel
      title={`Aportes de ${monthName(month)}`}
      aside={
        editing === null &&
        !(pause && pause.from <= month) && (
          <button
            type="button"
            className="rounded-md px-1.5 py-0.5 text-jade-ink hover:bg-jade-wash"
            onClick={() => setEditing(aportes.amount)}
          >
            Mudar valor
          </button>
        )
      }
    >
      {editing !== null ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            save(settings, { monthly: editing, since }, "Aporte mensal salvo");
            setEditing(null);
          }}
        >
          <p className="text-13 text-soft">
            Quanto vai para os investimentos todo mês, no dia do salário. O plano divide entre as
            classes.
          </p>
          <MoneyInput
            aria-label="Aporte mensal"
            value={editing}
            onChange={(value) => setEditing(Math.abs(value ?? 0))}
          />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" size="sm" disabled={editing <= 0}>
              Salvar
            </Button>
            <Button size="sm" onClick={() => setEditing(null)}>
              Cancelar
            </Button>
            {settings.monthly !== null && (
              <Button
                size="sm"
                variant="ghost"
                className="ml-auto"
                onClick={() => {
                  save(settings, { monthly: null }, "Voltou para a sobra do mês");
                  setEditing(null);
                }}
              >
                Usar a sobra do mês
              </Button>
            )}
          </div>
        </form>
      ) : aportes.amount <= 0 ? (
        <p className="text-soft">
          {pause && pause.from <= month
            ? `Sem salário até ${formatMonthYear(pause.until)}, não há aporte a fazer. Eles voltam sozinhos no mês seguinte.`
            : "Num mês normal não sobra dinheiro para investir. Defina um valor em “Mudar valor” ou comece pelos gastos na página de Metas."}
        </p>
      ) : (
        <>
          <div className="flex items-baseline justify-between gap-3">
            <div className="text-2xl font-semibold tracking-tight">
              <Money value={aportes.amount} cents={false} />
            </div>
            <div className="text-13 text-soft">
              {aportes.done ? (
                <span className="text-jade-ink">Feito este mês</span>
              ) : (
                <>
                  <Money value={aportes.progress} cents={false} /> feitos
                </>
              )}
            </div>
          </div>
          <div className="mt-2">
            <Meter value={aportes.progress} max={aportes.amount} />
          </div>
          <p className="mt-2 text-13 text-faint">
            {aportes.chosen ? "Valor definido por você" : "A sobra de um mês normal"}
            {aportes.salaryDay
              ? `. O salário caiu em ${formatDay(aportes.salaryDay)}: invista no mesmo dia.`
              : ". Invista no dia em que o salário cair."}
          </p>

          <ul className="mt-4 divide-y">
            {items.map((item) => (
              <li key={item.id} className="flex items-start gap-3 py-3">
                <Tick
                  done={item.done}
                  seen={item.done && !item.ticked}
                  label={`${item.name}: marcar como feito`}
                  onClick={() => toggle(item.id, !item.ticked)}
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span
                      className="size-2.5 shrink-0 rounded-[3px]"
                      style={{ background: ASSET_COLOR[ASSET_IDS.indexOf(item.id)] }}
                    />
                    <span className={cx("truncate", item.done && "text-soft line-through")}>
                      {item.name}
                    </span>
                  </div>
                  <p className="mt-0.5 text-13 text-faint">{item.how}</p>
                  {item.applied > 0 && !item.done && (
                    <p className="mt-0.5 text-13 text-jade-ink">
                      <Money value={item.applied} cents={false} /> já entrou
                    </p>
                  )}
                </div>
                <span className={cx("tab shrink-0", item.done && "text-soft")}>
                  <Money value={item.amount} cents={false} />
                </span>
              </li>
            ))}
          </ul>
          {aportes.unknown > 0 && !aportes.done && (
            <p className="mt-2 text-13 text-soft">
              <Money value={aportes.unknown} cents={false} /> foram para investimentos sem dizer a
              classe, como uma transferência para a corretora. Marque o que já fez.
            </p>
          )}
          {aportes.missed && (
            <p className="mt-3 rounded-lg bg-warn/10 px-3 py-2 text-13 text-warn">
              Em {monthName(aportes.missed.month)} entraram{" "}
              <Money value={aportes.missed.applied} cents={false} /> de{" "}
              <Money value={aportes.missed.planned} cents={false} />. Dá para compensar agora.
            </p>
          )}
        </>
      )}
    </Panel>
  );
}

/** A reminder on the overview, from salary day until the month's investing is done. */
export function AportesBanner() {
  const aportes = useAportes();
  if (aportes.amount <= 0 || aportes.done || !aportes.salaryDay) return null;
  const left = aportes.items.filter((item) => !item.done);
  return (
    <Panel className="mt-4 border-jade/40">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-jade-wash text-jade-ink">
          <PiggyBank className="size-5" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="font-medium">
            O salário caiu. Hora de investir <Money value={aportes.amount} cents={false} />
          </div>
          <p className="mt-0.5 text-13 text-soft">
            {left
              .slice(0, 3)
              .map((item) => item.name)
              .join(", ")}
            {left.length > 3 && ` e mais ${left.length - 3}`}
            {aportes.applied > 0 && (
              <>
                {" "}
                · <Money value={aportes.applied} cents={false} /> já entrou
              </>
            )}
          </p>
          <div className="mt-2.5 max-w-sm">
            <Meter value={aportes.progress} max={aportes.amount} />
          </div>
        </div>
        <Link
          to="/investments"
          className="mt-0.5 shrink-0 rounded-md px-2 py-1 text-13 text-jade-ink hover:bg-jade-wash max-md:py-2"
        >
          Ver aportes
        </Link>
      </div>
    </Panel>
  );
}
