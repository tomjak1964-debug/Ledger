# Reports and features: what's required, what others offer, what Ledger lacks

Research done 2027-01-01 for Tom: what a US small business's books must produce (IRS, tax preparer, audit,
Michigan), what QuickBooks Online, Xero, Sage 50 (Peachtree) and Zoho Books offer, and where Ledger stands.
A proposal, not the agreed list — items move to `docs/IMPROVEMENTS.md` only when Tom picks them. Sources at the end;
anything marked *(unverified)* came from secondary sources and should be confirmed with the CPA.

## What the law and an examiner actually look at

- **Records (IRS):** proof of every receipt and expense (invoices, deposit records, canceled checks / EFT proof, card
  statements, receipts), asset records (cost, date, depreciation taken, disposal), employment tax records. Software
  books are fine if they clearly show income and expenses; electronic records carry the same rules as paper. [1][3]
- **How long:** 3 years normally; 6 if income was under-reported by 25%+; 7 for a bad-debt deduction; 4 for payroll
  records; asset records until 3 years after the year the asset is sold; forever if no return was filed. [2]
- **In an audit** the examiner asks (Form 4564) for the **software file itself** — the original, not one rebuilt or
  re-keyed for the exam year — plus admin access, often for a 14-month window. [4] Then they **tie the books to the
  return**, analyse **bank reconciliations and deposits against gross receipts**, the **balance sheet**, and the
  **general journal and ledger** (IRM 4.10.3). [8]
- **What the preparer needs at year end:** full-year P&L; balance sheet at the start and end of the year; trial
  balance; general ledger detail; December bank and card reconciliations; **loan balances tied to the lender's
  statement, with the year's interest split from principal**; A/R and A/P at 12/31; **fixed asset additions and the
  depreciation schedule**; payroll returns (W-2, 941, 940); **1099 totals per vendor**; **owner distributions and
  contributions**. [10][11][12]
- **TMJ is over the thresholds** that make the return carry a **balance sheet (Schedule L), book-to-tax
  reconciliation (M-1) and equity roll-forward (M-2)** — receipts of ~$930k are well past the $250k exemption — and,
  if taxed as an S-corp, **Form 1125-E (officer compensation)** at $500k+ receipts. [13][14][15] *(Which return TMJ
  files — 1120-S or 1065 — is for the CPA to confirm.)*
- **Cash-basis statements** should say so in their titles ("Statement of Revenues and Expenses — Cash Basis"). A cash
  flow statement is optional on a cash basis. [19]
- **Michigan:** the **1099-NEC state copy must be filed with Michigan Treasury** for Michigan payees (Michigan does not
  get 1099s filed through IRS IRIS — make sure the e-file service files the state copy). [26][28] **6% use tax** is owed
  on taxable items bought without Michigan tax, including items used up in providing a service. [23] Sales/use tax
  returns 5080 (monthly/quarterly) and 5081 (annual). [24][25] The Flow-Through Entity tax election is the CPA's call. [29]

## The minimum an accountant expects — and Ledger today

| # | Report / capability | Ledger today | Gap |
|---|---|---|---|
| 1 | Income statement / P&L, any range, **prior-year comparison**, titled with its basis | Income Statement (= Profit & Loss since Rev 2.22): period + year to date; basis in a footnote | No prior-year or monthly columns; basis not in the title |
| 2 | Balance sheet at any date, **start and end of year side by side** (Schedule L) | Balance Sheet as of one date | No comparative columns |
| 3 | Trial balance, before and after the CPA's adjustments | Trial Balance | — (adjustments go in as journal entries) |
| 4 | GL detail / transaction detail by account, **drilling to the document** | General Ledger | No click-through to the invoice / bill / entry |
| 5 | Journal report — every entry, including manual ones | Journal Entries page | No report form (print / PDF / Excel with the rest) |
| 6 | Bank and card reconciliation reports per month | Reconciliation Summary, Bank Register, Outstanding, Card Statements | — |
| 7 | A/R and A/P aging, open invoices, unpaid bills | Aged Receivables / Payables, registers | — |
| 8 | **Fixed asset register and depreciation schedule** | Accounts of type Fixed Assets / Accumulated Depreciation only | **Missing** — no register, no schedule |
| 9 | **Loan schedule**: balance tied to lender, interest vs principal for the year | Line of Credit Statements (interest posted monthly) | No year summary (opening, advances, payments, interest, closing) |
| 10 | **Owner equity activity** — distributions, contributions, officer pay; equity roll-forward | Distributions / Paid-in Capital accounts | **No statement of owner's equity** / M-2 roll-forward |
| 11 | 1099 vendor summary/detail at the current limit, TINs on file | 1099 Vendor Report, $2,000 from 2026, E-file CSV (Rev 2.21) | Michigan state copy is the service's job — note it |
| 12 | Payroll summaries tying to W-2 / 941 / 940; **sales and use tax** tying to 5080 / 5081 | Sales Tax report; payroll not in Ledger (ADP import blocked on a sample file) | Payroll; **use tax** not tracked |
| 13 | **Audit trail** — every change, who/when, can't be turned off; period lock; changes-after-close report | Books lock (Settings → Accounts); `audit_log` records **deletions only**, written by the app, last 50 shown in Settings | **Weakest area** — no record of edits, no old/new values, no report |
| 14 | **Complete export** of the books and their change history, for an IRS request | Settings → Backups (JSON) and the NUC's nightly database dump | No accountant-readable "audit package" (GL + journal + audit trail as Excel) |

## Proposed roadmap, ranked

