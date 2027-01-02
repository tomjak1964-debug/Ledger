// DB row (snake_case) ↔ app shape (camelCase, CLAUDE.md §5) adapters.
// The app shape is kept byte-for-byte compatible with the legacy localStorage
// version so the calc core and views run unchanged, and JSON backups
// export/import in the same format.
//
// Empty-string ids become null on the way in — uuid columns reject "".
const idOrNull = v => (v ? v : null);
const dateOrNull = v => (v ? v : null);
const num = v => Number(v) || 0;

/* ---- contacts ---- */
// terms null means "use the company default" — an empty box has to stay empty
// on the way to the database, not become a 0-day term.
const intOrNull = v => (v === "" || v == null ? null : Math.trunc(Number(v)) || 0);
export const contactToRow = c => ({ id: c.id, type: c.type, name: c.name ?? "", contact: c.contact ?? "", email: c.email ?? "", phone: c.phone ?? "", address: c.address ?? "", code: c.code ?? "", lat: c.lat === "" || c.lat == null ? null : Number(c.lat), lng: c.lng === "" || c.lng == null ? null : Number(c.lng), terms: intOrNull(c.terms), discount_pct: num(c.discountPct), discount_days: num(c.discountDays), remit_name: c.remitName ?? "", remit_phone: c.remitPhone ?? "", remit_email: c.remitEmail ?? "", remit_address: c.remitAddress ?? "", tax_id: c.taxId ?? "", sales_account: c.salesAccount ?? "", expense_account: c.expenseAccount ?? "", ten99: c.ten99 ?? "", active: c.active !== false,
  pref_invoice_person: c.prefInvoicePersonId || null, pref_proposal_person: c.prefProposalPersonId || null, pref_remit_person: c.prefRemitPersonId || null });
export const contactFromRow = r => ({ id: r.id, type: r.type, name: r.name, contact: r.contact, email: r.email, phone: r.phone, address: r.address, code: r.code || "", lat: r.lat ?? null, lng: r.lng ?? null, terms: r.terms ?? "", discountPct: num(r.discount_pct), discountDays: num(r.discount_days), remitName: r.remit_name || "", remitPhone: r.remit_phone || "", remitEmail: r.remit_email || "", remitAddress: r.remit_address || "", taxId: r.tax_id || "", salesAccount: r.sales_account || "", expenseAccount: r.expense_account || "", ten99: r.ten99 || "", active: r.active !== false,
  prefInvoicePersonId: r.pref_invoice_person || "", prefProposalPersonId: r.pref_proposal_person || "", prefRemitPersonId: r.pref_remit_person || "" });

/* ---- catalog ---- */
export const catalogToRow = c => ({ id: c.id, description: c.desc ?? "", unit: c.unit ?? "", unit_price: num(c.unitPrice) });
export const catalogFromRow = r => ({ id: r.id, desc: r.description, unit: r.unit, unitPrice: num(r.unit_price) });

/* ---- line items (shared by quotes / SOs / invoices) ---- */
export const lineItemsToRows = (items, parentKey, parentId) =>
  (items || []).map((it, i) => ({ id: it.id, [parentKey]: parentId, description: it.desc ?? "", qty: num(it.qty), unit: it.unit ?? "", unit_price: num(it.unitPrice), sort: i }));
export const lineItemFromRow = r => ({ id: r.id, desc: r.description, qty: num(r.qty), unit: r.unit, unitPrice: num(r.unit_price) });

// SO line items carry per-line invoiced tracking (migration 006) on top of the
// shared line-item shape. quote/invoice line tables have no such columns, so
// these mappers stay SO-only.
export const soLineItemsToRows = (items, parentId) =>
  (items || []).map((it, i) => ({ id: it.id, sales_order_id: parentId, description: it.desc ?? "", qty: num(it.qty), unit: it.unit ?? "", unit_price: num(it.unitPrice), sort: i, invoiced: !!it.invoiced, invoice_id: idOrNull(it.invoiceId), ready: !!it.ready, closed: !!it.closed }));
