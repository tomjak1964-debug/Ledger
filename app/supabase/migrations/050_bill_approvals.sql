-- Migration 050 — bill approvals. Safe to re-run.
--
-- A bill over the approval limit (settings.data.accounts.billApprovalLimit, set to $5,000 here; blank = no limit)
-- has to be approved by an admin before it can be paid. Enforced here, so it holds for Pay Bills, a single payment,
-- the bank statement import and anything else:
--   • a payment on such a bill is refused until the bill is approved;
--   • only an admin (or owner) can approve — approved_by / approved_at can't be set or changed by anyone else;
--   • a bill an admin saves over the limit is approved by them automatically (their entering it is the approval);
--   • a non-admin raising an approved bill's amount clears the approval, so the new figure needs one.
-- Changes made directly on the server (no signed-in user) aren't restricted. Bills in the books when this runs are
-- stamped approved, so nothing already owed is held up.

alter table bills add column if not exists approved_by text not null default '';
alter table bills add column if not exists approved_at timestamptz;

create or replace function bill_approval_limit(p_org uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select nullif(data->'accounts'->>'billApprovalLimit', '')::numeric from settings where org_id = p_org
$$;

create or replace function guard_bill_approval() returns trigger
language plpgsql security definer set search_path = public, auth as $$
declare
  lim numeric := bill_approval_limit(NEW.org_id);
  admin boolean := auth.uid() is not null and is_org_admin(NEW.org_id);
  who text;
begin
  if auth.uid() is null then return NEW; end if;                   -- the server itself (data fixes, this migration)
  select email into who from auth.users where id = auth.uid();
  -- Only an admin sets or changes an approval.
  if not admin and (
       (TG_OP = 'INSERT' and (NEW.approved_at is not null or NEW.approved_by <> ''))
    or (TG_OP = 'UPDATE' and (NEW.approved_at is distinct from OLD.approved_at or NEW.approved_by is distinct from OLD.approved_by))) then
    raise exception using errcode = 'insufficient_privilege', message = 'Only an admin can approve a bill.';
  end if;
  -- A non-admin raising the amount of an approved bill: the new figure needs its own approval.
  if TG_OP = 'UPDATE' and not admin and NEW.approved_at is not null and NEW.amount > OLD.amount + 0.005 then
    NEW.approved_at := null; NEW.approved_by := '';
  end if;
  -- An admin saving a bill over the limit approves it.
  if admin and lim is not null and NEW.amount > lim and NEW.approved_at is null then
    NEW.approved_at := now(); NEW.approved_by := coalesce(who, 'admin');
  end if;
  return NEW;
end $$;

drop trigger if exists approve_bills on bills;
create trigger approve_bills before insert or update on bills for each row execute function guard_bill_approval();

create or replace function guard_bill_payment() returns trigger
language plpgsql security definer set search_path = public as $$
declare b record; lim numeric;
begin
  if NEW.parent_type <> 'bill' then return NEW; end if;
  if TG_OP = 'UPDATE' and NEW.parent_id = OLD.parent_id and NEW.amount <= OLD.amount + 0.005 then return NEW; end if;
  select id, org_id, number, amount, approved_at into b from bills where id = NEW.parent_id;
  if not found then return NEW; end if;
  lim := bill_approval_limit(b.org_id);
  if lim is not null and b.amount > lim and b.approved_at is null then
    raise exception using errcode = 'check_violation',
      message = b.number || ' is over the ' || to_char(lim, 'FM$999,999,990') || ' approval limit and hasn''t been approved yet — an admin approves it under Payables.';
  end if;
  return NEW;
end $$;

drop trigger if exists approve_bill_payments on payments;
create trigger approve_bill_payments before insert or update on payments for each row execute function guard_bill_payment();

-- The limit, if not set yet, and the bills already in the books.
update settings set data = jsonb_set(data, '{accounts,billApprovalLimit}', '5000'::jsonb, true)
  where coalesce(data->'accounts'->>'billApprovalLimit', '') = '' and data ? 'accounts';
update bills set approved_at = now(), approved_by = 'In the books before approvals began' where approved_at is null;
