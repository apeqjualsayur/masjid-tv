-- 0021 — Video slides V3: usage counts videos (_specs/98 V3).
-- Apply in the Supabase SQL Editor (masjidview-dev IS production). Safe to run more than once.
--
--  1. usage_snapshot (latest: 0008, pg_get_functiondef 2027-01-01): storage = buckets media AND video.
--  2. usage_report (latest: 0008, same): live storage = both buckets, plus live.video_bytes /
--     live.video_files, and cycle_to_date.video_cached_est_bytes (the video share of the cached
--     estimate: new videos × screens of that masjid seen this cycle, + videos × newly paired screens).
--     usage_estimate already counts video rows (they are media rows); it is unchanged.

-- ---------------------------------------------------------------------
-- 1. usage_snapshot
-- ---------------------------------------------------------------------
create or replace function public.usage_snapshot()
returns void language plpgsql security definer set search_path = public, auth, storage as $$
declare v_day date := public.usage_today();
begin
  insert into usage_daily as u (day, db_bytes, storage_bytes, storage_objects, orgs_active, orgs_seen,
                                screens_total, screens_seen, pings, full_bundles, bundle_bytes, mau_30d, emails)
  select v_day,
         pg_database_size(current_database()),
         coalesce((select sum((o.metadata->>'size')::bigint) from storage.objects o where o.bucket_id in ('media', 'video')), 0),
         (select count(*) from storage.objects o where o.bucket_id in ('media', 'video')),
         (select count(*) from organisations where status = 'active'),
         (select count(distinct d.org_id) from usage_screen_daily d
            join organisations g on g.id = d.org_id and g.status = 'active' where d.day = v_day),
         (select count(*) from screens where revoked_at is null),
         (select count(*) from usage_screen_daily where day = v_day),
         (select coalesce(sum(pings), 0) from usage_screen_daily where day = v_day),
         (select coalesce(sum(full_bundles), 0) from usage_screen_daily where day = v_day),
         (select coalesce(sum(bytes_out), 0) from usage_screen_daily where day = v_day),
         (select count(*) from auth.users where last_sign_in_at > now() - interval '30 days'),
         coalesce((select sent from usage_email_daily where day = v_day), 0)
  on conflict (day) do update set
     db_bytes = excluded.db_bytes, storage_bytes = excluded.storage_bytes, storage_objects = excluded.storage_objects,
     orgs_active = excluded.orgs_active, orgs_seen = excluded.orgs_seen, screens_total = excluded.screens_total,
     screens_seen = excluded.screens_seen, pings = excluded.pings, full_bundles = excluded.full_bundles,
     bundle_bytes = excluded.bundle_bytes, mau_30d = excluded.mau_30d, emails = excluded.emails, updated_at = now();
end $$;

-- ---------------------------------------------------------------------
-- 2. usage_report
-- ---------------------------------------------------------------------
create or replace function public.usage_report()
returns jsonb language plpgsql stable security definer set search_path = public, auth, storage as $$
declare
  v_set usage_settings; v_today date := public.usage_today(); c record; e record; v_cal jsonb;
  v_start_ts timestamptz; v_days_elapsed numeric; v_days_total int; v_video_cached bigint;
