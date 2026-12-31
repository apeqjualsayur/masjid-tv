// Smoke tests (_specs/90-PRD-maintenance.md §8 M7): every TV theme × layout at four moments, the
// pairing screen, the admin sign-in page, the landing page and the TV app's update file.
// Runs against the built out/ (playwright.config.ts) or, with E2E_BASE_URL, read-only against a live
// site. Locally every request off 127.0.0.1 is blocked, so the TV must work from its bundled data.
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { LAYOUT_KEYS, THEME_IDS } from "../src/core/types";

const REMOTE = Boolean(process.env.E2E_BASE_URL);
const PRAYERS = ["Subuh", "Zohor", "Asar", "Maghrib", "Isyak"];
const UNAVAILABLE = "Data waktu tidak tersedia";

/** Fixed moments (?sim=, SGR01 bundled data 2026: Zohor 1:02 pm, Isyak 8:12 pm; 16 Oct is a Friday). */
const MOMENTS = [
  { id: "sebelum-subuh", sim: "2026-10-14T04:30", kind: "normal", clock: "4:30" },
  { id: "iqamah-zohor", sim: "2026-10-14T13:10", kind: "iqamah" },
  { id: "khutbah-jumaat", sim: "2026-10-16T13:20", kind: "khutbah", clock: "1:20" },
  { id: "selepas-isyak", sim: "2026-10-14T22:00", kind: "normal", clock: "10:00" },
] as const;

/** Console errors and uncaught exceptions. Network failures are not app errors: locally every
 *  outside request is blocked on purpose (the TV must cope offline), and the sample config has no logo. */
function watchErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) errors.push(`console: ${m.text()}`);
  });
  return errors;
}

test.beforeEach(async ({ context }) => {
  if (!REMOTE) await context.route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (r) => r.abort());
});

/** Screenshot attached to the report (CI artifact); compared with the reference only on opt-in. */
async function screenshot(page: Page, info: TestInfo, name: string) {
  await info.attach(name, { body: await page.screenshot(), contentType: "image/png" });
  const visual = process.env.E2E_VISUAL === "1" || info.config.updateSnapshots === "all" || info.config.updateSnapshots === "changed";
  if (visual) await expect(page).toHaveScreenshot(`${name}.png`);
}

test.describe("TV display", () => {
  for (const theme of THEME_IDS) {
    for (const layout of LAYOUT_KEYS) {
      for (const m of MOMENTS) {
        test(`${theme} · ${layout} · ${m.id}`, async ({ page }, info) => {
          const errors = watchErrors(page);
          await page.goto(`/tv/?local=1&debug=1&theme=${theme}&layout=${layout}&sim=${m.sim}`);
          const stage = page.locator("[data-stage]");
          await expect(stage, "the 1920×1080 stage is drawn").toBeVisible();
          await page.evaluate(() => document.fonts.ready);

          if (layout === "poster") {
            // Announcement-only screen: the slide fills the stage; never a clock, prayer list or mode screen (contract rule 15).
            await expect(stage).toHaveText(/\S{3,}/);
            await page.waitForTimeout(800); // slide cross-fade
          } else if (m.kind === "normal") {
            for (const name of PRAYERS) await expect(stage, `prayer name ${name}`).toContainText(name);
            await expect(stage, "the clock").toContainText(m.clock);
            const times = (await stage.innerText()).match(/\b\d{1,2}:\d{2}\b/g) ?? [];
            expect(times.length, "5 prayer times plus the clock").toBeGreaterThanOrEqual(6);
          } else if (m.kind === "iqamah") {
            // The iqamah screen replaces the prayer list: the prayer and a mm:ss countdown.
            await expect(stage).toContainText(/iqamah/i);
            await expect(stage).toContainText("Zohor");
            await expect(stage, "iqamah countdown").toContainText(/\b\d{2}:\d{2}\b/);
          } else {
            // Friday: the khutbah screen replaces the prayer list; its clock still shows.
            await expect(stage).toContainText(/khutbah/i);
            await expect(stage, "the clock").toContainText(m.clock);
          }
          await expect(stage).not.toContainText(UNAVAILABLE);
          await screenshot(page, info, `tv-${theme}-${layout}-${m.id}`);
          expect(errors, "no console or page errors").toEqual([]);
        });
      }
    }
  }
});

