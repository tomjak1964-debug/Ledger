// Import ADP's Payroll Summary (lib/payroll.js): one journal entry per check date — gross pay to wages, the
// employer's taxes to payroll tax expense, and two checking lines that the bank statement's "Wage Pay" and
// "ADP Tax" debits clear against. A payroll already in the books (an entry for that date, or its bank debits
// booked another way) is shown and left unticked; so is one in a locked month.
import { useState, useRef } from "react";
import { uid, money, fmtDate } from "../lib/helpers.js";
import { parsePayrollSummary, payrollEntry, alreadyBooked } from "../lib/payroll.js";
import { cashRegister } from "../calc/bankRecon.js";
import { accountSettings } from "../calc/accounts.js";
import AccountSelect from "./AccountSelect.jsx";
import { Modal, Field } from "./ui.jsx";

// Rows of cells from an .xlsx (ExcelJS, loaded only when used) or a .csv.
async function readRows(file) {
  if (/\.csv$/i.test(file.name)) {
    const text = await file.text();
    return text.split(/\r?\n/).map(line => {
      const out = []; let cur = "", q = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (q) { if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
        else if (ch === '"') q = true; else if (ch === ",") { out.push(cur); cur = ""; } else cur += ch;
      }
      out.push(cur); return out;
    });
  }
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const rows = [];
  wb.worksheets[0].eachRow({ includeEmpty: false }, r => rows.push(r.values.slice(1).map(v =>
    v && typeof v === "object" && !(v instanceof Date) ? ("result" in v ? v.result : v.richText ? v.richText.map(t => t.text).join("") : v.text ?? "") : v)));
  return rows;
}

