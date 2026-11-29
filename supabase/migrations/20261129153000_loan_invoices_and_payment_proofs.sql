begin;

alter table public.payments
  add column if not exists scheduled_due_date date,
  add column if not exists proof_path text;

create index if not exists payments_loan_schedule_idx
  on public.payments (loan_id, scheduled_due_date, payment_date);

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

notify pgrst, 'reload schema';

commit;
