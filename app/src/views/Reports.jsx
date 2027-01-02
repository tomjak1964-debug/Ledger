import { Fragment, useState, useRef, useEffect } from "react";
import { printOrShare, isIOS } from "../lib/printSupport.js";
import { saveBlob } from "../lib/saveFile.js";
import { reportPdf } from "../lib/reportPdf.js";
import { emailFor, ccChoices } from "../lib/people.js";
import PdfView from "../components/PdfView.jsx";
import EmailModal from "../components/EmailModal.jsx";
import { money, fmtDate, todayISO, daysBetween, nameOf } from "../lib/helpers.js";
import { balance, invoiceStatus, round2 } from "../calc/ledger.js";
import { rangeFor, defaultCustom } from "../lib/dateRanges.js";
import {
  salesTaxReport, salesByCustomer, expensesByCategory, customerStatement,
  agedReceivables, agedPayables, incomeExpenseByMonth, receiptGroups,
} from "../calc/reports.js";
import { Ico, ICONS, Badge, Empty, SortTh, useTableSort } from "../components/ui.jsx";
import { supabase } from "../lib/supabaseClient.js";
import { depreciationSchedule } from "../calc/depreciation.js";
import { loanSchedule } from "../calc/loanSchedule.js";
import { budgetVsActual } from "../calc/budget.js";
import { profitByCustomer } from "../calc/customerProfit.js";
import { bookToTax, TAX_TAGS } from "../calc/taxAdjust.js";
import { payrollAccounts } from "../calc/close.js";
import { PAYROLL_REF } from "../lib/payroll.js";
import { AUDIT_TABLES, recordLabel, changesOf } from "../lib/auditTrail.js";
import { ten99Export, TEN99_COLUMNS, toCSV } from "../lib/ten99Csv.js";
import { generalLedger, trialBalance, incomeStatementColumns, balanceSheetColumns, ownersEquity, balanceSheet, monthColumns, yearEarlier, vendor1099, ledgerAccounts } from "../calc/gl.js";
import { ten99Label, accountLabel, chartLoaded, isCashBasis, basisLabel, accountSettings, TYPE_GROUP, accountsOfType } from "../calc/accounts.js";
const TYPE_GROUP_OF = (db, num) => TYPE_GROUP[accountsOfType(db, null).find(a => String(a.number) === String(num))?.type] || "";
import { reconcileState } from "../calc/bankRecon.js";
import FilterBar, { rangeLabel } from "../components/FilterBar.jsx";
import { downloadCSV, ReportCard } from "../components/reportKit.jsx";
import { SalesOrderReport, JobTrackingReport, ProposalsReport, JobCostingReport } from "./JobReports.jsx";
import { BankRegisterReport, OutstandingReport, CardStatementsReport, CardActivityReport, LocStatementsReport } from "./BankingReports.jsx";


/* ---------- the report catalog ----------
   Categories mirror Sage 50's "Select a Report or Form" rail, so the list is
   familiar even where this app has nothing to put in a category yet (Payroll,
   Inventory, and friends stay visible but empty rather than silently missing).
   Every report declares which party filter applies to it; `party: null` means
   the report is company-wide and a customer/vendor filter would misrepresent it
   (a P&L can't attribute overhead to one customer). */
// A report line that opens what's behind it — a document, or the ledger for an account. Plain text when there's
// nothing to open (the year-end package draws reports without it). Reads as text in the PDF.
const Drill = ({ on, children, title }) => on
  ? <a href="#" className="drill" title={title || "Open"} onClick={e => { e.preventDefault(); on(); }}>{children}</a> : <>{children}</>;
const SOURCE_TITLE = { invoice: "Open the invoice", credit: "Open the credit note", receipt: "Open the invoice it paid", bill: "Open the bill", payment: "Open the bill it paid", expense: "Open the expense", journal: "Open the journal entry" };

export const REPORTS = {
  // Profit & Loss is the Income Statement under its other name — one report,
  // one profit figure from the general ledger. (Until Rev 2.22 it was a
  // separate cash tally that skipped journal entries, so it disagreed with the
  // books by whatever was posted by hand or from a line-of-credit statement.)
  pl: { label: "Profit & Loss", blurb: "The Income Statement under its other name: revenues, expenses and net income by account, from the general ledger.", party: null, Render: IncomeStatementReport },
  ie: { label: "Cash Flow by Month", blurb: "Month-by-month cash in and out — customer receipts, expenses and bill payments. A cash report, not profit: for profit use Profit & Loss.", party: null, Render: IncomeExpense },
  payrollSum: { label: "Payroll Summary", blurb: "Month by month: gross wages, employer payroll taxes and payroll service fees from the ledger, and the payrolls imported from ADP.", party: null, Render: PayrollSummaryReport },
  ar: { label: "Aged Receivables", blurb: "What each customer owes, bucketed by how late it is.", party: "customer", asOf: true, Render: AgedReceivablesReport },
  customers: { label: "Sales by Customer", blurb: "Invoiced, collected, and still open — per customer.", party: "customer", Render: SalesByCustomer },
  receipts: { label: "Receipts Register", blurb: "Every payment received, by check or reference, with the invoices it covered.", party: "customer", Render: ReceiptsReport },
  statement: { label: "Customer Statement", blurb: "One customer's open invoices, ready to print and send.", party: "customer", Render: Statements },
  salesOrders: { label: "Sales Orders", blurb: "Each sales order: what it's worth, what's left to invoice, what's billed and unpaid, and what's paid — with the invoices and the lines they billed.", party: "customer", Render: SalesOrderReport },
  tax: { label: "Sales Tax", blurb: "Tax invoiced (accrual) and tax collected (cash).", party: "customer", Render: SalesTax },
  ap: { label: "Aged Payables", blurb: "What you owe each vendor, bucketed by how late it is.", party: "vendor", asOf: true, Render: AgedPayablesReport },
  payments: { label: "Payments Register", blurb: "Every payment made, by check or reference, with the bills it covered.", party: "vendor", Render: PaymentsReport },
  expenses: { label: "Expenses by Category", blurb: "Where the money went, grouped by category.", party: null, Render: ExpenseReport },
  gl: { label: "General Ledger", blurb: "Every posting by account, with a running balance.", party: null, Render: GeneralLedgerReport },
  journal: { label: "Journal", blurb: "Every journal entry in the range — by hand, payroll, depreciation, statements — with its lines, debits and credits.", party: null, Render: JournalReport },
  tb: { label: "Trial Balance", blurb: "Debits and credits by account as of the end of the range — the two columns agree. Dated after a year-end, the year's income shows in Retained Earnings.", party: null, asOf: true, Render: TrialBalanceReport },
  eq: { label: "Statement of Owner's Equity", blurb: "Capital at the start of the range, the net income, what the owners put in and took out, and capital at the end — tied to the balance sheet.", party: null, Render: OwnersEquityReport },
  dep: { label: "Depreciation Schedule", blurb: "Each fixed asset: cost, accumulated depreciation at the start, this period's book depreciation, book value at the end, disposals, and the tax depreciation your CPA recorded — tied to the ledger.", party: null, Render: DepreciationReport },
  loanSched: { label: "Loan Schedule", blurb: "Each loan and line of credit for the range: opening balance, draws, payments, interest and fees, closing balance — tied to the lender's statement.", party: null, Render: LoanScheduleReport },
  bva: { label: "Budget vs Actual", blurb: "Each account's actual for the range against its budget (System → Budgets): the difference, and % of budget — favorable in green.", party: null, Render: BudgetVsActualReport },
  custProfit: { label: "Profit by Customer", blurb: "Each customer's revenue for the range against the direct costs of their jobs — material, labor, other — with gross profit and margin.", party: "customer", Render: ProfitByCustomerReport },
  m1: { label: "Book-to-Tax Adjustments", blurb: "Net income per books, the non-deductible share of tagged accounts (meals, penalties, officer life insurance…), the depreciation difference and separately stated items — an estimate of taxable income for the CPA (Schedule M-1).", party: null, Render: BookToTaxReport },
  bs: { label: "Balance Sheet", blurb: "Assets, liabilities and capital as of the end of the range — with the year's income rolled into Retained Earnings once the year has closed.", party: null, asOf: true, Render: BalanceSheetReport },
  is: { label: "Income Statement", blurb: "The standard statement: revenues, cost of sales, gross profit, expenses and net income by account, for the range and year to date, on the basis set in Settings → Accounts.", party: null, Render: IncomeStatementReport },
  bankRegister: { label: "Bank Register", blurb: "The checking account (or any cash account) like a checkbook: opening balance, every deposit and payment with its reference and payee, the running balance, and the statement it cleared on.", party: null, Render: BankRegisterReport },
  outstanding: { label: "Outstanding Checks & Deposits", blurb: "As of a date: checks and payments not yet cleared and deposits in transit, how many days old each is, and the balance the bank should show.", party: null, asOf: true, Render: OutstandingReport },
  cardStatements: { label: "Credit Card Statements", blurb: "Each posted card statement: previous balance, charges, credits, payments, new balance, the business / personal split, and whether it ties out.", party: null, Render: CardStatementsReport },
  cardActivity: { label: "Credit Card Activity", blurb: "Every charge and credit on the cards, by date — business or personal and where it posted — or summed by expense account and vendor, with personal by card.", party: null, Render: CardActivityReport },
  locStatements: { label: "Line of Credit Statements", blurb: "Each line of credit statement: advances drawn, payments, interest and fees, and the balance — what the line cost over the range.", party: null, Render: LocStatementsReport },
  reconSummary: { label: "Reconciliation Summary", blurb: "Every statement reconciled: its balance, what cleared, what was still outstanding, and the book balance.", party: null, Render: ReconciliationSummary },
  jobTracking: { label: "Job Tracking", blurb: "Every job: job #, PO, sales order, proposal, description, where it stands, and each billing milestone — not invoiced, ready to invoice, or invoiced.", party: "customer", Render: JobTrackingReport },
  proposals: { label: "Proposals", blurb: "Proposals still out — draft or submitted — with the job #, customer, description, type, date, status and total from the Proposals page.", party: "customer", Render: ProposalsReport },
  jobCosting: { label: "Job Costing", blurb: "Profit per job: the specs and proposal budget it was sold on, against the costs booked to it from bills, expenses, time, journal lines and costs entered by hand.", party: "customer", Render: JobCostingReport },
  afterClose: { label: "Changes After Close", blurb: "Every change made to something dated in a locked month — what an accountant checks before relying on closed books.", party: null, Render: p => <AuditTrailReport {...p} lockedOnlyStart /> },
  audit: { label: "Audit Trail", blurb: "Every change to the books, recorded by the database: who, when, the record, and each field's old and new value. Changes to locked months are flagged.", party: null, Render: AuditTrailReport },
  emails: { label: "Correspondence", blurb: "Every email sent from Ledger: when, by whom, to and cc, what kind of document, the subject, the files attached and whether it went through.", party: null, Render: CorrespondenceReport },
  v1099: { label: "1099 Vendor Report", blurb: "Every 1099 vendor paid in the year, each payment made, the total, and whether the year's limit ($600; $2,000 from 2026) was met, with a CSV for a 1099 e-file service.", party: "vendor", Render: Vendor1099Report },
};

const CATEGORIES = [
  { key: "ar", label: "Accounts Receivable", icon: ICONS.ar, blurb: "Customers, what they owe, what they've paid, and sales tax.", reports: ["ar", "customers", "custProfit", "salesOrders", "receipts", "statement", "tax"] },
  { key: "ap", label: "Accounts Payable", icon: ICONS.ap, blurb: "Vendors, open bills, the checks that paid them, and the 1099s.", reports: ["ap", "payments", "v1099"] },
  { key: "payroll", label: "Payroll", icon: ICONS.contacts, blurb: "Wages and payroll taxes.", reports: ["payrollSum"] },
  { key: "gl", label: "General Ledger", icon: ICONS.catalog, blurb: "Account activity and the trial balance, posted from the documents and the journal entries booked by hand.", reports: ["gl", "journal", "tb"] },
  { key: "financial", label: "Financial Statements", icon: ICONS.reports, blurb: "The balance sheet, the income statement (also listed as Profit & Loss — the same report), the statement of owner's equity and cash in versus cash out.", reports: ["bs", "is", "bva", "custProfit", "eq", "m1", "dep", "loanSched", "pl", "ie"] },
  { key: "inventory", label: "Inventory", icon: ICONS.catalog, blurb: "Stock on hand and item movement.", reports: [] },
  { key: "jobs", label: "Job Reports", icon: ICONS.job, blurb: "Where each job stands, and what it cost against what it was sold for.", reports: ["jobTracking", "proposals", "jobCosting"] },
  { key: "recon", label: "Banking & Credit Cards", icon: ICONS.check, blurb: "The bank register and its reconciliations, what hasn't cleared, the credit cards and the line of credit.", reports: ["bankRegister", "outstanding", "reconSummary", "cardStatements", "cardActivity", "locStatements", "loanSched"] },
  { key: "time", label: "Time/Expense Reports", icon: ICONS.clock, blurb: "Hours logged and business spending.", reports: ["expenses"] },
  { key: "company", label: "Company Reports", icon: ICONS.mail, blurb: "Company-wide lists — every change to the books, and every email sent from Ledger.", reports: ["audit", "afterClose", "emails"] },
];

