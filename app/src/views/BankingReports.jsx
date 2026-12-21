// Reports → Banking & Credit Cards: the bank register, outstanding checks and
// deposits, the card statements, card activity, and the line of credit
// statements. The numbers come from calc/banking.js; the Reconciliation
// Summary that shares the category stays in Reports.jsx.
import { useState } from "react";
import { money, fmtDate, nameOf } from "../lib/helpers.js";
import { accountSettings, accountLabel } from "../calc/accounts.js";
import { bankRegister, outstandingItems, cardStatementRows, cardActivity, cardSpendSummary, locStatementRows } from "../calc/banking.js";
import AccountSelect from "../components/AccountSelect.jsx";
import { Empty, ICONS, SortTh, useTableSort } from "../components/ui.jsx";
import { downloadCSV, ReportCard } from "../components/reportKit.jsx";

const TYPE = { invoice: "Receipt", bill: "Payment", expense: "Expense", journal: "Journal", credit: "Credit" };
const typeOf = it => TYPE[it.type] || (it.type ? it.type[0].toUpperCase() + it.type.slice(1) : "");
const Stat = ({ label, value, meta, cls }) => <div className="stat"><div className="lbl">{label}</div><div className={"val mono " + (cls || "")}>{value}</div>{meta && <div className="meta">{meta}</div>}</div>;

// Which cash account (blank = the default, Checking).
function CashPick({ db, value, onChange }) {
  return <span className="no-print" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
    <span className="subtle">Account</span>
    <AccountSelect db={db} value={value} onChange={onChange} types={["Cash"]} blank={"Default — " + (accountLabel(db, accountSettings(db.settings).cash) || "Checking")} style={{ maxWidth: 240 }} />
  </span>;
}
// Which card / loan (blank = all).
function Pick({ list, value, onChange, all, label }) {
  return <span className="no-print" style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
    <span className="subtle">{label}</span>
    <select className="select" style={{ maxWidth: 220 }} value={value} onChange={e => onChange(e.target.value)}>
      <option value="">{all}</option>
      {list.map(c => <option key={c.account} value={String(c.account)}>{c.name}</option>)}
    </select>
  </span>;
}
const cardsOf = db => [...(accountSettings(db.settings).cards || [])].sort((a, b) => String(a.name).localeCompare(String(b.name)));
const loansOf = db => [...(accountSettings(db.settings).loans || [])].sort((a, b) => String(a.name).localeCompare(String(b.name)));

