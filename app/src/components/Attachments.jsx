import { useState, useRef } from "react";
import { Ico, ICONS } from "./ui.jsx";
import { openAfter } from "../lib/helpers.js";
import { shrinkImage, receiptName } from "../lib/images.js";

// Reusable file list for any record (invoice, bill, expense, sales order).
// Files live in the private Storage bucket; clicking one opens a short-lived
// signed URL. Take Photo opens the phone's camera (a receipt, a packing slip);
// photos are made upright and shrunk before they go up (lib/images.js).
// On a record not saved yet, pass `pending` / `onPending`: the files wait in
// the editor and the editor uploads them once the record is saved, so nothing
// orphans.
export default function Attachments({ db, actions, toast, parentType, parentId, readOnly, pending, onPending }) {
  const fileRef = useRef(), camRef = useRef();
  const [busy, setBusy] = useState(false);
  const deferred = Array.isArray(pending);
  const list = deferred ? [] : (db.attachments || []).filter(a => a.parentType === parentType && a.parentId === parentId);

  const add = async (files, fromCamera) => {
    if (!files.length) return;
    setBusy(true);
    const ready = [];
    for (const f of files) {
      const named = fromCamera && /^image\//.test(f.type) ? new File([f], receiptName(parentType === "bill" ? "Bill" : "Receipt"), { type: f.type }) : f;
      ready.push(await shrinkImage(named));
    }
    if (deferred) { onPending([...pending, ...ready]); setBusy(false); return; }
    let ok = 0;
    for (const f of ready) { if (await actions.uploadAttachment(parentType, parentId, f)) ok++; }
    setBusy(false);
    if (ok) toast(ok + " file" + (ok > 1 ? "s" : "") + " attached");
  };
  const open = (att) => openAfter(() => actions.attachmentUrl(att));
  const del = async (att) => { if (confirm("Delete " + att.filename + "?") && await actions.deleteAttachment(att)) toast("Deleted"); };
  const size = n => n < 1024 ? n + " B" : n < 1048576 ? Math.round(n / 1024) + " KB" : (n / 1048576).toFixed(1) + " MB";

  return <div>
    <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
      <span className="subtle" style={{ fontWeight: 700 }}>Attachments</span>
      {!readOnly && <>
        <button className="btn sm" style={{ marginLeft: "auto" }} disabled={busy} onClick={() => camRef.current?.click()} title="Take a photo with this device's camera">
          <Ico d={ICONS.camera || ICONS.clip} size={13} />Take Photo</button>
        <button className="btn sm" disabled={busy} onClick={() => fileRef.current?.click()}>
          <Ico d={ICONS.clip} size={13} />{busy ? "Working…" : "Attach files"}</button></>}
      <input ref={camRef} type="file" accept="image/*" capture="environment" style={{ display: "none" }} onChange={e => { add([...e.target.files], true); e.target.value = ""; }} />
      <input ref={fileRef} type="file" multiple style={{ display: "none" }} onChange={e => { add([...e.target.files], false); e.target.value = ""; }} />
    </div>
    {deferred
      ? (pending.length === 0 ? <p className="subtle" style={{ margin: "4px 0" }}>No files yet — they're attached when you save.</p>
        : pending.map((f, i) => <div key={i} className="cat-row">
          <span style={{ fontWeight: 600 }}>{f.name}</span><span className="subtle">{size(f.size)} · attached on save</span>
          <button className="btn ghost icon" style={{ marginLeft: "auto" }} title="Remove" onClick={() => onPending(pending.filter((_, j) => j !== i))}><Ico d={ICONS.trash} size={14} /></button>
        </div>))
      : list.length === 0
        ? <p className="subtle" style={{ margin: "4px 0" }}>No files attached.</p>
        : list.map(a => <div key={a.id} className="cat-row">
          <button className="link-btn" style={{ color: "var(--accent)", fontWeight: 600, textAlign: "left" }} onClick={() => open(a)}>{a.filename}</button>
          <span className="subtle">{size(a.size)}</span>
          {!readOnly && <button className="btn ghost icon" style={{ marginLeft: "auto" }} title="Delete" onClick={() => del(a)}><Ico d={ICONS.trash} size={14} /></button>}
        </div>)}
  </div>;
}