test("TV without pairing shows a 6-digit pairing code", async ({ page, context }, info) => {
  const errors = watchErrors(page);
  // Supabase is mocked: the screen asks pair_start for a code, then polls pair_status.
  const expires = new Date(Date.now() + 10 * 60_000).toISOString();
  await context.route("**/rest/v1/rpc/pair_start*", (r) => r.fulfill({ json: { status: "waiting", code: "482913", expires_at: expires } }));
  await context.route("**/rest/v1/rpc/pair_status*", (r) => r.fulfill({ json: { status: "waiting", code: "482913" } }));
  await page.goto("/tv/");
  await expect(page.getByLabel(/^Kod \d \d \d \d \d \d$/)).toHaveAttribute("aria-label", "Kod 4 8 2 9 1 3");
  await screenshot(page, info, "tv-pairing");
  expect(errors).toEqual([]);
});

test("admin sign-in is in BM by default and switches to English", async ({ page }, info) => {
  const errors = watchErrors(page);
  await page.goto("/admin/");
  await expect(page.getByText("Paparan waktu solat dan pengumuman untuk TV masjid dan surau.")).toBeVisible();
  const bm = page.getByRole("group", { name: "Bahasa" });
  await expect(bm.getByRole("button", { name: "BM" })).toHaveAttribute("aria-pressed", "true");
  await bm.getByRole("button", { name: "EN" }).click();
  await expect(page.getByText("Prayer times and announcements for masjid and surau TVs.")).toBeVisible();
  await expect(page.getByRole("group", { name: "Language" }).getByRole("button", { name: "EN" })).toHaveAttribute("aria-pressed", "true");
  await screenshot(page, info, "admin-signin-en");
  expect(errors).toEqual([]);
});

test("landing page has a title, canonical link and JSON-LD", async ({ page }) => {
  const res = await page.goto("/");
  expect(res?.status()).toBe(200);
  await expect(page).toHaveTitle(/\S/);
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /^https:\/\/masjidview\.my\/?$/);
  const blocks = await page.locator('script[type="application/ld+json"]').allTextContents();
  expect(blocks.length, "a JSON-LD block").toBeGreaterThan(0);
  for (const b of blocks) expect(() => JSON.parse(b), "JSON-LD parses").not.toThrow();
});

test("the TV page never loads Cloudflare Web Analytics", async ({ page }) => {
  // Only the public pages and /admin carry the beacon (§9): TVs reload daily and would flood the numbers.
  // Checked in a real browser: Cloudflare's automatic setup injects it only into browser page loads,
  // so a plain HTTP fetch does not see it.
  const beacons: string[] = [];
  page.on("request", (r) => r.url().includes("cloudflareinsights") && beacons.push(r.url()));
  const res = await page.goto("/tv/");
  expect(await res?.text()).not.toContain("cloudflareinsights");
  await expect(page.locator("body")).not.toBeEmpty();
  await page.waitForTimeout(1500);
  expect(await page.locator('script[src*="cloudflareinsights"]').count(), "no beacon script on /tv").toBe(0);
  expect(beacons, "no request to cloudflareinsights from /tv").toEqual([]);
});

test("TV app update file /apk/latest.json", async ({ request }) => {
  const res = await request.get("/apk/latest.json");
  expect(res.status()).toBe(200);
  const json = (await res.json()) as { versionCode: unknown; versionName: unknown };
  expect(Number.isInteger(json.versionCode), "versionCode is an integer").toBe(true);
  expect(typeof json.versionName).toBe("string");
});
