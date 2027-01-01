// 1099s for an e-file service (TaxBandits, Avalara 1099 / Track1099, Tax1099 …):
// the vendors a year's 1099 Vendor Report says met the limit, one row each,
// with what a 1099 needs — recipient TIN type and TIN, name, address split into
// street / city / state / ZIP, email (services can email the vendor's copy),
// our vendor ID as the account number, and the box amount. One file per form
// (NEC, MISC), as the services import one form type at a time. The payer (TMJ)
// is set up in the service, so it isn't in the file.
//
// The services take your own CSV and map its columns once (the mapping is
// saved for next year), so the headers are plain names rather than any one
// service's template.

// A US address typed as free text (Contacts' Address box) into its parts.
// The last line is "City, ST 12345" (comma optional, ZIP+4 allowed); lines
// above it are the street. A one-line "123 Main St, Troy, MI 48083" works too.
export function parseUSAddress(text) {
  const lines = String(text || "").split("\n").map(l => l.trim()).filter(Boolean);
  const out = { line1: "", line2: "", city: "", state: "", zip: "", ok: false };
  if (!lines.length) return out;
  const CSZ = /^(.+?)[,\s]+([A-Za-z]{2})\.?\s+(\d{5})(?:[-\s]?(\d{4}))?$/;
  const zipOf = m => m[3] + (m[4] ? "-" + m[4] : "");
  let m = lines.length > 1 && lines[lines.length - 1].match(CSZ);
  if (m) {
    const street = lines.slice(0, -1);
    return { line1: street[0], line2: street.slice(1).join(", "), city: m[1].replace(/,$/, "").trim(), state: m[2].toUpperCase(), zip: zipOf(m), ok: true };
  }
  // One line: street, city, ST ZIP
  const parts = lines.join(", ").split(",").map(s => s.trim()).filter(Boolean);
  if (parts.length >= 3) {
    const last = parts[parts.length - 1].match(/^([A-Za-z]{2})\.?\s+(\d{5})(?:[-\s]?(\d{4}))?$/);
    if (last) return { line1: parts[0], line2: parts.slice(1, -2).join(", "), city: parts[parts.length - 2], state: last[1].toUpperCase(),
      zip: last[2] + (last[3] ? "-" + last[3] : ""), ok: true };
  }
  if (parts.length >= 2) {
    m = parts.slice(1).join(", ").match(CSZ);
    if (m) return { line1: parts[0], line2: "", city: m[1].replace(/,$/, "").trim(), state: m[2].toUpperCase(), zip: zipOf(m), ok: true };
  }
  return { ...out, line1: lines[0], line2: lines.slice(1).join(", ") };
}

// A Tax ID as typed: 12-3456789 is an EIN, 123-45-6789 an SSN. Nine digits
// with no dashes can't be told apart, so the type is left blank and flagged.
export function tinOf(taxId) {
  const t = String(taxId || "").trim();
  const digits = t.replace(/\D/g, "");
  const type = /^\d{2}-\d{7}$/.test(t) ? "EIN" : /^\d{3}-\d{2}-\d{4}$/.test(t) ? "SSN" : "";
  return { type, digits: digits.length === 9 ? digits : "", ok: !!type && digits.length === 9 };
}

const BASE = ["Tax Year", "Recipient TIN Type", "Recipient TIN", "Recipient Name", "Address Line 1", "Address Line 2", "City", "State", "ZIP Code", "Country", "Recipient Email", "Account Number"];
export const TEN99_COLUMNS = {
  nec: [...BASE, "Box 1 Nonemployee Compensation"],
  misc: [...BASE, "Amount (map to its box, e.g. Box 1 Rents)"],
};

// From vendor1099(db, year): the vendors at or over the limit, split by form,
// with what each still needs before it can be filed.
export function ten99Export(report) {
  const out = { nec: [], misc: [], problems: [] };
  report.rows.filter(r => r.limitMet).forEach(r => {
    const v = r.vendor, form = v.ten99 === "misc" ? "misc" : "nec";
    const a = parseUSAddress(v.address), tin = tinOf(v.taxId);
    const issues = [];
    if (!String(v.taxId || "").trim()) issues.push("no Tax ID");
    else if (!tin.ok) issues.push("Tax ID isn't written as 12-3456789 (EIN) or 123-45-6789 (SSN)");
    if (!a.ok) issues.push("address needs a last line like \"City, ST 12345\"");
    if (issues.length) out.problems.push({ name: v.name, issues });
    out[form].push([report.year, tin.type, tin.digits, v.name, a.line1, a.line2, a.city, a.state, a.zip, "US", String(v.email || "").trim(), v.code || "", r.total.toFixed(2)]);
  });
  return out;
}

// RFC 4180: a field with a comma, quote or line break is quoted, quotes doubled.
export function toCSV(header, rows) {
  const q = x => { const s = String(x ?? ""); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [header, ...rows].map(r => r.map(q).join(",")).join("\r\n") + "\r\n";
}
