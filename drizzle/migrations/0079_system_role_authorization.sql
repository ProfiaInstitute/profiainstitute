create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    exists (
      select 1
      from public.user_roles
      where user_id = _user_id
        and role = _role
    )
    or (
      _role = 'super_admin'
      and exists (
        select 1
        from public.user_roles
        where user_id = _user_id
          and role = 'system_owner'
      )
    );
$$;

create or replace function public.has_any_role(_user_id uuid, _roles public.app_role[])
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select
    exists (
      select 1
      from public.user_roles
      where user_id = _user_id
        and role = any(_roles)
    )
    or (
      'super_admin' = any(_roles)
      and exists (
        select 1
        from public.user_roles
        where user_id = _user_id
          and role = 'system_owner'
      )
    );
$$;

create or replace function public.claim_first_super_admin()
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then return false; end if;
  if exists (
    select 1
    from public.user_roles
    where role in ('super_admin', 'system_owner')
  ) then
    return false;
  end if;

  insert into public.user_roles(user_id, role)
  values (auth.uid(), 'super_admin');
  insert into public.audit_logs(actor_id, action, entity)
  values (auth.uid(), 'bootstrap_super_admin', 'user_roles');
  return true;
end;
$$;

create or replace function public.super_admin_exists()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.user_roles
    where role in ('super_admin', 'system_owner')
  );
$$;

create or replace function public.set_role_by_email(
  _email text,
  _role public.app_role,
  _grant boolean
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target_user_id uuid;
begin
  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Forbidden';
  end if;
  if not public.staff_email_mfa_verified() then
    raise exception 'Complete staff multi-factor verification before changing roles.';
  end if;

  if _role in ('system_owner', 'system_auditor')
    and not public.has_role(auth.uid(), 'system_owner') then
    raise exception 'Only a System Owner can manage System Owner and System Auditor roles.';
  end if;
  if _role = 'system_owner' then
    perform pg_advisory_xact_lock(hashtextextended('system-owner-role-membership', 0));
  end if;

  select id
    into target_user_id
    from auth.users
   where lower(email) = lower(trim(_email));
  if target_user_id is null then
    raise exception 'No account with that email. Ask them to create an account first.';
  end if;

  if _grant then
    insert into public.user_roles(user_id, role)
    values (target_user_id, _role)
    on conflict do nothing;
  else
    if target_user_id = auth.uid() and _role in ('super_admin', 'system_owner') then
      raise exception 'You cannot remove your own System Owner or Super Admin role.';
    end if;
    if _role = 'system_owner' and (
      select count(*) from public.user_roles where role = 'system_owner'
    ) <= 1 then
      raise exception 'At least one System Owner must remain.';
    end if;
    delete from public.user_roles
    where user_id = target_user_id
      and role = _role;
  end if;

  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (
    auth.uid(),
    case when _grant then 'grant_role' else 'revoke_role' end,
    'user_roles',
    target_user_id::text,
    jsonb_build_object('role', _role)
  );
end;
$$;

drop policy if exists "super reads audit" on public.audit_logs;
create policy "super and auditor read audit"
  on public.audit_logs
  for select
  to authenticated
  using (
    public.has_role(auth.uid(), 'super_admin')
    or public.has_role(auth.uid(), 'system_auditor')
  );

create or replace function public.list_online_users()
returns table(name text, role text, last_seen_at timestamptz)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null
    or not (
      public.has_role(auth.uid(), 'super_admin')
      or public.has_role(auth.uid(), 'system_auditor')
    ) then
    raise exception 'Only System Owners, Super Admins, and System Auditors can view online users.';
  end if;

  if not exists (
    select 1
    from public.audit_logs
    where actor_id = auth.uid()
      and action = 'online_users_viewed'
      and created_at > now() - interval '5 minutes'
  ) then
    perform public.log_action(
      'online_users_viewed',
      'user_presence',
      null,
      jsonb_build_object('viewed_at', now())
    );
  end if;

  return query
  select
    coalesce(
      nullif(btrim(profile.full_name), ''),
      nullif(btrim(concat_ws(' ', student.first_name, student.middle_name, student.last_name)), ''),
      'User'
    ) as name,
    roles.role_names as role,
    presence.last_seen_at
  from public.user_presence presence
  left join public.profiles profile on profile.id = presence.user_id
  left join public.students student on student.user_id = presence.user_id
  join lateral (
    select string_agg(
      case user_role.role
        when 'super_admin' then 'Super Admin'
        when 'system_owner' then 'System Owner'
        when 'system_auditor' then 'System Auditor'
        when 'admissions_admin' then 'Admissions Admin'
        when 'academic_admin' then 'Academic Admin'
        when 'content_admin' then 'Content Admin'
        when 'facilitator' then 'Facilitator'
        when 'student' then 'Student'
      end,
      ', ' order by user_role.role::text
    ) as role_names
    from public.user_roles user_role
    where user_role.user_id = presence.user_id
  ) roles on roles.role_names is not null
  where presence.last_seen_at > now() - interval '75 seconds'
  order by presence.last_seen_at desc;
end;
$$;

revoke all on function public.list_online_users() from public, anon, authenticated;
grant execute on function public.list_online_users() to authenticated;

create or replace function public.get_system_health_report()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  report jsonb;
begin
  if auth.uid() is null
    or not (
      public.has_role(auth.uid(), 'super_admin')
      or public.has_role(auth.uid(), 'system_auditor')
    ) then
    raise exception 'System Owner or System Auditor access is required.';
  end if;

  select jsonb_build_object(
    'generated_at', now(),
    'database_size_bytes', pg_database_size(current_database()),
    'public_table_count', (
      select count(*)
      from pg_class relation
      join pg_namespace namespace on namespace.oid = relation.relnamespace
      where namespace.nspname = 'public'
        and relation.relkind in ('r', 'p')
    ),
    'auth_user_count', (select count(*) from auth.users),
    'active_student_count', (
      select count(*) from public.students where status = 'active'
    ),
    'application_count', (select count(*) from public.applications),
    'open_cat_count', (
      select count(*)
      from public.cat_assessments
      where opens_at <= now() and closes_at > now()
    ),
    'online_user_count', (
      select count(*)
      from public.user_presence
      where last_seen_at > now() - interval '75 seconds'
    ),
    'audit_event_count_24h', (
      select count(*)
      from public.audit_logs
      where created_at > now() - interval '24 hours'
    )
  )
  into report;

  perform public.log_action(
    'system_health_report_viewed',
    'system_health',
    null,
    jsonb_build_object('generated_at', report->'generated_at')
  );

  return report;
end;
$$;

revoke all on function public.get_system_health_report() from public, anon, authenticated;
grant execute on function public.get_system_health_report() to authenticated;

create or replace function public.get_system_audit_log(_limit integer default 200)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  entries jsonb;
begin
  if auth.uid() is null
    or not (
      public.has_role(auth.uid(), 'super_admin')
      or public.has_role(auth.uid(), 'system_auditor')
    ) then
    raise exception 'System Owner or System Auditor access is required.';
  end if;
  if _limit is null or _limit not between 1 and 500 then
    raise exception 'Audit log limit must be between 1 and 500.';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', recent.id,
      'actor_id', recent.actor_id,
      'actor_name', coalesce(nullif(btrim(profile.full_name), ''), 'Unknown actor'),
      'action', recent.action,
      'entity', recent.entity,
      'details', recent.details,
      'created_at', recent.created_at
    ) order by recent.created_at desc
  ), '[]'::jsonb)
    into entries
    from (
      select id, actor_id, action, entity, details, created_at
      from public.audit_logs
      order by created_at desc
      limit _limit
    ) recent
    left join public.profiles profile on profile.id = recent.actor_id;

  if not exists (
    select 1
    from public.audit_logs
    where actor_id = auth.uid()
      and action = 'audit_log_viewed'
      and created_at > now() - interval '5 minutes'
  ) then
    perform public.log_action(
      'audit_log_viewed',
      'audit_logs',
      null,
      jsonb_build_object('limit', _limit, 'viewed_at', now())
    );
  end if;

  return entries;
