insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'newsletters',
  'newsletters',
  false,
  5242880,
  array[
    'application/pdf',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'text/plain'
  ]::text[]
)
on conflict (id) do update
set name = excluded.name,
    public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create table if not exists public.newsletters (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  body text not null default '',
  audience text not null check (audience in ('students', 'staff', 'facilitators', 'all')),
  file_path text,
  file_name text,
  file_type text,
  published_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists newsletters_published_audience_idx
  on public.newsletters(published_at desc, audience);

create table if not exists public.newsletter_reads (
  newsletter_id uuid not null references public.newsletters(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (newsletter_id, user_id)
);

create table if not exists public.web_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, endpoint)
);

alter table public.newsletters enable row level security;
alter table public.newsletter_reads enable row level security;
alter table public.web_push_subscriptions enable row level security;

revoke all on public.newsletters, public.newsletter_reads, public.web_push_subscriptions
  from public, anon, authenticated;
grant select on public.newsletters to authenticated;
grant select, insert, update, delete on public.newsletter_reads to authenticated;
grant select, insert, update, delete on public.web_push_subscriptions to authenticated;

drop policy if exists newsletters_reader on public.newsletters;
create policy newsletters_reader on public.newsletters
  for select to authenticated
  using (
    published_at is not null
    and (
      audience = 'all'
      and (
        public.my_student_id() is not null
        or exists (
          select 1
          from public.user_roles role
          where role.user_id = auth.uid()
            and role.role <> 'student'
        )
      )
      or (audience = 'students' and public.my_student_id() is not null)
      or (audience = 'facilitators' and public.has_role(auth.uid(), 'facilitator'))
      or (
        audience = 'staff'
        and exists (
          select 1
          from public.user_roles role
          where role.user_id = auth.uid()
            and role.role <> 'student'
        )
      )
    )
  );

drop policy if exists newsletter_reads_owner on public.newsletter_reads;
create policy newsletter_reads_owner on public.newsletter_reads
  for all to authenticated
  using (
    user_id = auth.uid()
    and exists (select 1 from public.newsletters newsletter where newsletter.id = newsletter_id)
  )
  with check (
    user_id = auth.uid()
    and exists (select 1 from public.newsletters newsletter where newsletter.id = newsletter_id)
  );

drop policy if exists push_subscriptions_owner on public.web_push_subscriptions;
create policy push_subscriptions_owner on public.web_push_subscriptions
  for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists newsletters_storage_admin on storage.objects;
create policy newsletters_storage_admin on storage.objects
  for all to authenticated
  using (
    bucket_id = 'newsletters'
    and (
      public.has_role(auth.uid(), 'super_admin')
      or public.has_role(auth.uid(), 'system_owner')
    )
  )
  with check (
    bucket_id = 'newsletters'
    and (
      public.has_role(auth.uid(), 'super_admin')
      or public.has_role(auth.uid(), 'system_owner')
    )
  );

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'notifications'
  ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end
$$;
