# Masjid TV

Full-screen prayer-times display for masjid/surau TVs (JAKIM times, clock, azan/iqamah/solat modes, announcements). Must keep working offline for weeks.

## Always read `_specs/` before changing behaviour

- `_specs/00-PRD.md` — product rules: prayer list, current/next/phase rules, mode state machine, data + offline strategy, config, debug URL params, acceptance criteria.
- `_specs/01-theme-contract.md` — `DisplayState` / `ThemeDefinition` interfaces and every theme's tokens, sizes and rules.
- `_specs/02-claude-code-prompts.md` — the Phase 1 build order.
- `_specs/designs/*.dc.html` — visual references (`A-*` alam, `D-*` serambi, `F-*` tenang, `G-*` falak, `I-*` garis, `J-*` kerawang, `K-*` seterusnya; G–K are 1280×720, scale ×1.5). Design-tool source: read the markup and inline styles; they do not run standalone.
- Themes round 2 (4 themes + announcement-only `poster` layout): `_specs/40-PRD-themes-round2.md`, `_specs/41-themes-round2-prompts.md`, `_specs/42-themes-round2-migration.sql`.
- Phase 2 (admin + Supabase): `_specs/10-PRD-phase2.md`, `_specs/11-schema.sql` (full current schema = `supabase/migrations/0001_init.sql` + later numbered migrations), `_specs/12-phase2-prompts.md`, `_specs/designs/admin/*.dc.html`. Project rules for all agents: `AGENTS.md`.

If code and spec disagree, the spec wins — or update the spec first, deliberately.

## Stack

- Next.js (App Router) + TypeScript + Tailwind CSS v4, **static export** (`output: 'export'` → `out/`). No server code, API routes or runtime image optimisation.
- Vitest for unit tests (`npm test`). `tsx` for scripts.
- Fonts self-hosted via `next/font/google` in `src/app/fonts.ts` (downloaded at build time, no runtime Google requests). Use the CSS variables / Tailwind `font-*` utilities; never add a `<link>` to Google Fonts.

## Folders

| Path | Contains |
|---|---|
| `src/core/` | Prayer engine: time/`now()`, schedule (current/next/phase), mode state machine, formatting. **Pure TS** |
| `src/data/` | API client (waktusolat.app), IndexedDB cache, bundled fallback, zones list; `bundle.ts`: Phase 2 TV content sync (screen_bundle every 60 s, stored bundle in IndexedDB) |
| `src/audio/` | TV sound cues (`_specs/50-PRD-sound.md`): Web Audio playback, synthesised beep/chime/alarm, the owner's recording `public/sounds/hayya-ala-solah.mp3`. When a cue fires is decided in `src/core/sound.ts`. Never blocks rendering; never plays on the `poster` layout |
| `src/themes/` | `types.ts` (ThemeDefinition), `index.ts` (TV: lazy per-theme loading, `useTheme`), `registry.ts` (synchronous, for the admin preview and tests), `ThemeView.tsx` (picks layout vs full-screen mode). Theme render tests in `themes.test.tsx` |
| `src/themes/{alam,serambi,tenang,falak,garis,kerawang,seterusnya}/` | One self-contained folder per theme implementing `ThemeDefinition` |
| `src/config/` | Build-time feature switches (`features.ts`: `THEMES_ROUND2_VISIBLE`, on in production since 2026-10-30); `release.ts`: the current rollout (`RELEASE.minTvBuild`, bump when every TV must update; drives the admin update notice and the TV "Versi baharu" hint via `public/version.json`) |
| `src/templates/` | Announcement template types + sample data (no styling); `schema.ts`: field metadata + validation the admin editor builds its form from; `ayat-sources.json`: the only allowed ayat/hadith (TO BE VERIFIED BY AN USTAZ) |
| `src/app/tv/` | The display page: config + URL overrides → `DisplayState` → selected theme on a 1920×1080 stage. `pairing/`: Phase 2 pairing screen (device secret, pair_start/pair_status, QR). Without `?local=1` (and with Supabase configured) /tv shows pairing |
| `scripts/` | Build-time scripts (e.g. `fetch-year.ts` for fallback data) |
| `android-tv/` | Android TV app (Kotlin WebView shell, `_specs/60-PRD-enhancements.md` §8). **Not** part of the Next.js build; see its README. Never commit `*.jks` / `keystore.properties` |
| `public/config/` | `screen.json` (Phase 1 config), logo, sample slides/posters |
| `public/data/` | Bundled 12-month fallback prayer data: `{zone}-{year}.json` |

## Folder rules (hard)

- **No styling in `src/core`**: no React, no CSS, no colours, no DOM. Pure functions that take time/data/config and return values. Everything there is unit-tested.
- **No prayer logic in themes**: themes only render the `DisplayState` they receive. Never compute current/next/phase/mode/countdown or format times inside a theme.
- Themes never import from each other. All theme colours come from that theme's token table for the current `phase` (contract §2).
- Never show guessed prayer times: read order is IndexedDB → bundled fallback → "Data waktu tidak tersedia". The only exception: a published Imsak that is not before Subuh becomes Subuh − 10 min (`repairImsak`, owner decision, `_specs/00-PRD.md` §9.2 item 5). Do not add other repairs without the owner.
- All time reads go through the single `now()` in `src/core` (clock offset + debug sim/speed).

