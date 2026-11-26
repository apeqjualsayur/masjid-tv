-- =====================================================================
-- Masjid View — migration: Senarai AJK, Kuliah berulang, Jadual Kuliah
-- Spec: _specs/80-PRD-ajk-recurring.md §7 (from _specs/82-ajk-recurring-migration.sql).
-- Additive only: TVs on the old app keep working (they ignore the new bundle key and templates).
-- One Supabase project, and it is production (80-PRD D12): apply after the owner's OK and a backup point.
--
-- Section 5: screen_bundle is the LATEST definition (0012_enhancements.sql, which already has usage
-- telemetry, screen.sound, islamicEvents and roster) with one pair added: 'kuliahSchedule'.
-- =====================================================================

begin;

-- ---------------------------------------------------------------------
-- 1. Template keys (+ senarai_ajk, jadual_kuliah)
-- ---------------------------------------------------------------------
alter table public.slides drop constraint if exists slides_template_key_check;
alter table public.slides add constraint slides_template_key_check check (template_key in (
  'pengumuman','kuliah','kematian','program','infaq','mesyuarat','imam_bilal','kewangan','ayat','ucapan',
  'penangguhan','hari_kebesaran','jadual_petugas',
  'senarai_ajk','jadual_kuliah'));

-- ---------------------------------------------------------------------
-- 2. Senarai AJK shape
-- ---------------------------------------------------------------------
create or replace function public.valid_ajk(f jsonb)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(
    jsonb_typeof(f -> 'members') = 'array'
    and jsonb_array_length(f -> 'members') between 1 and 10
    and coalesce(char_length(f ->> 'title'), 0) <= 60
    and coalesce(char_length(f ->> 'sesi'), 0) <= 40
    and not exists (
      select 1 from jsonb_array_elements(f -> 'members') m
       where jsonb_typeof(m) <> 'object'
          or char_length(trim(coalesce(m ->> 'name', ''))) not between 2 and 60
          or char_length(trim(coalesce(m ->> 'position', ''))) not between 1 and 40
          or coalesce(char_length(m ->> 'title'), 0) > 20
          or (coalesce(m ->> 'phone', '') <> '' and (m ->> 'phone') !~ '^\+?[0-9 -]{7,20}$')
          or coalesce(char_length(m ->> 'email'), 0) > 120
          or (coalesce(m ->> 'email', '') <> '' and (m ->> 'email') !~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'))
    -- PDPA: any phone/email requires the consent record
    and (not exists (select 1 from jsonb_array_elements(f -> 'members') m
                      where coalesce(m ->> 'phone', '') <> '' or coalesce(m ->> 'email', '') <> '')
         or jsonb_typeof(f -> 'contactConsent') = 'object'),
    false);
$$;

alter table public.slides drop constraint if exists slides_ajk_shape;
alter table public.slides add constraint slides_ajk_shape check (
  template_key is distinct from 'senarai_ajk' or public.valid_ajk(fields));

-- ---------------------------------------------------------------------
-- 3. Recurrence shape (kuliah only). No casts: every number is checked by regex,
--    so bad input returns false instead of raising.
-- ---------------------------------------------------------------------
create or replace function public.valid_recurrence(r jsonb)
returns boolean language sql immutable set search_path = public as $$
  select coalesce(
    jsonb_typeof(r) = 'object'
    and (r ->> 'freq') in ('weekly', 'monthly')
    and coalesce(r ->> 'startDate', '') ~ '^\d{4}-\d{2}-\d{2}$'
    and (coalesce(jsonb_typeof(r -> 'endDate'), 'null') = 'null'
         or ((r ->> 'endDate') ~ '^\d{4}-\d{2}-\d{2}$' and (r ->> 'endDate') >= (r ->> 'startDate')))
    and case r ->> 'freq'
          when 'weekly' then
                jsonb_typeof(r -> 'days') = 'array'
            and jsonb_array_length(r -> 'days') between 1 and 7
            and not exists (select 1 from jsonb_array_elements_text(r -> 'days') d where d !~ '^[1-7]$')
            and coalesce(r ->> 'interval', '1') in ('1', '2')
          when 'monthly' then
            case r ->> 'monthlyMode'
              when 'nth_weekday'  then (r ->> 'nth') in ('1','2','3','4','-1')
                                       and coalesce(r ->> 'weekday', '') ~ '^[1-7]$'
              when 'day_of_month' then coalesce(r ->> 'dayOfMonth', '') ~ '^([1-9]|1[0-9]|2[0-8])$'
              else false end
          else false end
    and case r -> 'time' ->> 'kind'
          when 'fixed'        then coalesce(r -> 'time' ->> 'at', '') ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
          when 'after_prayer' then (r -> 'time' ->> 'waktu') in ('subuh','zohor','asar','maghrib','isyak')
                                   and coalesce(r -> 'time' ->> 'offsetMin', '0') ~ '^([0-9]|[1-5][0-9]|60)$'
          else false end
    and (coalesce(jsonb_typeof(r -> 'skipDates'), 'null') = 'null'
         or (jsonb_typeof(r -> 'skipDates') = 'array'
             and jsonb_array_length(r -> 'skipDates') <= 30
             and not exists (select 1 from jsonb_array_elements_text(r -> 'skipDates') d
                              where d !~ '^\d{4}-\d{2}-\d{2}$')))
    and (coalesce(jsonb_typeof(r -> 'showDaysBefore'), 'null') = 'null'
         or (r ->> 'showDaysBefore') ~ '^([0-9]|1[0-4])$'),
    false);
$$;

alter table public.slides drop constraint if exists slides_recurrence_shape;
alter table public.slides add constraint slides_recurrence_shape check (
  not (fields ? 'recurrence')
  or (template_key = 'kuliah' and public.valid_recurrence(fields -> 'recurrence')));

-- a recurring kuliah decides its own days; the generic day filter must be off
alter table public.slides drop constraint if exists slides_recurrence_no_dow;
alter table public.slides add constraint slides_recurrence_no_dow check (
  not (fields ? 'recurrence') or days_of_week is null);

-- ---------------------------------------------------------------------
-- 4. Notice shape: + scope / occurrenceDate (replaces 62's slides_notice_shape)
-- ---------------------------------------------------------------------
alter table public.slides drop constraint if exists slides_notice_shape;
alter table public.slides add constraint slides_notice_shape check (
  not (fields ? 'notice')
  or (
    template_key in ('kuliah', 'program', 'mesyuarat')
    and jsonb_typeof(fields -> 'notice') = 'object'
    and (fields -> 'notice' ->> 'kind') in ('tangguh', 'batal')
    and coalesce(char_length(fields -> 'notice' ->> 'reason'), 0) <= 100
    and (fields -> 'notice' ->> 'kind' = 'tangguh'
         or coalesce(jsonb_typeof(fields -> 'notice' -> 'newAt'), 'null') = 'null')
    and coalesce(fields -> 'notice' ->> 'scope', 'series') in ('series', 'occurrence')
    -- occurrence scope: only on a recurring slide, with a session date
    and (coalesce(fields -> 'notice' ->> 'scope', 'series') = 'series'
         or (fields ? 'recurrence'
             and coalesce(fields -> 'notice' ->> 'occurrenceDate', '') ~ '^\d{4}-\d{2}-\d{2}$'))
    -- series tangguh on a recurring slide has no new date ("sehingga diberitahu kelak")
    and not (fields ? 'recurrence'
             and coalesce(fields -> 'notice' ->> 'scope', 'series') = 'series'
             and fields -> 'notice' ->> 'kind' = 'tangguh'
             and coalesce(jsonb_typeof(fields -> 'notice' -> 'newAt'), 'null') <> 'null')
  )
);

-- ---------------------------------------------------------------------
-- 5. Bundle helper: all published kuliah of the masjid (ignores screen_ids), max 30
-- ---------------------------------------------------------------------
create or replace function public.bundle_kuliah(p_org uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', k.id, 'fields', k.fields, 'startsAt', k.starts_at, 'endsAt', k.ends_at)
           order by k.sort_order, k.created_at), '[]'::jsonb)
    from (select id, fields, starts_at, ends_at, sort_order, created_at
            from slides
           where org_id = p_org
             and template_key = 'kuliah'
             and status = 'published'
             and (ends_at is null or ends_at > now())
           order by sort_order, created_at
           limit 30) k;
$$;

-- screen_bundle — MERGE, do not paste over (see header). In the LATEST definition,
-- inside the jsonb_build_object(...) of the 'ok' response, add this pair
-- (after 'roster', …):
--
--     'kuliahSchedule', public.bundle_kuliah(o.id)
--
-- Leave the 'unchanged' path, usage telemetry, screen.sound, islamicEvents, roster and
-- grants as they are. The merged create-or-replace goes in this same migration file,
-- below this comment.

-- screen_bundle: the 0012 definition, unchanged except that the 'ok' reply gains 'kuliahSchedule'
-- (80-PRD §6). Same signature, so its existing grants stay.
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
    v_out := jsonb_build_object('status', 'unchanged', 'version', o.bundle_version);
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
    'kuliahSchedule', public.bundle_kuliah(o.id)
  );
  -- usage: count a full bundle
  perform public.usage_note_ping(s.id, o.id, true, octet_length(v_out::text));
  return v_out;
end $$;

-- ---------------------------------------------------------------------
-- 6. Grants
-- ---------------------------------------------------------------------
revoke execute on function
  public.valid_ajk(jsonb), public.valid_recurrence(jsonb), public.bundle_kuliah(uuid)
  from public, anon, authenticated;

commit;

-- ---------------------------------------------------------------------
-- 7. Verify (run separately)
-- ---------------------------------------------------------------------
-- select conname, pg_get_constraintdef(oid) from pg_constraint
--  where conrelid = 'public.slides'::regclass and conname like 'slides_%';
-- select public.valid_recurrence('{"freq":"weekly","days":[1,4],"startDate":"2026-12-01",
--        "time":{"kind":"after_prayer","waktu":"maghrib","offsetMin":0}}');           -- true
-- select public.valid_recurrence('{"freq":"monthly","monthlyMode":"day_of_month","dayOfMonth":31,
--        "startDate":"2026-12-01","time":{"kind":"fixed","at":"20:45"}}');             -- false
-- select public.valid_ajk('{"members":[{"name":"Ahmad","position":"Pengerusi","phone":"0123456789"}]}'); -- false (no consent)
-- select public.screen_bundle('<a dev TV secret>', 0, null) ? 'kuliahSchedule';   -- true after the merge
--
-- Pre-check on prod copy (must return 0 rows before applying):
-- select id from public.slides where fields ? 'notice'
--   and coalesce(fields->'notice'->>'scope','series') not in ('series','occurrence');
--
-- Rollback (production is the only project; only if this migration must be undone): drop the 3 new checks and 3 functions, restore
-- slides_template_key_check and slides_notice_shape from 62 and screen_bundle from the
-- previous migration. Slides using senarai_ajk / jadual_kuliah / recurrence must be removed first.
