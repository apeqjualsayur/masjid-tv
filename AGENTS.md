# AGENTS.md — masjid-tv (Masjid View)

Project rules for the coding agent (Antigravity / Gemini, Claude Code, Cursor, Codex).

## What this is
**Masjid View**: a full-screen web display for masjid/surau TVs (JAKIM prayer times, live clock, azan/iqamah/solat/khutbah screens, announcements) plus a phone admin app for AJK. The TV must keep working offline for weeks.
- Phase 1 = TV display (no backend). Phase 2 = admin app + Supabase backend + TV sync.

## Source of truth
- **Always read `_specs/` before changing behaviour.** `00-PRD.md` (display), `01-theme-contract.md` (theme interface + tokens), `10-PRD-phase2.md` (admin + backend), `11-schema.sql` (database), `40-PRD-themes-round2.md` (4 new themes + announcement-only screen), `50-PRD-sound.md` (sound cues at azan and iqamah), `60-PRD-enhancements.md` (activity notices + countdown, hari kebesaran, imam & bilal roster, Android TV app; SQL `62-enhancements-migration.sql`, build order `61-enhancements-prompts.md`), `70-PRD-seo.md` (public pages, SEO/GEO/AEO; build order `71-seo-prompts.md`, article copy `72-articles-content.md`), `80-PRD-ajk-recurring.md` (Senarai AJK slide, kuliah berulang, Jadual Kuliah Mingguan; SQL `82-ajk-recurring-migration.sql`, build order `81-ajk-recurring-prompts.md`), `02-*-prompts.md` / `12-phase2-prompts.md` / `41-themes-round2-prompts.md` (build order).
- If code and spec disagree, the spec wins. If the spec is unclear or contradicts itself, STOP and ask — do not guess.
- `_specs/designs/*.dc.html` (TV: `A-*` alam, `D-*` serambi, `F-*` tenang, `G-*` falak, `I-*` garis, `J-*` kerawang, `K-*` seterusnya; G–K are 1280×720 mockups, scale ×1.5) and `_specs/designs/admin/*.dc.html` (admin) are design-tool source. They do NOT run in a browser. Read markup, inline styles and the script data block. If `designs/ref/*.png` or `designs/admin/ref/*.png` exist, they are screenshots for visual comparison.

## Stack
- Next.js (App Router) + TypeScript (strict) + Tailwind, `output: 'export'` (static; no API routes, no server actions, no middleware).
- Vitest for unit tests.
- Fonts self-hosted via `next/font/google` (must work offline).
- Phase 2: Supabase (Auth, Postgres + RLS, Storage) via `@supabase/supabase-js` in the browser. The only server code allowed is `supabase/functions/*` (Edge Functions) and SQL in `supabase/migrations/*`.
- Hosting: Cloudflare Pages, one domain: `/tv` (display), `/admin` (admin app). Target TV: Google TV + Fully Kiosk Browser, 1920×1080.

