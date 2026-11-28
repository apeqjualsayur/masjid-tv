# Masjid View — PRD: Senarai AJK slide, Kuliah berulang, Jadual Kuliah Mingguan (v0.1)

> Builds on `00-PRD.md`, `01-theme-contract.md`, `10-PRD-phase2.md`, `60-PRD-enhancements.md` (notices, countdown, skip rule, roster).
> SQL: `82-ajk-recurring-migration.sql` · Build steps: `81-ajk-recurring-prompts.md`.
> Decided with Afiq, 26 Nov 2026.

---

## 1. Scope

| # | Feature | Where it shows | Order |
|---|---|---|---|
| R-A | **Senarai AJK**: up to 10 committee members (name, position, optional phone/email) as a slide | Poster area (template `senarai_ajk`) | 1 |
| R-B | **Kuliah berulang**: a `kuliah` slide can repeat weekly or monthly; the TV works out the next session | Inside the kuliah slide | 2 |
| R-C | **Jadual Kuliah Mingguan**: a slide that lists the coming 7 days of kuliah (recurring + one-off) | Poster area (template `jadual_kuliah`) | 3 |

Not in scope: recurrence for `program` / `mesyuarat` (engine is generic, UI is kuliah only), Hijri-month recurrence, per-session speaker rotation, AJK photos, a separate AJK admin page.

## 2. Decisions (locked)

| ID | Decision |
|---|---|
| D1 | The AJK list is stored **inside the slide's `fields`**. No new table and no new admin page. |
| D2 | AJK contact details are **optional**. Each member has their own "Papar di TV" switch. Saving any phone or email requires the consent tick "Ahli berkenaan telah bersetuju maklumat hubungan dipaparkan" (stored as `contactConsent`). This is the one exception to the names-only rule used for Petugas. |
| D3 | Recurrence lives on the **existing `kuliah` template** as `fields.recurrence`. **One slide = one series**; slides are never duplicated per session. |
| D4 | **Same penceramah for every session.** To change the speaker, edit the slide. |
| D5 | Session time is either a **fixed clock time** or **"selepas {waktu}"**, computed on the TV from that day's prayer time + iqamah + solat duration (+ optional offset). |
| D6 | The TV computes the next session from the bundle and its own prayer data, so it stays correct offline (same principle as 60-PRD D7). |
| D7 | Tangguh/Batal on a recurring kuliah has a **scope**: `occurrence` ("Sesi ini sahaja") or `series` ("Semua sesi"). An occurrence notice expires on the TV by itself, so no server job is needed. |
| D8 | **One notice per slide at a time** (unchanged). Planned breaks use `skipDates`, not notices. |
| D9 | `jadual_kuliah` is included now. It reads a new bundle key `kuliahSchedule` (all published kuliah of the masjid, whatever their screen targeting), so a TV set to announcements only can still show it. |
| D10 | One migration, additive. TVs on the old app render a recurring kuliah as a normal kuliah slide and ignore the new keys and templates. |
| D11 | (R1 audit, 26 Nov 2026) "Selepas {waktu}" start = the **end of the TV's own solat screen** for that prayer (`prayerWindows(...)` last window end: azan + `azanMin` + `iqamahMin` + `solatMin`; Friday zohor: azan + `azanMin` + `khutbahMin` + `jumaatSolatMin`) + `offsetMin`. Replaces the formula first written in §4.2, which left out `azanMin`. |
| D12 | There is one Supabase project (named `masjidview-dev`) and it **is production** (60-PRD D11). "Apply to dev" in R2 means production: applied after the owner's explicit OK and a fresh backup point. |
| D13 | An old app ignores `notice.scope`, so an occurrence notice would show as a series-wide stamp with priority. Bump `RELEASE.minTvBuild` at the R-B rollout, before AJK can use "Sesi ini sahaja" (as 60-PRD D12). The TV applies the occurrence-notice priority dynamically (playlist change). |
| D14 | A recurring after-prayer session with a computed start gets the **full** countdown (incl. mm:ss and "Sedang berlangsung"); without prayer data for that date, day-level states only. A one-off "Selepas Maghrib" kuliah stays day-level (60-PRD D10). |
| D15 | `senarai_ajk` and `jadual_kuliah` join the public template gallery (70-PRD §3.F): gallery copy, mockups and sample data are part of R-A / R-C (generic sample names). The public template count follows the picker (14). |
| D16 | The privacy notice (`src/content/privasi.ts`, BM + EN) gains a line about AJK contact details shown on TVs with the member's consent (part of R-A). |