export default function ReportsView({ db, toast, reportRequest, openSource, actions, readOnly }) {
  const [catKey, setCatKey] = useState("ar");
  const reportRef = useRef();   // the report as shown — its PDF (lib/reportPdf.js) is drawn from its tables
  const [pdfView, setPdfView] = useState(null);   // { blob, filename } on screen with Print / Save
  const [emailing, setEmailing] = useState(false);
  const [making, setMaking] = useState(false);
  const [rptKey, setRptKey] = useState("");
  const [glAccount, setGlAccount] = useState("");   // the account a statement line drilled into
  // Every report opens on Year to Date (Jan 1 through today).
  const [preset, setPreset] = useState("ytd");
  const [custom, setCustom] = useState(defaultCustom);
  const [partyId, setPartyId] = useState("");

  const cat = CATEGORIES.find(c => c.key === catKey) || CATEGORIES[0];
  const rpt = REPORTS[rptKey];
  const [from, to] = rangeFor(preset, custom);
  const pickCat = (k) => { setCatKey(k); setRptKey(""); };
  const openReport = (k) => { setRptKey(k); setPartyId(""); setPreset("ytd"); setGlAccount(""); };
  // A statement's account line opens the General Ledger on that account for the same dates.
  const drill = (account, dFrom, dTo) => {
    setCatKey("gl"); setRptKey("gl"); setPartyId(""); setGlAccount(String(account));
    setPreset("range"); setCustom({ from: dFrom || "", to: dTo || "" });
    document.querySelector(".main")?.scrollTo(0, 0);
  };
  // Opened from another page on a given report and dates (Month-End Close's year-end links).
  useEffect(() => {
    if (!reportRequest?.report || !REPORTS[reportRequest.report]) return;
    const c = CATEGORIES.find(x => x.reports.includes(reportRequest.report));
    if (c) setCatKey(c.key);
    setRptKey(reportRequest.report); setPartyId("");
    if (reportRequest.from || reportRequest.to) { setPreset("range"); setCustom({ from: reportRequest.from, to: reportRequest.to }); }
  }, [reportRequest]);   // eslint-disable-line react-hooks/exhaustive-deps

  const asOf = rpt?.asOf ? (to || todayISO()) : undefined;
  const label = rpt?.asOf ? "As of " + fmtDate(asOf) : rangeLabel(from, to);
  // The report's PDF: letterhead, title, date and filter on every page, real
  // tables, "Page n of m" footers (lib/reportPdf.js).
  const partyName = partyId ? nameOf(db, partyId) : "";
  // Who the report covers, for its headings: the customer / vendor picked, or all of them.
  const partyLine = rpt?.party ? (partyName ? (rpt.party === "vendor" ? "Vendor: " : "Customer: ") + partyName : (rpt.party === "vendor" ? "All vendors" : "All customers")) : "";
  const headLabel = [label, partyLine].filter(Boolean).join(" · ");
  const pdfName = () => [rpt?.label, partyName, rpt?.asOf ? asOf : (to || todayISO())].filter(Boolean).join(" ") + ".pdf";
  const buildPdf = () => reportPdf(reportRef.current, { title: rpt?.label, subtitle: label, filter: partyLine, settings: db.settings, filename: pdfName() });
  const withPdf = async (fn) => {
    setMaking(true);
    try { fn(await buildPdf()); } catch (e) { toast?.("⚠ Couldn't make the PDF: " + (e.message || e)); }
    setMaking(false);
  };
  const printReport = () => (isIOS() ? printOrShare(buildPdf) : withPdf(setPdfView));
  const savePdf = () => withPdf(({ blob, filename }) => saveBlob(blob, filename));

  // The category rail folds away while a report is open, so the report has
  // the page; its Back brings the rail out again.
  return <div className={"rpt-layout" + (rpt ? " rail-in" : "")}>
    <nav className="rpt-rail no-print">
      {CATEGORIES.map(c => <button key={c.key} className={"rpt-rail-item" + (c.key === cat.key ? " on" : "")}
        onClick={() => pickCat(c.key)}>
        <Ico d={c.icon} size={17} />
        <span>{c.label}</span>
        {c.reports.length > 0 && <span className="rpt-rail-n">{c.reports.length}</span>}
      </button>)}
    </nav>

    <div className="rpt-pane">
      {!rpt
        ? <div className="card">
          <div className="card-head"><h3>{cat.label}</h3><span className="subtle" style={{ marginLeft: "auto" }}>{cat.blurb}</span></div>
          {cat.reports.length === 0
            ? <Empty icon={cat.icon} title={"No " + cat.label.toLowerCase() + " yet"}
              msg="Ledger doesn't track this area yet. The category is here so reports can slot straight in when it does." />
            : <table><tbody>
              {cat.reports.map(k => <tr key={k} style={{ cursor: "pointer" }} onClick={() => openReport(k)}>
                <td style={{ width: 34 }}><Ico d={ICONS.reports} size={16} /></td>
                <td style={{ fontWeight: 600, whiteSpace: "nowrap" }}>{REPORTS[k].label}</td>
                <td className="subtle">{REPORTS[k].blurb}</td>
                <td style={{ textAlign: "right" }}>
                  <button className="btn sm" onClick={e => { e.stopPropagation(); openReport(k); }}>Run<Ico d={ICONS.arrow} size={14} /></button></td>
              </tr>)}
            </tbody></table>}
        </div>
        : <>
          {/* The document toolbar's order (standards S2.2): Close · Email · Save · Print. */}
          <div className="toolbar no-print" style={{ marginBottom: 12, flexWrap: "wrap" }}>
            <button className="btn" onClick={() => setRptKey("")}><Ico d={ICONS.back} size={15} />Close</button>
            <span className="subtle">{cat.label} / <strong style={{ color: "var(--ink)" }}>{rpt.label}</strong></span>
            <span style={{ marginLeft: "auto", display: "inline-flex", gap: 8, flexWrap: "wrap" }}>
              <button className="btn" disabled={making} onClick={() => setEmailing(true)}><Ico d={ICONS.mail} size={15} />Email</button>
              <button className="btn" disabled={making} onClick={savePdf}><Ico d={ICONS.download} size={15} />Save PDF</button>
              <button className="btn primary" disabled={making} onClick={printReport}><Ico d={ICONS.print} size={15} />{making ? "Preparing…" : "Print"}</button>
            </span>
          </div>
          <FilterBar
            preset={preset} onPreset={setPreset} custom={custom} onCustom={setCustom}
            partyKind={rpt.party} partyId={partyId} onParty={setPartyId} contacts={db.contacts}
            />
          {rpt.asOf && <p className="subtle no-print" style={{ margin: "-6px 0 14px" }}>
            Aging is calculated as of the end of the selected range ({fmtDate(asOf)}).
          </p>}
          <div ref={reportRef}><rpt.Render db={db} from={from} to={to} asOf={asOf} partyId={partyId} rangeLabel={headLabel} partyLine={partyLine} rpt={rpt} drill={drill} openSource={openSource} initialAccount={glAccount} actions={actions} toast={toast} readOnly={readOnly} /></div>
        </>}
    </div>
    {pdfView && <PdfView blob={pdfView.blob} filename={pdfView.filename} autoPrint onClose={() => setPdfView(null)} />}
    {emailing && rpt && <EmailModal docType="invoice" title={"Email · " + rpt.label}
      defaultTo={partyId ? emailFor(db, partyId, "invoice") : ""} ccChoices={partyId ? ccChoices(db, [partyId]) : []}
      defaultSubject={`${rpt.label}${partyName ? " — " + partyName : ""} · ${label} — ${db.settings.company || ""}`}
      defaultBody={`Hello,\n\nPlease find attached our ${rpt.label.toLowerCase()}${partyName ? " for " + partyName : ""} (${label.replace(/^As of/, "as of")}).\n\nRegards,\n${db.settings.company || ""}\n${db.settings.companyPhone || ""}`}
      buildAttachment={buildPdf} onClose={() => setEmailing(false)} toast={toast || (() => {})} />}
  </div>;
}


/* ---------- Receipts / Payments register ----------
   Same shape both ways: one row per check or transfer, optionally expanded to
   the documents it was applied to. "Summary" shows just the money that moved;
   "Detail" shows it with every invoice or bill underneath. */
// Declared as functions, not const arrows: REPORTS above is built at module
// load and would hit the temporal dead zone on a const declared down here.
function ReceiptsReport(p) { return <RegisterReport {...p} kind="invoice" />; }
function PaymentsReport(p) { return <RegisterReport {...p} kind="bill" />; }

function RegisterReport({ db, from, to, partyId, rangeLabel: label, kind }) {
  const [detail, setDetail] = useState(false);
  const [open, setOpen] = useState({});
  const isBill = kind === "bill";
  const L = isBill
    ? { title: "Payments Register", one: "payment", plural: "Payments", ref: "Check / Ref #", party: "Vendor", when: "Date Paid", docs: "Bills", doc: "Bill", file: "payments-register", stat: "Total Paid", meta: "checks / transfers sent" }
    : { title: "Receipts Register", one: "receipt", plural: "Receipts", ref: "Reference #", party: "Customer", when: "Date Received", docs: "Invoices", doc: "Invoice", file: "receipts-register", stat: "Total Received", meta: "checks / transfers received" };
  const r = receiptGroups(db, { kind, from, to, partyId });
  const { sorted: regRows, sort, onSort } = useTableSort(r.rows, {
    ref: g => g.ref || "", party: g => nameOf(db, g.partyId), date: g => g.date || "",
    method: g => g.method || "", docs: g => g.count, amount: g => g.amount,
  });
  const exportCSV = () => downloadCSV(L.file,
    detail
      ? ["Reference", L.party, L.when, "Method", L.plural.slice(0, -1) + " Amount", L.doc, L.doc + " Date", "Applied"]
      : ["Reference", L.party, L.when, "Method", L.docs, "Amount"],
    detail
      ? regRows.flatMap(g => g.lines.map(l =>
        [g.ref || "", nameOf(db, g.partyId), g.date, g.method, g.amount.toFixed(2), l.number, l.docDate, l.amount.toFixed(2)]))
      : r.rows.map(g => [g.ref || "", nameOf(db, g.partyId), g.date, g.method, g.count, g.amount.toFixed(2)]), label);

  return <>
    <div className="grid" style={{ gridTemplateColumns: "repeat(2,1fr)", marginBottom: 16 }}>
      <div className="stat"><div className="lbl">{L.stat}</div><div className={"val mono " + (isBill ? "neg" : "pos")}>{money(r.total)}</div><div className="meta">{label}</div></div>
      <div className="stat"><div className="lbl">{L.plural}</div><div className="val mono">{r.count}</div><div className="meta">{L.meta}</div></div>
    </div>
    <ReportCard title={L.title} rangeLabel={label} right={<>
      <div className="pill-tabs no-print">
        <button className={detail ? "" : "on"} onClick={() => setDetail(false)}>Summary</button>
        <button className={detail ? "on" : ""} onClick={() => setDetail(true)}>Detail</button>
      </div>
      <button className="btn sm no-print" onClick={exportCSV}>Export Excel</button></>}>
      {r.rows.length === 0
        ? <Empty icon={ICONS.money} title={"No " + L.one + "s in this range"} msg={"Widen the date range or clear the " + L.party.toLowerCase() + " filter."} />
        : <table><thead><tr>
          {!detail && <th style={{ width: 34 }}></th>}
          <SortTh label={L.ref} col="ref" sort={sort} onSort={onSort} />
          <SortTh label={L.party} col="party" sort={sort} onSort={onSort} />
          <SortTh label={L.when} col="date" sort={sort} onSort={onSort} />
          <SortTh label="Method" col="method" sort={sort} onSort={onSort} />
          <SortTh label={L.docs} col="docs" sort={sort} onSort={onSort} num />
          <SortTh label="Amount" col="amount" sort={sort} onSort={onSort} num /></tr></thead>
          <tbody>{regRows.map(g => {
            const isOpen = detail || !!open[g.key];
            const toggle = () => setOpen(o => ({ ...o, [g.key]: !o[g.key] }));
            return <Fragment key={g.key}>
              <tr style={detail ? undefined : { cursor: "pointer" }} onClick={detail ? undefined : toggle}>
                {!detail && <td><button className="btn ghost icon" title={isOpen ? "Collapse" : "Show " + L.docs.toLowerCase()}
                  style={{ transform: isOpen ? "rotate(90deg)" : "none", transition: "transform .15s" }}
                  onClick={e => { e.stopPropagation(); toggle(); }}><Ico d={ICONS.arrow} size={15} /></button></td>}
                <td className="mono doc-id">{g.ref ? "#" + g.ref : "—"}</td>
                <td style={{ fontWeight: 600 }}>{nameOf(db, g.partyId)}</td>
                <td className="subtle nowrap">{fmtDate(g.date)}</td>
                <td className="subtle">{g.method || "—"}</td>
                <td className="num subtle">{g.count}</td>
                <td className="num" style={{ fontWeight: 600 }}>{money(g.amount)}</td>
              </tr>
              {isOpen && g.lines.map(l => <tr key={l.paymentId} className="sub-row">
                {!detail && <td></td>}
                <td className="subtle" style={{ paddingLeft: 8 }}>applied to</td>
                <td className="doc-id">{l.number}</td>
                <td className="subtle nowrap">{fmtDate(l.docDate)}</td>
                <td colSpan={2}></td>
                <td className="num">{money(l.amount)}</td>
              </tr>)}
            </Fragment>;
          })}
            <tr>{!detail && <td></td>}<td style={{ fontWeight: 700 }}>Total</td><td colSpan={4}></td>
              <td className="num" style={{ fontWeight: 700 }}>{money(r.total)}</td></tr>
          </tbody></table>}
    </ReportCard>
  </>;
}

/* ---------- Aged Receivables / Payables ---------- */
function AgedReceivablesReport(p) { return <AgedReport {...p} kind="ar" />; }
function AgedPayablesReport(p) { return <AgedReport {...p} kind="ap" />; }

export function AgedReport({ db, asOf, partyId, kind, rangeLabel: label, initialDetail = false }) {
  const isAR = kind === "ar";
  // Summary: a line per customer / vendor. Detail: every outstanding item under it.
  const [detail, setDetail] = useState(initialDetail);
  // Detail in colour — Current green, 1–30 yellow, over 30 red — or black and
  // white as it always was. Remembered on this device.
  const [color, setColorState] = useState(() => { try { return localStorage.getItem("agedColor") !== "bw"; } catch { return true; } });
  const setColor = v => { setColorState(v); try { localStorage.setItem("agedColor", v ? "color" : "bw"); } catch { /* private mode */ } };
  const r0 = isAR ? agedReceivables(db, asOf) : agedPayables(db, asOf);
  const rows = partyId ? r0.rows.filter(x => x.key === partyId) : r0.rows;
  const totals = partyId
    ? rows.reduce((t, x) => { ["cur", "d30", "d60", "d90", "d90p", "total"].forEach(k => t[k] += x[k]); return t; },
      { cur: 0, d30: 0, d60: 0, d90: 0, d90p: 0, total: 0 })
    : r0.totals;
  const title = isAR ? "Aged Receivables" : "Aged Payables";
  const who = isAR ? "Customer" : "Vendor";
  const cols = [["cur", "Current"], ["d30", "1–30"], ["d60", "31–60"], ["d90", "61–90"], ["d90p", "90+"]];
  const { sorted: agedRows, sort, onSort } = useTableSort(rows, {
    who: x => nameOf(db, x.key), total: x => x.total,
    ...Object.fromEntries(cols.map(([k]) => [k, x => x[k]])),
  });
  const docLabel = isAR ? "Invoice" : "Bill / Ref";
  const exportCSV = () => detail
    ? downloadCSV((isAR ? "aged-receivables" : "aged-payables") + "-detail",
      [who, docLabel, "Date", "Due", "Days Overdue", ...cols.map(([, l]) => l), "Balance"],
      [...agedRows.flatMap(x => x.docs.map(d => [nameOf(db, x.key), d.number, d.date, d.due, d.days, ...cols.map(([k]) => (d.bucket === k ? d.balance.toFixed(2) : "")), d.balance.toFixed(2)])),
      ["TOTAL", "", "", "", "", ...cols.map(([k]) => totals[k].toFixed(2)), totals.total.toFixed(2)]], label)
    : downloadCSV(isAR ? "aged-receivables" : "aged-payables",
      [who, ...cols.map(([, l]) => l), "Total"],
      [...agedRows.map(x => [nameOf(db, x.key), ...cols.map(([k]) => x[k].toFixed(2)), x.total.toFixed(2)]),
      ["TOTAL", ...cols.map(([k]) => totals[k].toFixed(2)), totals.total.toFixed(2)]], label);
  const cell = (k, v) => <td key={k} className="num" style={k !== "cur" && v > 0 ? { color: "var(--neg)" } : {}}>{Math.abs(v) > 0.005 ? money(v) : "—"}</td>;
  // The colour of each bucket — on screen from the palette, in the PDF as hex
  // (lib/reportPdf.js reads data-pdf-fill / data-pdf-text).
  const tone = k => k === "cur" ? "pos" : k === "d30" ? "warn" : "neg";
  const TONE = { pos: { text: "#197A56", wash: "#E4F3EC", head: "#197A56", headText: "#FFFFFF" },
    warn: { text: "#9A6B12", wash: "#FBF0DA", head: "#F2C94C", headText: "#13233B" },
    neg: { text: "#B23A2E", wash: "#FBE8E5", head: "#B23A2E", headText: "#FFFFFF" } };
  const colorHead = k => !color ? {} : { style: { color: `var(--${tone(k)})`, background: `var(--${tone(k)}-wash)` },
    "data-pdf-fill": TONE[tone(k)].head, "data-pdf-text": TONE[tone(k)].headText };
  const colorCell = (k, v, bold) => {
    const has = Math.abs(v) > 0.005;
    if (!color) return bold ? <td key={k} className="num" style={{ fontWeight: bold }}>{bold === 700 || has ? money(v) : "—"}</td> : cell(k, v);
    const t = TONE[tone(k)];
    return <td key={k} className="num" style={{ fontWeight: bold || undefined, color: has ? `var(--${tone(k)})` : undefined, background: has && !bold ? `var(--${tone(k)}-wash)` : undefined }}
      {...(has ? { "data-pdf-text": t.text, ...(bold ? {} : { "data-pdf-fill": t.wash }) } : {})}>{bold === 700 || has ? money(v) : "—"}</td>;
  };
  // Two heading rows: a two-word heading puts each word on its own line.
  const two = l => { const w = String(l).split(" "); return w.length < 2 ? l : <>{w.slice(0, -1).join(" ")}<br />{w[w.length - 1]}</>; };
  return <ReportCard title={title} rangeLabel={label || "As of " + fmtDate(asOf)}
    right={<>
      <div className="pill-tabs no-print">
        <button className={detail ? "" : "on"} onClick={() => setDetail(false)}>Summary</button>
        <button className={detail ? "on" : ""} onClick={() => setDetail(true)}>Detail</button>
      </div>
      {detail && <div className="pill-tabs no-print" title="How the detail shows and prints">
        <button className={color ? "on" : ""} onClick={() => setColor(true)}>Color</button>
        <button className={color ? "" : "on"} onClick={() => setColor(false)}>Black &amp; White</button>
      </div>}
      <button className="btn sm no-print" onClick={exportCSV}>Export Excel</button></>}>
    {rows.length === 0
      ? <Empty icon={isAR ? ICONS.ar : ICONS.ap} title="Nothing outstanding" msg={isAR ? "No customer owed you money on this date." : "You owed no vendor bills on this date."} />
      : detail
      ? <table className="two-row-head"><thead><tr>
        <SortTh label={two(who)} col="who" sort={sort} onSort={onSort} />
        <th>{two(docLabel)}</th><th>Date</th><th>Due</th><th className="num">{two("Days Overdue")}</th>
        {cols.map(([k, l]) => <SortTh key={k} label={l} col={k} sort={sort} onSort={onSort} num {...colorHead(k)} />)}
        <SortTh label="Balance" col="total" sort={sort} onSort={onSort} num /></tr></thead>
        <tbody>
          {agedRows.map(x => [
            ...x.docs.map((d, i) => <tr key={x.key + d.id}>
              <td style={{ fontWeight: 600 }}>{i === 0 ? nameOf(db, x.key) : ""}</td>
              <td className="doc-id">{d.number || "—"}{d.balance < 0 && <span className="subtle" style={{ fontWeight: 400 }}> · credit</span>}</td>
              <td className="subtle nowrap">{fmtDate(d.date)}</td>
              <td className="subtle nowrap">{fmtDate(d.due)}</td>
              <td className="num" style={color ? { color: `var(--${tone(d.bucket)})`, fontWeight: 600 } : d.days > 0 ? { color: "var(--neg)" } : {}}
                {...(color ? { "data-pdf-text": TONE[tone(d.bucket)].text } : {})}>{d.days > 0 ? d.days : "—"}</td>
              {cols.map(([k]) => colorCell(k, d.bucket === k ? d.balance : 0))}
              <td className="num">{money(d.balance)}</td>
            </tr>),
            <tr key={x.key + "-sub"} style={{ background: "var(--canvas)" }}>
              <td colSpan={5} style={{ fontWeight: 600 }}>{nameOf(db, x.key)} total</td>
              {cols.map(([k]) => colorCell(k, x[k], 600))}
              <td className="num" style={{ fontWeight: 700 }}>{money(x.total)}</td>
            </tr>,
          ])}
          <tr>
            <td colSpan={5} style={{ fontWeight: 700 }}>Total</td>
            {cols.map(([k]) => colorCell(k, totals[k], 700))}
            <td className="num" style={{ fontWeight: 700 }}>{money(totals.total)}</td>
          </tr>
        </tbody></table>
      : <table className="two-row-head"><thead><tr>
        <SortTh label={two(who)} col="who" sort={sort} onSort={onSort} />
        {cols.map(([k, l]) => <SortTh key={k} label={l} col={k} sort={sort} onSort={onSort} num />)}
        <SortTh label="Total" col="total" sort={sort} onSort={onSort} num /></tr></thead>
        <tbody>
          {agedRows.map(x => <tr key={x.key}>
            <td style={{ fontWeight: 600 }}>{nameOf(db, x.key)}</td>
            {cols.map(([k]) => cell(k, x[k]))}
            <td className="num" style={{ fontWeight: 600 }}>{money(x.total)}</td>
          </tr>)}
          <tr>
            <td style={{ fontWeight: 700 }}>Total</td>
            {cols.map(([k]) => <td key={k} className="num" style={{ fontWeight: 700 }}>{money(totals[k])}</td>)}
            <td className="num" style={{ fontWeight: 700 }}>{money(totals.total)}</td>
          </tr>
        </tbody></table>}
  </ReportCard>;
}

