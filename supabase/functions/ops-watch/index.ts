// Supabase Edge Function `ops-watch` (Deno), _specs/90-PRD-maintenance.md §3, §6, §7, §13. Called every
// 15 minutes by pg_cron + pg_net (Vault 'project_url' + 'cron_secret', like usage-digest), or by hand:
//   1. ops_scan_screens → TV outage messages (instant mode: every 🔴/🟢; digest mode: only a burst of
//      ≥ burst_orgs masjids opened in this run)
//   2. hourly: Sentry unresolved count (24 h) → ops_ingest('sentry', …)
//   3. ops_report → ops_mark_alert per check → one combined message for the checks whose level changed
//   3b. new support tickets (status baru, last 24 h) → ops_mark_alert('ticket:<id>') → one 🎫 line each
//   4. in the digest hour (MYT): digest mode's morning list; Mondays the weekly digest (email + Telegram)
//   5. Healthchecks ping
// Body {"force_digest":true} sends the weekly digest now (still once per day). Auth: header
// x-cron-secret = secret CRON_SECRET. Deployed with --no-verify-jwt.
// Secrets: CRON_SECRET; TELEGRAM_BOT_TOKEN; OWNER_EMAIL, RESEND_API_KEY, NOTIFY_FROM (shared with notify);
// optional SENTRY_API_TOKEN + SENTRY_ORG + SENTRY_PROJECT (+ SENTRY_API_BASE), HC_PING_OPS_WATCH,
// GITHUB_READ_TOKEN (+ GITHUB_REPO). The Telegram chat id is in ops_settings. Never logs tokens,
// emails or chat ids.
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";
import { model } from "../_shared/usage-model.ts";
import type { UsageReport } from "../_shared/usage-types.ts";
import {
  capLines,
  inDigestHour,
  isBurst,
  isHourlyRun,
  isMonday,
  morningMessage,
  myt,
  outageMessage,
  sameSecret,
  statusChecks,
  statusMessage,
  stripHtml,
  ticketLine,
  autoOrgLine,
  videoLine,
  weeklyDigest,
  type OpsReport,
  type ScanResult,
  type NewTicket,
  type StatusCheck,
  type WeeklyData,
} from "../_shared/ops-messages.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const SUPABASE_URL = env("SUPABASE_URL");
const SERVICE_KEY = env("SUPABASE_SERVICE_ROLE_KEY");
const CRON_SECRET = env("CRON_SECRET");
const TELEGRAM_BOT_TOKEN = env("TELEGRAM_BOT_TOKEN");
const OWNER_EMAIL = env("OWNER_EMAIL");
const RESEND_API_KEY = env("RESEND_API_KEY");
const FROM = env("NOTIFY_FROM") || "Masjid View <onboarding@resend.dev>";
const SENTRY_API_TOKEN = env("SENTRY_API_TOKEN");
const SENTRY_ORG = env("SENTRY_ORG");
const SENTRY_PROJECT = env("SENTRY_PROJECT");
const SENTRY_API_BASE = (env("SENTRY_API_BASE") || "https://sentry.io").replace(/\/+$/, "");
const HC_PING = env("HC_PING_OPS_WATCH");
const GITHUB_READ_TOKEN = env("GITHUB_READ_TOKEN");
const GITHUB_REPO = env("GITHUB_REPO") || "apeqjualsayur/masjid-tv";
const SENTRY_ON = Boolean(SENTRY_API_TOKEN && SENTRY_ORG && SENTRY_PROJECT);

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// ---------------------------------------------------------------------------- sending

async function telegram(chatId: string | null, html: string): Promise<boolean> {
  if (!TELEGRAM_BOT_TOKEN || !chatId) return false;
  try {
    const res = await fetch(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text: html, parse_mode: "HTML", disable_web_page_preview: true }),
      signal: AbortSignal.timeout(10_000),
    });
    await res.body?.cancel();
    if (!res.ok) console.error("telegram send", res.status);
    return res.ok;
  } catch (e) {
    console.error("telegram send", (e as Error).name);
    return false;
  }
}

