// A report as a real document, not a picture of the screen: text and tables
// drawn with jsPDF + autotable from the report's own tables, with the
// letterhead and the report's title / date / filter at the head of every page,
// column headings repeated on each page, and a footer with the print date and
// "Page n of m". Wide reports (more than eight columns) go landscape.
//
// It reads whatever the report shows (views/Reports.jsx wraps each in a ref):
// stat tiles become a summary strip, each table a table, under its card's
// heading when that differs from the report's title. Cells keep the screen's
// alignment, indent and weight — amounts right-aligned, lines indented under
// their heading, totals and subtotals bold, a shaded subtotal row shaded — and on-screen controls (.no-print, buttons,
// inputs) are left out.
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { fmtDate, todayISO } from "./helpers.js";

const NAVY = [19, 35, 59], GREY = [237, 240, 244], MUTED = [91, 107, 128];

async function logo() {
  try {
    const blob = await (await fetch("/tmj-logo.png")).blob();
    const url = await new Promise((res, rej) => { const fr = new FileReader(); fr.onload = () => res(fr.result); fr.onerror = rej; fr.readAsDataURL(blob); });
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    return { url, ratio: img.naturalWidth / img.naturalHeight };
  } catch { return null; }
}

// A cell's words without its on-screen controls; line breaks kept.
function textOf(el) {
  const c = el.cloneNode(true);
  c.querySelectorAll(".no-print, .sort-ind, button, input, select, svg").forEach(n => n.remove());
  c.querySelectorAll("br").forEach(n => n.replaceWith("\n"));
  c.querySelectorAll("div").forEach(n => n.insertAdjacentText("beforebegin", "\n"));
  return c.textContent.split("\n").map(l => l.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
}

const isWide = tables => tables.some(t => Math.max(...[...t.rows].slice(0, 3).map(r => [...r.cells].reduce((n, c) => n + (c.colSpan || 1), 0)), 0) > 8);
const visibleIn = el => !el.closest(".no-print");
const M = 40, TOP = 118, BOTTOM = 52;

// One report's content drawn into `doc` from the current page on: stat tiles as a summary strip, then each table
// under its card heading. ctx carries the title / subtitle / filter the page header shows, the logo and the
// company lines, and the set of pages whose header is already drawn.
function drawReport(doc, root, ctx) {
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const tables = [...root.querySelectorAll("table")].filter(visibleIn);
  const wide = ctx.wide;
  const header = () => {
    const pg = doc.getCurrentPageInfo().pageNumber;
    if (ctx.drawn.has(pg)) return;
    ctx.drawn.add(pg);
    let x = M;
    if (ctx.mark) { const h = 40, w = h * ctx.mark.ratio; doc.addImage(ctx.mark.url, "PNG", M, 30, w, h); x = M + w + 12; }
    doc.setTextColor(...NAVY).setFont("helvetica", "bold").setFontSize(11).text(ctx.company, x, 42);
    doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...MUTED).text(ctx.coLines.join("  ·  "), x, 55, { maxWidth: W / 2 - 20 });
    doc.setTextColor(...NAVY).setFont("helvetica", "bold").setFontSize(16).text(ctx.title || "Report", W - M, 44, { align: "right" });
    doc.setFont("helvetica", "normal").setFontSize(9).setTextColor(...MUTED);
    [ctx.subtitle, ctx.filter].filter(Boolean).forEach((t, i) => doc.text(t, W - M, 58 + i * 12, { align: "right" }));
    doc.setDrawColor(...NAVY).setLineWidth(1.2).line(M, TOP - 22, W - M, TOP - 22);
  };
  header();
  let y = TOP;

  // Stat tiles: a summary strip.
  const stats = [...root.querySelectorAll(".stat")].filter(visibleIn)
    .map(s => [textOf(s.querySelector(".lbl") || s), textOf(s.querySelector(".val") || s), s.querySelector(".meta") ? textOf(s.querySelector(".meta")) : ""]);
  if (stats.length) {
    autoTable(doc, {
      startY: y, margin: { top: TOP, bottom: BOTTOM, left: M, right: M }, theme: "plain",
      head: [stats.map(s => s[0].toUpperCase())], body: [stats.map(s => s[1]), stats.map(s => s[2])],
      styles: { fontSize: 9, cellPadding: { top: 3, bottom: 3, left: 6, right: 6 }, textColor: NAVY },
      headStyles: { fontSize: 7.5, textColor: MUTED, fontStyle: "bold", fillColor: GREY },
      didParseCell: d => { if (d.section === "body" && d.row.index === 0) { d.cell.styles.fontSize = 12; d.cell.styles.fontStyle = "bold"; } if (d.section === "body" && d.row.index === 1) { d.cell.styles.fontSize = 7.5; d.cell.styles.textColor = MUTED; } },
      didDrawPage: header,
    });
    y = doc.lastAutoTable.finalY + 16;
  }

  if (!tables.length) {
    const empty = [...root.querySelectorAll(".empty .big, .empty")].filter(visibleIn)[0];
    doc.setFont("helvetica", "normal").setFontSize(10).setTextColor(...MUTED).text(empty ? textOf(empty) : "Nothing to report for this selection.", M, y + 10);
  }

  for (const table of tables) {
    const head = table.closest(".card")?.querySelector(".card-head h3");
    const heading = head ? textOf(head) : "";
    if (heading && heading.toLowerCase() !== String(ctx.title || "").toLowerCase()) {
      if (y > H - BOTTOM - 60) { doc.addPage(); header(); y = TOP; }
      doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(...NAVY).text(heading, M, y + 4);
      y += 12;
    }
    // Indented lines stay indented: a body cell padded further in than the
    // table's plainest cell (the P&L's lines under their heading, a detail line
    // under its group) keeps that step, scaled from screen px to the page.
    const padOf = el => (parseFloat(getComputedStyle(el).paddingLeft) || 0) + (parseFloat(getComputedStyle(el).textIndent) || 0);
    const bodyCells = [...table.tBodies].flatMap(b => [...b.rows].flatMap(r => [...r.cells]));
    const basePad = bodyCells.length ? Math.min(...bodyCells.map(padOf)) : 0;
    autoTable(doc, {
      html: table, startY: y, margin: { top: TOP, bottom: BOTTOM, left: M, right: M },
      theme: "striped", showHead: "everyPage",
      styles: { font: "helvetica", fontSize: wide ? 7.5 : 8.5, cellPadding: { top: 3.5, bottom: 3.5, left: 4, right: 4 }, textColor: [30, 41, 59], overflow: "linebreak", valign: "middle" },
      headStyles: { fillColor: NAVY, textColor: 255, fontStyle: "bold", fontSize: wide ? 7 : 7.5, valign: "bottom" },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      didParseCell: d => {
        const el = d.cell.raw;
        if (!(el instanceof Element)) return;
        d.cell.text = textOf(el).split("\n");
        const cs = getComputedStyle(el);
        if (el.classList.contains("num") || cs.textAlign === "right" || cs.textAlign === "end") d.cell.styles.halign = "right";
        else if (cs.textAlign === "center") d.cell.styles.halign = "center";
        // A cell can ask for a colour of its own (data-pdf-fill / data-pdf-text,
        // hex), the way the colour version of Aged Receivables marks its buckets.
        const hex = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
        if (el.dataset.pdfFill) d.cell.styles.fillColor = hex(el.dataset.pdfFill);
        if (el.dataset.pdfText) d.cell.styles.textColor = hex(el.dataset.pdfText);
        if (d.section === "body") {
          const extra = padOf(el) - basePad;
          if (extra > 1 && d.cell.styles.halign !== "right") d.cell.styles.cellPadding = { top: 3.5, bottom: 3.5, left: 4 + extra * 0.9, right: 4 };
          if ((parseInt(cs.fontWeight, 10) || 400) >= 600) d.cell.styles.fontStyle = "bold";
          const tr = el.parentElement;
          if (tr && (tr.style.background || tr.style.backgroundColor) && !el.dataset.pdfFill) d.cell.styles.fillColor = GREY;
          if (el.classList.contains("doc-id")) d.cell.styles.font = "courier";
        }
      },
      didDrawPage: header,
    });
    y = doc.lastAutoTable.finalY + 18;
  }
}

