alter table public.students
  add column sms_learning_opt_in boolean not null default false,
  add column sms_learning_opt_in_at timestamptz,
  add column sms_learning_opt_out_at timestamptz,
  add column sms_notifications_opt_in boolean not null default false,
  add column sms_notifications_opt_in_at timestamptz,
  add column sms_notifications_opt_out_at timestamptz;

alter table public.profiles
  add column sms_notifications_opt_in boolean not null default false,
  add column sms_notifications_opt_in_at timestamptz,
  add column sms_notifications_opt_out_at timestamptz,
  add column sms_verified_phone text,
  add column sms_phone_verified_at timestamptz;

alter table public.applications
  add column sms_status_opt_in boolean not null default false,
  add column sms_status_opt_in_at timestamptz,
  add column sms_status_opt_out_at timestamptz;

alter table public.staff_email_mfa_challenges
  add column sms_code_hash text not null default repeat('0', 64)
    check (sms_code_hash ~ '^[0-9a-f]{64}$'),
  add column sms_phone text;

delete from public.staff_email_mfa_challenges;
delete from public.staff_email_mfa_sessions;

create or replace function public.invalidate_staff_mfa_on_phone_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.phone is distinct from old.phone then
    new.sms_verified_phone := null;
    new.sms_phone_verified_at := null;
    if old.sms_notifications_opt_in then
      new.sms_notifications_opt_in := false;
      new.sms_notifications_opt_out_at := now();
    end if;
    update public.staff_email_mfa_challenges
       set consumed_at = now(),
           code_hash = repeat('0', 64),
           sms_code_hash = repeat('0', 64)
     where user_id = old.id
       and consumed_at is null;
    delete from public.staff_email_mfa_sessions
     where user_id = old.id;
    update public.regulatory_deadline_reminders
       set status = 'cancelled',
           last_error = 'Staff mobile number changed; SMS delivery suppressed.'
     where recipient_user_id = old.id
       and channel = 'sms'
       and status in ('pending', 'failed');
  end if;
  return new;
end;
$$;

create trigger profiles_invalidate_staff_mfa_on_phone_change
  before update of phone on public.profiles
  for each row execute function public.invalidate_staff_mfa_on_phone_change();

drop function public.create_staff_email_mfa_challenge(uuid, text, text);
create function public.create_staff_email_mfa_challenge(
  _user_id uuid,
  _session_id text,
  _email_code_hash text,
  _sms_code_hash text,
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
    or coalesce(_email_code_hash, '') !~ '^[0-9a-f]{64}$'
    or coalesce(_sms_code_hash, '') !~ '^[0-9a-f]{64}$'
    or coalesce(_sms_phone, '') !~ '^254[1-9][0-9]{7,11}$'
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
    user_id, session_id, code_hash, sms_code_hash, sms_phone
  )
  values (_user_id, _session_id, _email_code_hash, _sms_code_hash, _sms_phone)
  returning id into challenge_id;
  return challenge_id;
end;
$$;

revoke all on function public.create_staff_email_mfa_challenge(uuid, text, text, text, text)
  from public, anon, authenticated;
grant execute on function public.create_staff_email_mfa_challenge(uuid, text, text, text, text)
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
         code_hash = repeat('0', 64),
         sms_code_hash = repeat('0', 64)
   where id = _challenge_id
     and consumed_at is null;
end;
$$;

revoke all on function public.cancel_staff_email_mfa_challenge(uuid)
  from public, anon, authenticated;
grant execute on function public.cancel_staff_email_mfa_challenge(uuid) to service_role;