/* ---------- Bank Register ---------- */
export function BankRegisterReport({ db, from, to, rangeLabel: label }) {
  const [account, setAccount] = useState("");
  const r = bankRegister(db, { account, from, to });
  const acctName = accountLabel(db, r.account);
  const { sorted, sort, onSort } = useTableSort(r.rows, {
    date: x => x.date, type: x => typeOf(x), ref: x => x.ref || "", party: x => x.party || "", memo: x => x.memo || "",
    dep: x => x.deposit, pay: x => x.payment, bal: x => x.balance, cleared: x => x.clearedOn || "",
  }, { key: "date", dir: "asc" });
  const byDate = sort.key === "date" && sort.dir === "asc";
  const exportCSV = () => downloadCSV("bank-register", ["Date", "Type", "Ref", "Payee / Received From", "Memo", "Deposit", "Payment", "Balance", "Cleared"],
    sorted.map(x => [x.date, typeOf(x), x.ref || "", x.party || "", x.memo || "", x.deposit ? x.deposit.toFixed(2) : "", x.payment ? x.payment.toFixed(2) : "", x.balance.toFixed(2), x.clearedOn || ""]),
    `${acctName} · ${label}`);
  return <>
    <div className="grid" style={{ gridTemplateColumns: "repeat(4,1fr)", marginBottom: 16 }}>
      <Stat label="Opening Balance" value={money(r.opening)} meta={from ? "before " + fmtDate(from) : "start of the books"} />
      <Stat label="Deposits" value={money(r.deposits)} cls="pos" meta={`${r.rows.filter(x => x.deposit).length} items`} />
      <Stat label="Payments" value={money(r.payments)} cls="neg" meta={`${r.rows.filter(x => x.payment).length} items`} />
      <Stat label="Closing Balance" value={money(r.closing)} meta="the book balance at the end of the range" />
    </div>
    <ReportCard title="Bank Register" rangeLabel={`${acctName} · ${label}`} right={<><CashPick db={db} value={account} onChange={setAccount} />
      <button className="btn sm no-print" onClick={exportCSV}>Export Excel</button></>}>
      {r.rows.length === 0
        ? <Empty icon={ICONS.money} title="Nothing in this range" msg="Deposits and payments on this account in the date range show here, with the running balance." />
        : <table><thead><tr>
          <SortTh label="Date" col="date" sort={sort} onSort={onSort} />
          <SortTh label="Type" col="type" sort={sort} onSort={onSort} />
          <SortTh label="Ref" col="ref" sort={sort} onSort={onSort} />
          <SortTh label="Payee / Received From" col="party" sort={sort} onSort={onSort} />
          <SortTh label="Memo" col="memo" sort={sort} onSort={onSort} />
          <SortTh label="Deposit" col="dep" sort={sort} onSort={onSort} num />
          <SortTh label="Payment" col="pay" sort={sort} onSort={onSort} num />
          <SortTh label="Balance" col="bal" sort={sort} onSort={onSort} num />
          <SortTh label="Cleared" col="cleared" sort={sort} onSort={onSort} /></tr></thead>
          <tbody>
            {byDate && <tr className="sub-row"><td className="subtle nowrap">{from ? fmtDate(from) : ""}</td><td colSpan={6} className="subtle">Opening balance</td><td className="num" style={{ fontWeight: 600 }}>{money(r.opening)}</td><td></td></tr>}
            {sorted.map(x => <tr key={x.key}>
              <td className="subtle nowrap">{fmtDate(x.date)}</td><td className="subtle">{typeOf(x)}</td><td className="mono">{x.ref || "—"}</td>
              <td>{x.party || ""}</td><td className="subtle" style={{ maxWidth: 280 }}>{x.memo}</td>
              <td className="num">{x.deposit ? money(x.deposit) : ""}</td><td className="num">{x.payment ? money(x.payment) : ""}</td>
              <td className="num" style={{ fontWeight: 600 }}>{money(x.balance)}</td>
              <td className="subtle nowrap">{x.clearedOn ? "✓ " + fmtDate(x.clearedOn) : <span style={{ color: "var(--warn)" }}>Outstanding</span>}</td>
            </tr>)}
          </tbody></table>}
      <div className="card-body subtle" style={{ paddingTop: 10 }}>The account's ledger lines — receipts, bill payments, expenses paid from it and journal entries. Cleared is the date of the bank statement it was ticked on in Bank Reconciliation; the running balance reads in date order.</div>
    </ReportCard>
  </>;
}

