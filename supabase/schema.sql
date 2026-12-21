create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role text not null default 'client' check (role in ('admin', 'client')),
  created_at timestamptz not null default now()
);

create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid references public.profiles(id),
  first_name text not null,
  last_name text not null,
  full_name text not null,
  contact_number text not null,
  email text,
  address text not null,
  valid_id_url text,
  selfie_with_id_url text not null,
  payout_provider text,
  payout_account_number text,
  payout_qr_path text,
  terms_signer_name text,
  terms_version text,
  terms_accepted_at timestamptz,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  archived_at timestamptz
);

alter table public.clients add column if not exists archived_at timestamptz;
alter table public.clients alter column valid_id_url drop not null;
alter table public.clients alter column email drop not null;

create table if not exists public.client_notes (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete restrict,
  note text not null check (length(btrim(note)) between 1 and 2000),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null
);

create table if not exists public.lending_settings (
  id integer primary key check (id = 1),
  default_weekly_interest_rate numeric(5,2) not null default 10 check (default_weekly_interest_rate >= 0),
  default_monthly_interest_rate numeric(5,2) not null default 20 check (default_monthly_interest_rate >= 0),
  default_staff_commission_rate numeric(5,2) not null default 30 check (default_staff_commission_rate between 0 and 100),
  updated_at timestamptz not null default now()
);

alter table public.lending_settings
  add column if not exists default_staff_commission_rate numeric(5,2) not null default 30;
alter table public.lending_settings
  add column if not exists default_weekly_interest_rate numeric(5,2) not null default 10;
alter table public.lending_settings
  drop constraint if exists lending_settings_default_staff_commission_rate_check;
alter table public.lending_settings
  add constraint lending_settings_default_staff_commission_rate_check
  check (default_staff_commission_rate between 0 and 100);

insert into public.lending_settings (id)
values (1)
on conflict (id) do nothing;

alter table public.clients add column if not exists first_name text not null default '';
alter table public.clients add column if not exists last_name text not null default '';
alter table public.clients add column if not exists terms_signer_name text;
alter table public.clients add column if not exists terms_version text;
alter table public.clients add column if not exists terms_accepted_at timestamptz;

update public.clients
set first_name = split_part(btrim(full_name), ' ', 1),
    last_name = coalesce(
      nullif(btrim(substr(btrim(full_name), length(split_part(btrim(full_name), ' ', 1)) + 1)), ''),
      'Unknown'
    )
where first_name = '' or last_name = '';

alter table public.clients alter column first_name drop default;
alter table public.clients alter column last_name drop default;

