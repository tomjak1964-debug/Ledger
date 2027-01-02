import { test } from "node:test";
import assert from "node:assert/strict";
import { fiscalMonths, budgetBetween, budgetVsActual, actualsByMonth } from "../src/calc/budget.js";
import { inv, pay, books } from "./helpers.mjs";

// Made up: receipts in March, one expense a month, and a budget.
const db = books({
  invoices: [inv("a", { total: 30000, date: "2026-03-01", payments: [pay("p1", 30000, "2026-03-10")] })],
  expenses: [1, 2, 3].map(m => ({ id: "e" + m, date: `2026-0${m}-05`, amount: 1000, account: "6450", cashAccount: "1020" })),
  budgets: [{ id: "b1", year: 2026, account: "4000", months: Array(12).fill(10000) }, { id: "b2", year: 2026, account: "6450", months: Array(12).fill(1200) }],
});

test("fiscal months: a calendar year, and a year ending in June", () => {
  assert.deepEqual([fiscalMonths(db, 2026)[0].from, fiscalMonths(db, 2026)[11].to], ["2026-01-01", "2026-12-31"]);
  const june = { ...db, settings: { ...db.settings, accounts: { fiscalYearEndMonth: 6 } } };
  assert.deepEqual([fiscalMonths(june, 2026)[0].from, fiscalMonths(june, 2026)[11].to], ["2025-07-01", "2026-06-30"]);
});

test("budget for a range: whole months, and part of a month by days", () => {
  assert.equal(budgetBetween(db, "4000", "2026-01-01", "2026-03-31"), 30000);
  assert.equal(budgetBetween(db, "4000", "2026-04-01", "2026-04-15"), 5000);   // 15 of April's 30 days
});

test("budget vs actual: differences and whether they help profit", () => {
  const r = budgetVsActual(db, "2026-01-01", "2026-03-31");
  const exp = r.expenses.find(x => String(x.account.number) === "6450");
  assert.deepEqual([exp.actual, exp.budget, exp.diff, exp.favorable], [3000, 3600, -600, true]);
  assert.equal(r.totRev.budget, 30000);
  assert.equal(r.net.budget, 30000 - 3600);
});

test("last year's actuals by month feed a new budget", () => {
  const m = actualsByMonth(db, 2026);
  assert.equal(m.get("6450")[1], 1000);
  assert.equal(m.get("6450").length, 12);
});
