// The general ledger, derived from the documents.
//
// Every invoice, credit note, bill, expense and payment already on file IS the
// journal, posted by the rules below whenever a report asks (plus the entries
// booked by hand under System → Journal Entries). That keeps the ledger in
// step with the books by construction — correct a payment and the ledger
// corrects itself.
//
// The shop keeps its books on a CASH basis (Settings → Accounts, the default):
// nothing posts when an invoice is issued or a bill is entered; revenue is
// recognized when a receipt lands and an expense when a bill is paid, and
// there is no A/R or A/P on the ledger. Postings (Dr / Cr):
//   receipt          Dr cash amount, Dr sales discounts discount
//                    Cr income (the receipt's share of the invoice subtotal), Cr sales tax payable (its share of the tax)
//   bill payment     Dr expense amount + discount    Cr cash amount, Cr purchase discounts discount
//   expense entry    Dr expense amount               Cr cash amount
// A partly paid invoice recognizes revenue as the cash comes in: each receipt
// takes its proportion of the subtotal and the tax, running totals rounded so
// the last cent lands on the last receipt. A credit note recognizes nothing
// until cash moves, and a credit applied to an invoice is not cash.
//
// On the ACCRUAL basis (the setting) the documents post when issued:
//   invoice          Dr A/R total                Cr income subtotal, Cr sales tax payable tax
//   credit note      Dr income |subtotal|, Dr tax |tax|      Cr A/R |total|
//   receipt          Dr cash amount, Dr sales discounts discount     Cr A/R amount + discount
//   bill             Dr expense amount           Cr A/P amount
//   bill payment     Dr A/P amount + discount    Cr cash amount, Cr purchase discounts discount
//   expense entry    Dr expense amount           Cr cash amount
// A credit applied to an invoice moves nothing between accounts (A/R to A/R),
// so those payment pairs are skipped.
//
// Year-end close: for every fiscal year-end that has passed, a closing entry
// dated that day moves each income, cost of sales, expense and distribution
// balance into Retained Earnings (closingEntries below). It is derived like
// everything else, so a bill back-dated into a closed year simply re-closes.
// A closing entry counts from the day AFTER the year-end: a trial balance or
// balance sheet dated on the year-end still shows the year's income, the way
// Sage's period 12 does, and one dated the next day shows it rolled up.
import { sum, todayISO } from "../lib/helpers.js";
import { lineTotals, round2 as r2 } from "./ledger.js";
import { CREDIT_METHOD } from "../lib/credits.js";
import {
  accountSettings, isCashBasis, normalSide, TYPE_GROUP, accountByNumber, accountsOfType, chart, closesAtYearEnd,
  incomeAccountOf, expenseAccountOfBill, billLines, shareByLines, expenseAccountOfExpense, cashAccountOf,
} from "./accounts.js";

const round2 = v => r2(Number(v) || 0);
const inRange = (d, from, to) => !!d && (!from || d >= from) && (!to || d <= to);
const partyName = (db, id) => db.contacts.find(c => c.id === id)?.name || "";