begin
  select * into v_set from usage_settings;
  select * into c from public.usage_cycle(v_today);
  v_start_ts := c.cycle_start::timestamp at time zone 'Asia/Kuala_Lumpur';
  v_days_elapsed := greatest(extract(epoch from (now() - v_start_ts)) / 86400.0, 0.04);
  v_days_total := c.cycle_end - c.cycle_start;
  select * into e from public.usage_estimate(c.cycle_start, v_today);

  -- The video share of e.cached_bytes (same formula as usage_estimate, video rows only).
  select coalesce(sum(m.bytes::bigint * (select count(distinct d.screen_id)
                                    from usage_screen_daily d
                                   where d.org_id = m.org_id and d.day between c.cycle_start and v_today)), 0)
       + coalesce((select sum(m2.bytes::bigint)
                     from screens s join media m2 on m2.org_id = s.org_id and m2.kind = 'video' and m2.created_at < v_start_ts
                    where s.created_at >= v_start_ts), 0)
    into v_video_cached
    from media m
   where m.kind = 'video' and m.created_at >= v_start_ts;

  select jsonb_build_object(
           'measured_on', k.measured_on, 'cycle_start', k.cycle_start,
           'egress_gb', k.egress_gb, 'cached_egress_gb', k.cached_egress_gb,
           'factor_egress', case when k.est_egress_bytes > 0 then round(k.egress_gb * 1e9 / k.est_egress_bytes, 3) end,
           'factor_cached', case when k.est_cached_bytes > 0 and k.cached_egress_gb is not null
                                 then round(k.cached_egress_gb * 1e9 / k.est_cached_bytes, 3) end)
    into v_cal
    from usage_calibration k order by k.measured_on desc, k.id desc limit 1;

  return jsonb_build_object(
    'generated_at', now(),
    'snapshot_at', (select max(updated_at) from usage_daily),
    'settings', to_jsonb(v_set) - 'id',
    'cycle', jsonb_build_object('start', c.cycle_start, 'end', c.cycle_end, 'today', v_today,
                                'days_elapsed', round(v_days_elapsed, 3), 'days_total', v_days_total),
    'live', jsonb_build_object(
      'db_bytes', pg_database_size(current_database()),
      'storage_bytes', coalesce((select sum((o.metadata->>'size')::bigint) from storage.objects o where o.bucket_id in ('media', 'video')), 0),
      'storage_objects', (select count(*) from storage.objects o where o.bucket_id in ('media', 'video')),
      'video_bytes', coalesce((select sum((o.metadata->>'size')::bigint) from storage.objects o where o.bucket_id = 'video'), 0),
      'video_files', (select count(*) from storage.objects o where o.bucket_id = 'video'),
      'mau_30d', (select count(*) from auth.users where last_sign_in_at > now() - interval '30 days'),
      'screens_total', (select count(*) from screens where revoked_at is null),
      'screens_online', (select count(*) from screens where revoked_at is null and last_seen_at > now() - interval '3 minutes'),
      'orgs', (select jsonb_object_agg(st, n) from (
                 select s::text st, (select count(*) from organisations g where g.status = s) n
                   from unnest(enum_range(null::org_status)) s) x),
      'orgs_seen_24h', (select count(distinct s.org_id) from screens s join organisations g on g.id = s.org_id
                         where g.status = 'active' and s.revoked_at is null and s.last_seen_at > now() - interval '24 hours')),
    'cycle_to_date', jsonb_build_object(
      'pings',          (select coalesce(sum(pings), 0) from usage_screen_daily where day >= c.cycle_start),
      'full_bundles',   (select coalesce(sum(full_bundles), 0) from usage_screen_daily where day >= c.cycle_start),
      'screens_seen',   (select count(distinct screen_id) from usage_screen_daily where day >= c.cycle_start),
      'orgs_seen',      (select count(distinct org_id) from usage_screen_daily where day >= c.cycle_start),
      'peak_screens_day', (select coalesce(max(n), 0) from (select count(*) n from usage_screen_daily
                             where day >= c.cycle_start group by day) z),
      'bundle_bytes',   e.bundle_bytes,
      'admin_est_bytes', e.admin_bytes,
      'egress_est_bytes', e.egress_bytes,
      'cached_est_bytes', e.cached_bytes,
      'video_cached_est_bytes', v_video_cached,
      'emails_sent',    (select coalesce(sum(sent), 0) from usage_email_daily where day >= c.cycle_start),
      'emails_peak_day', (select coalesce(max(sent), 0) from usage_email_daily where day >= c.cycle_start),
      'emails_today',   coalesce((select sent from usage_email_daily where day = v_today), 0),
      'emails_synced_at', (select max(synced_at) from usage_email_daily)),
    'calibration', v_cal,
    'history', coalesce((select jsonb_agg(to_jsonb(h) - 'updated_at' order by h.day)
                           from usage_daily h where h.day > v_today - 84), '[]'::jsonb),
    'alerts_sent', coalesce((select jsonb_agg(jsonb_build_object('metric', a.metric, 'level', a.level, 'sent_at', a.sent_at))
                               from usage_alerts a where a.cycle_start = c.cycle_start), '[]'::jsonb)
  );
end $$;
