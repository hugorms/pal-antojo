// Pantalla TV Pa'l Antojo: mantiene la pantalla funcionando aunque falle el internet del local
const CACHE = "pantalla-v12";
const BASE = ["./", "./index.html", "./manifest.webmanifest", "../menu.js"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASE)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(ks => Promise.all(ks.filter(k => k.startsWith("pantalla-") && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  if (e.request.method !== "GET") return;
  const url = new URL(e.request.url);
  const mismoOrigen = url.origin === location.origin;
  const esSupabasePublico = url.origin === "https://ymzwomnzjfxznmpdouad.supabase.co" && url.pathname.includes("/storage/v1/object/public/");
  if (!mismoOrigen && !esSupabasePublico) return;

  // Para JSON de configuración/menú: red primero sin caché HTTP, y respaldo en caché si no hay red
  const esConfig = url.pathname.endsWith("/pantalla.json") || url.pathname.endsWith("/menu.json");
  if (esConfig) {
    const claveCache = url.origin + url.pathname;
    e.respondWith(
      fetch(e.request).then(r => {
        if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(claveCache, c)); }
        return r;
      }).catch(() => caches.match(claveCache).then(r => r || Response.error()))
    );
    return;
  }

  // Para láminas e interfaz: red primero y guarda copia local para respaldo sin conexión
  e.respondWith(
    fetch(e.request).then(r => {
      if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || (mismoOrigen && e.request.mode === "navigate" ? caches.match("./") : Response.error())))
  );
});
