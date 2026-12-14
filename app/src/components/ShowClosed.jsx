import { useState } from "react";

// "Show closed" on a list: paid invoices and bills, jobs and sales orders no
// longer open, quotes and proposals won or lost, POs closed or billed. Hidden
// by default; the choice is remembered per list in this browser (a
// convenience only — it falls back to hidden where storage isn't available).
export function useShowClosed(key) {
  const k = "ledger.showClosed." + key;
  const [on, setOn] = useState(() => { try { return localStorage.getItem(k) === "1"; } catch { return false; } });
  const set = (v) => { setOn(v); try { localStorage.setItem(k, v ? "1" : "0"); } catch { /* not kept */ } };
  return [on, set];
}

export function ShowClosed({ on, onChange, count, label = "Show closed", style }) {
  return <label className="subtle" style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", fontWeight: 500, whiteSpace: "nowrap", ...style }}>
    <input type="checkbox" checked={on} onChange={e => onChange(e.target.checked)} />
    {label}{count > 0 ? ` (${count})` : ""}
  </label>;
}
