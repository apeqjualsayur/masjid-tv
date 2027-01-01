// Runs the real service worker template in a sandbox with a fake CacheStorage and a switchable network.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import vm from "node:vm";
import { beforeEach, describe, expect, it } from "vitest";

const ORIGIN = "https://tv.example";
// build-sw.ts leaves /data/ out of the precache (every zone's prayer times; a TV fetches only its own).
const PRECACHE = ["/", "/tv/", "/_next/static/chunks/app.js", "/config/screen.json", "/config/poster-portrait.svg"];

type Handler = (e: unknown) => void;

class FakeCache {
  store = new Map<string, Response>();
  private key(req: Request | string, ignoreSearch = false) {
    const u = new URL(typeof req === "string" ? req : req.url, ORIGIN);
    if (ignoreSearch) u.search = "";
    return u.href;
  }
  async put(req: Request | string, res: Response) { this.store.set(this.key(req), res); }
  async match(req: Request | string, opts: { ignoreSearch?: boolean } = {}) {
    const hit = this.store.get(this.key(req, opts.ignoreSearch));
    return hit ? hit.clone() : undefined;
  }
  async keys() { return [...this.store.keys()].map((k) => new Request(k)); }
  async delete(req: Request | string) { return this.store.delete(this.key(req)); }
  async addAll(urls: string[]) { for (const u of urls) await this.put(u, await net(new Request(new URL(u, ORIGIN).href))); }
}

const cachesMap = new Map<string, FakeCache>();
const caches = {
  async open(name: string) { if (!cachesMap.has(name)) cachesMap.set(name, new FakeCache()); return cachesMap.get(name)!; },
  async match(req: Request | string, opts?: { ignoreSearch?: boolean }) {
    for (const c of cachesMap.values()) { const hit = await c.match(req, opts); if (hit) return hit; }
    return undefined;
  },
  async keys() { return [...cachesMap.keys()]; },
  async delete(name: string) { return cachesMap.delete(name); },
};

let online = true;
let serverValue = "v1";
const fetched: string[] = [];
async function net(req: Request): Promise<Response> {
  fetched.push(req.url);
  if (!online) throw new TypeError("Failed to fetch");
  if (new URL(req.url).pathname.includes("-2099")) return new Response("not found", { status: 404 }); // a year not published
  return new Response(`${new URL(req.url).pathname} ${serverValue}`, { status: 200 });
}

function loadSw(version = "test1") {
  const handlers: Record<string, Handler> = {};
  const self = {
    location: { origin: ORIGIN },
    addEventListener: (t: string, h: Handler) => (handlers[t] = h),
    skipWaiting: async () => {},
    clients: { claim: async () => {} },
  };
  const src = readFileSync(join(process.cwd(), "scripts", "sw-template.js"), "utf8")
    .replace('"__VERSION__"', JSON.stringify(version))
    .replace("__PRECACHE__", JSON.stringify(PRECACHE));
  const ctx = vm.createContext({ self, caches, fetch: net, Response, Request, Headers, URL, setTimeout, clearTimeout, Promise, JSON, console });
  vm.runInContext(src + "\n;globalThis.__classify = classify;", ctx);
  const classify = (ctx as unknown as { __classify: (u: string, r: object) => string }).__classify;
  const fire = async (type: string, extra: object = {}) => {
    let waited: Promise<unknown> | undefined;
    let responded: Promise<Response> | undefined;
    handlers[type]({ ...extra, waitUntil: (p: Promise<unknown>) => (waited = p), respondWith: (p: Promise<Response>) => (responded = p) });
    await waited;
    return responded ? await responded : undefined;
  };
  const get = (path: string, init: { mode?: string; destination?: string } = {}) => {
    const request = new Request(path.startsWith("http") ? path : ORIGIN + path);
    Object.defineProperty(request, "mode", { value: init.mode ?? "cors" });
    Object.defineProperty(request, "destination", { value: init.destination ?? "" });
    return fire("fetch", { request });
  };
  return { classify, fire, get };
}

beforeEach(() => {
  cachesMap.clear();
  online = true;
  serverValue = "v1";
  fetched.length = 0;
});

