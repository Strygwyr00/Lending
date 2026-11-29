begin;

alter table public.loans
  add column if not exists interest_basis text not null default 'monthly';

alter table public.loans
  alter column interest_rate set default 0,
  drop constraint if exists loans_term_code_check,
  drop constraint if exists loans_payment_frequency_check,
  drop constraint if exists loans_payment_day_check,
  drop constraint if exists loans_interest_basis_check;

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
  add constraint loans_interest_basis_check
    check (interest_basis in ('monthly', 'total'));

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
  if p_term_code in ('1_month', '2_months') and p_payment_frequency not in ('every_15_days', 'monthly') then
    raise exception 'Monthly repayment periods require every-15-days or monthly payments.';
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

revoke all on function public.submit_loan_application(uuid, text, text, text, text, text, text, text, numeric, integer, text, text, integer, text, text, text) from public;
grant execute on function public.submit_loan_application(uuid, text, text, text, text, text, text, text, numeric, integer, text, text, integer, text, text, text) to anon, authenticated;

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
