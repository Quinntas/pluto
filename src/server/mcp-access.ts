import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import type { Store } from "./store.ts";

/**
 * Tokens for the /mcp endpoint, so an assistant can reach a deployed Plutus without the master
 * password. A token is shown once; only its SHA-256 is stored. Each one can be revoked on its own.
 */
export interface McpToken {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number | null;
}

interface StoredToken extends McpToken {
  hash: string;
}

const KEY = "mcpTokens";
const PREFIX = "plutus_";
/** Failed attempts allowed per window before every attempt is refused for a while. */
const MAX_FAILURES = 10;
const WINDOW = 10 * 60_000;

const digest = (token: string) => createHash("sha256").update(token).digest();

export class McpAccess {
  private failures: number[] = [];

  constructor(private readonly store: Store) {}

  private async all(): Promise<StoredToken[]> {
    return (await this.store.getMeta<StoredToken[]>(KEY)) ?? [];
  }

  async list(): Promise<McpToken[]> {
    return (await this.all()).map(({ hash: _hash, ...token }) => token);
  }

  async create(name: string): Promise<{ token: string; item: McpToken }> {
    const token = `${PREFIX}${randomBytes(32).toString("base64url")}`;
    const item: McpToken = { id: randomUUID(), name, createdAt: Date.now(), lastUsedAt: null };
    await this.store.setMeta(KEY, [
      ...(await this.all()),
      { ...item, hash: digest(token).toString("hex") },
    ]);
    return { token, item };
  }

  async revoke(id: string): Promise<boolean> {
    const tokens = await this.all();
    const kept = tokens.filter((token) => token.id !== id);
    await this.store.setMeta(KEY, kept);
    return kept.length !== tokens.length;
  }

  /** Seconds to wait when too many wrong tokens came in lately, otherwise null. */
  blocked(now = Date.now()): number | null {
    this.failures = this.failures.filter((time) => now - time < WINDOW);
    if (this.failures.length < MAX_FAILURES) return null;
    return Math.ceil((this.failures[0]! + WINDOW - now) / 1000);
  }

  /** Checks the bearer token of a request. Wrong tokens count toward the lockout. */
  async verify(request: Request): Promise<boolean> {
    const header = request.headers.get("authorization") ?? "";
    const match = /^Bearer\s+(\S+)$/i.exec(header);
    const given = match?.[1];
    if (!given?.startsWith(PREFIX)) {
      this.failures.push(Date.now());
      return false;
    }
    const hash = digest(given);
    const tokens = await this.all();
    // Compare against every token in constant time, so timing says nothing about which is close.
    let found: StoredToken | null = null;
    for (const token of tokens) {
      const stored = Buffer.from(token.hash, "hex");
      if (stored.length === hash.length && timingSafeEqual(stored, hash)) found = token;
    }
    if (!found) {
      this.failures.push(Date.now());
      return false;
    }
    // Last use is informative only; write at most once an hour.
    const now = Date.now();
    if (!found.lastUsedAt || now - found.lastUsedAt > 3_600_000) {
      await this.store.setMeta(
        KEY,
        tokens.map((token) => (token.id === found.id ? { ...token, lastUsedAt: now } : token)),
      );
    }
    return true;
  }
}
