create table public.support_access_sessions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  target_user_id uuid not null references auth.users(id) on delete cascade,
  reason text not null check (length(btrim(reason)) between 8 and 500),
  status text not null default 'pending'
    check (status in ('pending', 'active', 'declined', 'ended')),
  requested_at timestamptz not null default now(),
  request_expires_at timestamptz not null default now() + interval '30 minutes',
  responded_at timestamptz,
  session_expires_at timestamptz,
  ended_at timestamptz,
  check (owner_id <> target_user_id)
);

create index support_access_sessions_owner_status_idx
  on public.support_access_sessions(owner_id, status, requested_at desc);
create index support_access_sessions_target_status_idx
  on public.support_access_sessions(target_user_id, status, requested_at desc);

alter table public.support_access_sessions enable row level security;
revoke all on public.support_access_sessions from public, anon, authenticated;
grant all on public.support_access_sessions to service_role;

create or replace function public.request_user_support_access(
  _target_user_id uuid,
  _reason text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  reason_text text := nullif(btrim(_reason), '');
  session_id uuid;
begin
  if auth.uid() is null or not public.has_role(auth.uid(), 'system_owner') then
    raise exception 'Only a System Owner can request support access.';
  end if;
  if not public.staff_email_mfa_verified() then
    raise exception 'Complete staff multi-factor verification before requesting access.';
  end if;
  if _target_user_id is null or _target_user_id = auth.uid()
    or not exists (select 1 from auth.users where id = _target_user_id) then
    raise exception 'Select a valid account other than your own.';
  end if;
  if reason_text is null or length(reason_text) not between 8 and 500 then
    raise exception 'Provide a support reason of 8 to 500 characters.';
  end if;

  insert into public.support_access_sessions(owner_id, target_user_id, reason)
  values (auth.uid(), _target_user_id, reason_text)
  returning id into session_id;

  perform public.log_action(
    'support_access_requested',
    'support_access_sessions',
    session_id::text,
    jsonb_build_object('target_user_id', _target_user_id, 'reason', reason_text)
  );
  return session_id;
end;
$$;

create or replace function public.get_my_support_access_requests()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  requests jsonb;
begin
  if auth.uid() is null then raise exception 'Sign in to view support-access requests.'; end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', session.id,
    'owner_name', coalesce(nullif(btrim(owner_profile.full_name), ''), 'System Owner'),
    'reason', session.reason,
    'status', session.status,
    'requested_at', session.requested_at,
    'request_expires_at', session.request_expires_at,
    'session_expires_at', session.session_expires_at
  ) order by session.requested_at desc), '[]'::jsonb)
    into requests
    from public.support_access_sessions session
    left join public.profiles owner_profile on owner_profile.id = session.owner_id
   where session.target_user_id = auth.uid()
     and (
       (session.status = 'pending' and session.request_expires_at > now())
       or (session.status = 'active' and session.session_expires_at > now())
     );

  return requests;
end;
$$;

