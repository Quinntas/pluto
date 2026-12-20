/**
 * Plutus MCP over stdio, for assistants on the same machine as the database.
 *
 * It opens the same database as the app (local file or Turso), so it needs no password: whoever
 * can start this process can already read the database file. Changes go through the same
 * validated commands as the app, and open tabs refresh on their own. For a deployed app, use its
 * /mcp endpoint with a token from Ajustes instead.
 */
import { join } from "node:path";
import { StdioServerTransport } from "@modelcontextprotocol/server/stdio";
import { DATA_DIR, openDb } from "../server/db/client.ts";
import { Store } from "../server/store.ts";
import { createPlutusServer } from "./tools.ts";

const { env } = process;
const db = await openDb({
  url: env.TURSO_DATABASE_URL || env.PLUTUS_DB || join(DATA_DIR, "plutus.db"),
  authToken: env.TURSO_AUTH_TOKEN || undefined,
});
const store = new Store(db, { demo: false, bankReady: false });

await createPlutusServer(store).connect(new StdioServerTransport());
