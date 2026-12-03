create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  insert into public.profiles (id, full_name, role)
  values (
    new.id,
    coalesce(
      nullif(btrim(new.raw_user_meta_data->>'full_name'), ''),
      nullif(btrim(new.email), ''),
      nullif(btrim(new.phone), ''),
      'E-Loan client'
    ),
    'client'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

alter table public.clients alter column email drop not null;

create or replace function public.submit_loan_application(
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
  p_terms_version text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_loan_id text;
begin
  if p_client_id is null then
    raise exception 'Application identifier is missing.';
  end if;
  if p_first_name is null or length(btrim(p_first_name)) = 0 or length(p_first_name) > 80 then
    raise exception 'Enter a valid first name.';
  end if;
  if p_last_name is null or length(btrim(p_last_name)) = 0 or length(p_last_name) > 80 then
    raise exception 'Enter a valid surname.';
  end if;
  if p_contact_number is null or p_contact_number !~ '^09[0-9]{9}$' then
    raise exception 'Enter an 11-digit Philippine contact number starting with 09.';
  end if;
  if nullif(btrim(p_email), '') is not null
     and (length(btrim(p_email)) > 254 or position('@' in p_email) < 2) then
    raise exception 'Enter a valid email address.';
  end if;
  if p_address is null or length(btrim(p_address)) = 0 or length(p_address) > 500 then
    raise exception 'Enter a valid home address.';
  end if;
  if p_selfie_path !~ ('^' || p_client_id::text || '/selfie\.(jpg|png|webp)$') then
    raise exception 'The selfie document path is invalid.';
  end if;
  if p_principal_amount is null or p_principal_amount < 1000 or p_principal_amount > 9999999999.99 then
    raise exception 'Enter a valid requested amount.';
  end if;
  if p_term_code is null or p_term_code not in ('1_week', '2_weeks', '1_month', '2_months') then
    raise exception 'Choose a valid repayment period.';
  end if;
  if p_term_months is null then
    raise exception 'The repayment period is invalid.';
  end if;
  if (p_term_code = '2_months' and p_term_months <> 2)
     or (p_term_code <> '2_months' and p_term_months <> 1) then
    raise exception 'The repayment period is invalid.';
  end if;
  if p_payment_frequency is null or p_payment_day is not null then
    raise exception 'Choose a valid payment schedule.';
  end if;
  if p_term_code in ('1_week', '2_weeks') and p_payment_frequency <> 'weekly' then
    raise exception 'Weekly repayment periods require weekly payments.';
  end if;
  if p_term_code in ('1_month', '2_months') and p_payment_frequency <> 'every_15_days' then
    raise exception 'Monthly repayment periods require payments every 15 days.';
  end if;
  if p_purpose is null or length(btrim(p_purpose)) = 0 or length(p_purpose) > 500 then
    raise exception 'Enter a brief loan purpose.';
  end if;
  if p_terms_version = 'application-v1' then
    if p_terms_signer_name is null or length(btrim(p_terms_signer_name)) = 0 or length(btrim(p_terms_signer_name)) > 160 then
      raise exception 'Sign the application terms with your full name.';
    end if;
    if lower(regexp_replace(btrim(p_terms_signer_name), '[[:space:]]+', ' ', 'g'))
       is distinct from lower(regexp_replace(btrim(p_first_name) || ' ' || btrim(p_last_name), '[[:space:]]+', ' ', 'g')) then
      raise exception 'Sign using the same full name you entered in your application details.';
    end if;
  elsif p_terms_version = 'application-v2' then
    if p_terms_signer_name is not null then
      raise exception 'Typed signatures are not collected for the current application terms.';
    end if;
  else
    raise exception 'Review and accept the current application terms.';
  end if;

  insert into public.clients (
    id, first_name, last_name, full_name, contact_number, email, address,
    valid_id_url, selfie_with_id_url, terms_signer_name, terms_version,
    terms_accepted_at, status
  )
  values (
    p_client_id, btrim(p_first_name), btrim(p_last_name),
    btrim(p_first_name) || ' ' || btrim(p_last_name), btrim(p_contact_number),
    nullif(lower(btrim(p_email)), ''), btrim(p_address), null, p_selfie_path,
    case when p_terms_version = 'application-v1' then btrim(p_terms_signer_name) else null end,
    p_terms_version, now(), 'pending'
  );

  v_loan_id := 'LN-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 10));
  insert into public.loans (
    id, client_id, principal_amount, interest_rate, interest_basis, term_months, term_code,
    payment_frequency, payment_day, purpose, status
  )
  values (
    v_loan_id, p_client_id, p_principal_amount, 0, 'total',
    p_term_months, p_term_code, p_payment_frequency, null, btrim(p_purpose), 'pending'
  );

  return p_client_id;
end;
$$;

create or replace function public.get_client_loan_status()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_email text := '';
  v_phone_digits text := '';
  v_phone text;
  v_result jsonb;
begin
  if auth.uid() is null then
    raise exception 'Sign in with your verified email address or phone number to view loan status.';
  end if;

  select
    case when email_confirmed_at is not null then lower(coalesce(email, '')) else '' end,
    case
      when phone_confirmed_at is not null
        then regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g')
      else ''
    end
  into v_email, v_phone_digits
  from auth.users
  where id = auth.uid();

  v_phone := case
    when left(v_phone_digits, 2) = '63' then '0' || substr(v_phone_digits, 3)
    else v_phone_digits
  end;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'loan_id', l.id,
        'client_name', c.full_name,
        'application_status', c.status,
        'loan_status', l.status,
        'principal_amount', l.principal_amount::text,
        'interest_rate', l.interest_rate::text,
        'interest_basis', l.interest_basis,
        'term_months', l.term_months,
        'term_code', l.term_code,
        'payment_frequency', l.payment_frequency,
        'payment_day', l.payment_day,
        'schedule_version', l.schedule_version,
        'disbursed_at', l.disbursed_at,
        'created_at', l.created_at,
        'payments', coalesce(payment_rows.records, '[]'::jsonb)
      )
      order by l.created_at desc, l.id desc
    ),
    '[]'::jsonb
  )
  into v_result
  from public.loans l
  join public.clients c on c.id = l.client_id
  left join lateral (
    select jsonb_agg(
      jsonb_build_object(
        'amount', p.amount::text,
        'payment_date', p.payment_date,
        'scheduled_due_date', p.scheduled_due_date,
        'reference', p.reference
      )
      order by p.payment_date desc, p.id desc
    ) as records
    from public.payments p
    where p.loan_id = l.id
  ) payment_rows on true
  where (
    (v_email <> '' and lower(c.email) = v_email)
    or (
      v_phone <> ''
      and regexp_replace(c.contact_number, '[^0-9]', '', 'g') = v_phone
    )
  );

  return v_result;
end;
$$;

revoke all on function public.get_client_loan_status() from public, anon;
grant execute on function public.get_client_loan_status() to authenticated;