function footers(doc, company, from = 1) {
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const n = doc.getNumberOfPages();
  for (let i = from; i <= n; i++) {
    doc.setPage(i);
    doc.setDrawColor(200).setLineWidth(0.5).line(M, H - 36, W - M, H - 36);
    doc.setFont("helvetica", "normal").setFontSize(8).setTextColor(...MUTED);
    doc.text(company, M, H - 24);
    doc.text("Printed " + fmtDate(todayISO()), W / 2, H - 24, { align: "center" });
    doc.text(`Page ${i} of ${n}`, W - M, H - 24, { align: "right" });
  }
}

async function context(settings) {
  return { mark: await logo(), company: settings.company || "", drawn: new Set(),
    coLines: [...(settings.companyAddress || "").split("\n"), settings.companyPhone].map(s => (s || "").trim()).filter(Boolean) };
}

export async function reportPdf(root, { title, subtitle = "", filter = "", settings = {}, filename }) {
  const wide = isWide([...root.querySelectorAll("table")].filter(visibleIn));
  const doc = new jsPDF({ unit: "pt", format: "letter", orientation: wide ? "landscape" : "portrait" });
  const ctx = { ...(await context(settings)), title, subtitle, filter, wide };
  drawReport(doc, root, ctx);
  footers(doc, ctx.company);
  doc.setProperties({ title: title || "Report" });
  return { blob: doc.output("blob"), filename: filename || (title || "Report") + ".pdf" };
}

