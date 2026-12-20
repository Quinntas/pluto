import { diffDays } from "./dates.ts";
import type { CategoryId, Rule, Transaction, TxKind } from "./types.ts";

export const fold = (text: string) =>
  text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** A bill's match text can list several alternatives separated by `|`, like `acme|ted`. */
export const matchesText = (text: string, match: string) =>
  match.split("|").some((part) => {
    const word = part.trim();
    return word.length > 1 && text.includes(word);
  });

/** Known merchants, checked in order. The first hit wins, so specific names come first. */
const MERCHANTS: [RegExp, string | null, CategoryId][] = [
  [/\bdeel\b|lets ?deel/, "Deel", "salary"],
  [/salario|folha de pagamento|proventos/, null, "salary"],
  [/ifood|\bifd\b/, "iFood", "dining"],
  [/rappi/, "Rappi", "dining"],
  [/99 ?food/, "99Food", "dining"],
  [/uber ?eats/, "Uber Eats", "dining"],
  [/\buber\b/, "Uber", "transport"],
  [/\b99 ?(app|pop|taxi|tecnologia|\*)|\b99\b/, "99", "transport"],
  [/claude|anthropic/, "Claude", "subscriptions"],
  [/openai|chatgpt/, "ChatGPT", "subscriptions"],
  [/netflix/, "Netflix", "subscriptions"],
  [/spotify/, "Spotify", "subscriptions"],
  [/crunchyroll/, "Crunchyroll", "subscriptions"],
  [/you ?tube/, "YouTube Premium", "subscriptions"],
  [/google (ai|one)/, "Google AI Pro", "subscriptions"],
  [/disney|hbo|\bmax\.com|globoplay|prime ?video|amazon ?prime|paramount/, null, "subscriptions"],
  [/apple\.com|itunes|icloud/, "Apple", "subscriptions"],
  [/exitlag/, "ExitLag", "subscriptions"],
  [/google cloud|\bgcp\b/, "Google Cloud", "work"],
  [/digital ?ocean/, "DigitalOcean", "work"],
  [/hostinger/, "Hostinger", "work"],
  [/locaweb/, "Locaweb", "work"],
  [
    /\baws\b|amazon web|github|vercel|cloudflare|cursor|figma|notion|registro\.?br|namecheap|godaddy/,
    null,
    "work",
  ],
  [/google play|google \*/, "Google Play", "subscriptions"],
  [/steam|playstation|\bpsn\b|xbox|nintendo|epic games|riot/, null, "entertainment"],
  [/cinema|cinemark|kinoplex|ingresso|sympla|eventim/, null, "entertainment"],
  [/mercado ?livre|mercadolivre|meli/, "Mercado Livre", "shopping"],
  [/amazon|amzn/, "Amazon", "shopping"],
  [/shopee/, "Shopee", "shopping"],
  [/aliexpress/, "AliExpress", "shopping"],
  [
    /shein|magalu|magazine luiza|kabum|renner|riachuelo|c&a|zara|havan|casas bahia|pichau|terabyte/,
    null,
    "shopping",
  ],
  [
    /supermerc|mercado|atacad|assai|carrefour|pao de acucar|hortifruti|sacolao|mercearia|quitanda|acougue/,
    null,
    "groceries",
  ],
  [
    /padaria|restaurante|lanch|burger|pizza|mcdonald|bk brasil|subway|cafe|sushi|churrasc|bar e |sorvet|acai|starbucks|outback/,
    null,
    "dining",
  ],
  [
    /posto|shell|ipiranga|petrobras|estaciona|sem parar|conectcar|veloe|metro|cptm|sptrans|onibus|pedagio/,
    null,
    "transport",
  ],
  [
    /farmac|drogaria|droga ?raia|drogasil|pacheco|pague menos|hospital|clinica|laborat|odonto|dentista|unimed|psicolog|medic/,
    null,
    "health",
  ],
  [/academia|smart ?fit|bluefit|gympass|wellhub|totalpass/, null, "health"],
  [/salao|barbear|manicure|unha|estetica|boticario|natura|sephora/, null, "personal"],
  [/aluguel|imobiliaria|condominio|quinto ?andar/, null, "housing"],
  [
    /enel|cpfl|cemig|energisa|light s|sabesp|copasa|saneamento|agua e esgoto|comgas|\bvivo\b|\bclaro\b|\btim\b|\boi\b|internet|telecom/,
    null,
    "utilities",
  ],
  [
    /faculdade|universidade|escola|curso|udemy|alura|coursera|ceumap|unicesumar|\bmeta educa/,
    null,
    "education",
  ],
  [
    /latam|\bgol\b|azul linhas|airbnb|booking|decolar|hotel|pousada|123 ?milhas|buser|clickbus/,
    null,
    "travel",
  ],
  [
    /\biof\b|tarifa|anuidade|juros|multa|imposto|darf|\bdas\b|simples nacional|receita federal|ipva|iptu|encargo/,
    null,
    "fees",
  ],
  [/cabeleire|presente|floricultura|doacao/, null, "family"],
];

