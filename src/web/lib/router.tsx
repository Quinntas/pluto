import {
  useSyncExternalStore,
  type ComponentProps,
  type MouseEvent,
  type PointerEvent,
} from "react";

/**
 * A small router over the History API. Every page reads from memory, so a route change is only a
 * re-render. Links fire on pointer down with a mouse, which saves the 80 to 120 ms of a full click.
 */
export const ROUTES = [
  { path: "/", name: "Visão geral" },
  { path: "/summary", name: "Resumo" },
  { path: "/transactions", name: "Transações" },
  { path: "/spending", name: "Gastos" },
  { path: "/cards", name: "Cartões" },
  { path: "/cash-flow", name: "Renda e fluxo" },
  { path: "/subscriptions", name: "Assinaturas" },
  { path: "/investments", name: "Investimentos" },
  { path: "/forecast", name: "Projeção" },
  { path: "/goals", name: "Metas" },
  { path: "/insights", name: "Análises" },
  { path: "/settings", name: "Ajustes" },
] as const;

export type RoutePath = (typeof ROUTES)[number]["path"];

export interface Location {
  path: RoutePath;
  query: Record<string, string>;
}

const known = new Set<string>(ROUTES.map((route) => route.path));

function read(): Location {
  const path = known.has(location.pathname) ? (location.pathname as RoutePath) : "/";
  return { path, query: Object.fromEntries(new URLSearchParams(location.search)) };
}

let current = read();
const listeners = new Set<() => void>();
const positions = new Map<string, number>();
const scroller = () => document.querySelector<HTMLElement>("#main");

function emit() {
  current = read();
  for (const listener of listeners) listener();
}

addEventListener("popstate", () => {
  emit();
  requestAnimationFrame(() => scroller()?.scrollTo({ top: positions.get(location.href) ?? 0 }));
});

export const useLocation = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => current,
  );

export function navigate(to: string, options: { replace?: boolean } = {}) {
  const url = new URL(to, location.href);
  if (url.href === location.href) return;
  positions.set(location.href, scroller()?.scrollTop ?? 0);
  if (options.replace) history.replaceState(null, "", url);
  else history.pushState(null, "", url);
  const samePage = url.pathname === current.path;
  emit();
  if (!samePage) scroller()?.scrollTo({ top: 0 });
}

/** Changes the query string in place, for filters and selections that should survive a reload. */
export function setQuery(patch: Record<string, string | null | undefined>) {
  const params = new URLSearchParams(location.search);
  for (const [key, value] of Object.entries(patch)) {
    if (value === null || value === undefined || value === "") params.delete(key);
    else params.set(key, value);
  }
  const search = params.toString();
  history.replaceState(null, "", `${location.pathname}${search ? `?${search}` : ""}`);
  emit();
}

export const href = (path: RoutePath, query: Record<string, string | null | undefined> = {}) => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
  const search = params.toString();
  return `${path}${search ? `?${search}` : ""}`;
};

const plain = (event: MouseEvent | PointerEvent) =>
  event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;

export function Link({ to, onClick, children, ...props }: ComponentProps<"a"> & { to: string }) {
  return (
    <a
      href={to}
      {...props}
      onPointerDown={(event) => {
        props.onPointerDown?.(event);
        if (event.pointerType === "mouse" && plain(event)) {
          event.currentTarget.dataset.went = "1";
          navigate(to);
        }
      }}
      onClick={(event) => {
        onClick?.(event);
        if (!plain(event) || event.defaultPrevented) return;
        event.preventDefault();
        const target = event.currentTarget;
        if (target.dataset.went) delete target.dataset.went;
        else navigate(to);
      }}
    >
      {children}
    </a>
  );
}
