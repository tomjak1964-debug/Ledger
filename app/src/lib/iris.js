// 1099s for the IRS's IRIS Taxpayer Portal (irs.gov/iris): the vendors a
// year's 1099 Vendor Report says met the limit, one row each, with the fields
// an IRIS 1099 form asks for — recipient TIN type and TIN, name, address split
// into street / city / state / ZIP, the box amount and our vendor ID as the
// account number. One file per form (NEC, MISC), as IRIS takes one form type
// per upload. The payer (TMJ) is chosen in the portal, so it isn't in the file.
//
// IRIS publishes its CSV templates only inside the portal, and they're strict
// about column order. These columns are named plainly so they can be pasted
// into the downloaded template; once the template's header row is known the
// order below can be made to match it exactly.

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

export const IRIS_COLUMNS = {
  nec: ["Tax Year", "Recipient TIN Type", "Recipient TIN", "Recipient Name", "Address Line 1", "Address Line 2", "City", "State", "ZIP Code", "Country", "Account Number", "Box 1 Nonemployee Compensation"],
  misc: ["Tax Year", "Recipient TIN Type", "Recipient TIN", "Recipient Name", "Address Line 1", "Address Line 2", "City", "State", "ZIP Code", "Country", "Account Number", "Amount (choose the box in IRIS)"],
};

// From vendor1099(db, year): the vendors at or over the limit, split by form,
// with what each still needs before it can be filed.
export function irisExport(report) {
  const out = { nec: [], misc: [], problems: [] };
  report.rows.filter(r => r.limitMet).forEach(r => {
    const v = r.vendor, form = v.ten99 === "misc" ? "misc" : "nec";
    const a = parseUSAddress(v.address), tin = tinOf(v.taxId);
    const issues = [];
    if (!String(v.taxId || "").trim()) issues.push("no Tax ID");
    else if (!tin.ok) issues.push("Tax ID isn't written as 12-3456789 (EIN) or 123-45-6789 (SSN)");
    if (!a.ok) issues.push("address needs a last line like \"City, ST 12345\"");
    if (issues.length) out.problems.push({ name: v.name, issues });
    out[form].push([report.year, tin.type, tin.digits, v.name, a.line1, a.line2, a.city, a.state, a.zip, "US", v.code || "", r.total.toFixed(2)]);
  });
  return out;
}

// RFC 4180: a field with a comma, quote or line break is quoted, quotes doubled.
export function toCSV(header, rows) {
  const q = x => { const s = String(x ?? ""); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [header, ...rows].map(r => r.map(q).join(",")).join("\r\n") + "\r\n";
}