export const soLineItemFromRow = r => ({ ...lineItemFromRow(r), invoiced: !!r.invoiced, invoiceId: r.invoice_id || "", ready: !!r.ready, closed: !!r.closed });

/* ---- audit log (deletion tracking) ---- */
export const auditFromRow = r => ({ id: r.id, userEmail: r.user_email || "", action: r.action, entityType: r.entity_type, entityNumber: r.entity_number || "", detail: r.detail || "", createdAt: r.created_at });

/* ---- attachments ---- */
export const attachmentFromRow = r => ({ id: r.id, parentType: r.parent_type, parentId: r.parent_id, path: r.path, filename: r.filename || "", size: Number(r.size) || 0, contentType: r.content_type || "", uploadedBy: r.uploaded_by || "", createdAt: r.created_at });

/* ---- tasks ---- */
export const taskFromRow = r => ({ id: r.id, type: r.type, status: r.status, salesOrderId: r.sales_order_id || "", title: r.title || "", detail: r.detail || "", createdBy: r.created_by || "", doneBy: r.done_by || "", createdAt: r.created_at, doneAt: r.done_at || "" });
export const taskToRow = t => ({ id: t.id, type: t.type || "create_invoice", status: t.status || "open", sales_order_id: idOrNull(t.salesOrderId), title: t.title ?? "", detail: t.detail ?? "", created_by: t.createdBy ?? "" });

/* ---- time tracking ---- */
export const timeCategoryFromRow = r => ({ id: r.id, name: r.name, rate: num(r.rate), costRate: num(r.cost_rate), active: r.active !== false, sort: num(r.sort) });
export const timeCategoryToRow = c => ({ id: c.id, name: c.name ?? "", rate: num(c.rate), cost_rate: num(c.costRate), active: c.active !== false, sort: num(c.sort) });
export const timeEntryFromRow = r => ({ id: r.id, userEmail: r.user_email || "", salesOrderId: r.sales_order_id || "", categoryId: r.category_id || "", date: r.date || "", hours: num(r.hours), rate: num(r.rate), cost: num(r.cost), description: r.description || "", invoiceId: r.invoice_id || "", approved: !!r.approved, approvedBy: r.approved_by || "", serviceReportId: r.service_report_id || "" });
export const timeEntryToRow = e => ({ id: e.id, user_email: e.userEmail ?? "", sales_order_id: idOrNull(e.salesOrderId), category_id: idOrNull(e.categoryId), date: dateOrNull(e.date), hours: num(e.hours), rate: num(e.rate), cost: num(e.cost), description: e.description ?? "", invoice_id: idOrNull(e.invoiceId), approved: !!e.approved, approved_by: e.approvedBy ?? "",
  ...(e.serviceReportId ? { service_report_id: e.serviceReportId } : {}) });
// Service reports (migration 029). Their hours are time entries pointing back.
const servicePart = p => ({ id: p.id || crypto.randomUUID(), desc: p.desc ?? "", qty: num(p.qty), unitPrice: num(p.unitPrice), bill: !!p.bill, ...(p.soLineId ? { soLineId: p.soLineId } : {}) });
export const serviceReportToRow = s => ({ id: s.id, number: s.number ?? "", sales_order_id: idOrNull(s.salesOrderId), date: dateOrNull(s.date), user_email: s.userEmail ?? "",
  problem: s.problem ?? "", work_performed: s.workPerformed ?? "", follow_up: s.followUp ?? "", parts: (s.parts || []).map(servicePart) });
export const serviceReportFromRow = r => ({ id: r.id, number: r.number || "", salesOrderId: r.sales_order_id || "", date: r.date || "", userEmail: r.user_email || "",
  problem: r.problem || "", workPerformed: r.work_performed || "", followUp: r.follow_up || "", parts: (Array.isArray(r.parts) ? r.parts : []).map(servicePart), createdAt: r.created_at });

