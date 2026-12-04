// Work → Weiss Validation (TEMPORARY — migration 046). The PowerFlex 755 drive
// validation on the Weiss turntables / trunnions at GM, as ~/src/weiss-validation
// (weiss.py) runs it: the stations, Pass / Fail stamped with the date and time,
// up to five photos on a pass (none is required), a 2-page report per passed
// station, the Excel checklist and the one-page paper checklist. A saved result
// can be edited (unit, result, date/time, by, notes — a new unit takes its
// photos along) or deleted (the last one on a station takes its photos too).
//
// Self-contained so it can come out cleanly: it reads and writes its own tables
// (weiss_*) straight through supabase rather than the store, and its photos sit
// in the attachments bucket under {org}/weiss/. Shown while
// settings.weissValidation isn't false (Settings → Defaults).
import { useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../lib/supabaseClient.js";
import { WEISS_PHOTOS, WEISS_DEFAULT_BY, weissRows, weissSummary, fmtStamp, parseResultsJson, sameRecording, photoMove } from "../lib/weiss.js";
import { preparePhoto } from "../lib/weissPhoto.js";
import { weissReportPdf, weissChecklistPdf } from "../lib/weissPdf.js";
import { downloadXlsx } from "../lib/excel.js";
import { Ico, ICONS, Field, Modal, Empty, SortTh, useTableSort } from "../components/ui.jsx";
import PdfView from "../components/PdfView.jsx";

const th = r => { if (r.error) throw r.error; return r.data; };
const stationFrom = r => ({ id: r.id, station: r.station, so: r.so, wnaWdt: r.wna_wdt, kind: r.kind, sort: r.sort });
const resultFrom = r => ({ id: r.id, station: r.station, result: r.result, recordedAt: r.recorded_at, byName: r.by_name, notes: r.notes, createdAt: r.created_at });
const photoFrom = r => ({ id: r.id, station: r.station, slot: r.slot, path: r.path, takenAt: r.taken_at, uploadedAt: r.uploaded_at });
// Each upload gets a file of its own ("5_nameplate_m4x2k1.jpg"): storage lets
// members add and delete files but not overwrite one, so a Replace — or a retry
// after an upload that did land — writes a new file and then removes the old.
const photoPath = (org, station, slot) => `${org}/weiss/${station}/${WEISS_PHOTOS.findIndex(([k]) => k === slot) + 1}_${slot}_${Date.now().toString(36)}.jpg`;
// datetime-local's "2026-12-01T14:30" for now, in local time.
const localInput = iso => { const d = iso ? new Date(iso) : new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const localNow = () => localInput();
// A photo's file as sent sits beside it in originals/ under the same name with
// the camera's extension ("originals/5_nameplate_m4x2k1.heic").
const baseOf = path => path.split("/").pop().replace(/\.jpg$/, "");
const originalsDir = (org, station) => `${org}/weiss/${station}/originals`;
const verb = r => r === "PASS" ? "Pass" : "Fail";

function Result({ r }) {
  if (!r) return <span className="subtle">—</span>;
  return <span className={"badge " + (r === "PASS" ? "green" : "red")}><span className="dot"></span>{r === "PASS" ? "Pass" : "Fail"}</span>;
}

export default function WeissValidationView({ db, toast, readOnly, session }) {
  const org = db.org?.id;
  const [data, setData] = useState(null);      // { stations, results, photos }
  const [err, setErr] = useState("");
  const [open, setOpen] = useState(null);       // station name in the station dialog
  const [pdf, setPdf] = useState(null);         // { blob, filename }
  const [busy, setBusy] = useState("");
  const [importing, setImporting] = useState(false);
  const [editing, setEditing] = useState(null);  // a result (resultFrom) in the edit dialog
  const [search, setSearch] = useState("");

  const load = async () => {
    try {
      const [s, r, p] = await Promise.all([
        supabase.from("weiss_stations").select("*").order("sort"),
        supabase.from("weiss_results").select("*").order("recorded_at"),
        supabase.from("weiss_photos").select("*"),
      ]);
      setData({ stations: th(s).map(stationFrom), results: th(r).map(resultFrom), photos: th(p).map(photoFrom) });
      setErr("");
    } catch (e) { setErr(e.message || String(e)); }
  };
  useEffect(() => { load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => data ? weissRows(data.stations, data.results, data.photos) : [], [data]);
  const sum = weissSummary(rows);
  const shown = rows.filter(r => !search || [r.station, r.so, r.wnaWdt, r.kind, r.result, r.by, r.notes].join(" ").toLowerCase().includes(search.toLowerCase()));
  const { sorted, sort, onSort } = useTableSort(shown, {
    n: r => r.n, station: r => r.station, so: r => r.so, wna: r => r.wnaWdt, kind: r => r.kind, result: r => r.result,
    at: r => r.at, by: r => r.by, photos: r => r.photoCount, notes: r => r.notes,
  });
  const fail = e => { toast("⚠ " + (e.message || e), { error: true }); };

  /* ---- writes ---- */
  // On a slow connection a save can land without its answer getting back (the
  // app gives up after 30 s). Before reporting a failure, look whether it is
  // there after all.
  const landed = async (table, match) => {
    try {
      let q = supabase.from(table).select("*");
      for (const [k, v] of Object.entries(match)) q = q.eq(k, v);
      const { data: got } = await q;
      return got?.[0] || null;
    } catch { return null; }
  };
  const record = async ({ station, result, at, by, notes, kind }) => {
    const recordedAt = new Date(at).toISOString();
    const ins = { org_id: org, station, result, recorded_at: recordedAt, by_name: by.trim(), notes: notes.trim(), created_by: session?.user?.email || "" };
    try {
      let row;
      try { row = th(await supabase.from("weiss_results").insert(ins).select().single()); }
      catch (e) {
        const same = await landed("weiss_results", { station, result, recorded_at: recordedAt });
        if (!same) throw e;
        row = same;
      }
      const st = data.stations.find(s => s.station === station);
      if (kind !== undefined && kind !== (st?.kind || "")) th(await supabase.from("weiss_stations").update({ kind }).eq("id", st.id));
      setData(d => ({ ...d, results: [...d.results.filter(r => r.id !== row.id), resultFrom(row)], stations: d.stations.map(s => s.station === station && kind !== undefined ? { ...s, kind } : s) }));
      toast(`${station}: ${result === "PASS" ? "Pass" : "Fail"} at ${fmtStamp(row.recorded_at)} by ${row.by_name}`);
      return true;
    } catch (e) { fail(e); return false; }
  };
  // A photo into its slot, resized and upright for the report. The record is
  // saved before the file as sent goes up beside it (originals/), so a slow
  // connection holds up only that copy, not the photo.
  const addPhoto = async (station, slot, file) => {
    try {
      const { blob, takenAt } = await preparePhoto(file);
      const path = photoPath(org, station, slot);
      const up = await supabase.storage.from("attachments").upload(path, blob, { contentType: "image/jpeg" });
      if (up.error) throw up.error;
      await savePhotoRow(station, slot, path, takenAt);
      const ext = ((file.name || "").match(/\.\w+$/)?.[0] || ".jpg").toLowerCase();
      supabase.storage.from("attachments").upload(path.replace(/\/([^/]+)\.jpg$/, `/originals/$1${ext}`), file, { contentType: file.type || "application/octet-stream" })
        .then(r => { if (r.error) console.warn("original not kept", r.error); }, e => console.warn("original not kept", e));
      return true;
    } catch (e) { fail(e); return false; }
  };
  const savePhotoRow = async (station, slot, path, takenAt) => {
    const old = data.photos.find(p => p.station === station && p.slot === slot);
    let row;
    try {
      row = th(await supabase.from("weiss_photos").upsert({ org_id: org, station, slot, path, taken_at: takenAt, uploaded_at: new Date().toISOString() },
        { onConflict: "org_id,station,slot" }).select().single());
    } catch (e) {
      row = await landed("weiss_photos", { station, slot, path });
      if (!row) throw e;
    }
    setData(d => ({ ...d, photos: [...d.photos.filter(p => !(p.station === station && p.slot === slot)), photoFrom(row)] }));
    // The photo it replaced is no longer needed (its file as sent stays in originals/).
    if (old?.path && old.path !== path) supabase.storage.from("attachments").remove([old.path]).catch(() => {});
    return true;
  };

  // A station's photo files as sent (originals/), by the photo they belong to.
  const originalsOf = async (station, photos) => {
    const { data: files } = await supabase.storage.from("attachments").list(originalsDir(org, station), { limit: 100 });
    return photos.map(p => ({ photo: p, files: (files || []).filter(f => f.name.startsWith(baseOf(p.path) + ".")).map(f => f.name) }));
  };
  // Photos from one station to another: each file is copied under the new
  // station (storage has no rename for members), its row repointed, then the
  // old file removed. Its file as sent goes along, best effort.
  const movePhotos = async (photos, from, to) => {
    const store = supabase.storage.from("attachments");
    const orig = await originalsOf(from, photos).catch(() => photos.map(photo => ({ photo, files: [] })));
    for (const { photo: p, files } of orig) {
      const path = photoPath(org, to, p.slot);
      const cp = await store.copy(p.path, path);
      if (cp.error) throw cp.error;
      th(await supabase.from("weiss_photos").update({ station: to, path }).eq("id", p.id));
      await store.remove([p.path]).catch(() => {});
      for (const name of files) {
        const src = `${originalsDir(org, from)}/${name}`, dst = `${originalsDir(org, to)}/${baseOf(path)}${name.slice(baseOf(p.path).length)}`;
        const c = await store.copy(src, dst).catch(e => ({ error: e }));
        if (c.error) console.warn("original not moved", src, c.error); else await store.remove([src]).catch(() => {});
      }
    }
  };
  const deletePhotos = async (photos, station) => {
    const orig = await originalsOf(station, photos).catch(() => photos.map(photo => ({ photo, files: [] })));
    const paths = orig.flatMap(({ photo, files }) => [photo.path, ...files.map(n => `${originalsDir(org, station)}/${n}`)]);
    if (photos.length) th(await supabase.from("weiss_photos").delete().in("id", photos.map(p => p.id)));
    if (paths.length) { const r = await supabase.storage.from("attachments").remove(paths); if (r.error) console.warn("photo files not removed", r.error); }
  };
  // Correct a saved result. A new station takes the photos along when asked
  // (the dialog asks when the old station keeps no other result).
  const editResult = async (res, { station, result, at, by, notes, takePhotos }) => {
    try {
      const moved = station !== res.station;
      if (moved && takePhotos) {
        const { moves, clashes } = photoMove(data.photos, res.station, station);
        if (clashes.length) throw new Error(`${station} already has: ${clashes.join(", ")} — delete those there first, or leave the photos behind`);
        await movePhotos(moves, res.station, station);
      }
      th(await supabase.from("weiss_results").update({ station, result, recorded_at: new Date(at).toISOString(), by_name: by.trim(), notes: notes.trim() }).eq("id", res.id));
      toast(moved ? `Result moved from ${res.station} to ${station}` : `${station}: result updated`);
      await load();
      return true;
    } catch (e) { fail(e); await load(); return false; }
  };
  // Delete a saved result. The station's photos belong to its pass, so they
  // go too when this was the station's last result; otherwise they stay.
  const deleteResult = async (res) => {
    const others = data.results.filter(r => r.station === res.station && r.id !== res.id);
    const photos = data.photos.filter(p => p.station === res.station);
    const also = !others.length && photos.length ? ` It's the station's only result, so its ${photos.length} photo${photos.length === 1 ? "" : "s"} ${photos.length === 1 ? "is" : "are"} deleted too.`
      : others.length && photos.length ? ` The station's ${others.length} other result${others.length === 1 ? "" : "s"} and its photos stay.` : "";
    if (!confirm(`Delete the ${verb(res.result)} of ${fmtStamp(res.recordedAt)} on ${res.station}?${also} This can't be undone.`)) return false;
    try {
      th(await supabase.from("weiss_results").delete().eq("id", res.id));
      if (!others.length) await deletePhotos(photos, res.station);
      toast(`${res.station}: ${verb(res.result)} of ${fmtStamp(res.recordedAt)} deleted`);
      await load();
      return true;
    } catch (e) { fail(e); await load(); return false; }
  };

  /* ---- documents ---- */
  const report = async (row) => {
    if (!row.ready) { toast(`${row.station} has no result yet — no report`); return; }
    setBusy(row.station);
    try {
      const images = {};
      // A fail's report has no photos; a pass's has the ones taken.
      if (row.result === "PASS") for (const [slot] of WEISS_PHOTOS) {
        const p = row.photos[slot];
        if (!p) continue;
        const { data: file, error } = await supabase.storage.from("attachments").download(p.path);
        if (error) throw error;
        const bmp = await createImageBitmap(file);
        const dataUrl = await new Promise(ok => { const fr = new FileReader(); fr.onload = () => ok(fr.result); fr.readAsDataURL(file); });
        images[slot] = { dataUrl, w: bmp.width, h: bmp.height, takenAt: p.takenAt };
        bmp.close?.();
      }
      setPdf(weissReportPdf(row, images));
    } catch (e) { fail(e); }
    setBusy("");
  };
  const checklist = () => setPdf(weissChecklistPdf(rows));
  const exportXlsx = () => downloadXlsx("weiss-validation-checklist",
    ["Station", "SO#", "WNA/WDT", "New/Reuse", "Result", "Date", "Time", "Validated By", "Photos", "Report", "Notes"],
    sorted.map(r => { const t = fmtStamp(r.at); return [r.station, r.so, r.wnaWdt, r.kind, r.result, t.slice(0, 10), t.slice(11), r.result ? r.by : "",
      r.result === "PASS" ? `${r.photoCount}/5` : "", r.ready ? "Ready" : "", r.notes]; }),
    { title: `${sum.total} stations: ${sum.pass} pass, ${sum.fail} fail, ${sum.todo} not done` });

  if (err) return <div className="card"><div className="card-body">
    <p style={{ color: "var(--neg)", marginTop: 0 }}>Couldn't load the Weiss validation: {err}</p>
    <p className="subtle">Its tables come with migration 046 — apply it on the NUC.</p>
    <button className="btn" onClick={load}>Try Again</button></div></div>;
  if (!data) return <p className="subtle">Loading…</p>;

  const cur = open && rows.find(r => r.station === open);
  return <div>
    <div className="card" style={{ marginBottom: 16 }}><div className="card-body" style={{ display: "flex", flexWrap: "wrap", gap: 18, alignItems: "center" }}>
      <div>
        <div className="mono" style={{ fontSize: 26, fontWeight: 700 }}>{sum.done}/{sum.total} <span className="subtle" style={{ fontSize: 14, fontWeight: 400 }}>done</span></div>
        <div className="subtle">{sum.pass} pass · {sum.fail} fail · {sum.todo} to go · {sum.reports} report{sum.reports === 1 ? "" : "s"} ready</div>
      </div>
      <div style={{ flex: "1 1 220px", height: 10, borderRadius: 5, background: "var(--canvas)", overflow: "hidden", display: "flex" }}>
        <div style={{ width: `${100 * sum.pass / (sum.total || 1)}%`, background: "var(--pos)" }} />
        <div style={{ width: `${100 * sum.fail / (sum.total || 1)}%`, background: "var(--neg)" }} />
      </div>
    </div></div>
    <div className="toolbar">
      <div className="search"><Ico d={ICONS.search} size={15} /><input className="input" placeholder="Search stations…" value={search} onChange={e => setSearch(e.target.value)} /></div>
      <div style={{ marginLeft: "auto", display: "flex", gap: 8, flexWrap: "wrap" }}>
        {!readOnly && <button className="btn" onClick={() => setImporting(true)} title="Bring in what weiss.py recorded (data/results.json and its photos)">Import from weiss.py…</button>}
        <button className="btn" onClick={exportXlsx}><Ico d={ICONS.download} size={15} />Export Excel</button>
        <button className="btn primary" onClick={checklist}><Ico d={ICONS.print} size={15} />Printable Checklist</button>
      </div>
    </div>
    <div className="card">
      {rows.length === 0 ? <Empty icon={ICONS.check} title="No stations" msg="Migration 046 seeds the 30 stations." />
        : <table><thead><tr>
          <SortTh label="#" col="n" sort={sort} onSort={onSort} num />
          <SortTh label="Station" col="station" sort={sort} onSort={onSort} />
          <SortTh label="SO#" col="so" sort={sort} onSort={onSort} />
          <SortTh label="WNA/WDT" col="wna" sort={sort} onSort={onSort} />
          <SortTh label="New/Reuse" col="kind" sort={sort} onSort={onSort} />
          <SortTh label="Result" col="result" sort={sort} onSort={onSort} />
          <SortTh label="Date / Time" col="at" sort={sort} onSort={onSort} />
          <SortTh label="Validated By" col="by" sort={sort} onSort={onSort} />
          <SortTh label="Photos" col="photos" sort={sort} onSort={onSort} num />
          <SortTh label="Notes" col="notes" sort={sort} onSort={onSort} />
          <th></th></tr></thead>
          <tbody>{sorted.map(r => <tr key={r.station} className="clickable" onClick={() => setOpen(r.station)}>
            <td className="num subtle">{r.n}</td>
            <td className="doc-id">{r.station}</td>
            <td className="mono subtle">{r.so || "—"}</td>
            <td className="mono subtle">{r.wnaWdt || "—"}</td>
            <td>{r.kind === "TBD" ? <span className="badge amber"><span className="dot"></span>TBD</span> : r.kind === "NEW" ? "New" : "Reuse"}</td>
            <td><Result r={r.result} />{r.history.length > 0 && <span className="subtle" style={{ marginLeft: 6, fontSize: 12 }} title="Recorded before">+{r.history.length} earlier</span>}</td>
            <td className="mono subtle nowrap">{fmtStamp(r.at) || "—"}</td>
            <td>{r.result ? r.by : ""}</td>
            <td className="num">{r.result === "PASS" ? <span style={{ color: r.photoCount === 5 ? "var(--pos)" : undefined }} title={r.missing.length ? "Not taken: " + r.missing.join(", ") : "All five"}>{r.photoCount}/5</span> : ""}</td>
            <td className="subtle" style={{ maxWidth: 260, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={r.notes}>{r.notes}</td>
            <td style={{ textAlign: "right", whiteSpace: "nowrap" }} onClick={e => e.stopPropagation()}>
              {!readOnly && <button className="btn ghost icon" title="Record pass / fail" onClick={() => setOpen(r.station)}><Ico d={ICONS.check} size={16} /></button>}
              <button className="btn ghost icon" title={r.ready ? "Validation report" : "Report — once a result is recorded"}
                disabled={!r.ready || busy === r.station} onClick={() => report(r)}><Ico d={ICONS.print} size={16} /></button>
            </td>
          </tr>)}</tbody></table>}
    </div>
    {cur && <StationModal row={cur} org={org} readOnly={readOnly} busy={busy === cur.station} onClose={() => setOpen(null)}
      onRecord={record} onPhoto={addPhoto} onReport={() => report(cur)} onEdit={setEditing} onDelete={deleteResult} />}
    {editing && <EditResultModal res={editing} stations={data.stations} results={data.results} photos={data.photos} onClose={() => setEditing(null)}
      onSave={async f => { if (await editResult(editing, f)) { setEditing(null); if (f.station !== editing.station && open === editing.station) setOpen(f.station); } }} />}
    {importing && <ImportModal data={data} rows={rows} org={org} onClose={() => setImporting(false)} toast={toast} fail={fail}
      insertResult={async r => th(await supabase.from("weiss_results").insert({ org_id: org, station: r.station, result: r.result, recorded_at: r.recordedAt,
        by_name: r.byName, notes: r.notes, created_by: (session?.user?.email || "") + " (weiss.py import)" }))}
      setKind={async (st, kind) => th(await supabase.from("weiss_stations").update({ kind }).eq("id", st.id))}
      savePhoto={async (station, slot, file, takenAt) => {
        const path = photoPath(org, station, slot);
        const up = await supabase.storage.from("attachments").upload(path, file, { contentType: "image/jpeg" });
        if (up.error) throw up.error;
        return savePhotoRow(station, slot, path, takenAt);
      }}
      onDone={load} />}
    {pdf && <PdfView blob={pdf.blob} filename={pdf.filename} onClose={() => setPdf(null)} />}
  </div>;
}

// One station: record Pass / Fail, the results on file (each can be edited or
// deleted), and the photos. Once a station has a result the form is put away:
// a correction is an Edit, and "Record a New Attempt" adds a row on purpose
// (a pass after a fail), so a re-record never quietly adds a duplicate.
function StationModal({ row, org, readOnly, busy, onClose, onRecord, onPhoto, onReport, onEdit, onDelete }) {
  const [f, setF] = useState({ result: "", at: localNow(), by: WEISS_DEFAULT_BY, notes: "", kind: row.kindSet });
  const [saving, setSaving] = useState(false);
  const [adding, setAdding] = useState(false);
  const [thumbs, setThumbs] = useState({});
  const [upSlot, setUpSlot] = useState("");
  const photosRef = useRef(), wantPhotos = useRef(false);
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  // After a pass, on to the photos (on a phone they're below the fold).
  useEffect(() => { if (wantPhotos.current && row.result === "PASS") { wantPhotos.current = false; photosRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); } }, [row.result, row.at]);
  // Thumbnails of the photos on file (signed for an hour).
  useEffect(() => {
    const paths = Object.values(row.photos).map(p => p.path);
    if (!paths.length) { setThumbs({}); return; }
    supabase.storage.from("attachments").createSignedUrls(paths, 3600).then(({ data }) =>
      setThumbs(Object.fromEntries((data || []).map(d => [d.path, d.signedUrl]))));
  }, [JSON.stringify(Object.values(row.photos).map(p => p.path + p.uploadedAt))]);   // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    if (row.result === "PASS" && f.result === "PASS"
      && !confirm(`${row.station} already passed at ${fmtStamp(row.at)}. Add another pass as a new attempt?\n\nTo correct the one on file, Cancel and use Edit on it instead.`)) return;
    setSaving(true);
    wantPhotos.current = f.result === "PASS" && row.photoCount < 5;
    const ok = await onRecord({ station: row.station, result: f.result, at: f.at, by: f.by || WEISS_DEFAULT_BY, notes: f.notes,
      kind: f.kind !== row.kindSet ? f.kind : undefined });
    setSaving(false);
    if (ok) { setF(p => ({ ...p, result: "", notes: "", at: localNow() })); setAdding(false); } else wantPhotos.current = false;
  };
  const pick = async (slot, file) => { if (!file) return; setUpSlot(slot); await onPhoto(row.station, slot, file); setUpSlot(""); };
  const recorded = row.current ? [row.current, ...row.history] : [];
  const showForm = !readOnly && (!row.result || adding);

  return <Modal wide title={row.station} onClose={onClose}
    foot={<><button className="btn" onClick={onClose}>Close</button>
      <button className="btn primary" disabled={!row.ready || busy} onClick={onReport} title={row.ready ? (row.result === "PASS" && row.missing.length ? "Not taken: " + row.missing.join(", ") : "") : "Once a result is recorded"}>
        <Ico d={ICONS.print} size={15} />{busy ? "Making the report…" : "Validation Report"}</button></>}>
    <div className="subtle" style={{ marginBottom: 12 }}>
      SO# <b className="mono">{row.so || "—"}</b> · <span className="mono">{row.wnaWdt || "—"}</span> · {row.kind === "TBD" ? "new / reuse not known yet" : row.kind === "NEW" ? "New" : "Reuse"}
      {row.result && <> · now <Result r={row.result} /> {fmtStamp(row.at)} by {row.by}</>}
    </div>

    {recorded.length > 0 && <div style={{ marginBottom: 14 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
        <div style={{ fontWeight: 700 }}>Recorded</div>
        {!readOnly && !adding && <button className="btn sm" style={{ marginLeft: "auto" }} onClick={() => setAdding(true)} title="A new try on this unit (e.g. a pass after a fail); the current result moves to the history">Record a New Attempt</button>}
      </div>
      <table><thead><tr><th>Result</th><th>Date / Time</th><th>Validated By</th><th>Notes / Reason</th>{!readOnly && <th></th>}</tr></thead>
        <tbody>{recorded.map((h, i) =>
          <tr key={h.id}><td><Result r={h.result} />{i === 0 && <span className="subtle" style={{ marginLeft: 6, fontSize: 12 }}>current</span>}</td>
            <td className="mono subtle nowrap">{fmtStamp(h.recordedAt)}</td><td>{h.byName}</td><td className="subtle">{h.notes}</td>
            {!readOnly && <td style={{ textAlign: "right", whiteSpace: "nowrap" }}>
              <button className="btn ghost icon" title="Edit — unit, result, date/time, validated by, notes" onClick={() => onEdit(h)}><Ico d={ICONS.edit} size={16} /></button>
              <button className="btn ghost icon" title="Delete this result" onClick={() => onDelete(h)}><Ico d={ICONS.trash} size={16} /></button>
            </td>}</tr>)}</tbody></table>
    </div>}

    {showForm && <div className="card" style={{ marginBottom: 14 }}><div className="card-body">
      <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700, marginBottom: 8 }}>
        {row.result ? "New attempt" : "Record the result"}
        {row.result && <span className="subtle" style={{ fontWeight: 400 }}>— added as a new row; the current result moves to the history</span>}
        {adding && <button className="btn sm ghost" style={{ marginLeft: "auto" }} onClick={() => setAdding(false)}>Cancel</button>}
      </div>
      <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
        <button className={"btn" + (f.result === "PASS" ? " primary" : "")} style={f.result === "PASS" ? { background: "var(--pos)", borderColor: "var(--pos)" } : undefined} onClick={() => set("result", "PASS")}><Ico d={ICONS.check} size={15} />Pass</button>
        <button className={"btn" + (f.result === "FAIL" ? " primary" : "")} style={f.result === "FAIL" ? { background: "var(--neg)", borderColor: "var(--neg)" } : undefined} onClick={() => set("result", "FAIL")}><Ico d={ICONS.x} size={15} />Fail</button>
      </div>
      <div className="row">
        <Field label="Date / time" hint="Now, unless you change it"><input className="input mono" type="datetime-local" value={f.at} onChange={e => set("at", e.target.value)} /></Field>
        <Field label="Validated by"><input className="input" value={f.by} onChange={e => set("by", e.target.value)} /></Field>
        <Field label="New / Reuse" hint={row.so ? "From the SO# column unless set here" : "Not on the list — set it here"}>
          <select className="select" value={f.kind} onChange={e => set("kind", e.target.value)}>
            <option value="">{row.so ? `From SO# (${row.so.toUpperCase() === "REUSE" ? "Reuse" : "New"})` : "TBD"}</option><option value="NEW">New</option><option value="REUSE">Reuse</option>
          </select></Field>
      </div>
      {f.result === "FAIL"
        ? <Field label="Reason for fail" hint="Required — it's printed on the fail report"><textarea className="input" rows={3} autoFocus value={f.notes} onChange={e => set("notes", e.target.value)} placeholder="e.g. Fault F12 on enable; drive won't hold position" /></Field>
        : <Field label="Notes"><textarea className="input" rows={2} value={f.notes} onChange={e => set("notes", e.target.value)} placeholder="Anything worth noting" /></Field>}
      <button className="btn primary" disabled={!f.result || saving || (f.result === "FAIL" && !f.notes.trim())} onClick={save}><Ico d={ICONS.check} size={15} />{saving ? "Saving…" : f.result === "FAIL" && !f.notes.trim() ? "Give the reason for the fail" : f.result ? `Record ${verb(f.result)}` : "Pick Pass or Fail"}</button>
    </div></div>}

    {row.result === "PASS" && <div ref={photosRef} style={{ marginBottom: 14, scrollMarginTop: 8 }}>
      <div style={{ fontWeight: 700, marginBottom: 8 }}>Photos <span className="subtle" style={{ fontWeight: 400 }}>{row.photoCount}/5 — optional{row.missing.length ? "; the report marks the others \"Not taken\"" : ""}</span></div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(140px, 1fr))", gap: 10 }}>
        {WEISS_PHOTOS.map(([slot, caption]) => {
          const p = row.photos[slot], url = p && thumbs[p.path];
          return <div key={slot} style={{ border: "1px solid var(--line, #d8dde5)", borderRadius: 8, padding: 8, background: "var(--surface)" }}>
            <div style={{ height: 100, background: "var(--canvas)", borderRadius: 4, display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden", marginBottom: 6 }}>
              {url ? <img src={url} alt={caption} style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} /> : <span className="subtle" style={{ fontSize: 12 }}>Not taken</span>}
            </div>
            <div style={{ fontWeight: 600, fontSize: 13 }}>{caption}</div>
            {p?.takenAt && <div className="subtle" style={{ fontSize: 11 }}>Taken {fmtStamp(p.takenAt)}</div>}
            {!readOnly && <PhotoButton label={upSlot === slot ? "Uploading…" : p ? "Replace" : "Add Photo"} disabled={!!upSlot} onFile={file => pick(slot, file)} />}
          </div>;
        })}
      </div>
    </div>}
  </Modal>;
}

// Correct a saved result: its unit, result, date/time, who and notes. Moving it
// to another unit asks whether the photos go too — yes by default when the old
// unit keeps no other result (the "saved on the wrong unit" case).
function EditResultModal({ res, stations, results, photos, onClose, onSave }) {
  const [f, setF] = useState({ station: res.station, result: res.result, at: localInput(res.recordedAt), by: res.byName, notes: res.notes });
  const others = results.filter(r => r.station === res.station && r.id !== res.id).length;
  const [takePhotos, setTakePhotos] = useState(!others);
  const [saving, setSaving] = useState(false);
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  const moved = f.station !== res.station;
  const mine = photos.filter(p => p.station === res.station).length;
  const { clashes } = photoMove(photos, res.station, f.station);
  const targetHas = results.filter(r => r.station === f.station && r.id !== res.id).length;
  const blocked = moved && takePhotos && clashes.length > 0;
  const ok = f.result && f.at && !(f.result === "FAIL" && !f.notes.trim()) && !blocked;
  const save = async () => { setSaving(true); await onSave({ ...f, by: f.by || WEISS_DEFAULT_BY, takePhotos: moved && takePhotos }); setSaving(false); };
  return <Modal title={`Edit result — ${res.station}`} onClose={onClose}
    foot={<><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={!ok || saving} onClick={save}>{saving ? "Saving…" : moved ? `Move to ${f.station}` : "Save Changes"}</button></>}>
    <Field label="Unit (station)" hint={moved && targetHas ? `${f.station} already has ${targetHas} result${targetHas === 1 ? "" : "s"}; the latest becomes its current one` : ""}>
      <select className="select mono" value={f.station} onChange={e => set("station", e.target.value)}>
        {stations.map(s => <option key={s.id} value={s.station}>{s.station}</option>)}
      </select></Field>
    {moved && mine > 0 && <label style={{ display: "flex", gap: 8, alignItems: "flex-start", margin: "4px 0 12px" }}>
      <input type="checkbox" checked={takePhotos} onChange={e => setTakePhotos(e.target.checked)} style={{ marginTop: 3 }} />
      <span>Move {res.station}'s {mine} photo{mine === 1 ? "" : "s"} to {f.station} too
        <span className="subtle" style={{ display: "block", fontSize: 12 }}>{others ? `${res.station} keeps ${others} other result${others === 1 ? "" : "s"} — leave this off if the photos belong to ${others === 1 ? "it" : "them"}` : `${res.station} has no other result, so its photos belong to this one`}</span>
        {blocked && <span style={{ display: "block", fontSize: 12, color: "var(--neg)" }}>{f.station} already has: {clashes.join(", ")}. Delete those there first, or leave the photos behind.</span>}
      </span></label>}
    <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
      <button className={"btn" + (f.result === "PASS" ? " primary" : "")} style={f.result === "PASS" ? { background: "var(--pos)", borderColor: "var(--pos)" } : undefined} onClick={() => set("result", "PASS")}><Ico d={ICONS.check} size={15} />Pass</button>
      <button className={"btn" + (f.result === "FAIL" ? " primary" : "")} style={f.result === "FAIL" ? { background: "var(--neg)", borderColor: "var(--neg)" } : undefined} onClick={() => set("result", "FAIL")}><Ico d={ICONS.x} size={15} />Fail</button>
    </div>
    <div className="row">
      <Field label="Date / time"><input className="input mono" type="datetime-local" value={f.at} onChange={e => set("at", e.target.value)} /></Field>
      <Field label="Validated by"><input className="input" value={f.by} onChange={e => set("by", e.target.value)} /></Field>
    </div>
    <Field label={f.result === "FAIL" ? "Reason for fail" : "Notes"} hint={f.result === "FAIL" ? "Required — it's printed on the fail report" : ""}>
      <textarea className="input" rows={3} value={f.notes} onChange={e => set("notes", e.target.value)} /></Field>
  </Modal>;
}

function PhotoButton({ label, disabled, onFile }) {
  const ref = useRef();
  return <>
    <button className="btn sm" style={{ marginTop: 6, width: "100%" }} disabled={disabled} onClick={() => ref.current?.click()}>{label}</button>
    <input ref={ref} type="file" accept="image/*" style={{ display: "none" }} onChange={e => { onFile(e.target.files[0]); e.target.value = ""; }} />
  </>;
}

// Bring in what weiss.py recorded: pick its whole "Weiss Validation" folder (the
// results and photos come together) or just data/results.json. A recording
// already here isn't added twice, a new/reuse already set is left alone, and a
// photo goes only into a slot that's still empty.
function ImportModal({ data, rows, onClose, toast, fail, insertResult, setKind, savePhoto, onDone }) {
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState(null);
  const folderRef = useRef(), fileRef = useRef();
  const run = async (files) => {
    files = [...files];
    const json = files.find(f => /(^|\/)results\.json$/i.test(f.webkitRelativePath || f.name));
    if (!json) { toast("⚠ No results.json in what you picked — it's in the folder's data/ folder"); return; }
    setBusy(true);
    const out = { results: 0, dupes: 0, kinds: 0, photos: 0, skipped: [] };
    try {
      const got = parseResultsJson(await json.text());
      const known = new Set(rows.map(r => r.station));
      for (const r of got.results) {
        if (!known.has(r.station)) { out.skipped.push(r.station); continue; }
        if (data.results.some(x => sameRecording(x, r))) { out.dupes++; continue; }
        await insertResult(r); out.results++;
      }
      for (const [station, kind] of Object.entries(got.kinds)) {
        const st = data.stations.find(s => s.station === station);
        if (st && !st.kind && kind !== (st.so.toUpperCase() === "REUSE" ? "REUSE" : st.so ? "NEW" : "")) { await setKind(st, kind); out.kinds++; }
      }
      for (const p of got.photos) {
        if (!known.has(p.station) || rows.find(r => r.station === p.station)?.photos[p.slot]) continue;
        const file = files.find(f => (f.webkitRelativePath || "").endsWith(p.file));
        if (file) { await savePhoto(p.station, p.slot, file, p.takenAt); out.photos++; }
      }
    } catch (e) { fail(e); }
    setBusy(false); setLog(out); onDone();
  };
  return <Modal title="Import from weiss.py" onClose={onClose} foot={<button className="btn" onClick={onClose}>{log ? "Done" : "Cancel"}</button>}>
    <p style={{ marginTop: 0 }}>Brings in what <span className="mono">weiss.py</span> recorded in <b>Public\Claude\Weiss Validation</b>.</p>
    <p className="subtle">Pick the whole <b>Weiss Validation</b> folder to bring the photos too, or just <span className="mono">data\results.json</span> for the results. Nothing is added twice.</p>
    {!log && <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      <button className="btn primary" disabled={busy} onClick={() => folderRef.current?.click()}>{busy ? "Importing…" : "Pick the Folder…"}</button>
      <button className="btn" disabled={busy} onClick={() => fileRef.current?.click()}>Pick results.json…</button>
      <input ref={folderRef} type="file" webkitdirectory="" directory="" multiple style={{ display: "none" }} onChange={e => run(e.target.files)} />
      <input ref={fileRef} type="file" accept=".json,application/json" style={{ display: "none" }} onChange={e => run(e.target.files)} />
    </div>}
    {log && <ul style={{ margin: 0 }}>
      <li>{log.results} result{log.results === 1 ? "" : "s"} added{log.dupes ? `, ${log.dupes} already here` : ""}</li>
      <li>{log.photos} photo{log.photos === 1 ? "" : "s"} added</li>
      {log.kinds > 0 && <li>{log.kinds} new / reuse set</li>}
      {log.skipped.length > 0 && <li style={{ color: "var(--neg)" }}>Not on the station list: {[...new Set(log.skipped)].join(", ")}</li>}
    </ul>}
  </Modal>;
}