/* ---------- Income / Expense by month ---------- */
function IncomeExpense({ db, from, to, rangeLabel: label }) {
  const r = incomeExpenseByMonth(db, from, to);
  const mLabel = ym => { const [y, m] = ym.split("-"); return new Date(Number(y), Number(m) - 1, 1).toLocaleDateString("en-US", { month: "short", year: "numeric" }); };
  const { sorted: flowRows, sort, onSort } = useTableSort(r.rows, {
    month: x => x.month, income: x => x.income, expenses: x => x.expenses, billsPaid: x => x.billsPaid, net: x => x.net,
  });
  const exportCSV = () => downloadCSV("income-expense",
    ["Month", "Income", "Expenses", "Bill Payments", "Net"],
    [...flowRows.map(x => [mLabel(x.month), x.income.toFixed(2), x.expenses.toFixed(2), x.billsPaid.toFixed(2), x.net.toFixed(2)]),
    ["TOTAL", r.totals.income.toFixed(2), r.totals.expenses.toFixed(2), r.totals.billsPaid.toFixed(2), r.totals.net.toFixed(2)]], label);
  return <>
    <div className="grid" style={{ gridTemplateColumns: "repeat(3,1fr)", marginBottom: 16 }}>
      <div className="stat"><div className="lbl">Income</div><div className="val mono pos">{money(r.totals.income)}</div><div className="meta">payments received</div></div>
      <div className="stat"><div className="lbl">Money Out</div><div className="val mono neg">{money(r.totals.expenses + r.totals.billsPaid)}</div><div className="meta">expenses + bill payments</div></div>
      <div className="stat"><div className="lbl">Net</div><div className={"val mono " + (r.totals.net >= 0 ? "pos" : "neg")}>{money(r.totals.net)}</div><div className="meta">cash basis</div></div>
    </div>
    <ReportCard title="Income / Expense by Month" rangeLabel={label}
      right={<button className="btn sm no-print" onClick={exportCSV}>Export Excel</button>}>
      {r.rows.length === 0
        ? <Empty icon={ICONS.reports} title="Nothing in this range" msg="No payments or expenses fall in the selected dates." />
        : <table><thead><tr>
          <SortTh label="Month" col="month" sort={sort} onSort={onSort} />
          {[["income", "Income"], ["expenses", "Expenses"], ["billsPaid", "Bill Payments"], ["net", "Net"]]
            .map(([col, label]) => <SortTh key={col} label={label} col={col} sort={sort} onSort={onSort} num />)}</tr></thead>
          <tbody>
            {flowRows.map(x => <tr key={x.month}>
              <td style={{ fontWeight: 600 }}>{mLabel(x.month)}</td>
              <td className="num" style={{ color: "var(--pos)" }}>{money(x.income)}</td>
              <td className="num">{money(x.expenses)}</td>
              <td className="num">{money(x.billsPaid)}</td>
              <td className="num" style={{ fontWeight: 600, color: x.net >= 0 ? "var(--pos)" : "var(--neg)" }}>{money(x.net)}</td>
            </tr>)}
            <tr>
              <td style={{ fontWeight: 700 }}>Total</td>
              <td className="num" style={{ fontWeight: 700 }}>{money(r.totals.income)}</td>
              <td className="num" style={{ fontWeight: 700 }}>{money(r.totals.expenses)}</td>
              <td className="num" style={{ fontWeight: 700 }}>{money(r.totals.billsPaid)}</td>
              <td className="num" style={{ fontWeight: 700 }}>{money(r.totals.net)}</td>
            </tr>
          </tbody></table>}
    </ReportCard>
  </>;
}

function SalesTax({ db, from, to, partyId, rangeLabel: label }) {
  const r0 = salesTaxReport(db, from, to);
  const rows = partyId ? r0.rows.filter(x => x.inv.customerId === partyId) : r0.rows;
  const sub = rows.reduce((t, x) => t + x.sub, 0), tax = rows.reduce((t, x) => t + x.tax, 0);
  const { sorted: taxRows, sort, onSort } = useTableSort(rows, {
    invoice: x => x.inv.number, customer: x => nameOf(db, x.inv.customerId), date: x => x.inv.date || "",
    status: x => invoiceStatus(x.inv), sub: x => x.sub, tax: x => x.tax, total: x => x.total,
  });
  const exportCSV = () => downloadCSV("sales-tax",
    ["Invoice", "Customer", "Date", "Status", "Subtotal", "Tax", "Total"],
    taxRows.map(({ inv, sub: s, tax: t, total }) => [inv.number, nameOf(db, inv.customerId), inv.date, invoiceStatus(inv), s.toFixed(2), t.toFixed(2), total.toFixed(2)]), label);
  return <>
    <div className="grid" style={{ gridTemplateColumns: "repeat(3,1fr)", marginBottom: 16 }}>
      <div className="stat"><div className="lbl">Taxable Sales (invoiced)</div><div className="val mono">{money(sub)}</div></div>
      <div className="stat"><div className="lbl">Tax Invoiced</div><div className="val mono">{money(tax)}</div><div className="meta">accrual — what most states expect</div></div>
      <div className="stat"><div className="lbl">Tax Collected (cash)</div><div className="val mono pos">{money(partyId ? 0 : r0.taxCollected)}</div><div className="meta">{partyId ? "all customers only" : "from payments received in range"}</div></div>
    </div>
    <ReportCard title="Invoices in Range" rangeLabel={label}
      right={<button className="btn sm no-print" onClick={exportCSV}>Export Excel</button>}>
      {rows.length === 0
        ? <Empty icon={ICONS.inv} title="No invoices in this range" msg="Change the date range or customer above." />
        : <table><thead><tr>
          <SortTh label="Invoice" col="invoice" sort={sort} onSort={onSort} />
          <SortTh label="Customer" col="customer" sort={sort} onSort={onSort} />
          <SortTh label="Date" col="date" sort={sort} onSort={onSort} />
          <SortTh label="Status" col="status" sort={sort} onSort={onSort} />
          <SortTh label="Subtotal" col="sub" sort={sort} onSort={onSort} num />
          <SortTh label="Tax" col="tax" sort={sort} onSort={onSort} num />
          <SortTh label="Total" col="total" sort={sort} onSort={onSort} num /></tr></thead>
          <tbody>{taxRows.map(({ inv, sub: s, tax: t, total }) => <tr key={inv.id}>
            <td className="doc-id">{inv.number}</td><td>{nameOf(db, inv.customerId)}</td>
            <td className="subtle nowrap">{fmtDate(inv.date)}</td><td><Badge status={invoiceStatus(inv)} /></td>
            <td className="num">{money(s)}</td><td className="num">{money(t)}</td><td className="num">{money(total)}</td>
          </tr>)}</tbody></table>}
    </ReportCard>
  </>;
}

function SalesByCustomer({ db, from, to, partyId, rangeLabel: label }) {
  const all = salesByCustomer(db, from, to);
  const rows = partyId ? all.filter(r => r.customerId === partyId) : all;
  const { sorted: custRows, sort, onSort } = useTableSort(rows, {
    customer: r => nameOf(db, r.customerId), count: r => r.count, invoiced: r => r.invoiced,
    collected: r => r.collected, balance: r => r.balance,
  });
  const exportCSV = () => downloadCSV("sales-by-customer",
    ["Customer", "Invoices", "Invoiced", "Collected", "Open Balance"],
    custRows.map(r => [nameOf(db, r.customerId), r.count, r.invoiced.toFixed(2), r.collected.toFixed(2), r.balance.toFixed(2)]), label);
  return <ReportCard title="Sales by Customer" rangeLabel={label}
    right={<button className="btn sm no-print" onClick={exportCSV}>Export Excel</button>}>
    {rows.length === 0
      ? <Empty icon={ICONS.contacts} title="No sales in this range" msg="Change the date range or customer above." />
      : <table><thead><tr>
        <SortTh label="Customer" col="customer" sort={sort} onSort={onSort} />
        {[["count", "Invoices"], ["invoiced", "Invoiced"], ["collected", "Collected"], ["balance", "Open Balance"]]
          .map(([col, label]) => <SortTh key={col} label={label} col={col} sort={sort} onSort={onSort} num />)}</tr></thead>
        <tbody>{custRows.map(r => <tr key={r.customerId}>
          <td style={{ fontWeight: 600 }}>{nameOf(db, r.customerId)}</td>
          <td className="num">{r.count}</td>
          <td className="num">{money(r.invoiced)}</td>
          <td className="num" style={{ color: "var(--pos)" }}>{money(r.collected)}</td>
          <td className="num" style={{ fontWeight: 600 }}>{money(r.balance)}</td>
        </tr>)}</tbody></table>}
  </ReportCard>;
}

function ExpenseReport({ db, from, to, rangeLabel: label }) {
  const r = expensesByCategory(db, from, to);
  const { sorted: expRows, sort, onSort } = useTableSort(r.rows, {
    category: x => x.category || "", count: x => x.count, total: x => x.total,
  });
  const exportCSV = () => downloadCSV("expenses-by-category",
    ["Category", "Entries", "Total"],
    [...expRows.map(x => [x.category, x.count, x.total.toFixed(2)]), ["TOTAL", r.count, r.total.toFixed(2)]], label);
  return <ReportCard title="Expenses by Category" rangeLabel={label}
    right={<button className="btn sm no-print" onClick={exportCSV}>Export Excel</button>}>
    {r.rows.length === 0
      ? <Empty icon={ICONS.exp} title="No expenses in this range" msg="Change the date range above." />
      : <table><thead><tr>
        <SortTh label="Category" col="category" sort={sort} onSort={onSort} />
        <SortTh label="Entries" col="count" sort={sort} onSort={onSort} num />
        <SortTh label="Total" col="total" sort={sort} onSort={onSort} num /></tr></thead>
        <tbody>
          {expRows.map(x => <tr key={x.category}><td>{x.category}</td><td className="num">{x.count}</td><td className="num">{money(x.total)}</td></tr>)}
          <tr><td style={{ fontWeight: 700 }}>Total</td><td className="num" style={{ fontWeight: 700 }}>{r.count}</td><td className="num" style={{ fontWeight: 700 }}>{money(r.total)}</td></tr>
        </tbody></table>}
  </ReportCard>;
}

function Statements({ db, partyId }) {
  const contact = db.contacts.find(c => c.id === partyId);
  const r = partyId ? customerStatement(db, partyId) : null;
  if (!partyId) return <div className="card"><Empty icon={ICONS.contacts} title="Pick a customer"
    msg="Choose a customer in the filter bar above. Statements list every open invoice with its age and balance — ready to print and send with a payment reminder." /></div>;
  if (r.open.length === 0) return <div className="card"><Empty icon={ICONS.check} title="Nothing outstanding"
    msg={(contact?.name || "This customer") + " has no open invoices."} /></div>;
  return <div className="card">
    <div className="card-head">
      <div>
        <h3>Statement — {contact?.name}</h3>
        <div className="subtle">As of {fmtDate(todayISO())}{db.settings.company ? " · " + db.settings.company : ""}</div>
      </div>
      <span className="mono" style={{ marginLeft: "auto", fontWeight: 700, fontSize: 17 }}>{money(r.totalDue)}</span>
    </div>
    <table><thead><tr><th>Invoice</th><th>Date</th><th>Due</th><th>Age</th><th>Status</th><th className="num">Balance</th></tr></thead>
      <tbody>{r.open.map(inv => {
        const od = daysBetween(inv.dueDate, todayISO());
        return <tr key={inv.id}>
          <td className="doc-id">{inv.number}</td>
          <td className="subtle nowrap">{fmtDate(inv.date)}</td>
          <td className="subtle nowrap">{fmtDate(inv.dueDate)}</td>
          <td style={od > 0 ? { color: "var(--neg)", fontWeight: 600 } : {}}>{od > 0 ? od + "d overdue" : "current"}</td>
          <td><Badge status={invoiceStatus(inv)} /></td>
          <td className="num" style={{ fontWeight: 600 }}>{money(balance(inv))}</td>
        </tr>;
      })}
        <tr><td colSpan={5} style={{ fontWeight: 700 }}>Total Due</td><td className="num" style={{ fontWeight: 700 }}>{money(r.totalDue)}</td></tr>
      </tbody></table>
  </div>;
}


/* ---------- General Ledger ----------
   Posted from the documents (calc/gl.js): one block per account with activity,
   an opening balance from everything before the range, and a running balance.
   Pick one account or see them all. */
