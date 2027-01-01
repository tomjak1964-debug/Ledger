import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePayrollSummary, payrollEntry, alreadyBooked, isPayrollBankLine, PAYROLL_REF } from "../src/lib/payroll.js";

// Made up, in ADP's Payroll Summary layout.
const sheet = [
  ["Company: Example Co"], ["Report: Payroll Summary"], ["Check Dates From: 3/02/2026"], ["To: 4/01/2026"],
  ["Pay Frequency", "Department", "Check Date", "Name", "Hours", "Total Paid", "Tax Withheld", "Deductions", "Net Pay", "Payment Details/Check No", "Employer Liability", "Total Expenses"],
  ["Monthly", "", "04/01/2026 ", "Doe, Jane", 0, 5000, 1200.5, 0, 3799.5, "DD", 400.25, 5400.25],
  ["Monthly", "", "04/01/2026 ", "Roe, Sam", 80, 3000, 600, 150, 2250, "1001", 240, 3240],
  ["Monthly", "", "03/02/2026 ", "Doe, Jane", 0, 5000, 1200.5, 0, 3799.5, "DD", 400.25, 5400.25],
  ["Company Totals and Count :  3"], ["", "", "", "", 80, 13000, 3001, 150, 9849, "", 1040.5, 14040.5],
];

test("payroll summary: runs by check date, employees added up, totals lines ignored", () => {
  const { runs, problems } = parsePayrollSummary(sheet);
  assert.deepEqual(problems, []);
  assert.deepEqual(runs.map(r => r.date), ["2026-03-02", "2026-04-01"]);
  const apr = runs[1];
  assert.equal(apr.employees, 2);
  assert.equal(apr.gross, 8000); assert.equal(apr.tax, 1800.5); assert.equal(apr.deductions, 150);
  assert.equal(apr.net, 6049.5); assert.equal(apr.employer, 640.25); assert.equal(apr.taxDebit, 2440.75);
});

test("payroll summary: a row that doesn't add up is reported; a file that isn't one is refused", () => {
  const bad = sheet.map(r => r.slice()); bad[5][8] = 3700;
  assert.match(parsePayrollSummary(bad).problems[0], /isn't the Net Pay/);
  assert.throws(() => parsePayrollSummary([["Date", "Amount"], ["1/1/2026", 5]]), /Payroll Summary/);
});

test("payroll entry: gross to wages, employer share to payroll tax, two checking lines for the two bank debits", () => {
  let n = 0; const uid = () => "id" + n++;
  const run = parsePayrollSummary(sheet).runs[1];
  const e = payrollEntry(run, { wages: "6000", taxes: "6100", cash: "1020", deductions: "2390" }, uid);
  assert.equal(e.ref, PAYROLL_REF);
  const by = (a, side) => e.lines.filter(l => l.account === a).map(l => l[side]);
  assert.deepEqual(by("6000", "debit"), [8000]);
  assert.deepEqual(by("6100", "debit"), [640.25]);
  assert.deepEqual(by("1020", "credit"), [6049.5, 2440.75]);
  assert.deepEqual(by("2390", "credit"), [150]);
  const dr = e.lines.reduce((s, l) => s + (Number(l.debit) || 0), 0), cr = e.lines.reduce((s, l) => s + (Number(l.credit) || 0), 0);
  assert.equal(Math.round(dr * 100), Math.round(cr * 100));
});

test("already booked: an entry for the date, or the bank debits booked another way within a few days", () => {
  const run = parsePayrollSummary(sheet).runs[0];
  assert.equal(alreadyBooked({ journalEntries: [] }, run, []), null);
  assert.equal(alreadyBooked({ journalEntries: [{ ref: PAYROLL_REF, date: "2026-03-02" }] }, run, []).how, "entry");
  const reg = [{ date: "2026-03-03", amount: -3799.5 }];
  assert.equal(alreadyBooked({ journalEntries: [] }, run, reg).how, "bank");
});

test("payroll bank lines are recognised; ADP's fee is not payroll", () => {
  assert.ok(isPayrollBankLine("Corporate ACH ADP Tax ADP Tax K7Qoq 052605A01"));
  assert.ok(isPayrollBankLine("Corporate ACH Wage Pay 0002614"));
  assert.ok(!isPayrollBankLine("Corporate ACH ADP Fees 00026"));
  assert.ok(!isPayrollBankLine("Costco Wholesale"));
});