// Every posting, oldest first. Each entry is one document event with balanced
// lines; `lines` carry the account number, a debit or a credit, never both.
export function journal(db, { close = true } = {}) {
  const acct = accountSettings(db.settings);
  const cash = isCashBasis(db.settings);
  const out = [];
  const post = (date, source, memo, party, lines) => {
    // A negative amount belongs on the other side (a credit memo's share of a
    // receipt, a credit line on a bill): Dr −2,516 is Cr 2,516.
    const clean = lines.filter(l => Math.abs(l.debit || 0) > 0.005 || Math.abs(l.credit || 0) > 0.005)
      .map(l => { const net = round2((l.debit || 0) - (l.credit || 0));
        return { account: l.account, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0, ...(l.memo ? { memo: l.memo } : {}) }; });
    if (clean.length) out.push({ date, source, memo, party, lines: clean });
  };

  db.invoices.forEach(inv => {
    const t = lineTotals(inv.lineItems, inv.taxRate);
    const income = incomeAccountOf(db, inv);
    const who = partyName(db, inv.customerId);
    const isCredit = inv.kind === "credit" || t.total < 0;
    if (cash) {
      // A credit note recognizes nothing until cash moves: applied to an invoice
      // (method Credit) it never does; netted into a customer's receipt or
      // refunded, its cash share posts like a receipt with the sign turned —
      // Dr income / Cr cash — so the receipt's rows add up to what the bank got.
      let cumSettled = 0, cumIncome = 0;
      [...(inv.payments || [])].sort((a, b) => (a.date || "").localeCompare(b.date || "")).forEach(p => {
        if (p.method === CREDIT_METHOD) return;             // a credit applied is not cash
        const amount = Number(p.amount) || 0, disc = Number(p.discount) || 0;
        const settled = amount + disc;
        cumSettled = round2(cumSettled + settled);
        const cumInc = Math.abs(t.total) > 0.005 ? round2(cumSettled * t.sub / t.total) : cumSettled;
        const inc = round2(cumInc - cumIncome), tax = round2(settled - inc);
        cumIncome = cumInc;
        post(p.date, { type: "receipt", id: p.id, number: inv.number, ref: p.ref }, `Receipt on ${inv.number}${p.ref ? " #" + p.ref : ""}`, who, [
          { account: cashAccountOf(db, p), debit: amount },
          { account: acct.salesDiscount, debit: disc },
          { account: income, credit: inc },
          { account: acct.salesTax, credit: tax },
        ]);
      });
      return;
    }
    if (isCredit) {
      post(inv.date, { type: "credit", id: inv.id, number: inv.number }, `Credit note ${inv.number}`, who, [
        { account: income, debit: Math.abs(t.sub) },
        { account: acct.salesTax, debit: Math.abs(t.tax) },
        { account: acct.ar, credit: Math.abs(t.total) },
      ]);
    } else {
      post(inv.date, { type: "invoice", id: inv.id, number: inv.number }, `Invoice ${inv.number}`, who, [
        { account: acct.ar, debit: t.total },
        { account: income, credit: t.sub },
        { account: acct.salesTax, credit: t.tax },
      ]);
    }
    (inv.payments || []).forEach(p => {
      if (p.method === CREDIT_METHOD) return;              // a credit applied: A/R to A/R, nothing moves
      const amount = Number(p.amount) || 0, disc = Number(p.discount) || 0;
      post(p.date, { type: "receipt", id: p.id, number: inv.number, ref: p.ref }, `Receipt on ${inv.number}${p.ref ? " #" + p.ref : ""}`, who, [
        { account: cashAccountOf(db, p), debit: amount },
        { account: acct.salesDiscount, debit: disc },
        { account: acct.ar, credit: amount + disc },
      ]);
    });
  });

  db.bills.forEach(b => {
    // An itemized bill posts each line to its own account (billLines); on the
    // cash basis each payment is shared across the lines in proportion.
    const lines = billLines(db, b);
    const who = partyName(db, b.vendorId);
    if (!cash) post(b.date, { type: "bill", id: b.id, number: b.number, ref: b.ref }, `Bill ${b.number}${b.ref ? " (" + b.ref + ")" : ""}`, who, [
      ...lines.map(l => ({ account: l.account, debit: l.amount, memo: l.desc || "" })),
      { account: acct.ap, credit: Number(b.amount) || 0 },
    ]);
    (b.payments || []).forEach(p => {
      const amount = Number(p.amount) || 0, disc = Number(p.discount) || 0;
      const shares = cash ? shareByLines(lines, amount + disc) : [];
      post(p.date, { type: "payment", id: p.id, number: b.number, ref: p.ref }, `Payment on ${b.number}${p.ref ? " #" + p.ref : ""}`, who, [
        ...(cash   // cash basis: the expense is recognized as it is paid
          ? lines.map((l, i) => ({ account: l.account, debit: shares[i], memo: lines.length > 1 ? l.desc || "" : "" }))
          : [{ account: acct.ap, debit: amount + disc }]),
        { account: cashAccountOf(db, p), credit: amount },
        { account: acct.purchaseDiscount, credit: disc },
      ]);
    });
  });

  db.expenses.forEach(e => {
    post(e.date, { type: "expense", id: e.id, number: "", ref: "" }, `Expense — ${e.category || "Uncategorized"}${e.notes ? ": " + e.notes : ""}`, e.vendor || "", [
      { account: expenseAccountOfExpense(db, e), debit: Number(e.amount) || 0 },
      { account: cashAccountOf(db, e), credit: Number(e.amount) || 0 },
    ]);
  });

  // Hand-booked entries (System → Journal Entries): posted as written. A line's
  // own description, when it has one, is what the ledger shows for that line.
  (db.journalEntries || []).forEach(j => {
    post(j.date, { type: "journal", id: j.id, number: j.number, ref: j.ref }, `${j.number || "Journal entry"}${j.memo ? " — " + j.memo : ""}`, "", (j.lines || []).map(l => ({
      account: l.account, debit: Number(l.debit) || 0, credit: Number(l.credit) || 0, memo: l.desc || "",
    })));
  });

  out.sort((a, b) => (a.date || "").localeCompare(b.date || "") || a.memo.localeCompare(b.memo));
  if (close) closingEntries(db, out).forEach(e => out.push(e));
  // A closing entry sorts after everything else on its day.
  out.sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.close ? 1 : 0) - (b.close ? 1 : 0) || a.memo.localeCompare(b.memo));
  return out;
}

