import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";

const ROOT = join(import.meta.dir, "../../..");
/** Database, seed and payslips. One folder, so a container needs a single volume. */
const DATA_DIR = process.env.PLUTUS_DATA_DIR || join(ROOT, "data");
/** Payslip PDFs or zips. Defaults to `deel/` in the project, or `deel/` inside a custom data folder. */
const PAYSLIP_DIR =
  process.env.PLUTUS_PAYSLIP_DIR ||
  (process.env.PLUTUS_DATA_DIR ? join(DATA_DIR, "deel") : join(ROOT, "deel"));

export interface DbOptions {
  /** A `libsql://` or `http(s)://` address uses Turso. Anything else is a local file path. */
  url: string;
  authToken?: string;
}

/**
 * One driver for both homes. Local SQLite and Turso run the same queries through libSQL, so moving
 * to Turso is only a matter of setting two variables.
 */
export async function openDb(options: DbOptions) {
  const remote = /^(libsql|https?|wss?):/.test(options.url);
  if (!remote) mkdirSync(dirname(options.url), { recursive: true });
  const client = createClient(
    remote
      ? { url: options.url, authToken: options.authToken }
      : { url: `file:${options.url.replaceAll("\\", "/")}` },
  );
  if (!remote) {
    await client.execute("PRAGMA journal_mode = WAL");
    await client.execute("PRAGMA synchronous = NORMAL");
  }
  const db = drizzle({ client });
  await migrate(db, { migrationsFolder: join(ROOT, "drizzle") });
  return Object.assign(db, { remote, close: () => client.close() });
}

export type Db = Awaited<ReturnType<typeof openDb>>;
export { DATA_DIR, PAYSLIP_DIR, ROOT };
