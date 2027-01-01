import { test } from "node:test";
import assert from "node:assert/strict";
import { recordLabel, changesOf } from "../src/lib/auditTrail.js";

test("audit trail: an update lists each changed field, old → new; settings are read by path", () => {
  const row = { table_name: "settings", action: "update", row_id: "o1",
    old_data: { data: { accounts: { lockDate: "2026-10-31", cash: "1020" } } }, new_data: { data: { accounts: { lockDate: "2026-04-30", cash: "1020" } } } };
  assert.deepEqual(changesOf(row), [{ field: "data.accounts.lockDate", from: "2026-10-31", to: "2026-04-30" }]);
});

test("audit trail: an insert lists what it was created with, leaving out empty and bookkeeping fields", () => {
  const row = { table_name: "expenses", action: "insert", row_id: "e1", new_data: { id: "e1", org_id: "o", vendor: "ADP", amount: 97.34, notes: "", lines: [] } };
  assert.deepEqual(changesOf(row), [{ field: "vendor", from: "", to: "ADP" }, { field: "amount", from: "", to: "97.34" }]);
  assert.equal(recordLabel(row), "ADP · $97.34");
});

test("audit trail: an update names the record from the books, since it only carries the changed fields", () => {
  const db = { invoices: [{ id: "i1", number: "INV-0042" }], bills: [] };
  assert.equal(recordLabel({ table_name: "invoices", action: "update", row_id: "i1", old_data: { due_date: "2026-12-01" }, new_data: { due_date: "2026-12-15" } }, db), "INV-0042");
  assert.equal(recordLabel({ table_name: "payments", action: "delete", row_id: "p1", old_data: { parent_id: "i1", amount: 500, ref: "1042" } }, db), "INV-0042 · ref 1042 · $500.00");
});
