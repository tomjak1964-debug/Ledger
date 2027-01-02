import RecurringPanel from "../components/RecurringPanel.jsx";
import { useState, useEffect } from "react";
import { uid, money, fmtDate, todayISO, addDays, nameOf, sum, pickable } from "../lib/helpers.js";
import { remitVendor, ccChoices } from "../lib/people.js";
import { paid, billStatus, agingBuckets, round2, billBalance, applyAgainst, lastPayMethod } from "../calc/ledger.js";
import { checksPdf } from "../lib/checkPrint.js";
import { remittancesPdf } from "../lib/remittance.js";
import { nextCheckNumber, checkNumberTaken, remitEmail } from "../lib/checks.js";
import { useFilters } from "../components/useFilters.jsx";
import { useShowClosed, ShowClosed } from "../components/ShowClosed.jsx";
import { dueDateFor, termsLabelFor, discountOffer } from "../lib/terms.js";
import { Ico, ICONS, Badge, Empty, Modal, Field, SortTh, useTableSort, AutoTextarea, ActionMenu, MenuItem } from "../components/ui.jsx";
import PaymentModal from "../components/PaymentModal.jsx";
import Attachments from "../components/Attachments.jsx";
import { openCheckPdf } from "../lib/checkPrint.js";
import { remittancePdf } from "../lib/remittance.js";
import RemittanceView from "../components/RemittanceView.jsx";
import EmailModal from "../components/EmailModal.jsx";
import AccountSelect from "../components/AccountSelect.jsx";
import { JobSelect, CostCategorySelect, jobOptionLabel } from "../components/JobCostPicker.jsx";
import { expenseAccountOfBill, accountLabel, accountSettings, needsApproval, billApprovalLimit } from "../calc/accounts.js";

// The date a bill was settled — the last payment on it.
const paidDate = (b) => (b.payments || []).map(p => p.date).filter(Boolean).sort().pop() || "";

// Copy a bill (standards S2.10): a new bill from the same vendor with the same
// amount or lines (description, qty, price, account, job and cost category),
// expense account and notes, dated today with the due date from the vendor's
// terms, and the next BILL- number when it is saved. Nothing is written until
// Save. Never copied: payments, attachments, the purchase order it was billed
// from, and the vendor's invoice # (Ref) — it must be unique per vendor, so the
// new bill's own Ref is typed in. A job that has since closed is dropped.
export function copyBillDraft(db, b) {
  const date = todayISO();
  const openJob = id => (id && db.salesOrders.some(s => s.id === id && s.status === "open") ? id : "");
  const job = openJob(b.salesOrderId);
  return {
    id: uid(), number: db.settings.billPrefix + "-" + String(db.settings.counters.bill).padStart(4, "0"),
    _new: true, _copyOf: b.number,
    vendorId: b.vendorId || "", date, dueDate: dueDateFor(db, b.vendorId, date),
    amount: b.amount, ref: "", notes: b.notes || "", expenseAccount: b.expenseAccount || "",
    salesOrderId: job, costCategory: job ? b.costCategory || "" : "", purchaseOrderId: "",
    lines: (b.lines || []).map(l => {
      const lineJob = openJob(l.salesOrderId);
      return { id: uid(), desc: l.desc || "", qty: l.qty, unitPrice: l.unitPrice, account: l.account || "",
        salesOrderId: lineJob, costCategory: lineJob ? l.costCategory || "" : "" };
    }),
    payments: [],
  };
}

