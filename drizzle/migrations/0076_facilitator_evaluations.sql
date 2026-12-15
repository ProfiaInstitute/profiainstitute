create table public.facilitator_evaluation_periods (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  term_label text not null check (
    length(btrim(term_label)) between 1 and 80 and term_label !~ E'[\r\n]'
  ),
  status text not null default 'open' check (status in ('open', 'closed')),
  opened_by uuid not null references auth.users(id) on delete restrict default auth.uid(),
  opened_at timestamptz not null default now(),
  closed_at timestamptz,
  invitation_sent_count integer not null default 0 check (invitation_sent_count >= 0),
  invitation_failed_count integer not null default 0 check (invitation_failed_count >= 0),
  invitation_sent_at timestamptz,
  invitation_error text,
  created_at timestamptz not null default now(),
  constraint facilitator_evaluation_period_close_state check (
    (status = 'open' and closed_at is null) or (status = 'closed' and closed_at is not null)
  )
);
create unique index facilitator_evaluation_period_term_idx
  on public.facilitator_evaluation_periods (academic_year_id, lower(btrim(term_label)));

create table public.facilitator_evaluation_viewers (
  user_id uuid primary key references auth.users(id) on delete cascade,
  granted_by uuid not null references auth.users(id) on delete restrict default auth.uid(),
  granted_at timestamptz not null default now()
);

create table public.facilitator_evaluation_responses (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references public.facilitator_evaluation_periods(id) on delete restrict,
  student_id uuid not null references public.students(id) on delete restrict,
  facilitator_id uuid not null references auth.users(id) on delete restrict,
  unit_id uuid not null references public.course_units(id) on delete restrict,
  punctuality smallint not null check (punctuality between 1 and 5),
  content_delivery smallint not null check (content_delivery between 1 and 5),
  student_treatment smallint not null check (student_treatment between 1 and 5),
  communication_support smallint not null check (communication_support between 1 and 5),
  overall_rating smallint not null check (overall_rating between 1 and 5),
  comments text check (comments is null or length(comments) <= 2000),
  submitted_at timestamptz not null default now(),
  unique (period_id, student_id, facilitator_id, unit_id)
);

create index facilitator_evaluation_responses_period_idx
  on public.facilitator_evaluation_responses (period_id, submitted_at desc);
create index facilitator_evaluation_responses_student_idx
  on public.facilitator_evaluation_responses (student_id, period_id);

create table public.facilitator_evaluation_invitation_deliveries (
  period_id uuid not null references public.facilitator_evaluation_periods(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  email text not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'failed', 'uncertain')),
  error text,
  sent_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (period_id, student_id),
  constraint facilitator_evaluation_invitation_sent_state check (
    (status = 'sent' and sent_at is not null) or (status <> 'sent' and sent_at is null)
  )
);

alter table public.facilitator_evaluation_periods enable row level security;
alter table public.facilitator_evaluation_viewers enable row level security;
alter table public.facilitator_evaluation_responses enable row level security;
alter table public.facilitator_evaluation_invitation_deliveries enable row level security;

grant select, insert, update on public.facilitator_evaluation_periods to authenticated;
grant select, insert, delete on public.facilitator_evaluation_viewers to authenticated;
grant select on public.facilitator_evaluation_responses to authenticated;
grant select on public.facilitator_evaluation_invitation_deliveries to authenticated;
grant all on public.facilitator_evaluation_periods, public.facilitator_evaluation_viewers,
  public.facilitator_evaluation_responses, public.facilitator_evaluation_invitation_deliveries
  to service_role;

create or replace function public.can_view_facilitator_evaluations()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.has_any_role(auth.uid(), array['super_admin']::public.app_role[])
    or exists (
      select 1 from public.facilitator_evaluation_viewers viewer
      where viewer.user_id = auth.uid()
    );
$$;
revoke all on function public.can_view_facilitator_evaluations() from public, anon;
grant execute on function public.can_view_facilitator_evaluations() to authenticated;

create policy facilitator_evaluation_periods_view on public.facilitator_evaluation_periods
  for select to authenticated using (public.can_view_facilitator_evaluations());
create policy facilitator_evaluation_periods_manage on public.facilitator_evaluation_periods
  for all to authenticated
  using (public.has_any_role(auth.uid(), array['super_admin']::public.app_role[]))
  with check (public.has_any_role(auth.uid(), array['super_admin']::public.app_role[]));
create policy facilitator_evaluation_viewers_manage on public.facilitator_evaluation_viewers
  for all to authenticated
  using (public.has_any_role(auth.uid(), array['super_admin']::public.app_role[]))
  with check (
    public.has_any_role(auth.uid(), array['super_admin']::public.app_role[])
    and public.has_any_role(
      user_id,
      array['admissions_admin', 'academic_admin', 'content_admin']::public.app_role[]
    )
  );
create policy facilitator_evaluation_responses_view on public.facilitator_evaluation_responses
  for select to authenticated using (public.can_view_facilitator_evaluations());
