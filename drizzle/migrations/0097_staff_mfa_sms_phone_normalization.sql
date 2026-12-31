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
  normalized_profile_phone text;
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
    select case
      when left(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 1) = '0'
        then '254' || substr(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'), 2)
      when length(regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g')) = 9
        then '254' || regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g')
      else regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g')
    end
      into normalized_profile_phone
      from public.profiles
     where id = _user_id;

    if normalized_profile_phone is null or normalized_profile_phone <> challenge.sms_phone then
      raise exception 'The staff mobile number changed during verification.';
    end if;

    update public.profiles
       set sms_verified_phone = challenge.sms_phone,
           sms_phone_verified_at = now()
     where id = _user_id;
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
