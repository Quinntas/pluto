import { Landmark, Plus } from "lucide-react";
import { useState } from "react";
import { addDays, formatDate, relativeDay } from "@core/dates.ts";
import { brl0, pct } from "@core/money.ts";
import { ALL, type Holding } from "@core/types.ts";
import { idleCash, yearlyYield } from "@core/view.ts";
import { Shares } from "@web/charts/blocks.tsx";
import { newId, run, useSnapshot, useView } from "@web/lib/data.ts";
import { Link, setQuery, useLocation } from "@web/lib/router.tsx";
import { personName } from "@web/ui/bits.tsx";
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
} from "@web/ui/kit.tsx";
import { DatePicker } from "@web/ui/pickers.tsx";
import { PlanView } from "./invest-plan.tsx";
import { PlannedPanel } from "./planned.tsx";

const TYPES = [
  { value: "FIXED_INCOME", label: "Renda fixa" },
  { value: "MUTUAL_FUND", label: "Fundo" },
  { value: "EQUITY", label: "Ações" },
  { value: "ETF", label: "ETF" },
  { value: "SECURITY", label: "Previdência" },
  { value: "COE", label: "COE" },
  { value: "OTHER", label: "Outro" },
];
const typeName = (type: string) =>
  TYPES.find((item) => item.value === type)?.label ??
  type
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/^./, (c) => c.toUpperCase());

export function rateLabel(holding: Pick<Holding, "rate" | "rateType">): string | null {
  if (holding.rate === null) return null;
  const type = (holding.rateType ?? "").toUpperCase();
  if (type === "CDI" || type === "SELIC") return `${pct(holding.rate)} ${type}`;
  if (type === "IPCA") return `IPCA + ${pct(holding.rate)}`;
  return `${pct(holding.rate)} ao ano`;
}

