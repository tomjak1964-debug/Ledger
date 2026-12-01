-- Migration 046 — Weiss Validation (TEMPORARY). Validation of the PowerFlex 755
-- drives on the Weiss turntables / trunnions at GM: the ~/src/weiss-validation
-- tool (weiss.py) brought into Ledger as Work → Weiss Validation.
--
-- Self-contained so it can be taken out again: three tables of its own, read and
-- written by views/WeissValidation.jsx only, gated by the Jobs permission.
-- Photos sit in the existing private 'attachments' bucket under
-- {org_id}/weiss/{station}/ (its org-prefix policies already cover them).
-- To remove: delete those objects, then
--   drop table weiss_photos, weiss_results, weiss_stations;
-- and drop the page, its menu line and lib/weiss*.js from the app.
-- Additive only; safe to re-run.

-- The stations to validate (stations.csv from the printed list). so 'REUSE' is
-- a reused drive, 'SO14154' a new one, blank not known yet (TBD); kind is set
-- when that's decided ('NEW' | 'REUSE'), blank reads from so.
create table if not exists weiss_stations (
  id         uuid primary key default gen_random_uuid(),
  org_id     uuid default default_org(),
  station    text not null,
  so         text not null default '',
  wna_wdt    text not null default '',
  kind       text not null default '',
  sort       int  not null default 0,
  created_at timestamptz not null default now(),
  unique (org_id, station)
);

-- One row per recording: re-recording a station adds a row, so the earlier
-- results stay. The latest recorded_at is the station's result.
create table if not exists weiss_results (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid default default_org(),
  station     text not null,
  result      text not null check (result in ('PASS', 'FAIL')),
  recorded_at timestamptz not null default now(),
  by_name     text not null default '',
  notes       text not null default '',
  created_by  text not null default '',
  created_at  timestamptz not null default now()
);
create index if not exists weiss_results_station_idx on weiss_results(org_id, station, recorded_at);

-- The five validation photos per station; a new upload replaces the slot.
create table if not exists weiss_photos (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid default default_org(),
  station     text not null,
  slot        text not null check (slot in ('overall', 'panel_tag', 'weiss_tag', 'him_ip', 'nameplate')),
  path        text not null,
  taken_at    timestamptz,
  uploaded_at timestamptz not null default now(),
  unique (org_id, station, slot)
);

do $$
declare t text;
begin
  foreach t in array array['weiss_stations', 'weiss_results', 'weiss_photos'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists %I on %I', t || '_read', t);
    execute format('drop policy if exists %I on %I', t || '_write', t);
    execute format('create policy %I on %I for select using (org_id in (select member_orgs()) and can_read(''jobs''))', t || '_read', t);
    execute format('create policy %I on %I for all using (org_id in (select member_orgs()) and can_write(''jobs'')) with check (org_id in (select member_orgs()) and can_write(''jobs''))', t || '_write', t);
  end loop;
end $$;

-- The 30 stations, for every company (there is one).
insert into weiss_stations (org_id, station, so, wna_wdt, sort)
select o.id, s.station, s.so, s.wna_wdt, s.sort
from orgs o cross join (values
  ('TD010TTM1B02', 'REUSE',   'WNA-GM3023-8',  1),
  ('TD049M1B02',   'SO14154', 'WDT-GM1526-3',  2),
  ('TD049M2B02',   'SO14154', 'WDT-GM1526-2',  3),
  ('TD050TTM1B02', '',        '',              4),
  ('TD070TTM1B02', 'REUSE',   'WNA-GM2323-3',  5),
  ('TD110TTM1B02', 'REUSE',   'WNA-GM2923-8',  6),
  ('TD115M1B02',   'SO14154', 'WDT-GM1626-2',  7),
  ('TD140TTM1B02', 'REUSE',   'WNA-GM2323-4',  8),
  ('TD145M1B02',   'SO14154', 'WDT-GM1626-9',  9),
  ('TD145M2B02',   'SO14154', 'WDT-GM1626-10', 10),
  ('TD155M1B02',   'SO14154', 'WDT-GM1826-3',  11),
  ('TD155M2B02',   'SO14154', 'WDT-GM1826-4',  12),
  ('TD190TTM1B02', 'REUSE',   'WNA-GM3023-2',  13),
  ('TD197M1B02',   'SO14154', 'WDT-GM1826-7',  14),
  ('TD197M2B02',   'SO14154', 'WDT-GM1826-8',  15),
  ('TD210TTM1B02', 'REUSE',   'WNA-GM2323-2',  16),
  ('TD215M1B02',   'SO14154', 'WDT-GM1926-3',  17),
  ('TD215M2B02',   'SO14154', 'WDT-GM1926-4',  18),
  ('TD250TTM1B02', 'REUSE',   'WNA-GM3023-3',  19),
  ('TD260TTM1B02', 'REUSE',   'WNA-GM3023-7',  20),
  ('TD270TTM1B02', 'REUSE',   'WNA-GM3023-4',  21),
  ('TD290TTM1B02', 'REUSE',   'WNA-GM2323-1',  22),
  ('TD295M1B02',   'SO14154', 'WDT-GM2026-3',  23),
  ('TD295M2B02',   'SO14154', 'WDT-GM2026-4',  24),
  ('TD360TTM1B02', 'REUSE',   'WNA-GM3023-6',  25),
  ('TD361TTM1B02', 'REUSE',   'WNA-GM3323-8',  26),
  ('TD370M1B02',   'SO14154', 'WDT-GM2026-7',  27),
  ('TD370M2B02',   'SO14154', 'WDT-GM2026-8',  28),
  ('TD390M1B02',   'SO14154', 'WDT-GM2126-3',  29),
  ('TD390M2B02',   'SO14154', 'WDT-GM2126-4',  30)
) as s(station, so, wna_wdt, sort)
on conflict (org_id, station) do nothing;
