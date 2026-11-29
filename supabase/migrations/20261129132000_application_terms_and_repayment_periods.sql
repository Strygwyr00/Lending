begin;

alter table public.clients
  add column if not exists terms_signer_name text,
  add column if not exists terms_version text,
  add column if not exists terms_accepted_at timestamptz;

alter table public.loans
  add column if not exists term_code text;

alter table public.loans
  drop constraint if exists loans_term_code_check,
  drop constraint if exists loans_payment_frequency_check,
  drop constraint if exists loans_payment_day_check;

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
          or (term_code in ('1_month', '2_months') and payment_frequency in ('fifteenth', 'monthly'))
        )
      )
    ),
  add constraint loans_payment_frequency_check
    check (payment_frequency in ('weekly', 'fifteenth', 'monthly', 'monthly_day', 'twice_monthly')),
  add constraint loans_payment_day_check
    check (
      (payment_frequency = 'monthly_day' and payment_day is not null and payment_day between 1 and 28)
      or (payment_frequency <> 'monthly_day' and payment_day is null)
    );

alter table public.clients
  drop constraint if exists clients_terms_acknowledgement_check;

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
    );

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
  if p_term_code in ('1_month', '2_months') and p_payment_frequency not in ('fifteenth', 'monthly') then
    raise exception 'Monthly repayment periods require a 15th or monthly schedule.';
  end if;
  if p_purpose is null or length(btrim(p_purpose)) = 0 or length(p_purpose) > 500 then
    raise exception 'Enter a brief loan purpose.';
  end if;
  if p_terms_signer_name is null or length(btrim(p_terms_signer_name)) = 0 or length(btrim(p_terms_signer_name)) > 160 then
    raise exception 'Sign the application terms with your full name.';
  end if;
  if p_terms_version is distinct from 'application-v1' then
    raise exception 'Review and accept the current application terms.';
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
    valid_id_url, selfie_with_id_url, terms_signer_name, terms_version,
    terms_accepted_at, status
  )
  values (
    p_client_id, btrim(p_first_name), btrim(p_last_name),
    btrim(p_first_name) || ' ' || btrim(p_last_name), btrim(p_contact_number),
    lower(btrim(p_email)), btrim(p_address), p_valid_id_path, p_selfie_path,
    btrim(p_terms_signer_name), p_terms_version, now(), 'pending'
  );

  v_loan_id := 'LN-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  insert into public.loans (
    id, client_id, principal_amount, interest_rate, term_months, term_code,
    payment_frequency, payment_day, purpose, status
  )
  values (
    v_loan_id, p_client_id, p_principal_amount, v_default_interest_rate,
    p_term_months, p_term_code, p_payment_frequency, null, btrim(p_purpose), 'pending'
  );

  return p_client_id;
end;
$$;

revoke all on function public.submit_loan_application(uuid, text, text, text, text, text, text, text, numeric, integer, text, text, integer, text, text, text) from public;
grant execute on function public.submit_loan_application(uuid, text, text, text, text, text, text, text, numeric, integer, text, text, integer, text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';

commit;
