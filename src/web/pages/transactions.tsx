import { useVirtualizer } from "@tanstack/react-virtual";
import { Receipt, Search, X } from "lucide-react";
import {
  useDeferredValue,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { CATEGORIES, category } from "@core/categories.ts";
import { fold } from "@core/classify.ts";
import {
  daysInMonth,
  formatDate,
  formatMonthLong,
  formatWeekday,
  relativeDay,
} from "@core/dates.ts";
import type { CategoryId, Transaction, TxKind } from "@core/types.ts";
import { run, newId, useSnapshot, useView } from "@web/lib/data.ts";
import { href, Link, setQuery, useLocation } from "@web/lib/router.tsx";
import { CategoryIcon, KIND_LABEL, categoryIcon, personName } from "@web/ui/bits.tsx";
import { Button, cx, Dialog, Empty, Money, Page, Pill, Segmented, Select } from "@web/ui/kit.tsx";
import { DateRangePicker, type Range } from "@web/ui/pickers.tsx";

type Row = { type: "day"; date: string; total: number } | { type: "tx"; tx: Transaction };

const KINDS = [
  { value: "all", label: "Tudo" },
  { value: "expense", label: "Gastos" },
  { value: "income", label: "Receitas" },
  { value: "transfer", label: "Transferências" },
  { value: "investment", label: "Investimentos" },
  { value: "review", label: "Sem categoria" },
] as const;

const wide = () => matchMedia("(min-width: 1024px)");
const useWide = () =>
  useSyncExternalStore(
    (listener) => {
      const query = wide();
      query.addEventListener("change", listener);
      return () => query.removeEventListener("change", listener);
    },
    () => wide().matches,
  );

export function Transactions() {
  const snapshot = useSnapshot();
  const current = useView();
  const { query } = useLocation();
  const [text, setText] = useState(query.q ?? "");
  const search = useDeferredValue(text);
  const isWide = useWide();

  // Follows the address when it changes from outside, like a search from the command palette.
  const [seen, setSeen] = useState(query.q);
  if (seen !== query.q) {
    setSeen(query.q);
    setText(query.q ?? "");
  }

  const accounts = new Map(current.accounts.map((account) => [account.id, account]));
  // A month or a day from another page becomes a range here.
  const range: Range = query.d
    ? { from: query.d, to: query.d }
    : query.m
      ? {
          from: `${query.m}-01`,
          to: `${query.m}-${String(daysInMonth(query.m)).padStart(2, "0")}`,
        }
      : { from: query.from ?? null, to: query.to ?? null };
  const filtered = useMemo(() => {
    const needle = fold(search.trim());
    return current.txs.filter((tx) => {
      if (query.cat && tx.category !== query.cat) return false;
      if (query.acct && tx.accountId !== query.acct) return false;
      if (range.from && tx.date < range.from) return false;
      if (range.to && tx.date > range.to) return false;
      if (query.kind === "review" && !(tx.category === "other" && tx.kind === "expense"))
        return false;
      if (query.kind && query.kind !== "review" && tx.kind !== query.kind) return false;
      if (needle && !fold(`${tx.merchant} ${tx.raw} ${tx.note ?? ""}`).includes(needle))
        return false;
      return true;
    });
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- the range is rebuilt from these strings.
  }, [current.txs, search, query.cat, query.acct, range.from, range.to, query.kind]);

  const rows = useMemo(() => {
    const list: Row[] = [];
    let day: Extract<Row, { type: "day" }> | null = null;
    for (const tx of filtered) {
      if (!day || day.date !== tx.date) {
        day = { type: "day", date: tx.date, total: 0 };
        list.push(day);
      }
      if (tx.kind === "expense") day.total += tx.amount;
      list.push({ type: "tx", tx });
    }
    return list;
  }, [filtered]);

  const totals = useMemo(() => {
    let out = 0;
    let inflow = 0;
    for (const tx of filtered) {
      if (tx.kind === "expense") out -= tx.amount;
      if (tx.kind === "income") inflow += tx.amount;
    }
    return { out, inflow };
  }, [filtered]);

  const selected = query.t ? (current.txs.find((tx) => tx.id === query.t) ?? null) : null;
  const active = Boolean(
    query.q || query.cat || query.acct || range.from || range.to || query.kind,
  );

  return (
    <Page
      title="Transações"
      lead={
        <span className="tab">
          {filtered.length.toLocaleString("pt-BR")}{" "}
          {filtered.length === 1 ? "transação" : "transações"} ·{" "}
          <Money value={-totals.out} cents={false} /> saíram ·{" "}
          <Money value={totals.inflow} plus cents={false} /> entraram
        </span>
      }
    >
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-60">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
          <input
            id="tx-search"
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setQuery({ q: event.target.value, t: null });
            }}
            placeholder="Buscar estabelecimento, descrição ou nota"
            aria-label="Buscar transações"
            className="h-10 w-full rounded-lg border border-line-strong/70 bg-bg pr-3 pl-9 outline-none placeholder:text-faint focus:border-jade max-md:h-11 max-md:text-base"
          />
        </div>
        <DateRangePicker
          className="w-56 max-md:w-full"
          today={current.today}
          min={current.months[0] ? `${current.months[0].month}-01` : undefined}
          value={range}
          onChange={(next) => setQuery({ from: next.from, to: next.to, m: null, d: null, t: null })}
        />
        <Select
          label="Categoria"
          className="w-48 max-md:flex-1"
          value={(query.cat ?? "all") as CategoryId | "all"}
          onChange={(value) => setQuery({ cat: value === "all" ? null : value, t: null })}
          options={[
            { value: "all", label: "Todas as categorias" },
            ...CATEGORIES.map((item) => ({ value: item.id, label: item.name })),
          ]}
        />
        <Select
          label="Conta"
          className="w-44 max-md:flex-1"
          value={query.acct ?? "all"}
          onChange={(value) => setQuery({ acct: value === "all" ? null : value, t: null })}
          options={[
            { value: "all", label: "Todas as contas" },
            ...current.accounts.map((account) => ({ value: account.id, label: account.name })),
          ]}
        />
        <Select
          label="Tipo"
          className="w-44 max-md:flex-1"
          value={query.kind ?? "all"}
          onChange={(value) => setQuery({ kind: value === "all" ? null : value, t: null })}
          options={KINDS.map((item) => ({ value: item.value, label: item.label }))}
        />
      </div>
      {active && (
        <div className="mb-4 flex flex-wrap items-center gap-2 text-13">
          {query.m && (
            <Chip label={formatMonthLong(query.m)} onClear={() => setQuery({ m: null })} />
          )}
          {query.d && <Chip label={formatDate(query.d)} onClear={() => setQuery({ d: null })} />}
          {
            <button
              type="button"
              className="text-soft hover:text-ink"
              onClick={() => {
                setText("");
                setQuery({
                  q: null,
                  cat: null,
                  acct: null,
                  m: null,
                  d: null,
                  from: null,
                  to: null,
                  kind: null,
                  t: null,
                });
              }}
            >
              Limpar filtros
            </button>
          }
        </div>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="min-w-0 rounded-2xl border bg-panel">
          {rows.length === 0 ? (
            <Empty
              icon={<Receipt />}
              title={
                current.txs.length ? "Nenhuma transação encontrada" : "Nenhuma transação ainda"
              }
            >
              {current.txs.length
                ? "Tente uma busca mais curta ou limpe um filtro."
                : "Conecte um banco ou importe um extrato em Ajustes."}
            </Empty>
          ) : (
            <List
              rows={rows}
              selected={selected?.id ?? null}
              accounts={accounts}
              today={current.today}
            />
          )}
        </div>
        {isWide && (
          <aside className="sticky top-6 rounded-2xl border bg-panel">
            {selected ? (
              <Inspector key={selected.id} tx={selected} />
            ) : (
              <div className="p-6 text-center text-soft">
                <p>
                  Escolha uma transação para mudar a categoria, marcar como transferência ou anotar.
                </p>
                <p className="mt-2 text-13 text-faint">
                  {snapshot.rules.length}{" "}
                  {snapshot.rules.length === 1 ? "regra automática" : "regras automáticas"} em uso
                </p>
              </div>
            )}
          </aside>
        )}
      </div>

      {!isWide && (
        <Dialog
          open={selected !== null}
          onClose={() => setQuery({ t: null })}
          title={selected?.merchant ?? ""}
        >
          {selected && <Inspector key={selected.id} tx={selected} bare />}
        </Dialog>
      )}
    </Page>
  );
}

function Chip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <span className="inline-flex h-7 items-center gap-1 rounded-lg bg-sunken pr-1 pl-2.5">
      {label}
      <button
        type="button"
        aria-label={`Remover ${label}`}
        onClick={onClear}
        className="grid size-5 place-items-center rounded text-faint hover:text-ink"
      >
        <X className="size-3.5" />
      </button>
    </span>
  );
}

