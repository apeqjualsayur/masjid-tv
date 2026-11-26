# Masjid View — Build prompts: Senarai AJK, Kuliah berulang, Jadual Kuliah (R0–R8)

> Spec: `80-PRD-ajk-recurring.md` · SQL: `82-ajk-recurring-migration.sql`.
> Paste each block into Claude Code (VS Code) in order. One prompt = one commit. Do not start the next prompt until the **Check** passes.
> Copy `80-*`, `81-*`, `82-*` into `masjid-tv/_specs/` first.

---

## R0 — Before you start (you, no code)

1. Copy the three spec files into `masjid-tv/_specs/`.
2. Get **one real AJK list** from the pilot masjid: 8–10 names with positions. Get phone numbers only if those AJK agree to have them shown. You'll use it to test.
3. Write down **2–3 real recurring kuliah** at the pilot masjid, e.g. "Kuliah Maghrib setiap Isnin, Ustaz X", "Kuliah Dhuha Sabtu pertama, 9 pagi". You'll enter them in R8.
4. Make sure `masjidview-dev` is in sync with prod (the last migration was the enhancements one).

---

## R1 — Audit and spec check (no code)

```
Read AGENTS.md, then _specs/80-PRD-ajk-recurring.md, _specs/82-ajk-recurring-migration.sql, _specs/60-PRD-enhancements.md §3, §4 and §7, and _specs/01-theme-contract.md. Then read the code for: the kuliah template schema in src/templates, the countdown logic added in E-B, the NoticeStamp component, the playlist isEmpty skip rule, src/data/bundle.ts, how the prayer engine exposes azan times for a given date, the admin kuliah editor, the Tangguh/Batal sheets, the Kandungan list, and how the admin loads prayer data for previews (if at all). Also find the LATEST screen_bundle definition in supabase/migrations/. Do NOT change code in this step.
Report:
1. The exact kuliah fields for title, penceramah, tempat, event date and event time (names, types, formats). Explain how PRD §4.1 "one-off date fields are ignored and cleared when recurring" maps onto them.
2. Where recurrence.ts should live in src/core and which existing time helpers (KL calendar days, now()) it must reuse. Can it get azan/iqamah/solat times for any date (not only today) offline? If not, what is the smallest change?
3. How the countdown (E-B) gets its target time today, and the smallest change so it takes nextSession(...).startAt instead.
4. How the admin can compute "≈ 7:42 malam" for after_prayer previews (reuse the zone year JSON?). Name the files.
5. What an OLD TV app does when it meets an unknown template key (senarai_ajk / jadual_kuliah): does it skip it, show a blank slide or crash? If it does not skip safely, STOP and tell me. The migration must not ship until that is solved.
6. The exact screen_bundle definition you will merge in R2 (file name + the jsonb_build_object block).
7. Run on dev: select count(*) from slides where fields ? 'notice'; and confirm existing notices pass the new slides_notice_shape (show the query you used).
8. Anything in the PRD that contradicts the code or the 60-series specs (stop and ask, do not guess).
9. Proposed edits to AGENTS.md (2 new template keys; rule "recurring sessions are computed on the TV from the bundle, never fetched") and to _specs/01-theme-contract.md (senarai_ajk and jadual_kuliah layouts per area).
Show me the report and the two diffs, and wait for my OK before saving the doc edits.
```
**Check:** point 5 says the old app skips unknown templates safely, and point 7 shows that existing notices pass. Read the contract diff once, reply "OK, save" and commit.

---

## R2 — Database migration (dev)

```
Read _specs/82-ajk-recurring-migration.sql and _specs/80-PRD-ajk-recurring.md §6–§7.
1. Create the next numbered migration supabase/migrations/NNNN_ajk_recurring.sql from the spec file.
2. In it, below the screen_bundle comment, write the merged create-or-replace of screen_bundle: take the LATEST definition you found in R1 and add only 'kuliahSchedule', public.bundle_kuliah(o.id) to the 'ok' object. Change nothing else.
3. Show me the full file and the diff of screen_bundle against the previous version. Wait for my OK.
4. After OK: apply to masjidview-dev only. Run every query in section 7 "Verify" and paste the results.
5. Add Vitest-free SQL checks as a script supabase/tests/ajk_recurring.sql that inserts (inside a rolled-back transaction) one valid and one invalid row for: senarai_ajk (11 members; phone without consent), recurrence (on program; with days_of_week; dayOfMonth 31), notice (occurrence on non-recurring; series tangguh with newAt on recurring). Paste the results.
Do not touch prod.
```
**Check:** the Verify queries return true / false / false / true as commented; the test script shows each invalid insert rejected. Commit.