/** Pluggy category names, when the plan returns them. Used only after our own list misses. */
const PLUGGY: [RegExp, CategoryId][] = [
  [/salary|wage|remunera/, "salary"],
  [/rent|housing|mortgage/, "housing"],
  [/electric|water|utilities|telecom|internet|mobile/, "utilities"],
  [/grocer|supermarket/, "groceries"],
  [/food delivery|eating|restaurant|food and drink/, "dining"],
  [/taxi|ride|transport|fuel|gas station|parking|toll|automotive/, "transport"],
  [/health|pharmac|hospital|dentist|gym|wellness/, "health"],
  [/video streaming|music streaming|digital services|subscription/, "subscriptions"],
  [/education|school|university|course/, "education"],
  [/travel|airport|accommodation|airlines/, "travel"],
  [/leisure|gaming|cinema|ticket|entertainment/, "entertainment"],
  [/shopping|clothing|electronics|pet/, "shopping"],
  [/donation|gift/, "family"],
  [/tax|fee|interest|insurance|iof/, "fees"],
];

const NOISE =
  /^(compra (no |com )?(cartao|debito|credito)( virtual)?|compra online|pagamento efetuado|pagamento de (boleto|titulo)|pix (enviado|recebido|qr code|qrs?|transf)( para| de)?|transferencia (enviada|recebida)( pelo pix| via pix)?( para| de)?|ted (enviada|recebida)|debito automatico|cp ?:? ?\d+|credito)\s*[-:–]*\s*/i;
const PREFIX =
  /^(mp|pag|pg|ec|dm|ebn|dl|htm|hna|asa|iugu|stone|ton|sumup|paypal|picpay|pagseguro)\s?\*\s?/i;

