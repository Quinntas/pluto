import { Command } from "cmdk";
import {
  ArrowLeftRight,
  ChartNoAxesColumn,
  CreditCard,
  Ellipsis,
  Eye,
  EyeOff,
  Flag,
  Landmark,
  LayoutGrid,
  Lock,
  Monitor,
  Moon,
  PieChart,
  RefreshCw,
  Repeat,
  Search,
  Settings as SettingsIcon,
  Scale,
  Sigma,
  Sun,
  TrendingUp,
  Waves,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Toaster } from "sonner";
import { connectionBroken } from "@core/insights.ts";
import { ALL, type Snapshot } from "@core/types.ts";
import { connectBank, syncNow } from "./lib/connect.ts";
import {
  enter,
  getTheme,
  lock,
  setScope,
  setTheme,
  togglePrivate,
  useAppState,
  useScope,
  useView,
  type Boot,
  type Theme,
} from "./lib/data.ts";
import { href, Link, navigate, ROUTES, useLocation, type RoutePath } from "./lib/router.tsx";
import { Cards } from "./pages/cards.tsx";
import { CashFlow } from "./pages/cash-flow.tsx";
import { Forecast } from "./pages/forecast.tsx";
import { Goals } from "./pages/goals.tsx";
import { Insights } from "./pages/insights.tsx";
import { Investments } from "./pages/investments.tsx";
import { Overview } from "./pages/overview.tsx";
import { Settings } from "./pages/settings.tsx";
import { Spending } from "./pages/spending.tsx";
import { Summary } from "./pages/summary.tsx";
import { Subscriptions } from "./pages/subscriptions.tsx";
import { Transactions } from "./pages/transactions.tsx";
import { Kbd } from "./ui/bits.tsx";
import { Button, cx, Dialog, Input, Segmented, TipProvider } from "./ui/kit.tsx";

const PAGES: Record<RoutePath, () => ReactNode> = {
  "/": Overview,
  "/summary": Summary,
  "/transactions": Transactions,
  "/spending": Spending,
  "/cards": Cards,
  "/cash-flow": CashFlow,
  "/subscriptions": Subscriptions,
  "/investments": Investments,
  "/forecast": Forecast,
  "/goals": Goals,
  "/insights": Insights,
  "/settings": Settings,
};

const ICONS: Record<RoutePath, LucideIcon> = {
  "/": LayoutGrid,
  "/summary": Scale,
  "/transactions": ArrowLeftRight,
  "/spending": PieChart,
  "/cards": CreditCard,
  "/cash-flow": Waves,
  "/subscriptions": Repeat,
  "/investments": Landmark,
  "/forecast": TrendingUp,
  "/goals": Flag,
  "/insights": Sigma,
  "/settings": SettingsIcon,
};

export function App() {
  const { boot, snapshot } = useAppState();
  const dark =
    typeof document !== "undefined" && document.documentElement.classList.contains("dark");
  return (
    <TipProvider delayDuration={250} skipDelayDuration={150}>
      {!boot ? (
        <Offline />
      ) : boot.state !== "open" || !snapshot ? (
        <Gate boot={boot} />
      ) : (
        <Shell snapshot={snapshot} />
      )}
      <Toaster
        theme={dark ? "dark" : "light"}
        position="bottom-right"
        offset={20}
        mobileOffset={{ bottom: 84 }}
        style={
          {
            "--normal-bg": "var(--raised)",
            "--normal-border": "var(--line-strong)",
            "--normal-text": "var(--ink)",
            "--border-radius": "12px",
          } as React.CSSProperties
        }
        toastOptions={{ classNames: { actionButton: "!bg-jade !text-on-jade !font-medium" } }}
      />
    </TipProvider>
  );
}

function Logo({ size = 28 }: { size?: number }) {
  return (
    <img src="/icon.svg" width={size} height={size} alt="" className="shrink-0 rounded-[8px]" />
  );
}

function Offline() {
  return (
    <div className="grid h-full place-items-center p-6 text-center">
      <div>
        <Logo size={40} />
        <h1 className="mt-4 text-lg font-semibold">O Plutus está fora do ar</h1>
        <p className="mt-1 text-soft">Inicie com bun run start e recarregue a página.</p>
        <Button className="mt-5" onClick={() => location.reload()}>
          Recarregar
        </Button>
      </div>
    </div>
  );
}