/* ---------- Outstanding Checks & Deposits ---------- */
export function OutstandingReport({ db, asOf }) {
  const [account, setAccount] = useState("");
  const o = outstandingItems(db, { account, asOf });
  const acctName = accountLabel(db, o.account);
  const { sorted, sort, onSort } = useTableSort(o.rows, {
    date: x => x.date, age: x => x.age, type: x => typeOf(x), ref: x => x.ref || "", party: x => x.party || "", memo: x => x.memo || "", amount: x => x.amount,
  }, { key: "date", dir: "asc" });
  const exportCSV = () => downloadCSV("outstanding-items", ["Date", "Days", "Type", "Ref", "Payee / Received From", "Memo", "Deposit", "Payment"],
    sorted.map(x => [x.date, x.age, typeOf(x), x.ref || "", x.party || "", x.memo || "", x.amount > 0 ? x.amount.toFixed(2) : "", x.amount < 0 ? (-x.amount).toFixed(2) : ""]),
    `${acctName} · as of ${o.asOf}`);
  return <>
    <div className="grid" style={{ gridTemplateColumns: "repeat(4,1fr)", marginBottom: 16 }}>
      <Stat label="Book Balance" value={money(o.book)} meta={"as of " + fmtDate(o.asOf)} />
      <Stat label="Deposits in Transit" value={money(o.deposits)} cls="pos" meta={`${o.rows.filter(x => x.amount > 0).length} not yet on a statement`} />
      <Stat label="Outstanding Checks & Payments" value={money(o.payments)} cls="neg" meta={`${o.rows.filter(x => x.amount < 0).length} not yet cleared`} />
      <Stat label="Bank Should Show" value={money(o.bank)} meta={o.lastRecon ? `last reconciled ${fmtDate(o.lastRecon.statementDate)}` : "no statement reconciled yet"} />
    </div>
    <ReportCard title="Outstanding Checks & Deposits" rangeLabel={`${acctName} · As of ${fmtDate(o.asOf)}`} right={<><CashPick db={db} value={account} onChange={setAccount} />
      <button className="btn sm no-print" onClick={exportCSV}>Export Excel</button></>}>
      {o.rows.length === 0
        ? <Empty icon={ICONS.check} title="Nothing outstanding" msg="Every deposit and payment on or before this date has cleared on a reconciled statement." />
        : <table><thead><tr>
          <SortTh label="Date" col="date" sort={sort} onSort={onSort} />
          <SortTh label="Days" col="age" sort={sort} onSort={onSort} num />
          <SortTh label="Type" col="type" sort={sort} onSort={onSort} />
          <SortTh label="Ref" col="ref" sort={sort} onSort={onSort} />
          <SortTh label="Payee / Received From" col="party" sort={sort} onSort={onSort} />
          <SortTh label="Memo" col="memo" sort={sort} onSort={onSort} />
          <SortTh label="Amount" col="amount" sort={sort} onSort={onSort} num /></tr></thead>
          <tbody>{sorted.map(x => <tr key={x.key}>
            <td className="subtle nowrap">{fmtDate(x.date)}</td>
            <td className="num" style={{ color: x.age > 60 ? "var(--neg)" : x.age > 30 ? "var(--warn)" : undefined }}>{x.age}</td>
            <td className="subtle">{typeOf(x)}</td><td className="mono">{x.ref || "—"}</td><td>{x.party || ""}</td>
            <td className="subtle" style={{ maxWidth: 280 }}>{x.memo}</td>
            <td className="num" style={{ color: x.amount < 0 ? "var(--neg)" : "var(--pos)" }}>{money(x.amount)}</td>
          </tr>)}</tbody></table>}
      <div className="card-body subtle" style={{ paddingTop: 10 }}>In the books on or before the date and not cleared on any statement reconciled up to it. Bank should show = book balance − deposits in transit + outstanding checks. A check months old may need a stop-payment or reissue; a deposit that never cleared needs looking into.</div>
    </ReportCard>
  </>;
}

