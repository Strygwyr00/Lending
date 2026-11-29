begin;

alter table public.clients
  add column if not exists archived_at timestamptz;

create table if not exists public.client_notes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete restrict,
  note text not null check (length(btrim(note)) between 1 and 2000),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

alter table public.client_notes enable row level security;

create or replace function public.set_client_note_audit_fields()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.created_at := now();
  new.created_by := auth.uid();
  return new;
end;
$$;

drop trigger if exists set_client_note_audit_fields on public.client_notes;
create trigger set_client_note_audit_fields
before insert on public.client_notes
for each row execute function public.set_client_note_audit_fields();

create or replace function public.prevent_client_note_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  raise exception 'Applicant notes are append-only.';
end;
$$;

drop trigger if exists prevent_client_note_mutation on public.client_notes;
create trigger prevent_client_note_mutation
before update or delete on public.client_notes
for each row execute function public.prevent_client_note_mutation();

create or replace function public.prevent_client_history_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if old.archived_at is not null then
      raise exception 'Archived applicant history cannot be deleted.';
    end if;
    return old;
  end if;

  if old.archived_at is not null and new.archived_at is distinct from old.archived_at then
    raise exception 'Archived applicants cannot be unarchived or re-archived.';
  end if;
  return new;
end;
$$;

drop trigger if exists prevent_client_history_mutation on public.clients;
create trigger prevent_client_history_mutation
before update of archived_at or delete on public.clients
for each row execute function public.prevent_client_history_mutation();

create or replace function public.archive_client_application(p_client_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_archived_at timestamptz;
begin
  if not public.is_admin() then
    raise exception 'Only authorized lending staff can archive applicants.';
  end if;

  select archived_at
  into v_archived_at
  from public.clients
  where id = p_client_id
  for update;
  if not found then
    raise exception 'Applicant not found.';
  end if;

  if v_archived_at is null then
    update public.clients
    set archived_at = now()
    where id = p_client_id
    returning archived_at into v_archived_at;
  end if;
  return v_archived_at;
end;
$$;

revoke all on function public.archive_client_application(uuid) from public;
grant execute on function public.archive_client_application(uuid) to authenticated;

drop policy if exists "Admins read client notes" on public.client_notes;
drop policy if exists "Admins add client notes" on public.client_notes;

create policy "Admins read client notes"
on public.client_notes for select to authenticated
using (public.is_admin());

create policy "Admins add client notes"
on public.client_notes for insert to authenticated
with check (public.is_admin() and created_by = auth.uid());

revoke all on public.client_notes from anon, authenticated;
grant select, insert on public.client_notes to authenticated;

create or replace function public.review_loan_application(
  p_loan_id text,
  p_client_status text,
  p_interest_rate numeric,
  p_disbursed_at date
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_client_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only authorized lending staff can review applications.';
  end if;
  if p_client_status is null or p_client_status not in ('approved', 'rejected') then
    raise exception 'Choose an approval or rejection decision.';
  end if;

  select client_id
  into v_client_id
  from public.loans
  where id = p_loan_id and status = 'pending';
  if v_client_id is null then
    raise exception 'This application is no longer awaiting review.';
  end if;

  perform 1
  from public.clients
  where id = v_client_id and archived_at is null
  for update;
  if not found then
    raise exception 'Archived applicants cannot be reviewed.';
  end if;

  perform 1
  from public.loans
  where id = p_loan_id and client_id = v_client_id and status = 'pending'
  for update;
  if not found then
    raise exception 'This application is no longer awaiting review.';
  end if;

  if p_client_status = 'approved' then
    if p_interest_rate is null or p_interest_rate < 0 or p_interest_rate > 999.99 then
      raise exception 'Enter a valid total interest rate.';
    end if;
    if p_disbursed_at is null then
      raise exception 'Enter the actual loan disbursement date.';
    end if;

    update public.loans
    set interest_rate = p_interest_rate,
        interest_basis = 'total',
        disbursed_at = p_disbursed_at,
        status = 'active',
        updated_at = now()
    where id = p_loan_id;

    update public.clients
    set status = 'approved'
    where id = v_client_id and status = 'pending';
    if not found then
      raise exception 'This client application is no longer awaiting review.';
    end if;
  else
    update public.clients
    set status = 'rejected'
    where id = v_client_id and status = 'pending';
    if not found then
      raise exception 'This client application is no longer awaiting review.';
    end if;
  end if;
end;
$$;

revoke all on function public.review_loan_application(text, text, numeric, date) from public;
grant execute on function public.review_loan_application(text, text, numeric, date) to authenticated;

notify pgrst, 'reload schema';

commit;
