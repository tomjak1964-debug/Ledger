import { useState, useCallback, useEffect, useRef, lazy, Suspense } from "react";
import IOSPrintHost from "./components/IOSPrintHost.jsx";
import { useUpdateNudge } from "./lib/version.js";
import RevisionFoot from "./components/RevisionFoot.jsx";
import ChangePassword from "./components/ChangePassword.jsx";
import { supabase } from "./lib/supabaseClient.js";
import { useLedger } from "./lib/store.js";
import { cls } from "./lib/helpers.js";
import { invoiceStatus, paid, billBalance } from "./calc/ledger.js";
import { isCreditMemo } from "./lib/credits.js";
import { NAV_AREA, currentMember, canRead, canWrite, isAdminRole } from "./lib/permissions.js";
import { Ico, ICONS, Modal, BrandMark } from "./components/ui.jsx";
import DocumentView from "./components/DocumentView.jsx";
import GlobalSearch from "./components/GlobalSearch.jsx";
import Dashboard from "./views/Dashboard.jsx";
// Every page but the dashboard loads when it's first opened, so the app starts on a small script (and stays under
// the offline cache's size limit). The service worker precaches every chunk, so pages still open offline. A chunk
// that can't be fetched — a new version deployed since this tab loaded — reloads the app once instead of failing.
const lazyPage = load => lazy(() => load().then(m => { try { sessionStorage.removeItem("chunk-reload"); } catch { /* storage blocked */ } return m; }).catch(err => {
  try { if (!sessionStorage.getItem("chunk-reload")) { sessionStorage.setItem("chunk-reload", "1"); window.location.reload(); return new Promise(() => {}); } } catch { /* storage blocked */ }
  throw err;
}));
const ReportsView = lazyPage(() => import("./views/Reports.jsx"));
const ProposalsView = lazyPage(() => import("./views/Proposals.jsx"));
const MachineRatesView = lazyPage(() => import("./views/MachineRates.jsx"));
const SystemRatesView = lazyPage(() => import("./views/SystemRates.jsx"));
const QuotesView = lazyPage(() => import("./views/Quotes.jsx"));
const SalesOrdersView = lazyPage(() => import("./views/SalesOrders.jsx"));
const JobsView = lazyPage(() => import("./views/Jobs.jsx"));
const WeissValidationView = lazyPage(() => import("./views/WeissValidation.jsx"));   // TEMPORARY (migration 046)
const TasksView = lazyPage(() => import("./views/Tasks.jsx"));
const TimeTrackingView = lazyPage(() => import("./views/TimeTracking.jsx"));
const FieldView = lazyPage(() => import("./views/Field.jsx"));
const InvoicesView = lazyPage(() => import("./views/Invoices.jsx"));
const ReceivablesView = lazyPage(() => import("./views/Receivables.jsx"));
const PurchaseOrdersView = lazyPage(() => import("./views/PurchaseOrders.jsx"));
const PayablesView = lazyPage(() => import("./views/Payables.jsx"));
const PaymentsView = lazyPage(() => import("./views/Payments.jsx"));
const ExpensesView = lazyPage(() => import("./views/Expenses.jsx"));
const ContactsView = lazyPage(() => import("./views/Contacts.jsx"));
const CatalogView = lazyPage(() => import("./views/Catalog.jsx"));
const SettingsView = lazyPage(() => import("./views/Settings.jsx"));
const AccountsView = lazyPage(() => import("./views/Accounts.jsx"));
const JournalEntriesView = lazyPage(() => import("./views/JournalEntries.jsx"));
const FixedAssetsView = lazyPage(() => import("./views/FixedAssets.jsx"));
const BudgetsView = lazyPage(() => import("./views/Budgets.jsx"));
const BankReconciliationView = lazyPage(() => import("./views/BankReconciliation.jsx"));
const CreditCardsView = lazyPage(() => import("./views/CreditCards.jsx"));
const LineOfCreditView = lazyPage(() => import("./views/LineOfCredit.jsx"));
const MonthEndCloseView = lazyPage(() => import("./views/MonthEndClose.jsx"));
import RateSheetDoc from "./components/RateSheetDoc.jsx";
import BankingSheetDoc from "./components/BankingSheetDoc.jsx";

