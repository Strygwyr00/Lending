begin;

alter table public.loans
  drop constraint if exists loans_schedule_version_check;

alter table public.loans
  add constraint loans_schedule_version_check
    check (schedule_version in ('legacy', 'fixed-interval-v1', 'fixed-interval-v2'));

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
  if (p_payout_provider is null) <> (p_payout_account_number is null) then
    raise exception 'Choose a GCash/Maya provider and enter its mobile number together.';
  end if;
  if p_payout_provider is not null and p_payout_provider not in ('GCash', 'Maya') then
    raise exception 'Choose GCash or Maya as the payout provider.';
  end if;
  if p_payout_account_number is not null and p_payout_account_number !~ '^09[0-9]{9}$' then
    raise exception 'Enter an 11-digit GCash/Maya number starting with 09.';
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

notify pgrst, 'reload schema';

commit;
