create table public.staff_email_mfa_challenges (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id text not null,
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  attempts smallint not null default 0 check (attempts between 0 and 5),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '10 minutes',
  consumed_at timestamptz
);

create index staff_email_mfa_challenges_rate_limit_idx
  on public.staff_email_mfa_challenges(user_id, created_at desc);

create table public.staff_email_mfa_sessions (
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id text not null,
  verified_at timestamptz not null default now(),
  verified_until timestamptz not null,
  primary key (user_id, session_id)
);

create index staff_email_mfa_sessions_expiry_idx
  on public.staff_email_mfa_sessions(verified_until);

alter table public.staff_email_mfa_challenges enable row level security;
alter table public.staff_email_mfa_sessions enable row level security;
revoke all on public.staff_email_mfa_challenges, public.staff_email_mfa_sessions
  from public, anon, authenticated;
grant all on public.staff_email_mfa_challenges, public.staff_email_mfa_sessions
  to service_role;

create or replace function public.create_staff_email_mfa_challenge(
  _user_id uuid,
  _session_id text,
  _code_hash text
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  challenge_id uuid;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Forbidden';
  end if;
  if _user_id is null
    or coalesce(_session_id, '') = ''
    or coalesce(_code_hash, '') !~ '^[0-9a-f]{64}$'
  then
    raise exception 'Invalid verification request.';
  end if;
  if not exists (
    select 1
    from public.user_roles
    where user_id = _user_id
      and role <> 'student'
  ) then
    raise exception 'Staff role required.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(_user_id::text, 0));
  delete from public.staff_email_mfa_challenges
   where user_id = _user_id
     and created_at < now() - interval '1 day';
  delete from public.staff_email_mfa_sessions
   where user_id = _user_id
     and verified_until < now() - interval '1 day';

  if (
    select count(*)
    from public.staff_email_mfa_challenges
    where user_id = _user_id
      and created_at > now() - interval '15 minutes'
  ) >= 3 then
    raise exception 'Verification code request rate limit reached. Try again later.';
  end if;
  update public.staff_email_mfa_challenges
     set consumed_at = now(),
         code_hash = repeat('0', 64)
   where user_id = _user_id
     and session_id = _session_id
     and consumed_at is null;

  insert into public.staff_email_mfa_challenges(user_id, session_id, code_hash)
  values (_user_id, _session_id, _code_hash)
  returning id into challenge_id;
  return challenge_id;
end;
$$;

revoke all on function public.create_staff_email_mfa_challenge(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.create_staff_email_mfa_challenge(uuid, text, text)
  to service_role;

create or replace function public.cancel_staff_email_mfa_challenge(_challenge_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Forbidden';
  end if;
  update public.staff_email_mfa_challenges
     set consumed_at = now(),
         code_hash = repeat('0', 64)
   where id = _challenge_id
     and consumed_at is null;
end;
$$;

revoke all on function public.cancel_staff_email_mfa_challenge(uuid)
  from public, anon, authenticated;
grant execute on function public.cancel_staff_email_mfa_challenge(uuid)
  to service_role;

create or replace function public.verify_staff_email_mfa_code(
  _user_id uuid,
  _session_id text,
  _code_hash text
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  challenge public.staff_email_mfa_challenges;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Forbidden';
  end if;
  if _user_id is null
    or coalesce(_session_id, '') = ''
    or coalesce(_code_hash, '') !~ '^[0-9a-f]{64}$'
  then
    raise exception 'Invalid verification request.';
  end if;
  if not exists (
    select 1
    from public.user_roles
    where user_id = _user_id
      and role <> 'student'
  ) then
    raise exception 'Staff role required.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(_user_id::text, 0));

  select *
    into challenge
    from public.staff_email_mfa_challenges
   where user_id = _user_id
     and session_id = _session_id
     and consumed_at is null
     and expires_at > now()
     and attempts < 5
   order by created_at desc
   limit 1
   for update;

  if not found then
    return false;
  end if;
  if challenge.code_hash <> _code_hash then
    update public.staff_email_mfa_challenges
       set attempts = attempts + 1,
           consumed_at = case when attempts + 1 >= 5 then now() else null end,
           code_hash = case when attempts + 1 >= 5 then repeat('0', 64) else code_hash end
     where id = challenge.id;
    return false;
  end if;

  update public.staff_email_mfa_challenges
     set consumed_at = now(),
         code_hash = repeat('0', 64)
   where id = challenge.id;

  insert into public.staff_email_mfa_sessions(user_id, session_id, verified_until)
  values (_user_id, _session_id, now() + interval '30 days')
  on conflict (user_id, session_id) do update
    set verified_at = now(),
        verified_until = excluded.verified_until;
  return true;
end;
$$;

revoke all on function public.verify_staff_email_mfa_code(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.verify_staff_email_mfa_code(uuid, text, text)
  to service_role;

create or replace function public.staff_email_mfa_verified()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.staff_mfa_satisfied();
$$;

revoke all on function public.staff_email_mfa_verified() from public;
grant execute on function public.staff_email_mfa_verified() to authenticated, service_role;

create or replace function public.staff_mfa_satisfied()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select auth.uid() is not null
    and (
      not exists (
        select 1
        from public.user_roles
        where user_id = auth.uid()
          and role <> 'student'
      )
      or exists (
        select 1
        from public.staff_email_mfa_sessions
        where user_id = auth.uid()
          and session_id = (auth.jwt() ->> 'session_id')
          and verified_until > now()
      )
    );
$$;

create or replace function public.is_staff(_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(_user_id = auth.uid(), false)
    and public.staff_mfa_satisfied()
    and exists (
      select 1
      from public.user_roles
      where user_id = auth.uid()
        and role <> 'student'
    );
$$;