drop function public.verify_staff_email_mfa_code(uuid, text, text);
create function public.verify_staff_email_mfa_code(
  _user_id uuid,
  _session_id text,
  _email_code_hash text,
  _sms_code_hash text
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
    or coalesce(_email_code_hash, '') !~ '^[0-9a-f]{64}$'
    or coalesce(_sms_code_hash, '') !~ '^[0-9a-f]{64}$'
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
  if challenge.code_hash <> _email_code_hash
    or challenge.sms_code_hash <> _sms_code_hash
  then
    update public.staff_email_mfa_challenges
       set attempts = attempts + 1,
           consumed_at = case when attempts + 1 >= 5 then now() else null end,
           code_hash = case when attempts + 1 >= 5 then repeat('0', 64) else code_hash end,
           sms_code_hash = case when attempts + 1 >= 5 then repeat('0', 64) else sms_code_hash end
     where id = challenge.id;
    return false;
  end if;

  update public.staff_email_mfa_challenges
     set consumed_at = now(),
         code_hash = repeat('0', 64),
         sms_code_hash = repeat('0', 64)
   where id = challenge.id;

  update public.profiles
     set sms_verified_phone = challenge.sms_phone,
         sms_phone_verified_at = now()
   where id = _user_id
     and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = challenge.sms_phone;
  if not found then
    raise exception 'The staff mobile number changed during verification.';
  end if;

  insert into public.staff_email_mfa_sessions(user_id, session_id, verified_until)
  values (_user_id, _session_id, now() + interval '30 days')
  on conflict (user_id, session_id) do update
    set verified_at = now(),
        verified_until = excluded.verified_until;
  return true;
end;
$$;

revoke all on function public.verify_staff_email_mfa_code(uuid, text, text, text)
  from public, anon, authenticated;
grant execute on function public.verify_staff_email_mfa_code(uuid, text, text, text)
  to service_role;

create table public.sms_delivery_logs (
  id uuid primary key default gen_random_uuid(),
  tracking_id text not null unique,
  provider_reference text,
  recipient_hash text not null check (recipient_hash ~ '^[0-9a-f]{64}$'),
  category text not null,
  status text not null default 'queued'
    check (status in ('queued', 'sent', 'delivered', 'failed', 'rejected', 'expired', 'unreachable', 'uncertain')),
  sms_parts integer check (sms_parts is null or sms_parts >= 0),
  delivery_status text,
  created_at timestamptz not null default now(),
  delivered_at timestamptz,
  updated_at timestamptz not null default now()
);

create index sms_delivery_logs_provider_reference_idx
  on public.sms_delivery_logs(provider_reference)
  where provider_reference is not null;
create index sms_delivery_logs_created_at_idx on public.sms_delivery_logs(created_at desc);
create trigger sms_delivery_logs_updated_at
  before update on public.sms_delivery_logs
  for each row execute function public.touch_updated_at();

alter table public.sms_delivery_logs enable row level security;
revoke all on public.sms_delivery_logs from public, anon, authenticated;
grant all on public.sms_delivery_logs to service_role;

create table public.sms_delivery_report_events (
  id uuid primary key default gen_random_uuid(),
  provider_reference text not null,
  status text not null,
  recipient_hash text not null check (recipient_hash ~ '^[0-9a-f]{64}$'),
  received_at timestamptz not null default now(),
  unique (provider_reference, status, recipient_hash)
);

alter table public.sms_delivery_report_events enable row level security;
revoke all on public.sms_delivery_report_events from public, anon, authenticated;
grant all on public.sms_delivery_report_events to service_role;

create or replace function public.update_my_sms_notifications_consent(
  _category text,
  _enabled boolean,
  _phone text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  student_record public.students%rowtype;
  profile_record public.profiles%rowtype;
  normalized_phone text;
begin
  if auth.uid() is null or _enabled is null or coalesce(_category, '') not in ('system', 'learning') then
    raise exception 'A signed-in user, consent choice, and valid category are required.';
  end if;

  if _phone is not null then
    normalized_phone := regexp_replace(trim(_phone), '[^0-9]', '', 'g');
    if normalized_phone !~ '^(0[1-9][0-9]{8}|254[1-9][0-9]{8}|[1-9][0-9]{8})$' then
      if _enabled then
        raise exception 'Enter a valid Kenyan mobile number before enabling SMS notifications.';
      end if;
      normalized_phone := null;
    end if;
    if normalized_phone is not null then
      update public.students
         set phone = trim(_phone)
       where user_id = auth.uid()
         and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') <> normalized_phone;
      update public.profiles
         set phone = trim(_phone),
             sms_verified_phone = null,
             sms_phone_verified_at = null
       where id = auth.uid()
         and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') <> normalized_phone;
    end if;
  end if;

  select * into student_record from public.students where user_id = auth.uid();
  select * into profile_record from public.profiles where id = auth.uid();

  if student_record.id is null and profile_record.id is null then
    raise exception 'Your user profile could not be found.';
  end if;
  if _enabled and not (
    coalesce(regexp_replace(student_record.phone, '[^0-9]', '', 'g'), '')
      ~ '^(0[1-9][0-9]{8}|254[1-9][0-9]{8}|[1-9][0-9]{8})$'
    or coalesce(regexp_replace(profile_record.phone, '[^0-9]', '', 'g'), '')
      ~ '^(0[1-9][0-9]{8}|254[1-9][0-9]{8}|[1-9][0-9]{8})$'
  ) then
    raise exception 'Add a valid mobile number to your profile before enabling SMS notifications.';
  end if;

  if _category = 'system' then
    update public.students
       set sms_notifications_opt_in = _enabled,
           sms_notifications_opt_in_at = case when _enabled then now() else sms_notifications_opt_in_at end,
           sms_notifications_opt_out_at = case when _enabled then sms_notifications_opt_out_at else now() end
     where user_id = auth.uid();
    update public.profiles
       set sms_notifications_opt_in = _enabled,
           sms_notifications_opt_in_at = case when _enabled then now() else sms_notifications_opt_in_at end,
           sms_notifications_opt_out_at = case when _enabled then sms_notifications_opt_out_at else now() end
     where id = auth.uid();
  else
    if student_record.id is null then
      raise exception 'Student record was not found.';
    end if;
    update public.students
       set sms_learning_opt_in = _enabled,
           sms_learning_opt_in_at = case when _enabled then now() else sms_learning_opt_in_at end,
           sms_learning_opt_out_at = case when _enabled then sms_learning_opt_out_at else now() end
     where user_id = auth.uid();
    if not _enabled then
      update public.student_learning_notifications notification
         set status = 'failed',
             attempts = greatest(attempts, 5),
             last_error = 'Recipient withdrew SMS consent; message suppressed.'
        from public.students student
       where notification.student_id = student.id
         and student.user_id = auth.uid()
         and notification.channel = 'sms'
         and notification.status in ('pending', 'sending', 'failed');
    end if;
  end if;
end;
$$;

revoke all on function public.update_my_sms_notifications_consent(text, boolean, text)
  from public, anon;
grant execute on function public.update_my_sms_notifications_consent(text, boolean, text)
  to authenticated;

alter table public.application_notifications
  drop constraint application_notifications_channel_check,
  add constraint application_notifications_channel_check
    check (channel in ('email', 'whatsapp', 'sms'));

alter table public.student_learning_notifications
  drop constraint student_learning_notifications_channel_check,
  add constraint student_learning_notifications_channel_check
    check (channel in ('email', 'whatsapp', 'sms'));

create or replace function public.suppress_unconsented_application_sms()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.channel = 'sms' and not exists (
    select 1
    from public.applications application
    where application.id = new.application_id
      and application.sms_status_opt_in
  ) then
    return null;
  end if;
  return new;
end;
$$;

create trigger application_sms_consent_required
  before insert on public.application_notifications
  for each row execute function public.suppress_unconsented_application_sms();

create or replace function public.reset_application_sms_consent_on_phone_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.phone is distinct from old.phone and old.sms_status_opt_in then
    new.sms_status_opt_in := false;
    new.sms_status_opt_out_at := now();
    update public.application_notifications
       set status = 'failed',
           attempts = greatest(attempts, 5),
           last_error = 'Applicant mobile number changed; SMS delivery suppressed.'
     where application_id = old.id
       and channel = 'sms'
       and status in ('pending', 'sending', 'failed');
  end if;
  return new;
end;
$$;

create trigger applications_reset_sms_consent_on_phone_change
  before update of phone on public.applications
  for each row execute function public.reset_application_sms_consent_on_phone_change();

create or replace function public.enqueue_application_sms_status()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  notification_payload jsonb;
  status_subject text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;
  if new.status not in ('submitted', 'accepted', 'enrolled', 'more_info_required') then
    return new;
  end if;
  if not new.sms_status_opt_in or coalesce(trim(new.phone), '') = '' then
    return new;
  end if;

  status_subject := case new.status
    when 'submitted' then 'Application received'
    when 'accepted' then 'Application accepted'
    when 'enrolled' then 'Admission confirmed'
    else 'Application update'
  end;
  notification_payload := jsonb_build_object(
    'student_name', concat_ws(' ', new.first_name, new.middle_name, new.last_name),
    'application_number', new.application_number,
    'application_status', new.status::text
  );
  insert into public.application_notifications(
    application_id, application_status, channel, recipient, subject, payload
  )
  values (
    new.id, new.status, 'sms', new.phone, status_subject, notification_payload
  )
  on conflict (application_id, application_status, channel) do nothing;
  return new;
end;
$$;

create trigger applications_enqueue_sms_status
  after insert or update of status on public.applications
  for each row execute function public.enqueue_application_sms_status();

create or replace function public.set_application_sms_consent(
  _application_id uuid,
  _token uuid,
  _enabled boolean
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  application_record public.applications;
  was_opted_in boolean;
begin
  if _enabled is null then
    raise exception 'SMS consent choice is required.';
  end if;
  select application.sms_status_opt_in
    into was_opted_in
    from public.applications application
   where application.id = _application_id
     and application.upload_token = _token;
  if not found then
    raise exception 'Application was not found or the verification token is invalid.';
  end if;
  update public.applications
     set sms_status_opt_in = _enabled,
         sms_status_opt_in_at = case when _enabled then now() else sms_status_opt_in_at end,
         sms_status_opt_out_at = case when _enabled then sms_status_opt_out_at else now() end
   where id = _application_id
     and upload_token = _token
  returning * into application_record;
  if not found then
    raise exception 'Application was not found or the verification token is invalid.';
  end if;
  if _enabled and coalesce(regexp_replace(application_record.phone, '[^0-9]', '', 'g'), '')
    !~ '^(0[1-9][0-9]{8}|254[1-9][0-9]{8}|[1-9][0-9]{8})$'
  then
    raise exception 'Enter a valid Kenyan mobile number before enabling SMS status updates.';
  end if;

  if not _enabled then
    update public.application_notifications
       set status = 'failed',
           attempts = greatest(attempts, 5),
           last_error = 'Recipient withdrew SMS consent; message suppressed.'
     where application_id = _application_id
       and channel = 'sms'
       and status in ('pending', 'sending', 'failed');
    return;
  end if;
  if was_opted_in then
    return;
  end if;

  insert into public.application_notifications(
    application_id, application_status, channel, recipient, subject, payload
  )
  values (
    application_record.id,
    application_record.status,
    'sms',
    application_record.phone,
    'Application status update',
    jsonb_build_object(
      'student_name', concat_ws(
        ' ', application_record.first_name, application_record.middle_name, application_record.last_name
      ),
      'application_number', application_record.application_number,
      'application_status', application_record.status::text
    )
  )
  on conflict (application_id, application_status, channel)
  do update set recipient = excluded.recipient,
                status = 'pending',
                attempts = 0,
                next_attempt_at = now(),
                last_error = null
  where public.application_notifications.status = 'failed';
end;
$$;

revoke all on function public.set_application_sms_consent(uuid, uuid, boolean) from public;
grant execute on function public.set_application_sms_consent(uuid, uuid, boolean)
  to anon, authenticated;

drop function public.claim_application_notifications(integer);
create function public.claim_application_notifications(
  _limit integer default 50,
  _channels text[] default null
)
returns setof public.application_notifications
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Forbidden';
  end if;
  if _limit is null or _limit < 1 or _limit > 100 then
    raise exception 'Limit must be between 1 and 100';
  end if;
  if _channels is not null and not (_channels <@ array['email', 'whatsapp', 'sms']) then
    raise exception 'Unsupported notification channel.';
  end if;
  return query
  with due as (
    select notification.id
      from public.application_notifications notification
     where notification.attempts < 5
       and notification.next_attempt_at <= now()
       and (_channels is null or notification.channel = any(_channels))
       and (
         notification.status in ('pending', 'failed')
         or (
           notification.status = 'sending'
           and notification.updated_at < now() - interval '15 minutes'
         )
       )
       and (
         notification.channel = 'email'
         or (
           notification.channel = 'whatsapp'
           and exists (
             select 1 from public.applications application
             where application.id = notification.application_id
               and application.whatsapp_status_opt_in
           )
         )
         or (
           notification.channel = 'sms'
           and exists (
             select 1 from public.applications application
             where application.id = notification.application_id
               and application.sms_status_opt_in
           )
         )
       )
     order by notification.created_at
     limit _limit
     for update skip locked
  )
  update public.application_notifications notification
     set status = 'sending',
         attempts = notification.attempts + 1,
         next_attempt_at = now() + interval '5 minutes',
         last_error = null
    from due
   where notification.id = due.id
  returning notification.*;
end;
$$;

revoke all on function public.claim_application_notifications(integer, text[])
  from public, anon, authenticated;
grant execute on function public.claim_application_notifications(integer, text[]) to service_role;

create or replace function public.suppress_unconsented_learning_sms()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.channel = 'sms' and not exists (
    select 1
    from public.students student
    where student.id = new.student_id
      and student.sms_learning_opt_in
  ) then
    return null;
  end if;
  return new;
end;
$$;

create trigger student_learning_sms_consent_required
  before insert on public.student_learning_notifications
  for each row execute function public.suppress_unconsented_learning_sms();

create or replace function public.enqueue_opted_in_learning_sms()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  recipient_phone text;
begin
  if new.channel <> 'email' then
    return new;
  end if;
  select student.phone
    into recipient_phone
    from public.students student
   where student.id = new.student_id
     and student.sms_learning_opt_in
     and coalesce(trim(student.phone), '') <> '';
  if recipient_phone is not null then
    insert into public.student_learning_notifications(
      source_type, source_id, student_id, channel, recipient, subject, payload, next_attempt_at
    )
    values (
      new.source_type, new.source_id, new.student_id, 'sms', recipient_phone,
      new.subject, new.payload, new.next_attempt_at
    )
    on conflict (source_type, source_id, student_id, channel) do nothing;
  end if;
  return new;
end;
$$;

create trigger student_learning_sms_opt_in_enqueue
  after insert on public.student_learning_notifications
  for each row execute function public.enqueue_opted_in_learning_sms();

drop function public.claim_student_learning_notifications(integer);
create function public.claim_student_learning_notifications(
  _limit integer default 50,
  _channels text[] default null
)
returns setof public.student_learning_notifications
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Forbidden';
  end if;
  if _limit is null or _limit < 1 or _limit > 100 then
    raise exception 'Limit must be between 1 and 100';
  end if;
  if _channels is not null and not (_channels <@ array['email', 'whatsapp', 'sms']) then
    raise exception 'Unsupported notification channel.';
  end if;
  return query
  with due as (
    select notification.id
    from public.student_learning_notifications notification
    where notification.attempts < 5
      and notification.next_attempt_at <= now()
      and (_channels is null or notification.channel = any(_channels))
      and (
        notification.status in ('pending', 'failed')
        or (
          notification.status = 'sending'
          and notification.updated_at < now() - interval '15 minutes'
        )
      )
      and (
        notification.channel = 'email'
        or (
          notification.channel = 'whatsapp'
          and exists (
            select 1 from public.students student
            where student.id = notification.student_id
              and student.whatsapp_learning_opt_in
          )
        )
        or (
          notification.channel = 'sms'
          and exists (
            select 1 from public.students student
            where student.id = notification.student_id
              and student.sms_learning_opt_in
          )
        )
      )
    order by notification.created_at
    limit _limit
    for update skip locked
  )
  update public.student_learning_notifications notification
  set status = 'sending',
      attempts = notification.attempts + 1,
      next_attempt_at = now() + interval '5 minutes',
      last_error = null
  from due
  where notification.id = due.id
  returning notification.*;
end;
$$;

revoke all on function public.claim_student_learning_notifications(integer, text[])
  from public, anon, authenticated;
grant execute on function public.claim_student_learning_notifications(integer, text[]) to service_role;

alter table public.regulatory_deadline_reminders
  drop constraint regulatory_deadline_reminders_channel_check,
  add constraint regulatory_deadline_reminders_channel_check
    check (channel in ('email', 'whatsapp', 'sms'));

create or replace function public.enqueue_opted_in_regulatory_sms()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  recipient_phone text;
begin
  if new.channel <> 'email' then
    return new;
  end if;
  select profile.phone
    into recipient_phone
    from public.profiles profile
   where profile.id = new.recipient_user_id
     and profile.sms_notifications_opt_in
     and coalesce(trim(profile.phone), '') <> '';
  if recipient_phone is not null then
    insert into public.regulatory_deadline_reminders(
      action_id, recipient_user_id, channel, recipient, days_before,
      due_date, scheduled_for, payload
    )
    values (
      new.action_id, new.recipient_user_id, 'sms', recipient_phone, new.days_before,
      new.due_date, new.scheduled_for, new.payload
    )
    on conflict (action_id, recipient_user_id, channel, days_before, due_date) do nothing;
  end if;
  return new;
end;
$$;

create trigger regulatory_deadline_sms_opt_in_enqueue
  after insert on public.regulatory_deadline_reminders
  for each row execute function public.enqueue_opted_in_regulatory_sms();

create or replace function public.claim_regulatory_deadline_reminders(
  _limit integer default 50,
  _channels text[] default null
)
returns setof public.regulatory_deadline_reminders
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Forbidden';
  end if;
  return query
  with due as (
    select reminder.id
    from public.regulatory_deadline_reminders reminder
    where reminder.attempts < 5
      and reminder.scheduled_for <= now()
      and reminder.next_attempt_at <= now()
      and (_channels is null or reminder.channel = any(_channels))
      and (
        reminder.channel = 'email'
        or (
          reminder.channel = 'whatsapp'
          and exists (
            select 1 from public.profiles profile
            where profile.id = reminder.recipient_user_id
              and profile.whatsapp_notifications_opt_in
          )
        )
        or (
          reminder.channel = 'sms'
          and exists (
            select 1 from public.profiles profile
            where profile.id = reminder.recipient_user_id
              and profile.sms_notifications_opt_in
          )
        )
      )
      and (
        reminder.status in ('pending', 'failed')
        or (reminder.status = 'sending' and reminder.updated_at < now() - interval '10 minutes')
      )
    order by reminder.scheduled_for, reminder.created_at
    limit greatest(1, least(coalesce(_limit, 50), 100))
    for update skip locked
  )
  update public.regulatory_deadline_reminders reminder
  set status = 'sending',
      attempts = reminder.attempts + 1,
      last_error = null
  from due
  where reminder.id = due.id
  returning reminder.*;
end;
$$;

revoke all on function public.claim_regulatory_deadline_reminders(integer, text[])
  from public, anon, authenticated;
grant execute on function public.claim_regulatory_deadline_reminders(integer, text[])
  to service_role;

alter table public.progression_followups
  add column sms_status text not null default 'skipped'
    check (sms_status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  add column sms_attempts integer not null default 0
    check (sms_attempts between 0 and 5),
  add column sms_next_attempt_at timestamptz not null default now(),
  add column sms_last_error text,
  add column sms_sent_at timestamptz;

create index progression_followups_sms_due_idx
  on public.progression_followups(sms_next_attempt_at, due_at)
  where sms_status in ('pending', 'failed', 'sending');

create or replace function public.reset_student_sms_consent_on_phone_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.phone is distinct from old.phone then
    if old.sms_learning_opt_in then
      new.sms_learning_opt_in := false;
      new.sms_learning_opt_out_at := now();
    end if;
    if old.sms_notifications_opt_in then
      new.sms_notifications_opt_in := false;
      new.sms_notifications_opt_out_at := now();
    end if;
    update public.student_learning_notifications
       set status = 'failed',
           attempts = greatest(attempts, 5),
           last_error = 'Student mobile number changed; SMS delivery suppressed.'
     where student_id = old.id
       and channel = 'sms'
       and status in ('pending', 'sending', 'failed');
    update public.progression_followups
       set sms_status = 'skipped',
           sms_last_error = 'Student mobile number changed; SMS delivery suppressed.'
     where student_id = old.id
       and sms_status in ('pending', 'failed');
  end if;
  return new;
end;
$$;

create trigger students_reset_sms_consent_on_phone_change
  before update of phone on public.students
  for each row execute function public.reset_student_sms_consent_on_phone_change();

create or replace function public.seed_progression_sms_notification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.progression_followups followup
  set sms_status = 'pending',
      sms_next_attempt_at = now()
  from public.students student
  where followup.id = new.id
    and student.id = new.student_id
    and student.sms_notifications_opt_in
    and coalesce(regexp_replace(student.phone, '[^0-9]', '', 'g'), '')
      ~ '^(0[1-9][0-9]{8}|254[1-9][0-9]{8}|[1-9][0-9]{8})$';
  return new;
end;
$$;

create trigger progression_followups_seed_sms
  after insert on public.progression_followups
  for each row execute function public.seed_progression_sms_notification();

create or replace function public.claim_due_progression_sms_followups(_limit integer default 50)
returns table(
  id uuid,
  phone text,
  student_name text,
  next_course text,
  next_course_id uuid
)
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Forbidden';
  end if;
  if _limit is null or _limit < 1 or _limit > 100 then
    raise exception 'Limit must be between 1 and 100';
  end if;
  return query
  with due as (
    select followup.id
    from public.progression_followups followup
    join public.progression_rules rule on rule.id = followup.rule_id and rule.enabled
    join public.students student
      on student.id = followup.student_id
     and student.status = 'active'
     and student.course_id = rule.source_course_id
     and student.sms_notifications_opt_in
    where followup.due_at <= now()
      and followup.sms_attempts < 5
      and followup.sms_next_attempt_at <= now()
      and (
        followup.sms_status in ('pending', 'failed')
        or (
          followup.sms_status = 'sending'
          and followup.updated_at < now() - interval '15 minutes'
        )
      )
    order by followup.due_at
    for update of followup skip locked
    limit _limit
  ),
  claimed as (
    update public.progression_followups followup
    set sms_status = 'sending',
        sms_attempts = followup.sms_attempts + 1,
        sms_last_error = null
    from due
    where followup.id = due.id
    returning followup.id, followup.student_id, followup.rule_id
  )
  select claimed.id,
         regexp_replace(student.phone, '[^0-9]', '', 'g'),
         concat_ws(' ', student.first_name, student.middle_name, student.last_name),
         next_course.title,
         next_course.id
  from claimed
  join public.students student on student.id = claimed.student_id
  join public.progression_rules rule on rule.id = claimed.rule_id
  join public.courses next_course on next_course.id = rule.next_course_id;
end;
$$;

create or replace function public.complete_progression_sms_followup(
  _followup_id uuid,
  _sent boolean,
  _error text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Forbidden';
  end if;
  update public.progression_followups
  set sms_status = case when _sent then 'sent' else 'failed' end,
      sms_sent_at = case when _sent then now() else null end,
      sms_last_error = case
        when _sent then null else left(coalesce(_error, 'SMS delivery failed.'), 500)
      end,
      sms_next_attempt_at = case
        when _sent then sms_next_attempt_at
        else now() + least(interval '6 hours', interval '5 minutes' * power(2, sms_attempts))
      end
  where id = _followup_id and sms_status = 'sending';
  if not found then
    raise exception 'Claimed SMS follow-up not found.';
  end if;
end;
$$;

revoke all on function public.claim_due_progression_sms_followups(integer)
  from public, anon, authenticated;
grant execute on function public.claim_due_progression_sms_followups(integer) to service_role;
revoke all on function public.complete_progression_sms_followup(uuid, boolean, text)
  from public, anon, authenticated;
grant execute on function public.complete_progression_sms_followup(uuid, boolean, text)
  to service_role;

create or replace function public.reconcile_mobilesasa_delivery_reports(_provider_reference text)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  reconciled integer;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Forbidden';
  end if;
  if coalesce(trim(_provider_reference), '') = '' then
    raise exception 'A provider reference is required.';
  end if;

  update public.sms_delivery_logs delivery
  set status = case report.status
        when 'Delivered' then 'delivered'
        when 'Failed' then 'failed'
        when 'Rejected' then 'rejected'
        when 'Expired' then 'expired'
        when 'Unreachable' then 'unreachable'
        when 'Sent' then 'sent'
      end,
      delivery_status = left(report.status, 100),
      delivered_at = case when report.status = 'Delivered' then now() else null end
  from (
    select distinct on (recipient_hash)
      provider_reference,
      recipient_hash,
      status
    from public.sms_delivery_report_events
    where provider_reference = _provider_reference
      and status in ('Delivered', 'Failed', 'Rejected', 'Expired', 'Unreachable', 'Sent')
    order by recipient_hash,
      case when status = 'Sent' then 0 else 1 end desc,
      received_at desc
  ) report
  where delivery.provider_reference = _provider_reference
    and report.recipient_hash = delivery.recipient_hash
    and delivery.status in ('queued', 'sent', 'uncertain');
  get diagnostics reconciled = row_count;
  return reconciled;
end;
$$;

revoke all on function public.reconcile_mobilesasa_delivery_reports(text)
  from public, anon, authenticated;
grant execute on function public.reconcile_mobilesasa_delivery_reports(text) to service_role;

create or replace function public.update_sms_consent_queues()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if tg_table_name = 'students'
    and old.sms_notifications_opt_in is distinct from new.sms_notifications_opt_in
  then
    if new.sms_notifications_opt_in then
      update public.progression_followups followup
      set sms_status = 'pending',
          sms_attempts = 0,
          sms_next_attempt_at = now(),
          sms_last_error = null
      from public.students student
      where student.id = followup.student_id
        and student.id = new.id
        and followup.due_at >= now()
        and followup.sms_status = 'skipped';
    else
      update public.progression_followups followup
      set sms_status = 'skipped',
          sms_last_error = 'Recipient withdrew SMS consent.'
      where followup.student_id = new.id
        and followup.sms_status in ('pending', 'failed');
    end if;
  end if;

  if tg_table_name = 'profiles'
    and old.sms_notifications_opt_in is distinct from new.sms_notifications_opt_in
  then
    if new.sms_notifications_opt_in then
      insert into public.regulatory_deadline_reminders(
        action_id, recipient_user_id, channel, recipient, days_before,
        due_date, scheduled_for, payload
      )
      select reminder.action_id, reminder.recipient_user_id, 'sms', new.phone,
             reminder.days_before, reminder.due_date, reminder.scheduled_for, reminder.payload
      from public.regulatory_deadline_reminders reminder
      where reminder.recipient_user_id = new.id
        and reminder.channel = 'email'
        and reminder.scheduled_for >= now()
        and coalesce(trim(new.phone), '') <> ''
      on conflict (action_id, recipient_user_id, channel, days_before, due_date)
      do update set recipient = excluded.recipient,
                    status = 'pending',
                    attempts = 0,
                    next_attempt_at = now(),
                    last_error = null
      where public.regulatory_deadline_reminders.status in ('cancelled', 'failed');
    else
      update public.regulatory_deadline_reminders
      set status = 'cancelled',
          last_error = 'Recipient withdrew SMS consent.'
      where recipient_user_id = new.id
        and channel = 'sms'
        and status in ('pending', 'failed');
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.update_student_sms_learning_consent_queue()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if old.sms_learning_opt_in is not distinct from new.sms_learning_opt_in then
    return new;
  end if;
  if new.sms_learning_opt_in then
    insert into public.student_learning_notifications(
      source_type, source_id, student_id, channel, recipient, subject, payload, next_attempt_at
    )
    select notification.source_type, notification.source_id, new.id, 'sms', new.phone,
           notification.subject, notification.payload, notification.next_attempt_at
    from public.student_learning_notifications notification
    where notification.student_id = new.id
      and notification.channel = 'email'
      and notification.status in ('pending', 'failed')
      and notification.attempts < 5
      and coalesce(trim(new.phone), '') <> ''
    on conflict (source_type, source_id, student_id, channel)
    do update set recipient = excluded.recipient,
                  status = 'pending',
                  attempts = 0,
                  next_attempt_at = excluded.next_attempt_at,
                  last_error = null
    where public.student_learning_notifications.status <> 'sent';
  else
    update public.student_learning_notifications
    set status = 'failed',
        attempts = greatest(attempts, 5),
        last_error = 'Recipient withdrew SMS consent.'
    where student_id = new.id
      and channel = 'sms'
      and status in ('pending', 'sending', 'failed');
  end if;
  return new;
end;
$$;

create trigger students_update_sms_consent_queues
  after update of sms_notifications_opt_in on public.students
  for each row execute function public.update_sms_consent_queues();

create trigger students_update_sms_learning_consent_queues
  after update of sms_learning_opt_in on public.students
  for each row execute function public.update_student_sms_learning_consent_queue();

create trigger profiles_update_sms_consent_queues
  after update of sms_notifications_opt_in on public.profiles
  for each row execute function public.update_sms_consent_queues();

create or replace function public.get_system_health_alert_recipients()
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  recipients jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Service role access is required.';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', targets.user_id,
    'email', targets.email,
    'name', coalesce(nullif(targets.full_name, ''), split_part(targets.email, '@', 1)),
    'phone', targets.phone,
    'whatsapp_notifications_opt_in', targets.whatsapp_notifications_opt_in,
    'sms_notifications_opt_in', targets.sms_notifications_opt_in
  ) order by targets.email), '[]'::jsonb)
  into recipients
  from (
    select account.id as user_id,
      lower(account.email) as email,
      profile.full_name,
      profile.phone,
      coalesce(profile.whatsapp_notifications_opt_in, false) as whatsapp_notifications_opt_in,
      coalesce(profile.sms_notifications_opt_in, false) as sms_notifications_opt_in
    from auth.users account
    join public.user_roles assigned_role on assigned_role.user_id = account.id
    left join public.profiles profile on profile.id = account.id
    where lower(assigned_role.role::text) in ('system_owner', 'super_admin')
      and account.email is not null
      and (account.banned_until is null or account.banned_until <= now())
    group by account.id, account.email, profile.full_name, profile.phone,
      profile.whatsapp_notifications_opt_in, profile.sms_notifications_opt_in
  ) targets;
  return recipients;
end;
$$;

revoke all on function public.get_system_health_alert_recipients()
  from public, anon, authenticated;
grant execute on function public.get_system_health_alert_recipients() to service_role;

create or replace function public.complete_application_notification(
  _notification_id uuid,
  _sent boolean,
  _error text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Forbidden';
  end if;
  if _sent is null or (not _sent and coalesce(trim(_error), '') = '') then
    raise exception 'A delivery result and failure reason are required';
  end if;
  update public.application_notifications
  set status = case when _sent then 'sent' else 'failed' end,
      attempts = case
        when not _sent and _error ilike '%outcome is uncertain%' then 5
        else attempts
      end,
      sent_at = case when _sent then now() else null end,
      last_error = case when _sent then null else left(_error, 1000) end,
      next_attempt_at = case
        when _sent then now()
        else now() + make_interval(mins => least(60, 5 * greatest(attempts, 1)))
      end
  where id = _notification_id and status = 'sending';
  if not found then
    raise exception 'Sending application notification not found';
  end if;
end;
$$;

revoke all on function public.complete_application_notification(uuid, boolean, text)
  from public, anon, authenticated;
grant execute on function public.complete_application_notification(uuid, boolean, text)
  to service_role;

create or replace function public.complete_student_learning_notification(
  _notification_id uuid,
  _sent boolean,
  _error text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Forbidden';
  end if;
  if _sent is null or (not _sent and coalesce(trim(_error), '') = '') then
    raise exception 'A delivery result and failure reason are required';
  end if;
  update public.student_learning_notifications
  set status = case when _sent then 'sent' else 'failed' end,
      attempts = case
        when not _sent and _error ilike '%outcome is uncertain%' then 5
        else attempts
      end,
      sent_at = case when _sent then now() else null end,
      last_error = case when _sent then null else left(_error, 1000) end,
      next_attempt_at = case
        when _sent then now()
        else now() + make_interval(mins => least(60, 5 * greatest(attempts, 1)))
      end
  where id = _notification_id and status = 'sending';
  if not found then
    raise exception 'Sending student learning notification not found';
  end if;
end;
$$;

revoke all on function public.complete_student_learning_notification(uuid, boolean, text)
  from public, anon, authenticated;
grant execute on function public.complete_student_learning_notification(uuid, boolean, text)
  to service_role;

create or replace function public.complete_regulatory_deadline_reminder(
  _reminder_id uuid,
  _sent boolean,
  _error text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Forbidden';
  end if;
  update public.regulatory_deadline_reminders
  set status = case when _sent then 'sent' else 'failed' end,
      attempts = case
        when not _sent and _error ilike '%outcome is uncertain%' then 5
        else attempts
      end,
      sent_at = case when _sent then now() else null end,
      last_error = case
        when _sent then null else left(coalesce(_error, 'Delivery failed.'), 1000)
      end,
      next_attempt_at = case
        when _sent then next_attempt_at
        else now() + least(interval '6 hours', interval '5 minutes' * power(2, attempts))
      end
  where id = _reminder_id and status = 'sending';
  if not found then
    raise exception 'Regulatory reminder is not currently being processed.';
  end if;
end;
$$;

revoke all on function public.complete_regulatory_deadline_reminder(uuid, boolean, text)
  from public, anon, authenticated;
grant execute on function public.complete_regulatory_deadline_reminder(uuid, boolean, text)
  to service_role;

create or replace function public.complete_progression_sms_followup(
  _followup_id uuid,
  _sent boolean,
  _error text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Forbidden';
  end if;
  update public.progression_followups
  set sms_status = case when _sent then 'sent' else 'failed' end,
      sms_attempts = case
        when not _sent and _error ilike '%outcome is uncertain%' then 5
        else sms_attempts
      end,
      sms_sent_at = case when _sent then now() else null end,
      sms_last_error = case
        when _sent then null else left(coalesce(_error, 'SMS delivery failed.'), 500)
      end,
      sms_next_attempt_at = case
        when _sent then sms_next_attempt_at
        else now() + least(interval '6 hours', interval '5 minutes' * power(2, sms_attempts))
      end
  where id = _followup_id and sms_status = 'sending';
  if not found then
    raise exception 'Claimed SMS follow-up not found.';
  end if;
end;
$$;

revoke all on function public.complete_progression_sms_followup(uuid, boolean, text)
  from public, anon, authenticated;
grant execute on function public.complete_progression_sms_followup(uuid, boolean, text)
  to service_role;
