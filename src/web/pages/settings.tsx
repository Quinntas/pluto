import {
  Bot,
  Copy,
  FileUp,
  KeyRound,
  Landmark,
  Plus,
  RefreshCw,
  Trash2,
  UserPlus,
} from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { category } from "@core/categories.ts";
import { formatDate, formatMonthYear } from "@core/dates.ts";
import { parseStatement, type StatementRow } from "@core/importers.ts";
import { connectionBroken } from "@core/insights.ts";
import { pct } from "@core/money.ts";
import type { Account, AccountType, Assumptions, Connection, Payslip } from "@core/types.ts";
import { connectBank, syncNow } from "@web/lib/connect.ts";
import {
  api,
  getTheme,
  newId,
  report,
  run,
  setTheme,
  togglePrivate,
  useAppState,
  useSnapshot,
  useView,
  type Theme,
} from "@web/lib/data.ts";
import { KIND_LABEL, personName, readText } from "@web/ui/bits.tsx";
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
  Switch,
} from "@web/ui/kit.tsx";

export function Settings() {
  return (
    <Page title="Ajustes" lead="Bancos, contas, seu plano e como o Plutus fica protegido.">
      <div className="grid gap-4">
        <Connections />
        <Accounts />
        <div className="grid gap-4 lg:grid-cols-2">
          <MoneyPlan />
          <div className="grid content-start gap-4">
            <People />
            <Payslips />
          </div>
        </div>
        <Rules />
        <div className="grid gap-4 lg:grid-cols-2">
          <Security />
          <Appearance />
        </div>
        <McpPanel />
        <Market />
      </div>
    </Page>
  );
}

function connectionStatus(connection: Connection): {
  label: string;
  tone: "jade" | "warn" | "bad" | "quiet";
} {
  if (connection.status === "UPDATING") return { label: "Atualizando", tone: "quiet" };
  if (connection.status === "LOGIN_ERROR") return { label: "Entre de novo", tone: "bad" };
  if (connection.status === "WAITING_USER_INPUT") return { label: "Precisa de você", tone: "warn" };
  if (connectionBroken(connection)) return { label: "Sem atualizar", tone: "warn" };
  return { label: "Conectado", tone: "jade" };
}

