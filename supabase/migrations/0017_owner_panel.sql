-- =====================================================================
-- Masjid View — migration 0017: owner panel / Konsol Pemilik (v0.1)
-- Adds: audit log (+ triggers), support tickets, broadcasts, feature flags,
--       TV commands, owner notes, contributions, owner read functions,
--       masjid-side ticket/broadcast/flag functions, bundle helpers.
-- Spec: _specs/95-PRD-owner-panel.md §7–§8. Source: _specs/97-owner-panel-migration.sql
-- (sections 1–10 and 12 as written; section 11 merged below).
-- Needs 0015_ops.sql (ops_settings, ops_screen_outages).
-- Production is the only project: everything here is additive. Old TVs ignore the new bundle
-- keys, and the 'unchanged' reply only grows while a command is pending (10 minutes).
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Tables
-- ---------------------------------------------------------------------
create table public.platform_audit (
  id           bigserial primary key,
  at           timestamptz not null default now(),
  actor        uuid,                       -- auth.uid(); null = system / cron
  actor_email  text,
  action       text not null check (action ~ '^[a-z_]+\.[a-z_]+$'),
  org_id       uuid,                       -- no FK: history survives a delete
  target       text check (char_length(target) <= 120),
  detail       jsonb not null default '{}'::jsonb check (octet_length(detail::text) <= 4096)
);
create index platform_audit_at_idx  on public.platform_audit (id desc);
create index platform_audit_org_idx on public.platform_audit (org_id, id desc);

create table public.support_tickets (
  id            bigserial primary key,
  org_id        uuid references public.organisations on delete set null,
  user_id       uuid references auth.users on delete set null,
  category      text not null check (category in
                  ('masalah_tv','masalah_admin','soalan','cadangan','tukar_akaun','hapus_akaun','lain')),
  message       text not null check (char_length(message) between 10 and 2000),
  context       jsonb not null default '{}'::jsonb check (octet_length(context::text) <= 2048),
  screen_id     uuid references public.screens on delete set null,
  contact_ok    boolean not null default false,
  status        text not null default 'baru' check (status in ('baru','dalam_tindakan','selesai','ditutup')),
  owner_reply   text check (char_length(owner_reply) <= 2000),
  owner_note    text check (char_length(owner_note) <= 2000),
  github_issue  int check (github_issue > 0),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  replied_at    timestamptz,
  resolved_at   timestamptz
);
create index support_tickets_status_idx on public.support_tickets (status, created_at desc);
create index support_tickets_user_idx   on public.support_tickets (user_id, created_at desc);

create table public.broadcasts (
  id            uuid primary key default gen_random_uuid(),
  audience      text not null check (audience in ('admin','tv','both')),
  level         text not null default 'info' check (level in ('info','penting')),
  title         text not null check (char_length(trim(title)) between 1 and 60),
  body          text not null check (char_length(trim(body)) between 1 and 280),
  starts_at     timestamptz not null,
  ends_at       timestamptz not null,
  org_ids       uuid[],                     -- null = every active masjid
  states        text[],                     -- null = every state
  cancelled_at  timestamptz,
  created_by    uuid,
  created_at    timestamptz not null default now(),
  check (ends_at > starts_at and ends_at <= starts_at + interval '14 days')
);
create index broadcasts_active_idx on public.broadcasts (ends_at) where cancelled_at is null;

create table public.feature_flags (
  key          text primary key check (key ~ '^[a-z][a-z0-9_]{1,39}$'),
  description  text check (char_length(description) <= 200),
  enabled_all  boolean not null default false,
  org_ids      uuid[] not null default '{}',
  updated_at   timestamptz not null default now(),
  updated_by   uuid
);

create table public.screen_commands (
  id          bigserial primary key,
  screen_id   uuid not null references public.screens on delete cascade,
  kind        text not null check (kind in ('reload','resync')),
  created_at  timestamptz not null default now(),
  created_by  uuid
);
create index screen_commands_screen_idx on public.screen_commands (screen_id, created_at desc);

create table public.org_admin_notes (
  org_id      uuid primary key references public.organisations on delete cascade,
  note        text check (char_length(note) <= 2000),
  tags        text[] not null default '{}' check (cardinality(tags) <= 8),
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);

create table public.contributions (
  id           bigserial primary key,
  received_on  date not null,
  amount_rm    numeric(10,2) not null check (amount_rm > 0),
  from_name    text check (char_length(from_name) <= 120),
  org_id       uuid references public.organisations on delete set null,
  method       text check (method in ('pindahan','tunai','duitnow','lain')),
  note         text check (char_length(note) <= 300),
  created_by   uuid,
  created_at   timestamptz not null default now()
);

alter table public.platform_audit   enable row level security;
alter table public.support_tickets  enable row level security;
alter table public.broadcasts       enable row level security;
alter table public.feature_flags    enable row level security;
alter table public.screen_commands  enable row level security;
alter table public.org_admin_notes  enable row level security;
alter table public.contributions    enable row level security;
-- No policies: everything goes through the functions below.

-- (Spec: owner select policies for petugas / roster_slots. Not needed: 0012's petugas_select and
--  roster_select already allow public.is_platform_admin(), so "Lihat sebagai" can read them.)