function List({
  rows,
  selected,
  accounts,
  today,
}: {
  rows: Row[];
  selected: string | null;
  accounts: Map<string, { name: string }>;
  today: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [margin, setMargin] = useState(0);
  useLayoutEffect(() => setMargin(ref.current?.offsetTop ?? 0), []);
  // oxlint-disable-next-line react/incompatible-library -- this app does not use the React Compiler.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => document.querySelector("#main"),
    estimateSize: (index) => (rows[index]?.type === "day" ? 40 : 60),
    overscan: 14,
    scrollMargin: margin,
    getItemKey: (index) => {
      const row = rows[index];
      return row ? (row.type === "day" ? `d${row.date}` : row.tx.id) : index;
    },
  });
  const items = virtualizer.getVirtualItems();
  return (
    <div ref={ref} className="relative" style={{ height: virtualizer.getTotalSize() }}>
      {items.map((item) => {
        const row = rows[item.index];
        if (!row) return null;
        const style = {
          transform: `translateY(${item.start - virtualizer.options.scrollMargin}px)`,
          height: item.size,
        };
        if (row.type === "day") {
          return (
            <div
              key={item.key}
              style={style}
              className="absolute inset-x-0 top-0 flex items-end justify-between border-b px-5 pb-2 text-13 max-md:px-4"
            >
              <span className="font-medium">
                {relativeDay(today, row.date) === "Hoje" || relativeDay(today, row.date) === "Ontem"
                  ? `${relativeDay(today, row.date)} · ${formatWeekday(row.date)}`
                  : formatWeekday(row.date)}
                {row.date > today && <span className="ml-2 text-faint">· agendada</span>}
              </span>
              {row.total !== 0 && (
                <span className="tab text-faint">
                  <Money value={row.total} cents={false} />
                </span>
              )}
            </div>
          );
        }
        const { tx } = row;
        const income = tx.amount > 0 && tx.kind === "income";
        return (
          <button
            key={item.key}
            type="button"
            style={style}
            onClick={() => setQuery({ t: tx.id === selected ? null : tx.id })}
            aria-pressed={tx.id === selected}
            className={cx(
              "absolute inset-x-0 top-0 flex items-center gap-3 px-5 text-left hover:bg-sunken/60 max-md:px-4",
              tx.id === selected && "bg-sunken",
            )}
          >
            <CategoryIcon id={tx.category} kind={tx.kind} />
            <div className="min-w-0 flex-1">
              <div className="truncate">{tx.merchant}</div>
              <div className="flex items-center gap-1.5 truncate text-13 text-faint">
                <span className="truncate">
                  {tx.kind === "expense" || tx.kind === "income"
                    ? category(tx.category).name
                    : KIND_LABEL[tx.kind]}{" "}
                  · {accounts.get(tx.accountId)?.name ?? "Conta"}
                </span>
                {tx.date > today && <Pill>Futura</Pill>}
                {tx.pending && <Pill>Pendente</Pill>}
                {tx.installment && <Pill>{tx.installment}</Pill>}
                {tx.kind === "expense" && tx.amount > 0 && <Pill tone="jade">Reembolso</Pill>}
                {tx.note && <Pill>Nota</Pill>}
              </div>
            </div>
            <span
              className={cx(
                "tab shrink-0 text-right",
                income ? "text-jade-ink" : tx.kind === "transfer" ? "text-faint" : "",
              )}
            >
              <Money value={tx.amount} plus={income} />
            </span>
          </button>
        );
      })}
    </div>
  );
}