function GeneralLedgerReport({ db, from, to, rangeLabel: label, initialAccount = "", openSource }) {
  const [account, setAccount] = useState(initialAccount);
  useEffect(() => { setAccount(initialAccount || ""); }, [initialAccount]);
  const chart = ledgerAccounts(db);
  const r = generalLedger(db, { from, to, account });
  const exportCSV = () => downloadCSV("general-ledger",
    ["Account", "Description", "Date", "Memo", "Party", "Debit", "Credit", "Balance"],
    r.blocks.flatMap(b => [
      [b.account.number, b.account.name, from || "", "Opening balance", "", "", "", b.opening.toFixed(2)],
      ...b.rows.map(x => [b.account.number, b.account.name, x.date, x.memo, x.party, x.debit ? x.debit.toFixed(2) : "", x.credit ? x.credit.toFixed(2) : "", x.balance.toFixed(2)]),
    ]), label);
  return <>
    <div className="toolbar no-print" style={{ marginBottom: 12 }}>
      <span className="subtle">Account</span>
      <select className="select" style={{ maxWidth: 360 }} value={account} onChange={e => setAccount(e.target.value)}>
        <option value="">All accounts with activity</option>
        {chart.map(a => <option key={a.number} value={a.number}>{a.number} · {a.name}</option>)}
      </select>
      <button className="btn sm" style={{ marginLeft: "auto" }} onClick={exportCSV}>Export Excel</button>
    </div>
    {r.blocks.length === 0
      ? <div className="card"><Empty icon={ICONS.catalog} title="Nothing posted in this range" msg="Invoices, bills, expenses, payments and journal entries post to the ledger as they are entered. Widen the date range above." /></div>
      : r.blocks.map(b => <ReportCard key={b.account.number} title={`${b.account.number} · ${b.account.name}`} rangeLabel={label}
        right={<span className="mono" style={{ fontWeight: 700 }}>{money(b.closing)}</span>}>
        <table><thead><tr><th>Date</th><th>Memo</th><th>Party</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance</th></tr></thead>
          <tbody>
            <tr><td className="subtle">{from ? fmtDate(from) : "—"}</td><td className="subtle" colSpan={2}>Opening balance</td><td colSpan={2}></td><td className="num subtle">{money(b.opening)}</td></tr>
            {b.rows.map((x, i) => <tr key={i}>
              <td className="subtle nowrap">{fmtDate(x.date)}</td>
              <td><Drill on={openSource && SOURCE_TITLE[x.source?.type] ? () => openSource(x.source) : null} title={SOURCE_TITLE[x.source?.type]}>{x.memo}</Drill></td><td className="subtle">{x.party || "—"}</td>
              <td className="num">{x.debit ? money(x.debit) : ""}</td><td className="num">{x.credit ? money(x.credit) : ""}</td>
              <td className="num" style={{ fontWeight: 600 }}>{money(x.balance)}</td>
            </tr>)}
            <tr><td style={{ fontWeight: 700 }} colSpan={3}>Period totals</td>
              <td className="num" style={{ fontWeight: 700 }}>{money(b.debits)}</td><td className="num" style={{ fontWeight: 700 }}>{money(b.credits)}</td>
              <td className="num" style={{ fontWeight: 700 }}>{money(b.closing)}</td></tr>
          </tbody></table>
      </ReportCard>)}
  </>;
}

/* ---------- Trial Balance ---------- */
function TrialBalanceReport({ db, asOf, drill }) {
  const r = trialBalance(db, asOf);
  const { sorted: tbRows, sort, onSort } = useTableSort(r.rows, {
    number: x => x.account.number, name: x => x.account.name || "", type: x => x.account.type || "", debit: x => x.debit, credit: x => x.credit,
  }, { key: "number", dir: "asc" });
  const exportCSV = () => downloadCSV("trial-balance", ["Account", "Description", "Type", "Debit", "Credit"],
    [...tbRows.map(x => [x.account.number, x.account.name, x.account.type, x.debit ? x.debit.toFixed(2) : "", x.credit ? x.credit.toFixed(2) : ""]), ["TOTAL", "", "", r.debits.toFixed(2), r.credits.toFixed(2)]]);
  const balanced = Math.abs(r.debits - r.credits) < 0.01;
  return <ReportCard title="Trial Balance" rangeLabel={"As of " + fmtDate(asOf)}
    right={<><span className={"badge " + (balanced ? "green" : "red")}><span className="dot"></span>{balanced ? "In balance" : "Out of balance"}</span>
      <button className="btn sm no-print" onClick={exportCSV}>Export Excel</button></>}>
    {r.rows.length === 0
      ? <Empty icon={ICONS.catalog} title="Nothing posted yet" msg="The trial balance fills in as invoices, bills, expenses and payments are entered." />
      : <table><thead><tr>
        <SortTh label="Account" col="number" sort={sort} onSort={onSort} />
        <SortTh label="Description" col="name" sort={sort} onSort={onSort} />
        <SortTh label="Type" col="type" sort={sort} onSort={onSort} />
        <SortTh label="Debit" col="debit" sort={sort} onSort={onSort} num />
        <SortTh label="Credit" col="credit" sort={sort} onSort={onSort} num /></tr></thead>
        <tbody>
          {tbRows.map(x => <tr key={x.account.number}>
            <td className="mono" style={{ fontWeight: 600 }}>{x.account.number}</td>
            <td><Drill on={drill ? () => drill(x.account.number, "", asOf) : null} title="Open this account in the General Ledger">{x.account.name}</Drill></td><td className="subtle">{x.account.type}</td>
            <td className="num">{x.debit ? money(x.debit) : ""}</td><td className="num">{x.credit ? money(x.credit) : ""}</td>
          </tr>)}
          <tr><td style={{ fontWeight: 700 }} colSpan={3}>Total</td>
            <td className="num" style={{ fontWeight: 700 }}>{money(r.debits)}</td><td className="num" style={{ fontWeight: 700 }}>{money(r.credits)}</td></tr>
        </tbody></table>}
  </ReportCard>;
}

/* ---------- Balance Sheet ----------
   As of the end of the range. Current Assets, Property and Equipment, Total
   Assets; Current and Long-Term Liabilities; Capital with the equity accounts,
   Retained Earnings and the year's Net Income not yet closed. "Beginning vs
   end of year" puts the last fiscal year-end beside it, with the change — the
   two columns Schedule L of the return asks for. */
const basisTitle = (db, name) => name + (isCashBasis(db.settings) ? " — Cash Basis" : " — Accrual Basis");
function fiscalYearStartBefore(db, asOf) {
  const m = accountSettings(db.settings).fiscalYearEndMonth || 12;
  let y = Number(asOf.slice(0, 4));
  const endOf = yy => new Date(Date.UTC(yy, m, 0)).toISOString().slice(0, 10);
  while (endOf(y) >= asOf) y--;
  return endOf(y);
}
export function BalanceSheetReport({ db, asOf, initialLayout = "single", drill }) {
  const [layout, setLayout] = useState(initialLayout);
  const dates = layout === "compare" ? [fiscalYearStartBefore(db, asOf), asOf] : [asOf];
  const r = balanceSheetColumns(db, dates);
  const n = dates.length, change = n === 2;
  const cells = (vals, opts = {}) => [...vals, ...(change ? [round2(vals[1] - vals[0])] : [])].map((v, i) =>
    <td key={i} className={"num" + (change && i === 2 ? " subtle" : "")} style={opts.top ? { borderTop: "2px solid var(--ink)" } : undefined}>{money(v)}</td>);
  const line = (name, vals, opts = {}) => <tr key={name + (opts.key || "")} style={opts.bold ? { fontWeight: 700 } : undefined}>
    <td style={{ paddingLeft: opts.indent ? 28 : undefined, ...(opts.top ? { borderTop: "2px solid var(--ink)" } : {}) }} className={opts.indent && !opts.bold ? "subtle" : ""}>
      <Drill on={drill && opts.acct ? () => drill(opts.acct, "", asOf) : null} title="Open this account in the General Ledger">{name}</Drill></td>
    {cells(vals, opts)}
  </tr>;
  const width = 1 + n + (change ? 1 : 0);
  const heading = (title, big) => <tr key={"h" + title}><td colSpan={width} style={{ fontWeight: 700, paddingTop: big ? 18 : 12, ...(big ? { textTransform: "uppercase", letterSpacing: ".04em" } : {}) }}>{title}</td></tr>;
  const section = sec => [
    heading(sec.label),
    ...sec.rows.map(x => line(x.account.name || x.account.number, x.amounts, { indent: true, key: x.account.number, acct: x.account.number })),
    ...(sec.key === "capital" ? [line("Net Income", r.netIncome, { indent: true, key: "net" })] : []),
    line("Total " + sec.label, sec.key === "capital" ? r.totalCapital : sec.totals, { bold: true, indent: true }),
  ];
  const by = side => r.sections.filter(s => s.side === side);
  const fmtRow = vals => [...vals, ...(change ? [round2(vals[1] - vals[0])] : [])].map(v => v.toFixed(2));
  const exportCSV = () => downloadCSV("balance-sheet", ["Line", ...dates.map(fmtDate), ...(change ? ["Change"] : [])], [
    ["ASSETS"], ...by("assets").flatMap(s => [[s.label], ...s.rows.map(x => [x.account.name, ...fmtRow(x.amounts)]), ["Total " + s.label, ...fmtRow(s.totals)]]),
    ["Total Assets", ...fmtRow(r.totalAssets)],
    ["LIABILITIES AND CAPITAL"], ...by("liabilities").flatMap(s => [[s.label], ...s.rows.map(x => [x.account.name, ...fmtRow(x.amounts)]), ["Total " + s.label, ...fmtRow(s.totals)]]),
    ["Total Liabilities", ...fmtRow(r.totalLiabilities)],
    ...by("capital").flatMap(s => [[s.label], ...s.rows.map(x => [x.account.name, ...fmtRow(x.amounts)]), ["Net Income", ...fmtRow(r.netIncome)], ["Total Capital", ...fmtRow(r.totalCapital)]]),
    ["Total Liabilities & Capital", ...fmtRow(r.totalLiabCap)]]);
  const empty = r.sections.every(s => !s.rows.length) && r.netIncome.every(v => Math.abs(v) < 0.005);
  return <ReportCard title={basisTitle(db, "Balance Sheet") + (db.settings.company ? " — " + db.settings.company : "")}
    rangeLabel={change ? `${fmtDate(dates[0])} and ${fmtDate(dates[1])}` : "As of " + fmtDate(asOf)}
    right={<><div className="pill-tabs no-print">
        <button className={layout === "single" ? "on" : ""} onClick={() => setLayout("single")}>As of</button>
        <button className={layout === "compare" ? "on" : ""} onClick={() => setLayout("compare")}>Beginning vs end of year</button>
      </div>
      <span className={"badge " + (r.balanced ? "green" : "red")}><span className="dot"></span>{r.balanced ? "In balance" : "Out of balance"}</span>
      <button className="btn sm no-print" onClick={exportCSV}>Export Excel</button></>}>
    {empty
      ? <Empty icon={ICONS.reports} title="Nothing posted yet" msg="The balance sheet fills in as invoices, bills, expenses, payments and journal entries are entered." />
      : <table><thead><tr><th></th>{dates.map(d => <th key={d} className="num">{fmtDate(d)}</th>)}{change && <th className="num">Change</th>}</tr></thead>
        <tbody>
          {heading("Assets", true)}
          {by("assets").flatMap(section)}
          {line("Total Assets", r.totalAssets, { bold: true, top: true })}
          {heading("Liabilities and Capital", true)}
          {by("liabilities").flatMap(section)}
          {line("Total Liabilities", r.totalLiabilities, { bold: true, top: true })}
          {by("capital").flatMap(section)}
          {line("Total Liabilities & Capital", r.totalLiabCap, { bold: true, top: true })}
        </tbody></table>}
    <div className="card-body subtle" style={{ paddingTop: 10 }}>
      {change ? `The first column is the last fiscal year-end before ${fmtDate(asOf)} — the beginning of the year, as on Schedule L of the return. ` : ""}
      Each fiscal year's income, cost of sales, expenses and distributions close into Retained Earnings on the year-end date (Settings → Accounts); Net Income is what the current year has earned since. {basisLabel(db.settings)}{isCashBasis(db.settings) ? " — open invoices and bills are not on the sheet; see Aged Receivables and Aged Payables for those" : ""}. For management purposes only.
    </div>
  </ReportCard>;
}

/* ---------- Statement of Owner's Equity ----------
   The roll-forward of capital over the range (ownersEquity in calc/gl.js):
   beginning capital, net income, contributions, distributions, any other entry
   straight to equity, ending capital — which must equal the balance sheet's
   Total Capital on the last day (the badge says whether it does). It is the
   book side of the return's equity schedules (M-2, capital accounts). */
function OwnersEquityReport({ db, from, to, rangeLabel: label }) {
  const r = ownersEquity(db, from, to);
  const line = (name, v, opts = {}) => <tr key={name + (opts.key || "")} style={opts.bold ? { fontWeight: 700 } : undefined}>
    <td style={{ paddingLeft: opts.indent ? 28 : undefined, ...(opts.top ? { borderTop: "2px solid var(--ink)" } : {}) }} className={opts.indent && !opts.bold ? "subtle" : ""}>{name}</td>
    <td className="num" style={opts.top ? { borderTop: "2px solid var(--ink)" } : undefined}>{money(v)}</td>
  </tr>;
  const group = (title, rows, total, key) => rows.length ? [
    <tr key={"h" + key}><td colSpan={2} style={{ fontWeight: 700, paddingTop: 12 }}>{title}</td></tr>,
    ...rows.map(x => line(`${x.account.number} · ${x.account.name}`, x.amount, { indent: true, key: key + x.account.number })),
    ...(rows.length > 1 ? [line("Total " + title.toLowerCase(), total, { indent: true, bold: true, key: key + "t" })] : []),
  ] : [];
  const begLabel = r.startDate ? `Capital, ${fmtDate(r.startDate)}` : "Capital at the start of the books";
  const exportCSV = () => downloadCSV("owners-equity", ["Line", "Amount"], [
    [begLabel, r.beginning.toFixed(2)], ["Net income (loss)", r.netIncome.toFixed(2)],
    ...r.contributions.map(x => ["Contributions — " + x.account.name, x.amount.toFixed(2)]),
    ...r.distributions.map(x => ["Distributions — " + x.account.name, x.amount.toFixed(2)]),
    ...r.other.map(x => ["Other entries to equity — " + x.account.name, x.amount.toFixed(2)]),
    [`Capital, ${fmtDate(r.to)}`, r.ending.toFixed(2)]], label);
  return <ReportCard title={basisTitle(db, "Statement of Owner's Equity") + (db.settings.company ? " — " + db.settings.company : "")} rangeLabel={label}
    right={<><span className={"badge " + (r.ties ? "green" : "red")} title={r.ties ? "Ending capital equals the balance sheet's Total Capital" : `Balance sheet says ${money(r.ending)}; the roll-forward comes to ${money(r.computed)}`}>
      <span className="dot"></span>{r.ties ? "Ties to the balance sheet" : "Doesn't tie"}</span>
      <button className="btn sm no-print" onClick={exportCSV}>Export Excel</button></>}>
    <table><thead><tr><th></th><th className="num">Amount</th></tr></thead>
      <tbody>
        {line(begLabel, r.beginning, { bold: true })}
        {line("Net income (loss)", r.netIncome, { key: "ni" })}
        {group("Contributions", r.contributions, r.totalContributions, "c")}
        {group("Distributions", r.distributions, r.totalDistributions, "d")}
        {group("Other entries to equity", r.other, r.totalOther, "o")}
        {line(`Capital, ${fmtDate(r.to)}`, r.ending, { bold: true, top: true })}
      </tbody></table>
    <div className="card-body subtle" style={{ paddingTop: 10 }}>
      Contributions are entries to equity accounts that stay open (paid-in capital, stock); distributions are the owners' draws, which close to
      Retained Earnings at year-end; other entries are anything booked straight to Retained Earnings or Beginning Balance Equity (opening
      balances, corrections). Capital includes the year's income not yet closed. {basisLabel(db.settings)}.
    </div>
  </ReportCard>;
}

/* ---------- Depreciation Schedule (calc/depreciation.js) ----------
   Per asset for the range: cost, accumulated book depreciation at the start,
   the period's depreciation, accumulated and net book value at the end,
   disposals, and the tax depreciation the CPA recorded for the year. Under it,
   the tie to the ledger: the register's cost against the fixed asset accounts,
   and depreciation worked out against what's been posted. */
