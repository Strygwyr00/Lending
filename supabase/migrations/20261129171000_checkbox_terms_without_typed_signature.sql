begin;

alter table public.clients
  drop constraint if exists clients_terms_acknowledgement_check;

alter table public.clients
  add constraint clients_terms_acknowledgement_check
    check (
      (terms_signer_name is null and terms_version is null and terms_accepted_at is null)
      or (
        terms_signer_name is not null
        and length(btrim(terms_signer_name)) between 1 and 160
        and terms_version = 'application-v1'
        and terms_accepted_at is not null
      )
      or (
        terms_signer_name is null
        and terms_version = 'application-v2'
        and terms_accepted_at is not null
      )
    );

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
  if p_email is null or length(p_email) > 254 or position('@' in p_email) < 2 then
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
  if p_term_code in ('1_month', '2_months') and p_payment_frequency not in ('every_15_days', 'monthly') then
    raise exception 'Monthly repayment periods require every-15-days or monthly payments.';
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
    lower(btrim(p_email)), btrim(p_address), null, p_selfie_path,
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

revoke all on function public.submit_loan_application(uuid, text, text, text, text, text, text, text, numeric, integer, text, text, integer, text, text, text) from public;
grant execute on function public.submit_loan_application(uuid, text, text, text, text, text, text, text, numeric, integer, text, text, integer, text, text, text) to anon, authenticated;

notify pgrst, 'reload schema';

commit;
