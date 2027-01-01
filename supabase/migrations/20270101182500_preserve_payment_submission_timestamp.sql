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
    loan_id,
    amount,
    payment_date,
    scheduled_due_date,
    reference,
    proof_path,
    recorded_by
  ) values (
    v_submission.loan_id,
    v_submission.amount,
    now(),
    v_submission.scheduled_due_date,
    'Borrower payment submission',
    v_submission.proof_path,
    auth.uid()
  );

  update public.payment_submissions
  set status = 'approved',
      reviewed_at = now(),
      reviewed_by = auth.uid()
  where id = p_submission_id;
end;
$$;

revoke all on function public.approve_payment_submission(uuid) from public, anon, authenticated;