-- ---------------------------------------------------------------------
-- 2. Helpers
-- ---------------------------------------------------------------------
create or replace function public.audit_write(p_action text, p_org uuid, p_target text, p_detail jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_uid uuid := auth.uid(); v_email text;
begin
  if v_uid is not null then
    v_email := coalesce(auth.jwt() ->> 'email', (select email from auth.users where id = v_uid));
  end if;
  insert into platform_audit (actor, actor_email, action, org_id, target, detail)
  values (v_uid, v_email, p_action, p_org, left(p_target, 120), coalesce(p_detail, '{}'::jsonb));
end $$;

create or replace function public.require_platform_admin()
returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
end $$;

-- Normalised masjid name for the duplicate hint (PRD §8.2).
create or replace function public.norm_org_name(p text)
returns text language sql immutable as $$
  select regexp_replace(
           regexp_replace(
             regexp_replace(lower(coalesce(p, '')), '[^a-z]+', ' ', 'g'),
             '\m(masjid|surau|al|as|an|ar|jamek|jamik|jami|kampung|kg)\M', ' ', 'g'),
           '\s+', '', 'g');
$$;

create or replace function public.bump_orgs(p_org_ids uuid[], p_states text[])
returns void language sql security definer set search_path = public as $$
  update organisations set bundle_version = bundle_version + 1
   where status = 'active'
     and (p_org_ids is null or id = any (p_org_ids))
     and (p_states  is null or state = any (p_states));
$$;

-- ---------------------------------------------------------------------
-- 3. Audit triggers
-- ---------------------------------------------------------------------
create or replace function public.audit_organisations()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.audit_write('org.register', new.id, new.short_name,
      jsonb_build_object('zone', new.zone, 'state', new.state, 'kind', new.kind));
  elsif tg_op = 'UPDATE' and new.status is distinct from old.status then
    perform public.audit_write(
      'org.' || case new.status
                  when 'active'    then case when old.status = 'pending' then 'approve' else 'reactivate' end
                  when 'rejected'  then 'reject'
                  when 'suspended' then 'suspend'
                  else 'pending' end,
      new.id, new.short_name,
      jsonb_build_object('from', old.status, 'to', new.status, 'reason', new.status_reason));
  elsif tg_op = 'DELETE' then
    perform public.audit_write('org.delete', old.id, old.short_name,
      jsonb_build_object('zone', old.zone, 'status', old.status));
  end if;
  return null;
end $$;
create trigger audit_organisations after insert or update of status or delete on public.organisations
  for each row execute function public.audit_organisations();

create or replace function public.audit_members()
returns trigger language plpgsql security definer set search_path = public as $$
declare e_new text; e_old text;
begin
  if tg_op in ('INSERT','UPDATE') then select email into e_new from auth.users where id = new.user_id; end if;
  if tg_op in ('UPDATE','DELETE') then select email into e_old from auth.users where id = old.user_id; end if;
  if tg_op = 'INSERT' then
    perform public.audit_write('member.add', new.org_id, e_new, '{}'::jsonb);
  elsif tg_op = 'UPDATE' and new.user_id is distinct from old.user_id then
    perform public.audit_write('member.replace', new.org_id, e_new, jsonb_build_object('from', e_old));
  elsif tg_op = 'DELETE' then
    perform public.audit_write('member.remove', old.org_id, e_old, '{}'::jsonb);
  end if;
  return null;
end $$;
create trigger audit_members after insert or update or delete on public.members
  for each row execute function public.audit_members();

-- Screens: only pair / revoke / remove. Never fires on last_seen_at pings.
create or replace function public.audit_screens()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.audit_write('screen.pair', new.org_id, new.name, jsonb_build_object('screen_id', new.id));
  elsif tg_op = 'UPDATE' then
    perform public.audit_write('screen.revoke', new.org_id, new.name, jsonb_build_object('screen_id', new.id));
  else
    perform public.audit_write('screen.remove', old.org_id, old.name, jsonb_build_object('screen_id', old.id));
  end if;
  return null;
end $$;
create trigger audit_screens_ins after insert on public.screens
  for each row execute function public.audit_screens();
create trigger audit_screens_revoke after update of revoked_at on public.screens
  for each row when (old.revoked_at is null and new.revoked_at is not null)
  execute function public.audit_screens();
create trigger audit_screens_del after delete on public.screens
  for each row execute function public.audit_screens();

-- ---------------------------------------------------------------------
-- 4. Bump TVs when broadcasts or flags change
-- ---------------------------------------------------------------------
create or replace function public.broadcasts_after_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op in ('UPDATE','DELETE') and old.audience in ('tv','both') then
    perform public.bump_orgs(old.org_ids, old.states);
  end if;
  if tg_op in ('INSERT','UPDATE') and new.audience in ('tv','both') then
    perform public.bump_orgs(new.org_ids, new.states);
  end if;
  return null;
end $$;
create trigger broadcasts_after_change after insert or update or delete on public.broadcasts
  for each row execute function public.broadcasts_after_change();

create or replace function public.flags_after_change()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (tg_op <> 'INSERT' and old.enabled_all) or (tg_op <> 'DELETE' and new.enabled_all) then
    perform public.bump_orgs(null, null);
  else
    perform public.bump_orgs(
      (select array_agg(distinct x) from unnest(
         coalesce(case when tg_op <> 'INSERT' then old.org_ids end, '{}') ||
         coalesce(case when tg_op <> 'DELETE' then new.org_ids end, '{}')) x), null);
  end if;
  return null;
end $$;
create trigger flags_after_change after insert or update or delete on public.feature_flags
  for each row execute function public.flags_after_change();

-- ---------------------------------------------------------------------
-- 5. Bundle helpers (called only from screen_bundle; see section 11)
-- ---------------------------------------------------------------------
create or replace function public.bundle_broadcasts(p_org uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', b.id, 'level', b.level, 'title', b.title, 'body', b.body,
           'startsAt', b.starts_at, 'endsAt', b.ends_at) order by b.level desc, b.starts_at), '[]'::jsonb)
    from broadcasts b, organisations o
   where o.id = p_org
     and b.audience in ('tv','both') and b.cancelled_at is null
     and b.ends_at > now() and b.starts_at < now() + interval '7 days'
     and (b.org_ids is null or p_org = any (b.org_ids))
     and (b.states  is null or o.state = any (b.states));
$$;

create or replace function public.bundle_flags(p_org uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(f.key order by f.key), '[]'::jsonb)
    from feature_flags f where f.enabled_all or p_org = any (f.org_ids);
$$;

