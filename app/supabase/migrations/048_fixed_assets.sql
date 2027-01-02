-- Migration 048 — fixed asset register. Safe to re-run.
--
-- One row per asset: what it is, when it was bought and placed in service, what it cost, how it is depreciated on
-- the books (straight line over a life in months, on the business-use share of cost less salvage), the accounts it
-- uses, and — when it's gone — the disposal date and price. The tax depreciation the CPA takes (§179, bonus, MACRS)
-- is recorded per year in tax_depreciation ({"2026": 1234.00}) with the method in tax_method; Ledger doesn't compute
-- it. Book depreciation is posted as a journal entry from Fixed Assets → Post Depreciation, each line carrying the
-- asset's id (lines[].assetId), which is how what's already posted is known.
--
-- Read by every member, written with the Settings permission (like journal entries). Audited (migration 047).

create table if not exists fixed_assets (
  id                uuid primary key default gen_random_uuid(),
  org_id            uuid default default_org(),
  name              text not null default '',
  category          text not null default '',
  serial            text not null default '',
  notes             text not null default '',
  acquired          date,
  in_service        date,
  cost              numeric(12,2) not null default 0,
  salvage           numeric(12,2) not null default 0,
  business_use_pct  numeric(5,2) not null default 100,
  method            text not null default 'sl',        -- sl = straight line · none = not depreciated (land, art)
  life_months       integer not null default 60,
  asset_account     text not null default '',
  accum_account     text not null default '',
  expense_account   text not null default '',
  disposed          date,
  disposal_price    numeric(12,2),
  tax_method        text not null default '',
  tax_depreciation  jsonb not null default '{}'::jsonb,
  source_doc        text not null default '',          -- the bill / expense it was bought on, as typed
  created_at        timestamptz not null default now()
);
create index if not exists fixed_assets_org on fixed_assets (org_id);

alter table fixed_assets enable row level security;
drop policy if exists fixed_assets_read on fixed_assets;
drop policy if exists fixed_assets_write on fixed_assets;
create policy fixed_assets_read on fixed_assets for select using (org_id in (select member_orgs()));
create policy fixed_assets_write on fixed_assets for all
  using (org_id in (select member_orgs()) and can_write('settings'))
  with check (org_id in (select member_orgs()) and can_write('settings'));
grant select, insert, update, delete on fixed_assets to authenticated;

drop trigger if exists audit_fixed_assets on fixed_assets;
create trigger audit_fixed_assets after insert or update or delete on fixed_assets for each row execute function audit_row();