/* ---- payments ---- */
export const paymentToRow = (p, parentType, parentId) => ({ id: p.id, parent_type: parentType, parent_id: parentId, amount: num(p.amount), discount: num(p.discount), date: dateOrNull(p.date), method: p.method ?? "", ref: p.ref ?? "", cash_account: p.cashAccount ?? "" });
export const paymentFromRow = r => ({ id: r.id, amount: num(r.amount), discount: num(r.discount), date: r.date || "", method: r.method, ref: r.ref || "", cashAccount: r.cash_account || "" });

/* ---- quotes ---- */
export const quoteToRow = q => ({
  id: q.id, number: q.number, customer_id: idOrNull(q.customerId), date: dateOrNull(q.date),
  expiry_date: dateOrNull(q.expiryDate), status: q.status, po_number: q.poNumber ?? "",
  tax_rate: num(q.taxRate), notes: q.notes ?? "", sales_order_id: idOrNull(q.salesOrderId),
  job_number: q.jobNumber ?? "", description: q.description ?? "",   // migration 044
  contact_name: q.contactName ?? "", contact_person_id: idOrNull(q.contactPersonId),   // migration 045
});
export const quoteFromRow = (r, items) => ({
  id: r.id, number: r.number, customerId: r.customer_id || "", date: r.date || "",
  expiryDate: r.expiry_date || "", status: r.status, poNumber: r.po_number,
  taxRate: num(r.tax_rate), notes: r.notes, ...(r.sales_order_id ? { salesOrderId: r.sales_order_id } : {}),
  jobNumber: r.job_number || "", description: r.description || "",
  contactName: r.contact_name || "", contactPersonId: r.contact_person_id || "",
  lineItems: items || [],
});

/* ---- sales orders ---- */
export const soToRow = s => ({
  id: s.id, number: s.number, quote_id: idOrNull(s.quoteId), customer_id: idOrNull(s.customerId),
  po_number: s.poNumber ?? "", date: dateOrNull(s.date), status: s.status,
  tax_rate: num(s.taxRate), invoice_id: idOrNull(s.invoiceId),
  // migration 028 — the job this SO is
  job_number: s.jobNumber ?? "", description: s.description ?? "", specs: s.specs || {}, budget: s.budget || [],
});
export const soFromRow = (r, items) => ({
  id: r.id, number: r.number, quoteId: r.quote_id || "", customerId: r.customer_id || "",
  poNumber: r.po_number, date: r.date || "", status: r.status, taxRate: num(r.tax_rate),
  ...(r.invoice_id ? { invoiceId: r.invoice_id } : {}), lineItems: items || [],
  jobNumber: r.job_number || "", description: r.description || "", specs: r.specs || {}, budget: Array.isArray(r.budget) ? r.budget : [],
});

/* ---- invoices ---- */
export const invoiceToRow = i => ({
  id: i.id, number: i.number, kind: i.kind === "credit" ? "credit" : "invoice", sales_order_id: idOrNull(i.salesOrderId), quote_id: idOrNull(i.quoteId),
  customer_id: idOrNull(i.customerId), po_number: i.poNumber ?? "", date: dateOrNull(i.date),
  due_date: dateOrNull(i.dueDate), tax_rate: num(i.taxRate), notes: i.notes ?? "",
  proposal_id: idOrNull(i.proposalId), contact_person_id: idOrNull(i.contactPersonId), printed: !!i.printed,
  income_account: i.incomeAccount ?? "",
});
export const invoiceFromRow = (r, items, payments) => ({
  id: r.id, number: r.number, kind: r.kind || "invoice", salesOrderId: r.sales_order_id || "", quoteId: r.quote_id || "",
  customerId: r.customer_id || "", poNumber: r.po_number, date: r.date || "", dueDate: r.due_date || "",
  taxRate: num(r.tax_rate), notes: r.notes || "", proposalId: r.proposal_id || "",
  contactPersonId: r.contact_person_id || "", printed: !!r.printed, lineItems: items || [], payments: payments || [],
  incomeAccount: r.income_account || "",
});

