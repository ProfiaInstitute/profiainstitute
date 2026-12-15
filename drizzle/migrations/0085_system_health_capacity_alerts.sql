create table if not exists public.system_health_capacity_config (
  id boolean primary key default true check (id),
  plan_name text not null,
  database_capacity_bytes bigint not null check (database_capacity_bytes > 0),
  storage_capacity_bytes bigint not null check (storage_capacity_bytes > 0),
  updated_at timestamptz not null default now()
);

insert into public.system_health_capacity_config (
  id, plan_name, database_capacity_bytes, storage_capacity_bytes
)
values (true, 'Supabase Free plan', 500000000, 1000000000)
on conflict (id) do nothing;

alter table public.system_health_capacity_config enable row level security;
revoke all on public.system_health_capacity_config from public, anon, authenticated;
grant select on public.system_health_capacity_config to service_role;

create or replace function public.get_system_health_capacity_report()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  database_used bigint := pg_database_size(current_database());
  database_capacity bigint;
  storage_used bigint := 0;
  storage_capacity bigint;
  plan_name text;
  database_status text;
  storage_status text;
begin
  if auth.role() <> 'service_role'
    and (
      auth.uid() is null
      or not (
        public.has_role(auth.uid(), 'super_admin')
        or public.has_role(auth.uid(), 'system_auditor')
      )
    ) then
    raise exception 'System Owner or System Auditor access is required.';
  end if;

  select config.plan_name, config.database_capacity_bytes, config.storage_capacity_bytes
  into plan_name, database_capacity, storage_capacity
  from public.system_health_capacity_config config
  where config.id = true;

  if database_capacity is null or storage_capacity is null then
    raise exception 'System health capacity limits are not configured.';
  end if;

  if to_regclass('storage.objects') is not null then
    execute $query$
      select coalesce(sum(case
        when metadata ->> 'size' ~ '^[0-9]+$' then (metadata ->> 'size')::bigint
        else 0
      end), 0)::bigint
      from storage.objects
    $query$
    into storage_used;
  end if;

  database_status := case
    when database_used >= database_capacity then 'critical'
    when database_used >= database_capacity * 0.8 then 'attention'
    else 'healthy'
  end;
  storage_status := case
    when storage_used >= storage_capacity then 'critical'
    when storage_used >= storage_capacity * 0.8 then 'attention'
    else 'healthy'
  end;

  return jsonb_build_object(
    'plan_name', plan_name,
    'database_size_bytes', database_used,
    'database_capacity_bytes', database_capacity,
    'database_remaining_bytes', greatest(database_capacity - database_used, 0),
    'database_usage_percent', round(database_used::numeric * 100 / database_capacity, 1),
    'database_status', database_status,
    'storage_size_bytes', storage_used,
    'storage_capacity_bytes', storage_capacity,
    'storage_remaining_bytes', greatest(storage_capacity - storage_used, 0),
    'storage_usage_percent', round(storage_used::numeric * 100 / storage_capacity, 1),
    'storage_status', storage_status
  );
end;
$$;

revoke all on function public.get_system_health_capacity_report() from public, anon, authenticated;
grant execute on function public.get_system_health_capacity_report() to authenticated, service_role;

create table if not exists public.system_health_alert_state (
  id boolean primary key default true check (id),
  last_detected_status text not null default 'healthy'
    check (last_detected_status in ('healthy', 'attention', 'critical')),
  last_detected_database_status text not null default 'healthy'
    check (last_detected_database_status in ('healthy', 'attention', 'critical')),
  last_detected_storage_status text not null default 'healthy'
    check (last_detected_storage_status in ('healthy', 'attention', 'critical')),
  updated_at timestamptz not null default now()
);

insert into public.system_health_alert_state (id) values (true)
on conflict (id) do nothing;

