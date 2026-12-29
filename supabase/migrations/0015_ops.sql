-- 0015_ops.sql: maintenance & operations (ops settings, event log, status per check, TV outages,
-- alert dedupe, recurring manual tasks, platform_ops report). Spec: _specs/90-PRD-maintenance.md §10.
-- Copied from _specs/92-maintenance-migration.sql sections 1–8, unchanged. Section 9 (the ops-watch
-- cron schedule) is applied later, in M3, after the ops-watch function is deployed.

begin;

-- ---------------------------------------------------------------------
-- 1. Settings (single row; edited from the owner panel)
-- ---------------------------------------------------------------------
create table public.ops_settings (
  id                  boolean primary key default true check (id),
  telegram_chat_id    text check (char_length(telegram_chat_id) <= 40),
  alert_mode          text not null default 'instant' check (alert_mode in ('instant', 'digest')),
  offline_after_min   int  not null default 30 check (offline_after_min between 5 and 1440),
  quiet_from          time not null default '23:30',   -- Malaysian time
  quiet_to            time not null default '05:00',
  digest_hour         int  not null default 8 check (digest_hour between 0 and 23),
  burst_orgs          int  not null default 3 check (burst_orgs between 2 and 50),
  dates               jsonb not null default '{}'::jsonb,   -- {"domain_expiry":"2027-10-20", "resend_domain":"…", …}
  notes               text check (char_length(notes) <= 4000),
  updated_at          timestamptz not null default now(),
  updated_by          uuid
);
insert into public.ops_settings default values;

-- ---------------------------------------------------------------------
-- 2. Event log (append-only) and latest status per check
-- ---------------------------------------------------------------------
create table public.ops_events (
  id      bigserial primary key,
  kind    text not null check (kind ~ '^[a-z_]{2,30}$'),
  ok      boolean not null,
  detail  jsonb not null default '{}'::jsonb check (octet_length(detail::text) <= 4096),
  at      timestamptz not null default now()
);
create index ops_events_kind_idx on public.ops_events (kind, at desc);

