// Pure helpers for the `ops-watch` Edge Function (_specs/90-PRD-maintenance.md §3, §7, §13): Malaysian
// time slots, the burst rule, outage and status-alert messages, the morning list and the weekly digest.
// No Deno APIs here, so Vitest can test it. Messages are Telegram HTML (parse_mode HTML): every name
// that comes from the database goes through escapeHtml.

export type Level = "ok" | "warn" | "crit";

export const PANEL_URL = "https://masjidview.my/admin/platform?tab=ringkasan";
export const MAX_LINES = 30;

// ---------------------------------------------------------------------------- shapes from SQL

/** One item of ops_scan_screens().opened / .closed. */
export interface OutageItem {
  outage_id: number;
  screen_id: string;
  org_id: string;
  org: string | null;
  screen: string | null;
  since: string;
  reason?: "online" | "revoked" | "deleted" | "org_inactive";
  minutes?: number;
}

export interface ScanResult {
  opened: OutageItem[];
  closed: OutageItem[];
  quiet: boolean;
  offline_now: number;
}

interface StatusPart {
  ok: boolean | null;
  last_ok_at: string | null;
  updated_at: string | null;
  value: Record<string, unknown> | null;
  level: Level;
}

/** The parts of ops_report() that ops-watch reads. */
export interface OpsReport {
  today: string;
  settings: {
    telegram_chat_id: string | null;
    alert_mode: "instant" | "digest";
    offline_after_min: number;
    digest_hour: number;
    burst_orgs: number;
  };
  backups: { db: StatusPart; media: StatusPart };
  prayer_data: { next_year: number; value: Record<string, unknown> | null; level: Level; events_until: string | null; events_level: Level };
  sentry: { value: Record<string, unknown> | null; updated_at: string | null; level: Level };
  snapshot: { at: string | null; level: Level };
  screens: {
    tracked: number;
    online: number;
    offline_open: number;
    orgs_all_offline: { org_id: string; org: string | null; since: string }[];
    offline_list: { screen_id: string; org_id: string; org: string | null; screen: string | null; since: string }[];
  };
  tasks: { key: string; label_ms: string; last_done_at: string | null; due_on: string | null; level: Level }[];
  dates: { key: string; date: string; days_left: number; level: Level }[];
}

// ---------------------------------------------------------------------------- text helpers

