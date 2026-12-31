alter table public.academic_terms
  add column semester_number smallint
    check (semester_number is null or semester_number between 1 and 3);

with mapped_terms as (
  select
    id,
    academic_year_id,
    case
      when lower(btrim(name)) ~ '^(semester|term)[[:space:]]*(1|first|one)$' then 1
      when lower(btrim(name)) ~ '^(semester|term)[[:space:]]*(2|second|two)$' then 2
      when lower(btrim(name)) ~ '^(semester|term)[[:space:]]*(3|third|three)$' then 3
    end as semester_number
  from public.academic_terms
),
unique_terms as (
  select
    id,
    semester_number,
    count(*) over (partition by academic_year_id, semester_number) as match_count
  from mapped_terms
  where semester_number is not null
)
update public.academic_terms term
set semester_number = mapped.semester_number
from unique_terms mapped
where term.id = mapped.id
  and term.semester_number is null
  and mapped.match_count = 1;

create unique index academic_terms_semester_number_per_year_idx
  on public.academic_terms (academic_year_id, semester_number)
  where semester_number is not null;

create table public.student_semester_registrations (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students(id) on delete cascade,
  academic_term_id uuid not null references public.academic_terms(id) on delete restrict,
  semester_number smallint not null check (semester_number between 1 and 3),
  term_name text not null,
  academic_year_name text not null,
  registered_at timestamptz not null default now(),
  unique (student_id, academic_term_id)
);

create index student_semester_registrations_term_idx
  on public.student_semester_registrations (academic_term_id, registered_at desc);
create index student_semester_registrations_student_idx
  on public.student_semester_registrations (student_id, registered_at desc);

alter table public.student_semester_registrations enable row level security;
grant select on public.student_semester_registrations to authenticated;
grant all on public.student_semester_registrations to service_role;

create policy student_semester_registrations_read
  on public.student_semester_registrations
  for select to authenticated
  using (
    exists (
      select 1
      from public.students student
      where student.id = student_semester_registrations.student_id
        and student.user_id = auth.uid()
    )
    or public.has_any_role(
      auth.uid(),
      array['super_admin', 'academic_admin', 'admissions_admin']::public.app_role[]
    )
  );

create or replace function public.save_academic_term_with_semester(
  _term_id uuid,
  _academic_year_id uuid,
  _name text,
  _starts_on date,
  _ends_on date,
  _is_current boolean,
  _semester_number smallint
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  saved_term_id uuid;
begin
  if _semester_number is null or _semester_number not between 1 and 3 then
    raise exception 'Choose Semester 1, Semester 2, or Semester 3.';
  end if;

  saved_term_id := public.save_academic_term(
    _term_id,
    _academic_year_id,
    _name,
    _starts_on,
    _ends_on,
    _is_current
  );

  update public.academic_terms
  set semester_number = _semester_number
  where id = saved_term_id;

  return saved_term_id;
end;
$$;
revoke all on function public.save_academic_term_with_semester(
  uuid, uuid, text, date, date, boolean, smallint
) from public, anon;
grant execute on function public.save_academic_term_with_semester(
  uuid, uuid, text, date, date, boolean, smallint
) to authenticated;

create or replace function public.register_for_current_semester()
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  active_student_id uuid;
  active_term record;
  registration_id uuid;
  school_date date := timezone('Africa/Nairobi', now())::date;
begin
  if auth.uid() is null then
    raise exception 'Sign in with an active student account to register for a semester.';
  end if;

  select student.id
    into active_student_id
  from public.students student
  where student.user_id = auth.uid()
    and student.status = 'active'
  for update;
  if active_student_id is null then
    raise exception 'An active student record is required to register for a semester.';
  end if;

  select term.id, term.name, term.semester_number, year.name as academic_year_name
    into active_term
  from public.academic_terms term
  join public.academic_years year on year.id = term.academic_year_id
  where term.is_current
    and term.semester_number between 1 and 3
    and school_date between term.starts_on and term.ends_on
  for share of term;
  if not found then
    raise exception 'There is no current semester open for registration.';
  end if;

  insert into public.student_semester_registrations (
    student_id,
    academic_term_id,
    semester_number,
    term_name,
    academic_year_name
  )
  values (
    active_student_id,
    active_term.id,
    active_term.semester_number,
    active_term.name,
    active_term.academic_year_name
  )
  on conflict (student_id, academic_term_id) do nothing
  returning id into registration_id;

  if registration_id is null then
    select id into registration_id
    from public.student_semester_registrations
    where student_id = active_student_id
      and academic_term_id = active_term.id;
  end if;

  return registration_id;
end;
$$;
revoke all on function public.register_for_current_semester() from public, anon;
grant execute on function public.register_for_current_semester() to authenticated;

create or replace function public.get_academic_term_registration_counts()
returns table (academic_term_id uuid, registration_count bigint)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null or not public.has_any_role(
    auth.uid(),
    array['super_admin', 'academic_admin', 'admissions_admin']::public.app_role[]
  ) then
    raise exception 'Academic administrator access is required to view semester registrations.';
  end if;

  return query
  select registration.academic_term_id, count(*)::bigint
  from public.student_semester_registrations registration
  group by registration.academic_term_id;
end;
$$;
revoke all on function public.get_academic_term_registration_counts() from public, anon;
grant execute on function public.get_academic_term_registration_counts() to authenticated;
