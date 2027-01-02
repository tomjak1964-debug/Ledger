// UI primitives, ported verbatim from ledger.html.
import { useState, useMemo, useRef, useLayoutEffect, useEffect } from "react";
import { createPortal } from "react-dom";
import { cls } from "../lib/helpers.js";

// Click-to-sort table support. `accessors` maps a column key to a value getter;
// returns the sorted rows plus a header click handler. Use <SortTh> for headers.
export function useTableSort(rows, accessors, initial) {
  const [sort, setSort] = useState(initial || { key: null, dir: "asc" });
  const onSort = (key) => setSort(s => s.key === key ? { key, dir: s.dir === "asc" ? "desc" : "asc" } : { key, dir: "asc" });
  const sorted = useMemo(() => {
    const acc = accessors[sort.key];
    if (!acc) return rows;
    const d = sort.dir === "desc" ? -1 : 1;
    return [...rows].sort((a, b) => {
      const x = acc(a), y = acc(b);
      if (typeof x === "number" && typeof y === "number") return (x - y) * d;
      return String(x ?? "").localeCompare(String(y ?? ""), undefined, { numeric: true, sensitivity: "base" }) * d;
    });
  }, [rows, accessors, sort]);
  return { sorted, sort, onSort };
}

// A clickable, sortable column header. `col` is the accessor key. The label
// wraps (to three lines at most — .th-label in styles.css) when the table is
// squeezed, so a long heading never decides the width of a narrow column.
export function SortTh({ label, col, sort, onSort, num, style, ...rest }) {
  const active = sort.key === col;
  return <th {...rest} className={num ? "num" : ""} onClick={() => onSort(col)}
    style={{ cursor: "pointer", userSelect: "none", ...style }} title="Sort">
    <span className="th-label">{label}<span className="sort-ind" style={{ opacity: active ? 0.9 : 0.25, fontSize: 11, whiteSpace: "nowrap" }}> {active ? (sort.dir === "asc" ? "▲" : "▼") : "↕"}</span></span>
  </th>;
}

// A row's "⋯" menu. The panel is portalled to the body and positioned from the
// button, because a card scrolls sideways when its table is wider than the
// page, and a panel absolutely positioned inside the card would be clipped by
// that scrolling box. `children` is a function of close().
export function ActionMenu({ children, title = "More", minWidth = 180, icon, label, disabled }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btn = useRef();
  const panel = useRef();
  const close = () => setOpen(false);
  const toggle = () => {
    if (open) return close();
    const r = btn.current.getBoundingClientRect();
    setPos({ top: r.bottom + 4, right: Math.max(8, window.innerWidth - r.right) });
    setOpen(true);
  };
  useEffect(() => {
    if (!open) return;
    const away = e => { if (!panel.current?.contains(e.target) && !btn.current?.contains(e.target)) close(); };
    const key = e => { if (e.key === "Escape") close(); };
    document.addEventListener("mousedown", away);
    window.addEventListener("keydown", key);
    // the page area scrolls on its own; a panel pinned to the viewport must go with the button
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", key);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [open]);
  return <>
    {label
      ? <button ref={btn} className="btn" onClick={toggle} title={title} disabled={disabled}>{icon && <Ico d={icon} size={15} />}{label}</button>
      : <button ref={btn} className="btn ghost icon" onClick={toggle} title={title} disabled={disabled}>{icon ? <Ico d={icon} size={16} /> : "⋯"}</button>}
    {open && pos && createPortal(<div ref={panel} className="action-menu" style={{ top: pos.top, right: pos.right, minWidth }}>
      {typeof children === "function" ? children(close) : children}
    </div>, document.body)}
  </>;
}

// A textarea that grows with its content — line-item descriptions are typed
// here, and Enter starts a new line rather than doing nothing.
// A count box shows blank, with a 0 placeholder, rather than a 0 the user has
// to delete before typing — the value still reads as 0 everywhere it's used.
export const blankZero = v => (v === 0 || v === "0" || v == null ? "" : v);

export function AutoTextarea({ value, onChange, placeholder, className, style, rows = 1, disabled }) {
  const ref = useRef();
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = el.scrollHeight + "px";
  }, [value]);
  return <textarea ref={ref} rows={rows} className={(className || "input") + " grow"} style={style}
    value={value ?? ""} placeholder={placeholder} onChange={onChange} disabled={disabled} />;
}

