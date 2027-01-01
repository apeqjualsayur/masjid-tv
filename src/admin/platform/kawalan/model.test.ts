import { describe, expect, it } from "vitest";
import {
  STATES, changedSettings, confirmed, draftErrors, draftFromRow, draftPayload, flagErrors, isoToMyt, mytInput, mytToIso, newDraft, settingsErrors, sortBroadcasts, toForm,
  hasAutoApprove, hasVideo, type BroadcastDraft, type BroadcastRow, type OpsSettings,
} from "./model";

const NOW = Date.parse("2027-01-01T04:00:00Z"); // 12:00 in Malaysia

describe("Malaysian time", () => {
  it("datetime-local ↔ ISO with +08:00; invalid dates rejected", () => {
    expect(mytToIso("2027-01-05T20:30")).toBe("2027-01-05T20:30:00+08:00");
    expect(isoToMyt("2027-01-05T12:30:00Z")).toBe("2027-01-05T20:30");
    expect(mytToIso("2027-02-30T10:00")).toBeNull();
    expect(mytToIso("")).toBeNull();
    expect(mytInput(Date.parse("2027-01-01T04:02:10Z"))).toBe("2027-01-01T12:05");
  });
});

describe("broadcast form", () => {
  const ok = (over: Partial<BroadcastDraft> = {}): BroadcastDraft => ({ ...newDraft(NOW), title: "Ujian", body: "Mesej", ...over });
  it("a new draft starts now and ends a day later, for everyone", () => {
    expect(newDraft(NOW)).toMatchObject({ audience: "both", level: "info", starts: "2027-01-01T12:00", ends: "2027-01-02T12:00", target: "all" });
    expect(draftErrors(ok(), NOW)).toEqual({});
  });
  it("same limits as the database: lengths, order, 14 days, not ended", () => {
    expect(draftErrors(ok({ title: "  " }), NOW).title).toBe("required");
    expect(draftErrors(ok({ title: "x".repeat(61) }), NOW).title).toBe("titleLong");
    expect(draftErrors(ok({ body: "x".repeat(281) }), NOW).body).toBe("bodyLong");
    expect(draftErrors(ok({ ends: "2027-01-01T11:00" }), NOW).ends).toBe("endBeforeStart");
    expect(draftErrors(ok({ ends: "2027-01-15T12:01" }), NOW).ends).toBe("tooLong");
    expect(draftErrors(ok({ ends: "2027-01-15T12:00" }), NOW).ends).toBeUndefined();
    expect(draftErrors(ok({ starts: "2026-12-31T08:00", ends: "2027-01-01T11:59" }), NOW).ends).toBe("endPast");
    expect(draftErrors(ok({ target: "states" }), NOW).target).toBe("pickState");
    expect(draftErrors(ok({ target: "orgs" }), NOW).target).toBe("pickOrg");
  });
  it("payload: trimmed, ISO times, only the chosen target list", () => {
    expect(draftPayload(ok({ title: " Ujian ", target: "states", states: ["Johor"], orgIds: ["x"] }))).toEqual({
      audience: "both", level: "info", title: "Ujian", body: "Mesej", starts_at: "2027-01-01T12:00:00+08:00", ends_at: "2027-01-02T12:00:00+08:00", org_ids: null, states: ["Johor"],
    });
    expect(draftPayload(ok({ id: "b1" }))).toMatchObject({ id: "b1", org_ids: null, states: null });
  });
  it("editing a row restores its target", () => {
    const row: BroadcastRow = {
      id: "b1", audience: "tv", level: "penting", title: "T", body: "B", starts_at: "2027-01-01T04:00:00+00:00", ends_at: "2027-01-01T05:00:00+00:00",
      org_ids: ["o1"], states: null, cancelled_at: null, created_at: "", state: "active",
    };
    expect(draftFromRow(row)).toMatchObject({ id: "b1", starts: "2027-01-01T12:00", ends: "2027-01-01T13:00", target: "orgs", orgIds: ["o1"] });
  });
  it("list order: active, scheduled, then the rest; newest first", () => {
    const r = (id: string, state: BroadcastRow["state"], starts: string) => ({ id, state, starts_at: starts }) as BroadcastRow;
    expect(sortBroadcasts([r("e", "ended", "2027-01-03"), r("s", "scheduled", "2027-01-05"), r("a1", "active", "2027-01-01"), r("a2", "active", "2027-01-02")]).map((x) => x.id)).toEqual(["a2", "a1", "s", "e"]);
  });
  it("states come from the zone list", () => {
    expect(STATES).toContain("Sarawak");
    expect(STATES).toContain("Wilayah Persekutuan");
    expect(new Set(STATES).size).toBe(STATES.length);
  });
});

