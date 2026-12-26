-- Sign-in attempts are now recorded before they're checked: one 'verify' row
-- per code entered (right or wrong), counted per email and per IP.
alter table public.dub_auth_attempts drop constraint if exists dub_auth_attempts_kind_check;
alter table public.dub_auth_attempts add constraint dub_auth_attempts_kind_check
  check (kind in ('start', 'verify', 'verify_fail'));
