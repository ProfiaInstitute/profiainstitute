create table public.cat_attempt_monitoring_events (
  id uuid primary key default gen_random_uuid(),
  attempt_id uuid not null references public.cat_attempts(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  event_type text not null check (event_type = 'visibility_lost'),
  occurred_at timestamptz not null default now()
);

create index cat_attempt_monitoring_events_attempt_time_idx
  on public.cat_attempt_monitoring_events(attempt_id, occurred_at desc);

alter table public.cat_attempt_monitoring_events enable row level security;
revoke all on public.cat_attempt_monitoring_events from public, anon, authenticated;
grant all on public.cat_attempt_monitoring_events to service_role;

create or replace function public.record_cat_visibility_loss(_attempt_id uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  current_student_id uuid;
  attempt_record public.cat_attempts%rowtype;
  assessment_record public.cat_assessments%rowtype;
begin
  if auth.uid() is null then
    raise exception 'Student sign-in required.';
  end if;
  if not public.student_device_session_is_current() then
    raise exception 'This student account is active on another device.';
  end if;

  select student.id
    into current_student_id
    from public.students student
   where student.user_id = auth.uid()
     and student.status = 'active';
  if not found then
    raise exception 'An active student record is required to monitor a CAT.';
  end if;

  select attempt.*
    into attempt_record
    from public.cat_attempts attempt
   where attempt.id = _attempt_id
     and attempt.student_id = current_student_id
   for update;
  if not found then
    raise exception 'CAT attempt not found.';
  end if;
  if attempt_record.submitted_at is not null then
    return false;
  end if;

  select *
    into assessment_record
    from public.cat_assessments
   where id = attempt_record.assessment_id;
  if now() >= least(
    attempt_record.started_at + make_interval(mins => assessment_record.duration_minutes),
    assessment_record.closes_at
  ) then
    return false;
  end if;

  perform pg_advisory_xact_lock(hashtextextended(_attempt_id::text, 0));
  if exists (
    select 1
    from public.cat_attempt_monitoring_events event
    where event.attempt_id = _attempt_id
      and event.occurred_at > now() - interval '10 seconds'
  ) then
    return false;
  end if;

  insert into public.cat_attempt_monitoring_events(attempt_id, student_id, event_type)
  values (_attempt_id, current_student_id, 'visibility_lost');
  return true;
end;
$$;

revoke all on function public.record_cat_visibility_loss(uuid) from public, anon;
grant execute on function public.record_cat_visibility_loss(uuid) to authenticated;

create or replace function public.list_cat_assessments_with_groups()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  cat_list jsonb;
  cat_item jsonb;
  question_list jsonb;
  attempt_list jsonb;
  updated_cat jsonb;
  result jsonb := '[]'::jsonb;
begin
  cat_list := public.list_cat_assessments();
  for cat_item in select value from jsonb_array_elements(cat_list)
  loop
    select coalesce(jsonb_agg(
      original.question || jsonb_build_object(
        'shared_group', question.shared_group,
        'shared_prompt', question.shared_prompt,
        'group_position', question.group_position
      ) order by question.position
    ), '[]'::jsonb)
    into question_list
    from public.cat_questions question
    join jsonb_array_elements(cat_item->'questions') as original(question)
      on original.question->>'id' = question.id::text
    where question.assessment_id = (cat_item->>'id')::uuid;

    select coalesce(jsonb_agg(
      original.attempt || jsonb_build_object(
        'visibility_loss_count', (
          select count(*)
          from public.cat_attempt_monitoring_events event
          where event.attempt_id = (original.attempt->>'id')::uuid
        ),
        'last_visibility_loss_at', (
          select max(event.occurred_at)
          from public.cat_attempt_monitoring_events event
          where event.attempt_id = (original.attempt->>'id')::uuid
        )
      ) order by original.position
    ), '[]'::jsonb)
    into attempt_list
    from jsonb_array_elements(coalesce(cat_item->'attempts', '[]'::jsonb))
      with ordinality as original(attempt, position);

    updated_cat := jsonb_set(cat_item, '{questions}', question_list, true);
    updated_cat := jsonb_set(updated_cat, '{attempts}', attempt_list, true);
    result := result || jsonb_build_array(updated_cat);
  end loop;
  return result;
end;
$$;

revoke all on function public.list_cat_assessments_with_groups() from public, anon;
grant execute on function public.list_cat_assessments_with_groups() to authenticated;