// The last day of the fiscal year that ends in calendar year `y`.
export function fiscalYearEnd(settings, y) {
  const m = Number(accountSettings(settings).fiscalYearEndMonth) || 12;
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${y}-${String(m).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
}
// Every fiscal year-end from the first posting up to today that has already passed.
export function closedYearEnds(db, entries) {
  const first = (entries || []).find(e => e.date)?.date;
  if (!first) return [];
  const today = todayISO(), ends = [];
  for (let y = Number(first.slice(0, 4)); y <= Number(today.slice(0, 4)); y++) {
    const ye = fiscalYearEnd(db.settings, y);
    if (ye >= first && ye < today) ends.push(ye);
  }
  return ends;
}
// One closing entry per passed year-end, built on the entries so far (closing
// entries included, so each year closes only what it earned): every income,
// cost, expense and distribution account is brought to zero and the difference
// — net income less distributions — lands in Retained Earnings.
function closingEntries(db, entries) {
  const acct = accountSettings(db.settings);
  const typeOf = n => accountByNumber(db, n)?.type || guessType(n);
  const out = [];
  closedYearEnds(db, entries).forEach(ye => {
    const bal = new Map();
    [...entries, ...out].forEach(e => { if (e.date <= ye) e.lines.forEach(l => { if (closesAtYearEnd(typeOf(l.account))) bal.set(String(l.account), round2((bal.get(String(l.account)) || 0) + l.debit - l.credit)); }); });
    const lines = [];
    [...bal.entries()].sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true })).forEach(([account, net]) => {
      if (net > 0.005) lines.push({ account, debit: 0, credit: net, memo: "closed to Retained Earnings" });
      else if (net < -0.005) lines.push({ account, debit: -net, credit: 0, memo: "closed to Retained Earnings" });
    });
    if (!lines.length) return;
    const plug = round2(sum(lines, l => l.debit) - sum(lines, l => l.credit));
    if (plug > 0.005) lines.push({ account: acct.retainedEarnings, debit: 0, credit: plug, memo: "net income for the year" });
    else if (plug < -0.005) lines.push({ account: acct.retainedEarnings, debit: -plug, credit: 0, memo: "net loss for the year" });
    out.push({ date: ye, close: true, source: { type: "close", id: "close-" + ye, number: "FY" + ye.slice(0, 4) }, memo: "Year-end close FY" + ye.slice(0, 4), party: "", lines });
  });
  return out;
}
// The postings a point-in-time report reads: everything through `asOf`, with a
// closing entry counting only once its year-end is behind the date.
const throughDate = (entries, asOf) => entries.filter(e => inRange(e.date, null, asOf) && !(e.close && e.date === asOf));

// The chart the ledger reports against: the accounts on file (or the built-in
// chart until one is loaded), plus any number a document points at that the
// chart doesn't know (so nothing posted is hidden).
export function ledgerAccounts(db, entries) {
  const known = new Map(chart(db).map(a => [String(a.number), a]));
  (entries || journal(db)).forEach(e => e.lines.forEach(l => {
    if (!known.has(String(l.account))) known.set(String(l.account), { number: String(l.account), name: "(not in chart)", type: guessType(l.account), active: true, sort: 9999 });
  }));
  return [...known.values()].sort((a, b) => String(a.number).localeCompare(String(b.number), undefined, { numeric: true }));
}
// A number with no chart row is typed by its first digit, the way the Sage
// chart is laid out (1 assets, 2 liabilities, 3 equity, 4 income, 5 cost, 6-7 expenses).
function guessType(number) {
  const d = String(number)[0];
  return d === "1" ? "Other Current Assets" : d === "2" ? "Other Current Liabilities" : d === "3" ? "Equity-doesn't close"
    : d === "4" ? "Income" : d === "5" ? "Cost of Sales" : "Expenses";
}

