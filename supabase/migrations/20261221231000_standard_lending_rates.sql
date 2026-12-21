alter table public.lending_settings
  add column if not exists default_weekly_interest_rate numeric(5,2) not null default 10;

alter table public.lending_settings
  drop constraint if exists lending_settings_default_weekly_interest_rate_check;

alter table public.lending_settings
  add constraint lending_settings_default_weekly_interest_rate_check
  check (default_weekly_interest_rate >= 0);

alter table public.lending_settings
  drop constraint if exists lending_settings_default_monthly_interest_rate_check;

alter table public.lending_settings
  add constraint lending_settings_default_monthly_interest_rate_check
  check (default_monthly_interest_rate >= 0);

update public.lending_settings
set default_weekly_interest_rate = coalesce(default_weekly_interest_rate, 10),
    default_monthly_interest_rate = coalesce(default_monthly_interest_rate, 20)
where id = 1;

drop function if exists public.get_lending_standard_rates();

create or replace function public.get_lending_standard_rates()
returns table (
  default_weekly_interest_rate numeric,
  default_monthly_interest_rate numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    settings.default_weekly_interest_rate,
    settings.default_monthly_interest_rate
  from public.lending_settings as settings
  where settings.id = 1;
$$;

revoke all on function public.get_lending_standard_rates() from public, anon, authenticated;
grant execute on function public.get_lending_standard_rates() to anon, authenticated;
