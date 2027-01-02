// The year-end package for the CPA: the reports the tax return is prepared from, for one fiscal year, as one PDF
// (a cover page with the contents, then each report from a new page) and one Excel workbook (a sheet per report).
// Each report is the same one Reports shows, drawn off-screen in the layout the CPA needs — the income statement
// against the prior year, the balance sheet beginning vs end of year — so the package always agrees with the
// screen. The same set, with the audit trail, answers an IRS request for the books.
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { REPORTS } from "../views/Reports.jsx";
import { reportPackagePdf, tableRows } from "./reportPdf.js";
import { fmtDate } from "./helpers.js";
import { accountSettings } from "../calc/accounts.js";

// What goes in, in order. `range` reports cover the year; `asOf` ones are as of its last day; `dec` the last month.
export const PACKAGE_ITEMS = [
  { key: "is", title: "Income Statement", props: { initialLayout: "prior" }, sheet: "Income Statement", when: "range", note: "vs prior year" },
  { key: "is", id: "isMonths", title: "Income Statement by Month", props: { initialLayout: "months" }, sheet: "IS by Month", when: "range" },
  { key: "bs", title: "Balance Sheet", props: { initialLayout: "compare" }, sheet: "Balance Sheet", when: "asOf", note: "beginning vs end of year" },
  { key: "eq", title: "Statement of Owner's Equity", sheet: "Owner's Equity", when: "range" },
  { key: "m1", title: "Book-to-Tax Adjustments", sheet: "Book to Tax", when: "range", note: "Schedule M-1 starting point" },
  { key: "tb", title: "Trial Balance", sheet: "Trial Balance", when: "asOf" },
  { key: "gl", title: "General Ledger", sheet: "General Ledger", when: "range" },
  { key: "journal", title: "Journal", sheet: "Journal", when: "range" },
  { key: "loanSched", title: "Loan Schedule", sheet: "Loan Schedule", when: "range" },
  { key: "dep", title: "Depreciation Schedule", sheet: "Depreciation", when: "range" },
  { key: "payrollSum", title: "Payroll Summary", sheet: "Payroll", when: "range" },
  { key: "v1099", title: "1099 Vendor Report", props: { initialDetail: false }, sheet: "1099 Vendors", when: "range" },
  { key: "ar", title: "Aged Receivables", props: { initialDetail: true }, sheet: "AR at Year End", when: "asOf" },
  { key: "ap", title: "Aged Payables", sheet: "AP at Year End", when: "asOf" },
  { key: "reconSummary", title: "Reconciliation Summary", sheet: "Reconciliations", when: "range", note: "every statement reconciled in the year" },
].map(x => ({ ...x, id: x.id || x.key }));

// The fiscal year ending in `year`: Jan 1 – Dec 31 for a calendar year, else the twelve months to the year-end month.
export function fiscalYear(db, year) {
  const m = accountSettings(db.settings).fiscalYearEndMonth || 12;
  const end = new Date(Date.UTC(Number(year), m, 0)).toISOString().slice(0, 10);
  const start = m === 12 ? `${year}-01-01` : new Date(Date.UTC(Number(year) - 1, m, 1)).toISOString().slice(0, 10);
  return { from: start, to: end };
}

async function drawEach(db, year, ids, onEach) {
  const { from, to } = fiscalYear(db, year);
  const items = PACKAGE_ITEMS.filter(x => ids.includes(x.id));
  const out = [];
  for (const it of items) {
    const rpt = REPORTS[it.key];
    if (!rpt) continue;
    const host = document.createElement("div");
    host.style.cssText = "position:fixed;left:-12000px;top:0;width:1060px;";
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
      const asOf = it.when === "asOf" ? to : undefined;
      const label = it.when === "asOf" ? "As of " + fmtDate(to) : `${fmtDate(from)} – ${fmtDate(to)}`;
      flushSync(() => root.render(<rpt.Render db={db} from={from} to={to} asOf={asOf} partyId="" rangeLabel={label}
        partyLine={rpt.party ? (rpt.party === "vendor" ? "All vendors" : "All customers") : ""} rpt={rpt} {...(it.props || {})} />));
      out.push(await onEach(it, host, label));
    } finally { root.unmount(); host.remove(); }
  }
  return out;
}

export async function yearEndPdf(db, year, ids) {
  const { from, to } = fiscalYear(db, year);
  const sections = [];
  // reportPackagePdf needs every report drawn at once, so each is kept in the page until the PDF is made.
  const hosts = [];
  try {
    for (const it of PACKAGE_ITEMS.filter(x => ids.includes(x.id))) {
      const rpt = REPORTS[it.key];
      if (!rpt) continue;
      const host = document.createElement("div");
      host.style.cssText = "position:fixed;left:-12000px;top:0;width:1060px;";
      document.body.appendChild(host);
      const root = createRoot(host);
      hosts.push({ host, root });
      const asOf = it.when === "asOf" ? to : undefined;
      const label = it.when === "asOf" ? "As of " + fmtDate(to) : `${fmtDate(from)} – ${fmtDate(to)}`;
      flushSync(() => root.render(<rpt.Render db={db} from={from} to={to} asOf={asOf} partyId="" rangeLabel={label}
        partyLine={rpt.party ? (rpt.party === "vendor" ? "All vendors" : "All customers") : ""} rpt={rpt} {...(it.props || {})} />));
      sections.push({ root: host, title: it.title, subtitle: [label, it.note].filter(Boolean).join(" · ") });
    }
    return await reportPackagePdf(sections, {
      title: `Year-End Package ${year}`, subtitle: `Fiscal year ${fmtDate(from)} – ${fmtDate(to)}`, settings: db.settings,
      filename: `${db.settings.company || "Ledger"} Year-End Package ${year}.pdf`,
      note: "Prepared from the books in Ledger. Every figure comes from the same ledger, so the statements agree with each other; the Audit Trail report (Reports, Company) lists every change made to the books.",
    });
  } finally { hosts.forEach(({ host, root }) => { root.unmount(); host.remove(); }); }
}

export async function yearEndWorkbook(db, year, ids) {
  const sheets = await drawEach(db, year, ids, async (it, host, label) => { const rows = tableRows(host); return { name: it.sheet, title: `${it.title} — ${label}`, rows: rows.length ? rows : [["Nothing to report for this year."]] }; });
  const { downloadWorkbook } = await import("./excel.js");
  await downloadWorkbook(`${db.settings.company || "Ledger"} Year-End Package ${year}.xlsx`, sheets);
}
