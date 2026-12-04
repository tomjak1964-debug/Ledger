// Weiss Validation (TEMPORARY): the two documents weiss.py prints, drawn with
// jsPDF so the text stays text. Same layout as its HTML:
//  - weissReportPdf: the 2-page validation report of a passed station — page 1
//    the station table, notes, the overall panel photo and the signature line;
//    page 2 the panel tag, Weiss tag, HIM IP screen and motor nameplate, 2 × 2.
//    Photos are optional: one not taken is marked "Not taken", and page 2 is
//    left out when none of its four were taken.
//  - weissChecklistPdf: the one-page landscape paper checklist, pre-filled with
//    what's done, to carry on the floor.
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { WEISS_PHOTOS, fmtStamp } from "./weiss.js";

const NAVY = [31, 56, 100], GREEN = [30, 123, 52], RED = [192, 0, 0], GREY = [85, 85, 85], LINE = [153, 153, 153];
const now = () => fmtStamp(new Date().toISOString());

function header(doc, title, sub, W, M, result = "PASS") {
  doc.setFont("helvetica", "bold"); doc.setFontSize(18); doc.setTextColor(...NAVY);
  doc.text(title, M, M + 0.25);
  doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(...GREY);
  doc.text(sub, M, M + 0.47);
  // PASS (green) or FAIL (red) badge, right
  const bw = 1.25, bh = 0.46, bx = W - M - bw, by = M + 0.04;
  doc.setFillColor(...(result === "FAIL" ? RED : GREEN)); doc.roundedRect(bx, by, bw, bh, 0.06, 0.06, "F");
  doc.setFont("helvetica", "bold"); doc.setFontSize(20); doc.setTextColor(255);
  doc.text(result, bx + bw / 2, by + bh / 2 + 0.1, { align: "center", charSpace: 0.03 });
  doc.setDrawColor(...NAVY); doc.setLineWidth(0.04); doc.line(M, M + 0.6, W - M, M + 0.6);
  doc.setTextColor(17);
  return M + 0.76;
}

// A photo in a grey frame, kept whole (contain), its caption under it; a
// photo that wasn't taken leaves the frame reading "Not taken".
function figure(doc, img, caption, x, y, w, h) {
  doc.setFillColor(244, 244, 244); doc.setDrawColor(...LINE); doc.setLineWidth(0.01);
  doc.rect(x, y, w, h, "FD");
  if (img?.dataUrl) {
    const r = Math.min(w / img.w, h / img.h), iw = img.w * r, ih = img.h * r;
    doc.addImage(img.dataUrl, "JPEG", x + (w - iw) / 2, y + (h - ih) / 2, iw, ih);
  } else {
    doc.setFont("helvetica", "italic"); doc.setFontSize(12); doc.setTextColor(140);
    doc.text("Not taken", x + w / 2, y + h / 2, { align: "center", baseline: "middle" });
  }
  doc.setFont("helvetica", "bold"); doc.setFontSize(10); doc.setTextColor(17);
  doc.text(caption, x, y + h + 0.17);
  if (img?.takenAt) {
    doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(102);
    doc.text(`Photo taken ${fmtStamp(img.takenAt)}`, x + w, y + h + 0.17, { align: "right" });
  }
}

