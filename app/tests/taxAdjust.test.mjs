import { test } from "node:test";
import assert from "node:assert/strict";
import { bookToTax } from "../src/calc/taxAdjust.js";
import { inv, pay, books } from "./helpers.mjs";

// Made up: $50,000 received; meals 1,000, a penalty 200, a donation 300, office 500; one asset with a tax figure.
const ex = (id, account, amount) => ({ id, date: "2026-05-05", amount, account, cashAccount: "1020" });
const db = books({
  settings: { accounts: { taxTags: { "6720": "meals50", "6800": "penalties", "6900": "charity" } }, company: "Test Co" },
  invoices: [inv("a", { total: 50000, date: "2026-03-01", payments: [pay("p1", 50000, "2026-03-10")] })],
  expenses: [ex("e1", "6720", 1000), ex("e2", "6800", 200), ex("e3", "6900", 300), ex("e4", "6450", 500)],
  fixedAssets: [{ id: "a1", name: "Mill", cost: 12000, salvage: 0, businessUsePct: 100, method: "sl", lifeMonths: 60, inService: "2026-01-01",
    assetAccount: "1500", accumAccount: "1900", expenseAccount: "7050", taxDepreciation: { 2026: 12000 } }],
});

test("book to tax: add back the non-deductible share, depreciation difference, charity separately", () => {
  const r = bookToTax(db, "2026-01-01", "2026-12-31");
  assert.equal(r.netIncome, 50000 - 2000);
  assert.deepEqual(r.addBacks.map(x => [x.tag.key, x.amount]), [["meals50", 500], ["penalties", 200]]);
  assert.equal(r.totalSeparate, 300);
  // Nothing posted yet: book is 0 (the schedule says 2,400), so the whole tax figure is the difference.
  assert.deepEqual([r.depreciation.book, r.depreciation.schedule, r.depreciation.tax, r.depreciation.difference], [0, 2400, 12000, -12000]);
  assert.equal(r.estimate, 48000 + 700 - 12000 + 300);
});