/** The only screen anyone sees without the master password. */
function Gate({ boot }: { boot: Boot }) {
  const setup = boot.state === "setup";
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (setup && password.length < 8) return setError("Use pelo menos 8 caracteres.");
    if (setup && password !== again) return setError("As duas senhas estão diferentes.");
    setBusy(true);
    setError(null);
    try {
      await enter(
        setup ? "setup" : "unlock",
        setup ? { password, code: code.trim() || undefined } : { password },
      );
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
      setPassword("");
      setBusy(false);
    }
  }

  return (
    <div className="grid h-full place-items-center overflow-auto p-5">
      <form onSubmit={submit} className="w-full max-w-[360px]">
        <Logo size={44} />
        <h1 className="mt-5 text-xl font-semibold tracking-tight">
          {setup ? "Escolha uma senha mestra" : "Bem-vindo de volta"}
        </h1>
        <p className="mt-1 text-soft">
          {setup
            ? "Ela protege cada número do Plutus. Não há recuperação por e-mail, então guarde num lugar seguro."
            : "Digite sua senha mestra para abrir o Plutus."}
        </p>
        <div className="mt-6 space-y-3">
          {setup && boot.needsCode && (
            <Input
              value={code}
              onChange={(event) => setCode(event.target.value)}
              placeholder="Código de configuração da janela do servidor"
              aria-label="Código de configuração"
              className="font-mono"
            />
          )}
          <Input
            type="password"
            autoFocus
            autoComplete={setup ? "new-password" : "current-password"}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            placeholder={setup ? "Nova senha mestra" : "Senha mestra"}
            aria-label="Senha mestra"
            aria-invalid={error !== null}
          />
          {setup && (
            <Input
              type="password"
              autoComplete="new-password"
              value={again}
              onChange={(event) => setAgain(event.target.value)}
              placeholder="Digite de novo"
              aria-label="Repita a senha mestra"
            />
          )}
        </div>
        <p role="alert" className="mt-2 min-h-5 text-13 text-bad">
          {error}
        </p>
        <Button
          type="submit"
          variant="primary"
          className="mt-2 w-full"
          disabled={busy || !password}
        >
          {busy ? "Abrindo…" : setup ? "Criar e abrir" : "Desbloquear"}
        </Button>
      </form>
    </div>
  );
}

function ago(time: number | null): string {
  if (!time) return "nunca";
  const minutes = Math.round((Date.now() - time) / 60_000);
  if (minutes < 1) return "agora mesmo";
  if (minutes < 60) return `há ${minutes} min`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `há ${hours} h`;
  return `há ${Math.round(hours / 24)} d`;
}

function SyncStatus({ snapshot }: { snapshot: Snapshot }) {
  const broken = snapshot.connections.filter(connectionBroken).length;
  const none = snapshot.connections.length === 0;
  return (
    <div className="flex items-center gap-2 rounded-lg px-2 py-1.5">
      <span
        className={cx(
          "size-2 shrink-0 rounded-full",
          snapshot.syncing
            ? "animate-pulse bg-jade"
            : none
              ? "bg-line-strong"
              : broken
                ? "bg-warn"
                : "bg-jade",
        )}
      />
      <div className="min-w-0 flex-1 text-13 leading-tight">
        <div className="truncate">
          {snapshot.syncing
            ? "Sincronizando…"
            : none
              ? snapshot.bankReady
                ? "Nenhum banco conectado"
                : "Faltam as chaves da Pluggy"
              : broken
                ? `${broken} ${broken === 1 ? "banco precisa" : "bancos precisam"} de atenção`
                : "Bancos em dia"}
        </div>
        {!none && (
          <div className="truncate text-2xs text-faint">Atualizado {ago(snapshot.lastSyncAt)}</div>
        )}
      </div>
      {snapshot.bankReady && (
        <Button
          variant="ghost"
          size="icon"
          className="size-8 max-md:size-10"
          aria-label="Sincronizar agora"
          disabled={snapshot.syncing}
          onClick={() => (none ? navigate("/settings") : void syncNow())}
        >
          <RefreshCw className={cx(snapshot.syncing && "animate-spin")} />
        </Button>
      )}
    </div>
  );
}

const SYSTEM = { value: "system" as Theme, icon: Monitor, label: "Tema do sistema" };
const THEMES: { value: Theme; icon: LucideIcon; label: string }[] = [
  SYSTEM,
  { value: "dark", icon: Moon, label: "Tema escuro" },
  { value: "light", icon: Sun, label: "Tema claro" },
];

function cycleTheme() {
  const at = THEMES.findIndex((item) => item.value === getTheme());
  setTheme((THEMES[(at + 1) % THEMES.length] ?? SYSTEM).value);
}