// Several reports as one document — the year-end package: a cover page listing what's inside with the page each
// starts on, then each report from a new page with its own title in the header. sections: [{ root, title,
// subtitle, filter }]. Landscape throughout if any report is wide.
export async function reportPackagePdf(sections, { title, subtitle = "", settings = {}, filename, note = "" }) {
  const wide = sections.some(s => isWide([...s.root.querySelectorAll("table")].filter(visibleIn)));
  const doc = new jsPDF({ unit: "pt", format: "letter", orientation: wide ? "landscape" : "portrait" });
  const base = await context(settings);
  const starts = [];
  sections.forEach((s, i) => {
    if (i > 0) doc.addPage();
    starts.push(doc.getCurrentPageInfo().pageNumber);
    drawReport(doc, s.root, { ...base, title: s.title, subtitle: s.subtitle || "", filter: s.filter || "", wide });
  });
  // The cover goes in front, so every report moves down a page.
  doc.insertPage(1);
  doc.setPage(1);
  const W = doc.internal.pageSize.getWidth();
  let y = 90;
  if (base.mark) { const h = 56, w = h * base.mark.ratio; doc.addImage(base.mark.url, "PNG", M, 60, w, h); y = 140; }
  doc.setTextColor(...NAVY).setFont("helvetica", "bold").setFontSize(22).text(title || "Report package", M, y + 20);
  doc.setFont("helvetica", "normal").setFontSize(12).setTextColor(...MUTED).text([base.company, subtitle].filter(Boolean).join("  ·  "), M, y + 40);
  if (base.coLines.length) doc.setFontSize(9).text(base.coLines.join("  ·  "), M, y + 56, { maxWidth: W - 2 * M });
  doc.setDrawColor(...NAVY).setLineWidth(1.2).line(M, y + 70, W - M, y + 70);
  doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(...NAVY).text("Contents", M, y + 94);
  doc.setFont("helvetica", "normal").setFontSize(10);
  sections.forEach((s, i) => {
    const yy = y + 114 + i * 17;
    doc.setTextColor(30, 41, 59).text(`${i + 1}.  ${s.title}${s.subtitle ? " — " + s.subtitle : ""}`, M + 6, yy);
    doc.setTextColor(...MUTED).text("page " + (starts[i] + 1), W - M, yy, { align: "right" });
  });
  if (note) doc.setFontSize(8.5).setTextColor(...MUTED).text(note, M, y + 134 + sections.length * 17, { maxWidth: W - 2 * M });
  footers(doc, base.company);
  doc.setProperties({ title: title || "Report package" });
  return { blob: doc.output("blob"), filename: filename || (title || "Report package") + ".pdf" };
}

// A report's tables as rows of the text on screen, for the package's Excel workbook: the heading row first,
// on-screen controls left out, a section's heading kept as a row of its own.
export function tableRows(root) {
  const out = [];
  [...root.querySelectorAll("table")].filter(visibleIn).forEach((t, n) => {
    if (n > 0) out.push([]);
    [...t.rows].forEach(r => out.push([...r.cells].flatMap(c => [textOf(c).replace(/\n/g, " · "), ...Array(Math.max(0, (c.colSpan || 1) - 1)).fill("")])));
  });
  return out;
}
