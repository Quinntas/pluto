/**
 * Applies a command to a snapshot without any validation library, so the browser bundle stays small.
 * The server validates with the schema in commands.ts and runs the same change against the database.
 */
import { classify, fold } from "./classify.ts";
import type { Command } from "./commands.ts";
import type { Account, Rule, Snapshot, Transaction } from "./types.ts";

const save = <T extends { id: string }>(list: T[], value: T) =>
  list.some((item) => item.id === value.id)
    ? list.map((item) => (item.id === value.id ? value : item))
    : [...list, value];

const drop = <T extends { id: string }>(list: T[], target: string) =>
  list.filter((item) => item.id !== target);

/** Runs one rule over existing transactions. Anything you edited by hand is left alone. */
export function applyRule(rule: Rule, transactions: Transaction[], accounts: Account[]) {
  const types = new Map(accounts.map((account) => [account.id, account.type]));
  return transactions.map((tx) => {
    const hit = fold(tx.raw).includes(rule.match) || fold(tx.merchant).includes(rule.match);
    if (tx.edited || !hit) return tx;
    const accountType = types.get(tx.accountId) ?? "checking";
    const next = classify({ raw: tx.raw, amount: tx.amount, accountType }, [rule]);
    return { ...tx, category: next.category, kind: next.kind };
  });
}

/** Applies a change in the browser right away. The server's answer then replaces it. */
export function applyCommand(snapshot: Snapshot, command: Command): Snapshot {
  switch (command.type) {
    case "tx.update": {
      const { category, note } = command;
      const changed = category !== undefined || command.kind !== undefined;
      const transactions = snapshot.transactions.map((tx) =>
        tx.id === command.id
          ? {
              ...tx,
              category: category ?? tx.category,
              kind: command.kind ?? tx.kind,
              note: note === undefined ? tx.note : note,
              edited: tx.edited || changed,
            }
          : tx,
      );
      return { ...snapshot, transactions };
    }
    case "rule.add": {
      const { type: _, ...fields } = command;
      // The server folds the text too. Doing it here keeps the preview identical.
      const rule = { ...fields, match: fold(fields.match) };
      const transactions = applyRule(rule, snapshot.transactions, snapshot.accounts);
      return { ...snapshot, rules: [rule, ...drop(snapshot.rules, rule.id)], transactions };
    }
    case "rule.remove":
      return { ...snapshot, rules: drop(snapshot.rules, command.id) };
    case "recurring.save":
      return { ...snapshot, recurring: save(snapshot.recurring, command.value) };
    case "recurring.remove":
      return { ...snapshot, recurring: drop(snapshot.recurring, command.id) };
    case "goal.save":
      return { ...snapshot, goals: save(snapshot.goals, command.value) };
    case "goal.remove":
      return { ...snapshot, goals: drop(snapshot.goals, command.id) };
    case "event.save":
      return { ...snapshot, events: save(snapshot.events, command.value) };
    case "event.remove":
      return { ...snapshot, events: drop(snapshot.events, command.id) };
    case "settings.save":
      return {
        ...snapshot,
        settings: { ...snapshot.settings, ...command.value } as Snapshot["settings"],
      };
    case "account.update": {
      const { type: _, id: target, ...changes } = command;
      const accounts = snapshot.accounts.map((account) =>
        account.id === target ? { ...account, ...changes } : account,
      );
      return { ...snapshot, accounts };
    }
    case "account.add": {
      const account: Account = {
        id: command.id,
        connectionId: null,
        source: "manual",
        name: command.name,
        institution: "Manual",
        type: command.accountType,
        last4: null,
        balance: command.balance,
        creditLimit: null,
        dueDate: null,
        owner: command.owner,
        hidden: false,
      };
      return { ...snapshot, accounts: [...snapshot.accounts, account] };
    }
    case "account.remove":
      return {
        ...snapshot,
        accounts: drop(snapshot.accounts, command.id),
        transactions: snapshot.transactions.filter((tx) => tx.accountId !== command.id),
      };
    case "holding.save":
      return {
        ...snapshot,
        holdings: save(snapshot.holdings, { ...command.value, source: "manual" }),
      };
    case "holding.remove":
      return { ...snapshot, holdings: drop(snapshot.holdings, command.id) };
    case "connection.update":
      // Whoever owns the bank login owns its accounts too.
      return {
        ...snapshot,
        connections: snapshot.connections.map((item) =>
          item.id === command.id ? { ...item, owner: command.owner } : item,
        ),
        accounts: snapshot.accounts.map((account) =>
          account.connectionId === command.id ? { ...account, owner: command.owner } : account,
        ),
      };
    case "payslip.remove":
      return { ...snapshot, payslips: drop(snapshot.payslips, command.id) };
  }
}
