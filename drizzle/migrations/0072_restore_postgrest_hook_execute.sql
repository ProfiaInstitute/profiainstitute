revoke all on function public.enforce_student_device_session() from public, anon;
grant execute on function public.enforce_student_device_session()
  to authenticator, authenticated, service_role;
