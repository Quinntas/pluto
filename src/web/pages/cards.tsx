import { CalendarDays, ChevronLeft, ChevronRight, CreditCard, Receipt } from "lucide-react";
import { useMemo, useState } from "react";
import {
  cardsFor,
  usualBill,
  type Card,
  type Statement,
  type StatementStatus,
} from "@core/cards.ts";
import { category } from "@core/categories.ts";
import {
  addDays,
  dayOf,
  diffDays,
  formatDay,
  formatMonthLong,
  formatMonthYear,
  relativeDayInline,
} from "@core/dates.ts";
import { ALL, type CardDates, type CategoryId, type Transaction } from "@core/types.ts";
import { MonthColumns } from "@web/charts/blocks.tsx";
import { run, useSnapshot, useView } from "@web/lib/data.ts";
import { href, Link, setQuery, useLocation } from "@web/lib/router.tsx";
import { CategoryIcon, Delta, personName } from "@web/ui/bits.tsx";
import {
  Button,
  cx,
  Dialog,
  Empty,
  Field,
  Input,
  Meter,
  Money,
  Page,
  Panel,
  Pill,
  Stat,
} from "@web/ui/kit.tsx";

/** Purchases listed before "Ver todos". */
const SHOWN = 25;

const STATUS: Record<
  StatementStatus,
  { label: string; tone: "quiet" | "jade" | "warn" } | undefined
> = {
  future: { label: "Futura", tone: "quiet" },
  open: { label: "Aberta", tone: "jade" },
  closed: { label: "Fechada, a pagar", tone: "warn" },
  paid: { label: "Paga", tone: "jade" },
  unpaid: { label: "Pagamento não visto", tone: "warn" },
  past: undefined,
};

export function Cards() {
  const snapshot = useSnapshot();
  const current = useView();
  const { query } = useLocation();
  const cards = useMemo(() => cardsFor(snapshot, current), [snapshot, current]);
  const card = cards.find((item) => item.account.id === query.card) ?? cards[0];
  return (
    <Page
      title="Cartões"
      lead="Cada cartão com as suas faturas, mês a mês, e o que entrou em cada uma."
    >
      {!card ? (
        <Panel>
          <Empty
            icon={<CreditCard />}
            title="Nenhum cartão de crédito por aqui"
            action={
              <Link to="/settings" className="text-jade-ink underline-offset-2 hover:underline">
                Abrir Ajustes
              </Link>
            }
          >
            Conecte um banco ou crie um cartão em Ajustes e importe a fatura.
          </Empty>
        </Panel>
      ) : (
        <>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {cards.map((item) => (
              <li key={item.account.id}>
                <CardTile card={item} active={item === card} />
              </li>
            ))}
          </ul>
          <CardBills key={card.account.id} card={card} month={query.f} />
        </>
      )}
    </Page>
  );
}

function CardTile({ card, active }: { card: Card; active: boolean }) {
  const snapshot = useSnapshot();
  const current = useView();
  const { account, open } = card;
  const due = card.statements.findLast((item) => item.status === "closed");
  const used = Math.max(0, -account.balance);
  const showOwner = snapshot.settings.people.length > 1 && current.scope === ALL;
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={() => setQuery({ card: account.id, f: null })}
      className={cx(
        "flex h-full w-full flex-col rounded-2xl border bg-panel p-4 text-left hover:border-line-strong",
        active && "border-jade/60 bg-jade-wash hover:border-jade/60",
      )}
    >
      <span className="flex w-full items-center gap-2.5">
        <CreditCard className={cx("size-4 shrink-0", active ? "text-jade-ink" : "text-soft")} />
        <span className="min-w-0 flex-1 truncate font-medium">{account.name}</span>
        {account.last4 && <span className="tab shrink-0 text-13 text-faint">{account.last4}</span>}
      </span>
      <span className="mt-0.5 truncate text-13 text-faint">
        {[
          account.institution !== account.name && account.institution,
          showOwner && personName(snapshot, account.owner),
        ]
          .filter(Boolean)
          .join(" · ")}
      </span>
      <span className="mt-3 text-13 text-soft">Fatura aberta</span>
      <span className="text-xl font-medium tracking-tight">
        <Money value={open.total} />
      </span>
      {due && (
        <span className="mt-1 text-13 text-warn">
          Fechada: <Money value={due.total} />
          {due.due && `, vence ${relativeDayInline(current.today, due.due)}`}
        </span>
      )}
      {account.creditLimit !== null && used > 0 && (
        <span className="mt-auto block w-full pt-3">
          <Meter value={used} max={account.creditLimit} />
          <span className="mt-1 block text-13 text-faint">
            <Money value={used} cents={false} /> de{" "}
            <Money value={account.creditLimit} cents={false} /> do limite
          </span>
        </span>
      )}
    </button>
  );
}

