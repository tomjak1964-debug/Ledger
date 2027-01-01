# 2027-01-01 — 2026 ADP payroll taxes moved from 2380 to expense (applied)

The full SQL holds the owner's pay figures, so it is kept off GitHub: on the NUC at
`~/src/ledger/app/supabase/data-fixes/2027-01-01_adp_payroll_taxes_to_expense.sql` (listed in `.git/info/exclude`)
and a copy in `~/homeserver/backups/manual/`. This note is the record in git.

- **Found:** comparing ADP's Payroll Summary for 2026 with the books. Each payroll is two bank debits — *Wage Pay*
  (net pay, booked to 6000 Wages Expense — right) and *ADP Tax* (employee tax withheld + employer payroll taxes).
  The ADP Tax debits were posted by journal entry to **2380 Income Taxes Payable**, a liability, because the bank
  import had learned that rule; so that cost never reached the income statement.
- **Changed:** JE-0070, JE-0077, JE-0093, JE-0115, JE-0125 — each entry's 2380 debit line replaced by two lines:
  the tax withheld → **6000 Wages Expense**, the employer liability → **6100 Payroll Tax Expense**, per ADP's
  summary. The checking (1020) credit on each is unchanged, so the bank side and reconciliations are untouched.
- **Guards:** exactly those five entries, each with one 2380 line of the expected amount, split adding to it; 2380
  left with no 2026 lines. The books are locked through 2026-10-31; the fix moved the lock to 2026-04-30 and back
  inside its own transaction.
- **Checked after:** 1020 unchanged to the cent; 2380 zero; 6000 for 2026 equals ADP's Total Paid; 6100 equals ADP's
  Employer Liability; lock back at 2026-10-31. Backup before: `ledger-2027-01-01-1827.dump`.
- **Applied** 2027-01-01 with Tom's OK. 2026 net income fell by the ADP Tax total.
- **Prevented since (Rev 2.23):** payroll bank lines can no longer be posted or filled in from a remembered rule in the
  statement import; payroll is booked by **Journal Entries → Import Payroll (ADP)**.
