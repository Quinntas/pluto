import { CalendarClock, Check } from "lucide-react";
import { useState } from "react";
import { addDays, formatDate, relativeDay } from "@core/dates.ts";
import type { PlannedInvestment } from "@core/types.ts";
import { newId, run, useSnapshot, useView } from "@web/lib/data.ts";
import {
  Button,
  cx,
  Dialog,
  Field,
  Input,
  Money,
  MoneyInput,
  Panel,
  Pill,
  Select,
} from "@web/ui/kit.tsx";
import { DatePicker } from "@web/ui/pickers.tsx";

const save = (before: PlannedInvestment[], after: PlannedInvestment[], message: string) =>
  run(
    { type: "settings.save", value: { planned: after } },
    { message, undo: { type: "settings.save", value: { planned: before } } },
  );

/** Investments with a day set to make them. They check themselves off once seen in the accounts. */
export function PlannedPanel() {
  const snapshot = useSnapshot();
  const { planned, today } = useView();
  const all = snapshot.settings.planned;
  const [editing, setEditing] = useState<PlannedInvestment | null>(null);
  return (
    <Panel
      title="Aplicações programadas"
      className="mt-4"
      aside={
        <button
          type="button"
          className="inline-flex items-center gap-1.5 hover:text-ink"
          onClick={() =>
            setEditing({
              id: newId(),
              name: "",
              amount: 0,
              date: addDays(today, 7),
              owner: snapshot.settings.me,
              done: false,
            })
          }
        >
          <CalendarClock className="size-3.5" />
          Programar
        </button>
      }
    >
      {planned.length === 0 ? (
        <p className="text-soft">
          Escolha o dia e o valor de um investimento. O Plutus lembra você na data e já conta com
          ele na projeção.
        </p>
      ) : (
        <ul className="divide-y">
          {planned.map(({ item, days, done, seen }) => (
            <li key={item.id} className="flex items-center gap-3 py-2.5">
              <button
                type="button"
                role="checkbox"
                aria-checked={done}
                aria-label={`${item.name}: marcar como feita`}
                disabled={seen}
                title={seen ? "Visto nas suas contas" : undefined}
                onClick={() =>
                  save(
                    all,
                    all.map((other) =>
                      other.id === item.id ? { ...other, done: !item.done } : other,
                    ),
                    item.done ? "Aplicação reaberta" : "Aplicação feita",
                  )
                }
                className={cx(
                  "grid size-5 shrink-0 place-items-center rounded-md border transition-colors max-md:size-6",
                  done
                    ? "border-jade bg-jade text-on-jade"
                    : "border-line-strong hover:border-jade",
                )}
              >
                {done && <Check className="size-3.5" strokeWidth={3} />}
              </button>
              <button
                type="button"
                onClick={() => setEditing(item)}
                className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left"
              >
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-2">
                    <span className={cx("truncate", done && "text-soft line-through")}>
                      {item.name}
                    </span>
                    {!done && days < 0 && <Pill tone="warn">Atrasada</Pill>}
                  </span>
                  <span className="block text-13 text-faint">
                    {formatDate(item.date)}
                    {done
                      ? seen
                        ? " · vista nas contas"
                        : " · feita"
                      : ` · ${relativeDay(today, item.date)}`}
                  </span>
                </span>
                <span className={cx("tab shrink-0", done && "text-soft")}>
                  <Money value={item.amount} cents={false} />
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {editing && (
        <PlannedDialog key={editing.id} value={editing} onClose={() => setEditing(null)} />
      )}
    </Panel>
  );
}

function PlannedDialog({ value, onClose }: { value: PlannedInvestment; onClose: () => void }) {
  const snapshot = useSnapshot();
  const { planned: all, people } = snapshot.settings;
  const exists = all.some((item) => item.id === value.id);
  const [draft, setDraft] = useState(value);
  const set = <K extends keyof PlannedInvestment>(key: K, next: PlannedInvestment[K]) =>
    setDraft((old) => ({ ...old, [key]: next }));
  return (
    <Dialog
      open
      onClose={onClose}
      title={exists ? value.name : "Programar aplicação"}
      note="O Plutus não move dinheiro. Você aplica no app do banco."
      footer={
        <>
          {exists && (
            <Button
              variant="ghost"
              className="mr-auto text-bad"
              onClick={() => {
                save(
                  all,
                  all.filter((item) => item.id !== value.id),
                  `${value.name} excluída`,
                );
                onClose();
              }}
            >
              Excluir
            </Button>
          )}
          <Button onClick={onClose}>Cancelar</Button>
          <Button
            variant="primary"
            disabled={!draft.name.trim() || draft.amount <= 0}
            onClick={() => {
              const next = { ...draft, name: draft.name.trim() };
              save(
                all,
                exists ? all.map((item) => (item.id === next.id ? next : item)) : [...all, next],
                `${next.name} programada`,
              );
              onClose();
            }}
          >
            Salvar
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Onde">
          {(id) => (
            <Input
              id={id}
              value={draft.name}
              onChange={(event) => set("name", event.target.value)}
              placeholder="CDB de liquidez diária"
            />
          )}
        </Field>
        <Field label="Valor">
          {(id) => (
            <MoneyInput
              id={id}
              value={draft.amount || null}
              onChange={(amount) => set("amount", Math.abs(amount ?? 0))}
            />
          )}
        </Field>
        <Field label="Dia">
          {(id) => (
            <DatePicker
              id={id}
              value={draft.date}
              today={snapshot.today}
              onChange={(date) => date && set("date", date)}
            />
          )}
        </Field>
        {people.length > 1 && (
          <Field label="De quem">
            {(id) => (
              <Select
                id={id}
                value={draft.owner}
                onChange={(owner) => set("owner", owner)}
                options={people.map((person) => ({ value: person.id, label: person.name }))}
              />
            )}
          </Field>
        )}
      </div>
    </Dialog>
  );
}