// row: a weissRows() row. images: { slot: { dataUrl, w, h, takenAt } }.
// A failed station's report is the one page, with the reason for the fail
// where a pass has its overall panel photo, and no photos.
export function weissReportPdf(row, images = {}) {
  const failed = row.result === "FAIL";
  const doc = new jsPDF({ unit: "in", format: "letter" });
  const W = 8.5, H = 11, M = 0.5, CW = W - 2 * M;
  const cap = Object.fromEntries(WEISS_PHOTOS.map(([k, c]) => [k, c]));

  // ---- page 1
  let y = header(doc, "PowerFlex 755 Drive Validation Report", "Weiss Turntable / Trunnion Indexer", W, M, failed ? "FAIL" : "PASS");
  const rows = [
    ["Station / Unit #", row.station], ["SO#", row.so || "—"], ["WNA / WDT", row.wnaWdt || "—"], ["New / Reuse", row.kind],
    ["Drive", "Allen-Bradley PowerFlex 755"], ["Validation method", "Drive Tools"],
    ["Date / time validated", fmtStamp(row.at)], ["Validated by", row.by || ""],
  ];
  autoTable(doc, {
    startY: y, margin: { left: M, right: M }, body: rows, theme: "grid",
    styles: { font: "helvetica", fontSize: 10.5, textColor: 17, lineColor: LINE, lineWidth: 0.01, cellPadding: { top: 0.06, bottom: 0.06, left: 0.11, right: 0.11 } },
    columnStyles: { 0: { cellWidth: CW * 0.42, fillColor: [232, 237, 245], fontStyle: "bold" } },
  });
  y = doc.lastAutoTable.finalY + 0.12;
  const signY = H - M - 0.35;
  if (failed) {
    doc.setFont("helvetica", "bold"); doc.setFontSize(12); doc.setTextColor(...RED);
    doc.text("Reason for fail", M, y + 0.22);
    doc.setFont("helvetica", "normal"); doc.setFontSize(11); doc.setTextColor(17);
    const lines = doc.splitTextToSize(row.notes || "—", CW - 0.3);
    const bh = Math.min(signY - 0.75 - (y + 0.34), Math.max(1.2, 0.2 * lines.length + 0.3));
    doc.setDrawColor(...RED); doc.setLineWidth(0.015); doc.setFillColor(255, 244, 244);
    doc.rect(M, y + 0.34, CW, bh, "FD");
    doc.text(lines, M + 0.15, y + 0.34 + 0.3);
    signature(doc, row, M, CW, signY);
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(119);
    doc.text(`Generated ${now()}`, M, H - M + 0.15);
    return finish(doc, row);
  }
  if (row.notes) {
    doc.setFontSize(10); doc.setFont("helvetica", "bold");
    const lw = doc.getTextWidth("Notes: ");
    doc.text("Notes:", M, y + 0.12);
    doc.setFont("helvetica", "normal");
    const lines = doc.splitTextToSize(row.notes, CW - lw);
    doc.text(lines, M + lw, y + 0.12);
    y += 0.17 * lines.length + 0.06;
  }
  // The overall photo takes what's left above the signature line (5.2 in at most).
  const ph = Math.min(5.2, signY - 0.75 - (y + 0.1));
  figure(doc, images.overall, cap.overall, M, y + 0.1, CW, ph);
  signature(doc, row, M, CW, signY);

  // ---- page 2 (only when at least one of its photos was taken)
  const page2 = ["panel_tag", "weiss_tag", "him_ip", "nameplate"];
  if (!page2.some(k => images[k]?.dataUrl)) {
    doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(119);
    doc.text(`Generated ${now()}`, M, H - M + 0.15);
    return finish(doc, row);
  }
  doc.addPage();
  y = header(doc, `${row.station} — Validation Photos`, `${row.kind} · ${row.wnaWdt || "—"} · validated ${fmtStamp(row.at)}`, W, M);
  const gw = (CW - 0.16) / 2, gh = 4.05, gap = 0.36;
  [["panel_tag", 0, 0], ["weiss_tag", 1, 0], ["him_ip", 0, 1], ["nameplate", 1, 1]].forEach(([k, c, r]) =>
    figure(doc, images[k], cap[k], M + c * (gw + 0.16), y + r * (gh + gap), gw, gh));
  doc.setFont("helvetica", "normal"); doc.setFontSize(8); doc.setTextColor(119);
  doc.text(`Generated ${now()}`, M, H - M);

  return finish(doc, row);
}

function signature(doc, row, M, CW, signY) {
  doc.setDrawColor(51); doc.setLineWidth(0.01); doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(17);
  const sw = (CW - 2 * 0.42) / 3;
  ["Validated by: " + (row.by || ""), "Signature", "Date"].forEach((t, i) => {
    const x = M + i * (sw + 0.42);
    doc.line(x, signY, x + sw, signY); doc.text(t, x, signY + 0.17);
  });
}

// "TD049M2B02 Validation Report - 261201": the unit and the date it was validated (YYMMDD).
function finish(doc, row) {
  const yymmdd = fmtStamp(row.at).slice(2, 10).replace(/-/g, "");
  const filename = `${row.station} Validation Report - ${yymmdd}.pdf`;
  doc.setProperties({ title: filename.replace(/\.pdf$/, "") });
  return { blob: doc.output("blob"), filename };
}

