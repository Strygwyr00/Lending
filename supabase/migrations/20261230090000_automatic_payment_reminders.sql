begin;

create table if not exists public.automatic_payment_reminders (
  loan_id text not null references public.loans(id) on delete cascade,
  scheduled_due_date date not null,
  status text not null check (status in ('sending', 'sent', 'failed')),
  provider_message_id text,
  error_message text,
  attempted_at timestamptz not null default now(),
  sent_at timestamptz,
  primary key (loan_id, scheduled_due_date)
);

alter table public.automatic_payment_reminders enable row level security;
revoke all on public.automatic_payment_reminders from public, anon, authenticated;
grant select, insert, update on public.automatic_payment_reminders to service_role;

create or replace function public.claim_automatic_payment_reminder(
  p_loan_id text,
  p_scheduled_due_date date
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.automatic_payment_reminders (loan_id, scheduled_due_date, status)
  values (p_loan_id, p_scheduled_due_date, 'sending')
  on conflict (loan_id, scheduled_due_date) do update
  set status = 'sending',
      provider_message_id = null,
      error_message = null,
      attempted_at = now(),
      sent_at = null
  where public.automatic_payment_reminders.status = 'failed'
     or (
       public.automatic_payment_reminders.status = 'sending'
       and public.automatic_payment_reminders.attempted_at < now() - interval '15 minutes'
     );

  return found;
end;
$$;

revoke all on function public.claim_automatic_payment_reminder(text, date) from public, anon, authenticated;
grant execute on function public.claim_automatic_payment_reminder(text, date) to service_role;

notify pgrst, 'reload schema';

commit;
