/** Thin client for the parts of the Pluggy API this app reads. */

const BASE = "https://api.pluggy.ai";

export interface PluggyItem {
  id: string;
  status: string;
  executionStatus: string | null;
  connector: { id: number; name: string } | null;
  error: { code: string; message: string } | null;
  lastUpdatedAt: string | null;
  updatedAt: string | null;
  consentExpiresAt?: string | null;
}

export interface PluggyAccount {
  id: string;
  type: "BANK" | "CREDIT";
  subtype: string | null;
  number: string | null;
  name: string;
  marketingName: string | null;
  owner: string | null;
  balance: number;
  currencyCode: string;
  creditData: { creditLimit: number | null; balanceDueDate: string | null } | null;
}

export interface PluggyTransaction {
  id: string;
  description: string;
  descriptionRaw: string | null;
  date: string;
  amount: number;
  amountInAccountCurrency: number | null;
  currencyCode: string;
  category: string | null;
  status: "PENDING" | "POSTED" | null;
  type: "DEBIT" | "CREDIT";
  operationType?: string | null;
  creditCardMetadata: {
    installmentNumber?: number;
    totalInstallments?: number;
    /** Only on Open Finance, and only once the bill is due. */
    billId?: string | null;
  } | null;
}

export interface PluggyBill {
  id: string;
  dueDate: string;
  billClosingDate?: string | null;
  totalAmount: number;
  minimumPaymentAmount?: number | null;
}

export interface PluggyInvestment {
  id: string;
  name: string;
  type: string;
  subtype: string | null;
  balance: number | null;
  amount: number | null;
  amountOriginal: number | null;
  rate: number | null;
  rateType: string | null;
  fixedAnnualRate: number | null;
  dueDate: string | null;
  issuer: string | null;
  institution: { name?: string } | null;
  status: string | null;
}

export class PluggyError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "PluggyError";
  }
}

export class Pluggy {
  private key: { value: string; expires: number } | null = null;

  constructor(
    private readonly clientId: string,
    private readonly clientSecret: string,
  ) {}

  private async apiKey(): Promise<string> {
    if (this.key && this.key.expires > Date.now()) return this.key.value;
    const { apiKey } = await this.send<{ apiKey: string }>("/auth", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientId: this.clientId, clientSecret: this.clientSecret }),
    });
    // Keys last two hours. Renew early so a long sync never crosses the limit.
    this.key = { value: apiKey, expires: Date.now() + 90 * 60_000 };
    return apiKey;
  }

  private async send<T>(path: string, init: RequestInit, attempt = 0): Promise<T> {
    const response = await fetch(BASE + path, { ...init, signal: AbortSignal.timeout(30_000) });
    if (response.ok) return (response.status === 204 ? null : await response.json()) as T;
    const retryable = response.status === 429 || response.status >= 500;
    if (retryable && attempt < 2) {
      const wait = Number(response.headers.get("retry-after")) || 2 ** attempt;
      await Bun.sleep(Math.min(wait, 60) * 1000);
      return this.send(path, init, attempt + 1);
    }
    const body = (await response.json().catch(() => null)) as { message?: string } | null;
    throw new PluggyError(body?.message ?? `Pluggy answered ${response.status}`, response.status);
  }

  async request<T>(path: string, method = "GET", body?: unknown): Promise<T> {
    const headers: Record<string, string> = { "X-API-KEY": await this.apiKey() };
    if (body !== undefined) headers["content-type"] = "application/json";
    return this.send<T>(path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  /** Follows `next`, which is a ready-made query string, until it runs out. */
  private async cursor<T>(path: string, query: string): Promise<T[]> {
    const all: T[] = [];
    let next: string | null = `?${query}`;
    while (next) {
      const search: string = next.includes("?") ? next.slice(next.indexOf("?")) : `?${next}`;
      const page: { results: T[]; next: string | null } = await this.request(path + search);
      all.push(...page.results);
      next = page.next;
    }
    return all;
  }

  private async pages<T>(path: string, query: string): Promise<T[]> {
    const all: T[] = [];
    for (let page = 1; ; page += 1) {
      const body = await this.request<{ results: T[]; totalPages?: number }>(
        `${path}?${query}&pageSize=500&page=${page}`,
      );
      all.push(...body.results);
      if (page >= (body.totalPages ?? 1)) return all;
    }
  }

  items = () => this.cursor<PluggyItem>("/v2/items", "");
  item = (id: string) => this.request<PluggyItem>(`/items/${encodeURIComponent(id)}`);
  removeItem = (id: string) => this.request(`/items/${encodeURIComponent(id)}`, "DELETE");
  accounts = (itemId: string) => this.pages<PluggyAccount>("/accounts", `itemId=${itemId}`);
  investments = (itemId: string) =>
    this.pages<PluggyInvestment>("/investments", `itemId=${itemId}`);
  bills = (accountId: string) => this.pages<PluggyBill>("/bills", `accountId=${accountId}`);
  transactions = (accountId: string, from: string) =>
    this.cursor<PluggyTransaction>("/v2/transactions", `accountId=${accountId}&dateFrom=${from}`);

  connectToken = (itemId?: string) =>
    this.request<{ accessToken: string }>("/connect_token", "POST", {
      ...(itemId ? { itemId } : {}),
      options: { clientUserId: "plutus", avoidDuplicates: true },
    });
}
