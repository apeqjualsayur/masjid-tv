// Feature switches for the admin app. Read at build time (static export), so a value only changes
// with a new build.

/**
 * Themes round 2 (PRD round 2 §6): shows Falak, Garis Masa, Kerawang, Seterusnya and the
 * "Pengumuman sahaja" (poster) layout in the admin and on the landing page. Switched on for
 * production on 2026-10-30 (rollout step 5). Rollback: set back to
 * `process.env.NEXT_PUBLIC_THEMES_ROUND2 === "1"` (off unless .env.local sets it). TVs are not
 * affected: they render any theme they get.
 */
export const THEMES_ROUND2_VISIBLE: boolean = true;

/**
 * Kuliah berulang (80-PRD §4): the Sekali | Berulang control in the kuliah editor. Switched on for
 * production with the R-B rollout (R8, 2026-11-28), together with RELEASE.minTvBuild (D13). Rollback: set
 * back to `process.env.NEXT_PUBLIC_RECURRING_KULIAH === "1"` (then on only with that build variable or a
 * browser's ?beta=berulang; ?beta=off clears). Slides that already recur stay editable either way.
 */
export const RECURRING_KULIAH_BUILD: boolean = true;
const BETA_KEY = "mv:beta-berulang";

/** Client only: the build switch, or this browser's ?beta=berulang (remembered). */
export function recurringKuliahEnabled(): boolean {
  if (RECURRING_KULIAH_BUILD) return true;
  if (typeof window === "undefined") return false;
  try {
    const beta = new URLSearchParams(window.location.search).get("beta");
    if (beta === "berulang") localStorage.setItem(BETA_KEY, "1");
    if (beta === "off") localStorage.removeItem(BETA_KEY);
    return localStorage.getItem(BETA_KEY) === "1";
  } catch {
    return false;
  }
}
