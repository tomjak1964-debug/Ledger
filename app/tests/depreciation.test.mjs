import { test } from "node:test";
import assert from "node:assert/strict";
import { depreciableBase, monthlyDepreciation, accumulatedThrough, depreciationBetween, depreciationPlan, depreciationSchedule, postedThrough } from "../src/calc/depreciation.js";

// Made up: a $12,600 machine, $600 salvage, 5 years, 100% business; a 75%-business truck; land.
const mill = { id: "a1", name: "Test mill", cost: 12600, salvage: 600, businessUsePct: 100, method: "sl", lifeMonths: 60, inService: "2026-03-15",
  assetAccount: "1500", accumAccount: "1900", expenseAccount: "7050" };
const truck = { ...mill, id: "a2", name: "Truck", cost: 40000, salvage: 0, businessUsePct: 75, lifeMonths: 60, inService: "2026-01-02" };
const land = { ...mill, id: "a3", name: "Lot", cost: 50000, salvage: 0, method: "none", inService: "2026-01-02" };

test("straight line, monthly, from the month placed in service, on the business share", () => {
  assert.equal(depreciableBase(mill), 12000);
  assert.equal(monthlyDepreciation(mill), 200);
  assert.equal(accumulatedThrough(mill, "2026-02-28"), 0);
  assert.equal(accumulatedThrough(mill, "2026-03-31"), 200);       // March counts in full
  assert.equal(accumulatedThrough(mill, "2026-12-31"), 2000);      // Mar–Dec: 10 months
  assert.equal(depreciationBetween(mill, "2027-01-01", "2027-12-31"), 2400);
  assert.equal(accumulatedThrough(mill, "2035-12-31"), 12000);     // never past the base
  assert.equal(accumulatedThrough(truck, "2026-12-31"), 6000);     // 40,000 × 75% / 60 × 12
  assert.equal(accumulatedThrough(land, "2030-12-31"), 0);
});

test("a disposal stops depreciation at its month", () => {
  const sold = { ...mill, disposed: "2027-06-10", disposalPrice: 8000 };
  assert.equal(accumulatedThrough(sold, "2028-12-31"), accumulatedThrough(mill, "2027-06-30"));
});

test("posting: one entry for what's due, and posting again adds only the difference", () => {
  let n = 0; const uid = () => "l" + n++;
  const db = { fixedAssets: [mill, truck, land], journalEntries: [] };
  const p = depreciationPlan(db, "2026-12-31", uid);
  assert.equal(p.total, 8000);
  assert.equal(p.lines.length, 4);
  const dr = p.lines.reduce((s, l) => s + l.debit, 0), cr = p.lines.reduce((s, l) => s + l.credit, 0);
  assert.equal(dr, cr);
  db.journalEntries.push({ id: "j1", date: "2026-12-31", lines: p.lines });
  assert.equal(postedThrough(db, mill, "2026-12-31"), 2000);
  assert.equal(depreciationPlan(db, "2026-12-31", uid).total, 0);
  assert.equal(depreciationPlan(db, "2027-03-31", uid).total, 600 + 1500);
});

test("schedule: start, period, end, net book value, what's posted and the CPA's tax figure", () => {
  const db = { fixedAssets: [{ ...mill, taxDepreciation: { 2026: 12600 } }], journalEntries: [] };
  const s = depreciationSchedule(db, "2026-01-01", "2026-12-31");
  assert.deepEqual([s.rows[0].start, s.rows[0].period, s.rows[0].end, s.rows[0].nbv, s.rows[0].tax], [0, 2000, 2000, 10600, 12600]);
  assert.equal(s.unposted, 2000);
});