-- '{}' when nothing is pending, so the 'unchanged' response keeps its size.
create or replace function public.bundle_command(p_screen uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce((
    select jsonb_build_object('cmd', jsonb_build_object('id', c.id, 'kind', c.kind))
      from screen_commands c
     where c.screen_id = p_screen and c.created_at > now() - interval '10 minutes'
     order by c.created_at desc limit 1), '{}'::jsonb);
$$;

-- ---------------------------------------------------------------------
-- 6. Owner read functions
-- ---------------------------------------------------------------------
create or replace function public.platform_overview(p_days int default 90)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_from timestamptz := case when p_days is null then '-infinity'::timestamptz
                                   else now() - make_interval(days => p_days) end;
        r jsonb;
begin
  perform public.require_platform_admin();
  with f as (
    select o.id, o.created_at, o.reviewed_at, o.status,
           (o.reviewed_at is not null and o.status in ('active','suspended')) as approved,
           (select min(s.created_at) from screens s where s.org_id = o.id) as first_screen,
           exists (select 1 from screens s where s.org_id = o.id and s.revoked_at is null
                    and s.last_seen_at > now() - interval '7 days') as active7
      from organisations o where o.created_at >= v_from)
  select jsonb_build_object(
    'generated_at', now(),
    'orgs', (select jsonb_object_agg(status, n) from (select status, count(*) n from organisations group by 1) x),
    'screens', jsonb_build_object(
      'total',  (select count(*) from screens where revoked_at is null),
      'online', (select count(*) from screens where revoked_at is null and last_seen_at > now() - interval '3 minutes')),
    'funnel', jsonb_build_object(
      'days', p_days,
      'registered', (select count(*) from f),
      'approved',   (select count(*) from f where approved),
      'first_tv',   (select count(*) from f where approved and first_screen is not null),
      'active',     (select count(*) from f where approved and first_screen is not null and active7),
      'median_days_to_approve', (select round((percentile_cont(0.5) within group (
                                    order by extract(epoch from reviewed_at - created_at)) / 86400)::numeric, 1)
                                   from f where approved),
      'median_days_to_first_tv', (select round((percentile_cont(0.5) within group (
                                     order by extract(epoch from first_screen - reviewed_at)) / 86400)::numeric, 1)
                                    from f where approved and first_screen is not null)),
    'pending', (select coalesce(jsonb_agg(jsonb_build_object('org_id', id, 'name', short_name, 'zone', zone,
                                  'waiting_days', floor(extract(epoch from now() - created_at) / 86400)) order by created_at), '[]'::jsonb)
                  from (select * from organisations where status = 'pending' order by created_at limit 8) p),
    'tickets', jsonb_build_object(
      'new',      (select count(*) from support_tickets where status = 'baru'),
      'open',     (select count(*) from support_tickets where status in ('baru','dalam_tindakan')),
      'accounts', (select count(*) from support_tickets where status in ('baru','dalam_tindakan')
                                                       and category in ('tukar_akaun','hapus_akaun'))),
    'stale', (select count(*) from organisations o where o.status = 'active'
                 and exists (select 1 from screens s where s.org_id = o.id and s.revoked_at is null
                              and s.last_seen_at > now() - interval '24 hours')
                 and (not exists (select 1 from slides sl where sl.org_id = o.id and sl.status = 'published'
                                    and sl.starts_at <= now() and (sl.ends_at is null or sl.ends_at > now()))
                      or coalesce((select max(updated_at) from slides sl where sl.org_id = o.id), '-infinity') < now() - interval '30 days')),
    'broadcasts_active', (select count(*) from broadcasts where cancelled_at is null and starts_at <= now() and ends_at > now())
  ) into r;
  return r;
end $$;

create or replace function public.platform_orgs(p_status text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  perform public.require_platform_admin();
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.created_at desc), '[]'::jsonb) into r
  from (
    select o.id, o.kind, o.full_name, o.short_name, o.state, o.district, o.zone, o.status, o.status_reason,
           o.contact_phone, o.logo_path is not null as has_logo, o.created_at, o.reviewed_at,
           (select coalesce(jsonb_agg(jsonb_build_object('email', u.email, 'last_sign_in_at', u.last_sign_in_at)
                                      order by m.created_at), '[]'::jsonb)
              from members m join auth.users u on u.id = m.user_id where m.org_id = o.id) as admins,
           (select max(u.last_sign_in_at) from members m join auth.users u on u.id = m.user_id where m.org_id = o.id) as last_admin_sign_in,
           (select count(*) from screens s where s.org_id = o.id and s.revoked_at is null) as screens_total,
           (select count(*) from screens s where s.org_id = o.id and s.revoked_at is null
                                            and s.last_seen_at > now() - interval '3 minutes') as screens_online,
           (select count(*) from slides sl where sl.org_id = o.id and sl.status = 'published'
                                             and sl.starts_at <= now() and (sl.ends_at is null or sl.ends_at > now())) as slides_running,
           (select max(sl.updated_at) from slides sl where sl.org_id = o.id) as slides_updated_at,
           (select coalesce(array_agg(distinct s.theme::text), '{}') from screens s
             where s.org_id = o.id and s.revoked_at is null) as themes,
           (o.status = 'active'
            and exists (select 1 from screens s where s.org_id = o.id and s.revoked_at is null
                         and s.last_seen_at > now() - interval '24 hours')
            and (not exists (select 1 from slides sl where sl.org_id = o.id and sl.status = 'published'
                               and sl.starts_at <= now() and (sl.ends_at is null or sl.ends_at > now()))
                 or coalesce((select max(updated_at) from slides sl where sl.org_id = o.id), '-infinity') < now() - interval '30 days')) as stale,
           case when o.status = 'pending' then (
             select coalesce(jsonb_agg(jsonb_build_object('org_id', d.id, 'name', d.short_name, 'status', d.status,
                                         'why', case when d.contact_phone is not null and d.contact_phone = o.contact_phone
                                                     then 'phone' else 'name' end)), '[]'::jsonb)
               from organisations d
              where d.id <> o.id and d.status <> 'rejected' and d.zone = o.zone
                and ((d.contact_phone is not null and d.contact_phone = o.contact_phone)
                     or public.norm_org_name(d.full_name) = public.norm_org_name(o.full_name)
                     or public.norm_org_name(d.short_name) = public.norm_org_name(o.short_name)
                     or (length(public.norm_org_name(o.short_name)) >= 5 and length(public.norm_org_name(d.short_name)) >= 5
                         and (position(public.norm_org_name(o.short_name) in public.norm_org_name(d.short_name)) > 0
                              or position(public.norm_org_name(d.short_name) in public.norm_org_name(o.short_name)) > 0))))
           end as duplicates,
           n.note, coalesce(n.tags, '{}') as tags
      from organisations o
      left join org_admin_notes n on n.org_id = o.id
     where p_status is null or o.status::text = p_status
  ) t;
  return r;
end $$;

create or replace function public.platform_screens()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_after interval := make_interval(mins => coalesce((select offline_after_min from ops_settings), 30));
        r jsonb;
