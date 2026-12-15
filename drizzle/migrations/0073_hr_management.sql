create sequence public.hr_employee_number_seq;

create table public.hr_employees (
  id uuid primary key default gen_random_uuid(),
  employee_number text not null unique default ('EMP-' || nextval('public.hr_employee_number_seq')::text),
  user_id uuid unique references auth.users(id) on delete set null,
  first_name text not null,
  middle_name text,
  last_name text not null,
  email text,
  phone text,
  job_title text not null,
  department text not null,
  employment_type text not null default 'unspecified'
    check (employment_type in ('unspecified', 'full_time', 'part_time', 'contract', 'temporary', 'intern')),
  status text not null default 'onboarding'
    check (status in ('onboarding', 'active', 'on_leave', 'suspended', 'exited')),
  hire_date date,
  end_date date,
  manager_employee_id uuid references public.hr_employees(id) on delete set null,
  is_leadership boolean not null default false,
  onboarding_status text not null default 'in_progress'
    check (onboarding_status in ('not_started', 'in_progress', 'completed')),
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hr_employees_dates_valid check (end_date is null or hire_date is null or end_date >= hire_date)
);

create unique index hr_employees_email_unique on public.hr_employees (lower(email));
create index hr_employees_department_idx on public.hr_employees (department);
create index hr_employees_manager_idx on public.hr_employees (manager_employee_id);

