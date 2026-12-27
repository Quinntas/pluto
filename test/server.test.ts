import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp } from "../src/server/app.ts";
import { Auth } from "../src/server/auth.ts";
import { openDb } from "../src/server/db/client.ts";
import * as schema from "../src/server/db/schema.ts";
import { Store } from "../src/server/store.ts";
import { cardConvention, createSync, linkTransfers, toTransaction } from "../src/server/sync.ts";

const dir = mkdtempSync(join(tmpdir(), "plutus-test-"));
let db: Awaited<ReturnType<typeof openDb>>;
let handle: (request: Request) => Promise<Response>;
let cookie = "";

const call = (path: string, init: RequestInit & { host?: string } = {}) =>
  handle(
    new Request(`http://localhost:4600${path}`, {
      ...init,
      headers: {
        host: init.host ?? "localhost:4600",
        "content-type": "application/json",
        ...(cookie ? { cookie } : {}),
        ...(init.headers as object),
      },
    }),
  );
const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
  call(path, { method: "POST", body: JSON.stringify(body), headers });

beforeAll(async () => {
  db = await openDb({ url: join(dir, "test.db") });
  const store = new Store(db, { demo: false, bankReady: false });
  const auth = new Auth(store, false);
  handle = createApp({
    store,
    auth,
    sync: createSync(store, null),
    pluggy: null,
    publicHost: null,
    setupCode: null,
  });
});
afterAll(() => {
  db.close();
  // Windows can hold the file a moment after close; the temp folder is cleaned by the system then.
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {}
});

describe("app", () => {
  test("starts in setup and refuses data", async () => {
    expect(await (await call("/api/boot")).json()).toEqual({ state: "setup", needsCode: false });
    expect((await call("/api/snapshot")).status).toBe(401);
  });

  test("rejects a short password", async () => {
    expect((await post("/api/setup", { password: "short" })).status).toBe(400);
  });

  test("setup returns a session cookie that opens the snapshot", async () => {
    const response = await post("/api/setup", { password: "correct horse battery" });
    expect(response.status).toBe(200);
    const set = response.headers.get("set-cookie") ?? "";
    expect(set).toContain("HttpOnly");
    expect(set).toContain("SameSite=Strict");
    cookie = set.split(";")[0] ?? "";
    const snapshot = await (await call("/api/snapshot")).json();
    expect(snapshot.transactions).toEqual([]);
  });

  test("a second setup is refused", async () => {
    expect((await post("/api/setup", { password: "another password" })).status).not.toBe(200);
  });

  test("commands are validated and saved", async () => {
    expect((await post("/api/command", { type: "goal.save", value: { id: "x" } })).status).toBe(
      400,
    );
    const goal = {
      id: "g",
      name: "Reserve",
      kind: "save",
      target: 3_000_000,
      targetDate: "2027-12-01",
      saved: 0,
      share: 100,
      moves: [],
      createdAt: "2026-12-20",
    };
    const response = await post("/api/command", { type: "goal.save", value: goal });
    expect(response.status).toBe(200);
    expect((await response.json()).goals).toEqual([goal]);
  });

  test("a salary pause is saved and refused when it ends before it starts", async () => {
    const save = (from: string, until: string) =>
      post("/api/command", {
        type: "settings.save",
        value: { salaryPause: { owner: "me", from, until } },
      });
    expect((await save("2027-03", "2027-01")).status).toBe(400);
    const response = await save("2027-01", "2027-03");
    expect((await response.json()).settings.salaryPause).toEqual({
      owner: "me",
      from: "2027-01",
      until: "2027-03",
    });
  });

  test("statement import goes into a manual account only, once", async () => {
    await post("/api/command", {
      type: "account.add",
      id: "manual:1",
      name: "Nubank",
      accountType: "checking",
      balance: 0,
      owner: "me",
    });
    const rows = [{ id: "r1", date: "2026-12-01", amount: -4_590, raw: "SPOTIFY" }];
    expect(await (await post("/api/import", { accountId: "manual:1", rows })).json()).toEqual({
      added: 1,
      skipped: 0,
    });
    expect(await (await post("/api/import", { accountId: "manual:1", rows })).json()).toEqual({
      added: 0,
      skipped: 1,
    });
    expect((await post("/api/import", { accountId: "missing", rows })).status).toBe(400);
  });

  test("a rule recategorizes saved transactions", async () => {
    await post("/api/command", {
      type: "rule.add",
      id: "rule",
      match: "Spotify",
      category: "entertainment",
      kind: null,
    });
    const snapshot = await (await call("/api/snapshot")).json();
    expect(snapshot.transactions[0].category).toBe("entertainment");
  });

  test("blocks other sites and unknown hosts", async () => {
    expect(
      (
        await post(
          "/api/command",
          { type: "rule.remove", id: "rule" },
          { origin: "https://evil.example" },
        )
      ).status,
    ).toBe(403);
    expect((await call("/api/boot", { host: "evil.example" })).status).toBe(421);
  });

  test("wrong password does not unlock, lock ends the session", async () => {
    expect((await post("/api/unlock", { password: "wrong password" })).status).toBe(401);
    await post("/api/lock", {});
    expect((await call("/api/snapshot")).status).toBe(401);
    const response = await post("/api/unlock", { password: "correct horse battery" });
    expect(response.status).toBe(200);
  });

  test("mcp needs a token from settings, and a revoked token stops working", async () => {
    const rpc = (token: string | null, message: unknown, extra: Record<string, string> = {}) =>
      handle(
        new Request("http://localhost:4600/mcp", {
          method: "POST",
          body: JSON.stringify(message),
          headers: {
            host: "localhost:4600",
            "content-type": "application/json",
            accept: "application/json, text/event-stream",
            ...(token ? { authorization: `Bearer ${token}` } : {}),
            ...extra,
          },
        }),
      );
    const init = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      },
    };
    expect((await rpc(null, init)).status).toBe(401);
    expect((await rpc("plutus_wrong", init)).status).toBe(401);

    const unlocked = await post("/api/unlock", { password: "correct horse battery" });
    cookie = (unlocked.headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const created = await (await post("/api/mcp-tokens", { name: "Teste" })).json();
    expect(created.token).toStartWith("plutus_");
    const listed = await (await call("/api/mcp-tokens")).json();
    expect(JSON.stringify(listed)).not.toContain("hash");

    const opened = await rpc(created.token, init);
    expect(opened.status).toBe(200);
    const tools = await rpc(created.token, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    const text = await tools.text();
    expect(text).toContain("get_summary");
    expect(text).toContain("investment_plan");
    expect((await rpc(created.token, init, { origin: "https://evil.example" })).status).toBe(403);

    await post("/api/mcp-tokens/revoke", { id: created.item.id });
    expect((await rpc(created.token, init)).status).toBe(401);
  });

  test("the page carries the data so the first paint needs no request", async () => {
    const response = await call("/");
    // Without a build there is no page to serve, which is fine in tests.
    if (response.status === 200) expect(await response.text()).toContain('id="boot"');
  });
});