begin
  perform public.require_platform_admin();
  select coalesce(jsonb_agg(row_to_json(t)::jsonb order by t.org, t.name), '[]'::jsonb) into r
  from (
    select s.id, s.org_id, o.short_name as org, o.state, o.status as org_status, s.name,
           s.theme::text as theme, s.layout::text as layout, s.app_version,
           split_part(coalesce(s.app_version, ''), '+', 1) as web_version,
           substring(s.app_version from '\+apk(.+)$') as apk_version,
           s.last_seen_at, s.revoked_at, s.created_at,
           case when s.last_seen_at is null then 'never'
                when s.last_seen_at > now() - interval '3 minutes' then 'online'
                when s.last_seen_at > now() - v_after
                     and not exists (select 1 from ops_screen_outages x where x.screen_id = s.id and x.closed_at is null) then 'quiet'
                else 'offline' end as status,
           (select x.opened_at from ops_screen_outages x where x.screen_id = s.id and x.closed_at is null) as offline_since,
           (select count(*) from ops_screen_outages x where x.screen_id = s.id and x.opened_at > now() - interval '7 days') as outages_7d,
           (select jsonb_build_object('id', c.id, 'kind', c.kind, 'at', c.created_at,
                                      'received', s.last_seen_at > c.created_at)
              from screen_commands c where c.screen_id = s.id order by c.created_at desc limit 1) as last_cmd
      from screens s join organisations o on o.id = s.org_id
  ) t;
  return r;
end $$;

create or replace function public.platform_growth(p_weeks int default 26)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  v_weeks int := least(greatest(coalesce(p_weeks, 26), 4), 104);
  v_start date := (date_trunc('week', (now() at time zone 'Asia/Kuala_Lumpur')) - make_interval(weeks => v_weeks - 1))::date;
  v_active int := (select count(*) from organisations where status = 'active');
  v_weekly jsonb; v_seen jsonb := '{}'::jsonb; v_feat jsonb; v_petugas int;
begin
  perform public.require_platform_admin();

  if to_regclass('public.usage_daily') is not null then
    execute format($q$select coalesce(jsonb_object_agg(w, n), '{}'::jsonb) from (
                        select date_trunc('week', day)::date::text w, max(orgs_seen) n
                          from public.usage_daily where day >= %L group by 1) x$q$, v_start)
      into v_seen;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
           'week', w::date,
           'registered', (select count(*) from organisations o
                           where (o.created_at at time zone 'Asia/Kuala_Lumpur') >= w
                             and (o.created_at at time zone 'Asia/Kuala_Lumpur') <  w + interval '7 days'),
           'approved',   (select count(*) from organisations o
                           where o.status in ('active','suspended')
                             and (o.reviewed_at at time zone 'Asia/Kuala_Lumpur') >= w
                             and (o.reviewed_at at time zone 'Asia/Kuala_Lumpur') <  w + interval '7 days'),
           'active',     (v_seen ->> (w::date::text))::int) order by w), '[]'::jsonb)
    into v_weekly
    from generate_series(v_start::timestamp, v_start::timestamp + make_interval(weeks => v_weeks - 1), interval '1 week') w;

  if to_regclass('public.petugas') is not null then
    execute 'select count(distinct org_id) from public.petugas p join public.organisations o on o.id = p.org_id
              where o.status = ''active'' and p.active' into v_petugas;
  end if;

  with sc as (select s.* from screens s join organisations o on o.id = s.org_id
               where s.revoked_at is null and o.status = 'active'),
       sl as (select x.* from slides x join organisations o on o.id = x.org_id
               where o.status = 'active' and x.status = 'published' and (x.ends_at is null or x.ends_at > now()))
  select jsonb_agg(f order by f ->> 'group', (f ->> 'orgs')::int desc) into v_feat from (
    select jsonb_build_object('group', 'theme', 'key', theme::text, 'count', count(*), 'orgs', count(distinct org_id)) f
      from sc group by theme
    union all
    select jsonb_build_object('group', 'layout', 'key', layout::text, 'count', count(*), 'orgs', count(distinct org_id))
      from sc group by layout
    union all
    select jsonb_build_object('group', 'template', 'key', coalesce(template_key, 'poster'), 'count', count(*), 'orgs', count(distinct org_id))
      from sl group by coalesce(template_key, 'poster')
    union all
    select jsonb_build_object('group', 'feature', 'key', 'recurrence', 'count', count(*), 'orgs', count(distinct org_id))
      from sl where fields ? 'recurrence'
    union all
    select jsonb_build_object('group', 'feature', 'key', 'roster_people', 'count', null, 'orgs', coalesce(v_petugas, 0))
    union all
    select jsonb_build_object('group', 'feature', 'key', 'two_admins', 'count', null, 'orgs', count(*))
      from (select m.org_id from members m join organisations o on o.id = m.org_id
             where o.status = 'active' group by m.org_id having count(*) >= 2) x
    union all
    select jsonb_build_object('group', 'feature', 'key', 'custom_logo', 'count', null, 'orgs', count(*))
      from organisations where status = 'active' and logo_path is not null
    union all
    select jsonb_build_object('group', 'feature', 'key', 'tv_app', 'count', count(*), 'orgs', count(distinct org_id))
      from sc where app_version like '%+apk%'
  ) z;

  return jsonb_build_object(
    'generated_at', now(), 'weeks', v_weeks, 'active_orgs', v_active,
    'weekly', v_weekly,
    'by_state', (select coalesce(jsonb_agg(jsonb_build_object('state', state, 'active', a, 'pending', p) order by a desc, state), '[]'::jsonb)
                   from (select state, count(*) filter (where status = 'active') a,
                                count(*) filter (where status = 'pending') p
                           from organisations group by state) s),
    'features', coalesce(v_feat, '[]'::jsonb));
end $$;

create or replace function public.platform_audit_list(
  p_before bigint default null, p_limit int default 50, p_org uuid default null, p_prefixes text[] default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  perform public.require_platform_admin();
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', a.id, 'at', a.at, 'actor_email', a.actor_email, 'action', a.action,
           'org_id', a.org_id, 'org', o.short_name, 'target', a.target, 'detail', a.detail) order by a.id desc), '[]'::jsonb)
    into r
    from (select * from platform_audit a
           where (p_before is null or a.id < p_before)
             and (p_org is null or a.org_id = p_org)
             and (p_prefixes is null or split_part(a.action, '.', 1) = any (p_prefixes) or a.action = any (p_prefixes))
           order by a.id desc limit least(greatest(coalesce(p_limit, 50), 1), 200)) a
    left join organisations o on o.id = a.org_id;
  return r;
end $$;

-- ---------------------------------------------------------------------
-- 7. Support tickets
-- ---------------------------------------------------------------------
create or replace function public.ticket_ref(p_id bigint)
returns text language sql immutable as $$ select 'MV-' || lpad(p_id::text, 6, '0'); $$;