/* ---------- Credit Card Statements ---------- */
export function CardStatementsReport({ db, from, to, rangeLabel: label }) {
  const [card, setCard] = useState("");
  const rows = cardStatementRows(db, { from, to, card });
  const cardName = card ? cardsOf(db).find(c => String(c.account) === card)?.name : "All cards";
  const { sorted, sort, onSort } = useTableSort(rows, {
    date: x => x.closingDate, card: x => x.card, prev: x => Number(x.previousBalance) || 0, charges: x => x.charges, credits: x => x.credits,
    payments: x => x.payments, next: x => Number(x.newBalance) || 0, business: x => x.business, personal: x => x.personal, check: x => Math.abs(x.check || 0),
  }, { key: "date", dir: "desc" });
  const tot = k => rows.reduce((t, x) => t + (Number(x[k]) || 0), 0);
  const exportCSV = () => downloadCSV("card-statements", ["Closing Date", "Card", "Previous Balance", "Charges", "Credits", "Payments", "New Balance", "Business", "Personal", "Ties Out"],
    sorted.map(x => [x.closingDate, x.card, (Number(x.previousBalance) || 0).toFixed(2), x.charges.toFixed(2), x.credits.toFixed(2), x.payments.toFixed(2), (Number(x.newBalance) || 0).toFixed(2),
      x.business.toFixed(2), x.personal.toFixed(2), x.check == null ? "" : Math.abs(x.check) < 0.005 ? "Yes" : "Off " + x.check.toFixed(2)]), `${cardName} · ${label}`);
  return <>
    <div className="grid" style={{ gridTemplateColumns: "repeat(4,1fr)", marginBottom: 16 }}>
      <Stat label="Statements" value={rows.length} meta={cardName} />
      <Stat label="Charges" value={money(tot("charges"))} meta={`credits ${money(tot("credits"))}`} />
      <Stat label="Business / Personal" value={`${money(tot("business"))}`} meta={`personal ${money(tot("personal"))} — owner draws`} />
      <Stat label="Paid" value={money(-tot("payments"))} cls="neg" meta="payments on these statements" />
    </div>
    <ReportCard title="Credit Card Statements" rangeLabel={`${cardName} · ${label}`} right={<><Pick list={cardsOf(db)} value={card} onChange={setCard} all="All cards" label="Card" />
      <button className="btn sm no-print" onClick={exportCSV}>Export Excel</button></>}>
      {rows.length === 0
        ? <Empty icon={ICONS.money} title="No statements closing in this range" msg="Post a card statement under System → Credit Cards and it appears here." />
        : <table><thead><tr>
          <SortTh label="Closing" col="date" sort={sort} onSort={onSort} />
          <SortTh label="Card" col="card" sort={sort} onSort={onSort} />
          <SortTh label="Previous" col="prev" sort={sort} onSort={onSort} num />
          <SortTh label="Charges" col="charges" sort={sort} onSort={onSort} num />
          <SortTh label="Credits" col="credits" sort={sort} onSort={onSort} num />
          <SortTh label="Payments" col="payments" sort={sort} onSort={onSort} num />
          <SortTh label="New Balance" col="next" sort={sort} onSort={onSort} num />
          <SortTh label="Business" col="business" sort={sort} onSort={onSort} num />
          <SortTh label="Personal" col="personal" sort={sort} onSort={onSort} num />
          <SortTh label="Ties Out" col="check" sort={sort} onSort={onSort} /></tr></thead>
          <tbody>{sorted.map(x => <tr key={x.id}>
            <td className="subtle nowrap">{fmtDate(x.closingDate)}</td><td>{x.card}</td>
            <td className="num">{money(Number(x.previousBalance) || 0)}</td><td className="num">{money(x.charges)}</td>
            <td className="num">{x.credits ? money(x.credits) : ""}</td><td className="num">{x.payments ? money(x.payments) : ""}</td>
            <td className="num" style={{ fontWeight: 600 }}>{money(Number(x.newBalance) || 0)}</td>
            <td className="num">{money(x.business)}</td><td className="num">{money(x.personal)}</td>
            <td style={{ color: x.check != null && Math.abs(x.check) > 0.005 ? "var(--neg)" : "var(--pos)", fontWeight: 600 }}>
              {x.check == null ? "—" : Math.abs(x.check) < 0.005 ? "✓" : "Off " + money(x.check)}</td>
          </tr>)}</tbody></table>}
      <div className="card-body subtle" style={{ paddingTop: 10 }}>Each posted statement: previous balance + charges + credits + payments = new balance (Ties Out). Business charges post as expenses or vendor bill payments; personal charges post to owner draws on the closing date.</div>
    </ReportCard>
  </>;
}