create policy facilitator_evaluation_invitation_deliveries_view
  on public.facilitator_evaluation_invitation_deliveries
  for select to authenticated
  using (public.has_any_role(auth.uid(), array['super_admin']::public.app_role[]));

create or replace function public.facilitator_evaluation_is_eligible(
  _period_id uuid,
  _student_id uuid,
  _facilitator_id uuid,
  _unit_id uuid
)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.facilitator_evaluation_periods period
    join public.academic_years academic_year on academic_year.id = period.academic_year_id
    join public.facilitator_unit_assignments assignment
      on assignment.active and assignment.facilitator_id = _facilitator_id
    join public.course_units unit
      on unit.id = assignment.unit_id and unit.id = _unit_id
    join public.students student on student.id = _student_id and student.status = 'active'
    where period.id = _period_id
      and period.status = 'open'
      and (
        unit.semester is null
        or lower(btrim(unit.semester)) = lower(btrim(period.term_label))
      )
      and (
        (
          student.course_id = unit.course_id
          and (unit.level_id is null or student.level_id = unit.level_id)
        )
        or exists (
          select 1 from public.enrollments enrollment
          where enrollment.student_id = student.id
            and enrollment.course_id = unit.course_id
            and enrollment.status = 'active'
            and (unit.level_id is null or enrollment.level_id = unit.level_id)
        )
        or exists (
          select 1 from public.online_course_enrollments enrollment
          where enrollment.student_id = student.id
            and enrollment.course_id = unit.course_id
            and enrollment.status = 'active'
            and (unit.level_id is null or enrollment.level_id = unit.level_id)
        )
      )
  );
$$;
revoke all on function public.facilitator_evaluation_is_eligible(uuid, uuid, uuid, uuid)
  from public, anon, authenticated;