## 3. R-A — Senarai AJK (template `senarai_ajk`)

### 3.1 Fields
```json
{
  "title": "Ahli Jawatankuasa Masjid Al-Falah",      // ≤ 60, default "Ahli Jawatankuasa {shortName}"
  "sesi": "Sesi 2025–2027",                          // optional, ≤ 40
  "members": [                                       // 1–10, in display order
    { "name": "Ahmad Zaki bin Ismail",               // 2–60
      "title": "Hj.",                                // optional ≤ 20 (Hj., Ustaz, Dr., Tuan Hj. …)
      "position": "Pengerusi",                       // 1–40
      "phone": "012-345 6789",                       // optional; ^\+?[0-9 -]{7,20}$
      "email": "zaki@example.com",                   // optional, ≤ 120
      "showContact": true }                          // default false
  ],
  "highlightFirst": true,                            // default true
  "contactConsent": { "at": "<ISO>" }                // required when any phone/email is present
}
```
- Position suggestions (combobox, free text allowed): Pengerusi, Timbalan Pengerusi, Setiausaha, Penolong Setiausaha, Bendahari, Penolong Bendahari, Nazir, Imam, Bilal, Siak, AJK, Ahli Jawatankuasa, Pemeriksa Kira-kira.
- Phone is stored as typed and shown in Malaysian format when it is a local mobile number (`0123456789` → `012-345 6789`).
- Contact appears on the TV only when `showContact = true` **and** a phone or email exists.

### 3.2 Admin editor
- Template picker label: "Senarai AJK" (icon: people). Default `duration_s` 20, `ends_at` empty (an AJK term runs for years).
- Repeatable member rows with drag handle, ↑/↓ buttons (keyboard), delete, and a counter "7/10". **Tambah ahli** is disabled at 10.
- Each row has Gelaran ▾ + Nama, Jawatan (combobox), then a collapsed **"+ Maklumat hubungan"** that opens Telefon, Emel and a "Papar di TV" switch.
- Consent box: appears as soon as any phone or email is filled. **Simpan / Terbit is blocked** until it is ticked. Unticking it clears `contactConsent`, and saving is then blocked again until the contacts are removed or the box is re-ticked.
- Live preview in the chosen theme and area. Overflow warning: "Teks terlalu panjang untuk paparan bawah — nama akan dipendekkan".
- Helper text: "Paparkan nombor telefon/emel hanya dengan persetujuan ahli (PDPA)."

### 3.3 TV rendering
- Header: title (+ sesi as a subtitle). The masjid logo is optional, following the theme's existing header pattern for templates.
- **1–5 members → 1 column; 6–10 → 2 columns** (left column first, top to bottom). In `side` (5:4), 6–10 members use 2 columns with smaller text.
- Each entry has the position (small, caps or muted per theme) above "gelaran + nama" (primary), and optionally a third line with the contact: "012-345 6789 · zaki@example.com".
- `highlightFirst`: the first entry spans the full width above the columns, with a larger name and a theme accent surface.
- Text shrinks to fit down to **18 px**, then ends with an ellipsis. No clipping in 7 themes × 3 areas (`bottom` 12:5, `side` 5:4, `poster` 16:9). `lite`: no shadow or blur.
- (R6) When the stacked list does not fit at 18 px (mostly `bottom` 12:5 with 5+ members), the position moves **beside** the name in a narrow column (one line per member, contact below the name). If even that does not fit (many contacts in the tightest themes), the contact goes on the name's line and is shortened first, never the name. Title and sesi share one line when they fit. The admin warns when 6+ members show more than 5 contacts.
- Never empty: the DB requires ≥ 1 member.

## 4. R-B — Kuliah berulang

