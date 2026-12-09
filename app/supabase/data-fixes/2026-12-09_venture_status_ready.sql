-- 2026-12-09 — Venture "2026 Control Status 12/09/26" sheet (NAS Claude/Venture/Venture Status 20261209.xlsx):
-- mark ready the SO milestone lines the sheet shows complete and the books haven't invoiced yet.
--   Design Complete -> Engineering Complete · Panel Complete -> Panel Build Complete
--   Wiring Complete -> Field Wiring Complete · asbuilt -> Final Documentation
-- Matched by SO number and line text; only open lines (not invoiced, closed or ready) change.
-- Checked against every open Venture line, not only what changed since 11/20. The sheet's other changes
-- since 11/20 (Shipped, Panel Installed) have no billing line; 4797's panel line is already invoiced.
do $$
declare n int;
begin
  update sales_order_line_items li set ready = true
  from sales_orders so
  where li.sales_order_id = so.id
    and not li.invoiced and not li.closed and not li.ready
    and (so.number, li.description) in (
      ('TMJ932', '1974 Panel Build Complete'),
      ('TMJ916', '4755 Panel Build Complete'),
      ('TMJ935', '4786 Panel Build Complete'),
      ('TMJ936', '4788 Panel Build Complete'),
      ('TMJ889', '4737F1 Final Documentation'));
  get diagnostics n = row_count;
  if n <> 5 then raise exception 'expected 5 lines, got % — rolled back', n; end if;
end $$;
