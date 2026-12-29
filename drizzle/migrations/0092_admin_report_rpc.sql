create or replace function public.get_admin_report()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  report jsonb;
begin
  if auth.uid() is null
    or not public.has_any_role(
      auth.uid(),
      array['super_admin', 'admissions_admin', 'academic_admin']::public.app_role[]
    )
  then
    raise exception 'Admissions, academic, or Super Admin access is required.';
  end if;

  select jsonb_build_object(
    'applications_by_course', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'count', total) order by name)
      from (
        select coalesce(course.title, 'Unassigned') as name, count(*)::integer as total
        from public.applications application
        left join public.courses course on course.id = application.course_id
        group by course.title
      ) rows
    ), '[]'::jsonb),
    'applications_by_intake', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'count', total) order by name)
      from (
        select coalesce(intake.name, 'Unassigned') as name, count(*)::integer as total
        from public.applications application
        left join public.intakes intake on intake.id = application.intake_id
        group by intake.name
      ) rows
    ), '[]'::jsonb),
    'students_by_school', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'count', total) order by name)
      from (
        select coalesce(school.name, 'Unassigned') as name, count(*)::integer as total
        from public.students student
        left join public.courses course on course.id = student.course_id
        left join public.schools school on school.id = course.school_id
        group by school.name
      ) rows
    ), '[]'::jsonb),
    'students_by_course', coalesce((
      select jsonb_agg(jsonb_build_object('name', name, 'count', total) order by name)
      from (
        select coalesce(course.title, 'Unassigned') as name, count(*)::integer as total
        from public.students student
        left join public.courses course on course.id = student.course_id
        group by course.title
      ) rows
    ), '[]'::jsonb),
    'accepted_applications', (
      select count(*)::integer
      from public.applications
      where status = 'accepted'
    ),
    'rejected_applications', (
      select count(*)::integer
      from public.applications
      where status = 'rejected'
    ),
    'billed', (
      select coalesce(sum(amount), 0)
      from public.fees
    ),
    'paid', (
      select coalesce(sum(amount), 0)
      from public.payments
      where status = 'confirmed'
    ),
    'published_results', (
      select count(*)::integer
      from public.results
      where published and score is not null
    ),
    'average_score', (
      select avg(score)
      from public.results
      where published and score is not null
    ),
    'articles', (
      select count(*)::integer
      from public.articles
    ),
    'published_articles', (
      select count(*)::integer
      from public.articles
      where status = 'published'
    )
  )
  into report;

  return report;
end $$;

revoke all on function public.get_admin_report() from public, anon, authenticated;
grant execute on function public.get_admin_report() to authenticated;
