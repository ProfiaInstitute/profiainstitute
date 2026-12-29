create table public.hr_payroll_periods (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  period_start date not null,
  period_end date not null,
  pay_date date not null,
  status text not null default 'draft'
    check (status in ('draft', 'processing', 'approved', 'paid')),
  notes text,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint hr_payroll_period_dates_valid check (
    period_end >= period_start and pay_date >= period_end
  )
);

create unique index hr_payroll_period_name_unique
  on public.hr_payroll_periods (lower(name));
create index hr_payroll_period_status_idx
  on public.hr_payroll_periods (status, period_end desc);

create table public.hr_payroll_entries (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references public.hr_payroll_periods(id) on delete cascade,
  employee_id uuid not null references public.hr_employees(id) on delete restrict,
  basic_salary numeric(14,2) not null default 0 check (basic_salary >= 0),
  allowances numeric(14,2) not null default 0 check (allowances >= 0),
  overtime numeric(14,2) not null default 0 check (overtime >= 0),
  bonuses numeric(14,2) not null default 0 check (bonuses >= 0),
  other_deductions numeric(14,2) not null default 0 check (other_deductions >= 0),
  tax numeric(14,2) not null default 0 check (tax >= 0),
  gross_pay numeric(14,2) generated always as (
    basic_salary + allowances + overtime + bonuses
  ) stored,
  net_pay numeric(14,2) generated always as (
    basic_salary + allowances + overtime + bonuses - other_deductions - tax
  ) stored,
  status text not null default 'pending'
    check (status in ('pending', 'approved', 'paid')),
  payment_reference text,
  notes text,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (period_id, employee_id),
  constraint hr_payroll_net_non_negative check (
    basic_salary + allowances + overtime + bonuses >= other_deductions + tax
  )
);

create index hr_payroll_entries_period_idx
  on public.hr_payroll_entries (period_id, status);
create index hr_payroll_entries_employee_idx
  on public.hr_payroll_entries (employee_id, created_at desc);

create trigger hr_payroll_periods_updated_at
before update on public.hr_payroll_periods
for each row execute function public.touch_updated_at();
create trigger hr_payroll_entries_updated_at
before update on public.hr_payroll_entries
for each row execute function public.touch_updated_at();

create trigger hr_payroll_periods_audit
after insert or update or delete on public.hr_payroll_periods
for each row execute function public.audit_hr_change();
create trigger hr_payroll_entries_audit
after insert or update or delete on public.hr_payroll_entries
for each row execute function public.audit_hr_change();

alter table public.hr_payroll_periods enable row level security;
alter table public.hr_payroll_entries enable row level security;

create policy hr_payroll_periods_super_admin_all on public.hr_payroll_periods
for all to authenticated
using (public.has_role(auth.uid(), 'super_admin'))
with check (public.has_role(auth.uid(), 'super_admin'));
create policy hr_payroll_entries_super_admin_all on public.hr_payroll_entries
for all to authenticated
using (public.has_role(auth.uid(), 'super_admin'))
with check (public.has_role(auth.uid(), 'super_admin'));

revoke all on public.hr_payroll_periods, public.hr_payroll_entries
  from public, anon;
grant select, insert, update, delete
  on public.hr_payroll_periods, public.hr_payroll_entries to authenticated;
grant all on public.hr_payroll_periods, public.hr_payroll_entries to service_role;
