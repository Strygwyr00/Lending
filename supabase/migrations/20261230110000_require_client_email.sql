create or replace function public.require_client_email()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.email is null
     or length(btrim(new.email)) = 0
     or length(btrim(new.email)) > 254
     or btrim(new.email) !~* '^[^@[:space:]]+@[a-z0-9.-]+\.[a-z]{2,}$'
  then
    raise exception 'Enter a valid email address.';
  end if;
  return new;
end;
$$;

drop trigger if exists require_client_email_before_insert on public.clients;

create trigger require_client_email_before_insert
before insert on public.clients
for each row
execute function public.require_client_email();