function Connections() {
  const snapshot = useSnapshot();
  const [removing, setRemoving] = useState<Connection | null>(null);
  return (
    <Panel
      title="Bancos"
      aside={
        snapshot.bankReady &&
        snapshot.connections.length > 0 && (
          <button
            type="button"
            className="inline-flex items-center gap-1.5 hover:text-ink disabled:opacity-50"
            disabled={snapshot.syncing}
            onClick={() => void syncNow()}
          >
            <RefreshCw className={cx("size-3.5", snapshot.syncing && "animate-spin")} />
            {snapshot.syncing ? "Sincronizando" : "Sincronizar agora"}
          </button>
        )
      }
    >
      {!snapshot.bankReady ? (
        <div className="rounded-xl bg-sunken p-4 text-soft">
          Coloque <code className="font-mono text-13 text-ink">PLUGGY_CLIENT_ID</code> e{" "}
          <code className="font-mono text-13 text-ink">PLUGGY_SECRET</code> no arquivo{" "}
          <code className="font-mono text-13 text-ink">.env</code> e reinicie o Plutus para conectar
          bancos.
        </div>
      ) : snapshot.connections.length === 0 ? (
        <Empty
          icon={<Landmark />}
          title="Nenhum banco conectado"
          action={<ConnectButtons primary />}
        >
          Escolha o Meu Pluggy para trazer C6 e Inter pelo Open Finance. É grátis para uso pessoal e
          só lê os dados.
        </Empty>
      ) : (
        <>
          <ul className="divide-y">
            {snapshot.connections.map((connection) => {
              const status = connectionStatus(connection);
              const accounts = snapshot.accounts.filter(
                (account) => account.connectionId === connection.id,
              );
              return (
                <li
                  key={connection.id}
                  className="flex items-center gap-3 py-3 first:pt-0 max-sm:flex-wrap"
                >
                  <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-sunken text-13 font-semibold text-soft">
                    {connection.name.slice(0, 2).toUpperCase()}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-medium">{connection.name}</span>
                      <Pill tone={status.tone}>{status.label}</Pill>
                    </div>
                    <div className="truncate text-13 text-faint">
                      {accounts.length} {accounts.length === 1 ? "conta" : "contas"}
                      {connection.lastSyncAt
                        ? ` · sincronizado em ${formatDate(new Date(connection.lastSyncAt).toISOString().slice(0, 10))}`
                        : ""}
                      {connection.consentExpiresAt
                        ? ` · consentimento até ${formatDate(connection.consentExpiresAt.slice(0, 10))}`
                        : ""}
                    </div>
                    {connection.error && (
                      <div className="mt-0.5 text-13 text-warn">{connection.error}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {snapshot.settings.people.length > 1 && (
                      <Select
                        label={`De quem é ${connection.name}`}
                        className="w-32"
                        value={connection.owner}
                        onChange={(owner) =>
                          run(
                            { type: "connection.update", id: connection.id, owner },
                            {
                              message: `${connection.name} agora é de ${personName(snapshot, owner)}`,
                              undo: {
                                type: "connection.update",
                                id: connection.id,
                                owner: connection.owner,
                              },
                            },
                          )
                        }
                        options={snapshot.settings.people.map((person) => ({
                          value: person.id,
                          label: person.name,
                        }))}
                      />
                    )}
                    <Button
                      size="sm"
                      onClick={() =>
                        void connectBank({ itemId: connection.id, sandbox: snapshot.demo })
                      }
                    >
                      Reconectar
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Desconectar ${connection.name}`}
                      onClick={() => setRemoving(connection)}
                    >
                      <Trash2 />
                    </Button>
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="mt-3">
            <ConnectButtons />
          </div>
        </>
      )}
      <Confirm
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Desconectar ${removing?.name ?? ""}?`}
        action="Desconectar"
        onConfirm={() => {
          if (!removing) return;
          const name = removing.name;
          void api("disconnect", { id: removing.id }).then(
            () => toast(`${name} desconectado`),
            report,
          );
        }}
      >
        O Plutus apaga esta conexão na Pluggy e remove as contas e transações dela daqui. Suas
        edições nessas transações se perdem.
      </Confirm>
    </Panel>
  );
}

const TYPE_LABEL: Record<AccountType, string> = {
  checking: "Conta corrente",
  savings: "Poupança",
  credit: "Cartão de crédito",
  cash: "Dinheiro",
};

function Accounts() {
  const snapshot = useSnapshot();
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [removing, setRemoving] = useState<Account | null>(null);
  const multi = snapshot.settings.people.length > 1;
  return (
    <Panel
      title="Contas"
      aside={
        <div className="flex items-center gap-4">
          <button
            type="button"
            className="inline-flex items-center gap-1.5 hover:text-ink"
            onClick={() => setImporting(true)}
          >
            <FileUp className="size-3.5" />
            Importar extrato
          </button>
          <button
            type="button"
            className="inline-flex items-center gap-1.5 hover:text-ink"
            onClick={() => setAdding(true)}
          >
            <Plus className="size-3.5" />
            Adicionar
          </button>
        </div>
      }
      flush
    >
      {snapshot.accounts.length === 0 ? (
        <p className="px-5 pb-5 text-soft max-md:px-4">
          As contas aparecem aqui quando um banco conecta. Adicione uma à mão para dinheiro vivo ou
          um banco que a Pluggy não cobre.
        </p>
      ) : (
        <div className="relative overflow-x-auto px-5 pb-3 max-md:px-4">
          <table className="w-full min-w-[620px] text-left">
            <thead className="text-13 text-faint">
              <tr>
                <th className="pb-2 font-normal">Account</th>
                <th className="pb-2 font-normal">Type</th>
                {multi && <th className="pb-2 font-normal">Whose</th>}
                <th className="pb-2 text-right font-normal">Balance</th>
                <th className="pb-2 pl-4 text-right font-normal">Shown</th>
                <th className="w-10 pb-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {snapshot.accounts.map((account) => (
                <tr key={account.id} className={cx("border-t", account.hidden && "text-faint")}>
                  <td className="py-2 pr-4">
                    <div className="truncate">{account.name}</div>
                    <div className="text-13 text-faint">
                      {account.institution}
                      {account.last4 ? ` ·· ${account.last4}` : ""}
                      {account.source !== "pluggy" ? " · manual" : ""}
                    </div>
                  </td>
                  <td className="py-2 pr-4 text-soft">{TYPE_LABEL[account.type]}</td>
                  {multi && (
                    <td className="py-2 pr-4">
                      <Select
                        label="De quem"
                        className="h-8 w-32"
                        value={account.owner}
                        onChange={(owner) =>
                          run(
                            { type: "account.update", id: account.id, owner },
                            {
                              message: `${account.name} agora é de ${personName(snapshot, owner)}`,
                            },
                          )
                        }
                        options={snapshot.settings.people.map((person) => ({
                          value: person.id,
                          label: person.name,
                        }))}
                      />
                    </td>
                  )}
                  <td className="tab py-2 text-right whitespace-nowrap">
                    {account.source === "pluggy" ? (
                      <Money value={account.balance} />
                    ) : (
                      <div className="ml-auto w-36">
                        <MoneyInput
                          aria-label={`Saldo de ${account.name}`}
                          className="h-8 text-right"
                          value={account.balance}
                          onChange={(balance) =>
                            balance !== null &&
                            run({ type: "account.update", id: account.id, balance })
                          }
                        />
                      </div>
                    )}
                  </td>
                  <td className="py-2 pl-4 text-right">
                    <Switch
                      checked={!account.hidden}
                      label={`Mostrar ${account.name}`}
                      onChange={(shown) =>
                        run(
                          { type: "account.update", id: account.id, hidden: !shown },
                          {
                            message: shown
                              ? `${account.name} voltou para os totais`
                              : `${account.name} saiu dos totais`,
                          },
                        )
                      }
                    />
                  </td>
                  <td className="py-2 text-right">
                    {account.source !== "pluggy" && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Excluir ${account.name}`}
                        onClick={() => setRemoving(account)}
                      >
                        <Trash2 />
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding && <AccountDialog onClose={() => setAdding(false)} />}
      {importing && <ImportDialog onClose={() => setImporting(false)} />}
      <Confirm
        open={removing !== null}
        onClose={() => setRemoving(null)}
        title={`Excluir ${removing?.name ?? ""}?`}
        action="Excluir conta"
        onConfirm={() =>
          removing &&
          run({ type: "account.remove", id: removing.id }, { message: `${removing.name} deleted` })
        }
      >
        As transações importadas dela também são apagadas.
      </Confirm>
    </Panel>
  );
}

function AccountDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated?: (id: string) => void;
}) {
  const snapshot = useSnapshot();
  const [name, setName] = useState("");
  const [type, setType] = useState<AccountType>("checking");
  const [balance, setBalance] = useState<number | null>(0);
  const [owner, setOwner] = useState(snapshot.settings.me);
  const create = () => {
    const id = `manual:${newId()}`;
    run(
      {
        type: "account.add",
        id,
        name: name.trim(),
        accountType: type,
        balance: type === "credit" ? -Math.abs(balance ?? 0) : (balance ?? 0),
        owner,
      },
      { message: `${name.trim()} added` },
    );
    onCreated?.(id);
    onClose();
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Nova conta"
      note="For cash, a bank without Open Finance, or statements you import yourself."
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" disabled={!name.trim()} onClick={create}>
            Adicionar conta
          </Button>
        </>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nome">
          {(id) => (
            <Input
              id={id}
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Nubank"
            />
          )}
        </Field>
        <Field label="Tipo">
          {(id) => (
            <Select
              id={id}
              value={type}
              onChange={setType}
              options={(Object.keys(TYPE_LABEL) as AccountType[]).map((value) => ({
                value,
                label: TYPE_LABEL[value],
              }))}
            />
          )}
        </Field>
        <Field label={type === "credit" ? "Fatura aberta" : "Saldo hoje"}>
          {(id) => <MoneyInput id={id} value={balance} onChange={setBalance} />}
        </Field>
        {snapshot.settings.people.length > 1 && (
          <Field label="De quem">
            {(id) => (
              <Select
                id={id}
                value={owner}
                onChange={setOwner}
                options={snapshot.settings.people.map((person) => ({
                  value: person.id,
                  label: person.name,
                }))}
              />
            )}
          </Field>
        )}
      </div>
    </Dialog>
  );
}

function ImportDialog({ onClose }: { onClose: () => void }) {
  const snapshot = useSnapshot();
  const manual = snapshot.accounts.filter((account) => account.source !== "pluggy");
  const [accountId, setAccountId] = useState(manual[0]?.id ?? "");
  const [creating, setCreating] = useState(false);
  const [rows, setRows] = useState<StatementRow[] | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const account = snapshot.accounts.find((item) => item.id === accountId);

  const parse = (content: string, credit = account?.type === "credit") => {
    const parsed = parseStatement(content, credit);
    setRows(parsed);
    if (parsed.length === 0)
      toast.error("Nenhuma transação encontrada. Use um OFX ou CSV exportado do banco.");
  };
  const total = rows?.reduce((sum, row) => sum + row.amount, 0) ?? 0;
  const dates = rows?.map((row) => row.date).sort() ?? [];

  async function submit() {
    if (!rows?.length || !accountId) return;
    setBusy(true);
    try {
      const result = await api<{ added: number; skipped: number }>("import", { accountId, rows });
      toast(
        `${result.added} transações importadas${result.skipped ? `, ${result.skipped} já estavam aqui` : ""}`,
      );
      onClose();
    } catch (error) {
      report(error);
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Dialog
        open
        onClose={onClose}
        title="Importar extrato"
        note="OFX ou CSV de qualquer banco. Importar o mesmo arquivo duas vezes não duplica nada."
        wide
        footer={
          <>
            <Button onClick={onClose}>Cancelar</Button>
            <Button
              variant="primary"
              disabled={!rows?.length || !accountId || busy}
              onClick={() => void submit()}
            >
              {busy ? "Importando…" : rows?.length ? `Importar ${rows.length}` : "Importar"}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Field label="Na conta">
                {(id) =>
                  manual.length ? (
                    <Select
                      id={id}
                      value={accountId}
                      onChange={(value) => {
                        setAccountId(value);
                        if (text)
                          parse(
                            text,
                            snapshot.accounts.find((item) => item.id === value)?.type === "credit",
                          );
                      }}
                      options={manual.map((item) => ({
                        value: item.id,
                        label: `${item.name} · ${TYPE_LABEL[item.type]}`,
                      }))}
                    />
                  ) : (
                    <p id={id} className="text-13 text-soft">
                      Extratos vão para uma conta manual, assim uma sincronização nunca sobrescreve.
                    </p>
                  )
                }
              </Field>
            </div>
            <Button onClick={() => setCreating(true)}>
              <Plus />
              Nova conta
            </Button>
          </div>
          <label className="flex cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong px-4 py-8 text-center hover:bg-sunken">
            <FileUp className="size-5 text-soft" />
            <span>{file ?? "Escolha um arquivo OFX ou CSV"}</span>
            <span className="text-13 text-faint">The file is read here, in your browser.</span>
            <input
              type="file"
              accept=".ofx,.csv,.txt,text/csv,application/x-ofx"
              className="sr-only"
              onChange={async (event) => {
                const picked = event.target.files?.[0];
                if (!picked) return;
                const content = await readText(picked);
                setFile(picked.name);
                setText(content);
                parse(content);
              }}
            />
          </label>
          {rows && rows.length > 0 && (
            <div className="rounded-xl bg-sunken p-4">
              <div className="flex flex-wrap justify-between gap-2 text-13">
                <span>
                  {rows.length} transações, de {formatDate(dates[0] ?? snapshot.today)} a{" "}
                  {formatDate(dates.at(-1) ?? snapshot.today)}
                </span>
                <span className="tab">
                  Saldo <Money value={total} />
                </span>
              </div>
              <ul className="mt-3 space-y-1 text-13">
                {rows.slice(0, 5).map((row) => (
                  <li key={row.id} className="flex gap-3">
                    <span className="w-16 shrink-0 text-faint">
                      {formatDate(row.date).replace(/, \d{4}$/, "")}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{row.raw}</span>
                    <span className="tab shrink-0">
                      <Money value={row.amount} />
                    </span>
                  </li>
                ))}
              </ul>
              {account?.type === "credit" && (
                <p className="mt-3 text-13 text-faint">
                  Fatura de cartão: compras contam como saída.
                </p>
              )}
            </div>
          )}
        </div>
      </Dialog>
      {creating && <AccountDialog onClose={() => setCreating(false)} onCreated={setAccountId} />}
    </>
  );
}

function NumberField({
  label,
  value,
  onChange,
  suffix,
  hint,
  min,
  max,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  suffix: string;
  hint?: string;
  min: number;
  max: number;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Field label={label} hint={hint}>
      {(id) => (
        <div className="relative">
          <Input
            id={id}
            inputMode="decimal"
            className="tab pr-14"
            value={draft ?? String(value)}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => {
              const next = Number((draft ?? "").replace(",", "."));
              if (draft !== null && Number.isFinite(next))
                onChange(Math.min(max, Math.max(min, next)));
              setDraft(null);
            }}
          />
          <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-13 text-faint">
            {suffix}
          </span>
        </div>
      )}
    </Field>
  );
}

function MoneyPlan() {
  const snapshot = useSnapshot();
  const current = useView();
  const a = snapshot.settings.assumptions;
  const save = (patch: Partial<Assumptions>) =>
    run(
      { type: "settings.save", value: { assumptions: { ...a, ...patch } } },
      { message: "Plano salvo" },
    );
  const learning = a.variableSpend === null;
  return (
    <Panel title="Seu plano">
      <div className="space-y-4">
        <Field
          label="Guardar primeiro, todo mês"
          hint="Sai antes de qualquer coisa contar como livre para gastar."
        >
          {(id) => (
            <MoneyInput
              id={id}
              value={snapshot.settings.saveFirst || null}
              onChange={(amount) =>
                run({ type: "settings.save", value: { saveFirst: Math.max(0, amount ?? 0) } })
              }
              placeholder="0"
            />
          )}
        </Field>
        <div>
          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-13 font-medium">Aprender o gasto do dia a dia</div>
              <p className="text-13 text-faint">
                {learning
                  ? current.plan.variableKnown
                    ? `Aprendido do histórico: ${current.plan.variable ? `R$ ${Math.round(current.plan.variable / 100).toLocaleString("pt-BR")} por mês` : "nada ainda"}.`
                    : "Precisa de um mês completo de transações."
                  : "Usando o seu número."}
              </p>
            </div>
            <Switch
              checked={learning}
              label="Aprender o gasto do dia a dia"
              onChange={(on) =>
                save({ variableSpend: on ? null : current.plan.variable || 300_000 })
              }
            />
          </div>
          {!learning && (
            <div className="mt-2">
              <MoneyInput
                aria-label="Gasto do dia a dia por mês"
                value={a.variableSpend}
                onChange={(amount) => amount !== null && save({ variableSpend: Math.abs(amount) })}
              />
            </div>
          )}
        </div>
        <div className="grid grid-cols-2 gap-4 border-t pt-4">
          <NumberField
            label="Reserva de emergência"
            suffix="meses"
            value={a.reserveMonths}
            min={0}
            max={36}
            onChange={(reserveMonths) => save({ reserveMonths })}
          />
          <NumberField
            label="Reajuste por ano"
            suffix="%"
            value={a.incomeGrowth}
            min={-50}
            max={100}
            onChange={(incomeGrowth) => save({ incomeGrowth })}
          />
          <NumberField
            label="Sobra investida"
            suffix="%"
            value={a.investShare}
            min={0}
            max={100}
            onChange={(investShare) => save({ investShare })}
          />
          <NumberField
            label="Em ações"
            suffix="%"
            value={a.equityShare}
            min={0}
            max={100}
            onChange={(equityShare) => save({ equityShare })}
          />
          <NumberField
            label="Renda fixa"
            suffix="% CDI"
            value={a.cdiMultiple}
            min={0}
            max={200}
            onChange={(cdiMultiple) => save({ cdiMultiple })}
          />
          <NumberField
            label="IR sobre ganhos"
            suffix="%"
            value={a.taxOnGains}
            min={0}
            max={50}
            onChange={(taxOnGains) => save({ taxOnGains })}
          />
          <NumberField
            label="Chance de perder a renda"
            suffix="% ao ano"
            value={a.incomeRisk}
            min={0}
            max={90}
            onChange={(incomeRisk) => save({ incomeRisk })}
            hint="Uma demissão, um intervalo entre empregos."
          />
          <NumberField
            label="Tempo para repor"
            suffix="meses"
            value={a.gapMonths}
            min={1}
            max={24}
            onChange={(gapMonths) => save({ gapMonths })}
          />
        </div>
      </div>
    </Panel>
  );
}

function People() {
  const snapshot = useSnapshot();
  const { people, me } = snapshot.settings;
  const [names, setNames] = useState<Record<string, string>>({});
  const savePeople = (next: typeof people) =>
    run({ type: "settings.save", value: { people: next } }, { message: "Pessoas salvas" });
  return (
    <Panel
      title="Pessoas"
      aside={
        people.length < 6 && (
          <button
            type="button"
            className="inline-flex items-center gap-1.5 hover:text-ink"
            onClick={() =>
              savePeople([
                ...people,
                { id: newId().slice(0, 8), name: `Pessoa ${people.length + 1}` },
              ])
            }
          >
            <UserPlus className="size-3.5" />
            Adicionar
          </button>
        )
      }
    >
      <p className="mb-3 text-13 text-soft">
        Dê um dono para cada banco e conta, e alterne entre cada pessoa e a casa toda no menu.
      </p>
      <ul className="space-y-2">
        {people.map((person) => (
          <li key={person.id} className="flex items-center gap-2">
            <Input
              aria-label="Nome"
              value={names[person.id] ?? person.name}
              onChange={(event) => setNames((old) => ({ ...old, [person.id]: event.target.value }))}
              onBlur={() => {
                const name = names[person.id]?.trim();
                if (name && name !== person.name)
                  savePeople(
                    people.map((item) => (item.id === person.id ? { ...item, name } : item)),
                  );
              }}
            />
            {person.id === me ? (
              <Pill tone="jade">Você</Pill>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    run(
                      { type: "settings.save", value: { me: person.id } },
                      { message: `Agora você é ${person.name}` },
                    )
                  }
                >
                  Sou eu
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Remover ${person.name}`}
                  disabled={snapshot.accounts.some((account) => account.owner === person.id)}
                  title={
                    snapshot.accounts.some((account) => account.owner === person.id)
                      ? "Passe as contas para outra pessoa antes"
                      : undefined
                  }
                  onClick={() => savePeople(people.filter((item) => item.id !== person.id))}
                >
                  <Trash2 />
                </Button>
              </>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Payslips already read, with a way to drop one that was read wrong. */
function Payslips() {
  const snapshot = useSnapshot();
  const list = snapshot.payslips.toSorted((a, b) => (a.month < b.month ? 1 : -1));
  const [all, setAll] = useState(false);
  const shown = all ? list : list.slice(0, 6);
  return (
    <Panel title="Holerites" aside={`${list.length}`}>
      <p className="mb-3 text-13 text-soft">
        Envie PDFs ou um .zip em Renda e fluxo, ou solte na pasta{" "}
        <code className="font-mono text-13 text-ink">deel/</code> do projeto (numa subpasta com o
        nome da pessoa, se não forem seus). Cada arquivo é lido uma vez.
      </p>
      {list.length > 0 && (
        <ul className="divide-y text-13">
          {shown.map((slip) => (
            <li key={slip.id} className="flex items-center gap-3 py-2">
              <span className="w-20 shrink-0 capitalize">{formatMonthYear(slip.month)}</span>
              <span className="min-w-0 flex-1 truncate text-soft">
                {PAYSLIP_KIND[slip.kind]}
                {snapshot.settings.people.length > 1
                  ? ` · ${personName(snapshot, slip.owner)}`
                  : ""}
              </span>
              <span className="tab">
                <Money value={slip.net + slip.advances} cents={false} />
              </span>
              <Button
                variant="ghost"
                size="icon"
                className="size-8"
                aria-label={`Excluir holerite de ${formatMonthYear(slip.month)}`}
                onClick={() =>
                  run({ type: "payslip.remove", id: slip.id }, { message: "Holerite excluído" })
                }
              >
                <Trash2 />
              </Button>
            </li>
          ))}
        </ul>
      )}
      {list.length > 6 && (
        <button
          type="button"
          className="mt-2 text-13 text-jade-ink hover:underline"
          onClick={() => setAll((open) => !open)}
        >
          {all ? "Mostrar menos" : `Mostrar todos os ${list.length}`}
        </button>
      )}
    </Panel>
  );
}

const PAYSLIP_KIND: Record<Payslip["kind"], string> = {
  salary: "Salário",
  thirteenth: "13º salário",
  "thirteenth-advance": "Adiantamento do 13º",
  vacation: "Férias",
  other: "Outro",
};

/** Connects a bank for one person. Each person signs in to Meu Pluggy with their own login. */
function ConnectButtons({ primary = false }: { primary?: boolean }) {
  const snapshot = useSnapshot();
  const { people } = snapshot.settings;
  if (people.length < 2) {
    return (
      <Button
        variant={primary ? "primary" : "plain"}
        onClick={() => void connectBank({ sandbox: snapshot.demo, owner: snapshot.settings.me })}
      >
        <Plus />
        Conectar um banco
      </Button>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      {people.map((person) => (
        <Button
          key={person.id}
          variant={primary && person.id === snapshot.settings.me ? "primary" : "plain"}
          onClick={() => void connectBank({ sandbox: snapshot.demo, owner: person.id })}
        >
          <Plus />
          Banco de {person.name}
        </Button>
      ))}
      <span className="basis-full text-13 text-faint max-sm:text-center">
        Cada pessoa entra no Meu Pluggy com o próprio CPF e senha do banco.
      </span>
    </div>
  );
}

function Rules() {
  const snapshot = useSnapshot();
  if (snapshot.rules.length === 0) return null;
  return (
    <Panel title="Regras automáticas" aside={`${snapshot.rules.length}`} flush>
      <ul className="divide-y px-5 pb-2 max-md:px-4">
        {snapshot.rules.map((rule) => (
          <li key={rule.id} className="flex items-center gap-3 py-2.5">
            <div className="min-w-0 flex-1 truncate">
              Texto com{" "}
              <code className="rounded bg-sunken px-1.5 py-0.5 font-mono text-13">
                {rule.match}
              </code>{" "}
              vai para {category(rule.category).name}
              {rule.kind && rule.kind !== "expense"
                ? ` como ${KIND_LABEL[rule.kind].toLowerCase()}`
                : ""}
            </div>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Excluir regra de ${rule.match}`}
              onClick={() =>
                run(
                  { type: "rule.remove", id: rule.id },
                  { message: "Regra excluída. As transações mantêm a categoria." },
                )
              }
            >
              <Trash2 />
            </Button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Security() {
  const snapshot = useSnapshot();
  const [changing, setChanging] = useState(false);
  return (
    <Panel title="Segurança">
      <div className="space-y-4">
        <Field label="Bloquear depois de inatividade">
          {(id) => (
            <Select
              id={id}
              value={String(snapshot.settings.autoLockMinutes)}
              onChange={(value) =>
                run(
                  { type: "settings.save", value: { autoLockMinutes: Number(value) } },
                  { message: "Bloqueio automático salvo" },
                )
              }
              options={[
                { value: "5", label: "5 minutos" },
                { value: "15", label: "15 minutos" },
                { value: "30", label: "30 minutos" },
                { value: "60", label: "1 hora" },
                { value: "240", label: "4 horas" },
                { value: "0", label: "Nunca" },
              ]}
            />
          )}
        </Field>
        <Button onClick={() => setChanging(true)}>
          <KeyRound />
          Trocar senha mestra
        </Button>
        <p className="text-13 text-faint">
          Esqueceu? Rode bun run reset-password na máquina que roda o Plutus.
        </p>
      </div>
      {changing && <PasswordDialog onClose={() => setChanging(false)} />}
    </Panel>
  );
}

interface McpTokenItem {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
}

const dayOfTime = (time: number) => formatDate(new Date(time).toISOString().slice(0, 10));

function copy(text: string) {
  navigator.clipboard.writeText(text).then(
    () => toast("Copiado"),
    () => toast.error("Não deu para copiar. Selecione e copie à mão."),
  );
}

/** Tokens that let an assistant use this Plutus over MCP, without the master password. */
function McpPanel() {
  const [tokens, setTokens] = useState<McpTokenItem[] | null>(null);
  const [name, setName] = useState("Claude");
  const [fresh, setFresh] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<McpTokenItem | null>(null);
  const load = () => api<McpTokenItem[]>("mcp-tokens").then(setTokens, report);
  useEffect(() => {
    void load();
  }, []);
  const url = `${location.origin}/mcp`;
  const create = async () => {
    try {
      const result = await api<{ token: string }>("mcp-tokens", { name: name.trim() || "MCP" });
      setFresh(result.token);
      void load();
    } catch (error) {
      report(error);
    }
  };
  return (
    <Panel title="Acesso por MCP" aside={<span className="font-mono text-2xs">{url}</span>}>
      <p className="text-13 text-soft">
        Um assistente como o Claude pode ler e organizar suas finanças por este endereço. Cada token
        dá acesso total aos dados, sem a senha mestra: crie um por assistente e revogue o que não
        usar mais.
      </p>
      <div className="mt-4 flex flex-wrap items-end gap-2">
        <Field label="Nome do token">
          {(id) => (
            <Input
              id={id}
              className="w-56"
              value={name}
              maxLength={60}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <Button onClick={() => void create()}>
          <Bot />
          Criar token
        </Button>
      </div>
      {tokens && tokens.length > 0 && (
        <ul className="mt-4 divide-y border-t">
          {tokens.map((token) => (
            <li key={token.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="truncate">{token.name}</div>
                <div className="text-13 text-faint">
                  Criado em {dayOfTime(token.createdAt)} ·{" "}
                  {token.lastUsedAt ? `usado em ${dayOfTime(token.lastUsedAt)}` : "nunca usado"}
                </div>
              </div>
              <Button variant="ghost" className="text-bad" onClick={() => setRevoking(token)}>
                Revogar
              </Button>
            </li>
          ))}
        </ul>
      )}
      {fresh && (
        <Dialog
          open
          onClose={() => setFresh(null)}
          title="Token criado"
          note="Guarde agora: ele não aparece de novo."
          footer={
            <Button variant="primary" onClick={() => setFresh(null)}>
              Pronto
            </Button>
          }
        >
          <div className="space-y-4">
            <Field label="Token">
              {(id) => (
                <div className="flex gap-2">
                  <Input id={id} readOnly value={fresh} className="font-mono text-13" />
                  <Button onClick={() => copy(fresh)} aria-label="Copiar token">
                    <Copy />
                  </Button>
                </div>
              )}
            </Field>
            <div>
              <div className="mb-1.5 text-13 text-soft">No Claude Code</div>
              <pre className="overflow-x-auto rounded-lg bg-sunken p-3 font-mono text-2xs whitespace-pre-wrap break-all">
                {`claude mcp add --transport http plutus ${url} --header "Authorization: Bearer ${fresh}"`}
              </pre>
            </div>
          </div>
        </Dialog>
      )}
      <Confirm
        open={revoking !== null}
        onClose={() => setRevoking(null)}
        title={`Revogar ${revoking?.name ?? ""}?`}
        action="Revogar"
        onConfirm={() => {
          if (!revoking) return;
          api("mcp-tokens/revoke", { id: revoking.id }).then(() => {
            toast(`${revoking.name} revogado`);
            void load();
          }, report);
          setRevoking(null);
        }}
      >
        Quem usa esse token perde o acesso na hora.
      </Confirm>
    </Panel>
  );
}

function PasswordDialog({ onClose }: { onClose: () => void }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (next.length < 8) return setError("Use pelo menos 8 caracteres.");
    if (next !== again) return setError("As senhas novas estão diferentes.");
    try {
      await api("password", { current, next });
      toast("Senha trocada. Os outros aparelhos foram desconectados.");
      onClose();
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  return (
    <Dialog
      open
      onClose={onClose}
      title="Trocar senha mestra"
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" disabled={!current || !next} onClick={() => void submit()}>
            Trocar senha
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Input
          type="password"
          autoComplete="current-password"
          placeholder="Senha atual"
          aria-label="Senha atual"
          value={current}
          onChange={(event) => setCurrent(event.target.value)}
        />
        <Input
          type="password"
          autoComplete="new-password"
          placeholder="Nova senha"
          aria-label="Nova senha"
          value={next}
          onChange={(event) => setNext(event.target.value)}
        />
        <Input
          type="password"
          autoComplete="new-password"
          placeholder="Nova senha de novo"
          aria-label="Repita a nova senha"
          value={again}
          onChange={(event) => setAgain(event.target.value)}
        />
        <p role="alert" className="min-h-5 text-13 text-bad">
          {error}
        </p>
      </div>
    </Dialog>
  );
}

function Appearance() {
  const state = useAppState();
  return (
    <Panel title="Aparência">
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-4">
          <span>Tema</span>
          <Segmented<Theme>
            label="Tema"
            value={getTheme()}
            onChange={setTheme}
            options={[
              { value: "system", label: "Sistema" },
              { value: "dark", label: "Escuro" },
              { value: "light", label: "Claro" },
            ]}
          />
        </div>
        <div className="flex items-center justify-between gap-4">
          <div>
            <div>Esconder valores</div>
            <p className="text-13 text-faint">
              Embaça todos os números até você desligar. Atalho: H.
            </p>
          </div>
          <Switch checked={state.private} label="Esconder valores" onChange={togglePrivate} />
        </div>
      </div>
    </Panel>
  );
}

function Market() {
  const snapshot = useSnapshot();
  const { market } = snapshot;
  const next = (rates: { year: number; median: number }[]) =>
    rates
      .slice(0, 4)
      .map((rate) => `${rate.year}: ${pct(rate.median)}`)
      .join(" · ");
  return (
    <Panel
      title="Dados de mercado"
      aside={
        market.live
          ? `Banco Central${market.asOf ? `, ${formatDate(market.asOf)}` : ""}`
          : "Estimativas offline"
      }
    >
      <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-13 md:grid-cols-4">
        {[
          ["CDI", pct(market.cdi)],
          ["Selic", pct(market.selic)],
          ["IPCA, 12 meses", pct(market.ipca12m)],
          ["Dólar", `R$ ${market.usd.toFixed(2).replace(".", ",")}`],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-faint">{label}</dt>
            <dd className="tab mt-0.5 text-base">{value}</dd>
          </div>
        ))}
      </dl>
      {market.focus.selic.length > 0 && (
        <div className="mt-4 space-y-1 border-t pt-3 text-13 text-soft">
          <p>Selic esperada · {next(market.focus.selic)}</p>
          <p>IPCA esperado · {next(market.focus.ipca)}</p>
        </div>
      )}
    </Panel>
  );
}
