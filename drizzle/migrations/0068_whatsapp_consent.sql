alter table public.applications
  add column whatsapp_status_opt_in boolean not null default false,
  add column whatsapp_status_opt_in_at timestamptz,
  add column whatsapp_status_opt_out_at timestamptz;

alter table public.students
  add column whatsapp_learning_opt_in boolean not null default false,
  add column whatsapp_learning_opt_in_at timestamptz,
  add column whatsapp_learning_opt_out_at timestamptz;

update public.application_notifications
set status = 'failed',
    attempts = greatest(attempts, 5),
    last_error = 'WhatsApp consent was not recorded; this queued message was suppressed.'
where channel = 'whatsapp'
  and status in ('pending', 'sending', 'failed');

update public.student_learning_notifications
set status = 'failed',
    attempts = greatest(attempts, 5),
    last_error = 'WhatsApp consent was not recorded; this queued message was suppressed.'
where channel = 'whatsapp'
  and status in ('pending', 'sending', 'failed');

create or replace function public.suppress_unconsented_application_whatsapp()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.channel = 'whatsapp' and not exists (
    select 1
    from public.applications application
    where application.id = new.application_id
      and application.whatsapp_status_opt_in
  ) then
    return null;
  end if;
  return new;
end;
$$;

create trigger application_whatsapp_consent_required
before insert on public.application_notifications
for each row execute function public.suppress_unconsented_application_whatsapp();

create or replace function public.suppress_unconsented_learning_whatsapp()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.channel = 'whatsapp' and not exists (
    select 1
    from public.students student
    where student.id = new.student_id
      and student.whatsapp_learning_opt_in
  ) then
    return null;
  end if;
  return new;
end;
$$;

create trigger student_learning_whatsapp_consent_required
before insert on public.student_learning_notifications
for each row execute function public.suppress_unconsented_learning_whatsapp();

create or replace function public.enqueue_opted_in_learning_whatsapp()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  recipient_phone text;
begin
  if new.channel <> 'email' or new.source_type not in ('assignment', 'cat') then
    return new;
  end if;

  select regexp_replace(coalesce(student.phone, ''), '[^0-9]', '', 'g')
    into recipient_phone
    from public.students student
   where student.id = new.student_id
     and student.whatsapp_learning_opt_in;

  if coalesce(recipient_phone, '') <> '' then
    insert into public.student_learning_notifications(
      source_type, source_id, student_id, channel, recipient, subject, payload
    )
    values (
      new.source_type,
      new.source_id,
      new.student_id,
      'whatsapp',
      recipient_phone,
      new.subject,
      new.payload
    )
    on conflict (source_type, source_id, student_id, channel) do nothing;
  end if;
  return new;
end;
$$;

create trigger student_learning_whatsapp_opt_in_enqueue
after insert on public.student_learning_notifications
for each row execute function public.enqueue_opted_in_learning_whatsapp();

create or replace function public.set_application_whatsapp_consent(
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
  support_whatsapp text;
  notification_payload jsonb;
begin
  if _enabled is null then
    raise exception 'WhatsApp consent choice is required.';
  end if;

  update public.applications
     set whatsapp_status_opt_in = _enabled,
         whatsapp_status_opt_in_at = case when _enabled then now() else whatsapp_status_opt_in_at end,
         whatsapp_status_opt_out_at = case when _enabled then whatsapp_status_opt_out_at else now() end
   where id = _application_id
     and upload_token = _token
  returning * into application_record;

  if not found then
    raise exception 'Application was not found or the verification token is invalid.';
  end if;

  if not _enabled then
    update public.application_notifications
       set status = 'failed',
           attempts = greatest(attempts, 5),
           last_error = 'Recipient withdrew WhatsApp consent; message suppressed.'
     where application_id = _application_id
       and channel = 'whatsapp'
       and status in ('pending', 'sending', 'failed');
    return;
  end if;

  select coalesce(value->>'whatsapp', '254710221122')
    into support_whatsapp
    from public.site_settings
   where key = 'general';
  support_whatsapp := coalesce(nullif(support_whatsapp, ''), '254710221122');

  notification_payload := jsonb_build_object(
    'application_id', application_record.id,
    'student_name', concat_ws(
      ' ', application_record.first_name, application_record.middle_name, application_record.last_name
    ),
    'application_number', application_record.application_number,
    'application_status', application_record.status::text,
    'email', lower(application_record.email),
    'student_portal_url', '/student',
    'school_whatsapp', support_whatsapp,
    'message', 'We have received your application and it is awaiting review.'
  );

  insert into public.application_notifications(
    application_id, application_status, channel, recipient, subject, payload
  )
  values (
    application_record.id,
    application_record.status,
    'whatsapp',
    regexp_replace(application_record.phone, '[^0-9]', '', 'g'),
    null,
    notification_payload
  )
  on conflict (application_id, application_status, channel) do nothing;
end;
$$;

revoke all on function public.set_application_whatsapp_consent(uuid, uuid, boolean) from public;
grant execute on function public.set_application_whatsapp_consent(uuid, uuid, boolean) to anon, authenticated;

create or replace function public.update_my_learning_whatsapp_consent(_enabled boolean)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  student_record public.students;
begin
  if auth.uid() is null or _enabled is null then
    raise exception 'A signed-in student and consent choice are required.';
  end if;

  update public.students
     set whatsapp_learning_opt_in = _enabled,
         whatsapp_learning_opt_in_at = case when _enabled then now() else whatsapp_learning_opt_in_at end,
         whatsapp_learning_opt_out_at = case when _enabled then whatsapp_learning_opt_out_at else now() end
   where user_id = auth.uid()
  returning * into student_record;

  if not found then
    raise exception 'Student record was not found.';
  end if;

  if _enabled and coalesce(trim(student_record.phone), '') !~ '^\+?[0-9 ]{9,15}$' then
    raise exception 'Add a valid mobile number to your profile before enabling WhatsApp updates.';
  end if;

  if not _enabled then
    update public.student_learning_notifications
       set status = 'failed',
           attempts = greatest(attempts, 5),
           last_error = 'Recipient withdrew WhatsApp consent; message suppressed.'
     where student_id = student_record.id
       and channel = 'whatsapp'
       and status in ('pending', 'sending', 'failed');
  end if;
end;
$$;

revoke all on function public.update_my_learning_whatsapp_consent(boolean) from public;
grant execute on function public.update_my_learning_whatsapp_consent(boolean) to authenticated;

create or replace function public.claim_application_notifications(_limit integer default 50)
returns setof public.application_notifications
language plpgsql
security definer
set search_path = public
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
    select notification.id
      from public.application_notifications notification
     where notification.attempts < 5
       and notification.next_attempt_at <= now()
       and (
         notification.status in ('pending', 'failed')
         or (
           notification.status = 'sending'
           and notification.updated_at < now() - interval '15 minutes'
         )
       )
       and (
         notification.channel <> 'whatsapp'
         or exists (
           select 1
           from public.applications application
           where application.id = notification.application_id
             and application.whatsapp_status_opt_in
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

create or replace function public.claim_student_learning_notifications(_limit integer default 50)
returns setof public.student_learning_notifications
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
    select notification.id
    from public.student_learning_notifications notification
    where notification.attempts < 5
      and notification.next_attempt_at <= now()
      and (
        notification.status in ('pending', 'failed')
        or (
          notification.status = 'sending'
          and notification.updated_at < now() - interval '15 minutes'
        )
      )
      and (
        notification.channel <> 'whatsapp'
        or exists (
          select 1
          from public.students student
          where student.id = notification.student_id
            and student.whatsapp_learning_opt_in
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
