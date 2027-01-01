-- 0019 — Auto-approval of new registrations (_specs/95 §12, owner panel P10).
-- Apply in the Supabase SQL Editor (masjidview-dev IS production). Safe to run once; re-running is harmless
-- except that the drop/create of register_org is repeated.
--
--  1. ops_settings: auto_approve (default on) and auto_approve_daily_max (default 10, 1–100).
--  2. zone_state(): the state a JAKIM zone code belongs to (src/data/zones.json prefixes).
--  3. org_duplicates(): the duplicate hint, shared by platform_orgs and register_org (was inline in platform_orgs).
--  4. platform_orgs: the live definition with the inline duplicate block replaced by org_duplicates().
--  5. audit_organisations: the insert row gets detail.auto = true, or detail.held = <reason>.
--  6. register_org: same arguments; active straight away unless held; returns {id, status, held_reason}.
--  7. platform_mark_checked(): the owner's "OK" on an auto-approved masjid.
--  8. platform_new_unchecked(): rows for Ringkasan → "Baru didaftar — semak".
--  9. ops_update_settings accepts the two new keys.

-- ---------------------------------------------------------------------
-- 1. Settings
-- ---------------------------------------------------------------------
alter table public.ops_settings
  add column if not exists auto_approve boolean not null default true,
  add column if not exists auto_approve_daily_max int not null default 10;
do $$ begin
  alter table public.ops_settings add constraint ops_settings_auto_approve_daily_max_range
    check (auto_approve_daily_max between 1 and 100);
exception when duplicate_object then null; end $$;

-- ---------------------------------------------------------------------
-- 2. Zone → state (the prefixes in src/data/zones.json; one state per prefix)
-- ---------------------------------------------------------------------
create or replace function public.zone_state(p_zone text)
returns text language sql immutable set search_path = public as $$
  select case upper(left(coalesce(p_zone, ''), 3))
    when 'JHR' then 'Johor'            when 'KDH' then 'Kedah'
    when 'KTN' then 'Kelantan'         when 'MLK' then 'Melaka'
    when 'NGS' then 'Negeri Sembilan'  when 'PHG' then 'Pahang'
    when 'PLS' then 'Perlis'           when 'PNG' then 'Pulau Pinang'
    when 'PRK' then 'Perak'            when 'SBH' then 'Sabah'
    when 'SGR' then 'Selangor'         when 'SWK' then 'Sarawak'
    when 'TRG' then 'Terengganu'       when 'WLY' then 'Wilayah Persekutuan'
  end;
$$;

-- ---------------------------------------------------------------------
-- 3. Duplicate hint (same rule platform_orgs used inline since 0017)
--    Other non-rejected masjids in the same zone with the same phone, the same normalised name,
--    or (both ≥ 5 letters) one short name inside the other.
-- ---------------------------------------------------------------------
create or replace function public.org_duplicates(p_self uuid, p_zone text, p_full_name text, p_short_name text, p_phone text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('org_id', d.id, 'name', d.short_name, 'status', d.status,
                              'why', case when d.contact_phone is not null and d.contact_phone = p_phone
                                          then 'phone' else 'name' end)), '[]'::jsonb)
    from organisations d
   where d.id is distinct from p_self and d.status <> 'rejected' and d.zone = p_zone
     and ((d.contact_phone is not null and d.contact_phone = p_phone)
          or public.norm_org_name(d.full_name) = public.norm_org_name(p_full_name)
          or public.norm_org_name(d.short_name) = public.norm_org_name(p_short_name)
          or (length(public.norm_org_name(p_short_name)) >= 5 and length(public.norm_org_name(d.short_name)) >= 5
              and (position(public.norm_org_name(p_short_name) in public.norm_org_name(d.short_name)) > 0
                   or position(public.norm_org_name(d.short_name) in public.norm_org_name(p_short_name)) > 0)));
$$;

-- ---------------------------------------------------------------------
-- 4. platform_orgs: live definition (2027-01-01), duplicates block → org_duplicates(). Nothing else changed.
-- ---------------------------------------------------------------------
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
           case when o.status = 'pending'
                then public.org_duplicates(o.id, o.zone, o.full_name, o.short_name, o.contact_phone) end as duplicates,
           n.note, coalesce(n.tags, '{}') as tags
      from organisations o
      left join org_admin_notes n on n.org_id = o.id
     where p_status is null or o.status::text = p_status
  ) t;
  return r;
end $$;

-- ---------------------------------------------------------------------
-- 5. Audit: register_org sets app.register_held (transaction-local) before the insert.
-- ---------------------------------------------------------------------
create or replace function public.audit_organisations()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_held text;
begin
  if tg_op = 'INSERT' then
    v_held := nullif(current_setting('app.register_held', true), '');
    perform public.audit_write('org.register', new.id, new.short_name,
      jsonb_build_object('zone', new.zone, 'state', new.state, 'kind', new.kind)
      || case when new.status = 'active' then jsonb_build_object('auto', true)
              when v_held is not null   then jsonb_build_object('held', v_held)
              else '{}'::jsonb end);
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