function Toggles() {
  const state = useAppState();
  const theme = THEMES.find((item) => item.value === getTheme()) ?? SYSTEM;
  const ThemeIcon = theme.icon;
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="icon"
        aria-label={state.private ? "Mostrar valores" : "Esconder valores"}
        onClick={togglePrivate}
        title="Esconder valores (H)"
      >
        {state.private ? <EyeOff /> : <Eye />}
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label={`${theme.label}. Trocar tema`}
        onClick={cycleTheme}
        title={theme.label}
      >
        <ThemeIcon />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        aria-label="Bloquear o Plutus"
        onClick={() => void lock()}
        title="Bloquear"
      >
        <Lock />
      </Button>
    </div>
  );
}

function ScopeSwitch({ snapshot }: { snapshot: Snapshot }) {
  const scope = useScope();
  const { people } = snapshot.settings;
  if (people.length < 2) return null;
  return (
    <Segmented
      label="De quem é o dinheiro"
      className="flex w-full"
      value={scope}
      onChange={setScope}
      options={[
        { value: ALL, label: "Todos" },
        ...people.map((person) => ({ value: person.id, label: person.name })),
      ]}
    />
  );
}

function useBadges(snapshot: Snapshot): Partial<Record<RoutePath, ReactNode>> {
  const current = useView();
  const broken = snapshot.connections.some(connectionBroken);
  return {
    ...(current.candidates.length ? { "/subscriptions": current.candidates.length } : {}),
    ...(broken ? { "/settings": "!" } : {}),
  };
}

function NavItem({
  path,
  name,
  active,
  badge,
  index,
}: {
  path: RoutePath;
  name: string;
  active: boolean;
  badge?: ReactNode;
  index: number;
}) {
  const Icon = ICONS[path];
  return (
    <Link
      to={path}
      aria-current={active ? "page" : undefined}
      className={cx(
        "group flex h-9 items-center gap-3 rounded-lg px-2.5 text-soft transition-colors duration-75 hover:bg-sunken hover:text-ink",
        active && "bg-sunken font-medium text-ink",
      )}
    >
      <Icon className={cx("size-4 shrink-0", active && "text-jade-ink")} />
      <span className="flex-1 truncate">{name}</span>
      {badge !== undefined ? (
        <span
          className={cx(
            "grid h-5 min-w-5 place-items-center rounded-md px-1 text-2xs font-medium",
            badge === "!" ? "bg-warn-wash text-warn" : "bg-jade-wash text-jade-ink",
          )}
        >
          {badge}
        </span>
      ) : (
        index < 10 && (
          <Kbd className="opacity-0 transition-opacity group-hover:opacity-100">
            {String((index + 1) % 10)}
          </Kbd>
        )
      )}
    </Link>
  );
}