// Signed balance in the account's own terms: a debit-normal account grows with
// debits, a credit-normal one with credits.
const signed = (type, debit, credit) => normalSide(type) === "debit" ? debit - credit : credit - debit;

// One account's activity in a range with a running balance, opening balance
// from everything before `from`. `account` blank means every account with
// activity, one block each.
export function generalLedger(db, { from, to, account } = {}) {
  const entries = journal(db);
  const accounts = ledgerAccounts(db, entries).filter(a => !account || String(a.number) === String(account));
  const blocks = accounts.map(a => {
    const num = String(a.number);
    let opening = 0;
    const rows = [];
    entries.forEach(e => e.lines.forEach(l => {
      if (String(l.account) !== num) return;
      if (from && e.date < from) { opening += signed(a.type, l.debit, l.credit); return; }
      if (!inRange(e.date, from, to)) return;
      rows.push({ date: e.date, memo: l.memo ? `${e.memo}: ${l.memo}` : e.memo, party: e.party, source: e.source, debit: l.debit, credit: l.credit });
    }));
    let bal = round2(opening);
    rows.forEach(r => { bal = round2(bal + signed(a.type, r.debit, r.credit)); r.balance = bal; });
    return { account: a, opening: round2(opening), rows, debits: round2(sum(rows, r => r.debit)), credits: round2(sum(rows, r => r.credit)), closing: bal };
  }).filter(b => b.rows.length || Math.abs(b.opening) > 0.005);
  return { blocks, entries: entries.length };
}

// Debits and credits per account through `asOf`; the two columns must agree.
export function trialBalance(db, asOf) {
  const entries = throughDate(journal(db), asOf);
  const m = new Map();
  entries.forEach(e => e.lines.forEach(l => {
    const at = m.get(String(l.account)) || { debit: 0, credit: 0 };
    at.debit += l.debit; at.credit += l.credit; m.set(String(l.account), at);
  }));
  const rows = ledgerAccounts(db, entries).map(a => {
    const t = m.get(String(a.number)) || { debit: 0, credit: 0 };
    const net = round2(t.debit - t.credit);
    return { account: a, debit: net > 0 ? net : 0, credit: net < 0 ? -net : 0 };
  }).filter(r => r.debit > 0.005 || r.credit > 0.005);
  return { rows, debits: round2(sum(rows, r => r.debit)), credits: round2(sum(rows, r => r.credit)) };
}

// The standard income statement (Sage layout): every Income, Cost of Sales and
// Expenses account in the chart — zeros included, so the shape never changes —
// for the selected range and for the year to date at its end, each with its
// share of total revenues. Accrual basis: invoices count when issued and bills
// when entered, which is what the chart's A/R and A/P are for.
export function incomeStatement(db, from, to) {
  const entries = journal(db, { close: false });   // the close would zero the year it reports
  const end = to || entries[entries.length - 1]?.date || "";
  const ytdFrom = end ? end.slice(0, 4) + "-01-01" : "";
  const sumFor = (num, type, f, t) => {
    let d = 0, c = 0;
    entries.forEach(e => { if (inRange(e.date, f, t)) e.lines.forEach(l => { if (String(l.account) === String(num)) { d += l.debit; c += l.credit; } }); });
    return round2(signed(type, d, c));
  };
  const chart = ledgerAccounts(db, entries).filter(a => ["income", "cos", "expense"].includes(TYPE_GROUP[a.type]) && a.active !== false);
  // Only accounts with something in them: a zero line in both columns is left off.
  const section = group => chart.filter(a => TYPE_GROUP[a.type] === group)
    .map(a => ({ account: a, period: sumFor(a.number, a.type, from, to), ytd: sumFor(a.number, a.type, ytdFrom, end) }))
    .filter(r => Math.abs(r.period) > 0.005 || Math.abs(r.ytd) > 0.005);
  const revenues = section("income"), cos = section("cos"), expenses = section("expense");
  const tot = rows => ({ period: round2(sum(rows, r => r.period)), ytd: round2(sum(rows, r => r.ytd)) });
  const totRev = tot(revenues), totCos = tot(cos), totExp = tot(expenses);
  const gross = { period: round2(totRev.period - totCos.period), ytd: round2(totRev.ytd - totCos.ytd) };
  const net = { period: round2(gross.period - totExp.period), ytd: round2(gross.ytd - totExp.ytd) };
  const pct = (v, base) => (Math.abs(base) > 0.005 ? (v / base) * 100 : 0);
  return { revenues, cos, expenses, totRev, totCos, totExp, gross, net, ytdFrom, end, pct: { period: v => pct(v, totRev.period), ytd: v => pct(v, totRev.ytd) } };
}