### 4.1 Data (`fields.recurrence`, kuliah only)
```json
"recurrence": {
  "freq": "weekly",                       // "weekly" | "monthly"
  "days": [1, 4],                         // weekly: 1=Isnin … 7=Ahad, 1–7 entries
  "interval": 1,                          // weekly: 1 = setiap minggu, 2 = selang seminggu
  "monthlyMode": "nth_weekday",           // monthly: "nth_weekday" | "day_of_month"
  "nth": 1, "weekday": 6,                 // nth_weekday: nth ∈ {1,2,3,4,-1(terakhir)}, weekday 1–7
  "dayOfMonth": 15,                       // day_of_month: 1–28 only (avoids short-month ambiguity)
  "time": { "kind": "fixed", "at": "20:45" }
       // or { "kind": "after_prayer", "waktu": "maghrib", "offsetMin": 0 }   // offset 0–60
  "startDate": "2026-12-01",              // first possible session date
  "endDate": null,                        // optional last date (inclusive); null = no end
  "skipDates": ["2027-02-08"],            // ≤ 30 dates with no session (cuti, Ramadan …)
  "showDaysBefore": null                  // null = sentiasa papar; 0–14 = show only N days before a session (0 = on the day)
}
```
- `interval: 2` counts weeks from the week (Isnin–Ahad, Asia/Kuala_Lumpur) that contains `startDate`.
- When `recurrence` exists: the kuliah's one-off date/time fields (named in audit R1) are ignored and cleared by the editor; `slides.days_of_week` must be null (DB check); `ends_at` = end of `endDate` (23:59 KL) or null.
- The existing `showCountdown` and `durationMin` (60-PRD §4.1) apply to every session.

### 4.2 Session time
- `fixed`: that date at `at`.
- `after_prayer` (D11): the end of the TV's solat screen for `waktu` on that date = azan + `azanMin` + `iqamahMin[waktu]` + `solatMin`, + `offsetMin`. **Friday + zohor**: azan + `azanMin` + `khutbahMin` + `jumaatSolatMin` + offset, labelled "selepas Solat Jumaat". The prayer times come from the same engine and data source as the clock (IndexedDB → bundled year file).
- If the prayer data for that date is missing, show the label without a clock ("Isnin · selepas Maghrib"). Countdown falls back to day-level states only (no mm:ss, no "Sedang berlangsung").
- Display: "selepas Maghrib" is primary; the computed clock is secondary and approximate ("≈ 7:42 malam"). Fixed times follow the masjid's 12h/24h setting.

### 4.3 Occurrence engine (`src/core/recurrence.ts`, pure TS)
- `occurrencesBetween(rec, fromDate, toDate)` → session dates (KL calendar), excluding dates before `startDate`, after `endDate` and in `skipDates`.
- `nextSession(slide, now, prayer)` → `{ date, startAt | null, moved: boolean, cancelled: boolean }`. A session counts as current until `startAt + durationMin`, so "Sedang berlangsung" works. It applies an occurrence notice (§4.5).
- `isEmpty(bundle, now)` for a recurring kuliah: true when there is no future session, or when `showDaysBefore` is set and the next session is more than N calendar days away. This uses the existing skip rule (60-PRD §7.2).
- Unit tests cover: weekly multi-day; biweekly across month and year ends; nth weekday incl. `-1`; day 28 in February; skip dates; end date; after_prayer on Friday; missing prayer data; DST-free KL; `?sim=` at 23:59 / 00:00 boundaries.

### 4.4 TV rendering (kuliah slide, recurring)
- Recurrence line: "Setiap Isnin & Khamis · 8:45 malam", "Selang seminggu, Sabtu · selepas Maghrib", "Sabtu pertama setiap bulan · 9:00 pagi", "Setiap 15 haribulan · selepas Isyak".
- Next-session line: "Sesi seterusnya: Isnin, 30 Nov". If that session is today or tomorrow, the countdown (60-PRD §4.2) replaces this line.
- Everything else (title, penceramah, tempat) is unchanged. Works in 7 themes × 3 areas.