function Shell({ snapshot }: { snapshot: Snapshot }) {
  const { path } = useLocation();
  const [palette, setPalette] = useState(false);
  const [more, setMore] = useState(false);
  const badges = useBadges(snapshot);
  const PageComponent = PAGES[path];

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setPalette((open) => !open);
        return;
      }
      const target = event.target as HTMLElement;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (
        target.closest(
          "input, textarea, select, [contenteditable], [role=dialog], [role=application]",
        )
      )
        return;
      // 1 to 9, then 0 for the tenth page.
      const number = event.key === "0" ? 10 : Number(event.key);
      if (/^\d$/.test(event.key) && number >= 1 && number <= ROUTES.length) {
        navigate((ROUTES[number - 1] as (typeof ROUTES)[number]).path);
      } else if (event.key === "/") {
        event.preventDefault();
        navigate(href("/transactions", Object.fromEntries(new URLSearchParams(location.search))));
        requestAnimationFrame(() =>
          document.querySelector<HTMLInputElement>("#tx-search")?.focus(),
        );
      } else if (event.key.toLowerCase() === "h") {
        togglePrivate();
      }
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, []);

  const mobile: RoutePath[] = ["/", "/summary", "/transactions", "/spending"];

  return (
    <div className="flex h-full">
      <aside className="flex w-60 shrink-0 flex-col border-r bg-bg px-3 py-4 max-md:hidden">
        <div className="mb-4 flex items-center gap-2.5 px-2">
          <Logo />
          <span className="text-[15px] font-semibold tracking-tight">Plutus</span>
          {snapshot.demo && <span className="eyebrow ml-auto rounded border px-1.5">demo</span>}
        </div>
        <button
          type="button"
          onClick={() => setPalette(true)}
          className="mb-3 flex h-9 items-center gap-2.5 rounded-lg border border-line-strong/60 px-2.5 text-soft hover:bg-sunken hover:text-ink"
        >
          <Search className="size-4" />
          <span className="flex-1 text-left">Buscar</span>
          <Kbd>⌘K</Kbd>
        </button>
        <div className="mb-3">
          <ScopeSwitch snapshot={snapshot} />
        </div>
        <nav
          aria-label="Páginas"
          className="scroll -mx-1 flex min-h-0 flex-1 flex-col gap-0.5 px-1"
        >
          {ROUTES.map((route, index) => (
            <NavItem
              key={route.path}
              index={index}
              path={route.path}
              name={route.name}
              active={route.path === path}
              badge={badges[route.path]}
            />
          ))}
        </nav>
        <div className="mt-3 space-y-2 border-t pt-3">
          <SyncStatus snapshot={snapshot} />
          <Toggles />
        </div>
      </aside>

      <main id="main" className="scroll relative h-full min-w-0 flex-1 [scrollbar-gutter:stable]">
        <PageComponent />
      </main>

      <nav
        aria-label="Páginas"
        className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t bg-bg/92 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
      >
        {mobile.map((item) => {
          const Icon = ICONS[item];
          const route = ROUTES.find((entry) => entry.path === item);
          const active = path === item;
          return (
            <Link
              key={item}
              to={item}
              aria-current={active ? "page" : undefined}
              className={cx(
                "flex h-16 flex-col items-center justify-center gap-1 text-2xs",
                active ? "text-ink" : "text-faint",
              )}
            >
              <Icon className={cx("size-5", active && "text-jade-ink")} />
              {item === "/transactions" ? "Extrato" : item === "/" ? "Início" : route?.name}
            </Link>
          );
        })}
        <button
          type="button"
          onClick={() => setMore(true)}
          className={cx(
            "relative flex h-16 flex-col items-center justify-center gap-1 text-2xs",
            mobile.includes(path) ? "text-faint" : "text-ink",
          )}
        >
          <Ellipsis className={cx("size-5", !mobile.includes(path) && "text-jade-ink")} />
          Mais
          {(badges["/settings"] ?? badges["/subscriptions"]) !== undefined && (
            <span className="absolute top-3 right-[calc(50%-16px)] size-2 rounded-full bg-jade" />
          )}
        </button>
      </nav>

      <Dialog open={more} onClose={() => setMore(false)} title="Mais">
        <div className="space-y-4">
          <ScopeSwitch snapshot={snapshot} />
          <div className="grid grid-cols-2 gap-2">
            {ROUTES.filter((route) => !mobile.includes(route.path)).map((route) => {
              const Icon = ICONS[route.path];
              return (
                <Link
                  key={route.path}
                  to={route.path}
                  onClick={() => setMore(false)}
                  className={cx(
                    "flex h-14 items-center gap-3 rounded-xl border px-3.5",
                    route.path === path && "border-jade/50 bg-jade-wash",
                  )}
                >
                  <Icon className="size-4.5 text-soft" />
                  <span className="flex-1">{route.name}</span>
                  {badges[route.path] !== undefined && (
                    <span className="text-2xs font-medium text-jade-ink">{badges[route.path]}</span>
                  )}
                </Link>
              );
            })}
          </div>
          <div className="flex items-center justify-between gap-2 border-t pt-3">
            <div className="min-w-0 flex-1">
              <SyncStatus snapshot={snapshot} />
            </div>
            <Toggles />
          </div>
        </div>
      </Dialog>

      <Palette open={palette} onClose={() => setPalette(false)} snapshot={snapshot} />
    </div>
  );
}

