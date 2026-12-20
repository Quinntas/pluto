import { useSyncExternalStore } from "react";
import { toast } from "sonner";
import { applyCommand } from "@core/apply.ts";
import type { Command } from "@core/commands.ts";
import { ALL, type Scope, type Snapshot } from "@core/types.ts";
import { view, type View } from "@core/view.ts";

/**
 * Everything the app shows lives in memory as one snapshot. Pages read from it synchronously, so
 * moving between them never waits on the network. Changes apply here first and then go to the
 * server, whose answer becomes the new snapshot.
 */
export interface Boot {
  state: "setup" | "locked" | "open";
  needsCode: boolean;
}

interface State {
  boot: Boot | null;
  snapshot: Snapshot | null;
  scope: Scope;
  private: boolean;
}

const read = (key: string) => {
  try {
    return localStorage.getItem(`plutus.${key}`);
  } catch {
    return null;
  }
};
const write = (key: string, value: string) => {
  try {
    localStorage.setItem(`plutus.${key}`, value);
  } catch {
    // Private windows may refuse storage. The choice then lasts until the tab closes.
  }
};

let state: State = {
  boot: null,
  snapshot: null,
  // Older versions saved "household" and "me".
  scope: (() => {
    const saved = read("scope");
    return !saved || saved === "household" ? ALL : saved;
  })(),
  private: read("private") === "1",
};
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
function set(change: Partial<State>) {
  state = { ...state, ...change };
  for (const listener of listeners) listener();
}

export const useAppState = () => useSyncExternalStore(subscribe, () => state);

export function useSnapshot(): Snapshot {
  const { snapshot } = useAppState();
  if (!snapshot) throw new Error("Snapshot is not loaded");
  return snapshot;
}

/** A saved person who no longer exists falls back to everyone. */
export function resolveScope(snapshot: Snapshot, scope: Scope): Scope {
  if (snapshot.settings.people.length < 2) return ALL;
  return scope === ALL || snapshot.settings.people.some((person) => person.id === scope)
    ? scope
    : ALL;
}

export function useScope(): Scope {
  const { scope } = useAppState();
  return resolveScope(useSnapshot(), scope);
}

export function useView(): View {
  const snapshot = useSnapshot();
  return view(snapshot, resolveScope(snapshot, useAppState().scope));
}

export function setScope(scope: Scope) {
  write("scope", scope);
  set({ scope });
}

export function togglePrivate() {
  const next = !state.private;
  write("private", next ? "1" : "0");
  document.documentElement.toggleAttribute("data-private", next);
  set({ private: next });
}

export type Theme = "system" | "dark" | "light";
export const getTheme = () => (read("theme") as Theme | null) ?? "system";
export function setTheme(theme: Theme) {
  write("theme", theme);
  const light = matchMedia("(prefers-color-scheme: light)").matches;
  document.documentElement.classList.toggle(
    "dark",
    theme === "dark" || (theme === "system" && !light),
  );
  set({});
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(() => {
    throw new ApiError("O Plutus não está rodando. Inicie e tente de novo.", 0);
  });
  const data = (await response.json().catch(() => null)) as (T & { error?: string }) | null;
  if (response.status === 401 && state.boot?.state === "open") showLocked();
  if (!response.ok || data === null) {
    throw new ApiError(data?.error ?? `O servidor respondeu ${response.status}`, response.status);
  }
  return data;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
export const report = (error: unknown) => void toast.error(message(error));

let events: EventSource | null = null;
let queue: Promise<void> = Promise.resolve();
let waiting = 0;

function showLocked() {
  events?.close();
  events = null;
  set({ boot: { state: "locked", needsCode: false }, snapshot: null });
}

async function refresh() {
  const snapshot = await api<Snapshot>("snapshot");
  // A newer local change is still on its way, and its answer will carry everything.
  if (waiting === 0) set({ snapshot });
}

function listen() {
  events?.close();
  events = new EventSource("/api/events");
  let timer = 0;
  events.addEventListener("message", () => {
    clearTimeout(timer);
    timer = window.setTimeout(() => void refresh().catch(() => {}), 60);
  });
}

/** Uses the data that came inside the page. Only the development server has to ask for it. */
export async function start() {
  const inline = document.querySelector("#boot")?.textContent;
  if (inline) {
    const data = JSON.parse(inline) as { boot: Boot; snapshot: Snapshot | null };
    set(data);
    document.querySelector("#boot")?.remove();
  } else {
    const boot = await api<Boot>("boot");
    set({ boot, snapshot: boot.state === "open" ? await api<Snapshot>("snapshot") : null });
  }
  if (state.snapshot) listen();
}

export async function enter(path: "setup" | "unlock", body: object) {
  await api(path, body);
  const snapshot = await api<Snapshot>("snapshot");
  set({ boot: { state: "open", needsCode: false }, snapshot });
  listen();
}

export async function lock() {
  await api("lock", {}).catch(() => {});
  showLocked();
}

export function run(command: Command, done?: { message: string; undo?: Command }) {
  if (!state.snapshot) return;
  set({ snapshot: applyCommand(state.snapshot, command) });
  waiting += 1;
  queue = queue
    .then(() => api<Snapshot>("command", command))
    .then((snapshot) => {
      waiting -= 1;
      if (waiting === 0) set({ snapshot });
    })
    .catch((error: unknown) => {
      waiting -= 1;
      report(error);
      return refresh().catch(() => {});
    });
  if (done) {
    const { undo } = done;
    toast(
      done.message,
      undo ? { action: { label: "Desfazer", onClick: () => run(undo) } } : undefined,
    );
  }
}

export const newId = () => crypto.randomUUID();

/** Keeps the session alive while you use the app and locks the screen when you walk away. */
export function watchIdle() {
  let last = Date.now();
  let pinged = Date.now();
  const touch = () => {
    last = Date.now();
    if (state.snapshot && last - pinged > 60_000) {
      pinged = last;
      void api("ping", {}).catch(() => {});
    }
  };
  for (const name of ["pointerdown", "keydown", "wheel", "touchstart"]) {
    addEventListener(name, touch, { passive: true });
  }
  setInterval(() => {
    const minutes = state.snapshot?.settings.autoLockMinutes ?? 0;
    if (minutes > 0 && Date.now() - last > minutes * 60_000) void lock();
  }, 15_000);
}