### 4.5 Notices on a recurring kuliah
`fields.notice` gains two optional keys:
```json
"notice": { "kind": "tangguh" | "batal", "scope": "occurrence" | "series",
            "occurrenceDate": "2026-11-30", "newAt": "2026-12-01T20:45" | null,
            "reason": "…", "setAt": "<ISO>", "prevPriority": false }
```
| Scope + kind | Admin sheet | TV | Ends |
|---|---|---|---|
| occurrence + batal | Pick the session (next 8 sessions listed) + reason | Stamp "DIBATALKAN", "Sesi Isnin, 30 Nov dibatalkan", "Sesi seterusnya: Isnin, 7 Dis" | TV ignores the notice after the end of `occurrenceDate` (KL) |
| occurrence + tangguh | Pick the session + new date/time (or "akan dimaklumkan") + reason | Stamp "DITANGGUHKAN", old date struck through, "Tarikh baru: …"; countdown targets `newAt` | TV ignores it after `newAt + durationMin`; without `newAt`, after the end of `occurrenceDate` |
| series + batal | Reason | Same as 60-PRD §3 (series ended) | `ends_at` per 60-PRD §3.3, using the next session as E |
| series + tangguh | Reason only (**no new date**) | "DITANGGUHKAN · Sehingga diberitahu kelak"; no next-session line | Until withdrawn (Tarik balik) |

- **Priority:** occurrence notices do **not** change `slides.priority`. While an occurrence notice is active, the TV treats the slide as priority. Series notices keep the 60-PRD behaviour (`prevPriority`).
- **Stale cleanup (admin side):** when the Kandungan list or the editor loads, an expired occurrence notice is removed with a normal update. This is cosmetic; the TV is already correct without it.
- The existing **Tangguhkan… / Batalkan…** menu items ask first: "Sesi ini sahaja" / "Semua sesi" (recurring slides only).

### 4.6 Admin editor (kuliah)
- New segmented control at the top of the timing section: **Sekali** | **Berulang**. Switching to Berulang clears the one-off date/time and `days_of_week` (after a confirm).
- Berulang section:
  - Kekerapan: **Mingguan** | **Bulanan**.
  - Mingguan: day chips Isn–Aha (multi-select); "Setiap minggu" / "Selang seminggu".
  - Bulanan: "Hari … minggu ke-…" (Isnin–Ahad × Pertama, Kedua, Ketiga, Keempat, Terakhir) or "Haribulan" (1–28).
  - Masa: **Waktu tetap** (time picker) | **Selepas solat** (Subuh/Zohor/Asar/Maghrib/Isyak ▾ + "tambah … minit" 0–60).
  - Mula pada (date, default today) · Tamat pada (optional).
  - Tarikh cuti: add/remove chips (≤ 30).
  - Paparan: "Sentiasa papar" | "Papar … hari sebelum sesi" (0–14).