function Palette({
  open,
  onClose,
  snapshot,
}: {
  open: boolean;
  onClose: () => void;
  snapshot: Snapshot;
}) {
  const [query, setQuery] = useState("");
  const scope = useScope();
  const merchants = useMemo(() => {
    if (!open) return [];
    const counts = new Map<string, number>();
    for (const tx of snapshot.transactions)
      counts.set(tx.merchant, (counts.get(tx.merchant) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [open, snapshot.transactions]);
  const found =
    query.trim().length >= 2
      ? merchants
          .filter((name) => name.toLowerCase().includes(query.trim().toLowerCase()))
          .slice(0, 6)
      : [];

  const go = (action: () => void) => {
    onClose();
    setQuery("");
    action();
  };
  const item =
    "flex h-10 cursor-pointer items-center gap-3 rounded-lg px-3 text-soft data-[selected=true]:bg-sunken data-[selected=true]:text-ink [&_svg]:size-4";
  const group =
    "px-1.5 [&_[cmdk-group-heading]]:eyebrow [&_[cmdk-group-heading]]:px-2 [&_[cmdk-group-heading]]:pt-3 [&_[cmdk-group-heading]]:pb-1.5";

  return (
    <Command.Dialog
      open={open}
      onOpenChange={(next) => !next && onClose()}
      label="Buscar no Plutus"
      overlayClassName="fixed inset-0 z-50 animate-fade bg-black/50"
      contentClassName="fixed top-[14vh] left-1/2 z-50 w-[min(94vw,560px)] -translate-x-1/2 animate-pop overflow-hidden rounded-2xl border bg-raised shadow-(--shadow) max-md:top-4"
      loop
    >
      <div className="flex items-center gap-3 border-b px-4">
        <Search className="size-4 text-faint" />
        <Command.Input
          value={query}
          onValueChange={setQuery}
          placeholder="Ir para uma página, achar um estabelecimento, rodar uma ação…"
          className="h-13 flex-1 bg-transparent text-[15px] outline-none placeholder:text-faint"
        />
        <Kbd>Esc</Kbd>
      </div>
      <Command.List className="scroll max-h-[min(60vh,420px)] pb-2">
        <Command.Empty className="px-4 py-8 text-center text-soft">
          Nada encontrado para “{query}”.
        </Command.Empty>
        {query.trim().length >= 2 && (
          <Command.Group heading="Transações" className={group}>
            <Command.Item
              value={`search ${query}`}
              className={item}
              onSelect={() => go(() => navigate(href("/transactions", { q: query.trim() })))}
            >
              <Search />
              Buscar “{query.trim()}” nas transações
            </Command.Item>
            {found.map((name) => (
              <Command.Item
                key={name}
                value={`merchant ${name}`}
                className={item}
                onSelect={() => go(() => navigate(href("/transactions", { q: name })))}
              >
                <ArrowLeftRight />
                {name}
              </Command.Item>
            ))}
          </Command.Group>
        )}
        <Command.Group heading="Páginas" className={group}>
          {ROUTES.map((route, index) => {
            const Icon = ICONS[route.path];
            return (
              <Command.Item
                key={route.path}
                value={`page ${route.name}`}
                className={item}
                onSelect={() => go(() => navigate(route.path))}
              >
                <Icon />
                <span className="flex-1">{route.name}</span>
                {index < 10 && <Kbd>{String((index + 1) % 10)}</Kbd>}
              </Command.Item>
            );
          })}
        </Command.Group>
        <Command.Group heading="Ações" className={group}>
          {snapshot.bankReady && (
            <Command.Item
              value="sincronizar bancos agora sync"
              className={item}
              onSelect={() => go(() => void syncNow())}
            >
              <RefreshCw />
              Sincronizar bancos agora
            </Command.Item>
          )}
          {snapshot.bankReady && (
            <Command.Item
              value="conectar um banco connect"
              className={item}
              onSelect={() => go(() => void connectBank({ sandbox: snapshot.demo }))}
            >
              <Landmark />
              Conectar um banco
            </Command.Item>
          )}
          <Command.Item
            value="nova meta goal"
            className={item}
            onSelect={() => go(() => navigate(href("/goals", { new: "1" })))}
          >
            <Flag />
            Nova meta
          </Command.Item>
          <Command.Item
            value="gastos deste mês"
            className={item}
            onSelect={() => go(() => navigate("/spending"))}
          >
            <ChartNoAxesColumn />
            Gastos deste mês
          </Command.Item>
          {snapshot.settings.people.length > 1 &&
            [{ id: ALL, name: "Todos" }, ...snapshot.settings.people]
              .filter((person) => person.id !== scope)
              .map((person) => (
                <Command.Item
                  key={person.id}
                  value={`ver dinheiro de ${person.name}`}
                  className={item}
                  onSelect={() => go(() => setScope(person.id))}
                >
                  <LayoutGrid />
                  {person.id === ALL ? "Ver a casa toda" : `Ver só o dinheiro de ${person.name}`}
                </Command.Item>
              ))}
          <Command.Item
            value="esconder valores privacidade"
            className={item}
            onSelect={() => go(togglePrivate)}
          >
            <EyeOff />
            <span className="flex-1">Esconder ou mostrar valores</span>
            <Kbd>H</Kbd>
          </Command.Item>
          <Command.Item value="trocar tema" className={item} onSelect={() => go(cycleTheme)}>
            <Moon />
            Trocar tema
          </Command.Item>
          <Command.Item value="bloquear" className={item} onSelect={() => go(() => void lock())}>
            <Lock />
            Bloquear o Plutus
          </Command.Item>
        </Command.Group>
      </Command.List>
    </Command.Dialog>
  );
}
