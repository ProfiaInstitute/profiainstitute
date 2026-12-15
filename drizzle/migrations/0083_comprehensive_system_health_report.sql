create or replace function public.get_system_health_report()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  report jsonb;
  table_count integer;
  tables_with_rls integer;
  tables_without_rls integer;
  storage_object_count bigint := 0;
  storage_size_bytes bigint := 0;
  failed_email_count bigint;
  overdue_action_count bigint;
begin
  if auth.uid() is null
    or not (
      public.has_role(auth.uid(), 'super_admin')
      or public.has_role(auth.uid(), 'system_auditor')
    ) then
    raise exception 'System Owner or System Auditor access is required.';
  end if;

  select count(*)::integer,
    count(*) filter (where relation.relrowsecurity)::integer,
    count(*) filter (where not relation.relrowsecurity)::integer
  into table_count, tables_with_rls, tables_without_rls
  from pg_class relation
  join pg_namespace namespace on namespace.oid = relation.relnamespace
  where namespace.nspname = 'public'
    and relation.relkind in ('r', 'p');

  if to_regclass('storage.objects') is not null then
    execute $query$
      select count(*)::bigint,
        coalesce(sum(case
          when metadata ->> 'size' ~ '^[0-9]+$' then (metadata ->> 'size')::bigint
          else 0
        end), 0)::bigint
      from storage.objects
    $query$
    into storage_object_count, storage_size_bytes;
  end if;

  select count(*) into failed_email_count
  from public.email_outbox
  where lower(status) = 'failed';

  select count(*) into overdue_action_count
  from public.regulatory_action_items
  where due_date < current_date
    and status not in ('submitted', 'completed');

  select jsonb_build_object(
    'generated_at', now(),
    'overall_status', case
      when tables_without_rls > 0 then 'critical'
      when failed_email_count > 0 or overdue_action_count > 0 then 'attention'
      else 'healthy'
    end,
    'overall_summary', case
      when tables_without_rls > 0 then 'One or more public tables do not have row-level security enabled.'
      when failed_email_count > 0 or overdue_action_count > 0 then 'Review the flagged delivery or compliance items below.'
      else 'No database-level issues were detected by the available checks.'
    end,
    'database_size_bytes', pg_database_size(current_database()),
    'storage_object_count', storage_object_count,
    'storage_size_bytes', storage_size_bytes,
    'public_table_count', table_count,
    'tables_with_rls', tables_with_rls,
    'tables_without_rls', tables_without_rls,
    'auth_user_count', (select count(*) from auth.users),
    'active_student_count', (
      select count(*) from public.students where status = 'active'
    ),
    'application_count', (select count(*) from public.applications),
    'open_cat_count', (
      select count(*)
      from public.cat_assessments
      where opens_at <= now() and closes_at > now()
    ),
    'online_user_count', (
      select count(*)
      from public.user_presence
      where last_seen_at > now() - interval '75 seconds'
    ),
    'audit_event_count_24h', (
      select count(*)
      from public.audit_logs
      where created_at > now() - interval '24 hours'
    ),
    'areas', jsonb_build_array(
      jsonb_build_object(
        'key', 'identity-security',
        'title', 'Identity and security',
        'status', case when tables_without_rls > 0 then 'critical' else 'healthy' end,
        'summary', 'Account, role, access-policy, and recent audit activity indicators.',
        'metrics', jsonb_build_array(
          jsonb_build_object('label', 'Auth accounts', 'value', (select count(*) from auth.users)),
          jsonb_build_object('label', 'Assigned role records', 'value', (select count(*) from public.user_roles)),
          jsonb_build_object('label', 'Public tables with RLS', 'value', tables_with_rls),
          jsonb_build_object('label', 'Public tables without RLS', 'value', tables_without_rls),
          jsonb_build_object('label', 'Audit events · 24h', 'value', (select count(*) from public.audit_logs where created_at > now() - interval '24 hours'))
        ),
        'recommendations', case
          when tables_without_rls > 0 then jsonb_build_array('Review and enable row-level security for every public table reported without RLS.')
          else '[]'::jsonb
        end
      ),
      jsonb_build_object(
        'key', 'admissions-student-services',
        'title', 'Admissions and student services',
        'status', 'healthy',
        'summary', 'Admissions pipeline and active student totals; no applicant records are included.',
        'metrics', jsonb_build_array(
          jsonb_build_object('label', 'Applications', 'value', (select count(*) from public.applications)),
          jsonb_build_object('label', 'Applications by status', 'value', (
            select coalesce(jsonb_object_agg(status, total), '{}'::jsonb)
            from (select status::text as status, count(*) as total from public.applications group by status) statuses
          )),
          jsonb_build_object('label', 'Active students', 'value', (select count(*) from public.students where status = 'active')),
          jsonb_build_object('label', 'Student enrollments', 'value', (select count(*) from public.enrollments))
        ),
        'recommendations', case
          when exists (select 1 from public.applications where status = 'submitted')
            then jsonb_build_array('Review applications currently in submitted status.')
          else '[]'::jsonb
        end
      ),
      jsonb_build_object(
        'key', 'academics-assessments',
        'title', 'Academics and assessments',
        'status', 'healthy',
        'summary', 'Course delivery, learning content, results, and computer-based assessment activity.',
        'metrics', jsonb_build_array(
          jsonb_build_object('label', 'Courses', 'value', (select count(*) from public.courses)),
          jsonb_build_object('label', 'Course units', 'value', (select count(*) from public.course_units)),
          jsonb_build_object('label', 'Learning materials', 'value', (select count(*) from public.learning_materials)),
          jsonb_build_object('label', 'Results', 'value', (select count(*) from public.results)),
          jsonb_build_object('label', 'CAT assessments', 'value', (select count(*) from public.cat_assessments)),
          jsonb_build_object('label', 'CATs open now', 'value', (select count(*) from public.cat_assessments where opens_at <= now() and closes_at > now())),
          jsonb_build_object('label', 'CAT attempts in progress', 'value', (select count(*) from public.cat_attempts where submitted_at is null))
        ),
        'recommendations', '[]'::jsonb
      ),
      jsonb_build_object(
        'key', 'finance-payments',
        'title', 'Finance and payments',
        'status', case
          when exists (select 1 from public.payments where lower(status) = 'failed') then 'attention'
          else 'healthy'
        end,
        'summary', 'Aggregated fee and payment totals; no student-level balances or payment references are included.',
        'metrics', jsonb_build_array(
          jsonb_build_object('label', 'Fee records', 'value', (select count(*) from public.fees)),
          jsonb_build_object('label', 'Payments', 'value', (select count(*) from public.payments)),
          jsonb_build_object('label', 'Payments by status', 'value', (
            select coalesce(jsonb_object_agg(status, total), '{}'::jsonb)
            from (select status, count(*) as total from public.payments group by status) statuses
          )),
          jsonb_build_object('label', 'Recorded payment amount', 'value', (select coalesce(sum(amount), 0) from public.payments where lower(status) = 'confirmed'))
        ),
        'recommendations', case
          when exists (select 1 from public.payments where lower(status) = 'failed')
            then jsonb_build_array('Investigate failed payment records with the finance team and payment provider.')
          else '[]'::jsonb
        end
      ),
      jsonb_build_object(
        'key', 'people-assets',
        'title', 'People and institutional assets',
        'status', 'healthy',
        'summary', 'HR employee and leave-request volumes, alongside asset condition and custody status totals.',
        'metrics', jsonb_build_array(
          jsonb_build_object('label', 'HR employee records', 'value', (select count(*) from public.hr_employees)),
          jsonb_build_object('label', 'Active HR employees', 'value', (select count(*) from public.hr_employees where status = 'active')),
          jsonb_build_object('label', 'Pending leave requests', 'value', (select count(*) from public.hr_leave_requests where status = 'pending')),
          jsonb_build_object('label', 'Inventory items', 'value', (select count(*) from public.inventory_items)),
          jsonb_build_object('label', 'Inventory by status', 'value', (
            select coalesce(jsonb_object_agg(status, total), '{}'::jsonb)
            from (select status, count(*) as total from public.inventory_items group by status) statuses
          ))
        ),
        'recommendations', '[]'::jsonb
      ),
      jsonb_build_object(
        'key', 'communications-content',
        'title', 'Communications and public content',
        'status', case when failed_email_count > 0 then 'attention' else 'healthy' end,
        'summary', 'Queued email delivery, contact messages, and published information volumes.',
        'metrics', jsonb_build_array(
          jsonb_build_object('label', 'Email outbox by status', 'value', (
            select coalesce(jsonb_object_agg(status, total), '{}'::jsonb)
            from (select status, count(*) as total from public.email_outbox group by status) statuses
          )),
          jsonb_build_object('label', 'Failed emails', 'value', failed_email_count),
          jsonb_build_object('label', 'Contact messages', 'value', (select count(*) from public.contact_messages)),
          jsonb_build_object('label', 'Announcements', 'value', (select count(*) from public.announcements)),
          jsonb_build_object('label', 'Articles', 'value', (select count(*) from public.articles)),
          jsonb_build_object('label', 'FAQs', 'value', (select count(*) from public.faqs))
        ),
        'recommendations', case
          when failed_email_count > 0 then jsonb_build_array('Review failed email outbox entries and confirm the configured email provider is operating.')
          else '[]'::jsonb
        end
      ),
      jsonb_build_object(
        'key', 'compliance-governance',
        'title', 'Compliance and governance',
        'status', case when overdue_action_count > 0 then 'attention' else 'healthy' end,
        'summary', 'Regulatory action deadlines and immutable system audit activity.',
        'metrics', jsonb_build_array(
          jsonb_build_object('label', 'Regulatory action items', 'value', (select count(*) from public.regulatory_action_items)),
          jsonb_build_object('label', 'Overdue incomplete actions', 'value', overdue_action_count),
          jsonb_build_object('label', 'Regulatory feed updates', 'value', (select count(*) from public.regulatory_source_updates)),
          jsonb_build_object('label', 'Audit events · 24h', 'value', (select count(*) from public.audit_logs where created_at > now() - interval '24 hours'))
        ),
        'recommendations', case
          when overdue_action_count > 0 then jsonb_build_array('Review overdue regulatory action items and update their status or due dates.')
          else '[]'::jsonb
        end
      ),
      jsonb_build_object(
        'key', 'data-platform',
        'title', 'Database and storage platform',
        'status', case when tables_without_rls > 0 then 'critical' else 'healthy' end,
        'summary', 'Database footprint, object storage, public-table size estimates, and row-level security coverage.',
        'metrics', jsonb_build_array(
          jsonb_build_object('label', 'Database size (bytes)', 'value', pg_database_size(current_database())),
          jsonb_build_object('label', 'Storage objects', 'value', storage_object_count),
          jsonb_build_object('label', 'Storage usage (bytes)', 'value', storage_size_bytes),
          jsonb_build_object('label', 'Public tables', 'value', table_count),
          jsonb_build_object('label', 'Tables protected by RLS', 'value', tables_with_rls),
          jsonb_build_object('label', 'Tables not protected by RLS', 'value', tables_without_rls)
        ),
        'recommendations', case
          when tables_without_rls > 0 then jsonb_build_array('Review the table inventory and enable RLS where public access is not intended.')
          else '[]'::jsonb
        end
      )
    ),
    'provider_checks', jsonb_build_array(
      jsonb_build_object('title', 'Automated backups and point-in-time recovery', 'status', 'provider_managed', 'detail', 'Not verifiable from the application database. Check backup schedule, retention, and restore-point availability in the Supabase Dashboard.'),
      jsonb_build_object('title', 'Edge Function runtime and deployment health', 'status', 'provider_managed', 'detail', 'Deployment status, runtime errors, and invocation health must be checked in Supabase Functions logs.'),
      jsonb_build_object('title', 'Auth SMTP delivery and OTP appearance', 'status', 'provider_managed', 'detail', 'SMTP delivery, bounce rates, and rendered messages require an Auth/email provider check and a real inbox test.'),
      jsonb_build_object('title', 'Realtime and external integrations', 'status', 'provider_managed', 'detail', 'Provider connectivity and third-party service health are not available to this database-only report.')
    ),
    'recommendations',
      case
        when tables_without_rls > 0 then jsonb_build_array('Review and enable row-level security for every public table reported without RLS.')
        else '[]'::jsonb
      end
      || case
        when failed_email_count > 0 then jsonb_build_array('Investigate failed email delivery records.')
        else '[]'::jsonb
      end
      || case
        when overdue_action_count > 0 then jsonb_build_array('Review overdue regulatory action items.')
        else '[]'::jsonb
      end,
    'table_inventory', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'schema_name', namespace.nspname,
        'table_name', relation.relname,
        'row_estimate', case when relation.reltuples >= 0 then relation.reltuples::bigint else null end,
        'total_size_bytes', pg_total_relation_size(relation.oid),
        'rls_enabled', relation.relrowsecurity
      ) order by relation.relname), '[]'::jsonb)
      from pg_class relation
      join pg_namespace namespace on namespace.oid = relation.relnamespace
      where namespace.nspname = 'public'
        and relation.relkind in ('r', 'p')
    )
  )
  into report;

  perform public.log_action(
    'system_health_report_viewed',
    'system_health',
    null,
    jsonb_build_object('generated_at', report->'generated_at')
  );

  return report;
end;
$$;

revoke all on function public.get_system_health_report() from public, anon, authenticated;
grant execute on function public.get_system_health_report() to authenticated;
