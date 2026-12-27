// Pantallas TV (Google TV): lista de pantallas en tarjetas y detalle para configurar imágenes, menú en vivo y ajustes.
// Se carga antes del script principal de caja/index.html y guarda pantalla.json + imágenes en el bucket público "menu" de Supabase.
"use strict";

const TV_LAMINAS_BASE = [
  { id: "base-emp", titulo: "Empanadas (1.500 Bs · 15 sabores)", url: "./laminas/1_Empanadas.png", activa: true, mostrarTitulo: false, segundos: 0 },
  { id: "base-emp-real", titulo: "Empanadas Especiales y del Mar (2.500 Bs)", url: "./laminas/1b_Empanadas_Real.png", activa: true, mostrarTitulo: false, segundos: 0 },
  { id: "base-pas", titulo: "Pastelitos", url: "./laminas/2b_Pastelitos.png", activa: false, mostrarTitulo: false, segundos: 0 },
  { id: "base-teq", titulo: "Tequeños y pastelitos", url: "./laminas/2_Tequenos_y_Pastelitos.png", activa: false, mostrarTitulo: false, segundos: 0 },
  { id: "base-jug", titulo: "Jugos naturales (1.000 / 1.500 Bs)", url: "./laminas/3_Jugo_o_Frape.png", activa: true, mostrarTitulo: false, segundos: 0 },
  { id: "base-jug-comb", titulo: "Combinaciones de jugos (1.000 / 1.500 Bs)", url: "./laminas/3b_Jugos_Combinaciones.png", activa: true, mostrarTitulo: false, segundos: 0 },
  { id: "base-frape", titulo: "Frapés con leche condensada (1.500 / 2.000 Bs)", url: "./laminas/3c_Frapes.png", activa: true, mostrarTitulo: false, segundos: 0 },
  { id: "base-quesillo", titulo: "Quesillo casero ($1,30)", url: "./laminas/4c_Quesillo.png", activa: true, mostrarTitulo: false, segundos: 0 },
  { id: "base-tres-leches", titulo: "Torta tres leches ($1,50)", url: "./laminas/4d_Torta_Tres_Leches.png", activa: true, mostrarTitulo: false, segundos: 0 },
  { id: "base-cafe-solo", titulo: "Café de la casa", url: "./laminas/4b_Solo_Cafe.png", activa: true, mostrarTitulo: false, segundos: 0 },
  { id: "base-pos", titulo: "Postres y café", url: "./laminas/4_Postres_y_Cafe.png", activa: false, mostrarTitulo: false, segundos: 0 },
  { id: "base-caf", titulo: "Café caliente", url: "./laminas/5_Cafe_Calientes.png", activa: true, mostrarTitulo: false, segundos: 0 },
  { id: "base-cfr", titulo: "Café frío", url: "./laminas/6_Cafe_Frios.png", activa: true, mostrarTitulo: false, segundos: 0 },
  { id: "base-coc", titulo: "Cócteles", url: "./laminas/7_Cocteles.png", activa: false, mostrarTitulo: false, segundos: 0 },
  { id: "base-wifi", titulo: "Wi-Fi clientes", url: "./laminas/8_Wifi_Invitados.png", activa: true, mostrarTitulo: false, segundos: 0 },
];

const tvCopia = x => JSON.parse(JSON.stringify(x));
const tvNueva = (id, nombre) => ({
  id,
  nombre,
  modo: "carrusel",
  fijaId: "",
  segundos: 8,
  ajuste: "contain",
  rotacion: 0,
  tema: "oscuro",
  brillo: 100,
  turno: "auto",
  mostrarBarra: false,
  mostrarBs: false,
  mostrarIndicadores: false,
  tasaAuto: true,
  mensaje: "Pide en caja o por nuestro enlace de WhatsApp",
  laminas: tvCopia(TV_LAMINAS_BASE),
});

const tvLeer = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; } };
const tvGuardarLS = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (_) {} };
const tvSlug = t => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 28) || "lamina";

const tvPantallasDefecto = () => [
  tvNueva("tv1", "TV 1 · Mostrador"),
];

const tvBorradorIni = tvLeer("pa.tv.borrador", null);
const tvRemotoIni = tvLeer("pa.tv.remoto", null);
let tvState = {
  cargado: false,
  cargando: false,
  intentado: false,
  tieneLocal: !!(tvBorradorIni || tvRemotoIni),
  subiendo: false,
  publicando: false,
  puedeEditar: null,
  error: "",
  vista: "lista", // "lista" (tarjetas de TVs) | "detalle" (configurar la elegida)
  selId: tvLeer("pa.tv.sel", "tv1"),
  publicadoTxt: tvRemotoIni ? JSON.stringify(tvNormalizarCfg(tvRemotoIni).pantallas) : "",
  cfg: tvBorradorIni || tvRemotoIni || {
    v: 1,
    actualizado: 0,
    recarga: 1,
    tasa: 0,
    pantallas: tvPantallasDefecto(),
  },
};

function tvNormalizarCfg(c) {
  const base = (c && typeof c === "object") ? c : {};
  const lista = Array.isArray(base.pantallas) ? base.pantallas : tvPantallasDefecto();
  return {
    v: 1,
    actualizado: +base.actualizado || 0,
    recarga: +base.recarga || 1,
    tasa: +base.tasa || 0,
    pantallas: lista.map((p, i) => ({
      ...tvNueva(p?.id || ("tv" + (i + 1)), p?.nombre || ("TV " + (i + 1))),
      ...(p || {}),
      mostrarIndicadores: !!p?.mostrarIndicadores,
      laminas: Array.isArray(p?.laminas) ? p.laminas.filter(Boolean).map(l => ({
        id: l.id || ("l-" + Math.random().toString(36).slice(2, 7)),
        titulo: String(l.titulo || ""),
        url: String(l.url || ""),
        activa: l.activa !== false,
        mostrarTitulo: !!l.mostrarTitulo,
        segundos: +l.segundos || 0,
      })) : [],
    })),
  };
}
tvState.cfg = tvNormalizarCfg(tvState.cfg);