create or replace function public.list_facilitator_evaluation_invitation_targets(_period_id uuid)
returns table (
  student_id uuid,
  email text,
  first_name text,
  middle_name text,
  last_name text
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select distinct student.id, student.email, student.first_name,
    student.middle_name, student.last_name
  from public.facilitator_evaluation_periods period
  join public.facilitator_unit_assignments assignment on assignment.active
  join public.course_units unit on unit.id = assignment.unit_id
  join public.students student on student.status = 'active'
  where period.id = _period_id
    and period.status = 'open'
    and nullif(btrim(student.email), '') is not null
    and (
      unit.semester is null
      or lower(btrim(unit.semester)) = lower(btrim(period.term_label))
    )
    and (
      (
        student.course_id = unit.course_id
        and (unit.level_id is null or student.level_id = unit.level_id)
      )
      or exists (
        select 1 from public.enrollments enrollment
        where enrollment.student_id = student.id
          and enrollment.course_id = unit.course_id
          and enrollment.status = 'active'
          and (unit.level_id is null or enrollment.level_id = unit.level_id)
      )
      or exists (
        select 1 from public.online_course_enrollments enrollment
        where enrollment.student_id = student.id
          and enrollment.course_id = unit.course_id
          and enrollment.status = 'active'
          and (unit.level_id is null or enrollment.level_id = unit.level_id)
      )
    );
$$;
revoke all on function public.list_facilitator_evaluation_invitation_targets(uuid)
  from public, anon, authenticated;
grant execute on function public.list_facilitator_evaluation_invitation_targets(uuid)
  to service_role;

create or replace function public.get_my_pending_facilitator_evaluations()
returns table (
  period_id uuid,
  academic_year text,
  term_label text,
  facilitator_id uuid,
  facilitator_name text,
  unit_id uuid,
  unit_title text
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  student_id uuid;
begin
  student_id := public.my_student_id();
  if student_id is null then
    raise exception 'Your student record could not be found.';
  end if;

  return query
  select period.id, academic_year.name, period.term_label,
    assignment.facilitator_id,
    coalesce(nullif(btrim(profile.full_name), ''), 'Assigned facilitator'),
    unit.id, unit.title
  from public.facilitator_evaluation_periods period
  join public.academic_years academic_year on academic_year.id = period.academic_year_id
  join public.facilitator_unit_assignments assignment on assignment.active
  join public.course_units unit on unit.id = assignment.unit_id
  left join public.profiles profile on profile.id = assignment.facilitator_id
  where period.status = 'open'
    and public.facilitator_evaluation_is_eligible(
      period.id, student_id, assignment.facilitator_id, unit.id
    )
    and not exists (
      select 1 from public.facilitator_evaluation_responses response
      where response.period_id = period.id
        and response.student_id = student_id
        and response.facilitator_id = assignment.facilitator_id
        and response.unit_id = unit.id
    )
  order by period.opened_at, unit.title, facilitator_name;
end;
$$;
revoke all on function public.get_my_pending_facilitator_evaluations() from public, anon;
grant execute on function public.get_my_pending_facilitator_evaluations() to authenticated;

create or replace function public.submit_my_facilitator_evaluation(
  _period_id uuid,
  _facilitator_id uuid,
  _unit_id uuid,
  _punctuality smallint,
  _content_delivery smallint,
  _student_treatment smallint,
  _communication_support smallint,
  _overall_rating smallint,
  _comments text default null
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  student_id uuid;
  response_id uuid;
begin
  student_id := public.my_student_id();
  if student_id is null then
    raise exception 'Your student record could not be found.';
  end if;
  if coalesce(_punctuality, 0) not between 1 and 5
    or coalesce(_content_delivery, 0) not between 1 and 5
    or coalesce(_student_treatment, 0) not between 1 and 5
    or coalesce(_communication_support, 0) not between 1 and 5
    or coalesce(_overall_rating, 0) not between 1 and 5 then
    raise exception 'All evaluation ratings must be between 1 and 5.';
  end if;
  if _comments is not null and length(_comments) > 2000 then
    raise exception 'Comments must be no more than 2000 characters.';
  end if;
  if not public.facilitator_evaluation_is_eligible(
    _period_id, student_id, _facilitator_id, _unit_id
  ) then
    raise exception 'This facilitator evaluation is no longer available to you.';
  end if;

  insert into public.facilitator_evaluation_responses (
    period_id, student_id, facilitator_id, unit_id, punctuality, content_delivery,
    student_treatment, communication_support, overall_rating, comments
  ) values (
    _period_id, student_id, _facilitator_id, _unit_id, _punctuality, _content_delivery,
    _student_treatment, _communication_support, _overall_rating,
    nullif(btrim(_comments), '')
  )
  returning id into response_id;
  return response_id;
end;
$$;
revoke all on function public.submit_my_facilitator_evaluation(
  uuid, uuid, uuid, smallint, smallint, smallint, smallint, smallint, text
) from public, anon;
grant execute on function public.submit_my_facilitator_evaluation(
  uuid, uuid, uuid, smallint, smallint, smallint, smallint, smallint, text
) to authenticated;

create or replace function public.get_facilitator_evaluation_results()
returns table (
  response_id uuid,
  period_id uuid,
  academic_year text,
  term_label text,
  student_name text,
  student_email text,
  facilitator_name text,
  unit_title text,
  punctuality smallint,
  content_delivery smallint,
  student_treatment smallint,
  communication_support smallint,
  overall_rating smallint,
  comments text,
  submitted_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.can_view_facilitator_evaluations() then
    raise exception 'You are not allowed to view facilitator evaluations.';
  end if;

  return query
  select response.id, response.period_id, academic_year.name, period.term_label,
    concat_ws(' ', student.first_name, student.middle_name, student.last_name),
    student.email,
    coalesce(nullif(btrim(profile.full_name), ''), 'Assigned facilitator'),
    unit.title, response.punctuality, response.content_delivery,
    response.student_treatment, response.communication_support,
    response.overall_rating, response.comments, response.submitted_at
  from public.facilitator_evaluation_responses response
  join public.facilitator_evaluation_periods period on period.id = response.period_id
  join public.academic_years academic_year on academic_year.id = period.academic_year_id
  join public.students student on student.id = response.student_id
  join public.course_units unit on unit.id = response.unit_id
  left join public.profiles profile on profile.id = response.facilitator_id
  order by response.submitted_at desc;
end;
$$;
revoke all on function public.get_facilitator_evaluation_results() from public, anon;
grant execute on function public.get_facilitator_evaluation_results() to authenticated;

create or replace function public.notify_facilitator_evaluation_submitted()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  student_name text;
  recipient_id uuid;
begin
  select concat_ws(' ', first_name, last_name) into student_name
  from public.students where id = new.student_id;

  for recipient_id in
    select roles.user_id
    from public.user_roles roles
    where roles.role = 'super_admin'
    union
    select viewer.user_id
    from public.facilitator_evaluation_viewers viewer
  loop
    insert into public.notifications(user_id, title, body, category)
    values (
      recipient_id,
      'Facilitator evaluation submitted',
      student_name || ' submitted a facilitator evaluation.',
      'facilitator_evaluation'
    );
  end loop;
  return new;
end;
$$;
create trigger facilitator_evaluation_submission_notification
  after insert on public.facilitator_evaluation_responses
  for each row execute function public.notify_facilitator_evaluation_submitted();

comment on table public.facilitator_evaluation_responses is
  'Named student evaluations; only Super Admins and explicitly allowlisted staff can read responses.';
comment on column public.facilitator_evaluation_responses.punctuality is
  'Student rating for facilitator punctuality, from 1 to 5.';
comment on column public.facilitator_evaluation_responses.content_delivery is
  'Student rating for clarity and delivery of learning content, from 1 to 5.';
comment on column public.facilitator_evaluation_responses.student_treatment is
  'Student rating for respectful and fair treatment, from 1 to 5.';
comment on column public.facilitator_evaluation_responses.communication_support is
  'Student rating for communication and learner support, from 1 to 5.';
comment on column public.facilitator_evaluation_responses.overall_rating is
  'Student overall facilitator rating, from 1 to 5.';
