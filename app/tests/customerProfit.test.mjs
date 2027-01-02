import { test } from "node:test";
import assert from "node:assert/strict";
import { profitByCustomer } from "../src/calc/customerProfit.js";
import { inv, pay, books } from "./helpers.mjs";

// Made up: two customers, a job for one with a bill and an expense on it.
const db = books({
  contacts: [{ id: "c", type: "customer", name: "Acme" }, { id: "d", type: "customer", name: "Bolt Co" }, { id: "v", type: "vendor", name: "Parts Inc" }],
  salesOrders: [{ id: "so1", number: "SO-1", customerId: "c", date: "2026-02-01", lineItems: [] }],
  invoices: [inv("a", { customerId: "c", total: 20000, date: "2026-03-01", payments: [pay("p1", 20000, "2026-03-15")] }),
    inv("b", { customerId: "d", total: 5000, date: "2026-04-01", payments: [pay("p2", 5000, "2026-04-20")] }),
    inv("x", { customerId: "d", total: 9000, date: "2026-05-01", payments: [] })],
  bills: [{ id: "b1", number: "BILL-1", vendorId: "v", date: "2026-02-10", amount: 6000, salesOrderId: "so1", costCategory: "material", lines: [], payments: [] }],
  expenses: [{ id: "e1", date: "2026-02-12", amount: 500, account: "6450", cashAccount: "1020", salesOrderId: "so1", costCategory: "other" }],
});

test("profit by customer: cash-basis revenue from receipts, direct job costs, margin", () => {
  const r = profitByCustomer(db, "2026-01-01", "2026-12-31");
  const acme = r.rows.find(x => x.customer === "Acme"), bolt = r.rows.find(x => x.customer === "Bolt Co");
  assert.equal(acme.revenue, 20000);
  assert.equal(acme.cost, 6500);
  assert.equal(acme.profit, 13500);
  assert.equal(acme.margin, 67.5);
  assert.equal(acme.jobs, 1);
  assert.equal(bolt.revenue, 5000);          // the unpaid invoice isn't revenue on a cash basis
  assert.equal(r.totals.revenue, 25000);
});
