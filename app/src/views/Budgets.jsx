// System → Budgets (migration 049, calc/budget.js): a fiscal year's budget, one row per income / cost / expense
// account, twelve months across. Start it from last year's actuals (with a % change), or type a yearly total and
// spread it evenly; Reports → Budget vs Actual sets it against the ledger.
import { useState, useMemo } from "react";
import { money, todayISO } from "../lib/helpers.js";
import { round2 } from "../calc/ledger.js";
import { TYPE_GROUP, accountsOfType } from "../calc/accounts.js";
import { fiscalMonths, actualsByMonth } from "../calc/budget.js";
import { Ico, ICONS, Empty } from "../components/ui.jsx";
import { downloadCSV } from "../components/reportKit.jsx";

const GROUPS = [["income", "Revenue"], ["cos", "Cost of Sales"], ["expense", "Expenses"]];

export default function BudgetsView({ db, actions, toast, readOnly }) {
  const thisYear = Number(todayISO().slice(0, 4));
  const [year, setYear] = useState(thisYear);
  const months = fiscalMonths(db, year);
  const chart = useMemo(() => accountsOfType(db, null).filter(a => ["income", "cos", "expense"].includes(TYPE_GROUP[a.type])), [db.accounts]);   // eslint-disable-line react-hooks/exhaustive-deps
  const saved = useMemo(() => new Map((db.budgets || []).filter(b => b.year === year).map(b => [String(b.account), b])), [db.budgets, year]);
  const blank = () => Object.fromEntries(chart.map(a => [String(a.number), saved.get(String(a.number))?.months.map(String) || Array(12).fill("")]));
  const [grid, setGrid] = useState(blank);
  const [loadedFor, setLoadedFor] = useState(year);
  if (loadedFor !== year) { setLoadedFor(year); setGrid(blank()); }
  const [pct, setPct] = useState("0");
  const [onlyUsed, setOnlyUsed] = useState(true);
  const [busy, setBusy] = useState(false);
  const last = useMemo(() => actualsByMonth(db, year - 1), [db, year]);
  const val = v => Number(v) || 0;
  const rowTotal = n => round2((grid[n] || []).reduce((s, v) => s + val(v), 0));
  const setCell = (n, i, v) => setGrid(g => ({ ...g, [n]: (g[n] || Array(12).fill("")).map((x, j) => j === i ? v : x) }));
  const spread = (n, total) => { const each = round2(val(total) / 12); setGrid(g => ({ ...g, [n]: months.map((_, i) => String(i < 11 ? each : round2(val(total) - each * 11))) })); };
  const fillFromLast = () => {
    if (!confirm(`Replace the ${year} budget on screen with ${year - 1}'s actuals${val(pct) ? `, ${val(pct) > 0 ? "+" : ""}${val(pct)}%` : ""}?`)) return;
    const f = 1 + val(pct) / 100;
    setGrid(Object.fromEntries(chart.map(a => [String(a.number), (last.get(String(a.number)) || Array(12).fill(0)).map(v => (Math.abs(v) > 0.005 ? String(round2(v * f)) : ""))])));
  };
  const dirty = chart.some(a => { const n = String(a.number), s = saved.get(n)?.months || Array(12).fill(0); return (grid[n] || []).some((v, i) => Math.abs(val(v) - s[i]) > 0.005); });
  const save = async () => {
    setBusy(true);
    const rows = chart.map(a => { const n = String(a.number); return { id: saved.get(n)?.id, account: n, months: (grid[n] || Array(12).fill("")).map(val) }; })
      .filter(r => r.id || r.months.some(v => Math.abs(v) > 0.005));
    const ok = await actions.saveBudgets(year, rows);
    setBusy(false);
    if (ok) toast(`${year} budget saved`);
  };
  const used = a => { const n = String(a.number); return rowTotal(n) !== 0 || last.has(n); };
  const shown = g => chart.filter(a => TYPE_GROUP[a.type] === g && (!onlyUsed || used(a)));
  const groupTotal = (g, i) => round2(shown(g).reduce((s, a) => s + (i == null ? rowTotal(String(a.number)) : val(grid[String(a.number)]?.[i])), 0));
  const netAt = i => round2(groupTotal("income", i) - groupTotal("cos", i) - groupTotal("expense", i));
  const exportCSV = () => downloadCSV("budget-" + year, ["Account", ...months.map(m => m.label), "Total"],
    chart.filter(a => rowTotal(String(a.number)) !== 0).map(a => [`${a.number} ${a.name}`, ...(grid[String(a.number)] || []).map(v => val(v).toFixed(2)), rowTotal(String(a.number)).toFixed(2)]));

  return <div>
    <div className="toolbar">
      <span className="subtle">Fiscal year</span>
      <select className="select" style={{ maxWidth: 110 }} value={year} onChange={e => { if (!dirty || confirm("Leave without saving the changes on screen?")) setYear(Number(e.target.value)); }}>
        {[thisYear - 1, thisYear, thisYear + 1].map(y => <option key={y} value={y}>{y}</option>)}</select>
      {!readOnly && <span style={{ display: "inline-flex", gap: 6, alignItems: "center" }}>
        <button className="btn sm" onClick={fillFromLast}>Fill from {year - 1} actuals</button>
        <input className="input mono" style={{ width: 70 }} value={pct} onChange={e => setPct(e.target.value)} title="Change on last year, %" /><span className="subtle">%</span></span>}
      <label className="subtle" style={{ display: "inline-flex", gap: 6, alignItems: "center" }}><input type="checkbox" checked={onlyUsed} onChange={e => setOnlyUsed(e.target.checked)} />Only accounts in use</label>
      <button className="btn sm" style={{ marginLeft: "auto" }} onClick={exportCSV}>Export Excel</button>
      {!readOnly && <button className="btn primary" disabled={busy || !dirty} onClick={save}><Ico d={ICONS.check} size={15} />{busy ? "Saving…" : "Save Budget"}</button>}
    </div>
    <p className="subtle" style={{ marginTop: 0 }}>Revenue and expenses are both entered as positive amounts. Type a yearly figure in the Total column to spread it evenly over the months.
      Reports → Budget vs Actual sets this against the books.</p>
    {chart.length === 0 ? <div className="card"><Empty icon={ICONS.reports} title="No chart of accounts" msg="Load the chart under System → Chart of Accounts first." /></div>
      : <div className="card" style={{ overflowX: "auto" }}>
        <table className="li-table" data-editing={dirty ? "" : undefined}><thead><tr><th style={{ minWidth: 200 }}>Account</th>
          {months.map(m => <th key={m.key} className="num" style={{ minWidth: 86 }}>{m.label}</th>)}<th className="num" style={{ minWidth: 100 }}>Total</th>
          <th className="num subtle" style={{ minWidth: 100 }}>{year - 1} actual</th></tr></thead>
          <tbody>
            {GROUPS.map(([g, title]) => shown(g).length === 0 ? null : [
              <tr key={"h" + g}><td colSpan={15} style={{ fontWeight: 700, paddingTop: 12 }}>{title}</td></tr>,
              ...shown(g).map(a => { const n = String(a.number); return <tr key={n}>
                <td style={{ paddingLeft: 20 }}><span className="mono subtle">{a.number}</span> {a.name}</td>
                {months.map((m, i) => <td key={m.key}><input className="input mono" style={{ textAlign: "right", padding: "4px 6px" }} disabled={readOnly}
                  value={grid[n]?.[i] ?? ""} onChange={e => setCell(n, i, e.target.value)} /></td>)}
                <td><input className="input mono" style={{ textAlign: "right", padding: "4px 6px", fontWeight: 600 }} disabled={readOnly} key={rowTotal(n)}
                  defaultValue={rowTotal(n) ? rowTotal(n).toFixed(2) : ""} title="Type a yearly total to spread it evenly"
                  onBlur={e => { if (Math.abs(val(e.target.value) - rowTotal(n)) > 0.005) spread(n, e.target.value); }} /></td>
                <td className="num subtle">{last.has(n) ? money(round2(last.get(n).reduce((s, v) => s + v, 0))) : "—"}</td>
              </tr>; }),
              <tr key={"t" + g} style={{ fontWeight: 700 }}><td style={{ paddingLeft: 20 }}>Total {title.toLowerCase()}</td>
                {months.map((m, i) => <td key={m.key} className="num">{money(groupTotal(g, i))}</td>)}<td className="num">{money(groupTotal(g))}</td><td></td></tr>,
            ])}
            <tr style={{ fontWeight: 700 }}><td style={{ borderTop: "2px solid var(--ink)" }}>Net income</td>
              {months.map((m, i) => <td key={m.key} className="num" style={{ borderTop: "2px solid var(--ink)" }}>{money(netAt(i))}</td>)}
              <td className="num" style={{ borderTop: "2px solid var(--ink)" }}>{money(round2(groupTotal("income") - groupTotal("cos") - groupTotal("expense")))}</td><td style={{ borderTop: "2px solid var(--ink)" }}></td></tr>
          </tbody></table>
      </div>}
  </div>;
}
