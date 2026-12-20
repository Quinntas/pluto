import {
  ArrowLeftRight,
  Briefcase,
  Car,
  CircleHelp,
  Clapperboard,
  Cloud,
  Coins,
  Gift,
  GraduationCap,
  HeartPulse,
  House,
  Plane,
  Receipt,
  Repeat,
  ShoppingBag,
  ShoppingBasket,
  Sparkles,
  TrendingUp,
  UtensilsCrossed,
  Zap,
  type LucideIcon,
} from "lucide-react";
import { CATEGORIES, category } from "@core/categories.ts";
import { pct } from "@core/money.ts";
import type { CategoryId, Snapshot, TxKind } from "@core/types.ts";
import { cx } from "./kit.tsx";

const ICONS: Record<CategoryId, LucideIcon> = {
  housing: House,
  utilities: Zap,
  groceries: ShoppingBasket,
  dining: UtensilsCrossed,
  transport: Car,
  health: HeartPulse,
  personal: Sparkles,
  shopping: ShoppingBag,
  subscriptions: Repeat,
  work: Cloud,
  education: GraduationCap,
  entertainment: Clapperboard,
  travel: Plane,
  family: Gift,
  fees: Receipt,
  other: CircleHelp,
  salary: Briefcase,
  income: Coins,
};

export const categoryIcon = (id: CategoryId) => ICONS[id] ?? CircleHelp;

/** A category glyph on a quiet tile. Transfers and investments get their own, since they are not spending. */
export function CategoryIcon({
  id,
  kind = "expense",
  size = "md",
}: {
  id: CategoryId;
  kind?: TxKind;
  size?: "sm" | "md";
}) {
  const Icon =
    kind === "transfer" ? ArrowLeftRight : kind === "investment" ? TrendingUp : ICONS[id];
  return (
    <span
      className={cx(
        "grid shrink-0 place-items-center rounded-lg bg-sunken text-soft",
        size === "md" ? "size-9 [&_svg]:size-4" : "size-7 [&_svg]:size-3.5",
        kind === "income" && "bg-jade-wash text-jade-ink",
        id === "other" && kind === "expense" && "text-warn",
      )}
      aria-hidden="true"
    >
      <Icon />
    </span>
  );
}

export const spendCategories = CATEGORIES.filter((item) => !item.income);

export const categoryOptions = (income = false) =>
  CATEGORIES.filter((item) => Boolean(item.income) === income || item.id === "other").map(
    (item) => ({
      value: item.id,
      label: item.name,
    }),
  );

export const KIND_LABEL: Record<TxKind, string> = {
  expense: "Gasto",
  income: "Receita",
  transfer: "Transferência",
  investment: "Investimento",
};

export const personName = (snapshot: Snapshot, id: string) =>
  snapshot.settings.people.find((person) => person.id === id)?.name ?? id;

export const categoryName = (id: CategoryId) => category(id).name;

/** "12% acima do normal", worded so the direction never depends on colour alone. */
export function Delta({
  value,
  usual,
  invert = false,
  prefix = "",
}: {
  value: number;
  usual: number;
  invert?: boolean;
  prefix?: string;
}) {
  if (usual <= 0) return null;
  const change = Math.round(((value - usual) / usual) * 100);
  if (Math.abs(change) < 3)
    return (
      <span className="text-faint">{prefix ? `${prefix}perto do normal` : "Perto do normal"}</span>
    );
  const worse = invert ? change < 0 : change > 0;
  return (
    <span className={worse ? "text-warn" : "text-jade-ink"}>
      {prefix}
      {pct(Math.abs(change))} {change > 0 ? "acima" : "abaixo"} do normal
    </span>
  );
}

export function Kbd({ children, className }: { children: string; className?: string }) {
  return (
    <kbd
      className={cx(
        "inline-grid h-5 min-w-5 place-items-center rounded border border-line-strong/70 px-1 font-mono text-[10px] text-faint",
        className,
      )}
    >
      {children}
    </kbd>
  );
}

/** Reads a dropped or picked file as text, trying UTF-8 first and Latin-1 for old bank exports. */
export async function readText(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const utf8 = new TextDecoder("utf-8").decode(buffer);
  return utf8.includes("\uFFFD") ? new TextDecoder("windows-1252").decode(buffer) : utf8;
}
