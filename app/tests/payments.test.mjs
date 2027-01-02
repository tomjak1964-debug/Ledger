import { test } from "node:test";
import assert from "node:assert/strict";
import { lastPayMethod } from "../src/calc/ledger.js";
import { pickable } from "../src/lib/helpers.js";

test("a vendor payment starts on how that vendor was paid last; Check when never paid", () => {
  const bills = [
    { vendorId: "v1", payments: [{ date: "2026-10-01", method: "Check" }, { date: "2026-11-15", method: "ACH / Wire" }] },
    { vendorId: "v1", payments: [{ date: "2026-11-02", method: "Check" }] },
    { vendorId: "v2", payments: [] },
    { vendorId: "v3", payments: [{ date: "2026-12-01", method: "Credit Card" }] },
  ];
  assert.equal(lastPayMethod(bills, "v1"), "ACH / Wire");   // latest by date, not by bill order
  assert.equal(lastPayMethod(bills, "v2"), "Check");
  assert.equal(lastPayMethod(bills, "v4"), "Check");
  assert.equal(lastPayMethod(bills, "v3"), "Credit Card");
});

test("customer / vendor pick lists read A to Z, inactive left out unless already chosen", () => {
  const list = [
    { id: "1", name: "Venture Global Engineering" }, { id: "2", name: "automated Solutions" },
    { id: "3", name: "Bosch", active: false }, { id: "4", name: "ABB" }, { id: "5", name: "Company 10" }, { id: "6", name: "Company 9" },
  ];
  assert.deepEqual(pickable(list).map(c => c.id), ["4", "2", "6", "5", "1"]);
  assert.deepEqual(pickable(list, "3").map(c => c.id), ["4", "2", "3", "6", "5", "1"]);
  assert.equal(list[0].id, "1");   // the caller's list isn't reordered
});

test("bill approvals: over the limit and not approved can't be paid; at or under the limit, or approved, can", async () => {
  const { needsApproval, billApprovalLimit } = await import("../src/calc/accounts.js");
  const settings = { accounts: { billApprovalLimit: "5000" } };
  assert.equal(billApprovalLimit(settings), 5000);
  assert.equal(needsApproval(settings, { amount: 6000 }), true);
  assert.equal(needsApproval(settings, { amount: 5000 }), false);
  assert.equal(needsApproval(settings, { amount: 6000, approvedAt: "2027-01-02T10:00:00Z" }), false);
  assert.equal(needsApproval({ accounts: {} }, { amount: 60000 }), false);   // no limit set: approvals off
});
