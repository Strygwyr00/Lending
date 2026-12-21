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
        and payout_qr_path ~ '^[0-9a-fA-F-]{36}/[0-9a-fA-F-]{36}\.(jpg|png|webp)$'
      )
    );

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
      payout_account_number = null,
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

revoke all on function public.submit_loan_application_with_payout_details(
  uuid, text, text, text, text, text, text, text, numeric, integer, text, text,
  integer, text, text, text, text, text, text
) from public, anon, authenticated;

grant execute on function public.submit_loan_application_with_payout_details(
  uuid, text, text, text, text, text, text, text, numeric, integer, text, text,
  integer, text, text, text, text, text, text
) to anon, authenticated;