// The income statement in any columns: [{ key, label, from, to }] → each section's rows with one value per
// column, the totals, gross profit and net income per column. An account with nothing in any column is left off.
// Used for the comparative layouts — this period against the same period last year, and month by month.
export function incomeStatementColumns(db, cols) {
  const entries = journal(db, { close: false });
  const chart = ledgerAccounts(db, entries).filter(a => ["income", "cos", "expense"].includes(TYPE_GROUP[a.type]) && a.active !== false);
  const sums = cols.map(c => {
    const m = new Map();
    entries.forEach(e => { if (inRange(e.date, c.from, c.to)) e.lines.forEach(l => {
      const k = String(l.account), at = m.get(k) || { d: 0, c: 0 }; at.d += l.debit; at.c += l.credit; m.set(k, at);
    }); });
    return m;
  });
  const value = (a, i) => { const x = sums[i].get(String(a.number)); return x ? round2(signed(a.type, x.d, x.c)) : 0; };
  const section = group => chart.filter(a => TYPE_GROUP[a.type] === group)
    .map(a => ({ account: a, values: cols.map((_, i) => value(a, i)) }))
    .filter(r => r.values.some(v => Math.abs(v) > 0.005));
  const revenues = section("income"), cos = section("cos"), expenses = section("expense");
  const tot = rows => cols.map((_, i) => round2(sum(rows, r => r.values[i])));
  const totRev = tot(revenues), totCos = tot(cos), totExp = tot(expenses);
  const gross = cols.map((_, i) => round2(totRev[i] - totCos[i]));
  const net = cols.map((_, i) => round2(gross[i] - totExp[i]));
  return { cols, revenues, cos, expenses, totRev, totCos, totExp, gross, net };
}

// The months a range covers, as income-statement columns: Jan 1 – Mar 15 → Jan, Feb, Mar (to the 15th).
export function monthColumns(from, to) {
  const out = [];
  if (!from || !to || from > to) return out;
  let y = Number(from.slice(0, 4)), m = Number(from.slice(5, 7));
  while (out.length < 36) {
    const first = `${y}-${String(m).padStart(2, "0")}-01`;
    const last = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
    out.push({ key: first.slice(0, 7), label: new Date(Date.UTC(y, m - 1, 15)).toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" }),
      from: first < from ? from : first, to: last > to ? to : last });
    if (last >= to) break;
    m++; if (m > 12) { m = 1; y++; }
  }
  return out;
}

// The same dates a year earlier (Feb 29 → Feb 28).
export function yearEarlier(iso) {
  if (!iso) return iso;
  const y = Number(iso.slice(0, 4)) - 1, md = iso.slice(5);
  return md === "02-29" ? `${y}-02-28` : `${y}-${md}`;
}

// Balance sheets side by side — [asOf, asOf, …] → one row per account with an amount per date (Schedule L wants
// the beginning and the end of the year). Sections, totals and net income per date.
export function balanceSheetColumns(db, dates) {
  const sheets = dates.map(d => balanceSheet(db, d));
  const chartOrder = new Map(ledgerAccounts(db, journal(db)).map((a, i) => [String(a.number), i]));
  const sections = BALANCE_SHEET_SECTIONS.map((sec, si) => {
    const byAcct = new Map();
    sheets.forEach((sh, i) => sh.sections[si].rows.forEach(r => {
      const k = String(r.account.number);
      if (!byAcct.has(k)) byAcct.set(k, { account: r.account, amounts: dates.map(() => 0) });
      byAcct.get(k).amounts[i] = r.amount;
    }));
    const order = [...byAcct.values()].sort((a, b) => (chartOrder.get(String(a.account.number)) ?? 1e9) - (chartOrder.get(String(b.account.number)) ?? 1e9));
    return { ...sec, rows: order, totals: sheets.map(sh => sh.sections[si].total) };
  });
  const pick = k => sheets.map(sh => sh[k]);
  return { dates, sections, totalAssets: pick("totalAssets"), totalLiabilities: pick("totalLiabilities"), totalCapital: pick("totalCapital"),
    totalLiabCap: pick("totalLiabCap"), netIncome: pick("netIncome"), balanced: sheets.every(sh => sh.balanced) };
}