const byNumber = (db, n) => (db.accounts || []).some(a => String(a.number) === n) ? n : "";
export default function PayrollImportModal({ db, actions, toast, onClose }) {
  const acct = accountSettings(db.settings);
  const saved = acct.payroll || {};
  const [accounts, setAccounts] = useState({
    wages: saved.wages || byNumber(db, "6000"), taxes: saved.taxes || byNumber(db, "6100"),
    cash: saved.cash || String(acct.cash || ""), deductions: saved.deductions || "",
  });
  const [parsed, setParsed] = useState(null);      // { runs, problems, file }
  const [pick, setPick] = useState({});
  const [busy, setBusy] = useState(false);
  const fileRef = useRef(null);
  const lock = acct.lockDate || "";

  const onFile = async (f) => {
    if (!f) return;
    setBusy(true);
    try {
      const { runs, problems } = parsePayrollSummary(await readRows(f));
      const register = cashRegister(db, accounts.cash);
      const rows = runs.map(r => ({ ...r, booked: alreadyBooked(db, r, register), locked: !!lock && r.date <= lock }));
      setParsed({ runs: rows, problems, file: f.name });
      setPick(Object.fromEntries(rows.map(r => [r.date, !r.booked && !r.locked])));
    } catch (e) { toast("⚠ " + (e.message || e)); }
    finally { setBusy(false); if (fileRef.current) fileRef.current.value = ""; }
  };

  const chosen = (parsed?.runs || []).filter(r => pick[r.date]);
  const needDed = chosen.some(r => r.deductions);
  const missing = !accounts.wages ? "Pick the wages account" : !accounts.taxes ? "Pick the payroll tax account" : !accounts.cash ? "Pick the account payroll is paid from"
    : needDed && !accounts.deductions ? "Some payrolls have deductions — pick the liability they're held in" : "";

  const importRuns = async () => {
    setBusy(true);
    let done = 0;
    try {
      for (const r of chosen) {
        const j = await actions.saveJournalEntry({ id: uid(), _new: true, ...payrollEntry(r, accounts, uid) });
        if (j) done++;
      }
      if (JSON.stringify(saved) !== JSON.stringify(accounts))
        await actions.saveSettings({ ...db.settings, accounts: { ...db.settings.accounts, payroll: accounts } });
      if (done) toast(`${done} payroll${done === 1 ? "" : "s"} booked`);
      if (done === chosen.length) onClose();
    } finally { setBusy(false); }
  };

  const status = r => r.booked ? (r.booked.how === "entry" ? "Already imported" : "Already in the books (bank debits booked)")
    : r.locked ? "Locked month" : "New";
  return <Modal wide title="Import Payroll (ADP)" onClose={onClose}
    foot={<>
      {missing && parsed && <span className="subtle" style={{ marginRight: "auto", color: "var(--neg)" }}>{missing}</span>}
      <button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy || !chosen.length || !!missing} onClick={importRuns}>
        {busy ? "Booking…" : `Book ${chosen.length} Payroll${chosen.length === 1 ? "" : "s"}`}</button></>}>
    <p className="subtle" style={{ marginTop: 0 }}>In ADP, run <b>Reports → Payroll Summary</b> for the check dates you want and export it (Excel or CSV).
      Each check date becomes one journal entry: gross pay to wages, the employer's taxes to payroll tax expense, and two payments from checking — the
      net pay (<i>Wage Pay</i> on the bank statement) and the taxes ADP collects (<i>ADP Tax</i>) — which the bank reconciliation then matches.</p>
    <div className="row">
      <Field label="Wages (gross pay)"><AccountSelect db={db} value={accounts.wages} onChange={v => setAccounts({ ...accounts, wages: v })} types={["Expenses", "Cost of Sales"]} blank="— pick —" /></Field>
      <Field label="Employer payroll taxes"><AccountSelect db={db} value={accounts.taxes} onChange={v => setAccounts({ ...accounts, taxes: v })} types={["Expenses", "Cost of Sales"]} blank="— pick —" /></Field>
      <Field label="Paid from"><AccountSelect db={db} value={accounts.cash} onChange={v => setAccounts({ ...accounts, cash: v })} types={["Cash"]} blank="— pick —" /></Field>
      {(needDed || accounts.deductions) && <Field label="Deductions held in" hint="401k and other deductions, until they're paid on">
        <AccountSelect db={db} value={accounts.deductions} onChange={v => setAccounts({ ...accounts, deductions: v })} types={["Other Current Liabilities"]} blank="— pick —" /></Field>}
    </div>
    <Field label="Payroll Summary file" hint=".xlsx or .csv, as ADP exports it">
      <input ref={fileRef} type="file" accept=".xlsx,.csv" className="input" disabled={busy} onChange={e => onFile(e.target.files?.[0])} /></Field>
    {parsed && <>
      {parsed.problems.length > 0 && <div style={{ padding: "10px 12px", background: "var(--warn-wash)", borderRadius: 9, margin: "8px 0" }}>
        <b>Check these in the file:</b><ul style={{ margin: "6px 0 0", paddingLeft: 20 }}>{parsed.problems.map(p => <li key={p}>{p}</li>)}</ul></div>}
      <table><thead><tr><th></th><th>Check date</th><th className="num">Employees</th><th className="num">Gross pay</th><th className="num">Tax withheld</th>
        <th className="num">Deductions</th><th className="num">Net pay</th><th className="num">Employer taxes</th><th className="num">ADP Tax debit</th><th>Status</th></tr></thead>
        <tbody>{parsed.runs.map(r => <tr key={r.date} style={pick[r.date] ? {} : { opacity: 0.6 }}>
          <td><input type="checkbox" checked={!!pick[r.date]} disabled={r.locked} onChange={e => setPick({ ...pick, [r.date]: e.target.checked })} /></td>
          <td className="nowrap">{fmtDate(r.date)}</td>
          <td className="num">{r.employees}</td>
          <td className="num">{money(r.gross)}</td><td className="num">{money(r.tax)}</td><td className="num">{money(r.deductions)}</td>
          <td className="num">{money(r.net)}</td><td className="num">{money(r.employer)}</td><td className="num">{money(r.taxDebit)}</td>
          <td className="subtle" style={{ fontSize: 12.5, color: r.booked || r.locked ? "var(--warn)" : undefined }}>{status(r)}</td>
        </tr>)}</tbody></table>
      {parsed.runs.some(r => r.booked) && <p className="subtle" style={{ marginBottom: 0 }}>
        "Already in the books" means its bank debits were booked from the statement, so importing it too would count it twice — leave it unticked
        unless you've removed those first.</p>}
    </>}
  </Modal>;
}