const NAV = [
  {
    group: "Overview", items: [
      { k: "dashboard", label: "Dashboard", icon: ICONS.dash },
      { k: "reports", label: "Reports", icon: ICONS.reports },
    ]
  },
  {
    group: "Customers & Sales", items: [
      { k: "customers", label: "Customers", icon: ICONS.contacts },
      { k: "proposals", label: "Proposals", icon: ICONS.so },
      { k: "rateSheet", label: "Rate Sheet", icon: ICONS.print },
      { k: "bankingSheet", label: "Banking Info", icon: ICONS.money },
      { k: "quotes", label: "Quotes", icon: ICONS.quote },
      { k: "salesOrders", label: "Sales Orders", icon: ICONS.so },
      { k: "invoices", label: "Invoices", icon: ICONS.inv },
      { k: "receivables", label: "Receivables", icon: ICONS.ar },
    ]
  },
  {
    group: "Vendors & Purchases", items: [
      { k: "vendors", label: "Vendors", icon: ICONS.contacts },
      { k: "purchaseOrders", label: "Purchase Orders", icon: ICONS.so },
      { k: "payables", label: "Payables", icon: ICONS.ap },
      { k: "payments", label: "Payments", icon: ICONS.money },
      { k: "expenses", label: "Expenses", icon: ICONS.exp },
    ]
  },
  {
    group: "Work", items: [
      { k: "jobs", label: "Jobs", icon: ICONS.job },
      { k: "weiss", label: "Weiss Validation", icon: ICONS.check },   // TEMPORARY — Settings → Defaults hides it
      { k: "tasks", label: "Tasks", icon: ICONS.task },
      { k: "field", label: "Field", icon: ICONS.job },
      { k: "timeTracking", label: "Time Tracking", icon: ICONS.clock },
      { k: "catalog", label: "Item Catalog", icon: ICONS.catalog },
      { k: "machineRates", label: "Fixture Rates", icon: ICONS.settings },
      { k: "systemRates", label: "System Rates", icon: ICONS.settings },
    ]
  },
  {
    group: "System", items: [
      { k: "accounts", label: "Chart of Accounts", icon: ICONS.catalog },
      { k: "journal", label: "Journal Entries", icon: ICONS.reports },
      { k: "fixedAssets", label: "Fixed Assets", icon: ICONS.catalog },
      { k: "budgets", label: "Budgets", icon: ICONS.reports },
      { k: "recon", label: "Bank Reconciliation", icon: ICONS.check },
      { k: "cards", label: "Credit Cards", icon: ICONS.money },
      { k: "loans", label: "Line of Credit", icon: ICONS.money },
      { k: "close", label: "Month-End Close", icon: ICONS.lock },
      { k: "settings", label: "Settings", icon: ICONS.settings },
    ]
  },
];
const TITLES = {
  dashboard: ["Dashboard", "Your quote-to-cash pipeline at a glance"], quotes: ["Quotes", "Build, send, and track quotes"],
  salesOrders: ["Sales Orders", "Confirmed orders awaiting invoicing"], invoices: ["Invoices", "Issued invoices and payments"],
  jobs: ["Jobs", "Track progress and mark items ready to invoice"],
  weiss: ["Weiss Validation", "PowerFlex 755 drives on the Weiss turntables / trunnions at GM"], tasks: ["Tasks", "Work waiting on you"],
  timeTracking: ["Time Tracking", "Log hours against a job"],
  field: ["Field", "Nearby jobs · log time, expenses, and progress"],
  receivables: ["Receivables", "What customers owe you, by age"], payables: ["Payables", "Vendor bills you owe"],
  payments: ["Payments", "Every payment made — edit, correct, or void"],
  purchaseOrders: ["Purchase Orders", "Orders you issue to vendors for parts"],
  expenses: ["Expenses", "Business spend by category"],
  customers: ["Customers", "The companies you quote and invoice"], vendors: ["Vendors", "The vendors and subs you buy from"],
  catalog: ["Item Catalog", "Reusable quote line items"], settings: ["Settings", "Company info and defaults"],
  accounts: ["Chart of Accounts", "The general ledger accounts every document posts to"],
  budgets: ["Budgets", "What you plan to earn and spend, by account and month"],
  fixedAssets: ["Fixed Assets", "What the business owns that lasts — cost, depreciation and book value"],
  journal: ["Journal Entries", "What you book to the ledger by hand — payroll, adjustments, depreciation"],
  recon: ["Bank Reconciliation", "Tick what cleared the bank until the statement and the books agree"],
  cards: ["Credit Cards", "Import each card's statement, split business from personal, and post it"],
  close: ["Month-End Close", "What each month needs before it's locked"],
  loans: ["Line of Credit", "Import each statement — draws, payments, interest and fees go on the books"],
  reports: ["Reports", "P&L, sales tax, customers, and statements"],
  proposals: ["Proposals", "Fixture and system proposals — priced, tracked, and documented"],
  bankingSheet: ["Banking Info", "How customers pay you — ACH, wire and check — on your letterhead: email, print or save"],
  rateSheet: ["Rate Sheet", "The standard hourly rates, overtime and travel terms — email, print or save"],
  machineRates: ["Fixture Rates", "The costing table behind fixture proposal pricing"],
  systemRates: ["System Rates", "The hours each item adds to each task on a system proposal"],
};

