// Month-End Close → Year-End → Year-End Package: pick the reports (all ticked), then save the whole set as one PDF
// or one Excel workbook for the CPA (lib/yearEndPackage.jsx draws each report as Reports shows it).
import { useState } from "react";
import { saveBlob } from "../lib/saveFile.js";
import { fmtDate } from "../lib/helpers.js";
import { Modal } from "./ui.jsx";

// Kept here too so the dialog opens without loading the report code; the builder checks them against its own list.
const ITEMS = [
  ["is", "Income Statement — vs prior year"], ["isMonths", "Income Statement — by month"], ["bs", "Balance Sheet — beginning vs end of year"],
  ["eq", "Statement of Owner's Equity"], ["m1", "Book-to-Tax Adjustments (M-1)"], ["tb", "Trial Balance"], ["gl", "General Ledger (detail)"], ["journal", "Journal"],
  ["loanSched", "Loan Schedule"], ["dep", "Depreciation Schedule"], ["payrollSum", "Payroll Summary"], ["v1099", "1099 Vendor Report"],
  ["ar", "Aged Receivables at year end"], ["ap", "Aged Payables at year end"], ["reconSummary", "Reconciliation Summary"],
];

export default function YearEndPackageModal({ db, year, toast, onClose }) {
  const [pick, setPick] = useState(() => Object.fromEntries(ITEMS.map(([k]) => [k, true])));
  const [busy, setBusy] = useState("");
  const ids = ITEMS.map(([k]) => k).filter(k => pick[k]);
  const run = async (what) => {
    setBusy(what);
    try {
      const m = await import("../lib/yearEndPackage.jsx");
      if (what === "pdf") { const { blob, filename } = await m.yearEndPdf(db, year, ids); saveBlob(blob, filename); }
      else await m.yearEndWorkbook(db, year, ids);
      toast(what === "pdf" ? "Year-end package saved as PDF" : "Year-end package saved as Excel");
    } catch (e) { toast("⚠ Couldn't make the package: " + (e.message || e)); }
    setBusy("");
  };
  const fy = (() => { const m = (db.settings.accounts || {}).fiscalYearEndMonth || 12; return m === 12 ? `Jan 1 – Dec 31, ${year}` : `the fiscal year ending ${fmtDate(new Date(Date.UTC(Number(year), m, 0)).toISOString().slice(0, 10))}`; })();
  return <Modal title={`Year-End Package ${year}`} onClose={onClose}
    foot={<><button className="btn" onClick={onClose}>Close</button>
      <button className="btn" disabled={!!busy || !ids.length} onClick={() => run("xlsx")}>{busy === "xlsx" ? "Making…" : "Save Excel"}</button>
      <button className="btn primary" disabled={!!busy || !ids.length} onClick={() => run("pdf")}>{busy === "pdf" ? "Making…" : "Save PDF"}</button></>}>
    <p className="subtle" style={{ marginTop: 0 }}>Everything your CPA prepares the return from, for {fy}: one PDF with a contents page, or one Excel workbook with a sheet per report.
      Each is the same report as under Reports, so they all agree. Lock December first so nothing changes after you send it.</p>
    <div style={{ columns: 2, columnGap: 24 }}>
      {ITEMS.map(([k, label]) => <label key={k} style={{ display: "flex", gap: 8, alignItems: "center", padding: "3px 0", breakInside: "avoid" }}>
        <input type="checkbox" checked={!!pick[k]} onChange={e => setPick({ ...pick, [k]: e.target.checked })} />{label}</label>)}
    </div>
    <p className="subtle" style={{ marginBottom: 0 }}>For an IRS records request, add the Audit Trail report (Reports → Company) for the same year.</p>
  </Modal>;
}