function tvActual() {
  if (!tvState.cfg.pantallas.length) { tvState.selId = ""; return null; }
  const p = tvState.cfg.pantallas.find(x => x.id === tvState.selId) || tvState.cfg.pantallas[0];
  tvState.selId = p.id;
  return p;
}
function tvEsAdmin() {
  return typeof esAdmin === "function" && esAdmin() && tvState.puedeEditar !== false;
}
function tvCambiosPendientes() {
  if (!tvState.publicadoTxt) return true;
  return JSON.stringify(tvState.cfg.pantallas) !== tvState.publicadoTxt;
}
function tvEstaPublicada(id) {
  if (!tvState.publicadoTxt) return false;
  try { return JSON.parse(tvState.publicadoTxt).some(p => p && p.id === id); } catch (_) { return false; }
}
function tvGuardarBorrador() {
  if (tvState.publicadoTxt && !tvCambiosPendientes()) {
    try { localStorage.removeItem("pa.tv.borrador"); } catch (_) {}
  } else {
    tvGuardarLS("pa.tv.borrador", tvState.cfg);
  }
}
function tvUrlPublica(id) {
  const base = new URL("../pantalla/", location.href).href;
  return id && id !== "tv1" ? `${base}?tv=${encodeURIComponent(id)}` : base;
}
function tvUrlImagenPreview(u) {
  if (!u) return "";
  if (u.startsWith("./laminas/")) return `../pantalla/${u.slice(2)}?r=${Number(tvState?.cfg?.recarga) || 0}&a=${Number(tvState?.cfg?.actualizado) || 0}`;
  if (u.startsWith("/storage/v1/object/public/")) return `${typeof SB_URL !== "undefined" && SB_URL ? SB_URL : ""}${u}`;
  return u;
}

async function tvCargar(forzar) {
  if (tvState.cargando) return;
  if (typeof esAdmin === "function" && !esAdmin()) {
    tvState.puedeEditar = false;
    tvState.intentado = true;
    tvState.cargando = false;
    return;
  }
  tvState.cargando = true;
  tvState.intentado = true;
  tvState.error = "";
  try {
    const ses = await sesionViva().catch(() => null);
    if (ses && ses.access_token) {
      const ra = await fetch(`${SB_URL}/rest/v1/rpc/es_admin`, {
        method: "POST",
        headers: { apikey: SB_KEY, authorization: "Bearer " + ses.access_token, "content-type": "application/json" },
        body: "{}",
      });
      if (ra.ok) tvState.puedeEditar = (await ra.json()) === true;
    }
    const r = await fetch(`${SB_URL}/storage/v1/object/public/menu/pantalla.json?v=${Date.now()}`, { cache: "no-store" });
    if (r.ok) {
      const rem = tvNormalizarCfg(await r.json());
      const remTxt = JSON.stringify(rem.pantallas);
      const borrador = tvLeer("pa.tv.borrador", null);
      const borradorViejo = !borrador || (+rem.actualizado || 0) > (+borrador.actualizado || 0);
      tvState.publicadoTxt = remTxt;
      tvGuardarLS("pa.tv.remoto", rem);
      if (forzar || borradorViejo) {
        tvState.cfg = rem;
        tvGuardarBorrador();
      }
    } else if (r.status === 404 || r.status === 400) {
      tvState.publicadoTxt = "";
    }
    tvState.cargado = true;
    tvState.tieneLocal = true;
  } catch (e) {
    tvState.error = "No se pudo consultar la configuración actual en la nube.";
  } finally {
    tvState.cargando = false;
    tvState.tieneLocal = true;
    if (typeof tab !== "undefined" && tab === "pantallas") pintar();
  }
}

async function tvSubirBucket(ruta, cuerpo, tipo) {
  if (!tvEsAdmin()) throw new Error("Solo Administración puede modificar las pantallas TV.");
  const ses = await sesionViva();
  if (!ses) throw new Error("Vuelve a entrar con tu usuario.");
  const r = await fetch(`${SB_URL}/storage/v1/object/menu/${ruta}`, {
    method: "POST",
    headers: {
      apikey: SB_KEY,
      authorization: "Bearer " + ses.access_token,
      "content-type": tipo,
      "x-upsert": "true",
      "cache-control": "max-age=30",
    },
    body: cuerpo,
  });
  if (!r.ok) {
    const d = await r.json().catch(() => ({}));
    const msg = d.message || d.error || "";
    throw new Error(/row-level|Unauthorized|403/i.test(msg + r.status) ? "Solo Administración puede publicar cambios en las pantallas TV." : (msg || "No se pudo subir (" + r.status + ")."));
  }
  if ((typeof ES_LOCAL !== "undefined" && ES_LOCAL) || (typeof SB_URL !== "undefined" && SB_URL === location.origin)) {
    return `/storage/v1/object/public/menu/${ruta}`;
  }
  return `${SB_URL}/storage/v1/object/public/menu/${ruta}`;
}

