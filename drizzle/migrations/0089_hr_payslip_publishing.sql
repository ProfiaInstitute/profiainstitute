alter table public.hr_payroll_periods
  add column if not exists payslip_generated_at timestamptz,
  add column if not exists payslip_published_at timestamptz;

create table public.hr_payslip_documents (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references public.hr_payroll_periods(id) on delete cascade,
  employee_id uuid not null references public.hr_employees(id) on delete cascade,
  file_name text not null,
  file_path text not null unique,
  generated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (period_id, employee_id)
);

create index hr_payslip_documents_employee_idx
  on public.hr_payslip_documents(employee_id, generated_at desc);

alter table public.hr_payslip_documents enable row level security;

create policy hr_payslip_documents_super_admin_all
on public.hr_payslip_documents
for all to authenticated
using (public.has_role(auth.uid(), 'super_admin'))
with check (public.has_role(auth.uid(), 'super_admin'));

create policy hr_payslip_documents_employee_read
on public.hr_payslip_documents
for select to authenticated
using (
  exists (
    select 1
    from public.hr_employees employee
    where employee.id = hr_payslip_documents.employee_id
      and employee.user_id = auth.uid()
  )
  and exists (
    select 1
    from public.hr_payroll_periods period
    where period.id = hr_payslip_documents.period_id
      and period.payslip_published_at is not null
  )
);

create policy hr_payroll_entries_employee_read
on public.hr_payroll_entries
for select to authenticated
using (
  exists (
    select 1
    from public.hr_employees employee
    where employee.id = hr_payroll_entries.employee_id
      and employee.user_id = auth.uid()
  )
  and exists (
    select 1
    from public.hr_payroll_periods period
    where period.id = hr_payroll_entries.period_id
      and period.payslip_published_at is not null
  )
);

revoke all on public.hr_payslip_documents from public, anon;
grant select, insert, update, delete on public.hr_payslip_documents to authenticated;
grant all on public.hr_payslip_documents to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'hr-payslips',
  'hr-payslips',
  false,
  1048576,
  array['application/pdf']
)
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy hr_payslips_super_admin_manage
on storage.objects
for all to authenticated
using (
  bucket_id = 'hr-payslips'
  and public.has_role(auth.uid(), 'super_admin')
)
with check (
  bucket_id = 'hr-payslips'
  and public.has_role(auth.uid(), 'super_admin')
);

create policy hr_payslips_employee_read
on storage.objects
for select to authenticated
using (
  bucket_id = 'hr-payslips'
  and exists (
    select 1
    from public.hr_employees employee
    where employee.user_id = auth.uid()
      and employee.id::text = (storage.foldername(name))[1]
  )
  and exists (
    select 1
    from public.hr_payslip_documents document
    join public.hr_payroll_periods period on period.id = document.period_id
    where document.file_path = name
      and period.payslip_published_at is not null
  )
);
