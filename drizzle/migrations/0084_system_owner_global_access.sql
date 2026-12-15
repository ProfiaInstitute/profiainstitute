create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.user_roles
    where user_id = _user_id
      and role = _role
  )
  or exists (
    select 1
    from public.user_roles
    where user_id = _user_id
      and role = 'system_owner'
  );
$$;

create or replace function public.has_any_role(_user_id uuid, _roles public.app_role[])
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.user_roles
    where user_id = _user_id
      and role = any(_roles)
  )
  or exists (
    select 1
    from public.user_roles
    where user_id = _user_id
      and role = 'system_owner'
  );
$$;

create or replace function public.get_system_owner_account_snapshot(_target_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  account_snapshot jsonb;
begin
  if auth.uid() is null or not exists (
    select 1
    from public.user_roles
    where user_id = auth.uid()
      and role = 'system_owner'
  ) then
    raise exception 'Only a System Owner can inspect another user account.';
  end if;
  if not public.staff_email_mfa_verified() then
    raise exception 'Complete staff multi-factor verification before inspecting accounts.';
  end if;
  if _target_user_id is null then
    raise exception 'Select a valid system user.';
  end if;

  select jsonb_build_object(
    'user_id', account.id,
    'email', account.email,
    'email_confirmed_at', account.email_confirmed_at,
    'created_at', account.created_at,
    'last_sign_in_at', account.last_sign_in_at,
    'status', case
      when account.banned_until > now() then 'suspended'
      when account.email_confirmed_at is null then 'pending'
      else 'active'
    end,
    'roles', (
      select coalesce(jsonb_agg(user_role.role::text order by user_role.role::text), '[]'::jsonb)
      from public.user_roles user_role
      where user_role.user_id = account.id
    ),
    'profile', case when profile.id is null then null else jsonb_build_object(
      'full_name', profile.full_name,
      'email', profile.email,
      'phone', profile.phone
    ) end,
    'student', case when student.id is null then null else jsonb_build_object(
      'student_number', student.student_number,
      'first_name', student.first_name,
      'middle_name', student.middle_name,
      'last_name', student.last_name,
      'email', student.email,
      'phone', student.phone,
      'status', student.status,
      'study_mode', student.study_mode::text,
      'current_semester', student.current_semester,
      'course', course.title
    ) end,
    'employee', case when employee.id is null then null else jsonb_build_object(
      'employee_number', employee.employee_number,
      'first_name', employee.first_name,
      'middle_name', employee.middle_name,
      'last_name', employee.last_name,
      'email', employee.email,
      'job_title', employee.job_title,
      'department', employee.department,
      'employment_type', employee.employment_type,
      'status', employee.status,
      'hire_date', employee.hire_date
    ) end
  )
    into account_snapshot
    from auth.users account
    left join public.profiles profile on profile.id = account.id
    left join public.students student on student.user_id = account.id
    left join public.courses course on course.id = student.course_id
    left join public.hr_employees employee on employee.user_id = account.id
   where account.id = _target_user_id;

  if account_snapshot is null then
    raise exception 'The selected system user was not found.';
  end if;

  perform public.log_action(
    'system_owner_account_viewed',
    'auth.users',
    _target_user_id::text,
    jsonb_build_object(
      'target_user_id', _target_user_id,
      'read_only', true,
      'viewed_at', now()
    )
  );

  return account_snapshot;
end;
$$;

revoke all on function public.get_system_owner_account_snapshot(uuid)
  from public, anon, authenticated;
grant execute on function public.get_system_owner_account_snapshot(uuid)
  to authenticated;

notify pgrst, 'reload schema';
