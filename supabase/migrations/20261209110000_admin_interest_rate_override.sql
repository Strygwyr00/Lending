begin;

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
  if p_interest_rate is not null
     and (p_client_status <> 'approved' or p_interest_rate < 0 or p_interest_rate > 999.99) then
    raise exception 'The custom total interest rate is invalid.';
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
    set interest_rate = coalesce(p_interest_rate, interest_rate),
        interest_basis = case when p_interest_rate is null then interest_basis else 'total' end,
        updated_at = now()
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

revoke all on function public.review_loan_application(text, text, numeric, date) from public;
grant execute on function public.review_loan_application(text, text, numeric, date) to authenticated;

notify pgrst, 'reload schema';

commit;