/* ---- contact people ---- */
export const personToRow = p => ({ id: p.id, contact_id: p.contactId, name: p.name ?? "", title: p.title ?? "", email: p.email ?? "", phone: p.phone ?? "", prefix: p.prefix ?? "" });
export const personFromRow = r => ({ id: r.id, contactId: r.contact_id, name: r.name, title: r.title, email: r.email, phone: r.phone, prefix: r.prefix || "" });

/* ---- machine types (costing rates) ---- */
export const machineTypeToRow = m => ({
  id: m.id, name: m.name ?? "", eng_base: num(m.engBase), camera_rate: num(m.cameraRate),
  panel_budget: num(m.panelBudget), io_first: num(m.ioFirst), io_addl: num(m.ioAddl),
  dn_checkout: num(m.dnCheckout), dn_material: num(m.dnMaterial), field_wiring: num(m.fieldWiring),
  runoff: num(m.runoff), remote_hmi: num(m.remoteHmi), sort: num(m.sort),
  torque_rate: num(m.torqueRate), io_link_rate: num(m.ioLinkRate), remote_sonic: num(m.remoteSonic),
  hardware_design: num(m.hardwareDesign), hmi_rate: num(m.hmiRate),
});
export const machineTypeFromRow = r => ({
  id: r.id, name: r.name, engBase: num(r.eng_base), cameraRate: num(r.camera_rate),
  panelBudget: num(r.panel_budget), ioFirst: num(r.io_first), ioAddl: num(r.io_addl),
  dnCheckout: num(r.dn_checkout), dnMaterial: num(r.dn_material), fieldWiring: num(r.field_wiring),
  runoff: num(r.runoff), remoteHmi: num(r.remote_hmi), sort: num(r.sort),
  torqueRate: num(r.torque_rate), ioLinkRate: num(r.io_link_rate), remoteSonic: num(r.remote_sonic),
  hardwareDesign: num(r.hardware_design), hmiRate: num(r.hmi_rate),
});

/* ---- proposals ---- */
export const proposalToRow = p => ({
  id: p.id, number: p.number, kind: p.kind || "machine", rev: Number(p.rev) || 0,
  customer_id: idOrNull(p.customerId), contact_person_id: idOrNull(p.contactPersonId),
  date: dateOrNull(p.date), status: p.status, job_number: p.jobNumber ?? "", description: p.description ?? "",
  location: p.location ?? "", machine_type_id: idOrNull(p.machineTypeId), specs: p.specs || {},
  pricing: p.pricing || {}, phases: p.phases || [], notes: p.notes ?? "", po_number: p.poNumber ?? "",
  sales_order_id: idOrNull(p.salesOrderId), contact_name: p.contactName ?? "",
});
export const proposalFromRow = r => ({
  id: r.id, number: r.number, kind: r.kind || "machine", rev: Number(r.rev) || 0,
  customerId: r.customer_id || "", contactPersonId: r.contact_person_id || "",
  contactName: r.contact_name || "", date: r.date || "", status: r.status, jobNumber: r.job_number, description: r.description,
  location: r.location, machineTypeId: r.machine_type_id || "", specs: r.specs || {},
  pricing: r.pricing || {}, phases: r.phases || [], notes: r.notes, poNumber: r.po_number,
  salesOrderId: r.sales_order_id || "",
});

