import { describe, expect, it } from "vitest";
import {
  autoOrgLine,
  videoLine,
  emailDomain,
  capLines,
  ticketLine,
  fmtDuration,
  fmtSince,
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
  weeklyDigest,
  type OpsReport,
  type OutageItem,
  type WeeklyData,
} from "./ops-messages";

// Wed 23 Dec 2026 10:00 MYT = 02:00 UTC
const NOW = Date.parse("2026-12-23T02:00:00Z");

const outage = (o: Partial<OutageItem>): OutageItem => ({
  outage_id: 1, screen_id: "s1", org_id: "o1", org: "Masjid A", screen: "Dewan Solat", since: "2026-12-23T01:15:00Z", ...o,
});

const part = (level: "ok" | "warn" | "crit", last: string | null = "2026-12-22T19:31:00Z") => ({ ok: true, last_ok_at: last, updated_at: last, value: {}, level });
const report = (over: Partial<OpsReport> = {}): OpsReport => ({
  today: "2026-12-23",
  settings: { telegram_chat_id: "1", alert_mode: "instant", offline_after_min: 30, digest_hour: 8, burst_orgs: 3 },
  backups: { db: part("ok"), media: part("ok") },
  prayer_data: { next_year: 2027, value: { year: 2027, zones_ok: 60, zones_total: 60, merged: true }, level: "ok", events_until: "2028-12-14", events_level: "ok" },
  sentry: { value: null, updated_at: null, level: "warn" },
  snapshot: { at: "2026-12-23T01:05:00Z", level: "ok" },
  screens: { tracked: 11, online: 6, offline_open: 0, orgs_all_offline: [], offline_list: [] },
  tasks: [{ key: "restore_drill", label_ms: "Latihan pemulihan", last_done_at: null, due_on: null, level: "warn" }],
  dates: [],
  ...over,
});

describe("time helpers (Malaysian time)", () => {
  it("myt converts to MYT wall clock", () => {
    expect(myt(NOW)).toMatchObject({ date: "2026-12-23", hour: 10, minute: 0, weekday: 3 });
    expect(myt(Date.parse("2026-12-22T16:30:00Z"))).toMatchObject({ date: "2026-12-23", hour: 0, minute: 30 });
  });
  it("slots", () => {
    expect(inDigestHour(Date.parse("2026-12-28T00:00:00Z"), 8)).toBe(true); // 08:00 MYT
    expect(inDigestHour(NOW, 8)).toBe(false);
    expect(isMonday(Date.parse("2026-12-28T00:00:00Z"))).toBe(true);
    expect(isMonday(NOW)).toBe(false);
    expect(isHourlyRun(NOW)).toBe(true);
    expect(isHourlyRun(NOW + 15 * 60_000)).toBe(false);
  });
  it("fmtSince shows the day only when it is not today", () => {
    expect(fmtSince("2026-12-23T01:15:00Z", NOW)).toBe("09:15");
    expect(fmtSince("2026-12-21T14:05:00Z", NOW)).toBe("21 Dis 22:05");
    expect(fmtSince(null, NOW)).toBe("tidak diketahui");
  });
  it("fmtDuration", () => {
    expect(fmtDuration(45)).toBe("45 min");
    expect(fmtDuration(60)).toBe("1 j");
    expect(fmtDuration(125)).toBe("2 j 5 min");
    expect(fmtDuration(1500)).toBe("1 hari 1 j");
    expect(fmtDuration(2880)).toBe("2 hari");
  });
});

describe("secrets and text", () => {
  it("sameSecret", () => {
    expect(sameSecret("abc", "abc")).toBe(true);
    expect(sameSecret("abd", "abc")).toBe(false);
    expect(sameSecret("", "")).toBe(false);
  });
  it("stripHtml turns the Telegram text into plain text", () => {
    expect(stripHtml('<b>A &amp; B</b> <a href="x">Buka</a> &lt;3')).toBe("A & B Buka <3");
  });
  it("capLines keeps 30 lines and links to the panel", () => {
    const out = capLines(Array.from({ length: 40 }, (_, i) => `l${i}`));
    expect(out).toHaveLength(30);
    expect(out[29]).toMatch(/^\+11 lagi · <a href="https:\/\/masjidview\.my\/admin\/platform\?tab=ringkasan">/);
    expect(capLines(["a", "b"])).toEqual(["a", "b"]);
  });
});