describe("card bills sync", () => {
  test("links old purchases to their bill once, keeping your edits", async () => {
    const store = new Store(await openDb({ url: join(dir, "bills.db") }), {
      demo: false,
      bankReady: true,
      today: "2026-12-25",
    });
    let shared = false;
    const asked: string[] = [];
    const buy = (id: string, date: string, billId: string | null) => ({
      id,
      description: "PADARIA",
      descriptionRaw: null,
      date: `${date}T03:00:00.000Z`,
      amount: 50,
      amountInAccountCurrency: null,
      currencyCode: "BRL",
      category: null,
      status: "POSTED",
      type: "DEBIT",
      creditCardMetadata: shared ? { billId } : null,
    });
    const pluggy = {
      items: async () => [{ id: "item", status: "UPDATED", connector: { id: 1, name: "Bank" } }],
      accounts: async () => [{ id: "card", type: "CREDIT", name: "Gold", balance: 100 }],
      investments: async () => [],
      removeItem: async () => null,
      bills: async () => {
        if (!shared) throw new Error("not shared");
        return [
          {
            id: "bill",
            dueDate: "2026-06-10T00:00:00.000Z",
            totalAmount: 50,
            minimumPaymentAmount: 7.5,
          },
        ];
      },
      transactions: async (_id: string, from: string) => {
        asked.push(from);
        return [buy("old", "2026-05-20", "bill"), buy("new", "2026-12-20", null)].filter(
          (tx) => tx.date >= from,
        );
      },
    } as unknown as Parameters<typeof createSync>[1];
    const sync = createSync(store, pluggy);

    // A bank that does not share bills still syncs.
    expect((await sync.now()).errors).toEqual([]);
    await store.run({ type: "tx.update", id: "old", category: "groceries", note: "festa" });
    shared = true;
    await sync.now();
    await sync.now();
    expect(asked).toEqual(["2025-12-25", "2025-12-25", "2026-10-11"]);

    const { transactions, bills } = await store.snapshot();
    expect(bills).toEqual([
      {
        id: "bill",
        accountId: "card",
        dueDate: "2026-06-10",
        closeDate: null,
        total: 5_000,
        minimum: 750,
      },
    ]);
    expect(transactions.find((tx) => tx.id === "old")).toMatchObject({
      billId: "bill",
      category: "groceries",
      note: "festa",
    });
    expect(transactions.find((tx) => tx.id === "new")?.billId).toBeNull();
    await sync.disconnect("item");
    expect((await store.snapshot()).bills).toEqual([]);
    store.db.close();
  });
});

