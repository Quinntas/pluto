import { existsSync } from "node:fs";
import { join } from "node:path";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { classify } from "../core/classify.ts";
import { commandSchema } from "../core/commands.ts";
import type { Transaction } from "../core/types.ts";
import { createPlutusServer } from "../mcp/tools.ts";
import { Auth, AuthError, type AuthState } from "./auth.ts";
import { ROOT } from "./db/client.ts";
import * as t from "./db/schema.ts";
import { McpAccess } from "./mcp-access.ts";
import { readPayslips } from "./payslips.ts";
import { PluggyError, type Pluggy } from "./pluggy.ts";
import { excluded, type Store } from "./store.ts";
import { linkTransfers, type Sync } from "./sync.ts";

const DIST = join(ROOT, "dist");
const MAX_BODY = 12 * 1024 * 1024;

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://cdn.pluggy.ai",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-src https://connect.pluggy.ai",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const SECURITY: Record<string, string> = {
  "content-security-policy": CSP,
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cross-origin-opener-policy": "same-origin-allow-popups",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

const password = z.string().min(8, "Use pelo menos 8 caracteres").max(200);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const cents = z.number().int();
const importSchema = z.object({
  accountId: z.string().min(1).max(80),
  rows: z
    .array(z.object({ id: z.string().max(80), date, amount: cents, raw: z.string().max(500) }))
    .max(20_000),
});
const deelSchema = z.object({
  rows: z
    .array(
      z.object({
        id: z.string().max(80),
        date,
        description: z.string().max(300),
        currency: z.string().length(3),
        gross: cents,
        fee: cents,
        received: cents.nullable(),
      }),
    )
    .max(5_000),
});

export interface AppOptions {
  store: Store;
  auth: Auth;
  sync: Sync;
  pluggy: Pluggy | null;
  /** Extra host allowed besides localhost and plain IP addresses. */
  publicHost: string | null;
  /** Needed to create the password when the app is reachable from other machines. */
  setupCode: string | null;
  dev?: boolean;
}

class HttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function createApp(options: AppOptions) {
  const { store, auth, sync, pluggy, publicHost, setupCode } = options;
  const mcpAccess = new McpAccess(store);
  // One fresh MCP server per request. Answers are plain JSON unless a tool streams.
  const mcpHandler = createMcpHandler(() => createPlutusServer(store), {
    maxRequestBodySize: 1024 * 1024,
  });
  const json = (body: unknown, init: ResponseInit = {}) =>
    Response.json(body, {
      ...init,
      headers: { ...SECURITY, "cache-control": "no-store", ...(init.headers as object) },
    });

  /** Stops other sites from reaching this server through a name that resolves to your machine. */
  function trustedHost(request: Request): boolean {
    const host = (request.headers.get("host") ?? "").toLowerCase();
    const name = host.replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
    return (
      name === "localhost" ||
      host === publicHost ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(name) ||
      name.includes(":")
    );
  }

  function sameOrigin(request: Request): boolean {
    const origin = request.headers.get("origin");
    if (!origin) return request.headers.get("sec-fetch-site") !== "cross-site";
    const host = new URL(origin).host;
    if (options.dev && /^localhost:\d+$/.test(host)) return true;
    return host === request.headers.get("host");
  }

