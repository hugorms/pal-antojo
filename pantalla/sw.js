// Pantalla TV Pa'l Antojo: mantiene la pantalla funcionando aunque falle el internet del local
const CACHE = "pantalla-v58";
const BASE = [
  "./", "./index.html", "./manifest.webmanifest", "../menu.js", "../caja/inicio-caja-192.png",
];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(BASE.map(u => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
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
  const esStoragePublico = (url.origin === "https://palantojo.piramide.com.ve" || url.origin === "https://ymzwomnzjfxznmpdouad.supabase.co" || mismoOrigen) && url.pathname.includes("/storage/v1/object/public/");
  if (!mismoOrigen && !esStoragePublico) return;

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

  // Para láminas e imágenes: caché primero por URL completa (?r=&a=&v=) para cambio instantáneo sin recargar
  const esImagen = url.pathname.includes("/laminas/")
    || url.pathname.includes("/storage/v1/object/public/menu/pantallas/")
    || /\.(png|jpe?g|webp|gif)$/i.test(url.pathname);
  if (esImagen) {
    const basePath = url.origin + url.pathname;
    e.respondWith(
      caches.open(CACHE).then(cache =>
        cache.match(e.request.url).then(hit => {
          if (hit) return hit;
          return fetch(e.request).then(r => {
            if (r.ok) {
              const copia = r.clone();
              cache.keys().then(keys =>
                Promise.all(keys.filter(k => {
                  const ku = new URL(k.url);
                  return (ku.origin + ku.pathname) === basePath && k.url !== e.request.url;
                }).map(k => cache.delete(k)))
              ).then(() => cache.put(e.request.url, copia)).catch(() => {});
            }
            return r;
          }).catch(() => cache.match(e.request, { ignoreSearch: true }).then(r => r || Response.error()));
        })
      )
    );
    return;
  }

  // Resto de archivos (HTML/JS): red primero y guarda copia local
  e.respondWith(
    fetch(e.request).then(r => {
      if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || (mismoOrigen && e.request.mode === "navigate" ? caches.match("./") : Response.error())))
  );
});