## Commands

- `npm run dev` — dev server on **port 3100** (LejarKu uses 3000), open http://localhost:3100/admin/, or http://localhost:3100/tv/?local=1 for the Phase 1 display from `public/config/screen.json` (plain `/tv/` shows the pairing screen). On localhost debug params work without `?debug=1`, e.g. `/tv/?local=1&theme=tenang&layout=side&slide=infaq&sim=2026-10-17T14:30`; `?debug=state` shows the raw DisplayState
- `npm test` — Vitest
- `npm run build` — static export to `out/`, then writes `out/sw.js` (service worker from `scripts/sw-template.js` + precache list)
- `npm run lint` — type-check
- `npm run e2e` — Playwright smoke tests (`e2e/smoke.spec.ts`, `playwright.config.ts`) against the built `out/` (run `npm run build` first): every theme × layout at four `?sim=` moments, pairing screen (Supabase mocked), admin sign-in BM/EN, landing SEO tags, `/apk/latest.json`. Uses the installed Google Chrome; outside requests are blocked. `E2E_BASE_URL=https://masjidview.my npm run e2e` runs them read-only on a live site (nightly in `.github/workflows/e2e.yml`); `npm run e2e:update` accepts reference screenshots (visual compare is opt-in, `E2E_VISUAL=1`)
- `npm run acceptance` — the older browser acceptance checks for PRD §12 (`scripts/e2e.mjs`, run by CI on `main`; see `_specs/03-test-plan.md`)
- `npm run sample-slides` — regenerate `public/config/sample-slides.json` from `src/templates/samples.ts`
- `npm run data:fetch -- --year 2027 [--zones SGR01,WLY01]` — download the bundled fallback `public/data/{zone}-{year}.json` for every JAKIM zone (or the ones named); a zone is written only when all 12 months are published. Then `npm run data:validate -- --year 2027 [--manifest]` (days, order of times, duplicates, Hijri, ±20 min vs last year; `--manifest` writes `public/data/manifest.json`). The `Prayer data` workflow does both every December and opens the PR. `npm run fetch-year -- SGR01 2027` still fetches one zone
- The service worker does **not** precache `public/data/` (60 zones): each TV fetches its own zone's file(s) at boot (`warmFallback`) and the worker keeps them in the `masjid-tv-data` cache

## Git workflow

- Always work on a branch: `feat/<short-name>` for features, `fix/<short-name>` for fixes. Branch from an up-to-date `origin/main`.
- Commit with clear messages (what changed and why, in plain words), push the branch, and open a PR with `gh pr create`. The PR body ends with a **"How to check"** list: the steps the owner follows on the Cloudflare preview (`/tv/?local=1`, `/admin`, or whatever the change touches).
- Never push to `main` directly; `main` is protected and needs the `ci / test`, `ci / build` and `e2e / smoke` checks. The owner merges. Admin bypass is for emergency hotfixes only, and the PR text says so.
- Never apply database migrations from CI or a workflow. Migrations stay manual: dev first, then prod after a backup.

## Deployment

Cloudflare Pages (static, preset None, build `npm run build`, output `out`, `NODE_VERSION=24`). Non-coder guide: `DEPLOY.md`. CI: `.github/workflows/ci.yml` (checks `ci / test`, `ci / build`; browser acceptance checks on `main`) and `.github/workflows/e2e.yml` (check `e2e / smoke` on PRs; nightly read-only run on masjidview.my). Dependency PRs: `.github/dependabot.yml`.

- Production: https://masjidview.my/tv/ and https://masjidview.my/admin/ (custom domain on Cloudflare Pages project `masjid-tv-6d8`, also at https://masjid-tv-6d8.pages.dev; deploys from `main`)
- Cloudflare Pages build variables (Plaintext, Production + Preview): `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` (publishable key), `NEXT_PUBLIC_GOOGLE_CLIENT_ID` (Google's own sign-in button, src/admin/google-signin.ts; unset = redirect sign-in). Baked in at build time: retry the deployment after changing them. Never the secret key.
- Sentry (errors only, `src/lib/monitoring.ts`, `_specs/90-PRD-maintenance.md` §6): `NEXT_PUBLIC_SENTRY_DSN` (Plaintext) turns it on; `SENTRY_AUTH_TOKEN` (Secret) + `SENTRY_ORG` + `SENTRY_PROJECT` let `scripts/sentry-sourcemaps.ts` upload source maps during `npm run build`. Every `.map` is deleted from `out/` either way. Off on localhost unless `NEXT_PUBLIC_SENTRY_DEV=1`
- Cloudflare Web Analytics (`src/lib/analytics.tsx`, manual beacon, cookie-free): `NEXT_PUBLIC_CF_BEACON_TOKEN` (Plaintext). Rendered only by `LandingShell` (public pages) and the `/admin` layout, **never `/tv`** (a smoke test checks); keep Cloudflare's automatic injection off. `NEXT_PUBLIC_STATUS_URL` (e.g. https://status.masjidview.my) shows the "Status sistem" link (admin sidebar, account sheet, sign-in, Maklum balas); unset = no link
- Repository: https://github.com/apeqjualsayur/masjid-tv
