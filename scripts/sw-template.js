/* Masjid TV service worker (hand-written, no library).
 * scripts/build-sw.ts copies this to out/sw.js after `next build`, filling in VERSION and PRECACHE
 * (every file of the static export: app shell, hashed JS/CSS, self-hosted fonts, config, bundled
 * prayer data). Strategies:
 *   pages ............ network-first (3 s), fall back to the cached /tv/ shell
 *   /_next/static .... cache-first (hashed, immutable)
 *   /data/*.json ..... the bundled prayer times: NOT precached (60 zones); the app warms its own zone's
 *                      files and they live in their own cache (DATA, never trimmed by posters): served
 *                      from the cache at once, refreshed in the background when online
 *   /config/*.json ... network-first, so AJK edits show up; cached copy when offline
 *   /sounds/* ........ cache-first (precached: the azan/iqamah recording must play offline)
 *   posters/images ... cache-first, stored in the runtime cache on first view
 *   bundle media ..... (Supabase public bucket 'media': logo + posters) cache-first in its own cache,
 *                      fetched in CORS mode (no opaque responses filling the quota); the app sends
 *                      {type:"media-sync", urls} after each bundle: unreferenced files are deleted,
 *                      missing ones downloaded, so the TV has every poster before going offline.
 *                      Videos (bucket 'video', _specs/98) go in the same cache; the player's Range
 *                      requests are answered from the cached file (206), or from the network until
 *                      media-sync has downloaded it
 *   prayer API ....... network-first, fall back to the last cached response, marked x-sw-cache: hit
 *                      so the app knows it is offline (never reported as a fresh sync)
 *   /chrono .......... network only, never cached: a stale time would set a wrong clock offset
 *   /apk, /apk/* ..... network only, never cached or precached: the Android TV app download
 */
/* eslint-disable */
const VERSION = "__VERSION__";
const PRECACHE = __PRECACHE__;

const SHELL = "masjid-tv-shell-" + VERSION;
const RUNTIME = "masjid-tv-runtime"; // posters + API responses, kept across versions
const RUNTIME_MAX = 80;
const MEDIA = "masjid-view-media"; // only what the current bundle references (pruned by media-sync)
const DATA = "masjid-tv-data"; // the zone's bundled prayer-time files, kept across versions
const DATA_MAX = 6; // a TV uses one zone: this year + next year (a zone change keeps a few more)
const MEDIA_PATH = "/storage/v1/object/public/media/";
const VIDEO_PATH = "/storage/v1/object/public/video/";
const isMediaPath = (p) => p.startsWith(MEDIA_PATH) || p.startsWith(VIDEO_PATH);
const API_HOST = "api.waktusolat.app";

function classify(url, request) {
  if (request.method !== "GET") return "passthrough";
  const u = new URL(url);
  if (isMediaPath(u.pathname)) return "media";
  if (u.hostname === API_HOST) return u.pathname === "/chrono" ? "passthrough" : "network-first";
  const isImage = request.destination === "image" || /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(u.pathname);
  if (u.origin !== self.location.origin) return isImage ? "cache-first" : "passthrough";
  if (u.pathname === "/apk" || u.pathname.startsWith("/apk/")) return "passthrough"; // TV app download + latest.json: always live (also when opened as a page)
  if (request.mode === "navigate") return "page";
  if (u.pathname === "/version.json") return "passthrough"; // always the live version, never cached
  if (u.pathname.startsWith("/_next/static/")) return "cache-first";
  if (u.pathname.startsWith("/data/")) return "data";
  if (u.pathname.startsWith("/sounds/")) return "cache-first";
  if (u.pathname.startsWith("/config/") && u.pathname.endsWith(".json")) return "network-first";
  if (isImage) return "cache-first";
  return "network-first";
}

function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

async function trim(cache) {
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - RUNTIME_MAX; i++) await cache.delete(keys[i]);
}

async function store(request, response) {
  if (!response || !(response.ok || response.type === "opaque")) return;
  const cache = await caches.open(RUNTIME);
  await cache.put(request, response);
  await trim(cache);
}

async function cacheFirst(request) {
  const hit = await caches.match(request);
  if (hit) return hit;
  const res = await fetch(request);
  await store(request, res.clone());
  return res;
}

async function networkFirst(request, timeoutMs) {
  try {
    const res = await withTimeout(fetch(request), timeoutMs);
    if (res.ok) await store(request, res.clone());
    return res;
  } catch (e) {
    // Newest copy first: the runtime cache holds what was last fetched; the shell has the build-time copy.
    const runtime = await caches.open(RUNTIME);
    const hit = (await runtime.match(request, { ignoreVary: true })) || (await caches.match(request, { ignoreVary: true }));
    if (hit) {
      const headers = new Headers(hit.headers);
      headers.set("x-sw-cache", "hit");
      return new Response(hit.body, { status: hit.status, statusText: hit.statusText, headers });
    }
    return new Response(JSON.stringify({ offline: true }), { status: 504, headers: { "content-type": "application/json" } });
  }
}

