import { useState, useEffect } from "react";
import { uid, money, fmtDate, todayISO, sum, nameOf, EXPENSE_CATS, pickable } from "../lib/helpers.js";
import { useFilters } from "../components/useFilters.jsx";
import { Ico, ICONS, Empty, Modal, Field, SortTh, useTableSort } from "../components/ui.jsx";
import Attachments from "../components/Attachments.jsx";
import AccountSelect from "../components/AccountSelect.jsx";
import JobCostPicker from "../components/JobCostPicker.jsx";
import { expenseAccountOfExpense, accountLabel, accountSettings } from "../calc/accounts.js";

export default function ExpensesView({ db, actions, toast, readOnly, editRequest, clearEditRequest }) {
  const [edit, setEdit] = useState(null);
  // Opened from a report line (App's openSource → editRequest).
  useEffect(() => {
    if (editRequest?.kind !== "expense") return;
    const rec = db.expenses.find(x => x.id === editRequest.id);
    if (rec) { if (readOnly) toast(`${rec.vendor || "Expense"} · ${fmtDate(rec.date)} · ${money(rec.amount)}`); else setEdit({ ...rec }); }
    clearEditRequest?.();
  }, [editRequest]);   // eslint-disable-line react-hooks/exhaustive-deps
  const vendors = db.contacts.filter(c => c.type === "vendor");
  const save = async (x) => { if (await actions.saveExpense(x)) { setEdit(null); toast("Expense saved"); } };
  const del = async (id) => {
    if (!confirm("Delete this expense?")) return;
    const rec = db.expenses.find(e => e.id === id);
    if (await actions.deleteExpense(id)) toast("Expense deleted", { actionLabel: "Undo", onAction: async () => { if (await actions.restoreRecord("expense", rec)) toast("Expense restored"); } });
  };
  const startNew = () => setEdit({ id: uid(), _new: true, date: todayISO(), category: "Materials", vendor: "", amount: 0, method: "Credit Card", notes: "", salesOrderId: "", account: "", cashAccount: "" });
  const f = useFilters();
  const shown = db.expenses.filter(e => f.keep(e.date));
  const byCat = {};
  shown.forEach(e => { byCat[e.category] = (byCat[e.category] || 0) + (Number(e.amount) || 0); });
  const cats = Object.entries(byCat).sort((a, b) => b[1] - a[1]);
  const total = sum(shown, e => Number(e.amount) || 0);
  const { sorted: expRows, sort, onSort } = useTableSort(shown, {
    date: e => e.date, category: e => e.category, vendor: e => e.vendor || "", method: e => e.method || "", notes: e => e.notes || "", amount: e => Number(e.amount) || 0,
  }, { key: "date", dir: "desc" });
  return <div>
    {cats.length > 0 && <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-head"><h3>By Category</h3><span className="mono" style={{ marginLeft: "auto", fontWeight: 600 }}>{money(total)} total</span></div>
      <div className="card-body"><div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
        {cats.map(([c, v]) => <div key={c} style={{ border: "1px solid var(--line)", borderRadius: 8, padding: "8px 12px", minWidth: 140 }}>
          <div className="subtle" style={{ fontSize: 11, fontWeight: 600, textTransform: "uppercase", letterSpacing: ".04em" }}>{c}</div>
          <div className="mono" style={{ fontWeight: 600, fontSize: 16, marginTop: 3 }}>{money(v)}</div></div>)}
      </div></div>
    </div>}
    {!readOnly && <div className="toolbar"><button className="btn primary" style={{ marginLeft: "auto" }} onClick={startNew}><Ico d={ICONS.plus} size={15} />New Expense</button></div>}
    {f.bar()}
    <div className="card">
      {db.expenses.length === 0
        ? <Empty icon={ICONS.exp} title="No expenses" msg="Log business spend by category — materials, subs, tools, travel. Totals roll up above and into the dashboard."
          action={!readOnly && <button className="btn primary" onClick={startNew}><Ico d={ICONS.plus} size={15} />New Expense</button>} />
        : <table><thead><tr>
          <SortTh label="Date" col="date" sort={sort} onSort={onSort} />
          <SortTh label="Category" col="category" sort={sort} onSort={onSort} />
          <SortTh label="Vendor / Payee" col="vendor" sort={sort} onSort={onSort} />
          <SortTh label="Method" col="method" sort={sort} onSort={onSort} />
          <SortTh label="Notes" col="notes" sort={sort} onSort={onSort} />
          <SortTh label="Amount" col="amount" sort={sort} onSort={onSort} num /><th></th></tr></thead>
          <tbody>{expRows.map(e => (
            <tr key={e.id}>
              <td className="subtle nowrap">{fmtDate(e.date)}</td><td>{e.category}</td><td>{e.vendor || "—"}</td>
              <td className="subtle">{e.method}</td><td className="subtle" style={{ maxWidth: 220 }}>{e.notes || "—"}</td>
              <td className="num" style={{ fontWeight: 600 }}>{money(Number(e.amount) || 0)}</td>
              <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                {!readOnly && <button className="btn ghost icon" onClick={() => setEdit({ ...e })} title="Edit"><Ico d={ICONS.edit} size={15} /></button>}
                {!readOnly && <button className="btn ghost icon" onClick={() => del(e.id)} title="Delete"><Ico d={ICONS.trash} size={15} /></button>}
              </td>
            </tr>
          ))}</tbody></table>}
    </div>
    {edit && <Modal title={edit._new ? "New Expense" : "Edit Expense"} onClose={() => setEdit(null)}
      foot={<><button className="btn" onClick={() => setEdit(null)}>Cancel</button><button className="btn primary" onClick={() => save(edit)}>Save Expense</button></>}>
      <div className="row">
        <Field label="Date"><input className="input" type="date" value={edit.date} onChange={e => setEdit({ ...edit, date: e.target.value })} /></Field>
        <Field label="Category"><select className="select" value={edit.category} onChange={e => setEdit({ ...edit, category: e.target.value })}>
          {EXPENSE_CATS.map(c => <option key={c}>{c}</option>)}</select></Field>
        <Field label="Amount"><input className="input mono" type="number" step="any" value={edit.amount} onChange={e => setEdit({ ...edit, amount: e.target.value })} /></Field>
      </div>
      <div className="row">
        <Field label="Vendor / Payee"><input className="input" list="vend-list" value={edit.vendor} onChange={e => setEdit({ ...edit, vendor: e.target.value })} />
          <datalist id="vend-list">{pickable(vendors).map(v => <option key={v.id} value={v.name} />)}</datalist></Field>
        <Field label="Method"><select className="select" value={edit.method} onChange={e => setEdit({ ...edit, method: e.target.value })}>
          {["Credit Card", "Check", "ACH / Wire", "Cash", "Other"].map(m => <option key={m}>{m}</option>)}</select></Field>
      </div>
      <div className="row">
        <Field label="Expense Account" hint={edit.account ? "Where this expense posts" : "Default for " + (edit.category || "this category") + ": " + (accountLabel(db, expenseAccountOfExpense(db, edit)) || "none")}>
          <AccountSelect db={db} value={edit.account} onChange={v => setEdit({ ...edit, account: v })} groups={["expense", "cos", "liability", "asset"]} blank="— category default —" /></Field>
        <Field label="Paid From" hint={"Default: " + (accountLabel(db, accountSettings(db.settings).cash) || "Checking")}>
          <AccountSelect db={db} value={edit.cashAccount} onChange={v => setEdit({ ...edit, cashAccount: v })} types={["Cash"]}
            extra={(accountSettings(db.settings).cards || []).map(c => String(c.account))} blank="— default cash account —" /></Field>
      </div>
      <JobCostPicker db={db} salesOrderId={edit.salesOrderId} costCategory={edit.costCategory}
        hint="Attribute this cost to a sales order for job costing" onChange={patch => setEdit({ ...edit, ...patch })} />
      <Field label="Notes"><textarea className="input" value={edit.notes} onChange={e => setEdit({ ...edit, notes: e.target.value })} /></Field>
      {edit._new
        ? <p className="subtle" style={{ margin: "8px 0 0" }}>Save the expense first to attach a receipt.</p>
        : <><div className="divider"></div><Attachments db={db} actions={actions} toast={toast} parentType="expense" parentId={edit.id} readOnly={readOnly} /></>}
    </Modal>}
  </div>;
}
