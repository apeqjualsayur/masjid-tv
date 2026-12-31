-- 0016: ops report names may contain digits.
-- 0015 allowed only '^[a-z_]{2,30}$', so the nightly production smoke test (kind "e2e_prod",
-- .github/workflows/e2e.yml) was refused by ops_ingest with bad_kind (P0001) and never recorded.
-- Same rule, digits added, in the three places it is checked.

alter table public.ops_events drop constraint ops_events_kind_check;
alter table public.ops_events add constraint ops_events_kind_check check (kind ~ '^[a-z0-9_]{2,30}$');

alter table public.ops_status drop constraint ops_status_key_check;
alter table public.ops_status add constraint ops_status_key_check check (key ~ '^[a-z0-9_]{2,30}$');

create or replace function public.ops_ingest(p_kind text, p_ok boolean, p_detail jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_kind !~ '^[a-z0-9_]{2,30}$' then raise exception 'bad_kind' using errcode = 'P0001'; end if;
  insert into ops_events (kind, ok, detail) values (p_kind, p_ok, coalesce(p_detail, '{}'::jsonb));
  insert into ops_status (key, ok, value, last_ok_at, updated_at)
  values (p_kind, p_ok, coalesce(p_detail, '{}'::jsonb), case when p_ok then now() end, now())
  on conflict (key) do update
     set ok = excluded.ok, value = excluded.value, updated_at = now(),
         last_ok_at = case when excluded.ok then now() else ops_status.last_ok_at end;
  -- keep the log small: 400 days
  delete from ops_events where at < now() - interval '400 days';
end $$;
