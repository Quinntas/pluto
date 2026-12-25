import { useState } from "react";
import { addMonths, formatMonthYear, monthOf } from "@core/dates.ts";
import type { SalaryPause } from "@core/types.ts";
import { run, useSnapshot, useView } from "@web/lib/data.ts";
import { Button, Dialog, Field, Select } from "@web/ui/kit.tsx";
import { MonthPicker } from "@web/ui/pickers.tsx";

const save = (before: SalaryPause | null, after: SalaryPause | null, message: string) =>
  run(
    { type: "settings.save", value: { salaryPause: after } },
    { message, undo: { type: "settings.save", value: { salaryPause: before } } },
  );

/** Tells the plan about months between jobs, so it stops counting on a salary that will not come. */
export function SalaryPauseNote() {
  const snapshot = useSnapshot();
  const { pause } = useView().plan;
  const [editing, setEditing] = useState(false);
  return (
    <>
      {pause ? (
        <div className="mt-4 rounded-lg bg-sunken px-3 py-2 text-13 text-soft">
          Sem salário de {formatMonthYear(pause.from)} a {formatMonthYear(pause.until)}. A projeção
          conta com a volta em {formatMonthYear(addMonths(pause.until, 1))}.{" "}
          <button
            type="button"
            className="text-jade-ink underline-offset-2 hover:underline"
            onClick={() => setEditing(true)}
          >
            Mudar
          </button>
        </div>
      ) : (
        <button
          type="button"
          className="mt-4 text-13 text-jade-ink underline-offset-2 hover:underline"
          onClick={() => setEditing(true)}
        >
          Fiquei sem salário
        </button>
      )}
      {editing && (
        <PauseDialog saved={snapshot.settings.salaryPause} onClose={() => setEditing(false)} />
      )}
    </>
  );
}

function PauseDialog({ saved, onClose }: { saved: SalaryPause | null; onClose: () => void }) {
  const snapshot = useSnapshot();
  const { txs, salaryTxs } = useView();
  const month = monthOf(snapshot.today);
  const { people, me } = snapshot.settings;
  // A pause that is already over starts a new one instead of being stretched.
  const current = saved && saved.until >= month ? saved : null;
  const [draft, setDraft] = useState<SalaryPause>(() => {
    if (current) return current;
    // This month's salary already came, so the first one missing is next month's.
    const mine = new Set(
      snapshot.accounts.filter((account) => account.owner === me).map(({ id }) => id),
    );
    const paid = txs.some(
      (tx) => salaryTxs.has(tx.id) && mine.has(tx.accountId) && monthOf(tx.date) === month,
    );
    const from = paid ? addMonths(month, 1) : month;
    return { owner: me, from, until: addMonths(from, 2) };
  });
  return (
    <Dialog
      open
      onClose={onClose}
      title="Meses sem salário"
      note="O salário e o 13º saem da projeção nesses meses e voltam depois. Rescisão, multa do FGTS e seguro-desemprego entram como eventos na Projeção."
      footer={
        <>
          {current && (
            <Button
              variant="ghost"
              className="mr-auto"
              onClick={() => {
                save(saved, null, "O salário voltou para o plano");
                onClose();
              }}
            >
              Já voltei a receber
            </Button>
          )}
          <Button onClick={onClose}>Cancelar</Button>
          <Button
            variant="primary"
            disabled={draft.from > draft.until}
            onClick={() => {
              save(saved, draft, "Meses sem salário salvos");
              onClose();
            }}
          >
            Salvar
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Primeiro mês sem salário">
          {(id) => (
            <MonthPicker
              id={id}
              value={draft.from}
              today={snapshot.today}
              onChange={(from) =>
                setDraft((old) => ({ ...old, from, until: old.until < from ? from : old.until }))
              }
            />
          )}
        </Field>
        <Field label="Último mês sem salário">
          {(id) => (
            <MonthPicker
              id={id}
              value={draft.until}
              today={snapshot.today}
              min={draft.from}
              onChange={(until) => setDraft((old) => ({ ...old, until }))}
            />
          )}
        </Field>
        {people.length > 1 && (
          <Field label="De quem">
            {(id) => (
              <Select
                id={id}
                value={draft.owner}
                onChange={(owner) => setDraft((old) => ({ ...old, owner }))}
                options={people.map((person) => ({ value: person.id, label: person.name }))}
              />
            )}
          </Field>
        )}
      </div>
    </Dialog>
  );
}