describe("outages", () => {
  it("burst rule counts distinct masjids", () => {
    const three = [outage({ org_id: "a" }), outage({ org_id: "b" }), outage({ org_id: "c" })];
    expect(isBurst(three, 3)).toBe(true);
    expect(isBurst([outage({ org_id: "a" }), outage({ org_id: "a" }), outage({ org_id: "b" })], 3)).toBe(false);
  });
  it("instant message: 🔴 opened and 🟢 back online, names escaped", () => {
    const msg = outageMessage(
      {
        opened: [outage({ org: "Masjid <A>", screen: "Dewan & Solat" })],
        closed: [outage({ org: "Surau B", screen: "TV 1", reason: "online", minutes: 75 }), outage({ reason: "revoked", minutes: 10 })],
      },
      NOW,
    ).join("\n");
    expect(msg).toContain("🔴 Masjid View · 1 TV luar talian");
    expect(msg).toContain("• Masjid &lt;A&gt; · Dewan &amp; Solat (sejak 09:15)");
    expect(msg).toContain("🟢 Pulih · 1 TV");
    expect(msg).toContain("• Surau B · TV 1 · luar talian 1 j 15 min");
    expect(msg).not.toContain("10 min");
  });
  it("digest mode leaves closures out; nothing to say → no message", () => {
    expect(outageMessage({ opened: [], closed: [outage({ reason: "online", minutes: 5 })] }, NOW, false)).toEqual([]);
    expect(outageMessage({ opened: [], closed: [] }, NOW)).toEqual([]);
  });
  it("morning list: screens offline > 2 h and masjids with every screen offline", () => {
    const r = report({
      screens: {
        tracked: 3, online: 0, offline_open: 2,
        offline_list: [
          { screen_id: "1", org_id: "a", org: "Masjid A", screen: "TV", since: "2026-12-22T20:00:00Z" },
          { screen_id: "2", org_id: "b", org: "Masjid B", screen: "TV", since: "2026-12-23T01:30:00Z" },
        ],
        orgs_all_offline: [{ org_id: "a", org: "Masjid A", since: "2026-12-22T20:00:00Z" }],
      },
    });
    const msg = morningMessage(r, NOW).join("\n");
    expect(msg).toContain("1 TV luar talian lebih 2 jam");
    expect(msg).toContain("Masjid A · TV (sejak 04:00)");
    expect(msg).not.toContain("Masjid B");
    expect(msg).toContain("Semua TV luar talian di 1 masjid");
    expect(morningMessage(report(), NOW)).toEqual([]);
  });
});

describe("status checks", () => {
  it("lists the fixed checks; tasks alert only at crit; sentry only when configured", () => {
    const c = statusChecks(report(), NOW, false);
    expect(c.map((x) => x.key)).toEqual(["backup_db", "backup_media", "snapshot", "prayer_data", "events", "task:restore_drill"]);
    expect(c.find((x) => x.key === "task:restore_drill")?.level).toBe("ok");
    expect(statusChecks(report(), NOW, true).some((x) => x.key === "sentry")).toBe(true);
  });
  it("dates alert from warn", () => {
    const c = statusChecks(report({ dates: [{ key: "domain_expiry", date: "2027-02-01", days_left: 40, level: "warn" }] }), NOW, false);
    expect(c.find((x) => x.key === "date:domain_expiry")).toMatchObject({ level: "warn", detail: "2027-02-01 (40 hari lagi)" });
  });
  it("detail texts", () => {
    const c = statusChecks(report({ backups: { db: { ...part("crit"), ok: false, updated_at: "2026-12-22T19:31:00Z" }, media: part("crit", null) } }), NOW, false);
    expect(c[0].detail).toBe("gagal (03:31)");
    expect(c[1].detail).toBe("belum pernah dilaporkan");
    expect(c[3].detail).toBe("60/60 zon");
  });
  it("message: worst first, 🟢 for recoveries", () => {
    const msg = statusMessage([
      { key: "snapshot", level: "ok", label: "Snapshot penggunaan", detail: "" },
      { key: "backup_db", level: "crit", label: "Sandaran pangkalan data", detail: "gagal (03:31)" },
      { key: "date:x", level: "warn", label: "Tarikh: x", detail: "d" },
    ]);
    expect(msg[0]).toBe("🔴 Masjid View · Sandaran pangkalan data · gagal (03:31)");
    expect(msg[1]).toMatch(/^🟠/);
    expect(msg[2]).toBe("🟢 Pulih · Snapshot penggunaan");
    expect(statusMessage([])).toEqual([]);
  });
});

