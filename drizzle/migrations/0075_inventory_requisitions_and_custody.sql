create table public.inventory_requisitions (
  id uuid primary key default gen_random_uuid(),
  requester_name text not null,
  department text not null,
  category_id uuid not null references public.inventory_categories(id) on delete restrict,
  requested_item text not null,
  requested_item_id uuid references public.inventory_items(id) on delete set null,
  purpose text not null,
  needed_by date,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'rejected', 'fulfilled')),
  submitted_by uuid references auth.users(id) on delete set null default auth.uid(),
  submitted_by_name text not null default '',
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_by_name text,
  review_note text,
  reviewed_at timestamptz,
  fulfilled_item_id uuid references public.inventory_items(id) on delete set null,
  fulfilled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint inventory_requisitions_names_not_empty check (
    length(btrim(requester_name)) > 0
    and length(btrim(department)) > 0
    and length(btrim(requested_item)) > 0
    and length(btrim(purpose)) > 0
    and length(btrim(submitted_by_name)) > 0
  ),
  constraint inventory_requisitions_review_consistent check (
    status = 'pending' or (reviewed_by is not null and reviewed_at is not null)
  ),
  constraint inventory_requisitions_fulfillment_consistent check (
    (status = 'fulfilled' and fulfilled_item_id is not null and fulfilled_at is not null)
    or (status <> 'fulfilled' and fulfilled_item_id is null and fulfilled_at is null)
  )
);

create index inventory_requisitions_status_idx
  on public.inventory_requisitions (status, created_at desc);
create index inventory_requisitions_category_idx
  on public.inventory_requisitions (category_id, created_at desc);

create table public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.inventory_items(id) on delete restrict,
  item_name text not null,
  serial_number text not null,
  barcode_value text not null,
  requisition_id uuid references public.inventory_requisitions(id) on delete set null,
  event_type text not null check (event_type in ('issued', 'returned')),
  from_status text not null check (from_status in ('in_storage', 'in_use')),
  to_status text not null check (to_status in ('in_storage', 'in_use')),
  counterparty_name text not null,
  department text,
  actor_id uuid references auth.users(id) on delete set null,
  actor_name text not null,
  item_condition text not null
    check (item_condition in ('new', 'good', 'fair', 'poor', 'damaged')),
  expected_return_on date,
  notes text,
  created_at timestamptz not null default now(),
  constraint inventory_movements_transition_valid check (
    (event_type = 'issued' and from_status = 'in_storage' and to_status = 'in_use')
    or (event_type = 'returned' and from_status = 'in_use' and to_status = 'in_storage')
  ),
  constraint inventory_movements_counterparty_not_empty
    check (length(btrim(counterparty_name)) > 0)
);

create index inventory_movements_item_idx
  on public.inventory_movements (item_id, created_at desc);
create index inventory_movements_created_at_idx
  on public.inventory_movements (created_at desc);

create or replace function public.inventory_actor_display_name()
returns text
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $$
  select coalesce(
    nullif(btrim(profile.full_name), ''),
    nullif(btrim(account.raw_user_meta_data ->> 'full_name'), ''),
    nullif(btrim(account.email), ''),
    auth.uid()::text
  )
  from auth.users account
  left join public.profiles profile on profile.id = account.id
  where account.id = auth.uid()
$$;

create or replace function public.prepare_inventory_requisition()
returns trigger
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    new.status := 'pending';
    new.submitted_by := auth.uid();
    new.submitted_by_name := coalesce(
      public.inventory_actor_display_name(),
      auth.uid()::text
    );
    new.reviewed_by := null;
    new.reviewed_by_name := null;
    new.review_note := null;
    new.reviewed_at := null;
    new.fulfilled_item_id := null;
    new.fulfilled_at := null;
    if not exists (
      select 1 from public.inventory_categories
      where id = new.category_id and is_active
    ) then
      raise exception 'Choose an active inventory category for the requisition.';
    end if;
    if new.requested_item_id is not null and not exists (
      select 1 from public.inventory_items
      where id = new.requested_item_id
        and category_id = new.category_id
        and status = 'in_storage'
    ) then
      raise exception 'The selected item is not available in the requested category.';
    end if;
  elsif current_user = 'authenticated' then
    raise exception 'Requisition reviews and fulfilment must use the inventory workflow.';
  end if;
  return new;
end;
$$;

create trigger inventory_requisitions_prepare
before insert or update on public.inventory_requisitions
for each row execute function public.prepare_inventory_requisition();

create or replace function public.touch_inventory_updated_at()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create trigger inventory_requisitions_updated_at
before update on public.inventory_requisitions
for each row execute function public.touch_inventory_updated_at();

