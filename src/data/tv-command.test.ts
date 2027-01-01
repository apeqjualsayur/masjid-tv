import { describe, expect, it } from "vitest";
import { parseBundleAnswer, startBundleSync, type BundleStore, type StoredBundle } from "./bundle";
import { CMD_DONE_KEY, CMD_DONE_MAX, createCommandGate, parseTvCommand, type TvCommand } from "./tv-command";

function memStorage(initial: Record<string, string> = {}) {
  const m = new Map(Object.entries(initial));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), map: m };
}
const reload = (id: string | number): TvCommand => ({ id: String(id), kind: "reload" });

describe("parseTvCommand", () => {
  it("reads {id, kind}; unknown kinds and missing ids are ignored", () => {
    expect(parseTvCommand({ id: 12, kind: "reload" })).toEqual({ id: "12", kind: "reload" });
    expect(parseTvCommand({ id: "a1", kind: "resync" })).toEqual({ id: "a1", kind: "resync" });
    expect(parseTvCommand({ id: 12, kind: "format_disk" })).toBeNull();
    expect(parseTvCommand({ kind: "reload" })).toBeNull();
    expect(parseTvCommand(undefined)).toBeNull();
    expect(parseTvCommand([1])).toBeNull();
  });
  it("rides on ok and unchanged answers only", () => {
    expect(parseBundleAnswer({ status: "unchanged", version: 3, cmd: { id: 5, kind: "reload" } })).toEqual({ kind: "unchanged", version: 3, cmd: { id: "5", kind: "reload" } });
    expect(parseBundleAnswer({ status: "unchanged", version: 3 })).toEqual({ kind: "unchanged", version: 3 });
    expect(parseBundleAnswer({ status: "unchanged", version: 3, cmd: { id: 5, kind: "nope" } })).toEqual({ kind: "unchanged", version: 3 });
    expect(parseBundleAnswer({ status: "revoked", cmd: { id: 5, kind: "reload" } })).toEqual({ kind: "revoked" });
  });
});

describe("createCommandGate", () => {
  it("a new id runs once and is remembered across page loads", () => {
    const s = memStorage();
    const gate = createCommandGate(() => s);
    expect(gate(reload(1))).toBe(true);
    expect(gate(reload(1))).toBe(false);
    expect(JSON.parse(s.map.get(CMD_DONE_KEY)!)).toEqual(["1"]);
    // After location.reload(): a new gate (new page) with the same storage.
    expect(createCommandGate(() => s)(reload(1))).toBe(false);
    expect(createCommandGate(() => s)(reload(2))).toBe(true);
  });
  it("keeps the last 20 ids", () => {
    const s = memStorage();
    const gate = createCommandGate(() => s);
    for (let i = 1; i <= 25; i++) gate(reload(i));
    const done = JSON.parse(s.map.get(CMD_DONE_KEY)!);
    expect(done).toHaveLength(CMD_DONE_MAX);
    expect(done[0]).toBe("6");
    expect(done.at(-1)).toBe("25");
  });
  it("corrupt stored list is treated as empty", () => {
    const s = memStorage({ [CMD_DONE_KEY]: "{oops" });
    expect(createCommandGate(() => s)(reload(3))).toBe(true);
  });
  it("storage unavailable: reload never runs (it would loop), resync runs once", () => {
    const throwing = { getItem: () => { throw new Error("denied"); }, setItem: () => { throw new Error("denied"); } };
    const g1 = createCommandGate(() => throwing);
    expect(g1(reload(9))).toBe(false);
    expect(g1({ id: "10", kind: "resync" })).toBe(true);
    expect(g1({ id: "10", kind: "resync" })).toBe(false);
    const g2 = createCommandGate(() => undefined);
    expect(g2(reload(9))).toBe(false);
    // A storage that silently drops writes (full, private mode) counts as unavailable.
    const dropping = { getItem: () => null, setItem: () => {} };
    expect(createCommandGate(() => dropping)(reload(11))).toBe(false);
  });
});

// ------------------------------------------------------------------ in the sync loop

const answer = (over: Record<string, unknown> = {}) => ({
  status: "ok",
  version: 7,
  screen: { id: "scr-1", name: "Dewan", theme: "tenang", layout: "full" },
  org: { fullName: "Masjid A", shortName: "A", kind: "masjid", zone: "SGR01", accentColor: null, logoPath: null },
  settings: {},
  slides: [],
  islamicEvents: [],
  roster: { petugas: [], slots: [] },
  kuliahSchedule: [],
  ...over,
});

function run(calls: ((since: number) => { data?: unknown; error?: { message: string } })[]) {
  let stored: StoredBundle | null = null;
  const store: BundleStore = { get: async () => stored, put: async (x) => void (stored = x), clear: async () => void (stored = null) };
  const sinces: number[] = [];
  const timers: (() => void)[] = [];
  const reloads: number[] = [];
  const storage = memStorage();
  let i = 0;
  const sync = startBundleSync({
    call: async (since) => {
      sinces.push(since);
      const r = calls[Math.min(i++, calls.length - 1)](since);
      return { data: r.data ?? null, error: r.error ?? null };
    },
    store,
    onState: () => {},
    now: () => 1000,
    setTimer: (fn) => (timers.push(fn), timers.length),
    clearTimer: () => {},
    claimCommand: createCommandGate(() => storage),
    reload: () => reloads.push(1),
  });
  const next = async () => {
    timers.shift()?.();
    for (let k = 0; k < 4; k++) await new Promise((r) => setTimeout(r, 0));
  };
  return { sync, sinces, reloads, next, stored: () => stored };
}

describe("commands in startBundleSync", () => {
  it("reload: runs once even though the command stays in answers for 10 minutes", async () => {
    const cmd = { id: 41, kind: "reload" };
    const l = run([() => ({ data: answer() }), () => ({ data: { status: "unchanged", version: 7, cmd } })]);
    await l.sync.ready;
    expect(l.reloads).toHaveLength(0);
    await l.next();
    await l.next();
    await l.next();
    expect(l.reloads).toHaveLength(1);
  });
  it("resync: asks with since = 0 straight away and keeps the stored bundle until the full one arrives", async () => {
    const cmd = { id: 42, kind: "resync" };
    const l = run([
      () => ({ data: answer() }),
      () => ({ data: { status: "unchanged", version: 7, cmd } }),
      () => ({ error: { message: "Failed to fetch" } }), // the immediate full fetch fails
      () => ({ data: answer({ version: 8, cmd }) }), // next sync: still since = 0
      () => ({ data: { status: "unchanged", version: 8, cmd } }),
    ]);
    await l.sync.ready;
    await l.next();
    expect(l.sinces).toEqual([0, 7, 0]);
    expect(l.stored()?.bundle.version).toBe(7); // not deleted while offline
    await l.next();
    expect(l.sinces).toEqual([0, 7, 0, 0]);
    expect(l.stored()?.bundle.version).toBe(8);
    await l.next();
    expect(l.sinces).toEqual([0, 7, 0, 0, 8]); // same id again: not run again
    expect(l.reloads).toHaveLength(0);
  });
  it("an unknown kind is ignored", async () => {
    const l = run([() => ({ data: answer({ cmd: { id: 1, kind: "wipe" } }) }), () => ({ data: { status: "unchanged", version: 7 } })]);
    await l.sync.ready;
    await l.next();
    expect(l.sinces).toEqual([0, 7]);
    expect(l.reloads).toHaveLength(0);
  });
});