create table if not exists public.loans (
  id text primary key,
  client_id uuid not null references public.clients(id) on delete restrict,
  principal_amount numeric(12,2) not null check (principal_amount > 0),
  interest_rate numeric(5,2) not null default 0 check (interest_rate >= 0),
  interest_basis text not null default 'monthly',
  term_months integer not null check (term_months > 0),
  term_code text,
  payment_frequency text not null default 'monthly_day',
  payment_day smallint default 15,
  staff_commission_rate numeric(5,2) not null default 30 check (staff_commission_rate between 0 and 100),
  schedule_version text not null default 'legacy',
  disbursed_at date,
  disbursement_proof_path text,
  purpose text,
  status text not null default 'pending' check (status in ('pending', 'active', 'overdue', 'paid', 'defaulted')),
  collection_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.loans add column if not exists payment_frequency text not null default 'monthly_day';
alter table public.loans add column if not exists payment_day smallint default 15;
alter table public.loans add column if not exists schedule_version text not null default 'legacy';
alter table public.loans add column if not exists disbursed_at date;
alter table public.loans add column if not exists disbursement_proof_path text;
alter table public.loans add column if not exists term_code text;
alter table public.loans add column if not exists interest_basis text not null default 'monthly';
alter table public.loans add column if not exists staff_commission_rate numeric(5,2) not null default 30;
alter table public.loans alter column interest_rate set default 0;

alter table public.loans
  drop constraint if exists loans_term_code_check,
  drop constraint if exists loans_payment_frequency_check,
  drop constraint if exists loans_payment_day_check,
  drop constraint if exists loans_schedule_version_check,
  drop constraint if exists loans_disbursement_proof_path_check,
  drop constraint if exists loans_interest_basis_check,
  drop constraint if exists loans_staff_commission_rate_check;

alter table public.loans
  add constraint loans_term_code_check
    check (
      term_code is null
      or (
        term_code in ('1_week', '2_weeks', '1_month', '2_months')
        and (
          (term_code = '2_months' and term_months = 2)
          or (term_code <> '2_months' and term_months = 1)
        )
        and (
          (term_code in ('1_week', '2_weeks') and payment_frequency = 'weekly')
          or (term_code in ('1_month', '2_months') and payment_frequency in ('every_15_days', 'fifteenth', 'monthly'))
        )
      )
    ),
  add constraint loans_payment_frequency_check
    check (payment_frequency in ('weekly', 'every_15_days', 'fifteenth', 'monthly', 'monthly_day', 'twice_monthly')),
  add constraint loans_payment_day_check
    check (
      (payment_frequency = 'monthly_day' and payment_day is not null and payment_day between 1 and 28)
      or (payment_frequency <> 'monthly_day' and payment_day is null)
    ),
  add constraint loans_schedule_version_check
    check (schedule_version in ('legacy', 'fixed-interval-v1', 'fixed-interval-v2')),
  add constraint loans_disbursement_proof_path_check
    check (
      disbursement_proof_path is null
      or disbursement_proof_path ~ '^LN-[A-Z0-9-]+/[0-9a-fA-F-]{36}\.(jpg|png|webp|pdf)$'
    ),
  add constraint loans_interest_basis_check
    check (interest_basis in ('monthly', 'total')),
  add constraint loans_staff_commission_rate_check
    check (staff_commission_rate between 0 and 100);

create or replace function public.set_new_loan_staff_commission_rate()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  select default_staff_commission_rate
  into new.staff_commission_rate
  from public.lending_settings
  where id = 1;

  if new.staff_commission_rate is null then
    raise exception 'The staff commission rate is not configured.';
  end if;

  return new;
end;
$$;

drop trigger if exists set_new_loan_staff_commission_rate on public.loans;
create trigger set_new_loan_staff_commission_rate
before insert on public.loans
for each row execute function public.set_new_loan_staff_commission_rate();

alter table public.clients
  add column if not exists payout_provider text,
  add column if not exists payout_account_number text,
  add column if not exists payout_qr_path text;

alter table public.clients
  drop constraint if exists clients_terms_acknowledgement_check;
alter table public.clients
  drop constraint if exists clients_payout_details_check;

alter table public.clients
  add constraint clients_payout_details_check
    check (
      (
        payout_provider is null
        and payout_account_number is null
        and payout_qr_path is null
      )
      or (
        payout_provider in ('GCash', 'Maya', 'Bank QR Code')
        and payout_account_number is null
        and payout_qr_path is not null
      )
      and (
        payout_qr_path is null
        or payout_qr_path ~ '^[0-9a-fA-F-]{36}/[0-9a-fA-F-]{36}\.(jpg|png|webp)$'
      )
    );

alter table public.clients
  add constraint clients_terms_acknowledgement_check
    check (
      (terms_signer_name is null and terms_version is null and terms_accepted_at is null)
      or (
        terms_signer_name is not null
        and length(btrim(terms_signer_name)) between 1 and 160
        and terms_version is not null
        and terms_version = 'application-v1'
        and terms_accepted_at is not null
      )
      or (
        terms_signer_name is null
        and terms_version = 'application-v2'
        and terms_accepted_at is not null
      )
    );

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  loan_id text not null references public.loans(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  scheduled_due_date date,
  payment_date timestamptz not null default now(),
  reference text,
  proof_path text,
  recorded_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

alter table public.payments add column if not exists scheduled_due_date date;
alter table public.payments add column if not exists proof_path text;
create index if not exists payments_loan_schedule_idx on public.payments (loan_id, scheduled_due_date, payment_date);

alter table public.profiles enable row level security;
alter table public.clients enable row level security;
alter table public.loans enable row level security;
alter table public.payments enable row level security;
alter table public.lending_settings enable row level security;
alter table public.client_notes enable row level security;

create or replace function public.is_admin()
returns boolean
language sql
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin'
  );
$$;

revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;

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
    if new.archived_at is null
      and current_setting('app.allow_client_restore', true) = 'on'
      and public.is_admin() then
      return new;
    end if;
    raise exception 'Archived applicants can only be restored through the authorized restore action.';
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

create or replace function public.restore_client_application(p_client_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_archived_at timestamptz;
begin
  if not public.is_admin() then
    raise exception 'Only authorized lending staff can restore applicants.';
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
    raise exception 'This applicant is not archived.';
  end if;

  perform set_config('app.allow_client_restore', 'on', true);
  update public.clients
  set archived_at = null
  where id = p_client_id;
end;
$$;

revoke all on function public.restore_client_application(uuid) from public;
grant execute on function public.restore_client_application(uuid) to authenticated;

drop policy if exists "Admins manage profiles" on public.profiles;
drop policy if exists "Users read own profile" on public.profiles;
drop policy if exists "Admins manage clients" on public.clients;
drop policy if exists "Public submit client applications" on public.clients;
drop policy if exists "Public submit loan applications" on public.loans;
drop policy if exists "Admins manage loans" on public.loans;
drop policy if exists "Admins manage payments" on public.payments;
drop policy if exists "Admins read lending settings" on public.lending_settings;
drop policy if exists "Admins update lending settings" on public.lending_settings;
drop policy if exists "Admins read client notes" on public.client_notes;
drop policy if exists "Admins add client notes" on public.client_notes;

create policy "Admins manage profiles"
on public.profiles for all to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy "Users read own profile"
on public.profiles for select to authenticated
using (auth.uid() = id);

create policy "Admins read clients"
on public.clients for select to authenticated
using (public.is_admin());

create policy "Admins update clients"
on public.clients for update to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy "Admins read client notes"
on public.client_notes for select to authenticated
using (public.is_admin());

create policy "Admins add client notes"
on public.client_notes for insert to authenticated
with check (public.is_admin() and created_by = auth.uid());

create policy "Admins read loans"
on public.loans for select to authenticated
using (public.is_admin());

create policy "Admins update loans"
on public.loans for update to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy "Admins manage payments"
on public.payments for all to authenticated
using (public.is_admin()) with check (public.is_admin());

create policy "Admins read lending settings"
on public.lending_settings for select to authenticated
using (public.is_admin());

create policy "Admins update lending settings"
on public.lending_settings for update to authenticated
using (public.is_admin()) with check (public.is_admin());

revoke all on public.profiles, public.clients, public.loans, public.payments, public.lending_settings, public.client_notes from anon, authenticated;
grant select, insert, update, delete on public.profiles to authenticated;
grant select, update on public.clients, public.loans to authenticated;
grant select, insert, update, delete on public.payments to authenticated;
grant select, update on public.lending_settings to authenticated;
grant select, insert on public.client_notes to authenticated;

drop function if exists public.submit_loan_application(uuid, text, text, text, text, text, text, text, numeric, integer, text, integer, text);
drop function if exists public.submit_loan_application(uuid, text, text, text, text, text, text, text, numeric, integer, text);

create or replace function public.submit_loan_application(
  p_client_id uuid,
  p_first_name text,
  p_last_name text,
  p_contact_number text,
  p_email text,
  p_address text,
  p_valid_id_path text,
  p_selfie_path text,
  p_principal_amount numeric,
  p_term_months integer,
  p_term_code text,
  p_payment_frequency text,
  p_payment_day integer,
  p_purpose text,
  p_terms_signer_name text,
  p_terms_version text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_loan_id text;
begin
  if p_client_id is null then
    raise exception 'Application identifier is missing.';
  end if;
  if p_first_name is null or length(btrim(p_first_name)) = 0 or length(p_first_name) > 80 then
    raise exception 'Enter a valid first name.';
  end if;
  if p_last_name is null or length(btrim(p_last_name)) = 0 or length(p_last_name) > 80 then
    raise exception 'Enter a valid surname.';
  end if;
  if p_contact_number is null or p_contact_number !~ '^09[0-9]{9}$' then
    raise exception 'Enter an 11-digit Philippine contact number starting with 09.';
  end if;
  if nullif(btrim(p_email), '') is not null
     and (length(btrim(p_email)) > 254 or position('@' in p_email) < 2) then
    raise exception 'Enter a valid email address.';
  end if;
  if p_address is null or length(btrim(p_address)) = 0 or length(p_address) > 500 then
    raise exception 'Enter a valid home address.';
  end if;
  if p_selfie_path !~ ('^' || p_client_id::text || '/selfie\.(jpg|png|webp)$') then
    raise exception 'The selfie document path is invalid.';
  end if;
  if p_principal_amount is null or p_principal_amount < 1000 or p_principal_amount > 9999999999.99 then
    raise exception 'Enter a valid requested amount.';
  end if;
  if p_term_code is null or p_term_code not in ('1_week', '2_weeks', '1_month', '2_months') then
    raise exception 'Choose a valid repayment period.';
  end if;
  if p_term_months is null then
    raise exception 'The repayment period is invalid.';
  end if;
  if (p_term_code = '2_months' and p_term_months <> 2)
     or (p_term_code <> '2_months' and p_term_months <> 1) then
    raise exception 'The repayment period is invalid.';
  end if;
  if p_payment_frequency is null or p_payment_day is not null then
    raise exception 'Choose a valid payment schedule.';
  end if;
  if p_term_code in ('1_week', '2_weeks') and p_payment_frequency <> 'weekly' then
    raise exception 'Weekly repayment periods require weekly payments.';
  end if;
  if p_term_code in ('1_month', '2_months') and p_payment_frequency <> 'every_15_days' then
    raise exception 'Monthly repayment periods require payments every 15 days.';
  end if;
  if p_purpose is null or length(btrim(p_purpose)) = 0 or length(p_purpose) > 500 then
    raise exception 'Enter a brief loan purpose.';
  end if;
  if p_terms_version = 'application-v1' then
    if p_terms_signer_name is null or length(btrim(p_terms_signer_name)) = 0 or length(btrim(p_terms_signer_name)) > 160 then
      raise exception 'Sign the application terms with your full name.';
    end if;
    if lower(regexp_replace(btrim(p_terms_signer_name), '[[:space:]]+', ' ', 'g'))
       is distinct from lower(regexp_replace(btrim(p_first_name) || ' ' || btrim(p_last_name), '[[:space:]]+', ' ', 'g')) then
      raise exception 'Sign using the same full name you entered in your application details.';
    end if;
  elsif p_terms_version = 'application-v2' then
    if p_terms_signer_name is not null then
      raise exception 'Typed signatures are not collected for the current application terms.';
    end if;
  else
    raise exception 'Review and accept the current application terms.';
  end if;

  insert into public.clients (
    id, first_name, last_name, full_name, contact_number, email, address,
    valid_id_url, selfie_with_id_url, terms_signer_name, terms_version,
    terms_accepted_at, status
  )
  values (
    p_client_id, btrim(p_first_name), btrim(p_last_name),
    btrim(p_first_name) || ' ' || btrim(p_last_name), btrim(p_contact_number),
    nullif(lower(btrim(p_email)), ''), btrim(p_address), null, p_selfie_path,
    case when p_terms_version = 'application-v1' then btrim(p_terms_signer_name) else null end,
    p_terms_version, now(), 'pending'
  );

  v_loan_id := 'LN-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  insert into public.loans (
    id, client_id, principal_amount, interest_rate, interest_basis, term_months, term_code,
    payment_frequency, payment_day, purpose, status
  )
  values (
    v_loan_id, p_client_id, p_principal_amount, 0, 'total',
    p_term_months, p_term_code, p_payment_frequency, null, btrim(p_purpose), 'pending'
  );

  return p_client_id;
end;
$$;

revoke all on function public.submit_loan_application(uuid, text, text, text, text, text, text, text, numeric, integer, text, text, integer, text, text, text) from public, anon, authenticated;

create or replace function public.submit_loan_application_with_payout_details(
  p_client_id uuid,
  p_first_name text,
  p_last_name text,
  p_contact_number text,
  p_email text,
  p_address text,
  p_valid_id_path text,
  p_selfie_path text,
  p_principal_amount numeric,
  p_term_months integer,
  p_term_code text,
  p_payment_frequency text,
  p_payment_day integer,
  p_purpose text,
  p_terms_signer_name text,
  p_terms_version text,
  p_payout_provider text,
  p_payout_account_number text,
  p_payout_qr_path text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_term_code in ('1_month', '2_months')
     and p_payment_frequency is distinct from 'every_15_days' then
    raise exception 'Monthly repayment periods require payments every 15 days.';
  end if;
  if p_payout_provider is null or p_payout_provider not in ('GCash', 'Maya', 'Bank QR Code') then
    raise exception 'Choose GCash, Maya, or Bank QR Code as the payout method.';
  end if;
  if p_payout_account_number is not null then
    raise exception 'Payout account numbers are not accepted. Upload a payout QR code.';
  end if;
  if p_payout_qr_path is null then
    raise exception 'Upload a payout QR code.';
  end if;
  if p_payout_qr_path is not null
     and p_payout_qr_path !~ ('^' || p_client_id::text || '/[0-9a-fA-F-]{36}\.(jpg|png|webp)$') then
    raise exception 'The payout QR image path is invalid.';
  end if;
  if p_payout_provider is null and p_payout_qr_path is null then
    raise exception 'Provide a GCash/Maya number or payout QR image.';
  end if;

  perform public.submit_loan_application(
    p_client_id, p_first_name, p_last_name, p_contact_number, p_email, p_address,
    p_valid_id_path, p_selfie_path, p_principal_amount, p_term_months, p_term_code,
    p_payment_frequency, p_payment_day, p_purpose, p_terms_signer_name, p_terms_version
  );

  update public.clients
  set payout_provider = p_payout_provider,
      payout_account_number = p_payout_account_number,
      payout_qr_path = p_payout_qr_path
  where id = p_client_id;

  update public.loans
  set schedule_version = 'fixed-interval-v2'
  where client_id = p_client_id and status = 'pending';
  if not found then
    raise exception 'Could not set the requested repayment schedule.';
  end if;

  return p_client_id;
end;
$$;

revoke all on function public.submit_loan_application_with_payout_details(uuid, text, text, text, text, text, text, text, numeric, integer, text, text, integer, text, text, text, text, text, text) from public;
grant execute on function public.submit_loan_application_with_payout_details(uuid, text, text, text, text, text, text, text, numeric, integer, text, text, integer, text, text, text, text, text, text) to anon, authenticated;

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
  if p_client_status is distinct from 'rejected' then
    raise exception 'Use the disbursement-proof approval action to approve a loan.';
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

  update public.clients
  set status = 'rejected'
  where id = v_client_id and status = 'pending';
  if not found then
    raise exception 'This client application is no longer awaiting review.';
  end if;
end;
$$;

revoke all on function public.review_loan_application(text, text, numeric, date) from public;
grant execute on function public.review_loan_application(text, text, numeric, date) to authenticated;

create or replace function public.approve_loan_application_with_disbursement_proof(
  p_loan_id text,
  p_interest_rate numeric,
  p_disbursed_at date,
  p_disbursement_proof_path text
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
    raise exception 'Only authorized lending staff can approve applications.';
  end if;
  if p_interest_rate is null or p_interest_rate < 0 or p_interest_rate > 999.99 then
    raise exception 'Enter a valid total interest rate.';
  end if;
  if p_disbursed_at is null then
    raise exception 'Enter the actual loan disbursement date.';
  end if;
  if p_loan_id is null or p_loan_id !~ '^LN-[A-Z0-9]{10}$'
     or p_disbursement_proof_path is null
     or p_disbursement_proof_path !~ ('^' || p_loan_id || '/[0-9a-fA-F-]{36}\.(jpg|png|webp|pdf)$') then
    raise exception 'Upload a valid private proof of disbursement.';
  end if;

  select client_id
  into v_client_id
  from public.loans
  where id = p_loan_id and status = 'pending'
  for update;
  if v_client_id is null then
    raise exception 'This application is no longer awaiting review.';
  end if;

  perform 1
  from public.clients
  where id = v_client_id and archived_at is null and status = 'pending'
  for update;
  if not found then
    raise exception 'Archived or reviewed applications cannot be approved.';
  end if;

  update public.loans
  set interest_rate = p_interest_rate,
      interest_basis = 'total',
      disbursed_at = p_disbursed_at,
      disbursement_proof_path = p_disbursement_proof_path,
      status = 'active',
      updated_at = now()
  where id = p_loan_id and status = 'pending';
  if not found then
    raise exception 'This loan is no longer awaiting approval.';
  end if;

  update public.clients
  set status = 'approved'
  where id = v_client_id and status = 'pending';
  if not found then
    raise exception 'This client application is no longer awaiting review.';
  end if;
end;
$$;

revoke all on function public.approve_loan_application_with_disbursement_proof(text, numeric, date, text) from public;
grant execute on function public.approve_loan_application_with_disbursement_proof(text, numeric, date, text) to authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles (id, full_name, role)
  values (
    new.id,
    coalesce(
      nullif(btrim(new.raw_user_meta_data->>'full_name'), ''),
      nullif(btrim(new.email), ''),
      nullif(btrim(new.phone), ''),
      'E-Loan client'
    ),
    'client'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
after insert on auth.users
for each row execute procedure public.handle_new_user();

create or replace function public.get_client_loan_status()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text := '';
  v_phone_digits text := '';
  v_phone text;
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'Sign in with your verified email address or phone number to view loan status.';
  end if;

  select
    case when email_confirmed_at is not null then lower(coalesce(email, '')) else '' end,
    case
      when phone_confirmed_at is not null
        then regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g')
      else ''
    end
  into v_email, v_phone_digits
  from auth.users
  where id = auth.uid();

  v_phone := case
    when left(v_phone_digits, 2) = '63' then '0' || substr(v_phone_digits, 3)
    else v_phone_digits
  end;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'loan_id', l.id,
        'client_name', c.full_name,
        'application_status', c.status,
        'loan_status', l.status,
        'principal_amount', l.principal_amount::text,
        'interest_rate', l.interest_rate::text,
        'interest_basis', l.interest_basis,
        'term_months', l.term_months,
        'term_code', l.term_code,
        'payment_frequency', l.payment_frequency,
        'payment_day', l.payment_day,
        'schedule_version', l.schedule_version,
        'disbursed_at', l.disbursed_at,
        'created_at', l.created_at,
        'payments', coalesce(payment_rows.records, '[]'::jsonb)
      )
      order by l.created_at desc, l.id desc
    ),
    '[]'::jsonb
  )
  into v_result
  from public.loans l
  join public.clients c on c.id = l.client_id
  left join lateral (
    select jsonb_agg(
      jsonb_build_object(
        'amount', p.amount::text,
        'payment_date', p.payment_date,
        'scheduled_due_date', p.scheduled_due_date,
        'reference', p.reference
      )
      order by p.payment_date desc, p.id desc
    ) as records
    from public.payments p
    where p.loan_id = l.id
  ) payment_rows on true
  where (
    (v_email <> '' and lower(c.email) = v_email)
    or (
      v_phone <> ''
      and regexp_replace(c.contact_number, '[^0-9]', '', 'g') = v_phone
    )
  );

  return v_result;
end;
$$;

revoke all on function public.get_client_loan_status() from public, anon;
grant execute on function public.get_client_loan_status() to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'loan-documents',
  'loan-documents',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "Authenticated admins read documents" on storage.objects;
drop policy if exists "Anonymous clients upload documents" on storage.objects;
drop policy if exists "Admins read private loan documents" on storage.objects;
drop policy if exists "Applicants upload private loan documents" on storage.objects;

create policy "Admins read private loan documents"
on storage.objects for select to authenticated
using (bucket_id = 'loan-documents' and public.is_admin());

create policy "Applicants upload private loan documents"
on storage.objects for insert to anon, authenticated
with check (
  bucket_id = 'loan-documents'
  and name ~ '^[0-9a-fA-F-]{36}/selfie\.(jpg|png|webp)$'
);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'loan-payout-details',
  'loan-payout-details',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp'];

drop policy if exists "Admins read private payout details" on storage.objects;
drop policy if exists "Applicants upload private payout QR images" on storage.objects;
drop policy if exists "Admins remove private payout QR images" on storage.objects;

create policy "Admins read private payout details"
on storage.objects for select to authenticated
using (bucket_id = 'loan-payout-details' and public.is_admin());

create policy "Applicants upload private payout QR images"
on storage.objects for insert to anon, authenticated
with check (
  bucket_id = 'loan-payout-details'
  and name ~ '^[0-9a-fA-F-]{36}/[0-9a-fA-F-]{36}\.(jpg|png|webp)$'
);

create policy "Admins remove private payout QR images"
on storage.objects for delete to authenticated
using (bucket_id = 'loan-payout-details' and public.is_admin());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'staff-payment-qr',
  'staff-payment-qr',
  false,
  10485760,
  array['image/jpeg']
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg'];

drop policy if exists "Admins read staff payment QR codes" on storage.objects;
drop policy if exists "Admins upload staff payment QR codes" on storage.objects;

create policy "Admins read staff payment QR codes"
on storage.objects for select to authenticated
using (
  bucket_id = 'staff-payment-qr'
  and public.is_admin()
  and name in ('gotyme.jpg', 'maribank.jpg')
);

create policy "Admins upload staff payment QR codes"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'staff-payment-qr'
  and public.is_admin()
  and name in ('gotyme.jpg', 'maribank.jpg')
);

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'loan-disbursement-proofs',
  'loan-disbursement-proofs',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

drop policy if exists "Admins read loan disbursement proofs" on storage.objects;
drop policy if exists "Admins upload loan disbursement proofs" on storage.objects;
drop policy if exists "Admins remove loan disbursement proofs" on storage.objects;

create policy "Admins read loan disbursement proofs"
on storage.objects for select to authenticated
using (bucket_id = 'loan-disbursement-proofs' and public.is_admin());

create policy "Admins upload loan disbursement proofs"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'loan-disbursement-proofs'
  and public.is_admin()
  and name ~ '^LN-[A-Z0-9-]+/[0-9a-fA-F-]{36}\.(jpg|png|webp|pdf)$'
);

create policy "Admins remove loan disbursement proofs"
on storage.objects for delete to authenticated
using (bucket_id = 'loan-disbursement-proofs' and public.is_admin());

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'loan-payment-proofs',
  'loan-payment-proofs',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
)
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

drop policy if exists "Admins read loan payment proofs" on storage.objects;
drop policy if exists "Admins upload loan payment proofs" on storage.objects;
drop policy if exists "Admins remove loan payment proofs" on storage.objects;

create policy "Admins read loan payment proofs"
on storage.objects for select to authenticated
using (bucket_id = 'loan-payment-proofs' and public.is_admin());

create policy "Admins upload loan payment proofs"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'loan-payment-proofs'
  and public.is_admin()
  and name ~ '^LN-[A-Z0-9-]+/[0-9a-fA-F-]{36}\.(jpg|png|webp|pdf)$'
);

create policy "Admins remove loan payment proofs"
on storage.objects for delete to authenticated
using (bucket_id = 'loan-payment-proofs' and public.is_admin());

-- After creating the staff account in Supabase Authentication, promote its profile:
-- update public.profiles set role = 'admin' where id = '<staff-auth-user-id>';