create table if not exists public.system_health_alert_events (
  id uuid primary key default gen_random_uuid(),
  health_status text not null check (health_status in ('attention', 'critical')),
  snapshot jsonb not null,
  delivery_status text not null default 'pending'
    check (delivery_status in ('pending', 'sending', 'sent')),
  attempts integer not null default 0,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create index if not exists system_health_alert_events_pending_idx
  on public.system_health_alert_events (created_at)
  where delivery_status in ('pending', 'sending');

alter table public.system_health_alert_state enable row level security;
alter table public.system_health_alert_events enable row level security;
revoke all on public.system_health_alert_state, public.system_health_alert_events
  from public, anon, authenticated;
grant all on public.system_health_alert_state, public.system_health_alert_events to service_role;

create or replace function public.get_system_health_alert_snapshot()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  capacity jsonb;
  table_count integer;
  tables_without_rls integer;
  failed_email_count bigint;
  overdue_action_count bigint;
  status text;
  recommendations jsonb := '[]'::jsonb;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role access is required.';
  end if;

  capacity := public.get_system_health_capacity_report();

  select count(*)::integer,
    count(*) filter (where not relation.relrowsecurity)::integer
  into table_count, tables_without_rls
  from pg_class relation
  join pg_namespace namespace on namespace.oid = relation.relnamespace
  where namespace.nspname = 'public'
    and relation.relkind in ('r', 'p');

  select count(*) into failed_email_count
  from public.email_outbox outbox
  where lower(outbox.status) = 'failed';

  select count(*) into overdue_action_count
  from public.regulatory_action_items action_item
  where action_item.due_date < current_date
    and action_item.status not in ('submitted', 'completed');

  if tables_without_rls > 0 then
    recommendations := recommendations
      || jsonb_build_array('Review and enable row-level security for every public table reported without RLS.');
  end if;
  if failed_email_count > 0 then
    recommendations := recommendations
      || jsonb_build_array('Investigate failed email delivery records.');
  end if;
  if overdue_action_count > 0 then
    recommendations := recommendations
      || jsonb_build_array('Review overdue regulatory action items.');
  end if;
  if capacity->>'database_status' <> 'healthy' then
    recommendations := recommendations
      || jsonb_build_array('Review database usage and confirm the configured plan capacity.');
  end if;
  if capacity->>'storage_status' <> 'healthy' then
    recommendations := recommendations
      || jsonb_build_array('Review object-storage usage and confirm the configured plan capacity.');
  end if;

  status := case
    when tables_without_rls > 0
      or capacity->>'database_status' = 'critical'
      or capacity->>'storage_status' = 'critical' then 'critical'
    when failed_email_count > 0
      or overdue_action_count > 0
      or capacity->>'database_status' = 'attention'
      or capacity->>'storage_status' = 'attention' then 'attention'
    else 'healthy'
  end;

  return capacity || jsonb_build_object(
    'overall_status', status,
    'overall_summary', case
      when tables_without_rls > 0 then 'One or more public tables do not have row-level security enabled.'
      when status = 'critical' then 'Database or object-storage capacity has reached its configured limit.'
      when status = 'attention' then 'Review the flagged capacity, delivery, or compliance items below.'
      else 'No database-level issues were detected by the available checks.'
    end,
    'public_table_count', table_count,
    'tables_without_rls', tables_without_rls,
    'failed_email_count', failed_email_count,
    'overdue_action_count', overdue_action_count,
    'recommendations', recommendations,
    'checked_at', now()
  );
end;
$$;

create or replace function public.get_system_health_alert_recipients()
returns jsonb
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  recipients jsonb;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role access is required.';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'email', targets.email,
    'name', coalesce(nullif(targets.full_name, ''), split_part(targets.email, '@', 1))
  ) order by targets.email), '[]'::jsonb)
  into recipients
  from (
    select lower(account.email) as email, max(profile.full_name) as full_name
    from auth.users account
    join public.user_roles assigned_role on assigned_role.user_id = account.id
    left join public.profiles profile on profile.id = account.id
    where lower(assigned_role.role::text) in ('system_owner', 'super_admin')
      and account.email is not null
      and (account.banned_until is null or account.banned_until <= now())
    group by lower(account.email)
  ) targets;

  return recipients;
end;
$$;

