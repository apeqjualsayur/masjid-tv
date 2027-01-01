-- 0020 — Video slides, V1 (_specs/98-PRD-video-slides.md).
-- Apply in the Supabase SQL Editor (masjidview-dev IS production). Safe to run more than once.
--
--  1. slide_type gets 'video'. The new value is never cast in this script (type::text is compared
--     instead), so it works inside the editor's single transaction.
--  2. ops_settings.video_enabled (default OFF: the owner turns it on after the TV side, V2, is live).
--  3. media: kind 'video', duration_s, thumb_path (a WebP in bucket media), bytes up to 25 MB for video.
--  4. slides: type video needs a media row; the trigger checks the kind and sets duration_s from the video.
--  5. Bucket 'video' (public, 25 MB, video/mp4) + insert/select/delete policies. Insert also checks the
--     switch, at most 4 files per masjid (3 in use + 1 while replacing) and 600 MB for the whole platform.
--  6. media trigger for video rows: switch on, file really uploaded (its real size is stored), ≤ 4 rows
--     and ≤ 85 MB per masjid. The admin page keeps to 3 videos / 60 MB; this is the hard guard.
--  7. video_quota(org): what the admin page needs (switch, use, limits).
--  8. screen_bundle: media carries kind, durationS, thumbPath; video slides only while the switch is on.
--  9. ops_update_settings accepts video_enabled; flipping it refreshes the TVs of masjids with videos.

-- ---------------------------------------------------------------------
-- 1. Slide type
-- ---------------------------------------------------------------------
alter type public.slide_type add value if not exists 'video';

-- ---------------------------------------------------------------------
-- 2. Switch
-- ---------------------------------------------------------------------
alter table public.ops_settings add column if not exists video_enabled boolean not null default false;

-- ---------------------------------------------------------------------
-- 3. media
-- ---------------------------------------------------------------------
alter table public.media
  add column if not exists duration_s numeric(6,2),
  add column if not exists thumb_path text;
alter table public.media drop constraint if exists media_kind_check;
alter table public.media add constraint media_kind_check
  check (kind in ('logo', 'poster', 'photo', 'qr', 'video'));
alter table public.media drop constraint if exists media_bytes_check;
alter table public.media add constraint media_bytes_check
  check (bytes > 0 and bytes <= case when kind = 'video' then 25000000 else 2000000 end);
alter table public.media drop constraint if exists media_video_shape;
alter table public.media add constraint media_video_shape
  check (case when kind = 'video'
           then duration_s > 0 and duration_s <= 60.5
                and path like '%.mp4'
                and thumb_path is not null and split_part(thumb_path, '/', 1) = org_id::text
           else duration_s is null and thumb_path is null end);

-- ---------------------------------------------------------------------
-- 4. slides
-- ---------------------------------------------------------------------
alter table public.slides drop constraint if exists slides_check;
alter table public.slides add constraint slides_check
  check ((type::text in ('poster', 'video') and media_id is not null and template_key is null)
      or (type::text = 'template' and template_key is not null));

create or replace function public.slides_media_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare m media;
begin
  if new.media_id is null then return new; end if;
  select * into m from media where id = new.media_id;
  if not found then return new; end if; -- the foreign key reports it
  if m.org_id <> new.org_id then raise exception 'media_other_org' using errcode = 'P0001'; end if;
  if new.type::text = 'video' then
    if m.kind <> 'video' then raise exception 'video_media_kind' using errcode = 'P0001'; end if;
    new.duration_s := greatest(5, least(120, ceil(m.duration_s)::int));
  elsif m.kind = 'video' then
    raise exception 'video_media_kind' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists slides_media_guard on public.slides;
create trigger slides_media_guard before insert or update of type, media_id, duration_s, org_id on public.slides
  for each row execute function public.slides_media_guard();

-- ---------------------------------------------------------------------
-- 5. Bucket 'video' + policies
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('video', 'video', true, 25000000, array['video/mp4'])
on conflict (id) do update set public = true, file_size_limit = 25000000, allowed_mime_types = array['video/mp4'];

/** True when this user may upload one more video file for p_org right now. */
create or replace function public.video_upload_ok(p_org uuid)
returns boolean language sql stable security definer set search_path = public, storage as $$
  select public.is_member(p_org)
     and public.is_active_org(p_org)
     and coalesce((select video_enabled from public.ops_settings limit 1), false)
     and (select count(*) from storage.objects o
           where o.bucket_id = 'video' and (storage.foldername(o.name))[1] = p_org::text) < 4
     and (select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o
           where o.bucket_id = 'video') < 600000000;
$$;

drop policy if exists video_obj_insert on storage.objects;
create policy video_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'video'
              and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
              and public.video_upload_ok(((storage.foldername(name))[1])::uuid));
drop policy if exists video_obj_select on storage.objects;
create policy video_obj_select on storage.objects for select to authenticated
  using (case
           when bucket_id = 'video' and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             then public.is_member(((storage.foldername(name))[1])::uuid)
           else false
         end);
drop policy if exists video_obj_delete on storage.objects;
create policy video_obj_delete on storage.objects for delete to authenticated
  using (case
           when bucket_id = 'video' and (storage.foldername(name))[1] ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
             then public.is_member(((storage.foldername(name))[1])::uuid)
           else false
         end);

