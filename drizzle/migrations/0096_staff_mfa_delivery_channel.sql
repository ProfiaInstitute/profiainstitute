alter table public.staff_email_mfa_challenges
  add column channel text not null default 'email'
    check (channel in ('email', 'sms'));

update public.staff_email_mfa_challenges
   set consumed_at = now(),
       code_hash = repeat('0', 64),
       sms_code_hash = repeat('0', 64)
 where consumed_at is null;

create or replace function public.create_staff_login_mfa_challenge(
  _user_id uuid,
  _session_id text,
  _channel text,
  _code_hash text,
  _sms_phone text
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
    or coalesce(_channel, '') not in ('email', 'sms')
    or coalesce(_code_hash, '') !~ '^[0-9a-f]{64}$'
    or (_channel = 'sms' and coalesce(_sms_phone, '') !~ '^254[1-9][0-9]{7,11}$')
    or (_channel = 'email' and _sms_phone is not null)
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
         code_hash = repeat('0', 64),
         sms_code_hash = repeat('0', 64)
   where user_id = _user_id
     and session_id = _session_id
     and consumed_at is null;

  insert into public.staff_email_mfa_challenges(
    user_id, session_id, channel, code_hash, sms_phone
  )
  values (_user_id, _session_id, _channel, _code_hash, _sms_phone)
  returning id into challenge_id;
  return challenge_id;
end;
$$;

revoke all on function public.create_staff_login_mfa_challenge(uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.create_staff_login_mfa_challenge(uuid, text, text, text, text)
  to service_role;

create or replace function public.verify_staff_login_mfa_code(
  _user_id uuid,
  _session_id text,
  _channel text,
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
    or coalesce(_channel, '') not in ('email', 'sms')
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
     and channel = _channel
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
           code_hash = case when attempts + 1 >= 5 then repeat('0', 64) else code_hash end,
           sms_code_hash = case when attempts + 1 >= 5 then repeat('0', 64) else sms_code_hash end
     where id = challenge.id;
    return false;
  end if;

  if challenge.channel = 'sms' then
    update public.profiles
       set sms_verified_phone = challenge.sms_phone,
           sms_phone_verified_at = now()
     where id = _user_id
       and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = challenge.sms_phone;
    if not found then
      raise exception 'The staff mobile number changed during verification.';
    end if;
  end if;

  update public.staff_email_mfa_challenges
     set consumed_at = now(),
         code_hash = repeat('0', 64),
         sms_code_hash = repeat('0', 64)
   where id = challenge.id;

  insert into public.staff_email_mfa_sessions(user_id, session_id, verified_until)
  values (_user_id, _session_id, now() + interval '30 days')
  on conflict (user_id, session_id) do update
    set verified_at = now(),
        verified_until = excluded.verified_until;
  return true;
end;
$$;

revoke all on function public.verify_staff_login_mfa_code(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.verify_staff_login_mfa_code(uuid, text, text, text)
  to service_role;