// Statement of owner's equity for a range: capital at the start (the balance sheet's Total Capital the day
// before), the period's net income, what owners put in (contributions to equity accounts that don't close),
// what they took out (distributions / draws — equity that closes at year-end), and any other entry straight to
// equity (retained earnings, beginning balance equity) — adding up to capital at the end, which must equal the
// balance sheet's Total Capital that day (`ties`). Year-end closing entries move amounts between equity accounts
// only, so they're left out of the activity.
export function ownersEquity(db, from, to) {
  const dayBefore = iso => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };
  const end = to || todayISO();
  const startDate = from ? dayBefore(from) : "";
  const beginning = startDate ? balanceSheet(db, startDate).totalCapital : 0;
  const ending = balanceSheet(db, end).totalCapital;
  const entries = journal(db, { close: false }).filter(e => inRange(e.date, from, end));
  const accounts = ledgerAccounts(db, journal(db));
  const typeOf = new Map(accounts.map(a => [String(a.number), a]));
  const move = new Map();
  let netIncome = 0;
  entries.forEach(e => e.lines.forEach(l => {
    const a = typeOf.get(String(l.account)); if (!a) return;
    const g = TYPE_GROUP[a.type];
    if (["income", "cos", "expense"].includes(g)) netIncome += l.credit - l.debit;
    else if (g === "equity") move.set(String(a.number), (move.get(String(a.number)) || 0) + l.credit - l.debit);
  }));
  const rows = [...move.entries()].map(([num, v]) => ({ account: typeOf.get(num), amount: round2(v) })).filter(r => Math.abs(r.amount) > 0.005);
  const kind = r => r.account.type === "Equity-gets closed" ? "distributions" : r.account.type === "Equity-doesn't close" && !/beginning balance/i.test(r.account.name || "") ? "contributions" : "other";
  const part = k => rows.filter(r => kind(r) === k);
  const total = rs => round2(sum(rs, r => r.amount));
  const contributions = part("contributions"), distributions = part("distributions"), other = part("other");
  netIncome = round2(netIncome);
  const computed = round2(beginning + netIncome + total(rows));
  return { from: from || "", to: end, startDate, beginning, netIncome, contributions, distributions, other,
    totalContributions: total(contributions), totalDistributions: total(distributions), totalOther: total(other),
    ending, computed, ties: Math.abs(computed - ending) < 0.01 };
}

// Balance sheet as of a date, in the Sage layout: Current Assets · Property and
// Equipment · Total Assets; Current Liabilities · Long-Term Liabilities · Total
// Liabilities; Capital — the equity accounts, Retained Earnings as closed, and
// the income not yet closed as one Net Income line — and Total Liabilities &
// Capital. Every figure is on the account's own side (an asset positive when
// debit, a liability positive when credit); zero accounts are left off.
export const BALANCE_SHEET_SECTIONS = [
  { key: "currentAssets", label: "Current Assets", side: "assets", types: ["Cash", "Accounts Receivable", "Inventory", "Other Current Assets"] },
  { key: "fixedAssets", label: "Property and Equipment", side: "assets", types: ["Fixed Assets", "Accumulated Depreciation"] },
  { key: "currentLiabilities", label: "Current Liabilities", side: "liabilities", types: ["Accounts Payable", "Other Current Liabilities"] },
  { key: "longTermLiabilities", label: "Long-Term Liabilities", side: "liabilities", types: ["Long Term Liabilities"] },
  { key: "capital", label: "Capital", side: "capital", types: ["Equity-doesn't close", "Equity-Retained Earnings", "Equity-gets closed"] },
];
export function balanceSheet(db, asOf) {
  const entries = throughDate(journal(db), asOf);
  const m = new Map();
  entries.forEach(e => e.lines.forEach(l => {
    const at = m.get(String(l.account)) || { debit: 0, credit: 0 };
    at.debit += l.debit; at.credit += l.credit; m.set(String(l.account), at);
  }));
  const accounts = ledgerAccounts(db, entries);
  const balanceOf = a => { const t = m.get(String(a.number)) || { debit: 0, credit: 0 }; return round2(signed(a.type, t.debit, t.credit)); };
  const sections = BALANCE_SHEET_SECTIONS.map(sec => {
    const rows = accounts.filter(a => sec.types.includes(a.type)).map(a => ({ account: a, amount: balanceOf(a) })).filter(r => Math.abs(r.amount) > 0.005);
    return { ...sec, rows, total: round2(sum(rows, r => r.amount)) };
  });
  // Income, cost and expense balances still open — the current year's result.
  const netIncome = round2(sum(accounts.filter(a => ["income", "cos", "expense"].includes(TYPE_GROUP[a.type])), a => {
    const t = m.get(String(a.number)) || { debit: 0, credit: 0 }; return t.credit - t.debit;
  }));
  const by = side => sections.filter(s => s.side === side);
  const totalAssets = round2(sum(by("assets"), s => s.total));
  const totalLiabilities = round2(sum(by("liabilities"), s => s.total));
  const capital = sections.find(s => s.key === "capital");
  const totalCapital = round2(capital.total + netIncome);
  const totalLiabCap = round2(totalLiabilities + totalCapital);
  return { asOf, sections, netIncome, totalAssets, totalLiabilities, totalCapital, totalLiabCap, balanced: Math.abs(totalAssets - totalLiabCap) < 0.01 };
}

