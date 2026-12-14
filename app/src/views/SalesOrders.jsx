import { useState, useEffect } from "react";
import { uid, money, fmtDate, todayISO, nameOf, pickable } from "../lib/helpers.js";
import { lineTotals } from "../calc/ledger.js";
import { AUTO_NUMBER } from "../lib/store.js";
import { useFilters } from "../components/useFilters.jsx";
import { useShowClosed, ShowClosed } from "../components/ShowClosed.jsx";
import { Ico, ICONS, Badge, Empty, Field, SortTh, useTableSort } from "../components/ui.jsx";
import LineItemsEditor from "../components/LineItemsEditor.jsx";
import Attachments from "../components/Attachments.jsx";
import InvoiceFromSOModal from "../components/InvoiceFromSOModal.jsx";

export default function SalesOrdersView({ db, actions, toast, openDoc, readOnly, editRequest, clearEditRequest }) {
  const [invoiceSO, setInvoiceSO] = useState(null);
  const [edit, setEdit] = useState(null);
  // Opened from the top-bar search on one record (App's openRecord → editRequest).
  useEffect(() => {
    if (editRequest?.kind !== "salesOrder") return;
    const rec = db.salesOrders.find(x => x.id === editRequest.id);
    if (rec && !readOnly) setEdit({ ...rec, lineItems: (rec.lineItems || []).map(li => ({ ...li })) });
    clearEditRequest?.();
  }, [editRequest]);   // eslint-disable-line react-hooks/exhaustive-deps

  const customers = db.contacts.filter(c => c.type === "customer");

  const del = async (id) => {
    if (!confirm("Delete this sales order?")) return;
    const rec = db.salesOrders.find(s => s.id === id);
    if (await actions.deleteSO(id)) toast("Deleted " + (rec?.number || ""), { actionLabel: "Undo", onAction: async () => { if (await actions.restoreRecord("sales_order", rec)) toast(rec.number + " restored"); } });
  };
  const f = useFilters({ partyKind: "customer", contacts: db.contacts });
  // A customer PO can cover several jobs (one sales order each): filter to it to
  // see them together, with what the PO comes to and what's left to bill on it.
  const [poQ, setPoQ] = useState("");
  const poMatch = s => !poQ.trim() || (s.poNumber || "").toLowerCase().includes(poQ.trim().toLowerCase());
  // Invoiced / closed orders are hidden unless "Show closed" is ticked — or a
  // PO # is typed, so every job on one customer PO shows, billed or not.
  const [showClosed, setShowClosed] = useShowClosed("salesOrders");
  const closedCount = db.salesOrders.filter(s => s.status !== "open" && f.keep(s.date, s.customerId)).length;
  const { sorted: soRows, sort, onSort } = useTableSort(db.salesOrders.filter(s => (showClosed || poQ.trim() || s.status === "open") && f.keep(s.date, s.customerId) && poMatch(s)).reverse(), {
    number: s => s.number, customer: s => nameOf(db, s.customerId), po: s => s.poNumber || "",
    quote: s => db.quotes.find(q => q.id === s.quoteId)?.number || "", date: s => s.date, status: s => s.status,
    total: s => lineTotals(s.lineItems, s.taxRate).total,
  });
  const reopen = async (so) => {
    if (!confirm(`Reopen ${so.number} for invoicing? Its prior invoice no longer exists.`)) return;
    if (await actions.reopenSO(so.id)) toast(so.number + " reopened");
  };
  const generate = async (so, ids, opts, print) => {
    const inv = await actions.generateInvoice(so, ids, opts);
    if (inv) { toast("Invoice " + inv.number + " generated"); if (print) openDoc("invoice", inv); }
    return inv;
  };
  const save = async (so) => {
    const saved = await actions.saveSalesOrder(so);
    if (saved) { setEdit(null); toast(so._new ? "Sales order " + saved.number + " created" : "Sales order saved"); }
  };
  // New or copied SO. A copy carries the customer, tax rate, and line items —
  // but gets a fresh number (auto) and a blank PO (a copy is a new order).
  const blankSO = (from) => ({
    id: uid(), _new: true, number: AUTO_NUMBER, quoteId: "",
    customerId: from?.customerId || pickable(customers)[0]?.id || "", poNumber: "",
    date: todayISO(), status: "open", taxRate: from ? from.taxRate : db.settings.taxRate,
    lineItems: from
      ? (from.lineItems || []).map(li => ({ id: uid(), desc: li.desc, qty: li.qty, unit: li.unit, unitPrice: li.unitPrice }))
      : [{ id: uid(), desc: "", qty: 1, unit: "", unitPrice: 0 }],
  });

  if (edit) return <SalesOrderEditor so={edit} customers={customers} catalog={db.catalog} onCancel={() => setEdit(null)} onSave={save} db={db} actions={actions} toast={toast} readOnly={readOnly} />;

  return <div>
    {!readOnly && <div className="toolbar">
      <button className="btn primary" style={{ marginLeft: "auto" }} onClick={() => setEdit(blankSO())}><Ico d={ICONS.plus} size={15} />New Sales Order</button>
    </div>}
    {f.bar(<ShowClosed on={showClosed} onChange={setShowClosed} count={closedCount} style={{ marginLeft: "auto" }} />)}
    <div className="toolbar" style={{ marginTop: -4 }}>
      <input className="input mono" style={{ maxWidth: 220 }} value={poQ} onChange={e => setPoQ(e.target.value)} placeholder="Filter by PO #" />
      {poQ.trim() && <span className="subtle">{soRows.length} sales order{soRows.length === 1 ? "" : "s"} on PO “{poQ.trim()}” ·
        <b className="mono"> {money(soRows.reduce((t, so) => t + lineTotals(so.lineItems || [], so.taxRate).total, 0))}</b> ·
        <span className="mono"> {money(soRows.reduce((t, so) => t + lineTotals((so.lineItems || []).filter(li => !li.invoiced && !li.closed), so.taxRate).total, 0))}</span> left to invoice</span>}
      {poQ && <button className="btn ghost sm" onClick={() => setPoQ("")}>Clear</button>}
    </div>
    <div className="card">
      {db.salesOrders.length === 0
        ? <Empty icon={ICONS.so} title="No sales orders" msg="Create one directly, or convert an accepted quote / won proposal. From an SO you pick which line items to invoice, so you can bill in phases."
          action={!readOnly && <button className="btn primary" onClick={() => setEdit(blankSO())}><Ico d={ICONS.plus} size={15} />New Sales Order</button>} />
        : <table><thead><tr>
          <SortTh label="Order" col="number" sort={sort} onSort={onSort} />
          <SortTh label="Customer" col="customer" sort={sort} onSort={onSort} />
          <SortTh label="PO #" col="po" sort={sort} onSort={onSort} />
          <SortTh label="From Quote" col="quote" sort={sort} onSort={onSort} />
          <SortTh label="Date" col="date" sort={sort} onSort={onSort} />
          <SortTh label="Status" col="status" sort={sort} onSort={onSort} />
          <SortTh label="Total" col="total" sort={sort} onSort={onSort} num /><th></th></tr></thead>
          <tbody>{soRows.map(so => {
            const q = db.quotes.find(x => x.id === so.quoteId);
            const lines = so.lineItems || [];
            const billed = lines.filter(li => li.invoiced);
            const openLines = lines.filter(li => !li.invoiced && !li.closed);
            const remaining = lineTotals(openLines, so.taxRate).total;
            const total = lineTotals(lines, so.taxRate).total;
            const invoiceExists = db.invoices.some(i => i.salesOrderId === so.id);
            const orphaned = so.status === "invoiced" && !invoiceExists;
            const badge = orphaned ? "open" : (so.status === "open" && billed.length ? "partial" : so.status);
            return <tr key={so.id}>
              <td className="doc-id">{so.number}</td>
              <td>{nameOf(db, so.customerId)}</td>
              <td className="mono subtle">{so.poNumber || "—"}</td>
              <td className="mono subtle">{q ? q.number : "—"}</td>
              <td className="subtle nowrap">{fmtDate(so.date)}</td>
              <td><Badge status={badge} />{so.status === "open" && billed.length > 0 &&
                <div className="subtle" style={{ fontSize: 12, marginTop: 2 }}>{money(remaining)} left to invoice</div>}</td>
              <td className="num">{money(total)}</td>
              <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                {(so.status === "open" && openLines.length > 0
                  ? !readOnly && <button className="btn sm primary" onClick={() => setInvoiceSO(so)}><Ico d={ICONS.inv} size={14} />Invoice…</button>
                  : so.status === "open" ? <span className="subtle" title="Every line is invoiced or closed">Nothing left to invoice</span>
                  : orphaned
                    ? !readOnly && <button className="btn sm" title="Prior invoice was deleted" onClick={() => reopen(so)}><Ico d={ICONS.refresh} size={14} />Reopen</button>
                    : <span className="subtle">Invoiced ✓</span>)}
                {!readOnly && <button className="btn ghost icon" onClick={() => setEdit({ ...so, lineItems: (so.lineItems || []).map(li => ({ ...li })) })} title="View / edit"><Ico d={ICONS.edit} size={15} /></button>}
                {!readOnly && <button className="btn ghost icon" onClick={() => setEdit(blankSO(so))} title="Copy to a new sales order"><Ico d={ICONS.copy} size={15} /></button>}
                {!readOnly && <button className="btn ghost icon" onClick={() => del(so.id)} title="Delete"><Ico d={ICONS.trash} size={15} /></button>}
              </td>
            </tr>;
          })}</tbody></table>}
    </div>
    {invoiceSO && <InvoiceFromSOModal so={invoiceSO} db={db} onClose={() => setInvoiceSO(null)}
      onGenerate={(ids, opts, print) => generate(invoiceSO, ids, opts, print)}
      onCloseLine={async (lineId, closed) => { if (await actions.setLineClosed(invoiceSO.id, lineId, closed)) toast(closed ? "Line closed" : "Line reopened"); }} />}
  </div>;
}