/* ---- bills ---- */
export const billToRow = b => ({
  id: b.id, number: b.number, vendor_id: idOrNull(b.vendorId), date: dateOrNull(b.date),
  due_date: dateOrNull(b.dueDate), amount: num(b.amount), ref: b.ref ?? "", notes: b.notes ?? "",
  sales_order_id: idOrNull(b.salesOrderId), purchase_order_id: idOrNull(b.purchaseOrderId),
  expense_account: b.expenseAccount ?? "", cost_category: b.costCategory ?? "", lines: b.lines || [],
});
export const billFromRow = (r, payments) => ({
  id: r.id, number: r.number, vendorId: r.vendor_id || "", date: r.date || "", dueDate: r.due_date || "",
  amount: num(r.amount), ref: r.ref, notes: r.notes, salesOrderId: r.sales_order_id || "",
  purchaseOrderId: r.purchase_order_id || "", payments: payments || [], expenseAccount: r.expense_account || "",
  costCategory: r.cost_category || "", lines: Array.isArray(r.lines) ? r.lines : [],
  // Approval (migration 050) — set only by an admin, through actions.approveBill; billToRow never sends it.
  approvedAt: r.approved_at || "", approvedBy: r.approved_by || "",
});

/* ---- purchase orders ---- */
export const poToRow = p => ({
  id: p.id, number: p.number, vendor_id: idOrNull(p.vendorId), date: dateOrNull(p.date),
  expected_date: dateOrNull(p.expectedDate), status: p.status, tax_rate: num(p.taxRate),
  notes: p.notes ?? "", sales_order_id: idOrNull(p.salesOrderId),
});
export const poFromRow = (r, items) => ({
  id: r.id, number: r.number, vendorId: r.vendor_id || "", date: r.date || "", expectedDate: r.expected_date || "",
  status: r.status, taxRate: num(r.tax_rate), notes: r.notes || "", salesOrderId: r.sales_order_id || "",
  lineItems: items || [],
});

/* ---- expenses ---- */
export const expenseToRow = e => ({ id: e.id, date: dateOrNull(e.date), category: e.category ?? "", vendor: e.vendor ?? "", amount: num(e.amount), method: e.method ?? "", notes: e.notes ?? "", sales_order_id: idOrNull(e.salesOrderId), account: e.account ?? "", cash_account: e.cashAccount ?? "", cost_category: e.costCategory ?? "" });
export const expenseFromRow = r => ({ id: r.id, date: r.date || "", category: r.category, vendor: r.vendor, amount: num(r.amount), method: r.method, notes: r.notes, salesOrderId: r.sales_order_id || "", account: r.account || "", cashAccount: r.cash_account || "", costCategory: r.cost_category || "" });

/* ---- chart of accounts ---- */
export const accountToRow = a => ({ id: a.id, number: String(a.number ?? "").trim(), name: a.name ?? "", type: a.type ?? "Expenses", active: a.active !== false, sort: num(a.sort) });
export const accountFromRow = r => ({ id: r.id, number: String(r.number ?? ""), name: r.name || "", type: r.type || "Expenses", active: r.active !== false, sort: num(r.sort) });

// Manual journal entries (migration 025). Lines ride along as jsonb:
// [{ id, account, desc, debit, credit }] — account is a chart number as text.
// A line may also name a job and a job-cost category (salesOrderId,
// costCategory) so a reallocation lands in Job Costing; both are optional.
const journalLine = l => ({ id: l.id || crypto.randomUUID(), account: String(l.account ?? "").trim(), desc: l.desc ?? "", debit: num(l.debit), credit: num(l.credit),
  ...(l.salesOrderId ? { salesOrderId: l.salesOrderId, costCategory: l.costCategory || "" } : {}),
  ...(l.assetId ? { assetId: l.assetId } : {}) });   // depreciation lines name their fixed asset (migration 048)
