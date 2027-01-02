// Fixed asset register (migration 048, calc/depreciation.js): what the business owns that lasts — equipment,
// vehicles, computers, furniture, improvements — with its cost, book depreciation (straight line, monthly) and net
// book value; Post Depreciation books what's due as one journal entry. The tax depreciation the CPA takes is
// recorded per year on each asset (they decide it; Ledger only keeps it).
import { useState } from "react";
import { uid, money, fmtDate, todayISO, isoDate } from "../lib/helpers.js";
import { round2 } from "../calc/ledger.js";
import { accumulatedThrough, monthlyDepreciation, depreciableBase, depreciationPlan, postedThrough } from "../calc/depreciation.js";
import { accountLabel, accountSettings } from "../calc/accounts.js";
import AccountSelect from "../components/AccountSelect.jsx";
import { Ico, ICONS, Empty, Modal, Field, SortTh, useTableSort, ActionMenu, MenuItem, AutoTextarea } from "../components/ui.jsx";
import { downloadCSV } from "../components/reportKit.jsx";

const CATEGORIES = ["Machinery & equipment", "Vehicles", "Computers & electronics", "Furniture & fixtures", "Software", "Leasehold improvements", "Buildings", "Land", "Other"];
// Typical book lives (years) — a starting point; the CPA's schedule governs tax.
const LIFE = { "Machinery & equipment": 7, "Vehicles": 5, "Computers & electronics": 5, "Furniture & fixtures": 7, "Software": 3, "Leasehold improvements": 15, "Buildings": 39, "Other": 7 };
const byNumber = (db, n) => (db.accounts || []).some(a => String(a.number) === n) ? n : "";
const monthEnd = iso => { const [y, m] = iso.split("-").map(Number); return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10); };

