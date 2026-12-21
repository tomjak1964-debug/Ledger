import { test } from "node:test";
import assert from "node:assert/strict";
import { bankRegister, outstandingItems, cardStatementRows, cardActivity, cardSpendSummary, locStatementRows } from "../src/calc/banking.js";
import { cashRegister } from "../src/calc/bankRecon.js";
import { inv, pay, books } from "./helpers.mjs";

// Made-up books: three receipts into checking, one cleared on the 9/30 statement.
const db = books({
  invoices: [
    inv("a", { total: 1000, payments: [pay("p1", 1000, "2026-09-10", { ref: "1001" })] }),
    inv("b", { total: 500, payments: [pay("p2", 500, "2026-10-05", { ref: "1002" })] }),
    inv("c", { total: 250, payments: [pay("p3", 250, "2026-10-29", { ref: "1003" })] }),
  ],
  bankReconciliations: [{ id: "r1", account: "1020", statementDate: "2026-09-30", statementBalance: 1000, status: "done" }],
  cardStatements: [
    { id: "s1", cardName: "Card A", cardAccount: "2150", closingDate: "2026-10-27", previousBalance: 100, newBalance: 145, businessTotal: 60, personalTotal: 25,
      lines: [
        { id: "l1", date: "2026-10-02", desc: "PAYMENT THANK YOU", amount: -100, kind: "payment" },
        { id: "l2", date: "2026-10-05", desc: "HARDWARE STORE", amount: 70, kind: "charge", use: "business", account: "6100" },
        { id: "l3", date: "2026-10-06", desc: "HARDWARE RETURN", amount: -10, kind: "credit", use: "business", account: "6100" },
        { id: "l4", date: "2026-10-07", desc: "RESTAURANT", amount: 25, kind: "charge", use: "personal" },
        { id: "l5", date: "2026-10-08", desc: "PARTS VENDOR", amount: 60, kind: "charge", use: "business", vendorId: "v" },
      ] },
    { id: "s2", cardName: "Card B", cardAccount: "2160", closingDate: "2026-11-27", previousBalance: 0, newBalance: 40, businessTotal: 40, personalTotal: 0,
      lines: [{ id: "m1", date: "2026-11-03", desc: "SOFTWARE", amount: 40, kind: "charge", use: "business", account: "6200" }] },
  ],
  loanStatements: [{ id: "x1", loanName: "Line", loanAccount: "2600", closingDate: "2026-10-08", previousBalance: 1000, newBalance: 1505,
    lines: [{ kind: "advance", amount: 600 }, { kind: "payment", amount: -100 }, { kind: "interest", amount: 5 }] }],
});
const key = date => cashRegister(db, "1020").find(it => it.date === date).key;
db.bankCleared = [{ account: "1020", itemKey: key("2026-09-10"), reconciliationId: "r1", amount: 1000 }];

test("bank register: opening balance, running balance, and the statement each item cleared on", () => {
  const r = bankRegister(db, { account: "1020", from: "2026-10-01", to: "2026-10-31" });
  assert.equal(r.opening, 1000);
  assert.deepEqual(r.rows.map(x => [x.date, x.deposit, x.balance]), [["2026-10-05", 500, 1500], ["2026-10-29", 250, 1750]]);
  assert.equal(r.closing, 1750);
  assert.equal(bankRegister(db, { account: "1020" }).rows[0].clearedOn, "2026-09-30");
});

test("outstanding items as of a date: not cleared on a statement dated on or before it; the bank balance they imply", () => {
  const o = outstandingItems(db, { account: "1020", asOf: "2026-10-31" });
  assert.deepEqual(o.rows.map(x => x.date), ["2026-10-05", "2026-10-29"]);
  assert.equal(o.book, 1750);
  assert.equal(o.deposits, 750);
  assert.equal(o.bank, 1000);   // what the bank should show: book less deposits in transit
  assert.equal(o.rows[0].age, 26);
  // As of before the statement that cleared it, the September receipt was still outstanding.
  assert.deepEqual(outstandingItems(db, { account: "1020", asOf: "2026-09-29" }).rows.map(x => x.date), ["2026-09-10"]);
});

test("card statements: charges, credits, payments, the split, and the tie-out", () => {
  const rows = cardStatementRows(db, { from: "2026-10-01", to: "2026-12-31" });
  assert.equal(rows.length, 2);
  const a = rows.find(r => r.card === "Card A");
  assert.deepEqual([a.charges, a.credits, a.payments, a.business, a.personal, a.check], [155, -10, -100, 60, 25, 0]);
  assert.equal(cardStatementRows(db, { card: "2160" }).length, 1);
});

test("card activity: charges and credits (not payments), and the spend summary by account, vendor and personal", () => {
  const act = cardActivity(db, { from: "2026-10-01", to: "2026-10-31" });
  assert.deepEqual(act.rows.map(r => r.id), ["l2", "l3", "l4", "l5"]);
  assert.equal(act.business, 120);
  assert.equal(act.personal, 25);
  const sum = cardSpendSummary(act);
  assert.deepEqual(sum.map(g => [g.key, g.count, g.amount]), [["account|6100", 2, 60], ["personal|2150", 1, 25], ["vendor|v", 1, 60]]);
});

test("line of credit statements: lines added up by kind, and the tie-out", () => {
  const [r] = locStatementRows(db, {});
  assert.deepEqual([r.advances, r.payments, r.interest, r.fees, r.check], [600, -100, 5, 0, 0]);
});
