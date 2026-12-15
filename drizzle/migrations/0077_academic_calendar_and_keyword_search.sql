alter table public.academic_years
  add column starts_on date,
  add column ends_on date,
  add constraint academic_years_dates_valid
    check (starts_on is null or ends_on is null or ends_on >= starts_on);

create table public.academic_terms (
  id uuid primary key default gen_random_uuid(),
  academic_year_id uuid not null references public.academic_years(id) on delete restrict,
  name text not null check (length(btrim(name)) between 1 and 80),
  starts_on date not null,
  ends_on date not null,
  is_current boolean not null default false,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint academic_terms_dates_valid check (ends_on >= starts_on)
);

create unique index academic_terms_name_per_year_idx
  on public.academic_terms (academic_year_id, lower(btrim(name)));
create unique index academic_terms_one_current_idx
  on public.academic_terms (is_current) where is_current;
create index academic_terms_dates_idx on public.academic_terms (starts_on, ends_on);

alter table public.academic_terms enable row level security;
grant select on public.academic_terms to authenticated;
grant all on public.academic_terms to service_role;

create policy academic_terms_read on public.academic_terms
  for select to authenticated using (true);

create or replace function public.validate_academic_term_dates()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  year_starts_on date;
  year_ends_on date;
begin
  select starts_on, ends_on into year_starts_on, year_ends_on
  from public.academic_years where id = new.academic_year_id;
  if not found then
    raise exception 'Select an existing academic year.';
  end if;
  if year_starts_on is not null and new.starts_on < year_starts_on then
    raise exception 'The term cannot start before its academic year.';
  end if;
  if year_ends_on is not null and new.ends_on > year_ends_on then
    raise exception 'The term cannot end after its academic year.';
  end if;
  return new;
end;
$$;

create trigger academic_terms_validate_dates
  before insert or update of academic_year_id, starts_on, ends_on
  on public.academic_terms
  for each row execute function public.validate_academic_term_dates();
create trigger academic_terms_updated_at
  before update on public.academic_terms
  for each row execute function public.touch_updated_at();

create or replace function public.validate_academic_year_term_dates()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if exists (
    select 1 from public.academic_terms term
    where term.academic_year_id = new.id
      and (
        (new.starts_on is not null and term.starts_on < new.starts_on)
        or (new.ends_on is not null and term.ends_on > new.ends_on)
      )
  ) then
    raise exception 'The academic year date range cannot exclude an existing term.';
  end if;
  return new;
end;
$$;

create trigger academic_years_validate_term_dates
  before update of starts_on, ends_on on public.academic_years
  for each row execute function public.validate_academic_year_term_dates();

