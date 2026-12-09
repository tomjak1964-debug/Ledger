// Saving a document to the user's computer under a name of its own, never
// "download" or a blob id. A browser set to ask where to save shows this name
// in the dialog; otherwise it lands in Downloads under it.
export function saveBlob(blob, filename) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

// Turn on-screen document pages into a PDF, one Letter page per element.
// fit: shrink an element that's taller than a page so it stays one page (the
// rate sheet, each half of a fixture proposal); otherwise a long element runs
// on over as many pages as it needs. html2canvas ships with jsPDF.
// `width` lays the element out at that many CSS px before it is drawn — a report
// on an iPad is narrower than the page, and its tables scroll sideways in their
// card, so drawn as shown the right-hand columns were cut off. The copy drawn is
// laid out as on a desktop (windowWidth), with nothing inside it scrolling or
// clipped; the page on screen isn't touched.
// footer: a line (the company's address) printed at the foot of every page
// with "Page n of m" beside it; the page's own .doc-foot is left out of the
// picture so it isn't there twice.
// bare: drop the element's own padding, shadow and frame in the copy, so the
// page margin is the only margin (a letter laid out at `width` px).
// keepWithNext: a selector (e.g. "h4, .keep-next") for headings that must not
// be the last thing on a page when a document runs on: a break that would fall
// between one and the first line after it moves up to just above the heading.
export async function pagesToPdf(elements, { filename, title, fit = true, margin = 0.5, width, footer, bare = false, keepWithNext } = {}) {
  const [{ jsPDF }, html2canvas] = await Promise.all([import("jspdf"), import("html2canvas").then(m => m.default)]);
  const pdf = new jsPDF({ unit: "in", format: "letter" });
  const FOOT = footer != null ? 0.35 : 0;
  const W = 8.5 - 2 * margin, H = 11 - 2 * margin - FOOT;
  let first = true;
  for (const el of elements) {
    let keep = [];   // [{ start, end }] in CSS px from the element's top
    const canvas = await html2canvas(el, { scale: 2, backgroundColor: "#ffffff", useCORS: true, logging: false,
      ignoreElements: n => !!n.classList?.contains("no-print") || (footer != null && !!n.classList?.contains("doc-foot")),
      windowWidth: Math.max(1280, (width || 0) + 160),
      onclone: (_doc, copy) => {
        if (width) { copy.style.width = width + "px"; copy.style.maxWidth = "none"; }
        if (bare) { copy.style.padding = "0"; copy.style.margin = "0"; copy.style.boxShadow = "none"; copy.style.borderRadius = "0"; }
        if (keepWithNext) keep = keepZones(copy, keepWithNext);
        [copy, ...copy.querySelectorAll("*")].forEach(n => {
          const cs = _doc.defaultView.getComputedStyle(n);
          if (cs.overflowX !== "visible" || cs.overflowY !== "visible") { n.style.overflow = "visible"; n.style.maxHeight = "none"; }
        });
      } });
    const img = canvas.toDataURL("image/jpeg", 0.92);
    const ratio = canvas.height / canvas.width;
    if (fit || W * ratio <= H) {
      const w = W * ratio > H ? H / ratio : W, h = w * ratio;
      if (!first) pdf.addPage();
      pdf.addImage(img, "JPEG", margin + (W - w) / 2, margin, w, h);
      first = false;
    } else {
      // Run on: slice the canvas into page-high strips, each ending on a clean
      // line — a blank band or a row's rule — so no row of text is cut in two.
      const sliceH = Math.floor(canvas.width * (H / W));
      const px = canvas.width / (keep.width || canvas.width);   // canvas px per CSS px
      const zones = keep.map(z => ({ start: Math.floor(z.start * px) - 2, end: Math.ceil(z.end * px) }));
      // A cut between a heading and its first line moves up above the heading
      // (repeatedly: a heading can follow another's lead-in line).
      const keepTogether = (y, cut) => {
        for (let i = 0; i < 6; i++) {
          const z = zones.find(z => z.start < cut && z.end > cut && z.start > y + sliceH * 0.3);
          if (!z) break;
          cut = z.start;
        }
        return cut;
      };
      const ctx = canvas.getContext("2d");
      const cleanCut = (from, to) => {
        // Search upward from `to` (at most the bottom sixth of the page) for a
        // pixel row of one colour.
        const top = Math.max(from + Math.floor(sliceH * 0.83), 0);
        if (to >= canvas.height) return canvas.height;
        // The middle of the width only: a card's border runs down both edges.
        const x0 = Math.floor(canvas.width * 0.04), cw = canvas.width - 2 * x0;
        const data = ctx.getImageData(x0, top, cw, to - top).data, w = cw * 4;
        for (let r = to - top - 1; r >= 0; r--) {
          const o = r * w, r0 = data[o], g0 = data[o + 1], b0 = data[o + 2];
          let same = true;
          for (let i = o; i < o + w; i += 16) if (Math.abs(data[i] - r0) + Math.abs(data[i + 1] - g0) + Math.abs(data[i + 2] - b0) > 24) { same = false; break; }
          if (same) return top + r + 1;
        }
        return to;
      };
      for (let y = 0, next; y < canvas.height; y = next) {
        next = keepTogether(y, cleanCut(y, Math.min(y + sliceH, canvas.height)));
        if (next <= y) next = Math.min(y + sliceH, canvas.height);
        const part = document.createElement("canvas");
        part.width = canvas.width; part.height = next - y;
        part.getContext("2d").drawImage(canvas, 0, y, canvas.width, part.height, 0, 0, canvas.width, part.height);
        if (!first) pdf.addPage();
        pdf.addImage(part.toDataURL("image/jpeg", 0.92), "JPEG", margin, margin, W, W * part.height / canvas.width);
        first = false;
      }
    }
  }
  if (footer != null) {
    const n = pdf.getNumberOfPages(), y = 11 - margin + 0.05;
    for (let i = 1; i <= n; i++) {
      pdf.setPage(i);
      pdf.setFont("helvetica", "normal"); pdf.setFontSize(8); pdf.setTextColor(120);
      if (footer) pdf.text(footer, 4.25, y, { align: "center" });
      pdf.text(`Page ${i} of ${n}`, 8.5 - margin, y, { align: "right" });
    }
  }
  if (title) pdf.setProperties({ title });
  return { blob: pdf.output("blob"), filename };
}

// Where each keep-with-next heading sits in the copy: from its top to the
// bottom of the first line after it (the first list item or table row of the
// next block, or at most two lines of a paragraph).
function keepZones(copy, selector) {
  const top = copy.getBoundingClientRect().top;
  const zones = [...copy.querySelectorAll(selector)].map(h => {
    const next = h.nextElementSibling;
    if (!next) return null;
    const hr = h.getBoundingClientRect(), nr = next.getBoundingClientRect();
    const first = next.querySelector("li, tr");
    const lh = parseFloat(next.ownerDocument.defaultView.getComputedStyle(next).lineHeight) || 20;
    const end = first ? first.getBoundingClientRect().bottom : Math.min(nr.bottom, nr.top + 2 * lh);
    return { start: hr.top - top, end: end - top };
  }).filter(Boolean);
  zones.width = copy.getBoundingClientRect().width;
  return zones;
}