-- ---------------------------------------------------------------------
-- 6. register_org (0006 + the §12.1 rule). The return type changes uuid → jsonb, so drop/create.
--    The web app accepts both answers for one deploy (src/admin/register/backend.ts).
-- ---------------------------------------------------------------------
drop function if exists public.register_org(text,text,text,text,text,text,text,text);
create function public.register_org(
  p_kind text, p_full_name text, p_short_name text, p_state text, p_district text, p_zone text,
  p_address text default null, p_phone text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_id uuid; v_old uuid; v_old_status public.org_status;
        v_zone text := upper(p_zone); v_full text := trim(p_full_name); v_short text := trim(p_short_name);
        v_on boolean; v_max int; v_held text;
begin
  if auth.uid() is null then raise exception 'not_authenticated' using errcode = '28000'; end if;
  -- one masjid per account; a rejected registration may be replaced by a new one
  select m.org_id, o.status into v_old, v_old_status
    from members m join organisations o on o.id = m.org_id
   where m.user_id = auth.uid();
  if v_old is not null then
    if v_old_status = 'rejected' then
      delete from organisations where id = v_old;
    else
      raise exception 'already_has_org' using errcode = 'P0001';
    end if;
  end if;

  -- §12.1: active straight away unless one of these holds (first match wins)
  select auto_approve, auto_approve_daily_max into v_on, v_max from ops_settings where id;
  if not coalesce(v_on, false) then
    v_held := 'off';
  elsif public.zone_state(v_zone) is distinct from p_state then
    v_held := 'zone_state';
  elsif jsonb_array_length(public.org_duplicates(null, v_zone, v_full, v_short, p_phone)) > 0 then
    v_held := 'duplicate';
  elsif (select count(*) from platform_audit
          where action = 'org.register' and (detail ->> 'auto') = 'true'
            and at > now() - interval '24 hours') >= coalesce(v_max, 10) then
    v_held := 'daily_max';
  end if;
  perform set_config('app.register_held', coalesce(v_held, ''), true);

  insert into organisations (kind, full_name, short_name, state, district, zone, address, contact_phone, created_by,
                             status, reviewed_at)
  values (p_kind, v_full, v_short, p_state, p_district, v_zone, p_address, p_phone, auth.uid(),
          case when v_held is null then 'active'::public.org_status else 'pending'::public.org_status end,
          case when v_held is null then now() end)   -- reviewed_by stays null = approved automatically
  returning id into v_id;
  insert into members (org_id, user_id, role) values (v_id, auth.uid(), 'pentadbir');
  insert into org_settings (org_id) values (v_id);
  perform set_config('app.register_held', '', true);
  return jsonb_build_object('id', v_id,
                            'status', case when v_held is null then 'active' else 'pending' end,
                            'held_reason', v_held);
end $$;

-- ---------------------------------------------------------------------
-- 7. Owner "OK" on an auto-approved masjid
-- ---------------------------------------------------------------------
create or replace function public.platform_mark_checked(p_org uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_name text;
begin
  perform public.require_platform_admin();
  update organisations set reviewed_by = auth.uid()
   where id = p_org and status = 'active' and reviewed_by is null
  returning short_name into v_name;
  if not found then raise exception 'not_unchecked' using errcode = 'P0001'; end if;
  perform public.audit_write('org.checked', p_org, v_name, '{}'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 8. Ringkasan → "Baru didaftar — semak": auto-approved in the last 14 days, not checked yet, oldest first
-- ---------------------------------------------------------------------
create or replace function public.platform_new_unchecked()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare r jsonb;
begin
  perform public.require_platform_admin();
  select coalesce(jsonb_agg(jsonb_build_object(
           'org_id', o.id, 'name', o.short_name, 'full_name', o.full_name, 'zone', o.zone, 'state', o.state,
           'created_at', o.created_at,
           'zone_state_ok', public.zone_state(o.zone) is not distinct from o.state,
           'duplicates', public.org_duplicates(o.id, o.zone, o.full_name, o.short_name, o.contact_phone),
           'screens', (select count(*) from screens s where s.org_id = o.id and s.revoked_at is null))
         order by o.created_at), '[]'::jsonb) into r
    from organisations o
   where o.status = 'active' and o.reviewed_by is null and o.reviewed_at is not null
     and o.created_at > now() - interval '14 days';
  return r;
end $$;

-- ---------------------------------------------------------------------
-- 9. ops_update_settings (0018 definition + auto_approve, auto_approve_daily_max)
-- ---------------------------------------------------------------------
create or replace function public.ops_update_settings(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_platform_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if exists (select 1 from jsonb_object_keys(p) k
              where k not in ('telegram_chat_id','alert_mode','offline_after_min','quiet_from','quiet_to',
                              'digest_hour','burst_orgs','dates','notes','auto_approve','auto_approve_daily_max')) then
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
    auto_approve      = case when p ? 'auto_approve'      then (p ->> 'auto_approve')::boolean else auto_approve end,
    auto_approve_daily_max = case when p ? 'auto_approve_daily_max' then (p ->> 'auto_approve_daily_max')::int else auto_approve_daily_max end,
    updated_at = now(), updated_by = auth.uid()
  where id;
  perform public.audit_write('ops.settings', null, null, jsonb_build_object('keys', (select jsonb_agg(k) from jsonb_object_keys(p) k)));
end $$;

-- ---------------------------------------------------------------------
-- Grants (register_org: the same lines as 0006)
-- ---------------------------------------------------------------------
revoke execute on function public.register_org(text,text,text,text,text,text,text,text) from public, anon;
grant  execute on function public.register_org(text,text,text,text,text,text,text,text) to authenticated;
revoke execute on function public.platform_mark_checked(uuid), public.platform_new_unchecked() from public, anon;
grant  execute on function public.platform_mark_checked(uuid), public.platform_new_unchecked() to authenticated;
-- helpers: only used inside security-definer functions
revoke execute on function public.zone_state(text), public.org_duplicates(uuid, text, text, text, text)
  from public, anon, authenticated;
