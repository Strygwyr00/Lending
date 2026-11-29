begin;

create or replace function public.prevent_client_history_mutation()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'DELETE' then
    if old.archived_at is not null then
      raise exception 'Archived applicant history cannot be deleted.';
    end if;
    return old;
  end if;

  if old.archived_at is not null and new.archived_at is distinct from old.archived_at then
    if new.archived_at is null
      and current_setting('app.allow_client_restore', true) = 'on'
      and public.is_admin() then
      return new;
    end if;
    raise exception 'Archived applicants can only be restored through the authorized restore action.';
  end if;
  return new;
end;
$$;

create or replace function public.restore_client_application(p_client_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_archived_at timestamptz;
begin
  if not public.is_admin() then
    raise exception 'Only authorized lending staff can restore applicants.';
  end if;

  select archived_at
  into v_archived_at
  from public.clients
  where id = p_client_id
  for update;
  if not found then
    raise exception 'Applicant not found.';
  end if;
  if v_archived_at is null then
    raise exception 'This applicant is not archived.';
  end if;

  perform set_config('app.allow_client_restore', 'on', true);
  update public.clients
  set archived_at = null
  where id = p_client_id;
end;
$$;

revoke all on function public.restore_client_application(uuid) from public;
grant execute on function public.restore_client_application(uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