---

## R3 — Recurrence engine (src/core, pure TS + tests)

```
Read _specs/80-PRD-ajk-recurring.md §4.1–§4.3 and §4.5. Implement in src/core (no React, no DOM, no fetch; time only via now() and the existing KL calendar helpers):
- types for Recurrence and the extended Notice (scope, occurrenceDate) in the shared types file.
- occurrencesBetween(rec, fromDate, toDate): KL calendar dates.
- sessionStart(rec, date, prayerForDate, settings): fixed time, or azan + iqamahMin[waktu] + solatMin + offsetMin; Friday zohor = azan + khutbahMin + jumaatSolatMin + offset; returns null when prayer data is missing.
- nextSession(slide, now, prayerForDate, settings): { date, startAt|null, moved, cancelled }, current until startAt + durationMin; applies occurrence notices per §4.5 (expired notices ignored).
- activeNotice(slide, now): the notice the TV should honour (series always; occurrence only until it expires).
- recurrenceLabel(rec, lang): "Setiap Isnin & Khamis · 8:45 malam" etc. (BM + EN), using the masjid 12h/24h setting.
- isEmptyRecurring(slide, now): §4.3 rule including showDaysBefore.
Write Vitest tests for every case in §4.3 plus: occurrence batal hides that date and shows the next; occurrence tangguh with newAt moves the session; series tangguh = no next session; skipDates; endDate; interval 2 anchored to the startDate week; "terakhir" in a 5-week month; dayOfMonth 28 in Feb 2027; 23:59/00:00 boundaries.
Run npm test and npm run build and paste the summary lines.
```
**Check:** all tests pass. Ask Claude Code to print the next 6 sessions for "Sabtu terakhir, mula 1 Dis 2026" and check them against a calendar. Commit.

---

## R4 — Kuliah editor: Sekali | Berulang + scoped notices (admin)

```
Read _specs/80-PRD-ajk-recurring.md §4.5–§4.6. In the admin kuliah editor:
1. Add the Sekali | Berulang control and the Berulang section exactly as §4.6 (Mingguan/Bulanan, day chips, interval, nth weekday / dayOfMonth 1–28, Waktu tetap | Selepas solat + offset, Mula/Tamat, Tarikh cuti chips ≤ 30, Paparan sentiasa | N hari sebelum).
2. Switching to Berulang: confirm, then clear the one-off date/time fields and days_of_week; set ends_at from endDate (23:59 KL) or null. Switching back to Sekali removes fields.recurrence.
3. Live summary sentence (recurrenceLabel) and a "5 sesi seterusnya" list computed with the R3 engine and the admin's copy of the zone prayer data (≈ times for after_prayer).
4. Tangguhkan… / Batalkan… on a recurring slide first asks "Sesi ini sahaja" / "Semua sesi". Sesi ini sahaja: pick one of the next 8 sessions, then the existing sheet (Tangguh allows new date or "akan dimaklumkan"); save scope 'occurrence' + occurrenceDate; do NOT change priority or ends_at. Semua sesi: Batal = existing behaviour; Tangguh = reason only, no new date.
5. On loading the Kandungan list or the editor, remove expired occurrence notices with a normal update.
6. Kandungan row: ↻ badge and "Seterusnya: Isn 30 Nov".
All text in ms.json + en.json. Works at 360 px and 1280×800, tap targets ≥ 44 px. Tests for the form → fields mapping. Run npm test and npm run build.
```
**Check:** on dev, create "Kuliah Maghrib, setiap Isnin, selepas Maghrib". The 5-session list shows Mondays with ≈ times. Cancel only next Monday, reload the list after that Monday (or ask Claude Code to simulate it), and the notice is gone. Commit.

---

## R5 — TV: recurring kuliah slide