describe("routing", () => {
  it("picks the right strategy per request", () => {
    const { classify } = loadSw();
    const r = (mode = "cors", destination = "", method = "GET") => ({ mode, destination, method });
    expect(classify(`${ORIGIN}/tv/?debug=1`, r("navigate"))).toBe("page");
    expect(classify(`${ORIGIN}/_next/static/chunks/a.js`, r())).toBe("cache-first");
    expect(classify(`${ORIGIN}/data/SGR01-2026.json`, r())).toBe("data");
    expect(classify(`${ORIGIN}/sounds/hayya-ala-solah.mp3`, r())).toBe("cache-first"); // azan/iqamah cue offline
    expect(classify(`${ORIGIN}/config/screen.json`, r())).toBe("network-first");
    expect(classify(`${ORIGIN}/config/poster-portrait.svg`, r("cors", "image"))).toBe("cache-first");
    expect(classify("https://cdn.example/poster.jpg", r("no-cors", "image"))).toBe("cache-first");
    expect(classify("https://api.waktusolat.app/v2/solat/SGR01?year=2026&month=10", r())).toBe("network-first");
    expect(classify("https://api.waktusolat.app/chrono", r())).toBe("passthrough"); // never cached
    expect(classify("https://other.example/x.js", r())).toBe("passthrough");
    expect(classify(`${ORIGIN}/config/screen.json`, r("cors", "", "POST"))).toBe("passthrough");
  });

  it("the Android TV app download is never handled or cached (/apk, /apk/*)", () => {
    const { classify } = loadSw();
    const r = (mode = "cors") => ({ mode, destination: "", method: "GET" });
    expect(classify(`${ORIGIN}/apk`, r("navigate"))).toBe("passthrough");
    expect(classify(`${ORIGIN}/apk/masjidview-tv.apk`, r("navigate"))).toBe("passthrough");
    expect(classify(`${ORIGIN}/apk/latest.json`, r())).toBe("passthrough");
    expect(classify(`${ORIGIN}/apkfoo`, r())).toBe("network-first"); // only the apk folder
  });
});

describe("install / activate", () => {
  it("precaches the whole list into a versioned shell cache", async () => {
    const sw = loadSw("abc");
    await sw.fire("install");
    const shell = cachesMap.get("masjid-tv-shell-abc")!;
    expect(shell.store.size).toBe(PRECACHE.length);
  });

  it("activate removes old shell versions but keeps the runtime cache", async () => {
    (await caches.open("masjid-tv-shell-old")).put("/x", new Response("x"));
    (await caches.open("masjid-tv-runtime")).put("/poster.jpg", new Response("p"));
    const sw = loadSw("new");
    await sw.fire("install");
    await sw.fire("activate");
    expect([...cachesMap.keys()].sort()).toEqual(["masjid-tv-runtime", "masjid-tv-shell-new"]);
  });
});

