// Payroll from ADP's "Payroll Summary" report (xlsx or csv): one row per employee per check date —
//   Pay Frequency · Department · Check Date · Name · Hours · Total Paid · Tax Withheld · Deductions · Net Pay ·
//   Payment Details/Check No · Employer Liability · Total Expenses
// with title lines above the heading and total lines below it.
//
// Each payroll leaves the bank as two debits on the check date (or a day after): "Wage Pay" — the net pay — and
// "ADP Tax" — the employees' tax withheld plus the employer's payroll taxes, which ADP files and pays. So one
// payroll is booked as one journal entry:
//   Dr Wages Expense            gross pay (Total Paid)
//   Dr Payroll Tax Expense      employer liability
//     Cr Checking  net pay                      ← matches the Wage Pay line
//     Cr Checking  tax withheld + employer      ← matches the ADP Tax line
//     Cr Deductions payable  deductions, if any (401k etc. — paid on separately)
// Both checking lines are separate register items, so a bank statement clears each against its own bank line.
// In 2026 the ADP Tax debits went to 2380 Income Taxes Payable instead, leaving real cost off the income
// statement — this is the way to book them.
import { round2 } from "../calc/ledger.js";

const HEAD = {
  date: /check\s*date/i, name: /^name$/i, gross: /total\s*paid|gross/i, tax: /tax(es)?\s*withheld/i, ded: /deductions?/i,
  net: /net\s*pay/i, employer: /employer\s*(liability|tax)/i, total: /total\s*expense/i, detail: /payment\s*details|check\s*no/i,
};
const num = v => { if (v == null || v === "") return 0; if (typeof v === "number") return v; const s = String(v).replace(/[$,\s]/g, ""); const neg = /^\(.*\)$/.test(s); const n = Number(s.replace(/[()]/g, "")); return isNaN(n) ? NaN : neg ? -n : n; };
function isoDate(v) {
  if (v instanceof Date) return `${v.getUTCFullYear()}-${String(v.getUTCMonth() + 1).padStart(2, "0")}-${String(v.getUTCDate()).padStart(2, "0")}`;
  const s = String(v ?? "").trim();
  let m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) return `${m[3].length === 2 ? "20" + m[3] : m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : "";
}

// Rows (arrays of cells) → { runs: [{ date, employees, gross, tax, deductions, net, employer, total, people[] }], problems[] }.
// A run is one check date; several employees on one date add up into it.
export function parsePayrollSummary(rows) {
  const hi = rows.findIndex(r => (r || []).some(c => HEAD.date.test(String(c ?? ""))) && (r || []).some(c => HEAD.net.test(String(c ?? ""))));
  if (hi < 0) throw new Error("This doesn't look like ADP's Payroll Summary — no Check Date / Net Pay heading row.");
  const col = {};
  rows[hi].forEach((c, i) => { const t = String(c ?? "").trim(); Object.entries(HEAD).forEach(([k, re]) => { if (col[k] == null && re.test(t)) col[k] = i; }); });
  ["date", "gross", "tax", "net", "employer"].forEach(k => { if (col[k] == null) throw new Error(`The Payroll Summary has no "${k === "gross" ? "Total Paid" : k === "tax" ? "Tax Withheld" : k === "employer" ? "Employer Liability" : k === "net" ? "Net Pay" : "Check Date"}" column.`); });
  const byDate = new Map(), problems = [];
  rows.slice(hi + 1).forEach((r, i) => {
    const date = isoDate(r?.[col.date]);
    if (!date) return;                                   // total and blank lines carry no check date
    const p = { name: String(r[col.name] ?? "").trim(), gross: num(r[col.gross]), tax: num(r[col.tax]), deductions: col.ded != null ? num(r[col.ded]) : 0,
      net: num(r[col.net]), employer: num(r[col.employer]), detail: col.detail != null ? String(r[col.detail] ?? "").trim() : "" };
    if ([p.gross, p.tax, p.deductions, p.net, p.employer].some(isNaN)) { problems.push(`Row ${hi + i + 2}: a figure isn't a number`); return; }
    if (Math.abs(round2(p.gross - p.tax - p.deductions) - p.net) > 0.015)
      problems.push(`${date} ${p.name}: Total Paid − Tax Withheld − Deductions (${round2(p.gross - p.tax - p.deductions).toFixed(2)}) isn't the Net Pay (${p.net.toFixed(2)})`);
    const run = byDate.get(date) || { date, people: [] };
    run.people.push(p);
    byDate.set(date, run);
  });
  const runs = [...byDate.values()].map(r => {
    const t = k => round2(r.people.reduce((s, p) => s + p[k], 0));
    const gross = t("gross"), tax = t("tax"), deductions = t("deductions"), net = t("net"), employer = t("employer");
    return { date: r.date, people: r.people, employees: r.people.length, gross, tax, deductions, net, employer, taxDebit: round2(tax + employer), total: round2(gross + employer) };
  }).sort((a, b) => a.date.localeCompare(b.date));
  if (!runs.length) problems.push("No payroll rows with a check date were found.");
  return { runs, problems };
}

// The journal entry for one run. accounts: { wages, taxes, cash, deductions }.
export function payrollEntry(run, accounts, uid) {
  const line = (account, desc, debit, credit) => ({ id: uid(), account: String(account), desc, debit: debit ? round2(debit) : "", credit: credit ? round2(credit) : "" });
  const who = run.employees === 1 ? run.people[0].name : `${run.employees} employees`;
  const lines = [
    line(accounts.wages, `Gross pay — ${who}`, run.gross, 0),
    ...(run.employer ? [line(accounts.taxes, "Employer payroll taxes", run.employer, 0)] : []),
    line(accounts.cash, "Wage Pay — net pay", 0, run.net),
    ...(run.taxDebit ? [line(accounts.cash, "ADP Tax — withheld + employer taxes", 0, run.taxDebit)] : []),
    ...(run.deductions ? [line(accounts.deductions, "Payroll deductions withheld", 0, run.deductions)] : []),
  ];
  return { date: run.date, ref: PAYROLL_REF, memo: `Payroll ${run.date} — ADP · ${who}`, lines };
}
export const PAYROLL_REF = "ADP Payroll";

// Is this payroll already in the books? A payroll entry for the date, or the bank debits booked another way (as
// in 2026: Wage Pay as an expense, ADP Tax as an entry) within a few days. register: cashRegister(db, cash).
export function alreadyBooked(db, run, register) {
  const near = d => Math.abs((new Date(d) - new Date(run.date)) / 86400000) <= 5;
  const entry = (db.journalEntries || []).find(j => j.ref === PAYROLL_REF && j.date === run.date);
  if (entry) return { how: "entry", entry };
  const netHit = register.find(it => near(it.date) && Math.abs(it.amount + run.net) < 0.005);
  const taxHit = run.taxDebit ? register.find(it => near(it.date) && Math.abs(it.amount + run.taxDebit) < 0.005) : null;
  if (netHit || taxHit) return { how: "bank", items: [netHit, taxHit].filter(Boolean) };
  return null;
}

// A bank line that is a payroll debit — booked by importing the Payroll Summary, never posted by hand or by a
// remembered rule (that rule is how 2026's ADP Tax ended up in 2380).
export const isPayrollBankLine = desc => /\b(ADP\s+TAX|WAGE\s+PAY|PAYROLL)\b/i.test(String(desc || "")) && !/\bFEES?\b/i.test(String(desc || ""));
