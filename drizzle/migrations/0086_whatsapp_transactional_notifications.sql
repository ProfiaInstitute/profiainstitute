alter table public.students
  add column whatsapp_notifications_opt_in boolean not null default false,
  add column whatsapp_notifications_opt_in_at timestamptz,
  add column whatsapp_notifications_opt_out_at timestamptz;

alter table public.profiles
  add column whatsapp_notifications_opt_in boolean not null default false,
  add column whatsapp_notifications_opt_in_at timestamptz,
  add column whatsapp_notifications_opt_out_at timestamptz;

alter table public.progression_followups
  add column whatsapp_status text not null default 'skipped'
    check (whatsapp_status in ('pending', 'sending', 'sent', 'failed', 'skipped')),
  add column whatsapp_attempts integer not null default 0
    check (whatsapp_attempts between 0 and 5),
  add column whatsapp_next_attempt_at timestamptz not null default now(),
  add column whatsapp_last_error text,
  add column whatsapp_sent_at timestamptz;

create or replace function public.update_my_whatsapp_notifications_consent(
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
begin
  if auth.uid() is null or _enabled is null then
    raise exception 'A signed-in user and consent choice are required.';
  end if;

  select * into student_record
  from public.students
  where user_id = auth.uid()
  for update;

  select * into profile_record
  from public.profiles
  where id = auth.uid()
  for update;

  if student_record.id is null and profile_record.id is null then
    raise exception 'Your user profile could not be found.';
  end if;

  if _phone is not null then
    update public.students
    set phone = nullif(trim(_phone), '')
    where user_id = auth.uid();

    update public.profiles
    set phone = nullif(trim(_phone), '')
    where id = auth.uid();

    select * into student_record
    from public.students
    where user_id = auth.uid();

    select * into profile_record
    from public.profiles
    where id = auth.uid();
  end if;

  if _enabled
    and not (
      coalesce(regexp_replace(student_record.phone, '[^0-9]', '', 'g'), '') ~ '^[0-9]{9,15}$'
      or coalesce(regexp_replace(profile_record.phone, '[^0-9]', '', 'g'), '') ~ '^[0-9]{9,15}$'
    ) then
    raise exception 'Add a valid mobile number to your profile before enabling WhatsApp notifications.';
  end if;

  update public.students
  set whatsapp_notifications_opt_in = _enabled,
      whatsapp_notifications_opt_in_at = case
        when _enabled then now() else whatsapp_notifications_opt_in_at
      end,
      whatsapp_notifications_opt_out_at = case
        when _enabled then whatsapp_notifications_opt_out_at else now()
      end
  where user_id = auth.uid();

  update public.profiles
  set whatsapp_notifications_opt_in = _enabled,
      whatsapp_notifications_opt_in_at = case
        when _enabled then now() else whatsapp_notifications_opt_in_at
      end,
      whatsapp_notifications_opt_out_at = case
        when _enabled then whatsapp_notifications_opt_out_at else now()
      end
  where id = auth.uid();

  if _enabled then
    update public.regulatory_deadline_reminders
    set status = 'pending',
        attempts = 0,
        next_attempt_at = scheduled_for,
        last_error = null
    where recipient_user_id = auth.uid()
      and channel = 'whatsapp'
      and status = 'cancelled'
      and last_error = 'Recipient withdrew WhatsApp consent.'
      and scheduled_for >= now();

    update public.regulatory_deadline_reminders
    set status = 'cancelled',
        last_error = 'Reminder deadline passed before WhatsApp consent was recorded.'
    where recipient_user_id = auth.uid()
      and channel = 'whatsapp'
      and scheduled_for < now()
      and status in ('pending', 'failed');

    update public.progression_followups followup
    set whatsapp_status = 'pending',
        whatsapp_attempts = 0,
        whatsapp_next_attempt_at = now(),
        whatsapp_last_error = null
    from public.students student
    where followup.student_id = student.id
      and student.user_id = auth.uid()
      and student.whatsapp_notifications_opt_in
      and followup.due_at >= now()
      and followup.whatsapp_status = 'skipped';
  else
    update public.progression_followups followup
    set whatsapp_status = 'skipped',
        whatsapp_last_error = 'Recipient withdrew WhatsApp consent.'
    from public.students student
    where followup.student_id = student.id
      and student.user_id = auth.uid()
      and followup.whatsapp_status in ('pending', 'failed');

    update public.regulatory_deadline_reminders
    set status = 'cancelled',
        last_error = 'Recipient withdrew WhatsApp consent.'
    where recipient_user_id = auth.uid()
      and channel = 'whatsapp'
      and status in ('pending', 'failed');
  end if;
end;
$$;

revoke all on function public.update_my_whatsapp_notifications_consent(boolean, text)
  from public, anon;
grant execute on function public.update_my_whatsapp_notifications_consent(boolean, text)
  to authenticated;

create index progression_followups_whatsapp_due_idx
  on public.progression_followups(whatsapp_next_attempt_at, due_at)
  where whatsapp_status in ('pending', 'failed', 'sending');

create or replace function public.seed_progression_whatsapp_notification()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  update public.progression_followups followup
  set whatsapp_status = 'pending',
      whatsapp_next_attempt_at = now()
  from public.students student
  where followup.id = new.id
    and student.id = new.student_id
    and student.whatsapp_notifications_opt_in
    and coalesce(regexp_replace(student.phone, '[^0-9]', '', 'g'), '') ~ '^[0-9]{9,15}$';
  return new;
end;
$$;

create trigger progression_followups_seed_whatsapp
  after insert on public.progression_followups
  for each row execute function public.seed_progression_whatsapp_notification();

create or replace function public.claim_due_progression_whatsapp_followups(_limit integer default 50)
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
  if auth.role() <> 'service_role' then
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
     and student.whatsapp_notifications_opt_in
     and coalesce(regexp_replace(student.phone, '[^0-9]', '', 'g'), '') ~ '^[0-9]{9,15}$'
    where followup.due_at <= now()
      and followup.whatsapp_attempts < 5
      and followup.whatsapp_next_attempt_at <= now()
      and (
        followup.whatsapp_status in ('pending', 'failed')
        or (
          followup.whatsapp_status = 'sending'
          and followup.updated_at < now() - interval '15 minutes'
        )
      )
    order by followup.due_at
    for update of followup skip locked
    limit _limit
  ),
  claimed as (
    update public.progression_followups followup
    set whatsapp_status = 'sending',
        whatsapp_attempts = followup.whatsapp_attempts + 1,
        whatsapp_last_error = null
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

create or replace function public.complete_progression_whatsapp_followup(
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
  if auth.role() <> 'service_role' then
    raise exception 'Forbidden';
  end if;
  update public.progression_followups
  set whatsapp_status = case when _sent then 'sent' else 'failed' end,
      whatsapp_sent_at = case when _sent then now() else null end,
      whatsapp_last_error = case
        when _sent then null else left(coalesce(_error, 'WhatsApp delivery failed.'), 500)
      end,
      whatsapp_next_attempt_at = case
        when _sent then whatsapp_next_attempt_at
        else now() + least(interval '6 hours', interval '5 minutes' * power(2, whatsapp_attempts))
      end
  where id = _followup_id and whatsapp_status = 'sending';
  if not found then
    raise exception 'Claimed WhatsApp follow-up not found.';
  end if;
end;
$$;

revoke all on function public.claim_due_progression_whatsapp_followups(integer)
  from public, anon, authenticated;
grant execute on function public.claim_due_progression_whatsapp_followups(integer) to service_role;
revoke all on function public.complete_progression_whatsapp_followup(uuid, boolean, text)
  from public, anon, authenticated;
grant execute on function public.complete_progression_whatsapp_followup(uuid, boolean, text)
  to service_role;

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
        reminder.channel <> 'whatsapp'
        or exists (
          select 1
          from public.profiles profile
          where profile.id = reminder.recipient_user_id
            and profile.whatsapp_notifications_opt_in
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

create or replace function public.get_system_health_alert_recipients()
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  recipients jsonb;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role access is required.';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'user_id', targets.user_id,
    'email', targets.email,
    'name', coalesce(nullif(targets.full_name, ''), split_part(targets.email, '@', 1)),
    'phone', targets.phone,
    'whatsapp_notifications_opt_in', targets.whatsapp_notifications_opt_in
  ) order by targets.email), '[]'::jsonb)
  into recipients
  from (
    select account.id as user_id,
      lower(account.email) as email,
      profile.full_name,
      profile.phone,
      coalesce(profile.whatsapp_notifications_opt_in, false) as whatsapp_notifications_opt_in
    from auth.users account
    join public.user_roles assigned_role on assigned_role.user_id = account.id
    left join public.profiles profile on profile.id = account.id
    where lower(assigned_role.role::text) in ('system_owner', 'super_admin')
      and account.email is not null
      and (account.banned_until is null or account.banned_until <= now())
    group by account.id, account.email, profile.full_name, profile.phone,
      profile.whatsapp_notifications_opt_in
  ) targets;

  return recipients;
end;
$$;

revoke all on function public.get_system_health_alert_recipients()
  from public, anon, authenticated;
grant execute on function public.get_system_health_alert_recipients() to service_role;