describe("flags and refresh", () => {
  it("flag key rules", () => {
    expect(flagErrors("uji", "")).toEqual({});
    expect(flagErrors("Uji", "").key).toBe("flagKey");
    expect(flagErrors("u", "").key).toBe("flagKey");
    expect(flagErrors("1uji", "").key).toBe("flagKey");
    expect(flagErrors("uji", "x".repeat(201)).description).toBe("descLong");
  });
  it("typed confirmation", () => {
    expect(confirmed("SEMUA")).toBe(true);
    expect(confirmed(" SEMUA ")).toBe(true);
    expect(confirmed("semua")).toBe(false);
  });
});

describe("ops settings", () => {
  const orig: OpsSettings = {
    telegram_chat_id: "-1001", alert_mode: "instant", offline_after_min: 30, quiet_from: "23:30:00", quiet_to: "05:00:00",
    digest_hour: 8, burst_orgs: 3, dates: { domain_expiry: "2027-10-19" }, notes: null,
  };
  it("no change → nothing sent", () => {
    expect(changedSettings(orig, toForm(orig))).toEqual({});
  });
  it("only changed keys are sent; dates as an object", () => {
    const f = toForm(orig);
    f.offline_after_min = "45";
    f.dates = [...f.dates, { key: "resend_domain", date: "2027-06-01" }, { key: "", date: "" }];
    expect(changedSettings(orig, f)).toEqual({ offline_after_min: 45, dates: { domain_expiry: "2027-10-19", resend_domain: "2027-06-01" } });
  });
  it("reordering date rows is not a change", () => {
    const f = toForm({ ...orig, dates: { a_key: "2027-01-01", b_key: "2027-02-01" } });
    f.dates.reverse();
    expect(changedSettings({ ...orig, dates: { a_key: "2027-01-01", b_key: "2027-02-01" } }, f)).toEqual({});
  });
  it("validation", () => {
    const f = toForm(orig);
    expect(settingsErrors(f)).toEqual({});
    expect(settingsErrors({ ...f, offline_after_min: "4" }).offline_after_min).toBe("offlineMin");
    expect(settingsErrors({ ...f, digest_hour: "24" }).digest_hour).toBe("hour");
    expect(settingsErrors({ ...f, burst_orgs: "1" }).burst_orgs).toBe("burst");
    expect(settingsErrors({ ...f, telegram_chat_id: "abc" }).telegram_chat_id).toBe("chatId");
    expect(settingsErrors({ ...f, telegram_chat_id: "@masjidview_ops" }).telegram_chat_id).toBeUndefined();
    expect(settingsErrors({ ...f, quiet_from: "25:00" }).quiet_from).toBe("time");
    expect(settingsErrors({ ...f, dates: [{ key: "Bad Key", date: "2027-01-01" }] }).dates).toBe("dateKey");
    expect(settingsErrors({ ...f, dates: [{ key: "x_key", date: "" }] }).dates).toBe("date");
    expect(settingsErrors({ ...f, dates: [{ key: "x_key", date: "2027-01-01" }, { key: "x_key", date: "2027-01-02" }] }).dates).toBe("dateDup");
  });
  it("video switch (_specs/98): hidden and never sent before 0020; sent when changed", () => {
    expect(hasVideo(orig)).toBe(false);
    expect(changedSettings(orig, toForm(orig))).toEqual({});
    const with0020: OpsSettings = { ...orig, video_enabled: false };
    expect(hasVideo(with0020)).toBe(true);
    const f = toForm(with0020);
    f.video_enabled = true;
    expect(changedSettings(with0020, f)).toEqual({ video_enabled: true });
  });
  it("auto-approval (_specs/95 §12): hidden and never sent before 0019; sent only when changed after", () => {
    expect(hasAutoApprove(orig)).toBe(false);
    expect(changedSettings(orig, toForm(orig))).toEqual({});
    const with0019: OpsSettings = { ...orig, auto_approve: true, auto_approve_daily_max: 10 };
    expect(hasAutoApprove(with0019)).toBe(true);
    const f = toForm(with0019);
    expect(changedSettings(with0019, f)).toEqual({});
    f.auto_approve = false;
    f.auto_approve_daily_max = "5";
    expect(changedSettings(with0019, f)).toEqual({ auto_approve: false, auto_approve_daily_max: 5 });
    expect(settingsErrors({ ...f, auto_approve_daily_max: "0" }).auto_approve_daily_max).toBe("dailyMax");
    expect(settingsErrors({ ...f, auto_approve_daily_max: "101" }).auto_approve_daily_max).toBe("dailyMax");
    expect(settingsErrors({ ...f, auto_approve_daily_max: "100" }).auto_approve_daily_max).toBeUndefined();
  });
});