// 1099 vendor report for a calendar year: every vendor marked 1099-NEC or
// 1099-MISC, with the cash paid to them that year — bill payments, and expense
// entries whose payee is that vendor's name — one line per payment, the total,
// and whether the year's reporting threshold was met.
// The 1099-NEC / 1099-MISC threshold is set by the year the payments were made
// in: $600 through 2025, $2,000 from 2026 (One Big Beautiful Bill Act §70433).
// From 2027 the IRS indexes it for inflation — add each year's figure here
// when the IRS publishes it; a year not listed uses the latest one.
const TEN99_LIMITS = { 2026: 2000 };
export function ten99Limit(year) {
  const y = parseInt(year, 10);
  if (!(y >= 2026)) return 600;
  const known = Object.keys(TEN99_LIMITS).map(Number).filter(k => k <= y).sort((a, b) => b - a);
  return TEN99_LIMITS[known[0]];
}
export function vendor1099(db, year) {
  const y = String(year);
  const limit = ten99Limit(y);
  const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const vendors = db.contacts.filter(c => c.type === "vendor" && (c.ten99 === "nec" || c.ten99 === "misc"));
  // Paid by card is not the payer's to report — the card company reports it on
  // a 1099-K — so a payment made by credit card, or from a company card's
  // account, is left out.
  const cardAccts = new Set((accountSettings(db.settings).cards || []).map(c => String(c.account)));
  const byCard = x => x.method === "Credit Card" || cardAccts.has(String(x.cashAccount || ""));
  const rows = vendors.map(v => {
    const lines = [];
    db.bills.filter(b => b.vendorId === v.id).forEach(b => (b.payments || []).forEach(p => {
      if (!p.date || !p.date.startsWith(y) || p.method === CREDIT_METHOD || byCard(p)) return;
      const amount = Number(p.amount) || 0;
      if (Math.abs(amount) > 0.005) lines.push({ date: p.date, ref: p.ref || "", bill: b.number, amount });
    }));
    db.expenses.forEach(e => {
      if (!e.date || !e.date.startsWith(y) || norm(e.vendor) !== norm(v.name) || byCard(e)) return;
      lines.push({ date: e.date, ref: e.method || "", bill: "expense", amount: Number(e.amount) || 0 });
    });
    lines.sort((a, b) => a.date.localeCompare(b.date) || a.ref.localeCompare(b.ref, undefined, { numeric: true }));
    const total = round2(sum(lines, l => l.amount));
    return { vendor: v, lines, total, limitMet: total >= limit - 0.005 };
  }).filter(r => r.total > 0.005) // a vendor paid nothing in the year gets no 1099, so it is not listed
    .sort((a, b) => (a.vendor.code || a.vendor.name).localeCompare(b.vendor.code || b.vendor.name, undefined, { sensitivity: "base" }));
  return { year: y, limit, rows, total: round2(sum(rows, r => r.total)) };
}

export { accountByNumber, accountsOfType };
