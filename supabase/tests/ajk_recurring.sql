-- =====================================================================
-- Checks for 0013_ajk_recurring.sql (80-PRD §7, 81 prompt R2). Run the whole file in the Supabase
-- SQL Editor. It is SAFE ON PRODUCTION: every insert runs in a sub-block that is always undone
-- (an accepted insert is rolled back by a deliberate exception right after it), so no test row and
-- no bundle_version bump survives. The only thing kept is the result table (a temp table, dropped
-- when the session ends). The last statement returns one row per check: expected vs got.
-- =====================================================================

create temp table if not exists r13 (n int, test text, expected text, got text);
truncate r13;

do $$
declare
  v_org uuid := (select id from public.organisations order by created_at limit 1);
  n int := 0;
begin
  if v_org is null then raise exception 'no organisation to test with'; end if;

  -- Each case: one insert in its own sub-block; accepted → a deliberate exception undoes it;
  -- rejected → the error message (with the constraint name) is recorded.
  -- ---------------------------------------------------------------- senarai_ajk
  n := n + 1; begin
    insert into public.slides (org_id, type, template_key, fields)
    values (v_org, 'template', 'senarai_ajk', '{"members":[{"name":"Ahmad Zaki","position":"Pengerusi"}]}');
    raise exception 'undo:accepted';
  exception when others then
    insert into r13 values (n, 'senarai_ajk: 1 member, no contact', 'accepted', case when sqlerrm = 'undo:accepted' then 'accepted' else 'rejected: ' || sqlerrm end);
  end;

  n := n + 1; begin
    insert into public.slides (org_id, type, template_key, fields)
    values (v_org, 'template', 'senarai_ajk', jsonb_build_object('members',
      (select jsonb_agg(jsonb_build_object('name', 'Ahli ' || i, 'position', 'AJK')) from generate_series(1, 11) i)));
    raise exception 'undo:accepted';
  exception when others then
    insert into r13 values (n, 'senarai_ajk: 11 members', 'rejected', case when sqlerrm = 'undo:accepted' then 'accepted' else 'rejected: ' || sqlerrm end);
  end;

  n := n + 1; begin
    insert into public.slides (org_id, type, template_key, fields)
    values (v_org, 'template', 'senarai_ajk', '{"members":[{"name":"Ahmad Zaki","position":"Pengerusi","phone":"0123456789","showContact":true}]}');
    raise exception 'undo:accepted';
  exception when others then
    insert into r13 values (n, 'senarai_ajk: phone without consent', 'rejected', case when sqlerrm = 'undo:accepted' then 'accepted' else 'rejected: ' || sqlerrm end);
  end;

  n := n + 1; begin
    insert into public.slides (org_id, type, template_key, fields)
    values (v_org, 'template', 'senarai_ajk', '{"members":[{"name":"Ahmad Zaki","position":"Pengerusi","phone":"0123456789","showContact":true}],"contactConsent":{"at":"2026-11-26T10:00:00Z"}}');
    raise exception 'undo:accepted';
  exception when others then
    insert into r13 values (n, 'senarai_ajk: phone with consent', 'accepted', case when sqlerrm = 'undo:accepted' then 'accepted' else 'rejected: ' || sqlerrm end);
  end;

  n := n + 1; begin
    insert into public.slides (org_id, type, template_key, fields)
    values (v_org, 'template', 'senarai_ajk', '{"members":[{"name":"Ahmad Zaki","position":"Pengerusi","phone":"012-ABC"}],"contactConsent":{"at":"2026-11-26T10:00:00Z"}}');
    raise exception 'undo:accepted';
  exception when others then
    insert into r13 values (n, 'senarai_ajk: bad phone format', 'rejected', case when sqlerrm = 'undo:accepted' then 'accepted' else 'rejected: ' || sqlerrm end);
  end;

  -- ---------------------------------------------------------------- recurrence
  n := n + 1; begin
    insert into public.slides (org_id, type, template_key, fields)
    values (v_org, 'template', 'kuliah', '{"series":"Kuliah Maghrib","topic":"Ujian","speaker":"Ustaz","venue":"Dewan","recurrence":{"freq":"weekly","days":[1,4],"startDate":"2026-12-01","time":{"kind":"after_prayer","waktu":"maghrib","offsetMin":0}}}');
    raise exception 'undo:accepted';
  exception when others then
    insert into r13 values (n, 'recurrence: weekly on kuliah', 'accepted', case when sqlerrm = 'undo:accepted' then 'accepted' else 'rejected: ' || sqlerrm end);
  end;

  n := n + 1; begin
    insert into public.slides (org_id, type, template_key, fields)
    values (v_org, 'template', 'program', '{"title":"Ujian","recurrence":{"freq":"weekly","days":[1],"startDate":"2026-12-01","time":{"kind":"fixed","at":"20:45"}}}');
    raise exception 'undo:accepted';
  exception when others then
    insert into r13 values (n, 'recurrence: on program', 'rejected', case when sqlerrm = 'undo:accepted' then 'accepted' else 'rejected: ' || sqlerrm end);
  end;

  n := n + 1; begin
    insert into public.slides (org_id, type, template_key, fields, days_of_week)
    values (v_org, 'template', 'kuliah', '{"series":"Kuliah Maghrib","topic":"Ujian","speaker":"Ustaz","venue":"Dewan","recurrence":{"freq":"weekly","days":[1],"startDate":"2026-12-01","time":{"kind":"fixed","at":"20:45"}}}', array[1]::smallint[]);
    raise exception 'undo:accepted';
  exception when others then
    insert into r13 values (n, 'recurrence: with days_of_week', 'rejected', case when sqlerrm = 'undo:accepted' then 'accepted' else 'rejected: ' || sqlerrm end);
  end;

  n := n + 1; begin
    insert into public.slides (org_id, type, template_key, fields)
    values (v_org, 'template', 'kuliah', '{"series":"Kuliah Maghrib","topic":"Ujian","speaker":"Ustaz","venue":"Dewan","recurrence":{"freq":"monthly","monthlyMode":"day_of_month","dayOfMonth":31,"startDate":"2026-12-01","time":{"kind":"fixed","at":"20:45"}}}');
    raise exception 'undo:accepted';
  exception when others then
    insert into r13 values (n, 'recurrence: dayOfMonth 31', 'rejected', case when sqlerrm = 'undo:accepted' then 'accepted' else 'rejected: ' || sqlerrm end);
  end;

  -- ---------------------------------------------------------------- notices
  n := n + 1; begin
    insert into public.slides (org_id, type, template_key, fields)
    values (v_org, 'template', 'kuliah', '{"series":"Kuliah Maghrib","topic":"Ujian","speaker":"Ustaz","venue":"Dewan","notice":{"kind":"batal","scope":"occurrence","occurrenceDate":"2026-12-07"}}');
    raise exception 'undo:accepted';
  exception when others then
    insert into r13 values (n, 'notice: occurrence on a non-recurring kuliah', 'rejected', case when sqlerrm = 'undo:accepted' then 'accepted' else 'rejected: ' || sqlerrm end);
  end;

  n := n + 1; begin
    insert into public.slides (org_id, type, template_key, fields)
    values (v_org, 'template', 'kuliah', '{"series":"Kuliah Maghrib","topic":"Ujian","speaker":"Ustaz","venue":"Dewan","recurrence":{"freq":"weekly","days":[1],"startDate":"2026-12-01","time":{"kind":"fixed","at":"20:45"}},"notice":{"kind":"tangguh","scope":"series","newAt":"2026-12-10T20:45"}}');
    raise exception 'undo:accepted';
  exception when others then
    insert into r13 values (n, 'notice: series tangguh with newAt on a recurring kuliah', 'rejected', case when sqlerrm = 'undo:accepted' then 'accepted' else 'rejected: ' || sqlerrm end);
  end;

  n := n + 1; begin
    insert into public.slides (org_id, type, template_key, fields)
    values (v_org, 'template', 'kuliah', '{"series":"Kuliah Maghrib","topic":"Ujian","speaker":"Ustaz","venue":"Dewan","recurrence":{"freq":"weekly","days":[1],"startDate":"2026-12-01","time":{"kind":"fixed","at":"20:45"}},"notice":{"kind":"batal","scope":"occurrence","occurrenceDate":"2026-12-07"}}');
    raise exception 'undo:accepted';
  exception when others then
    insert into r13 values (n, 'notice: occurrence batal on a recurring kuliah', 'accepted', case when sqlerrm = 'undo:accepted' then 'accepted' else 'rejected: ' || sqlerrm end);
  end;

  -- ---------------------------------------------------------------- verify (81 R2 step 4, §7)
  insert into r13 values (n + 1, 'verify: valid_recurrence(weekly after_prayer)', 'true',
    public.valid_recurrence('{"freq":"weekly","days":[1,4],"startDate":"2026-12-01","time":{"kind":"after_prayer","waktu":"maghrib","offsetMin":0}}')::text);
  insert into r13 values (n + 2, 'verify: valid_recurrence(dayOfMonth 31)', 'false',
    public.valid_recurrence('{"freq":"monthly","monthlyMode":"day_of_month","dayOfMonth":31,"startDate":"2026-12-01","time":{"kind":"fixed","at":"20:45"}}')::text);
  insert into r13 values (n + 3, 'verify: valid_ajk(phone, no consent)', 'false',
    public.valid_ajk('{"members":[{"name":"Ahmad","position":"Pengerusi","phone":"0123456789"}]}')::text);
  insert into r13 values (n + 4, 'verify: screen_bundle returns kuliahSchedule', 'true',
    (select bool_or(prosrc like '%''kuliahSchedule'', public.bundle_kuliah(o.id)%') from pg_proc where proname = 'screen_bundle')::text);
  insert into r13 values (n + 5, 'verify: bundle_kuliah(org) is a JSON array', 'true',
    (jsonb_typeof(public.bundle_kuliah(v_org)) = 'array')::text);
  insert into r13 values (n + 6, 'verify: 5 slide checks present', '5',
    (select count(*) from pg_constraint where conrelid = 'public.slides'::regclass
      and conname in ('slides_template_key_check', 'slides_ajk_shape', 'slides_recurrence_shape', 'slides_recurrence_no_dow', 'slides_notice_shape'))::text);
  insert into r13 values (n + 7, 'verify: bundle_kuliah not callable by anon/authenticated', 'false',
    (has_function_privilege('anon', 'public.bundle_kuliah(uuid)', 'execute')
      or has_function_privilege('authenticated', 'public.bundle_kuliah(uuid)', 'execute'))::text);
  -- 0014: the slides CHECKs run as the saving user, so authenticated MUST be able to execute the
  -- validators (without this no AJK could save any slide).
  insert into r13 values (n + 9, 'verify: authenticated can execute valid_ajk + valid_recurrence (0014)', 'true',
    (has_function_privilege('authenticated', 'public.valid_ajk(jsonb)', 'execute')
      and has_function_privilege('authenticated', 'public.valid_recurrence(jsonb)', 'execute'))::text);
  insert into r13 values (n + 8, 'verify: existing notices all pass (pre-check, 0 bad)', '0',
    (select count(*) from public.slides where fields ? 'notice'
       and coalesce(fields -> 'notice' ->> 'scope', 'series') not in ('series', 'occurrence'))::text);
end $$;

select n, test, expected, got,
       case when got = expected or got like expected || ':%' then 'PASS' else 'FAIL' end as result
  from r13 order by n;
