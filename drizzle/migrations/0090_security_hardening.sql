create or replace function public.check_application_status(_number text, _contact text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
begin
  select
    a.id as application_id,
    a.application_number,
    a.status,
    a.created_at,
    a.admin_message,
    a.study_mode,
    c.title as course,
    i.name as intake,
    a.first_name,
    exists (
      select 1
      from public.admission_fee_payments payment
      where payment.application_id = a.id and payment.status = 'confirmed'
    ) as admission_fee_paid,
    (
      select payment.status
      from public.admission_fee_payments payment
      where payment.application_id = a.id
      order by payment.created_at desc
      limit 1
    ) as admission_fee_status
  into r
  from public.applications a
  left join public.courses c on c.id = a.course_id
  left join public.intakes i on i.id = a.intake_id
  where upper(a.application_number) = upper(trim(_number))
    and (
      lower(a.email) = lower(trim(_contact))
      or (
        length(regexp_replace(_contact, '\D', '', 'g')) >= 9
        and regexp_replace(a.phone, '\D', '', 'g') =
          regexp_replace(_contact, '\D', '', 'g')
      )
    );
  if not found then return null; end if;
  return to_jsonb(r);
end $$;

revoke all on function public.check_application_status(text, text) from public, anon, authenticated;
grant execute on function public.check_application_status(text, text) to anon, authenticated;

create table public.admission_fee_rate_limits (
  scope text primary key,
  attempt_count integer not null default 0 check (attempt_count >= 0),
  window_started_at timestamptz not null default now(),
  blocked_until timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.admission_fee_rate_limits enable row level security;
revoke all on public.admission_fee_rate_limits from public, anon, authenticated;
grant all on public.admission_fee_rate_limits to service_role;

create or replace function public.claim_admission_payment_attempt(
  _application_id uuid,
  _phone text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  rate_scope text;
  maximum_attempts integer;
  window_duration interval;
  limit_row public.admission_fee_rate_limits%rowtype;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role access is required.';
  end if;

  for rate_scope, maximum_attempts, window_duration in
    select
      scope,
      max_attempts,
      duration
    from (
      values
        ('application:' || _application_id::text, 5, interval '15 minutes'),
        ('phone:' || md5(_phone), 5, interval '1 hour')
    ) rates(scope, max_attempts, duration)
  loop
    perform pg_advisory_xact_lock(hashtext(rate_scope));
    select * into limit_row
    from public.admission_fee_rate_limits
    where scope = rate_scope
    for update;

    if found and limit_row.blocked_until > now() then
      return false;
    end if;

    if not found
      or limit_row.window_started_at + window_duration <= now()
    then
      insert into public.admission_fee_rate_limits (
        scope,
        attempt_count,
        window_started_at,
        blocked_until,
        updated_at
      )
      values (rate_scope, 1, now(), null, now())
      on conflict (scope) do update
      set attempt_count = 1,
          window_started_at = now(),
          blocked_until = null,
          updated_at = now();
    elsif limit_row.attempt_count >= maximum_attempts then
      update public.admission_fee_rate_limits
      set blocked_until = now() + window_duration,
          updated_at = now()
      where scope = rate_scope;
      return false;
    else
      update public.admission_fee_rate_limits
      set attempt_count = attempt_count + 1,
          updated_at = now()
      where scope = rate_scope;
    end if;
  end loop;

  return true;
end $$;

revoke all on function public.claim_admission_payment_attempt(uuid, text)
  from public, anon, authenticated;
grant execute on function public.claim_admission_payment_attempt(uuid, text)
  to service_role;

drop policy if exists "media obj read" on storage.objects;

do $$
declare
  function_record record;
begin
  for function_record in
    select p.oid::regprocedure as signature
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
  loop
    execute format(
      'revoke execute on function %s from public',
      function_record.signature
    );
  end loop;

  for function_record in
    select p.oid::regprocedure as signature
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.prosecdef
      and p.prorettype = 'trigger'::regtype
  loop
    execute format(
      'revoke execute on function %s from anon, authenticated',
      function_record.signature
    );
  end loop;
end $$;