function Inspector({ tx, bare = false }: { tx: Transaction; bare?: boolean }) {
  const snapshot = useSnapshot();
  const current = useView();
  const [note, setNote] = useState(tx.note ?? "");
  const [picked, setPicked] = useState<CategoryId | null>(null);
  const account = snapshot.accounts.find((item) => item.id === tx.accountId);
  const options = CATEGORIES.filter((item) =>
    tx.kind === "income" ? item.income || item.id === "other" : !item.income,
  );
  const same = current.txs.filter((other) => other.merchant === tx.merchant);
  const total = same.reduce((sum, other) => sum + other.amount, 0);
  const ruled = snapshot.rules.find((rule) =>
    fold(`${tx.raw} ${tx.merchant}`).includes(rule.match),
  );

  const setCategory = (id: CategoryId) => {
    const kind: TxKind = category(id).income ? "income" : id === "other" ? tx.kind : "expense";
    run(
      { type: "tx.update", id: tx.id, category: id, kind },
      {
        message: `Movida para ${category(id).name}`,
        undo: { type: "tx.update", id: tx.id, category: tx.category, kind: tx.kind },
      },
    );
    setPicked(id);
  };

  return (
    <div className={cx(!bare && "p-5")}>
      {!bare && (
        <div className="flex items-start gap-3">
          <CategoryIcon id={tx.category} kind={tx.kind} />
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold">{tx.merchant}</h2>
            <p className="text-13 text-soft">{formatWeekday(tx.date)}</p>
          </div>
        </div>
      )}
      <div
        className={cx(
          "text-3xl font-semibold tracking-tight",
          !bare && "mt-4",
          tx.kind === "income" && "text-jade-ink",
        )}
      >
        <Money value={tx.amount} plus={tx.kind === "income"} />
      </div>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-13 text-soft">
        {bare && <span>{formatWeekday(tx.date)} ·</span>}
        <span>{account?.name ?? "Conta"}</span>
        {snapshot.settings.people.length > 1 && account && (
          <span>· {personName(snapshot, account.owner)}</span>
        )}
        {tx.date > current.today && <Pill>Futura</Pill>}
        {tx.pending && <Pill>Pendente</Pill>}
        {tx.installment && <Pill>Parcela {tx.installment}</Pill>}
        {current.salaryTxs.has(tx.id) && <Pill tone="jade">Salário</Pill>}
        {tx.edited && <Pill tone="jade">Editada por você</Pill>}
      </div>

      <div className="mt-5">
        <div className="mb-2 text-13 font-medium">Tipo</div>
        <Segmented
          label="Tipo"
          className="flex w-full"
          value={tx.kind}
          onChange={(kind) =>
            run(
              { type: "tx.update", id: tx.id, kind },
              {
                message: `Marcada como ${kind === "expense" && tx.amount > 0 ? "reembolso" : KIND_LABEL[kind].toLowerCase()}`,
                undo: { type: "tx.update", id: tx.id, kind: tx.kind },
              },
            )
          }
          options={(["expense", "income", "transfer", "investment"] as const).map((kind) => ({
            value: kind,
            label:
              kind === "investment"
                ? "Investir"
                : kind === "transfer"
                  ? "Transf."
                  : kind === "expense" && tx.amount > 0
                    ? "Reembolso"
                    : KIND_LABEL[kind],
          }))}
        />
        <p className="mt-1.5 text-13 text-faint">
          {tx.amount > 0
            ? "Reembolso é alguém devolvendo um gasto seu: abate dos gastos em vez de contar como receita."
            : "Transferências e investimentos ficam fora dos gastos."}
        </p>
      </div>

      {(tx.kind === "expense" || tx.kind === "income") && (
        <div className="mt-5">
          <div className="mb-2 text-13 font-medium">Categoria</div>
          <div className="grid grid-cols-3 gap-1.5">
            {options.map((item) => {
              const Icon = categoryIcon(item.id);
              const on = item.id === tx.category;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => !on && setCategory(item.id)}
                  aria-pressed={on}
                  className={cx(
                    "flex min-h-15 flex-col items-center justify-center gap-1 rounded-lg border px-1 py-2 text-center text-2xs leading-tight text-soft hover:bg-sunken",
                    on && "border-jade/60 bg-jade-wash text-ink",
                  )}
                >
                  <Icon className={cx("size-4", on && "text-jade-ink")} />
                  {item.name}
                </button>
              );
            })}
          </div>
          {picked && same.length > 1 && (
            <Button
              className="mt-3 w-full"
              onClick={() => {
                run(
                  {
                    type: "rule.add",
                    id: newId(),
                    match: tx.merchant,
                    category: picked,
                    kind: null,
                  },
                  { message: `Toda transação de ${tx.merchant} agora é ${category(picked).name}` },
                );
                setPicked(null);
              }}
            >
              Usar {category(picked).name} nas {same.length} de {tx.merchant}
            </Button>
          )}
        </div>
      )}

      <div className="mt-5">
        <label htmlFor="tx-note" className="mb-2 block text-13 font-medium">
          Nota
        </label>
        <textarea
          id="tx-note"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          onBlur={() => {
            const next = note.trim() || null;
            if (next !== tx.note) run({ type: "tx.update", id: tx.id, note: next });
          }}
          rows={2}
          placeholder="Para que foi isso?"
          className="w-full resize-none rounded-lg border border-line-strong/70 bg-bg px-3 py-2 outline-none placeholder:text-faint focus:border-jade max-md:text-base"
        />
      </div>

      <dl className="mt-5 space-y-2 border-t pt-4 text-13">
        <div>
          <dt className="text-faint">Descrição do banco</dt>
          <dd className="mt-0.5 font-mono text-[12px] break-all text-soft">{tx.raw}</dd>
        </div>
        {ruled && (
          <div>
            <dt className="text-faint">Regra</dt>
            <dd className="text-soft">
              Tudo com “{ruled.match}” vai para {category(ruled.category).name}
            </dd>
          </div>
        )}
        {same.length > 1 && (
          <div className="flex items-baseline justify-between gap-3">
            <dt className="text-faint">
              {same.length} de {tx.merchant}
            </dt>
            <dd>
              <Link
                to={href("/transactions", { q: tx.merchant })}
                className="tab text-jade-ink hover:underline"
              >
                <Money value={total} cents={false} /> no total
              </Link>
            </dd>
          </div>
        )}
      </dl>
    </div>
  );
}
