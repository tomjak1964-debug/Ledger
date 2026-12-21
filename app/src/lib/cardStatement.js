// Reading a credit card statement into charges, credits and payments.
//
// The same approach as the bank statement reader (lib/bankStatement.js) with
// the card's point of view: a charge is what the card is owed (positive), a
// credit or a payment takes it down (negative). A .csv download is read by its
// headings — one signed Amount column (Amex: charges positive), or Debit /
// Credit (Citi) — and a PDF or pasted text line by line: a line that starts
// with a date (or two: sale and post date) and ends in an amount is a
// transaction, a minus sign or a "Payments / Credits" section makes it a
// credit. Everything comes back for review; nothing is posted from here.
import { pdfLines, textLines } from "./lineup.js";
import { parseDate, findPeriod, looksLikeCsv, csvRows } from "./bankStatement.js";
import { uid } from "./helpers.js";

export async function readCardFile(file) {
  if (/\.pdf$/i.test(file.name)) return { kind: "text", lines: await pdfLines(await file.arrayBuffer()) };
  const text = await file.text();
  if (/\.csv$/i.test(file.name) || looksLikeCsv(text)) return { kind: "csv", text };
  return { kind: "text", lines: textLines(text) };
}
export const readCardPaste = text => (looksLikeCsv(text) ? { kind: "csv", text } : { kind: "text", lines: textLines(text) });

