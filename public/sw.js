// DeepRead's service worker: the app itself opens with no network. It keeps the app's files only. No /api answer is
// ever stored here: books kept for offline reading are the page's to store (src/offline/bookStore.ts), which knows whose
// they are. The one exception is reading from them: figures and covers are <img> requests only this worker can answer. A
// cover kept here is given at once, so the shelf opens with its covers on; a figure only when no DeepRead answers.
//
// The build (vite.config.ts) fills in the two values below; a new build is a new worker, which installs beside the old
// one and waits until the reader taps "reload" (src/offline/UpdateNotice.tsx).
const VERSION = "dev";
const FILES = ["/"];

const SHELL = "deepread-shell:";
const CURRENT = SHELL + VERSION;
const PICTURE = /^\/api\/books\/[^/]+\/(figures\/[^/]+|cover)$/;
const COVER = /^\/api\/books\/[^/]+\/cover$/;
/** On a kept cover: which version of it this is, as its address says after `v` (the name is bookStore.ts's). */
const COVER_AT_HEADER = "X-DeepRead-Cover-At";

self.addEventListener("install", (event) => {
  // "reload": a new version must not be filled with the old files the browser's own cache still holds.
  event.waitUntil(caches.open(CURRENT).then((cache) => cache.addAll(FILES.map((file) => new Request(file, { cache: "reload" })))));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      // With another tab open every older version stays, as that tab may still be running any of them and asking for its
      // files. They go when an update is taken with one tab open, or none.
      const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      if (open.length <= 1) {
        for (const name of await caches.keys()) if (name.startsWith(SHELL) && name !== CURRENT) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "skip-waiting") self.skipWaiting();
});

/** A figure or cover, from the books of the reader signed in here (the names are bookStore.ts's). */
async function keptPicture(url) {
  // `match` through the storage, not `open`: looking must not create a cache.
  const marker = await caches.match("/offline/session", { cacheName: "deepread-books" });
  if (!marker) return undefined;
  const info = await marker.json();
  // A sign-in that has run out shows nothing; the page deletes the books when it next looks.
  const reader = info.mode === "single" ? "single" : Date.parse(info.session?.expiresAt) > Date.now() ? info.session.profile.id : null;
  if (!reader) return undefined;
  return caches.match(url.pathname, { cacheName: "deepread-books:" + reader, ignoreSearch: true, ignoreVary: true });
}

/** The kept cover, for a page that shows it, when it is the very one its address asks for: the server has no newer one. */
async function coverAtOnce(request, url) {
  // Any other way of asking wants the server's word: the page's own fetch, to keep the cover again, or an address typed in.
  if (request.destination !== "image" || !COVER.test(url.pathname)) return undefined;
  try {
    const kept = await keptPicture(url);
    // Without the header (null) it is not known which version it is.
    return kept?.headers.get(COVER_AT_HEADER) === (url.searchParams.get("v") ?? "") ? kept : undefined;
  } catch {
    return undefined;
  }
}

/** A proxy saying there is no DeepRead behind it, Cloudflare's own answers among them (src/api.ts has the same list). */
const noServer = (status) => [502, 503, 504].includes(status) || (status >= 520 && status <= 530);

/** How long the server's picture is waited for when one is kept here; src/offline/weakLine.ts has the same for the text. */
const PATIENCE_MS = 6000;

async function picture(request, url) {
  const cover = await coverAtOnce(request, url);
  if (cover) return cover;
  const asked = fetch(request).catch((error) => error);
  let timer;
  const first = await Promise.race([asked, new Promise((resolve) => (timer = setTimeout(resolve, PATIENCE_MS)))]);
  clearTimeout(timer);
  if (first instanceof Response && !noServer(first.status)) return first;
  const kept = await keptPicture(url);
  if (kept) return kept;
  const answer = await asked;
  if (answer instanceof Response) return answer;
  throw answer;
}

async function shellFile(event) {
  const { request } = event;
  // This version's files first, then an older one's.
  const names = [CURRENT, ...(await caches.keys()).filter((name) => name.startsWith(SHELL) && name !== CURRENT)];
  for (const name of names) {
    const kept = await (await caches.open(name)).match(request, { ignoreVary: true });
    if (kept) return kept;
  }
  const answer = await fetch(request);
  // Files named after their content (fonts for other scripts) are kept the first time they are used.
  if (answer.status === 200 && new URL(request.url).pathname.startsWith("/assets/")) {
    const copy = answer.clone();
    // Beside the answer, not before it: with no room left to keep the file, the page still gets it.
    event.waitUntil(caches.open(CURRENT).then((cache) => cache.put(request, copy)).catch(() => {}));
  }
  return answer;
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/")) {
    // The server is asked first: it alone knows whether this reader still has the book. Not for a cover kept here in the
    // version asked for: which books there are, and which cover each has, is the shelf's to say, and that is asked for.
    if (PICTURE.test(url.pathname)) event.respondWith(picture(request, url));
    return;
  }
  // Every page of the app is the one shell. The kept one, so a deploy changes nothing until the reader takes it.
  if (request.mode === "navigate" && !/\.[a-z0-9]+$/i.test(url.pathname)) {
    event.respondWith(caches.open(CURRENT).then(async (cache) => (await cache.match("/", { ignoreVary: true })) ?? fetch(request)));
    return;
  }
  event.respondWith(shellFile(event));
});
