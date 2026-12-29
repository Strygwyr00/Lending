create table if not exists public.payment_submissions (
  id uuid primary key default gen_random_uuid(),
  loan_id text not null references public.loans(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  amount numeric(12,2) not null check (amount > 0),
  scheduled_due_date date not null,
  proof_path text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  rejection_reason text,
  submitted_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid
);

create index if not exists payment_submissions_pending_idx
  on public.payment_submissions (status, submitted_at);

alter table public.payment_submissions enable row level security;
revoke all on public.payment_submissions from public, anon, authenticated;
grant select on public.payment_submissions to authenticated;
grant select, insert, update on public.payment_submissions to service_role;

drop policy if exists "Admins read payment submissions" on public.payment_submissions;
create policy "Admins read payment submissions"
on public.payment_submissions for select to authenticated
using (public.is_admin());

create or replace function public.approve_payment_submission(p_submission_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_submission public.payment_submissions%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Only authorized staff can approve payment submissions.';
  end;
  select * into v_submission
  from public.payment_submissions
  where id = p_submission_id and status = 'pending'
  for update;
  if not found then
    raise exception 'This payment submission is no longer pending.';
  end if;
  insert into public.payments (
    loan_id, amount, payment_date, scheduled_due_date, reference, proof_path, recorded_by
  ) values (
    v_submission.loan_id,
    v_submission.amount,
    current_date,
    v_submission.scheduled_due_date,
    'Borrower payment submission',
    v_submission.proof_path,
    auth.uid()
  );
  update public.payment_submissions
  set status = 'approved', reviewed_at = now(), reviewed_by = auth.uid()
  where id = p_submission_id;
end;
$$;

create or replace function public.reject_payment_submission(
  p_submission_id uuid,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_admin() then
    raise exception 'Only authorized staff can reject payment submissions.';
  end;
  update public.payment_submissions
  set status = 'rejected',
      rejection_reason = nullif(btrim(p_reason), ''),
      reviewed_at = now(),
      reviewed_by = auth.uid()
  where id = p_submission_id and status = 'pending';
  if not found then
    raise exception 'This payment submission is no longer pending.';
  end if;
end;
$$;

revoke all on function public.approve_payment_submission(uuid) from public, anon, authenticated;
revoke all on function public.reject_payment_submission(uuid, text) from public, anon, authenticated;
grant execute on function public.approve_payment_submission(uuid) to authenticated;
grant execute on function public.reject_payment_submission(uuid, text) to authenticated;
