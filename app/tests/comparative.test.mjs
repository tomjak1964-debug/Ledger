import { test } from "node:test";
import assert from "node:assert/strict";
import { incomeStatement, incomeStatementColumns, monthColumns, yearEarlier, balanceSheet, balanceSheetColumns } from "../src/calc/gl.js";
import { inv, pay, books } from "./helpers.mjs";

// Made-up books over two years: receipts, an expense each year, a loan drawn.
const db = books({
  invoices: [inv("a", { total: 1000, date: "2025-03-01", payments: [pay("p1", 1000, "2025-03-10")] }),
    inv("b", { total: 3000, date: "2026-03-01", payments: [pay("p2", 3000, "2026-03-10")] }),
    inv("c", { total: 500, date: "2026-05-01", payments: [pay("p3", 500, "2026-05-20")] })],
  expenses: [{ id: "e1", date: "2025-06-03", amount: 200, account: "6450", cashAccount: "1020" },
    { id: "e2", date: "2026-03-15", amount: 700, account: "6450", cashAccount: "1020" }],
  journalEntries: [{ id: "j", date: "2026-04-04", lines: [{ account: "1020", debit: 5000, credit: 0 }, { account: "2600", debit: 0, credit: 5000 }] }],
});

test("income statement columns agree with the standard statement", () => {
  const is = incomeStatement(db, "2026-01-01", "2026-12-31");
  const c = incomeStatementColumns(db, [{ key: "y", from: "2026-01-01", to: "2026-12-31" }]);
  assert.equal(c.net[0], is.net.period);
  assert.equal(c.totRev[0], is.totRev.period);
});

test("vs prior year: the same dates a year earlier", () => {
  assert.equal(yearEarlier("2026-03-31"), "2025-03-31");
  assert.equal(yearEarlier("2028-02-29"), "2027-02-28");
  const c = incomeStatementColumns(db, [{ from: "2026-01-01", to: "2026-12-31" }, { from: "2025-01-01", to: "2025-12-31" }]);
  assert.deepEqual(c.totRev, [3500, 1000]);
  assert.deepEqual(c.net, [2800, 800]);
});

test("by month: one column per month, partial months cut to the range, and they add up to the total", () => {
  const m = monthColumns("2026-01-15", "2026-05-10");
  assert.deepEqual(m.map(x => [x.from, x.to]), [["2026-01-15", "2026-01-31"], ["2026-02-01", "2026-02-28"], ["2026-03-01", "2026-03-31"], ["2026-04-01", "2026-04-30"], ["2026-05-01", "2026-05-10"]]);
  const cols = [...monthColumns("2026-01-01", "2026-12-31"), { from: "2026-01-01", to: "2026-12-31" }];
  const c = incomeStatementColumns(db, cols);
  assert.equal(c.net.slice(0, 12).reduce((s, v) => s + v, 0), c.net[12]);
  assert.equal(c.net[2], 2300);   // March: 3,000 in, 700 out
});

test("balance sheet columns: each date matches the single-date balance sheet", () => {
  const two = balanceSheetColumns(db, ["2025-12-31", "2026-12-31"]);
  const a = balanceSheet(db, "2025-12-31"), b = balanceSheet(db, "2026-12-31");
  assert.deepEqual(two.totalAssets, [a.totalAssets, b.totalAssets]);
  assert.deepEqual(two.totalLiabCap, [a.totalLiabCap, b.totalLiabCap]);
  const loan = two.sections.flatMap(s => s.rows).find(r => String(r.account.number) === "2600");
  assert.deepEqual(loan.amounts, [0, 5000]);
  assert.ok(two.balanced);
});

test("owner's equity: beginning + net income + contributions − distributions = ending, tied to the balance sheet", async () => {
  const { ownersEquity } = await import("../src/calc/gl.js");
  const d = books({
    ...db,
    journalEntries: [...db.journalEntries,
      { id: "cap", date: "2026-02-01", lines: [{ account: "1020", debit: 2000, credit: 0 }, { account: "3920", debit: 0, credit: 2000 }] },
      { id: "dr", date: "2026-06-01", lines: [{ account: "3940", debit: 1500, credit: 0 }, { account: "1020", debit: 0, credit: 1500 }] }],
  });
  const r = ownersEquity(d, "2026-01-01", "2026-12-31");
  assert.equal(r.netIncome, 2800);
  assert.equal(r.totalContributions, 2000);
  assert.equal(r.totalDistributions, -1500);
  assert.equal(r.ending, r.beginning + 2800 + 2000 - 1500);
  assert.ok(r.ties);
  // Across a year-end the close moves amounts between equity accounts only — it still ties.
  assert.ok(ownersEquity(d, "2025-06-01", "2026-06-30").ties);
});
