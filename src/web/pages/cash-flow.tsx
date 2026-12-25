import { FileText, FileUp, Waves } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { category } from "@core/categories.ts";
import {
  formatDay,
  formatMonthLong,
  formatMonthYear,
  MONTHS,
  monthOf,
  relativeDayInline,
} from "@core/dates.ts";
import { brl, brl0, pct } from "@core/money.ts";
import { ALL, type Payslip } from "@core/types.ts";
import type { IncomeSource } from "@core/view.ts";
import { Flow, MonthColumns, type FlowNode } from "@web/charts/blocks.tsx";
import { PayChart } from "@web/charts/pay-chart.tsx";
import { report, run, useScope, useSnapshot, useView } from "@web/lib/data.ts";
import { setQuery, useLocation } from "@web/lib/router.tsx";
import { Button, Empty, Money, Page, Panel, Pill, Stat } from "@web/ui/kit.tsx";
import { SalaryPauseNote } from "./salary-pause.tsx";
import { MonthSwitch } from "./spending.tsx";

export function CashFlow() {
  const current = useView();
  const { query } = useLocation();
  const first = current.months[0]?.month ?? current.month;
  const month = query.m && current.monthMap.has(query.m) ? query.m : current.month;
  const totals = current.monthMap.get(month);
  const income = totals?.income ?? 0;
  const spent = totals?.spent ?? 0;
  const invested = totals?.invested ?? 0;
  const kept = income - spent - invested;

  const { sources, targets } = useMemo(() => {
    const bySource = new Map<string, number>();
    for (const tx of current.txs) {
      if (tx.kind === "income" && monthOf(tx.date) === month && tx.date <= current.today)
        bySource.set(tx.merchant, (bySource.get(tx.merchant) ?? 0) + tx.amount);
    }
    const sourceList: FlowNode[] = [...bySource.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([label, value]) => ({ id: `in:${label}`, label, value }));
    const shownSources = sourceList.slice(0, 4);
    const restIn = sourceList.slice(4).reduce((sum, node) => sum + node.value, 0);
    if (restIn > 0) shownSources.push({ id: "in:other", label: "Outras entradas", value: restIn });
    if (kept < 0) shownSources.push({ id: "in:savings", label: "Da reserva", value: -kept });

    const cats = [...(totals?.byCategory.entries() ?? [])].sort((a, b) => b[1] - a[1]);
    const shownTargets: FlowNode[] = cats
      .slice(0, 6)
      .map(([id, value]) => ({ id: `out:${id}`, label: category(id).name, value }));
    const restOut = cats.slice(6).reduce((sum, [, value]) => sum + value, 0);
    if (restOut > 0) shownTargets.push({ id: "out:other", label: "Todo o resto", value: restOut });
    if (invested > 0)
      shownTargets.push({ id: "out:invested", label: "Investido", value: invested, keep: true });
    if (kept > 0) shownTargets.push({ id: "out:kept", label: "Sobrou", value: kept, keep: true });
    return { sources: shownSources, targets: shownTargets };
  }, [current.txs, current.today, month, totals, kept, invested]);

  return (
    <Page
      title="Renda e fluxo"
      lead="O que entrou, para onde foi e o que ficou."
      actions={
        <MonthSwitch month={month} first={first} last={current.month} today={current.today} />
      }
    >
      <Panel>
        <div className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4">
          <Stat label="Entrou">
            <Money value={income} cents={false} />
          </Stat>
          <Stat label="Gasto">
            <Money value={spent} cents={false} />
          </Stat>
          <Stat label="Investido">
            <Money value={invested} cents={false} />
          </Stat>
          <Stat
            label="Sobrou"
            note={income > 0 ? `${pct(Math.round((kept / income) * 100))} da renda` : undefined}
          >
            <span className={kept < 0 ? "text-bad" : "text-jade-ink"}>
              <Money value={kept} cents={false} />
            </span>
          </Stat>
        </div>
        <div className="mt-6">
          <MonthColumns
            months={current.months.slice(-12)}
            selected={month}
            onSelect={(value) => setQuery({ m: value === current.month ? null : value })}
          />
        </div>
      </Panel>

      <Panel title={`${formatMonthLong(month)}, da origem ao destino`} className="mt-4">
        {sources.length === 0 && targets.length === 0 ? (
          <Empty icon={<Waves />} title="Nenhum dinheiro se moveu neste mês ainda" />
        ) : (
          <Flow
            sources={sources}
            targets={targets}
            height={Math.max(300, Math.max(sources.length, targets.length) * 46)}
          />
        )}
      </Panel>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
        <IncomePanel />
        <SalaryPanel />
      </div>
    </Page>
  );
}

