import { describe, expect, it } from "vitest";
import type { UsageModel } from "../usage/model";
import { ACTIONS_MAX, actionItems, age, costSummary, funnelSteps, healthCards, taskPill, uncheckedNotes, worst, type OpsReport, type UncheckedOrg, type OpsTask, type Overview } from "./model";

const NOW = Date.parse("2027-01-01T04:00:00Z"); // 12:00 MYT
const ago = (h: number) => new Date(NOW - h * 3_600_000).toISOString();

function ops(p: Partial<OpsReport> = {}): OpsReport {
  return {
    generated_at: new Date(NOW).toISOString(),
    today: "2027-01-01",
    backups: { db: { last_ok_at: ago(5), level: "ok" }, media: { last_ok_at: ago(72), level: "ok" } },
    prayer_data: { next_year: 2028, level: "ok", events_until: "2027-12-20", events_level: "ok" },
    sentry: { value: { unresolved_24h: 0, top: [] }, updated_at: ago(1), level: "ok" },
    screens: { tracked: 30, online: 28, offline_open: 0, orgs_all_offline: [], offline_list: [] },
    tasks: [],
    dates: [{ key: "domain_expiry", date: "2027-10-19", days_left: 291, level: "ok" }],
    ...p,
  };
}
function overview(p: Partial<Overview> = {}): Overview {
  return {
    generated_at: new Date(NOW).toISOString(),
    orgs: { active: 50 },
    screens: { total: 33, online: 28 },
    funnel: { days: 90, registered: 20, approved: 18, first_tv: 9, active: 0, median_days_to_approve: 0.5, median_days_to_first_tv: 3 },
    pending: [],
    tickets: { new: 0, open: 0, accounts: 0 },
    stale: 0,
    broadcasts_active: 0,
    ...p,
  };
}
const task = (p: Partial<OpsTask>): OpsTask => ({ key: "restore_drill", label_ms: "L", label_en: "L", interval_days: 90, last_done_at: null, due_on: null, level: "warn", ...p });

describe("worst", () => {
  it("picks the most serious level", () => {
    expect(worst()).toBe("ok");
    expect(worst("ok", "warn")).toBe("warn");
    expect(worst("warn", "crit", "ok")).toBe("crit");
    expect(worst(null, undefined, "warn")).toBe("warn");
  });
});