export const Ico = ({ d, size = 17 }) => <svg className="ico" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;

// Password input with a Show/Hide toggle. Used on sign-in and password-change
// forms so a value can be checked while typing.
export function PasswordInput({ value, onChange, autoComplete, placeholder, minLength, required, className }) {
  const [show, setShow] = useState(false);
  return <div style={{ position: "relative" }}>
    <input className={className || "input"} type={show ? "text" : "password"} value={value} onChange={onChange}
      autoComplete={autoComplete} placeholder={placeholder} minLength={minLength} required={required} style={{ paddingRight: 58 }} />
    <button type="button" className="link-btn" onClick={() => setShow(s => !s)}
      style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", fontSize: 12, color: "var(--accent)" }}>
      {show ? "Hide" : "Show"}</button>
  </div>;
}

export const ICONS = {
  dash: "M3 12l9-9 9 9M5 10v10h5v-6h4v6h5V10",
  quote: "M4 4h16v16H4zM8 9h8M8 13h8M8 17h5",
  so: "M6 2h9l5 5v15H6zM15 2v5h5M9 13l2 2 4-4",
  inv: "M6 2h12v20l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6",
  ar: "M12 2v20M17 5H9.5a3.5 3.5 0 000 7H12M7 19h7.5a3.5 3.5 0 000-7",
  ap: "M3 6h18v12H3zM3 10h18M7 15h4",
  exp: "M3 3v18h18M7 14l3-3 3 3 5-6",
  contacts: "M17 21v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8M23 21v-2a4 4 0 00-3-3.87",
  catalog: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  settings: "M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.6 1.6 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.6 1.6 0 00-2.7 1.1V21a2 2 0 11-4 0v-.1A1.6 1.6 0 007 19.4a1.6 1.6 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.6 1.6 0 00-1.1-2.7H1a2 2 0 110-4h.1A1.6 1.6 0 002.6 7a1.6 1.6 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.6 1.6 0 001.8.3H7a1.6 1.6 0 001-1.5V1a2 2 0 114 0v.1a1.6 1.6 0 001 1.5 1.6 1.6 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.6 1.6 0 00-.3 1.8V7a1.6 1.6 0 001.5 1H21a2 2 0 110 4h-.1a1.6 1.6 0 00-1.5 1z",
  plus: "M12 5v14M5 12h14", search: "M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.35-4.35",
  print: "M6 9V2h12v7M6 18H4a2 2 0 01-2-2v-5a2 2 0 012-2h16a2 2 0 012 2v5a2 2 0 01-2 2h-2M6 14h12v8H6z",
  download: "M12 3v12M7 10l5 5 5-5M5 21h14",
  camera: "M4 8h3l2-3h6l2 3h3v11H4zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z",
  view: "M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12zM12 15a3 3 0 100-6 3 3 0 000 6z",
  arrow: "M9 6l6 6-6 6", back: "M15 18l-6-6 6-6", trash: "M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6",
  x: "M18 6L6 18M6 6l12 12", menu: "M3 12h18M3 6h18M3 18h18", edit: "M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z",
  check: "M20 6L9 17l-5-5", lock: "M5 11h14v10H5zM8 11V7a4 4 0 018 0v4", money: "M12 1v22M17 5H9.5a3.5 3.5 0 000 7H12M7 19h7.5a3.5 3.5 0 000-7",
  refresh: "M23 4v6h-6M1 20v-6h6M3.5 9a9 9 0 0114.9-3.4L23 10M1 14l4.6 4.4A9 9 0 0020.5 15",
  reports: "M3 3v18h18M8 17v-6M13 17V7M18 17v-9",
  logout: "M9 21H5a2 2 0 01-2-2V5a2 2 0 012-2h4M16 17l5-5-5-5M21 12H9",
  mail: "M4 4h16a2 2 0 012 2v12a2 2 0 01-2 2H4a2 2 0 01-2-2V6a2 2 0 012-2zM22 6l-10 7L2 6",
  clock: "M12 7v5l3 2M21 12a9 9 0 11-18 0 9 9 0 0118 0z",
  task: "M9 11l3 3L22 4M21 12v7a2 2 0 01-2 2H5a2 2 0 01-2-2V5a2 2 0 012-2h11",
  job: "M14.7 6.3a4 4 0 00-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 005.4-5.4l-2.6 2.6-2.8-.4-.4-2.8 2.6-2.6z",
  copy: "M9 9h11v11H9zM5 15H4a1 1 0 01-1-1V4a1 1 0 011-1h10a1 1 0 011 1v1",   // standards S1.7: two sheets
  clip: "M21.44 11.05l-9.19 9.19a5 5 0 01-7.07-7.07l9.19-9.19a3.5 3.5 0 014.95 4.95l-9.2 9.19a2 2 0 01-2.83-2.83l8.49-8.48",
};

