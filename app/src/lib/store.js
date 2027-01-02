// The persistence seam (CLAUDE.md §3), Supabase edition.
//
// useLedger() loads every collection into one in-memory `db` object with the
// exact legacy shape, and exposes actions that write to Supabase first, then
// update local state on success. Business invariants (conversion chain,
// number claiming, copy-forward line items) live HERE, not in the views.
//
// Every action returns a truthy value on success and null/false on failure
// (after reporting the error via onError), so views can close editors only
// when the save actually landed.
import { useState, useEffect, useCallback, useRef } from "react";
import { supabase } from "./supabaseClient.js";
import * as A from "./adapters.js";
import { dueDateFor } from "./terms.js";
import { CREDIT_METHOD } from "./credits.js";
import { uid, todayISO, addDays, pad4, money, sum } from "./helpers.js";
import { planLoanStatement } from "./loanStatement.js";
import { lockedMessage } from "./cardStatement.js";
import { docFromTemplate, advance as advanceDate } from "../calc/recurring.js";
import { defaultSettings, sampleData } from "./seed.js";
import { proposalConfig, phaseAmount, billsOnPo } from "../calc/proposals.js";
import { proposalSpecs, proposalBudget } from "../calc/jobs.js";
import { round2, lineTotals, balance, billBalance, applyAgainst } from "../calc/ledger.js";
import { checkNumberTaken, isCheckPayment, normRef } from "./checks.js";
import { incomeAccountOf, expenseAccountOfBill, accountSettings } from "../calc/accounts.js";

const SEQ_TYPES = ["quote", "so", "invoice", "bill"];
// Placeholder shown in the invoice-number field; means "use the auto sequence".
// Any user-typed override that isn't blank and doesn't start with "(" is manual.
export const AUTO_NUMBER = "(auto)";
const isAutoNumber = (n) => { const s = (n || "").trim(); return !s || s.startsWith("("); };

const groupBy = (rows, key) => {
  const m = {};
  rows.forEach(r => { (m[r[key]] ||= []).push(r); });
  return m;
};
const th = (res) => { if (res.error) throw res.error; return res.data; };

async function fetchAll() {
  const [settings, sequences, contacts, catalog, quotes, qli, sos, soli, invoices, invli, payments, bills, expenses,
    people, machineTypes, proposals, orgs, members, audit, tasks, timeCats, timeEntries, attachments, pos, poli, accounts, journal, recons, cleared, jobCosts, serviceReports, cardStatements, bankInfo, emailLog, loanStatements, recurring, fixedAssets, budgets] = await Promise.all([
    supabase.from("settings").select("*").maybeSingle(),
    supabase.from("org_sequences").select("*"),
    supabase.from("contacts").select("*").order("created_at"),
    supabase.from("catalog_items").select("*").order("created_at"),
    supabase.from("quotes").select("*").order("created_at"),
    supabase.from("quote_line_items").select("*").order("sort"),
    supabase.from("sales_orders").select("*").order("created_at"),
    supabase.from("sales_order_line_items").select("*").order("sort"),
    supabase.from("invoices").select("*").order("created_at"),
    supabase.from("invoice_line_items").select("*").order("sort"),
    supabase.from("payments").select("*").order("created_at"),
    supabase.from("bills").select("*").order("created_at"),
    supabase.from("expenses").select("*").order("created_at"),
    supabase.from("contact_people").select("*").order("created_at"),
    supabase.from("machine_types").select("*").order("sort").order("created_at"),
    supabase.from("proposals").select("*").order("created_at"),
    supabase.from("orgs").select("*"),
    supabase.from("org_members").select("*").order("created_at"),
    supabase.from("audit_log").select("*").order("created_at", { ascending: false }).limit(200),
    supabase.from("tasks").select("*").order("created_at", { ascending: false }),
    supabase.from("time_categories").select("*").order("sort").order("created_at"),
    supabase.from("time_entries").select("*").order("date", { ascending: false }),
    supabase.from("attachments").select("*").order("created_at", { ascending: false }),
    supabase.from("purchase_orders").select("*").order("created_at"),
    supabase.from("purchase_order_line_items").select("*").order("sort"),
    supabase.from("accounts").select("*").order("sort").order("number"),
    supabase.from("journal_entries").select("*").order("date").order("number"),
    supabase.from("bank_reconciliations").select("*").order("statement_date"),
    supabase.from("bank_cleared_items").select("*"),
    supabase.from("job_costs").select("*").order("date"),
    supabase.from("service_reports").select("*").order("date", { ascending: false }),
    supabase.from("card_statements").select("*").order("closing_date", { ascending: false }),
    // Banking details (migration 037): the database only returns the row to an
    // admin or a member with the Banking permission — everyone else gets none.
    supabase.from("bank_info").select("*").maybeSingle(),
    // Every email sent through Ledger (migration 040) — the Correspondence report.
    supabase.from("email_log").select("*").order("sent_at", { ascending: false }).limit(5000),
    supabase.from("loan_statements").select("*").order("closing_date", { ascending: false }),   // migration 042
    supabase.from("recurring").select("*").order("next_date"),                                    // migration 043
    supabase.from("fixed_assets").select("*").order("in_service"),                                // migration 048
    supabase.from("budgets").select("*"),                                                         // migration 049
  ]);
  return {
    settingsRow: th(settings), sequences: th(sequences),
    contacts: th(contacts), catalog: th(catalog),
    quotes: th(quotes), qli: th(qli), sos: th(sos), soli: th(soli),
    invoices: th(invoices), invli: th(invli), payments: th(payments),
    bills: th(bills), expenses: th(expenses),
    people: th(people), machineTypes: th(machineTypes), proposals: th(proposals),
    orgs: th(orgs), members: th(members),
    // Tolerant: if a later migration (006 audit_log / 008 jobs+time) hasn't been
    // applied yet, don't block the whole app from loading — show empty sets.
    audit: audit && !audit.error ? (audit.data || []) : [],
    tasks: tasks && !tasks.error ? (tasks.data || []) : [],
    timeCats: timeCats && !timeCats.error ? (timeCats.data || []) : [],
    timeEntries: timeEntries && !timeEntries.error ? (timeEntries.data || []) : [],
    attachments: attachments && !attachments.error ? (attachments.data || []) : [],
    pos: pos && !pos.error ? (pos.data || []) : [],
    poli: poli && !poli.error ? (poli.data || []) : [],
    accounts: accounts && !accounts.error ? (accounts.data || []) : [],   // migration 024
    journal: journal && !journal.error ? (journal.data || []) : [],        // migration 025
    recons: recons && !recons.error ? (recons.data || []) : [],            // migration 027
    cleared: cleared && !cleared.error ? (cleared.data || []) : [],
    jobCosts: jobCosts && !jobCosts.error ? (jobCosts.data || []) : [],      // migration 028
    serviceReports: serviceReports && !serviceReports.error ? (serviceReports.data || []) : [],   // migration 029
    cardStatements: cardStatements && !cardStatements.error ? (cardStatements.data || []) : [],   // migration 031
    bankInfo: bankInfo && !bankInfo.error ? (bankInfo.data?.data || null) : null,                 // migration 037
    emailLog: emailLog && !emailLog.error ? (emailLog.data || []) : [],
    loanStatements: loanStatements && !loanStatements.error ? (loanStatements.data || []) : [],   // migration 042
    recurring: recurring && !recurring.error ? (recurring.data || []) : [],
    fixedAssets: fixedAssets && !fixedAssets.error ? (fixedAssets.data || []) : [],              // migration 048
    budgets: budgets && !budgets.error ? (budgets.data || []) : [],                              // migration 049                       // migration 043                         // migration 040
  };
}

function assemble(raw) {
  const counters = { quote: 1, so: 1, invoice: 1, bill: 1 };
  raw.sequences.forEach(s => { counters[s.doc_type] = s.next_value; });
  const qItems = groupBy(raw.qli, "quote_id");
  const soItems = groupBy(raw.soli, "sales_order_id");
  const invItems = groupBy(raw.invli, "invoice_id");
  const pays = groupBy(raw.payments, "parent_id");
  const li = rows => (rows || []).map(A.lineItemFromRow);
  const soLi = rows => (rows || []).map(A.soLineItemFromRow);
  const pm = rows => (rows || []).map(A.paymentFromRow);
  return {
    settings: { ...defaultSettings(), ...(raw.settingsRow?.data || {}), counters },
    bankInfo: raw.bankInfo,
    emailLog: raw.emailLog.map(r => ({ id: r.id, sentAt: r.sent_at, byEmail: r.sent_by_email || "", byName: r.sent_by_name || "",
      from: r.from_addr || "", replyTo: r.reply_to || "", to: r.to_addrs || [], cc: r.cc_addrs || [], docType: r.doc_type || "",
      subject: r.subject || "", attachments: r.attachments || [], body: r.body || "", status: r.status || "sent", error: r.error || "" })),
    contacts: raw.contacts.map(A.contactFromRow),
    catalog: raw.catalog.map(A.catalogFromRow),
    quotes: raw.quotes.map(r => A.quoteFromRow(r, li(qItems[r.id]))),
    salesOrders: raw.sos.map(r => A.soFromRow(r, soLi(soItems[r.id]))),
    invoices: raw.invoices.map(r => A.invoiceFromRow(r, li(invItems[r.id]), pm(pays[r.id]))),
    bills: raw.bills.map(r => A.billFromRow(r, pm(pays[r.id]))),
    expenses: raw.expenses.map(A.expenseFromRow),
    contactPeople: raw.people.map(A.personFromRow),
    machineTypes: raw.machineTypes.map(A.machineTypeFromRow),
    proposals: raw.proposals.map(A.proposalFromRow),
    org: raw.orgs[0] ? { id: raw.orgs[0].id, name: raw.orgs[0].name, ownerId: raw.orgs[0].owner_id } : null,
    members: raw.members.map(m => ({ orgId: m.org_id, userId: m.user_id, email: m.email, name: m.name || "", sendAs: m.send_as || "", role: m.role, permissions: m.permissions || {} })),
    auditLog: (raw.audit || []).map(A.auditFromRow),
    tasks: (raw.tasks || []).map(A.taskFromRow),
    timeCategories: (raw.timeCats || []).map(A.timeCategoryFromRow),
    timeEntries: (raw.timeEntries || []).map(A.timeEntryFromRow),
    attachments: (raw.attachments || []).map(A.attachmentFromRow),
    purchaseOrders: (() => { const items = groupBy(raw.poli || [], "purchase_order_id"); return (raw.pos || []).map(r => A.poFromRow(r, li(items[r.id]))); })(),
    accounts: (raw.accounts || []).map(A.accountFromRow),
    journalEntries: (raw.journal || []).map(A.journalEntryFromRow),
    bankReconciliations: (raw.recons || []).map(A.reconFromRow),
    bankCleared: (raw.cleared || []).map(A.clearedFromRow),
    jobCosts: (raw.jobCosts || []).map(A.jobCostFromRow),
    serviceReports: (raw.serviceReports || []).map(A.serviceReportFromRow),
    cardStatements: (raw.cardStatements || []).map(A.cardStatementFromRow),
    loanStatements: (raw.loanStatements || []).map(A.loanStatementFromRow),
    recurring: (raw.recurring || []).map(A.recurringFromRow),
    fixedAssets: (raw.fixedAssets || []).map(A.fixedAssetFromRow),
    budgets: (raw.budgets || []).map(A.budgetFromRow),
  };
}