/**
 * Bundled prayer data: the cached copy at once (works offline), refreshed in the background so a
 * corrected file reaches the TV; without a copy, the network (stored when it answers 200).
 */
async function dataFile(event) {
  const request = event.request;
  const cache = await caches.open(DATA);
  const refresh = fetch(request)
    .then(async (res) => {
      if (res.ok) {
        await cache.put(request, res.clone());
        const keys = await cache.keys();
        for (let i = 0; i < keys.length - DATA_MAX; i++) await cache.delete(keys[i]);
      }
      return res;
    })
    .catch(() => null);
  const hit = (await cache.match(request)) || (await caches.match(request));
  if (hit) {
    if (event.waitUntil) event.waitUntil(refresh);
    return hit;
  }
  return (await refresh) || new Response(JSON.stringify({ offline: true }), { status: 504, headers: { "content-type": "application/json" } });
}

function corsGet(url) {
  return fetch(new Request(url, { mode: "cors", credentials: "omit" }));
}

/** "bytes=100-", "bytes=100-199", "bytes=-500" → [start, end] inside size, or null. */
function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec((header || "").trim());
  if (!m || (m[1] === "" && m[2] === "")) return null;
  let start;
  let end;
  if (m[1] === "") {
    start = Math.max(0, size - Number(m[2]));
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  return start <= end && start < size ? [start, end] : null;
}

/** A Range request answered from a cached full response (206, or 416 when out of range). */
async function rangeFrom(hit, header) {
  const blob = await hit.blob();
  const r = parseRange(header, blob.size);
  const type = hit.headers.get("content-type") || blob.type || "application/octet-stream";
  if (!r) return new Response(null, { status: 416, headers: { "content-range": `bytes */${blob.size}` } });
  return new Response(blob.slice(r[0], r[1] + 1), {
    status: 206,
    headers: { "content-type": type, "content-length": String(r[1] - r[0] + 1), "content-range": `bytes ${r[0]}-${r[1]}/${blob.size}`, "accept-ranges": "bytes" },
  });
}

async function mediaFirst(request) {
  const cache = await caches.open(MEDIA);
  const hit = await cache.match(request.url);
  const range = request.headers.get("range");
  if (hit && range) return rangeFrom(hit, range);
  if (hit) return hit;
  // A player asking for part of a video that is not cached yet: straight to the network (media-sync
  // downloads the whole file in the background; a Range answer must not be stored as the file).
  if (range) return fetch(request);
  try {
    const res = await corsGet(request.url);
    if (res.ok) await cache.put(request.url, res.clone());
    return res;
  } catch (e) {
    return fetch(request);
  }
}

/** Keep exactly the media the bundle references: delete the rest, download what is missing. */
async function mediaSync(urls) {
  const keep = new Set(urls);
  const cache = await caches.open(MEDIA);
  for (const req of await cache.keys()) if (!keep.has(req.url)) await cache.delete(req);
  for (const url of keep) {
    if (await cache.match(url)) continue;
    try {
      const res = await corsGet(url);
      if (res.ok) await cache.put(url, res);
    } catch (e) {
      // offline: fetched on first view later
    }
  }
}

async function page(request) {
  try {
    return await withTimeout(fetch(request), 3000);
  } catch (e) {
    return (
      (await caches.match(request, { ignoreSearch: true })) ||
      (await caches.match("/tv/")) ||
      new Response("Offline", { status: 503 })
    );
  }
}

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(PRECACHE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith("masjid-tv-shell-") && k !== SHELL).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "version") event.source && event.source.postMessage({ type: "version", version: VERSION });
  if (event.data && event.data.type === "media-sync" && Array.isArray(event.data.urls)) {
    const urls = event.data.urls.filter((u) => typeof u === "string" && isMediaPath(new URL(u).pathname));
    const done = mediaSync(urls);
    if (event.waitUntil) event.waitUntil(done);
  }
});

self.addEventListener("fetch", (event) => {
  const kind = classify(event.request.url, event.request);
  if (kind === "passthrough") return;
  if (kind === "page") return event.respondWith(page(event.request));
  if (kind === "cache-first") return event.respondWith(cacheFirst(event.request));
  if (kind === "media") return event.respondWith(mediaFirst(event.request));
  if (kind === "data") return event.respondWith(dataFile(event));
  event.respondWith(networkFirst(event.request, 5000));
});