// Job costs booked by hand (migration 028).
export const jobCostToRow = c => ({ id: c.id, sales_order_id: c.salesOrderId, date: dateOrNull(c.date), category: c.category || "other", description: c.description ?? "", hours: num(c.hours), amount: num(c.amount), source: c.source || "manual" });
export const jobCostFromRow = r => ({ id: r.id, salesOrderId: r.sales_order_id, date: r.date || "", category: r.category || "other", description: r.description || "", hours: num(r.hours), amount: num(r.amount), source: r.source || "manual" });
export const journalEntryToRow = j => ({ id: j.id, number: j.number ?? "", date: j.date, ref: j.ref ?? "", memo: j.memo ?? "", lines: (j.lines || []).map(journalLine) });
// Bank reconciliation (migration 027).
export const reconToRow = r => ({ id: r.id, account: String(r.account ?? ""), statement_date: dateOrNull(r.statementDate), statement_balance: num(r.statementBalance), status: r.status || "open", notes: r.notes ?? "", finished_at: r.finishedAt || null });
export const reconFromRow = r => ({ id: r.id, account: String(r.account || ""), statementDate: r.statement_date || "", statementBalance: num(r.statement_balance), status: r.status || "open", notes: r.notes || "", finishedAt: r.finished_at || null, createdAt: r.created_at });
export const clearedToRow = c => ({ id: c.id, reconciliation_id: c.reconciliationId, account: String(c.account ?? ""), item_key: c.itemKey, item_date: dateOrNull(c.itemDate), amount: num(c.amount) });
export const clearedFromRow = r => ({ id: r.id, reconciliationId: r.reconciliation_id, account: String(r.account || ""), itemKey: r.item_key, itemDate: r.item_date || "", amount: num(r.amount) });
export const journalEntryFromRow = r => ({ id: r.id, number: r.number || "", date: r.date, ref: r.ref || "", memo: r.memo || "", lines: (Array.isArray(r.lines) ? r.lines : []).map(journalLine) });

// Credit card statements (migration 031). lines: [{ id, date, desc, amount,
// kind, use, account, expenseId }] — amount as the card prints it.
const cardLine = l => ({ id: l.id || crypto.randomUUID(), date: l.date || "", desc: l.desc ?? "", amount: num(l.amount), kind: l.kind || "charge",
  use: l.use || "", account: String(l.account ?? ""), ...(l.expenseId ? { expenseId: l.expenseId } : {}),
  // A charge recorded as a vendor's bill payment (paid by card) instead of an expense.
  ...(l.vendorId ? { vendorId: l.vendorId, billId: l.billId || "", billRef: l.billRef || "" } : {}),
  ...(l.paymentId ? { paymentId: l.paymentId } : {}), ...(l.newBillId ? { newBillId: l.newBillId } : {}) });
// Recurring invoices and bills (migration 043).
export const recurringFromRow = r => ({ id: r.id, kind: r.kind, name: r.name || "", partyId: r.party_id || "", every: r.every || "month",
  nextDate: r.next_date || "", endDate: r.end_date || "", active: r.active !== false, template: r.template || {},
  lastDocId: r.last_doc_id || "", lastRun: r.last_run || "" });
export const recurringToRow = r => ({ id: r.id, kind: r.kind, name: r.name ?? "", party_id: idOrNull(r.partyId), every: r.every || "month",
  next_date: dateOrNull(r.nextDate), end_date: dateOrNull(r.endDate), active: r.active !== false, template: r.template || {},
  last_doc_id: idOrNull(r.lastDocId), last_run: dateOrNull(r.lastRun) });

// Line of credit statements (migration 042).
const loanLine = l => ({ id: l.id || crypto.randomUUID(), date: l.date || "", postDate: l.postDate || "", desc: l.desc ?? "", amount: num(l.amount), kind: l.kind || "",
  ...(l.entryId ? { entryId: l.entryId, linked: !!l.linked } : {}) });
export const loanStatementFromRow = r => ({ id: r.id, loanAccount: String(r.loan_account || ""), loanName: r.loan_name || "", closingDate: r.closing_date || "",
  periodFrom: r.period_from || "", previousBalance: r.previous_balance == null ? null : num(r.previous_balance), newBalance: r.new_balance == null ? null : num(r.new_balance),
  lines: (Array.isArray(r.lines) ? r.lines : []).map(loanLine), chargesEntryId: r.charges_entry_id || "", createdAt: r.created_at });