create or replace function public.respond_to_support_access(
  _session_id uuid,
  _accept boolean
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  session_record public.support_access_sessions%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in to respond to this request.'; end if;
  if exists (
    select 1
    from public.user_roles
    where user_id = auth.uid()
      and role <> 'student'
  ) and not public.staff_email_mfa_verified() then
    raise exception 'Complete staff multi-factor verification before responding.';
  end if;

  select * into session_record
  from public.support_access_sessions
  where id = _session_id
    and target_user_id = auth.uid()
    and status = 'pending'
    and request_expires_at > now()
  for update;
  if not found then raise exception 'This support-access request is no longer available.'; end if;

  update public.support_access_sessions
     set status = case when _accept then 'active' else 'declined' end,
         responded_at = now(),
         session_expires_at = case when _accept then now() + interval '15 minutes' else null end
   where id = session_record.id;

  perform public.log_action(
    case when _accept then 'support_access_approved' else 'support_access_declined' end,
    'support_access_sessions',
    session_record.id::text,
    jsonb_build_object('owner_id', session_record.owner_id, 'reason', session_record.reason)
  );
end;
$$;

create or replace function public.end_support_access(_session_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  session_record public.support_access_sessions%rowtype;
begin
  if auth.uid() is null then raise exception 'Sign in to end this support session.'; end if;
  if exists (
    select 1
    from public.user_roles
    where user_id = auth.uid()
      and role <> 'student'
  ) and not public.staff_email_mfa_verified() then
    raise exception 'Complete staff multi-factor verification before ending a session.';
  end if;

  select * into session_record
  from public.support_access_sessions
  where id = _session_id
    and (owner_id = auth.uid() or target_user_id = auth.uid())
    and status in ('pending', 'active')
  for update;
  if not found then raise exception 'This support session is no longer active.'; end if;

  update public.support_access_sessions
     set status = 'ended',
         ended_at = now()
   where id = session_record.id;

  perform public.log_action(
    'support_access_ended',
    'support_access_sessions',
    session_record.id::text,
    jsonb_build_object(
      'owner_id', session_record.owner_id,
      'target_user_id', session_record.target_user_id,
      'ended_by', auth.uid()
    )
  );
end;
$$;

create or replace function public.list_my_support_access_sessions()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  sessions jsonb;
begin
  if auth.uid() is null or not public.has_role(auth.uid(), 'system_owner') then
    raise exception 'Only a System Owner can view support sessions.';
  end if;
  if not public.staff_email_mfa_verified() then
    raise exception 'Complete staff multi-factor verification before viewing support sessions.';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', session.id,
    'target_user_id', session.target_user_id,
    'target_name', coalesce(nullif(btrim(target_profile.full_name), ''), 'Unnamed account'),
    'target_email', target_profile.email,
    'reason', session.reason,
    'status', session.status,
    'requested_at', session.requested_at,
    'request_expires_at', session.request_expires_at,
    'session_expires_at', session.session_expires_at
  ) order by session.requested_at desc), '[]'::jsonb)
    into sessions
    from (
      select *
      from public.support_access_sessions
      where owner_id = auth.uid()
        and (
          (status = 'pending' and request_expires_at > now())
          or (status = 'active' and session_expires_at > now())
        )
      order by requested_at desc
      limit 50
    ) session
    left join public.profiles target_profile on target_profile.id = session.target_user_id;

  if not exists (
    select 1
    from public.audit_logs
    where actor_id = auth.uid()
      and action = 'support_sessions_viewed'
      and created_at > now() - interval '5 minutes'
  ) then
    perform public.log_action(
      'support_sessions_viewed',
      'support_access_sessions',
      null,
      jsonb_build_object('session_count', jsonb_array_length(sessions))
    );
  end if;
  return sessions;
end;
$$;

create or replace function public.get_support_access_snapshot(_session_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  target_user_id uuid;
  snapshot jsonb;
begin
  if auth.uid() is null or not public.has_role(auth.uid(), 'system_owner') then
    raise exception 'Only a System Owner can view a support snapshot.';
  end if;
  if not public.staff_email_mfa_verified() then
    raise exception 'Complete staff multi-factor verification before viewing account data.';
  end if;

  select session.target_user_id
    into target_user_id
    from public.support_access_sessions session
   where session.id = _session_id
     and session.owner_id = auth.uid()
     and session.status = 'active'
     and session.session_expires_at > now()
   for update;
  if target_user_id is null then
    raise exception 'An active, user-approved support session is required.';
  end if;

  select jsonb_build_object(
    'user_id', profile.id,
    'full_name', profile.full_name,
    'email', profile.email,
    'created_at', auth_user.created_at,
    'student', case when student.id is null then null else jsonb_build_object(
      'student_number', student.student_number,
      'first_name', student.first_name,
      'middle_name', student.middle_name,
      'last_name', student.last_name,
      'status', student.status,
      'course', course.title
    ) end
  )
    into snapshot
    from public.profiles profile
    join auth.users auth_user on auth_user.id = profile.id
    left join public.students student on student.user_id = profile.id
    left join public.courses course on course.id = student.course_id
   where profile.id = target_user_id;

  if snapshot is null then raise exception 'The approved account snapshot is unavailable.'; end if;

  perform public.log_action(
    'support_access_record_viewed',
    'support_access_sessions',
    _session_id::text,
    jsonb_build_object('target_user_id', target_user_id, 'accessed_at', now())
  );
  return snapshot;
end;
$$;

revoke all on function public.request_user_support_access(uuid, text)
  from public, anon, authenticated;
revoke all on function public.get_my_support_access_requests()
  from public, anon, authenticated;
revoke all on function public.respond_to_support_access(uuid, boolean)
  from public, anon, authenticated;
revoke all on function public.end_support_access(uuid)
  from public, anon, authenticated;
revoke all on function public.list_my_support_access_sessions()
  from public, anon, authenticated;
revoke all on function public.get_support_access_snapshot(uuid)
  from public, anon, authenticated;

grant execute on function public.request_user_support_access(uuid, text) to authenticated;
grant execute on function public.get_my_support_access_requests() to authenticated;
grant execute on function public.respond_to_support_access(uuid, boolean) to authenticated;
grant execute on function public.end_support_access(uuid) to authenticated;
grant execute on function public.list_my_support_access_sessions() to authenticated;
grant execute on function public.get_support_access_snapshot(uuid) to authenticated;