create table public.ops_status (
  key         text primary key check (key ~ '^[a-z_]{2,30}$'),
  ok          boolean not null,
  value       jsonb not null default '{}'::jsonb,
  last_ok_at  timestamptz,
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- 3. TV outages (no foreign key to screens: history survives a delete)
-- ---------------------------------------------------------------------
create table public.ops_screen_outages (
  id            bigserial primary key,
  screen_id     uuid not null,
  org_id        uuid not null,
  opened_at     timestamptz not null,          -- = last_seen_at when detected
  detected_at   timestamptz not null default now(),
  closed_at     timestamptz,
  close_reason  text check (close_reason in ('online', 'revoked', 'deleted', 'org_inactive'))
);
create unique index ops_outage_one_open on public.ops_screen_outages (screen_id) where closed_at is null;
create index ops_outage_org_idx on public.ops_screen_outages (org_id, opened_at desc);

-- ---------------------------------------------------------------------
-- 4. Alert dedupe and recurring manual tasks
-- ---------------------------------------------------------------------
create table public.ops_alerts (
  key      text primary key check (char_length(key) <= 80),
  level    text not null check (level in ('ok', 'warn', 'crit')),
  sent_at  timestamptz not null default now()
);

create table public.ops_tasks (
  key            text primary key check (key ~ '^[a-z_]{2,30}$'),
  label_ms       text not null,
  label_en       text not null,
  interval_days  int  not null check (interval_days between 1 and 800),
  last_done_at   timestamptz,
  last_done_by   uuid,
  sort_order     int not null default 0
);
insert into public.ops_tasks (key, label_ms, label_en, interval_days, sort_order) values
  ('usage_calibration', 'Selaraskan penggunaan (Supabase → Usage)', 'Calibrate usage (Supabase → Usage)', 30, 1),
  ('sentry_review',     'Semak isu Sentry',                         'Review Sentry issues',                 30, 2),
  ('search_console',    'Semak Search Console',                     'Check Search Console',                 30, 3),
  ('restore_drill',     'Latihan pemulihan sandaran ke dev',        'Backup restore drill into dev',        90, 4),
  ('secret_rotation',   'Tukar CRON_SECRET dan OPS_INGEST_SECRET',  'Rotate CRON_SECRET and OPS_INGEST_SECRET', 90, 5),
  ('free_tier_check',   'Semak had pelan percuma vendor',           'Check vendor free-tier limits',        90, 6),
  ('keystore_check',    'Semak sandaran keystore & kunci age',      'Check keystore & age key backups',     180, 7),
  ('privacy_review',    'Semak notis privasi /privasi',             'Review the /privasi notice',           365, 8);

alter table public.ops_settings       enable row level security;
alter table public.ops_events         enable row level security;
alter table public.ops_status         enable row level security;
alter table public.ops_screen_outages enable row level security;
alter table public.ops_alerts         enable row level security;
alter table public.ops_tasks          enable row level security;
-- No policies: read only through platform_ops(); written only by the functions below.

-- ---------------------------------------------------------------------
-- 5. Helpers
-- ---------------------------------------------------------------------
create or replace function public.ops_now_myt()
returns timestamp language sql stable as $$
  select (now() at time zone 'Asia/Kuala_Lumpur');
$$;

create or replace function public.ops_in_quiet_hours()
returns boolean language sql stable security definer set search_path = public as $$
  select case when s.quiet_from = s.quiet_to then false
              when s.quiet_from < s.quiet_to
                then public.ops_now_myt()::time >= s.quiet_from and public.ops_now_myt()::time < s.quiet_to
              else public.ops_now_myt()::time >= s.quiet_from or  public.ops_now_myt()::time < s.quiet_to end
    from ops_settings s;
$$;

-- ---------------------------------------------------------------------
-- 6. Writers (service role / cron only)
-- ---------------------------------------------------------------------
-- Report from GitHub Actions (through Edge Function ops-ingest) or from ops-watch.
create or replace function public.ops_ingest(p_kind text, p_ok boolean, p_detail jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if p_kind !~ '^[a-z_]{2,30}$' then raise exception 'bad_kind' using errcode = 'P0001'; end if;
  insert into ops_events (kind, ok, detail) values (p_kind, p_ok, coalesce(p_detail, '{}'::jsonb));
  insert into ops_status (key, ok, value, last_ok_at, updated_at)
  values (p_kind, p_ok, coalesce(p_detail, '{}'::jsonb), case when p_ok then now() end, now())
  on conflict (key) do update
     set ok = excluded.ok, value = excluded.value, updated_at = now(),
         last_ok_at = case when excluded.ok then now() else ops_status.last_ok_at end;
  -- keep the log small: 400 days
  delete from ops_events where at < now() - interval '400 days';
end $$;

-- True when this alert key's level changed since the last call (caller then sends a message).
-- A first-ever 'ok' is recorded silently (returns false).
create or replace function public.ops_mark_alert(p_key text, p_level text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_old text;
begin
  if p_level not in ('ok', 'warn', 'crit') then raise exception 'bad_level' using errcode = 'P0001'; end if;
  select level into v_old from ops_alerts where key = p_key for update;
  if not found then
    insert into ops_alerts (key, level) values (p_key, p_level);
    return p_level <> 'ok';
  end if;
  if v_old = p_level then return false; end if;
  update ops_alerts set level = p_level, sent_at = now() where key = p_key;
  return true;
end $$;

-- Opens and closes TV outages. Called every 15 minutes by ops-watch.
-- Returns {opened:[…], closed:[…], quiet:bool, offline_now:int}.
create or replace function public.ops_scan_screens()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_after interval := make_interval(mins => (select offline_after_min from ops_settings));
  v_quiet boolean := public.ops_in_quiet_hours();
  v_opened jsonb; v_closed jsonb; v_offline int;
begin
  -- close: screen back online (seen within 3 minutes), revoked, deleted, or masjid no longer active
  with c as (
    update ops_screen_outages o
       set closed_at = now(),
           close_reason = case
             when s.id is null then 'deleted'
             when s.revoked_at is not null then 'revoked'
             when org.status <> 'active' then 'org_inactive'
             else 'online' end
      from ops_screen_outages o2
      left join screens s on s.id = o2.screen_id
      left join organisations org on org.id = s.org_id
     where o.id = o2.id and o.closed_at is null
       and (s.id is null or s.revoked_at is not null or org.status <> 'active'
            or s.last_seen_at > now() - interval '3 minutes')
    returning o.id, o.screen_id, o.org_id, o.opened_at, o.closed_at, o.close_reason
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'outage_id', c.id, 'screen_id', c.screen_id, 'org_id', c.org_id,
           'org', org.short_name, 'screen', s.name, 'reason', c.close_reason,
           'since', c.opened_at,
           'minutes', round(extract(epoch from (c.closed_at - c.opened_at)) / 60))
           order by org.short_name, s.name), '[]'::jsonb)
    into v_closed
    from c left join screens s on s.id = c.screen_id left join organisations org on org.id = c.org_id;

  -- open: active masjid, not revoked, seen in the last 7 days, silent longer than the threshold
  if not v_quiet then
    with n as (
      insert into ops_screen_outages (screen_id, org_id, opened_at)
      select s.id, s.org_id, s.last_seen_at
        from screens s join organisations org on org.id = s.org_id
       where s.revoked_at is null and org.status = 'active'
         and s.last_seen_at > now() - interval '7 days'
         and s.last_seen_at < now() - v_after
         and not exists (select 1 from ops_screen_outages o where o.screen_id = s.id and o.closed_at is null)
      on conflict do nothing
      returning id, screen_id, org_id, opened_at
    )
    select coalesce(jsonb_agg(jsonb_build_object(
             'outage_id', n.id, 'screen_id', n.screen_id, 'org_id', n.org_id,
             'org', org.short_name, 'screen', s.name, 'since', n.opened_at)
             order by org.short_name, s.name), '[]'::jsonb)
      into v_opened
      from n join screens s on s.id = n.screen_id join organisations org on org.id = n.org_id;
  else
    v_opened := '[]'::jsonb;
  end if;

  select count(*) into v_offline from ops_screen_outages where closed_at is null;
  delete from ops_screen_outages where closed_at < now() - interval '400 days';

  return jsonb_build_object('opened', v_opened, 'closed', v_closed, 'quiet', v_quiet, 'offline_now', v_offline);
end $$;

-- ---------------------------------------------------------------------
-- 7. Report (service role) + owner wrapper and owner forms
-- ---------------------------------------------------------------------
create or replace function public.ops_level_age(p_at timestamptz, p_warn interval, p_crit interval)
returns text language sql stable as $$
  select case when p_at is null or p_at < now() - p_crit then 'crit'
              when p_at < now() - p_warn then 'warn' else 'ok' end;
$$;

create or replace function public.ops_report()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_today date := public.ops_now_myt()::date;
  v_next  int  := extract(year from v_today)::int + 1;
  v_snap timestamptz; v_events_until date;
  r jsonb := '{}'::jsonb;
  b_db ops_status; b_media ops_status; pd ops_status; se ops_status;
  v_prayer_level text;
begin
  select * into b_db    from ops_status where key = 'backup_db';
  select * into b_media from ops_status where key = 'backup_media';
  select * into pd      from ops_status where key = 'prayer_data';
  select * into se      from ops_status where key = 'sentry';

  if to_regclass('public.usage_daily') is not null then
    execute 'select max(updated_at) from public.usage_daily' into v_snap;
  end if;
  if to_regclass('public.islamic_events') is not null then
    execute 'select max(greg_date) from public.islamic_events' into v_events_until;
  end if;

  -- prayer data: ok if next year complete; from 1 Dec warn, from 20 Dec crit; before December always ok
  v_prayer_level := case
    when pd.key is not null and (pd.value ->> 'year')::int >= v_next
         and (pd.value ->> 'zones_ok')::int = (pd.value ->> 'zones_total')::int
         and coalesce((pd.value ->> 'merged')::boolean, false) then 'ok'
    when extract(month from v_today) < 12 then 'ok'
    when extract(day from v_today) >= 20 then 'crit'
    else 'warn' end;

  r := jsonb_build_object(
    'generated_at', now(),
    'today', v_today,
    'settings', (select to_jsonb(s) - 'id' from ops_settings s),
    'backups', jsonb_build_object(
      'db', jsonb_build_object('ok', b_db.ok, 'last_ok_at', b_db.last_ok_at, 'updated_at', b_db.updated_at,
                               'value', b_db.value,
                               'level', case when b_db.ok is false then 'crit'
                                             else public.ops_level_age(b_db.last_ok_at, interval '26 hours', interval '50 hours') end),
      'media', jsonb_build_object('ok', b_media.ok, 'last_ok_at', b_media.last_ok_at, 'updated_at', b_media.updated_at,
                                  'value', b_media.value,
                                  'level', case when b_media.ok is false then 'crit'
                                                else public.ops_level_age(b_media.last_ok_at, interval '8 days', interval '15 days') end)),
    'prayer_data', jsonb_build_object('next_year', v_next, 'value', pd.value, 'updated_at', pd.updated_at,
                                      'level', v_prayer_level,
                                      'events_until', v_events_until,
                                      'events_level', case when v_events_until is null then 'warn'
                                                           when v_events_until < v_today + 300 then 'warn' else 'ok' end),
    'sentry', jsonb_build_object('value', se.value, 'updated_at', se.updated_at,
                                 'level', case when se.key is null then 'warn'
                                               when se.updated_at < now() - interval '3 hours' then 'warn'
                                               when coalesce((se.value ->> 'unresolved_24h')::int, 0) >= 10 then 'crit'
                                               when coalesce((se.value ->> 'unresolved_24h')::int, 0) >= 1 then 'warn'
                                               else 'ok' end),
    'snapshot', jsonb_build_object('at', v_snap,
                                   'level', case when to_regclass('public.usage_daily') is null then 'ok'
                                                 else public.ops_level_age(v_snap, interval '2 hours', interval '6 hours') end),
    'screens', (
      select jsonb_build_object(
        'tracked', count(*) filter (where s.last_seen_at > now() - interval '7 days'),
        'online',  count(*) filter (where s.last_seen_at > now() - interval '3 minutes'),
        'offline_open', (select count(*) from ops_screen_outages where closed_at is null),
        'outages_7d',   (select count(*) from ops_screen_outages where opened_at > now() - interval '7 days'),
        'longest_open_min', (select round(max(extract(epoch from now() - opened_at)) / 60)
                               from ops_screen_outages where closed_at is null),
        'orgs_all_offline', (
          select coalesce(jsonb_agg(jsonb_build_object('org_id', x.org_id, 'org', x.short_name, 'since', x.since)
                                    order by x.since), '[]'::jsonb)
            from (select o.id org_id, o.short_name, max(sc.last_seen_at) since
                    from organisations o join screens sc on sc.org_id = o.id and sc.revoked_at is null
                   where o.status = 'active'
                   group by o.id, o.short_name
                  having max(sc.last_seen_at) > now() - interval '7 days'
                     and max(sc.last_seen_at) < now() - make_interval(mins => (select offline_after_min from ops_settings))) x),
        'offline_list', (
          select coalesce(jsonb_agg(jsonb_build_object('screen_id', o.screen_id, 'org_id', o.org_id,
                                     'org', org.short_name, 'screen', sc.name, 'since', o.opened_at)
                                    order by o.opened_at), '[]'::jsonb)
            from ops_screen_outages o
            join screens sc on sc.id = o.screen_id
            join organisations org on org.id = o.org_id
           where o.closed_at is null))
        from screens s join organisations o on o.id = s.org_id
       where s.revoked_at is null and o.status = 'active'),
    'tasks', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'key', t.key, 'label_ms', t.label_ms, 'label_en', t.label_en,
               'interval_days', t.interval_days, 'last_done_at', t.last_done_at,
               'due_on', (t.last_done_at at time zone 'Asia/Kuala_Lumpur')::date + t.interval_days,
               'level', case
                 when t.last_done_at is null then 'warn'
                 when (t.last_done_at at time zone 'Asia/Kuala_Lumpur')::date + t.interval_days + 10 < v_today then 'crit'
                 when (t.last_done_at at time zone 'Asia/Kuala_Lumpur')::date + t.interval_days < v_today then 'warn'
                 else 'ok' end) order by t.sort_order), '[]'::jsonb)
        from ops_tasks t),
    'dates', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'key', d.key, 'date', d.value,
               'days_left', (d.value #>> '{}')::date - v_today,
               'level', case when (d.value #>> '{}')::date - v_today < 14 then 'crit'
                             when (d.value #>> '{}')::date - v_today < 60 then 'warn' else 'ok' end)
               order by (d.value #>> '{}')::date), '[]'::jsonb)
        from ops_settings s, jsonb_each(s.dates) d
       where jsonb_typeof(d.value) = 'string' and (d.value #>> '{}') ~ '^\d{4}-\d{2}-\d{2}$'),
    'recent_events', (
      select coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'ok', e.ok, 'at', e.at, 'detail', e.detail)
                                order by e.at desc), '[]'::jsonb)
        from (select * from ops_events order by at desc limit 20) e)
  );
  return r;
end $$;

create or replace function public.platform_ops()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  return public.ops_report();
end $$;

-- Outage history for one screen (fleet board drawer).
create or replace function public.platform_screen_outages(p_screen uuid, p_limit int default 20)
returns table (opened_at timestamptz, closed_at timestamptz, close_reason text, minutes numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  return query
    select o.opened_at, o.closed_at, o.close_reason,
           round(extract(epoch from coalesce(o.closed_at, now()) - o.opened_at) / 60)
      from ops_screen_outages o where o.screen_id = p_screen
     order by o.opened_at desc limit least(greatest(p_limit, 1), 100);
end $$;

create or replace function public.ops_mark_task(p_key text)
returns timestamptz language plpgsql security definer set search_path = public as $$
declare v_at timestamptz;
begin
  if not public.is_platform_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  update ops_tasks set last_done_at = now(), last_done_by = auth.uid() where key = p_key returning last_done_at into v_at;
  if v_at is null then raise exception 'task_not_found' using errcode = 'P0001'; end if;
  insert into ops_events (kind, ok, detail) values ('task_done', true, jsonb_build_object('task', p_key));
  return v_at;
end $$;

-- Partial update: only the keys present in p are changed.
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
    updated_at = now(), updated_by = auth.uid();
end $$;

-- ---------------------------------------------------------------------
-- 8. Grants
-- ---------------------------------------------------------------------
revoke execute on function public.ops_now_myt()                        from public, anon, authenticated;
revoke execute on function public.ops_in_quiet_hours()                 from public, anon, authenticated;
revoke execute on function public.ops_ingest(text, boolean, jsonb)     from public, anon, authenticated;
revoke execute on function public.ops_mark_alert(text, text)           from public, anon, authenticated;
revoke execute on function public.ops_scan_screens()                   from public, anon, authenticated;
revoke execute on function public.ops_level_age(timestamptz, interval, interval) from public, anon, authenticated;
revoke execute on function public.ops_report()                         from public, anon, authenticated;
revoke execute on function public.platform_ops()                       from public, anon;
revoke execute on function public.platform_screen_outages(uuid, int)   from public, anon;
revoke execute on function public.ops_mark_task(text)                  from public, anon;
revoke execute on function public.ops_update_settings(jsonb)           from public, anon;
grant  execute on function public.ops_ingest(text, boolean, jsonb)     to service_role;
grant  execute on function public.ops_mark_alert(text, text)           to service_role;
grant  execute on function public.ops_scan_screens()                   to service_role;
grant  execute on function public.ops_report()                         to service_role;
grant  execute on function public.platform_ops()                       to authenticated;
grant  execute on function public.platform_screen_outages(uuid, int)   to authenticated;
grant  execute on function public.ops_mark_task(text)                  to authenticated;
grant  execute on function public.ops_update_settings(jsonb)           to authenticated;

commit;
