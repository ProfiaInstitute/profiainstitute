create or replace function public.enqueue_application_sms_status()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  notification_payload jsonb;
  status_subject text;
  status_message text;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status then
    return new;
  end if;
  if not new.sms_status_opt_in or coalesce(trim(new.phone), '') = '' then
    return new;
  end if;

  status_subject := case new.status::text
    when 'submitted' then 'Application received'
    when 'under_review' then 'Application under review'
    when 'accepted' then 'Application accepted'
    when 'rejected' then 'Application decision'
    when 'waitlisted' then 'Application waitlisted'
    when 'more_info_required' then 'More information required'
    when 'enrolled' then 'Admission confirmed'
    else 'Application status update'
  end;
  status_message := case new.status::text
    when 'submitted' then 'We have received your application.'
    when 'under_review' then 'Your application is now under review.'
    when 'accepted' then 'Congratulations. Your application has been accepted.'
    when 'rejected' then 'Your application was not successful.'
    when 'waitlisted' then 'Your application is on the waitlist.'
    when 'more_info_required' then 'More information is required for your application.'
    when 'enrolled' then 'Admission confirmed. Your student portal account is ready.'
    else 'Your application status has changed.'
  end;
  notification_payload := jsonb_build_object(
    'student_name', concat_ws(' ', new.first_name, new.middle_name, new.last_name),
    'application_number', new.application_number,
    'application_status', new.status::text,
    'message', status_message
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
