do $$
declare
  designated_user_id uuid;
begin
  select id
    into designated_user_id
    from auth.users
   where lower(email) = lower('ochiengvicky21@gmail.com');

  if designated_user_id is null then
    raise exception 'The designated System Owner account must exist before applying this migration.';
  end if;

  insert into public.user_roles(user_id, role)
  values (designated_user_id, 'system_owner')
  on conflict do nothing;

  insert into public.audit_logs(actor_id, action, entity, entity_id, details)
  values (
    null,
    'bootstrap_system_owner',
    'user_roles',
    designated_user_id::text,
    jsonb_build_object('role', 'system_owner')
  );
end;
$$;
