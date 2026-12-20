import { Plus, Repeat, Sparkles } from "lucide-react";
import { useState } from "react";
import { category } from "@core/categories.ts";
import { addDays, formatDate, formatDay, relativeDayInline } from "@core/dates.ts";
import { brl, brl0 } from "@core/money.ts";
import { monthlyCost, yearlyCost, type Candidate, type RecurringState } from "@core/recurring.ts";
import { ALL, type Cadence, type Recurring, type RecurringKind } from "@core/types.ts";
import { newId, run, useSnapshot, useView } from "@web/lib/data.ts";
import { CategoryIcon, categoryOptions, personName } from "@web/ui/bits.tsx";
import {
  Button,
  Confirm,
  cx,
  Dialog,
  Empty,
  Field,
  Input,
  Money,
  MoneyInput,
  Page,
  Panel,
  Pill,
  Segmented,
  Select,
  Stat,
  Switch,
} from "@web/ui/kit.tsx";
import { DatePicker } from "@web/ui/pickers.tsx";

const CADENCE: Record<Cadence, string> = { weekly: "Semanal", monthly: "Mensal", yearly: "Anual" };

const DISMISSED = "plutus.dismissed";
const readDismissed = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(DISMISSED) ?? "[]") as string[];
  } catch {
    return [];
  }
};