end;
$$;

revoke all on function public.get_system_audit_log(integer) from public, anon, authenticated;
grant execute on function public.get_system_audit_log(integer) to authenticated;

create or replace function public.record_masked_user_directory_export(
  _reason text,
  _row_count integer
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  reason_text text := nullif(btrim(_reason), '');
begin
  if auth.uid() is null or not public.has_role(auth.uid(), 'system_owner') then
    raise exception 'Only a System Owner can export the user directory.';
  end if;
  if not public.staff_email_mfa_verified() then
    raise exception 'Complete staff multi-factor verification before exporting records.';
  end if;
  if reason_text is null or length(reason_text) not between 8 and 500 then
    raise exception 'Provide an export reason of 8 to 500 characters.';
  end if;
  if _row_count is null or _row_count not between 0 and 10000 then
    raise exception 'The user directory export row count is invalid.';
  end if;

  perform public.log_action(
    'masked_user_directory_exported',
    'system_users',
    null,
    jsonb_build_object(
      'reason', reason_text,
      'row_count', _row_count,
      'pii_masked', true,
      'exported_at', now()
    )
  );
end;
$$;

revoke all on function public.record_masked_user_directory_export(text, integer)
  from public, anon, authenticated;
grant execute on function public.record_masked_user_directory_export(text, integer)
  to authenticated;

create or replace function public.record_system_report_export(_reason text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  reason_text text := nullif(btrim(_reason), '');
begin
  if auth.uid() is null or not public.has_role(auth.uid(), 'system_owner') then
    raise exception 'Only a System Owner can export system reports.';
  end if;
  if not public.staff_email_mfa_verified() then
    raise exception 'Complete staff multi-factor verification before exporting reports.';
  end if;
  if reason_text is null or length(reason_text) not between 8 and 500 then
    raise exception 'Provide an export reason of 8 to 500 characters.';
  end if;

  perform public.log_action(
    'system_report_exported',
    'system_health',
    null,
    jsonb_build_object('reason', reason_text, 'pii_masked', true, 'exported_at', now())
  );
end;
$$;

revoke all on function public.record_system_report_export(text)
  from public, anon, authenticated;
grant execute on function public.record_system_report_export(text)
  to authenticated;
