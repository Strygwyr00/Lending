begin;

alter table public.clients
  add column if not exists payout_provider text,
  add column if not exists payout_account_number text,
  add column if not exists payout_qr_path text;

alter table public.clients
  drop constraint if exists clients_payout_details_check;

alter table public.clients
  add constraint clients_payout_details_check
    check (
      (
        (payout_provider is null and payout_account_number is null)
        or (
          payout_provider in ('GCash', 'Maya')
          and payout_account_number ~ '^09[0-9]{9}$'
        )
      )
      and (
        payout_qr_path is null
        or payout_qr_path ~ '^[0-9a-fA-F-]{36}/[0-9a-fA-F-]{36}\.(jpg|png|webp)$'
      )
      and (
        (payout_provider is null and payout_account_number is null)
        or payout_qr_path is not null
        or payout_account_number is not null
      )
    );

alter table public.loans
  add column if not exists schedule_version text not null default 'legacy',
  add column if not exists disbursement_proof_path text;

alter table public.loans
  drop constraint if exists loans_schedule_version_check,
  drop constraint if exists loans_disbursement_proof_path_check;

alter table public.loans
  add constraint loans_schedule_version_check
    check (schedule_version in ('legacy', 'fixed-interval-v1')),
  add constraint loans_disbursement_proof_path_check
    check (
      disbursement_proof_path is null
      or disbursement_proof_path ~ '^LN-[A-Z0-9-]+/[0-9a-fA-F-]{36}\.(jpg|png|webp|pdf)$'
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
  set schedule_version = 'fixed-interval-v1'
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
  where id = p_loan_id and status = 'pending'
  for update;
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

  update public.clients
  set status = 'rejected'
  where id = v_client_id and status = 'pending';
  if not found then
    raise exception 'This client application is no longer awaiting review.';
  end if;
end;
$$;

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

notify pgrst, 'reload schema';

commit;
