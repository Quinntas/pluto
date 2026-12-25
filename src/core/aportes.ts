import { fold } from "./classify.ts";
import { addMonths, monthOf } from "./dates.ts";
import { ASSET_IDS, type AssetId, type InvestPlan } from "./invest.ts";
import type { Settings, Transaction } from "./types.ts";
import type { View } from "./view.ts";

/**
 * The monthly investing routine: on salary day, the plan's monthly amount split by asset class,
 * checked off as the investments show up in your accounts or as you tick them by hand.
 */

export interface AporteItem {
  id: AssetId;
  name: string;
  how: string;
  /** Planned for this month. */
  amount: number;
  /** Seen in this month's transactions for this class. */
  applied: number;
  ticked: boolean;
  done: boolean;
}

export interface Aportes {
  month: string;
  /** Planned for the month in total. */
  amount: number;
  chosen: boolean;
  items: AporteItem[];
  /** Everything invested this month, whether or not its class could be told. */
  applied: number;
  /** Invested this month without a recognizable class, like a transfer to the broker. */
  unknown: number;
  /** How much of the plan is covered: classes done in full, partial ones as far as they got. */
  progress: number;
  /** Day the salary arrived this month, if it did. */
  salaryDay: string | null;
  done: boolean;
  /** Last month, when it was followed and fell short of half the plan. */
  missed: { month: string; planned: number; applied: number } | null;
}

/** Which class a bank description points to, when it says. Checked in order. */
const CLUES: [AssetId, RegExp][] = [
  ["global", /ivvb|wrld|nasd|spxi|acwi|\bbdr|exterior|s&p|sp500/],
  ["fii", /\bfii|imobiliari|xfix|ifix/],
  ["ipca", /ipca|ntn-?b|prefixad|tesouro pre|renda\+|educa\+/],
  ["br", /bova|\bacoes|\bacao|ibov|\bsmal/],
  [
    "pos",
    /\bcdb|\blci|\blca|\brdb|selic|porquinho|poupanca|cofrinho|caixinha|liquidez|compromissada/,
  ],
];

export const assetFromText = (text: string): AssetId | null =>
  CLUES.find(([, pattern]) => pattern.test(fold(text)))?.[0] ?? null;

/** Money put into investments in a month, by class, and the part with no class to go by. */
function appliedIn(txs: Transaction[], month: string) {
  const byClass = new Map<AssetId, number>();
  let unknown = 0;
  for (const tx of txs) {
    if (tx.kind !== "investment" || tx.amount >= 0 || monthOf(tx.date) !== month) continue;
    const id = assetFromText(`${tx.raw} ${tx.merchant}`);
    if (id) byClass.set(id, (byClass.get(id) ?? 0) + -tx.amount);
    else unknown += -tx.amount;
  }
  return { byClass, unknown };
}

const total = (map: Map<AssetId, number>) =>
  [...map.values()].reduce((sum, value) => sum + value, 0);

/** A class counts as done once nearly all of its part went in, or when you tick it. */
const ENOUGH = 0.95;

export function aportesFor(
  view: View,
  plan: InvestPlan,
  settings: Pick<Settings, "aportes" | "salaryPause">,
): Aportes {
  const { month } = view;
  const ticks = new Set(settings.aportes?.done?.[month] ?? []);
  const { byClass, unknown } = appliedIn(view.txs, month);
  const items = plan.monthlySplit.map((split): AporteItem => {
    const asset = plan.cm.assets[ASSET_IDS.indexOf(split.id)]!;
    const applied = byClass.get(split.id) ?? 0;
    const ticked = ticks.has(split.id);
    return {
      id: split.id,
      name: asset.name,
      how: asset.how,
      amount: split.amount,
      applied,
      ticked,
      done: ticked || applied >= split.amount * ENOUGH,
    };
  });
  const applied = total(byClass) + unknown;
  const covered = items.reduce(
    (sum, item) => sum + (item.done ? item.amount : Math.min(item.applied, item.amount)),
    0,
  );
  const salary = view.txs
    .filter(
      (tx) => view.salaryTxs.has(tx.id) && monthOf(tx.date) === month && tx.date <= view.today,
    )
    .map((tx) => tx.date)
    .sort()[0];

  // A month counts as skipped when less than half of the plan went in and not everything was
  // ticked. Months before you started following are left alone.
  const since = settings.aportes?.since ?? null;
  const previous = addMonths(month, -1);
  // Nothing was due in a month without salary.
  const pause = settings.salaryPause;
  const paused = !!pause && previous >= pause.from && previous <= pause.until;
  let missed: Aportes["missed"] = null;
  if (since && previous >= since && plan.monthly > 0 && !paused) {
    const before = appliedIn(view.txs, previous);
    const done = new Set(settings.aportes?.done?.[previous] ?? []);
    const all = plan.monthlySplit.every((split) => done.has(split.id));
    const put = total(before.byClass) + before.unknown;
    if (!all && put < plan.monthly / 2)
      missed = { month: previous, planned: plan.monthly, applied: put };
  }

  return {
    month,
    amount: plan.monthly,
    chosen: plan.monthlyChosen,
    items,
    applied,
    unknown,
    progress: Math.min(plan.monthly, Math.max(applied, covered + unknown)),
    salaryDay: salary ?? null,
    done:
      items.length > 0 && (items.every((item) => item.done) || applied >= plan.monthly * ENOUGH),
    missed,
  };
}
