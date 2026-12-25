import { aportesFor } from "./aportes.ts";
import { category } from "./categories.ts";
import { diffDays, formatDay, MONTHS, monthOf, relativeDayInline } from "./dates.ts";
import { brl, brl0 } from "./money.ts";
import { investPlan } from "./invest.ts";
import { yearlyCost } from "./recurring.ts";
import type { CategoryId, Snapshot } from "./types.ts";
import { categoryAverage, idleCash, yearlyYield, type View } from "./view.ts";

export type InsightRoute =
  | "/settings"
  | "/cash-flow"
  | "/subscriptions"
  | "/spending"
  | "/investments"
  | "/transactions";

export interface Insight {
  id: string;
  tone: "act" | "warn" | "good" | "info";
  title: string;
  body: string;
  to: InsightRoute;
  action: string;
  weight: number;
}

export const connectionBroken = (connection: { status: string; error: string | null }) =>
  connection.error !== null || /ERROR|OUTDATED|WAITING/.test(connection.status);

/** Things worth knowing today, most useful first. Nothing is shown just to fill space. */
export function insights(snapshot: Snapshot, view: View): Insight[] {
  const list: Insight[] = [];
  const { today } = snapshot;

  for (const connection of snapshot.connections.filter(connectionBroken)) {
    list.push({
      id: `conn:${connection.id}`,
      tone: "warn",
      title: `${connection.name} parou de atualizar`,
      body: "Reconecte para as novas transações continuarem chegando.",
      to: "/settings",
      action: "Reconectar",
      weight: 100,
    });
  }

  for (const { item, next, lastCharge, change } of view.recurring) {
    if (item.kind === "income") {
      const { pause } = view.plan;
      if (pause && pause.owner === item.owner && pause.from <= view.month) continue;
      if (next && lastCharge && diffDays(next, today) > 2) {
        list.push({
          id: `late:${item.id}`,
          tone: "warn",
          title: `${item.name} ainda não chegou`,
          body: `Era esperado por volta de ${formatDay(next)}. O último foi de ${brl0(lastCharge.amount)}.`,
          to: "/cash-flow",
          action: "Ver receitas",
          weight: 95,
        });
      }
      continue;
    }
    if (change && change.to > change.from && diffDays(change.date, today) <= 45) {
      const extra = (change.to - change.from) * (item.cadence === "yearly" ? 1 : 12);
      list.push({
        id: `price:${item.id}:${change.date}`,
        tone: "warn",
        title: `${item.name} subiu para ${brl(change.to)}`,
        body: `Era ${brl(change.from)}. São ${brl0(extra)} a mais por ano.`,
        to: "/subscriptions",
        action: "Revisar",
        weight: 80,
      });
    }
    if (item.status !== "active") continue;
    if (item.endDate && item.endDate >= today && diffDays(today, item.endDate) <= 45) {
      list.push({
        id: `end:${item.id}`,
        tone: "good",
        title: `${item.name} termina ${relativeDayInline(today, item.endDate).replace(/^(\d)/, "em $1")}`,
        body: `Já cancelado. Libera ${brl0(yearlyCost(item))} por ano.`,
        to: "/subscriptions",
        action: "Ver todas",
        weight: 30,
      });
    }
    if (item.cadence === "yearly" && next && next >= today && diffDays(today, next) <= 45) {
      list.push({
        id: `annual:${item.id}:${next}`,
        tone: "info",
        title: `${item.name} renova em ${formatDay(next)}`,
        body: `${brl(item.amount)} pelo ano. Decida antes da cobrança.`,
        to: "/subscriptions",
        action: "Revisar",
        weight: 60,
      });
    }
  }

  if (view.candidates.length) {
    const total = view.candidates.reduce((sum, item) => sum + yearlyCost(item), 0);
    const names = view.candidates.slice(0, 3).map((item) => item.name);
    const one = view.candidates.length === 1;
    list.push({
      id: "found",
      tone: "act",
      title: `${view.candidates.length} ${one ? "cobrança parece" : "cobranças parecem"} assinatura`,
      body: `${names.join(", ")}. ${one ? "São" : "Juntas, somam"} ${brl0(total)} por ano.`,
      to: "/subscriptions",
      action: "Confirmar",
      weight: 75,
    });
  }

  const current = view.monthMap.get(view.month);
  if (current && view.pace.usual) {
    let worst: { id: CategoryId; over: number; spent: number; usual: number } | null = null;
    for (const [id, spent] of current.byCategory) {
      const usual = categoryAverage(view, id);
      const over = spent - usual;
      if (usual > 10_000 && spent > usual * 1.15 && (!worst || over > worst.over)) {
        worst = { id, over, spent, usual };
      }
    }
    if (worst) {
      list.push({
        id: `hot:${worst.id}:${view.month}`,
        tone: "warn",
        title: `${category(worst.id).name} está acima de um mês normal`,
        body: `${brl0(worst.spent)} até agora. Um mês inteiro costuma ser ${brl0(worst.usual)}.`,
        to: "/spending",
        action: "Ver onde",
        weight: 70,
      });
    }
  }

  for (const { item, days, done } of view.planned) {
    if (done || days > 45) continue;
    const amount = brl0(item.amount);
    list.push({
      id: `planned:${item.id}`,
      tone: days < 0 ? "warn" : days === 0 ? "act" : "info",
      title:
        days < 0
          ? `A aplicação de ${amount} ainda não apareceu`
          : days === 0
            ? `Hoje é dia de aplicar ${amount}`
            : `Aplicar ${amount} em ${formatDay(item.date)}`,
      body:
        days < 0
          ? `${item.name}. Era para ${formatDay(item.date)}. Se já fez, marque como feita.`
          : days === 0
            ? `${item.name}.`
            : `${item.name}. ${days === 1 ? "Falta 1 dia" : `Faltam ${days} dias`}.`,
      to: "/investments",
      action: "Ver aplicação",
      weight: days <= 0 ? 97 : 72,
    });
  }

  const idle = idleCash(view);
  if (idle > 300_000) {
    list.push({
      id: "idle",
      tone: "act",
      title: `${brl0(idle)} parados na conta`,
      body: `Num CDB de liquidez diária renderiam cerca de ${brl0(yearlyYield(snapshot, idle))} por ano, já descontado o IR.`,
      to: "/investments",
      action: "Ver investimentos",
      weight: 65,
    });
  }

  const big = view.txs.find(
    (tx) =>
      tx.kind === "expense" &&
      tx.category === "other" &&
      monthOf(tx.date) === view.month &&
      tx.date <= today &&
      -tx.amount > 20_000,
  );
  if (big) {
    list.push({
      id: `big:${big.id}`,
      tone: "act",
      title: `O que foram ${brl0(-big.amount)} em ${big.merchant}?`,
      body: "Ainda não tem categoria. Defina uma e as parecidas seguem junto.",
      to: "/transactions",
      action: "Categorizar",
      weight: 50,
    });
  }

  const last = view.months.at(-2);
  if (last && last.income > 0 && view.months.length > 2) {
    const kept = last.income - last.spent;
    if (kept > 0) {
      list.push({
        id: `kept:${last.month}`,
        tone: "good",
        title: `Você guardou ${Math.round((kept / last.income) * 100)}% da renda de ${MONTHS[Number(last.month.slice(5)) - 1]}`,
        body: `Sobraram ${brl0(kept)} depois de tudo.`,
        to: "/cash-flow",
        action: "Ver fluxo",
        weight: 25,
      });
    }
  }
  // Only once you follow the monthly routine, so nobody is told off for months before it.
  if (snapshot.settings.aportes?.since) {
    const { missed } = aportesFor(view, investPlan(view, snapshot), snapshot.settings);
    if (missed) {
      list.push({
        id: `aporte:${missed.month}`,
        tone: "warn",
        title: `O aporte de ${MONTHS[Number(missed.month.slice(5)) - 1]} ficou para trás`,
        body: `Entraram ${brl0(missed.applied)} de ${brl0(missed.planned)}. Dá para compensar este mês.`,
        to: "/investments",
        action: "Ver aportes",
        weight: 78,
      });
    }
  }
  return list.sort((a, b) => b.weight - a.weight);
}