  async function body<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
    if (Number(request.headers.get("content-length") ?? 0) > MAX_BODY) {
      throw new HttpError("Arquivo grande demais", 413);
    }
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) {
      throw new HttpError(parsed.error.issues[0]?.message ?? "Requisição inválida", 400);
    }
    return parsed.data;
  }

  async function snapshot(request: Request, extra: Record<string, string> = {}) {
    const { plain, gzip } = await store.json();
    const zipped = (request.headers.get("accept-encoding") ?? "").includes("gzip");
    return new Response(zipped ? gzip : plain, {
      headers: {
        ...SECURITY,
        "content-type": "application/json",
        "cache-control": "no-store",
        vary: "accept-encoding",
        ...(zipped ? { "content-encoding": "gzip" } : {}),
        ...extra,
      },
    });
  }

  function events(request: Request): Response {
    let stop = () => {};
    const stream = new ReadableStream<string>({
      start(controller) {
        const send = (text: string) => {
          try {
            controller.enqueue(text);
          } catch {
            stop();
          }
        };
        const off = store.onChange(() => send("data: changed\n\n"));
        const beat = setInterval(() => send(": still here\n\n"), 20_000);
        stop = () => {
          off();
          clearInterval(beat);
        };
        request.signal.addEventListener("abort", stop);
        send(": connected\n\n");
      },
      cancel: () => stop(),
    });
    return new Response(stream.pipeThrough(new TextEncoderStream()), {
      headers: { ...SECURITY, "content-type": "text/event-stream", "cache-control": "no-store" },
    });
  }

  async function importRows(request: Request) {
    const { accountId, rows } = await body(request, importSchema);
    const { db } = store;
    const [account] = await db.select().from(t.accounts).where(eq(t.accounts.id, accountId));
    if (!account || account.source === "pluggy")
      throw new HttpError("Escolha uma conta manual", 400);
    const [saved, rules] = await db.batch([
      db.select().from(t.transactions).where(eq(t.transactions.accountId, accountId)),
      db.select().from(t.rules),
    ]);
    const known = new Set(saved.map((tx) => tx.id));
    const fresh = rows
      .map((row): Transaction => ({
        id: `${accountId}:${row.id}`,
        accountId,
        date: row.date,
        amount: row.amount,
        raw: row.raw,
        ...classify({ raw: row.raw, amount: row.amount, accountType: account.type }, rules),
        pending: false,
        installment: null,
        billId: null,
        note: null,
        edited: false,
      }))
      .filter((tx) => !known.has(tx.id));
    await store.saveTransactions(fresh);
    await linkTransfers(store);
    store.changed();
    return json({ added: fresh.length, skipped: rows.length - fresh.length });
  }

  /** The file comes as the raw request body, named in the query string. */
  async function importPayslips(request: Request) {
    const query = new URL(request.url).searchParams;
    const name = query.get("name") ?? "";
    if (!/\.(zip|pdf)$/i.test(name)) throw new HttpError("Envie um PDF ou um .zip de PDFs", 400);
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.byteLength > MAX_BODY) throw new HttpError("Arquivo grande demais", 413);
    const settings = await store.settings();
    const owner = query.get("owner") ?? settings.me;
    if (!settings.people.some((person) => person.id === owner))
      throw new HttpError("Pessoa desconhecida", 400);
    const { found, skipped } = await readPayslips(name, bytes, owner);
    await store.savePayslips(found);
    store.changed();
    return json({ added: found.length, skipped: skipped.length });
  }

  async function api(request: Request, path: string): Promise<Response> {
    const route = `${request.method} ${path}`;
    if (request.method !== "GET" && !sameOrigin(request)) {
      throw new HttpError("A requisição veio de outro site", 403);
    }
    switch (route) {
      case "GET /api/health":
        return json({ ok: true });
      case "GET /api/boot":
        return json(await boot(request));
      case "POST /api/setup": {
        const input = await body(request, z.object({ password, code: z.string().optional() }));
        if (setupCode && input.code !== setupCode) {
          throw new HttpError(
            "Digite o código de configuração mostrado na janela do servidor",
            403,
          );
        }
        return json({ ok: true }, { headers: { "set-cookie": await auth.setup(input.password) } });
      }
      case "POST /api/unlock": {
        const input = await body(request, z.object({ password: z.string().min(1).max(200) }));
        return json({ ok: true }, { headers: { "set-cookie": await auth.unlock(input.password) } });
      }
      case "POST /api/lock":
        return json({ ok: true }, { headers: { "set-cookie": await auth.lock(request) } });
    }

    if (!(await auth.check(request))) throw new HttpError("Bloqueado", 401);
    switch (route) {
      case "GET /api/snapshot":
        return snapshot(request);
      case "GET /api/events":
        return events(request);
      case "POST /api/ping":
        return json({ ok: true });
      case "POST /api/password": {
        const input = await body(request, z.object({ current: z.string(), next: password }));
        const cookie = await auth.change(input.current, input.next);
        return json({ ok: true }, { headers: { "set-cookie": cookie } });
      }
      case "POST /api/command":
        await store.run(await body(request, commandSchema));
        return snapshot(request);
      case "POST /api/sync":
        return json(await sync.now());
      case "POST /api/connect-token": {
        const { itemId } = await body(request, z.object({ itemId: z.string().optional() }));
        if (!pluggy) throw new HttpError("Coloque as chaves da Pluggy no .env primeiro", 400);
        return json(await pluggy.connectToken(itemId));
      }
      case "POST /api/connected": {
        const input = await body(
          request,
          z.object({
            id: z.string().min(1).max(120),
            owner: z.string().min(1).max(120).optional(),
          }),
        );
        return json(await sync.remember(input.id, input.owner));
      }
      case "POST /api/disconnect": {
        const { id } = await body(request, z.object({ id: z.string().min(1) }));
        await sync.disconnect(id);
        return json({ ok: true });
      }
      case "POST /api/import":
        return importRows(request);
      case "POST /api/import-deel": {
        const { rows } = await body(request, deelSchema);
        if (rows.length) {
          await store.db
            .insert(t.deelPayments)
            .values(rows)
            .onConflictDoUpdate({ target: t.deelPayments.id, set: excluded(t.deelPayments) });
          store.changed();
        }
        return json({ added: rows.length });
      }
      case "POST /api/import-payslips":
        return importPayslips(request);
      case "GET /api/mcp-tokens":
        return json(await mcpAccess.list());
      case "POST /api/mcp-tokens": {
        const { name: label } = await body(
          request,
          z.object({ name: z.string().trim().min(1).max(60) }),
        );
        return json(await mcpAccess.create(label));
      }
      case "POST /api/mcp-tokens/revoke": {
        const { id } = await body(request, z.object({ id: z.string().min(1).max(80) }));
        return json({ ok: await mcpAccess.revoke(id) });
      }
    }
    throw new HttpError("Não encontrado", 404);
  }

  /**
   * The MCP endpoint for assistants. It never accepts the session cookie: only a bearer token
   * created in Ajustes, and calls from a browser page on another site are refused outright.
   */
  async function mcp(request: Request): Promise<Response> {
    const origin = request.headers.get("origin");
    if (origin && new URL(origin).host !== request.headers.get("host")) {
      throw new HttpError("A requisição veio de outro site", 403);
    }
    const wait = mcpAccess.blocked();
    if (wait !== null) {
      return json(
        { error: "Muitas tentativas com token errado. Tente mais tarde." },
        { status: 429, headers: { "retry-after": String(wait) } },
      );
    }
    if (!(await mcpAccess.verify(request))) {
      return json(
        { error: "Token inválido. Crie um em Ajustes → Acesso por MCP." },
        { status: 401, headers: { "www-authenticate": 'Bearer realm="plutus"' } },
      );
    }
    const response = await mcpHandler.fetch(request);
    response.headers.set("cache-control", "no-store");
    return response;
  }

  async function boot(request: Request): Promise<{ state: AuthState; needsCode: boolean }> {
    return { state: await auth.state(request), needsCode: setupCode !== null };
  }

  /** The page ships with your data already inside, so the first paint needs no second request. */
  async function page(request: Request): Promise<Response> {
    const file = Bun.file(join(DIST, "index.html"));
    if (!(await file.exists())) {
      return new Response("Run `bun run build` first, or use `bun run dev`.", { status: 503 });
    }
    const info = await boot(request);
    const data = info.state === "open" ? (await store.json()).plain : "null";
    const inline = `{"boot":${JSON.stringify(info)},"snapshot":${data}}`.replaceAll("<", "\\u003c");
    const html = (await file.text()).replace(
      "<!--boot-->",
      () => `<script id="boot" type="application/json">${inline}</script>`,
    );
    const zipped = (request.headers.get("accept-encoding") ?? "").includes("gzip");
    return new Response(zipped ? Bun.gzipSync(html) : html, {
      headers: {
        ...SECURITY,
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        ...(zipped ? { "content-encoding": "gzip" } : {}),
      },
    });
  }

  const assets = new Map<
    string,
    { body: Uint8Array<ArrayBuffer>; type: string; zipped: boolean }
  >();

  async function asset(path: string): Promise<Response | null> {
    if (path.includes("..") || path === "/index.html") return null;
    let hit = assets.get(path);
    if (!hit) {
      const address = join(DIST, path);
      if (!address.startsWith(DIST) || !existsSync(address)) return null;
      const file = Bun.file(address);
      if (file.size === 0) return null;
      const bytes = await file.bytes();
      const zipped = /\.(js|css|svg|webmanifest)$/.test(path);
      hit = { body: zipped ? Bun.gzipSync(bytes, { level: 9 }) : bytes, type: file.type, zipped };
      assets.set(path, hit);
    }
    const immutable = path.startsWith("/assets/");
    return new Response(hit.body, {
      headers: {
        ...SECURITY,
        "content-type": hit.type,
        "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
        ...(hit.zipped ? { "content-encoding": "gzip" } : {}),
      },
    });
  }

  return async function handle(request: Request): Promise<Response> {
    const path = new URL(request.url).pathname;
    try {
      if (!trustedHost(request))
        throw new HttpError("Host desconhecido. Defina PUBLIC_ORIGIN.", 421);
      if (path === "/mcp") return await mcp(request);
      if (path.startsWith("/api/")) return await api(request, path);
      if (request.method !== "GET" && request.method !== "HEAD")
        throw new HttpError("Método não permitido", 405);
      const file = path === "/" ? null : await asset(path);
      if (file) return file;
      if (/\.[a-z0-9]+$/i.test(path)) throw new HttpError("Não encontrado", 404);
      return await page(request);
    } catch (error) {
      if (error instanceof AuthError) {
        const headers: HeadersInit = error.retryAfter
          ? { "retry-after": `${error.retryAfter}` }
          : {};
        return json({ error: error.message }, { status: error.status, headers });
      }
      if (error instanceof HttpError)
        return json({ error: error.message }, { status: error.status });
      if (error instanceof PluggyError) {
        return json({ error: `Pluggy: ${error.message}` }, { status: 502 });
      }
      console.error(error);
      return json({ error: "Something went wrong on the server" }, { status: 500 });
    }
  };
}