// "$1,234.56" "-$12.00" "12.00-" "(12.00)" → number
const money = s => {
  const t = String(s ?? "").trim();
  const m = t.replace(/[$,\s]/g, "").match(/^\(?(-)?(\d+\.\d{2})(-)?\)?$/);
  if (!m) return null;
  const v = Number(m[2]);
  return m[1] || m[3] || /^\(/.test(t) ? -v : v;
};
const PAYMENT = /\b(payment|autopay|auto-pay|thank you|pymt|online pmt|ach pmt)\b/i;
export const kindOf = (desc, amount) => (amount < 0 ? (PAYMENT.test(desc) ? "payment" : "credit") : "charge");

// What the books' lock stops a statement posting, before Post is pressed.
// Business charges post on their own date (as expenses / bill payments) and
// personal ones together on the closing date (owner draws), so a statement that
// carries a few days from a locked month is blocked only by business charges
// dated in it — or by a closing date that is itself locked.
// → { lock, closingLocked, lines: [business lines on or before lock], total }
export function lockedLines(st, lock) {
  if (!lock || !st) return { lock: lock || "", closingLocked: false, lines: [], total: 0 };
  const lines = (st.lines || []).filter(l => l.use === "business" && l.date && l.date <= lock)
    .sort((a, b) => a.date.localeCompare(b.date));
  const total = Math.round(lines.reduce((t, l) => t + (Number(l.amount) || 0), 0) * 100) / 100;
  return { lock, closingLocked: !!(st.closingDate && st.closingDate <= lock), lines, total };
}
const md = d => (d ? `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}` : "");
const usd = n => "$" + (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
// The message when posting is refused, naming what's blocked and the two ways out.
export function lockedMessage(st, lock) {
  const L = lockedLines(st, lock);
  const through = new Date(lock + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  if (L.closingLocked) return `The books are locked through ${through} and this statement closes ${md(st.closingDate)} — move the lock date back (Month-End Close, or Settings → Accounts) to post it.`;
  if (!L.lines.length) return "";
  const list = L.lines.map(l => `${md(l.date)} ${l.desc} ${usd(l.amount)}`).join("; ");
  return `The books are locked through ${through}, and ${L.lines.length} charge${L.lines.length === 1 ? "" : "s"} marked Business ${L.lines.length === 1 ? "is" : "are"} dated on or before it (${usd(L.total)}): ${list}. `
    + `Mark ${L.lines.length === 1 ? "it" : "them"} Personal if ${L.lines.length === 1 ? "it is" : "they are"} (personal charges post on the closing date), or move the lock date back to post ${L.lines.length === 1 ? "it" : "them"} into that month and lock again after.`;
}

// A transaction month later than the closing month belongs to the year before
// (a Jan 20 statement listing Dec 28 charges).
function fixYear(date, closing) {
  if (!date || !closing) return date;
  return date > closing ? String(Number(date.slice(0, 4)) - 1) + date.slice(4) : date;
}

const CLOSING = /(?:statement\s+)?closing\s+date[:\s]*([A-Za-z]{3,9}\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}\/\d{1,2}\/\d{2,4})/i;
// Chase prints both ends of the period on one line — the closing date is the second.
const OPEN_CLOSE = /opening\s*\/\s*closing\s+date[:\s]*(\d{1,2}\/\d{1,2}\/\d{2,4})\s*-\s*(\d{1,2}\/\d{1,2}\/\d{2,4})/i;
const NEW_BAL = /new\s+balance[^\d$-]*(-?\$?[\d,]+\.\d{2})/i;
const PREV_BAL = /previous\s+balance[^\d$-]*(-?\$?[\d,]+\.\d{2})/i;
const SECTION_CREDIT = /\b(payments?|credits?)\b/i;
const SECTION_CHARGE = /\b(purchases?|new\s+charges|charges|fees?|interest\s+charged|transactions)\b/i;
// A statement's own totals — "Total fees for this period", "Total New Charges" — not
// a merchant that happens to be called Total ("TOTAL WINE AND MORE").
const NOISE = /\b(sub)?total\s+(fees|interest|new\s+charges|charges|payments|credits|purchases|for|amount|due)\b|\b(balance|minimum payment|credit limit|available credit|page \d|account ending|payment due)\b/i;
// A charge in another currency: Citi prints the merchant on the dated line and
// "300.00 CANADIAN DOLLAR $211.97" — foreign amount, currency, US dollars — under it.
const FX = /^([\d,]+\.\d{2})\s+([A-Z][A-Z .]+?)\s+(\$[\d,]+\.\d{2})$/;
const DATE = String.raw`(\d{1,2}[\/-]\d{1,2}(?:[\/-]\d{2,4})?\*?|[A-Za-z]{3}\.?\s+\d{1,2})`;
const ROW = new RegExp(String.raw`^${DATE}(?:\s+${DATE})?\s+(.*?)\s+(\(?-?\$?[\d,]+\.\d{2}-?\)?)$`);
// "276700 02/20 …" or run together, "27670003/19 …" — the shortest run of
// digits that leaves an MM/DD date behind.
export const MARGIN_CODE = /^\d{5,}?(?:\s+(?=\d{1,2}[\/-]\d{1,2}\b)|(?=\d{2}[\/-]\d{2}\b))/;
// A dated line, whatever follows the amount: "12/29 12/29 OPENAI … $20.00 5% on gas …… +$0.00".
const DATED = new RegExp(String.raw`^${DATE}(?:\s+${DATE})?\s+(.+)$`);
const AMOUNT_TOKEN = /(^|\s)(\(?[-+]?\$?[\d,]+\.\d{2}-?\)?)(?=\s|$)/g;

// A statement printed in two columns (Citi's page 3: transactions on the left,
// the Costco rewards panel on the right) comes out of the PDF with both on one
// row, so the transaction's amount is not the last on the line. The first
// dollar amount after the description is the transaction's; anything after it
// belongs to the other column. A statement that prints amounts without a "$"
// still reads as before — the last amount on the line.
export function splitRow(ln) {
  const strict = ln.match(ROW);
  const m = ln.match(DATED);
  if (!m) return null;
  const rest = m[3];
  const toks = [...rest.matchAll(AMOUNT_TOKEN)].map(t => ({ str: t[2], at: t.index + t[1].length }));
  // Nothing but the dates and the amount: the description was printed around
  // the row (see wrapped() in parseCardText).
  if (toks.length === 1 && toks[0].at === 0 && rest.trim() === toks[0].str) return { d1: m[1], d2: m[2], desc: "", amount: toks[0].str.replace(/^\+/, "") };
  const dollar = toks.find(t => t.str.includes("$") && t.at > 0);
  if (dollar) return { d1: m[1], d2: m[2], desc: rest.slice(0, dollar.at).trim(), amount: dollar.str.replace(/^\+/, "") };
  if (strict) return { d1: strict[1], d2: strict[2], desc: strict[3], amount: strict[4] };
  return null;
}

// Text rows (PDF or pasted) → statement.
export function parseCardText(lines, { year } = {}) {
  let closingDate = "", newBalance = null, previousBalance = null;
  const fy = year || new Date().getFullYear();
  for (const raw of lines) {
    const ln = raw.replace(/\s+/g, " ").trim();
    const oc = ln.match(OPEN_CLOSE); if (oc && !closingDate) closingDate = parseDate(oc[2], fy);
    const c = !oc && ln.match(CLOSING); if (c && !closingDate) closingDate = parseDate(c[1].replace(/\./, ""), fy);
    const nb = ln.match(NEW_BAL); if (nb && newBalance == null) newBalance = money(nb[1]);
    const pb = ln.match(PREV_BAL); if (pb && previousBalance == null) previousBalance = money(pb[1]);
  }
  const period = findPeriod(lines);
  if (!closingDate && period) closingDate = period.to;
  const y = closingDate ? Number(closingDate.slice(0, 4)) : fy;
  const out = [];
  let creditSection = false;
  const norm = raw => String(raw || "").replace(/\s+/g, " ").trim();
  // A line that can carry part of a wrapped description: words, no amount, no
  // date to start it, not a heading, not a bare margin number.
  const textOnly = ln => !!ln && /[A-Za-z]/.test(ln) && !/\d\.\d{2}\b/.test(ln) && !DATED.test(ln)
    && !SECTION_CREDIT.test(ln) && !SECTION_CHARGE.test(ln) && !NOISE.test(ln) && !/^\d+$/.test(ln);
  const used = new Set();   // lines taken into a wrapped description
  lines.forEach((raw, i) => {
    if (used.has(i)) return;
    // A page's margin control number (Citi's "276700") can land on the same row
    // as a transaction, ahead of its date — it isn't part of the transaction.
    let ln = raw.replace(/\s+/g, " ").trim().replace(MARGIN_CODE, "");
    if (!ln) return;
    // A dated line with no amount, and the foreign-currency line under it: the
    // US-dollar figure is the charge, the foreign amount goes in the description.
    const fx = !/\d\.\d{2}\b/.test(ln) && DATED.test(ln) && norm(lines[i + 1]).match(FX);
    if (fx) { ln = `${ln} (${fx[1]} ${fx[2].trim()}) ${fx[3]}`; used.add(i + 1); }
    // A dated line with no amount and its amount on the undated line under it:
    // Citi prints a Costco membership renewal as "11/01 Costco Annual Membership
    // Renewal 1-800-…" then "COSTCO *ANNUAL RENEWAL 800-… WA $130.00". Read as
    // one charge (it was missed, leaving the statement $130 out of balance).
    const below = !fx && !/\d\.\d{2}\b/.test(ln) && DATED.test(ln) && norm(lines[i + 1]).replace(MARGIN_CODE, "");
    if (below && !DATED.test(below) && /\$[\d,]+\.\d{2}-?\)?$/.test(below) && !NOISE.test(below)
      && !SECTION_CREDIT.test(below.replace(/\$.*$/, "")) && !SECTION_CHARGE.test(below.replace(/\$.*$/, ""))) {
      ln = `${ln} ${below}`; used.add(i + 1);
    }
    const m = splitRow(ln);
    if (!m) {
      // A heading: "Payments and Other Credits" turns what follows into credits,
      // "Purchases" / "New Charges" / "Fees" back into charges.
      if (!/\d\.\d{2}\b/.test(ln)) {
        if (SECTION_CREDIT.test(ln) && !SECTION_CHARGE.test(ln.replace(SECTION_CREDIT, ""))) creditSection = true;
        else if (SECTION_CHARGE.test(ln)) creditSection = false;
      }
      return;
    }
    let desc = m.desc.replace(/\s+/g, " ").trim();
    // Citi wraps a long merchant name around the row — "POWERHOUSE GENERATOR"
    // above, "01/27 01/28 $275.00", "POWERHOUSEGENMI" below. With nothing
    // between the dates and the amount, the text lines either side are it.
    if (!desc) {
      const above = norm(lines[i - 1]), below = norm(lines[i + 1]);
      const parts = [];
      if (textOnly(above) && !used.has(i - 1)) parts.push(above);
      if (textOnly(below)) { parts.push(below); used.add(i + 1); }
      desc = parts.join(" ");
    }
    if (NOISE.test(desc) && !/interest|fee/i.test(desc)) return;
    let amount = money(m.amount);
    if (amount == null || Math.abs(amount) < 0.005) return;
    if (creditSection && amount > 0) amount = -amount;
    const date = fixYear(parseDate(m.d1.replace(/[.*]/g, ""), y), closingDate);
    if (!date) return;
    out.push({ id: uid(), date, desc, amount, kind: kindOf(desc, amount) });
  });
  return { closingDate, periodFrom: period?.from || "", previousBalance, newBalance, lines: out };
}

// A .csv download → statement. Charges come out positive whichever way the
// card company signs them.
export function parseCardCsv(text, { year } = {}) {
  const rows = csvRows(text);
  if (!rows.length) return { closingDate: "", periodFrom: "", previousBalance: null, newBalance: null, lines: [] };
  const head = rows[0].map(h => h.toLowerCase().trim());
  const col = (...names) => head.findIndex(h => names.some(n => h === n || h.includes(n)));
  const cDate = col("transaction date", "trans. date", "date"), cDesc = col("description", "merchant", "payee", "name", "details"),
    cAmt = head.findIndex(h => h === "amount" || h.startsWith("amount")), cDebit = col("debit", "charge"), cCredit = col("credit", "payment");
  const y = year || new Date().getFullYear();
  let lines = [];
  for (const r of rows.slice(1)) {
    const date = parseDate(r[cDate] || "", y);
    let amount = null;
    if (cAmt >= 0 && money(r[cAmt]) != null) amount = money(r[cAmt]);
    else {
      const d = cDebit >= 0 ? money(r[cDebit]) : null, c = cCredit >= 0 ? money(r[cCredit]) : null;
      if (d) amount = Math.abs(d); else if (c) amount = -Math.abs(c);
    }
    if (!date || amount == null || Math.abs(amount) < 0.005) continue;
    const desc = (cDesc >= 0 ? r[cDesc] : r.filter((_, i) => i !== cDate && i !== cAmt).join(" ")).replace(/\s+/g, " ").trim();
    lines.push({ id: uid(), date, desc, amount });
  }
  // Some cards export purchases as negatives; if payments are the only
  // positives, the whole file is the other way round.
  if (cAmt >= 0) {
    const nonPay = lines.filter(l => !PAYMENT.test(l.desc));
    if (nonPay.filter(l => l.amount < 0).length > nonPay.filter(l => l.amount > 0).length) lines = lines.map(l => ({ ...l, amount: -l.amount }));
  }
  lines = lines.map(l => ({ ...l, kind: kindOf(l.desc, l.amount) })).sort((a, b) => a.date.localeCompare(b.date));
  const last = lines.length ? lines[lines.length - 1].date : "";
  return { closingDate: last, periodFrom: lines[0]?.date || "", previousBalance: null, newBalance: null, lines };
}

export const parseCardStatement = (src, opts) => (src.kind === "csv" ? parseCardCsv(src.text, opts) : parseCardText(src.lines, opts));

// "COSTCO WHSE #1234 TROY MI" and "COSTCO WHSE #0567" are the same merchant:
// the words before the first number or store marker, up to three of them.
export function merchantKey(desc) {
  const words = String(desc || "").toUpperCase().replace(/[*#].*$/, " ").replace(/\d.*$/, " ").replace(/[^A-Z&' ]/g, " ").split(/\s+/).filter(Boolean);
  return words.slice(0, 3).join(" ");
}

// How each merchant was treated on earlier statements, newest first wins:
// { [merchantKey]: { use, account, vendorId } }.
export function learnedChoices(statements) {
  const out = {};
  [...(statements || [])].sort((a, b) => String(a.closingDate).localeCompare(String(b.closingDate))).forEach(st =>
    (st.lines || []).forEach(l => {
      if (l.kind === "payment" || !l.use || l.use === "skip") return;
      const k = merchantKey(l.desc);
      if (k) out[k] = { use: l.use, account: l.use === "business" ? l.account || "" : "", vendorId: l.use === "business" ? l.vendorId || "" : "" };
    }));
  return out;
}

// A statement's lines with a first guess at each: payments skipped (they're
// the bank side), everything else as that merchant went last time, else
// undecided so it has to be picked.
export function suggest(lines, learned) {
  return lines.map(l => {
    if (l.kind === "payment") return { ...l, use: "skip", account: "" };
    const was = learned[merchantKey(l.desc)];
    return { ...l, use: was?.use || "", account: was?.account || "", ...(was?.vendorId && Number(l.amount) > 0 ? { vendorId: was.vendorId, billId: "", billRef: String(l.date || "").slice(2).replace(/-/g, "") } : {}) };
  });
}

export function statementTotals(lines) {
  const sum = (f) => Math.round(lines.filter(f).reduce((t, l) => t + Number(l.amount), 0) * 100) / 100;
  return {
    business: sum(l => l.use === "business"),
    personal: sum(l => l.use === "personal"),
    payments: sum(l => l.kind === "payment"),
    undecided: lines.filter(l => l.kind !== "payment" && !l.use).length,
    // A charge paid to a vendor's bill can lean on the vendor's usual expense account.
    noAccount: lines.filter(l => l.use === "business" && !l.account && !l.vendorId).length,
  };
}