export default function PayablesView({ db, actions, toast, readOnly, go, editRequest, clearEditRequest, isAdmin }) {
  // Bill approvals (migration 050): a bill over the limit waits for an admin before it can be paid.
  const approve = async b => { if (await actions.approveBill(b)) toast(`${b.number} approved — it can be paid`); };
  const [emailRemit, setEmailRemit] = useState(null); // {bill, payment}
  const [viewRemit, setViewRemit] = useState(null);   // remittance args on screen
  const [payRun, setPayRun] = useState(false);
  const [showPaid, setShowPaid] = useShowClosed("bills");
  const remitArgs = (bill, p) => ({
    payment: p, vendor: remitVendor(db, db.contacts.find(c => c.id === bill.vendorId)),
    lines: [{ ref: bill.ref || bill.number, date: bill.date, desc: bill.notes, amount: p.amount }],
    settings: db.settings,
  });
  // Check payments print a check; electronic payments get a remittance advice
  const printDocFor = (bill, p) => p.method === "Check" ? printCheckFor(bill, p) : setViewRemit(remitArgs(bill, p));
  const printCheckFor = (bill, p) => openCheckPdf({
    payment: p,
    vendor: db.contacts.find(c => c.id === bill.vendorId),
    memo: bill.ref ? "Inv " + bill.ref : bill.number,
    stubLines: [{ ref: bill.ref || bill.number, date: bill.date, desc: bill.notes,
      invoiceAmount: Number(bill.amount) || 0, discount: Number(p.discount) || 0, amount: p.amount }],
    settings: db.settings,
  });
  const [edit, setEdit] = useState(null);
  const [recurFrom, setRecurFrom] = useState(null);   // a document to make recurring
  const [pay, setPay] = useState(null);
  const vendors = db.contacts.filter(c => c.type === "vendor");
  const open = db.bills.filter(b => (billBalance(b)) > 0.005);
  const bk = agingBuckets(open, b => b.dueDate, b => billBalance(b));
  const totalOpen = bk.cur + bk.d30 + bk.d60 + bk.d90 + bk.d90p;
  const settled = db.bills.filter(b => billStatus(b) === "paid");
  const f = useFilters({ partyKind: "vendor", contacts: db.contacts });
  const listed = db.bills.filter(b => (showPaid || billStatus(b) !== "paid") && f.keep(b.date, b.vendorId));
  const { sorted: billRows, sort, onSort } = useTableSort(listed.slice().reverse(), {
    number: b => b.number, vendor: b => nameOf(db, b.vendorId), ref: b => b.ref || "", date: b => b.date, due: b => b.dueDate,
    status: b => billStatus(b), paid: b => paidDate(b), amount: b => Number(b.amount) || 0, balance: b => billBalance(b),
  });

  // Opened from the top-bar search on one record (App's openRecord → editRequest).
  useEffect(() => {
    if (editRequest?.kind !== "bill") return;
    const rec = db.bills.find(x => x.id === editRequest.id);
    if (rec && !readOnly) setEdit(withLines(rec));
    clearEditRequest?.();
  }, [editRequest]);   // eslint-disable-line react-hooks/exhaustive-deps
  const [billFiles, setBillFiles] = useState([]);
  const save = async (draft) => {
    const { _copyOf, ...bill } = draft;   // _copyOf only names the original for the toast
    const saved = await actions.saveBill(bill);
    if (!saved) return;
    // Files picked before a new bill was saved (Attachments' pending mode) go up now it has an id.
    let n = 0;
    for (const f of billFiles) if (await actions.uploadAttachment("bill", saved.id, f)) n++;
    setBillFiles([]); setEdit(null);
    toast((_copyOf ? `Copied ${_copyOf} to ${saved.number}` : "Bill saved") + (n ? ` with ${n} attachment${n === 1 ? "" : "s"}` : ""));
  };
  const del = async (id) => {
    if (!confirm("Delete this bill?")) return;
    const rec = db.bills.find(b => b.id === id);
    if (await actions.deleteBill(id)) toast("Deleted " + (rec?.number || "bill"), { actionLabel: "Undo", onAction: async () => { if (await actions.restoreRecord("bill", rec)) toast(rec.number + " restored"); } });
  };
  const startNew = () => {
    const n = db.settings.billPrefix + "-" + String(db.settings.counters.bill).padStart(4, "0");
    const vendorId = pickable(vendors)[0]?.id || "";
    setEdit(withLines({ id: uid(), number: n, _new: true, vendorId, date: todayISO(), dueDate: dueDateFor(db, vendorId, todayISO()), amount: 0, ref: "", notes: "", salesOrderId: "", payments: [] }));
  };

  return <div>
    <RecurringPanel kind="bill" db={db} actions={actions} toast={toast} readOnly={readOnly} start={recurFrom} onStarted={() => setRecurFrom(null)} />
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-head"><h3>A/P Aging</h3><span className="mono" style={{ marginLeft: "auto", fontWeight: 600, fontSize: 16, color: "var(--neg)" }}>{money(totalOpen)}</span>
        {!readOnly && <button className="btn sm" onClick={() => setPayRun(true)} disabled={open.length === 0}><Ico d={ICONS.money} size={14} />Pay Bills…</button>}
        {!readOnly && <button className="btn primary sm" onClick={startNew}><Ico d={ICONS.plus} size={14} />New Bill</button>}</div>
      <div className="card-body"><div className="aging">
        <div className="bucket"><div className="b-lbl">Current</div><div className="b-val">{money(bk.cur)}</div></div>
        <div className="bucket"><div className="b-lbl">1–30 days</div><div className="b-val">{money(bk.d30)}</div></div>
        <div className="bucket hot"><div className="b-lbl">31–60 days</div><div className="b-val">{money(bk.d60)}</div></div>
        <div className="bucket hot"><div className="b-lbl">61–90 days</div><div className="b-val">{money(bk.d90)}</div></div>
        <div className="bucket hot"><div className="b-lbl">90+ days</div><div className="b-val">{money(bk.d90p)}</div></div>
      </div></div>
    </div>
    {f.bar()}
    <div className="card">
      <div className="card-head"><h3>Vendor Bills</h3>
        <label className="subtle" style={{ marginLeft: "auto", display: "flex", alignItems: "center", gap: 6, cursor: "pointer", fontWeight: 500 }}>
          <input type="checkbox" checked={showPaid} onChange={e => setShowPaid(e.target.checked)} />
          Show paid bills{settled.length > 0 ? ` (${settled.length})` : ""}
        </label>
      </div>
      {db.bills.length === 0
        ? <Empty icon={ICONS.ap} title="No bills recorded" msg="Track money you owe vendors and subs. Add a bill with an amount and due date, then record payments against it."
          action={<button className="btn primary" onClick={startNew}><Ico d={ICONS.plus} size={15} />New Bill</button>} />
        : billRows.length === 0
          ? <Empty icon={ICONS.ap} title="Nothing outstanding" msg="Every bill is paid. Tick “Show paid bills” to see the settled ones." />
          : <table><thead><tr>
          <SortTh label="Bill" col="number" sort={sort} onSort={onSort} />
          <SortTh label="Vendor" col="vendor" sort={sort} onSort={onSort} />
          <SortTh label="Ref" col="ref" sort={sort} onSort={onSort} />
          <SortTh label="Date" col="date" sort={sort} onSort={onSort} />
          <SortTh label="Due" col="due" sort={sort} onSort={onSort} />
          <SortTh label="Status" col="status" sort={sort} onSort={onSort} />
          <SortTh label="Paid" col="paid" sort={sort} onSort={onSort} />
          <SortTh label="Amount" col="amount" sort={sort} onSort={onSort} num />
          <SortTh label="Balance" col="balance" sort={sort} onSort={onSort} num /><th></th></tr></thead>
          <tbody>{billRows.map(b => {
            const bal = billBalance(b);
            const done = billStatus(b) === "paid";
            return <tr key={b.id}>
              <td className="doc-id">{b.number}</td><td>{nameOf(db, b.vendorId)}</td><td className="mono subtle">{b.ref || "—"}</td>
              <td className="subtle nowrap">{fmtDate(b.date)}</td><td className="subtle nowrap">{fmtDate(b.dueDate)}</td>
              <td><Badge status={billStatus(b)} />{!done && needsApproval(db.settings, b) && <div><span className="badge amber" title={`Over the ${money(billApprovalLimit(db.settings))} approval limit — an admin approves it before it can be paid`}><span className="dot"></span>Needs approval</span></div>}</td>
              <td className="subtle">{done && paidDate(b) ? fmtDate(paidDate(b)) : "—"}</td>
              <td className="num">{money(Number(b.amount) || 0)}</td>
              <td className="num" style={{ fontWeight: 600 }}>{money(bal)}</td>
              <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
                {!readOnly && bal > 0.005 && needsApproval(db.settings, b) && isAdmin && <button className="btn sm primary" onClick={() => approve(b)}><Ico d={ICONS.check} size={14} />Approve</button>}
                {!readOnly && bal > 0.005 && !needsApproval(db.settings, b) && <button className="btn sm" onClick={() => setPay(b)}><Ico d={ICONS.money} size={14} />Pay</button>}
                {(b.payments || []).length > 0 && <button className="btn ghost icon" title="Payments · print / email remittance" onClick={() => setPay(b)}><Ico d={ICONS.mail} size={15} /></button>}
                {!readOnly && <button className="btn ghost icon" onClick={() => setEdit(withLines(b))} title="Edit"><Ico d={ICONS.edit} size={15} /></button>}
                {!readOnly && <ActionMenu title="More actions">{close => <>
                  <MenuItem onClick={() => { close(); setEdit(withLines(copyBillDraft(db, b))); }}>Copy</MenuItem>
                  {<MenuItem onClick={() => { close(); setRecurFrom(b); }}>Make Recurring</MenuItem>}
                  <MenuItem danger onClick={() => { close(); del(b.id); }}>Delete</MenuItem>
                </>}</ActionMenu>}
              </td>
            </tr>;
          })}</tbody></table>}
    </div>
    {edit && (() => {
      const refTrim = (edit.ref || "").trim();
      const dup = db.bills.find(x => x.id !== edit.id && x.vendorId === edit.vendorId
        && (x.ref || "").trim().toLowerCase() === refTrim.toLowerCase());
      const err = !edit.vendorId ? "Select a vendor." : !refTrim ? "Vendor invoice # (Ref) is required." : dup ? `Already entered as ${dup.number} for this vendor.` : "";
      return <Modal wide title={edit._copyOf ? "Copy of " + edit._copyOf : edit._new ? "New Vendor Bill" : "Edit " + edit.number} onClose={() => { setEdit(null); setBillFiles([]); }}
      foot={<><button className="btn" onClick={() => { setEdit(null); setBillFiles([]); }}>Cancel</button>
        <button className="btn primary" disabled={!!err} onClick={() => save(edit)}>Save Bill</button></>}>
      <div className="row" data-editing="1">
        <Field label="Vendor" hint={edit.vendorId ? termsLabelFor(db, edit.vendorId) : undefined}>
          <select className="select" value={edit.vendorId}
            onChange={e => setEdit({ ...edit, vendorId: e.target.value, dueDate: dueDateFor(db, e.target.value, edit.date) })}>
          <option value="">Select vendor…</option>{pickable(vendors, edit.vendorId).map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</select></Field>
        <Field label="Vendor Ref / Inv #" hint={edit._copyOf ? "Required — this bill's own vendor invoice number" : "Required — the vendor's invoice number"}>
          <input className="input" value={edit.ref} onChange={e => setEdit({ ...edit, ref: e.target.value })}
            style={(!refTrim || dup) ? { borderColor: "var(--neg)" } : undefined} /></Field>
      </div>
      {err && <p className="subtle" style={{ margin: "0 0 8px", color: "var(--neg)" }}>{err}</p>}
      <div className="row">
        <Field label="Bill Date"><input className="input" type="date" value={edit.date}
          onChange={e => setEdit({ ...edit, date: e.target.value, dueDate: dueDateFor(db, edit.vendorId, e.target.value) })} /></Field>
        <Field label="Due Date" hint={edit.vendorId ? "From " + termsLabelFor(db, edit.vendorId) : undefined}>
          <input className="input" type="date" value={edit.dueDate} onChange={e => setEdit({ ...edit, dueDate: e.target.value })} /></Field>
        <Field label="Amount" hint="The total of the lines below">
          <input className="input mono" readOnly value={money(billLinesTotal(edit.lines))} /></Field>
      </div>
      <BillLinesEditor db={db} bill={edit} onChange={lines => setEdit({ ...edit, lines, amount: billLinesTotal(lines) })} />
      <Field label="Notes"><textarea className="input" value={edit.notes} onChange={e => setEdit({ ...edit, notes: e.target.value })} /></Field>
      <div className="divider"></div>
      {edit._new
        ? <Attachments db={db} actions={actions} toast={toast} parentType="bill" parentId={edit.id} readOnly={readOnly} pending={billFiles} onPending={setBillFiles} />
        : <Attachments db={db} actions={actions} toast={toast} parentType="bill" parentId={edit.id} readOnly={readOnly} />}
    </Modal>;
    })()}
    {pay && <PaymentModal db={db} doc={pay} isBill onClose={() => setPay(null)}
      offerFor={d => discountOffer(db, pay, pay.vendorId, d)}
      nextCheckRef={nextCheckNumber(db, db.settings)}
      isRefTaken={(r) => checkNumberTaken(db, r)}
      onSave={async (p) => {
        if (!await actions.recordPayment("bill", pay.id, p)) return false;
        toast("Payment recorded");
        return true;
      }}
      onVoid={async (p) => {
        if (!await actions.deletePayments([p.id])) return false;
        toast(p.ref ? `Check #${p.ref} voided — ${pay.number} is open again` : "Payment voided");
        return true;
      }}
      onPrintCheck={(p) => printDocFor(pay, p)}
      onEmailDoc={(p) => setEmailRemit({ bill: pay, payment: p })}
      onDelete={async (pid) => {
        if (await actions.deletePayments([pid])) {
          setPay(prev => ({ ...prev, payments: (prev.payments || []).filter(x => x.id !== pid) }));
          toast("Payment deleted");
        }
      }} />}
    {payRun && <PayBillsModal db={db} actions={actions} toast={toast} onClose={() => setPayRun(false)} />}
    {viewRemit && <RemittanceView args={viewRemit} ccChoices={ccChoices(db, [viewRemit.vendor?.id])} toast={toast} onClose={() => setViewRemit(null)}
      onEdit={go ? () => { setViewRemit(null); setPay(null); go("payments"); } : undefined} />}
    {emailRemit && <EmailModal docType="remittance"
      title={"Email Remittance · " + (nameOf(db, emailRemit.bill.vendorId))}
      defaultTo={remitEmail(remitVendor(db, db.contacts.find(c => c.id === emailRemit.bill.vendorId)))} ccChoices={ccChoices(db, [emailRemit.bill.vendorId])}
      defaultSubject={`Payment remittance — ${db.settings.company}`}
      defaultBody={`Please find attached remittance advice for our payment of ${money(emailRemit.payment.amount)} dated ${emailRemit.payment.date}.\n\n${db.settings.company}`}
      buildAttachment={() => Promise.resolve(remittancePdf(remitArgs(emailRemit.bill, emailRemit.payment)))}
      onSent={() => setPay(null)}
      onClose={() => setEmailRemit(null)} toast={toast} />}
  </div>;
}

// Batch payment run: select bills, per-item Check vs Electronic, record all,
// then print checks (one per vendor, stubs list every bill) and remittances,
// and confirm the checks came out of the printer clean.
// One payment document per vendor + method: several bills to one vendor paid the
// same way are one check or one remittance. The dialog and the write both group
// through here, so what you see listed is exactly what gets recorded.
function groupSel(rows) {
  const out = []; const m = new Map();
  rows.forEach(r => {
    const k = r.bill.vendorId + "|" + r.method;
    if (!m.has(k)) { m.set(k, { key: k, vendorId: r.bill.vendorId, method: r.method, rows: [] }); out.push(m.get(k)); }
    m.get(k).rows.push(r);
  });
  return out;
}

function PayBillsModal({ db, actions, toast, onClose }) {
  const openBills = db.bills.filter(b => (billBalance(b)) > 0.005);
  const held = b => needsApproval(db.settings, b);   // over the approval limit, not approved: can't be ticked
  const [date, setDate] = useState(todayISO());
  const [cashAccount, setCashAccount] = useState("");   // blank = the default cash account (Checking)
  const [startChk, setStartChk] = useState(() => nextCheckNumber(db, db.settings));
  const [busy, setBusy] = useState(false);
  const [docs, setDocs] = useState(null); // after recording: {checkRuns, remitRuns, checkPaymentIds}
  // Each row starts on the way that vendor was paid last time — a vendor paid
  // by ACH stays ACH — and on Check only for a vendor never paid before.
  const PAY_METHODS = ["Check", "ACH / Wire", "Credit Card", "Other"];
  const lastMethod = (vendorId) => { const m = lastPayMethod(db.bills, vendorId); return PAY_METHODS.includes(m) ? m : "Check"; };
  const [rows, setRows] = useState(() => openBills.map(b => ({
    bill: b, sel: false, amount: round2(billBalance(b)), discount: 0, method: lastMethod(b.vendorId),
  })));
  // The check number or reference typed on a row, keyed by its group (vendor +
  // method — the bills that go on one check or one remittance share it). Kept
  // across selection changes so re-ticking a row doesn't lose a number typed.
  // A check group left blank takes the next number from Starting Check #.
  const [refs, setRefs] = useState({});
  const keyOf = r => r.bill.vendorId + "|" + r.method;
  const [emailRun, setEmailRun] = useState(null);   // a remittance group being emailed
  const upd = (i, patch) => setRows(rs => rs.map((r, x) => x === i ? { ...r, ...patch } : r));
  // Taking a term drops the cash by the discount: the bill still closes because
  // amount + discount settles it.
  const updDiscount = (i, v) => setRows(rs => rs.map((r, x) => x === i
    ? { ...r, discount: v, amount: round2(Math.max(0, billBalance(r.bill) - (Number(v) || 0))), sel: true } : r));
  // Narrow the list to one vendor. Select / Deselect all act on what's shown;
  // a bill ticked and then filtered out is still paid, and the note under the
  // table says so.
  const [vendorF, setVendorF] = useState("");
  const billVendors = [...new Set(openBills.map(b => b.vendorId).filter(Boolean))]
    .map(id => ({ id, name: nameOf(db, id) })).sort((a, b) => a.name.localeCompare(b.name));
  const shows = r => !vendorF || r.bill.vendorId === vendorF;
  const shown = rows.map((r, i) => ({ r, i })).filter(({ r }) => shows(r));
  const hiddenTicked = rows.filter(r => r.sel && !shows(r)).length;
  const setAll = (s) => setRows(rs => rs.map(r => shows(r) && !held(r.bill) ? { ...r, sel: s } : r));
  // One method for everything ticked, in one go.
  const setSelMethod = (m) => setRows(rs => rs.map(r => r.sel ? { ...r, method: m } : r));
  // Changing a row's method moves that vendor's other ticked rows with it —
  // one vendor is normally paid one way — unless they were set differently on
  // purpose (they're then flagged below).
  const updMethod = (i, m) => setRows(rs => {
    const v = rs[i].bill.vendorId, was = rs[i].method;
    return rs.map((r, x) => x === i ? { ...r, method: m, sel: true }
      : r.sel && r.bill.vendorId === v && r.method === was ? { ...r, method: m } : r);
  });
  // What each bill's vendor terms are worth if this run's date is inside the
  // window — never more than the bill's balance.
  const offerOn = (bill) => {
    const o = discountOffer(db, bill, bill.vendorId, date);
    if (!o || o.expired) return null;
    const amount = round2(Math.min(o.amount, billBalance(bill)));
    return amount > 0 ? { ...o, amount } : null;
  };
  const available = rows.map(r => offerOn(r.bill));
  const untaken = available.filter((o, i) => o && round2(Number(rows[i].discount) || 0) !== o.amount);
  const takeAllDiscounts = () => setRows(rs => rs.map((r, i) => {
    const o = available[i];
    return o ? { ...r, discount: o.amount, amount: round2(Math.max(0, billBalance(r.bill) - o.amount)), sel: true } : r;
  }));
  const sel = rows.filter(r => r.sel && !held(r.bill) && (Number(r.amount) > 0 || Number(r.discount) > 0));
  const total = sum(sel, r => Number(r.amount) || 0);
  const groups = groupSel(sel);
  const eGroups = groups.filter(g => g.method !== "Check");
  const checkCount = new Set(sel.filter(r => r.method === "Check").map(r => r.bill.vendorId)).size;
  // Every group's number: typed, or for a check the next off the stack (only
  // the blank ones consume numbers).
  const refFor = (() => {
    let chk = parseInt(startChk, 10);
    const out = {};
    groups.forEach(g => {
      const typed = (refs[g.key] || "").trim();
      out[g.key] = typed || (g.method === "Check" ? (isNaN(chk) ? "" : String(chk++)) : "");
    });
    return out;
  })();
  // One reference for everything ticked, typed once above the table instead of
  // on each row. It fills every ticked group (vendor + method): the bills for
  // one vendor share it, and one ACH confirmation can cover a batch to several
  // vendors. Checks are one per vendor, so with checks to more than one vendor
  // ticked, the numbers come from Starting Check # (or each row) instead.
  const selGroupKeys = [...new Set(sel.map(keyOf))];
  const selCheckVendors = new Set(sel.filter(r => r.method === "Check").map(r => r.bill.vendorId)).size;
  const selMethod = sel.length && sel.every(r => r.method === sel[0].method) ? sel[0].method : "";
  const bulkRefBlocked = selCheckVendors > 1 || (sel.length > 0 && !selMethod);
  const bulkRef = (() => { const v = selGroupKeys.map(k => refs[k] || ""); return v.length && v.every(x => x === v[0]) ? v[0] : ""; })();
  const setBulkRef = (v) => setRefs(p => ({ ...p, ...Object.fromEntries(selGroupKeys.map(k => [k, v])) }));
  const autoChecks = groups.some(g => g.method === "Check" && !(refs[g.key] || "").trim());
  // A vendor being paid two ways in one run is almost always a row left on the
  // wrong method — say so before anything is recorded.
  const mixed = [...new Set(sel.map(r => r.bill.vendorId))].map(v => {
    const by = {}; sel.filter(r => r.bill.vendorId === v).forEach(r => { by[r.method] = (by[r.method] || 0) + 1; });
    return Object.keys(by).length > 1 ? `${nameOf(db, v)} is being paid ${Object.entries(by).map(([m, c]) => `${c} by ${m}`).join(" and ")}` : null;
  }).filter(Boolean);
  // Every check number this run will use, checked against the register (and
  // each other) up front.
  const runRefs = groups.filter(g => g.method === "Check").map(g => refFor[g.key]);
  const dupes = runRefs.filter((r, i) => r && runRefs.indexOf(r) !== i);
  const chkErr = !checkCount ? ""
    : autoChecks && !/^\d+$/.test(String(startChk).trim()) ? "Enter the number of the first check on the stack, or a check # on each check row."
      : dupes.length ? `Check #${dupes[0]} is on two checks in this run.`
        : runRefs.filter(r => checkNumberTaken(db, r)).map(r => "#" + r).join(", ");
  // A bill can be part-paid — the rest stays open for a later run — but never
  // paid past what it owes.
  const overRows = sel.filter(r => applyAgainst(billBalance(r.bill), r.amount, r.discount).over);
  const partCount = sel.filter(r => applyAgainst(billBalance(r.bill), r.amount, r.discount).partial).length;
  const overErr = overRows.length ? `More than the balance: ${overRows.map(r => r.bill.ref || r.bill.number).join(", ")}. A bill can be part-paid, not overpaid.` : "";
  const err = chkErr ? (chkErr.startsWith("#") ? `Already used: ${chkErr}. Void those checks or start from a different number.` : chkErr) : overErr;

  const record = async () => {
    setBusy(true);
    // Each group carries the number on its row: a check's typed number or the
    // next from Starting Check #, an electronic payment's confirmation /
    // trace number, so the payment can be traced back to the bank.
    groups.forEach(g => { g.ref = refFor[g.key]; });
    const entries = groups.flatMap(g => g.rows.map(r => ({
      parentType: "bill", parentId: r.bill.id,
      payment: { id: uid(), amount: Number(r.amount) || 0, discount: Number(r.discount) || 0, date, method: g.method, ref: g.ref, cashAccount },
    })));
    const written = await actions.recordPayments(entries);
    setBusy(false);
    if (!written) return;
    toast(`${sel.length} payment${sel.length > 1 ? "s" : ""} recorded — ${money(total)}`);
    const vend = id => remitVendor(db, db.contacts.find(c => c.id === id));
    const lines = g => g.rows.map(r => ({ ref: r.bill.ref || r.bill.number, date: r.bill.date, desc: r.bill.notes,
      invoiceAmount: Number(r.bill.amount) || 0, discount: Number(r.discount) || 0, amount: Number(r.amount) || 0 }));
    const checkGroups = groups.filter(g => g.method === "Check");
    setDocs({
      checkRuns: checkGroups.map(g => ({
        payment: { amount: sum(g.rows, r => Number(r.amount) || 0), date, ref: g.ref },
        vendor: vend(g.vendorId), memo: g.rows.map(r => r.bill.ref || r.bill.number).join(", ").slice(0, 60),
        stubLines: lines(g),
      })),
      remitRuns: groups.filter(g => g.method !== "Check").map(g => ({
        payment: { amount: sum(g.rows, r => Number(r.amount) || 0), date, ref: g.ref, method: g.method },
        vendor: vend(g.vendorId), lines: lines(g), settings: db.settings,
      })),
      checkRefs: checkGroups.map(g => g.ref),
      checkPaymentIds: entries.filter(e => e.payment.method === "Check").map(e => e.payment.id),
    });
  };

  const voidChecks = async () => {
    if (!confirm(`Void ${docs.checkPaymentIds.length} check payment${docs.checkPaymentIds.length > 1 ? "s" : ""}? Those bills reopen and the check numbers are free again.`)) return;
    setBusy(true);
    const ok = await actions.deletePayments(docs.checkPaymentIds);
    setBusy(false);
    if (!ok) return;
    toast(`Voided check${docs.checkRefs.length > 1 ? "s" : ""} ${docs.checkRefs.map(r => "#" + r).join(", ")} — bills reopened`);
    onClose();
  };

  if (docs) return <><Modal title="Payments Recorded" onClose={onClose}
    foot={<>
      {docs.checkPaymentIds.length > 0 && <button className="btn danger" disabled={busy} style={{ marginRight: "auto" }} onClick={voidChecks}>
        <Ico d={ICONS.trash} size={15} />Checks Didn't Print — Void</button>}
      <button className="btn primary" disabled={busy} onClick={onClose}><Ico d={ICONS.check} size={15} />
        {docs.checkPaymentIds.length > 0 ? "Printed Correctly — Save" : "Done"}</button>
    </>}>
    <p className="subtle" style={{ marginTop: 0 }}>Print on the right paper: checks on your check stock at 100% scale, remittances on plain paper (email them from each bill's payment history if preferred).</p>
    <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
      {docs.checkRuns.length > 0 && <button className="btn primary" onClick={() => window.open(URL.createObjectURL(checksPdf(docs.checkRuns, db.settings)), "_blank")}>
        <Ico d={ICONS.print} size={15} />Print {docs.checkRuns.length} Check{docs.checkRuns.length > 1 ? "s" : ""}</button>}
      {docs.remitRuns.length > 0 && <button className="btn" onClick={() => window.open(URL.createObjectURL(remittancesPdf(docs.remitRuns)), "_blank")}>
        <Ico d={ICONS.print} size={15} />Print {docs.remitRuns.length} Remittance{docs.remitRuns.length > 1 ? "s" : ""}</button>}
    </div>
    {docs.remitRuns.length > 0 && <>
      <div className="divider"></div>
      <div className="subtle" style={{ fontWeight: 600, marginBottom: 8 }}>Email a remittance
        <span style={{ fontWeight: 400 }}> · goes to the vendor's A/P contact, with the advice attached</span></div>
      <table><thead><tr><th>Vendor</th><th>Method</th><th className="num">Amount</th><th></th></tr></thead>
        <tbody>{docs.remitRuns.map((r, i) => <tr key={i}>
          <td style={{ fontWeight: 600 }}>{r.vendor?.name || "—"}</td>
          <td className="subtle">{r.payment.method}{r.payment.ref ? " · " + r.payment.ref : ""}</td>
          <td className="num">{money(r.payment.amount)}</td>
          <td style={{ textAlign: "right" }}>
            <button className="btn sm" onClick={() => setEmailRun(r)}><Ico d={ICONS.mail} size={14} />Email</button>
          </td>
        </tr>)}</tbody></table>
    </>}
    {docs.checkRefs.length > 0 && <p className="subtle" style={{ marginBottom: 0 }}>
      Checks used: <span className="mono">{docs.checkRefs.map(r => "#" + r).join(", ")}</span>. If any of them misfeeds, void the run and re-run it — the bills reopen and those numbers become available again.
    </p>}
  </Modal>
  {emailRun && <EmailModal docType="remittance"
    title={"Email Remittance · " + (emailRun.vendor?.name || "")}
    defaultTo={remitEmail(emailRun.vendor)} ccChoices={ccChoices(db, [emailRun.vendor?.id])}
    defaultSubject={`Remittance advice — ${money(emailRun.payment.amount)} from ${db.settings.company}`}
    defaultBody={`Please find attached remittance advice for our payment of ${money(emailRun.payment.amount)} dated ${fmtDate(emailRun.payment.date)}${emailRun.payment.ref ? ` (reference ${emailRun.payment.ref})` : ""}.\n\n${db.settings.company}`}
    buildAttachment={() => Promise.resolve(remittancePdf(emailRun))}
    onClose={() => setEmailRun(null)} toast={toast} />}
  </>;

  return <Modal wide title="Pay Bills" onClose={onClose}
    foot={<><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || sel.length === 0 || !!err} onClick={record}>
        {busy ? "Recording…" : `Record ${sel.length} Payment${sel.length === 1 ? "" : "s"} · ${money(total)}`}</button></>}>
    <div className="row">
      <Field label="Payment Date"><input className="input" type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
      <Field label="Starting Check #" hint="Checks with no number typed on their row are numbered from here, one per vendor">
        <input className="input mono" value={startChk} onChange={e => setStartChk(e.target.value)} placeholder="1001"
          style={chkErr ? { borderColor: "var(--neg)" } : undefined} /></Field>
      <Field label="Pay From" hint={"Default: " + (accountLabel(db, accountSettings(db.settings).cash) || "Checking")}>
        <AccountSelect db={db} value={cashAccount} onChange={setCashAccount} types={["Cash"]} blank="— default cash account —" /></Field>
    </div>
    {err && <p className="subtle" style={{ margin: "0 0 8px", color: "var(--neg)" }}>{err}</p>}
    <div className="toolbar" style={{ marginBottom: 8 }}>
      <span className="subtle">Tick the bills this run pays. Lower a Pay Amount to part-pay a bill; the rest stays open.{partCount ? ` · ${partCount} part-paid` : ""}</span>
      {untaken.length > 0 && <button className="btn sm" onClick={takeAllDiscounts}>
        Take {untaken.length} available discount{untaken.length === 1 ? "" : "s"} · {money(sum(untaken, o => o.amount))}</button>}
      <button className="btn sm" style={{ marginLeft: "auto" }} disabled={shown.every(({ r }) => r.sel)} onClick={() => setAll(true)}>Select all</button>
      <button className="btn sm" disabled={!shown.some(({ r }) => r.sel)} onClick={() => setAll(false)}>Deselect all</button>
    </div>
    {sel.length > 0 && <div className="toolbar" style={{ marginBottom: 8, padding: "8px 10px", background: "var(--accent-wash)", borderRadius: 9 }}>
      <b>{sel.length} ticked</b>
      {/* The method the ticked bills are on shows pressed; either can be picked at any time. */}
      <span style={{ display: "inline-flex", gap: 4, alignItems: "center" }}><span className="subtle">Pay by</span>
        {["Check", "ACH / Wire"].map(m => <button key={m} type="button" aria-pressed={selMethod === m}
          className={"btn sm" + (selMethod === m ? " primary" : "")} onClick={() => setSelMethod(m)}>{m}</button>)}</span>
      <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
        <span className="subtle">{selMethod === "Check" ? "Check #" : selMethod ? "Reference" : "Check # / Ref"}</span>
        <input className="input mono" style={{ width: 150 }} value={bulkRef} disabled={bulkRefBlocked}
          placeholder={bulkRefBlocked ? (selMethod ? "one per vendor" : "type on each row") : selMethod === "Check" ? (refFor[selGroupKeys[0]] || "next #") : "Confirmation #"}
          title={bulkRefBlocked && !selMethod ? "The ticked bills are on different methods — pick one above, or type each on its row"
            : bulkRefBlocked ? "Checks to several vendors are numbered from Starting Check #, one per vendor — or type each on its row"
            : "Applies to every ticked bill — they go on one check or one remittance per vendor"}
          onChange={e => setBulkRef(e.target.value)} /></span>
      {bulkRefBlocked && <span className="subtle" style={{ fontSize: 12 }}>{!selMethod ? "Mixed methods — pick one to type a single reference"
        : `${selCheckVendors} vendors by check — numbered from Starting Check #`}</span>}
    </div>}
    <div className="toolbar" style={{ marginBottom: 8 }}>
      <select className="select" style={{ maxWidth: 240 }} value={vendorF} onChange={e => setVendorF(e.target.value)} aria-label="Filter by vendor">
        <option value="">All vendors</option>{billVendors.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}</select>
      {vendorF && <button className="btn sm ghost" onClick={() => setVendorF("")}>Clear filter</button>}
      <span className="subtle">Showing {shown.length} of {rows.length} open bill{rows.length === 1 ? "" : "s"}</span>
    </div>
    <table><thead><tr><th></th><th>Vendor</th><th>Bill / Ref</th><th>Due</th><th className="num">Balance</th><th className="num">Discount</th><th className="num">Pay Amount</th><th className="num">Left open</th><th>Method</th><th>Check # / Ref</th></tr></thead>
      <tbody>{shown.length === 0 && <tr><td colSpan={10} className="subtle" style={{ textAlign: "center", padding: 16 }}>No open bills match the filter.</td></tr>}
        {shown.map(({ r, i }) => {
        const bal = billBalance(r.bill);
        const fit = applyAgainst(bal, r.amount, r.discount);
        return <tr key={r.bill.id}>
          <td><input type="checkbox" checked={r.sel} disabled={held(r.bill)} title={held(r.bill) ? "Needs an admin's approval before it can be paid" : undefined} onChange={e => upd(i, { sel: e.target.checked })} /></td>
          <td style={{ fontWeight: 600, minWidth: 160 }}>{nameOf(db, r.bill.vendorId)}{held(r.bill) && <div><span className="badge amber"><span className="dot"></span>Needs approval</span></div>}</td>
          <td className="mono subtle">{r.bill.ref || r.bill.number}</td>
          <td className="subtle nowrap">{fmtDate(r.bill.dueDate)}</td>
          <td className="num">{money(bal)}</td>
          <td className="num">
            <input className="input mono" style={{ maxWidth: 100, textAlign: "right" }} type="number" step="any" value={r.discount}
              title="Early-payment discount taken — the bill still closes" onChange={e => updDiscount(i, e.target.value)} />
            {available[i] && round2(Number(r.discount) || 0) !== available[i].amount &&
              <div><button className="btn sm" style={{ marginTop: 4 }} title={`${available[i].label}, until ${fmtDate(available[i].until)}`}
                onClick={() => updDiscount(i, available[i].amount)}>Take {money(available[i].amount)}</button></div>}
          </td>
          <td className="num"><input className="input mono" type="number" step="any" value={r.amount}
            onChange={e => upd(i, { amount: e.target.value, sel: true })}
            style={{ maxWidth: 110, textAlign: "right", ...(r.sel && fit.over ? { borderColor: "var(--neg)" } : {}) }} /></td>
          <td className="num">{!r.sel ? null
            : fit.over ? <span style={{ color: "var(--neg)", fontSize: 12 }}>over by {money(Math.abs(fit.left))}</span>
              : fit.partial ? <span className="mono" title="Part payment — the rest stays open">{money(fit.left)}</span>
                : <span className="subtle" style={{ fontSize: 12 }}>paid in full</span>}</td>
          <td><select className="select" style={{ minWidth: 110 }} value={r.method} onChange={e => updMethod(i, e.target.value)}>
            {PAY_METHODS.map(m => <option key={m}>{m}</option>)}
          </select></td>
          {/* Shared by the bills on the same check / remittance: typing here fills them all. */}
          <td><input className="input mono" style={{ width: 130 }} value={refs[keyOf(r)] || ""}
            placeholder={r.method === "Check" ? (r.sel && refFor[keyOf(r)] ? refFor[keyOf(r)] : "next #") : "Confirmation #"}
            title={r.method === "Check" ? "Check number — blank takes the next from Starting Check #" : "The bank's confirmation or trace number — prints on the remittance"}
            onChange={e => { const v = e.target.value; setRefs(p => ({ ...p, [keyOf(r)]: v })); if (!r.sel) upd(i, { sel: true }); }} /></td>
        </tr>;
      })}</tbody></table>
    {hiddenTicked > 0 && <p className="subtle" style={{ margin: "10px 0 0", color: "var(--warn)" }}>
      {hiddenTicked} ticked bill{hiddenTicked === 1 ? " is" : "s are"} hidden by the filter and will still be paid.</p>}
    {mixed.length > 0 && <div style={{ margin: "10px 0 0", padding: "10px 12px", background: "var(--warn-wash)", borderRadius: 9 }}>
      <b>Check the methods:</b> {mixed.join("; ")}. If that's not intended, change the odd one out before recording.</div>}
    <div style={{ margin: "10px 0 0", fontWeight: 600 }}>This run: {checkCount > 0 ? `${checkCount} check${checkCount > 1 ? "s" : ""} to print (${runRefs.map(r => "#" + r).join(", ")})` : "no checks"}
      {eGroups.length > 0 ? ` · ${eGroups.length} electronic payment${eGroups.length > 1 ? "s" : ""} with a remittance` : ""}</div>
    <p className="subtle" style={{ marginBottom: 0 }}>Multiple bills for the same vendor and method combine into one check or one remittance, with every bill listed on the stub — and share one Check # / Ref. An electronic payment's reference is optional; it prints on the remittance and identifies the payment in the register.</p>
  </Modal>;
}

/* ---------- Itemized bill (migration 041) ----------
   The vendor's invoice line by line: what it was, qty × price, the account it
   posts to (blank: the bill's / vendor's default) and the job and cost category
   it is a cost of, so one invoice can carry material or services for several
   jobs. A new line starts on the job and category of the line above it. */
// The editor always works in lines: a new bill starts on one, and a bill
// entered as a single amount opens as one line carrying its amount, account,
// job and category — saved, it is the same bill, now itemized.
const withLines = b => ((b.lines || []).length ? { ...b, lines: b.lines.map(l => ({ ...l })) } : { ...b, lines: [{ id: uid(), desc: "", qty: 1,
  unitPrice: Number(b.amount) || "", account: b.expenseAccount || "", salesOrderId: b.salesOrderId || "", costCategory: b.costCategory || "" }] });
const lineAmt = l => round2((l.qty === "" || l.qty == null ? 1 : Number(l.qty) || 0) * (Number(l.unitPrice) || 0));
const billLinesTotal = lines => round2((lines || []).reduce((t, l) => t + lineAmt(l), 0));

function BillLinesEditor({ db, bill, onChange }) {
  const lines = bill.lines || [];
  const set = (id, patch) => onChange(lines.map(l => l.id === id ? { ...l, ...patch } : l));
  const add = () => { const last = lines[lines.length - 1] || {};
    onChange([...lines, { id: uid(), desc: "", qty: 1, unitPrice: "", account: last.account || "", salesOrderId: last.salesOrderId || "", costCategory: last.costCategory || "" }]); };
  const remove = id => onChange(lines.filter(l => l.id !== id));
  const byJob = {};
  lines.forEach(l => { const k = l.salesOrderId || ""; byJob[k] = round2((byJob[k] || 0) + lineAmt(l)); });
  const jobKeys = Object.keys(byJob);
  return <div style={{ marginBottom: 12 }}>
    <div style={{ overflowX: "auto", overflowY: "hidden" }}><table className="li-table">
      <thead><tr><th style={{ minWidth: 200 }}>Description</th><th style={{ minWidth: 190 }}>Job / Cost Category</th><th style={{ minWidth: 170 }}>Account</th>
        <th className="num" style={{ width: 70 }}>Qty</th><th className="num" style={{ width: 110 }}>Unit Price</th><th className="num" style={{ width: 100 }}>Amount</th><th></th></tr></thead>
      <tbody>{lines.map(l => <tr key={l.id}>
        <td><AutoTextarea className="input" value={l.desc} placeholder="As on the vendor's invoice" onChange={e => set(l.id, { desc: e.target.value })} /></td>
        <td><JobSelect db={db} value={l.salesOrderId} blank="— no job —" onChange={v => set(l.id, { salesOrderId: v })} />
          {l.salesOrderId && <div style={{ marginTop: 4 }}><CostCategorySelect value={l.costCategory} onChange={v => set(l.id, { costCategory: v })} /></div>}</td>
        <td><AccountSelect db={db} value={l.account} onChange={v => set(l.id, { account: v })} groups={["expense", "cos", "liability", "asset"]}
          blank={"Default · " + (expenseAccountOfBill(db, bill) || "—")} /></td>
        <td><input className="input mono" type="number" step="any" value={l.qty} onChange={e => set(l.id, { qty: e.target.value })} style={{ textAlign: "right" }} /></td>
        <td><input className="input mono" type="number" step="any" value={l.unitPrice} onChange={e => set(l.id, { unitPrice: e.target.value })} style={{ textAlign: "right" }} /></td>
        <td className="num mono">{money(lineAmt(l))}</td>
        <td>{lines.length > 1 && <button className="btn ghost icon" title="Remove line" onClick={() => remove(l.id)}><Ico d={ICONS.trash} size={15} /></button>}</td>
      </tr>)}</tbody>
    </table></div>
    <div style={{ display: "flex", gap: 12, alignItems: "flex-start", flexWrap: "wrap", marginTop: 8 }}>
      <button className="btn sm" onClick={add}><Ico d={ICONS.plus} size={14} />Add Line</button>
      <div className="subtle" style={{ marginLeft: "auto", fontSize: 12.5, textAlign: "right" }}>
        {jobKeys.length > 1 || jobKeys[0] ? jobKeys.map(k => <div key={k}>{k ? jobOptionLabel(db, db.salesOrders.find(s => s.id === k) || { number: "?" }) : "No job"} · <span className="mono">{money(byJob[k])}</span></div>) : null}
        <div style={{ fontWeight: 600, color: "var(--ink)", marginTop: 2 }}>Bill total <span className="mono">{money(billLinesTotal(lines))}</span></div>
      </div>
    </div>
  </div>;
}