create or replace function public.support_submit(
  p_category text, p_message text, p_context jsonb default '{}'::jsonb,
  p_screen uuid default null, p_contact_ok boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_org uuid; v_id bigint; v_ctx jsonb;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  if (select count(*) from support_tickets where user_id = auth.uid() and created_at > now() - interval '24 hours') >= 5 then
    raise exception 'too_many_tickets' using errcode = 'P0001';
  end if;
  select org_id into v_org from members where user_id = auth.uid();
  if p_screen is not null and not exists (select 1 from screens where id = p_screen and org_id = v_org) then
    raise exception 'bad_screen' using errcode = 'P0001';
  end if;
  -- keep only the allowed context keys, each as short text
  select coalesce(jsonb_object_agg(key, left(value #>> '{}', 200)), '{}'::jsonb) into v_ctx
    from jsonb_each(coalesce(p_context, '{}'::jsonb))
   where key in ('page', 'web_version', 'app_version', 'browser', 'lang', 'screen_status');
  insert into support_tickets (org_id, user_id, category, message, context, screen_id, contact_ok)
  values (v_org, auth.uid(), p_category, trim(p_message), v_ctx, p_screen, coalesce(p_contact_ok, false))
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'ref', public.ticket_ref(v_id));
end $$;

create or replace function public.my_tickets()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'ref', public.ticket_ref(t.id), 'category', t.category, 'message', t.message,
           'status', t.status, 'owner_reply', t.owner_reply, 'replied_at', t.replied_at,
           'created_at', t.created_at) order by t.created_at desc), '[]'::jsonb)
    from (select * from support_tickets where user_id = auth.uid() order by created_at desc limit 50) t;
$$;

create or replace function public.platform_tickets(p_status text default null)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  perform public.require_platform_admin();
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', t.id, 'ref', public.ticket_ref(t.id), 'category', t.category, 'message', t.message,
           'context', t.context, 'status', t.status, 'contact_ok', t.contact_ok,
           'owner_reply', t.owner_reply, 'owner_note', t.owner_note, 'github_issue', t.github_issue,
           'created_at', t.created_at, 'updated_at', t.updated_at, 'resolved_at', t.resolved_at,
           'org_id', t.org_id, 'org', o.short_name, 'user_email', u.email,
           'screen_id', t.screen_id, 'screen', s.name, 'screen_last_seen', s.last_seen_at)
           order by (t.status = 'baru') desc, t.created_at desc), '[]'::jsonb) into r
    from (select * from support_tickets
           where p_status is null or status = p_status
              or (p_status = 'open' and status in ('baru','dalam_tindakan'))
           order by created_at desc limit 300) t
    left join organisations o on o.id = t.org_id
    left join auth.users u on u.id = t.user_id
    left join screens s on s.id = t.screen_id;
  return r;
end $$;

-- p keys: status, owner_reply, owner_note, github_issue. Returns what the notify email needs.
create or replace function public.platform_ticket_update(p_id bigint, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t support_tickets; v_reply_changed boolean;
begin
  perform public.require_platform_admin();
  if exists (select 1 from jsonb_object_keys(p) k where k not in ('status','owner_reply','owner_note','github_issue')) then
    raise exception 'bad_key' using errcode = 'P0001';
  end if;
  select * into t from support_tickets where id = p_id for update;
  if not found then raise exception 'ticket_not_found' using errcode = 'P0001'; end if;
  v_reply_changed := p ? 'owner_reply' and (p ->> 'owner_reply') is distinct from t.owner_reply
                     and coalesce(trim(p ->> 'owner_reply'), '') <> '';
  update support_tickets set
    status       = coalesce(p ->> 'status', status),
    owner_reply  = case when p ? 'owner_reply'  then nullif(trim(p ->> 'owner_reply'), '') else owner_reply end,
    owner_note   = case when p ? 'owner_note'   then nullif(trim(p ->> 'owner_note'), '')  else owner_note end,
    github_issue = case when p ? 'github_issue' then (p ->> 'github_issue')::int else github_issue end,
    replied_at   = case when v_reply_changed then now() else replied_at end,
    resolved_at  = case when coalesce(p ->> 'status', status) in ('selesai','ditutup')
                        then coalesce(resolved_at, now()) else null end,
    updated_at   = now()
  where id = p_id returning * into t;
  perform public.audit_write('ticket.update', t.org_id, public.ticket_ref(t.id),
    jsonb_build_object('status', t.status, 'replied', v_reply_changed));
  return jsonb_build_object('id', t.id, 'ref', public.ticket_ref(t.id), 'status', t.status,
    'reply_changed', v_reply_changed, 'owner_reply', t.owner_reply,
    'user_email', (select email from auth.users where id = t.user_id),
    'lang', (select lang from profiles where user_id = t.user_id));
end $$;

-- ---------------------------------------------------------------------
-- 8. Broadcasts, flags, commands, bump, notes, contributions, view-as
-- ---------------------------------------------------------------------
-- p: {id?, audience, level, title, body, starts_at, ends_at, org_ids?, states?}
create or replace function public.platform_broadcast_save(p jsonb)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid;
        v_orgs uuid[]; v_states text[];
begin
  perform public.require_platform_admin();
  if (p ->> 'ends_at')::timestamptz <= now() then raise exception 'ends_in_past' using errcode = 'P0001'; end if;
  if jsonb_typeof(p -> 'org_ids') = 'array' and jsonb_array_length(p -> 'org_ids') > 0 then
    select array_agg(x::uuid) into v_orgs from jsonb_array_elements_text(p -> 'org_ids') x;
  end if;
  if jsonb_typeof(p -> 'states') = 'array' and jsonb_array_length(p -> 'states') > 0 then
    select array_agg(x) into v_states from jsonb_array_elements_text(p -> 'states') x;
  end if;
  if v_id is null then
    insert into broadcasts (audience, level, title, body, starts_at, ends_at, org_ids, states, created_by)
    values (p ->> 'audience', coalesce(p ->> 'level', 'info'), trim(p ->> 'title'), trim(p ->> 'body'),
            (p ->> 'starts_at')::timestamptz, (p ->> 'ends_at')::timestamptz, v_orgs, v_states, auth.uid())
    returning id into v_id;
    perform public.audit_write('broadcast.create', null, trim(p ->> 'title'),
      jsonb_build_object('id', v_id, 'audience', p ->> 'audience'));
  else
    update broadcasts set audience = p ->> 'audience', level = coalesce(p ->> 'level', 'info'),
           title = trim(p ->> 'title'), body = trim(p ->> 'body'),
           starts_at = (p ->> 'starts_at')::timestamptz, ends_at = (p ->> 'ends_at')::timestamptz,
           org_ids = v_orgs, states = v_states
     where id = v_id and cancelled_at is null;
    if not found then raise exception 'broadcast_not_found' using errcode = 'P0001'; end if;
    perform public.audit_write('broadcast.update', null, trim(p ->> 'title'), jsonb_build_object('id', v_id));
  end if;
  return v_id;
end $$;

create or replace function public.platform_broadcast_cancel(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_title text;
begin
  perform public.require_platform_admin();
  update broadcasts set cancelled_at = now() where id = p_id and cancelled_at is null returning title into v_title;
  if v_title is null then raise exception 'broadcast_not_found' using errcode = 'P0001'; end if;
  perform public.audit_write('broadcast.cancel', null, v_title, jsonb_build_object('id', p_id));
end $$;

create or replace function public.platform_broadcasts()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  perform public.require_platform_admin();
  select coalesce(jsonb_agg(to_jsonb(b) || jsonb_build_object('state',
           case when b.cancelled_at is not null then 'cancelled'
                when b.ends_at <= now() then 'ended'
                when b.starts_at > now() then 'scheduled' else 'active' end) order by b.starts_at desc), '[]'::jsonb)
    into r from broadcasts b where b.created_at > now() - interval '90 days' or b.ends_at > now();
  return r;
end $$;

create or replace function public.my_broadcasts()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', b.id, 'level', b.level, 'title', b.title, 'body', b.body,
                                               'endsAt', b.ends_at) order by b.level desc, b.starts_at), '[]'::jsonb)
    from broadcasts b
    left join members m on m.user_id = auth.uid()
    left join organisations o on o.id = m.org_id
   where auth.uid() is not null
     and b.audience in ('admin','both') and b.cancelled_at is null
     and b.starts_at <= now() and b.ends_at > now()
     and ((b.org_ids is null and b.states is null)
          or (o.status = 'active'
              and (b.org_ids is null or o.id = any (b.org_ids))
              and (b.states  is null or o.state = any (b.states))));
