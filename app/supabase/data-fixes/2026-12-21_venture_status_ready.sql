-- 2026-12-21 — Venture "2026 Control Status 12/21/26" sheet (Venture Status 20261221.xlsx, from Tom):
-- mark ready the SO milestone lines the sheet shows complete and the books haven't invoiced yet.
--   Design Complete -> Engineering Complete · Panel Complete -> Panel Build Complete
--   Wiring Complete -> Field Wiring Complete · asbuilt -> Final Documentation
-- Matched by SO number and line text; only open lines (not invoiced, closed or ready) change.
-- Checked against every open Venture line. The sheet's other changes since 12/09 (Panel Installed,
-- Program Installed, Brivo, BINGO) have no billing line; 4800's panel line is already billed.
do $$
declare n int;
begin
  update sales_order_line_items li set ready = true
  from sales_orders so
  where li.sales_order_id = so.id
    and not li.invoiced and not li.closed and not li.ready
    and (so.number, li.description) in (
      ('TMJ913', '4713 Final Documentation'),
      ('TMJ914', '4756 Panel Build Complete'),
      ('TMJ931', '984 Panel Build Complete'));
  get diagnostics n = row_count;
  if n <> 3 then raise exception 'expected 3 lines, got % — rolled back', n; end if;
end $$;
