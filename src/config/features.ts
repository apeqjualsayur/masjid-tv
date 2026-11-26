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
 * Kuliah berulang (80-PRD §4): the Sekali | Berulang control in the kuliah editor. Off in production
 * until the TV renders recurring kuliah (R5) and the R-B rollout bumps minTvBuild (D13); before that an
 * old TV would show a recurring kuliah without its date and time. On with NEXT_PUBLIC_RECURRING_KULIAH=1
 * at build time, or per browser for testing: open the admin once with ?beta=berulang (?beta=off clears).
 */
export const RECURRING_KULIAH_BUILD: boolean = process.env.NEXT_PUBLIC_RECURRING_KULIAH === "1";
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