// rows: weissRows(). One landscape page; ticks for what's recorded.
export function weissChecklistPdf(rows) {
  const doc = new jsPDF({ unit: "in", format: "letter", orientation: "landscape" });
  const W = 11, M = 0.35;
  const done = rows.filter(r => r.result).length;
  doc.setFont("helvetica", "bold"); doc.setFontSize(14); doc.setTextColor(...NAVY);
  doc.text("Weiss Turntable / Trunnion — PowerFlex 755 Drive Validation Checklist", M, M + 0.18);
  doc.setFont("helvetica", "normal"); doc.setFontSize(8.5); doc.setTextColor(68);
  doc.text("Validate with Drive Tools -> Pass/Fail -> if PASS take 5 photos: overall panel, panel tag, Weiss validation tag, HIM IP screen, motor nameplate.", M, M + 0.38);
  doc.text(`Printed ${now()} · ${done}/${rows.length} done`, W - M, M + 0.38, { align: "right" });

  const BOX = "box", head = [["#", "Station", "SO#", "WNA/WDT", "New/\nReuse", "Pass", "Fail", "Date / Time",
    ...WEISS_PHOTOS.map(([, , h]) => h.replace(" ", "\n")), "Notes"]];
  const body = rows.map(r => [r.n, r.station, r.so, r.wnaWdt, r.kind === "TBD" ? "N / R" : r.kind, BOX, BOX,
    r.result ? fmtStamp(r.at).slice(5) : "", ...WEISS_PHOTOS.map(() => BOX), r.notes || ""]);
  autoTable(doc, {
    startY: M + 0.48, margin: { left: M, right: M }, head, body, theme: "grid",
    styles: { font: "helvetica", fontSize: 9, textColor: 17, lineColor: [119, 119, 119], lineWidth: 0.008,
      cellPadding: { top: 0.03, bottom: 0.03, left: 0.05, right: 0.05 }, minCellHeight: 0.205, valign: "middle", overflow: "ellipsize" },
    headStyles: { fillColor: NAVY, textColor: 255, fontSize: 7.5, halign: "center", lineColor: [85, 85, 85] },
    alternateRowStyles: { fillColor: [241, 244, 249] },
    columnStyles: {
      0: { cellWidth: 0.25, halign: "right", textColor: 119, fontSize: 7.5 }, 1: { cellWidth: 1.15, fontStyle: "bold" },
      2: { cellWidth: 0.7 }, 3: { cellWidth: 1.15 }, 4: { cellWidth: 0.55, halign: "center", fontSize: 8 },
      5: { cellWidth: 0.42 }, 6: { cellWidth: 0.42 }, 7: { cellWidth: 0.95 },
      8: { cellWidth: 0.5 }, 9: { cellWidth: 0.5 }, 10: { cellWidth: 0.5 }, 11: { cellWidth: 0.5 }, 12: { cellWidth: 0.5 },
      13: { fontSize: 8, overflow: "linebreak" },
    },
    didParseCell: d => { if (d.section === "body" && d.cell.raw === BOX) d.cell.text = [""]; },
    // A box in each Pass / Fail / photo cell, ticked for what's done; a failed
    // station's photo cells read "—".
    didDrawCell: d => {
      if (d.section !== "body" || d.cell.raw !== BOX) return;
      const r = rows[d.row.index], col = d.column.index;
      const cx = d.cell.x + d.cell.width / 2, cy = d.cell.y + d.cell.height / 2, s = 0.12;
      if (col >= 8 && r.result === "FAIL") { doc.setDrawColor(119); doc.setLineWidth(0.012); doc.line(cx - 0.08, cy, cx + 0.08, cy); return; }
      const ticked = col === 5 ? r.result === "PASS" : col === 6 ? r.result === "FAIL" : !!r.photos[WEISS_PHOTOS[col - 8][0]];
      const color = col === 6 ? RED : r.result === "PASS" || col === 5 ? GREEN : [17, 17, 17];
      doc.setDrawColor(17); doc.setLineWidth(0.01); doc.rect(cx - s / 2, cy - s / 2, s, s);
      if (ticked) {
        doc.setDrawColor(...color); doc.setLineWidth(0.02);
        doc.lines([[0.035, 0.035], [0.06, -0.08]], cx - 0.045, cy + 0.0);
      }
    },
  });
  const filename = "Weiss Validation Checklist (printable).pdf";
  doc.setProperties({ title: filename.replace(/\.pdf$/, "") });
  return { blob: doc.output("blob"), filename };
}