async function email(subject: string, text: string, html?: string): Promise<boolean> {
  if (!RESEND_API_KEY || !OWNER_EMAIL) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: FROM, to: [OWNER_EMAIL], subject, text, ...(html ? { html } : {}) }),
      signal: AbortSignal.timeout(10_000),
    });
    await res.body?.cancel();
    if (!res.ok) console.error("resend send", res.status);
    return res.ok;
  } catch (e) {
    console.error("resend send", (e as Error).name);
    return false;
  }
}

/** Telegram first; if it fails (or is not set up), the same text by email. */
async function notify(chatId: string | null, lines: string[], subject: string): Promise<boolean> {
  const html = lines.join("\n");
  if (await telegram(chatId, html)) return true;
  return await email(subject, stripHtml(html));
}

// ---------------------------------------------------------------------------- Sentry, GitHub

/** Unresolved issues with events in the period; total from the X-Hits header. */
async function sentryIssues(query: string, period: string, limit: number) {
  const url = `${SENTRY_API_BASE}/api/0/projects/${encodeURIComponent(SENTRY_ORG)}/${encodeURIComponent(SENTRY_PROJECT)}/issues/`
    + `?query=${encodeURIComponent(query)}&statsPeriod=${period}&sort=freq&limit=${limit}`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${SENTRY_API_TOKEN}` }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) {
    await res.body?.cancel();
    return { status: res.status, total: null, top: [] as { title: string; count: number; permalink: string }[] };
  }
  const list = (await res.json()) as { title?: string; count?: string | number; permalink?: string }[];
  const hits = Number(res.headers.get("X-Hits"));
  return {
    status: res.status,
    total: Number.isFinite(hits) && res.headers.has("X-Hits") ? hits : list.length,
    top: list.slice(0, 5).map((i) => ({ title: String(i.title ?? "").slice(0, 120), count: Number(i.count ?? 0), permalink: String(i.permalink ?? "") })),
  };
}

async function readSentry(db: SupabaseClient) {
  try {
    const r = await sentryIssues("is:unresolved", "24h", 5);
    if (r.total === null) {
      console.error("sentry api", r.status);
      await db.rpc("ops_ingest", { p_kind: "sentry", p_ok: false, p_detail: { status: r.status } });
    } else {
      await db.rpc("ops_ingest", { p_kind: "sentry", p_ok: true, p_detail: { unresolved_24h: r.total, top: r.top } });
    }
  } catch (e) {
    console.error("sentry api", (e as Error).name);
    await db.rpc("ops_ingest", { p_kind: "sentry", p_ok: false, p_detail: { status: 0 } });
  }
}

async function dependabotPrs(): Promise<number | null> {
  if (!GITHUB_READ_TOKEN) return null;
  try {
    const res = await fetch(`https://api.github.com/repos/${GITHUB_REPO}/pulls?state=open&per_page=100`, {
      headers: { Authorization: `Bearer ${GITHUB_READ_TOKEN}`, Accept: "application/vnd.github+json", "User-Agent": "masjidview-ops-watch" },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      console.error("github pulls", res.status);
      return null;
    }
    const prs = (await res.json()) as { user?: { login?: string } }[];
    return prs.filter((p) => p.user?.login === "dependabot[bot]").length;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------- weekly data

async function count(db: SupabaseClient, table: string, filter: (q: any) => any): Promise<number | null> {
  const { count: n, error } = await filter(db.from(table).select("*", { count: "exact", head: true }));
  return error ? null : (n ?? 0);
}