describe("weekly digest", () => {
  const w: WeeklyData = {
    backups: { db: { ok: 7, fail: 0 }, media: { ok: 1, fail: 0 } },
    outages: { count: 4, longestMin: 190, topOrgs: [{ org: "Masjid A", count: 3 }, { org: "Surau <B>", count: 1 }] },
    sentry: { unresolved24h: null, new7d: null },
    tickets: null,
    feedback7d: 2,
    pending: 0,
    usage: "OK",
    dependabot: null,
    overdueTasks: [],
    dates: [],
  };
  it("email has every section; empty ones say Tiada; missing ones are left out", () => {
    const d = weeklyDigest(w, "2026-12-28");
    expect(d.subject).toBe("Masjid View: ringkasan mingguan 2026-12-28");
    expect(d.text).toContain("Sandaran (7 hari): Pangkalan data: 7 berjaya · Media: 1 berjaya");
    expect(d.text).toContain("Gangguan TV (7 hari): 4 (terpanjang 3 j 10 min) · Masjid A (3), Surau <B> (1)");
    expect(d.text).toContain("Sentry: belum disambung");
    expect(d.text).toContain("Menunggu kelulusan: Tiada");
    expect(d.text).toContain("Tugasan tertunggak: Tiada");
    expect(d.text).not.toContain("Tiket");
    expect(d.text).not.toContain("Dependabot");
    expect(d.html).toContain("Surau &lt;B&gt; (1)");
  });
  it("Telegram summary is short and escaped", () => {
    const t = weeklyDigest(w, "2026-12-28").telegram;
    expect(t.length).toBeLessThanOrEqual(7);
    expect(t.join("\n")).toContain("Surau &lt;B&gt;");
    expect(t.join("\n")).toContain("Kelulusan: Tiada · Maklum balas: 2");
  });
  it("no outages, failed backups", () => {
    const d = weeklyDigest({ ...w, backups: { db: { ok: 5, fail: 2 }, media: { ok: 0, fail: 0 } }, outages: { count: 0, longestMin: 0, topOrgs: [] } }, "2026-12-28");
    expect(d.text).toContain("Pangkalan data: 5 berjaya, 2 gagal · Media: tiada laporan");
    expect(d.text).toContain("Gangguan TV (7 hari): Tiada");
  });
});

describe("ticketLine", () => {
  it("ref, masjid, BM category and the first 80 characters, escaped", () => {
    const msg = "TV <tak> keluar  waktu\nsolat & skrin hitam sejak pagi tadi, sudah cuba tutup dan buka semula tetapi masih sama";
    const line = ticketLine({ id: 123, category: "masalah_tv", message: msg, org: "Masjid A & B" });
    expect(line.startsWith("🎫 MV-000123 · Masjid A &amp; B · Masalah TV · TV &lt;tak&gt; keluar waktu solat &amp; skrin")).toBe(true);
    expect(line.endsWith("…")).toBe(true);
    expect(stripHtml(line.split(" · ").slice(3).join(" · ")).replace("…", "").length).toBeLessThanOrEqual(80);
  });
  it("short message kept whole; no masjid; unknown category as is", () => {
    expect(ticketLine({ id: 7, category: "soalan", message: "Bagaimana tukar tema?", org: null })).toBe("🎫 MV-000007 · Tiada masjid · Soalan · Bagaimana tukar tema?");
    expect(ticketLine({ id: 8, category: "baru<x>", message: "abcdefghijk", org: "X" })).toBe("🎫 MV-000008 · X · baru&lt;x&gt; · abcdefghijk");
  });
});

describe("auto-approved masjid line (_specs/95 §12.3)", () => {
  it("name, zone and the e-mail domain only", () => {
    const line = autoOrgLine({ name: "Al-Hidayah <Taman>", zone: "SGR01", email: "ajk.hidayah@Gmail.com" });
    expect(line).toBe("🆕 Al-Hidayah &lt;Taman&gt; · SGR01 · diluluskan automatik · @gmail.com");
    expect(line).not.toContain("ajk.hidayah");
  });
  it("no e-mail → ?", () => {
    expect(emailDomain(null)).toBe("?");
    expect(emailDomain("no-at-sign")).toBe("?");
    expect(emailDomain("x@")).toBe("?");
    expect(emailDomain("a@b@masjid.my")).toBe("masjid.my");
  });
});

describe("new video line (_specs/98 V3)", () => {
  it("masjid, size, length and the platform total", () => {
    expect(videoLine({ org: "Al-Hidayah <T>", bytes: 12_340_000, durationS: 44.6, totalBytes: 123_000_000 })).toBe("🎬 Video baharu · Al-Hidayah &lt;T&gt; · 12.3 MB · 0:45 · semua video 123 MB / 600 MB");
  });
  it("warns when the video space is nearly full", () => {
    expect(videoLine({ org: "X", bytes: 20e6, durationS: 60, totalBytes: 455e6 })).toContain("⚠️ hampir penuh");
  });
});
