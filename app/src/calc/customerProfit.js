// Profit by customer for a range: each customer's revenue from the ledger (the income-account side of their invoices
// and receipts, so it follows the cash / accrual basis and leaves sales tax out), against the direct costs of their
// jobs dated in the range (bills, expenses, time, journal lines and manual costs tagged to the job — the same items
// Job Costing adds up), giving gross profit and margin per customer. Overhead that isn't on a job isn't spread.
import { journal } from "./gl.js";
import { accountsOfType, TYPE_GROUP } from "./accounts.js";
import { jobCostItems } from "./jobs.js";
import { round2 } from "./ledger.js";
import { COST_CATEGORIES } from "./jobs.js";

const inRange = (d, from, to) => !!d && (!from || d >= from) && (!to || d <= to);

export function profitByCustomer(db, from, to) {
  const income = new Set(accountsOfType(db, null).filter(a => TYPE_GROUP[a.type] === "income").map(a => String(a.number)));
  const invOfPayment = new Map();
  db.invoices.forEach(inv => (inv.payments || []).forEach(p => invOfPayment.set(p.id, inv)));
  const invById = new Map(db.invoices.map(i => [i.id, i]));
  const rows = new Map();
  const at = id => { if (!rows.has(id)) rows.set(id, { customerId: id, revenue: 0, cost: 0, byCat: {}, jobs: new Set() }); return rows.get(id); };
  // Revenue: income-account lines of entries that come from a customer's invoice or receipt.
  journal(db, { close: false }).forEach(e => {
    if (!inRange(e.date, from, to)) return;
    const src = e.source || {};
    const inv = src.type === "receipt" ? invOfPayment.get(src.id) : (src.type === "invoice" || src.type === "credit") ? invById.get(src.id) : null;
    if (!inv) return;
    const amt = e.lines.filter(l => income.has(String(l.account))).reduce((s, l) => s + l.credit - l.debit, 0);
    if (Math.abs(amt) > 0.005) at(inv.customerId || "").revenue += amt;
  });
  // Direct costs: every job-cost item on the customer's sales orders dated in the range.
  db.salesOrders.forEach(so => {
    const items = jobCostItems(db, so).filter(i => inRange(i.date, from, to));
    if (!items.length) return;
    const r = at(so.customerId || "");
    r.jobs.add(so.id);
    items.forEach(i => { r.cost += i.amount; r.byCat[i.category] = (r.byCat[i.category] || 0) + i.amount; });
  });
  const name = id => db.contacts.find(c => c.id === id)?.name || "No customer";
  const material = r => COST_CATEGORIES.filter(c => c.material).reduce((s, c) => s + (r.byCat[c.key] || 0), 0);
  const out = [...rows.values()].map(r => {
    const revenue = round2(r.revenue), cost = round2(r.cost), profit = round2(revenue - cost);
    return { customerId: r.customerId, customer: name(r.customerId), revenue, material: round2(material(r)), labor: round2(r.byCat.labor || 0),
      other: round2(cost - material(r) - (r.byCat.labor || 0)), cost, profit, margin: revenue > 0.005 ? round2(profit / revenue * 100) : null, jobs: r.jobs.size };
  }).filter(r => Math.abs(r.revenue) > 0.005 || Math.abs(r.cost) > 0.005);
  const t = k => round2(out.reduce((s, r) => s + r[k], 0));
  const totals = { revenue: t("revenue"), material: t("material"), labor: t("labor"), other: t("other"), cost: t("cost"), profit: t("profit") };
  totals.margin = totals.revenue > 0.005 ? round2(totals.profit / totals.revenue * 100) : null;
  return { rows: out, totals };
}