```
Read _specs/80-PRD-ajk-recurring.md §4.2, §4.4, §4.5 and 60-PRD §4.2. On the TV:
1. The kuliah template, in all 7 themes, renders the recurrence line and "Sesi seterusnya: …" when fields.recurrence exists; the countdown (E-B) targets nextSession().startAt (or day-level states only when startAt is null).
2. NoticeStamp honours activeNotice(): occurrence batal shows "Sesi <tarikh> dibatalkan" + next session; occurrence tangguh shows old date struck through + new date; series tangguh shows "Sehingga diberitahu kelak" and no next-session line.
3. Playlist: recurring kuliah uses isEmptyRecurring; while an occurrence notice is active the slide is treated as priority.
4. after_prayer label: "selepas Maghrib" primary, "≈ 7:42 malam" secondary; Friday zohor "selepas Solat Jumaat".
No fetch: everything from the bundle and local prayer data. Text ≥ 18 px, no clipping in bottom/side/poster, lite mode without blur/shadow.
Run npm test and npm run build. Give me ?debug=1 URLs with sim= for: 3 days before, the day before, 30 min before (mm:ss), 10 min after start, the day after an occurrence batal.
```
**Check:** open each URL in 2 themes (e.g. tenang + kerawang) and 2 layouts. Then turn Wi-Fi off and use sim 2 days ahead: it is still correct. Commit.

---

## R6 — Template senarai_ajk (schema, editor, 7 themes)

```
Read _specs/80-PRD-ajk-recurring.md §3 and 01-theme-contract.md. Build template senarai_ajk:
1. src/templates: field schema + validation mirroring valid_ajk (1–10 members, lengths, phone/email format, consent required when any contact exists), sample data (10 members, 3 with contacts), Malaysian phone formatter with tests.
2. Admin editor per §3.2: member rows with drag + ↑/↓, counter "x/10", gelaran ▾, jawatan combobox with the suggestion list, collapsible "+ Maklumat hubungan" with Papar di TV switch, consent box that blocks save, overflow warning, live preview. Template picker entry "Senarai AJK".
3. TV per §3.3 in all 7 themes × bottom/side/poster: 1–5 = 1 column, 6–10 = 2 columns, highlightFirst row spanning full width, contact line only when showContact, shrink-to-fit ≥ 18 px then ellipsis, lite mode.
BM + EN strings. Run npm test and npm run build. Give me ?debug=1 URLs to preview with 1, 5, 6 and 10 members.
```
**Check:** enter the real AJK list from R0 on dev. Look at it in 7 themes in `bottom` (the tightest area). Try saving a phone number without ticking consent: it is blocked. Commit.

---

## R7 — Template jadual_kuliah + bundle key

```
Read _specs/80-PRD-ajk-recurring.md §5–§6.
1. src/data/bundle.ts: read kuliahSchedule (missing = []), cache with the bundle, types.
2. src/core: buildKuliahSchedule(kuliahSchedule, now, prayer, settings, {range, includeOneOff, maxRows}) → rows grouped by day, with notice tags, moved sessions on their new date, finished-today flag, overflow count; isEmpty when no rows. Vitest tests incl. a moved session crossing into the range, an occurrence batal, a one-off kuliah, and "+ N sesi lagi".
3. Template jadual_kuliah: schema (title, range, includeOneOff, maxRows 5–10), admin editor with preview using the real kuliah slides, TV layout per §5.3 in all 7 themes × 3 areas.
BM + EN. Run npm test and npm run build. Give me ?debug=1 URLs.
```
**Check:** with the 2–3 recurring kuliah from R4 plus one one-off kuliah, the slide lists the right sessions for the next 7 days. Today is highlighted. A kuliah targeted only to another screen still appears. Commit.

---

## R8 — QA, prod migration, release

```
Run the full acceptance list in _specs/80-PRD-ajk-recurring.md §8 on dev and report pass/fail for each item with how you checked it. Fix only failures that are inside this feature's scope; list anything else.
Then prepare (do not run) the prod steps: the migration file to apply, the Verify queries, and the pre-check query from section 7 of the SQL. Update AGENTS.md debug params if any were added.
```
**You:**
1. Run the pre-check on prod (it must return 0 rows), then apply the migration on `masjidview-prod` and run Verify.
2. Deploy (push to `main` → Cloudflare Pages).
3. On the pilot TV: wait about 70 s and confirm that old slides still show. Then publish the real AJK slide and one recurring kuliah, and check them on the TV.
4. Commit and tag the release.