export function Badge({ status }) {
  const map = {
    draft: ["gray", "Draft"], sent: ["blue", "Sent"], accepted: ["green", "Accepted"], declined: ["red", "Declined"],
    open: ["blue", "Open"], invoiced: ["green", "Invoiced"], fulfilled: ["green", "Fulfilled"],
    unpaid: ["amber", "Unpaid"], partial: ["blue", "Partial"], paid: ["green", "Paid"], overdue: ["red", "Overdue"],
    submitted: ["blue", "Submitted"], won: ["green", "Won"], lost: ["red", "Lost"], superseded: ["gray", "Superseded"],
    credit: ["blue", "Credit"],
    received: ["green", "Received"], closed: ["gray", "Closed"], cancelled: ["red", "Cancelled"],
    ready: ["blue", "Ready"],
  };
  const [c, l] = map[status] || ["gray", status];
  return <span className={"badge " + c}><span className="dot"></span>{l}</span>;
}

// Give it onClick and the card becomes a link to the page behind the figure.
export function Stat({ label, value, meta, tone, onClick, title }) {
  const link = onClick ? { role: "link", tabIndex: 0, title, onClick, onKeyDown: e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onClick(); } } } : {};
  return <div className={cls("stat", onClick && "linked")} {...link}><div className="lbl">{label}</div><div className={cls("val mono", tone)}>{value}</div>{meta && <div className="meta">{meta}</div>}</div>;
}

export function Empty({ icon, title, msg, action }) {
  return <div className="empty">
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.4"><path d={icon} /></svg>
    <div className="big">{title}</div><div style={{ maxWidth: 340, margin: "0 auto" }}>{msg}</div>
    {action && <div style={{ marginTop: 16 }}>{action}</div>}
  </div>;
}

export function Modal({ title, onClose, children, foot, wide }) {
  return <div className="overlay" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <div className={cls("modal", wide && "wide")}>
      <div className="modal-head"><h2>{title}</h2><button className="btn ghost icon" style={{ marginLeft: "auto" }} onClick={onClose}><Ico d={ICONS.x} size={18} /></button></div>
      <div className="modal-body">{children}</div>
      {foot && <div className="modal-foot">{foot}</div>}
    </div>
  </div>;
}

export function Field({ label, hint, children }) {
  return <div className="field"><label>{label}</label>{children}{hint && <span className="hint">{hint}</span>}</div>;
}

export function MenuItem({ children, onClick, accent, danger }) {
  return <button onClick={onClick} style={{
    display: "block", width: "100%", textAlign: "left", border: 0, background: "transparent",
    padding: "7px 10px", borderRadius: 6, cursor: "pointer", fontSize: 13, fontWeight: 500,
    color: danger ? "var(--neg)" : accent ? "var(--accent)" : "var(--ink)"
  }}
    onMouseEnter={e => e.currentTarget.style.background = "#F3F6FA"} onMouseLeave={e => e.currentTarget.style.background = "transparent"}>{children}</button>;
}

// Ledger's mark, "Double Entry": two L's that lock into one square, like debits
// and credits that balance. On the navy menu the tile is blue (the app icon,
// public/logo.svg, is navy with a white and a blue L).
export function BrandMark({ size = 30 }) {
  return <svg width={size} height={size} viewBox="0 0 64 64" className="brand-mark" role="img" aria-label="Ledger">
    <rect width="64" height="64" rx="14" fill="#1F6FEB"></rect>
    <path d="M13 13 H24 V40 H51 V51 H13 Z" fill="#FFFFFF"></path>
    <path d="M28 13 H51 V36 H40 V24 H28 Z" fill="#13233B"></path>
  </svg>;
}