function SalesOrderEditor({ so, customers, catalog, onCancel, onSave, db, actions, toast, readOnly }) {
  const [o, setO] = useState(so);
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setO(p => ({ ...p, [k]: v }));
  const save = async () => { setSaving(true); await onSave(o); setSaving(false); };
  return <div>
    <div className="toolbar">
      <button className="btn ghost" onClick={onCancel}><Ico d={ICONS.back} size={16} />Back</button>
      <h2 style={{ fontSize: 18, marginLeft: 4 }}>{o._new ? "New Sales Order" : "Edit " + o.number} <span className="mono subtle" style={{ fontSize: 14 }}>{o.number}</span></h2>
      <div style={{ marginLeft: "auto", display: "flex", gap: 8 }}>
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className="btn primary" disabled={saving} onClick={save}><Ico d={ICONS.check} size={15} />{saving ? "Saving…" : "Save Sales Order"}</button>
      </div>
    </div>
    <div className="card"><div className="card-body">
      <div className="row">
        <Field label="Customer"><select className="select" value={o.customerId} onChange={e => set("customerId", e.target.value)}>
          <option value="">Select customer…</option>{pickable(customers, o.customerId).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></Field>
        {o._new
          ? <Field label="SO #" hint="Leave as (auto) for the next number"><input className="input mono" value={o.number} onChange={e => set("number", e.target.value)} /></Field>
          : <Field label="SO #"><input className="input mono" value={o.number} onChange={e => set("number", e.target.value)} /></Field>}
        <Field label="Customer PO #"><input className="input mono" value={o.poNumber || ""} onChange={e => set("poNumber", e.target.value)} /></Field>
        <Field label="Order Date"><input className="input" type="date" value={o.date} onChange={e => set("date", e.target.value)} /></Field>
      </div>
      <div className="row">
        <Field label="Job #" hint="The job and fixture, e.g. 4724-F3"><input className="input mono" value={o.jobNumber || ""} onChange={e => set("jobNumber", e.target.value)} /></Field>
        <Field label="Description" hint="What the job is — shows on Job Tracking and Job Costing"><input className="input" value={o.description || ""} onChange={e => set("description", e.target.value)} /></Field>
      </div>
      <div className="divider"></div>
      {!o._new && (o.lineItems || []).some(li => li.invoiced) &&
        <p className="subtle" style={{ margin: "0 0 10px", color: "var(--warn)" }}>
          Some line items are already invoiced — editing them here won't change invoices that were already issued.
        </p>}
      <LineItemsEditor items={o.lineItems} setItems={v => set("lineItems", v)} taxRate={o.taxRate} setTaxRate={v => set("taxRate", v)} catalog={catalog} />
      {o._new
        ? <p className="subtle" style={{ margin: "12px 0 0" }}>Save the sales order first to attach files (drawings, signed POs).</p>
        : <><div className="divider"></div><Attachments db={db} actions={actions} toast={toast} parentType="sales_order" parentId={o.id} readOnly={readOnly} /></>}
    </div></div>
  </div>;
}
