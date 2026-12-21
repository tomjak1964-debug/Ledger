// Banking and credit card reports (Reports → Banking & Credit Cards). Pure:
// everything comes from what Ledger already holds — the cash account's ledger
// lines (cashRegister), the bank reconciliations and what each cleared, and the
// posted card and line of credit statements.
import { cashRegister } from "./bankRecon.js";
import { accountSettings } from "./accounts.js";
import { round2 } from "./ledger.js";
import { daysBetween } from "../lib/helpers.js";

const add = (xs, f) => round2(xs.reduce((t, x) => t + (Number(f(x)) || 0), 0));
const inRange = (d, from, to) => !!d && (!from || d >= from) && (!to || d <= to);

// When each register item cleared: the statement date of the reconciliation
// that ticked it (bankCleared rows), per item key.
function clearedOn(db, account) {
  const dateOf = new Map((db.bankReconciliations || []).map(r => [r.id, r.statementDate]));
  const m = new Map();
  (db.bankCleared || []).filter(c => String(c.account) === String(account)).forEach(c => {
    const d = dateOf.get(c.reconciliationId);
    if (d) m.set(c.itemKey, d);
  });
  return m;
}

// The checkbook view of a cash account: the balance before `from`, then every
// deposit and payment in the range with a running balance and the statement it
// cleared on (blank while it's outstanding).
export function bankRegister(db, { account, from, to } = {}) {
  const acct = String(account || accountSettings(db.settings).cash);
  const reg = cashRegister(db, acct);
  const cleared = clearedOn(db, acct);
  const opening = add(reg.filter(it => it.date && from && it.date < from), it => it.amount);
  let bal = opening;
  const rows = reg.filter(it => inRange(it.date, from, to)).map(it => {
    bal = round2(bal + it.amount);
    return { ...it, deposit: it.amount > 0 ? it.amount : 0, payment: it.amount < 0 ? -it.amount : 0, balance: bal, clearedOn: cleared.get(it.key) || "" };
  });
  return { account: acct, opening, rows, deposits: add(rows, r => r.deposit), payments: add(rows, r => r.payment), closing: bal };
}

// Outstanding checks and deposits as of a date: in the books on or before it,
// not cleared on any statement dated on or before it. The bank should then
// show the book balance less the deposits in transit plus the checks not yet
// presented.
export function outstandingItems(db, { account, asOf } = {}) {
  const acct = String(account || accountSettings(db.settings).cash);
  const on = asOf || new Date().toISOString().slice(0, 10);
  const reg = cashRegister(db, acct).filter(it => it.date && it.date <= on);
  const dateOf = new Map((db.bankReconciliations || []).map(r => [r.id, r.statementDate]));
  const cleared = new Set((db.bankCleared || []).filter(c => String(c.account) === acct && (dateOf.get(c.reconciliationId) || "9999") <= on).map(c => c.itemKey));
  const rows = reg.filter(it => !cleared.has(it.key)).map(it => ({ ...it, age: Math.max(0, daysBetween(it.date, on)) }));
  const book = add(reg, it => it.amount);
  const deposits = add(rows.filter(r => r.amount > 0), r => r.amount);
  const payments = round2(-add(rows.filter(r => r.amount < 0), r => r.amount));
  const lastRecon = (db.bankReconciliations || []).filter(r => String(r.account || accountSettings(db.settings).cash) === acct && r.statementDate <= on)
    .sort((a, b) => b.statementDate.localeCompare(a.statementDate))[0] || null;
  return { account: acct, asOf: on, rows, book, deposits, payments, bank: round2(book - deposits + payments), lastRecon };
}

// One row per posted card statement closing in the range: what it carried in,
// charges, credits and payments, what it closed at, the business / personal
// split, and whether previous + lines = new (0 when it ties out).
export function cardStatementRows(db, { from, to, card } = {}) {
  return (db.cardStatements || [])
    .filter(s => inRange(s.closingDate, from, to) && (!card || String(s.cardAccount) === String(card)))
    .map(s => {
      const L = s.lines || [];
      const charges = add(L.filter(l => l.kind === "charge"), l => l.amount);
      const credits = add(L.filter(l => l.kind === "credit"), l => l.amount);
      const payments = add(L.filter(l => l.kind === "payment"), l => l.amount);
      const check = s.previousBalance == null || s.newBalance == null ? null
        : round2(Number(s.previousBalance) + add(L, l => l.amount) - Number(s.newBalance));
      return { id: s.id, card: s.cardName, cardAccount: s.cardAccount, closingDate: s.closingDate, periodFrom: s.periodFrom,
        previousBalance: s.previousBalance, newBalance: s.newBalance, charges, credits, payments,
        business: round2(Number(s.businessTotal) || 0), personal: round2(Number(s.personalTotal) || 0), count: L.length, check };
    });
}

// Every charge and credit on the posted card statements, dated in the range
// (payments are the bank side's business), with where it went: the expense
// account, the vendor whose bill it paid, or the owner's draws.
export function cardActivity(db, { from, to, card } = {}) {
  const rows = [];
  (db.cardStatements || []).filter(s => !card || String(s.cardAccount) === String(card)).forEach(s => (s.lines || []).forEach(l => {
    if (l.kind === "payment" || !inRange(l.date, from, to)) return;
    rows.push({ id: l.id, card: s.cardName, cardAccount: s.cardAccount, statement: s.closingDate, date: l.date, desc: l.desc,
      amount: round2(Number(l.amount) || 0), kind: l.kind, use: l.use || "", account: l.account || "", vendorId: l.vendorId || "" });
  }));
  rows.sort((a, b) => a.date.localeCompare(b.date) || a.card.localeCompare(b.card));
  return { rows, business: add(rows.filter(r => r.use === "business"), r => r.amount), personal: add(rows.filter(r => r.use === "personal"), r => r.amount),
    total: add(rows, r => r.amount) };
}

// The same, summed: business by expense account (or by vendor for charges
// that paid a vendor's bill), and personal by card.
export function cardSpendSummary(activity) {
  const m = new Map();
  activity.rows.forEach(r => {
    const key = r.use === "personal" ? "personal|" + r.cardAccount : r.vendorId ? "vendor|" + r.vendorId : "account|" + r.account;
    if (!m.has(key)) m.set(key, { key, use: r.use, account: r.use === "personal" ? "" : r.account, vendorId: r.use === "personal" ? "" : r.vendorId,
      card: r.use === "personal" ? r.card : "", count: 0, amount: 0 });
    const g = m.get(key); g.count++; g.amount = round2(g.amount + r.amount);
  });
  return [...m.values()];
}

// One row per line of credit statement closing in the range, its lines added
// up by kind: advances (draws), payments, interest, fees, credits.
export function locStatementRows(db, { from, to, loan } = {}) {
  return (db.loanStatements || [])
    .filter(s => inRange(s.closingDate, from, to) && (!loan || String(s.loanAccount) === String(loan)))
    .map(s => {
      const L = s.lines || [];
      const by = k => add(L.filter(l => l.kind === k), l => l.amount);
      const check = s.previousBalance == null || s.newBalance == null ? null
        : round2(Number(s.previousBalance) + add(L, l => l.amount) - Number(s.newBalance));
      return { id: s.id, loan: s.loanName, loanAccount: s.loanAccount, closingDate: s.closingDate, previousBalance: s.previousBalance,
        advances: by("advance"), payments: by("payment"), interest: by("interest"), fees: by("fee"), credits: by("credit"), newBalance: s.newBalance, check };
    });
}
