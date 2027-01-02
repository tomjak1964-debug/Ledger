// Book-to-tax adjustments (the return's Schedule M-1) — a starting point for the CPA, not a tax computation.
//
// Accounts are tagged with how the return treats them (settings.accounts.taxTags: { "<account>": "<tag>" }):
//   meals50    — business meals: half is not deductible
//   entertain  — entertainment: not deductible
//   penalties  — fines and penalties: not deductible
//   lifeIns    — life insurance on an officer / owner: not deductible
//   political  — political contributions and lobbying: not deductible
//   incomeTax  — federal income tax: not deductible
//   charity    — charitable contributions: not deducted by the business; passed to the owners as a separate item
// Depreciation: the book depreciation posted for the year (what net income holds) against the tax figure the CPA
// recorded on each asset in the fixed asset register.
import { incomeStatementColumns } from "./gl.js";
import { depreciationSchedule } from "./depreciation.js";
import { accountSettings } from "./accounts.js";
import { round2 } from "./ledger.js";

export const TAX_TAGS = [
  { key: "meals50", label: "Meals — 50% deductible", share: 0.5 },
  { key: "entertain", label: "Entertainment — not deductible", share: 1 },
  { key: "penalties", label: "Fines and penalties — not deductible", share: 1 },
  { key: "lifeIns", label: "Officer life insurance — not deductible", share: 1 },
  { key: "political", label: "Political / lobbying — not deductible", share: 1 },
  { key: "incomeTax", label: "Federal income tax — not deductible", share: 1 },
  { key: "charity", label: "Charitable contributions — separately stated", share: 1, separate: true },
];
const TAG = Object.fromEntries(TAX_TAGS.map(t => [t.key, t]));

export function bookToTax(db, from, to) {
  const tags = accountSettings(db.settings).taxTags || {};
  const is = incomeStatementColumns(db, [{ from, to }]);
  const netIncome = is.net[0];
  const expenseRows = [...is.cos, ...is.expenses];
  const addBacks = [], separate = [];
  expenseRows.forEach(r => {
    const t = TAG[tags[String(r.account.number)]];
    if (!t) return;
    const amount = round2(r.values[0] * t.share);
    if (Math.abs(amount) < 0.005) return;
    (t.separate ? separate : addBacks).push({ account: r.account, tag: t, booked: r.values[0], amount });
  });
  const dep = depreciationSchedule(db, from, to);
  const assetsWithTax = dep.rows.filter(x => Object.prototype.hasOwnProperty.call(x.asset.taxDepreciation || {}, dep.year));
  // Book depreciation is what's in net income: the posted entries (lines naming an asset) dated in the range — not
  // the schedule's figure, which may not be posted yet.
  let posted = 0;
  (db.journalEntries || []).forEach(j => { if (j.date >= from && j.date <= to) (j.lines || []).forEach(l => {
    const a = (db.fixedAssets || []).find(x => x.id === l.assetId);
    if (a && String(l.account) === String(a.expenseAccount)) posted += (Number(l.debit) || 0) - (Number(l.credit) || 0);
  }); });
  posted = round2(posted);
  const depreciation = { book: posted, schedule: dep.totals.period, tax: dep.totals.tax, difference: round2(posted - dep.totals.tax),
    assets: dep.rows.length, recorded: assetsWithTax.length };
  const totalAddBacks = round2(addBacks.reduce((s, x) => s + x.amount, 0));
  const totalSeparate = round2(separate.reduce((s, x) => s + x.amount, 0));
  // Charitable gifts booked as an expense come back out of ordinary income and are passed through on their own.
  const estimate = round2(netIncome + totalAddBacks + depreciation.difference + totalSeparate);
  const untagged = expenseRows.filter(r => !tags[String(r.account.number)] && /meal|entertain|penalt|fine|life ins|donat|charit|politic|lobby/i.test(r.account.name || ""))
    .map(r => r.account);
  return { netIncome, addBacks, totalAddBacks, separate, totalSeparate, depreciation, estimate, untagged, year: dep.year };
}
