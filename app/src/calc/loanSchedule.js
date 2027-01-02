// Loan schedule: each loan's year (or any range) from the ledger — opening balance, advances (draws), interest and
// fees charged, payments, anything else, closing balance — checked two ways: the pieces add up to the closing
// balance, and the ledger's balance on the latest statement's closing date equals the lender's new balance.
// This is what the CPA asks for at year end: the balance tied to the lender's statement, interest split from
// principal.
//
// Every ledger entry that touches the loan account is split by the other side of it: cash received is an
// advance, cash paid out a payment, the loan's interest account interest, its fee account (or any other expense)
// fees, anything else "other". Loans are those set up under Line of Credit (settings.accounts.loans).
import { journal } from "./gl.js";
import { accountSettings, accountsOfType } from "./accounts.js";
import { round2 } from "./ledger.js";

const inRange = (d, from, to) => !!d && (!from || d >= from) && (!to || d <= to);
const dayBefore = iso => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };

export function loanSchedule(db, from, to) {
  const loans = accountSettings(db.settings).loans || [];
  const entries = journal(db, { close: false });
  const cash = new Set(accountsOfType(db, ["Cash"]).map(a => String(a.number)));
  const expenseOf = new Map(accountsOfType(db, null).map(a => [String(a.number), a]));
  const balanceAt = (acct, date) => round2(entries.filter(e => !date || e.date <= date)
    .reduce((t, e) => t + e.lines.filter(l => String(l.account) === acct).reduce((s, l) => s + l.credit - l.debit, 0), 0));
  return loans.map(loan => {
    const acct = String(loan.account);
    const out = { advances: 0, payments: 0, interest: 0, fees: 0, other: 0 };
    const detail = [];
    entries.filter(e => inRange(e.date, from, to) && e.lines.some(l => String(l.account) === acct)).forEach(e => {
      const onLoan = e.lines.filter(l => String(l.account) === acct).reduce((s, l) => s + l.credit - l.debit, 0);
      if (Math.abs(onLoan) < 0.005) return;
      // The other side, each line as how much it moved the loan (a debit to interest expense raised the balance).
      const other = e.lines.filter(l => String(l.account) !== acct);
      const totOther = other.reduce((s, l) => s + l.debit - l.credit, 0);
      other.forEach(l => {
        const amt = l.debit - l.credit;
        if (Math.abs(amt) < 0.005) return;
        const share = Math.abs(totOther) > 0.005 ? round2(onLoan * (amt / totOther)) : 0;
        const a = String(l.account);
        const kind = cash.has(a) || a === String(loan.cashAccount || "") ? (share > 0 ? "advances" : "payments")
          : a === String(loan.interestAccount || "") || /interest/i.test(expenseOf.get(a)?.name || "") ? "interest"
            : a === String(loan.feeAccount || "") || ["Expenses", "Cost of Sales"].includes(expenseOf.get(a)?.type) ? "fees" : "other";
        out[kind] += share;
        detail.push({ date: e.date, memo: e.memo, ref: e.source?.number || e.source?.ref || "", kind, amount: share });
      });
    });
    Object.keys(out).forEach(k => { out[k] = round2(out[k]); });
    const opening = from ? balanceAt(acct, dayBefore(from)) : 0;
    const closing = balanceAt(acct, to);
    const computed = round2(opening + out.advances + out.payments + out.interest + out.fees + out.other);
    // The lender's word: the latest statement closing in or before the range's end.
    const st = (db.loanStatements || []).filter(s => String(s.loanAccount) === acct && s.closingDate && (!to || s.closingDate <= to))
      .sort((a, b) => b.closingDate.localeCompare(a.closingDate))[0] || null;
    const statement = st && st.newBalance != null ? { date: st.closingDate, balance: round2(st.newBalance), ledger: balanceAt(acct, st.closingDate) } : null;
    if (statement) statement.difference = round2(statement.ledger - statement.balance);
    return { loan, account: acct, opening, ...out, closing, computed, addsUp: Math.abs(computed - closing) < 0.01, statement,
      detail: detail.sort((a, b) => a.date.localeCompare(b.date)) };
  });
}