/** Turns a bank description into a name a person would recognise. */
export function merchantName(raw: string): string {
  const folded = fold(raw);
  for (const [pattern, name] of MERCHANTS) if (name && pattern.test(folded)) return name;
  let text = raw.replace(/\s+/g, " ").trim();
  for (let pass = 0; pass < 3; pass += 1) {
    const next = text
      .replace(NOISE, "")
      .replace(PREFIX, "")
      .replace(/^["'\s:–-]+/, "");
    if (next === text || next.length < 3) break;
    text = next;
  }
  text = text
    .replace(/["']/g, "")
    .replace(/\b(parcela|parc\.?)?\s*\d{1,2}\s?(\/|de)\s?\d{1,2}\b/gi, "")
    .replace(/\b\d{6,}\b/g, "")
    .replace(/\s+(BRA?|BR|SAO PAULO|RIO DE JANEIRO|LTDA\.?|S\.?A\.?|ME|EIRELI)\s*$/i, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s:*–-]+|[\s:*–-]+$/g, "")
    .trim();
  if (!text) return raw.trim() || "Desconhecido";
  if (text !== text.toUpperCase()) return text;
  return text
    .toLowerCase()
    .replace(
      /(^|[\s.*/-])(\p{L})/gu,
      (_, before: string, letter: string) => before + letter.toUpperCase(),
    )
    .replace(/\b(De|Da|Do|Das|Dos|E)\b/g, (word) => word.toLowerCase());
}

const CARD_PAYMENT =
  /pagamento (de |da )?fatura|pagto fatura|pgto fatura|fatura (do )?cartao|pagamento recebido|pagamento on ?line|pagamento efetuado com sucesso/;
const INVESTMENT =
  /aplicac|resgate|\bcdb\b|\blci\b|\blca\b|\brdb\b|tesouro|investiment|porquinho|poupanca|\bb3\b|corretora|cofrinho/;
const OWN_TRANSFER = /mesma titularidade|entre contas|conta propria/;

export interface RawTx {
  raw: string;
  amount: number;
  accountType: "checking" | "savings" | "credit" | "cash";
  operation?: string | null;
  bankCategory?: string | null;
  ownName?: string | null;
}

export interface Classified {
  merchant: string;
  category: CategoryId;
  kind: TxKind;
}

export function classify(tx: RawTx, rules: Rule[] = []): Classified {
  const text = fold(tx.raw);
  const merchant = merchantName(tx.raw);
  const name = fold(merchant);
  const out = tx.amount < 0;
  const bank = fold(tx.bankCategory ?? "");

  const rule = rules.find(
    (item) => item.match && (text.includes(item.match) || name.includes(item.match)),
  );
  if (rule) {
    return { merchant, category: rule.category, kind: rule.kind ?? (out ? "expense" : "income") };
  }

  const operation = fold(tx.operation ?? "");
  const isCardPayment =
    CARD_PAYMENT.test(text) ||
    operation === "pagamento_fatura" ||
    /credit card payment/.test(bank) ||
    (tx.accountType === "credit" && !out && operation === "pagamento");
  if (isCardPayment) return { merchant: "Card bill payment", category: "other", kind: "transfer" };
  if (tx.accountType !== "credit" && (INVESTMENT.test(text) || /investment/.test(bank))) {
    return { merchant, category: "other", kind: "investment" };
  }
  const self = tx.ownName ? fold(tx.ownName) : null;
  if (
    OWN_TRANSFER.test(text) ||
    /same person/.test(bank) ||
    (self && self.length > 8 && text.includes(self))
  ) {
    return { merchant, category: "other", kind: "transfer" };
  }

  const known =
    MERCHANTS.find(([pattern]) => pattern.test(text))?.[2] ??
    PLUGGY.find(([pattern]) => bank && pattern.test(bank))?.[1];
  if (!out) {
    // A credit on a card is a refund, so it lowers the category it came from.
    if (tx.accountType === "credit") {
      const refund = known && known !== "salary" ? known : "other";
      return { merchant, category: refund, kind: "expense" };
    }
    return { merchant, category: known === "salary" ? "salary" : "income", kind: "income" };
  }
  return { merchant, category: known && known !== "salary" ? known : "other", kind: "expense" };
}

/**
 * Finds money moved between your own accounts: same amount, opposite direction, different account,
 * within three days. Both sides become transfers so nothing is counted twice.
 */
export function pairTransfers<
  T extends Pick<Transaction, "id" | "accountId" | "date" | "amount" | "raw" | "kind" | "edited">,
>(txs: T[]): Set<string> {
  const paired = new Set<string>();
  const incoming = new Map<number, T[]>();
  const eligible = txs.filter((tx) => !tx.edited && tx.kind !== "investment");
  for (const tx of eligible) {
    if (tx.amount <= 0) continue;
    const list = incoming.get(tx.amount);
    if (list) list.push(tx);
    else incoming.set(tx.amount, [tx]);
  }
  for (const tx of eligible) {
    if (tx.amount >= 0) continue;
    const match = incoming
      .get(-tx.amount)
      ?.filter(
        (other) =>
          !paired.has(other.id) &&
          other.accountId !== tx.accountId &&
          Math.abs(diffDays(tx.date, other.date)) <= 3,
      )
      .sort((a, b) => Math.abs(diffDays(tx.date, a.date)) - Math.abs(diffDays(tx.date, b.date)))[0];
    if (!match) continue;
    const text = `${fold(tx.raw)} ${fold(match.raw)}`;
    if (!/pix|ted|doc|transf|pagamento|fatura|devolu|ressarc|saldo credor/.test(text)) continue;
    paired.add(tx.id);
    paired.add(match.id);
  }
  // A charge and its reversal on the same account cancel out: same amount, a day apart, and
  // either the same description or one that says it is a refund.
  for (const tx of eligible) {
    if (tx.amount >= 0 || paired.has(tx.id)) continue;
    const back = incoming
      .get(-tx.amount)
      ?.find(
        (other) =>
          !paired.has(other.id) &&
          other.accountId === tx.accountId &&
          Math.abs(diffDays(tx.date, other.date)) <= 1 &&
          (fold(other.raw) === fold(tx.raw) || /estorno|devolu|cancelad/.test(fold(other.raw))),
      );
    if (!back) continue;
    paired.add(tx.id);
    paired.add(back.id);
  }
  return paired;
}