function CardBills({ card, month }: { card: Card; month?: string }) {
  const [editing, setEditing] = useState(false);
  const { statements, open } = card;
  const bill = statements.find((item) => item.month === month) ?? open;
  const at = statements.indexOf(bill);
  const pick = (value?: Statement) => value && setQuery({ f: value === open ? null : value.month });
  // A year of bills, keeping the picked one in sight.
  const latest = Math.max(at + 1, Math.min(statements.length, statements.indexOf(open) + 4));
  const start = Math.max(0, Math.min(at, latest - 12));
  const shown = statements.slice(start, start + 12);
  const status = STATUS[bill.status];
  return (
    <>
      <Panel
        className="mt-4"
        title={
          <span className="flex items-center gap-2">
            {bill.due ? "Fatura de" : "Compras de"} {formatMonthLong(bill.month).toLowerCase()}
            {status && (
              <span className="max-sm:hidden">
                <Pill tone={status.tone}>{status.label}</Pill>
              </span>
            )}
          </span>
        }
        aside={
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Fatura anterior"
              disabled={at === 0}
              onClick={() => pick(statements[at - 1])}
            >
              <ChevronLeft />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Próxima fatura"
              disabled={at === statements.length - 1}
              onClick={() => pick(statements[at + 1])}
            >
              <ChevronRight />
            </Button>
          </div>
        }
      >
        {status && (
          <div className="-mt-2 mb-4 sm:hidden">
            <Pill tone={status.tone}>{status.label}</Pill>
          </div>
        )}
        <BillStats card={card} bill={bill} />
        <div className="mt-6">
          <MonthColumns
            months={shown.map((item) => ({ month: item.month, income: 0, spent: item.total }))}
            selected={bill.month}
            onSelect={(value) => pick(statements.find((item) => item.month === value))}
            mode="spent"
            label="Fatura"
            height={180}
          />
        </div>
        <BillNotes card={card} bill={bill} onEdit={() => setEditing(true)} />
      </Panel>

      <div className="mt-4 grid gap-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
        <Purchases key={bill.month} bill={bill} accountId={card.account.id} />
        <div className="grid content-start gap-4">
          <Categories bill={bill} />
          <Merchants bill={bill} />
          <Ahead card={card} onPick={pick} />
        </div>
      </div>
      {editing && <DatesDialog card={card} onClose={() => setEditing(false)} />}
    </>
  );
}

function BillStats({ card, bill }: { card: Card; bill: Statement }) {
  const { today } = useView();
  const usual = usualBill(card, bill.month);
  const purchases = bill.txs.filter((tx) => tx.amount < 0).length;
  const running = bill.status === "open" || bill.status === "future";
  return (
    <div className="grid grid-cols-2 gap-x-6 gap-y-5 lg:grid-cols-4">
      <Stat
        label={running ? "Fatura até agora" : "Total da fatura"}
        note={
          bill.minimum && bill.status === "closed" ? (
            <>
              Mínimo <Money value={bill.minimum} />
            </>
          ) : bill.official ? (
            "Valor informado pelo banco"
          ) : (
            "Soma do que o Plutus viu"
          )
        }
      >
        <Money value={bill.total} />
      </Stat>
      <Stat
        label="Vencimento"
        note={
          bill.due
            ? `Compras de ${formatDay(bill.from)} a ${formatDay(bill.until)}`
            : "O banco não informou"
        }
      >
        {bill.due ? formatDay(bill.due) : "—"}
        {bill.due && bill.due >= today && diffDays(today, bill.due) <= 7 && (
          <span className="ml-1.5 text-13 font-normal tracking-normal text-faint">
            {relativeDayInline(today, bill.due)}
          </span>
        )}
      </Stat>
      <Stat
        label="Gasto no cartão"
        note={
          usual === null || bill.status === "future" ? (
            `${purchases} ${purchases === 1 ? "compra" : "compras"}`
          ) : !running || bill.spent > usual ? (
            <Delta value={bill.spent} usual={usual} />
          ) : (
            <>
              Normal <Money value={usual} cents={false} />
            </>
          )
        }
      >
        <Money value={bill.spent} />
      </Stat>
      <Stat
        label="Em parcelas"
        note={
          bill.spent > 0 && bill.installments > 0
            ? `${Math.round((bill.installments / bill.spent) * 100)}% do gasto`
            : "Nada parcelado"
        }
      >
        <Money value={bill.installments} />
      </Stat>
    </div>
  );
}

