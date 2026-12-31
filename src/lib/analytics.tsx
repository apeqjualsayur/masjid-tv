// Cloudflare Web Analytics (_specs/90-PRD-maintenance.md §9): the manual beacon, cookie-free.
// Only the public pages (LandingShell) and /admin render it; never /tv (TVs reload daily and would
// flood the numbers) or /apk. Nothing is rendered until NEXT_PUBLIC_CF_BEACON_TOKEN is set.
// The automatic injection in the Cloudflare dashboard must stay off: it would add it to /tv too.

export const BEACON_SRC = "https://static.cloudflareinsights.com/beacon.min.js";

/** The beacon `<script>` attributes, or null when no token is configured. */
export function beaconAttributes(token: string | undefined): { src: string; "data-cf-beacon": string } | null {
  const t = token?.trim();
  if (!t) return null;
  return { src: BEACON_SRC, "data-cf-beacon": JSON.stringify({ token: t }) };
}

export function AnalyticsBeacon() {
  const attrs = beaconAttributes(process.env.NEXT_PUBLIC_CF_BEACON_TOKEN);
  return attrs ? <script defer {...attrs} /> : null;
}

/** The public status page (UptimeRobot, status.masjidview.my), or null until NEXT_PUBLIC_STATUS_URL is set. */
export function statusUrl(value: string | undefined = process.env.NEXT_PUBLIC_STATUS_URL): string | null {
  const v = value?.trim();
  return v && /^https:\/\//.test(v) ? v : null;
}
