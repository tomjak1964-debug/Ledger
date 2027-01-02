// Budgets (migration 049) and Budget vs Actual.
//
// A budget is twelve monthly amounts per income / cost / expense account for a fiscal year, each on the account's
// own side (revenue and expenses both positive). A range that covers part of a month takes that share of the
// month's budget by days, so a report for Jan 1 – Mar 15 carries half of March.
import { accountSettings, TYPE_GROUP, accountsOfType } from "./accounts.js";
import { incomeStatementColumns } from "./gl.js";
import { round2 } from "./ledger.js";

const iso = d => d.toISOString().slice(0, 10);
const days = (a, b) => Math.round((new Date(b + "T00:00:00Z") - new Date(a + "T00:00:00Z")) / 86400000) + 1;

// The twelve months of the fiscal year named by the calendar year it ends in.
export function fiscalMonths(db, year) {
  const endM = accountSettings(db.settings).fiscalYearEndMonth || 12;
  const out = [];
  for (let i = 0; i < 12; i++) {
    const m0 = endM - 11 + i;                 // months before Jan go into the prior calendar year
    const first = new Date(Date.UTC(Number(year), m0 - 1, 1)), last = new Date(Date.UTC(Number(year), m0, 0));
    out.push({ key: iso(first).slice(0, 7), from: iso(first), to: iso(last),
      label: first.toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" }) });
  }
  return out;
}

// The budget for one account over a range, prorated by days for partial months.
export function budgetBetween(db, account, from, to) {
  let t = 0;
  (db.budgets || []).filter(b => String(b.account) === String(account)).forEach(b => {
    fiscalMonths(db, b.year).forEach((m, i) => {
      const a = from && from > m.from ? from : m.from, z = to && to < m.to ? to : m.to;
      if (a > z) return;
      t += (Number(b.months[i]) || 0) * days(a, z) / days(m.from, m.to);
    });
  });
  return round2(t);
}

// Actual against budget for a range: each account with either, grouped as on the income statement, with totals,
// gross profit and net income. `favorable` is whether the difference helps profit — more revenue, less cost.
export function budgetVsActual(db, from, to) {
  const actual = incomeStatementColumns(db, [{ from, to }]);
  const actualOf = new Map([...actual.revenues, ...actual.cos, ...actual.expenses].map(r => [String(r.account.number), r.values[0]]));
  const budgeted = new Set((db.budgets || []).map(b => String(b.account)));
  const chart = accountsOfType(db, null).filter(a => ["income", "cos", "expense"].includes(TYPE_GROUP[a.type]));
  const row = a => {
    const act = actualOf.get(String(a.number)) || 0, bud = budgetBetween(db, a.number, from, to);
    const diff = round2(act - bud), income = TYPE_GROUP[a.type] === "income";
    return { account: a, actual: act, budget: bud, diff, pct: Math.abs(bud) > 0.005 ? round2((act / bud) * 100) : null, favorable: income ? diff >= 0 : diff <= 0 };
  };
  const section = g => chart.filter(a => TYPE_GROUP[a.type] === g && (actualOf.has(String(a.number)) || budgeted.has(String(a.number))))
    .map(row).filter(r => Math.abs(r.actual) > 0.005 || Math.abs(r.budget) > 0.005);
  const revenues = section("income"), cos = section("cos"), expenses = section("expense");
  const tot = rows => ({ actual: round2(rows.reduce((s, r) => s + r.actual, 0)), budget: round2(rows.reduce((s, r) => s + r.budget, 0)) });
  const totRev = tot(revenues), totCos = tot(cos), totExp = tot(expenses);
  const sub = (a, b) => ({ actual: round2(a.actual - b.actual), budget: round2(a.budget - b.budget) });
  const gross = sub(totRev, totCos), net = sub(gross, totExp);
  return { revenues, cos, expenses, totRev, totCos, totExp, gross, net };
}

// Last year's actuals by month for each account — what "Fill from last year" starts a budget from.
export function actualsByMonth(db, year) {
  const months = fiscalMonths(db, year);
  const r = incomeStatementColumns(db, months);
  return new Map([...r.revenues, ...r.cos, ...r.expenses].map(x => [String(x.account.number), x.values]));
}
