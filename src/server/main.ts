import { randomInt } from "node:crypto";
import { join } from "node:path";
import { createApp } from "./app.ts";
import { Auth } from "./auth.ts";
import { DATA_DIR, openDb, PAYSLIP_DIR } from "./db/client.ts";
import { refreshMarket } from "./market.ts";
import { importPayslipFolder } from "./payslips.ts";
import { Pluggy } from "./pluggy.ts";
import { seedFromFile } from "./seed.ts";
import { Store } from "./store.ts";
import { createSync, linkTransfers } from "./sync.ts";

const { env } = process;
const demo = env.PLUTUS_DEMO === "1";
const dev = env.PLUTUS_DEV === "1";
const host = env.HOST || "127.0.0.1";
const port = Number(env.PORT || (demo ? 4601 : 4600));
const origin = env.PUBLIC_ORIGIN ? new URL(env.PUBLIC_ORIGIN) : null;
const local = host === "127.0.0.1" || host === "localhost" || host === "::1";

const turso = demo ? undefined : env.TURSO_DATABASE_URL;
const db = await openDb({
  url: turso || env.PLUTUS_DB || join(DATA_DIR, demo ? "demo.db" : "plutus.db"),
  authToken: env.TURSO_AUTH_TOKEN || undefined,
});

const id = env.PLUGGY_CLIENT_ID;
const secret = env.PLUGGY_SECRET;
const pluggy = !demo && id && secret ? new Pluggy(id, secret) : null;
const store = new Store(db, { demo, bankReady: pluggy !== null });
const auth = new Auth(store, origin?.protocol === "https:");
const extraIds = (env.PLUGGY_ITEM_IDS ?? "").split(",").flatMap((item) => item.trim() || []);
const sync = createSync(store, pluggy, extraIds);

if (!demo) {
  await seedFromFile(store, join(DATA_DIR, "seed.json"));
  // Rules for spotting transfers and reversals improve over time, so old rows are checked again.
  await linkTransfers(store);
  const added = await importPayslipFolder(store, PAYSLIP_DIR).catch(() => 0);
  if (added) console.log(`[plutus] ${added} holerites importados da pasta deel/`);
}

// The MCP server and scripts may write to the same file; open tabs then refresh on their own.
if (!db.remote) store.watchExternal();

const needsCode = !local && !(await store.getMeta("password"));
const setupCode = needsCode ? String(randomInt(100_000, 1_000_000)) : null;

const handle = createApp({
  store,
  auth,
  sync,
  pluggy,
  publicHost: origin?.host ?? null,
  setupCode,
  dev,
});
const server = Bun.serve({
  hostname: host,
  port,
  maxRequestBodySize: 16 * 1024 * 1024,
  fetch(request, self) {
    // The live update stream stays open, so it must not be closed for being quiet.
    if (request.url.endsWith("/api/events")) self.timeout(request, 0);
    // Some MCP clients keep a stream open; give them a minute of quiet before closing it.
    else if (new URL(request.url).pathname === "/mcp") self.timeout(request, 60);
    return handle(request);
  },
});

const log = (message: string) => console.log(`[plutus] ${message}`);
log(`${demo ? "Demo" : "Ready"} at ${server.url}`);
log(turso ? "Database: Turso" : "Database: local SQLite");
if (setupCode) log(`Setup code for the first password: ${setupCode}`);

const HOUR = 3_600_000;
async function background() {
  try {
    await refreshMarket(store);
  } catch (error) {
    log(`Market data failed: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!pluggy) return;
  const last = (await store.getMeta<number>("lastSyncAt")) ?? 0;
  if (Date.now() - last < 3 * HOUR) return;
  try {
    const result = await sync.now();
    log(
      `Synced ${result.connections} connections${result.errors.length ? `, ${result.errors.length} failed` : ""}`,
    );
  } catch (error) {
    log(`Bank sync failed: ${error instanceof Error ? error.message : String(error)}`);
  }
}
void background();
setInterval(() => void background(), HOUR);
