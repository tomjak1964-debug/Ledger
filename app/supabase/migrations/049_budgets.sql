-- Migration 049 — budgets. Safe to re-run.
--
-- One row per account per fiscal year: twelve monthly amounts (months[1] is the first month of the fiscal year),
-- each on the account's own side — revenue positive, an expense positive. System → Budgets enters them; Reports →
-- Budget vs Actual sets them against the ledger. Read by every member, written with the Settings permission.
-- Audited (migration 047).

create table if not exists budgets (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid default default_org(),
  year        integer not null,                       -- the fiscal year, named by the calendar year it ends in
  account     text not null,
  months      numeric(12,2)[] not null default array_fill(0::numeric, array[12]),
  notes       text not null default '',
  created_at  timestamptz not null default now(),
  unique (org_id, year, account)
);

alter table budgets enable row level security;
drop policy if exists budgets_read on budgets;
drop policy if exists budgets_write on budgets;
create policy budgets_read on budgets for select using (org_id in (select member_orgs()));
create policy budgets_write on budgets for all
  using (org_id in (select member_orgs()) and can_write('settings'))
  with check (org_id in (select member_orgs()) and can_write('settings'));
grant select, insert, update, delete on budgets to authenticated;

drop trigger if exists audit_budgets on budgets;
create trigger audit_budgets after insert or update or delete on budgets for each row execute function audit_row();
