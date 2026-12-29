do $$
declare
  policy_record record;
  policy_qual text;
  policy_with_check text;
  command_text text;
begin
  for policy_record in
    select
      schemaname,
      tablename,
      policyname,
      qual,
      with_check
    from pg_policies
    where schemaname in ('public', 'storage')
      and (
        coalesce(qual, '') like '%auth.uid()%'
        or coalesce(qual, '') like '%auth.role()%'
        or coalesce(qual, '') like '%auth.jwt()%'
        or coalesce(with_check, '') like '%auth.uid()%'
        or coalesce(with_check, '') like '%auth.role()%'
        or coalesce(with_check, '') like '%auth.jwt()%'
      )
  loop
    policy_qual := policy_record.qual;
    policy_with_check := policy_record.with_check;

    if policy_qual is not null then
      policy_qual := replace(policy_qual, '(select auth.uid())', '@@AUTH_UID@@');
      policy_qual := replace(policy_qual, '(select auth.role())', '@@AUTH_ROLE@@');
      policy_qual := replace(policy_qual, '(select auth.jwt())', '@@AUTH_JWT@@');
      policy_qual := replace(policy_qual, 'auth.uid()', '(select auth.uid())');
      policy_qual := replace(policy_qual, 'auth.role()', '(select auth.role())');
      policy_qual := replace(policy_qual, 'auth.jwt()', '(select auth.jwt())');
      policy_qual := replace(policy_qual, '@@AUTH_UID@@', '(select auth.uid())');
      policy_qual := replace(policy_qual, '@@AUTH_ROLE@@', '(select auth.role())');
      policy_qual := replace(policy_qual, '@@AUTH_JWT@@', '(select auth.jwt())');
    end if;

    if policy_with_check is not null then
      policy_with_check :=
        replace(policy_with_check, '(select auth.uid())', '@@AUTH_UID@@');
      policy_with_check :=
        replace(policy_with_check, '(select auth.role())', '@@AUTH_ROLE@@');
      policy_with_check :=
        replace(policy_with_check, '(select auth.jwt())', '@@AUTH_JWT@@');
      policy_with_check :=
        replace(policy_with_check, 'auth.uid()', '(select auth.uid())');
      policy_with_check :=
        replace(policy_with_check, 'auth.role()', '(select auth.role())');
      policy_with_check :=
        replace(policy_with_check, 'auth.jwt()', '(select auth.jwt())');
      policy_with_check :=
        replace(policy_with_check, '@@AUTH_UID@@', '(select auth.uid())');
      policy_with_check :=
        replace(policy_with_check, '@@AUTH_ROLE@@', '(select auth.role())');
      policy_with_check :=
        replace(policy_with_check, '@@AUTH_JWT@@', '(select auth.jwt())');
    end if;

    command_text := format(
      'alter policy %I on %I.%I',
      policy_record.policyname,
      policy_record.schemaname,
      policy_record.tablename
    );

    if policy_qual is not null then
      command_text := command_text || format(' using (%s)', policy_qual);
    end if;
    if policy_with_check is not null then
      command_text := command_text || format(' with check (%s)', policy_with_check);
    end if;

    execute command_text;
  end loop;
end $$;
