begin;

alter table public.loans
  add column if not exists contract_path text,
  add column if not exists contract_signed_name text,
  add column if not exists contract_signed_at timestamptz;

alter table public.loans
  drop constraint if exists loans_contract_path_check;

alter table public.loans
  add constraint loans_contract_path_check
    check (
      contract_path is null
      or contract_path ~ '^[0-9a-fA-F-]{36}/[0-9a-fA-F-]{36}\.pdf$'
    );

alter table public.loans
  drop constraint if exists loans_contract_signature_check;

alter table public.loans
  add constraint loans_contract_signature_check
    check (
      (contract_path is null and contract_signed_name is null and contract_signed_at is null)
      or (
        contract_path is not null
        and (
          contract_signed_name is null
          or length(btrim(contract_signed_name)) between 1 and 160
        )
        and contract_signed_at is not null
      )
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
        and terms_version = 'application-v1'
        and terms_accepted_at is not null
      )
      or (
        terms_signer_name is null
        and terms_version = 'application-v2'
        and terms_accepted_at is not null
      )
      or (
        terms_signer_name is null
        and terms_version = 'loan-contract-v1'
        and terms_accepted_at is not null
      )
      or (
        terms_signer_name is not null
        and length(btrim(terms_signer_name)) between 1 and 160
        and terms_version = 'loan-contract-v1'
        and terms_accepted_at is not null
      )
    );

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('loan-contracts', 'loan-contracts', false, 10485760, array['application/pdf'])
on conflict (id) do update
set public = false,
    file_size_limit = 10485760,
    allowed_mime_types = array['application/pdf'];

drop policy if exists "Admins read signed loan contracts" on storage.objects;
drop policy if exists "Admins remove signed loan contracts" on storage.objects;
drop policy if exists "Applicants upload signed loan contracts" on storage.objects;

create policy "Admins read signed loan contracts"
on storage.objects for select to authenticated
using (bucket_id = 'loan-contracts' and public.is_admin());

create policy "Applicants upload signed loan contracts"
on storage.objects for insert to anon, authenticated
with check (
  bucket_id = 'loan-contracts'
  and name ~ '^[0-9a-fA-F-]{36}/[0-9a-fA-F-]{36}\.pdf$'
);

create policy "Admins remove signed loan contracts"
on storage.objects for delete to authenticated
using (bucket_id = 'loan-contracts' and public.is_admin());

drop function if exists public.submit_loan_application_with_contract(
  uuid, text, text, text, text, text, text, text, numeric, integer, text, text,
  integer, text, text, text, text, text, text, numeric, text, text
);

create or replace function public.submit_loan_application_with_contract(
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
  p_payout_qr_path text,
  p_total_interest_rate numeric,
  p_contract_path text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_terms_version is distinct from 'application-v2' or p_terms_signer_name is not null then
    raise exception 'Submit the current signed loan contract.';
  end if;
  if p_total_interest_rate is null or p_total_interest_rate < 0 or p_total_interest_rate > 999.99 then
    raise exception 'The projected total interest rate is invalid.';
  end if;
  if p_contract_path is null
     or p_contract_path !~ ('^' || p_client_id::text || '/[0-9a-fA-F-]{36}\.pdf$') then
    raise exception 'The private signed contract path is invalid.';
  end if;

  perform public.submit_loan_application_with_payout_details(
    p_client_id, p_first_name, p_last_name, p_contact_number, p_email, p_address,
    p_valid_id_path, p_selfie_path, p_principal_amount, p_term_months, p_term_code,
    p_payment_frequency, p_payment_day, p_purpose, p_terms_signer_name, p_terms_version,
    p_payout_provider, p_payout_account_number, p_payout_qr_path
  );

  update public.clients
  set terms_signer_name = null,
      terms_version = 'loan-contract-v1',
      terms_accepted_at = now()
  where id = p_client_id;

  update public.loans
  set interest_rate = p_total_interest_rate,
      interest_basis = 'total',
      contract_path = p_contract_path,
  contract_signed_name = null,
      contract_signed_at = now()
  where client_id = p_client_id and status = 'pending';
  if not found then
    raise exception 'Could not save the signed loan contract.';
  end if;

  return p_client_id;
end;
$$;

revoke all on function public.submit_loan_application_with_contract(
  uuid, text, text, text, text, text, text, text, numeric, integer, text, text,
  integer, text, text, text, text, text, text, numeric, text
) from public;
grant execute on function public.submit_loan_application_with_contract(
  uuid, text, text, text, text, text, text, text, numeric, integer, text, text,
  integer, text, text, text, text, text, text, numeric, text
) to anon, authenticated;

revoke all on function public.submit_loan_application_with_payout_details(
  uuid, text, text, text, text, text, text, text, numeric, integer, text, text,
  integer, text, text, text, text, text, text
) from public, anon, authenticated;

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
  v_contract_path text;
begin
  if not public.is_admin() then
    raise exception 'Only authorized lending staff can review applications.';
  end if;
  if p_client_status is null or p_client_status not in ('approved', 'rejected') then
    raise exception 'Choose an approval or rejection decision.';
  end if;

  select client_id, contract_path
  into v_client_id, v_contract_path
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
    raise exception 'Archived or reviewed applications cannot be reviewed.';
  end if;

  if p_client_status = 'approved' then
    if v_contract_path is null then
      raise exception 'This application has no signed loan contract. Ask the applicant to submit a new signed application.';
    end if;
    update public.loans
    set updated_at = now()
    where id = p_loan_id and status = 'pending';
    if not found then
      raise exception 'This loan is no longer awaiting review.';
    end if;
  end if;

  update public.clients
  set status = p_client_status
  where id = v_client_id and status = 'pending';
  if not found then
    raise exception 'This application is no longer awaiting review.';
  end if;
end;
$$;

create or replace function public.record_loan_disbursement(
  p_loan_id text,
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
    raise exception 'Only authorized lending staff can record disbursement.';
  end if;
  if p_disbursed_at is null
     or p_loan_id is null
     or p_loan_id !~ '^LN-[A-Z0-9]{10}$'
     or p_disbursement_proof_path is null
     or p_disbursement_proof_path !~ ('^' || p_loan_id || '/[0-9a-fA-F-]{36}\.(jpg|png|webp|pdf)$') then
    raise exception 'Enter the disbursement date and upload a valid proof.';
  end if;

  select client_id into v_client_id
  from public.loans
  where id = p_loan_id and status = 'pending'
  for update;
  if v_client_id is null then
    raise exception 'This loan is not awaiting disbursement.';
  end if;

  perform 1 from public.clients
  where id = v_client_id and status = 'approved' and archived_at is null
  for update;
  if not found then
    raise exception 'Approve the application before recording disbursement.';
  end if;

  update public.loans
  set disbursed_at = p_disbursed_at,
      disbursement_proof_path = p_disbursement_proof_path,
      status = 'active',
      updated_at = now()
  where id = p_loan_id and status = 'pending';
  if not found then
    raise exception 'This loan is no longer awaiting disbursement.';
  end if;
end;
$$;

revoke all on function public.record_loan_disbursement(text, date, text) from public;
grant execute on function public.record_loan_disbursement(text, date, text) to authenticated;

revoke all on function public.approve_loan_application_with_disbursement_proof(text, numeric, date, text)
from public, anon, authenticated;

notify pgrst, 'reload schema';

commit;
