import { test } from "node:test";
import assert from "node:assert/strict";
import { loanSchedule } from "../src/calc/loanSchedule.js";
import { books } from "./helpers.mjs";

// Made up: a line of credit opened in 2025, drawn, charged interest and a fee, paid down.
const loan = { id: "L", name: "Test line", account: "2600", cashAccount: "1020", interestAccount: "7150", feeAccount: "6850" };
const je = (id, date, lines) => ({ id, date, memo: id, lines: lines.map(([account, debit, credit]) => ({ account, debit, credit })) });
const db = books({
  settings: { accounts: { loans: [loan] }, company: "Test Co" },
  journalEntries: [
    je("open", "2025-11-01", [["1020", 10000, 0], ["2600", 0, 10000]]),
    je("draw", "2026-02-01", [["1020", 5000, 0], ["2600", 0, 5000]]),
    je("chg", "2026-03-08", [["7150", 120, 0], ["6850", 75, 0], ["2600", 0, 195]]),
    je("pay", "2026-06-01", [["2600", 4000, 0], ["1020", 0, 4000]]),
  ],
  loanStatements: [{ loanAccount: "2600", closingDate: "2026-12-08", newBalance: 11195 }],
});

test("loan schedule: opening + draws + interest + fees − payments = closing, tied to the statement", () => {
  const [l] = loanSchedule(db, "2026-01-01", "2026-12-31");
  assert.deepEqual([l.opening, l.advances, l.interest, l.fees, l.payments, l.other, l.closing], [10000, 5000, 120, 75, -4000, 0, 11195]);
  assert.ok(l.addsUp);
  assert.equal(l.statement.difference, 0);
});

test("loan schedule: a statement that disagrees with the ledger shows the difference", () => {
  const off = { ...db, loanStatements: [{ loanAccount: "2600", closingDate: "2026-12-08", newBalance: 11000 }] };
  assert.equal(loanSchedule(off, "2026-01-01", "2026-12-31")[0].statement.difference, 195);
});