describe("age", () => {
  it("minutes, hours up to 2 days, then days; never when missing", () => {
    expect(age(null, NOW)).toEqual({ unit: "never", n: 0 });
    expect(age(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toEqual({ unit: "min", n: 5 });
    expect(age(ago(5), NOW)).toEqual({ unit: "hour", n: 5 });
    expect(age(ago(47), NOW)).toEqual({ unit: "hour", n: 47 });
    expect(age(ago(72), NOW)).toEqual({ unit: "day", n: 3 });
  });
});

describe("healthCards", () => {
  it("six cards in PRD order, all healthy on a normal day", () => {
    const c = healthCards(ops(), null, NOW);
    expect(c.map((x) => x.key)).toEqual(["backup", "tv", "errors", "prayer", "usage", "dates"]);
    expect(c.every((x) => x.level === "ok")).toBe(true);
    expect(c[0].line).toEqual({ key: "platform.ring.health.dbAge.hour", vars: { n: 5 } });
  });

  it("backup takes the worse of database and media", () => {
    const c = healthCards(ops({ backups: { db: { last_ok_at: ago(5), level: "ok" }, media: { last_ok_at: null, level: "crit" } } }), null, NOW);
    expect(c[0].level).toBe("crit");
    expect(c[0].sub?.key).toBe("platform.ring.health.mediaAge.never");
  });

  it("TV: warn when a TV is offline, crit when a masjid has every TV offline", () => {
    const one = healthCards(ops({ screens: { tracked: 30, online: 27, offline_open: 1, orgs_all_offline: [], offline_list: [] } }), null, NOW);
    expect(one[1].level).toBe("warn");
    const all = healthCards(ops({ screens: { tracked: 30, online: 27, offline_open: 2, orgs_all_offline: [{ org_id: "o", org: "Masjid A", since: ago(3) }], offline_list: [] } }), null, NOW);
    expect(all[1].level).toBe("crit");
    expect(all[1].sub).toEqual({ key: "platform.ring.health.tvAllOff", vars: { n: 1 } });
  });

  it("errors show the top Sentry issue; unknown when Sentry has not reported", () => {
    const c = healthCards(ops({ sentry: { value: { unresolved_24h: 3, top: [{ title: "TypeError x", count: 3, permalink: "https://sentry.io/x" }] }, updated_at: ago(1), level: "warn" } }), null, NOW);
    expect(c[2].line.vars).toEqual({ n: 3 });
    expect(c[2].sub?.vars.title).toBe("TypeError x");
    expect(healthCards(ops({ sentry: { value: null, updated_at: null, level: "warn" } }), null, NOW)[2].line.key).toBe("platform.ring.health.errorsUnknown");
  });

  it("usage follows the usage model's worst metric", () => {
    const u = { worst: { level: "warn", key: "egress" } } as unknown as UsageModel;
    const c = healthCards(ops(), u, NOW);
    expect(c[4]).toMatchObject({ level: "warn", line: { key: "platform.ring.health.usage.warn" }, sub: { key: "usage.metric.egress" } });
  });

  it("key dates: the nearest one with days left; a known key gets its own label", () => {
    const c = healthCards(ops({ dates: [{ key: "domain_expiry", date: "2027-01-20", days_left: 19, level: "warn" }] }), null, NOW);
    expect(c[5]).toMatchObject({ level: "warn", line: { vars: { days: 19 } }, sub: { key: "platform.ring.dateKey.domain_expiry" } });
    expect(healthCards(ops({ dates: [{ key: "vps", date: "2027-05-01", days_left: 120, level: "ok" }] }), null, NOW)[5].sub?.key).toBe("platform.ring.dateKey.other");
    expect(healthCards(ops({ dates: [] }), null, NOW)[5].line.key).toBe("platform.ring.health.dateNone");
  });
});

describe("actionItems (PRD §3.2 order)", () => {
  it("approvals first (longest wait first), then tickets, accounts, all-offline > 2 h, tasks, critical health", () => {
    const o = ops({
      screens: { tracked: 30, online: 26, offline_open: 3, orgs_all_offline: [{ org_id: "b", org: "B", since: ago(3) }, { org_id: "c", org: "C", since: ago(1) }], offline_list: [] },
      tasks: [task({ key: "restore_drill" }), task({ key: "sentry_review", level: "ok", last_done_at: ago(24), due_on: "2027-01-30" })],
      backups: { db: { last_ok_at: null, level: "crit" }, media: { last_ok_at: ago(5), level: "ok" } },
    });
    const ov = overview({
      pending: [{ org_id: "p1", name: "Baru", zone: "SGR01", waiting_days: 0 }, { org_id: "p2", name: "Lama", zone: "JHR02", waiting_days: 4 }],
      tickets: { new: 2, open: 3, accounts: 1 },
    });
    const items = actionItems(o, ov, healthCards(o, null, NOW), NOW);
    expect(items.map((i) => i.id)).toEqual(["pending:p2", "pending:p1", "tickets", "accounts", "off:b", "tasks", "health:backup"]);
    expect(items[0]).toMatchObject({ level: "warn", vars: { days: 4 } });
    expect(items[1].level).toBe("ok");
    expect(items.find((i) => i.kind === "tasks")?.vars.n).toBe(1);
  });

  it("nothing to do → empty list; the view shows at most 8", () => {
    expect(actionItems(ops(), overview(), healthCards(ops(), null, NOW), NOW)).toEqual([]);
    expect(ACTIONS_MAX).toBe(8);
  });
});

describe("funnelSteps", () => {
  it("conversion is relative to the previous step", () => {
    expect(funnelSteps(overview().funnel)).toEqual([
      { key: "registered", n: 20, pct: null },
      { key: "approved", n: 18, pct: 90 },
      { key: "first_tv", n: 9, pct: 50 },
      { key: "active", n: 0, pct: 0 },
    ]);
  });
  it("no percentage after an empty step", () => {
    const f = funnelSteps({ ...overview().funnel, registered: 0, approved: 0, first_tv: 0, active: 0 });
    expect(f.map((s) => s.pct)).toEqual([null, null, null, null]);
  });
});

describe("costSummary", () => {
  it("per masjid and per TV, and the first limit", () => {
    const u = { nowRm: 40, activeNow: 20, first: { runsOutAt: 180, key: "egress" } } as unknown as UsageModel;
    expect(costSummary(u, 25)).toEqual({ rmMonth: 40, perMasjid: 2, perTv: 1.6, firstAt: 180, firstKey: "egress" });
    expect(costSummary({ ...u, first: null } as UsageModel, 0)).toMatchObject({ perTv: null, firstAt: null, firstKey: null });
  });
});

describe("taskPill", () => {
  it("never done, overdue, due within 7 days, fine", () => {
    expect(taskPill(task({}), "2027-01-01")).toEqual({ tone: "warn", key: "never" });
    expect(taskPill(task({ last_done_at: ago(2400), due_on: "2026-12-20", level: "crit" }), "2027-01-01")).toEqual({ tone: "crit", key: "overdue" });
    expect(taskPill(task({ last_done_at: ago(2000), due_on: "2026-12-31", level: "warn" }), "2027-01-01")).toEqual({ tone: "warn", key: "overdue" });
    expect(taskPill(task({ last_done_at: ago(24), due_on: "2027-01-06", level: "ok" }), "2027-01-01")).toEqual({ tone: "warn", key: "soon" });
    expect(taskPill(task({ last_done_at: ago(24), due_on: "2027-03-31", level: "ok" }), "2027-01-01")).toEqual({ tone: "ok", key: "ok" });
  });
});

describe("uncheckedNotes (_specs/95 §12.4)", () => {
  const base: UncheckedOrg = { org_id: "o", name: "Hidayah", full_name: "Masjid Hidayah", zone: "SGR01", state: "Selangor", created_at: "2027-01-01T00:00:00Z", zone_state_ok: true, duplicates: [], screens: 0 };
  it("nothing to note", () => {
    expect(uncheckedNotes(base)).toEqual([]);
  });
  it("duplicates by name and phone, and a zone/state mismatch", () => {
    const notes = uncheckedNotes({
      ...base,
      zone_state_ok: false,
      duplicates: [
        { org_id: "a", name: "Al-Hidayah", status: "active", why: "name" },
        { org_id: "b", name: "Nur", status: "pending", why: "phone" },
        { org_id: "c", name: "Hidayah 2", status: "active", why: "name" },
      ],
    });
    expect(notes).toEqual([
      { key: "platform.ring.new.note.name", vars: { names: "Al-Hidayah, Hidayah 2" } },
      { key: "platform.ring.new.note.phone", vars: { names: "Nur" } },
      { key: "platform.ring.new.note.zone", vars: { zone: "SGR01", state: "Selangor" } },
    ]);
  });
});