create or replace function public.save_academic_year(
  _year_id uuid,
  _name text,
  _starts_on date,
  _ends_on date,
  _is_current boolean
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  academic_year_id uuid;
  year_name text := btrim(_name);
begin
  if not public.has_any_role(
    auth.uid(),
    array['super_admin', 'academic_admin']::public.app_role[]
  ) then
    raise exception 'Only academic administrators can manage academic years.';
  end if;
  if year_name is null
    or length(year_name) not between 1 and 40
    or position(E'\r' in year_name) > 0
    or position(E'\n' in year_name) > 0 then
    raise exception 'Enter an academic year name of 1 to 40 characters.';
  end if;
  if _starts_on is not null and _ends_on is not null and _ends_on < _starts_on then
    raise exception 'The academic year end date must be on or after its start date.';
  end if;
  if _is_current then
    update public.academic_years set is_current = false
    where is_current and (_year_id is null or id <> _year_id);
  end if;

  if _year_id is null then
    insert into public.academic_years (name, starts_on, ends_on, is_current)
    values (year_name, _starts_on, _ends_on, _is_current)
    returning id into academic_year_id;
  else
    update public.academic_years set
      name = year_name,
      starts_on = _starts_on,
      ends_on = _ends_on,
      is_current = _is_current
    where id = _year_id
    returning id into academic_year_id;
    if not found then
      raise exception 'The selected academic year no longer exists.';
    end if;
  end if;
  return academic_year_id;
end;
$$;
revoke all on function public.save_academic_year(uuid, text, date, date, boolean) from public, anon;
grant execute on function public.save_academic_year(uuid, text, date, date, boolean)
  to authenticated;

create or replace function public.save_academic_term(
  _term_id uuid,
  _academic_year_id uuid,
  _name text,
  _starts_on date,
  _ends_on date,
  _is_current boolean
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  term_id uuid;
  term_name text := btrim(_name);
  year_starts_on date;
  year_ends_on date;
begin
  if not public.has_any_role(
    auth.uid(),
    array['super_admin', 'academic_admin']::public.app_role[]
  ) then
    raise exception 'Only academic administrators can manage academic terms.';
  end if;
  if term_name is null
    or length(term_name) not between 1 and 80
    or position(E'\r' in term_name) > 0
    or position(E'\n' in term_name) > 0 then
    raise exception 'Enter a term name of 1 to 80 characters.';
  end if;
  if _starts_on is null or _ends_on is null or _ends_on < _starts_on then
    raise exception 'Enter valid term start and end dates.';
  end if;

  select starts_on, ends_on into year_starts_on, year_ends_on
  from public.academic_years where id = _academic_year_id;
  if not found then
    raise exception 'Select an existing academic year.';
  end if;
  if year_starts_on is not null and _starts_on < year_starts_on then
    raise exception 'The term cannot start before its academic year.';
  end if;
  if year_ends_on is not null and _ends_on > year_ends_on then
    raise exception 'The term cannot end after its academic year.';
  end if;

  if _is_current then
    update public.academic_terms set is_current = false
    where is_current and (_term_id is null or id <> _term_id);
  end if;

  if _term_id is null then
    insert into public.academic_terms (
      academic_year_id, name, starts_on, ends_on, is_current
    ) values (
      _academic_year_id, term_name, _starts_on, _ends_on, _is_current
    )
    returning id into term_id;
  else
    update public.academic_terms set
      academic_year_id = _academic_year_id,
      name = term_name,
      starts_on = _starts_on,
      ends_on = _ends_on,
      is_current = _is_current
    where id = _term_id
    returning id into term_id;
    if not found then
      raise exception 'The selected academic term no longer exists.';
    end if;
  end if;
  return term_id;
end;
$$;
revoke all on function public.save_academic_term(uuid, uuid, text, date, date, boolean)
  from public, anon;
grant execute on function public.save_academic_term(uuid, uuid, text, date, date, boolean)
  to authenticated;

alter table public.facilitator_evaluation_periods
  add column academic_term_id uuid references public.academic_terms(id) on delete restrict;

create or replace function public.validate_facilitator_evaluation_term()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  configured_year_id uuid;
  configured_term_name text;
begin
  if new.academic_term_id is null then
    return new;
  end if;
  select academic_year_id, name
    into configured_year_id, configured_term_name
  from public.academic_terms
  where id = new.academic_term_id;
  if not found then
    raise exception 'Select an existing configured academic term.';
  end if;
  if new.academic_year_id is distinct from configured_year_id
    or lower(btrim(new.term_label)) is distinct from lower(btrim(configured_term_name)) then
    raise exception 'The evaluation period must match its configured academic term.';
  end if;
  return new;
end;
$$;

create trigger facilitator_evaluation_period_term_valid
  before insert or update of academic_term_id, academic_year_id, term_label
  on public.facilitator_evaluation_periods
  for each row execute function public.validate_facilitator_evaluation_term();

create or replace function public.search_admin_records(_keyword text)
returns table (
  kind text,
  record_id uuid,
  title text,
  subtitle text,
  section text
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  normalized_keyword text := lower(regexp_replace(btrim(_keyword), '\s+', ' ', 'g'));
  search_terms text[];
begin
  if not public.has_any_role(
    auth.uid(),
    array['super_admin', 'admissions_admin', 'academic_admin', 'content_admin']::public.app_role[]
  ) then
    raise exception 'Staff dashboard access is required.';
  end if;
  if normalized_keyword is null
    or length(normalized_keyword) > 100
    or length(regexp_replace(normalized_keyword, '[^[:alnum:]]', '', 'g')) < 3 then
    raise exception 'Enter a keyword with at least three letters or numbers.';
  end if;
  search_terms := regexp_split_to_array(normalized_keyword, '\s+');
  if cardinality(search_terms) > 8 or exists (
    select 1 from unnest(search_terms) term where length(term) < 2
  ) then
    raise exception 'Search with up to eight complete keywords.';
  end if;

  return query
  with candidates as (
    select 'student'::text as kind, student.id as record_id,
      concat_ws(' ', student.first_name, student.middle_name, student.last_name) as title,
      concat_ws(' · ', student.student_number, student.email, course.title) as subtitle,
      'students'::text as section,
      concat_ws(' ', student.first_name, student.middle_name, student.last_name,
        student.student_number, student.email, student.phone, course.title) as search_text
    from public.students student
    left join public.courses course on course.id = student.course_id
    where public.has_any_role(auth.uid(),
      array['super_admin', 'admissions_admin', 'academic_admin']::public.app_role[])

    union all

    select 'application', application.id,
      concat_ws(' ', application.first_name, application.middle_name, application.last_name),
      concat_ws(' · ', application.application_number, application.email, application.status::text),
      'applications',
      concat_ws(' ', application.first_name, application.middle_name, application.last_name,
        application.application_number, application.email, application.phone, application.status::text,
        course.title, intake.name)
    from public.applications application
    left join public.courses course on course.id = application.course_id
    left join public.intakes intake on intake.id = application.intake_id
    where public.has_any_role(auth.uid(),
      array['super_admin', 'admissions_admin']::public.app_role[])

    union all

    select 'course', course.id, course.title,
      concat_ws(' · ', course.course_code, course.duration, course.study_mode::text),
      'courses',
      concat_ws(' ', course.title, course.course_code, course.slug, course.description)
    from public.courses course
    where public.has_any_role(auth.uid(),
      array['super_admin', 'academic_admin']::public.app_role[])

    union all

    select 'course_unit', unit.id, unit.title,
      concat_ws(' · ', unit.code, course.title, unit.semester),
      'academics',
      concat_ws(' ', unit.title, unit.code, unit.semester, course.title, course.course_code)
    from public.course_units unit
    join public.courses course on course.id = unit.course_id
    where public.has_any_role(auth.uid(),
      array['super_admin', 'academic_admin']::public.app_role[])

    union all

    select 'academic_year', year.id, year.name,
      concat_ws(' · ', year.starts_on::text, year.ends_on::text,
        case when year.is_current then 'Current year' end),
      'academic-calendar',
      concat_ws(' ', year.name, year.starts_on::text, year.ends_on::text)
    from public.academic_years year
    where public.has_any_role(auth.uid(),
      array['super_admin', 'academic_admin']::public.app_role[])

    union all

    select 'academic_term', term.id, term.name,
      concat_ws(' · ', year.name, term.starts_on::text, term.ends_on::text,
        case when term.is_current then 'Current term' end),
      'academic-calendar',
      concat_ws(' ', term.name, year.name, term.starts_on::text, term.ends_on::text)
    from public.academic_terms term
    join public.academic_years year on year.id = term.academic_year_id
    where public.has_any_role(auth.uid(),
      array['super_admin', 'academic_admin']::public.app_role[])

    union all

    select 'intake', intake.id, intake.name,
      concat_ws(' · ', intake.start_date::text, intake.end_date::text,
        case when intake.is_open then 'Open' else 'Closed' end),
      'admissions',
      concat_ws(' ', intake.name, intake.notes, intake.start_date::text, intake.end_date::text)
    from public.intakes intake
    where public.has_any_role(auth.uid(),
      array['super_admin', 'admissions_admin', 'academic_admin']::public.app_role[])

    union all

    select 'staff', profile.id, coalesce(nullif(btrim(profile.full_name), ''), profile.email),
      concat_ws(' · ', profile.email, role_list.roles),
      'staff',
      concat_ws(' ', profile.full_name, profile.email, profile.phone, role_list.roles)
    from public.profiles profile
    join lateral (
      select string_agg(distinct role.role::text, ' ') as roles
      from public.user_roles role
      where role.user_id = profile.id and role.role::text <> 'student'
    ) role_list on role_list.roles is not null
    where public.has_any_role(auth.uid(), array['super_admin']::public.app_role[])

    union all

    select 'fee', fee.id, 'Fee: ' || fee.description,
      concat_ws(' · ', student.student_number,
        concat_ws(' ', student.first_name, student.last_name), fee.academic_year, fee.due_date::text),
      'fees',
      concat_ws(' ', fee.description, fee.academic_year, fee.amount::text, fee.due_date::text,
        student.student_number, student.first_name, student.middle_name, student.last_name, student.email)
    from public.fees fee
    join public.students student on student.id = fee.student_id
    where public.has_any_role(auth.uid(), array['super_admin']::public.app_role[])

    union all

    select 'payment', payment.id, 'Payment ' || coalesce(payment.reference, payment.id::text),
      concat_ws(' · ', student.student_number,
        concat_ws(' ', student.first_name, student.last_name), payment.method, payment.status,
        payment.paid_at::date::text),
      'fees',
      concat_ws(' ', payment.reference, payment.provider, payment.method, payment.status,
        payment.amount::text, payment.paid_at::text, student.student_number,
        student.first_name, student.middle_name, student.last_name, student.email)
    from public.payments payment
    join public.students student on student.id = payment.student_id
    where public.has_any_role(auth.uid(), array['super_admin']::public.app_role[])

    union all

    select 'result', result.id, result.unit_name,
      concat_ws(' · ', student.student_number,
        concat_ws(' ', student.first_name, student.last_name),
        result.academic_year, result.semester, result.grade),
      'results',
      concat_ws(' ', result.unit_name, result.academic_year, result.semester,
        result.grade, result.score::text, student.student_number, student.first_name,
        student.middle_name, student.last_name)
    from public.results result
    join public.students student on student.id = result.student_id
    where public.has_any_role(auth.uid(),
      array['super_admin', 'academic_admin']::public.app_role[])

    union all

    select 'inventory_item', item.id, item.name,
      concat_ws(' · ', item.serial_number, item.barcode_value, item.status, item.location),
      'inventory',
      concat_ws(' ', item.name, item.description, item.brand, item.model, item.serial_number,
        item.barcode_value, item.status, item.location, item.assigned_to, category.name)
    from public.inventory_items item
    join public.inventory_categories category on category.id = item.category_id
    where public.has_any_role(auth.uid(), array['super_admin']::public.app_role[])

    union all

    select 'inventory_requisition', requisition.id, requisition.requested_item,
      concat_ws(' · ', requisition.requester_name, requisition.department, requisition.status),
      'inventory',
      concat_ws(' ', requisition.requested_item, requisition.requester_name,
        requisition.department, requisition.purpose, requisition.status, category.name)
    from public.inventory_requisitions requisition
    join public.inventory_categories category on category.id = requisition.category_id
    where public.has_any_role(auth.uid(), array['super_admin']::public.app_role[])

    union all

    select 'inventory_movement', movement.id, movement.item_name,
      concat_ws(' · ', movement.serial_number, movement.counterparty_name,
        movement.department, movement.event_type, movement.created_at::date::text),
      'inventory',
      concat_ws(' ', movement.item_name, movement.serial_number, movement.barcode_value,
        movement.counterparty_name, movement.department, movement.event_type, movement.notes)
    from public.inventory_movements movement
    where public.has_any_role(auth.uid(), array['super_admin']::public.app_role[])

    union all

    select 'employee', employee.id,
      concat_ws(' ', employee.first_name, employee.middle_name, employee.last_name),
      concat_ws(' · ', employee.employee_number, employee.job_title,
        employee.department, employee.status),
      'hr',
      concat_ws(' ', employee.employee_number, employee.first_name, employee.middle_name,
        employee.last_name, employee.email, employee.phone, employee.job_title,
        employee.department, employee.employment_type, employee.status)
    from public.hr_employees employee
    where public.has_any_role(auth.uid(), array['super_admin']::public.app_role[])

    union all

    select 'hr_candidate', candidate.id,
      concat_ws(' ', candidate.first_name, candidate.last_name),
      concat_ws(' · ', candidate.position, candidate.department, candidate.stage, candidate.email),
      'hr',
      concat_ws(' ', candidate.first_name, candidate.last_name, candidate.email, candidate.phone,
        candidate.position, candidate.department, candidate.stage, candidate.source, candidate.notes)
    from public.hr_candidates candidate
    where public.has_any_role(auth.uid(), array['super_admin']::public.app_role[])

    union all

    select 'hr_leave', leave_request.id,
      concat_ws(' ', employee.first_name, employee.last_name) || ' leave',
      concat_ws(' · ', leave_request.leave_type, leave_request.start_date::text,
        leave_request.end_date::text, leave_request.status),
      'hr',
      concat_ws(' ', employee.employee_number, employee.first_name, employee.last_name,
        leave_request.leave_type, leave_request.start_date::text, leave_request.end_date::text,
        leave_request.status, leave_request.reason)
    from public.hr_leave_requests leave_request
    join public.hr_employees employee on employee.id = leave_request.employee_id
    where public.has_any_role(auth.uid(), array['super_admin']::public.app_role[])

    union all

    select 'hr_attendance', attendance.id,
      concat_ws(' ', employee.first_name, employee.last_name) || ' attendance',
      concat_ws(' · ', attendance.attendance_date::text, attendance.status),
      'hr',
      concat_ws(' ', employee.employee_number, employee.first_name, employee.last_name,
        attendance.attendance_date::text, attendance.status, attendance.notes)
    from public.hr_attendance attendance
    join public.hr_employees employee on employee.id = attendance.employee_id
    where public.has_any_role(auth.uid(), array['super_admin']::public.app_role[])

    union all

    select 'hr_review', review.id,
      concat_ws(' ', employee.first_name, employee.last_name) || ' performance review',
      concat_ws(' · ', review.review_period, review.review_date::text,
        review.rating::text || '/5', review.status),
      'hr',
      concat_ws(' ', employee.employee_number, employee.first_name, employee.last_name,
        review.review_period, review.summary, review.strengths, review.development_goals)
    from public.hr_performance_reviews review
    join public.hr_employees employee on employee.id = review.employee_id
    where public.has_any_role(auth.uid(), array['super_admin']::public.app_role[])

    union all

    select 'hr_training', training.id,
      training.course_title || ' · ' || concat_ws(' ', employee.first_name, employee.last_name),
      concat_ws(' · ', training.provider, training.status, training.starts_on::text),
      'hr',
      concat_ws(' ', training.course_title, training.provider, training.status, training.notes,
        employee.employee_number, employee.first_name, employee.last_name)
    from public.hr_training_records training
    join public.hr_employees employee on employee.id = training.employee_id
    where public.has_any_role(auth.uid(), array['super_admin']::public.app_role[])

    union all

    select 'announcement', announcement.id, announcement.title,
      concat_ws(' · ', announcement.category,
        case when announcement.published then 'Published' else 'Draft' end),
      'announcements',
      concat_ws(' ', announcement.title, announcement.body, announcement.category)
    from public.announcements announcement
    where public.has_any_role(auth.uid(),
      array['super_admin', 'content_admin']::public.app_role[])

    union all

    select 'article', article.id, article.title,
      concat_ws(' · ', article.status::text, article.slug, article.excerpt),
      'articles',
      concat_ws(' ', article.title, article.slug, article.excerpt, article.content, article.tags)
    from public.articles article
    where public.has_any_role(auth.uid(),
      array['super_admin', 'content_admin']::public.app_role[])

    union all

    select 'faq', faq.id, faq.question,
      concat_ws(' · ', faq.category, left(faq.answer, 160)),
      'faqs',
      concat_ws(' ', faq.question, faq.answer, faq.category)
    from public.faqs faq
    where public.has_any_role(auth.uid(),
      array['super_admin', 'content_admin']::public.app_role[])
  ), matching as (
    select candidate.kind, candidate.record_id, candidate.title, candidate.subtitle,
      candidate.section, candidate.search_text
    from candidates candidate
    where not exists (
      select 1
      from unnest(search_terms) term
      where position(term in lower(candidate.search_text)) = 0
    )
  ), ranked as (
    select matching.*,
      row_number() over (partition by matching.kind order by matching.title, matching.record_id) as kind_rank
    from matching
  )
  select ranked.kind, ranked.record_id, ranked.title, ranked.subtitle, ranked.section
  from ranked
  where ranked.kind_rank <= 10
  order by ranked.kind, ranked.title
  limit 60;
end;
$$;
revoke all on function public.search_admin_records(text) from public, anon;
grant execute on function public.search_admin_records(text) to authenticated;
