-- Migration 047 — audit trail: every change to the books, recorded by the database. Safe to re-run.
--
-- A row in audit_trail for every insert, update and delete on the tables that make up the books (documents and
-- their lines, payments, expenses, journal entries, the chart, reconciliations, card and loan statements,
-- contacts, settings — which holds the lock date — and who has access). It is written by triggers, so it covers
-- every device, every user, every edge function and every data fix run on the server; nobody — not an admin, not
-- the app — can add to, change or delete it through the API. Members with the Reports permission can read it
-- (Reports → Company → Audit Trail).
--
-- What's kept: who (the signed-in member's email; "database" for a change made directly on the server), when,
-- the table and row, the action, and the values — the whole row for an insert or delete, and for an update only
-- the fields that changed, old and new. An update that changes nothing is not recorded. A change to anything
-- dated on or before the lock date at the time is flagged (in_locked_period).
--
-- Not audited: bank_info (account numbers must not be copied anywhere else), the email log (it is a log
-- already), tasks, time and the field module.
--
-- Replaces the app-written, deletions-only audit_log (migration 006), which stays as history.

create table if not exists audit_trail (
  id               bigserial primary key,
  org_id           uuid,
  at               timestamptz not null default now(),
  user_id          uuid,
  user_email       text not null default '',
  table_name       text not null,
  row_id           text not null default '',
  action           text not null,                -- insert | update | delete
  doc_date         date,                         -- the row's own date, when it has one
  in_locked_period boolean not null default false,
  old_data         jsonb,                        -- delete: the row; update: the changed fields' old values
  new_data         jsonb                         -- insert: the row; update: the changed fields' new values
);
create index if not exists audit_trail_org_at on audit_trail (org_id, at desc);
create index if not exists audit_trail_row on audit_trail (table_name, row_id);

create or replace function audit_row() returns trigger
language plpgsql security definer set search_path = public, auth as $$
declare
  o jsonb := case when TG_OP = 'INSERT' then null else to_jsonb(OLD) end;
  n jsonb := case when TG_OP = 'DELETE' then null else to_jsonb(NEW) end;
  oc jsonb := '{}'; nc jsonb := '{}'; k text;
  org uuid; d date; lock date; uid uuid := auth.uid(); email text;
begin
  if TG_OP = 'UPDATE' then
    for k in select jsonb_object_keys(n) loop
      if k in ('updated_at') then continue; end if;
      if (o->k) is distinct from (n->k) then
        oc := oc || jsonb_build_object(k, o->k);
        nc := nc || jsonb_build_object(k, n->k);
      end if;
    end loop;
    if nc = '{}'::jsonb then return NEW; end if;
    o := oc; n := nc;
  end if;
  org := coalesce((to_jsonb(coalesce(NEW, OLD))->>'org_id')::uuid, null);
  begin d := (to_jsonb(coalesce(NEW, OLD))->>'date')::date; exception when others then d := null; end;
  if TG_OP = 'UPDATE' and d is null then
    begin d := (to_jsonb(OLD)->>'date')::date; exception when others then d := null; end;
  end if;
  lock := case when org is null then null else books_locked_through(org) end;
  if uid is not null then select u.email into email from auth.users u where u.id = uid; end if;
  insert into audit_trail (org_id, user_id, user_email, table_name, row_id, action, doc_date, in_locked_period, old_data, new_data)
  values (org, uid, coalesce(email, case when uid is null then 'database' else '' end), TG_TABLE_NAME,
          coalesce(to_jsonb(coalesce(NEW, OLD))->>'id', to_jsonb(coalesce(NEW, OLD))->>'org_id', ''),
          lower(TG_OP), d,
          coalesce(lock is not null and d is not null and (d <= lock or (TG_OP = 'UPDATE' and (to_jsonb(OLD)->>'date')::date <= lock)), false),
          o, n);
  return case when TG_OP = 'DELETE' then OLD else NEW end;
end $$;

do $$
declare t text;
begin
  foreach t in array array['invoices', 'invoice_line_items', 'payments', 'bills', 'expenses', 'journal_entries',
    'accounts', 'bank_reconciliations', 'bank_cleared_items', 'card_statements', 'loan_statements', 'contacts',
    'settings', 'org_members', 'recurring', 'sales_orders', 'sales_order_line_items', 'purchase_orders'] loop
    execute format('drop trigger if exists audit_%1$s on %1$I', t);
    execute format('create trigger audit_%1$s after insert or update or delete on %1$I for each row execute function audit_row()', t);
  end loop;
end $$;

alter table audit_trail enable row level security;
drop policy if exists audit_trail_read on audit_trail;
create policy audit_trail_read on audit_trail for select
  using (org_id in (select member_orgs()) and can_read('reports'));
revoke all on audit_trail from anon, authenticated;
grant select on audit_trail to authenticated;