export function Subscriptions() {
  const snapshot = useSnapshot();
  const current = useView();
  const [editing, setEditing] = useState<Recurring | null>(null);
  const [dismissed, setDismissed] = useState(readDismissed);
  const candidates = current.candidates.filter((item) => !dismissed.includes(item.key));

  const live = (state: RecurringState) =>
    state.item.status === "active" && !(state.item.endDate && state.item.endDate < current.today);
  const of = (kind: RecurringKind) => current.recurring.filter((state) => state.item.kind === kind);
  const monthly = (kind: RecurringKind) =>
    of(kind)
      .filter(live)
      .filter((state) => !state.item.endDate)
      .reduce((sum, state) => sum + monthlyCost(state.item), 0);
  const renewing = current.recurring.filter(
    (state) =>
      live(state) &&
      state.item.kind !== "income" &&
      state.next &&
      state.next <= addDays(current.today, 30),
  );

  const blank = (kind: RecurringKind = "subscription"): Recurring => ({
    id: newId(),
    name: "",
    kind,
    amount: 0,
    cadence: "monthly",
    nextDate: null,
    endDate: null,
    category: kind === "income" ? "salary" : "subscriptions",
    owner: snapshot.settings.me,
    match: "",
    status: "active",
    essential: false,
    note: null,
    source: "manual",
  });

  const confirm = (candidate: Candidate) => {
    const tx = candidate.charges[0];
    run(
      {
        type: "recurring.save",
        value: {
          ...blank(),
          name: candidate.name,
          amount: candidate.amount,
          cadence: candidate.cadence,
          nextDate: candidate.next,
          category: tx && tx.category !== "other" ? tx.category : "subscriptions",
          owner:
            snapshot.accounts.find((account) => account.id === tx?.accountId)?.owner ??
            snapshot.settings.me,
          match: candidate.key,
          source: "detected",
        },
      },
      { message: `${candidate.name} entrou nas assinaturas` },
    );
  };
  const dismiss = (key: string) => {
    const next = [...dismissed, key];
    try {
      localStorage.setItem(DISMISSED, JSON.stringify(next));
    } catch {
      // Without storage the choice lasts until reload.
    }
    setDismissed(next);
  };

  const subs = monthly("subscription");
  const bills = monthly("bill");

  return (
    <Page
      title="Assinaturas e contas"
      lead="Tudo o que se repete, com a próxima data e o custo no ano."
      actions={
        <Button variant="primary" onClick={() => setEditing(blank())}>
          <Plus />
          Adicionar
        </Button>
      }
    >
      <Panel>
        <div className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4">
          <Stat label="Assinaturas por mês">
            <Money value={subs} cents={false} />
          </Stat>
          <Stat label="Contas por mês">
            <Money value={bills} cents={false} />
          </Stat>
          <Stat label="Planos anuais, por mês" note="Guarde para a renovação não pegar de surpresa">
            <Money value={current.plan.yearlyReserve} cents={false} />
          </Stat>
          <Stat
            label="Vence em 30 dias"
            note={`${renewing.length} ${renewing.length === 1 ? "cobrança" : "cobranças"}`}
          >
            <Money
              value={renewing.reduce((sum, state) => sum + state.item.amount, 0)}
              cents={false}
            />
          </Stat>
        </div>
      </Panel>

      {candidates.length > 0 && (
        <Panel
          title={
            <span className="flex items-center gap-2">
              <Sparkles className="size-4 shrink-0 text-jade-ink" />
              Encontradas nas suas transações
            </span>
          }
          aside={<span className="max-sm:hidden">Confirme para acompanhar</span>}
          className="mt-4 border-jade/40"
          flush
        >
          <ul className="divide-y px-5 pb-2 max-md:px-4">
            {candidates.slice(0, 8).map((candidate) => (
              <li
                key={candidate.key}
                className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 py-3 sm:grid-cols-[auto_minmax(0,1fr)_auto_auto]"
              >
                <CategoryIcon id={candidate.charges[0]?.category ?? "subscriptions"} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{candidate.name}</div>
                  <div className="text-13 text-faint">
                    {CADENCE[candidate.cadence]}, {candidate.charges.length} cobranças · próxima por
                    volta de {formatDay(candidate.next)} · {brl0(yearlyCost(candidate))} por ano
                  </div>
                </div>
                <span className="tab">
                  <Money value={-candidate.amount} />
                </span>
                <div className="col-span-3 flex justify-end gap-1.5 sm:col-span-1">
                  <Button size="sm" variant="ghost" onClick={() => dismiss(candidate.key)}>
                    Não se repete
                  </Button>
                  <Button size="sm" onClick={() => confirm(candidate)}>
                    Acompanhar
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Group
          title="Assinaturas"
          states={of("subscription")}
          onEdit={setEditing}
          onAdd={() => setEditing(blank("subscription"))}
        />
        <div className="grid content-start gap-4">
          <Group
            title="Contas"
            states={of("bill")}
            onEdit={setEditing}
            onAdd={() => setEditing(blank("bill"))}
          />
          <Group
            title="Rendas"
            states={of("income")}
            onEdit={setEditing}
            onAdd={() => setEditing(blank("income"))}
          />
        </div>
      </div>

      {editing && (
        <RecurringDialog key={editing.id} value={editing} onClose={() => setEditing(null)} />
      )}
    </Page>
  );
}

function Group({
  title,
  states,
  onEdit,
  onAdd,
}: {
  title: string;
  states: RecurringState[];
  onEdit: (item: Recurring) => void;
  onAdd: () => void;
}) {
  const snapshot = useSnapshot();
  const current = useView();
  const sorted = states.toSorted((a, b) => {
    const rank = (state: RecurringState) => (state.item.status === "active" ? 0 : 1);
    return rank(a) - rank(b) || monthlyCost(b.item) - monthlyCost(a.item);
  });
  const total = states
    .filter((state) => state.item.status === "active" && !state.item.endDate)
    .reduce((sum, state) => sum + yearlyCost(state.item), 0);
  return (
    <Panel
      title={title}
      aside={
        total > 0 && (
          <span className="tab">
            <Money value={total} cents={false} /> por ano
          </span>
        )
      }
      flush
    >
      {sorted.length === 0 ? (
        <Empty
          icon={<Repeat />}
          title={`Nenhuma ${title.toLowerCase().replace(/s$/, "")} ainda`}
          action={
            <Button size="sm" onClick={onAdd}>
              Adicionar
            </Button>
          }
        />
      ) : (
        <ul className="px-2 pb-2">
          {sorted.map(({ item, next, change }) => {
            const ended = item.endDate !== null && item.endDate < current.today;
            const inactive = item.status !== "active" || ended;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => onEdit(item)}
                  className={cx(
                    "flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left hover:bg-sunken",
                    inactive && "opacity-60",
                  )}
                >
                  <CategoryIcon
                    id={item.category}
                    kind={item.kind === "income" ? "income" : "expense"}
                    size="sm"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate">{item.name}</span>
                      {change && change.to > change.from && (
                        <Pill tone="warn">Subiu {brl(change.to - change.from)}</Pill>
                      )}
                      {item.status === "paused" && <Pill>Pausada</Pill>}
                      {item.status === "canceled" && !item.endDate && <Pill>Cancelada</Pill>}
                      {item.essential && item.kind !== "income" && <Pill>Essencial</Pill>}
                    </div>
                    <div className="truncate text-13 text-faint">
                      {CADENCE[item.cadence]}
                      {item.endDate
                        ? ended
                          ? ` · terminou em ${formatDate(item.endDate)}`
                          : ` · termina ${relativeDayInline(current.today, item.endDate).replace(/^(\d)/, "em $1")}`
                        : item.status === "active" && next
                          ? ` · ${item.cadence === "yearly" && item.kind !== "income" ? "renova em" : "próxima"} ${item.cadence === "yearly" ? formatDate(next) : relativeDayInline(current.today, next)}`
                          : ""}
                      {snapshot.settings.people.length > 1 && current.scope === ALL
                        ? ` · ${personName(snapshot, item.owner)}`
                        : ""}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className={cx("tab", item.kind === "income" && "text-jade-ink")}>
                      <Money value={item.amount} />
                    </div>
                    {item.cadence !== "monthly" && (
                      <div className="tab text-13 text-faint">{brl0(monthlyCost(item))}/mês</div>
                    )}
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

function RecurringDialog({ value, onClose }: { value: Recurring; onClose: () => void }) {
  const snapshot = useSnapshot();
  const exists = snapshot.recurring.some((item) => item.id === value.id);
  const [draft, setDraft] = useState<Recurring>(value);
  const [removing, setRemoving] = useState(false);
  const set = <K extends keyof Recurring>(key: K, next: Recurring[K]) =>
    setDraft((old) => ({ ...old, [key]: next }));
  const valid = draft.name.trim().length > 0 && draft.amount > 0;
  const save = () => {
    run(
      {
        type: "recurring.save",
        value: { ...draft, name: draft.name.trim(), match: draft.match || draft.name },
      },
      { message: exists ? `${draft.name} salvo` : `${draft.name} adicionado` },
    );
    onClose();
  };
  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title={exists ? value.name : "Novo item recorrente"}
        wide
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
            <Button variant="primary" disabled={!valid} onClick={save}>
              Salvar
            </Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Segmented
              label="Tipo"
              className="flex w-full"
              value={draft.kind}
              onChange={(kind) =>
                setDraft((old) => ({
                  ...old,
                  kind,
                  category:
                    kind === "income"
                      ? "salary"
                      : old.category === "salary" || old.category === "income"
                        ? "subscriptions"
                        : old.category,
                }))
              }
              options={[
                { value: "subscription", label: "Assinatura" },
                { value: "bill", label: "Conta" },
                { value: "income", label: "Renda" },
              ]}
            />
          </div>
          <Field label="Nome">
            {(id) => (
              <Input
                id={id}
                value={draft.name}
                onChange={(event) => set("name", event.target.value)}
                placeholder="Netflix"
              />
            )}
          </Field>
          <Field label="Valor por cobrança">
            {(id) => (
              <MoneyInput
                id={id}
                value={draft.amount || null}
                onChange={(amount) => set("amount", Math.abs(amount ?? 0))}
              />
            )}
          </Field>
          <Field label="Frequência">
            {(id) => (
              <Select
                id={id}
                value={draft.cadence}
                onChange={(cadence) => set("cadence", cadence)}
                options={(["monthly", "yearly", "weekly"] as const).map((item) => ({
                  value: item,
                  label: CADENCE[item],
                }))}
              />
            )}
          </Field>
          <Field
            label="Próxima cobrança"
            hint="O Plutus avança a data a cada cobrança que encontra."
          >
            {(id) => (
              <DatePicker
                id={id}
                value={draft.nextDate}
                today={snapshot.today}
                allowClear
                onChange={(date) => set("nextDate", date)}
              />
            )}
          </Field>
          <Field label="Categoria">
            {(id) => (
              <Select
                id={id}
                value={draft.category}
                onChange={(next) => set("category", next)}
                options={categoryOptions(draft.kind === "income")}
              />
            )}
          </Field>
          {snapshot.settings.people.length > 1 && (
            <Field label="De quem">
              {(id) => (
                <Select
                  id={id}
                  value={draft.owner}
                  onChange={(owner) => set("owner", owner)}
                  options={snapshot.settings.people.map((person) => ({
                    value: person.id,
                    label: person.name,
                  }))}
                />
              )}
            </Field>
          )}
          <Field label="Status">
            {(id) => (
              <Select
                id={id}
                value={draft.status}
                onChange={(status) => set("status", status)}
                options={[
                  { value: "active", label: "Ativa" },
                  { value: "paused", label: "Pausada" },
                  { value: "canceled", label: "Cancelada" },
                ]}
              />
            )}
          </Field>
          <Field label="Última cobrança" hint="Para algo já cancelado que ainda vale até uma data.">
            {(id) => (
              <DatePicker
                id={id}
                value={draft.endDate}
                today={snapshot.today}
                allowClear
                placeholder="Sem data final"
                onChange={(date) => set("endDate", date)}
              />
            )}
          </Field>
          <Field
            label="Texto no extrato"
            hint="O Plutus procura isso na descrição do banco. Separe alternativas com |, como empresa|deel."
          >
            {(id) => (
              <Input
                id={id}
                value={draft.match}
                onChange={(event) => set("match", event.target.value)}
                placeholder={draft.name.toLowerCase() || "netflix"}
                className="font-mono text-13"
              />
            )}
          </Field>
          <Field label="Nota">
            {(id) => (
              <Input
                id={id}
                value={draft.note ?? ""}
                onChange={(event) => set("note", event.target.value || null)}
              />
            )}
          </Field>
          {draft.kind !== "income" && (
            <div className="flex items-center justify-between gap-4 rounded-xl bg-sunken px-4 py-3 sm:col-span-2">
              <div>
                <div className="font-medium">Essencial</div>
                <p className="text-13 text-soft">As metas nunca vão sugerir cancelar.</p>
              </div>
              <Switch
                checked={draft.essential}
                onChange={(next) => set("essential", next)}
                label="Essencial"
              />
            </div>
          )}
          {draft.amount > 0 && (
            <p className="text-13 text-soft sm:col-span-2">
              São <Money value={yearlyCost(draft)} cents={false} className="text-ink" /> por ano em{" "}
              {category(draft.category).name.toLowerCase()}.
            </p>
          )}
        </div>
      </Dialog>
      <Confirm
        open={removing}
        onClose={() => setRemoving(false)}
        title={`Excluir ${value.name}?`}
        action="Excluir"
        onConfirm={() => {
          run(
            { type: "recurring.remove", id: value.id },
            { message: `${value.name} excluído`, undo: { type: "recurring.save", value } },
          );
          onClose();
        }}
      >
        As cobranças passadas continuam nas transações. Use Cancelada se quiser manter o histórico
        aqui.
      </Confirm>
    </>
  );
}
