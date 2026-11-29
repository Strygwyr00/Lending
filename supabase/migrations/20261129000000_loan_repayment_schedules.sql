create table if not exists public.lending_settings (
  id integer primary key check (id = 1),
  default_monthly_interest_rate numeric(5,2) not null default 10 check (default_monthly_interest_rate >= 0),
  updated_at timestamptz not null default now()
);

insert into public.lending_settings (id)
values (1)
on conflict (id) do nothing;

alter table public.loans add column if not exists payment_frequency text not null default 'monthly_day';
alter table public.loans add column if not exists payment_day smallint default 15;
alter table public.loans add column if not exists disbursed_at date;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.loans'::regclass
      and conname = 'loans_payment_frequency_check'
  ) then
    alter table public.loans
      add constraint loans_payment_frequency_check
      check (payment_frequency in ('weekly', 'monthly_day', 'twice_monthly'));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.loans'::regclass
      and conname = 'loans_payment_day_check'
  ) then
    alter table public.loans
      add constraint loans_payment_day_check
      check (
        (payment_frequency = 'monthly_day' and payment_day between 1 and 28)
        or (payment_frequency in ('weekly', 'twice_monthly') and payment_day is null)
      );
  end if;
end;
$$;

alter table public.lending_settings enable row level security;

drop policy if exists "Admins read lending settings" on public.lending_settings;
drop policy if exists "Admins update lending settings" on public.lending_settings;

create policy "Admins read lending settings"
on public.lending_settings for select to authenticated
using (public.is_admin());

create policy "Admins update lending settings"
on public.lending_settings for update to authenticated
using (public.is_admin()) with check (public.is_admin());

revoke all on public.lending_settings from anon, authenticated;
grant select, update on public.lending_settings to authenticated;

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
  p_payment_frequency text,
  p_payment_day integer,
  p_purpose text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_loan_id text;
  v_default_interest_rate numeric(5,2);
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
  if p_contact_number is null or length(btrim(p_contact_number)) < 7 or length(p_contact_number) > 30 then
    raise exception 'Enter a valid contact number.';
  end if;
  if p_email is null or length(p_email) > 254 or position('@' in p_email) < 2 then
    raise exception 'Enter a valid email address.';
  end if;
  if p_address is null or length(btrim(p_address)) = 0 or length(p_address) > 500 then
    raise exception 'Enter a valid home address.';
  end if;
  if p_valid_id_path !~ ('^' || p_client_id::text || '/valid-id\.(jpg|png|webp|pdf)$') then
    raise exception 'The ID document path is invalid.';
  end if;
  if p_selfie_path !~ ('^' || p_client_id::text || '/selfie\.(jpg|png|webp)$') then
    raise exception 'The selfie document path is invalid.';
  end if;
  if p_principal_amount is null or p_principal_amount < 1000 or p_principal_amount > 9999999999.99 then
    raise exception 'Enter a valid requested amount.';
  end if;
  if p_term_months is null or p_term_months not in (1, 3, 6, 12) then
    raise exception 'Choose a valid repayment period.';
  end if;
  if p_payment_frequency is null or p_payment_frequency not in ('weekly', 'monthly_day', 'twice_monthly') then
    raise exception 'Choose a valid payment frequency.';
  end if;
  if p_payment_frequency = 'monthly_day' and (p_payment_day is null or p_payment_day not between 1 and 28) then
    raise exception 'Choose a valid day of the month for payments.';
  end if;
  if p_payment_frequency in ('weekly', 'twice_monthly') and p_payment_day is not null then
    raise exception 'A monthly payment day is only valid for monthly schedules.';
  end if;
  if p_purpose is null or length(btrim(p_purpose)) = 0 or length(p_purpose) > 500 then
    raise exception 'Enter a brief loan purpose.';
  end if;

  select default_monthly_interest_rate
  into v_default_interest_rate
  from public.lending_settings
  where id = 1;
  if v_default_interest_rate is null then
    raise exception 'The lending interest rate is not configured.';
  end if;

  insert into public.clients (
    id, first_name, last_name, full_name, contact_number, email, address,
    valid_id_url, selfie_with_id_url, status
  )
  values (
    p_client_id, btrim(p_first_name), btrim(p_last_name),
    btrim(p_first_name) || ' ' || btrim(p_last_name), btrim(p_contact_number),
    lower(btrim(p_email)), btrim(p_address), p_valid_id_path, p_selfie_path, 'pending'
  );

  v_loan_id := 'LN-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  insert into public.loans (
    id, client_id, principal_amount, interest_rate, term_months,
    payment_frequency, payment_day, purpose, status
  )
  values (
    v_loan_id, p_client_id, p_principal_amount, v_default_interest_rate, p_term_months,
    p_payment_frequency, p_payment_day, btrim(p_purpose), 'pending'
  );

  return p_client_id;
end;
$$;

revoke all on function public.submit_loan_application(uuid, text, text, text, text, text, text, text, numeric, integer, text, integer, text) from public;
grant execute on function public.submit_loan_application(uuid, text, text, text, text, text, text, text, numeric, integer, text, integer, text) to anon, authenticated;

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
  p_purpose text
)
returns uuid
language sql
security definer
set search_path = public, pg_temp
as $$
  select public.submit_loan_application(
    p_client_id, p_first_name, p_last_name, p_contact_number, p_email, p_address,
    p_valid_id_path, p_selfie_path, p_principal_amount, p_term_months,
    'monthly_day', 15, p_purpose
  );
$$;

revoke all on function public.submit_loan_application(uuid, text, text, text, text, text, text, text, numeric, integer, text) from public;
grant execute on function public.submit_loan_application(uuid, text, text, text, text, text, text, text, numeric, integer, text) to anon, authenticated;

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
  where id = p_loan_id and status = 'pending'
  for update;
  if v_client_id is null then
    raise exception 'This application is no longer awaiting review.';
  end if;

  if p_client_status = 'approved' then
    if p_interest_rate is null or p_interest_rate < 0 or p_interest_rate > 999.99 then
      raise exception 'Enter a valid monthly interest rate.';
    end if;
    if p_disbursed_at is null then
      raise exception 'Enter the actual loan disbursement date.';
    end if;

    update public.loans
    set interest_rate = p_interest_rate,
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