create or replace function public.prevent_unlogged_inventory_custody_change()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if tg_op = 'INSERT' then
    if new.status = 'in_use' or new.assigned_to is not null then
      raise exception 'Record an issue through the inventory custody workflow.';
    end if;
  elsif current_user = 'authenticated' and (
    new.assigned_to is distinct from old.assigned_to
    or (
      new.status is distinct from old.status
      and (new.status = 'in_use' or old.status = 'in_use')
    )
  ) then
    raise exception 'Record status and assignment changes through the inventory custody workflow.';
  end if;
  return new;
end;
$$;

create trigger inventory_items_require_custody_record
before insert or update of status, assigned_to on public.inventory_items
for each row execute function public.prevent_unlogged_inventory_custody_change();

create or replace function public.review_inventory_requisition(
  _requisition_id uuid,
  _decision text,
  _review_note text default null
)
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  actor_name text;
begin
  if auth.uid() is null or not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only Super Admins can review inventory requisitions.';
  end if;
  if _decision not in ('approved', 'rejected') then
    raise exception 'Choose approve or reject for this requisition.';
  end if;

  actor_name := coalesce(public.inventory_actor_display_name(), auth.uid()::text);
  update public.inventory_requisitions
  set status = _decision,
      reviewed_by = auth.uid(),
      reviewed_by_name = actor_name,
      review_note = nullif(btrim(_review_note), ''),
      reviewed_at = now()
  where id = _requisition_id and status = 'pending';

  if not found then
    raise exception 'This requisition is no longer pending or does not exist.';
  end if;
end;
$$;

create or replace function public.issue_inventory_item(
  _item_id uuid,
  _counterparty_name text,
  _department text,
  _requisition_id uuid default null,
  _expected_return_on date default null,
  _notes text default null
)
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  asset public.inventory_items%rowtype;
  requisition public.inventory_requisitions%rowtype;
  actor_name text;
begin
  if auth.uid() is null or not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only Super Admins can issue inventory items.';
  end if;
  if nullif(btrim(_counterparty_name), '') is null then
    raise exception 'Enter the name of the person receiving the item.';
  end if;
  if nullif(btrim(_department), '') is null then
    raise exception 'Enter the recipient department.';
  end if;

  select * into asset
  from public.inventory_items
  where id = _item_id
  for update;
  if not found then
    raise exception 'The selected inventory item does not exist.';
  end if;
  if asset.status <> 'in_storage' then
    raise exception 'Only items currently in storage can be issued.';
  end if;

  if _requisition_id is not null then
    select * into requisition
    from public.inventory_requisitions
    where id = _requisition_id
    for update;
    if not found or requisition.status <> 'approved' then
      raise exception 'Choose an approved, unfulfilled requisition.';
    end if;
    if requisition.category_id <> asset.category_id
      or (requisition.requested_item_id is not null and requisition.requested_item_id <> asset.id)
      or lower(btrim(requisition.requester_name)) <> lower(btrim(_counterparty_name))
      or lower(btrim(requisition.department)) <> lower(btrim(_department)) then
      raise exception 'The selected item or recipient does not match the approved requisition.';
    end if;
  end if;

  actor_name := coalesce(public.inventory_actor_display_name(), auth.uid()::text);
  update public.inventory_items
  set status = 'in_use',
      assigned_to = btrim(_counterparty_name)
  where id = asset.id;

  insert into public.inventory_movements (
    item_id,
    item_name,
    serial_number,
    barcode_value,
    requisition_id,
    event_type,
    from_status,
    to_status,
    counterparty_name,
    department,
    actor_id,
    actor_name,
    item_condition,
    expected_return_on,
    notes
  )
  values (
    asset.id,
    asset.name,
    asset.serial_number,
    asset.barcode_value,
    _requisition_id,
    'issued',
    asset.status,
    'in_use',
    btrim(_counterparty_name),
    btrim(_department),
    auth.uid(),
    actor_name,
    asset.item_condition,
    _expected_return_on,
    nullif(btrim(_notes), '')
  );

  if _requisition_id is not null then
    update public.inventory_requisitions
    set status = 'fulfilled',
        fulfilled_item_id = asset.id,
        fulfilled_at = now()
    where id = _requisition_id;
  end if;
end;
$$;

create or replace function public.return_inventory_item(
  _item_id uuid,
  _counterparty_name text,
  _condition text,
  _notes text default null
)
returns void
language plpgsql
security definer
set search_path = public, auth, pg_temp
as $$
declare
  asset public.inventory_items%rowtype;
  requisition_id uuid;
  item_department text;
  actor_name text;