### Tier 1 — needed for the tax return and to hold up in an audit
1. **Audit trail that can't be bypassed** — database triggers on every money table (invoices, bills, payments,
   expenses, journal entries, accounts, reconciliations, card/loan statements) writing who, when, what changed, old →
   new; an **Audit Trail report** (filter by date / user / document, Excel, PDF); and **changes made to a locked
   period** flagged. QuickBooks' log can't be turned off and is kept 2 years; Sage's is Premium-only. [36][38]
   *Needs a migration on the NUC.*
2. **Comparative statements** — Income Statement with **prior-year** and **by-month** columns; Balance Sheet with
   **beginning vs end of year** (what Schedule L wants); cash-basis titles ("… — Cash Basis").
3. **Statement of owner's equity** — opening equity, net income, contributions, distributions, closing; ties to the
   balance sheet (M-2 / capital accounts).
4. **Fixed assets & depreciation** — an asset register (date, cost, category, method, life, business use %, disposal)
   and a depreciation schedule, posting the year's book depreciation as one journal entry. QuickBooks has this only in
   Advanced ($340/mo). [46] *Tax depreciation (§179 / bonus) stays the CPA's; the schedule records what they decided.*
5. **Loan schedule / year summary** — for the line of credit (and any other loan): opening balance, advances,
   payments, interest and fees, closing, tied to the December statement.
6. **Year-end package for the CPA** — one button: Income Statement, comparative Balance Sheet, Trial Balance, equity
   statement, GL detail, journal report, 1099 summary, loan summary, December reconciliations, A/R and A/P at 12/31,
   as one PDF plus an Excel workbook — and the same set serves an IRS request, with the audit trail added.

### Tier 2 — what a premier package is expected to have
7. **Drill-down** from every report line to the document or entry behind it.
8. **Journal report** alongside the others (print / PDF / Excel).
9. **Budgets vs actuals** — yearly budget by account (by month), the Income Statement against it.
10. **P&L by customer / by job** — Job Costing covers jobs; add revenue and direct cost by customer for a range.
11. **Use tax** — flag taxable purchases made without Michigan tax and a use-tax accrual report for the 5080 / 5081.
12. **Tax-return tags (M-1 helper)** — mark accounts or lines as 50% meals, penalties, officer life insurance, so the
    CPA gets the book-to-tax items without digging.
13. **Accountant access** — a read-only login for the CPA (the Viewer role nearly does this) and a report of
    **exceptions to the closing date**. [40]
14. **Payroll** — import ADP's summary as a monthly journal entry (still blocked on a sample report).

### Tier 3 — nice to have
15. **Bank feed** (PNC API — blocked on PNC) and bank rules. 16. **Receipt capture** — photo a receipt on the phone and
attach / pre-fill an expense. 17. **Customer portal with online payment.** 18. **Scheduled report emails** (e.g. the
month's P&L on the 5th). 19. **Memorized report settings.** 20. **Approval workflow** for bills over an amount.

## Not worth building for TMJ now
Multi-currency, inventory valuation, multiple companies — nothing in the business calls for them.

## Sources
[1] https://www.irs.gov/businesses/small-businesses-self-employed/what-kind-of-records-should-i-keep ·
[2] https://www.irs.gov/businesses/small-businesses-self-employed/how-long-should-i-keep-records ·
[3] https://www.irs.gov/pub/irs-drop/rp-98-25.pdf, https://irs.gov/publications/p583 ·
[4] https://irs.gov/businesses/small-businesses-self-employed/use-of-electronic-accounting-software-records-frequently-asked-questions-and-answers ·
[8] https://www.irs.gov/irm/part4/irm_04-010-003 ·
[10] https://beancount.io/blog/2026/10/13/year-end-bookkeeping-closing-checklist-cpa-handoff-lock-guide ·
[11] https://gusto.com/resources/articles/taxes/everything-accountant-needs-business-tax-returns ·
[12] https://www.zoho.com/us/books/academy/taxes-and-compliance/getting-your-books-tax-ready-a-year-end-accounting-checklist-for-US-small-businesses.html ·
[13] https://www.irs.gov/instructions/i1125e ·
[14] https://www.irs.gov/node/148206 ·
[15] https://irs.gov/instructions/i1120s ·
[19] https://www.aicpa-cima.com/resources/article/tax-and-cash-basis-financial-statements-appropriate-terminology-for-titles ·
[23] https://www.michigan.gov/en/taxes/business-taxes/sales-use-tax/use-tax-1 ·
[24] https://www.michigan.gov/taxes/business-taxes/sales-use-tax/2027-sales-and-use-tax-forms ·
[25] https://www.michigan.gov/documents/taxes/5081_Inst_645381_7.pdf ·
[26] https://www.michigan.gov/taxes/questions/1099w2 ·
[28] https://www.michigan.gov/treasury/news/2025/01/22/business-taxpayers-reminded-about-state-filing-of-w-2s-and-1099s ·
[29] https://www.michigan.gov/treasury/reference/taxpayer-notices/2025/02/03/2024-pa-216-amends-flow-through-entity-tax ·
[31] https://quickbooks.intuit.com/learn-support/en-us/help-articles/what-are-the-differences-in-report-features-among-quickbooks/00/262263 ·
[32] https://www.xero.com/us/accounting-software/financial-reporting/ ·
[36] https://quickbooks.intuit.com/learn-support/en-us/help-article/audit-log/use-audit-log-quickbooks-online/L2WoVnW6I_US_en_US ·
[38] https://help-sage50.na.sage.com/en-us/2026/Content/Reports_Forms/What_Audit_Trail_Tracks.htm ·
[40] https://quickbooks.intuit.com/learn-support/en-us/help-article/customer-company-settings/edit-closed-books/L76xHuaZ5_US_en_US ·
[46] https://quickbooks.intuit.com/learn-support/en-us/help-article/fixed-assets/add-manage-fixed-assets-quickbooks-online-advanced/L19788yU0_US_en_US