function tvAchicarImagen(archivo) {
  return new Promise((ok, mal) => {
    const esPng = /png|webp/i.test(archivo?.type || "");
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1920 / Math.max(img.width, img.height));
      const cv = document.createElement("canvas");
      cv.width = Math.max(1, Math.round(img.width * k));
      cv.height = Math.max(1, Math.round(img.height * k));
      cv.getContext("2d").drawImage(img, 0, 0, cv.width, cv.height);
      URL.revokeObjectURL(img.src);
      const tipoOut = esPng ? "image/png" : "image/jpeg";
      cv.toBlob(b => b ? ok(b) : mal(new Error("No se pudo procesar la imagen.")), tipoOut, 0.86);
    };
    img.onerror = () => { URL.revokeObjectURL(img.src); mal(new Error("El archivo seleccionado no es una imagen válida.")); };
    img.src = URL.createObjectURL(archivo);
  });
}

async function tvPublicar(recargarTv) {
  if (!tvEsAdmin()) {
    toast("Solo Administración puede controlar las pantallas TV.");
    return;
  }
  if (tvState.publicando) return;
  tvState.publicando = true;
  tvState.error = "";
  pintar();
  try {
    tvState.cfg.actualizado = Date.now();
    tvState.cfg.tasa = typeof tasaHoy === "function" ? tasaHoy() : 0;
    if (recargarTv) tvState.cfg.recarga = (tvState.cfg.recarga || 1) + 1;
    await tvSubirBucket("pantalla.json", JSON.stringify(tvState.cfg), "application/json");
    tvState.publicadoTxt = JSON.stringify(tvState.cfg.pantallas);
    tvState.tieneLocal = true;
    tvGuardarLS("pa.tv.remoto", tvState.cfg);
    tvGuardarBorrador();
    toast(recargarTv ? "Publicado y recarga enviada al Google TV." : "Publicado. El Google TV se actualiza solo en segundos.");
  } catch (e) {
    tvState.error = e.message;
    toast(e.message);
  } finally {
    tvState.publicando = false;
    pintar();
  }
}

async function tvSubirLaminas(archivos) {
  if (!tvEsAdmin()) {
    toast("Solo Administración puede controlar las pantallas TV.");
    return;
  }
  if (!archivos || !archivos.length) return;
  tvState.subiendo = true;
  tvState.error = "";
  pintar();
  const tv = tvActual();
  if (!tv) return;
  let subidas = 0;
  try {
    for (const f of archivos) {
      const nombreBase = (f.name || "imagen").replace(/\.[^.]+$/, "");
      const blob = await tvAchicarImagen(f);
      const mimeOut = /png/i.test(blob.type || "") ? "image/png" : /webp/i.test(blob.type || "") ? "image/webp" : "image/jpeg";
      const extOut = mimeOut === "image/png" ? "png" : mimeOut === "image/webp" ? "webp" : "jpg";
      const ruta = `pantallas/${tvSlug(nombreBase)}-${Date.now()}-${Math.random().toString(36).slice(2, 5)}.${extOut}`;
      const url = await tvSubirBucket(ruta, blob, mimeOut);
      tv.laminas.push({
        id: "l-" + Math.random().toString(36).slice(2, 8),
        titulo: nombreBase.replace(/[_-]+/g, " ").trim().slice(0, 50) || "Promo",
        url,
        activa: true,
        mostrarTitulo: false,
        segundos: 0,
      });
      subidas++;
      tvGuardarBorrador();
    }
    toast(subidas === 1 ? "Imagen subida. Toca \"Publicar en TV\" para mostrarla." : `${subidas} imágenes subidas. Toca "Publicar en TV".`);
  } catch (e) {
    tvState.error = e.message;
    toast(e.message);
  } finally {
    tvState.subiendo = false;
    pintar();
  }
}

