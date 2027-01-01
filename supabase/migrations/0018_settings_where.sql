-- 0018: one-row settings updates get a WHERE clause.
--
-- Supabase loads pg-safeupdate for API requests (authenticator: session_preload_libraries =
-- supautils, safeupdate). It rejects UPDATE without WHERE, also inside functions called through
-- /rest/v1/rpc, so ops_update_settings (0015) and usage_update_settings (0008) failed from the
-- owner panel with "UPDATE requires a WHERE clause" (the SQL Editor does not load safeupdate, which
-- is why they worked there). Both tables hold one row whose key is id = true. Bodies unchanged
-- otherwise; CREATE OR REPLACE keeps the existing grants.

begin;

create or replace function public.ops_update_settings(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if exists (select 1 from jsonb_object_keys(p) k
              where k not in ('telegram_chat_id','alert_mode','offline_after_min','quiet_from','quiet_to',
                              'digest_hour','burst_orgs','dates','notes')) then
    raise exception 'bad_key' using errcode = 'P0001';
  end if;
  if p ? 'dates' and jsonb_typeof(p -> 'dates') <> 'object' then
    raise exception 'bad_dates' using errcode = 'P0001';
  end if;
  update ops_settings set
    telegram_chat_id  = case when p ? 'telegram_chat_id'  then nullif(trim(p ->> 'telegram_chat_id'), '') else telegram_chat_id end,
    alert_mode        = case when p ? 'alert_mode'        then p ->> 'alert_mode' else alert_mode end,
    offline_after_min = case when p ? 'offline_after_min' then (p ->> 'offline_after_min')::int else offline_after_min end,
    quiet_from        = case when p ? 'quiet_from'        then (p ->> 'quiet_from')::time else quiet_from end,
    quiet_to          = case when p ? 'quiet_to'          then (p ->> 'quiet_to')::time else quiet_to end,
    digest_hour       = case when p ? 'digest_hour'       then (p ->> 'digest_hour')::int else digest_hour end,
    burst_orgs        = case when p ? 'burst_orgs'        then (p ->> 'burst_orgs')::int else burst_orgs end,
    dates             = case when p ? 'dates'             then p -> 'dates' else dates end,
    notes             = case when p ? 'notes'             then p ->> 'notes' else notes end,
    updated_at = now(), updated_by = auth.uid()
  where id;
  perform public.audit_write('ops.settings', null, null, jsonb_build_object('keys', (select jsonb_agg(k) from jsonb_object_keys(p) k)));
end $$;

create or replace function public.usage_update_settings(
  p_cycle_day int default null, p_plan text default null, p_compute text default null,
  p_resend_plan text default null, p_fx numeric default null, p_domain_rm numeric default null,
  p_backup_upgrade_at int default null, p_warn_pct int default null, p_crit_pct int default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  update usage_settings set
    cycle_day = coalesce(p_cycle_day, cycle_day), plan = coalesce(p_plan, plan),
    compute = coalesce(p_compute, compute), resend_plan = coalesce(p_resend_plan, resend_plan),
    fx_rm_per_usd = coalesce(p_fx, fx_rm_per_usd), domain_rm_per_year = coalesce(p_domain_rm, domain_rm_per_year),
    backup_upgrade_at = coalesce(p_backup_upgrade_at, backup_upgrade_at),
    alert_warn_pct = coalesce(p_warn_pct, alert_warn_pct), alert_crit_pct = coalesce(p_crit_pct, alert_crit_pct),
    updated_at = now()
  where id;
end $$;

commit;