create table public.hr_documents (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees(id) on delete cascade,
  document_type text not null,
  file_name text not null,
  file_path text not null unique,
  file_size_bytes bigint not null check (file_size_bytes > 0),
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create index hr_documents_employee_idx on public.hr_documents (employee_id, created_at desc);

create table public.hr_leave_requests (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees(id) on delete cascade,
  leave_type text not null,
  start_date date not null,
  end_date date not null,
  reason text not null,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected')),
  decision_note text,
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  requested_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hr_leave_dates_valid check (end_date >= start_date)
);
create index hr_leave_requests_status_idx on public.hr_leave_requests (status, start_date);
create index hr_leave_requests_employee_idx on public.hr_leave_requests (employee_id, start_date desc);

create table public.hr_attendance (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees(id) on delete cascade,
  attendance_date date not null,
  status text not null default 'present'
    check (status in ('present', 'absent', 'remote', 'leave')),
  check_in_at timestamptz,
  check_out_at timestamptz,
  notes text,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hr_attendance_times_valid check (
    check_out_at is null or check_in_at is null or check_out_at >= check_in_at
  ),
  unique (employee_id, attendance_date)
);
create index hr_attendance_date_idx on public.hr_attendance (attendance_date desc);

create table public.hr_candidates (
  id uuid primary key default gen_random_uuid(),
  first_name text not null,
  last_name text not null,
  email text not null,
  phone text,
  position text not null,
  department text,
  stage text not null default 'applied'
    check (stage in ('applied', 'screening', 'interview', 'offer', 'rejected', 'hired')),
  source text,
  notes text,
  hired_employee_id uuid unique references public.hr_employees(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index hr_candidates_stage_idx on public.hr_candidates (stage, created_at desc);

create table public.hr_performance_reviews (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees(id) on delete cascade,
  review_period text not null,
  review_date date not null default current_date,
  rating smallint not null check (rating between 1 and 5),
  reviewer_id uuid references auth.users(id) on delete set null default auth.uid(),
  summary text not null,
  strengths text,
  development_goals text,
  status text not null default 'draft' check (status in ('draft', 'final')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index hr_performance_employee_idx
  on public.hr_performance_reviews (employee_id, review_date desc);

create table public.hr_training_records (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references public.hr_employees(id) on delete cascade,
  course_title text not null,
  provider text,
  starts_on date,
  completed_on date,
  expires_on date,
  status text not null default 'planned'
    check (status in ('planned', 'completed', 'cancelled')),
  notes text,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hr_training_dates_valid check (
    completed_on is null or starts_on is null or completed_on >= starts_on
  )
);
create index hr_training_employee_idx on public.hr_training_records (employee_id, starts_on desc);

create or replace function public.prevent_hr_reporting_cycle()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.manager_employee_id is null then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtextextended('hr_reporting_hierarchy', 0));

  if new.manager_employee_id = new.id then
    raise exception 'An employee cannot report to themselves.';
  end if;

  if exists (
    with recursive reporting_chain(employee_id, manager_employee_id, visited) as (
      select employee.id, employee.manager_employee_id, array[employee.id]
      from public.hr_employees employee
      where employee.id = new.manager_employee_id
      union all
      select manager.id, manager.manager_employee_id, chain.visited || manager.id
      from public.hr_employees manager
      join reporting_chain chain on manager.id = chain.manager_employee_id
      where not manager.id = any(chain.visited)
    )
    select 1 from reporting_chain where employee_id = new.id
  ) then
    raise exception 'The reporting relationship would create a cycle.';
  end if;

  return new;
end;
$$;

create trigger hr_employees_reporting_cycle
before insert or update of manager_employee_id on public.hr_employees
for each row execute function public.prevent_hr_reporting_cycle();

create trigger hr_employees_updated_at
before update on public.hr_employees
for each row execute function public.touch_updated_at();
create trigger hr_leave_requests_updated_at
before update on public.hr_leave_requests
for each row execute function public.touch_updated_at();
create trigger hr_attendance_updated_at
before update on public.hr_attendance
for each row execute function public.touch_updated_at();
create trigger hr_candidates_updated_at
before update on public.hr_candidates
for each row execute function public.touch_updated_at();
create trigger hr_performance_reviews_updated_at
before update on public.hr_performance_reviews
for each row execute function public.touch_updated_at();
create trigger hr_training_records_updated_at
before update on public.hr_training_records
for each row execute function public.touch_updated_at();

create or replace function public.audit_hr_change()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  changed_row jsonb;
begin
  changed_row := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (
    auth.uid(),
    left('hr_' || lower(tg_op), 60),
    left(tg_table_name, 60),
    left(coalesce(changed_row ->> 'id', changed_row ->> 'key'), 80),
    jsonb_build_object('operation', lower(tg_op))
  );
  return coalesce(new, old);
end;
$$;

create or replace function public.sync_hr_employee_from_account(_user_id uuid)
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  account auth.users%rowtype;
  profile public.profiles%rowtype;
  full_name text;
  email_address text;
  first_name text;
  last_name text;
  job_title text;
  department text;
  employee_status text;
begin
  if not exists (
    select 1 from public.user_roles
    where user_id = _user_id and role <> 'student'
  ) then
    return;
  end if;

  select * into account from auth.users where id = _user_id;
  if not found then
    return;
  end if;

  select * into profile from public.profiles where id = _user_id;
  full_name := nullif(btrim(coalesce(
    profile.full_name,
    account.raw_user_meta_data ->> 'full_name',
    ''
  )), '');
  email_address := coalesce(
    nullif(btrim(account.email), ''),
    nullif(btrim(profile.email), '')
  );
  first_name := coalesce(
    nullif(split_part(full_name, ' ', 1), ''),
    nullif(btrim(account.raw_user_meta_data ->> 'first_name'), ''),
    nullif(split_part(email_address, '@', 1), ''),
    'Staff'
  );
  last_name := coalesce(
    nullif(btrim(substr(full_name, length(split_part(full_name, ' ', 1)) + 1)), ''),
    nullif(btrim(account.raw_user_meta_data ->> 'last_name'), ''),
    'Member'
  );

  select
    case
      when bool_or(role = 'super_admin') then 'Super Administrator'
      when bool_or(role = 'academic_admin') then 'Academic Administrator'
      when bool_or(role = 'admissions_admin') then 'Admissions Administrator'
      when bool_or(role = 'content_admin') then 'Content Administrator'
      when bool_or(role = 'facilitator') then 'Facilitator'
      else 'Staff Member'
    end,
    case
      when bool_or(role in ('academic_admin', 'facilitator')) then 'Academics'
      when bool_or(role = 'admissions_admin') then 'Admissions'
      when bool_or(role = 'content_admin') then 'Communications'
      else 'Administration'
    end
  into job_title, department
  from public.user_roles
  where user_id = _user_id and role <> 'student';

  employee_status := case
    when account.banned_until > now() then 'suspended'
    when account.email_confirmed_at is null then 'onboarding'
    else 'active'
  end;

  insert into public.hr_employees (
    user_id,
    first_name,
    last_name,
    email,
    phone,
    job_title,
    department,
    employment_type,
    status,
    onboarding_status
  )
  values (
    _user_id,
    first_name,
    last_name,
    email_address,
    coalesce(profile.phone, account.raw_user_meta_data ->> 'phone'),
    job_title,
    department,
    'unspecified',
    employee_status,
    case when employee_status = 'onboarding' then 'in_progress' else 'not_started' end
  )
  on conflict (user_id) do update
  set first_name = excluded.first_name,
      last_name = excluded.last_name,
      email = excluded.email,
      phone = excluded.phone,
      job_title = case
        when hr_employees.job_title in (
          'Super Administrator',
          'Academic Administrator',
          'Admissions Administrator',
          'Content Administrator',
          'Facilitator',
          'Staff Member'
        ) then excluded.job_title
        else hr_employees.job_title
      end,
      department = case
        when hr_employees.department in ('Administration', 'Academics', 'Admissions', 'Communications')
          then excluded.department
        else hr_employees.department
      end;
end;
$$;

create or replace function public.sync_hr_employee_account_trigger()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  account_id uuid;
begin
  if tg_table_schema = 'auth' or tg_table_name = 'profiles' then
    account_id := new.id;
  else
    account_id := new.user_id;
  end if;

  perform public.sync_hr_employee_from_account(account_id);
  return new;
end;
$$;

revoke all on function public.sync_hr_employee_from_account(uuid) from public, anon, authenticated;
revoke all on function public.sync_hr_employee_account_trigger() from public, anon, authenticated;

create trigger hr_sync_employee_from_role
after insert or update of role on public.user_roles
for each row execute function public.sync_hr_employee_account_trigger();
create trigger hr_sync_employee_from_profile
after insert or update of full_name, email, phone on public.profiles
for each row execute function public.sync_hr_employee_account_trigger();
create trigger hr_sync_employee_from_auth_user
after update of email, raw_user_meta_data on auth.users
for each row execute function public.sync_hr_employee_account_trigger();

do $$
declare
  staff_account record;
begin
  for staff_account in
    select distinct user_id
    from public.user_roles
    where role <> 'student'
  loop
    perform public.sync_hr_employee_from_account(staff_account.user_id);
  end loop;
end;
$$;

create trigger hr_employees_audit
after insert or update or delete on public.hr_employees
for each row execute function public.audit_hr_change();
create trigger hr_documents_audit
after insert or update or delete on public.hr_documents
for each row execute function public.audit_hr_change();
create trigger hr_leave_requests_audit
after insert or update or delete on public.hr_leave_requests
for each row execute function public.audit_hr_change();
create trigger hr_attendance_audit
after insert or update or delete on public.hr_attendance
for each row execute function public.audit_hr_change();
create trigger hr_candidates_audit
after insert or update or delete on public.hr_candidates
for each row execute function public.audit_hr_change();
create trigger hr_performance_reviews_audit
after insert or update or delete on public.hr_performance_reviews
for each row execute function public.audit_hr_change();
create trigger hr_training_records_audit
after insert or update or delete on public.hr_training_records
for each row execute function public.audit_hr_change();

alter table public.hr_employees enable row level security;
alter table public.hr_documents enable row level security;
alter table public.hr_leave_requests enable row level security;
alter table public.hr_attendance enable row level security;
alter table public.hr_candidates enable row level security;
alter table public.hr_performance_reviews enable row level security;
alter table public.hr_training_records enable row level security;

create policy hr_employees_super_admin_all on public.hr_employees
for all to authenticated
using (public.has_role(auth.uid(), 'super_admin'))
with check (public.has_role(auth.uid(), 'super_admin'));
create policy hr_documents_super_admin_all on public.hr_documents
for all to authenticated
using (public.has_role(auth.uid(), 'super_admin'))
with check (public.has_role(auth.uid(), 'super_admin'));
create policy hr_leave_requests_super_admin_all on public.hr_leave_requests
for all to authenticated
using (public.has_role(auth.uid(), 'super_admin'))
with check (public.has_role(auth.uid(), 'super_admin'));
create policy hr_attendance_super_admin_all on public.hr_attendance
for all to authenticated
using (public.has_role(auth.uid(), 'super_admin'))
with check (public.has_role(auth.uid(), 'super_admin'));
create policy hr_candidates_super_admin_all on public.hr_candidates
for all to authenticated
using (public.has_role(auth.uid(), 'super_admin'))
with check (public.has_role(auth.uid(), 'super_admin'));
create policy hr_performance_reviews_super_admin_all on public.hr_performance_reviews
for all to authenticated
using (public.has_role(auth.uid(), 'super_admin'))
with check (public.has_role(auth.uid(), 'super_admin'));
create policy hr_training_records_super_admin_all on public.hr_training_records
for all to authenticated
using (public.has_role(auth.uid(), 'super_admin'))
with check (public.has_role(auth.uid(), 'super_admin'));

revoke all on public.hr_employees, public.hr_documents, public.hr_leave_requests,
  public.hr_attendance, public.hr_candidates, public.hr_performance_reviews,
  public.hr_training_records from public, anon;
grant select, insert, update, delete on public.hr_employees, public.hr_documents,
  public.hr_leave_requests, public.hr_attendance, public.hr_candidates,
  public.hr_performance_reviews, public.hr_training_records to authenticated;
grant all on public.hr_employees, public.hr_documents, public.hr_leave_requests,
  public.hr_attendance, public.hr_candidates, public.hr_performance_reviews,
  public.hr_training_records to service_role;
grant usage, select on sequence public.hr_employee_number_seq to authenticated, service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'hr-documents',
  'hr-documents',
  false,
  10485760,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'image/jpeg',
    'image/png'
  ]
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy hr_documents_storage_read on storage.objects
for select to authenticated
using (bucket_id = 'hr-documents' and public.has_role(auth.uid(), 'super_admin'));
create policy hr_documents_storage_insert on storage.objects
for insert to authenticated
with check (bucket_id = 'hr-documents' and public.has_role(auth.uid(), 'super_admin'));
create policy hr_documents_storage_update on storage.objects
for update to authenticated
using (bucket_id = 'hr-documents' and public.has_role(auth.uid(), 'super_admin'))
with check (bucket_id = 'hr-documents' and public.has_role(auth.uid(), 'super_admin'));
create policy hr_documents_storage_delete on storage.objects
for delete to authenticated
using (bucket_id = 'hr-documents' and public.has_role(auth.uid(), 'super_admin'));

create or replace function public.hire_hr_candidate(
  _candidate_id uuid,
  _job_title text,
  _department text,
  _hire_date date
)
returns uuid
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  candidate public.hr_candidates;
  employee_id uuid;
begin
  if not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Super Admin access required.';
  end if;

  select * into candidate
  from public.hr_candidates
  where id = _candidate_id
  for update;

  if not found then
    raise exception 'Candidate not found.';
  end if;

  if candidate.stage = 'hired' then
    if candidate.hired_employee_id is not null then
      return candidate.hired_employee_id;
    end if;
    raise exception 'Candidate is already marked hired without an employee record.';
  end if;

  if candidate.stage not in ('offer', 'interview') then
    raise exception 'Move the candidate to interview or offer before hiring.';
  end if;

  if nullif(btrim(coalesce(_job_title, '')), '') is null
    or nullif(btrim(coalesce(_department, '')), '') is null
    or _hire_date is null
  then
    raise exception 'Job title, department, and hire date are required.';
  end if;

  insert into public.hr_employees (
    first_name, last_name, email, phone, job_title, department,
    status, onboarding_status, hire_date, created_by
  )
  values (
    candidate.first_name, candidate.last_name, candidate.email, candidate.phone,
    btrim(_job_title), btrim(_department), 'onboarding', 'in_progress', _hire_date, auth.uid()
  )
  returning id into employee_id;

  update public.hr_candidates
  set stage = 'hired', hired_employee_id = employee_id
  where id = candidate.id;

  return employee_id;
end;
$$;

revoke all on function public.hire_hr_candidate(uuid, text, text, date) from public, anon;
grant execute on function public.hire_hr_candidate(uuid, text, text, date) to authenticated;
