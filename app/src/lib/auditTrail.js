// Reading the audit trail (migration 047): the database records every insert, update and delete on the books;
// these turn its rows into what a person reads — which record, and what changed from what to what.

export const AUDIT_TABLES = {
  invoices: "Invoice", invoice_line_items: "Invoice line", payments: "Payment / receipt", bills: "Bill", expenses: "Expense",
  journal_entries: "Journal entry", accounts: "Account", bank_reconciliations: "Bank reconciliation",
  bank_cleared_items: "Cleared bank item", card_statements: "Card statement", loan_statements: "Loan statement",
  contacts: "Contact", settings: "Settings", org_members: "User access", recurring: "Recurring schedule",
  sales_orders: "Sales order", sales_order_line_items: "Sales order line", purchase_orders: "Purchase order",
};

// Fields that are bookkeeping of the row itself, not the business.
const NOISE = new Set(["id", "org_id", "user_id", "created_at", "updated_at"]);

// The name a person knows the record by.
export function recordLabel(row, db = {}) {
  const d = { ...(row.old_data || {}), ...(row.new_data || {}) };
  const find = (list, id) => (list || []).find(x => x.id === id);
  // An update only carries the changed fields, so look the record up in the books for its number.
  const live = id => find(db.invoices, id) || find(db.bills, id) || find(db.journalEntries, id) || find(db.salesOrders, id)
    || find(db.purchaseOrders, id) || find(db.contacts, id) || find(db.expenses, id);
  const cur = live(row.row_id) || {};
  const num = d.number || cur.number;
  switch (row.table_name) {
    case "invoices": case "bills": case "journal_entries": case "sales_orders": case "purchase_orders": case "card_statements": case "loan_statements":
      return num || d.ref || cur.ref || (d.closing_date || d.statement_date || "");
    case "invoice_line_items": { const inv = find(db.invoices, d.invoice_id); return (inv ? inv.number + " · " : "") + String(d.description || "").split("\n")[0].slice(0, 50); }
    case "sales_order_line_items": { const so = find(db.salesOrders, d.sales_order_id); return (so ? so.number + " · " : "") + String(d.description || "").split("\n")[0].slice(0, 50); }
    case "payments": {
      const parent = find(db.invoices, d.parent_id) || find(db.bills, d.parent_id);
      return [parent ? (parent.number || parent.ref) : "", d.ref ? "ref " + d.ref : "", d.amount != null ? "$" + Number(d.amount).toFixed(2) : ""].filter(Boolean).join(" · ");
    }
    case "expenses": return [d.vendor || cur.vendor, d.amount != null ? "$" + Number(d.amount).toFixed(2) : ""].filter(Boolean).join(" · ");
    case "accounts": return [d.number, d.name].filter(Boolean).join(" ");
    case "contacts": return d.name || cur.name || "";
    case "org_members": return d.email || "";
    case "bank_cleared_items": return d.item_key || "";
    default: return "";
  }
}

// Objects flattened to dotted paths (settings.data.accounts.lockDate), arrays kept whole.
function flatten(v, path, out, depth) {
  if (v && typeof v === "object" && !Array.isArray(v) && depth < 4) {
    Object.keys(v).forEach(k => flatten(v[k], path ? path + "." + k : k, out, depth + 1));
  } else out[path] = v;
  return out;
}
const show = v => {
  if (v == null || v === "") return "—";
  const s = typeof v === "object" ? JSON.stringify(v) : String(v);
  return s.length > 120 ? s.slice(0, 117) + "…" : s;
};

// What changed: [{ field, from, to }]. An insert lists what it was created with, a delete what was removed.
export function changesOf(row) {
  const o = flatten(row.old_data || {}, "", {}, 0), n = flatten(row.new_data || {}, "", {}, 0);
  const keys = [...new Set([...Object.keys(o), ...Object.keys(n)])].filter(k => !NOISE.has(k.split(".")[0]));
  return keys.filter(k => row.action !== "update" || JSON.stringify(o[k]) !== JSON.stringify(n[k]))
    .filter(k => row.action === "update" || (n[k] ?? o[k]) !== "" && (n[k] ?? o[k]) != null && JSON.stringify(n[k] ?? o[k]) !== "[]" && JSON.stringify(n[k] ?? o[k]) !== "{}")
    .map(k => ({ field: k, from: row.action === "insert" ? "" : show(o[k]), to: row.action === "delete" ? "" : show(n[k]) }));
}
