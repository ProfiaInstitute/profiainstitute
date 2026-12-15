alter table public.cat_attempts
  add column time_extension_minutes integer not null default 0
    check (time_extension_minutes between 0 and 360);

create or replace function public.extend_cat_attempt_time(
  _assessment_id uuid,
  _attempt_id uuid,
  _minutes integer,
  _reason text
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  affected_attempts integer;
  reason_text text := nullif(btrim(_reason), '');
  scope_name text;
begin
  if auth.uid() is null or not public.has_role(auth.uid(), 'system_owner') then
    raise exception 'Only a System Owner can extend CAT time.';
  end if;
  if not public.staff_email_mfa_verified() then
    raise exception 'Complete staff multi-factor verification before extending CAT time.';
  end if;
  if (_assessment_id is null) = (_attempt_id is null) then
    raise exception 'Choose exactly one active CAT or student attempt.';
  end if;
  if _minutes is null or _minutes not between 1 and 360 then
    raise exception 'Time extension must be between 1 and 360 minutes.';
  end if;
  if reason_text is null or length(reason_text) not between 8 and 500 then
    raise exception 'Provide a reason of 8 to 500 characters.';
  end if;

  if _attempt_id is not null then
    if not exists (
      select 1
      from public.cat_attempts attempt
      where attempt.id = _attempt_id
        and attempt.submitted_at is null
    ) then
      raise exception 'The selected CAT attempt is not active.';
    end if;
    if exists (
      select 1
      from public.cat_attempts attempt
      where attempt.id = _attempt_id
        and attempt.time_extension_minutes + _minutes > 360
    ) then
      raise exception 'The total extension for this attempt cannot exceed 360 minutes.';
    end if;

    update public.cat_attempts
       set time_extension_minutes = time_extension_minutes + _minutes
     where id = _attempt_id
       and submitted_at is null;
    get diagnostics affected_attempts = row_count;
    scope_name := 'attempt';
  else
    if not exists (
      select 1
      from public.cat_assessments
      where id = _assessment_id
    ) then
      raise exception 'CAT not found.';
    end if;
    if not exists (
      select 1
      from public.cat_attempts
      where assessment_id = _assessment_id
        and submitted_at is null
    ) then
      raise exception 'The selected CAT has no active attempts.';
    end if;
    if exists (
      select 1
      from public.cat_attempts
      where assessment_id = _assessment_id
        and submitted_at is null
        and time_extension_minutes + _minutes > 360
    ) then
      raise exception 'The total extension for at least one active attempt would exceed 360 minutes.';
    end if;

    update public.cat_attempts
       set time_extension_minutes = time_extension_minutes + _minutes
     where assessment_id = _assessment_id
       and submitted_at is null;
    get diagnostics affected_attempts = row_count;
    scope_name := 'assessment';
  end if;

  if affected_attempts = 0 then
    raise exception 'No active CAT attempt was extended.';
  end if;

  perform public.log_action(
    'cat_time_extended',
    'cat_attempts',
    coalesce(_attempt_id, _assessment_id)::text,
    jsonb_build_object(
      'scope', scope_name,
      'assessment_id', _assessment_id,
      'attempt_id', _attempt_id,
      'minutes', _minutes,
      'affected_attempts', affected_attempts,
      'reason', reason_text
    )
  );

  return affected_attempts;
end;
$$;

revoke all on function public.extend_cat_attempt_time(uuid, uuid, integer, text)
  from public, anon, authenticated;
grant execute on function public.extend_cat_attempt_time(uuid, uuid, integer, text)
  to authenticated;

create or replace function public.get_cat_attempt_deadline(_attempt_id uuid)
returns timestamptz
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  effective_deadline timestamptz;
begin
  if auth.uid() is null then
    raise exception 'Student sign-in required.';
  end if;

  select least(
    attempt.started_at + make_interval(
      mins => assessment.duration_minutes + attempt.time_extension_minutes
    ),
    assessment.closes_at + make_interval(mins => attempt.time_extension_minutes)
  )
    into effective_deadline
    from public.cat_attempts attempt
    join public.cat_assessments assessment on assessment.id = attempt.assessment_id
    join public.students student on student.id = attempt.student_id
   where attempt.id = _attempt_id
     and student.user_id = auth.uid()
     and student.status = 'active'
     and attempt.submitted_at is null;

  if effective_deadline is null then
    raise exception 'Active CAT attempt not found.';
  end if;
  return effective_deadline;
end;
$$;

revoke all on function public.get_cat_attempt_deadline(uuid) from public, anon;
grant execute on function public.get_cat_attempt_deadline(uuid) to authenticated;

create or replace function public.start_cat_attempt(_assessment_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  student_record public.students%rowtype;
  assessment_record public.cat_assessments%rowtype;
  attempt_record public.cat_attempts%rowtype;
  question_list jsonb;
  effective_deadline timestamptz;
begin
  if auth.uid() is null then raise exception 'Student sign-in required.'; end if;
  select * into student_record from public.students where user_id = auth.uid();
  if not found or student_record.status <> 'active' then
    raise exception 'An active student record is required to access CATs.';
  end if;

  select assessment.* into assessment_record
  from public.cat_assessments assessment
  where assessment.id = _assessment_id
    and assessment.course_id in (select public.my_course_ids())
    and public.student_has_course_level(assessment.course_id, assessment.level_ids)
    and (
      not exists (
        select 1 from public.cat_assessment_students target
        where target.assessment_id = assessment.id
      )
      or exists (
        select 1 from public.cat_assessment_students target
        where target.assessment_id = assessment.id
          and target.student_id = student_record.id
      )
    )
  for update;
  if not found then
    raise exception 'CAT not found for your enrolled course level.';
  end if;

  select * into attempt_record from public.cat_attempts
  where assessment_id = assessment_record.id and student_id = student_record.id
  for update;
  if not found then
    if now() < assessment_record.opens_at or now() >= assessment_record.closes_at then
      raise exception 'This CAT is not currently available.';
    end if;
    insert into public.cat_attempts(assessment_id, student_id)
    values (assessment_record.id, student_record.id)
    on conflict (assessment_id, student_id) do nothing;
    select * into attempt_record from public.cat_attempts
    where assessment_id = assessment_record.id and student_id = student_record.id
    for update;
  end if;

  effective_deadline := least(
    attempt_record.started_at + make_interval(
      mins => assessment_record.duration_minutes + attempt_record.time_extension_minutes
    ),
    assessment_record.closes_at + make_interval(mins => attempt_record.time_extension_minutes)
  );
  if attempt_record.submitted_at is null then
    perform public.ensure_cat_attempt_option_order(attempt_record.id);
    select coalesce(jsonb_agg(jsonb_build_object(
      'id', question.id,
      'prompt', question.prompt,
      'options', (
        select jsonb_agg(jsonb_build_object(
          'key', option_order.display_option,
          'text', case option_order.source_option
            when 'A' then question.option_a
            when 'B' then question.option_b
            when 'C' then question.option_c
            else question.option_d
          end
        ) order by option_order.display_option)
        from public.cat_attempt_option_orders option_order
        where option_order.attempt_id = attempt_record.id
          and option_order.question_id = question.id
      ),
      'points', question.points,
      'selected_option', (
        select option_order.display_option
        from public.cat_attempt_option_orders option_order
        where option_order.attempt_id = attempt_record.id
          and option_order.question_id = question.id
          and option_order.source_option = answer.selected_option
      )
    ) order by question.position), '[]'::jsonb)
    into question_list
    from public.cat_questions question
    left join public.cat_answers answer
      on answer.question_id = question.id and answer.attempt_id = attempt_record.id
    where question.assessment_id = assessment_record.id;
  else
    question_list := '[]'::jsonb;
  end if;

  return jsonb_build_object(
    'id', attempt_record.id,
    'assessment_id', assessment_record.id,
    'title', assessment_record.title,
    'instructions', assessment_record.instructions,
    'duration_minutes', assessment_record.duration_minutes,
    'started_at', attempt_record.started_at,
    'deadline', effective_deadline,
    'submitted_at', attempt_record.submitted_at,
    'score', attempt_record.score,
    'max_score', attempt_record.max_score,
    'questions', question_list
  );
end;
$$;

revoke all on function public.start_cat_attempt(uuid) from public, anon;
grant execute on function public.start_cat_attempt(uuid) to authenticated;

create or replace function public.save_cat_answer(
  _attempt_id uuid,
  _question_id uuid,
  _selected_option text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  attempt_record public.cat_attempts%rowtype;
  assessment_record public.cat_assessments%rowtype;
  source_option char(1);
begin
  if auth.uid() is null then raise exception 'Student sign-in required.'; end if;
  if _selected_option is null or upper(_selected_option) not in ('A', 'B', 'C', 'D') then
    raise exception 'Choose one of the listed answer options.';
  end if;

  select attempt.* into attempt_record
  from public.cat_attempts attempt
  join public.students student on student.id = attempt.student_id
  where attempt.id = _attempt_id and student.user_id = auth.uid() and student.status = 'active'
  for update of attempt;
  if not found then raise exception 'CAT attempt not found.'; end if;
  if attempt_record.submitted_at is not null then raise exception 'This CAT has already been submitted.'; end if;

  select * into assessment_record from public.cat_assessments
  where id = attempt_record.assessment_id;
  if now() >= least(
    attempt_record.started_at + make_interval(
      mins => assessment_record.duration_minutes + attempt_record.time_extension_minutes
    ),
    assessment_record.closes_at + make_interval(mins => attempt_record.time_extension_minutes)
  ) then
    raise exception 'The CAT time has expired.';
  end if;
  if not exists (
    select 1 from public.cat_questions
    where id = _question_id and assessment_id = assessment_record.id
  ) then
    raise exception 'Question does not belong to this CAT.';
  end if;

  select option_order.source_option into source_option
  from public.cat_attempt_option_orders option_order
  where option_order.attempt_id = _attempt_id
    and option_order.question_id = _question_id
    and option_order.display_option = upper(_selected_option);
  if not found then
    raise exception 'Answer choices are not available for this CAT attempt. Reopen the CAT and try again.';
  end if;

  insert into public.cat_answers(attempt_id, question_id, selected_option)
  values (_attempt_id, _question_id, source_option)
  on conflict (attempt_id, question_id) do update
    set selected_option = excluded.selected_option, updated_at = now();
end;
$$;

revoke all on function public.save_cat_answer(uuid, uuid, text) from public, anon;
grant execute on function public.save_cat_answer(uuid, uuid, text) to authenticated;

drop function public.submit_cat_attempt(uuid);

create function public.submit_cat_attempt(
  _attempt_id uuid,
  _automatic boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  attempt_record public.cat_attempts%rowtype;
  assessment_record public.cat_assessments%rowtype;
  question_total integer;
  awarded_score integer;
begin
  if auth.uid() is null then raise exception 'Student sign-in required.'; end if;
  select attempt.* into attempt_record
  from public.cat_attempts attempt
  join public.students student on student.id = attempt.student_id
  where attempt.id = _attempt_id and student.user_id = auth.uid() and student.status = 'active'
  for update of attempt;
  if not found then raise exception 'CAT attempt not found.'; end if;

  if attempt_record.submitted_at is null and _automatic then
    select * into assessment_record
    from public.cat_assessments
    where id = attempt_record.assessment_id;
    if now() < least(
      attempt_record.started_at + make_interval(
        mins => assessment_record.duration_minutes + attempt_record.time_extension_minutes
      ),
      assessment_record.closes_at + make_interval(mins => attempt_record.time_extension_minutes)
    ) then
      raise exception 'CAT time has not expired.';
    end if;
  end if;

  if attempt_record.submitted_at is null then
    select coalesce(sum(question.points), 0)::integer,
      coalesce(sum(case when answer.selected_option = question.correct_option then question.points else 0 end), 0)::integer
    into question_total, awarded_score
    from public.cat_questions question
    left join public.cat_answers answer
      on answer.question_id = question.id and answer.attempt_id = attempt_record.id
    where question.assessment_id = attempt_record.assessment_id;

    if question_total <= 0 then raise exception 'CAT has no markable questions.'; end if;
    update public.cat_attempts
    set submitted_at = now(), score = awarded_score, max_score = question_total
    where id = attempt_record.id
    returning * into attempt_record;
  end if;

  return jsonb_build_object(
    'submitted_at', attempt_record.submitted_at,
    'score', attempt_record.score,
    'max_score', attempt_record.max_score
  );
end;
$$;

revoke all on function public.submit_cat_attempt(uuid, boolean) from public, anon;
grant execute on function public.submit_cat_attempt(uuid, boolean) to authenticated;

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
    attempt_record.started_at + make_interval(
      mins => assessment_record.duration_minutes + attempt_record.time_extension_minutes
    ),
    assessment_record.closes_at + make_interval(mins => attempt_record.time_extension_minutes)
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