export const loanStatementToRow = s => ({ id: s.id, loan_account: String(s.loanAccount), loan_name: s.loanName ?? "", closing_date: dateOrNull(s.closingDate),
  period_from: dateOrNull(s.periodFrom), previous_balance: s.previousBalance == null || s.previousBalance === "" ? null : num(s.previousBalance),
  new_balance: s.newBalance == null || s.newBalance === "" ? null : num(s.newBalance), lines: (s.lines || []).map(loanLine), charges_entry_id: idOrNull(s.chargesEntryId) });
export const cardStatementToRow = s => ({ id: s.id, card_account: String(s.cardAccount), card_name: s.cardName ?? "", closing_date: dateOrNull(s.closingDate),
  period_from: dateOrNull(s.periodFrom), previous_balance: s.previousBalance == null || s.previousBalance === "" ? null : num(s.previousBalance),
  new_balance: s.newBalance == null || s.newBalance === "" ? null : num(s.newBalance), business_total: num(s.businessTotal), personal_total: num(s.personalTotal),
  lines: (s.lines || []).map(cardLine), draw_entry_id: idOrNull(s.drawEntryId), opening_entry_id: idOrNull(s.openingEntryId) });
export const cardStatementFromRow = r => ({ id: r.id, cardAccount: String(r.card_account || ""), cardName: r.card_name || "", closingDate: r.closing_date || "",
  periodFrom: r.period_from || "", previousBalance: r.previous_balance == null ? null : num(r.previous_balance), newBalance: r.new_balance == null ? null : num(r.new_balance),
  businessTotal: num(r.business_total), personalTotal: num(r.personal_total), lines: (Array.isArray(r.lines) ? r.lines : []).map(cardLine),
  drawEntryId: r.draw_entry_id || "", openingEntryId: r.opening_entry_id || "", createdAt: r.created_at });

// Fixed asset register (migration 048).
export const fixedAssetFromRow = r => ({ id: r.id, name: r.name || "", category: r.category || "", serial: r.serial || "", notes: r.notes || "",
  acquired: r.acquired || "", inService: r.in_service || "", cost: num(r.cost), salvage: num(r.salvage), businessUsePct: r.business_use_pct == null ? 100 : num(r.business_use_pct),
  method: r.method || "sl", lifeMonths: Number(r.life_months) || 0, assetAccount: String(r.asset_account || ""), accumAccount: String(r.accum_account || ""),
  expenseAccount: String(r.expense_account || ""), disposed: r.disposed || "", disposalPrice: r.disposal_price == null ? null : num(r.disposal_price),
  taxMethod: r.tax_method || "", taxDepreciation: r.tax_depreciation || {}, sourceDoc: r.source_doc || "" });
export const fixedAssetToRow = a => ({ id: a.id, name: a.name ?? "", category: a.category ?? "", serial: a.serial ?? "", notes: a.notes ?? "",
  acquired: dateOrNull(a.acquired), in_service: dateOrNull(a.inService), cost: num(a.cost), salvage: num(a.salvage),
  business_use_pct: a.businessUsePct === "" || a.businessUsePct == null ? 100 : num(a.businessUsePct), method: a.method || "sl",
  life_months: Math.max(0, Math.round(Number(a.lifeMonths) || 0)), asset_account: String(a.assetAccount ?? ""), accum_account: String(a.accumAccount ?? ""),
  expense_account: String(a.expenseAccount ?? ""), disposed: dateOrNull(a.disposed), disposal_price: a.disposalPrice === "" || a.disposalPrice == null ? null : num(a.disposalPrice),
  tax_method: a.taxMethod ?? "", tax_depreciation: a.taxDepreciation || {}, source_doc: a.sourceDoc ?? "" });

// Budgets (migration 049): twelve monthly amounts per account per fiscal year.
export const budgetFromRow = r => ({ id: r.id, year: Number(r.year), account: String(r.account || ""),
  months: Array.from({ length: 12 }, (_, i) => num((r.months || [])[i])), notes: r.notes || "" });
export const budgetToRow = b => ({ id: b.id, year: Number(b.year), account: String(b.account), months: Array.from({ length: 12 }, (_, i) => num((b.months || [])[i])), notes: b.notes ?? "" });