describe("offline behaviour", () => {
  it("navigation falls back to the cached /tv/ shell, whatever the query string", async () => {
    const sw = loadSw();
    await sw.fire("install");
    online = false;
    const res = await sw.get("/tv/?debug=1&theme=alam", { mode: "navigate" });
    expect(await res!.text()).toBe("/tv/ v1");
  });

  it("app assets come from the cache without the network", async () => {
    const sw = loadSw();
    await sw.fire("install");
    online = false;
    expect(await (await sw.get("/_next/static/chunks/app.js"))!.text()).toBe("/_next/static/chunks/app.js v1");
  });

  it("config is network-first: fresh online, cached copy offline", async () => {
    const sw = loadSw();
    await sw.fire("install");
    serverValue = "v2";
    expect(await (await sw.get("/config/screen.json"))!.text()).toBe("/config/screen.json v2");
    online = false;
    expect(await (await sw.get("/config/screen.json"))!.text()).toBe("/config/screen.json v2");
  });

  it("prayer API: network-first; offline gives the last response marked x-sw-cache, 504 when never cached", async () => {
    const sw = loadSw();
    const api = "https://api.waktusolat.app/v2/solat/SGR01?year=2026&month=10";
    const fresh = await sw.get(api);
    expect(fresh!.status).toBe(200);
    expect(fresh!.headers.get("x-sw-cache")).toBeNull();
    online = false;
    const cached = await sw.get(api);
    expect(await cached!.text()).toBe("/v2/solat/SGR01 v1");
    expect(cached!.headers.get("x-sw-cache")).toBe("hit");
    const never = await sw.get("https://api.waktusolat.app/v2/solat/SGR01?year=2026&month=11");
    expect(never!.status).toBe(504);
  });

  it("/chrono is not handled by the worker at all (no stale clock)", async () => {
    const sw = loadSw();
    expect(await sw.get("https://api.waktusolat.app/chrono")).toBeUndefined();
  });

  it("posters are cache-first: fetched once, then served offline", async () => {
    const sw = loadSw();
    const poster = "https://cdn.example/uploads/kuliah.jpg";
    await sw.get(poster, { destination: "image" });
    await sw.get(poster, { destination: "image" });
    expect(fetched.filter((u) => u === poster)).toHaveLength(1);
    online = false;
    expect((await sw.get(poster, { destination: "image" }))!.status).toBe(200);
  });

  it("the runtime cache is capped", async () => {
    const sw = loadSw();
    for (let i = 0; i < 90; i++) await sw.get(`https://cdn.example/p${i}.jpg`, { destination: "image" });
    expect(cachesMap.get("masjid-tv-runtime")!.store.size).toBe(80);
  });
});
describe("bundled prayer data (/data/*.json)", () => {
  const tick = () => new Promise((r) => setTimeout(r, 0));

  it("is not precached: install downloads no zone file", async () => {
    const sw = loadSw();
    await sw.fire("install");
    expect(fetched.some((u) => u.includes("/data/"))).toBe(false);
  });

  it("the zone's file is kept in its own cache and served offline", async () => {
    const sw = loadSw();
    expect(await (await sw.get("/data/SGR01-2026.json"))!.text()).toBe("/data/SGR01-2026.json v1");
    await tick();
    expect(cachesMap.get("masjid-tv-data")!.store.size).toBe(1);
    online = false;
    expect(await (await sw.get("/data/SGR01-2026.json"))!.text()).toBe("/data/SGR01-2026.json v1");
  });

  it("served from the cache at once, refreshed in the background (a corrected file reaches the TV)", async () => {
    const sw = loadSw();
    await sw.get("/data/SGR01-2027.json");
    await tick();
    serverValue = "v2";
    expect(await (await sw.get("/data/SGR01-2027.json"))!.text()).toBe("/data/SGR01-2027.json v1");
    await tick();
    expect(await (await sw.get("/data/SGR01-2027.json"))!.text()).toBe("/data/SGR01-2027.json v2");
  });

  it("a year not published yet (404) is not stored; offline with no copy gives 504", async () => {
    const sw = loadSw();
    expect((await sw.get("/data/SGR01-2099.json"))!.status).toBe(404);
    await tick();
    expect(cachesMap.get("masjid-tv-data")!.store.size).toBe(0);
    online = false;
    expect((await sw.get("/data/WLY01-2026.json"))!.status).toBe(504);
  });

  it("keeps at most 6 files, never mixed with the capped runtime cache, and survives a new version", async () => {
    const sw = loadSw("d1");
    for (let y = 2020; y < 2029; y++) await sw.get(`/data/SGR01-${y}.json`);
    await tick();
    expect(cachesMap.get("masjid-tv-data")!.store.size).toBe(6);
    expect(cachesMap.get("masjid-tv-runtime")).toBeUndefined();
    const next = loadSw("d2");
    await next.fire("install");
    await next.fire("activate");
    expect(cachesMap.has("masjid-tv-data")).toBe(true);
  });
});

