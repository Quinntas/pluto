import type { Market, YearRate } from "../core/types.ts";
import type { Store } from "./store.ts";

/** Used only until the first successful download, and flagged as such in the app. */
export const FALLBACK_MARKET: Market = {
  asOf: null,
  live: false,
  cdi: 13.65,
  selic: 13.75,
  ipca12m: 4.82,
  usd: 5.6,
  focus: { selic: [], ipca: [], usd: [] },
};

const SGS = "https://api.bcb.gov.br/dados/serie/bcdata.sgs";
const FOCUS =
  "https://olinda.bcb.gov.br/olinda/servico/Expectativas/versao/v1/odata/ExpectativasMercadoAnuais";

async function getJson<T>(url: string): Promise<T> {
  const response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  if (!response.ok) throw new Error(`${new URL(url).pathname} answered ${response.status}`);
  return (await response.json()) as T;
}

async function series(code: number): Promise<number> {
  const rows = await getJson<{ valor: string }[]>(`${SGS}.${code}/dados/ultimos/1?formato=json`);
  const value = Number(rows.at(-1)?.valor);
  if (!Number.isFinite(value)) throw new Error(`Series ${code} is empty`);
  return value;
}

interface FocusRow {
  Indicador: string;
  Data: string;
  DataReferencia: string;
  Mediana: number;
  DesvioPadrao: number;
}

async function focus() {
  const query = new URLSearchParams({
    $top: "80",
    $orderby: "Data desc",
    $filter:
      "(Indicador eq 'Selic' or Indicador eq 'IPCA' or Indicador eq 'Câmbio') and baseCalculo eq 0",
    $format: "json",
    $select: "Indicador,Data,DataReferencia,Mediana,DesvioPadrao",
  });
  const address = `${FOCUS}?${query.toString().replaceAll("+", "%20").replaceAll("%24", "$")}`;
  const { value } = await getJson<{ value: FocusRow[] }>(address);
  const pick = (name: string): YearRate[] => {
    const latest = value.find((row) => row.Indicador === name)?.Data;
    return value
      .filter((row) => row.Indicador === name && row.Data === latest)
      .map((row) => ({
        year: Number(row.DataReferencia),
        median: row.Mediana,
        sd: row.DesvioPadrao,
      }))
      .sort((a, b) => a.year - b.year);
  };
  return {
    date: value[0]?.Data ?? null,
    selic: pick("Selic"),
    ipca: pick("IPCA"),
    usd: pick("Câmbio"),
  };
}

/** Public Banco Central data: Selic, CDI, IPCA, the dollar and the Focus survey. */
export async function fetchMarket(previous: Market): Promise<Market> {
  const [selic, cdi, ipca, usd, survey] = await Promise.allSettled([
    series(432),
    series(4389),
    series(13522),
    series(10813),
    focus(),
  ]);
  const or = (result: PromiseSettledResult<number>, fallback: number) =>
    result.status === "fulfilled" ? result.value : fallback;
  const ok = survey.status === "fulfilled" ? survey.value : null;
  const live = selic.status === "fulfilled" && cdi.status === "fulfilled" && ok !== null;
  return {
    asOf: ok?.date ?? previous.asOf,
    live: live || previous.live,
    selic: or(selic, previous.selic),
    cdi: or(cdi, previous.cdi),
    ipca12m: or(ipca, previous.ipca12m),
    usd: or(usd, ok?.usd[0]?.median ?? previous.usd),
    focus: ok ? { selic: ok.selic, ipca: ok.ipca, usd: ok.usd } : previous.focus,
  };
}

const MAX_AGE = 12 * 3_600_000;

export async function refreshMarket(store: Store, force = false) {
  const fetchedAt = (await store.getMeta<number>("marketFetchedAt")) ?? 0;
  if (!force && Date.now() - fetchedAt < MAX_AGE) return;
  const previous = (await store.getMeta<Market>("market")) ?? FALLBACK_MARKET;
  const market = await fetchMarket(previous);
  await store.setMeta("market", market);
  if (market.live) await store.setMeta("marketFetchedAt", Date.now());
  store.changed();
}
