-- APPLIED 2026-12-04 from the weiss-validation session on the NUC; recorded here. Safe to re-run (upsert).
-- Backups of weiss_stations before each step: NAS Weiss Validation/data/ledger-weiss_stations-2026-12-04-0911.dump and -1116.dump.
-- 2026-12-04 — Tom's full SA list (42 stations, photo of printed list). Fills SO#, WNA/WDT and New/Reuse
-- for the 8 SA stations added earlier today and adds the other 34. kind set from the list's New/Reuse column.
insert into weiss_stations (org_id, station, so, wna_wdt, kind, sort)
select o.id, s.station, s.so, s.wna, s.kind, s.sort
from orgs o cross join (values
  ('SA010TTM1B02', '',        'WNA-GM1023-6',  'REUSE', 31),
  ('SA011TTM1B02', '',        'WNA-GM1023-10', 'REUSE', 32),
  ('SA029M1B02',   'SO14108', 'WDT-GM0526-4',  'NEW',   33),
  ('SA029M2B02',   'SO14108', 'WDT-GM0526-5',  'NEW',   34),
  ('SA030TTM1B02', '',        'WNA-GM5125-3',  'REUSE', 35),
  ('SA035M1B02',   'SO14108', 'WDT-GM0626-5',  'NEW',   36),
  ('SA035M2B02',   'SO14108', 'WDT-GM0626-6',  'NEW',   37),
  ('SA060TTM1B02', '',        'WNA-GM2023-3',  'REUSE', 38),
  ('SA090TTM1B02', '',        'WNA-GM2223-3',  'REUSE', 39),
  ('SA100TTM1B02', '',        'WNA-GM1723-5',  'REUSE', 40),
  ('SA150TTM1B02', '',        'WNA-GM2023-2',  'REUSE', 41),
  ('SA155M1B02',   'SO14108', 'WDT-GM0826-3',  'NEW',   42),
  ('SA155M2B02',   'SO14108', 'WDT-GM0826-4',  'NEW',   43),
  ('SA165M1B02',   'SO14108', 'WDT-GM0926-4',  'NEW',   44),
  ('SA165M2B02',   'SO14108', 'WDT-GM0926-5',  'NEW',   45),
  ('SA200TTM1B02', '',        'WNA-GM2223-2',  'REUSE', 46),
  ('SA202M1B02',   'SO14108', 'WDT-GM0926-7',  'NEW',   47),
  ('SA206M1B02',   'SO14108', 'WDT-GM0926-10', 'NEW',   48),
  ('SA206M2B02',   'SO14108', 'WDT-GM0926-11', 'NEW',   49),
  ('SA220TTM1B02', '',        'WNA-GM2023-1',  'REUSE', 50),
  ('SA225M1B02',   'SO14108', 'WDT-GM1026-3',  'NEW',   51),
  ('SA225M2B02',   'SO14108', 'WDT-GM1026-4',  'NEW',   52),
  ('SA251TTM1B02', '',        'WNA-GM1023-7',  'REUSE', 53),
  ('SA252TTM1B02', 'SO13972', 'WNA-GM5125-5',  'REUSE', 54),
  ('SA260TTM1B02', '',        'WNA-GM1132-5',  'REUSE', 55),
  ('SA270TTM1B02', '',        'WNA-GM1123-2',  'REUSE', 56),
  ('SA271TTM1B02', '',        'WNA-GM1123-3',  'REUSE', 57),
  ('SA290TTM1B02', '',        'WNA-GM2023-4',  'REUSE', 58),
  ('SA295M1B02',   'SO14108', 'WDT-GM1226-3',  'NEW',   59),
  ('SA295M2B02',   'SO14108', 'WDT-GM1226-4',  'NEW',   60),
  ('SA300M1B02',   'SO14108', 'WDT-GM1226-7',  'NEW',   61),
  ('SA300M2B02',   'SO14108', 'WDT-GM1226-8',  'NEW',   62),
  ('SA310M1B02',   'SO14108', 'WDT-GM1226-11', 'NEW',   63),
  ('SA310M2B02',   'SO14108', 'WDT-GM1226-12', 'NEW',   64),
  ('SA360TTM1B02', '',        'WNA-GM1123-6',  'REUSE', 65),
  ('SA361TTM1B02', '',        'WNA-GM1023-8',  'REUSE', 66),
  ('SA362TTM1B02', '',        'WNA-GM4423-7',  'REUSE', 67),
  ('SA364TTM1B02', '',        'WNA-GM1723-3',  'REUSE', 68),
  ('SA380M1B02',   'SO14108', 'WDT-GM1326-3',  'NEW',   69),
  ('SA380M2B02',   'SO14108', 'WDT-GM1326-4',  'NEW',   70),
  ('SA390M1B02',   'SO14108', 'WDT-GM1426-3',  'NEW',   71),
  ('SA390M2B02',   'SO14108', 'WDT-GM1426-4',  'NEW',   72)
) as s(station, so, wna, kind, sort)
on conflict (org_id, station) do update
  set so = excluded.so, wna_wdt = excluded.wna_wdt, kind = excluded.kind, sort = excluded.sort;
