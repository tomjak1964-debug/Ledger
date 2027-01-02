# Ledger improvements — working list

Agreed with Tom on 2026-11-14 ("do all the things you recommended, in order"). Tick each item when it
is merged and live; note anything blocked and what it waits on. Keep this file current — it is the
list, not the conversation.

## 1. Protect what's already done
- [x] **Lock the books through 2026-10-31** (done 2026-11-14, data-fixes/2026-11-14_lock_books_through_oct.sql) (Settings → Accounts → Books locked through). Bank reconciled
      through Oct 31, both cards posted through October. Data change: backup first.
- [x] **Month-End Close page** (Rev 1.92) — per month: bank reconciled, each card statement posted, line of credit
      statement posted, payroll entry made, nothing left ready to invoice → *Lock the month*.
- [x] **Automated tests for the money logic** (20 tests, `npm test`) — journal (cash/accrual, credit memo netted into a receipt,
      itemized bills), bank matching (named payee first, groups, receipts under another date), statement
      parsers (PNC checking, PNC line of credit, card), aging. Runs with `npm test`.

## 2. Save time each month
- [x] **Payroll import (ADP)** (Rev 2.23; Journal Entries → Import Payroll) — unblocked 2027-01-01: Tom sent ADP's *Payroll Summary* (xlsx; one row per check
      date: Total Paid, Tax Withheld, Deductions, Net Pay, Employer Liability, Total Expenses). Each payroll is two
      bank debits — *Wage Pay* (net) and *ADP Tax* (withheld + employer). Import should book gross to 6000 and the
      employer share to 6100 and match the two bank lines. The 2026 *ADP Tax* debits were posted to 2380 Income Taxes
      Payable instead of expense; a correcting data fix is ready on the NUC (kept out of git — it holds pay figures),
      waiting on Tom's OK because it touches locked months.
- [x] **Cash-flow forecast** (Rev 1.93) on the dashboard — next 4–8 weeks: invoices by due date in; bills due,
      payroll, line-of-credit payment, card balances out; the low point.
- [—] **PNC Payments API / bank feed** — not available: PNC told Tom (2027-01-02) the company isn't big enough for
      developer API access. Statements stay imported by file (PDF / CSV), which the reconciliation already reads.

## 3. Year-end (January)
- [x] **W-9s:** R&H Witt Inc, Tailored Controls Design LLC, Unlimited Technologies have no Tax ID (none paid
      in 2026, so no 1099 due this year). Told Tom 2026-11-14.
- [x] **Year-End checklist** (Rev 1.94, on the Month-End Close page) — close the year, 1099 check (vendors over $600 without a Tax ID),
      accountant's reports, opening balances, lock the year.

## 4. Everyday polish
- [x] **Global search opens the record** (Rev 1.95) (invoice, bill, proposal, SO, contact) instead of just the page.
- [x] **Excel (.xlsx) exports** instead of CSV (Rev 1.96).
- [x] **Back button / DocActions toolbar** consistency (Rev 1.97) on Reports, quotes and purchase orders (standards gaps).
- [x] **Recurring invoices and bills** (Rev 1.98, migration 043).

## 5. Housekeeping
- [x] **Trim CLAUDE.md** (1,438 → ~330 lines; detail in docs/FEATURES.md and docs/HISTORY.md) to the skeleton the standards call for; move the feature detail into
      `docs/` pages it links to.

## 6. Premier reporting — Tier 1 (agreed 2027-01-01, from `docs/RESEARCH-reports-and-features.md`)
What the tax return needs and an audit looks at. Work in this order.
- [x] **Audit trail that can't be bypassed** (Rev 2.23, migration 047; Reports → Company → Audit Trail) — database triggers on every money table (invoices, bills, payments,
      expenses, journal entries, accounts, reconciliations, card / loan statements) recording who, when and old → new;
      an **Audit Trail report** (date / user / document filters, Excel, PDF); changes to a locked period flagged.
      Migration on the NUC (backup first). Replaces today's deletions-only `audit_log`.
- [x] **Comparative statements** (Rev 2.24) — Income Statement with prior-year and by-month columns; Balance Sheet beginning vs
      end of year (Schedule L); cash-basis titles ("… — Cash Basis").
- [x] **Statement of owner's equity** (Rev 2.25) — opening equity, net income, contributions, distributions, closing; ties to
      the balance sheet (M-2 / capital accounts).
- [x] **Fixed assets & depreciation** (Rev 2.26, migration 048) — asset register (date, cost, category, method, life, business-use %,
      disposal), depreciation schedule, the year's book depreciation posted as one journal entry; tax depreciation
      recorded as the CPA decides.
- [x] **Loan schedule / year summary** (Rev 2.27) — line of credit (and any loan): opening, advances, payments, interest and
      fees, closing, tied to the December statement.
- [x] **Year-end package for the CPA** (Rev 2.28; Month-End Close → Year-End) — one button: Income Statement, comparative Balance Sheet, Trial Balance,
      equity statement, GL detail, journal report, 1099 summary, loan summary, payroll summary, December
      reconciliations, A/R and A/P at 12/31 — one PDF plus an Excel workbook; with the audit trail it also answers an
      IRS records request.

## 7. Premier reporting — Tier 2 (agreed 2027-01-02, from `docs/RESEARCH-reports-and-features.md`)
What a premier package is expected to have. Work in this order.
- [x] **Drill-down** (Rev 2.29) — a report line opens what's behind it: a General Ledger, Journal or Audit Trail line its
      invoice / bill / expense / journal entry; an Income Statement, Balance Sheet or Trial Balance account the
      General Ledger on that account for the same dates.
- [x] **Journal report** (Rev 2.28, General Ledger group; in the year-end package).
- [x] **Budgets vs actuals** (Rev 2.30, migration 049) — a yearly budget by account and month; the Income Statement against it.
- [x] **P&L by customer / by job** (Rev 2.31, Profit by Customer; Job Costing covers jobs) — revenue and direct cost by customer for a range (Job Costing covers jobs).
- [—] **Use tax** — skipped by Tom 2027-01-02. Was: flag taxable purchases made without Michigan tax; a use-tax accrual report for the 5080 / 5081.
- [x] **Tax-return tags (M-1 helper)** (Rev 2.32, Book-to-Tax Adjustments) — mark accounts or lines as 50% meals, penalties, officer life insurance, so
      the CPA gets the book-to-tax items.
- [x] **Accountant access** (Rev 2.33; Users & Access → Accountant (read-only); Reports → Company → Changes After Close) — a read-only login for the CPA (the Viewer role nearly does it) and a report of
      changes made to locked periods (the audit trail flags them).
- [x] **Payroll import (ADP)** (Rev 2.23 — see section 2) and **Payroll Summary** (Rev 2.28).

## 8. Tier 3 — nice to have (started 2027-01-02)
- [x] **Faster loading** (Rev 2.34) — every page but the dashboard loads as its own chunk when first opened (Rev 2.34).
- [x] **Receipt photos** (Rev 2.35) — take a photo with the phone's camera straight onto an expense or bill.
- [x] **Bill approvals** (Rev 2.36, migration 050; limit $5,000) — bills over an amount need an admin's approval before Pay Bills will pay them.
- [ ] **Scheduled report emails** — needs a timer on the NUC (HomeServer session) and a server-side report; ask Tom.
- [ ] **Customer payment portal / online invoice payment** — needs a payment processor account (e.g. Stripe); ask Tom.
- [—] **Live bank feed** — not available (PNC; see section 2).