function tvPreviewHTML(tv, compacta) {
  const vertical = tv.rotacion === 90 || tv.rotacion === 270;
  const fija = tv.fijaId ? tv.laminas.find(l => l.id === tv.fijaId) : null;
  const primera = fija || tv.laminas.find(l => l.activa !== false);
  const brillo = Math.min(100, Math.max(40, +tv.brillo || 100));
  const temaClaro = tv.tema === "amarillo";
  const ratio = compacta ? "aspect-ratio:16/9" : (vertical ? "aspect-ratio:9/16;max-width:230px;margin:0 auto" : "aspect-ratio:16/9");
  let cuerpo = "";
  if (tv.modo === "menu" || (!primera && tv.modo === "mixto")) {
    cuerpo = `<div style="padding:12px;display:grid;gap:6px;align-content:start;height:100%;background:${temaClaro ? "#FFFBEF" : "#141310"};color:${temaClaro ? "#1A1A1A" : "#F6F1E3"}">
      <b style="font-family:var(--display);color:${temaClaro ? "#1A1A1A" : "#F2B705"}">Menú en vivo (${tv.turno === "dia" ? "Día" : tv.turno === "noche" ? "Noche" : "Auto"})</b>
      <span style="font-size:.82rem;opacity:.8">Muestra productos activos del enlace${tv.mostrarBs ? " + precios en Bs" : ""}.</span>
    </div>`;
  } else if (primera) {
    cuerpo = `<img src="${esc(tvUrlImagenPreview(primera.url))}" alt="" style="width:100%;height:100%;object-fit:${tv.ajuste === "cover" ? "cover" : "contain"};display:block;background:#0D0C0A">`;
  } else {
    cuerpo = `<div style="display:grid;place-items:center;height:100%;padding:16px;text-align:center;color:#B4AE9E;background:#141310">No hay imágenes activas.</div>`;
  }
  return `<div class="tvPrev" style="${ratio};filter:brightness(${brillo}%)">
    ${tv.mostrarBarra ? `<div class="tvPrevBar"><span>Pa'l Antojo</span><span>${esc((tv.mensaje || "").slice(0, 34))}</span></div>` : ""}
    <div class="tvPrevBody">${cuerpo}</div>
  </div>`;
}

function tvCardResumenHTML(tv, dis, soloLectura) {
  const modoTxt = tv.modo === "menu" ? "Menú en vivo" : tv.modo === "mixto" ? "Mixto" : "Carrusel";
  const rotTxt = +tv.rotacion ? `${tv.rotacion}°` : "Horizontal";
  const activas = tv.laminas.filter(l => l.activa !== false).length;
  const fija = tv.fijaId ? tv.laminas.find(l => l.id === tv.fijaId) : null;
  const urlTv = tvUrlPublica(tv.id);

  return `<article class="card tvCard">
    <div class="tvCardClick" role="button" tabindex="0" data-tv="abrirTv" data-id="${esc(tv.id)}">
      ${tvPreviewHTML(tv, true)}
      <div class="tvCardInfo">
        <div class="tvCardHead">
          <h3>${esc(tv.nombre || tv.id)}</h3>
          <span class="tvChip">${esc(modoTxt)}</span>
        </div>
        <p class="note">${fija ? `Fija: ${esc(fija.titulo || "Imagen")}` : `${activas} de ${tv.laminas.length} láminas activas`} · ${+tv.segundos || 8} s · ${rotTxt}</p>
        <code class="tvMiniUrl">${esc(urlTv.replace(/^https?:\/\//, ""))}</code>
      </div>
    </div>
    <div class="acts tvCardActs">
      <button type="button" class="btn brand" data-tv="abrirTv" data-id="${esc(tv.id)}">Configurar</button>
      <button type="button" class="btn ghost" data-tv="copiarUrlId" data-id="${esc(tv.id)}">Copiar enlace</button>
      <a class="btn ghost" href="${esc(urlTv)}" target="_blank" rel="noopener">Abrir ↗</a>
      ${!soloLectura ? `<button type="button" class="btn link" data-tv="borrarTvId" data-id="${esc(tv.id)}"${dis}>Eliminar</button>` : ""}
    </div>
  </article>`;
}

function tvListaHTML(pend, soloLectura, dis) {
  return `<section class="card tvTop">
    <div class="tvTopRow">
      <div>
        <h3>Tus televisores (${tvState.cfg.pantallas.length})</h3>
        <p class="hint">Toca una tarjeta para cambiar sus imágenes, tiempo, orientación o menú en vivo.</p>
      </div>
      <div class="acts">
        <button type="button" class="btn ghost" data-tv="nuevaTv"${dis}>+ Agregar TV</button>
        <button type="button" class="btn ghost" data-tv="recargarNube">↻ Sincronizar</button>
        <button type="button" class="btn brand" data-tv="publicar"${dis}>${tvState.publicando ? "Publicando…" : pend ? "Publicar en TV" : "Publicado ✓"}</button>
      </div>
    </div>
    <p class="hint">${pend ? "Tienes cambios sin publicar en las pantallas." : "Todas las pantallas tienen esta configuración publicada."}</p>
    <details class="tvGuia">
      <summary>¿Cómo ponerlo en la 2.ª Google TV (sin estar en la misma red)?</summary>
      <p class="hint">Todo funciona por internet (no necesita red local):<br>
      1) En la <b>tablet</b>, toca <b>+ Agregar TV</b> (si aún no está creada la TV 2) y luego <b>Publicar en TV</b>.<br>
      2) En el Google TV instala <b>TV Bro</b> (o <b>Fully Kiosk Browser</b> si quieres que arranque solo).<br>
      3) Usa <b>Copiar enlace</b> aquí y pégalo directo en la barra del TV con el teclado de la app <b>Google TV</b> desde tu teléfono o tablet (sin teclear con las flechas), luego guárdalo en marcadores.<br>
      4) Todo cambio que publiques aquí sale solo en ~15 segundos.</p>
    </details>
  </section>
  ${tvState.cfg.pantallas.length ? `<div class="tvCards">
    ${tvState.cfg.pantallas.map(tv => tvCardResumenHTML(tv, dis, soloLectura)).join("")}
  </div>` : `<section class="card"><p class="note">No hay televisores registrados. Toca <b>+ Agregar TV</b> cuando quieras crear uno.</p></section>`}`;
}

function tvDetalleHTML(tv, pend, soloLectura, dis) {
  const urlTv = tvUrlPublica(tv.id);
  return `<section class="card tvTop">
    <div class="tvTopRow">
      <div class="acts">
        <button type="button" class="btn ghost" data-tv="volverLista">← Volver a las TV</button>
        <h3 style="align-self:center">${esc(tv.nombre || tv.id)}</h3>
      </div>
      <div class="acts">
        <button type="button" class="btn ghost" data-tv="recargarNube">↻ Sincronizar</button>
        <button type="button" class="btn brand" data-tv="publicar"${dis}>${tvState.publicando ? "Publicando…" : pend ? "Publicar en TV" : "Publicado ✓"}</button>
      </div>
    </div>
    <div class="tvUrlBox">
      <div>
        <span class="note">Enlace para abrir en este Google TV:</span>
        <code id="tvUrlTxt">${esc(urlTv)}</code>
      </div>
      <div class="acts">
        <button type="button" class="btn ghost" data-tv="copiarUrl">Copiar enlace</button>
        <a class="btn ghost" href="${esc(urlTv)}" target="_blank" rel="noopener">Abrir vista TV ↗</a>
        <button type="button" class="btn ghost" data-tv="forzarRecarga"${dis}>Reiniciar vista en TV</button>
      </div>
    </div>
    ${tvState.cargado && !tvEstaPublicada(tv.id)
      ? `<p class="msg w">Esta pantalla aún no existe en la nube: toca <b>Publicar en TV</b> arriba antes de abrir este enlace en el televisor.</p>`
      : `<p class="hint">${pend ? "Tienes cambios sin publicar en el televisor." : "El televisor ya tiene esta configuración publicada."}</p>`}
  </section>

  <div class="tvGrid">
    <section class="card">
      <h3>Ajustes de ${esc(tv.nombre)}</h3>
      <div class="fields">
        <label>Nombre de la pantalla<input data-tvf="nombre" value="${esc(tv.nombre)}" maxlength="40"${dis}></label>
        <label>Qué muestra el TV
          <select data-tvf="modo"${dis}>
            <option value="carrusel"${tv.modo === "carrusel" ? " selected" : ""}>Imágenes (Carrusel)</option>
            <option value="menu"${tv.modo === "menu" ? " selected" : ""}>Menú en vivo (precios del enlace)</option>
            <option value="mixto"${tv.modo === "mixto" ? " selected" : ""}>Mixto (Imágenes + Menú en vivo)</option>
          </select>
        </label>
        <label>Segundos por imagen<input type="number" min="3" max="120" data-tvf="segundos" value="${+tv.segundos || 8}"${dis}></label>
        <label>Encaje de las imágenes
          <select data-tvf="ajuste"${dis}>
            <option value="contain"${tv.ajuste !== "cover" ? " selected" : ""}>Completa sin recortar (recomendado)</option>
            <option value="cover"${tv.ajuste === "cover" ? " selected" : ""}>Llenar toda la pantalla</option>
          </select>
        </label>
        <label>Orientación del televisor
          <select data-tvf="rotacion"${dis}>
            <option value="0"${+tv.rotacion === 0 ? " selected" : ""}>0° Horizontal normal</option>
            <option value="90"${+tv.rotacion === 90 ? " selected" : ""}>90° Vertical (girado a la derecha)</option>
            <option value="180"${+tv.rotacion === 180 ? " selected" : ""}>180° Horizontal invertido</option>
            <option value="270"${+tv.rotacion === 270 ? " selected" : ""}>270° Vertical (girado a la izquierda)</option>
          </select>
        </label>
        <label>Tema del menú en vivo
          <select data-tvf="tema"${dis}>
            <option value="oscuro"${tv.tema !== "amarillo" ? " selected" : ""}>Oscuro (negro y amarillo)</option>
            <option value="amarillo"${tv.tema === "amarillo" ? " selected" : ""}>Claro (fondo crema)</option>
          </select>
        </label>
        <label>Turno del menú en vivo
          <select data-tvf="turno"${dis}>
            <option value="auto"${tv.turno === "auto" ? " selected" : ""}>Automático (Día 6am-3pm / Noche)</option>
            <option value="dia"${tv.turno === "dia" ? " selected" : ""}>Solo menú de Día</option>
            <option value="noche"${tv.turno === "noche" ? " selected" : ""}>Solo menú de Noche</option>
          </select>
        </label>
        <label>Brillo visual (<span id="tvBrilloVal">${+tv.brillo || 100}%</span>)
          <input type="range" min="40" max="100" step="5" data-tvf="brillo" value="${+tv.brillo || 100}"${dis}>
        </label>
      </div>
      <label class="chk"><input type="checkbox" data-tvf="mostrarBarra"${tv.mostrarBarra ? " checked" : ""}${dis}> Mostrar barra superior (marca, reloj y mensaje)</label>
      ${tv.mostrarBarra ? `<div class="fields"><label class="ancho">Mensaje en la barra superior<input data-tvf="mensaje" value="${esc(tv.mensaje || "")}" maxlength="90"${dis}></label></div>` : ""}
      <label class="chk"><input type="checkbox" data-tvf="mostrarBs"${tv.mostrarBs ? " checked" : ""}${dis}> Mostrar precios también en Bs (en Menú en vivo)</label>
      <label class="chk"><input type="checkbox" data-tvf="mostrarIndicadores"${tv.mostrarIndicadores ? " checked" : ""}${dis}> Mostrar puntitos de avance arriba (útil si subes fotos propias sin puntos)</label>
      ${!soloLectura ? `<div class="acts"><button type="button" class="btn link" data-tv="borrarTv"${dis}>Eliminar esta TV</button></div>` : ""}
    </section>

    <section class="card">
      <h3>Vista previa</h3>
      ${tvPreviewHTML(tv, false)}
      ${tv.fijaId ? `<div class="msg w" style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
        <span>Hay una imagen fija en pantalla.</span>
        <button type="button" class="btn ghost" data-tv="soltarFija"${dis}>Volver al carrusel</button>
      </div>` : ""}
    </section>
  </div>

  <section class="card">
    <div class="tvTopRow">
      <div>
        <h3>Imágenes / Láminas del televisor (${tv.laminas.length})</h3>
        <p class="hint">Activa, oculta, ordena o sube nuevas imágenes desde tu teléfono o PC.</p>
      </div>
      <div class="acts">
        <label class="btn brand${tvState.subiendo || soloLectura ? " disabled" : ""}">
          ${tvState.subiendo ? "Subiendo…" : "+ Subir imagen"}
          <input type="file" id="tvSubirInput" accept="image/*" multiple hidden${soloLectura || tvState.subiendo ? " disabled" : ""}>
        </label>
        <button type="button" class="btn ghost" data-tv="cargarBase"${dis}>Agregar láminas del mostrador</button>
      </div>
    </div>

    ${tv.laminas.length ? `<div class="tvLaminas">
      ${tv.laminas.map((l, i) => {
        const esFija = tv.fijaId === l.id;
        return `<article class="tvLam${l.activa === false ? " off" : ""}${esFija ? " fija" : ""}">
          <div class="tvThumb"><img src="${esc(tvUrlImagenPreview(l.url))}" alt="${esc(l.titulo)}"></div>
          <div class="tvLamInfo">
            <div class="fields">
              <label>Nombre<input data-tvl="titulo" data-i="${i}" value="${esc(l.titulo)}" maxlength="50"${dis}></label>
              <label>Segundos (0 = general)<input type="number" min="0" max="120" data-tvl="segundos" data-i="${i}" value="${+l.segundos || 0}"${dis}></label>
            </div>
            <div class="tvLamChecks">
              <label class="chk"><input type="checkbox" data-tvl="activa" data-i="${i}"${l.activa !== false ? " checked" : ""}${dis}> Activa</label>
              <label class="chk"><input type="checkbox" data-tvl="mostrarTitulo" data-i="${i}"${l.mostrarTitulo ? " checked" : ""}${dis}> Mostrar título encima</label>
            </div>
            <div class="acts">
              <button type="button" class="btn ${esFija ? "brand" : "ghost"}" data-tv="fijar" data-i="${i}"${dis}>${esFija ? "Fija en TV ✓" : "Fijar sola"}</button>
              <button type="button" class="btn ghost" data-tv="subirOrd" data-i="${i}"${i === 0 || soloLectura ? " disabled" : ""}>▲</button>
              <button type="button" class="btn ghost" data-tv="bajarOrd" data-i="${i}"${i === tv.laminas.length - 1 || soloLectura ? " disabled" : ""}>▼</button>
              <button type="button" class="btn link" data-tv="quitarLam" data-i="${i}"${dis}>Quitar</button>
            </div>
          </div>
        </article>`;
      }).join("")}
    </div>` : `<p class="note">Todavía no hay imágenes en esta pantalla. Sube una imagen o toca "Agregar láminas del mostrador".</p>`}
  </section>`;
}

function pPantallas() {
  const esAdm = typeof esAdmin === "function" && esAdmin();
  if (!esAdm) {
    return `<div class="tvMod"><section class="card"><h3>Pantallas TV</h3><p class="msg w">Este módulo es exclusivo de Administración. Solo el administrador decide qué se muestra en el televisor.</p></section></div>`;
  }
  if (!tvState.intentado && navigator.onLine && (!tvState.cargado || (tvState.puedeEditar === null && LS.get("pa.admin.ses", null))) && !tvState.cargando) {
    setTimeout(() => tvCargar(false), 0);
  }
  if (!tvState.tieneLocal && !tvState.cargado && navigator.onLine) {
    return `<div class="tvMod"><section class="card"><p class="note">Cargando pantallas registradas…</p></section></div>`;
  }
  const tv = tvActual();
  if (!tv && tvState.vista === "detalle") tvState.vista = "lista";
  const pend = tvCambiosPendientes();
  const soloLectura = tvState.puedeEditar === false;
  const dis = soloLectura || tvState.publicando ? " disabled" : "";

  return `<div class="tvMod">
    ${soloLectura ? `<p class="msg w">Solo Administración puede publicar cambios en las pantallas TV.</p>` : ""}
    ${!navigator.onLine ? `<p class="msg w">Sin internet: mostrando la configuración guardada en este equipo. Publica al recuperar conexión.</p>` : ""}
    ${tvState.error && navigator.onLine ? `<p class="msg bad">${esc(tvState.error)}</p>` : ""}
    ${tvState.vista === "detalle" ? tvDetalleHTML(tv, pend, soloLectura, dis) : tvListaHTML(pend, soloLectura, dis)}
    ${pend && !soloLectura ? `<div class="tvPubBar">
      <span>Tienes cambios sin enviar al televisor</span>
      <div class="acts">
        <button type="button" class="btn ghost" data-tv="descartarBorrador"${dis}>Descartar</button>
        <button type="button" class="btn brand" data-tv="publicar"${dis}>${tvState.publicando ? "Publicando…" : "Publicar en TV"}</button>
      </div>
    </div>` : ""}
  </div>`;
}

document.addEventListener("click", async e => {
  if (typeof tab === "undefined" || tab !== "pantallas") return;
  const b = e.target.closest("#main [data-tv]");
  if (!b) return;
  const a = b.dataset.tv;
  const i = +b.dataset.i;
  const tv = tvActual();

  if (a === "abrirTv") {
    const idSel = b.dataset.id || (tv && tv.id);
    if (!idSel) return;
    tvState.selId = idSel;
    tvState.vista = "detalle";
    tvGuardarLS("pa.tv.sel", tvState.selId);
    pintar();
    window.scrollTo(0, 0);
    return;
  }
  if (a === "volverLista") {
    tvState.vista = "lista";
    pintar();
    window.scrollTo(0, 0);
    return;
  }
  if (a === "copiarUrl" || a === "copiarUrlId") {
    const idUrl = a === "copiarUrlId" ? (b.dataset.id || (tv && tv.id)) : (tv && tv.id);
    if (!idUrl) return;
    const url = tvUrlPublica(idUrl);
    try { await navigator.clipboard.writeText(url); toast("Enlace del Google TV copiado."); }
    catch (_) { prompt("Copia el enlace para el Google TV:", url); }
    return;
  }
  if (a === "recargarNube") {
    if (tvCambiosPendientes() && !confirm("Tienes cambios sin publicar en este equipo. ¿Descartarlos y cargar lo que está actualmente en el TV?")) return;
    await tvCargar(true);
    if (!tvState.error) toast("Configuración cargada desde el televisor.");
    return;
  }
  if (a === "descartarBorrador") {
    if (!confirm("¿Descartar los cambios sin publicar y volver a lo que está en el TV?")) return;
    try { localStorage.removeItem("pa.tv.borrador"); } catch (_) {}
    await tvCargar(true);
    if (!tvState.error) toast("Cambios descartados.");
    return;
  }

  if (!tvEsAdmin()) { toast("Solo Administración puede modificar las pantallas TV."); return; }
  if (a === "publicar") { await tvPublicar(false); return; }
  if (a === "forzarRecarga") { await tvPublicar(true); return; }

  if (a === "nuevaTv") {
    let numTv = tvState.cfg.pantallas.length + 1;
    let id = "tv" + numTv;
    while (tvState.cfg.pantallas.some(x => x.id === id)) {
      numTv++;
      id = "tv" + numTv;
    }
    const nombre = id === "tv2" ? "TV 2 · Sala de estar" : `TV ${numTv}`;
    tvState.cfg.pantallas.push(tvNueva(id, nombre));
    tvState.selId = id;
    tvGuardarLS("pa.tv.sel", id);
    tvGuardarBorrador();
    toast(`${nombre} agregada. Toca su tarjeta para configurarla o pulsa Publicar en TV.`);
  } else if (a === "borrarTv" || a === "borrarTvId") {
    const obj = a === "borrarTvId" ? tvState.cfg.pantallas.find(x => x.id === b.dataset.id) : tv;
    if (!obj) return;
    if (!confirm(`¿Eliminar "${obj.nombre || obj.id}" definitivamente?`)) return;
    tvState.cfg.pantallas = tvState.cfg.pantallas.filter(x => x.id !== obj.id);
    tvState.selId = tvState.cfg.pantallas[0]?.id || "";
    tvState.vista = "lista";
    tvGuardarLS("pa.tv.sel", tvState.selId);
    tvGuardarBorrador();
    pintar();
    if (navigator.onLine) {
      await tvPublicar(false);
    } else {
      toast("TV eliminada en este equipo. Se publicará al volver el internet.");
    }
    return;
  } else if (!tv) {
    return;
  } else if (a === "cargarBase") {
    const existentes = new Set(tv.laminas.map(l => l.url));
    let n = 0;
    TV_LAMINAS_BASE.forEach(l => {
      if (!existentes.has(l.url)) { tv.laminas.push(tvCopia(l)); n++; }
    });
    tvGuardarBorrador();
    toast(n ? `Se agregaron ${n} láminas del mostrador.` : `Las ${TV_LAMINAS_BASE.length} láminas del mostrador ya estaban en la lista.`);
  } else if (a === "fijar") {
    const l = tv.laminas[i];
    if (l) tv.fijaId = tv.fijaId === l.id ? "" : l.id;
    tvGuardarBorrador();
  } else if (a === "soltarFija") {
    tv.fijaId = "";
    tvGuardarBorrador();
  } else if (a === "subirOrd" && i > 0) {
    const [x] = tv.laminas.splice(i, 1);
    tv.laminas.splice(i - 1, 0, x);
    tvGuardarBorrador();
  } else if (a === "bajarOrd" && i < tv.laminas.length - 1) {
    const [x] = tv.laminas.splice(i, 1);
    tv.laminas.splice(i + 1, 0, x);
    tvGuardarBorrador();
  } else if (a === "quitarLam") {
    const l = tv.laminas[i];
    if (!l || !confirm(`¿Quitar "${l.titulo || "esta imagen"}" de la pantalla?`)) return;
    if (tv.fijaId === l.id) tv.fijaId = "";
    tv.laminas.splice(i, 1);
    tvGuardarBorrador();
  }
  pintar();
});

document.addEventListener("input", e => {
  if (typeof tab === "undefined" || tab !== "pantallas") return;
  if (!tvEsAdmin()) return;
  const el = e.target;
  if (!el.closest || !el.closest("#main")) return;
  const tv = tvActual();
  if (!tv) return;

  if (el.dataset.tvf) {
    const k = el.dataset.tvf;
    if (k === "brillo") {
      tv.brillo = Math.min(100, Math.max(40, +el.value || 100));
      const lbl = $("#tvBrilloVal");
      if (lbl) lbl.textContent = tv.brillo + "%";
      const prev = $(".tvPrev");
      if (prev) prev.style.filter = `brightness(${tv.brillo}%)`;
      tvGuardarBorrador();
      return;
    }
    if (el.type === "checkbox") { tv[k] = el.checked; tvGuardarBorrador(); pintar(); }
    else if (el.tagName !== "SELECT") {
      if (k === "segundos") { const v = Math.min(120, Math.max(3, Math.round(+el.value) || 8)); tv.segundos = v; }
      else if (k === "rotacion") tv.rotacion = [0, 90, 180, 270].includes(+el.value) ? +el.value : 0;
      else tv[k] = el.value;
      tvGuardarBorrador();
    }
  } else if (el.dataset.tvl) {
    const l = tv.laminas[+el.dataset.i];
    if (!l) return;
    const k = el.dataset.tvl;
    l[k] = el.type === "checkbox" ? el.checked : k === "segundos" ? Math.min(120, Math.max(0, Math.round(+el.value) || 0)) : el.value;
    tvGuardarBorrador();
    if (el.type === "checkbox") pintar();
  }
});

document.addEventListener("change", e => {
  if (typeof tab === "undefined" || tab !== "pantallas") return;
  const el = e.target;
  if (el.dataset?.tvf === "segundos") { const tv = tvActual(); if (tv) el.value = String(tv.segundos); }
  if (el.dataset?.tvl === "segundos") { const l = tvActual()?.laminas[+el.dataset.i]; if (l) el.value = String(l.segundos); }
});

document.addEventListener("keydown", e => {
  if (typeof tab === "undefined" || tab !== "pantallas") return;
  if (e.key !== "Enter" && e.key !== " ") return;
  const card = e.target.closest && e.target.closest("#main .tvCardClick[data-tv]");
  if (!card) return;
  e.preventDefault();
  card.click();
});

document.addEventListener("change", async e => {
  if (typeof tab === "undefined" || tab !== "pantallas") return;
  if (!tvEsAdmin()) return;
  const el = e.target;
  if (el.id === "tvSubirInput") {
    const files = [...(el.files || [])];
    el.value = "";
    await tvSubirLaminas(files);
    return;
  }
  if (el.closest && el.closest("#main") && el.tagName === "SELECT" && el.dataset.tvf) {
    const tv = tvActual();
    if (!tv) return;
    const k = el.dataset.tvf;
    tv[k] = k === "rotacion" ? (+el.value || 0) : el.value;
    tvGuardarBorrador();
    pintar();
  }
});

document.head.insertAdjacentHTML("beforeend", `<style>
.tvMod { display: grid; gap: 14px; }
.tvTop { display: grid; gap: 10px; }
.tvTopRow { display: flex; flex-wrap: wrap; gap: 10px 14px; align-items: end; justify-content: space-between; }
.tvCards { display: grid; gap: 14px; grid-template-columns: repeat(auto-fill, minmax(min(100%, 300px), 1fr)); align-items: start; }
.tvCard { display: grid; gap: 10px; padding: 12px; }
.tvCardClick { display: grid; gap: 10px; text-align: left; background: none; border: 0; padding: 0; color: inherit; font: inherit; cursor: pointer; width: 100%; min-width: 0; }
.tvCardClick:hover h3 { text-decoration: underline; }
.tvCardInfo { display: grid; gap: 4px; min-width: 0; }
.tvCardHead { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
.tvCardHead h3 { margin: 0; }
.tvChip { background: var(--warnbg); color: var(--fg); border-radius: 999px; padding: 2px 10px; font: 800 .76rem var(--body); white-space: nowrap; }
.tvMiniUrl { display: block; font-size: .78rem; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tvCardActs { margin-top: 2px; }
.tvUrlBox { display: flex; flex-wrap: wrap; gap: 8px 14px; align-items: center; justify-content: space-between; background: var(--bg); border: 1px solid var(--line); border-radius: 12px; padding: 10px 12px; }
.tvUrlBox code { display: block; font-weight: 800; font-size: .88rem; word-break: break-all; margin-top: 2px; }
.tvGuia summary { cursor: pointer; font-weight: 800; font-size: .9rem; }
.tvGuia p { margin-top: 6px; }
.tvGrid { display: grid; gap: 14px; grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); align-items: start; }
.tvPrev { width: 100%; border-radius: 14px; overflow: hidden; border: 2px solid var(--line); display: flex; flex-direction: column; background: #0D0C0A; }
.tvPrevBar { display: flex; justify-content: space-between; gap: 8px; padding: 6px 10px; background: #1A1A1A; color: #F2B705; font: 700 .78rem var(--display); border-bottom: 2px solid #F2B705; flex: none; }
.tvPrevBar span:last-child { color: #F6F1E3; font-family: var(--body); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tvPrevBody { width: 100%; flex: 1; min-height: 0; overflow: hidden; }
.tvPrevBody > div { height: 100%; }
.tvMod input[type="range"] { border: 0; padding: 6px 0; background: transparent; accent-color: var(--brand); }
.tvLaminas { display: grid; gap: 10px; }
.tvLam { display: grid; grid-template-columns: 140px minmax(0, 1fr); gap: 12px; align-items: start; background: var(--bg); border: 1.5px solid var(--line); border-radius: 14px; padding: 10px; }
.tvLam.off { opacity: .6; }
.tvLam.fija { border-color: var(--brand); box-shadow: 0 0 0 2px var(--brand); }
.tvThumb { aspect-ratio: 16/9; border-radius: 10px; overflow: hidden; background: #141310; }
.tvThumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.tvLamInfo { display: grid; gap: 8px; }
.tvLamChecks { display: flex; flex-wrap: wrap; gap: 8px 16px; }
.tvPubBar { position: sticky; bottom: 10px; z-index: 8; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 14px; border-radius: 14px; background: var(--surface); border: 2px solid var(--brand); box-shadow: 0 10px 28px rgba(0,0,0,.22); font-weight: 800; }
.btn.disabled { opacity: .45; pointer-events: none; }
@media (max-width: 560px) { .tvLam { grid-template-columns: 1fr; } }
</style>`);
