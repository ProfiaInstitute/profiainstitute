# System health capacity and email alerts

The System Owner health report compares database and object-storage usage with the configured Supabase plan limits. Migration `0085_system_health_capacity_alerts.sql` starts with the Free-plan limits (500 MB database and 1 GB storage). If the project plan changes, update the single row in `public.system_health_capacity_config` with the limits shown for the active Supabase plan:

```sql
update public.system_health_capacity_config
set plan_name = 'Supabase <plan name>',
    database_capacity_bytes = <database limit in bytes>,
    storage_capacity_bytes = <storage limit in bytes>,
    updated_at = now()
where id = true;
```

Capacity below 80% is healthy, 80% to below 100% requires attention, and at or above 100% is critical. Health alerts are created when the overall status changes from healthy to a warning stage, or when it moves between warning stages. A return to healthy resets the next alert transition. Failed deliveries remain queued for retry.

## Enable scheduled email delivery

1. In Supabase Vault, create secrets named `system_health_project_url` and `system_health_alert_cron_secret`. The first value is the project's HTTPS URL. Generate a private random value for the second secret; do not commit it or share it in chat.
2. Set the Supabase Edge Function secret `SYSTEM_HEALTH_ALERT_CRON_SECRET` to the same private value. The function also requires the existing `RESEND_API_KEY`, `SCHOOL_EMAIL_FROM`, and `PUBLIC_SITE_URL` secrets.
3. Apply the database migration after Vault is enabled and those two Vault secrets exist. It enables the health-alert queue and schedules an invocation every minute using `pg_cron` and `pg_net`.
4. Deploy the function:

   ```powershell
   supabase functions deploy system-health-alerts --project-ref <project-ref>
   ```

The function emails active System Owner and Super Admin addresses using the institution-branded email wrapper. Check the Supabase Edge Function logs and the `system_health_alert_events` table after deployment to verify delivery and retries.

The migration fails explicitly if `pg_cron`, `pg_net`, Vault, or either Vault secret is missing. Enable those prerequisites before applying it. Scheduled email delivery is not active until the migration is applied and the Edge Function is deployed with its secrets.