- Live summary sentence + **"5 sesi seterusnya"** list (computed with the admin's copy of the zone prayer data; for after_prayer show "≈ 7:42 malam").
- Kandungan list row shows a ↻ badge and "Seterusnya: Isn 30 Nov".

## 5. R-C — Jadual Kuliah Mingguan (template `jadual_kuliah`)

### 5.1 Fields
- `title`: default "Jadual Kuliah Mingguan" (≤ 40).
- `range`: `7_hari` (today + 6, default) | `minggu_ini` (Isnin–Ahad of this week).
- `includeOneOff`: default true (one-off kuliah whose event date falls in the range).
- `maxRows`: 5–10, default 8.

### 5.2 Data
New bundle key `kuliahSchedule`: every **published** kuliah slide of the masjid with `ends_at` null or in the future, ignoring `screen_ids`, limited to 30, with `id, fields, startsAt, endsAt`. The TV expands recurring series with `occurrencesBetween` and adds one-off kuliah by their event date.

### 5.3 TV
- Columns: **Hari / Tarikh | Masa | Kuliah (tajuk) | Penceramah**. Sorted by start; same-day rows are grouped under one day label.
- Today's rows are highlighted. A session already finished today (past `startAt + durationMin`) is muted.
- Notices: tag "Ditangguhkan" (amber) / "Dibatalkan" (red) on that row; a moved session appears on its new date with the tag "Tarikh baru".
- Masa shows "selepas Maghrib" (with "≈ 7:42" small) or the fixed time.
- More rows than `maxRows` → last row "+ 3 sesi lagi".
- No sessions in range → **slide skipped**.
- 7 themes × 3 areas; text min 18 px, ellipsis on tajuk and penceramah.

## 6. Templates, playlist and bundle
- Template keys: existing 13 + `senarai_ajk`, `jadual_kuliah` = 15. The picker shows 14 (still hides `imam_bilal`).
- Playlist: `isEmpty` is now also implemented by recurring kuliah (§4.3) and `jadual_kuliah` (§5.3).
- Bundle (`screen_bundle`, status `ok`): new key `kuliahSchedule` (from `bundle_kuliah(org)`). Merged into the **latest live** definition (which already has usage telemetry, `screen.sound`, `islamicEvents`, `roster`). Cached in IndexedDB like the rest. A missing key = empty schedule.

## 7. Database (summary — full SQL in `82-ajk-recurring-migration.sql`)
- `slides_template_key_check`: + `senarai_ajk`, `jadual_kuliah`.
- `valid_ajk(fields)` + check `slides_ajk_shape` (members 1–10, lengths, phone/email format, `contactConsent` required when any contact exists).
- `valid_recurrence(rec)` + check `slides_recurrence_shape` (kuliah only; shape per §4.1) + check `slides_recurrence_no_dow` (`days_of_week` null when recurring).
- `slides_notice_shape` replaced: adds `scope` / `occurrenceDate`; occurrence scope only on recurring slides; series + tangguh on a recurring slide has no `newAt`.
- `bundle_kuliah(org)` (internal); `screen_bundle` gains `kuliahSchedule`.

## 8. Acceptance criteria
1. **AJK:** 1, 5, 6 and 10 members render in 7 themes × 3 areas with no clipped text; the first row is highlighted; contacts appear only for members with `showContact`. Saving phone/email without consent is blocked in the UI **and** rejected by the DB; 11 members are rejected; a bad phone format is rejected.
2. **Recurrence engine:** all unit tests in §4.3 pass; `?sim=` checks show the correct next session for weekly (Isn & Kha), biweekly, "Sabtu terakhir", "15 haribulan", skip dates and end date.
3. **after_prayer:** "selepas Maghrib" shows ≈ the azan + iqamah + solat time; on Friday "selepas Solat Jumaat" uses khutbah + jumaat durations; with no prayer data the TV shows the label without a clock and does not crash.
4. **Countdown:** a recurring kuliah follows 60-PRD §4.2 for each session (incl. "Sedang berlangsung"), then moves on to the next session; this works offline for 48 h.
5. **showDaysBefore = 2:** the slide is skipped until 2 calendar days before each session.
6. **Occurrence Batal:** the TV shows the stamp + next session, and from the next day (via `?sim=`) shows the normal slide with no admin action. **Occurrence Tangguh** with a new date: the countdown targets the new date, and the series resumes afterwards. **Series Batal / Tangguh** behave as in §4.5. Priority is applied while an occurrence notice is active and not after.
7. **Jadual Kuliah:** lists recurring + one-off kuliah for the next 7 days, highlights today, tags notices, shows moved sessions on their new date, is skipped when empty, and shows kuliah targeted to another screen.
8. **DB:** recurrence on a non-kuliah template is rejected; recurrence with `days_of_week` set is rejected; an occurrence notice on a non-recurring slide is rejected; existing slides and notices still pass the new checks (the migration runs on a copy of prod data without errors).
9. **Admin:** all new UI in BM and EN, usable at 360 px and at 1280×800, tap targets ≥ 44 px; the "5 sesi seterusnya" preview matches the TV.
10. A TV on the previous app version keeps working after the migration (a recurring kuliah shows as a normal kuliah; new templates are skipped as unknown).

## 9. Later
Recurrence for program/mesyuarat · speaker rotation per session · Hijri-month recurrence (e.g. every 15 hb) · AJK photos · AJK on the masjid public page (would move the list into its own table) · "selepas solat" for one-off kuliah.