begin
  if auth.uid() is null or not public.has_role(auth.uid(), 'super_admin') then
    raise exception 'Only Super Admins can record inventory returns.';
  end if;
  if nullif(btrim(_counterparty_name), '') is null then
    raise exception 'Enter the name of the person returning the item.';
  end if;
  if _condition not in ('new', 'good', 'fair', 'poor', 'damaged') then
    raise exception 'Choose a valid condition for the returned item.';
  end if;

  select * into asset
  from public.inventory_items
  where id = _item_id
  for update;
  if not found or asset.status <> 'in_use' then
    raise exception 'Only an item currently in use can be returned.';
  end if;
  if asset.assigned_to is null
    or lower(btrim(asset.assigned_to)) <> lower(btrim(_counterparty_name)) then
    raise exception 'The return name does not match the current item holder.';
  end if;

  select movement.requisition_id, movement.department into requisition_id, item_department
  from public.inventory_movements movement
  where movement.item_id = asset.id and movement.event_type = 'issued'
  order by movement.created_at desc, movement.id desc
  limit 1;

  actor_name := coalesce(public.inventory_actor_display_name(), auth.uid()::text);
  update public.inventory_items
  set status = 'in_storage',
      assigned_to = null,
      item_condition = _condition
  where id = asset.id;

  insert into public.inventory_movements (
    item_id,
    item_name,
    serial_number,
    barcode_value,
    requisition_id,
    event_type,
    from_status,
    to_status,
    counterparty_name,
    department,
    actor_id,
    actor_name,
    item_condition,
    notes
  )
  values (
    asset.id,
    asset.name,
    asset.serial_number,
    asset.barcode_value,
    requisition_id,
    'returned',
    asset.status,
    'in_storage',
    btrim(_counterparty_name),
    item_department,
    auth.uid(),
    actor_name,
    _condition,
    nullif(btrim(_notes), '')
  );
end;
$$;

create or replace function public.audit_inventory_change()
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
    left('inventory_' || lower(tg_op), 60),
    left(tg_table_name, 60),
    left(changed_row ->> 'id', 80),
    jsonb_build_object(
      'operation', lower(tg_op),
      'name', changed_row ->> 'name',
      'status', changed_row ->> 'status',
      'event_type', changed_row ->> 'event_type',
      'counterparty_name', changed_row ->> 'counterparty_name',
      'item_name', changed_row ->> 'item_name',
      'serial_number', changed_row ->> 'serial_number',
      'barcode_value', changed_row ->> 'barcode_value'
    )
  );
  return coalesce(new, old);
end;
$$;

create trigger inventory_requisitions_audit
after insert or update or delete on public.inventory_requisitions
for each row execute function public.audit_inventory_change();
create trigger inventory_movements_audit
after insert or update or delete on public.inventory_movements
for each row execute function public.audit_inventory_change();

alter table public.inventory_requisitions enable row level security;
alter table public.inventory_movements enable row level security;

create policy inventory_requisitions_super_admin_all on public.inventory_requisitions
for all to authenticated
using (public.has_role(auth.uid(), 'super_admin'))
with check (public.has_role(auth.uid(), 'super_admin'));
create policy inventory_movements_super_admin_read on public.inventory_movements
for select to authenticated
using (public.has_role(auth.uid(), 'super_admin'));

grant select, insert, update, delete on public.inventory_requisitions to authenticated;
grant select on public.inventory_movements to authenticated;
grant all on public.inventory_requisitions, public.inventory_movements to service_role;
revoke update on public.inventory_requisitions from authenticated;
revoke update on public.inventory_items from authenticated;
revoke delete on public.inventory_categories, public.inventory_items, public.inventory_requisitions
from authenticated;
grant update (
  category_id,
  name,
  description,
  brand,
  model,
  item_condition,
  location,
  status,
  purchase_date,
  purchase_cost,
  warranty_expires_on
) on public.inventory_items to authenticated;

revoke all on function public.review_inventory_requisition(uuid, text, text) from public, anon;
revoke all on function public.issue_inventory_item(uuid, text, text, uuid, date, text) from public, anon;
revoke all on function public.return_inventory_item(uuid, text, text, text) from public, anon;
grant execute on function public.review_inventory_requisition(uuid, text, text) to authenticated, service_role;
grant execute on function public.issue_inventory_item(uuid, text, text, uuid, date, text)
to authenticated, service_role;
grant execute on function public.return_inventory_item(uuid, text, text, text)
to authenticated, service_role;
