// Playwright smoke tests (_specs/90-PRD-maintenance.md §8 M7), e2e/smoke.spec.ts.
//   npm run build && npm run e2e          against out/ (served on 127.0.0.1 by e2e/serve.mjs)
//   E2E_BASE_URL=https://masjidview.my npm run e2e   read-only run against a live site
//   npm run e2e:update                    accept new reference screenshots (visual compare is opt-in)
// Chromium only (the installed Google Chrome, so no `playwright install`), 1920×1080.
import { defineConfig } from "@playwright/test";

const PORT = 4410;
const remote = process.env.E2E_BASE_URL?.replace(/\/+$/, "");

export default defineConfig({
  testDir: "e2e",
  outputDir: "e2e-output/playwright",
  snapshotPathTemplate: "e2e/screenshots/{testFilePath}/{arg}{ext}",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : 4,
  timeout: 30_000,
  expect: { timeout: 10_000, toHaveScreenshot: { maxDiffPixelRatio: 0.02 } },
  reporter: process.env.CI ? [["list"], ["html", { outputFolder: "e2e-output/report", open: "never" }], ["github"]] : [["list"]],
  use: {
    baseURL: remote ?? `http://127.0.0.1:${PORT}`,
    channel: "chrome",
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    serviceWorkers: "block",
    locale: "ms-MY",
    timezoneId: "Asia/Kuala_Lumpur",
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
    launchOptions: {
      // On Windows the sandboxed network service leaves profile folders Playwright cannot delete,
      // and the run hangs at cleanup. Harmless elsewhere.
      args: ["--enable-features=NetworkServiceInProcess,NetworkServiceInProcess2", "--disable-features=NetworkServiceSandbox"],
    },
  },
  webServer: remote
    ? undefined
    : { command: `node e2e/serve.mjs ${PORT}`, url: `http://127.0.0.1:${PORT}/tv/`, reuseExistingServer: !process.env.CI, timeout: 20_000 },
});
