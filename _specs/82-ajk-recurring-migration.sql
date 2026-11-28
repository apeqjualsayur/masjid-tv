-- =====================================================================
-- Masjid View — migration: Senarai AJK, Kuliah berulang, Jadual Kuliah
-- Spec: _specs/80-PRD-ajk-recurring.md §7. Save as supabase/migrations/<next number>_ajk_recurring.sql
-- Additive only: TVs on the old app keep working (they ignore the new bundle key).
-- Run on masjidview-dev first, then masjidview-prod.
--
-- Section 5 (screen_bundle) is NOT a full function here on purpose: the live
-- screen_bundle already has usage telemetry, screen.sound, islamicEvents and roster.
-- Prompt R2 merges the new key into the LATEST definition found in supabase/migrations/.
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

alter table public.slides add constraint slides_recurrence_shape check (
  not (fields ? 'recurrence')
  or (template_key = 'kuliah' and public.valid_recurrence(fields -> 'recurrence')));

-- a recurring kuliah decides its own days; the generic day filter must be off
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

-- ---------------------------------------------------------------------
-- 6. Grants
-- ---------------------------------------------------------------------
-- bundle_kuliah reads slides (security definer): not callable by clients.
revoke execute on function public.bundle_kuliah(uuid) from public, anon, authenticated;
-- valid_ajk / valid_recurrence are called by the slides CHECK constraints, which run as the role that
-- saves the slide: authenticated MUST keep EXECUTE, or no AJK can save any slide (the 0013 bug, fixed by
-- 0014_fix_check_function_grants.sql). They read nothing, so this is safe.
revoke execute on function public.valid_ajk(jsonb), public.valid_recurrence(jsonb) from public, anon;
grant execute on function public.valid_ajk(jsonb), public.valid_recurrence(jsonb) to authenticated;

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
-- Rollback (dev only): drop the 3 new checks and 3 functions, restore
-- slides_template_key_check and slides_notice_shape from 62 and screen_bundle from the
-- previous migration. Slides using senarai_ajk / jadual_kuliah / recurrence must be removed first.