$$;

create or replace function public.platform_flag_save(p_key text, p_description text, p_enabled_all boolean, p_org_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_platform_admin();
  insert into feature_flags (key, description, enabled_all, org_ids, updated_by)
  values (p_key, p_description, coalesce(p_enabled_all, false), coalesce(p_org_ids, '{}'), auth.uid())
  on conflict (key) do update
     set description = excluded.description, enabled_all = excluded.enabled_all,
         org_ids = excluded.org_ids, updated_at = now(), updated_by = auth.uid();
  perform public.audit_write('flag.save', null, p_key,
    jsonb_build_object('enabled_all', coalesce(p_enabled_all, false), 'orgs', cardinality(coalesce(p_org_ids, '{}'))));
end $$;

create or replace function public.platform_flag_delete(p_key text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_platform_admin();
  delete from feature_flags where key = p_key;
  perform public.audit_write('flag.delete', null, p_key, '{}'::jsonb);
end $$;

create or replace function public.platform_flags()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  perform public.require_platform_admin();
  select coalesce(jsonb_agg(jsonb_build_object('key', f.key, 'description', f.description,
           'enabled_all', f.enabled_all, 'org_ids', f.org_ids, 'updated_at', f.updated_at,
           'orgs', (select coalesce(jsonb_agg(jsonb_build_object('id', o.id, 'name', o.short_name)), '[]'::jsonb)
                      from organisations o where o.id = any (f.org_ids))) order by f.key), '[]'::jsonb)
    into r from feature_flags f;
  return r;
end $$;

create or replace function public.my_flags()
returns text[] language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(f.key order by f.key), '{}')
    from feature_flags f
   where f.enabled_all
      or exists (select 1 from members m where m.user_id = auth.uid() and m.org_id = any (f.org_ids));
$$;

-- p_scope: 'screen' (p_id = screen) | 'org' (p_id = org) | 'all' (p_id ignored). Returns screens targeted.
create or replace function public.platform_command(p_scope text, p_id uuid, p_kind text)
returns int language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  perform public.require_platform_admin();
  if p_kind not in ('reload','resync') then raise exception 'bad_kind' using errcode = 'P0001'; end if;
  if p_scope not in ('screen','org','all') then raise exception 'bad_scope' using errcode = 'P0001'; end if;
  delete from screen_commands where created_at < now() - interval '1 day';
  insert into screen_commands (screen_id, kind, created_by)
  select s.id, p_kind, auth.uid() from screens s
   where s.revoked_at is null
     and case p_scope
           when 'screen' then s.id = p_id
           when 'org'    then s.org_id = p_id
           when 'all'    then s.last_seen_at > now() - interval '7 days'
           else false end;
  get diagnostics v_n = row_count;
  perform public.audit_write('screen.command',
    case when p_scope = 'org' then p_id when p_scope = 'screen' then (select org_id from screens where id = p_id) end,
    p_scope || ':' || p_kind, jsonb_build_object('screens', v_n, 'id', p_id));
  return v_n;
end $$;

create or replace function public.platform_bump(p_org uuid default null)
returns int language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  perform public.require_platform_admin();
  update organisations set bundle_version = bundle_version + 1
   where status = 'active' and (p_org is null or id = p_org);
  get diagnostics v_n = row_count;
  perform public.audit_write('org.bump', p_org, case when p_org is null then 'semua' end, jsonb_build_object('orgs', v_n));
  return v_n;
end $$;

create or replace function public.platform_org_note_save(p_org uuid, p_note text, p_tags text[])
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_platform_admin();
  insert into org_admin_notes (org_id, note, tags, updated_by)
  values (p_org, nullif(trim(p_note), ''), coalesce(p_tags, '{}'), auth.uid())
  on conflict (org_id) do update set note = excluded.note, tags = excluded.tags,
                                     updated_at = now(), updated_by = auth.uid();
  perform public.audit_write('org.note', p_org, null, jsonb_build_object('tags', coalesce(p_tags, '{}')));
end $$;

-- p: {id?, received_on, amount_rm, from_name, org_id, method, note}
create or replace function public.platform_contribution_save(p jsonb)
returns bigint language plpgsql security definer set search_path = public as $$
declare v_id bigint := nullif(p ->> 'id', '')::bigint;
begin
  perform public.require_platform_admin();
  if v_id is null then
    insert into contributions (received_on, amount_rm, from_name, org_id, method, note, created_by)
    values ((p ->> 'received_on')::date, (p ->> 'amount_rm')::numeric, nullif(trim(p ->> 'from_name'), ''),
            nullif(p ->> 'org_id', '')::uuid, nullif(p ->> 'method', ''), nullif(trim(p ->> 'note'), ''), auth.uid())
    returning id into v_id;
    perform public.audit_write('contribution.create', nullif(p ->> 'org_id', '')::uuid, null, jsonb_build_object('id', v_id));
  else
    update contributions set received_on = (p ->> 'received_on')::date, amount_rm = (p ->> 'amount_rm')::numeric,
           from_name = nullif(trim(p ->> 'from_name'), ''), org_id = nullif(p ->> 'org_id', '')::uuid,
           method = nullif(p ->> 'method', ''), note = nullif(trim(p ->> 'note'), '')
     where id = v_id;
    if not found then raise exception 'contribution_not_found' using errcode = 'P0001'; end if;
    perform public.audit_write('contribution.update', nullif(p ->> 'org_id', '')::uuid, null, jsonb_build_object('id', v_id));
  end if;
  return v_id;
end $$;

create or replace function public.platform_contribution_delete(p_id bigint)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_platform_admin();
  delete from contributions where id = p_id;
  perform public.audit_write('contribution.delete', null, null, jsonb_build_object('id', p_id));
end $$;

create or replace function public.platform_contributions()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb; v_today date := (now() at time zone 'Asia/Kuala_Lumpur')::date;
begin
  perform public.require_platform_admin();
  select jsonb_build_object(
    'items', coalesce((select jsonb_agg(to_jsonb(c) || jsonb_build_object('org', o.short_name)
                                        order by c.received_on desc, c.id desc)
                         from contributions c left join organisations o on o.id = c.org_id), '[]'::jsonb),
    'total_year', (select coalesce(sum(amount_rm), 0) from contributions
                    where extract(year from received_on) = extract(year from v_today)),
    'total_12m',  (select coalesce(sum(amount_rm), 0) from contributions where received_on > v_today - 365),
    'total_all',  (select coalesce(sum(amount_rm), 0) from contributions)) into r;
  return r;
end $$;

create or replace function public.platform_log_view_as(p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.require_platform_admin();
  perform public.audit_write('view_as.open', p_org, (select short_name from organisations where id = p_org), '{}'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 9. Delete a masjid (Edge Function platform-delete-org, PRD §8.6)
-- ---------------------------------------------------------------------
-- Step 1, as the signed-in owner: checks the typed confirmation and returns what to remove.
create or replace function public.platform_delete_org_prepare(p_org uuid, p_confirm text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare o organisations;
begin
  perform public.require_platform_admin();
  select * into o from organisations where id = p_org;
  if not found then raise exception 'org_not_found' using errcode = 'P0001'; end if;
  if lower(trim(coalesce(p_confirm, ''))) <> lower(trim(o.short_name)) then
    raise exception 'confirm_mismatch' using errcode = 'P0001';
  end if;
  return jsonb_build_object(
    'org_id', o.id, 'short_name', o.short_name, 'actor', auth.uid(),
    'paths', (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from (
                select path x from media where org_id = o.id
                union select o.logo_path where o.logo_path is not null) z),
    'admins', (select coalesce(jsonb_agg(jsonb_build_object('user_id', m.user_id, 'email', u.email)), '[]'::jsonb)
                 from members m join auth.users u on u.id = m.user_id where m.org_id = o.id),
    'counts', jsonb_build_object(
      'screens', (select count(*) from screens where org_id = o.id),
      'slides',  (select count(*) from slides  where org_id = o.id),
      'media',   (select count(*) from media   where org_id = o.id)));
end $$;

-- Step 2, service role only, after the Storage files are removed.
create or replace function public.platform_delete_org_finish(p_org uuid, p_actor uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o organisations; v_counts jsonb;
begin
  if not exists (select 1 from platform_admins where user_id = p_actor) then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  select * into o from organisations where id = p_org for update;
  if not found then raise exception 'org_not_found' using errcode = 'P0001'; end if;
  v_counts := jsonb_build_object(
    'screens', (select count(*) from screens where org_id = p_org),
    'slides',  (select count(*) from slides  where org_id = p_org),
    'media',   (select count(*) from media   where org_id = p_org));
  insert into platform_audit (actor, actor_email, action, org_id, target, detail)
  values (p_actor, (select email from auth.users where id = p_actor), 'org.purge', p_org, o.short_name,
          v_counts || jsonb_build_object('zone', o.zone));
  -- slides first: slides.media_id is ON DELETE RESTRICT, so a plain cascade could fail
  delete from slides where org_id = p_org;
  delete from organisations where id = p_org;
  return v_counts;
end $$;

-- ---------------------------------------------------------------------
-- 10. Grants
-- ---------------------------------------------------------------------
revoke execute on function public.audit_write(text, uuid, text, jsonb)          from public, anon, authenticated;
revoke execute on function public.require_platform_admin()                     from public, anon, authenticated;
revoke execute on function public.bump_orgs(uuid[], text[])                    from public, anon, authenticated;
revoke execute on function public.bundle_broadcasts(uuid)                      from public, anon, authenticated;
revoke execute on function public.bundle_flags(uuid)                           from public, anon, authenticated;
revoke execute on function public.bundle_command(uuid)                         from public, anon, authenticated;
revoke execute on function public.audit_organisations()                        from public, anon, authenticated;
revoke execute on function public.audit_members()                              from public, anon, authenticated;
revoke execute on function public.audit_screens()                              from public, anon, authenticated;
revoke execute on function public.broadcasts_after_change()                    from public, anon, authenticated;
revoke execute on function public.flags_after_change()                         from public, anon, authenticated;
revoke execute on function public.platform_delete_org_finish(uuid, uuid)       from public, anon, authenticated;
grant  execute on function public.platform_delete_org_finish(uuid, uuid)       to service_role;

revoke execute on function
  public.platform_overview(int), public.platform_orgs(text), public.platform_screens(),
  public.platform_growth(int), public.platform_audit_list(bigint, int, uuid, text[]),
  public.support_submit(text, text, jsonb, uuid, boolean), public.my_tickets(),
  public.platform_tickets(text), public.platform_ticket_update(bigint, jsonb),
  public.platform_broadcast_save(jsonb), public.platform_broadcast_cancel(uuid), public.platform_broadcasts(),
  public.my_broadcasts(), public.platform_flag_save(text, text, boolean, uuid[]), public.platform_flag_delete(text),
  public.platform_flags(), public.my_flags(), public.platform_command(text, uuid, text), public.platform_bump(uuid),
  public.platform_org_note_save(uuid, text, text[]), public.platform_contribution_save(jsonb),
  public.platform_contribution_delete(bigint), public.platform_contributions(), public.platform_log_view_as(uuid),
  public.platform_delete_org_prepare(uuid, text)
  from public, anon;
grant execute on function
  public.platform_overview(int), public.platform_orgs(text), public.platform_screens(),
  public.platform_growth(int), public.platform_audit_list(bigint, int, uuid, text[]),
  public.support_submit(text, text, jsonb, uuid, boolean), public.my_tickets(),
  public.platform_tickets(text), public.platform_ticket_update(bigint, jsonb),
  public.platform_broadcast_save(jsonb), public.platform_broadcast_cancel(uuid), public.platform_broadcasts(),
  public.my_broadcasts(), public.platform_flag_save(text, text, boolean, uuid[]), public.platform_flag_delete(text),
  public.platform_flags(), public.my_flags(), public.platform_command(text, uuid, text), public.platform_bump(uuid),
  public.platform_org_note_save(uuid, text, text[]), public.platform_contribution_save(jsonb),
  public.platform_contribution_delete(bigint), public.platform_contributions(), public.platform_log_view_as(uuid),
  public.platform_delete_org_prepare(uuid, text)
  to authenticated;
-- norm_org_name and ticket_ref are harmless pure helpers; keep them private anyway:
revoke execute on function public.norm_org_name(text), public.ticket_ref(bigint) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- 11. screen_bundle: the 0013 definition (identical to the live one on 2027-01-01), with three changes:
--   (a) 'unchanged' gains || bundle_command(s.id)  ('{}' when nothing is pending, so the size is unchanged)
--   (b) 'ok' gains 'broadcasts' and 'flags'
--   (c) 'ok' gains || bundle_command(s.id)
-- Usage telemetry, sound, islamicEvents, roster, kuliahSchedule, the signature and the grants stay.
-- ---------------------------------------------------------------------
create or replace function public.screen_bundle(p_secret text, p_since bigint default 0, p_app_version text default null, p_view_mode text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_hash text := public.secret_hash(p_secret); s screens; o organisations; st org_settings; v_out jsonb;
        v_mode text := case when p_view_mode in ('app', 'tab', 'window') then p_view_mode end;
begin
  select * into s from screens where device_secret_hash = v_hash;
  if not found or s.revoked_at is not null then
    return jsonb_build_object('status', 'revoked');
  end if;
  select * into o from organisations where id = s.org_id;
  if o.status <> 'active' then
    return jsonb_build_object('status', 'suspended');
  end if;

  if s.last_seen_at is null or s.last_seen_at < now() - interval '60 seconds'
     or s.app_version is distinct from p_app_version
     or (v_mode is not null and s.view_mode is distinct from v_mode) then
    update screens set last_seen_at = now(), app_version = coalesce(p_app_version, app_version),
                       view_mode = coalesce(v_mode, view_mode)
     where id = s.id;
  end if;

  if o.bundle_version <= coalesce(p_since, 0) then
    v_out := jsonb_build_object('status', 'unchanged', 'version', o.bundle_version)
             || public.bundle_command(s.id);
    -- usage: count an "unchanged" reply
    perform public.usage_note_ping(s.id, o.id, false, octet_length(v_out::text));
    return v_out;
  end if;

  select * into st from org_settings where org_id = o.id;

  v_out := jsonb_build_object(
    'status', 'ok',
    'version', o.bundle_version,
    'screen', jsonb_build_object('id', s.id, 'name', s.name, 'theme', s.theme, 'layout', s.layout, 'sound', s.sound),
    'org', jsonb_build_object('fullName', o.full_name, 'shortName', o.short_name, 'kind', o.kind,
                              'zone', o.zone, 'accentColor', o.accent_color, 'logoPath', o.logo_path),
    'settings', jsonb_build_object('iqamahMin', st.iqamah_min, 'durations', st.durations,
                                   'clock24h', st.clock_24h, 'showArabic', st.show_arabic, 'ticker', st.ticker),
    'slides', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', sl.id, 'type', sl.type, 'templateKey', sl.template_key, 'fields', sl.fields,
               'startsAt', sl.starts_at, 'endsAt', sl.ends_at, 'durationS', sl.duration_s,
               'daysOfWeek', sl.days_of_week, 'priority', sl.priority, 'sortOrder', sl.sort_order,
               'media', case when m.id is null then null else
                          jsonb_build_object('path', m.path, 'width', m.width, 'height', m.height) end)
             order by sl.sort_order, sl.created_at)
        from slides sl
        left join media m on m.id = sl.media_id
       where sl.org_id = o.id
         and sl.status = 'published'
         and (sl.ends_at is null or sl.ends_at > now())
         and sl.starts_at < now() + interval '7 days'
         and (sl.screen_ids is null or s.id = any (sl.screen_ids))
    ), '[]'::jsonb),
    'islamicEvents', public.bundle_islamic_events(),
    'roster',        public.bundle_roster(o.id),
    'kuliahSchedule', public.bundle_kuliah(o.id),
    'broadcasts',     public.bundle_broadcasts(o.id),
    'flags',          public.bundle_flags(o.id)
  ) || public.bundle_command(s.id);
  -- usage: count a full bundle
  perform public.usage_note_ping(s.id, o.id, true, octet_length(v_out::text));
  return v_out;
end $$;

commit;

-- ---------------------------------------------------------------------
-- 12. Cleanup schedule (SQL editor, optional): audit kept 2 years, tickets closed > 2 years
-- ---------------------------------------------------------------------
-- select cron.schedule('masjidview-owner-cleanup', '45 19 * * *', $$
--   delete from public.platform_audit where at < now() - interval '2 years';
--   delete from public.support_tickets where status in ('selesai','ditutup') and resolved_at < now() - interval '2 years';
--   delete from public.screen_commands where created_at < now() - interval '1 day';
--   delete from public.broadcasts where ends_at < now() - interval '1 year';
-- $$);
