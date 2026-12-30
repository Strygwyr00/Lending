begin;

alter table public.loans
  drop constraint if exists loans_term_code_check;

alter table public.loans
  add constraint loans_term_code_check
  check (
    term_code is null
    or (
      term_code ~ '^[1-9][0-9]*_(week|weeks|month|months)$'
      and (
        (
          term_code ~ '_weeks?$'
          and payment_frequency = 'weekly'
          and term_months = 1
        )
        or (
          term_code ~ '_months?$'
          and payment_frequency in ('every_15_days', 'fifteenth', 'monthly')
          and term_months = cast(substring(term_code from '^([0-9]+)_') as integer)
        )
      )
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
  v_term_count integer;
  v_term_unit text;
begin
  if p_client_id is null then raise exception 'Application identifier is missing.'; end if;
  if p_first_name is null or length(btrim(p_first_name)) = 0 or length(p_first_name) > 80 then raise exception 'Enter a valid first name.'; end if;
  if p_last_name is null or length(btrim(p_last_name)) = 0 or length(p_last_name) > 80 then raise exception 'Enter a valid surname.'; end if;
  if p_contact_number is null or p_contact_number !~ '^09[0-9]{9}$' then raise exception 'Enter an 11-digit Philippine contact number starting with 09.'; end if;
  if nullif(btrim(p_email), '') is not null
     and (length(btrim(p_email)) > 254 or position('@' in p_email) < 2) then raise exception 'Enter a valid email address.'; end if;
  if p_address is null or length(btrim(p_address)) = 0 or length(p_address) > 500 then raise exception 'Enter a valid home address.'; end if;
  if p_selfie_path !~ ('^' || p_client_id::text || '/selfie\.(jpg|png|webp)$') then raise exception 'The selfie document path is invalid.'; end if;
  if p_principal_amount is null or p_principal_amount < 1000 or p_principal_amount > 9999999999.99 then raise exception 'Enter a valid requested amount.'; end if;

  if p_term_code is null or p_term_code !~ '^[1-9][0-9]*_(week|weeks|month|months)$' then
    raise exception 'Choose a valid repayment period.';
  end if;
  v_term_count := cast(substring(p_term_code from '^([0-9]+)_') as integer);
  v_term_unit := substring(p_term_code from '_([a-z]+)$');
  if v_term_count = 1 and v_term_unit not in ('week', 'month') then
    raise exception 'Choose a valid repayment period.';
  end if;
  if v_term_count > 1 and v_term_unit not in ('weeks', 'months') then
    raise exception 'Choose a valid repayment period.';
  end if;
  if v_term_unit in ('week', 'weeks') then
    if p_term_months is distinct from 1 or p_payment_frequency is distinct from 'weekly' then
      raise exception 'Weekly repayment periods require weekly payments.';
    end if;
  elsif v_term_unit in ('month', 'months') then
    if p_term_months is distinct from v_term_count or p_payment_frequency is distinct from 'every_15_days' then
      raise exception 'Monthly repayment periods require payments every 15 days.';
    end if;
  end;

  if p_payment_day is not null then raise exception 'Choose a valid payment schedule.'; end if;
  if p_purpose is null or length(btrim(p_purpose)) = 0 or length(p_purpose) > 500 then raise exception 'Enter a brief loan purpose.'; end if;
  if p_terms_version = 'application-v1' then
    if p_terms_signer_name is null or length(btrim(p_terms_signer_name)) = 0 or length(btrim(p_terms_signer_name)) > 160 then raise exception 'Sign the application terms with your full name.'; end if;
    if lower(regexp_replace(btrim(p_terms_signer_name), '[[:space:]]+', ' ', 'g'))
       is distinct from lower(regexp_replace(btrim(p_first_name) || ' ' || btrim(p_last_name), '[[:space:]]+', ' ', 'g')) then
      raise exception 'Sign using the same full name you entered in your application details.';
    end if;
  elsif p_terms_version = 'application-v2' then
    if p_terms_signer_name is not null then raise exception 'Typed signatures are not collected for the current application terms.'; end if;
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

revoke all on function public.submit_loan_application(
  uuid, text, text, text, text, text, text, text, numeric, integer, text, text, integer, text, text, text
) from public, anon, authenticated;
grant execute on function public.submit_loan_application(
  uuid, text, text, text, text, text, text, text, numeric, integer, text, text, integer, text, text, text
) to anon, authenticated;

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
  if p_term_code ~ '_months?$'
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
  if p_payout_qr_path !~ ('^' || p_client_id::text || '/[0-9a-fA-F-]{36}\.(jpg|png|webp)$') then
    raise exception 'The payout QR image path is invalid.';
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
  end;

  return p_client_id;
end;
$$;

revoke all on function public.submit_loan_application_with_payout_details(
  uuid, text, text, text, text, text, text, text, numeric, integer, text, text, integer, text, text, text, text, text, text
) from public;
grant execute on function public.submit_loan_application_with_payout_details(
  uuid, text, text, text, text, text, text, text, numeric, integer, text, text, integer, text, text, text, text, text, text
) to anon, authenticated;

notify pgrst, 'reload schema';

commit;
