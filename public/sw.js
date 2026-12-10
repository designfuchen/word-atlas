/* Word Atlas offline cache:
 * - Navigate: Network-First (only navigate falls back to app shell `./`)
 * - Dataset JSON (index.json & entries/*.json): Stale-While-Revalidate
 * - Hashed assets & media (/assets/*, /atlas/(img|thumb|audio)/*): Cache-First
 * - Same-origin audio Range requests: cached full response -> 206 Partial Content
 */
const VERSION = "atlas-v2";
const PREFIX = "atlas-";
const SHELL = `${VERSION}-shell`;
const DATA = `${VERSION}-data`;
const MEDIA = `${VERSION}-media`;
const PACK_MEDIA = `${VERSION}-pack-media`;
const MAX_MEDIA = 1500;
const TRIM_INTERVAL = 40;

let mediaWrites = 0;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(PREFIX) && !k.startsWith(VERSION))
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
});

async function trim(name, max) {
  try {
    const cache = await caches.open(name);
    const keys = await cache.keys();
    if (keys.length <= max) return;
    await Promise.all(keys.slice(0, keys.length - max).map((k) => cache.delete(k)));
  } catch {
    /* ignore storage cleanup errors */
  }
}

async function putSafe(name, req, res) {
  try {
    const cache = await caches.open(name);
    await cache.put(req, res);
    if (name === MEDIA) {
      mediaWrites++;
      if (mediaWrites % TRIM_INTERVAL === 0) {
        await trim(MEDIA, MAX_MEDIA);
      }
    }
  } catch {
    // QuotaExceededError or private-mode cache failure: shed oldest media entries if needed.
    if (name === MEDIA) await trim(MEDIA, Math.floor(MAX_MEDIA * 0.75));
  }
}

function parseRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec((header || "").trim());
  if (!m || (!m[1] && !m[2])) return null;
  let start;
  let end;
  if (m[1] === "") {
    const suffix = Number(m[2]);
    if (!Number.isFinite(suffix) || suffix <= 0) return { invalid: true };
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === "" ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= size || start > end) {
    return { invalid: true };
  }
  return { start, end };
}

async function handleAudioRange(event, req, cacheName) {
  const fullReq = new Request(req.url, { method: "GET" });
  let fullRes = cacheName === MEDIA ? await caches.match(fullReq, { cacheName: PACK_MEDIA }) : undefined;
  if (!fullRes) fullRes = await caches.match(fullReq, { cacheName });
  if (!fullRes) {
    const netRes = await fetch(fullReq);
    if (!netRes.ok) return netRes;
    if (netRes.status === 200 && netRes.type === "basic") {
      event.waitUntil(putSafe(cacheName, fullReq, netRes.clone()));
    }
    fullRes = netRes;
  }
  const buf = await fullRes.arrayBuffer();
  const size = buf.byteLength;
  const contentType = fullRes.headers.get("Content-Type") || "audio/mpeg";
  const parsed = parseRange(req.headers.get("range"), size);
  if (!parsed) {
    return new Response(buf, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Content-Length": String(size),
        "Accept-Ranges": "bytes",
      },
    });
  }
  if (parsed.invalid) {
    return new Response(null, {
      status: 416,
      headers: {
        "Content-Range": `bytes */${size}`,
        "Accept-Ranges": "bytes",
      },
    });
  }
  const slice = buf.slice(parsed.start, parsed.end + 1);
  return new Response(slice, {
    status: 206,
    statusText: "Partial Content",
    headers: {
      "Content-Type": contentType,
      "Content-Range": `bytes ${parsed.start}-${parsed.end}/${size}`,
      "Content-Length": String(slice.byteLength),
      "Accept-Ranges": "bytes",
    },
  });
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.startsWith("/local/")) return;

  const isAudio = /\/(atlas\/audio|sfx)\//.test(url.pathname);
  if (req.headers.has("range")) {
    if (!isAudio) return;
    const cacheName = /\/atlas\/audio\//.test(url.pathname) ? MEDIA : SHELL;
    event.respondWith(handleAudioRange(event, req, cacheName));
    return;
  }

  // 1. Navigation: Network-First with app-shell fallback ONLY for navigate requests.
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok && res.type === "basic") {
            event.waitUntil(putSafe(SHELL, req, res.clone()));
          }
          return res;
        })
        .catch(() =>
          caches
            .match(req)
            .then((hit) => hit || caches.match(new URL("./", self.registration.scope).href)),
        ),
    );
    return;
  }

  // 2. Dataset JSON (index.json & entries/*.json): Stale-While-Revalidate; never return HTML.
  const isData = /\/atlas\/(index\.json|entries\/[^/]+\.json)$/.test(url.pathname);
  if (isData) {
    event.respondWith(
      caches.open(DATA).then(async (cache) => {
        const cached = await cache.match(req);
        const network = fetch(req).then((res) => {
          if (res.ok && res.type === "basic") {
            event.waitUntil(putSafe(DATA, req, res.clone()));
          }
          return res;
        });
        if (cached) {
          event.waitUntil(network.catch(() => null));
          return cached;
        }
        return network;
      }),
    );
    return;
  }

  // 3. Cache-First for Vite hashed /assets/*, /atlas/(img|thumb|audio)/*, and static files.
  const cacheName = /\/atlas\/(img|thumb|audio)\//.test(url.pathname) ? MEDIA : SHELL;
  event.respondWith(
    caches.match(req).then(
      (hit) =>
        hit ||
        fetch(req).then((res) => {
          if (res.ok && res.type === "basic") {
            event.waitUntil(putSafe(cacheName, req, res.clone()));
          }
          return res;
        }),
    ),
  );
});