function DepreciationReport({ db, from, to, rangeLabel: label }) {
  const end = to || todayISO();
  const r = depreciationSchedule(db, from, end);
  const { sorted, sort, onSort } = useTableSort(r.rows, {
    name: x => x.asset.name, inService: x => x.asset.inService || "", cost: x => x.cost, start: x => x.start, period: x => x.period,
    end: x => x.end, nbv: x => x.nbv, tax: x => x.tax,
  }, { key: "inService", dir: "asc" });
  const bs = balanceSheet(db, end);
  const glOf = type => round2(bs.sections.flatMap(s => s.rows).filter(x => x.account.type === type).reduce((t, x) => t + x.amount, 0));
  const glCost = glOf("Fixed Assets"), glAccum = round2(-glOf("Accumulated Depreciation"));
  const heldCost = round2(r.rows.filter(x => !x.asset.disposed || x.asset.disposed > end).reduce((t, x) => t + x.cost, 0));
  const exportCSV = () => downloadCSV("depreciation-schedule", ["Asset", "Category", "In service", "Method", "Life (yrs)", "Cost", "Accumulated at start", "Depreciation this period", "Accumulated at end", "Net book value", "Disposed", "Tax method", `Tax depreciation ${r.year}`],
    sorted.map(x => [x.asset.name, x.asset.category, x.asset.inService, x.asset.method === "none" ? "Not depreciated" : "Straight line", x.asset.method === "none" ? "" : String(round2(x.asset.lifeMonths / 12)),
      x.cost.toFixed(2), x.start.toFixed(2), x.period.toFixed(2), x.end.toFixed(2), x.nbv.toFixed(2), x.asset.disposed || "", x.asset.taxMethod, x.tax.toFixed(2)]), label);
  return <ReportCard title={"Depreciation Schedule" + (db.settings.company ? " — " + db.settings.company : "")} rangeLabel={label}
    right={<button className="btn sm no-print" onClick={exportCSV}>Export Excel</button>}>
    {r.rows.length === 0
      ? <Empty icon={ICONS.catalog} title="No fixed assets in this range" msg="Add assets under System → Fixed Assets — what they cost and when they went into service." />
      : <table><thead><tr>
        <SortTh label="Asset" col="name" sort={sort} onSort={onSort} />
        <SortTh label="In service" col="inService" sort={sort} onSort={onSort} />
        <SortTh label="Cost" col="cost" sort={sort} onSort={onSort} num />
        <SortTh label="Accum. at start" col="start" sort={sort} onSort={onSort} num />
        <SortTh label="This period" col="period" sort={sort} onSort={onSort} num />
        <SortTh label="Accum. at end" col="end" sort={sort} onSort={onSort} num />
        <SortTh label="Book value" col="nbv" sort={sort} onSort={onSort} num />
        <SortTh label={`Tax ${r.year}`} col="tax" sort={sort} onSort={onSort} num /></tr></thead>
        <tbody>{sorted.map(x => <tr key={x.asset.id}>
          <td><div style={{ fontWeight: 600 }}>{x.asset.name}</div><div className="subtle" style={{ fontSize: 12 }}>{[x.asset.category,
            x.asset.method === "none" ? "not depreciated" : `SL ${round2(x.asset.lifeMonths / 12)} yr`, x.asset.businessUsePct < 100 ? `${x.asset.businessUsePct}% business` : "",
            x.disposedInPeriod ? `disposed ${fmtDate(x.asset.disposed)}` : "", x.asset.taxMethod].filter(Boolean).join(" · ")}</div></td>
          <td className="subtle nowrap">{x.asset.inService ? fmtDate(x.asset.inService) : "—"}</td>
          <td className="num">{money(x.cost)}</td><td className="num">{money(x.start)}</td><td className="num" style={{ fontWeight: 600 }}>{money(x.period)}</td>
          <td className="num">{money(x.end)}</td><td className="num">{money(x.nbv)}</td><td className="num subtle">{x.tax ? money(x.tax) : "—"}</td>
        </tr>)}
          <tr style={{ fontWeight: 700 }}><td style={{ borderTop: "2px solid var(--ink)" }}>Total</td><td style={{ borderTop: "2px solid var(--ink)" }}></td>
            {["cost", "start", "period", "end", "nbv", "tax"].map(k => <td key={k} className="num" style={{ borderTop: "2px solid var(--ink)" }}>{money(r.totals[k])}</td>)}</tr>
        </tbody></table>}
    <div className="card-body subtle" style={{ paddingTop: 10 }}>
      <b>Tie to the ledger at {fmtDate(end)}:</b> assets held cost {money(heldCost)}; the fixed asset accounts hold {money(glCost)}
      {Math.abs(heldCost - glCost) > 0.005 ? <span style={{ color: "var(--warn)" }}> — a difference of {money(round2(glCost - heldCost))}: a purchase not in the register, or one expensed instead of capitalised</span> : " ✓"}.
      {" "}Accumulated depreciation worked out {money(r.totals.end)}; posted {money(glAccum)}
      {Math.abs(r.totals.end - glAccum) > 0.005 ? <span style={{ color: "var(--warn)" }}> — post depreciation under Fixed Assets to bring the books up to date</span> : " ✓"}.
      {" "}Book depreciation is straight line, monthly from the month placed in service; the tax column is what your CPA recorded on each asset.
    </div>
  </ReportCard>;
}

/* ---------- Loan Schedule (calc/loanSchedule.js) ----------
   Each loan set up under Line of Credit, for the range, from the ledger:
   opening, advances, interest, fees, payments, other, closing — with a check
   that the pieces add up and that the ledger agrees with the lender's latest
   statement. What the CPA asks for: the balance tied to the lender, interest
   split from principal. */
function LoanScheduleReport({ db, from, to, rangeLabel: label }) {
  const end = to || todayISO();
  const loans = loanSchedule(db, from, end);
  const [open, setOpen] = useState(false);
  const KIND = { advances: "Draw", payments: "Payment", interest: "Interest", fees: "Fee", other: "Other" };
  const exportCSV = () => downloadCSV("loan-schedule", ["Loan", "Opening balance", "Draws", "Interest", "Fees", "Payments", "Other", "Closing balance", "Statement date", "Statement balance", "Ledger on statement date", "Difference"],
    loans.map(l => [l.loan.name || accountLabel(db, l.account), l.opening.toFixed(2), l.advances.toFixed(2), l.interest.toFixed(2), l.fees.toFixed(2), l.payments.toFixed(2), l.other.toFixed(2), l.closing.toFixed(2),
      l.statement?.date || "", l.statement ? l.statement.balance.toFixed(2) : "", l.statement ? l.statement.ledger.toFixed(2) : "", l.statement ? l.statement.difference.toFixed(2) : ""]), label);
  const line = (name, v, opts = {}) => <tr key={name} style={opts.bold ? { fontWeight: 700 } : undefined}>
    <td style={{ paddingLeft: opts.indent ? 28 : undefined, ...(opts.top ? { borderTop: "2px solid var(--ink)" } : {}) }} className={opts.indent && !opts.bold ? "subtle" : ""}>{name}</td>
    <td className="num" style={opts.top ? { borderTop: "2px solid var(--ink)" } : undefined}>{money(v)}</td></tr>;
  return <ReportCard title={"Loan Schedule" + (db.settings.company ? " — " + db.settings.company : "")} rangeLabel={label}
    right={<><button className="btn sm no-print" onClick={() => setOpen(!open)}>{open ? "Hide detail" : "Show detail"}</button>
      <button className="btn sm no-print" disabled={!loans.length} onClick={exportCSV}>Export Excel</button></>}>
    {loans.length === 0
      ? <Empty icon={ICONS.money} title="No loans set up" msg="Set up the line of credit (or any loan) under System → Line of Credit and its schedule appears here." />
      : loans.map(l => <div key={l.account} style={{ marginBottom: 18 }}>
        <div className="card-head" style={{ padding: "8px 14px" }}><h3>{l.loan.name || accountLabel(db, l.account)}</h3>
          <span className={"badge " + (l.addsUp && (!l.statement || Math.abs(l.statement.difference) < 0.01) ? "green" : "red")} style={{ marginLeft: "auto" }}><span className="dot"></span>
            {!l.addsUp ? "Doesn't add up" : !l.statement ? "No statement to tie to" : Math.abs(l.statement.difference) < 0.01 ? `Ties to the ${fmtDate(l.statement.date)} statement` : "Differs from the statement"}</span></div>
        <table><tbody>
          {line(`Balance, ${from ? fmtDate(from) : "start"}`, l.opening, { bold: true })}
          {line("Draws (advances)", l.advances, { indent: true })}
          {line("Interest charged", l.interest, { indent: true })}
          {line("Fees charged", l.fees, { indent: true })}
          {line("Payments", l.payments, { indent: true })}
          {Math.abs(l.other) > 0.005 && line("Other entries", l.other, { indent: true })}
          {line(`Balance, ${fmtDate(end)}`, l.closing, { bold: true, top: true })}
          {l.statement && <tr><td className="subtle" style={{ paddingTop: 10 }}>Lender's statement {fmtDate(l.statement.date)} · ledger that day</td>
            <td className="num subtle" style={{ paddingTop: 10 }}>{money(l.statement.balance)} · {money(l.statement.ledger)}
              {Math.abs(l.statement.difference) >= 0.01 && <div style={{ color: "var(--neg)" }}>off by {money(l.statement.difference)}</div>}</td></tr>}
        </tbody></table>
        {open && <table style={{ marginTop: 8 }}><thead><tr><th>Date</th><th>Entry</th><th>Type</th><th className="num">Amount</th></tr></thead>
          <tbody>{l.detail.map((d, i) => <tr key={i}><td className="subtle nowrap">{fmtDate(d.date)}</td><td>{d.memo}<span className="mono subtle"> {d.ref}</span></td>
            <td className="subtle">{KIND[d.kind]}</td><td className="num">{money(d.amount)}</td></tr>)}</tbody></table>}
      </div>)}
    <div className="card-body subtle" style={{ paddingTop: 10 }}>
      From the ledger: draws are cash received on the loan, payments cash paid to it, interest and fees what the lender charged (posted from each statement under
      Line of Credit). Balances are what's owed. The statement check compares the ledger's balance on the latest statement's closing date with the lender's new balance.
    </div>
  </ReportCard>;
}

/* ---------- Journal ----------
   Every journal entry in the range with its lines — hand entries, payroll,
   depreciation, and those posted from bank, card and loan statements. Sorts by
   entry, date, reference, memo or amount; each entry's lines stay under it. */
function JournalReport({ db, from, to, rangeLabel: label, openSource }) {
  const entries = (db.journalEntries || []).filter(j => (!from || j.date >= from) && (!to || j.date <= to));
  const amt = j => round2((j.lines || []).reduce((s, l) => s + (Number(l.debit) || 0), 0));
  const { sorted, sort, onSort } = useTableSort(entries, {
    number: j => j.number || "", date: j => j.date || "", ref: j => j.ref || "", memo: j => j.memo || "", amount: amt,
  }, { key: "date", dir: "asc" });
  const exportCSV = () => downloadCSV("journal", ["Entry", "Date", "Reference", "Memo", "Account", "Line", "Debit", "Credit"],
    sorted.flatMap(j => (j.lines || []).map(l => [j.number, j.date, j.ref, j.memo, accountLabel(db, l.account), l.desc || "", (Number(l.debit) || 0) ? Number(l.debit).toFixed(2) : "", (Number(l.credit) || 0) ? Number(l.credit).toFixed(2) : ""])), label);
  return <ReportCard title="Journal" rangeLabel={label} right={<button className="btn sm no-print" onClick={exportCSV}>Export Excel</button>}>
    {sorted.length === 0 ? <Empty icon={ICONS.reports} title="No journal entries in this range" msg="Entries booked by hand, payroll, depreciation and statement postings appear here." />
      : <table><thead><tr>
        <SortTh label="Entry" col="number" sort={sort} onSort={onSort} />
        <SortTh label="Date" col="date" sort={sort} onSort={onSort} />
        <SortTh label="Reference" col="ref" sort={sort} onSort={onSort} />
        <SortTh label="Memo / account" col="memo" sort={sort} onSort={onSort} />
        <th className="num">Debit</th><SortTh label="Credit" col="amount" sort={sort} onSort={onSort} num /></tr></thead>
        <tbody>{sorted.map(j => <Fragment key={j.id}>
          <tr style={{ background: "var(--canvas)" }}><td className="mono" style={{ fontWeight: 600 }}><Drill on={openSource ? () => openSource({ type: "journal", id: j.id }) : null} title="Open the journal entry">{j.number || "—"}</Drill></td><td className="nowrap">{fmtDate(j.date)}</td>
            <td className="mono subtle">{j.ref || "—"}</td><td style={{ fontWeight: 600 }}>{j.memo || "—"}</td><td className="num" style={{ fontWeight: 600 }}>{money(amt(j))}</td><td className="num" style={{ fontWeight: 600 }}>{money(amt(j))}</td></tr>
          {(j.lines || []).map((l, i) => <tr key={i}><td></td><td></td><td></td>
            <td style={{ paddingLeft: 28 }} className="subtle">{accountLabel(db, l.account)}{l.desc ? " — " + l.desc : ""}</td>
            <td className="num">{Number(l.debit) ? money(Number(l.debit)) : ""}</td><td className="num">{Number(l.credit) ? money(Number(l.credit)) : ""}</td></tr>)}
        </Fragment>)}</tbody></table>}
  </ReportCard>;
}

/* ---------- Payroll Summary ----------
   From the ledger, month by month: gross wages (wage / salary accounts),
   employer payroll taxes, payroll service fees — whichever way they were
   booked — and how many payrolls came in from ADP's Payroll Summary. */
function PayrollSummaryReport({ db, from, to, rangeLabel: label }) {
  const pay = payrollAccounts(db);
  const chartOf = new Map((db.accounts || []).map(a => [String(a.number), a]));
  const kindOf = num => { const n = (chartOf.get(num)?.name || "").toLowerCase(); return /fee|service/.test(n) ? "fees" : /tax/.test(n) ? "taxes" : /wage|salar/.test(n) ? "wages" : "other"; };
  const months = monthColumns(from || (to || todayISO()).slice(0, 4) + "-01-01", to || todayISO());
  const rows = months.map(m => {
    const r = { month: m.key, label: m.label, wages: 0, taxes: 0, fees: 0, other: 0, runs: 0 };
    (db.expenses || []).forEach(e => { if (e.date >= m.from && e.date <= m.to && pay.has(String(e.account)) && ["expense", "cos"].includes(TYPE_GROUP_OF(db, e.account))) r[kindOf(String(e.account))] += Number(e.amount) || 0; });
    (db.journalEntries || []).forEach(j => {
      if (!(j.date >= m.from && j.date <= m.to)) return;
      if (j.ref === PAYROLL_REF) r.runs++;
      (j.lines || []).forEach(l => { const a = String(l.account); if (pay.has(a) && ["expense", "cos"].includes(TYPE_GROUP_OF(db, a))) r[kindOf(a)] += (Number(l.debit) || 0) - (Number(l.credit) || 0); });
    });
    ["wages", "taxes", "fees", "other"].forEach(k => { r[k] = round2(r[k]); });
    r.total = round2(r.wages + r.taxes + r.fees + r.other);
    return r;
  });
  const { sorted, sort, onSort } = useTableSort(rows, { month: r => r.month, wages: r => r.wages, taxes: r => r.taxes, fees: r => r.fees, total: r => r.total, runs: r => r.runs }, { key: "month", dir: "asc" });
  const tot = k => round2(rows.reduce((s, r) => s + r[k], 0));
  const exportCSV = () => downloadCSV("payroll-summary", ["Month", "Gross wages", "Employer payroll taxes", "Payroll service fees", "Total cost", "ADP payrolls imported"],
    sorted.map(r => [r.label, r.wages.toFixed(2), r.taxes.toFixed(2), r.fees.toFixed(2), r.total.toFixed(2), String(r.runs)]), label);
  return <ReportCard title="Payroll Summary" rangeLabel={label} right={<button className="btn sm no-print" onClick={exportCSV}>Export Excel</button>}>
    <table><thead><tr>
      <SortTh label="Month" col="month" sort={sort} onSort={onSort} />
      <SortTh label="Gross wages" col="wages" sort={sort} onSort={onSort} num />
      <SortTh label="Employer taxes" col="taxes" sort={sort} onSort={onSort} num />
      <SortTh label="Service fees" col="fees" sort={sort} onSort={onSort} num />
      <SortTh label="Total cost" col="total" sort={sort} onSort={onSort} num />
      <SortTh label="ADP imports" col="runs" sort={sort} onSort={onSort} num /></tr></thead>
      <tbody>{sorted.map(r => <tr key={r.month}><td style={{ fontWeight: 600 }}>{r.label}</td><td className="num">{money(r.wages)}</td><td className="num">{money(r.taxes)}</td>
        <td className="num">{money(r.fees)}</td><td className="num" style={{ fontWeight: 600 }}>{money(r.total)}</td><td className="num subtle">{r.runs || "—"}</td></tr>)}
        <tr style={{ fontWeight: 700 }}><td style={{ borderTop: "2px solid var(--ink)" }}>Total</td>{["wages", "taxes", "fees", "total"].map(k => <td key={k} className="num" style={{ borderTop: "2px solid var(--ink)" }}>{money(tot(k))}</td>)}
          <td className="num" style={{ borderTop: "2px solid var(--ink)" }}>{tot("runs") || "—"}</td></tr></tbody></table>
    <div className="card-body subtle" style={{ paddingTop: 10 }}>
      From the ledger's wage, payroll tax and payroll service accounts, however they were booked. Gross wages should equal ADP's Total Paid, and employer taxes its Employer Liability —
      the figures that tie to the W-2s and 941s. Payrolls come in under Journal Entries → Import Payroll (ADP).
    </div>
  </ReportCard>;
}

