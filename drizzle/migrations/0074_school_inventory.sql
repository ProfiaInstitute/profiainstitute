create sequence public.inventory_item_number_seq;

create table public.inventory_categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null unique
    check (code = upper(code) and code ~ '^[A-Z0-9]{2,8}$'),
  description text,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint inventory_categories_name_not_empty check (length(btrim(name)) > 0)
);

insert into public.inventory_categories (name, code, description)
values
  ('Computers & IT', 'COMP', 'Computers, networking, and related technology assets.'),
  ('Furniture', 'FURN', 'Desks, chairs, cabinets, and other furniture.'),
  ('Office supplies', 'OFFC', 'Reusable office equipment and supplies.'),
  ('Classroom equipment', 'CLRM', 'Teaching, presentation, and classroom equipment.'),
  ('Laboratory equipment', 'LAB', 'Laboratory and practical training equipment.'),
  ('Vehicles', 'VEHI', 'School-owned vehicles and transport equipment.'),
  ('Tools & maintenance', 'TOOL', 'Maintenance tools and facilities equipment.'),
  ('Other equipment', 'OTHR', 'School assets not covered by another category.')
on conflict (code) do nothing;

create table public.inventory_items (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.inventory_categories(id) on delete restrict,
  serial_number text not null unique,
  barcode_value text not null unique,
  name text not null,
  description text,
  brand text,
  model text,
  item_condition text not null default 'good'
    check (item_condition in ('new', 'good', 'fair', 'poor', 'damaged')),
  status text not null default 'in_storage'
    check (status in ('in_use', 'in_storage', 'maintenance', 'retired', 'lost')),
  location text,
  assigned_to text,
  purchase_date date,
  purchase_cost numeric(12, 2) check (purchase_cost is null or purchase_cost >= 0),
  warranty_expires_on date,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint inventory_items_name_not_empty check (length(btrim(name)) > 0)
);

create index inventory_items_category_idx on public.inventory_items (category_id);
create index inventory_items_status_idx on public.inventory_items (status);
create index inventory_items_name_idx on public.inventory_items (lower(name));

create or replace function public.assign_inventory_identifiers()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  category_code text;
  category_is_active boolean;
  item_number bigint;
begin
  if tg_op = 'UPDATE' and new.category_id is not distinct from old.category_id then
    new.serial_number := old.serial_number;
    new.barcode_value := old.barcode_value;
    return new;
  end if;

  select code, is_active into category_code, category_is_active
  from public.inventory_categories
  where id = new.category_id;

  if not found then
    raise exception 'Choose a valid inventory category.';
  end if;
  if not category_is_active then
    raise exception 'Choose an active inventory category.';
  end if;

  item_number := nextval('public.inventory_item_number_seq');
  new.serial_number := category_code || '-' || lpad(item_number::text, 6, '0');
  new.barcode_value := 'PF-' || new.serial_number;
  return new;
end;
$$;

create trigger inventory_items_assign_identifiers
before insert or update of category_id, serial_number, barcode_value
on public.inventory_items
for each row execute function public.assign_inventory_identifiers();

create trigger inventory_categories_updated_at
before update on public.inventory_categories
for each row execute function public.touch_updated_at();
create trigger inventory_items_updated_at
before update on public.inventory_items
for each row execute function public.touch_updated_at();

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
      'serial_number', changed_row ->> 'serial_number',
      'barcode_value', changed_row ->> 'barcode_value'
    )
  );
  return coalesce(new, old);
end;
$$;

create trigger inventory_categories_audit
after insert or update or delete on public.inventory_categories
for each row execute function public.audit_inventory_change();
create trigger inventory_items_audit
after insert or update or delete on public.inventory_items
for each row execute function public.audit_inventory_change();

alter table public.inventory_categories enable row level security;
alter table public.inventory_items enable row level security;

create policy inventory_categories_super_admin_all on public.inventory_categories
for all to authenticated
using (public.has_role(auth.uid(), 'super_admin'))
with check (public.has_role(auth.uid(), 'super_admin'));
create policy inventory_items_super_admin_all on public.inventory_items
for all to authenticated
using (public.has_role(auth.uid(), 'super_admin'))
with check (public.has_role(auth.uid(), 'super_admin'));

grant select, insert, update, delete on public.inventory_categories, public.inventory_items
to authenticated;
grant all on public.inventory_categories, public.inventory_items to service_role;