export function useLedger(session, onError) {
  const [db, setDbState] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);
  const dbRef = useRef(null);
  // dbRef is the source of truth, not a mirror of React's state: an action
  // writes it synchronously and then reads it back in the same tick. Assigning
  // it inside the state updater used to leave it one update behind — React runs
  // the updater when it processes the update, not when setDb is called — so a
  // follow-up like reconcileJobTask() saw the state from before its own write
  // and left the job's task open. Applying the updater here keeps every
  // dbRef.current read current, which matters most in the batch loops (billing
  // several jobs, applying credits, a pay run) where nothing yields to React
  // between iterations.
  const setDb = useCallback((updater) => {
    const next = typeof updater === "function" ? updater(dbRef.current) : updater;
    dbRef.current = next;
    setDbState(next);
  }, []);

  const reload = useCallback(async () => {
    setLoading(true); setLoadError(null);
    try {
      // link email invites to this auth user, then ensure an org exists
      await supabase.rpc("claim_membership");
      th(await supabase.rpc("bootstrap_org", { p_name: "My Company" }));
      let raw = await fetchAll();
      if (!raw.settingsRow) { // first run for this org (upsert: StrictMode double-effects race here)
        th(await supabase.from("settings").upsert({ user_id: session.user.id, data: defaultSettings() }));
        raw = await fetchAll();
      }
      setDb(assemble(raw));
      // Put every job's invoice task back in step with its lines, both ways:
      // open one where lines are ready and un-invoiced (covers 'ready' set
      // outside the app, e.g. a bulk import) and close one whose job has
      // nothing left to bill (covers tasks stranded open by an earlier bug).
      for (const so of (dbRef.current?.salesOrders || [])) {
        const hasReady = (so.lineItems || []).some(li => li.ready && !li.invoiced);
        const hasTask = (dbRef.current?.tasks || []).some(t => t.salesOrderId === so.id && t.type === "create_invoice" && t.status === "open");
        if (hasReady !== hasTask) await reconcileJobTask(so.id);
      }
      // An order left open with nothing on it left to bill (every line
      // invoiced or closed — a data fix or an import that set the lines but
      // not the order) reads complete, so it stops offering Invoice….
      // Best-effort: a member who can't write orders just sees it next time.
      for (const so of (dbRef.current?.salesOrders || [])) {
        const lines = so.lineItems || [];
        if (so.status !== "open" || !lines.length || !lines.every(li => li.invoiced || li.closed)) continue;
        try {
          th(await supabase.from("sales_orders").update({ status: "invoiced" }).eq("id", so.id));
          setDb(d => ({ ...d, salesOrders: d.salesOrders.map(s => s.id === so.id ? { ...s, status: "invoiced" } : s) }));
        } catch (_) { /* not this member's to fix */ }
      }
    } catch (e) {
      setLoadError(e.message || String(e));
    }
    setLoading(false);
  }, [session.user.id, setDb]);

  useEffect(() => { reload(); }, [reload]);

  /* ------------ internals ------------ */

  // A failed write is reported and the action returns null so the editor
  // stays open. A network-level failure (the browser could not send the
  // request, or the server never answered — see ledgerFetch in
  // supabaseClient.js) is put in plain words and left up long enough to read;
  // the raw "Failed to fetch" told nobody what to do next.
  const NETWORK = /failed to fetch|load failed|networkerror|network request failed/i;
  const fail = (e) => {
    const m = e?.message || "Something went wrong — change not saved";
    if (NETWORK.test(m))
      onError("⚠ Couldn't reach the server, so the change was not saved. Check the connection and try again; if it keeps happening, refresh the app.", { ms: 8000 });
    else if (/didn't answer/.test(m))
      onError("⚠ " + m + " — the change was not saved. Try again; if this one record keeps timing out, something else is holding it (see supabase/data-fixes/stuck_locks.sql).", { ms: 10000 });
    else if (/books are locked/i.test(m)) onError("🔒 " + m, { ms: 10000, error: true });
    else onError("⚠ " + m);
    return null;
  };

  // No two checks may carry the same number. A number only frees up when the
  // check that used it is voided (its payments deleted). `allowIds` are the
  // payment rows that belong to the check being written.
  const guardCheckNumber = (parentType, p, allowIds = []) => {
    if (parentType !== "bill" || !isCheckPayment(p)) return;
    if (checkNumberTaken(dbRef.current, p.ref, allowIds))
      throw new Error(`Check #${normRef(p.ref)} has already been used. Void that check first, or use a different number.`);
  };

  // A payment may part-pay a document but never pay it past what it owes: that
  // money belongs on another document. The dialogs say so first; this is the
  // backstop for anything that reaches the store another way.
  const guardOverpay = (parentType, parentId, amount, discount) => {
    const doc = (parentType === "invoice" ? dbRef.current.invoices : dbRef.current.bills).find(d => d.id === parentId);
    if (!doc) throw new Error("That document is no longer on file.");
    const bal = parentType === "invoice" ? balance(doc) : billBalance(doc);
    if (applyAgainst(bal, amount, discount).over)
      throw new Error(`${money(Math.abs(round2((Number(amount) || 0) + (Number(discount) || 0))))} is more than ${parentType === "invoice" ? doc.number : (doc.ref || doc.number)} owes (${money(bal)}).`);
  };

  // Claim the next number for a doc type atomically; bumps the local counter.
  async function claimNumber(docType) {
    const { data, error } = await supabase.rpc("next_doc_number", { p_doc_type: docType });
    if (error) throw error;
    if (SEQ_TYPES.includes(docType))
      setDb(d => ({ ...d, settings: { ...d.settings, counters: { ...d.settings.counters, [docType]: data + 1 } } }));
    return data;
  }

  // Sales order numbers run on from the Sage series as prefix + number with no
  // dash or padding (TMJ915), so new orders read like the ones before them.
  async function nextSoNumber() {
    return (dbRef.current.settings.soPrefix || "") + (await claimNumber("so"));
  }

  // Activity by anyone but the owner raises a review task, so the owner sees
  // what the team has done. One open task per subject: a second change to the
  // same thing updates that task's detail instead of adding another. Never
  // fails the action that called it.
  async function noteActivity({ title, detail = "", salesOrderId = "" }) {
    try {
      const d0 = dbRef.current;
      if (!d0?.org || d0.org.ownerId === session.user.id) return;
      const who = session.user.email;
      const full = `${title} — ${who}`;
      const open = (d0.tasks || []).find(t => t.type === "review" && t.status === "open" && t.title === full);
      if (open) {
        th(await supabase.from("tasks").update({ detail }).eq("id", open.id));
        setDb(d => ({ ...d, tasks: d.tasks.map(t => t.id === open.id ? { ...t, detail } : t) }));
        return;
      }
      const task = { id: uid(), type: "review", status: "open", salesOrderId, title: full, detail, createdBy: who };
      const { data } = await supabase.from("tasks").insert(A.taskToRow(task)).select().maybeSingle();
      setDb(d => ({ ...d, tasks: [data ? A.taskFromRow(data) : { ...task, createdAt: new Date().toISOString() }, ...(d.tasks || [])] }));
    } catch (e) { console.warn("activity task not written", e); }
  }
  const soLabel = soId => { const so = dbRef.current.salesOrders.find(s => s.id === soId); return so ? [so.number, so.jobNumber].filter(Boolean).join(" · ") : "a job"; };

  // INV-<customer code><YYMMDD>-NN — "INV-VG261018-01", then -02, -03… for the
  // same customer that day. A customer with no code: INV-261018-01.
  const customerCode = (d0, customerId) => String(d0.contacts.find(x => x.id === customerId)?.code || "").toUpperCase().replace(/\s+/g, "");
  const daySuffix = n => "-" + String(n).padStart(2, "0");
  async function claimInvoiceNumber(customerId, date) {
    const d0 = dbRef.current;
    const code = customerCode(d0, customerId);
    const ymd = (date || todayISO()).slice(2).replace(/-/g, "");
    const head = `${String(d0.settings.invPrefix || "INV").toUpperCase()}-${code}${ymd}`;
    // The counter is per customer and day (the key the old scheme used, so a
    // day already numbered carries on); a number already taken is skipped.
    for (;;) {
      const n = await claimNumber(`inv:${code || "INV"}:${ymd}`);
      const num = head + daySuffix(n);
      if (!dbRef.current.invoices.some(i => (i.number || "").toLowerCase() === num.toLowerCase())) return num;
    }
  }

  async function replaceLineItems(table, parentKey, parentId, items, toRows) {
    th(await supabase.from(table).delete().eq(parentKey, parentId));
    const rows = toRows ? toRows(items, parentId) : A.lineItemsToRows(items, parentKey, parentId);
    if (rows.length) th(await supabase.from(table).insert(rows));
  }

  // Record a deletion in the audit log (best-effort — never blocks the delete).
  // Stamped with the signed-in user's email so "who deleted this" is answerable.
  async function logDeletion(entityType, number, detail = "") {
    try {
      const row = { user_email: session.user.email || "", action: "delete", entity_type: entityType, entity_number: number || "", detail };
      const { data } = await supabase.from("audit_log").insert(row).select().maybeSingle();
      if (data) setDb(d => ({ ...d, auditLog: [A.auditFromRow(data), ...(d.auditLog || [])] }));
    } catch { /* auditing must not break the primary action */ }
  }

  // Keep a job's "create invoice" task in sync with its line readiness: open a
  // task when the SO has un-invoiced ready lines, close it when none remain.
  async function reconcileJobTask(soId) {
    const d0 = dbRef.current;
    const so = d0.salesOrders.find(s => s.id === soId);
    if (!so) return;
    const hasReady = (so.lineItems || []).some(li => li.ready && !li.invoiced);
    const openTask = (d0.tasks || []).find(t => t.salesOrderId === soId && t.type === "create_invoice" && t.status === "open");
    if (hasReady && !openTask) {
      const cust = d0.contacts.find(c => c.id === so.customerId)?.name || "";
      const task = { id: uid(), type: "create_invoice", status: "open", salesOrderId: soId, title: `Invoice ready items — ${so.number}`, detail: cust, createdBy: session.user.email };
      const { data } = await supabase.from("tasks").insert(A.taskToRow(task)).select().maybeSingle();
      setDb(d => ({ ...d, tasks: [data ? A.taskFromRow(data) : { ...task, createdAt: "" }, ...(d.tasks || [])] }));
    } else if (!hasReady && openTask) {
      th(await supabase.from("tasks").update({ status: "done", done_by: session.user.email }).eq("id", openTask.id));
      setDb(d => ({ ...d, tasks: d.tasks.map(t => t.id === openTask.id ? { ...t, status: "done", doneBy: session.user.email } : t) }));
    }
  }

  const upsertList = (list, item) =>
    list.some(x => x.id === item.id) ? list.map(x => x.id === item.id ? item : x) : [...list, item];

  /* ------------ actions ------------ */

  const actions = {
    reload,

    /* ---- quotes ---- */
    async saveQuote(q) {
      try {
        const isNew = !!q._new;
        const quote = { ...q }; delete quote._new;
        // QUO-<YYMMDD>-NN — "QUO-261123-01", -02… that day: the lowest one not
        // on file, as proposals are numbered. A number typed in (new or edited
        // later) is kept as typed, but it can't be another quote's; an edited
        // one can't be blank.
        const taken = num => dbRef.current.quotes.some(x => x.id !== quote.id && (x.number || "").trim().toLowerCase() === num.toLowerCase());
        const typed = String(quote.number || "").trim();
        if (isNew && !typed) {
          const head = `${String(dbRef.current.settings.quotePrefix || "QUO").toUpperCase()}-${(quote.date || todayISO()).slice(2).replace(/-/g, "")}`;
          for (let n = 1; ; n++) { const num = head + daySuffix(n); if (!taken(num)) { quote.number = num; break; } }
        } else {
          if (!typed) throw new Error("A quote number is required.");
          if (taken(typed)) throw new Error(`Quote number "${typed}" is already used.`);
          quote.number = typed;
        }
        th(await supabase.from("quotes").upsert(A.quoteToRow(quote)));
        await replaceLineItems("quote_line_items", "quote_id", quote.id, quote.lineItems);
        setDb(d => ({ ...d, quotes: upsertList(d.quotes, quote) }));
        if (isNew) await noteActivity({ title: `New quote ${quote.number}`, detail: `${dbRef.current.contacts.find(c => c.id === quote.customerId)?.name || ""} · ${money(lineTotals(quote.lineItems, quote.taxRate).total)}` });
        return quote;
      } catch (e) { return fail(e); }
    },
    async setQuoteStatus(id, status) {
      try {
        th(await supabase.from("quotes").update({ status }).eq("id", id));
        setDb(d => ({ ...d, quotes: d.quotes.map(q => q.id === id ? { ...q, status } : q) }));
        return true;
      } catch (e) { return fail(e); }
    },
    async deleteQuote(id) {
      try {
        const q = dbRef.current.quotes.find(x => x.id === id);
        th(await supabase.from("quotes").delete().eq("id", id)); // line items cascade
        setDb(d => ({ ...d, quotes: d.quotes.filter(q => q.id !== id) }));
        await logDeletion("quote", q?.number || "");
        return true;
      } catch (e) { return fail(e); }
    },
    // Quote → Sales Order: the "PO received" trigger. Copies line items
    // forward with fresh ids and stamps the quote accepted.
    async convertQuoteToSO(q, po) {
      try {
        const d0 = dbRef.current;
        const so = {
          id: uid(), number: await nextSoNumber(),
          quoteId: q.id, customerId: q.customerId, poNumber: po, date: todayISO(),
          status: "open", lineItems: q.lineItems.map(li => ({ ...li, id: uid() })), taxRate: q.taxRate,
          jobNumber: q.jobNumber || "", description: q.description || "",
        };
        th(await supabase.from("sales_orders").insert(A.soToRow(so)));
        await replaceLineItems("sales_order_line_items", "sales_order_id", so.id, so.lineItems, A.soLineItemsToRows);
        th(await supabase.from("quotes").update({ status: "accepted", sales_order_id: so.id, po_number: po }).eq("id", q.id));
        setDb(d => ({
          ...d,
          salesOrders: [...d.salesOrders, so],
          quotes: d.quotes.map(x => x.id === q.id ? { ...x, status: "accepted", salesOrderId: so.id, poNumber: po } : x),
        }));
        return so;
      } catch (e) { return fail(e); }
    },

    // A won quote's PO changes on its sales order with it (as setProposalPo).
    async setQuotePo(q, po) {
      try {
        const num = String(po || "").trim();
        th(await supabase.from("quotes").update({ po_number: num }).eq("id", q.id));
        if (q.salesOrderId) th(await supabase.from("sales_orders").update({ po_number: num }).eq("id", q.salesOrderId));
        setDb(d => ({ ...d,
          quotes: d.quotes.map(x => x.id === q.id ? { ...x, poNumber: num } : x),
          salesOrders: d.salesOrders.map(s => s.id === q.salesOrderId ? { ...s, poNumber: num } : s) }));
        return true;
      } catch (e) { return fail(e); }
    },

    /* ---- sales orders ---- */
    // SO → Invoice. Bills the selected lines (or every un-invoiced line when no
    // selection is given). The SO only flips to 'invoiced' once every line has
    // been billed; otherwise it stays 'open' with the remaining lines. Supports
    // a per-invoice number override (opts.number) and invoice date (opts.date).
    async generateInvoice(so, selectedLineIds = null, opts = {}) {
      try {
        const d0 = dbRef.current;
        const toBill = (so.lineItems || []).filter(li => selectedLineIds ? selectedLineIds.includes(li.id) : !li.invoiced);
        // Optional: bill logged time as T&M lines (unbilled entries for this job).
        const timeIds = opts.timeEntryIds || [];
        const timeToBill = (d0.timeEntries || []).filter(te => timeIds.includes(te.id) && !te.invoiceId);
        // Optional: extra lines typed on the invoice itself — freight, a change
        // order, a one-off part. They belong to the invoice only, so nothing on
        // the sales order is marked billed for them.
        const extras = (opts.extraLines || [])
          .filter(li => String(li.desc || "").trim() || Number(li.qty) || Number(li.unitPrice))
          .map(li => ({ id: uid(), desc: String(li.desc || "").trim(), qty: Number(li.qty) || 0, unit: li.unit || "", unitPrice: Number(li.unitPrice) || 0 }));
        if (!toBill.length && !timeToBill.length && !extras.length)
          throw new Error("Select at least one line item, time entry, or added line to invoice.");
        const date = opts.date || todayISO();
        let number;
        const manual = (opts.number || "").trim();
        if (!isAutoNumber(manual)) {
          if (d0.invoices.some(i => (i.number || "").toLowerCase() === manual.toLowerCase()))
            throw new Error(`Invoice number "${manual}" is already used.`);
          number = manual;
        } else {
          number = await claimInvoiceNumber(so.customerId, date);
        }
        const catName = id => (d0.timeCategories || []).find(c => c.id === id)?.name || "Labor";
        const timeLines = timeToBill.map(te => ({
          id: uid(), desc: `${catName(te.categoryId)}${te.description ? " — " + te.description : ""}${te.date ? " (" + te.date + ")" : ""}`,
          qty: te.hours, unit: "hr", unitPrice: te.rate,
        }));
        const inv = {
          id: uid(), number,
          salesOrderId: so.id, quoteId: so.quoteId, customerId: so.customerId, poNumber: so.poNumber,
          date, dueDate: dueDateFor(d0, so.customerId, date),
          lineItems: [
            ...toBill.map(li => ({ id: uid(), desc: li.desc, qty: li.qty, unit: li.unit, unitPrice: li.unitPrice })),
            ...timeLines,
            ...extras,
          ],
          taxRate: so.taxRate, payments: [],
        };
        inv.incomeAccount = inv.incomeAccount || incomeAccountOf(dbRef.current, inv);
        th(await supabase.from("invoices").insert(A.invoiceToRow(inv)));
        await replaceLineItems("invoice_line_items", "invoice_id", inv.id, inv.lineItems);
        const billedIds = toBill.map(li => li.id);
        if (billedIds.length)
          th(await supabase.from("sales_order_line_items").update({ invoiced: true, invoice_id: inv.id }).in("id", billedIds));
        const timeBilledIds = timeToBill.map(te => te.id);
        if (timeBilledIds.length)
          th(await supabase.from("time_entries").update({ invoice_id: inv.id }).in("id", timeBilledIds));
        const fullyBilled = (so.lineItems || []).length > 0 && (so.lineItems || []).every(li => li.invoiced || li.closed || billedIds.includes(li.id));
        if (fullyBilled)
          th(await supabase.from("sales_orders").update({ status: "invoiced", invoice_id: inv.id }).eq("id", so.id));
        // A milestone billed from the SO is that proposal phase billed, so the
        // proposal's Invoice Phases won't offer it again.
        const prop = dbRef.current.proposals.find(x => x.salesOrderId === so.id && (x.phases || []).some(ph => !ph.invoiceId && billedIds.includes(ph.soLineId)));
        const propPhases = prop && prop.phases.map(ph => !ph.invoiceId && billedIds.includes(ph.soLineId) ? { ...ph, invoiceId: inv.id } : ph);
        if (prop) th(await supabase.from("proposals").update({ phases: propPhases }).eq("id", prop.id));
        setDb(d => ({
          ...d,
          invoices: [...d.invoices, inv],
          proposals: prop ? d.proposals.map(x => x.id === prop.id ? { ...x, phases: propPhases } : x) : d.proposals,
          timeEntries: d.timeEntries.map(te => timeBilledIds.includes(te.id) ? { ...te, invoiceId: inv.id } : te),
          salesOrders: d.salesOrders.map(x => x.id === so.id ? {
            ...x,
            status: fullyBilled ? "invoiced" : "open",
            ...(fullyBilled ? { invoiceId: inv.id } : {}),
            lineItems: (x.lineItems || []).map(li => billedIds.includes(li.id) ? { ...li, invoiced: true, invoiceId: inv.id } : li),
          } : x),
        }));
        await reconcileJobTask(so.id);
        return inv;
      } catch (e) { return fail(e); }
    },
    // Undo the closing of an SO whose invoice was deleted — reopen it and clear
    // every line's invoiced flag so it can be billed again. Fixes SOs left
    // 'invoiced' by a delete that predated the cascade (e.g. TMJ892).
    async reopenSO(id) {
      try {
        th(await supabase.from("sales_orders").update({ status: "open", invoice_id: null }).eq("id", id));
        th(await supabase.from("sales_order_line_items").update({ invoiced: false, invoice_id: null }).eq("sales_order_id", id));
        setDb(d => ({ ...d, salesOrders: d.salesOrders.map(s => s.id === id
          ? { ...s, status: "open", invoiceId: "", lineItems: (s.lineItems || []).map(li => ({ ...li, invoiced: false, invoiceId: "" })) }
          : s) }));
        return true;
      } catch (e) { return fail(e); }
    },
    // Standalone create or edit of a sales order (not from a quote/proposal).
    // New ones claim the next SO number; line items copy through the SO adapter
    // so the invoiced/ready flags round-trip.
    async saveSalesOrder(s) {
      try {
        const isNew = !!s._new;
        const so = { ...s }; delete so._new;
        // A new order's line billed on receipt of the PO ("Contract Award",
        // "Initial PO"…) starts out ready, raising the Create Invoice task.
        if (isNew) so.lineItems = (so.lineItems || []).map(li => (!li.invoiced && !li.closed && billsOnPo(li.desc) ? { ...li, ready: true } : li));
        const manual = (so.number || "").trim();
        const dupe = num => dbRef.current.salesOrders.some(x => x.id !== so.id && (x.number || "").toLowerCase() === num.toLowerCase());
        if (isNew && isAutoNumber(manual)) {
          so.number = await nextSoNumber();
        } else {
          // Manual number (override or edit): must not collide with another SO.
          if (dupe(manual)) throw new Error(`Sales order number "${manual}" is already used.`);
          so.number = manual;
        }
        th(await supabase.from("sales_orders").upsert(A.soToRow(so)));
        await replaceLineItems("sales_order_line_items", "sales_order_id", so.id, so.lineItems, A.soLineItemsToRows);
        setDb(d => ({ ...d, salesOrders: upsertList(d.salesOrders, so) }));
        if (isNew) await reconcileJobTask(so.id);
        await noteActivity(isNew ? { title: `New sales order ${so.number}`, detail: so.jobNumber || "", salesOrderId: so.id }
          : { title: `Job updated ${soLabel(so.id)}`, detail: "Sales order edited", salesOrderId: so.id });
        return so;
      } catch (e) { return fail(e); }
    },
    async deleteSO(id) {
      try {
        const so = dbRef.current.salesOrders.find(s => s.id === id);
        th(await supabase.from("sales_orders").delete().eq("id", id));
        setDb(d => ({ ...d, salesOrders: d.salesOrders.filter(s => s.id !== id) }));
        await logDeletion("sales_order", so?.number || "");
        return true;
      } catch (e) { return fail(e); }
    },

    /* ---- job progress + tasks ---- */
    // Mark an SO line item complete/ready (or not), then reconcile the job's
    // invoice task.
    async setLineReady(soId, lineId, ready) {
      try {
        th(await supabase.from("sales_order_line_items").update({ ready }).eq("id", lineId));
        setDb(d => ({ ...d, salesOrders: d.salesOrders.map(s => s.id === soId
          ? { ...s, lineItems: (s.lineItems || []).map(li => li.id === lineId ? { ...li, ready } : li) } : s) }));
        await reconcileJobTask(soId);
        await noteActivity({ title: `Job updated ${soLabel(soId)}`, salesOrderId: soId,
          detail: `${ready ? "Marked ready" : "Unmarked"}: ${(dbRef.current.salesOrders.find(x => x.id === soId)?.lineItems || []).find(li => li.id === lineId)?.desc || "a line"}` });
        return true;
      } catch (e) { return fail(e); }
    },
    // Close an SO line you won't bill (cancelled scope). It clears from "to
    // invoice"; the SO reads complete once every line is invoiced or closed.
    async setLineClosed(soId, lineId, closed) {
      try {
        const patch = closed ? { closed: true, ready: false } : { closed: false };
        th(await supabase.from("sales_order_line_items").update(patch).eq("id", lineId));
        setDb(d => ({ ...d, salesOrders: d.salesOrders.map(s => s.id === soId
          ? { ...s, lineItems: (s.lineItems || []).map(li => li.id === lineId ? { ...li, ...patch } : li) } : s) }));
        const so = dbRef.current.salesOrders.find(s => s.id === soId);
        const lines = so?.lineItems || [];
        const newStatus = (lines.length > 0 && lines.every(li => li.invoiced || li.closed)) ? "invoiced" : "open";
        if (so && so.status !== newStatus) {
          th(await supabase.from("sales_orders").update({ status: newStatus }).eq("id", soId));
          setDb(d => ({ ...d, salesOrders: d.salesOrders.map(s => s.id === soId ? { ...s, status: newStatus } : s) }));
        }
        await reconcileJobTask(soId);
        await noteActivity({ title: `Job updated ${soLabel(soId)}`, salesOrderId: soId,
          detail: `${closed ? "Closed" : "Reopened"}: ${(dbRef.current.salesOrders.find(x => x.id === soId)?.lineItems || []).find(li => li.id === lineId)?.desc || "a line"}` });
        return true;
      } catch (e) { return fail(e); }
    },
    // Mark invoices printed — or not — without printing them: one that went
    // out by email, a backlog from before the flag existed, a tick made by
    // mistake. One id or a list. Printing calls this too, with the one printed.
    async markInvoicePrinted(ids, printed = true) {
      try {
        const list = Array.isArray(ids) ? ids : [ids];
        if (!list.length) return true;
        th(await supabase.from("invoices").update({ printed }).in("id", list));
        setDb(d => ({ ...d, invoices: d.invoices.map(i => list.includes(i.id) ? { ...i, printed } : i) }));
        return true;
      } catch (e) { return fail(e); }
    },
    async setTaskStatus(taskId, status) {
      try {
        th(await supabase.from("tasks").update({ status, done_by: session.user.email }).eq("id", taskId));
        setDb(d => ({ ...d, tasks: d.tasks.map(t => t.id === taskId ? { ...t, status, doneBy: session.user.email } : t) }));
        return true;
      } catch (e) { return fail(e); }
    },

    /* ---- time tracking ---- */
    async saveTimeCategory(c) {
      try {
        const cat = { ...c, rate: Number(c.rate) || 0 }; delete cat._new;
        th(await supabase.from("time_categories").upsert(A.timeCategoryToRow(cat)));
        setDb(d => ({ ...d, timeCategories: upsertList(d.timeCategories, cat) }));
        return cat;
      } catch (e) { return fail(e); }
    },
    async deleteTimeCategory(id) {
      try {
        th(await supabase.from("time_categories").delete().eq("id", id));
        setDb(d => ({ ...d, timeCategories: d.timeCategories.filter(c => c.id !== id) }));
        return true;
      } catch (e) { return fail(e); }
    },
    // Save one instance of time — one or more line items at once.
    async saveTimeEntries(entries) {
      try {
        const rows = entries.map(e => ({ ...e, id: e.id || uid(), userEmail: e.userEmail || session.user.email, invoiceId: "" }));
        if (!rows.length) throw new Error("Add at least one time line.");
        th(await supabase.from("time_entries").insert(rows.map(A.timeEntryToRow)));
        setDb(d => ({ ...d, timeEntries: [...rows, ...d.timeEntries] }));
        for (const soId of [...new Set(rows.map(r => r.salesOrderId))]) {
          const mine = rows.filter(r => r.salesOrderId === soId);
          await noteActivity({ title: `Time logged on ${soLabel(soId)}`, salesOrderId: soId,
            detail: `${sum(mine, r => Number(r.hours) || 0)} hr on ${[...new Set(mine.map(r => r.date))].join(", ")} — approve on Time Tracking` });
        }
        return true;
      } catch (e) { return fail(e); }
    },
    async deleteTimeEntry(id) {
      try {
        th(await supabase.from("time_entries").delete().eq("id", id));
        setDb(d => ({ ...d, timeEntries: d.timeEntries.filter(e => e.id !== id) }));
        return true;
      } catch (e) { return fail(e); }
    },
    /* ---- service reports (migration 029) ----
       One write per report: the job (made first when it's a new one), the
       report, its hours as time entries pointing back at it, and any billed
       parts as ready lines on the job's sales order. */
    async saveServiceReport(report, { lines = [], newJob = null } = {}) {
      try {
        const d0 = dbRef.current;
        let soId = report.salesOrderId;
        // A visit that isn't on a job yet opens one: an open sales order with
        // the job number typed, so its time and parts bill like any job's.
        if (newJob) {
          const jobNumber = (newJob.jobNumber || "").trim();
          if (!newJob.customerId) throw new Error("Pick the customer for the new job.");
          if (!jobNumber) throw new Error("Enter a job number for the new job.");
          if (d0.salesOrders.some(s => (s.jobNumber || "").trim().toLowerCase() === jobNumber.toLowerCase()))
            throw new Error(`Job ${jobNumber} already exists — pick it from the list instead.`);
          const so = {
            id: uid(), number: await nextSoNumber(),
            quoteId: "", customerId: newJob.customerId, poNumber: (newJob.poNumber || "").trim(), date: report.date || todayISO(),
            status: "open", taxRate: 0, jobNumber, description: (newJob.description || "").trim(), specs: {}, budget: [], lineItems: [],
          };
          th(await supabase.from("sales_orders").insert(A.soToRow(so)));
          setDb(d => ({ ...d, salesOrders: [...d.salesOrders, so] }));
          soId = so.id;
        }
        if (!soId) throw new Error("Pick the job this visit was for, or enter a new job.");
        const isNew = !!report._new;
        const sr = { ...report, salesOrderId: soId };
        delete sr._new;
        if (isNew) sr.number = "SR-" + pad4(await claimNumber("service"));

        // Billed parts with a price go onto the job as ready lines, once.
        const so = dbRef.current.salesOrders.find(s => s.id === soId);
        const addLines = [];
        sr.parts = (sr.parts || []).filter(pt => (pt.desc || "").trim() || Number(pt.qty)).map(pt => {
          if (!pt.bill || pt.soLineId || !(Number(pt.unitPrice) > 0)) return pt;
          const line = { id: uid(), desc: `${pt.desc} (${sr.number})`, qty: Number(pt.qty) || 1, unit: "", unitPrice: Number(pt.unitPrice) || 0, ready: true };
          addLines.push(line);
          return { ...pt, soLineId: line.id };
        });
        th(await supabase.from("service_reports").upsert(A.serviceReportToRow(sr)));
        if (addLines.length) {
          const start = (so?.lineItems || []).length;
          th(await supabase.from("sales_order_line_items").insert(A.soLineItemsToRows(addLines, so.id).map((r, i) => ({ ...r, sort: start + i }))));
        }

        // Hours: each line is a time entry. An entry already invoiced is left
        // as it was; the rest are rewritten, and lines taken off are deleted.
        const cats = d0.timeCategories || [];
        const existing = (d0.timeEntries || []).filter(t => t.serviceReportId === sr.id);
        const locked = existing.filter(t => t.invoiceId);
        const keep = lines.filter(l => (Number(l.hours) || 0) > 0 && l.categoryId && !locked.some(t => t.id === l.id));
        const entries = keep.map(l => {
          const was = existing.find(t => t.id === l.id);
          const cat = cats.find(c => c.id === l.categoryId);
          const changed = !was || was.categoryId !== l.categoryId || Number(was.hours) !== Number(l.hours);
          return {
            id: was ? was.id : uid(), salesOrderId: soId, categoryId: l.categoryId, date: sr.date, hours: Number(l.hours) || 0,
            rate: was && was.categoryId === l.categoryId ? was.rate : cat?.rate || 0, cost: was && was.categoryId === l.categoryId ? was.cost : cat?.costRate || 0,
            description: l.description || "", userEmail: sr.userEmail || session.user.email, invoiceId: "",
            // Approval stands unless the hours or category changed.
            approved: !!was?.approved && !changed, approvedBy: was && !changed ? was.approvedBy : "", serviceReportId: sr.id,
          };
        });
        const drop = existing.filter(t => !t.invoiceId && !entries.some(e => e.id === t.id)).map(t => t.id);
        if (drop.length) th(await supabase.from("time_entries").delete().in("id", drop));
        if (entries.length) th(await supabase.from("time_entries").upsert(entries.map(A.timeEntryToRow)));

        setDb(d => ({
          ...d,
          serviceReports: upsertList(d.serviceReports || [], sr),
          timeEntries: [...entries, ...(d.timeEntries || []).filter(t => !drop.includes(t.id) && !entries.some(e => e.id === t.id))],
          salesOrders: addLines.length ? d.salesOrders.map(s => s.id === soId ? { ...s, status: "open", lineItems: [...(s.lineItems || []), ...addLines] } : s) : d.salesOrders,
        }));
        await noteActivity({ title: `Service report ${sr.number}`, salesOrderId: soId,
          detail: `${isNew ? "Written" : "Updated"} for ${soLabel(soId)}${newJob ? " (new job)" : ""} · ${sum(entries, e => e.hours)} hr${addLines.length ? ` · ${addLines.length} part${addLines.length > 1 ? "s" : ""} added to the job` : ""}` });
        if (addLines.length) {
          if (so?.status !== "open") th(await supabase.from("sales_orders").update({ status: "open" }).eq("id", soId));
          await reconcileJobTask(soId);
        }
        return sr;
      } catch (e) { return fail(e); }
    },
    // Deleting a report deletes its hours, unless any are invoiced; billed
    // parts already on the job stay there (they're the job's lines now).
    async deleteServiceReport(id) {
      try {
        const te = (dbRef.current.timeEntries || []).filter(t => t.serviceReportId === id);
        if (te.some(t => t.invoiceId)) throw new Error("Some of this report's hours are on an invoice, so it can't be deleted.");
        if (te.length) th(await supabase.from("time_entries").delete().in("id", te.map(t => t.id)));
        th(await supabase.from("service_reports").delete().eq("id", id));
        setDb(d => ({ ...d, serviceReports: (d.serviceReports || []).filter(s => s.id !== id), timeEntries: d.timeEntries.filter(t => t.serviceReportId !== id) }));
        return true;
      } catch (e) { return fail(e); }
    },
    // Approve (or un-approve) logged time. Only approved time can be billed.
    async setTimeApproval(id, approved) {
      try {
        const by = approved ? session.user.email : "";
        th(await supabase.from("time_entries").update({ approved, approved_by: by }).eq("id", id));
        setDb(d => ({ ...d, timeEntries: d.timeEntries.map(e => e.id === id ? { ...e, approved, approvedBy: by } : e) }));
        return true;
      } catch (e) { return fail(e); }
    },

    /* ---- attachments (files in Storage + metadata row) ---- */
    async uploadAttachment(parentType, parentId, file) {
      try {
        const orgId = dbRef.current.org.id;
        const safe = (file.name || "file").replace(/[^\w.\-]+/g, "_");
        const path = `${orgId}/${parentType}/${parentId}/${uid()}__${safe}`;
        const up = await supabase.storage.from("attachments").upload(path, file, { contentType: file.type || "application/octet-stream" });
        if (up.error) throw up.error;
        const att = { id: uid(), parentType, parentId, path, filename: file.name || safe, size: file.size || 0, contentType: file.type || "", uploadedBy: session.user.email };
        th(await supabase.from("attachments").insert({ id: att.id, org_id: orgId, parent_type: parentType, parent_id: parentId, path, filename: att.filename, size: att.size, content_type: att.contentType, uploaded_by: att.uploadedBy }));
        setDb(d => ({ ...d, attachments: [att, ...(d.attachments || [])] }));
        return att;
      } catch (e) { return fail(e); }
    },
    async deleteAttachment(att) {
      try {
        await supabase.storage.from("attachments").remove([att.path]);
        th(await supabase.from("attachments").delete().eq("id", att.id));
        setDb(d => ({ ...d, attachments: (d.attachments || []).filter(a => a.id !== att.id) }));
        return true;
      } catch (e) { return fail(e); }
    },
    // Short-lived signed URL to view/download a private file.
    async attachmentUrl(att) {
      try {
        const { data, error } = await supabase.storage.from("attachments").createSignedUrl(att.path, 3600);
        if (error) throw error;
        return data.signedUrl;
      } catch (e) { return fail(e); }
    },

    /* ---- invoices & payments ---- */
    // Standalone create or edit. Invoices born from an SO keep their chain
    // refs; standalone ones simply have none — same as legacy dangling-ref
    // semantics, every lookup tolerates it.
    async saveInvoice(i) {
      try {
        const isNew = !!i._new;
        const inv = { ...i }; delete inv._new;
        const manual = (inv.number || "").trim();
        // No two invoices may carry the same number, whether it was typed on a new
        // one or edited on an existing one. Only a new invoice can be auto-numbered:
        // re-generating a number for one already issued would burn a sequence number
        // and rename a document the customer has already seen.
        if (isNew && isAutoNumber(manual)) {
          // Credit notes are numbered in their own series (CM-0001); invoices
          // keep the customer-code-and-date scheme.
          inv.number = inv.kind === "credit"
            ? (dbRef.current.settings.creditPrefix || "CM") + "-" + pad4(await claimNumber("credit"))
            : await claimInvoiceNumber(inv.customerId, inv.date);
        } else {
          if (!manual) throw new Error("An invoice number is required.");
          if (dbRef.current.invoices.some(x => x.id !== inv.id && (x.number || "").trim().toLowerCase() === manual.toLowerCase()))
            throw new Error(`Invoice number "${manual}" is already used.`);
          inv.number = manual;
        }
        if (isNew) inv.payments = inv.payments || [];
        // The account an invoice posts to is fixed when it is written, so a later
        // change to the customer's sales account leaves issued invoices alone.
        if (!(inv.incomeAccount || "").trim()) inv.incomeAccount = incomeAccountOf(dbRef.current, inv);
        th(await supabase.from("invoices").upsert(A.invoiceToRow(inv)));
        await replaceLineItems("invoice_line_items", "invoice_id", inv.id, inv.lineItems);
        setDb(d => ({ ...d, invoices: upsertList(d.invoices, inv) }));
        return inv;
      } catch (e) { return fail(e); }
    },
    // Delete an invoice and undo its side effects: reopen any SO it closed,
    // clear the invoiced flag on the SO lines it billed, drop any proposal
    // phase that pointed at it, and log the deletion.
    async deleteInvoice(id) {
      try {
        const d0 = dbRef.current;
        const inv = d0.invoices.find(i => i.id === id);
        const cust = d0.contacts.find(c => c.id === inv?.customerId)?.name || "";
        th(await supabase.from("sales_order_line_items").update({ invoiced: false, invoice_id: null }).eq("invoice_id", id));
        th(await supabase.from("time_entries").update({ invoice_id: null }).eq("invoice_id", id));
        const touchedSO = s => s.invoiceId === id || (s.lineItems || []).some(li => li.invoiceId === id);
        for (const s of d0.salesOrders.filter(touchedSO))
          th(await supabase.from("sales_orders").update({ status: "open", invoice_id: null }).eq("id", s.id));
        const touchedProp = p => (p.phases || []).some(ph => ph.invoiceId === id);
        for (const p of d0.proposals.filter(touchedProp)) {
          const phases = p.phases.map(ph => ph.invoiceId === id ? { ...ph, invoiceId: undefined } : ph);
          th(await supabase.from("proposals").update({ phases }).eq("id", p.id));
        }
        th(await supabase.from("payments").delete().eq("parent_id", id));
        th(await supabase.from("invoices").delete().eq("id", id));
        setDb(d => ({
          ...d,
          invoices: d.invoices.filter(i => i.id !== id),
          timeEntries: d.timeEntries.map(te => te.invoiceId === id ? { ...te, invoiceId: "" } : te),
          salesOrders: d.salesOrders.map(s => touchedSO(s)
            ? { ...s, status: "open", invoiceId: "", lineItems: (s.lineItems || []).map(li => li.invoiceId === id ? { ...li, invoiced: false, invoiceId: "" } : li) }
            : s),
          proposals: d.proposals.map(p => touchedProp(p)
            ? { ...p, phases: p.phases.map(ph => ph.invoiceId === id ? { ...ph, invoiceId: undefined } : ph) }
            : p),
        }));
        for (const s of d0.salesOrders.filter(touchedSO)) await reconcileJobTask(s.id);
        await logDeletion("invoice", inv?.number || "", cust ? `Customer: ${cust}` : "");
        return true;
      } catch (e) { return fail(e); }
    },
    async recordPayment(parentType, parentId, p) {
      try {
        guardCheckNumber(parentType, p);
        guardOverpay(parentType, parentId, p.amount, p.discount);
        th(await supabase.from("payments").insert(A.paymentToRow(p, parentType, parentId)));
        setDb(d => parentType === "invoice"
          ? { ...d, invoices: d.invoices.map(i => i.id === parentId ? { ...i, payments: [...(i.payments || []), p] } : i) }
          : { ...d, bills: d.bills.map(b => b.id === parentId ? { ...b, payments: [...(b.payments || []), p] } : b) });
        return true;
      } catch (e) { return fail(e); }
    },

    // Many payments in one write — a batch pay run. Several rows may share a
    // check number (one check covering several bills); that is one check, so
    // the duplicate guard runs once per distinct number against what's already
    // on file. All-or-nothing: one insert, one state update.
    async recordPayments(entries) {
      try {
        const list = (entries || []).filter(e => Math.abs(Number(e.payment.amount) || 0) > 0.005
          || Math.abs(Number(e.payment.discount) || 0) > 0.005);
        if (!list.length) throw new Error("Nothing to record — select at least one item with an amount.");
        const refs = new Set();
        list.filter(e => e.parentType === "bill" && isCheckPayment(e.payment)).forEach(e => refs.add(normRef(e.payment.ref)));
        refs.forEach(ref => guardCheckNumber("bill", { method: "Check", ref }));
        th(await supabase.from("payments").insert(list.map(e => A.paymentToRow(e.payment, e.parentType, e.parentId))));
        setDb(d => {
          const add = (doc, type) => {
            const mine = list.filter(e => e.parentType === type && e.parentId === doc.id).map(e => e.payment);
            return mine.length ? { ...doc, payments: [...(doc.payments || []), ...mine] } : doc;
          };
          return { ...d, bills: d.bills.map(b => add(b, "bill")), invoices: d.invoices.map(i => add(i, "invoice")) };
        });
        return list.map(e => e.payment);
      } catch (e) { return fail(e); }
    },

    // Correct a recorded payment in place. Bills and invoices reopen on their
    // own when an amount drops, because balances are derived (CLAUDE.md §6).
    // `toParentId` moves the payment onto a different document — the repair for
    // money landed against the wrong bill or invoice. It keeps the payment's
    // date, method and reference, which deleting and re-recording would lose,
    // and both documents settle themselves: the one it left reopens, the one it
    // joins is paid down (CLAUDE.md §6).
    async updatePayment(parentType, parentId, p, toParentId) {
      try {
        const docs = parentType === "invoice" ? dbRef.current.invoices : dbRef.current.bills;
        const target = toParentId || parentId;
        if (target !== parentId && !docs.some(d => d.id === target)) throw new Error("That document no longer exists.");
        const prev = docs.find(x => x.id === parentId)?.payments?.find(x => x.id === p.id);
        const payment = { ...p, amount: round2(Number(p.amount) || 0), discount: round2(Number(p.discount) || 0), ref: normRef(p.ref) };
        // Keeping the same number on the same check is never a duplicate.
        if (normRef(prev?.ref) !== payment.ref || prev?.method !== payment.method) guardCheckNumber(parentType, payment, [payment.id]);
        th(await supabase.from("payments").update(A.paymentToRow(payment, parentType, target)).eq("id", payment.id));
        const apply = doc => {
          if (doc.id === parentId && parentId !== target)
            return { ...doc, payments: (doc.payments || []).filter(x => x.id !== payment.id) };
          if (doc.id !== target) return doc;
          const had = doc.payments || [];
          return had.some(x => x.id === payment.id)
            ? { ...doc, payments: had.map(x => x.id === payment.id ? payment : x) }
            : { ...doc, payments: [...had, payment] };
        };
        setDb(d => parentType === "invoice"
          ? { ...d, invoices: d.invoices.map(apply) }
          : { ...d, bills: d.bills.map(apply) });
        return payment;
      } catch (e) { return fail(e); }
    },

    // Void: drop a whole set of payments at once (every bill on one check, or
    // every payment from a pay run that printed badly). The bills go back to
    // open and the check number is free again.
    async deletePayments(paymentIds) {
      try {
        const ids = [...new Set(paymentIds || [])];
        if (!ids.length) return true;
        th(await supabase.from("payments").delete().in("id", ids));
        const strip = doc => (doc.payments || []).some(p => ids.includes(p.id))
          ? { ...doc, payments: doc.payments.filter(p => !ids.includes(p.id)) } : doc;
        setDb(d => ({ ...d, bills: d.bills.map(strip), invoices: d.invoices.map(strip) }));
        return true;
      } catch (e) { return fail(e); }
    },

    // Customer receipt across many invoices on one check/transfer. Each
    // allocation becomes its own payment row (sharing the receipt's date /
    // method / ref) so one check reconciles several invoices at once. Credit
    // invoices carry a negative allocation, netting against the others.
    async recordReceipt(allocations, meta) {
      try {
        const rows = allocations
          .map(a => ({ invoiceId: a.docId, payment: { id: uid(), amount: round2(Number(a.amount) || 0), discount: round2(Number(a.discount) || 0), date: meta.date, method: meta.method, ref: meta.ref || "", cashAccount: meta.cashAccount || "" } }))
          .filter(r => Math.abs(r.payment.amount) > 0.005 || Math.abs(r.payment.discount) > 0.005);
        if (!rows.length) throw new Error("Nothing to apply — select at least one item with an amount.");
        [...new Set(rows.map(r => r.invoiceId))].forEach(id => {
          const mine = rows.filter(r => r.invoiceId === id);
          guardOverpay("invoice", id, mine.reduce((s, r) => s + r.payment.amount, 0), mine.reduce((s, r) => s + r.payment.discount, 0));
        });
        th(await supabase.from("payments").insert(rows.map(r => A.paymentToRow(r.payment, "invoice", r.invoiceId))));
        setDb(d => ({
          ...d,
          invoices: d.invoices.map(i => {
            const mine = rows.filter(r => r.invoiceId === i.id).map(r => r.payment);
            return mine.length ? { ...i, payments: [...(i.payments || []), ...mine] } : i;
          }),
        }));
        return true;
      } catch (e) { return fail(e); }
    },

    // Apply an open credit to one or more of that customer's invoices. No cash
    // moves: every allocation writes a pair — +amount on the invoice, −amount on
    // the credit — so the invoice settles, the credit is used up, and the two
    // cancel out in every cash figure. They share a date, method and reference,
    // so the register shows them as one entry worth nothing, expandable to the
    // documents it moved between.
    async applyCredit(creditId, allocations, meta = {}) {
      try {
        const d0 = dbRef.current;
        const credit = d0.invoices.find(i => i.id === creditId);
        if (!credit) throw new Error("That credit is no longer on file.");
        const available = round2(-balance(credit));
        if (available <= 0.005) throw new Error(`${credit.number} has nothing left to apply.`);
        const rows = (allocations || [])
          .map(a => ({ invoiceId: a.invoiceId, amount: round2(Number(a.amount) || 0) }))
          .filter(a => a.amount > 0.005);
        if (!rows.length) throw new Error("Enter an amount to apply.");
        const total = round2(rows.reduce((s, a) => s + a.amount, 0));
        if (total > available + 0.005)
          throw new Error(`That applies ${money(total)}, but ${credit.number} only has ${money(available)} left.`);
        for (const a of rows) {
          const inv = d0.invoices.find(i => i.id === a.invoiceId);
          if (!inv) throw new Error("That invoice is no longer on file.");
          if (inv.id === credit.id) throw new Error("A credit can't be applied to itself.");
          if (inv.customerId !== credit.customerId)
            throw new Error(`${inv.number} belongs to a different customer than ${credit.number}.`);
          if (a.amount > round2(balance(inv)) + 0.005)
            throw new Error(`${money(a.amount)} is more than ${inv.number} still owes (${money(balance(inv))}).`);
        }
        const date = meta.date || todayISO();
        const ref = meta.ref || credit.number;
        const entries = rows.flatMap(a => [
          { parentType: "invoice", parentId: a.invoiceId, payment: { id: uid(), amount: a.amount, discount: 0, date, method: CREDIT_METHOD, ref } },
          { parentType: "invoice", parentId: credit.id, payment: { id: uid(), amount: -a.amount, discount: 0, date, method: CREDIT_METHOD, ref } },
        ]);
        const written = await actions.recordPayments(entries);
        return written ? { applied: total, count: rows.length } : false;
      } catch (e) { return fail(e); }
    },

    // Edit a whole receipt or vendor payment — not just one line of it. The
    // payment keeps its identity (same date / method / reference on every line,
    // so it stays one group in the register); documents added to it get new
    // payment rows, documents taken off it have theirs deleted, and amounts
    // already applied are corrected in place. Nothing has to be "reopened":
    // balances are derived from the payments (CLAUDE.md §6). A check keeps its
    // own number: every row in the group is allowed to hold it.
    async updatePaymentGroup(parentType, prevPaymentIds, allocations, meta) {
      try {
        const keep = (allocations || [])
          .map(a => ({ docId: a.docId, paymentId: a.paymentId, amount: round2(Number(a.amount) || 0), discount: round2(Number(a.discount) || 0) }))
          .filter(a => Math.abs(a.amount) > 0.005 || Math.abs(a.discount) > 0.005);
        if (!keep.length) throw new Error("Nothing to apply — keep at least one item on it, or delete it instead.");
        const stamp = { date: meta.date, method: meta.method, ref: meta.ref || "", cashAccount: meta.cashAccount || "" };
        const prev = [...new Set(prevPaymentIds || [])];
        const writes = keep.map(a => ({
          docId: a.docId,
          isNew: !a.paymentId,
          payment: { id: a.paymentId || uid(), amount: a.amount, discount: a.discount, ...stamp },
        }));
        if (parentType === "bill" && stamp.method === "Check" && !normRef(stamp.ref))
          throw new Error("A check payment needs a check number.");
        // The check being edited may keep its number: its own rows, the ones
        // it had and the ones it is gaining, are never a collision.
        guardCheckNumber(parentType, { ...stamp, amount: 0 }, [...prev, ...writes.map(w => w.payment.id)]);
        const kept = new Set(writes.filter(w => !w.isNew).map(w => w.payment.id));
        const removed = prev.filter(id => !kept.has(id));

        const inserts = writes.filter(w => w.isNew);
        if (inserts.length) th(await supabase.from("payments").insert(inserts.map(w => A.paymentToRow(w.payment, parentType, w.docId))));
        for (const w of writes.filter(x => !x.isNew))
          th(await supabase.from("payments").update(A.paymentToRow(w.payment, parentType, w.docId)).eq("id", w.payment.id));
        if (removed.length) th(await supabase.from("payments").delete().in("id", removed));

        const written = new Set(writes.map(w => w.payment.id));
        const apply = doc => {
          const mine = writes.filter(w => w.docId === doc.id).map(w => w.payment);
          const had = doc.payments || [];
          if (!mine.length && !had.some(p => removed.includes(p.id) || written.has(p.id))) return doc;
          return { ...doc, payments: [...had.filter(p => !removed.includes(p.id) && !written.has(p.id)), ...mine] };
        };
        setDb(d => parentType === "bill"
          ? { ...d, bills: d.bills.map(apply) }
          : { ...d, invoices: d.invoices.map(apply) });
        return true;
      } catch (e) { return fail(e); }
    },

    /* ---- bills ---- */
    async saveBill(b) {
      try {
        const isNew = !!b._new;
        const bill = { ...b, amount: Number(b.amount) || 0 }; delete bill._new;
        // Itemized (migration 041): each line qty × price, the bill the sum of its
        // lines; the job and category live on the lines, not the bill.
        const lines = (bill.lines || []).map(l => {
          const qty = l.qty === "" || l.qty == null ? 1 : Number(l.qty) || 0;
          return { id: l.id || uid(), desc: (l.desc || "").trim(), qty, unitPrice: Number(l.unitPrice) || 0,
            amount: round2(qty * (Number(l.unitPrice) || 0)), account: (l.account || "").trim(),
            salesOrderId: l.salesOrderId || "", costCategory: l.salesOrderId ? l.costCategory || "" : "" };
        }).filter(l => l.desc || Math.abs(l.amount) > 0.0001);
        bill.lines = lines;
        if (lines.length) {
          bill.amount = round2(lines.reduce((t, l) => t + l.amount, 0));
          bill.salesOrderId = ""; bill.costCategory = "";
          const settledNow = (bill.payments || []).reduce((t, p) => t + (Number(p.amount) || 0) + (Number(p.discount) || 0), 0);
          if (bill.amount < settledNow - 0.005) throw new Error(`The lines come to ${money(bill.amount)}, less than the ${money(settledNow)} already paid on this bill.`);
        }
        const ref = (bill.ref || "").trim();
        if (!ref) throw new Error("Vendor invoice # (Ref) is required — it can't be blank.");
        const dup = dbRef.current.bills.find(x => x.id !== bill.id && x.vendorId === bill.vendorId
          && (x.ref || "").trim().toLowerCase() === ref.toLowerCase());
        if (dup) throw new Error(`A bill with Ref "${ref}" already exists for this vendor (${dup.number}).`);
        bill.ref = ref;
        if (!(bill.expenseAccount || "").trim()) bill.expenseAccount = expenseAccountOfBill(dbRef.current, bill);
        if (isNew) bill.number = dbRef.current.settings.billPrefix + "-" + pad4(await claimNumber("bill"));
        // The database may approve it (an admin saving a bill over the approval limit — migration 050), or clear an
        // approval (a member raising its amount): take its word for that.
        const row = th(await supabase.from("bills").upsert(A.billToRow(bill)).select("approved_at, approved_by").maybeSingle());
        if (row) { bill.approvedAt = row.approved_at || ""; bill.approvedBy = row.approved_by || ""; }
        setDb(d => ({ ...d, bills: upsertList(d.bills, bill) }));
        return bill;
      } catch (e) { return fail(e); }
    },
    async deleteBill(id) {
      try {
        const bill = dbRef.current.bills.find(b => b.id === id);
        th(await supabase.from("payments").delete().eq("parent_id", id));
        th(await supabase.from("bills").delete().eq("id", id));
        setDb(d => ({ ...d, bills: d.bills.filter(b => b.id !== id) }));
        await logDeletion("bill", bill?.number || "", bill?.ref ? `Ref: ${bill.ref}` : "");
        return true;
      } catch (e) { return fail(e); }
    },

    /* ---- purchase orders ---- */
    async savePurchaseOrder(p) {
      try {
        const isNew = !!p._new;
        const po = { ...p }; delete po._new;
        if (isNew) po.number = (dbRef.current.settings.poPrefix || "PO") + "-" + pad4(await claimNumber("po"));
        th(await supabase.from("purchase_orders").upsert(A.poToRow(po)));
        await replaceLineItems("purchase_order_line_items", "purchase_order_id", po.id, po.lineItems);
        setDb(d => ({ ...d, purchaseOrders: upsertList(d.purchaseOrders, po) }));
        return po;
      } catch (e) { return fail(e); }
    },
    async setPOStatus(id, status) {
      try {
        th(await supabase.from("purchase_orders").update({ status }).eq("id", id));
        setDb(d => ({ ...d, purchaseOrders: d.purchaseOrders.map(p => p.id === id ? { ...p, status } : p) }));
        return true;
      } catch (e) { return fail(e); }
    },
    async deletePurchaseOrder(id) {
      try {
        const po = dbRef.current.purchaseOrders.find(p => p.id === id);
        th(await supabase.from("purchase_orders").delete().eq("id", id));
        setDb(d => ({ ...d, purchaseOrders: d.purchaseOrders.filter(p => p.id !== id) }));
        await logDeletion("purchase_order", po?.number || "");
        return true;
      } catch (e) { return fail(e); }
    },
    // Turn a PO into a vendor bill (amount from the PO), link them, and mark the
    // PO received. Guards against billing the same PO twice.
    async createBillFromPO(po) {
      try {
        const d0 = dbRef.current;
        if (d0.bills.some(b => b.purchaseOrderId === po.id)) throw new Error(`A bill was already created from ${po.number}.`);
        const bill = {
          id: uid(), number: (d0.settings.billPrefix || "BILL") + "-" + pad4(await claimNumber("bill")),
          vendorId: po.vendorId, date: todayISO(), dueDate: dueDateFor(d0, po.vendorId, todayISO()),
          amount: round2(lineTotals(po.lineItems, po.taxRate).total), ref: po.number, notes: `From PO ${po.number}`,
          salesOrderId: po.salesOrderId || "", purchaseOrderId: po.id, payments: [],
        };
        th(await supabase.from("bills").insert(A.billToRow(bill)));
        th(await supabase.from("purchase_orders").update({ status: "received" }).eq("id", po.id));
        setDb(d => ({
          ...d,
          bills: [...d.bills, bill],
          purchaseOrders: d.purchaseOrders.map(p => p.id === po.id ? { ...p, status: "received" } : p),
        }));
        return bill;
      } catch (e) { return fail(e); }
    },

    // Re-insert a just-deleted record (+ its children) to undo a delete. Covers
    // the document types with straightforward, side-effect-free deletes.
    async restoreRecord(type, rec) {
      try {
        if (type === "sales_order") {
          th(await supabase.from("sales_orders").insert(A.soToRow(rec)));
          if (rec.lineItems?.length) th(await supabase.from("sales_order_line_items").insert(A.soLineItemsToRows(rec.lineItems, rec.id)));
          setDb(d => ({ ...d, salesOrders: upsertList(d.salesOrders, rec) }));
        } else if (type === "quote") {
          th(await supabase.from("quotes").insert(A.quoteToRow(rec)));
          if (rec.lineItems?.length) th(await supabase.from("quote_line_items").insert(A.lineItemsToRows(rec.lineItems, "quote_id", rec.id)));
          setDb(d => ({ ...d, quotes: upsertList(d.quotes, rec) }));
        } else if (type === "bill") {
          th(await supabase.from("bills").insert(A.billToRow(rec)));
          if (rec.payments?.length) th(await supabase.from("payments").insert(rec.payments.map(p => A.paymentToRow(p, "bill", rec.id))));
          setDb(d => ({ ...d, bills: upsertList(d.bills, rec) }));
        } else if (type === "expense") {
          th(await supabase.from("expenses").insert(A.expenseToRow(rec)));
          setDb(d => ({ ...d, expenses: upsertList(d.expenses, rec) }));
        } else if (type === "purchase_order") {
          th(await supabase.from("purchase_orders").insert(A.poToRow(rec)));
          if (rec.lineItems?.length) th(await supabase.from("purchase_order_line_items").insert(A.lineItemsToRows(rec.lineItems, "purchase_order_id", rec.id)));
          setDb(d => ({ ...d, purchaseOrders: upsertList(d.purchaseOrders, rec) }));
        } else if (type === "contact") {
          th(await supabase.from("contacts").insert(A.contactToRow(rec)));
          setDb(d => ({ ...d, contacts: upsertList(d.contacts, rec) }));
        } else { return null; }
        return true;
      } catch (e) { return fail(e); }
    },

    /* ---- expenses ---- */
    async saveExpense(x) {
      try {
        const expense = { ...x, amount: Number(x.amount) || 0 }; delete expense._new;
        th(await supabase.from("expenses").upsert(A.expenseToRow(expense)));
        setDb(d => ({ ...d, expenses: upsertList(d.expenses, expense) }));
        return expense;
      } catch (e) { return fail(e); }
    },
    async deleteExpense(id) {
      try {
        const x = dbRef.current.expenses.find(e => e.id === id);
        th(await supabase.from("expenses").delete().eq("id", id));
        setDb(d => ({ ...d, expenses: d.expenses.filter(e => e.id !== id) }));
        await logDeletion("expense", x?.category || "", x ? `${x.vendor || ""} ${x.amount || ""}`.trim() : "");
        return true;
      } catch (e) { return fail(e); }
    },

    /* ---- contacts & catalog ---- */
    async saveContact(c) {
      try {
        th(await supabase.from("contacts").upsert(A.contactToRow(c)));
        setDb(d => ({ ...d, contacts: upsertList(d.contacts, c) }));
        return c;
      } catch (e) { return fail(e); }
    },
    async deleteContact(id) {
      try {
        const c = dbRef.current.contacts.find(x => x.id === id);
        th(await supabase.from("contacts").delete().eq("id", id));
        setDb(d => ({ ...d, contacts: d.contacts.filter(c => c.id !== id) }));
        await logDeletion("contact", c?.name || "", c?.type || "");
        return true;
      } catch (e) { return fail(e); }
    },
    async saveCatalogItem(c) {
      try {
        const item = { ...c, unitPrice: Number(c.unitPrice) || 0 };
        th(await supabase.from("catalog_items").upsert(A.catalogToRow(item)));
        setDb(d => ({ ...d, catalog: upsertList(d.catalog, item) }));
        return item;
      } catch (e) { return fail(e); }
    },
    async deleteCatalogItem(id) {
      try {
        th(await supabase.from("catalog_items").delete().eq("id", id));
        setDb(d => ({ ...d, catalog: d.catalog.filter(c => c.id !== id) }));
        return true;
      } catch (e) { return fail(e); }
    },

    /* ---- settings & data management ---- */
    // Banking details live in bank_info (migration 037), readable and writable
    // only with the Banking permission (admins have it).
    async saveBankInfo(data) {
      try {
        th(await supabase.from("bank_info").upsert({ org_id: dbRef.current.org.id, data, updated_at: new Date().toISOString() }, { onConflict: "org_id" }));
        setDb(d => ({ ...d, bankInfo: data }));
        return true;
      } catch (e) { return fail(e); }
    },
    async saveSettings(s) {
      try {
        const { counters, ...data } = s; // counters live in org_sequences, not jsonb
        th(await supabase.from("settings").upsert({ org_id: dbRef.current.org.id, data }, { onConflict: "org_id" }));
        setDb(d => ({ ...d, settings: { ...data, counters: d.settings.counters } }));
        return true;
      } catch (e) { return fail(e); }
    },

    // Run the backup edge function immediately for this org (per its settings).
    async runBackupNow() {
      try {
        const { data, error } = await supabase.functions.invoke("scheduled-backup");
        if (error) {
          let msg = error.message;
          try { const body = await error.context.json(); if (body?.error) msg = body.error; } catch { /* keep generic */ }
          throw new Error(msg);
        }
        if (data && data.ok === false) throw new Error(data.error);
        return data;
      } catch (e) { return fail(e); }
    },
    // List stored backup files for this org (newest first).
    async listBackups() {
      try {
        const orgId = dbRef.current.org.id;
        const { data, error } = await supabase.storage.from("backups").list(orgId, { limit: 100, sortBy: { column: "name", order: "desc" } });
        if (error) throw error;
        return (data || []).filter(f => f.name.endsWith(".json")).map(f => ({ name: f.name, path: `${orgId}/${f.name}`, size: f.metadata?.size || 0, updatedAt: f.updated_at || f.created_at || "" }));
      } catch (e) { return fail(e); }
    },
    // Short-lived signed URL to download a stored backup file.
    async backupUrl(path) {
      try {
        const { data, error } = await supabase.storage.from("backups").createSignedUrl(path, 300);
        if (error) throw error;
        return data.signedUrl;
      } catch (e) { return fail(e); }
    },

    /* ---- team / users (admin only; enforced by RLS + the edge function) ---- */
    // Create a login for a teammate with an initial password (feature 6). The
    // service-role edge function makes the auth user and the membership row.
    // When each member last signed in, for Settings → Users (admins only —
    // anyone else gets an empty list). { [userId]: ISO timestamp | null }
    async memberSignIns() {
      try {
        const { data, error } = await supabase.rpc("member_sign_ins", { p_org: dbRef.current.org.id });
        if (error) throw error;
        return Object.fromEntries((data || []).map(r => [r.user_id, r.last_sign_in_at]));
      } catch (e) { console.warn("sign-in times unavailable", e); return {}; }
    },
    async createUser({ email, password, role, permissions, name }) {
      try {
        const { data, error } = await supabase.functions.invoke("admin-create-user", {
          body: { orgId: dbRef.current.org.id, email, password, role, permissions },
        });
        if (error) {
          // supabase-js reports a generic "non-2xx" message; the real reason is
          // in the function's JSON body (error.context is the Response).
          let msg = error.message;
          try { const body = await error.context.json(); if (body?.error) msg = body.error; } catch { /* keep generic */ }
          throw new Error(msg);
        }
        if (data && data.ok === false) throw new Error(data.error);
        if ((name || "").trim()) th(await supabase.from("org_members").update({ name: name.trim() }).eq("org_id", dbRef.current.org.id).eq("email", email));
        await reload();
        return true;
      } catch (e) { return fail(e); }
    },
    // Admin resets another user's password via the same edge function.
    async resetUserPassword(email, password) {
      try {
        const { data, error } = await supabase.functions.invoke("admin-create-user", {
          body: { orgId: dbRef.current.org.id, email, password, action: "reset-password" },
        });
        if (error) {
          let msg = error.message;
          try { const body = await error.context.json(); if (body?.error) msg = body.error; } catch { /* keep generic */ }
          throw new Error(msg);
        }
        if (data && data.ok === false) throw new Error(data.error);
        return true;
      } catch (e) { return fail(e); }
    },
    // Change a member's role and/or per-area permissions (feature 7).
    async updateMember(email, patch) {
      try {
        const upd = {};
        if (patch.role !== undefined) upd.role = patch.role;
        if (patch.permissions !== undefined) upd.permissions = patch.permissions;
        if (patch.name !== undefined) upd.name = String(patch.name).trim();
        if (patch.sendAs !== undefined) upd.send_as = String(patch.sendAs).trim();
        th(await supabase.from("org_members").update(upd).eq("org_id", dbRef.current.org.id).eq("email", email));
        setDb(d => ({ ...d, members: d.members.map(m => m.email === email ? { ...m, ...patch } : m) }));
        return true;
      } catch (e) { return fail(e); }
    },
    async removeMember(email) {
      try {
        th(await supabase.from("org_members").delete().eq("org_id", dbRef.current.org.id).eq("email", email));
        setDb(d => ({ ...d, members: d.members.filter(m => m.email !== email) }));
        return true;
      } catch (e) { return fail(e); }
    },

    /* ---- bank reconciliation ---- */
    async saveReconciliation(r) {
      try {
        const rec = { ...r, statementBalance: round2(Number(r.statementBalance) || 0) }; delete rec._new;
        if (!rec.account) throw new Error("Pick the bank account.");
        if (!rec.statementDate) throw new Error("The statement's ending date is required.");
        if (dbRef.current.bankReconciliations.some(x => x.id !== rec.id && x.account === rec.account && x.status === "open"))
          throw new Error("That account already has a reconciliation open — finish or delete it first.");
        th(await supabase.from("bank_reconciliations").upsert(A.reconToRow(rec)));
        setDb(d => ({ ...d, bankReconciliations: upsertList(d.bankReconciliations || [], rec) }));
        return rec;
      } catch (e) { return fail(e); }
    },
    // Deleting a reconciliation un-clears everything it cleared (the table cascades).
    async deleteReconciliation(id) {
      try {
        th(await supabase.from("bank_reconciliations").delete().eq("id", id));
        setDb(d => ({ ...d, bankReconciliations: (d.bankReconciliations || []).filter(r => r.id !== id), bankCleared: (d.bankCleared || []).filter(c => c.reconciliationId !== id) }));
        return true;
      } catch (e) { return fail(e); }
    },
    // Tick or untick register items on a reconciliation. items: [{ key, date, amount }].
    async setCleared(recon, items, cleared) {
      try {
        const keys = items.map(it => it.key);
        if (!keys.length) return true;
        if (cleared) {
          const have = new Set((dbRef.current.bankCleared || []).map(c => c.itemKey));
          const rows = items.filter(it => !have.has(it.key)).map(it => ({ id: uid(), reconciliationId: recon.id, account: recon.account, itemKey: it.key, itemDate: it.date, amount: round2(it.amount) }));
          if (rows.length) th(await supabase.from("bank_cleared_items").insert(rows.map(A.clearedToRow)));
          setDb(d => ({ ...d, bankCleared: [...(d.bankCleared || []), ...rows] }));
        } else {
          th(await supabase.from("bank_cleared_items").delete().eq("reconciliation_id", recon.id).in("item_key", keys));
          setDb(d => ({ ...d, bankCleared: (d.bankCleared || []).filter(c => !(c.reconciliationId === recon.id && keys.includes(c.itemKey))) }));
        }
        return true;
      } catch (e) { return fail(e); }
    },

    /* ---- manual journal entries ---- */
    // A hand-booked entry: several lines that must balance. A new one claims
    // JE-nnnn from next_doc_number('journal'); an edit keeps its number.
    async saveJournalEntry(j) {
      try {
        const lines = (j.lines || []).map(l => ({ ...l, id: l.id || uid(), account: String(l.account || "").trim(), desc: l.desc || "", debit: round2(Number(l.debit) || 0), credit: round2(Number(l.credit) || 0) }))
          .filter(l => l.account || Math.abs(l.debit) > 0.005 || Math.abs(l.credit) > 0.005);
        if (!j.date) throw new Error("A date is required.");
        if (lines.some(l => !l.account)) throw new Error("Every line needs an account.");
        if (lines.some(l => l.debit < 0 || l.credit < 0)) throw new Error("Amounts can't be negative — put the amount on the other side instead.");
        if (lines.some(l => Math.abs(l.debit) < 0.005 && Math.abs(l.credit) < 0.005)) throw new Error("Every line needs a debit or a credit.");
        if (lines.length < 2) throw new Error("An entry needs at least two lines.");
        const debits = round2(sum(lines, l => l.debit)), credits = round2(sum(lines, l => l.credit));
        if (Math.abs(debits - credits) > 0.005) throw new Error(`Debits (${money(debits)}) and credits (${money(credits)}) must be equal.`);
        const entry = { ...j, lines, ref: j.ref || "", memo: j.memo || "" };
        const isNew = !!entry._new; delete entry._new;
        if (isNew || !entry.number) entry.number = "JE-" + String(await claimNumber("journal")).padStart(4, "0");
        th(await supabase.from("journal_entries").upsert(A.journalEntryToRow(entry)));
        setDb(d => ({ ...d, journalEntries: upsertList(d.journalEntries || [], entry) }));
        return entry;
      } catch (e) { return fail(e); }
    },
    /* ---- job costs booked by hand (migration 028) ---- */
    async saveJobCost(c) {
      try {
        if (!c.salesOrderId) throw new Error("A job cost needs a job.");
        if (!(Number(c.amount) || Number(c.hours))) throw new Error("Enter an amount or hours.");
        const cost = { ...c }; delete cost._new;
        th(await supabase.from("job_costs").upsert(A.jobCostToRow(cost)));
        setDb(d => ({ ...d, jobCosts: upsertList(d.jobCosts || [], cost) }));
        await noteActivity({ title: `Job updated ${soLabel(cost.salesOrderId)}`, salesOrderId: cost.salesOrderId,
          detail: `Job cost ${c._new ? "added" : "changed"}: ${cost.description || cost.category} ${money(Number(cost.amount) || 0)}` });
        return cost;
      } catch (e) { return fail(e); }
    },
    async deleteJobCost(id) {
      try {
        const was = (dbRef.current.jobCosts || []).find(c => c.id === id);
        th(await supabase.from("job_costs").delete().eq("id", id));
        setDb(d => ({ ...d, jobCosts: (d.jobCosts || []).filter(c => c.id !== id) }));
        if (was) await noteActivity({ title: `Job updated ${soLabel(was.salesOrderId)}`, salesOrderId: was.salesOrderId, detail: `Job cost deleted: ${was.description || was.category} ${money(Number(was.amount) || 0)}` });
        return true;
      } catch (e) { return fail(e); }
    },
    /* ---- credit card statements (migration 031) ----
       Posting a reviewed statement writes an expense per business charge paid
       from the card's account, one journal entry for the personal charges
       (Dr Distributions / Cr card), and — on a card's first statement, when
       asked — the balance it carried from before Ledger (Dr Retained Earnings
       / Cr card). If any part is refused, what was written is taken back. */
    async postCardStatement(st, { opening = null } = {}) {
      const written = { expenses: [], entries: [], payments: [], bills: [] };
      try {
        const d0 = dbRef.current;
        const acct = accountSettings(d0.settings);
        const card = (acct.cards || []).find(c => String(c.account) === String(st.cardAccount));
        if (!card) throw new Error("Pick the card this statement is for.");
        if (!st.closingDate) throw new Error("Enter the statement's closing date.");
        if ((d0.cardStatements || []).some(x => x.cardAccount === String(card.account) && x.closingDate === st.closingDate))
          throw new Error(`The ${card.name} statement closing ${st.closingDate} has already been posted.`);
        const lines = st.lines || [];
        if (lines.some(l => l.kind !== "payment" && !l.use)) throw new Error("Mark every charge Business or Personal first.");
        if (lines.some(l => l.use === "business" && !l.account && !l.vendorId)) throw new Error("Pick an expense account for every business charge.");
        if (lines.some(l => l.use === "business" && l.vendorId && !(Number(l.amount) > 0))) throw new Error("Only a charge can be paid to a vendor's bill — enter a credit as an expense.");
        const lock = acct.lockDate;
        // Name the charges the lock blocks, not just that it does (lockedMessage).
        const lockMsg = lock ? lockedMessage(st, lock) : "";
        if (lockMsg) throw new Error(lockMsg);
        if (lock && opening && opening.date <= lock) throw new Error(`The books are locked through ${lock}, and carrying the opening balance writes an entry on ${opening.date}. Move the lock date back to post this first statement.`);

        // Business charges → expenses paid from the card (a credit is a negative expense).
        const tag = `${card.name} statement ${st.closingDate}`;
        const posted = lines.map(l => (l.use === "business" && !l.vendorId ? { ...l, expenseId: uid() } : l.use === "business" ? { ...l } : l));
        const expenses = posted.filter(l => l.expenseId).map(l => ({
          id: l.expenseId, date: l.date, category: "Other", vendor: l.desc, amount: round2(Number(l.amount) || 0), method: card.name,
          notes: tag, salesOrderId: "", account: l.account, cashAccount: String(card.account), costCategory: "",
        }));
        if (expenses.length) th(await supabase.from("expenses").insert(expenses.map(A.expenseToRow)));
        written.expenses = expenses.map(e => e.id);
        setDb(d => ({ ...d, expenses: [...expenses, ...d.expenses] }));

        // Charges to a vendor → that vendor's bill, paid by the card: onto an open
        // bill of theirs, or a bill written for the charge. The vendor's account
        // and 1099 stay right, and the ledger still reads Dr expense / Cr card.
        for (const l of posted.filter(x => x.use === "business" && x.vendorId)) {
          const amt = round2(Number(l.amount) || 0);
          let billId = l.billId;
          if (billId) {
            const b = dbRef.current.bills.find(x => x.id === billId);
            if (!b) throw new Error("A bill picked for a card charge is no longer on file.");
            if (amt > billBalance(b) + 0.005) throw new Error(`${l.desc}: ${money(amt)} is more than ${b.ref || b.number} owes (${money(billBalance(b))}).`);
          } else {
            const b = await actions.saveBill({ id: uid(), _new: true, vendorId: l.vendorId, date: l.date, dueDate: l.date, amount: amt, ref: (l.billRef || "").trim(),
              notes: `Paid on the ${card.name}: ${l.desc}`, salesOrderId: "", expenseAccount: l.account || "", payments: [] });
            if (!b) throw new Error(`The bill for ${l.desc} wasn't saved.`);
            billId = b.id; l.newBillId = b.id; written.bills.push(b.id);
          }
          const payment = { id: uid(), amount: amt, discount: 0, date: l.date, method: "Credit Card", ref: card.name, cashAccount: String(card.account) };
          if (!await actions.recordPayments([{ parentType: "bill", parentId: billId, payment }])) throw new Error(`The card payment for ${l.desc} wasn't saved.`);
          l.billId = billId; l.paymentId = payment.id; written.payments.push(payment.id);
        }

        // Personal charges → the owner's draws, one entry for the statement.
        const personal = round2(sum(posted.filter(l => l.use === "personal"), l => Number(l.amount) || 0));
        let drawEntryId = "";
        if (Math.abs(personal) > 0.005) {
          const draws = String(acct.draws || "3940");
          const je = await actions.saveJournalEntry({ id: uid(), _new: true, date: st.closingDate, ref: tag, memo: `Personal charges on the ${card.name} — owner draws`,
            lines: personal > 0
              ? [{ id: uid(), account: draws, desc: "Personal charges", debit: personal, credit: "" }, { id: uid(), account: String(card.account), desc: card.name, debit: "", credit: personal }]
              : [{ id: uid(), account: String(card.account), desc: card.name, debit: -personal, credit: "" }, { id: uid(), account: draws, desc: "Personal credits", debit: "", credit: -personal }] });
          if (!je) throw new Error("The owner-draw entry wasn't saved.");
          drawEntryId = je.id; written.entries.push(je.id);
        }
        // A first statement's balance from before Ledger started.
        let openingEntryId = "";
        const ob = round2(Number(opening?.amount) || 0);
        if (opening && Math.abs(ob) > 0.005) {
          const re = String(acct.retainedEarnings || "3910");
          const je = await actions.saveJournalEntry({ id: uid(), _new: true, date: opening.date, ref: `${card.name} opening balance`, memo: `${card.name} balance owed when Ledger started`,
            lines: ob > 0
              ? [{ id: uid(), account: re, desc: "Owed on the card before Ledger", debit: ob, credit: "" }, { id: uid(), account: String(card.account), desc: card.name, debit: "", credit: ob }]
              : [{ id: uid(), account: String(card.account), desc: card.name, debit: -ob, credit: "" }, { id: uid(), account: re, desc: "Credit on the card before Ledger", debit: "", credit: -ob }] });
          if (!je) throw new Error("The opening-balance entry wasn't saved.");
          openingEntryId = je.id; written.entries.push(je.id);
        }

        const row = { ...st, id: st.id || uid(), cardAccount: String(card.account), cardName: card.name, lines: posted,
          businessTotal: round2(sum(posted.filter(l => l.use === "business"), l => Number(l.amount) || 0)), personalTotal: personal, drawEntryId, openingEntryId };
        th(await supabase.from("card_statements").insert(A.cardStatementToRow(row)));
        setDb(d => ({ ...d, cardStatements: [row, ...(d.cardStatements || [])] }));
        return row;
      } catch (e) {
        // Take back whatever part was written, so a refused statement leaves nothing behind.
        try {
          for (const id of written.entries) await supabase.from("journal_entries").delete().eq("id", id);
          if (written.expenses.length) await supabase.from("expenses").delete().in("id", written.expenses);
          if (written.payments.length) await supabase.from("payments").delete().in("id", written.payments);
          if (written.bills.length) await supabase.from("bills").delete().in("id", written.bills);
          setDb(d => ({ ...d, expenses: d.expenses.filter(x => !written.expenses.includes(x.id)), journalEntries: (d.journalEntries || []).filter(j => !written.entries.includes(j.id)),
            bills: d.bills.filter(b => !written.bills.includes(b.id)).map(b => (b.payments || []).some(p => written.payments.includes(p.id)) ? { ...b, payments: b.payments.filter(p => !written.payments.includes(p.id)) } : b) }));
        } catch (_) { /* reported below */ }
        return fail(e);
      }
    },
    /* ---- bill approvals (migration 050) — the database allows only an admin ---- */
    async approveBill(bill) {
      try {
        const row = th(await supabase.from("bills").update({ approved_at: new Date().toISOString(), approved_by: session.user.email })
          .eq("id", bill.id).select("approved_at, approved_by").maybeSingle());
        setDb(d => ({ ...d, bills: d.bills.map(b => b.id === bill.id ? { ...b, approvedAt: row?.approved_at || "", approvedBy: row?.approved_by || "" } : b) }));
        return true;
      } catch (e) { return fail(e); }
    },
    /* ---- budgets (migration 049, calc/budget.js) ---- */
    // A year's budget saved in one go: rows with any amount are kept (one per account), rows brought to all zeros
    // are removed.
    async saveBudgets(year, rows) {
      try {
        const keep = rows.filter(r => r.months.some(v => Math.abs(Number(v) || 0) > 0.005)).map(r => ({ ...r, id: r.id || uid(), year: Number(year) }));
        const drop = rows.filter(r => r.id && !keep.some(k => k.id === r.id)).map(r => r.id);
        if (keep.length) th(await supabase.from("budgets").upsert(keep.map(A.budgetToRow), { onConflict: "org_id,year,account" }));
        if (drop.length) th(await supabase.from("budgets").delete().in("id", drop));
        setDb(d => ({ ...d, budgets: [...(d.budgets || []).filter(b => b.year !== Number(year)), ...keep.map(k => ({ ...k, months: k.months.map(v => Number(v) || 0) }))] }));
        return true;
      } catch (e) { return fail(e); }
    },
    /* ---- fixed asset register (migration 048, calc/depreciation.js) ---- */
    async saveFixedAsset(a) {
      try {
        if (!(a.name || "").trim()) throw new Error("Name the asset.");
        if (!(Number(a.cost) > 0)) throw new Error("Enter what it cost.");
        if (a.method !== "none") {
          if (!a.inService) throw new Error("Enter the date it was placed in service — depreciation starts that month.");
          if (!(Number(a.lifeMonths) > 0)) throw new Error("Enter its life in years.");
          if (!a.accumAccount || !a.expenseAccount) throw new Error("Pick the accumulated depreciation and depreciation expense accounts.");
        }
        const rec = { ...a, id: a.id || uid(), name: a.name.trim() };
        th(await supabase.from("fixed_assets").upsert(A.fixedAssetToRow(rec)));
        setDb(d => ({ ...d, fixedAssets: upsertList(d.fixedAssets || [], rec) }));
        return rec;
      } catch (e) { return fail(e); }
    },
    async deleteFixedAsset(id) {
      try {
        th(await supabase.from("fixed_assets").delete().eq("id", id));
        setDb(d => ({ ...d, fixedAssets: (d.fixedAssets || []).filter(x => x.id !== id) }));
        return true;
      } catch (e) { return fail(e); }
    },
    /* ---- recurring invoices and bills (migration 043, calc/recurring.js) ---- */
    async saveRecurring(r) {
      try {
        if (!r.nextDate) throw new Error("Pick the next date it's due.");
        if (!r.partyId) throw new Error(r.kind === "bill" ? "A recurring bill needs a vendor." : "A recurring invoice needs a customer.");
        const rec = { ...r, id: r.id || uid(), name: (r.name || "").trim() || "Recurring" };
        th(await supabase.from("recurring").upsert(A.recurringToRow(rec)));
        setDb(d => ({ ...d, recurring: upsertList(d.recurring || [], rec) }));
        return rec;
      } catch (e) { return fail(e); }
    },
    async deleteRecurring(id) {
      try {
        th(await supabase.from("recurring").delete().eq("id", id));
        setDb(d => ({ ...d, recurring: (d.recurring || []).filter(x => x.id !== id) }));
        return true;
      } catch (e) { return fail(e); }
    },
    // Make the next document from a template, dated its next date, and move the
    // template on. The document is an ordinary invoice or bill (numbered as one).
    async runRecurring(r) {
      try {
        const doc = docFromTemplate(dbRef.current, r, r.nextDate);
        const saved = r.kind === "invoice" ? await actions.saveInvoice(doc) : await actions.saveBill(doc);
        if (!saved) return null;
        const next = { ...r, nextDate: advanceDate(r.nextDate, r.every), lastDocId: saved.id, lastRun: todayISO() };
        th(await supabase.from("recurring").update(A.recurringToRow(next)).eq("id", r.id));
        setDb(d => ({ ...d, recurring: upsertList(d.recurring || [], next) }));
        return saved;
      } catch (e) { return fail(e); }
    },
    // A line of credit statement (System → Line of Credit, migration 042): one
    // entry per payment or draw — or a link to the one already on the books —
    // and one for the interest and fees charged to the line
    // (planLoanStatement() in lib/loanStatement.js). A refused part takes the rest back.
    async postLoanStatement(st) {
      const written = [];
      try {
        const d0 = dbRef.current;
        const acct = accountSettings(d0.settings);
        const loan = (acct.loans || []).find(l => String(l.account) === String(st.loanAccount));
        if (!loan) throw new Error("Pick the line of credit this statement is for.");
        if (!st.closingDate) throw new Error("Enter the statement's closing date.");
        if ((d0.loanStatements || []).some(x => x.loanAccount === String(loan.account) && x.closingDate === st.closingDate))
          throw new Error(`The ${loan.name} statement closing ${st.closingDate} has already been posted.`);
        const plan = planLoanStatement(d0, loan, st);
        const lock = acct.lockDate;
        const dates = [...plan.cash.filter(c => c.entry).map(c => c.entry.date), ...(plan.chargesEntry ? [plan.chargesEntry.date] : [])];
        if (lock && dates.some(d => d && d <= lock)) throw new Error(`The books are locked through ${lock}. Move the lock date in Settings → Accounts to post this statement.`);
        const entryOf = {};
        for (const c of plan.cash) {
          if (c.existing) { entryOf[c.line.id] = { entryId: c.existing.id, linked: true }; continue; }
          const je = await actions.saveJournalEntry({ id: uid(), _new: true, ...c.entry, lines: c.entry.lines.map(l => ({ ...l, id: uid() })) });
          if (!je) throw new Error(`The entry for ${c.line.desc} (${money(Math.abs(c.line.amount))}) wasn't saved.`);
          written.push(je.id); entryOf[c.line.id] = { entryId: je.id, linked: false };
        }
        let chargesEntryId = "";
        if (plan.chargesEntry) {
          const je = await actions.saveJournalEntry({ id: uid(), _new: true, ...plan.chargesEntry, lines: plan.chargesEntry.lines.map(l => ({ ...l, id: uid() })) });
          if (!je) throw new Error("The interest and fees entry wasn't saved.");
          written.push(je.id); chargesEntryId = je.id;
        }
        const row = { ...st, id: st.id || uid(), loanAccount: String(loan.account), loanName: loan.name, chargesEntryId,
          lines: st.lines.map(l => ({ ...l, ...(entryOf[l.id] || (chargesEntryId && ["interest", "fee", "credit"].includes(l.kind) ? { entryId: chargesEntryId, linked: false } : {})) })) };
        th(await supabase.from("loan_statements").insert(A.loanStatementToRow(row)));
        setDb(d => ({ ...d, loanStatements: [row, ...(d.loanStatements || [])] }));
        return row;
      } catch (e) {
        try {
          for (const id of written) await supabase.from("journal_entries").delete().eq("id", id);
          setDb(d => ({ ...d, journalEntries: (d.journalEntries || []).filter(j => !written.includes(j.id)) }));
        } catch (_) { /* reported below */ }
        return fail(e);
      }
    },
    // Unpost: the entries the statement wrote go (a linked one stays — it was
    // there before), and it can be imported again.
    async deleteLoanStatement(st) {
      try {
        const ids = [...new Set([...(st.lines || []).filter(l => l.entryId && !l.linked).map(l => l.entryId), st.chargesEntryId].filter(Boolean))];
        const lock = accountSettings(dbRef.current.settings).lockDate;
        const dates = (dbRef.current.journalEntries || []).filter(j => ids.includes(j.id)).map(j => j.date);
        if (lock && dates.some(d => d && d <= lock)) throw new Error(`The books are locked through ${lock}. Move the lock date in Settings → Accounts to unpost this statement.`);
        th(await supabase.from("loan_statements").delete().eq("id", st.id));
        for (const id of ids) th(await supabase.from("journal_entries").delete().eq("id", id));
        setDb(d => ({ ...d, loanStatements: (d.loanStatements || []).filter(x => x.id !== st.id), journalEntries: (d.journalEntries || []).filter(j => !ids.includes(j.id)) }));
        return true;
      } catch (e) { return fail(e); }
    },
    // Unpost a statement: its expenses and entries go, and it can be imported again.
    async deleteCardStatement(st) {
      try {
        const lock = accountSettings(dbRef.current.settings).lockDate;
        const exp = (st.lines || []).map(l => l.expenseId).filter(Boolean);
        const dates = [...(st.lines || []).filter(l => l.expenseId || l.paymentId).map(l => l.date), st.closingDate];
        const pays = (st.lines || []).map(l => l.paymentId).filter(Boolean);
        // A bill written for a charge goes with it — unless someone has since
        // paid more on it, in which case only the card payment comes off.
        const bills = (st.lines || []).map(l => l.newBillId).filter(Boolean)
          .filter(id => !(dbRef.current.bills.find(b => b.id === id)?.payments || []).some(p => !pays.includes(p.id)));
        const opening = (dbRef.current.journalEntries || []).find(j => j.id === st.openingEntryId);
        if (opening) dates.push(opening.date);
        if (lock && dates.some(d => d && d <= lock)) throw new Error(`The books are locked through ${lock}. Move the lock date in Settings → Accounts to unpost this statement.`);
        for (const id of [st.openingEntryId, st.drawEntryId].filter(Boolean)) th(await supabase.from("journal_entries").delete().eq("id", id));
        if (exp.length) th(await supabase.from("expenses").delete().in("id", exp));
        if (pays.length) th(await supabase.from("payments").delete().in("id", pays));
        if (bills.length) th(await supabase.from("bills").delete().in("id", bills));
        th(await supabase.from("card_statements").delete().eq("id", st.id));
        const gone = [st.openingEntryId, st.drawEntryId].filter(Boolean);
        setDb(d => ({ ...d, cardStatements: (d.cardStatements || []).filter(x => x.id !== st.id), expenses: d.expenses.filter(x => !exp.includes(x.id)),
          journalEntries: (d.journalEntries || []).filter(j => !gone.includes(j.id)),
          bills: d.bills.filter(b => !bills.includes(b.id)).map(b => (b.payments || []).some(p => pays.includes(p.id)) ? { ...b, payments: b.payments.filter(p => !pays.includes(p.id)) } : b) }));
        return true;
      } catch (e) { return fail(e); }
    },
    async deleteJournalEntry(id) {
      try {
        th(await supabase.from("journal_entries").delete().eq("id", id));
        setDb(d => ({ ...d, journalEntries: (d.journalEntries || []).filter(j => j.id !== id) }));
        return true;
      } catch (e) { return fail(e); }
    },

    /* ---- chart of accounts ---- */
    async saveAccount(a) {
      try {
        const acc = { ...a, number: String(a.number || "").trim() }; delete acc._new;
        if (!acc.number) throw new Error("An account number is required.");
        if (dbRef.current.accounts.some(x => x.id !== acc.id && String(x.number) === acc.number))
          throw new Error(`Account ${acc.number} already exists.`);
        th(await supabase.from("accounts").upsert(A.accountToRow(acc)));
        setDb(d => ({ ...d, accounts: upsertList(d.accounts, acc) }));
        return acc;
      } catch (e) { return fail(e); }
    },
    async deleteAccount(id) {
      try {
        th(await supabase.from("accounts").delete().eq("id", id));
        setDb(d => ({ ...d, accounts: d.accounts.filter(a => a.id !== id) }));
        return true;
      } catch (e) { return fail(e); }
    },
    // Add accounts, skipping numbers already on file — seeds an empty chart and
    // tops one up. Returns the rows actually added.
    async seedAccounts(list) {
      try {
        const have = new Set(dbRef.current.accounts.map(a => String(a.number)));
        const start = dbRef.current.accounts.reduce((n, a) => Math.max(n, Number(a.sort) || 0), -1) + 1;
        const rows = list.filter(a => !have.has(String(a.number))).map((a, i) => ({ ...a, id: uid(), sort: a.sort ?? start + i }));
        if (!rows.length) return [];
        th(await supabase.from("accounts").insert(rows.map(A.accountToRow)));
        setDb(d => ({ ...d, accounts: [...d.accounts, ...rows] }));
        return rows;
      } catch (e) { return fail(e); }
    },

    /* ---- machine rates & contact people ---- */
    async saveMachineType(m) {
      try {
        const mt = { ...m }; delete mt._new;
        th(await supabase.from("machine_types").upsert(A.machineTypeToRow(mt)));
        setDb(d => ({ ...d, machineTypes: upsertList(d.machineTypes, mt) }));
        return mt;
      } catch (e) { return fail(e); }
    },
    async deleteMachineType(id) {
      try {
        th(await supabase.from("machine_types").delete().eq("id", id));
        setDb(d => ({ ...d, machineTypes: d.machineTypes.filter(m => m.id !== id) }));
        return true;
      } catch (e) { return fail(e); }
    },
    // Add rate cards, skipping any name already set up — so it both seeds an
    // empty list and tops it up with a type a quote chart names. Returns the
    // rows actually added.
    async seedMachineRates(rates) {
      try {
        const key = s => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
        const have = new Set(dbRef.current.machineTypes.map(m => key(m.name)));
        const start = dbRef.current.machineTypes.reduce((n, m) => Math.max(n, Number(m.sort) || 0), -1) + 1;
        const rows = rates.filter(r => !have.has(key(r.name))).map((r, i) => ({ ...r, id: uid(), sort: start + i }));
        if (!rows.length) return [];
        th(await supabase.from("machine_types").insert(rows.map(A.machineTypeToRow)));
        setDb(d => ({ ...d, machineTypes: [...d.machineTypes, ...rows] }));
        return rows;
      } catch (e) { return fail(e); }
    },
    async saveContactPerson(p) {
      try {
        th(await supabase.from("contact_people").upsert(A.personToRow(p)));
        setDb(d => ({ ...d, contactPeople: upsertList(d.contactPeople, p) }));
        return p;
      } catch (e) { return fail(e); }
    },
    async deleteContactPerson(id) {
      try {
        th(await supabase.from("contact_people").delete().eq("id", id));
        setDb(d => ({ ...d, contactPeople: d.contactPeople.filter(p => p.id !== id) }));
        return true;
      } catch (e) { return fail(e); }
    },

    /* ---- proposals ---- */
    async saveProposal(p) {
      try {
        const isNew = !!p._new;
        const prop = { ...p, kind: p.kind || "machine", rev: Number(p.rev) || 0 }; delete prop._new;
        // PROP-<customer code><YYMMDD>-NN — "PROP-VG261018-01", -02… that day:
        // the lowest one not on file, so a deleted proposal's number comes
        // back. A revision keeps its number, so only a new proposal takes one.
        const taken = (num, except = []) => dbRef.current.proposals.some(x => !except.includes(x.id) && (x.number || "").trim().toLowerCase() === num.trim().toLowerCase());
        if (isNew && !prop.number?.startsWith(proposalConfig(dbRef.current.settings).propPrefix)) {
          const cfg = proposalConfig(dbRef.current.settings);
          const code = customerCode(dbRef.current, prop.customerId);
          const ymd = (prop.date || todayISO()).slice(2).replace(/-/g, "");
          for (let n = 1; ; n++) {
            const num = `${cfg.propPrefix}${code}${ymd}${daySuffix(n)}`;
            if (!taken(num)) { prop.number = num; break; }
          }
        }
        // A number edited by hand renames the proposal and its revisions together
        // (they share it); it can't be blank or another proposal's.
        const prev = !isNew && dbRef.current.proposals.find(x => x.id === prop.id);
        let family = [];
        if (prev && (prev.number || "") !== (prop.number || "")) {
          const num = (prop.number || "").trim();
          if (!num) throw new Error("A proposal number is required.");
          family = dbRef.current.proposals.filter(x => x.id !== prop.id && x.number === prev.number);
          if (taken(num, [prop.id, ...family.map(x => x.id)])) throw new Error(`Proposal number "${num}" is already used.`);
          prop.number = num;
          for (const f of family) th(await supabase.from("proposals").update({ number: num }).eq("id", f.id));
        }
        th(await supabase.from("proposals").upsert(A.proposalToRow(prop)));
        const famIds = family.map(f => f.id);
        setDb(d => ({ ...d, proposals: upsertList(d.proposals, prop).map(x => famIds.includes(x.id) ? { ...x, number: prop.number } : x) }));
        if (isNew) await noteActivity({ title: `New proposal ${prop.number}`, detail: [prop.jobNumber, prop.description, money(Number(prop.pricing?.total) || 0)].filter(Boolean).join(" · ") });
        return prop;
      } catch (e) { return fail(e); }
    },
    async setProposalStatus(id, status) {
      try {
        th(await supabase.from("proposals").update({ status }).eq("id", id));
        setDb(d => ({ ...d, proposals: d.proposals.map(p => p.id === id ? { ...p, status } : p) }));
        return true;
      } catch (e) { return fail(e); }
    },
    async deleteProposal(id) {
      try {
        const p = dbRef.current.proposals.find(x => x.id === id);
        th(await supabase.from("proposals").delete().eq("id", id));
        setDb(d => ({ ...d, proposals: d.proposals.filter(p => p.id !== id) }));
        await logDeletion("proposal", p?.number || "");
        return true;
      } catch (e) { return fail(e); }
    },
    // Customer sent a PO — proposal becomes a sales order (the existing chain).
    async winProposal(p, po) {
      try {
        const d0 = dbRef.current;
        // With no invoicing schedule, a controls estimate lands on the SO as one
        // line per group it priced, and anything else as one lot.
        const pr = p.pricing || {};
        // The job bills through the proposal's invoicing schedule, so each phase
        // becomes an SO line — a milestone Jobs can mark ready and Job Tracking
        // colours — however many phases the proposal has. Each phase remembers
        // its line (soLineId), so billing it from either side marks both.
        const schedule = p.phases?.length ? p.phases : p.kind === "controls" ? [] : proposalConfig(d0.settings).phases;
        const total = Number(pr.total) || 0;
        const job = p.jobNumber || p.number;
        // A milestone billed on receipt of the PO starts out ready — the PO is
        // here — so the job's Create Invoice task goes up with the order.
        const milestones = schedule.map(ph => ({ ph, line: { id: uid(), desc: `${job} ${ph.label}`, qty: 1, unit: "", unitPrice: phaseAmount(total, ph.pct), ready: billsOnPo(ph.label, ph) } }));
        const phases = milestones.length ? milestones.map(m => ({ ...m.ph, soLineId: m.line.id })) : p.phases || [];
        const groups = p.kind === "controls" ? [
          ["Controls Engineering", pr.engineeringTotal], ["Control Hardware", pr.hardwareTotal],
          ["Field Services — Start-Up / Debug", pr.fieldTotal], ["Contingency", pr.contingency],
        ].filter(([, amt]) => Number(amt) > 0) : [];
        const so = {
          id: uid(), number: await nextSoNumber(),
          quoteId: "", customerId: p.customerId, poNumber: po, date: todayISO(), status: "open",
          // The job this SO is, as sold: Job Tracking and Job Costing read these.
          jobNumber: p.jobNumber || "", description: p.description || "",
          specs: proposalSpecs(d0, p), budget: proposalBudget(p),
          taxRate: 0, lineItems: milestones.length ? milestones.map(m => m.line) : groups.length
            ? groups.map(([label, amt]) => ({ id: uid(), desc: `${label} — ${p.description} (${p.number})`, qty: 1, unit: "lot", unitPrice: Number(amt) || 0 }))
            : [{
              id: uid(), desc: `Turnkey Controls — ${p.description} (${p.number})`,
              qty: 1, unit: "lot", unitPrice: Number(p.pricing?.total) || 0,
            }],
        };
        th(await supabase.from("sales_orders").insert(A.soToRow(so)));
        await replaceLineItems("sales_order_line_items", "sales_order_id", so.id, so.lineItems, A.soLineItemsToRows);
        th(await supabase.from("proposals").update({ status: "won", po_number: po, sales_order_id: so.id, phases }).eq("id", p.id));
        setDb(d => ({
          ...d,
          salesOrders: [...d.salesOrders, so],
          proposals: d.proposals.map(x => x.id === p.id ? { ...x, status: "won", poNumber: po, salesOrderId: so.id, phases } : x),
        }));
        await reconcileJobTask(so.id);
        return so;
      } catch (e) { return fail(e); }
    },
    // A re-quote: the same number at rev + 1 as a fresh draft, and the row it
    // replaces marked superseded with everything it had left intact.
    // A won proposal's customer PO, changed after the fact (it arrived later, or
    // was reissued): the proposal and its sales order take the new number.
    // Invoices already issued keep the PO they were issued with.
    async setProposalPo(p, po) {
      try {
        const num = String(po || "").trim();
        th(await supabase.from("proposals").update({ po_number: num }).eq("id", p.id));
        if (p.salesOrderId) th(await supabase.from("sales_orders").update({ po_number: num }).eq("id", p.salesOrderId));
        setDb(d => ({ ...d,
          proposals: d.proposals.map(x => x.id === p.id ? { ...x, poNumber: num } : x),
          salesOrders: d.salesOrders.map(s => s.id === p.salesOrderId ? { ...s, poNumber: num } : s) }));
        return true;
      } catch (e) { return fail(e); }
    },
    async reviseProposal(p) {
      try {
        const next = {
          ...p, id: uid(), rev: (Number(p.rev) || 0) + 1, status: "draft", date: todayISO(),
          poNumber: "", salesOrderId: "", phases: (p.phases || []).map(({ invoiceId, soLineId, ...ph }) => ph),
        };
        th(await supabase.from("proposals").insert(A.proposalToRow(next)));
        th(await supabase.from("proposals").update({ status: "superseded" }).eq("id", p.id));
        setDb(d => ({ ...d, proposals: [...d.proposals.map(x => x.id === p.id ? { ...x, status: "superseded" } : x), next] }));
        return next;
      } catch (e) { return fail(e); }
    },
    // Bill one or more phases of a won proposal on a single invoice.
    async invoiceProposalPhases(p, phaseKeys) {
      try {
        const d0 = dbRef.current;
        const total = Number(p.pricing?.total) || 0;
        const sel = (p.phases || []).filter(ph => phaseKeys.includes(ph.key) && !ph.invoiceId);
        if (!sel.length) throw new Error("No un-billed phases selected");
        const inv = {
          id: uid(), number: await claimInvoiceNumber(p.customerId, todayISO()),
          salesOrderId: p.salesOrderId || "", quoteId: "", customerId: p.customerId,
          contactPersonId: p.contactPersonId || "", proposalId: p.id, poNumber: p.poNumber,
          date: todayISO(), dueDate: dueDateFor(d0, p.customerId, todayISO()),
          taxRate: 0, notes: "", payments: [],
          // Billed phases carry qty 1 + amount; remaining unbilled phases print
          // as qty-0 reference lines (Sage-style, per the Invoice Example PDF)
          // so the customer sees the whole schedule. qty 0 = no charge.
          lineItems: [
            ...sel.map(ph => ({
              id: uid(), desc: `${p.jobNumber || p.number} — ${ph.label}`,
              qty: 1, unit: "", unitPrice: phaseAmount(total, ph.pct),
            })),
            ...(p.phases || []).filter(ph => !ph.invoiceId && !phaseKeys.includes(ph.key)).map(ph => ({
              id: uid(), desc: `${p.jobNumber || p.number} — ${ph.label}`,
              qty: 0, unit: "", unitPrice: phaseAmount(total, ph.pct),
            })),
          ],
        };
        inv.incomeAccount = inv.incomeAccount || incomeAccountOf(dbRef.current, inv);
        th(await supabase.from("invoices").insert(A.invoiceToRow(inv)));
        await replaceLineItems("invoice_line_items", "invoice_id", inv.id, inv.lineItems);
        const phases = (p.phases || []).map(ph => sel.some(s => s.key === ph.key) ? { ...ph, invoiceId: inv.id } : ph);
        th(await supabase.from("proposals").update({ phases }).eq("id", p.id));
        // The phases' milestone lines on the SO are billed too.
        const lineIds = sel.map(ph => ph.soLineId).filter(Boolean);
        if (lineIds.length)
          th(await supabase.from("sales_order_line_items").update({ invoiced: true, invoice_id: inv.id, ready: false }).in("id", lineIds));
        const allBilled = phases.every(ph => ph.invoiceId);
        if (allBilled && p.salesOrderId)
          th(await supabase.from("sales_orders").update({ status: "invoiced", invoice_id: inv.id }).eq("id", p.salesOrderId));
        setDb(d => ({
          ...d,
          invoices: [...d.invoices, inv],
          proposals: d.proposals.map(x => x.id === p.id ? { ...x, phases } : x),
          salesOrders: d.salesOrders.map(s => s.id !== p.salesOrderId ? s : {
            ...s, ...(allBilled ? { status: "invoiced", invoiceId: inv.id } : {}),
            lineItems: (s.lineItems || []).map(li => lineIds.includes(li.id) ? { ...li, invoiced: true, invoiceId: inv.id, ready: false } : li),
          }),
        }));
        if (p.salesOrderId) await reconcileJobTask(p.salesOrderId);
        return inv;
      } catch (e) { return fail(e); }
    },

    // Wipe all business data. Keeps settings, team, and machine rates; resets counters.
    async clearAllData() {
      try {
        await wipe(dbRef.current.org.id);
        await reload();
        return true;
      } catch (e) { return fail(e); }
    },

    // Replace everything with the legacy sample dataset.
    async loadSampleData() {
      try {
        const orgId = dbRef.current.org.id;
        await wipe(orgId);
        const sample = sampleData();
        th(await supabase.from("settings").upsert({ org_id: orgId, data: sample.settings }, { onConflict: "org_id" }));
        th(await supabase.from("contacts").insert(sample.contacts.map(A.contactToRow)));
        th(await supabase.from("catalog_items").insert(sample.catalog.map(A.catalogToRow)));
        await reload();
        return true;
      } catch (e) { return fail(e); }
    },

    // Import a legacy JSON backup (Settings → Export Backup in ledger.html).
    // Replaces ALL current data. Old random-slug ids are remapped to fresh
    // uuids with every cross-reference (customer, quote→SO→invoice chain)
    // preserved — including dangling refs, which stay dangling like before.
    async importBackup(data) {
      try {
        if (!data || typeof data !== "object" || !data.settings || !Array.isArray(data.contacts))
          throw new Error("That file doesn't look like a Ledger backup (missing settings/contacts).");
        const arr = k => Array.isArray(data[k]) ? data[k] : [];
        const map = new Map();
        const nid = old => { if (!old) return ""; if (!map.has(old)) map.set(old, uid()); return map.get(old); };
        const remapItems = items => (items || []).map(it => ({ ...it, id: uid() }));

        const contacts = arr("contacts").map(c => ({ ...c, id: nid(c.id) }));
        const contactPeople = arr("contactPeople").map(p => ({ ...p, id: nid(p.id), contactId: nid(p.contactId) }));
        // Preferred people (migration 034) point at people, who get new ids too.
        contacts.forEach(c => ["prefInvoicePersonId", "prefProposalPersonId", "prefRemitPersonId"].forEach(k => { if (c[k]) c[k] = nid(c[k]); }));
        const catalog = arr("catalog").map(c => ({ ...c, id: nid(c.id) }));
        const quotes = arr("quotes").map(q => ({ ...q, id: nid(q.id), customerId: nid(q.customerId), salesOrderId: q.salesOrderId ? nid(q.salesOrderId) : undefined, lineItems: remapItems(q.lineItems) }));
        const sos = arr("salesOrders").map(s => ({ ...s, id: nid(s.id), quoteId: nid(s.quoteId), customerId: nid(s.customerId), invoiceId: s.invoiceId ? nid(s.invoiceId) : undefined, lineItems: remapItems(s.lineItems) }));
        const invoices = arr("invoices").map(i => ({ ...i, id: nid(i.id), salesOrderId: nid(i.salesOrderId), quoteId: nid(i.quoteId), customerId: nid(i.customerId), lineItems: remapItems(i.lineItems), payments: (i.payments || []).map(p => ({ ...p, id: uid() })) }));
        const bills = arr("bills").map(b => ({ ...b, id: nid(b.id), vendorId: nid(b.vendorId), payments: (b.payments || []).map(p => ({ ...p, id: uid() })) }));
        const expenses = arr("expenses").map(e => ({ ...e, id: uid() }));
        const jobCosts = arr("jobCosts").filter(c => c.salesOrderId).map(c => ({ ...c, id: uid(), salesOrderId: nid(c.salesOrderId) }));

        const orgId = dbRef.current.org.id;
        await wipe(orgId);

        const ins = async (table, rows) => { if (rows.length) th(await supabase.from(table).insert(rows)); };
        await ins("contacts", contacts.map(A.contactToRow));
        await ins("contact_people", contactPeople.map(A.personToRow));
        await ins("catalog_items", catalog.map(A.catalogToRow));
        await ins("quotes", quotes.map(A.quoteToRow));
        await ins("sales_orders", sos.map(A.soToRow));
        await ins("invoices", invoices.map(A.invoiceToRow));
        await ins("quote_line_items", quotes.flatMap(q => A.lineItemsToRows(q.lineItems, "quote_id", q.id)));
        await ins("sales_order_line_items", sos.flatMap(s => A.lineItemsToRows(s.lineItems, "sales_order_id", s.id)));
        await ins("invoice_line_items", invoices.flatMap(i => A.lineItemsToRows(i.lineItems, "invoice_id", i.id)));
        await ins("payments", [
          ...invoices.flatMap(i => i.payments.map(p => A.paymentToRow(p, "invoice", i.id))),
          ...bills.flatMap(b => b.payments.map(p => A.paymentToRow(p, "bill", b.id))),
        ]);
        await ins("bills", bills.map(A.billToRow));
        await ins("expenses", expenses.map(A.expenseToRow));
        await ins("job_costs", jobCosts.map(A.jobCostToRow));
        await ins("journal_entries", arr("journalEntries").map(j => A.journalEntryToRow({ ...j, id: uid(), lines: (j.lines || []).map(l => ({ ...l, id: uid() })) })));
        // The chart is reference data (kept by wipe, like machine rates); a
        // backup that carries one only adds the numbers not already on file.
        const have = new Set(dbRef.current.accounts.map(a => String(a.number)));
        await ins("accounts", arr("accounts").filter(a => !have.has(String(a.number))).map(a => A.accountToRow({ ...a, id: uid() })));

        const { counters, ...settingsData } = { ...defaultSettings(), ...data.settings };
        th(await supabase.from("settings").upsert({ org_id: orgId, data: settingsData }, { onConflict: "org_id" }));
        th(await supabase.from("org_sequences").upsert(SEQ_TYPES.map(t => ({
          org_id: orgId, doc_type: t, next_value: Math.max(1, Number(counters?.[t]) || 1),
        }))));

        await reload();
        return true;
      } catch (e) { return fail(e); }
    },
  };

  return { db, loading, loadError, actions };
}

// Delete every business row for this org. Settings, team, and machine rates
// are left in place; counters reset by deletion (next claim starts back at 1).
async function wipe(orgId) {
  // Children first (payments have no FK; line items cascade from parents).
  for (const table of ["payments", "quote_line_items", "sales_order_line_items", "invoice_line_items",
    "card_statements", "job_costs", "service_reports", "quotes", "sales_orders", "invoices", "proposals", "contact_people", "bills", "expenses", "journal_entries", "bank_cleared_items", "bank_reconciliations",
    "contacts", "catalog_items", "org_sequences"]) {
    const { error } = await supabase.from(table).delete().eq("org_id", orgId);
    if (error) throw error;
  }
}