export function Investments() {
  const snapshot = useSnapshot();
  const current = useView();
  const [by, setBy] = useState<"type" | "institution">("type");
  const [editing, setEditing] = useState<Holding | null>(null);
  const tab = useLocation().query.v === "plano" ? "plan" : "now";
  const { plan } = current;
  const monthlySpend = plan.fixed + plan.yearlyReserve + plan.variable;
  const liquid = current.cash + current.debt + current.investedTotal;
  const reserve = monthlySpend > 0 ? liquid / monthlySpend : null;
  const goal = snapshot.settings.assumptions.reserveMonths;
  const idle = idleCash(current);

  const groups = new Map<string, number>();
  for (const holding of current.holdings) {
    const key = by === "type" ? typeName(holding.type) : holding.institution || "Outra";
    groups.set(key, (groups.get(key) ?? 0) + holding.balance);
  }
  const parts = [...groups.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([label, value]) => ({ label, value }));
  const maturing = current.holdings
    .filter(
      (holding) =>
        holding.dueDate &&
        holding.dueDate >= current.today &&
        holding.dueDate <= addDays(current.today, 365),
    )
    .toSorted((a, b) => ((a.dueDate ?? "") < (b.dueDate ?? "") ? -1 : 1));
  const gain = current.holdings.reduce(
    (sum, holding) => sum + (holding.cost === null ? 0 : holding.balance - holding.cost),
    0,
  );
  const blank = (): Holding => ({
    id: newId(),
    source: "manual",
    name: "",
    institution: "",
    type: "FIXED_INCOME",
    balance: 0,
    cost: null,
    rate: null,
    rateType: "CDI",
    dueDate: null,
    owner: snapshot.settings.me,
  });

  return (
    <Page
      title="Investimentos"
      lead={`CDI a ${pct(snapshot.market.cdi)}, Selic ${pct(snapshot.market.selic)}, inflação de ${pct(snapshot.market.ipca12m)} em 12 meses.`}
      actions={
        <>
          <Segmented
            label="Ver"
            value={tab}
            onChange={(next) => setQuery({ v: next === "plan" ? "plano" : null })}
            options={[
              { value: "now", label: "Carteira" },
              { value: "plan", label: "Plano" },
            ]}
          />
          {tab === "now" && (
            <Button onClick={() => setEditing(blank())}>
              <Plus />
              Adicionar à mão
            </Button>
          )}
        </>
      }
    >
      {tab === "plan" ? (
        <PlanView />
      ) : (
        <>
          <Panel>
            <div className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4">
              <Stat
                label="Investido"
                note={
                  gain ? (
                    <span className={gain >= 0 ? "text-jade-ink" : "text-bad"}>
                      <Money value={gain} plus cents={false} /> sobre o aplicado
                    </span>
                  ) : undefined
                }
              >
                <Money value={current.investedTotal} cents={false} />
              </Stat>
              <Stat
                label="Saldo em conta"
                note={
                  current.debt < 0 ? (
                    <>
                      Faturas <Money value={current.debt} cents={false} />
                    </>
                  ) : undefined
                }
              >
                <Money value={current.cash} cents={false} />
              </Stat>
              <Stat
                label="Patrimônio"
                note={current.pay ? `FGTS de ${brl0(current.pay.fgtsTotal)} fica fora` : undefined}
              >
                <span className="text-jade-ink">
                  <Money value={current.netWorth} cents={false} />
                </span>
              </Stat>
              <Stat label="Reserva de emergência" note={`Meta: ${goal} meses de gastos`}>
                {reserve === null ? (
                  "—"
                ) : (
                  <span className={reserve < goal ? "text-warn" : ""}>
                    {reserve.toFixed(1).replace(".", ",")} meses
                  </span>
                )}
              </Stat>
            </div>
          </Panel>

          {idle > 100_000 && (
            <div className="mt-4 flex items-center gap-4 rounded-2xl border border-jade/40 bg-jade-wash px-5 py-4 max-md:flex-col max-md:items-start">
              <div className="min-w-0 flex-1">
                <div className="font-medium">
                  <Money value={idle} cents={false} /> acima do que um mês de gastos precisa
                </div>
                <p className="text-13 text-soft">
                  Num CDB de liquidez diária a {snapshot.settings.assumptions.cdiMultiple}% do CDI,
                  renderia cerca de {brl0(yearlyYield(snapshot, idle))} por ano já sem IR, e
                  continuaria disponível.
                </p>
              </div>
              <Link to="/goals" className="shrink-0 text-13 text-jade-ink hover:underline">
                Ver nas metas
              </Link>
            </div>
          )}

          <PlannedPanel />

          <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
            <Panel
              title="Alocação"
              aside={
                <Segmented
                  label="Agrupar por"
                  value={by}
                  onChange={setBy}
                  options={[
                    { value: "type", label: "Tipo" },
                    { value: "institution", label: "Instituição" },
                  ]}
                />
              }
            >
              {parts.length ? (
                <Shares parts={parts} />
              ) : (
                <Empty icon={<Landmark />} title="Nenhum investimento ainda">
                  Eles chegam com a conexão do banco, ou adicione à mão.
                </Empty>
              )}
            </Panel>
            <Panel title="Vencem em 12 meses">
              {maturing.length === 0 ? (
                <p className="text-soft">Nada vence no próximo ano.</p>
              ) : (
                <ul className="space-y-3">
                  {maturing.map((holding) => (
                    <li key={holding.id} className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="truncate">{holding.name}</div>
                        <div className="text-13 text-faint">
                          {holding.dueDate &&
                            `${formatDate(holding.dueDate)} · ${relativeDay(current.today, holding.dueDate)}`}
                        </div>
                      </div>
                      <span className="tab">
                        <Money value={holding.balance} cents={false} />
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </div>

          {current.holdings.length > 0 && (
            <Panel title="Posições" className="mt-4" flush>
              <div className="relative overflow-x-auto px-5 pb-3 max-md:px-4">
                <table className="w-full min-w-[640px] text-left">
                  <thead className="text-13 text-faint">
                    <tr>
                      <th className="pb-2 font-normal">Nome</th>
                      <th className="pb-2 font-normal">Tipo</th>
                      <th className="pb-2 font-normal">Taxa</th>
                      <th className="pb-2 font-normal">Vencimento</th>
                      <th className="pb-2 text-right font-normal">Ganho</th>
                      <th className="pb-2 text-right font-normal">Saldo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {current.holdings
                      .toSorted((a, b) => b.balance - a.balance)
                      .map((holding) => (
                        <tr
                          key={holding.id}
                          className={cx(
                            "border-t",
                            holding.source === "manual" && "cursor-pointer hover:bg-sunken/60",
                          )}
                          onClick={() => holding.source === "manual" && setEditing(holding)}
                        >
                          <td className="py-2.5 pr-4">
                            <div className="max-w-72 truncate">{holding.name}</div>
                            <div className="text-13 text-faint">
                              {holding.institution}
                              {snapshot.settings.people.length > 1 && current.scope === ALL
                                ? ` · ${personName(snapshot, holding.owner)}`
                                : ""}
                              {holding.source === "manual" && " · adicionado por você"}
                            </div>
                          </td>
                          <td className="py-2.5 pr-4 text-soft">{typeName(holding.type)}</td>
                          <td className="py-2.5 pr-4 whitespace-nowrap text-soft">
                            {rateLabel(holding) ?? "—"}
                          </td>
                          <td className="py-2.5 pr-4 whitespace-nowrap text-soft">
                            {holding.dueDate ? formatDate(holding.dueDate) : "Livre"}
                          </td>
                          <td className="tab py-2.5 pr-4 text-right whitespace-nowrap">
                            {holding.cost === null ? (
                              <span className="text-faint">—</span>
                            ) : (
                              <span
                                className={
                                  holding.balance >= holding.cost ? "text-jade-ink" : "text-bad"
                                }
                              >
                                <Money value={holding.balance - holding.cost} plus cents={false} />
                              </span>
                            )}
                          </td>
                          <td className="tab py-2.5 text-right whitespace-nowrap">
                            <Money value={holding.balance} cents={false} />
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </div>
            </Panel>
          )}
        </>
      )}
      {editing && (
        <HoldingDialog key={editing.id} value={editing} onClose={() => setEditing(null)} />
      )}
    </Page>
  );
}

function HoldingDialog({ value, onClose }: { value: Holding; onClose: () => void }) {
  const snapshot = useSnapshot();
  const exists = snapshot.holdings.some((item) => item.id === value.id);
  const [draft, setDraft] = useState(value);
  const [removing, setRemoving] = useState(false);
  const set = <K extends keyof Holding>(key: K, next: Holding[K]) =>
    setDraft((old) => ({ ...old, [key]: next }));
  const { source: _source, ...rest } = draft;
  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title={exists ? value.name : "Novo investimento"}
        note="Para o que os bancos não informam, como uma corretora ou uma previdência."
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
              disabled={!draft.name.trim() || draft.balance <= 0}
              onClick={() => {
                run(
                  { type: "holding.save", value: { ...rest, name: draft.name.trim() } },
                  { message: `${draft.name} salvo` },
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
          <Field label="Nome">
            {(id) => (
              <Input
                id={id}
                value={draft.name}
                onChange={(event) => set("name", event.target.value)}
                placeholder="CDB Banco Inter"
              />
            )}
          </Field>
          <Field label="Instituição">
            {(id) => (
              <Input
                id={id}
                value={draft.institution}
                onChange={(event) => set("institution", event.target.value)}
                placeholder="Inter"
              />
            )}
          </Field>
          <Field label="Tipo">
            {(id) => (
              <Select
                id={id}
                value={draft.type}
                onChange={(type) => set("type", type)}
                options={TYPES}
              />
            )}
          </Field>
          <Field label="Saldo hoje">
            {(id) => (
              <MoneyInput
                id={id}
                value={draft.balance || null}
                onChange={(amount) => set("balance", Math.abs(amount ?? 0))}
              />
            )}
          </Field>
          <Field label="Valor aplicado" hint="Opcional. Mostra o ganho.">
            {(id) => (
              <MoneyInput
                id={id}
                value={draft.cost}
                onChange={(amount) => set("cost", amount === null ? null : Math.abs(amount))}
              />
            )}
          </Field>
          <Field label="Vencimento">
            {(id) => (
              <DatePicker
                id={id}
                value={draft.dueDate}
                today={snapshot.today}
                allowClear
                placeholder="Sem vencimento"
                onChange={(date) => set("dueDate", date)}
              />
            )}
          </Field>
          <Field label="Taxa">
            {(id) => (
              <Input
                id={id}
                inputMode="decimal"
                value={draft.rate ?? ""}
                onChange={(event) =>
                  set(
                    "rate",
                    event.target.value === ""
                      ? null
                      : Number(event.target.value.replace(",", ".")) || 0,
                  )
                }
                placeholder="102"
              />
            )}
          </Field>
          <Field label="Tipo de taxa">
            {(id) => (
              <Select
                id={id}
                value={draft.rateType ?? "CDI"}
                onChange={(type) => set("rateType", type)}
                options={[
                  { value: "CDI", label: "% do CDI" },
                  { value: "IPCA", label: "IPCA +" },
                  { value: "PRE", label: "Prefixado % ao ano" },
                ]}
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
        </div>
        {draft.rate !== null && (
          <p className="mt-4 text-13 text-soft">
            <Pill>{rateLabel(draft)}</Pill>
          </p>
        )}
      </Dialog>
      <Confirm
        open={removing}
        onClose={() => setRemoving(false)}
        title={`Excluir ${value.name}?`}
        action="Excluir"
        onConfirm={() => {
          run({ type: "holding.remove", id: value.id }, { message: `${value.name} excluído` });
          onClose();
        }}
      >
        Ele sai do patrimônio e de todas as projeções.
      </Confirm>
    </>
  );
}