## Folder rules (hard)
- `src/core/` — pure TypeScript prayer engine + playlist logic. **No React, no DOM, no styling, no fetch.** Everything time-related goes through the single `now()` in `src/core/time.ts`.
- `src/data/` — prayer API, IndexedDB cache, bundled fallback, Phase 2 bundle sync (`bundle.ts`). No styling.
- `src/audio/` — TV sound playback (Web Audio: synthesised beep/chime/alarm, the owner's recording in `public/sounds/`). No React, no styling, no prayer logic: *when* a cue plays is decided in `src/core/sound.ts`. Never generate or download voice audio.
- `src/themes/<id>/` — styling only. **No prayer logic, no Supabase calls.** Themes receive a `DisplayState` and render it. Themes never play sound or draw the sound icon.
- `src/themes/shared/` — render-only pieces every theme uses (Friday strip, ticker, cross-fade, `NoticeStamp`). They take theme tokens as props; no logic, no formatting of times or dates.
- `src/templates/` — template field schemas, validation, sample data, `ayat-sources.json`, per-template `isEmpty` (skip) rules. 15 template keys: `pengumuman, kuliah, kematian, program, infaq, mesyuarat, imam_bilal, kewangan, ayat, ucapan, penangguhan, hari_kebesaran, jadual_petugas, senarai_ajk, jadual_kuliah`. The picker hides `imam_bilal` (still renderable and editable).
- `src/content/` — public page content as typed TypeScript modules (no markdown library): `artikel/<slug>.ts` (typed blocks: heading, paragraph, list, table, faq, callout, cta; `published` / `updated` dates), `/tentang` and `/templat/<slug>` copy. Content only: no React, no styling.
- `src/seo/` — the single source for public-page discovery: the route registry (path, language pair, `updated` date), metadata helpers (title, description, canonical, hreflang, Open Graph), JSON-LD builders, and the generators for `sitemap.xml`, `robots.txt`, `llms.txt` and `/artikel/feed.xml` (run at build time). Pure TypeScript, unit-tested.
- `src/app/(ms)/tv/` — the display page that wires engine → theme.
- `src/app/(ms)/admin/**` (+ `src/app/(en)/en/**`) — admin pages (client components). `src/admin/` — admin components, hooks, `i18n/ms.json` + `en.json`.
- `src/lib/supabase.ts` — the single Supabase browser client.
- `android-tv/` — the Android TV app (Kotlin, one WebView Activity, flavours `sideload` / `play`). **Not part of the Next.js build**, tests or `npm` scripts; built only by GitHub Actions on tag `tv-v*`. Never commit a keystore (`*.jks`) or signing secrets.
- `supabase/migrations/` — SQL migrations; `0001_init.sql` = v0.1 of `_specs/11-schema.sql`, never edited. Every later change is a new numbered migration (shown to the user before applying) **and** is folded into `_specs/11-schema.sql`, which always describes the full current schema.

## Non-negotiables (display)
- Never show guessed or hard-coded prayer times. Read order: IndexedDB → `public/data/{zone}-{year}.json` → "Data waktu tidak tersedia".
- Imsak and Syuruk are markers: no azan, no iqamah, never "SEKARANG" or "SETERUSNYA"; next = next prayer, wrapping to tomorrow's Subuh (PRD §4, changed 2026-10-18).
- Friday Zohor = "Jumaat"; azan → khutbah (no iqamah).
- Times 12h without AM/PM by default ("1:05").
- Stage is a fixed 1920×1080 px box scaled by the engine. Smallest text ≥ 18 px; times ≥ 54 px (≥ 44 px in bottom bar).
- Poster area ratios: bottom layout 12:5, side layout 5:4, poster layout 16:9 (full stage), in every theme.
- `poster` layout (Pengumuman sahaja): slides only; no clock, date, prayer times, ticker, Friday strip or mode screens (contract rules 14–17).
- `lite` mode: no `backdrop-filter`, blur, glow or large shadow. Layout identical.
- Kematian template: no accent colour, no decoration.
- Arabic text: `lang="ar" dir="rtl"`.
- Network failures never blank the TV screen.
- The TV computes activity countdowns, notice state, Islamic-event state and the imam/bilal roster **from the bundle and its own clock, never from a fetch**, so they stay correct offline. All of it lives in `src/core` (pure, tested); themes only render the result.
- Notices (Tangguh/Batal) only on `kuliah`, `program`, `mesyuarat` (+ the `penangguhan` template). Kematian is never affected.
- **Recurring kuliah sessions are computed on the TV from the bundle, never fetched** (`src/core/recurrence.ts`, pure): next session, "selepas {waktu}" start time from the TV's own prayer data (IndexedDB → bundled year file) and the masjid's iqamah/solat settings, occurrence notices and Jadual Kuliah rows. No prayer data for a date → the label without a clock, never a guessed time.
- A slide whose template says it is empty (`hari_kebesaran` with nothing in range, `jadual_petugas` with no slots, a recurring `kuliah` with no future session or outside `showDaysBefore`, `jadual_kuliah` with no session in range) is skipped, never shown blank.
- `senarai_ajk` shows a member's phone/email only when that member's `showContact` is on and the slide has `contactConsent` (PDPA; the DB enforces the consent).
- Audio never blocks rendering and never plays on the `poster` layout. A locked, missing or failing sound never throws, never blanks the screen and never delays a mode change. Sound is off unless the screen's `sound.enabled` is true (`_specs/50-PRD-sound.md`).

## Non-negotiables (admin + backend, Phase 2)
- **Never** put the Supabase service-role/secret key in app code, `NEXT_PUBLIC_*` vars, logs or commits. It is allowed only in `.env.local` for local scripts and in CI secrets.
- All data access goes through RLS-protected tables or the RPC functions in `11-schema.sql`. Do not weaken RLS or grants to make something work — stop and ask.
- The TV never has a user session; it uses only `pair_start`, `pair_status`, `screen_bundle` with its device secret.
- Static export: **no dynamic route segments** (`[id]`); use query params.
- No hard-coded UI text in admin components: use `ms.json` / `en.json` (BM default).
- Mobile-first and responsive: phone designs at 390 px (`designs/admin/*.dc.html`), computer designs at 1440 px (`designs/admin/D-*.dc.html`); one component tree, breakpoints < 768 / 768–1023 / ≥ 1024 px (PRD §5.1). Tap targets ≥ 44 px; real `<button>`, `<a>`, `<label>` elements; visible focus rings.
- Images are compressed in the browser to WebP before upload (posters ≤ 1920 px long edge, logos ≤ 512 px).

## Non-negotiables (public pages, SEO)
- Titles, descriptions, FAQ, JSON-LD, sitemap, robots.txt, llms.txt and the RSS feed are **generated from one source** (`src/seo/` + the landing i18n files + `src/content/`). Never type the same fact (a URL, a date, a count, a question) in two places; counts such as the number of templates are read from `src/templates`.
- Every public route lives in the `src/seo/` route registry; a route folder without a registry entry (or the reverse) fails the tests.
- Article and template routes are one small folder per page, created by `npm run new-article <slug>` (no `[slug]` segments; see the static-export rule).
- **Never claim or imply JAKIM endorsement.** Say "berdasarkan data e-Solat JAKIM" / "zon JAKIM" only. No invented user counts, ratings or testimonials.
- Ramadan, Syawal and Zulhijjah dates are **jangkaan** (expected) until officially announced, and must be labelled so in copy and schema.

## How to work (every task)
1. Read the relevant spec sections first. Produce a short plan listing files you will create/change. Wait for approval if the task touches more than one folder above or adds a migration.
2. Change only files in scope of the current prompt. Do not refactor or restyle unrelated code.
3. Write/update Vitest tests for any logic in `src/core`, `src/data`, `src/templates`.
4. Before saying "done", run `npm test` and `npm run build`. Both must pass. Paste the summary lines.
5. Finish with a plain-English summary for a non-coder: what changed, how to check it (exact URL to open), anything still open.
6. Push finished work (tests + build passing) as a PR, following **Git workflow** below; the owner merges it and Cloudflare Pages deploys `main`. Do **not** apply migrations to a remote database, deploy anywhere else, or delete folders unless asked.
7. No new npm dependencies without saying why in the plan.

## Git workflow
- Always work on a branch: `feat/<short-name>` or `fix/<short-name>`, from an up-to-date `origin/main`.
- Commit with clear messages, push the branch, and open a PR with `gh pr create`. The PR body ends with a **"How to check"** list (what to open on the Cloudflare preview).
- Never push to `main` directly: it is protected and needs the `ci / test`, `ci / build` and `e2e / smoke` checks. The owner merges; admin bypass is for emergency hotfixes only, noted in the PR.
- Never apply database migrations from CI or a workflow. Migrations stay manual: dev first, then prod after a backup.

## Debug URL params (only with `?debug=1` or on localhost)
`sim=2026-10-17T13:04:30` · `speed=10` · `theme=alam|serambi|tenang|falak|garis|kerawang|seterusnya` · `layout=full|bottom|side|poster` (unknown values fall back to tenang / full) · `slide=<any of the 15 template keys>|poster|poster-landscape`, or a sample variant: `kuliah-berulang`, `kuliah-berulang-batal|-tangguh|-siri|-tetap` (recurring kuliah dated around Isnin 30 Nov 2026), `senarai_ajk-1|-5|-6|-hubungan` (AJK with 1/5/6 members; all 10 with contacts), `jadual_kuliah-5|-minggu|-berulang` (local mode uses the sample kuliah in `src/templates/samples.ts`) · `mode=azan|iqamah|solat|khutbah` · `day=fri` · `lite=1` · `local=1` (use screen.json instead of Supabase) · `sound=1` (sound on) · `soundAzan=off|beep|chime|alarm|hayya` · `soundIqamah=off|beep|chime|alarm|hayya` · `vol=0..100` · `mute=1` (sound off). The sound params are never honoured with `?demo=1`.

App shell params (always honoured, not debug): `shell=apk` · `shellv=<versionName>`, set by the Android app; `/tv` stores them and reports `app_version` as `<web>+apk<shellv>`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