export default function App({ session }) {
  const [view, setView] = useState("dashboard");
  const [doc, setDoc] = useState(null); // {kind,doc}
  const [toastMsg, setToastMsg] = useState(null);
  const [navOpen, setNavOpen] = useState(false);
  // On a wide screen the menu folds away once a page is picked, so the page
  // has the full width; the tab at the left edge brings it back, and so does
  // Back (one level up, menu out). history is the pages visited, for Back.
  const [menuOut, setMenuOut] = useState(true);
  const [history, setHistory] = useState([]);
  const [pwOpen, setPwOpen] = useState(false);
  // A document's Edit button asks a list page to open its editor on one record;
  // its Copy button asks for the editor on a new draft copied from it ({ copy: true }).
  const [editRequest, setEditRequest] = useState(null);
  // A report to open on arrival at Reports: go("reports", { report: "bs", from, to }).
  const [reportRequest, setReportRequest] = useState(null);   // anyone can change their own password, Settings or not
  useEffect(() => {
    if (!navOpen) return;
    const onKey = e => { if (e.key === "Escape") setNavOpen(false); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [navOpen]);
  // toast("msg") or toast("msg", { actionLabel, onAction }) for an Undo button;
  // { ms } holds a message up longer than the default; { error: true } shows it
  // red with ✕ (a message starting "⚠" or "Couldn't" counts as an error too).
  // Each toast clears the last one's timer, so an older toast never hides a
  // newer one early (standards S4.7).
  const toastTimer = useRef(null);
  const toast = useCallback((m, opts) => {
    const t = { text: m, ...(opts || {}) };
    if (t.error === undefined) t.error = /^(⚠|Couldn't)/.test(String(m));
    if (t.error) t.text = String(m).replace(/^⚠\uFE0F?\s*/, "");
    clearTimeout(toastTimer.current);
    setToastMsg(t);
    toastTimer.current = setTimeout(() => setToastMsg(null), t.ms || (t.onAction ? 8000 : t.error ? 8000 : 2600));
  }, []);
  useUpdateNudge(toast);
  const { db, loading, loadError, actions } = useLedger(session, toast);
  // opts.autoPrint goes straight to the print dialog and closes after it;
  // opts.onPrinted runs when the document is printed.
  const openDoc = (kind, d, opts) => setDoc({ kind, doc: d, ...(opts || {}) });
  // A record picked in the top-bar search: a document with a viewer opens in it;
  // anything else opens where its own row would open it, on its page.
  const RECORD_VIEW = { bill: "payables", salesOrder: "salesOrders", proposal: "proposals" };
  const openRecord = (kind, rec) => {
    if (["invoice", "po"].includes(kind)) return openDoc(kind, rec);
    // A quote opens in its own view on the Quotes page, laid out as a proposal.
    if (kind === "quote") { setEditRequest({ kind, id: rec.id, view: true }); return go("quotes"); }
    setEditRequest({ kind, id: rec.id });
    go(kind === "contact" ? (rec.type === "vendor" ? "vendors" : "customers") : RECORD_VIEW[kind]);
  };
  // A report line's document (a ledger posting's source — calc/gl.js): the invoice, bill, expense or journal entry
  // behind it, opened where its own page opens it. A receipt or payment opens the document it was applied to.
  const openSource = (src) => {
    if (!src?.id) return;
    const withPay = list => (list || []).find(d => (d.payments || []).some(p => p.id === src.id));
    if (src.type === "invoice" || src.type === "credit") { const inv = db.invoices.find(x => x.id === src.id); if (inv) openDoc("invoice", inv); return; }
    if (src.type === "receipt") { const inv = withPay(db.invoices); if (inv) openDoc("invoice", inv); return; }
    if (src.type === "bill") { const b = db.bills.find(x => x.id === src.id); if (b) openRecord("bill", b); return; }
    if (src.type === "payment") { const b = withPay(db.bills); if (b) openRecord("bill", b); return; }
    if (src.type === "expense") { setEditRequest({ kind: "expense", id: src.id }); go("expenses"); return; }
    if (src.type === "journal") { setEditRequest({ kind: "journal", id: src.id }); go("journal"); return; }
  };
  // "contacts" was the combined page before Customers and Vendors split; a stale link lands on Customers.
  // The page area scrolls on its own (the sidebar stays put), so a new page
  // starts at its top by scrolling .main, not the window.
  const go = (v, { fromMenu = false, report = null, from = "", to = "" } = {}) => {
    const next = v === "contacts" ? "customers" : v;
    setReportRequest(report ? { report, from, to } : null);
    if (next !== view) setHistory(h => [...h.slice(-19), view]);
    setView(next); setNavOpen(false);
    if (fromMenu) setMenuOut(false);
    document.querySelector(".main")?.scrollTo(0, 0); window.scrollTo(0, 0);
  };
  // Back: the page before this one, with the menu out again.
  const back = () => {
    setMenuOut(true);
    // The rate sheet is a full-screen document, so closing it always leaves it.
    if (!history.length) { if (view === "rateSheet" || view === "bankingSheet") setView("dashboard"); return; }
    setView(history[history.length - 1]);
    setHistory(history.slice(0, -1));
    document.querySelector(".main")?.scrollTo(0, 0);
  };

  if (loading) return <div className="boot">Loading your books…</div>;
  if (loadError || !db) return <div className="boot"><div>
    <p>Couldn't load your data: {loadError || "unknown error"}</p>
    <button className="btn primary" onClick={() => actions.reload()}>Try Again</button>
  </div></div>;

  const counts = {
    quotes: db.quotes.filter(q => q.status === "draft" || q.status === "sent").length,
    salesOrders: db.salesOrders.filter(s => s.status === "open").length,
    invoices: db.invoices.filter(i => ["unpaid", "partial", "overdue"].includes(invoiceStatus(i))).length,
    payables: db.bills.filter(b => (billBalance(b)) > 0.005).length,
    tasks: (db.tasks || []).filter(t => t.status === "open").length,
  };

  // Role-based access: which nav areas this user may see, and whether the
  // active view is writable. Admins/owners see and write everything.
  const member = currentMember(db, session);
  const admin = isAdminRole(member?.role);
  const canSee = (k) => {
    if (k === "weiss" && db.settings.weissValidation === false) return false;   // TEMPORARY page, switched off in Settings
    const a = NAV_AREA[k]; return a === null || canRead(member, a) || (k === "settings" && admin);
  };
  const activeView = canSee(view) ? view : "dashboard";
  const readOnly = !canWrite(member, NAV_AREA[activeView]);

  const [t, sub] = TITLES[activeView];
  const props = { db, actions, toast, openDoc, openSource, go, session, readOnly, isAdmin: admin, member, editRequest, clearEditRequest: () => setEditRequest(null) };

  return <div className={cls("app", !menuOut && "menu-in")}>
    {/* On a phone the open menu covers part of the page; a tap on the page
        behind it (or Escape) closes it without picking anything. */}
    {navOpen && <div className="nav-scrim" onClick={() => setNavOpen(false)} />}
    <div className={cls("sidebar", navOpen && "open")}>
      <div className="brand">
        <BrandMark />
        <div><div className="brand-name">Ledger</div><div className="brand-sub">Quote → Cash</div></div>
      </div>
      <nav className="nav">
        {NAV.map(g => {
          const items = g.items.filter(it => canSee(it.k));
          if (!items.length) return null;
          return <div key={g.group}>
            <div className="nav-group">{g.group}</div>
            {items.map(it => <button key={it.k} className={cls("nav-item", activeView === it.k && "active")} onClick={() => go(it.k, { fromMenu: true })}>
              <Ico d={it.icon} size={17} />{it.label}
              {counts[it.k] > 0 && <span className="count">{counts[it.k]}</span>}
            </button>)}
          </div>;
        })}
      </nav>
      <div className="sidebar-foot">
        <RevisionFoot />
        <div>{db.settings.company || "Your Company"}</div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 5 }}>
          <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{session.user.email}</span>
          <button className="link-btn" style={{ color: "#7FB0FF", flex: "none" }} onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
        <button className="link-btn" style={{ color: "#66788F", marginTop: 5 }} onClick={() => { setPwOpen(true); setNavOpen(false); }}>Change password</button>
      </div>
    </div>

    {!menuOut && <button className="menu-tab" title="Show the menu" onClick={() => setMenuOut(true)}><Ico d={ICONS.menu} size={18} /></button>}
    <div className="main">
      <div className="topbar">
        <button className="btn ghost icon menu-btn" onClick={() => setNavOpen(o => !o)}><Ico d={ICONS.menu} size={20} /></button>
        <div><h1>{t}</h1><div className="sub">{sub}</div></div>
        <div className="topbar-actions">
          <GlobalSearch db={db} member={member} go={go} openRecord={openRecord} />
          <button className="btn ghost icon" title="Refresh from server" onClick={() => actions.reload()}><Ico d={ICONS.refresh} size={17} /></button>
          {history.length > 0 && <button className="btn ghost" title="Back to the page before" onClick={back}><Ico d={ICONS.back} size={16} />Back</button>}
        </div>
      </div>
      <div className="content">
        <Suspense fallback={<div className="subtle" style={{ padding: 24 }}>Loading…</div>}>
        {activeView === "dashboard" && <Dashboard {...props} />}
        {activeView === "reports" && <ReportsView {...props} reportRequest={reportRequest} />}
        {activeView === "proposals" && <ProposalsView {...props} />}
        {activeView === "rateSheet" && <RateSheetDoc settings={db.settings} timeCategories={db.timeCategories} toast={toast} onClose={back} />}
        {activeView === "bankingSheet" && <BankingSheetDoc settings={db.settings} bankInfo={db.bankInfo} toast={toast} onClose={back} />}
        {activeView === "machineRates" && <MachineRatesView {...props} />}
        {activeView === "systemRates" && <SystemRatesView {...props} />}
        {activeView === "quotes" && <QuotesView {...props} />}
        {activeView === "salesOrders" && <SalesOrdersView {...props} />}
        {activeView === "jobs" && <JobsView {...props} />}
        {activeView === "weiss" && <WeissValidationView {...props} />}
        {activeView === "tasks" && <TasksView {...props} />}
        {activeView === "timeTracking" && <TimeTrackingView {...props} />}
        {activeView === "field" && <FieldView {...props} />}
        {activeView === "invoices" && <InvoicesView {...props} />}
        {activeView === "receivables" && <ReceivablesView {...props} />}
        {activeView === "purchaseOrders" && <PurchaseOrdersView {...props} />}
        {activeView === "payables" && <PayablesView {...props} />}
        {activeView === "payments" && <PaymentsView {...props} />}
        {activeView === "expenses" && <ExpensesView {...props} />}
        {activeView === "customers" && <ContactsView {...props} type="customer" />}
        {activeView === "vendors" && <ContactsView {...props} type="vendor" />}
        {activeView === "catalog" && <CatalogView {...props} />}
        {activeView === "accounts" && <AccountsView {...props} />}
        {activeView === "journal" && <JournalEntriesView {...props} />}
        {activeView === "fixedAssets" && <FixedAssetsView {...props} />}
        {activeView === "budgets" && <BudgetsView {...props} />}
        {activeView === "recon" && <BankReconciliationView {...props} />}
        {activeView === "cards" && <CreditCardsView {...props} />}
        {activeView === "loans" && <LineOfCreditView {...props} />}
        {activeView === "close" && <MonthEndCloseView {...props} />}
        {activeView === "settings" && <SettingsView {...props} />}
        </Suspense>
      </div>
    </div>

    {pwOpen && <Modal title="Change Password" onClose={() => setPwOpen(false)}>
      <p className="subtle" style={{ marginTop: 0 }}>Signed in as {session.user.email}. The new password works on every device from now on.</p>
      <ChangePassword toast={toast} onDone={() => setPwOpen(false)} />
    </Modal>}
    {doc && <DocumentView kind={doc.kind} doc={doc.doc}
      contact={db.contacts.find(c => c.id === (doc.doc.customerId || doc.doc.vendorId))} settings={db.settings}
      onPrinted={doc.onPrinted}
      onEmailed={doc.kind === "invoice" ? () => actions.markInvoicePrinted(doc.doc.id, true) : undefined}
      autoPrint={doc.autoPrint} onClose={() => setDoc(null)} db={db} toast={toast}
      onEdit={doc.kind === "invoice" && canWrite(member, "invoices") ? () => { setEditRequest({ kind: "invoice", id: doc.doc.id }); setDoc(null); go("invoices"); }
        : doc.kind === "quote" && canWrite(member, "quotes") ? () => { setEditRequest({ kind: "quote", id: doc.doc.id }); setDoc(null); go("quotes"); }
        : doc.kind === "po" && canWrite(member, "payables") ? () => { setEditRequest({ kind: "po", id: doc.doc.id }); setDoc(null); go("purchaseOrders"); }
        : undefined}
      onCopy={doc.kind === "invoice" && canWrite(member, "invoices") && !isCreditMemo(doc.doc) ? () => { setEditRequest({ kind: "invoice", id: doc.doc.id, copy: true }); setDoc(null); go("invoices"); } : undefined} />}
    <IOSPrintHost toast={toast} />
    {toastMsg && <div className={cls("toast", toastMsg.error && "error")} role="status"><Ico d={toastMsg.error ? ICONS.x : ICONS.check} size={16} />{toastMsg.text}
      {toastMsg.onAction && <button className="link-btn" style={{ color: "#7FB0FF", marginLeft: 10, fontWeight: 600 }}
        onClick={() => { clearTimeout(toastTimer.current); toastMsg.onAction(); setToastMsg(null); }}>{toastMsg.actionLabel || "Undo"}</button>}
    </div>}
  </div>;
}