const SOURCE_LABEL: Record<IncomeSource["id"], string> = {
  salary: "Salário líquido",
  recurring: "Rendas cadastradas",
  other: "Outras entradas",
};
const SOURCE_NOTE: Record<IncomeSource["basis"], string> = {
  payslips: "Do holerite mais recente",
  recurring: "Do que você cadastrou em Assinaturas e contas",
  history: "Mediana dos últimos 6 meses: Pix recebidos, reembolsos e afins",
};

/** Names a yearly extra from the payslips of that calendar month. */
function extraLabel(payslips: Payslip[], month: number): string {
  const slips = payslips.filter((slip) => Number(slip.month.slice(5)) - 1 === month);
  if (slips.some((slip) => slip.kind === "thirteenth" || slip.kind === "thirteenth-advance"))
    return "13º salário";
  if (slips.some((slip) => slip.kind === "vacation" || slip.advances > 0))
    return "Férias, 1/3 e dias vendidos";
  return "Extra do holerite";
}

function IncomePanel() {
  const snapshot = useSnapshot();
  const current = useView();
  const { plan } = current;
  const items = current.recurring.filter(
    (state) => state.item.kind === "income" && state.item.status === "active",
  );
  const extras = plan.extras.flatMap((value, index) =>
    value > 0 ? [{ month: index, value }] : [],
  );
  const name = (id: string) =>
    snapshot.settings.people.find((person) => person.id === id)?.name ?? id;
  return (
    <Panel title="Renda de um mês normal" aside={<Money value={plan.income} cents={false} />}>
      <ul className="space-y-3">
        {plan.sources.map((source) => (
          <li key={source.id} className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div>{SOURCE_LABEL[source.id]}</div>
              <div className="text-13 text-faint">{SOURCE_NOTE[source.basis]}</div>
            </div>
            <span className="tab text-jade-ink">
              <Money value={source.amount} plus cents={false} />
            </span>
          </li>
        ))}
        {plan.sources.length === 0 && (
          <li className="text-soft">
            Nenhuma renda encontrada. Importe seus holerites ao lado ou cadastre o salário em
            Assinaturas e contas.
          </li>
        )}
      </ul>
      <SalaryPauseNote />
      {extras.length > 0 && (
        <div className="mt-4 border-t pt-4">
          <div className="mb-2 text-13 font-medium">Extras que voltam todo ano</div>
          <ul className="space-y-1.5 text-13">
            {extras.map((extra) => (
              <li key={extra.month} className="flex justify-between gap-3">
                <span className="text-soft">
                  {extraLabel(current.payslips, extra.month)} em {MONTHS[extra.month]}
                </span>
                <span className="tab text-jade-ink">
                  <Money value={extra.value} plus cents={false} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {plan.untracked.length > 0 && (
        <p className="mt-4 rounded-lg bg-sunken px-3 py-2 text-13 text-soft">
          {plan.untracked.map((item) => `${name(item.owner)} (${brl0(item.amount)})`).join(", ")}{" "}
          fica fora da conta até as contas{" "}
          {plan.untracked.length === 1 ? "dela ou dele" : "dessas pessoas"} serem conectadas. Sem os
          gastos, a renda sozinha faria a sobra parecer maior do que é.
        </p>
      )}
      {items.length > 0 && (
        <div className="mt-4 border-t pt-4">
          <div className="mb-2 text-13 font-medium">Acompanhando a chegada</div>
          <ul className="space-y-3">
            {items.map(({ item, next, lastCharge }) => {
              const late = next !== null && next < current.today;
              return (
                <li key={item.id} className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate">{item.name}</span>
                      {late && <Pill tone="warn">Atrasado</Pill>}
                    </div>
                    <div className="text-13 text-faint">
                      {lastCharge
                        ? `Último em ${formatDay(lastCharge.date)}, ${brl(lastCharge.amount)}`
                        : "Ainda não apareceu nas contas"}
                      {next && ` · próximo ${relativeDayInline(current.today, next)}`}
                      {snapshot.settings.people.length > 1 && current.scope === ALL
                        ? ` · ${name(item.owner)}`
                        : ""}
                    </div>
                  </div>
                  <span className="tab text-jade-ink">
                    <Money value={item.amount} plus cents={false} />
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </Panel>
  );
}

/** Salary from the payslips: gross, taxes, FGTS, raises and the yearly extras. */
function SalaryPanel() {
  const snapshot = useSnapshot();
  const current = useView();
  const scope = useScope();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const { pay, payslips } = current;
  const owner = scope === ALL ? snapshot.settings.me : scope;

  async function upload(files: FileList) {
    setBusy(true);
    try {
      let added = 0;
      let skipped = 0;
      for (const file of files) {
        const response = await fetch(
          `/api/import-payslips?name=${encodeURIComponent(file.name)}&owner=${encodeURIComponent(owner)}`,
          { method: "POST", body: file, headers: { "content-type": "application/octet-stream" } },
        );
        const data = (await response.json()) as {
          added?: number;
          skipped?: number;
          error?: string;
        };
        if (!response.ok) throw new Error(data.error ?? `O servidor respondeu ${response.status}`);
        added += data.added ?? 0;
        skipped += data.skipped ?? 0;
      }
      toast(
        `${added} ${added === 1 ? "holerite importado" : "holerites importados"}${skipped ? `, ${skipped} ignorados` : ""}`,
      );
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  const picker = (
    <input
      ref={input}
      type="file"
      accept=".pdf,.zip,application/pdf,application/zip"
      multiple
      hidden
      onChange={(event) => {
        if (event.target.files?.length) void upload(event.target.files);
        event.target.value = "";
      }}
    />
  );

  if (!pay || payslips.length === 0) {
    return (
      <Panel title="Holerites">
        {picker}
        <Empty icon={<FileText />} title="Nenhum holerite ainda">
          Envie os PDFs (ou um .zip) dos seus holerites. O Plutus lê salário bruto, INSS, IR, FGTS,
          férias e 13º, e usa isso na projeção. Também dá para soltar os arquivos na pasta deel/ do
          projeto.
        </Empty>
        <div className="flex justify-center">
          <Button disabled={busy} onClick={() => input.current?.click()}>
            <FileUp />
            {busy ? "Lendo…" : "Enviar holerites"}
          </Button>
        </div>
      </Panel>
    );
  }

  const { latest } = pay;
  const employer = latest?.employer ?? payslips.at(-1)?.employer ?? "";
  const { incomeGrowth } = snapshot.settings.assumptions;
  return (
    <Panel
      title="Holerites"
      aside={
        <>
          {picker}
          <button
            type="button"
            disabled={busy}
            className="inline-flex items-center gap-1.5 hover:text-ink"
            onClick={() => input.current?.click()}
          >
            <FileUp className="size-3.5" />
            {busy ? "Lendo…" : "Enviar mais"}
          </button>
        </>
      }
    >
      <p className="-mt-2 mb-4 text-13 text-faint">
        {employer} · {payslips.length} holerites, de {formatMonthYear(payslips[0]?.month ?? "")} a{" "}
        {formatMonthYear(payslips.at(-1)?.month ?? "")}
      </p>
      <div className="grid grid-cols-2 gap-x-6 gap-y-4 sm:grid-cols-4">
        <Stat label="Líquido normal" note={latest ? `Bruto ${brl0(latest.gross)}` : undefined}>
          <Money value={pay.typical} cents={false} />
        </Stat>
        <Stat label="INSS e IR em 12 meses" note="Retidos na fonte">
          <Money value={pay.taxesLastYear} cents={false} />
        </Stat>
        <Stat label="FGTS depositado" note="Soma dos depósitos, sem rendimento">
          <Money value={pay.fgtsTotal} cents={false} />
        </Stat>
        <Stat
          label="Reajuste ao ano"
          note={
            pay.raise === null
              ? "Precisa de 6 meses de holerites"
              : Math.abs(pay.raise - incomeGrowth) >= 0.5
                ? `A projeção usa ${pct(incomeGrowth)}`
                : "Igual ao da projeção"
          }
        >
          <span className="tab">{pay.raise === null ? "—" : pct(pay.raise)}</span>
        </Stat>
      </div>
      {pay.raise !== null && Math.abs(pay.raise - incomeGrowth) >= 0.5 && (
        <Button
          size="sm"
          className="mt-3"
          onClick={() =>
            run(
              {
                type: "settings.save",
                value: {
                  assumptions: {
                    ...snapshot.settings.assumptions,
                    incomeGrowth: Math.round((pay.raise ?? 0) * 10) / 10,
                  },
                },
              },
              { message: "Projeção agora usa o reajuste dos holerites" },
            )
          }
        >
          Usar {pct(pay.raise)} na projeção
        </Button>
      )}
      <div className="mt-5">
        <PayChart payslips={payslips} />
      </div>
    </Panel>
  );
}