/** The few things about a bill that its numbers alone would leave unexplained. */
function BillNotes({ card, bill, onEdit }: { card: Card; bill: Statement; onEdit: () => void }) {
  const gap = bill.total - bill.spent;
  const past = bill.status !== "open" && bill.status !== "future";
  const notes = [
    bill.official && Math.abs(gap) > 100 && (
      <>
        O banco cobrou <Money value={Math.abs(gap)} /> {gap > 0 ? "a mais" : "a menos"} do que a
        soma das compras. Pode ser juros, saldo anterior, um crédito ou uma compra que o banco não
        listou.
      </>
    ),
    past && bill.status === "unpaid" && bill.paid > 0 && (
      <>
        Vi <Money value={bill.paid} /> pagos desta fatura.
      </>
    ),
  ].filter(Boolean);
  if (card.dates === "bank" && notes.length === 0) return null;
  return (
    <div className="mt-5 space-y-1.5 border-t pt-4 text-13 text-soft">
      {notes.map((note, index) => (
        <p key={index}>{note}</p>
      ))}
      {card.dates !== "bank" && (
        <p className="flex flex-wrap items-center gap-x-2">
          {card.dates === "none"
            ? "O banco não diz quando este cartão fecha, então as compras estão por mês do calendário."
            : card.dates === "guess"
              ? "O banco informa só o vencimento. O fechamento foi deduzido das suas compras e pagamentos."
              : "Fechamento e vencimento informados por você."}
          <button
            type="button"
            className="inline-flex items-center gap-1 text-jade-ink underline-offset-2 hover:underline"
            onClick={onEdit}
          >
            <CalendarDays className="size-3.5" />
            {card.dates === "none" ? "Informar as datas" : "Corrigir"}
          </button>
        </p>
      )}
    </div>
  );
}

function Purchases({ bill, accountId }: { bill: Statement; accountId: string }) {
  const { today } = useView();
  const [all, setAll] = useState(false);
  const list = all ? bill.txs : bill.txs.slice(0, SHOWN);
  return (
    <Panel title="Lançamentos" aside={`${bill.txs.length} no total`} flush>
      {bill.txs.length === 0 ? (
        <Empty icon={<Receipt />} title="Nada nesta fatura" />
      ) : (
        <ul className="px-2 pb-2">
          {list.map((tx) => (
            <li key={tx.id}>
              <PurchaseRow tx={tx} accountId={accountId} today={today} />
            </li>
          ))}
        </ul>
      )}
      {bill.txs.length > list.length && (
        <div className="px-5 pb-5">
          <Button onClick={() => setAll(true)}>Ver todos os {bill.txs.length}</Button>
        </div>
      )}
    </Panel>
  );
}

function PurchaseRow({
  tx,
  accountId,
  today,
}: {
  tx: Transaction;
  accountId: string;
  today: string;
}) {
  return (
    <Link
      to={href("/transactions", { acct: accountId, d: tx.date, t: tx.id })}
      className="flex items-center gap-3 rounded-lg px-3 py-2 hover:bg-sunken"
    >
      <CategoryIcon id={tx.category} kind={tx.kind} size="sm" />
      <div className="min-w-0 flex-1">
        <div className="truncate">{tx.merchant}</div>
        <div className="flex items-center gap-1.5 text-13 text-faint">
          <span className="truncate">
            {formatDay(tx.date)} · {category(tx.category).name}
          </span>
          {tx.installment && <Pill>{tx.installment}</Pill>}
          {tx.date > today && <Pill>Futura</Pill>}
          {tx.amount > 0 && <Pill tone="jade">Estorno</Pill>}
        </div>
      </div>
      <span className="tab shrink-0">
        <Money value={-tx.amount} />
      </span>
    </Link>
  );
}