/** Constant-time comparison for the x-cron-secret header; never true when no secret is set. */
export function sameSecret(given: string | null, expected: string): boolean {
  if (!given || !expected || given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < given.length; i++) diff |= given.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

/** Telegram HTML → plain text for the email fallback. */
export function stripHtml(s: string): string {
  return s.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

const MONTHS = ["Jan", "Feb", "Mac", "Apr", "Mei", "Jun", "Jul", "Ogo", "Sep", "Okt", "Nov", "Dis"];
const MYT_MS = 8 * 3_600_000;

/** Malaysian wall-clock parts of an instant. weekday: 0 = Sunday … 1 = Monday. */
export function myt(ms: number): { date: string; hour: number; minute: number; weekday: number; day: number; month: number } {
  const d = new Date(ms + MYT_MS);
  return {
    date: d.toISOString().slice(0, 10),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    weekday: d.getUTCDay(),
    day: d.getUTCDate(),
    month: d.getUTCMonth(),
  };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "10:42" today, "22 Dis 10:42" another day (Malaysian time). */
export function fmtSince(iso: string | null, nowMs: number): string {
  if (!iso) return "tidak diketahui";
  const t = myt(Date.parse(iso));
  const hm = `${pad(t.hour)}:${pad(t.minute)}`;
  return t.date === myt(nowMs).date ? hm : `${t.day} ${MONTHS[t.month]} ${hm}`;
}

/** 45 → "45 min", 125 → "2 j 5 min", 1500 → "1 hari 1 j". */
export function fmtDuration(minutes: number): string {
  const m = Math.max(0, Math.round(minutes));
  if (m < 60) return `${m} min`;
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const r = m % 60;
  if (d > 0) return h ? `${d} hari ${h} j` : `${d} hari`;
  return r ? `${h} j ${r} min` : `${h} j`;
}

const name = (org: string | null, screen: string | null) => escapeHtml(`${org ?? "?"} · ${screen ?? "TV"}`);

/** Caps a message at MAX_LINES lines: the rest become "+N lagi" with a link to the owner panel. */
export function capLines(lines: string[], max = MAX_LINES): string[] {
  if (lines.length <= max) return lines;
  const keep = lines.slice(0, max - 1);
  return [...keep, `+${lines.length - keep.length} lagi · <a href="${PANEL_URL}">Buka panel</a>`];
}

// ---------------------------------------------------------------------------- time slots

/** The run that should send the morning list / weekly digest: the digest hour in Malaysian time. */
export function inDigestHour(nowMs: number, digestHour: number): boolean {
  return myt(nowMs).hour === digestHour;
}

/** Hourly Sentry read: the first 15-minute run of each hour. */
export function isHourlyRun(nowMs: number): boolean {
  return myt(nowMs).minute < 15;
}

export const isMonday = (nowMs: number) => myt(nowMs).weekday === 1;

// ---------------------------------------------------------------------------- outages

/** Digest mode: instant alert only when this run opened outages at ≥ burstOrgs distinct masjids. */
export function isBurst(opened: OutageItem[], burstOrgs: number): boolean {
  return new Set(opened.map((o) => o.org_id)).size >= burstOrgs;
}

/** Lines for one run's outages. Only closures with reason "online" are "Pulih"; others are silent. */
export function outageMessage(scan: Pick<ScanResult, "opened" | "closed">, nowMs: number, includeClosed = true): string[] {
  const lines: string[] = [];
  if (scan.opened.length) {
    lines.push(`🔴 Masjid View · ${scan.opened.length} TV luar talian`);
    for (const o of scan.opened) lines.push(`• ${name(o.org, o.screen)} (sejak ${fmtSince(o.since, nowMs)})`);
  }
  const back = includeClosed ? scan.closed.filter((c) => c.reason === "online") : [];
  if (back.length) {
    if (lines.length) lines.push("");
    lines.push(`🟢 Pulih · ${back.length} TV`);
    for (const c of back) lines.push(`• ${name(c.org, c.screen)} · luar talian ${fmtDuration(c.minutes ?? 0)}`);
  }
  if (!lines.length) return [];
  return capLines([...lines, "", `<a href="${PANEL_URL}">Buka panel</a>`]);
}

// ---------------------------------------------------------------------------- status alerts

export interface StatusCheck {
  key: string;
  level: Level;
  label: string;
  /** Short detail for 🔴/🟠 lines. */
  detail: string;
}

/**
 * Every check ops-watch dedupes through ops_mark_alert. Tasks alert only at crit (warn maps to ok);
 * dates alert at warn (60 days) and crit (14 days). Sentry only once it is configured.
 */
export function statusChecks(r: OpsReport, nowMs: number, sentryConfigured: boolean): StatusCheck[] {
  const last = (p: StatusPart) =>
    p.ok === false ? `gagal (${fmtSince(p.updated_at, nowMs)})` : p.last_ok_at ? `terakhir berjaya ${fmtSince(p.last_ok_at, nowMs)}` : "belum pernah dilaporkan";
  const checks: StatusCheck[] = [
    { key: "backup_db", level: r.backups.db.level, label: "Sandaran pangkalan data", detail: last(r.backups.db) },
    { key: "backup_media", level: r.backups.media.level, label: "Salinan fail media", detail: last(r.backups.media) },
    { key: "snapshot", level: r.snapshot.level, label: "Snapshot penggunaan", detail: r.snapshot.at ? `terakhir ${fmtSince(r.snapshot.at, nowMs)}` : "tiada" },
    {
      key: "prayer_data",
      level: r.prayer_data.level,
      label: `Data waktu solat ${r.prayer_data.next_year}`,
      detail: r.prayer_data.value
        ? `${String(r.prayer_data.value.zones_ok ?? "?")}/${String(r.prayer_data.value.zones_total ?? "?")} zon${r.prayer_data.value.merged ? "" : ", belum digabung"}`
        : "belum dilaporkan",
    },
    {
      key: "events",
      level: r.prayer_data.events_level,
      label: "Takwim Hijrah",
      detail: r.prayer_data.events_until ? `tarikh hingga ${r.prayer_data.events_until}, tambah tahun baharu` : "tiada tarikh",
    },
  ];
  if (sentryConfigured) {
    const n = Number(r.sentry.value?.unresolved_24h ?? 0);
    checks.push({ key: "sentry", level: r.sentry.level, label: "Sentry", detail: r.sentry.value ? `${n} isu belum selesai (24 j)` : "tiada data" });
  }
  for (const t of r.tasks) {
    checks.push({ key: `task:${t.key}`, level: t.level === "crit" ? "crit" : "ok", label: `Tugasan: ${t.label_ms}`, detail: t.due_on ? `tamat ${t.due_on}` : "belum pernah dibuat" });
  }
  for (const d of r.dates) {
    checks.push({ key: `date:${d.key}`, level: d.level, label: `Tarikh: ${d.key}`, detail: `${d.date} (${d.days_left} hari lagi)` });
  }
  return checks;
}

/** One combined message for the checks whose level changed (worst first). */
export function statusMessage(changed: StatusCheck[]): string[] {
  if (!changed.length) return [];
  const order: Record<Level, number> = { crit: 0, warn: 1, ok: 2 };
  const lines = [...changed]
    .sort((a, b) => order[a.level] - order[b.level])
    .map((c) =>
      c.level === "ok"
        ? `🟢 Pulih · ${escapeHtml(c.label)}`
        : `${c.level === "crit" ? "🔴" : "🟠"} Masjid View · ${escapeHtml(c.label)} · ${escapeHtml(c.detail)}`,
    );
  return capLines([...lines, "", `<a href="${PANEL_URL}">Buka panel</a>`]);
}

// ---------------------------------------------------------------------------- morning list (digest mode)

/** Screens offline more than 2 h and masjids with every screen offline. Empty list = nothing to send. */
export function morningMessage(r: OpsReport, nowMs: number): string[] {
  const long = r.screens.offline_list.filter((s) => nowMs - Date.parse(s.since) > 2 * 3_600_000);
  const lines: string[] = [];
  if (long.length) {
    lines.push(`🔴 Masjid View · ${long.length} TV luar talian lebih 2 jam`);
    for (const s of long) lines.push(`• ${name(s.org, s.screen)} (sejak ${fmtSince(s.since, nowMs)})`);
  }
  if (r.screens.orgs_all_offline.length) {
    if (lines.length) lines.push("");
    lines.push(`🔴 Semua TV luar talian di ${r.screens.orgs_all_offline.length} masjid`);
    for (const o of r.screens.orgs_all_offline) lines.push(`• ${escapeHtml(o.org ?? "?")} (sejak ${fmtSince(o.since, nowMs)})`);
  }
  if (!lines.length) return [];
  return capLines([...lines, "", `<a href="${PANEL_URL}">Buka panel</a>`]);
}

// ---------------------------------------------------------------------------- weekly digest

export interface WeeklyData {
  backups: { db: { ok: number; fail: number }; media: { ok: number; fail: number } };
  outages: { count: number; longestMin: number; topOrgs: { org: string; count: number }[] };
  sentry: { unresolved24h: number | null; new7d: number | null };
  /** null = table not there / not configured → the line is left out. */
  tickets: number | null;
  feedback7d: number | null;
  pending: number | null;
  usage: string | null;
  dependabot: number | null;
  overdueTasks: { label: string; detail: string }[];
  dates: { key: string; date: string; daysLeft: number }[];
}

export interface WeeklyDigest {
  telegram: string[];
  subject: string;
  text: string;
  html: string;
}

const okFail = (x: { ok: number; fail: number }) => (x.ok + x.fail === 0 ? "tiada laporan" : `${x.ok} berjaya${x.fail ? `, ${x.fail} gagal` : ""}`);

export function weeklyDigest(w: WeeklyData, date: string): WeeklyDigest {
  const outages = w.outages.count
    ? `${w.outages.count} (terpanjang ${fmtDuration(w.outages.longestMin)})${w.outages.topOrgs.length ? ` · ${w.outages.topOrgs.map((o) => `${o.org} (${o.count})`).join(", ")}` : ""}`
    : "Tiada";
  const sentry =
    w.sentry.unresolved24h === null && w.sentry.new7d === null
      ? "belum disambung"
      : `${w.sentry.unresolved24h ?? "?"} belum selesai (24 j)${w.sentry.new7d !== null ? ` · ${w.sentry.new7d} baharu (7 hari)` : ""}`;
  const tasks = w.overdueTasks.length ? w.overdueTasks.map((t) => `${t.label} (${t.detail})`).join("; ") : "Tiada";
  const dates = w.dates.length ? w.dates.map((d) => `${d.key} ${d.date} (${d.daysLeft} hari)`).join("; ") : "Tiada";

  const sections: [string, string][] = [
    ["Sandaran (7 hari)", `Pangkalan data: ${okFail(w.backups.db)} · Media: ${okFail(w.backups.media)}`],
    ["Gangguan TV (7 hari)", outages],
    ["Sentry", sentry],
  ];
  if (w.tickets !== null) sections.push(["Tiket terbuka", w.tickets ? String(w.tickets) : "Tiada"]);
  if (w.feedback7d !== null) sections.push(["Maklum balas baharu (7 hari)", w.feedback7d ? String(w.feedback7d) : "Tiada"]);
  if (w.pending !== null) sections.push(["Menunggu kelulusan", w.pending ? String(w.pending) : "Tiada"]);
  if (w.usage !== null) sections.push(["Penggunaan", w.usage]);
  if (w.dependabot !== null) sections.push(["PR Dependabot terbuka", w.dependabot ? String(w.dependabot) : "Tiada"]);
  sections.push(["Tugasan tertunggak", tasks], ["Tarikh penting (60 hari)", dates]);

  const small = (n: number | null) => (n ? String(n) : "Tiada");
  const telegram = [
    `📋 <b>Ringkasan mingguan Masjid View</b> · ${date}`,
    `💾 Sandaran: DB ${okFail(w.backups.db)} · Media ${okFail(w.backups.media)}`,
    `📺 Gangguan TV: ${escapeHtml(outages)}`,
    `🐞 Sentry: ${sentry}`,
    `🗂 Kelulusan: ${small(w.pending)} · Maklum balas: ${small(w.feedback7d)}${w.tickets !== null ? ` · Tiket: ${small(w.tickets)}` : ""}${w.dependabot !== null ? ` · Dependabot: ${small(w.dependabot)}` : ""}`,
    `📈 Penggunaan: ${escapeHtml(w.usage ?? "-")} · Tugasan: ${w.overdueTasks.length || "Tiada"} · Tarikh: ${w.dates.length || "Tiada"}`,
    `<a href="${PANEL_URL}">Buka panel</a>`,
  ];

  const subject = `Masjid View: ringkasan mingguan ${date}`;
  const text = [`Ringkasan mingguan Masjid View, ${date}`, "", ...sections.map(([k, v]) => `${k}: ${v}`), "", `Panel: ${PANEL_URL}`, ""].join("\n");
  const html = `<!doctype html><html><body style="margin:0;background:#F4F7F5;font-family:Arial,Helvetica,sans-serif;color:#12261E">
<div style="max-width:560px;margin:0 auto;padding:24px 20px">
<div style="font-size:14px;font-weight:700;color:#146C4A;margin-bottom:12px">Masjid View</div>
<div style="background:#FFFFFF;border-radius:16px;padding:22px">
<h1 style="font-size:20px;margin:0 0 14px">Ringkasan mingguan · ${escapeHtml(date)}</h1>
<table style="width:100%;border-collapse:collapse;font-size:15px;line-height:1.5">${sections
    .map(([k, v]) => `<tr><td style="padding:6px 10px 6px 0;vertical-align:top;font-weight:700;white-space:nowrap">${escapeHtml(k)}</td><td style="padding:6px 0">${escapeHtml(v)}</td></tr>`)
    .join("")}</table>
<p style="margin:18px 0 4px"><a href="${PANEL_URL}" style="display:inline-block;background:#146C4A;color:#FFFFFF;text-decoration:none;font-weight:700;padding:12px 18px;border-radius:12px">Buka panel</a></p>
</div></div></body></html>`;
  return { telegram, subject, text, html };
}

// ---------------------------------------------------------------------------- support tickets (_specs/95 §6.3)

export const TICKET_CATEGORY_MS: Record<string, string> = {
  masalah_tv: "Masalah TV",
  masalah_admin: "Masalah panel admin",
  soalan: "Soalan",
  cadangan: "Cadangan",
  tukar_akaun: "Tukar akaun",
  hapus_akaun: "Padam akaun & data",
  lain: "Lain-lain",
};

export interface NewTicket {
  id: number;
  category: string;
  message: string;
  org: string | null;
}

/** "MV-000123", the same as public.ticket_ref(). */
export const ticketRef = (id: number) => `MV-${String(id).padStart(6, "0")}`;

/** "🎫 MV-000123 · Masjid A · Masalah TV · <first 80 characters>" (Telegram HTML, escaped). */
export function ticketLine(t: NewTicket): string {
  const flat = t.message.replace(/\s+/g, " ").trim();
  const chars = [...flat];
  const text = chars.length > 80 ? `${chars.slice(0, 80).join("").trimEnd()}…` : flat;
  return `🎫 ${ticketRef(t.id)} · ${escapeHtml(t.org ?? "Tiada masjid")} · ${TICKET_CATEGORY_MS[t.category] ?? escapeHtml(t.category)} · ${escapeHtml(text)}`;
}

// ---------------------------------------------------------------------------- auto-approved masjids (_specs/95 §12.3)

export interface AutoOrg {
  name: string;
  zone: string;
  /** The registrant's e-mail; only its domain is ever shown. */
  email: string | null;
}

/** "gmail.com" from "someone@gmail.com"; "?" when there is none. Never the local part. */
export function emailDomain(email: string | null): string {
  const at = (email ?? "").lastIndexOf("@");
  const d = at >= 0 ? (email ?? "").slice(at + 1).trim().toLowerCase() : "";
  return d || "?";
}

/** "🆕 Al-Hidayah · SGR01 · diluluskan automatik · @gmail.com" (Telegram HTML, escaped). */
export function autoOrgLine(o: AutoOrg): string {
  return `🆕 ${escapeHtml(o.name)} · ${escapeHtml(o.zone)} · diluluskan automatik · @${escapeHtml(emailDomain(o.email))}`;
}

// ---------------------------------------------------------------------------- new videos (_specs/98 V3)

/** The platform guard in migration 0020 (storage insert policy): no new video past this. */
export const VIDEO_PLATFORM_MAX_BYTES = 600_000_000;
/** From here the line says the video space is nearly full. */
export const VIDEO_PLATFORM_WARN_BYTES = 450_000_000;

export interface NewVideo {
  /** The masjid's short name. */
  org: string;
  bytes: number;
  durationS: number;
  /** Every video on the platform right now, this one included. */
  totalBytes: number;
}

const mb = (b: number) => `${(b / 1e6).toFixed(b >= 1e8 ? 0 : 1)} MB`;
const mmss = (s: number) => {
  const t = Math.max(0, Math.round(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`;
};

/** "🎬 Video baharu · Al-Hidayah · 12.3 MB · 0:45 · semua video 123 MB / 600 MB" (+ ⚠️ when nearly full). */
export function videoLine(v: NewVideo): string {
  const full = v.totalBytes >= VIDEO_PLATFORM_WARN_BYTES ? " ⚠️ hampir penuh (matikan Video di Kawalan atau naik taraf)" : "";
  return `🎬 Video baharu · ${escapeHtml(v.org)} · ${mb(v.bytes)} · ${mmss(v.durationS)} · semua video ${mb(v.totalBytes)} / ${mb(VIDEO_PLATFORM_MAX_BYTES)}${full}`;
}
