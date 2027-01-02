// Book depreciation for the fixed asset register (migration 048).
//
// Straight line, monthly: the depreciable base is (cost − salvage) × business-use %, spread evenly over the life in
// months, starting with the month the asset was placed in service (a full month for that month — the simple
// convention; the CPA's tax depreciation is recorded separately, per year, as they decide it). It stops at the
// month the asset is disposed of, and never goes past the base. Method "none" (land, say) is never depreciated.
//
// Posting: Fixed Assets → Post Depreciation writes one journal entry through a date — Dr each asset's expense
// account, Cr its accumulated depreciation — for whatever is due and not yet posted. Each line carries the
// asset's id, so what's posted is read back from the journal and posting again only adds the difference.
import { round2 } from "./ledger.js";

const monthIndex = iso => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
const dayBefore = iso => { const d = new Date(iso + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() - 1); return d.toISOString().slice(0, 10); };

export const depreciableBase = a => round2(Math.max(0, (Number(a.cost) || 0) - (Number(a.salvage) || 0)) * ((a.businessUsePct ?? 100) / 100));
export const monthlyDepreciation = a => (a.method === "none" || !(a.lifeMonths > 0)) ? 0 : round2(depreciableBase(a) / a.lifeMonths);

// Accumulated book depreciation through a date (inclusive).
export function accumulatedThrough(a, date) {
  if (!date || a.method === "none" || !a.inService || !(a.lifeMonths > 0) || date < a.inService) return 0;
  const end = a.disposed && a.disposed < date ? a.disposed : date;
  const months = monthIndex(end) - monthIndex(a.inService) + 1;
  if (months <= 0) return 0;
  if (months >= a.lifeMonths) return depreciableBase(a);
  return Math.min(depreciableBase(a), round2(monthlyDepreciation(a) * months));
}
export const depreciationBetween = (a, from, to) => round2(accumulatedThrough(a, to) - (from ? accumulatedThrough(a, dayBefore(from)) : 0));

// What the journal already holds for an asset, through a date: its lines' credits less debits on its accumulated
// depreciation account.
export function postedThrough(db, a, date) {
  let t = 0;
  (db.journalEntries || []).forEach(j => { if (!date || j.date <= date) (j.lines || []).forEach(l => {
    if (l.assetId === a.id && String(l.account) === String(a.accumAccount)) t += (Number(l.credit) || 0) - (Number(l.debit) || 0);
  }); });
  return round2(t);
}

// The entry that brings every asset up to date through `through`: [{ asset, due }] and the journal lines.
export function depreciationPlan(db, through, uid) {
  const rows = (db.fixedAssets || []).map(a => ({ asset: a, due: round2(accumulatedThrough(a, through) - postedThrough(db, a, null)) }))
    .filter(r => Math.abs(r.due) > 0.005);
  const lines = rows.flatMap(({ asset: a, due }) => [
    { id: uid(), account: String(a.expenseAccount), desc: `Depreciation — ${a.name}`, debit: due > 0 ? due : 0, credit: due < 0 ? -due : 0, assetId: a.id },
    { id: uid(), account: String(a.accumAccount), desc: `Depreciation — ${a.name}`, debit: due < 0 ? -due : 0, credit: due > 0 ? due : 0, assetId: a.id },
  ]);
  return { rows, lines, total: round2(rows.reduce((s, r) => s + r.due, 0)) };
}

// The depreciation schedule for a range: per asset, cost, accumulated at the start, this period's depreciation, any
// disposal, accumulated and net book value at the end, and the tax depreciation the CPA recorded for the year.
export function depreciationSchedule(db, from, to) {
  const year = (to || "").slice(0, 4);
  const rows = (db.fixedAssets || [])
    .filter(a => !a.inService || a.inService <= to || (a.acquired && a.acquired <= to))
    .filter(a => !a.disposed || !from || a.disposed >= from)
    .map(a => {
      const start = from ? accumulatedThrough(a, dayBefore(from)) : 0;
      const period = depreciationBetween(a, from, to);
      const end = round2(start + period);
      const disposedInPeriod = !!a.disposed && (!from || a.disposed >= from) && a.disposed <= to;
      return { asset: a, cost: round2(Number(a.cost) || 0), start, period, end, nbv: round2((Number(a.cost) || 0) - end),
        posted: postedThrough(db, a, to), disposedInPeriod, tax: round2(Number((a.taxDepreciation || {})[year]) || 0) };
    })
    .sort((x, y) => (x.asset.inService || "").localeCompare(y.asset.inService || "") || x.asset.name.localeCompare(y.asset.name));
  const t = k => round2(rows.reduce((s, r) => s + r[k], 0));
  return { year, rows, totals: { cost: t("cost"), start: t("start"), period: t("period"), end: t("end"), nbv: t("nbv"), posted: t("posted"), tax: t("tax") },
    unposted: round2(t("end") - t("posted")) };
}