async function weeklyData(db: SupabaseClient, r: OpsReport, nowMs: number): Promise<WeeklyData> {
  const since = new Date(nowMs - 7 * 86_400_000).toISOString();

  const { data: events } = await db.from("ops_events").select("kind, ok").in("kind", ["backup_db", "backup_media"]).gte("at", since);
  const tally = (kind: string) => ({
    ok: (events ?? []).filter((e) => e.kind === kind && e.ok).length,
    fail: (events ?? []).filter((e) => e.kind === kind && !e.ok).length,
  });

  const { data: outs } = await db.from("ops_screen_outages").select("org_id, opened_at, closed_at").gte("opened_at", since);
  const rows = (outs ?? []) as { org_id: string; opened_at: string; closed_at: string | null }[];
  const perOrg = new Map<string, number>();
  let longest = 0;
  for (const o of rows) {
    perOrg.set(o.org_id, (perOrg.get(o.org_id) ?? 0) + 1);
    longest = Math.max(longest, ((o.closed_at ? Date.parse(o.closed_at) : nowMs) - Date.parse(o.opened_at)) / 60_000);
  }
  const top = [...perOrg.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
  const names = new Map<string, string>();
  if (top.length) {
    const { data: orgs } = await db.from("organisations").select("id, short_name").in("id", top.map(([id]) => id));
    for (const o of orgs ?? []) names.set(o.id as string, (o.short_name as string) ?? "?");
  }

  let new7d: number | null = null;
  if (SENTRY_ON) {
    try {
      new7d = (await sentryIssues("is:unresolved firstSeen:-7d", "14d", 1)).total;
    } catch {
      new7d = null;
    }
  }

  let usage: string | null = null;
  const { data: ur, error: urErr } = await db.rpc("usage_report");
  if (!urErr && ur) {
    try {
      const m = model(ur as UsageReport);
      usage = m.worst.level === "ok" ? "OK" : `${m.worst.key} ${Math.round(m.worst.projPct)}% (${m.worst.level === "crit" ? "kritikal" : "perhatian"})`;
    } catch {
      usage = null;
    }
  }

  return {
    backups: { db: tally("backup_db"), media: tally("backup_media") },
    outages: { count: rows.length, longestMin: longest, topOrgs: top.map(([id, n]) => ({ org: names.get(id) ?? "?", count: n })) },
    sentry: { unresolved24h: r.sentry.value ? Number(r.sentry.value.unresolved_24h ?? 0) : null, new7d },
    tickets: await count(db, "support_tickets", (q) => q.in("status", ["baru", "dalam_tindakan"])),
    feedback7d: await count(db, "feedback", (q) => q.gte("created_at", since)),
    pending: await count(db, "organisations", (q) => q.eq("status", "pending")),
    usage,
    dependabot: await dependabotPrs(),
    overdueTasks: r.tasks.filter((t) => t.level !== "ok").map((t) => ({ label: t.label_ms, detail: t.due_on ? `tamat ${t.due_on}` : "belum pernah dibuat" })),
    dates: r.dates.filter((d) => d.days_left < 60).map((d) => ({ key: d.key, date: d.date, daysLeft: d.days_left })),
  };
}

/** Marks a once-per-day key; true only the first time. */
async function firstToday(db: SupabaseClient, key: string): Promise<boolean> {
  const { data, error } = await db.rpc("ops_mark_alert", { p_key: key, p_level: "warn" });
  if (error) console.error("ops_mark_alert", key.split(":")[0], error.code);
  return !error && data === true;
}
const forget = (db: SupabaseClient, keys: string[]) => (keys.length ? db.from("ops_alerts").delete().in("key", keys) : Promise.resolve());

/** New tickets (status baru, last 24 h) not announced yet: ops_mark_alert('ticket:<id>', 'warn') is true once. */
async function newTickets(db: SupabaseClient, nowMs: number): Promise<{ lines: string[]; keys: string[] }> {
  const since = new Date(nowMs - 24 * 3_600_000).toISOString();
  const { data, error } = await db
    .from("support_tickets")
    .select("id, category, message, org_id")
    .eq("status", "baru")
    .gte("created_at", since)
    .order("id")
    .limit(50);
  if (error) {
    console.error("support_tickets", error.code);
    return { lines: [], keys: [] };
  }
  const rows = (data ?? []) as { id: number; category: string; message: string; org_id: string | null }[];
  const fresh: typeof rows = [];
  for (const t of rows) {
    const { data: first, error: e } = await db.rpc("ops_mark_alert", { p_key: `ticket:${t.id}`, p_level: "warn" });
    if (e) console.error("ops_mark_alert", "ticket", e.code);
    else if (first === true) fresh.push(t);
  }
  if (!fresh.length) return { lines: [], keys: [] };
  const orgIds = [...new Set(fresh.map((t) => t.org_id).filter((x): x is string => Boolean(x)))];
  const names = new Map<string, string>();
  if (orgIds.length) {
    const { data: orgs } = await db.from("organisations").select("id, short_name").in("id", orgIds);
    for (const o of orgs ?? []) names.set(o.id as string, (o.short_name as string) ?? "?");
  }
  const list: NewTicket[] = fresh.map((t) => ({ id: t.id, category: t.category, message: t.message, org: t.org_id ? (names.get(t.org_id) ?? "?") : null }));
  return { lines: list.map(ticketLine), keys: fresh.map((t) => `ticket:${t.id}`) };
}

/** Masjids approved automatically in the last 15 min, not announced yet (key org:<id>, once). E-mail domain only. */
async function newAutoOrgs(db: SupabaseClient, nowMs: number): Promise<{ lines: string[]; keys: string[] }> {
  const since = new Date(nowMs - 15 * 60_000).toISOString();
  const { data, error } = await db
    .from("organisations")
    .select("id, short_name, zone, created_by")
    .eq("status", "active")
    .is("reviewed_by", null)
    .not("reviewed_at", "is", null)
    .gte("created_at", since)
    .order("created_at")
    .limit(30);
  if (error) {
    console.error("organisations", error.code);
    return { lines: [], keys: [] };
  }
  const lines: string[] = [];
  const keys: string[] = [];
  for (const o of (data ?? []) as { id: string; short_name: string; zone: string; created_by: string | null }[]) {
    const { data: first, error: e } = await db.rpc("ops_mark_alert", { p_key: `org:${o.id}`, p_level: "warn" });
    if (e) {
      console.error("ops_mark_alert", "org", e.code);
      continue;
    }
    if (first !== true) continue;
    const email = o.created_by ? ((await db.auth.admin.getUserById(o.created_by)).data.user?.email ?? null) : null;
    lines.push(autoOrgLine({ name: o.short_name, zone: o.zone, email }));
    keys.push(`org:${o.id}`);
  }
  return { lines, keys };
}

/** Videos uploaded in the last 15 min, not announced yet (key video:<id>, once), with the platform total. */
async function newVideos(db: SupabaseClient, nowMs: number): Promise<{ lines: string[]; keys: string[] }> {
  const since = new Date(nowMs - 15 * 60_000).toISOString();
  const { data, error } = await db
    .from("media")
    .select("id, bytes, duration_s, org:organisations(short_name)")
    .eq("kind", "video")
    .gte("created_at", since)
    .order("created_at")
    .limit(30);
  if (error) {
    // Before migration 0020 there is no kind 'video': nothing to announce.
    console.error("media", error.code);
    return { lines: [], keys: [] };
  }
  const rows = (data ?? []) as unknown as { id: string; bytes: number; duration_s: number | string; org: { short_name: string } | null }[];
  if (!rows.length) return { lines: [], keys: [] };
  const { data: all } = await db.from("media").select("bytes").eq("kind", "video");
  const totalBytes = ((all ?? []) as { bytes: number }[]).reduce((n, x) => n + Number(x.bytes || 0), 0);
  const lines: string[] = [];
  const keys: string[] = [];
  for (const v of rows) {
    const { data: first, error: e } = await db.rpc("ops_mark_alert", { p_key: `video:${v.id}`, p_level: "warn" });
    if (e) {
      console.error("ops_mark_alert", "video", e.code);
      continue;
    }
    if (first !== true) continue;
    lines.push(videoLine({ org: v.org?.short_name ?? "?", bytes: Number(v.bytes), durationS: Number(v.duration_s), totalBytes }));
    keys.push(`video:${v.id}`);
  }
  return { lines, keys };
}

// ---------------------------------------------------------------------------- main

Deno.serve(async (req) => {
  if (!sameSecret(req.headers.get("x-cron-secret"), CRON_SECRET)) return new Response(null, { status: 401 });
  let body: { force_digest?: unknown } = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    body = {};
  }

  const db = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  const nowMs = Date.now();
  const today = myt(nowMs).date;
  let alertsSent = 0;
  let failed = false;

  // 1. TV outages
  const { data: scanData, error: scanErr } = await db.rpc("ops_scan_screens");
  const scan = (scanData ?? { opened: [], closed: [], quiet: false, offline_now: 0 }) as ScanResult;
  if (scanErr) {
    console.error("ops_scan_screens", scanErr.code);
    failed = true;
  }

  // 2. Sentry (hourly), before the report so its level is current
  if (SENTRY_ON && isHourlyRun(nowMs)) await readSentry(db);

  const { data: repData, error: repErr } = await db.rpc("ops_report");
  if (repErr || !repData) {
    console.error("ops_report", repErr?.code);
    if (HC_PING) await fetch(`${HC_PING}/fail`).then((r) => r.body?.cancel()).catch(() => {});
    return json(500, { opened: scan.opened.length, closed: scan.closed.length, alerts_sent: 0, error: "report_failed" });
  }
  const r = repData as OpsReport;
  const chat = r.settings.telegram_chat_id;

  const instant = r.settings.alert_mode === "instant";
  if (instant || isBurst(scan.opened, r.settings.burst_orgs)) {
    const lines = outageMessage(scan, nowMs, instant);
    if (lines.length) {
      if (await notify(chat, lines, `Masjid View: ${scan.opened.length} TV luar talian`)) alertsSent++;
      else failed = true;
    }
  }

  // 3. Status checks, one message for the changes
  const changed: StatusCheck[] = [];
  for (const c of statusChecks(r, nowMs, SENTRY_ON)) {
    const { data, error } = await db.rpc("ops_mark_alert", { p_key: c.key, p_level: c.level });
    if (error) console.error("ops_mark_alert", c.key, error.code);
    else if (data === true) changed.push(c);
  }
  if (changed.length) {
    const worst = changed.find((c) => c.level === "crit") ?? changed.find((c) => c.level === "warn") ?? changed[0];
    if (await notify(chat, statusMessage(changed), `Masjid View: ${worst.label}`)) alertsSent++;
    else {
      failed = true;
      // Forget the unsent 🔴/🟠 so the next run tries again (a lost 🟢 does not matter).
      await forget(db, changed.filter((c) => c.level !== "ok").map((c) => c.key));
    }
  }

  // 3b. New support tickets
  const tickets = await newTickets(db, nowMs);
  if (tickets.lines.length) {
    if (await notify(chat, capLines(tickets.lines, 20), `Masjid View: ${tickets.lines.length} tiket baharu`)) alertsSent++;
    else {
      failed = true;
      await forget(db, tickets.keys); // try again next run
    }
  }

  // 3c. Masjids approved automatically (_specs/95 §12.3)
  const autoOrgs = await newAutoOrgs(db, nowMs);
  if (autoOrgs.lines.length) {
    if (await notify(chat, capLines(autoOrgs.lines, 20), `Masjid View: ${autoOrgs.lines.length} masjid baharu (automatik)`)) alertsSent++;
    else {
      failed = true;
      await forget(db, autoOrgs.keys); // try again next run
    }
  }

  // 3d. New videos (_specs/98 V3): size, length and how full the platform's video space is
  const videos = await newVideos(db, nowMs);
  if (videos.lines.length) {
    if (await notify(chat, capLines(videos.lines, 20), `Masjid View: ${videos.lines.length} video baharu`)) alertsSent++;
    else {
      failed = true;
      await forget(db, videos.keys); // try again next run
    }
  }

  // 4. Morning list (digest mode) and weekly digest, in the digest hour
  const digestHour = inDigestHour(nowMs, r.settings.digest_hour);
  if (!instant && digestHour) {
    const lines = morningMessage(r, nowMs);
    if (lines.length && (await firstToday(db, `morning:${today}`))) {
      if (await notify(chat, lines, "Masjid View: TV luar talian pagi ini")) alertsSent++;
      else await forget(db, [`morning:${today}`]);
    }
  }
  if ((body.force_digest === true || (digestHour && isMonday(nowMs))) && (await firstToday(db, `digest:${today}`))) {
    const d = weeklyDigest(await weeklyData(db, r, nowMs), today);
    const mailed = await email(d.subject, d.text, d.html);
    const sent = await telegram(chat, d.telegram.join("\n"));
    if (mailed || sent) alertsSent++;
    else await forget(db, [`digest:${today}`]);
  }

  // 5. Dead-man ping, last
  if (HC_PING) await fetch(failed ? `${HC_PING}/fail` : HC_PING, { signal: AbortSignal.timeout(10_000) }).then((x) => x.body?.cancel()).catch(() => {});
  return json(200, { opened: scan.opened.length, closed: scan.closed.length, alerts_sent: alertsSent });
});