/* ---------- Credit Card Activity ---------- */
export function CardActivityReport({ db, from, to, rangeLabel: label }) {
  const [card, setCard] = useState("");
  const [detail, setDetail] = useState(true);
  const act = cardActivity(db, { from, to, card });
  const cardName = card ? cardsOf(db).find(c => String(c.account) === card)?.name : "All cards";
  const where = r => r.use === "personal" ? "Owner draws" : r.vendorId ? "Bill paid · " + nameOf(db, r.vendorId) : accountLabel(db, r.account) || "—";
  const det = useTableSort(act.rows, {
    date: r => r.date, card: r => r.card, desc: r => r.desc, use: r => r.use, where: r => where(r), amount: r => r.amount,
  }, { key: "date", dir: "asc" });
  const groups = cardSpendSummary(act).map(g => ({ ...g, label: g.use === "personal" ? "Personal — " + g.card : g.vendorId ? "Vendor bills · " + nameOf(db, g.vendorId) : accountLabel(db, g.account) || "No account" }));
  const sum = useTableSort(groups, { label: g => g.label, use: g => g.use, count: g => g.count, amount: g => g.amount }, { key: "amount", dir: "desc" });
  const exportCSV = () => detail
    ? downloadCSV("card-activity", ["Date", "Card", "Description", "Business / Personal", "Posted To", "Amount"],
      det.sorted.map(r => [r.date, r.card, r.desc, r.use === "personal" ? "Personal" : r.use === "business" ? "Business" : "", where(r), r.amount.toFixed(2)]), `${cardName} · ${label}`)
    : downloadCSV("card-spending", ["Posted To", "Business / Personal", "Charges", "Amount"],
      sum.sorted.map(g => [g.label, g.use === "personal" ? "Personal" : "Business", g.count, g.amount.toFixed(2)]), `${cardName} · ${label}`);
  return <>
    <div className="grid" style={{ gridTemplateColumns: "repeat(3,1fr)", marginBottom: 16 }}>
      <Stat label="Business" value={money(act.business)} meta={`${act.rows.filter(r => r.use === "business").length} charges and credits`} />
      <Stat label="Personal" value={money(act.personal)} meta="to owner draws" />
      <Stat label="Total" value={money(act.total)} meta={cardName} />
    </div>
    <ReportCard title={detail ? "Credit Card Activity" : "Credit Card Spending by Account"} rangeLabel={`${cardName} · ${label}`} right={<>
      <Pick list={cardsOf(db)} value={card} onChange={setCard} all="All cards" label="Card" />
      <div className="pill-tabs no-print">
        <button className={detail ? "" : "on"} onClick={() => setDetail(false)}>Summary</button>
        <button className={detail ? "on" : ""} onClick={() => setDetail(true)}>Detail</button>
      </div>
      <button className="btn sm no-print" onClick={exportCSV}>Export Excel</button></>}>
      {act.rows.length === 0
        ? <Empty icon={ICONS.money} title="No card charges in this range" msg="Charges on posted card statements, dated in the range, show here." />
        : detail
          ? <table><thead><tr>
            <SortTh label="Date" col="date" sort={det.sort} onSort={det.onSort} />
            <SortTh label="Card" col="card" sort={det.sort} onSort={det.onSort} />
            <SortTh label="Description" col="desc" sort={det.sort} onSort={det.onSort} />
            <SortTh label="Business / Personal" col="use" sort={det.sort} onSort={det.onSort} />
            <SortTh label="Posted To" col="where" sort={det.sort} onSort={det.onSort} />
            <SortTh label="Amount" col="amount" sort={det.sort} onSort={det.onSort} num /></tr></thead>
            <tbody>{det.sorted.map(r => <tr key={r.id}>
              <td className="subtle nowrap">{fmtDate(r.date)}</td><td className="subtle">{r.card}</td><td>{r.desc}{r.kind === "credit" && <span className="subtle"> · credit</span>}</td>
              <td>{r.use === "personal" ? "Personal" : r.use === "business" ? "Business" : "—"}</td><td className="subtle">{where(r)}</td>
              <td className="num">{money(r.amount)}</td></tr>)}</tbody></table>
          : <table><thead><tr>
            <SortTh label="Posted To" col="label" sort={sum.sort} onSort={sum.onSort} />
            <SortTh label="Business / Personal" col="use" sort={sum.sort} onSort={sum.onSort} />
            <SortTh label="Charges" col="count" sort={sum.sort} onSort={sum.onSort} num />
            <SortTh label="Amount" col="amount" sort={sum.sort} onSort={sum.onSort} num /></tr></thead>
            <tbody>{sum.sorted.map(g => <tr key={g.key}>
              <td style={{ fontWeight: 600 }}>{g.label}</td><td className="subtle">{g.use === "personal" ? "Personal" : "Business"}</td>
              <td className="num">{g.count}</td><td className="num">{money(g.amount)}</td></tr>)}
              <tr className="tot"><td colSpan={3} style={{ fontWeight: 700 }}>Total</td><td className="num" style={{ fontWeight: 700 }}>{money(act.total)}</td></tr>
            </tbody></table>}
      <div className="card-body subtle" style={{ paddingTop: 10 }}>Charges and credits on posted card statements, by the date of the charge; card payments are left out (they're on the bank side). Summary adds business spending up by expense account — or by vendor where a charge paid a vendor's bill — and personal by card.</div>
    </ReportCard>
  </>;
}

/* ---------- Line of Credit Statements ---------- */
export function LocStatementsReport({ db, from, to, rangeLabel: label }) {
  const [loan, setLoan] = useState("");
  const rows = locStatementRows(db, { from, to, loan });
  const loanName = loan ? loansOf(db).find(c => String(c.account) === loan)?.name : (loansOf(db).length === 1 ? loansOf(db)[0].name : "All lines of credit");
  const { sorted, sort, onSort } = useTableSort(rows, {
    date: x => x.closingDate, loan: x => x.loan, prev: x => Number(x.previousBalance) || 0, adv: x => x.advances, pay: x => x.payments,
    int: x => x.interest, fee: x => x.fees, next: x => Number(x.newBalance) || 0, check: x => Math.abs(x.check || 0),
  }, { key: "date", dir: "asc" });
  const tot = k => rows.reduce((t, x) => t + (Number(x[k]) || 0), 0);
  const exportCSV = () => downloadCSV("line-of-credit-statements", ["Closing Date", "Line", "Previous Balance", "Advances", "Payments", "Interest", "Fees", "Credits", "New Balance", "Ties Out"],
    sorted.map(x => [x.closingDate, x.loan, (Number(x.previousBalance) || 0).toFixed(2), x.advances.toFixed(2), x.payments.toFixed(2), x.interest.toFixed(2), x.fees.toFixed(2), x.credits.toFixed(2),
      (Number(x.newBalance) || 0).toFixed(2), x.check == null ? "" : Math.abs(x.check) < 0.005 ? "Yes" : "Off " + x.check.toFixed(2)]), `${loanName} · ${label}`);
  const last = [...rows].sort((a, b) => b.closingDate.localeCompare(a.closingDate))[0];
  return <>
    <div className="grid" style={{ gridTemplateColumns: "repeat(4,1fr)", marginBottom: 16 }}>
      <Stat label="Drawn" value={money(tot("advances"))} meta="advances in the range" />
      <Stat label="Paid" value={money(-tot("payments"))} cls="neg" meta="payments in the range" />
      <Stat label="Interest & Fees" value={money(tot("interest") + tot("fees"))} cls="neg" meta={`interest ${money(tot("interest"))} · fees ${money(tot("fees"))}`} />
      <Stat label="Balance" value={last ? money(Number(last.newBalance) || 0) : "—"} meta={last ? "at " + fmtDate(last.closingDate) : "no statement in range"} />
    </div>
    <ReportCard title="Line of Credit Statements" rangeLabel={`${loanName} · ${label}`} right={<>
      {loansOf(db).length > 1 && <Pick list={loansOf(db)} value={loan} onChange={setLoan} all="All lines of credit" label="Line" />}
      <button className="btn sm no-print" onClick={exportCSV}>Export Excel</button></>}>
      {rows.length === 0
        ? <Empty icon={ICONS.money} title="No statements closing in this range" msg="Post a line of credit statement under System → Line of Credit and it appears here." />
        : <table><thead><tr>
          <SortTh label="Closing" col="date" sort={sort} onSort={onSort} />
          <SortTh label="Line" col="loan" sort={sort} onSort={onSort} />
          <SortTh label="Previous" col="prev" sort={sort} onSort={onSort} num />
          <SortTh label="Advances" col="adv" sort={sort} onSort={onSort} num />
          <SortTh label="Payments" col="pay" sort={sort} onSort={onSort} num />
          <SortTh label="Interest" col="int" sort={sort} onSort={onSort} num />
          <SortTh label="Fees" col="fee" sort={sort} onSort={onSort} num />
          <SortTh label="New Balance" col="next" sort={sort} onSort={onSort} num />
          <SortTh label="Ties Out" col="check" sort={sort} onSort={onSort} /></tr></thead>
          <tbody>{sorted.map(x => <tr key={x.id}>
            <td className="subtle nowrap">{fmtDate(x.closingDate)}</td><td>{x.loan}</td>
            <td className="num">{money(Number(x.previousBalance) || 0)}</td><td className="num">{x.advances ? money(x.advances) : ""}</td>
            <td className="num">{x.payments ? money(x.payments) : ""}</td><td className="num">{x.interest ? money(x.interest) : ""}</td>
            <td className="num">{x.fees ? money(x.fees) : ""}</td><td className="num" style={{ fontWeight: 600 }}>{money(Number(x.newBalance) || 0)}</td>
            <td style={{ color: x.check != null && Math.abs(x.check) > 0.005 ? "var(--neg)" : "var(--pos)", fontWeight: 600 }}>
              {x.check == null ? "—" : Math.abs(x.check) < 0.005 ? "✓" : "Off " + money(x.check)}</td>
          </tr>)}
            <tr className="tot"><td colSpan={3} style={{ fontWeight: 700 }}>Total</td><td className="num">{money(tot("advances"))}</td><td className="num">{money(tot("payments"))}</td>
              <td className="num">{money(tot("interest"))}</td><td className="num">{money(tot("fees"))}</td><td colSpan={2}></td></tr>
          </tbody></table>}
      <div className="card-body subtle" style={{ paddingTop: 10 }}>Each posted statement: previous balance + advances + payments + interest + fees + credits = new balance (Ties Out). Interest and fees are the cost of the line for the range.</div>
    </ReportCard>
  </>;
}
