create table public.active_student_device_sessions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  session_id uuid not null,
  session_created_at timestamptz not null,
  last_seen_at timestamptz not null default now()
);

alter table public.active_student_device_sessions enable row level security;
revoke all on public.active_student_device_sessions from public, anon, authenticated;

create or replace function public.register_student_device_session()
returns boolean
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  current_user_id uuid := auth.uid();
  current_session_text text := auth.jwt() ->> 'session_id';
  current_session_id uuid;
  current_session_created_at timestamptz;
begin
  if current_user_id is null then
    raise exception 'Sign in is required to register this student session.';
  end if;

  if not exists (
    select 1
    from public.user_roles
    where user_id = current_user_id
      and role = 'student'
  ) then
    return true;
  end if;

  if coalesce(current_session_text, '') !~
    '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
  then
    return false;
  end if;
  current_session_id := current_session_text::uuid;

  select auth_session.created_at
    into current_session_created_at
    from auth.sessions auth_session
   where auth_session.id = current_session_id
     and auth_session.user_id = current_user_id;
  if not found then
    return false;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(current_user_id::text, 0));

  insert into public.active_student_device_sessions(
    user_id,
    session_id,
    session_created_at
  )
  values (
    current_user_id,
    current_session_id,
    current_session_created_at
  )
  on conflict (user_id) do update
    set session_id = excluded.session_id,
        session_created_at = excluded.session_created_at,
        last_seen_at = now()
    where public.active_student_device_sessions.session_id = excluded.session_id
       or excluded.session_created_at > public.active_student_device_sessions.session_created_at;

  return exists (
    select 1
    from public.active_student_device_sessions
    where user_id = current_user_id
      and session_id = current_session_id
  );
end;
$$;

revoke all on function public.register_student_device_session() from public, anon;
grant execute on function public.register_student_device_session()
  to authenticated, service_role;

create or replace function public.student_device_session_is_current()
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $$
  select auth.uid() is not null
    and (
      not exists (
        select 1
        from public.user_roles
        where user_id = auth.uid()
          and role = 'student'
      )
      or exists (
        select 1
        from public.active_student_device_sessions active_session
        where active_session.user_id = auth.uid()
          and active_session.session_id::text = auth.jwt() ->> 'session_id'
      )
    );
$$;

revoke all on function public.student_device_session_is_current() from public, anon;
grant execute on function public.student_device_session_is_current()
  to authenticated, service_role;

create or replace function public.enforce_student_device_session()
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  request_path text := trim(
    both '/' from coalesce(current_setting('request.path', true), '')
  );
  request_claims jsonb := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
begin
  if request_path ~ '(^|/)rpc/register_student_device_session/?$'
     or request_claims ->> 'role' is distinct from 'authenticated'
  then
    return;
  end if;

  if not public.student_device_session_is_current() then
    raise exception using
      errcode = '28000',
      message = 'This student account is active on another device.';
  end if;
end;
$$;

revoke all on function public.enforce_student_device_session() from public, anon;
grant execute on function public.enforce_student_device_session()
  to authenticator, authenticated, service_role;

do $$
declare
  existing_hook text;
begin
  select split_part(setting, '=', 2)
    into existing_hook
    from pg_db_role_setting role_setting
    cross join lateral unnest(role_setting.setconfig) as config(setting)
   where role_setting.setrole = (
     select oid from pg_roles where rolname = 'authenticator'
   )
     and setting like 'pgrst.db_pre_request=%'
   limit 1;

  if existing_hook is not null
     and replace(existing_hook, '()', '') <> 'public.enforce_student_device_session'
  then
    raise exception
      'An existing PostgREST pre-request hook is configured. Chain the student session check with it before applying this migration.';
  end if;

  execute
    'alter role authenticator set pgrst.db_pre_request = ''public.enforce_student_device_session''';
end;
$$;

do $$
declare
  table_record record;
begin
  for table_record in
    select namespace.nspname as schema_name, relation.relname as table_name
    from pg_class relation
    join pg_namespace namespace on namespace.oid = relation.relnamespace
    where namespace.nspname = 'public'
      and relation.relkind in ('r', 'p')
      and relation.relrowsecurity
      and relation.relname <> 'active_student_device_sessions'
  loop
    execute format(
      'drop policy if exists student_device_session_guard on %I.%I',
      table_record.schema_name,
      table_record.table_name
    );
    execute format(
      'create policy student_device_session_guard on %I.%I as restrictive for all to authenticated using (public.student_device_session_is_current()) with check (public.student_device_session_is_current())',
      table_record.schema_name,
      table_record.table_name
    );
  end loop;
end
$$;

drop policy if exists student_device_session_guard on storage.objects;
create policy student_device_session_guard on storage.objects
  as restrictive
  for all to authenticated
  using (public.student_device_session_is_current())
  with check (public.student_device_session_is_current());

notify pgrst, 'reload config';