function Categories({ bill }: { bill: Statement }) {
  const rows = [...bill.byCategory].filter(([, value]) => value > 0).sort((a, b) => b[1] - a[1]);
  const top = rows[0]?.[1] ?? 1;
  if (rows.length === 0) return null;
  return (
    <Panel title="Por categoria">
      <ul className="space-y-3.5">
        {rows.map(([id, value]) => (
          <li key={id} className="flex items-center gap-3">
            <CategoryIcon id={id} size="sm" />
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline justify-between gap-3">
                <span className="truncate">{category(id).name}</span>
                <span className="tab shrink-0">
                  <Money value={value} cents={false} />
                </span>
              </div>
              <div className="mt-1.5 h-1.5 rounded-full bg-sunken">
                <div
                  className="h-full rounded-full bg-spend"
                  style={{ width: `${(value / top) * 100}%` }}
                />
              </div>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function Merchants({ bill }: { bill: Statement }) {
  const rows = useMemo(() => {
    const map = new Map<string, { total: number; count: number; category: CategoryId }>();
    for (const tx of bill.txs) {
      const entry = map.get(tx.merchant) ?? { total: 0, count: 0, category: tx.category };
      entry.total -= tx.amount;
      entry.count += 1;
      map.set(tx.merchant, entry);
    }
    return [...map]
      .filter(([, entry]) => entry.total > 0)
      .sort((a, b) => b[1].total - a[1].total)
      .slice(0, 6);
  }, [bill]);
  if (rows.length === 0) return null;
  return (
    <Panel title="Onde mais gastou">
      <ul className="space-y-2.5">
        {rows.map(([name, entry]) => (
          <li key={name} className="flex items-center gap-3">
            <CategoryIcon id={entry.category} size="sm" />
            <span className="min-w-0 flex-1 truncate">{name}</span>
            <span className="text-13 text-faint">{entry.count}×</span>
            <span className="tab w-20 text-right">
              <Money value={entry.total} cents={false} />
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

/** Installments already waiting on the next bills. */
function Ahead({ card, onPick }: { card: Card; onPick: (bill: Statement) => void }) {
  const next = card.statements.filter((item) => item.status === "future" && item.spent > 0);
  if (next.length === 0) return null;
  return (
    <Panel title="Já comprometido">
      <ul className="-mx-2">
        {next.map((item) => (
          <li key={item.month}>
            <button
              type="button"
              onClick={() => onPick(item)}
              className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-1.5 text-left hover:bg-sunken"
            >
              <span>{formatMonthYear(item.month)}</span>
              <span className="tab">
                <Money value={item.spent} />
              </span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-2 text-13 text-faint">
        Parcelas que o banco já lançou nas próximas faturas.
      </p>
    </Panel>
  );
}

function DatesDialog({ card, onClose }: { card: Card; onClose: () => void }) {
  const { cards } = useSnapshot().settings;
  const { id, name } = card.account;
  const saved = cards[id];
  const { due: opens, until } = card.open;
  const [close, setClose] = useState(
    String(saved?.closeDay ?? (opens ? dayOf(addDays(until, 1)) : "")),
  );
  const [due, setDue] = useState(String(saved?.dueDay ?? (opens ? dayOf(opens) : "")));
  const day = (text: string) => {
    const value = Number(text);
    return Number.isInteger(value) && value >= 1 && value <= 31 ? value : null;
  };
  const closeDay = day(close);
  const dueDay = day(due);
  const save = (value: CardDates) =>
    run(
      { type: "settings.save", value: { cards: { ...cards, [id]: value } } },
      { message: "Datas do cartão salvas", undo: { type: "settings.save", value: { cards } } },
    );
  return (
    <Dialog
      open
      onClose={onClose}
      title={`Datas do ${name}`}
      note="Estão no app do banco, na tela da fatura. Compras a partir do dia do fechamento vão para a fatura seguinte."
      footer={
        <>
          <Button onClick={onClose}>Cancelar</Button>
          <Button
            variant="primary"
            disabled={closeDay === null || dueDay === null || closeDay === dueDay}
            onClick={() => {
              if (closeDay !== null && dueDay !== null) save({ closeDay, dueDay });
              onClose();
            }}
          >
            Salvar
          </Button>
        </>
      }
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label="Dia que fecha">
          {(field) => (
            <Input
              id={field}
              inputMode="numeric"
              maxLength={2}
              placeholder="3"
              value={close}
              onChange={(event) => setClose(event.target.value)}
            />
          )}
        </Field>
        <Field label="Dia que vence">
          {(field) => (
            <Input
              id={field}
              inputMode="numeric"
              maxLength={2}
              placeholder="10"
              value={due}
              onChange={(event) => setDue(event.target.value)}
            />
          )}
        </Field>
      </div>
    </Dialog>
  );
}
