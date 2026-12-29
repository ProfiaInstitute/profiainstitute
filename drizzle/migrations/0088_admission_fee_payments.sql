create table public.admission_fee_payments (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications(id) on delete restrict,
  reference text not null unique,
  amount numeric(12,2) not null default 1000 check (amount = 1000),
  payer_phone text not null,
  status text not null default 'pending'
    check (status in ('pending', 'confirmed', 'failed')),
  provider_reference text,
  provider_checkout_id text,
  raw jsonb not null default '{}'::jsonb,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index admission_fee_payments_one_pending_per_application_idx
  on public.admission_fee_payments(application_id)
  where status = 'pending';
create index admission_fee_payments_application_status_idx
  on public.admission_fee_payments(application_id, status, created_at desc);

create trigger admission_fee_payments_updated_at
before update on public.admission_fee_payments
for each row execute function public.touch_updated_at();

alter table public.admission_fee_payments enable row level security;
revoke all on public.admission_fee_payments from public, anon, authenticated;
grant all on public.admission_fee_payments to service_role;

create or replace function public.check_application_status(_number text, _contact text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
begin
  select
    a.id as application_id,
    a.upload_token,
    a.application_number,
    a.status,
    a.created_at,
    a.admin_message,
    a.study_mode,
    c.title as course,
    i.name as intake,
    a.first_name,
    exists (
      select 1
      from public.admission_fee_payments payment
      where payment.application_id = a.id and payment.status = 'confirmed'
    ) as admission_fee_paid,
    (
      select payment.status
      from public.admission_fee_payments payment
      where payment.application_id = a.id
      order by payment.created_at desc
      limit 1
    ) as admission_fee_status
  into r
  from public.applications a
  left join public.courses c on c.id = a.course_id
  left join public.intakes i on i.id = a.intake_id
  where upper(a.application_number) = upper(trim(_number))
    and (
      lower(a.email) = lower(trim(_contact))
      or (
        length(regexp_replace(_contact, '\D', '', 'g')) >= 9
        and regexp_replace(a.phone, '\D', '', 'g') =
          regexp_replace(_contact, '\D', '', 'g')
      )
    );
  if not found then return null; end if;
  return to_jsonb(r);
end $$;

grant execute on function public.check_application_status(text, text) to anon, authenticated;

create or replace function public.enroll_application(_application_id uuid)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  a public.applications;
  sid uuid;
  email_matches int;
  v_enrollment_id uuid;
  v_level_fee numeric(12,2);
begin
  if auth.uid() is not null and not public.has_any_role(
    auth.uid(),
    array['super_admin','admissions_admin','academic_admin']::public.app_role[]
  ) then
    raise exception 'Forbidden';
  end if;
  select * into a from public.applications where id = _application_id for update;
  if not found then raise exception 'Not found'; end if;
  if a.course_id is not null and (a.level_id is null or not exists (
    select 1 from public.course_levels where id = a.level_id and course_id = a.course_id
  )) then
    raise exception 'The application has no valid course level. Update the application before enrolling.';
  end if;
  perform pg_advisory_xact_lock(hashtext(lower(a.email)));

  select id into sid from public.students where application_id = a.id for update;
  if sid is null then
    select count(*) into email_matches from public.students where lower(email) = lower(a.email);
    if email_matches > 1 then
      raise exception 'Multiple student records match this application email. Resolve the duplicate records before enrollment.';
    elsif email_matches = 1 then
      select id into sid from public.students where lower(email) = lower(a.email) for update;
    end if;
  end if;

  if sid is null then
    insert into public.students(
      student_number, application_id, first_name, middle_name, last_name, email, phone,
      alt_phone, national_id, date_of_birth, gender, county, town, address, course_id,
      level_id, intake_id, study_mode, current_semester
    )
    values (
      public.next_student_number(), a.id, a.first_name, a.middle_name, a.last_name,
      a.email, a.phone, a.alt_phone, a.national_id, a.date_of_birth, a.gender, a.county,
      a.town, a.address, a.course_id, a.level_id, a.intake_id, a.study_mode, 'Semester 1'
    )
    returning id into sid;
  else
    update public.students set
      application_id = coalesce(application_id, a.id),
      first_name = a.first_name,
      middle_name = coalesce(a.middle_name, middle_name),
      last_name = a.last_name,
      phone = a.phone,
      alt_phone = coalesce(a.alt_phone, alt_phone),
      national_id = coalesce(a.national_id, national_id),
      date_of_birth = coalesce(a.date_of_birth, date_of_birth),
      gender = coalesce(a.gender, gender),
      county = coalesce(a.county, county),
      town = coalesce(a.town, town),
      address = coalesce(a.address, address),
      course_id = coalesce(a.course_id, course_id),
      level_id = coalesce(a.level_id, level_id),
      intake_id = coalesce(a.intake_id, intake_id),
      study_mode = a.study_mode,
      current_semester = coalesce(current_semester, 'Semester 1')
    where id = sid;
  end if;

  if a.course_id is not null then
    if a.study_mode <> 'online' then
      select id into v_enrollment_id
        from public.enrollments
       where application_id = a.id
       order by created_at desc, id desc
       limit 1
       for update;
      if v_enrollment_id is null then
        select id into v_enrollment_id
          from public.enrollments
         where student_id = sid
           and course_id = a.course_id
           and intake_id is not distinct from a.intake_id
           and status = 'active'
           and application_id is null
         order by created_at desc, id desc
         limit 1
         for update;
      end if;
      if v_enrollment_id is null then
        insert into public.enrollments(student_id, application_id, course_id, level_id, intake_id)
        values (sid, a.id, a.course_id, a.level_id, a.intake_id)
        returning id into v_enrollment_id;
      else
        update public.enrollments
           set application_id = a.id, level_id = a.level_id
         where id = v_enrollment_id;
      end if;
    end if;

    if a.study_mode = 'online' then
      select total_fee into v_level_fee from public.course_levels where id = a.level_id;
      insert into public.online_course_enrollments(
        student_id, course_id, tuition_fee, certificate_fee, exam_fee
      )
      select
        sid,
        c.id,
        coalesce(v_level_fee, c.fees, 0),
        c.online_certificate_fee,
        c.online_exam_fee
      from public.courses c
      where c.id = a.course_id and c.available_online
      on conflict (student_id, course_id) do nothing;
    end if;
  end if;

  update public.applications
     set status = 'enrolled'
   where id = a.id and status <> 'enrolled';
  return sid;
end $$;

grant execute on function public.enroll_application(uuid) to authenticated;

create or replace function public.enroll_application_after_admission_payment()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status = 'confirmed' and old.status is distinct from new.status then
    perform public.enroll_application(new.application_id);
  end if;
  return new;
end $$;

create trigger admission_fee_payment_enroll_application
after update of status on public.admission_fee_payments
for each row execute function public.enroll_application_after_admission_payment();
