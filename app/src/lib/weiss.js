// Weiss Validation (TEMPORARY — migration 046, views/WeissValidation.jsx).
// The rules of ~/src/weiss-validation/weiss.py, without the I/O: which stations
// there are, what each one's result is, which photos it has, and when it is
// ready for its report. The page loads the rows; everything here is pure.

// The five validation photos, in report order (any of them may be missing —
// Tom doesn't always get every one; the report marks those "Not taken"): [slot, caption, short heading].
export const WEISS_PHOTOS = [
  ["overall", "Overall Panel", "Overall Panel"],
  ["panel_tag", "Panel Tag", "Panel Tag"],
  ["weiss_tag", "Weiss Validation Tag", "Weiss Tag"],
  ["him_ip", "HIM IP Screen", "HIM IP"],
  ["nameplate", "Motor Nameplate", "Motor Plate"],
];
export const WEISS_DEFAULT_BY = "Tom Jakuszanek";

// NEW / REUSE / TBD: set on the station once decided, else from the SO# column
// ("REUSE" → reuse, an SO number → new, blank → not known yet).
export function kindOf(st) {
  const k = String(st?.kind || "").toUpperCase();
  if (k === "NEW" || k === "REUSE") return k;
  const so = String(st?.so || "").trim();
  return so.toUpperCase() === "REUSE" ? "REUSE" : so ? "NEW" : "TBD";
}

// "2026-12-01 14:30" in local time, as weiss.py prints it.
export function fmtStamp(iso) {
  if (!iso) return "";
  const t = new Date(iso);
  if (isNaN(t)) return "";
  const p = n => String(n).padStart(2, "0");
  return `${t.getFullYear()}-${p(t.getMonth() + 1)}-${p(t.getDate())} ${p(t.getHours())}:${p(t.getMinutes())}`;
}

// Every station with its latest result (and the ones before it), its photos
// and whether it's ready for a report: a pass once all five photos are in, a
// fail straight away (its report gives the reason, with no photos).
export function weissRows(stations, results, photos) {
  return [...stations].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0) || a.station.localeCompare(b.station)).map((st, i) => {
    const mine = results.filter(r => r.station === st.station)
      .sort((a, b) => String(b.recordedAt).localeCompare(String(a.recordedAt)) || String(b.createdAt || "").localeCompare(String(a.createdAt || "")));
    const cur = mine[0] || null;
    const ph = Object.fromEntries(photos.filter(p => p.station === st.station).map(p => [p.slot, p]));
    const photoCount = WEISS_PHOTOS.filter(([k]) => ph[k]).length;
    const result = cur?.result || "";
    return {
      n: i + 1, id: st.id, station: st.station, so: st.so || "", wnaWdt: st.wnaWdt || "", kind: kindOf(st), kindSet: st.kind || "",
      result, current: cur, at: cur?.recordedAt || "", by: cur?.byName || "", notes: cur?.notes || "",
      history: mine.slice(1), photos: ph, photoCount,
      missing: WEISS_PHOTOS.filter(([k]) => !ph[k]).map(([, c]) => c),
      ready: result === "PASS" || result === "FAIL",
    };
  });
}

export function weissSummary(rows) {
  const pass = rows.filter(r => r.result === "PASS").length, fail = rows.filter(r => r.result === "FAIL").length;
  return { total: rows.length, pass, fail, done: pass + fail, todo: rows.length - pass - fail, reports: rows.filter(r => r.ready).length };
}

// A station by name or a unique leading part of it ("TD049M1"), as weiss.py finds them.
export function findStation(rows, name) {
  const key = String(name || "").trim().toUpperCase().replace(/\s+/g, "");
  const exact = rows.find(r => r.station === key);
  if (exact) return exact;
  const hits = rows.filter(r => r.station.startsWith(key));
  return hits.length === 1 ? hits[0] : null;
}

// weiss.py's data/results.json → what to add here: every recording (the earlier
// ones in history first, then the current one), the station's new/reuse when it
// was set, and each photo's file (relative to the Weiss Validation folder) and
// when it was taken. Its timestamps are local time without a zone.
export function parseResultsJson(json) {
  const data = typeof json === "string" ? JSON.parse(json) : json;
  const out = { results: [], kinds: {}, photos: [] };
  for (const [station, r] of Object.entries(data || {})) {
    for (const h of [...(r.history || []), r]) {
      const result = String(h?.result || "").toUpperCase();
      if (result !== "PASS" && result !== "FAIL") continue;
      out.results.push({ station, result, recordedAt: localIso(h.timestamp), byName: h.by || "", notes: h.notes || "" });
    }
    if (r.type && r.type !== "TBD") out.kinds[station] = String(r.type).toUpperCase();
    for (const [slot, p] of Object.entries(r.photos || {})) {
      if (WEISS_PHOTOS.some(([k]) => k === slot) && p?.file) out.photos.push({ station, slot, file: p.file, takenAt: p.taken ? localIso(p.taken) : null });
    }
  }
  return out;
}
// "2026-12-01T14:30:00" (no zone) read as this computer's local time.
function localIso(s) {
  if (!s) return new Date().toISOString();
  const t = new Date(/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : String(s).replace(" ", "T"));
  return isNaN(t) ? new Date().toISOString() : t.toISOString();
}

// The same recording already here? (Importing twice adds nothing.)
export const sameRecording = (a, b) => a.station === b.station && a.result === b.result
  && Math.abs(new Date(a.recordedAt) - new Date(b.recordedAt)) < 60000;

// Moving a station's photos to another station (a result saved on the wrong
// unit): which ones go, and which can't because the other station already has
// a photo in that slot (weiss_photos holds one per station and slot).
export function photoMove(photos, from, to) {
  const mine = photos.filter(p => p.station === from);
  const taken = new Set(photos.filter(p => p.station === to).map(p => p.slot));
  const caption = slot => WEISS_PHOTOS.find(([k]) => k === slot)?.[1] || slot;
  return { moves: mine.filter(p => !taken.has(p.slot)), clashes: mine.filter(p => taken.has(p.slot)).map(p => caption(p.slot)) };
}