export default function FixedAssetsView({ db, actions, toast, readOnly }) {
  const assets = db.fixedAssets || [];
  const [edit, setEdit] = useState(null);
  const [posting, setPosting] = useState(false);
  const [showDisposed, setShowDisposed] = useState(false);
  const today = todayISO();
  const rowsAll = assets.map(a => {
    const acc = accumulatedThrough(a, today);
    return { a, acc, nbv: round2((Number(a.cost) || 0) - acc), posted: postedThrough(db, a, null) };
  });
  const shown = rowsAll.filter(r => showDisposed || !r.a.disposed);
  const { sorted, sort, onSort } = useTableSort(shown, {
    name: r => r.a.name, category: r => r.a.category, inService: r => r.a.inService || "", cost: r => Number(r.a.cost) || 0,
    life: r => r.a.lifeMonths, monthly: r => monthlyDepreciation(r.a), acc: r => r.acc, nbv: r => r.nbv,
  }, { key: "inService", dir: "asc" });
  const startNew = () => setEdit({ _new: true, id: uid(), name: "", category: "Machinery & equipment", serial: "", notes: "", acquired: today, inService: today,
    cost: "", salvage: 0, businessUsePct: 100, method: "sl", lifeMonths: 84, assetAccount: byNumber(db, "1500"), accumAccount: byNumber(db, "1900"),
    expenseAccount: byNumber(db, "7050"), disposed: "", disposalPrice: null, taxMethod: "", taxDepreciation: {}, sourceDoc: "" });
  const del = async a => {
    if (postedThrough(db, a, null)) { toast("⚠ Depreciation has been posted for this asset — delete or reverse that journal entry first."); return; }
    if (!confirm(`Delete ${a.name} from the register?`)) return;
    if (await actions.deleteFixedAsset(a.id)) toast("Asset deleted");
  };
  const exportCSV = () => downloadCSV("fixed-assets",
    ["Asset", "Category", "Serial", "Acquired", "In service", "Cost", "Salvage", "Business use %", "Method", "Life (months)", "Monthly", "Accumulated to date", "Net book value", "Disposed", "Disposal price", "Tax method"],
    sorted.map(({ a, acc, nbv }) => [a.name, a.category, a.serial, a.acquired, a.inService, (Number(a.cost) || 0).toFixed(2), (Number(a.salvage) || 0).toFixed(2), String(a.businessUsePct),
      a.method === "none" ? "Not depreciated" : "Straight line", String(a.lifeMonths), monthlyDepreciation(a).toFixed(2), acc.toFixed(2), nbv.toFixed(2), a.disposed, a.disposalPrice == null ? "" : Number(a.disposalPrice).toFixed(2), a.taxMethod]));
  const totals = { cost: round2(shown.reduce((s, r) => s + (Number(r.a.cost) || 0), 0)), acc: round2(shown.reduce((s, r) => s + r.acc, 0)), nbv: round2(shown.reduce((s, r) => s + r.nbv, 0)) };
  const unposted = round2(rowsAll.reduce((s, r) => s + r.acc - r.posted, 0));

  return <div>
    <div className="toolbar">
      <p className="subtle" style={{ margin: 0 }}>What the business owns that lasts more than a year. Book depreciation is straight line, monthly; the CPA's tax depreciation is recorded on each asset.</p>
      {!readOnly && <button className="btn" style={{ marginLeft: "auto" }} disabled={!assets.length} onClick={() => setPosting(true)}><Ico d={ICONS.reports} size={15} />Post Depreciation</button>}
      {!readOnly && <button className="btn primary" onClick={startNew}><Ico d={ICONS.plus} size={15} />New Asset</button>}
    </div>
    {assets.length > 0 && <div className="grid" style={{ gridTemplateColumns: "repeat(3,1fr)", marginBottom: 16 }}>
      <div className="stat"><div className="lbl">Cost</div><div className="val mono">{money(totals.cost)}</div><div className="meta">{shown.length} asset{shown.length === 1 ? "" : "s"}</div></div>
      <div className="stat"><div className="lbl">Accumulated depreciation</div><div className="val mono">{money(totals.acc)}</div>
        <div className="meta">{Math.abs(unposted) > 0.005 ? `${money(unposted)} not yet posted` : "all posted"}</div></div>
      <div className="stat"><div className="lbl">Net book value</div><div className="val mono">{money(totals.nbv)}</div><div className="meta">as of today</div></div>
    </div>}
    <div className="card">
      {assets.length === 0
        ? <Empty icon={ICONS.catalog} title="No fixed assets yet" msg="Add equipment, vehicles, computers and improvements the business owns — what they cost and when they went into service — and Ledger works out the book depreciation."
          action={!readOnly && <button className="btn primary" onClick={startNew}><Ico d={ICONS.plus} size={15} />New Asset</button>} />
        : <>
          <div className="toolbar" style={{ padding: "10px 14px", margin: 0 }}>
            <label className="subtle" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={showDisposed} onChange={e => setShowDisposed(e.target.checked)} />Show disposed</label>
            <button className="btn sm" style={{ marginLeft: "auto" }} onClick={exportCSV}>Export Excel</button>
          </div>
          <table><thead><tr>
            <SortTh label="Asset" col="name" sort={sort} onSort={onSort} />
            <SortTh label="Category" col="category" sort={sort} onSort={onSort} />
            <SortTh label="In service" col="inService" sort={sort} onSort={onSort} />
            <SortTh label="Cost" col="cost" sort={sort} onSort={onSort} num />
            <SortTh label="Life" col="life" sort={sort} onSort={onSort} num />
            <SortTh label="Per month" col="monthly" sort={sort} onSort={onSort} num />
            <SortTh label="Accumulated" col="acc" sort={sort} onSort={onSort} num />
            <SortTh label="Book value" col="nbv" sort={sort} onSort={onSort} num />
            <th></th></tr></thead>
            <tbody>{sorted.map(({ a, acc, nbv }) => <tr key={a.id} style={a.disposed ? { opacity: 0.6 } : undefined}>
              <td><div style={{ fontWeight: 600 }}>{a.name}</div>
                <div className="subtle" style={{ fontSize: 12 }}>{[a.serial, a.businessUsePct < 100 ? `${a.businessUsePct}% business` : "", a.disposed ? `disposed ${fmtDate(a.disposed)}` : ""].filter(Boolean).join(" · ")}</div></td>
              <td className="subtle">{a.category}</td>
              <td className="subtle nowrap">{a.inService ? fmtDate(a.inService) : "—"}</td>
              <td className="num">{money(Number(a.cost) || 0)}</td>
              <td className="num subtle">{a.method === "none" ? "—" : `${round2(a.lifeMonths / 12)} yr`}</td>
              <td className="num">{a.method === "none" ? "—" : money(monthlyDepreciation(a))}</td>
              <td className="num">{money(acc)}</td>
              <td className="num" style={{ fontWeight: 600 }}>{money(nbv)}</td>
              <td style={{ textAlign: "right" }}>
                <ActionMenu title="Actions">{close => <>
                  <MenuItem onClick={() => { close(); setEdit({ ...a, taxDepreciation: { ...(a.taxDepreciation || {}) } }); }}>{readOnly ? "View" : "Edit"}</MenuItem>
                  {!readOnly && <MenuItem danger onClick={() => { close(); del(a); }}>Delete</MenuItem>}
                </>}</ActionMenu>
              </td>
            </tr>)}</tbody></table>
        </>}
    </div>
    {edit && <AssetModal db={db} asset={edit} readOnly={readOnly} onClose={() => setEdit(null)}
      onSave={async a => { const s = await actions.saveFixedAsset(a); if (s) { setEdit(null); toast(`${s.name} saved`); } }} />}
    {posting && <PostDepreciationModal db={db} actions={actions} toast={toast} onClose={() => setPosting(false)} />}
  </div>;
}