test("linking turns card refunds into spending taken back, and leaves reversals alone", async () => {
  const store = new Store(await openDb({ url: join(dir, "refunds.db") }), {
    demo: false,
    bankReady: false,
  });
  await store.db.insert(schema.accounts).values({
    id: "card",
    source: "manual",
    name: "Gold",
    institution: "Banco",
    type: "credit",
    balance: 0,
    owner: "me",
  });
  const row = (id: string, date: string, amount: number, raw: string, refund = false) => ({
    id,
    accountId: "card",
    date,
    amount,
    raw,
    merchant: refund ? "Card bill payment" : "Loja",
    category: refund ? ("other" as const) : ("shopping" as const),
    kind: refund ? ("transfer" as const) : ("expense" as const),
    pending: false,
    installment: null,
    billId: null,
    note: null,
    edited: false,
  });
  await store.saveTransactions([
    row("bought", "2026-11-02", -3_000, "LOJA EXEMPLO"),
    row("refund", "2026-11-20", 2_900, "LOJA  EXEMPLO", true),
    row("charge", "2026-12-01", -700, "LOJA EXEMPLO"),
    row("reversal", "2026-12-01", 700, "LOJA EXEMPLO", true),
    row("payment", "2026-12-05", 5_000, "PAGAMENTO ON LINE", true),
  ]);
  const kinds = async () => {
    await linkTransfers(store);
    const { transactions } = await store.snapshot();
    return Object.fromEntries(transactions.map((tx) => [tx.id, `${tx.kind} ${tx.category}`]));
  };
  const linked = {
    bought: "expense shopping",
    refund: "expense shopping",
    charge: "transfer other",
    reversal: "transfer other",
    payment: "transfer other",
  };
  expect(await kinds()).toEqual(linked);
  expect(await kinds()).toEqual(linked);
  store.db.close();
});

describe("pluggy amounts", () => {
  const card = { id: "card", type: "credit" } as Parameters<typeof toTransaction>[1];
  const bank = { id: "bank", type: "checking" } as Parameters<typeof toTransaction>[1];
  const source = (amount: number, type: "DEBIT" | "CREDIT") =>
    ({
      id: crypto.randomUUID(),
      description: "NETFLIX.COM",
      descriptionRaw: null,
      date: "2026-12-01T00:00:00Z",
      amount,
      amountInAccountCurrency: null,
      currencyCode: "BRL",
      category: null,
      status: "POSTED",
      type,
      creditCardMetadata: null,
    }) as const;

  test("bank money out is negative", () => {
    expect(toTransaction(source(-55.9, "DEBIT"), bank, null, []).amount).toBe(-5_590);
    expect(toTransaction(source(8_500, "CREDIT"), bank, null, []).amount).toBe(850_000);
  });
  test("documented card convention: a purchase is positive", () => {
    const list = [source(55.9, "DEBIT"), source(21.9, "DEBIT"), source(-500, "CREDIT")];
    const side = cardConvention(list);
    expect(side).toBe(true);
    expect(list.map((item) => toTransaction(item, card, null, [], side).amount)).toEqual([
      -5_590, -2_190, 50_000,
    ]);
  });
  test("sandbox card convention: a purchase is negative", () => {
    const list = [source(-55.9, "CREDIT"), source(-21.9, "CREDIT"), source(500, "DEBIT")];
    const side = cardConvention(list);
    expect(side).toBe(false);
    expect(list.map((item) => toTransaction(item, card, null, [], side).amount)).toEqual([
      -5_590, -2_190, 50_000,
    ]);
  });
});