/* ---------- Budget vs Actual (calc/budget.js) ----------
   The income statement for the range against the budget for the same dates
   (partial months prorated by days): actual, budget, over / (under), % of
   budget — green where the difference helps profit, red where it hurts. */
function BudgetVsActualReport({ db, from, to, rangeLabel: label, drill }) {
  const end = to || todayISO(), start = from || end.slice(0, 4) + "-01-01";
  const r = budgetVsActual(db, start, end);
  const hasBudget = (db.budgets || []).length > 0;
  const line = (name, x, opts = {}) => {
    const diff = round2(x.actual - x.budget), pct = Math.abs(x.budget) > 0.005 ? (x.actual / x.budget) * 100 : null;
    const good = opts.income ? diff >= 0 : diff <= 0;
    const top = opts.top ? { borderTop: "2px solid var(--ink)" } : {};
    return <tr key={name + (opts.key || "")} style={opts.bold ? { fontWeight: 700 } : undefined}>
      <td style={{ paddingLeft: opts.indent ? 28 : undefined, ...top }} className={opts.indent && !opts.bold ? "subtle" : ""}>
        <Drill on={drill && opts.acct ? () => drill(opts.acct, start, end) : null} title="Open this account in the General Ledger">{name}</Drill></td>
      <td className="num" style={top}>{money(x.actual)}</td><td className="num" style={top}>{money(x.budget)}</td>
      <td className="num" style={{ ...top, color: Math.abs(diff) < 0.005 ? undefined : good ? "var(--pos)" : "var(--neg)" }}>{money(diff)}</td>
      <td className="num subtle" style={top}>{pct == null ? "—" : pct.toFixed(1) + "%"}</td></tr>;
  };
  const section = (title, rows, total, income) => [
    <tr key={title}><td colSpan={5} style={{ fontWeight: 700, paddingTop: 16 }}>{title}</td></tr>,
    ...rows.map(x => line(x.account.name || x.account.number, x, { indent: true, key: x.account.number, acct: x.account.number, income })),
    line("Total " + title, total, { bold: true, indent: true, income }),
  ];
  const exportCSV = () => downloadCSV("budget-vs-actual", ["Line", "Actual", "Budget", "Over / (Under)", "% of Budget"], [
    ...[["Revenues", r.revenues, r.totRev], ["Cost of Sales", r.cos, r.totCos], ["Expenses", r.expenses, r.totExp]].flatMap(([t, rows, tot]) => [[t],
      ...rows.map(x => [x.account.name, x.actual.toFixed(2), x.budget.toFixed(2), x.diff.toFixed(2), x.pct == null ? "" : x.pct.toFixed(1)]),
      ["Total " + t, tot.actual.toFixed(2), tot.budget.toFixed(2), round2(tot.actual - tot.budget).toFixed(2), ""]]),
    ["Net Income", r.net.actual.toFixed(2), r.net.budget.toFixed(2), round2(r.net.actual - r.net.budget).toFixed(2), ""]], label);
  return <ReportCard title={basisTitle(db, "Budget vs Actual") + (db.settings.company ? " — " + db.settings.company : "")} rangeLabel={label}
    right={<button className="btn sm no-print" onClick={exportCSV}>Export Excel</button>}>
    {!hasBudget && <div className="card-body subtle" style={{ paddingBottom: 0 }}>No budget entered yet — set one up under System → Budgets (it can start from last year's actuals).</div>}
    <table><thead><tr><th></th><th className="num">Actual</th><th className="num">Budget</th><th className="num">Over / (Under)</th><th className="num">% of Budget</th></tr></thead>
      <tbody>
        {section("Revenues", r.revenues, r.totRev, true)}
        {r.cos.length > 0 && section("Cost of Sales", r.cos, r.totCos, false)}
        {line("Gross Profit", r.gross, { bold: true, top: true, income: true })}
        {section("Expenses", r.expenses, r.totExp, false)}
        {line("Net Income", r.net, { bold: true, top: true, income: true })}
      </tbody></table>
    <div className="card-body subtle" style={{ paddingTop: 10 }}>
      Green where the difference helps profit (more revenue, less cost), red where it hurts. A range that covers part of a month takes that share of the month's budget by days.
    </div>
  </ReportCard>;
}

/* ---------- Profit by Customer (calc/customerProfit.js) ----------
   Revenue per customer from the ledger (their invoices / receipts, on the
   books' basis, sales tax left out) against the direct costs of their jobs
   dated in the range; gross profit and margin. Overhead isn't spread. */
function ProfitByCustomerReport({ db, from, to, partyId, rangeLabel: label }) {
  const r0 = profitByCustomer(db, from, to);
  const rows = partyId ? r0.rows.filter(x => x.customerId === partyId) : r0.rows;
  const { sorted, sort, onSort } = useTableSort(rows, {
    customer: x => x.customer, revenue: x => x.revenue, material: x => x.material, labor: x => x.labor, other: x => x.other,
    cost: x => x.cost, profit: x => x.profit, margin: x => x.margin ?? -1e9, jobs: x => x.jobs,
  }, { key: "revenue", dir: "desc" });
  const tot = k => round2(rows.reduce((s, x) => s + x[k], 0));
  const totRev = tot("revenue"), totProfit = tot("profit");
  const pctTxt = v => (v == null ? "—" : v.toFixed(1) + "%");
  const exportCSV = () => downloadCSV("profit-by-customer", ["Customer", "Revenue", "Material", "Labor", "Other direct", "Direct cost", "Gross profit", "Margin %", "Jobs"],
    sorted.map(x => [x.customer, x.revenue.toFixed(2), x.material.toFixed(2), x.labor.toFixed(2), x.other.toFixed(2), x.cost.toFixed(2), x.profit.toFixed(2), x.margin == null ? "" : x.margin.toFixed(1), String(x.jobs)]), label);
  return <ReportCard title={basisTitle(db, "Profit by Customer")} rangeLabel={label} right={<button className="btn sm no-print" onClick={exportCSV}>Export Excel</button>}>
    {rows.length === 0 ? <Empty icon={ICONS.contacts} title="Nothing in this range" msg="No customer revenue or job costs fall in these dates." />
      : <table><thead><tr>
        <SortTh label="Customer" col="customer" sort={sort} onSort={onSort} />
        <SortTh label="Revenue" col="revenue" sort={sort} onSort={onSort} num />
        <SortTh label="Material" col="material" sort={sort} onSort={onSort} num />
        <SortTh label="Labor" col="labor" sort={sort} onSort={onSort} num />
        <SortTh label="Other direct" col="other" sort={sort} onSort={onSort} num />
        <SortTh label="Gross profit" col="profit" sort={sort} onSort={onSort} num />
        <SortTh label="Margin" col="margin" sort={sort} onSort={onSort} num />
        <SortTh label="Jobs" col="jobs" sort={sort} onSort={onSort} num /></tr></thead>
        <tbody>{sorted.map(x => <tr key={x.customerId || "none"}>
          <td style={{ fontWeight: 600 }}>{x.customer}</td><td className="num">{money(x.revenue)}</td><td className="num">{money(x.material)}</td>
          <td className="num">{money(x.labor)}</td><td className="num">{money(x.other)}</td>
          <td className="num" style={{ fontWeight: 600, color: x.profit < 0 ? "var(--neg)" : undefined }}>{money(x.profit)}</td>
          <td className="num subtle">{pctTxt(x.margin)}</td><td className="num subtle">{x.jobs || "—"}</td></tr>)}
          <tr style={{ fontWeight: 700 }}><td style={{ borderTop: "2px solid var(--ink)" }}>Total</td>
            {["revenue", "material", "labor", "other", "profit"].map(k => <td key={k} className="num" style={{ borderTop: "2px solid var(--ink)" }}>{money(tot(k))}</td>)}
            <td className="num" style={{ borderTop: "2px solid var(--ink)" }}>{pctTxt(totRev > 0.005 ? (totProfit / totRev) * 100 : null)}</td>
            <td className="num" style={{ borderTop: "2px solid var(--ink)" }}>{tot("jobs") || "—"}</td></tr></tbody></table>}
    <div className="card-body subtle" style={{ paddingTop: 10 }}>
      Revenue is what the ledger shows from each customer's invoices and receipts ({basisLabel(db.settings).toLowerCase()}, sales tax left out). Direct costs are
      the bills, expenses, time and entries tagged to their jobs, dated in the range — as in Job Costing. Overhead that isn't on a job isn't spread, so this is gross profit.
    </div>
  </ReportCard>;
}

/* ---------- Book-to-Tax Adjustments (calc/taxAdjust.js) ----------
   The Schedule M-1 starting point: net income per books, plus the
   non-deductible share of accounts tagged with their tax treatment, the
   difference between book and tax depreciation, and separately stated items —
   an estimate of taxable income for the CPA. Accounts are tagged here
   (settings.accounts.taxTags), under the report. */
function BookToTaxReport({ db, from, to, rangeLabel: label, actions, toast, readOnly, drill }) {
  const end = to || todayISO(), start = from || end.slice(0, 4) + "-01-01";
  const r = bookToTax(db, start, end);
  const [editing, setEditing] = useState(false);
  const saved = accountSettings(db.settings).taxTags || {};
  const [tags, setTags] = useState(saved);
  const [onlyLikely, setOnlyLikely] = useState(true);
  const expenseAccounts = accountsOfType(db, null).filter(a => ["expense", "cos"].includes(TYPE_GROUP[a.type]));
  const likely = a => saved[String(a.number)] || /meal|entertain|penalt|fine|insur|donat|charit|politic|lobby|tax|dues|gift/i.test(a.name || "");
  const saveTags = async () => {
    const clean = Object.fromEntries(Object.entries(tags).filter(([, v]) => v));
    if (await actions.saveSettings({ ...db.settings, accounts: { ...(db.settings.accounts || {}), taxTags: clean } })) { toast("Tax treatments saved"); setEditing(false); }
  };
  const line = (name, v, opts = {}) => <tr key={name + (opts.key || "")} style={opts.bold ? { fontWeight: 700 } : undefined}>
    <td style={{ paddingLeft: opts.indent ? 28 : undefined, ...(opts.top ? { borderTop: "2px solid var(--ink)" } : {}) }} className={opts.indent && !opts.bold ? "subtle" : ""}>
      <Drill on={drill && opts.acct ? () => drill(opts.acct, start, end) : null} title="Open this account in the General Ledger">{name}</Drill></td>
    <td className="num subtle" style={opts.top ? { borderTop: "2px solid var(--ink)" } : undefined}>{opts.note || ""}</td>
    <td className="num" style={opts.top ? { borderTop: "2px solid var(--ink)" } : undefined}>{money(v)}</td></tr>;
  const exportCSV = () => downloadCSV("book-to-tax", ["Line", "Detail", "Amount"], [
    ["Net income per books", "", r.netIncome.toFixed(2)],
    ...r.addBacks.map(x => [`Add back: ${x.account.name}`, `${x.tag.label} · booked ${x.booked.toFixed(2)}`, x.amount.toFixed(2)]),
    ["Depreciation: book posted less tax", `book ${r.depreciation.book.toFixed(2)} · tax ${r.depreciation.tax.toFixed(2)}`, r.depreciation.difference.toFixed(2)],
    ...r.separate.map(x => [`Separately stated: ${x.account.name}`, x.tag.label, x.amount.toFixed(2)]),
    ["Estimated taxable income", "", r.estimate.toFixed(2)]], label);
  return <ReportCard title={"Book-to-Tax Adjustments" + (db.settings.company ? " — " + db.settings.company : "")} rangeLabel={label}
    right={<>{!readOnly && actions && <button className="btn sm no-print" onClick={() => { setTags(saved); setEditing(!editing); }}>{editing ? "Close tagging" : "Tag accounts"}</button>}
      <button className="btn sm no-print" onClick={exportCSV}>Export Excel</button></>}>
    <table><thead><tr><th></th><th className="num">Detail</th><th className="num">Amount</th></tr></thead>
      <tbody>
        {line("Net income per books", r.netIncome, { bold: true })}
        <tr><td colSpan={3} style={{ fontWeight: 700, paddingTop: 12 }}>Add back what isn't deductible</td></tr>
        {r.addBacks.length === 0 && <tr><td colSpan={3} className="subtle" style={{ paddingLeft: 28 }}>Nothing tagged — use Tag accounts to mark meals, penalties and the like.</td></tr>}
        {r.addBacks.map(x => line(x.account.name, x.amount, { indent: true, key: x.account.number, acct: x.account.number, note: `${x.tag.label} · booked ${money(x.booked)}` }))}
        {r.addBacks.length > 1 && line("Total added back", r.totalAddBacks, { indent: true, bold: true })}
        <tr><td colSpan={3} style={{ fontWeight: 700, paddingTop: 12 }}>Depreciation</td></tr>
        {line("Book depreciation posted less tax depreciation", r.depreciation.difference, { indent: true,
          note: r.depreciation.assets ? `book ${money(r.depreciation.book)} · tax ${money(r.depreciation.tax)} (${r.depreciation.recorded} of ${r.depreciation.assets} asset${r.depreciation.assets === 1 ? "" : "s"} have a tax figure)` : "no fixed assets" })}
        {r.separate.length > 0 && <tr><td colSpan={3} style={{ fontWeight: 700, paddingTop: 12 }}>Separately stated (taken out of ordinary income, passed to the owners)</td></tr>}
        {r.separate.map(x => line(x.account.name, x.amount, { indent: true, key: "s" + x.account.number, acct: x.account.number, note: x.tag.label }))}
        {line("Estimated taxable income", r.estimate, { bold: true, top: true })}
      </tbody></table>
    {r.untagged.length > 0 && <div className="card-body no-print" style={{ paddingBottom: 0 }}><div style={{ padding: "10px 12px", background: "var(--warn-wash)", borderRadius: 9 }}>
      <b>Check these accounts:</b> {r.untagged.map(a => `${a.number} ${a.name}`).join(", ")} — their names suggest a tax treatment, but they aren't tagged.</div></div>}
    {editing && <div className="card-body no-print">
      <div className="toolbar" style={{ marginBottom: 8 }}><b>How the return treats each expense account</b>
        <label className="subtle" style={{ display: "inline-flex", gap: 6, alignItems: "center", marginLeft: 12 }}><input type="checkbox" checked={onlyLikely} onChange={e => setOnlyLikely(e.target.checked)} />Only likely accounts</label>
        <button className="btn sm primary" style={{ marginLeft: "auto" }} onClick={saveTags}>Save Tax Treatments</button></div>
      <table className="li-table"><tbody>{expenseAccounts.filter(a => !onlyLikely || likely(a)).map(a => <tr key={a.number}>
        <td><span className="mono subtle">{a.number}</span> {a.name}</td>
        <td style={{ width: 340 }}><select className="select" value={tags[String(a.number)] || ""} onChange={e => setTags({ ...tags, [String(a.number)]: e.target.value })}>
          <option value="">Fully deductible</option>{TAX_TAGS.map(t => <option key={t.key} value={t.key}>{t.label}</option>)}</select></td></tr>)}</tbody></table>
    </div>}
    <div className="card-body subtle" style={{ paddingTop: 10 }}>
      A starting point for your CPA, not a tax return: the treatments are the usual federal ones (meals 50%, entertainment, fines, officer life insurance, political and lobbying
      costs and federal income tax not deductible; charitable gifts passed through to the owners). Tax depreciation is what's recorded on each asset under Fixed Assets. Your CPA decides the final figures.
    </div>
  </ReportCard>;
}

/* ---------- Income Statement (standard layout) ----------
   Revenues, Cost of Sales, Gross Profit, Expenses, Net Income — every income,
   cost and expense account with anything in it. Three layouts: the range with
   the year to date at its end (each with its share of revenue); the range
   against the same dates a year earlier, with the change; and month by month
   with a total. Titled with its basis ("— Cash Basis"), as cash-basis
   statements should be. */
function IncomeStatementReport({ db, from, to, rangeLabel: label, rpt, initialLayout = "ytd", drill }) {
  const [layout, setLayout] = useState(initialLayout);
  const end = to || todayISO(), start = from || end.slice(0, 4) + "-01-01";
  const ytdFrom = end.slice(0, 4) + "-01-01";
  const cols = layout === "prior"
    ? [{ key: "cur", label, from: start, to: end }, { key: "prior", label: `${fmtDate(yearEarlier(start))} – ${fmtDate(yearEarlier(end))}`, from: yearEarlier(start), to: yearEarlier(end) }]
    : layout === "months" ? [...monthColumns(start, end), { key: "total", label: "Total", from: start, to: end }]
      : [{ key: "cur", label, from: start, to: end }, { key: "ytd", label: `${fmtDate(ytdFrom)} – ${fmtDate(end)}`, from: ytdFrom, to: end }];
  const r = incomeStatementColumns(db, cols);
  const pctOf = (v, base) => (Math.abs(base) > 0.005 ? (v / base) * 100 : 0);
  const pct = v => (Math.abs(v) < 0.005 ? "0.00" : v.toFixed(2));
  // What each row shows after its label, per layout.
  const valuesOf = vals => layout === "ytd"
    ? [money(vals[0]), pct(pctOf(vals[0], r.totRev[0])), money(vals[1]), pct(pctOf(vals[1], r.totRev[1]))]
    : layout === "prior"
      ? [money(vals[0]), money(vals[1]), money(round2(vals[0] - vals[1])), Math.abs(vals[1]) > 0.005 ? pct(((vals[0] - vals[1]) / Math.abs(vals[1])) * 100) : "—"]
      : vals.map(money);
  const rawOf = vals => layout === "ytd"
    ? [vals[0].toFixed(2), pct(pctOf(vals[0], r.totRev[0])), vals[1].toFixed(2), pct(pctOf(vals[1], r.totRev[1]))]
    : layout === "prior"
      ? [vals[0].toFixed(2), vals[1].toFixed(2), round2(vals[0] - vals[1]).toFixed(2), Math.abs(vals[1]) > 0.005 ? pct(((vals[0] - vals[1]) / Math.abs(vals[1])) * 100) : ""]
      : vals.map(v => v.toFixed(2));
  const heads = layout === "ytd" ? [cols[0].label, "%", cols[1].label, "%"]
    : layout === "prior" ? [cols[0].label, cols[1].label, "$ Change", "% Change"] : cols.map(c => c.label);
  const muted = i => (layout === "ytd" && (i === 1 || i === 3)) || (layout === "prior" && i >= 2) || (layout === "months" && false);
  const line = (name, vals, opts = {}) => <tr key={name + (opts.key || "")} style={opts.bold ? { fontWeight: 700 } : undefined}>
    <td style={{ paddingLeft: opts.indent ? 28 : undefined, ...(opts.top ? { borderTop: "2px solid var(--ink)" } : {}) }} className={opts.indent && !opts.bold ? "subtle" : ""}>
      <Drill on={drill && opts.acct ? () => drill(opts.acct, start, end) : null} title="Open this account in the General Ledger">{name}</Drill></td>
    {valuesOf(vals).map((v, i) => <td key={i} className={"num" + (muted(i) ? " subtle" : "")} style={{ ...(opts.top ? { borderTop: "2px solid var(--ink)" } : {}),
      ...(layout === "months" && i === cols.length - 1 ? { fontWeight: 700 } : {}) }}>{v}</td>)}
  </tr>;
  const section = (title, rows, total, totalLabel) => [
    <tr key={title}><td colSpan={heads.length + 1} style={{ fontWeight: 700, paddingTop: 16 }}>{title}</td></tr>,
    ...rows.map(x => line(x.account.name || x.account.number, x.values, { indent: true, key: x.account.number, acct: x.account.number })),
    line(totalLabel, total, { bold: true, indent: true }),
  ];
  const exportCSV = () => downloadCSV(layout === "months" ? "income-statement-by-month" : layout === "prior" ? "income-statement-vs-prior-year" : "income-statement", ["Line", ...heads], [
    ["Revenues"], ...r.revenues.map(x => [x.account.name, ...rawOf(x.values)]), ["Total Revenues", ...rawOf(r.totRev)],
    ["Cost of Sales"], ...r.cos.map(x => [x.account.name, ...rawOf(x.values)]), ["Total Cost of Sales", ...rawOf(r.totCos)],
    ["Gross Profit", ...rawOf(r.gross)],
    ["Expenses"], ...r.expenses.map(x => [x.account.name, ...rawOf(x.values)]), ["Total Expenses", ...rawOf(r.totExp)],
    ["Net Income", ...rawOf(r.net)]], label);
  const name = rpt?.label === "Profit & Loss" ? "Profit & Loss" : "Income Statement";
  return <ReportCard title={basisTitle(db, name) + (db.settings.company ? " — " + db.settings.company : "")}
    rangeLabel={layout === "prior" ? `${label} vs ${cols[1].label}` : label}
    right={<><div className="pill-tabs no-print">
        <button className={layout === "ytd" ? "on" : ""} onClick={() => setLayout("ytd")}>With year to date</button>
        <button className={layout === "prior" ? "on" : ""} onClick={() => setLayout("prior")}>vs prior year</button>
        <button className={layout === "months" ? "on" : ""} onClick={() => setLayout("months")}>By month</button>
      </div>
      <button className="btn sm no-print" onClick={exportCSV}>Export Excel</button></>}>
    {!chartLoaded(db) && <div className="card-body subtle" style={{ paddingBottom: 0 }}>Reading the built-in TMJ chart. Load it under System → Chart of Accounts to rename accounts or add your own.</div>}
    <table><thead><tr><th></th>{heads.map((h, i) => <th key={i} className="num">{h}</th>)}</tr></thead>
      <tbody>
        {section("Revenues", r.revenues, r.totRev, "Total Revenues")}
        {section("Cost of Sales", r.cos, r.totCos, "Total Cost of Sales")}
        {line("Gross Profit", r.gross, { bold: true, top: true })}
        {section("Expenses", r.expenses, r.totExp, "Total Expenses")}
        {line("Net Income", r.net, { bold: true, top: true })}
      </tbody></table>
    <div className="card-body subtle" style={{ paddingTop: 10 }}>
      {isCashBasis(db.settings)
        ? "Cash basis: revenue counts when a receipt is recorded and an expense when a bill is paid, posted to the accounts on the documents (or the customer's / vendor's default), plus expense entries and any journal entries booked by hand. "
        : "Accrual basis: invoices count when issued and bills when entered, posted to the accounts on the documents (or the customer's / vendor's default), plus any journal entries booked by hand. "}
      {layout === "ytd" ? "Percentages are of total revenues. " : layout === "prior" ? "% Change is against the prior year's figure. " : ""}
      An account with nothing in any column is left off. The basis is set under Settings → Accounts.
    </div>
  </ReportCard>;
}

/* ---------- Reconciliation Summary ---------- */
function ReconciliationSummary({ db, from, to }) {
  const recs = (db.bankReconciliations || []).filter(r => (!from || r.statementDate >= from) && (!to || r.statementDate <= to))
    .map(r => ({ r, s: reconcileState(db, r) }));
  const { sorted: rows, sort, onSort } = useTableSort(recs, {
    date: x => x.r.statementDate, account: x => x.r.account, status: x => x.r.status, statement: x => x.r.statementBalance,
    cleared: x => x.s.clearedTotal, diff: x => x.s.difference, outstanding: x => x.s.outstanding.length, book: x => x.s.bookBalance,
  }, { key: "date", dir: "desc" });
  const exportCSV = () => downloadCSV("reconciliations", ["Statement Date", "Account", "Status", "Statement Balance", "Cleared Balance", "Difference", "Outstanding Items", "Outstanding Deposits", "Outstanding Payments", "Book Balance"],
    rows.map(({ r, s }) => [r.statementDate, accountLabel(db, r.account), r.status, r.statementBalance.toFixed(2), s.clearedTotal.toFixed(2), s.difference.toFixed(2), s.outstanding.length, s.outstandingDeposits.toFixed(2), s.outstandingPayments.toFixed(2), s.bookBalance.toFixed(2)]));
  return <ReportCard title="Reconciliation Summary" rangeLabel={rangeLabel(from, to)} right={<button className="btn sm no-print" onClick={exportCSV}>Export Excel</button>}>
    {rows.length === 0
      ? <Empty icon={ICONS.check} title="No statements reconciled in this range" msg="Reconcile a statement under System → Bank Reconciliation and it appears here." />
      : <table><thead><tr>
        <SortTh label="Statement" col="date" sort={sort} onSort={onSort} />
        <SortTh label="Account" col="account" sort={sort} onSort={onSort} />
        <SortTh label="Status" col="status" sort={sort} onSort={onSort} />
        <SortTh label="Statement Balance" col="statement" sort={sort} onSort={onSort} num />
        <SortTh label="Cleared Balance" col="cleared" sort={sort} onSort={onSort} num />
        <SortTh label="Difference" col="diff" sort={sort} onSort={onSort} num />
        <SortTh label="Outstanding" col="outstanding" sort={sort} onSort={onSort} num />
        <SortTh label="Book Balance" col="book" sort={sort} onSort={onSort} num /></tr></thead>
        <tbody>{rows.map(({ r, s }) => <tr key={r.id}>
          <td className="subtle nowrap">{fmtDate(r.statementDate)}</td><td>{accountLabel(db, r.account)}</td>
          <td><span className={"badge " + (r.status === "done" ? "green" : "blue")}><span className="dot"></span>{r.status === "done" ? "Finished" : "Open"}</span></td>
          <td className="num">{money(r.statementBalance)}</td><td className="num">{money(s.clearedTotal)}</td>
          <td className="num" style={{ color: Math.abs(s.difference) > 0.005 ? "var(--neg)" : undefined, fontWeight: 600 }}>{money(s.difference)}</td>
          <td className="num">{s.outstanding.length}<span className="subtle"> · +{money(s.outstandingDeposits)} / −{money(s.outstandingPayments)}</span></td>
          <td className="num">{money(s.bookBalance)}</td>
        </tr>)}</tbody></table>}
    <div className="card-body subtle" style={{ paddingTop: 10 }}>Cleared balance is the sum of every item that has cleared the bank through that statement; Book balance is the ledger's balance on the statement date, so the two differ by exactly the outstanding items.</div>
  </ReportCard>;
}

/* ---------- 1099 Vendor Report ----------
   For the calendar year the range ends in: every vendor marked 1099-NEC or
   1099-MISC, its address and tax id, each payment made that year with its
   check or reference number, the total, and whether the year's limit was met
   ($600 through 2025, $2,000 from 2026 — ten99Limit in calc/gl.js). E-file CSV
   downloads the vendors over the limit for a 1099 e-file service
   (lib/ten99Csv.js), one file per form, after listing anything still missing. */
function Vendor1099Report({ db, to, partyId, partyLine, initialDetail = true }) {
  const year = (to || todayISO()).slice(0, 4);
  const r0 = vendor1099(db, year);
  const rows = partyId ? r0.rows.filter(x => x.vendor.id === partyId) : r0.rows;
  const [detail, setDetail] = useState(initialDetail);
  const limit = r0.limit;
  const efile = ten99Export({ ...r0, rows });
  const efileCount = efile.nec.length + efile.misc.length;
  const downloadEfile = () => {
    if (efile.problems.length && !confirm(`${efile.problems.length} vendor${efile.problems.length === 1 ? " needs" : "s need"} fixing before the e-file service will take ${efile.problems.length === 1 ? "it" : "them"} (listed under the report). Download anyway?`)) return;
    ["nec", "misc"].filter(f => efile[f].length).forEach(f => {
      const blob = new Blob([toCSV(TEN99_COLUMNS[f], efile[f])], { type: "text/csv" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob); a.download = `1099-${f.toUpperCase()}-${year}-efile.csv`;
      document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
  };
  const exportCSV = () => downloadCSV("1099-vendors-" + year,
    ["Vendor ID", "Vendor", "Address", "1099 Type", "Tax ID", "Date", "Trans No", "Amount", "Total", "Limit Met"],
    rows.flatMap(x => x.lines.length
      ? x.lines.map((l, i) => [x.vendor.code || "", x.vendor.name, (x.vendor.address || "").replace(/\n/g, ", "), ten99Label(x.vendor.ten99), x.vendor.taxId || "", l.date, l.ref, l.amount.toFixed(2), i === 0 ? x.total.toFixed(2) : "", i === 0 ? (x.limitMet ? "Yes" : "No") : ""])
      : [[x.vendor.code || "", x.vendor.name, (x.vendor.address || "").replace(/\n/g, ", "), ten99Label(x.vendor.ten99), x.vendor.taxId || "", "", "", "", "0.00", "No"]]));
  const setup = db.contacts.filter(c => c.type === "vendor" && (c.ten99 === "nec" || c.ten99 === "misc")).length;
  const emptyTitle = !setup ? "No vendors are marked for 1099s" : partyId ? "No 1099 vendor matches the filter" : "No 1099 vendor was paid in " + year;
  const emptyMsg = !setup ? "Set 1099 Type to NEC or MISC on each vendor under Vendors & Purchases → Vendors, and they appear here with every payment made to them."
    : partyId ? "Clear the vendor filter above, or the vendor was paid nothing in " + year + "." : "Only vendors paid something in the year are listed. Check the date range ends in the year you want.";
  return <>
    <div className="grid" style={{ gridTemplateColumns: "repeat(3,1fr)", marginBottom: 16 }}>
      <div className="stat"><div className="lbl">Year</div><div className="val mono">{year}</div><div className="meta">the year the date range ends in</div></div>
      <div className="stat"><div className="lbl">1099 Vendors Paid</div><div className="val mono">{rows.length}</div><div className="meta">{rows.filter(x => x.limitMet).length} at or over the {year} limit of {money(limit)} · {setup} marked for 1099s</div></div>
      <div className="stat"><div className="lbl">Paid</div><div className="val mono neg">{money(rows.reduce((t, x) => t + x.total, 0))}</div><div className="meta">cash paid to 1099 vendors in {year}</div></div>
    </div>
    <ReportCard title={"1099 Vendor Report — " + year} rangeLabel={["For the year " + year, partyLine].filter(Boolean).join(" · ")} right={<>
      <div className="pill-tabs no-print">
        <button className={detail ? "" : "on"} onClick={() => setDetail(false)}>Summary</button>
        <button className={detail ? "on" : ""} onClick={() => setDetail(true)}>Detail</button>
      </div>
      <button className="btn sm no-print" onClick={exportCSV}>Export Excel</button>
      <button className="btn sm no-print" disabled={!efileCount} onClick={downloadEfile}
        title={efileCount ? `The ${efileCount} vendor${efileCount === 1 ? "" : "s"} at or over ${money(limit)}, as CSV for a 1099 e-file service` : `No vendor reached ${money(limit)} in ${year}`}>E-file CSV</button></>}>
      {rows.length === 0
        ? <Empty icon={ICONS.contacts} title={emptyTitle} msg={emptyMsg} />
        : <table><thead><tr>
          <th>Vendor ID</th><th>Vendor</th><th>1099 Type</th><th>Tax ID</th><th>Box</th>
          {detail && <><th>Date</th><th>Trans No</th><th className="num">Amount</th></>}
          <th className="num">Total</th><th>Limit Met?</th></tr></thead>
          <tbody>{rows.map(x => {
            const v = x.vendor;
            const head = <>
              <td className="mono" style={{ fontWeight: 600, verticalAlign: "top" }}>{v.code || "—"}</td>
              <td style={{ verticalAlign: "top" }}><div style={{ fontWeight: 600 }}>{v.name}</div><div className="subtle" style={{ whiteSpace: "pre-line" }}>{v.address || ""}</div></td>
              <td className="subtle" style={{ verticalAlign: "top" }}>{ten99Label(v.ten99)}</td>
              <td className="mono subtle" style={{ verticalAlign: "top" }}>{v.taxId || <span style={{ color: "var(--neg)" }}>missing</span>}</td>
              <td className="subtle" style={{ verticalAlign: "top" }}>Nonemployee compensation</td>
            </>;
            if (!detail || !x.lines.length) return <tr key={v.id}>{head}
              {detail && <><td className="subtle">—</td><td></td><td className="num"></td></>}
              <td className="num" style={{ fontWeight: 700, verticalAlign: "top" }}>{money(x.total)}</td>
              <td style={{ verticalAlign: "top", fontWeight: 600, color: x.limitMet ? "var(--pos)" : "var(--muted)" }}>{x.limitMet ? "Yes" : "No"}</td></tr>;
            return x.lines.map((l, i) => <tr key={v.id + i} className={i ? "sub-row" : ""}>
              {i === 0 ? head : <td colSpan={5}></td>}
              <td className="subtle nowrap">{fmtDate(l.date)}</td><td className="mono">{l.ref || "—"}</td><td className="num">{money(l.amount)}</td>
              {i === 0 ? <><td className="num" style={{ fontWeight: 700, verticalAlign: "top" }}>{money(x.total)}</td>
                <td style={{ verticalAlign: "top", fontWeight: 600, color: x.limitMet ? "var(--pos)" : "var(--muted)" }}>{x.limitMet ? "Yes" : "No"}</td></> : <td colSpan={2}></td>}
            </tr>);
          })}</tbody></table>}
      <div className="card-body subtle" style={{ paddingTop: 10 }}>
        Cash paid in {year}: every bill payment to the vendor plus any expense entry whose payee is the vendor's name. Discounts taken are not payments. A 1099 vendor paid nothing in the year is left off. Limit met at {money(limit)} for payments made in {year}{Number(year) >= 2026 ? " (raised from $600 from 2026)" : ""}.
      </div>
      {efileCount > 0 && <div className="card-body no-print" style={{ paddingTop: 0 }}>
        {efile.problems.length > 0
          ? <div style={{ padding: "10px 12px", background: "var(--warn-wash)", borderRadius: 9 }}>
            <b>Fix before e-filing:</b>
            <ul style={{ margin: "6px 0 0", paddingLeft: 20 }}>{efile.problems.map(p => <li key={p.name}><b>{p.name}</b> — {p.issues.join("; ")}</li>)}</ul>
            <div className="subtle" style={{ marginTop: 6 }}>Edit the vendor under Vendors & Purchases → Vendors (Tax ID from their W-9; address with the city, state and ZIP on the last line).</div></div>
          : <div className="subtle">E-file CSV is ready: {efile.nec.length ? `${efile.nec.length} 1099-NEC` : ""}{efile.nec.length && efile.misc.length ? " and " : ""}{efile.misc.length ? `${efile.misc.length} 1099-MISC` : ""}, each with a Tax ID and a full address.</div>}
        <div className="subtle" style={{ marginTop: 6, fontSize: 12 }}>E-file CSV has one row per vendor at or over the limit: recipient details, email and the box amount. Upload it to the e-file service (TaxBandits, Avalara 1099, Tax1099 …) with its "upload your own file" option and match the columns once; TMJ is set up there as the payer.</div>
      </div>}
    </ReportCard>
  </>;
}

/* ---------- Audit Trail (migration 047) ----------
   Read straight from audit_trail, which database triggers write for every
   insert, update and delete on the books — whoever or whatever made it (the app,
   an edge function, a data fix on the server, shown as "database"). Fetched for
   the date range only, a page at a time, since it only grows. */
const AUDIT_SOURCE = { invoices: "invoice", bills: "bill", expenses: "expense", journal_entries: "journal", payments: "receipt" };
function AuditTrailReport({ db, from, to, rangeLabel: label, openSource, lockedOnlyStart = false }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState("");
  const [q, setQ] = useState("");
  const [lockedOnly, setLockedOnly] = useState(lockedOnlyStart);
  const [table, setTable] = useState("");
  useEffect(() => {
    let live = true;
    setRows(null); setErr("");
    (async () => {
      const out = [];
      const start = from ? new Date(from + "T00:00:00").toISOString() : null;
      const end = to ? new Date(to + "T23:59:59.999").toISOString() : null;
      for (let page = 0; page < 50; page++) {
        let qy = supabase.from("audit_trail").select("*").order("at", { ascending: false }).range(page * 1000, page * 1000 + 999);
        if (start) qy = qy.gte("at", start);
        if (end) qy = qy.lte("at", end);
        const { data, error } = await qy;
        if (error) { if (live) setErr(error.message); return; }
        out.push(...data);
        if (data.length < 1000) break;
      }
      if (live) setRows(out.map(r => ({ ...r, label: recordLabel(r, db), changes: changesOf(r) })));
    })();
    return () => { live = false; };
  }, [from, to]);   // eslint-disable-line react-hooks/exhaustive-deps
  const when = iso => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit", second: "2-digit" }); };
  const needle = q.trim().toLowerCase();
  const shown = (rows || []).filter(r => (!lockedOnly || r.in_locked_period) && (!table || r.table_name === table)
    && (!needle || [r.user_email, r.label, AUDIT_TABLES[r.table_name], ...r.changes.flatMap(c => [c.field, c.from, c.to])].some(x => String(x || "").toLowerCase().includes(needle))));
  const { sorted, sort, onSort } = useTableSort(shown, {
    when: r => r.at, who: r => r.user_email, action: r => r.action, record: r => (AUDIT_TABLES[r.table_name] || r.table_name) + " " + r.label,
    date: r => r.doc_date || "", changes: r => r.changes.length, locked: r => (r.in_locked_period ? 1 : 0),
  }, { key: "when", dir: "desc" });
  const ACTION = { insert: ["green", "Added"], update: ["blue", "Changed"], delete: ["red", "Deleted"] };
  const changeText = r => r.changes.map(c => r.action === "update" ? `${c.field}: ${c.from} → ${c.to}` : `${c.field}: ${c.to || c.from}`).join("\n");
  const exportCSV = () => downloadCSV("audit-trail",
    ["When", "Who", "Action", "Record type", "Record", "Document date", "Locked period", "Changes"],
    sorted.map(r => [when(r.at), r.user_email, (ACTION[r.action] || [, r.action])[1], AUDIT_TABLES[r.table_name] || r.table_name, r.label, r.doc_date || "", r.in_locked_period ? "Yes" : "", changeText(r)]), label);
  const lockedCount = (rows || []).filter(r => r.in_locked_period).length;
  return <>
    <div className="grid" style={{ gridTemplateColumns: "repeat(3,1fr)", marginBottom: 16 }}>
      <div className="stat"><div className="lbl">Changes</div><div className="val mono">{rows ? rows.length : "…"}</div><div className="meta">recorded in this range</div></div>
      <div className="stat"><div className="lbl">By</div><div className="val mono">{rows ? new Set(rows.map(r => r.user_email)).size : "…"}</div><div className="meta">different people or processes</div></div>
      <div className="stat"><div className="lbl">In locked months</div><div className={"val mono" + (lockedCount ? " neg" : "")}>{rows ? lockedCount : "…"}</div><div className="meta">changes to anything dated on or before the lock</div></div>
    </div>
    <ReportCard title={lockedOnlyStart ? "Changes After Close" : "Audit Trail"} rangeLabel={label} right={<>
      <select className="select no-print" style={{ maxWidth: 190 }} value={table} onChange={e => setTable(e.target.value)} aria-label="Record type">
        <option value="">All records</option>{Object.entries(AUDIT_TABLES).sort((a, b) => a[1].localeCompare(b[1])).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      <input className="input no-print" style={{ maxWidth: 200 }} value={q} onChange={e => setQ(e.target.value)} placeholder="Search who, record, field…" />
      <label className="subtle no-print" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
        <input type="checkbox" checked={lockedOnly} onChange={e => setLockedOnly(e.target.checked)} />Locked months only</label>
      <button className="btn sm no-print" disabled={!rows} onClick={exportCSV}>Export Excel</button></>}>
      {err ? <Empty icon={ICONS.reports} title="Couldn't load the audit trail" msg={err} />
        : !rows ? <div className="card-body subtle">Loading…</div>
          : sorted.length === 0
            ? <Empty icon={ICONS.reports} title="No changes in this range" msg={rows.length ? "Nothing matches that filter." : "Every change to the books is recorded from Jan 1, 2027 on — pick a range that includes it."} />
            : <table><thead><tr>
              <SortTh label="When" col="when" sort={sort} onSort={onSort} />
              <SortTh label="Who" col="who" sort={sort} onSort={onSort} />
              <SortTh label="Action" col="action" sort={sort} onSort={onSort} />
              <SortTh label="Record" col="record" sort={sort} onSort={onSort} />
              <SortTh label="Dated" col="date" sort={sort} onSort={onSort} />
              <SortTh label="What changed" col="changes" sort={sort} onSort={onSort} />
            </tr></thead>
              <tbody>{sorted.map(r => <tr key={r.id}>
                <td className="subtle nowrap">{when(r.at)}</td>
                <td style={{ wordBreak: "break-word" }}>{r.user_email || "—"}</td>
                <td><span className={"badge " + (ACTION[r.action] || ["gray"])[0]}><span className="dot"></span>{(ACTION[r.action] || [, r.action])[1]}</span></td>
                <td><div style={{ fontWeight: 600 }}>{AUDIT_TABLES[r.table_name] || r.table_name}</div><div className="mono subtle" style={{ fontSize: 12 }}>
                  <Drill on={openSource && r.action !== "delete" && AUDIT_SOURCE[r.table_name] ? () => openSource({ type: AUDIT_SOURCE[r.table_name], id: r.row_id }) : null}>{r.label}</Drill></div></td>
                <td className="nowrap">{r.doc_date ? fmtDate(r.doc_date) : "—"}
                  {r.in_locked_period && <div><span className="badge red" title="Dated on or before the lock date when it changed"><span className="dot"></span>Locked month</span></div>}</td>
                <td className="mono" style={{ fontSize: 12, whiteSpace: "pre-line", wordBreak: "break-word" }}>{changeText(r) || "—"}</td>
              </tr>)}</tbody></table>}
      <div className="card-body subtle" style={{ paddingTop: 10 }}>
        Written by the database for every addition, change and deletion — from any device, user, or a fix run on the server ("database") — and can't be edited or removed from the app. Recorded since Jan 1, 2027.
      </div>
    </ReportCard>
  </>;
}

/* ---------- Correspondence: every email sent from Ledger ----------
   From email_log (migration 040), which the send-document function writes for
   every attempt — so it holds what actually went out, not what was meant to.
   Search finds a recipient, subject, attachment or sender; Detail adds each
   message's text. */
const DOC_TYPES = { invoice: "Invoice / statement", remittance: "Remittance", proposal: "Proposal", ratesheet: "Rate sheet", banking: "Banking info", "": "Other" };
function CorrespondenceReport({ db, from, to, rangeLabel: label }) {
  const [q, setQ] = useState("");
  const [detail, setDetail] = useState(false);
  const day = iso => String(iso || "").slice(0, 10);
  const when = iso => { const d = new Date(iso); return isNaN(d) ? "" : d.toLocaleString("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }); };
  const needle = q.trim().toLowerCase();
  const rows = (db.emailLog || []).filter(e => (!from || day(e.sentAt) >= from) && (!to || day(e.sentAt) <= to))
    .filter(e => !needle || [e.subject, e.byName, e.byEmail, e.from, ...e.to, ...e.cc, ...e.attachments].some(x => String(x).toLowerCase().includes(needle)));
  const { sorted, sort, onSort } = useTableSort(rows, {
    when: e => e.sentAt, by: e => e.byName || e.byEmail, to: e => e.to.join(", "), type: e => DOC_TYPES[e.docType] || e.docType,
    subject: e => e.subject, files: e => e.attachments.length, status: e => e.status,
  }, { key: "when", dir: "desc" });
  const sent = rows.filter(e => e.status === "sent").length;
  const exportCSV = () => downloadCSV("correspondence",
    ["Sent", "By", "From", "To", "CC", "Type", "Subject", "Attachments", "Status", "Error"],
    sorted.map(e => [when(e.sentAt), e.byName || e.byEmail, e.from, e.to.join("; "), e.cc.join("; "), DOC_TYPES[e.docType] || e.docType, e.subject, e.attachments.join("; "), e.status, e.error]), label);
  return <>
    <div className="grid" style={{ gridTemplateColumns: "repeat(3,1fr)", marginBottom: 16 }}>
      <div className="stat"><div className="lbl">Emails sent</div><div className="val mono">{sent}</div><div className="meta">in this range</div></div>
      <div className="stat"><div className="lbl">Recipients</div><div className="val mono">{new Set(rows.flatMap(e => [...e.to, ...e.cc]).map(a => a.toLowerCase())).size}</div><div className="meta">different addresses</div></div>
      <div className="stat"><div className="lbl">Failed</div><div className={"val mono" + (rows.length - sent ? " neg" : "")}>{rows.length - sent}</div><div className="meta">refused by the mail service</div></div>
    </div>
    <ReportCard title="Correspondence" rangeLabel={label} right={<>
      <input className="input no-print" style={{ maxWidth: 220 }} value={q} onChange={e => setQ(e.target.value)} placeholder="Search recipient, subject, file…" />
      <div className="pill-tabs no-print">
        <button className={detail ? "" : "on"} onClick={() => setDetail(false)}>Summary</button>
        <button className={detail ? "on" : ""} onClick={() => setDetail(true)}>Detail</button>
      </div>
      <button className="btn sm no-print" onClick={exportCSV}>Export Excel</button></>}>
      {rows.length === 0
        ? <Empty icon={ICONS.mail} title="No emails in this range" msg={(db.emailLog || []).length ? "Nothing sent from Ledger matches these dates or that search." : "Emails sent from Ledger are recorded from now on — invoices, statements, proposals, remittances, the rate sheet and the banking sheet."} />
        : <table><thead><tr>
          <SortTh label="Sent" col="when" sort={sort} onSort={onSort} />
          <SortTh label="By" col="by" sort={sort} onSort={onSort} />
          <SortTh label="To" col="to" sort={sort} onSort={onSort} />
          <SortTh label="Type" col="type" sort={sort} onSort={onSort} />
          <SortTh label="Subject" col="subject" sort={sort} onSort={onSort} />
          <SortTh label="Attachments" col="files" sort={sort} onSort={onSort} />
          <SortTh label="Status" col="status" sort={sort} onSort={onSort} />
        </tr></thead>
          <tbody>{sorted.map(e => <Fragment key={e.id}>
            <tr>
              <td className="subtle nowrap">{when(e.sentAt)}</td>
              <td>{e.byName || e.byEmail}<div className="subtle" style={{ fontSize: 12 }}>from {e.from.replace(/^.*<([^>]+)>.*$/, "$1")}</div></td>
              <td style={{ wordBreak: "break-word" }}>{e.to.join(", ")}{e.cc.length > 0 && <div className="subtle" style={{ fontSize: 12 }}>cc {e.cc.join(", ")}</div>}</td>
              <td className="subtle">{DOC_TYPES[e.docType] || e.docType}</td>
              <td>{e.subject}</td>
              <td className="subtle" style={{ fontSize: 12.5, whiteSpace: "pre-line" }}>{e.attachments.length ? e.attachments.join("\n") : "—"}</td>
              <td>{e.status === "sent" ? <span className="badge green"><span className="dot"></span>Sent</span>
                : <span className="badge red" title={e.error}><span className="dot"></span>Failed</span>}</td>
            </tr>
            {detail && <tr><td></td><td colSpan={6} style={{ whiteSpace: "pre-line", fontSize: 12.5, color: "var(--ink-soft)", background: "var(--canvas)" }}>
              {e.body || "(no message text)"}{e.status !== "sent" && e.error ? "\n\nNot sent: " + e.error : ""}</td></tr>}
          </Fragment>)}</tbody></table>}
    </ReportCard>
  </>;
}