function AssetModal({ db, asset, readOnly, onClose, onSave }) {
  const [a, setA] = useState(asset);
  const [saving, setSaving] = useState(false);
  const set = patch => setA(x => ({ ...x, ...patch }));
  const years = Array.from(new Set([...Object.keys(a.taxDepreciation || {}), String(new Date().getFullYear() - 1), String(new Date().getFullYear())])).sort();
  const submit = async () => { setSaving(true); await onSave(a); setSaving(false); };
  return <Modal wide title={a._new ? "New Fixed Asset" : a.name || "Fixed Asset"} onClose={onClose}
    foot={<><button className="btn" onClick={onClose}>{readOnly ? "Close" : "Cancel"}</button>
      {!readOnly && <button className="btn primary" disabled={saving} onClick={submit}>{saving ? "Saving…" : "Save Asset"}</button>}</>}>
    <div className="field-grid">
      <Field label="Asset"><input className="input" value={a.name} onChange={e => set({ name: e.target.value })} placeholder="e.g. Haas mini mill, 2024 F-150" /></Field>
      <Field label="Category"><select className="select" value={a.category} onChange={e => {
        const c = e.target.value; set({ category: c, ...(c === "Land" ? { method: "none" } : LIFE[c] && a._new ? { lifeMonths: LIFE[c] * 12, method: "sl" } : {}) });
      }}>{CATEGORIES.map(c => <option key={c}>{c}</option>)}</select></Field>
      <Field label="Serial / VIN"><input className="input mono" value={a.serial} onChange={e => set({ serial: e.target.value })} /></Field>
      <Field label="Bought on"><input className="input" type="date" value={a.acquired || ""} onChange={e => set({ acquired: e.target.value })} /></Field>
      <Field label="Placed in service" hint="Depreciation starts this month"><input className="input" type="date" value={a.inService || ""} onChange={e => set({ inService: e.target.value })} /></Field>
      <Field label="Bought on (bill / expense)" hint="For the paper trail, as typed"><input className="input" value={a.sourceDoc} onChange={e => set({ sourceDoc: e.target.value })} placeholder="e.g. BILL-0123 / Haas inv 88231" /></Field>
      <Field label="Cost" hint="Price plus freight, setup, sales tax"><input className="input mono" type="number" step="any" value={a.cost} onChange={e => set({ cost: e.target.value })} /></Field>
      <Field label="Salvage value"><input className="input mono" type="number" step="any" value={a.salvage} onChange={e => set({ salvage: e.target.value })} /></Field>
      <Field label="Business use %"><input className="input mono" type="number" step="any" value={a.businessUsePct} onChange={e => set({ businessUsePct: e.target.value })} /></Field>
      <Field label="Book method"><select className="select" value={a.method} onChange={e => set({ method: e.target.value })}>
        <option value="sl">Straight line, monthly</option><option value="none">Not depreciated (land)</option></select></Field>
      {a.method !== "none" && <Field label="Life (years)"><input className="input mono" type="number" step="any" value={a.lifeMonths ? round2(a.lifeMonths / 12) : ""}
        onChange={e => set({ lifeMonths: Math.round((Number(e.target.value) || 0) * 12) })} /></Field>}
      {a.method !== "none" && <Field label="Per month"><div className="input mono" style={{ background: "var(--canvas)" }}>{money(monthlyDepreciation({ ...a, cost: Number(a.cost), salvage: Number(a.salvage), businessUsePct: Number(a.businessUsePct) }))}
        <span className="subtle"> of {money(depreciableBase({ ...a, cost: Number(a.cost), salvage: Number(a.salvage), businessUsePct: Number(a.businessUsePct) }))}</span></div></Field>}
      <Field label="Asset account"><AccountSelect db={db} value={a.assetAccount} onChange={v => set({ assetAccount: v })} types={["Fixed Assets"]} blank="— pick —" /></Field>
      {a.method !== "none" && <Field label="Accumulated depreciation"><AccountSelect db={db} value={a.accumAccount} onChange={v => set({ accumAccount: v })} types={["Accumulated Depreciation"]} blank="— pick —" /></Field>}
      {a.method !== "none" && <Field label="Depreciation expense"><AccountSelect db={db} value={a.expenseAccount} onChange={v => set({ expenseAccount: v })} groups={["expense", "cos"]} blank="— pick —" /></Field>}
    </div>
    <div className="divider"></div>
    <div className="subtle" style={{ fontWeight: 600, marginBottom: 8 }}>Tax depreciation <span style={{ fontWeight: 400 }}>· as your CPA takes it — Ledger keeps it for the schedule, it doesn't work it out</span></div>
    <div className="field-grid">
      <Field label="Tax method" hint="e.g. §179, 100% bonus, MACRS 5-yr HY"><input className="input" value={a.taxMethod} onChange={e => set({ taxMethod: e.target.value })} /></Field>
      {years.map(y => <Field key={y} label={`Tax depreciation ${y}`}><input className="input mono" type="number" step="any" value={(a.taxDepreciation || {})[y] ?? ""}
        onChange={e => set({ taxDepreciation: { ...(a.taxDepreciation || {}), [y]: e.target.value === "" ? undefined : Number(e.target.value) } })} /></Field>)}
    </div>
    <div className="divider"></div>
    <div className="field-grid">
      <Field label="Disposed of" hint="Sold, scrapped or traded — depreciation stops that month"><input className="input" type="date" value={a.disposed || ""} onChange={e => set({ disposed: e.target.value })} /></Field>
      {a.disposed && <Field label="Sold for"><input className="input mono" type="number" step="any" value={a.disposalPrice ?? ""} onChange={e => set({ disposalPrice: e.target.value })} /></Field>}
    </div>
    {a.disposed && <p className="subtle" style={{ margin: "4px 0 0" }}>Post depreciation through the disposal month, then book the removal by journal entry — credit the asset account its cost,
      debit accumulated depreciation what's built up, the cash received to checking, and the gain or loss — or ask your CPA for the entry.</p>}
    <Field label="Notes"><AutoTextarea className="input" value={a.notes} onChange={e => set({ notes: e.target.value })} /></Field>
  </Modal>;
}

function PostDepreciationModal({ db, actions, toast, onClose }) {
  const lock = accountSettings(db.settings).lockDate || "";
  const lastMonth = (() => { const d = new Date(); d.setDate(0); return isoDate(d); })();
  const [through, setThrough] = useState(lastMonth);
  const [busy, setBusy] = useState(false);
  const date = through ? monthEnd(through.slice(0, 7) + "-01") : "";
  const plan = date ? depreciationPlan(db, date, uid) : { rows: [], lines: [], total: 0 };
  const locked = !!lock && date <= lock;
  const post = async () => {
    setBusy(true);
    const j = await actions.saveJournalEntry({ id: uid(), _new: true, date, ref: "Depreciation", memo: `Book depreciation through ${fmtDate(date)} — ${plan.rows.length} asset${plan.rows.length === 1 ? "" : "s"}`,
      lines: plan.lines.map(l => ({ ...l, debit: l.debit || "", credit: l.credit || "" })) });
    setBusy(false);
    if (j) { toast(`${j.number} — ${money(plan.total)} depreciation posted`); onClose(); }
  };
  return <Modal title="Post Depreciation" onClose={onClose}
    foot={<><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || !plan.rows.length || locked} onClick={post}>{busy ? "Posting…" : `Post ${money(plan.total)}`}</button></>}>
    <Field label="Through the end of" hint="One entry, dated the last day of the month, for everything due and not yet posted">
      <input className="input" type="month" value={through.slice(0, 7)} onChange={e => setThrough(e.target.value + "-01")} /></Field>
    {locked && <p className="subtle" style={{ color: "var(--neg)" }}>The books are locked through {fmtDate(lock)} — pick a later month, or move the lock first.</p>}
    {plan.rows.length === 0
      ? <p className="subtle">Nothing to post through {fmtDate(date)} — every asset's depreciation is already on the books.</p>
      : <table><thead><tr><th>Asset</th><th>Debit</th><th>Credit</th><th className="num">Amount</th></tr></thead>
        <tbody>{plan.rows.map(({ asset: a, due }) => <tr key={a.id}>
          <td style={{ fontWeight: 600 }}>{a.name}</td><td className="subtle">{accountLabel(db, a.expenseAccount)}</td><td className="subtle">{accountLabel(db, a.accumAccount)}</td>
          <td className="num">{money(due)}</td></tr>)}
          <tr><td colSpan={3} style={{ fontWeight: 700 }}>Total</td><td className="num" style={{ fontWeight: 700 }}>{money(plan.total)}</td></tr></tbody></table>}
  </Modal>;
}