-- ---------------------------------------------------------------------
-- 6. media trigger for video rows
-- ---------------------------------------------------------------------
create or replace function public.media_video_guard()
returns trigger language plpgsql security definer set search_path = public, storage as $$
declare v_size bigint; v_found boolean;
begin
  if new.kind <> 'video' then return new; end if;
  if tg_op = 'UPDATE' and old.kind = 'video' and new.path = old.path and new.bytes = old.bytes then return new; end if;
  if not coalesce((select video_enabled from public.ops_settings limit 1), false) then
    raise exception 'video_disabled' using errcode = 'P0001';
  end if;
  select true, (o.metadata->>'size')::bigint into v_found, v_size
    from storage.objects o where o.bucket_id = 'video' and o.name = new.path;
  if not coalesce(v_found, false) then raise exception 'video_missing' using errcode = 'P0001'; end if;
  new.bytes := coalesce(v_size, new.bytes);
  if (select count(*) from media where org_id = new.org_id and kind = 'video' and id <> new.id) >= 4
     or (select coalesce(sum(bytes), 0) from media where org_id = new.org_id and kind = 'video' and id <> new.id) + new.bytes > 85000000 then
    raise exception 'video_quota' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists media_video_guard on public.media;
create trigger media_video_guard before insert or update on public.media
  for each row execute function public.media_video_guard();

-- ---------------------------------------------------------------------
-- 7. video_quota(org) for the admin page
-- ---------------------------------------------------------------------
create or replace function public.video_quota(p_org uuid)
returns jsonb language plpgsql stable security definer set search_path = public, storage as $$
begin
  if not public.is_member(p_org) and not public.is_platform_admin() then
    raise exception 'not_allowed' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'enabled', coalesce((select video_enabled from ops_settings limit 1), false),
    'count', (select count(*) from media where org_id = p_org and kind = 'video'),
    'bytes', (select coalesce(sum(bytes), 0) from media where org_id = p_org and kind = 'video'),
    'maxCount', 3,
    'maxBytes', 60000000,
    'fileMaxBytes', 25000000,
    'maxSeconds', 60,
    'platformFull', (select coalesce(sum((o.metadata->>'size')::bigint), 0) from storage.objects o
                      where o.bucket_id = 'video') >= 600000000);
end $$;

-- ---------------------------------------------------------------------
-- 8. screen_bundle (latest: 0012/0013 via pg_get_functiondef on 2027-01-01) — media gains kind,
--    durationS and thumbPath; video slides only while the switch is on. Nothing else changes.
-- ---------------------------------------------------------------------
create or replace function public.screen_bundle(p_secret text, p_since bigint default 0, p_app_version text default null, p_view_mode text default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_hash text := public.secret_hash(p_secret); s screens; o organisations; st org_settings; v_out jsonb;
        v_mode text := case when p_view_mode in ('app', 'tab', 'window') then p_view_mode end;
        v_video boolean := coalesce((select video_enabled from ops_settings limit 1), false);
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
                          jsonb_build_object('path', m.path, 'width', m.width, 'height', m.height, 'kind', m.kind,
                                             'durationS', m.duration_s, 'thumbPath', m.thumb_path) end)
             order by sl.sort_order, sl.created_at)
        from slides sl
        left join media m on m.id = sl.media_id
       where sl.org_id = o.id
         and sl.status = 'published'
         and (sl.ends_at is null or sl.ends_at > now())
         and sl.starts_at < now() + interval '7 days'
         and (sl.screen_ids is null or s.id = any (sl.screen_ids))
         and (sl.type::text <> 'video' or v_video)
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

-- ---------------------------------------------------------------------
-- 9. ops_update_settings (latest: 0019) + video_enabled
-- ---------------------------------------------------------------------
create or replace function public.ops_update_settings(p jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare v_was boolean;
begin
  if not public.is_platform_admin() then raise exception 'not_allowed' using errcode = '42501'; end if;
  if exists (select 1 from jsonb_object_keys(p) k
              where k not in ('telegram_chat_id','alert_mode','offline_after_min','quiet_from','quiet_to',
                              'digest_hour','burst_orgs','dates','notes','auto_approve','auto_approve_daily_max',
                              'video_enabled')) then
    raise exception 'bad_key' using errcode = 'P0001';
  end if;
  if p ? 'dates' and jsonb_typeof(p -> 'dates') <> 'object' then
    raise exception 'bad_dates' using errcode = 'P0001';
  end if;
  select video_enabled into v_was from ops_settings limit 1;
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
    video_enabled     = case when p ? 'video_enabled'     then (p ->> 'video_enabled')::boolean else video_enabled end,
    updated_at = now(), updated_by = auth.uid()
  where id;
  -- The switch changes what the bundle holds: refresh the TVs of masjids that have video slides.
  if p ? 'video_enabled' and (p ->> 'video_enabled')::boolean is distinct from v_was then
    update organisations set bundle_version = bundle_version + 1
     where id in (select org_id from slides where type::text = 'video');
  end if;
  perform public.audit_write('ops.settings', null, null, jsonb_build_object('keys', (select jsonb_agg(k) from jsonb_object_keys(p) k)));
end $$;

-- ---------------------------------------------------------------------
-- Grants (as 0006: RPCs for authenticated only; trigger/policy helpers not callable directly)
-- ---------------------------------------------------------------------
revoke execute on function public.video_quota(uuid) from public, anon;
grant  execute on function public.video_quota(uuid) to authenticated;
revoke execute on function public.ops_update_settings(jsonb) from public, anon;
grant  execute on function public.ops_update_settings(jsonb) to authenticated;
revoke execute on function public.screen_bundle(text, bigint, text, text) from public;
grant  execute on function public.screen_bundle(text, bigint, text, text) to anon, authenticated;
revoke execute on function public.slides_media_guard(), public.media_video_guard() from public, anon, authenticated;
-- video_upload_ok runs inside the storage insert policy as the signed-in user: it needs EXECUTE
-- (see supabase-check-fn-grants: a CHECK/policy helper without it breaks every upload).
revoke execute on function public.video_upload_ok(uuid) from public, anon;
grant  execute on function public.video_upload_ok(uuid) to authenticated;
