// Pantalla TV Pa'l Antojo: mantiene la pantalla funcionando aunque falle el internet del local
const CACHE = "pantalla-v54";
const BASE = [
  "./", "./index.html", "./manifest.webmanifest", "../menu.js", "../caja/inicio-caja-192.png",
  "./laminas/1_Empanadas.png", "./laminas/1c_Empanadas_Especiales.png", "./laminas/1b_Empanadas_Real.png", "./laminas/2b_Pastelitos.png", "./laminas/2_Tequenos_y_Pastelitos.png", "./laminas/3_Jugo_o_Frape.png", "./laminas/3b_Jugos_Combinaciones.png", "./laminas/3c_Frapes.png",
  "./laminas/4c_Quesillo.png", "./laminas/4d_Torta_Tres_Leches.png", "./laminas/4b_Solo_Cafe.png", "./laminas/4_Postres_y_Cafe.png", "./laminas/5_Cafe_Calientes.png", "./laminas/6_Cafe_Frios.png",
  "./laminas/7_Cocteles.png", "./laminas/8_Wifi_Invitados.png",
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

  // Para láminas e interfaz: red primero y guarda copia local (sin duplicar versiones ?v= de láminas base)
  const clave = url.pathname.includes("/laminas/") ? url.origin + url.pathname : e.request;
  e.respondWith(
    fetch(e.request).then(r => {
      if (r.ok) { const c = r.clone(); caches.open(CACHE).then(x => x.put(clave, c)); }
      return r;
    }).catch(() => caches.match(clave, { ignoreSearch: true }).then(r => r || (mismoOrigen && e.request.mode === "navigate" ? caches.match("./") : Response.error())))
  );
});