create or replace function public.claim_system_health_alert()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  snapshot jsonb;
  current_status text;
  previous_status text;
  previous_database_status text;
  previous_storage_status text;
  event_row public.system_health_alert_events%rowtype;
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role access is required.';
  end if;

  perform pg_advisory_xact_lock(hashtext('system-health-email-alerts'));
  snapshot := public.get_system_health_alert_snapshot();
  current_status := snapshot->>'overall_status';

  select state.last_detected_status,
    state.last_detected_database_status,
    state.last_detected_storage_status
  into previous_status, previous_database_status, previous_storage_status
  from public.system_health_alert_state state
  where state.id = true
  for update;

  if current_status <> previous_status
    or snapshot->>'database_status' <> previous_database_status
    or snapshot->>'storage_status' <> previous_storage_status then
    if current_status <> 'healthy' then
      insert into public.system_health_alert_events (health_status, snapshot)
      values (current_status, snapshot);
    end if;
    update public.system_health_alert_state
    set last_detected_status = current_status,
        last_detected_database_status = snapshot->>'database_status',
        last_detected_storage_status = snapshot->>'storage_status',
        updated_at = now()
    where id = true;
  end if;

  select event.* into event_row
  from public.system_health_alert_events event
  where event.delivery_status = 'pending'
     or (event.delivery_status = 'sending' and event.created_at < now() - interval '10 minutes')
  order by event.created_at
  limit 1
  for update skip locked;

  if event_row.id is null then
    return null;
  end if;

  update public.system_health_alert_events
  set delivery_status = 'sending',
      attempts = attempts + 1,
      last_error = null
  where id = event_row.id;

  return jsonb_build_object(
    'id', event_row.id,
    'health_status', event_row.health_status,
    'snapshot', event_row.snapshot,
    'attempt', event_row.attempts + 1
  );
end;
$$;

create or replace function public.complete_system_health_alert(
  _event_id uuid,
  _sent boolean,
  _error text default null
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.role() <> 'service_role' then
    raise exception 'Service role access is required.';
  end if;

  update public.system_health_alert_events
  set delivery_status = case when _sent then 'sent' else 'pending' end,
      last_error = case when _sent then null else left(coalesce(_error, 'Delivery failed.'), 1000) end,
      sent_at = case when _sent then now() else null end
  where id = _event_id
    and delivery_status = 'sending';

  if not found then
    raise exception 'The system health alert event could not be completed.';
  end if;
end;
$$;

revoke all on function public.get_system_health_alert_snapshot() from public, anon, authenticated;
revoke all on function public.get_system_health_alert_recipients() from public, anon, authenticated;
revoke all on function public.claim_system_health_alert() from public, anon, authenticated;
revoke all on function public.complete_system_health_alert(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.get_system_health_alert_snapshot() to service_role;
grant execute on function public.get_system_health_alert_recipients() to service_role;
grant execute on function public.claim_system_health_alert() to service_role;
grant execute on function public.complete_system_health_alert(uuid, boolean, text) to service_role;

do $$
begin
  execute 'create extension if not exists pg_cron';
  execute 'create schema if not exists extensions';
  execute 'create extension if not exists pg_net with schema extensions';

  if to_regclass('vault.decrypted_secrets') is null then
    raise exception 'Enable Supabase Vault and add its configuration secrets before applying the system health alert migration.';
  end if;

  if not exists (
    select 1 from vault.decrypted_secrets where name = 'system_health_project_url'
  ) or not exists (
    select 1 from vault.decrypted_secrets where name = 'system_health_alert_cron_secret'
  ) then
    raise exception 'Create Vault secrets system_health_project_url and system_health_alert_cron_secret before applying the system health alert migration.';
  end if;

  execute $schedule$
    select cron.schedule(
      'system-health-email-alerts',
      '* * * * *',
      $job$
      do $monitor$
      declare
        project_url text;
        cron_secret text;
      begin
        select decrypted_secret into project_url
        from vault.decrypted_secrets
        where name = 'system_health_project_url';
        select decrypted_secret into cron_secret
        from vault.decrypted_secrets
        where name = 'system_health_alert_cron_secret';
        if project_url is null or cron_secret is null then
          return;
        end if;
        perform net.http_post(
          url := rtrim(project_url, '/') || '/functions/v1/system-health-alerts',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-system-health-cron-secret', cron_secret
          ),
          body := '{}'::jsonb
        );
      end
      $monitor$;
      $job$
    )
  $schedule$;
end;
$$;

notify pgrst, 'reload schema';