describe("bundle media (Supabase public bucket)", () => {
  const MEDIA_URL = "https://abc.supabase.co/storage/v1/object/public/media/org-1/";

  it("is routed to its own cache-first strategy", () => {
    const { classify } = loadSw();
    expect(classify(`${MEDIA_URL}poster.webp`, { mode: "no-cors", destination: "image", method: "GET" })).toBe("media");
    expect(classify(`${MEDIA_URL}poster.webp`, { mode: "cors", destination: "", method: "POST" })).toBe("passthrough");
  });

  it("fetched once, then served offline from the media cache (not the capped runtime cache)", async () => {
    const sw = loadSw();
    const poster = `${MEDIA_URL}kuliah.webp`;
    expect((await sw.get(poster, { destination: "image", mode: "no-cors" }))!.status).toBe(200);
    await sw.get(poster, { destination: "image", mode: "no-cors" });
    expect(fetched.filter((u) => u === poster)).toHaveLength(1);
    expect(cachesMap.get("masjid-view-media")!.store.has(poster)).toBe(true);
    expect(cachesMap.get("masjid-tv-runtime")?.store.has(poster) ?? false).toBe(false);
    online = false;
    expect(await (await sw.get(poster, { destination: "image", mode: "no-cors" }))!.text()).toBe("/storage/v1/object/public/media/org-1/kuliah.webp v1");
  });

  it("media-sync keeps the logo and current posters, deletes the rest, downloads what is missing", async () => {
    const sw = loadSw();
    const logo = `${MEDIA_URL}logo.webp`;
    const oldPoster = `${MEDIA_URL}old.webp`;
    const newPoster = `${MEDIA_URL}new.webp`;
    await sw.get(logo, { destination: "image" });
    await sw.get(oldPoster, { destination: "image" });
    await sw.fire("message", { data: { type: "media-sync", urls: [logo, newPoster, "https://evil.example/x.webp"] } });
    const keys = [...cachesMap.get("masjid-view-media")!.store.keys()].sort();
    expect(keys).toEqual([logo, newPoster].sort());
    expect(fetched.filter((u) => u === logo)).toHaveLength(1);
    expect(fetched).not.toContain("https://evil.example/x.webp");
  });

  it("media-sync with an empty list (screen revoked) clears the media cache", async () => {
    const sw = loadSw();
    await sw.get(`${MEDIA_URL}a.webp`, { destination: "image" });
    await sw.fire("message", { data: { type: "media-sync", urls: [] } });
    expect(cachesMap.get("masjid-view-media")!.store.size).toBe(0);
  });

  it("activate keeps the media cache", async () => {
    const sw = loadSw("new2");
    await sw.get(`${MEDIA_URL}a.webp`, { destination: "image" });
    await sw.fire("install");
    await sw.fire("activate");
    expect(cachesMap.has("masjid-view-media")).toBe(true);
  });

  describe("videos (bucket video, _specs/98 V2)", () => {
    const VIDEO = "https://abc.supabase.co/storage/v1/object/public/video/org-1/clip.mp4";
    const BODY = "/storage/v1/object/public/video/org-1/clip.mp4 v1"; // what the fake network serves (51 bytes)
    const ranged = (sw: ReturnType<typeof loadSw>, range: string) => {
      const request = new Request(VIDEO, { headers: { range } });
      Object.defineProperty(request, "destination", { value: "video" });
      return sw.fire("fetch", { request });
    };

    it("uses the media cache and media-sync like posters", async () => {
      const sw = loadSw();
      expect(sw.classify(VIDEO, { mode: "no-cors", destination: "video", method: "GET" })).toBe("media");
      await sw.fire("message", { data: { type: "media-sync", urls: [VIDEO] } });
      expect(cachesMap.get("masjid-view-media")!.store.has(VIDEO)).toBe(true);
    });

    it("answers the player's Range requests from the cached file, offline too", async () => {
      const sw = loadSw();
      await sw.fire("message", { data: { type: "media-sync", urls: [VIDEO] } });
      online = false;
      const first = (await ranged(sw, "bytes=0-"))!;
      expect(first.status).toBe(206);
      expect(first.headers.get("content-range")).toBe(`bytes 0-${BODY.length - 1}/${BODY.length}`);
      expect(await first.text()).toBe(BODY);
      const mid = (await ranged(sw, "bytes=5-11"))!;
      expect(mid.status).toBe(206);
      expect(mid.headers.get("content-length")).toBe("7");
      expect(await mid.text()).toBe(BODY.slice(5, 12));
      expect(await (await ranged(sw, "bytes=-3"))!.text()).toBe(BODY.slice(-3));
      expect((await ranged(sw, "bytes=999-"))!.status).toBe(416);
    });

    it("a Range request for a video not cached yet goes to the network and is not stored", async () => {
      const sw = loadSw();
      const res = (await ranged(sw, "bytes=0-"))!;
      expect(res.status).toBe(200);
      expect(cachesMap.get("masjid-view-media")?.store.has(VIDEO) ?? false).toBe(false);
    });
  });
});
