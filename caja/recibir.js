// Módulo Recibir: borrador de pedido, capture fijo en pantalla, verificación de pago móvil, pegado y compartir Android
"use strict";

let verAgregar = false;
const recIco = k => (typeof icono === "function" ? icono(k) : "");
let capturas = []; // URLs de imágenes solo para mirar mientras se registra (no se guardan)
let recibirPausado = false;
let capIdx = 0;
let capModo = "normal"; // "normal" | "grande" | "mini"
let verDatosPed = false;
let descartarArmado = false;
let descartarTimer = null;
let recEventosListos = false;
let recProdsCache = [];

function limpiarDescarte() {
  descartarArmado = false;
  if (descartarTimer) { clearTimeout(descartarTimer); descartarTimer = null; }
}

function recDeliveryActivo(id) {
  if (!id || typeof dlvEntrega !== "function") return null;
  const e = dlvEntrega(id);
  if (!e || !["buscando", "asignado", "en_camino", "sin_repartidor"].includes(e.estado)) return null;
  return e;
}

async function recCancelarDeliverySiActivo(id, forzarSiDelivery = false) {
  if (!id || typeof dlvRpc !== "function") return { cancelado: false, habiaRepartidor: false };
  const e = recDeliveryActivo(id);
  const ped = pedidos[id];
  const deberia = !!e || !!forzarSiDelivery || !!(ped && ped.entrega === "Delivery" && ped.mototaxi);
  if (!deberia) return { cancelado: false, habiaRepartidor: false };
  const habiaRepartidor = !!(e && (e.repartidor || e.oferta_a)) || !!(ped && ped.mototaxi);
  try {
    await dlvRpc("dlv_cancelar", { eid: id });
    if (typeof dlvTraer === "function") dlvTraer(true).catch(() => {});
    return { cancelado: true, habiaRepartidor };
  } catch (_) {
    return { cancelado: false, habiaRepartidor };
  }
}

function ejecutarDescarte(opts = {}) {
  const snap = borrador ? { modo: borrador.modo, waJid: borrador.waJid, pedido: JSON.parse(JSON.stringify(borrador.pedido)) } : null;
  limpiarDescarte();
  capturas.forEach(u => u.startsWith("blob:") && URL.revokeObjectURL(u));
  recibirPausado = false;
  borrador = null;
  capturas = [];
  capIdx = 0;
  guardarBorrador();
  limpiarCompartidos();
  pintar();
  if (snap && snap.pedido) {
    const dlvAct = recDeliveryActivo(snap.pedido.id);
    if (dlvAct) {
      recCancelarDeliverySiActivo(snap.pedido.id, true).then(res => {
        if (res.cancelado) toast(res.habiaRepartidor ? "Delivery cancelado y repartidor notificado." : "Delivery cancelado.");
      });
    }
    if (opts.avisarCliente && snap.modo === "nuevo" && window.PA_WA) {
      if (snap.pedido.id && PA_WA.marcarDescartado) PA_WA.marcarDescartado(snap.pedido.id);
      if (PA_WA.avisarCancelacion) {
        PA_WA.avisarCancelacion(snap.waJid, snap.pedido, { deliveryCancelado: !!dlvAct || snap.pedido.entrega === "Delivery" });
      }
    }
  }
  toast(opts.avisarCliente ? "Pedido descartado y cliente notificado." : "Borrador descartado.");
}

const REC_BANCOS_RAPIDOS = ["Venezuela", "Bancamiga", "Banesco", "Mercantil", "Provincial", "BNC"];
const capturaMeta = new Map(); // blobUrl -> { mediaPath, ocr }

const REC_CEDULAS_PROPIAS = new Set(["27853152"]);
const REC_CODIGOS_BANCOS = new Set([
  "0102", "0104", "0105", "0108", "0114", "0115", "0128", "0134", "0137", "0138",
  "0146", "0151", "0156", "0157", "0163", "0166", "0168", "0169", "0171", "0172",
  "0173", "0174", "0175", "0177", "0178", "0191",
]);
const REC_BANCOS_PATRONES = [
  ["Venezuela", /\b(?:banco\s+de\s+venezuela|bdv|bdvenl[ií]nea|pagom[oó]vil\s*bdv|venezuela|0102)\b/i],
  ["Bancamiga", /\b(?:bancamiga(?:\s*suite)?|banca\s+amiga|0172)\b/i],
  ["Banesco", /\b(?:banesco(?:\s*m[oó]vil)?|0134)\b/i],
  ["Mercantil", /\b(?:mercantil|t-?pago|0105)\b/i],
  ["Provincial", /\b(?:provincial|bbva|dinero\s+r[aá]pido|0108)\b/i],
  ["BNC", /\b(?:bnc|banco\s+nacional\s+de\s+cr[eé]dito|0191)\b/i],
  ["Tesoro", /\b(?:tesoro|banco\s+del\s+tesoro|0163)\b/i],
  ["Bicentenario", /\b(?:bicentenario|bdt|banco\s+digital\s+de\s+los\s+trabajadores|0175)\b/i],
  ["Exterior", /\b(?:exterior|banco\s+exterior|0115)\b/i],
  ["Plaza", /\b(?:plaza|banco\s+plaza|0138)\b/i],
  ["Bancaribe", /\b(?:bancaribe|mi\s+pago\s+bancaribe|0114)\b/i],
  ["BFC", /\b(?:bfc|fondo\s+com[uú]n|0151)\b/i],
  ["Activo", /\b(?:banco\s+activo|activo|0171)\b/i],
  ["Banplus", /\b(?:banplus|0174)\b/i],
  ["Venezolano de Crédito", /\b(?:venezolano\s+de\s+cr[eé]dito|bvc|0104)\b/i],
  ["100% Banco", /\b(?:100%\s*banco|cien\s+por\s+ciento\s+banco|0156)\b/i],
  ["R4 / Mi Banco", /\b(?:mi\s*banco|r4|0169)\b/i],
  ["Sofitasa", /\b(?:sofitasa|0137)\b/i],
];

function recParsearNumVe(raw) {
  let s = String(raw || "").replace(/[^\d.,]/g, "").replace(/^[.,]+|[.,]+$/g, "");
  if (!s) return 0;
  const lc = s.lastIndexOf(","), ld = s.lastIndexOf(".");
  if (lc > -1 && ld > -1) {
    s = lc > ld ? s.slice(0, lc).replace(/[.,]/g, "") + "." + s.slice(lc + 1) : s.slice(0, ld).replace(/[.,]/g, "") + "." + s.slice(ld + 1);
  } else if (lc > -1) {
    const dec = s.length - lc - 1;
    s = (dec === 1 || dec === 2) ? s.slice(0, lc).replace(/,/g, "") + "." + s.slice(lc + 1) : s.replace(/,/g, "");
  } else if (ld > -1) {
    const dec = s.length - ld - 1;
    s = (dec === 1 || dec === 2) ? s.slice(0, ld).replace(/\./g, "") + "." + s.slice(ld + 1) : s.replace(/\./g, "");
  }
  const n = parseFloat(s);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
}

function recEsTelVe(d) {
  return /^(?:0?4(?:12|14|24|16|26)\d{7}|584(?:12|14|24|16|26)\d{7})$/.test(d);
}

function recEsCedulaLinea(linea, d) {
  if (REC_CEDULAS_PROPIAS.has(d)) return true;
  return new RegExp(`(?:\\b[VEJG]-?\\s*${d}|(?:c[eé]dula|c\\.?i\\.?|documento|rif|identificaci[oó]n)[:\\s-]*[VEJG]?-?\\s*${d})`, "i").test(linea);
}

function recDetectarBanco(txt) {
  for (const [nom, re] of REC_BANCOS_PATRONES) if (re.test(String(txt || ""))) return nom;
  return "";
}

function extraerDatosPagoTexto(texto) {
  const raw = String(texto || "").replace(/\r/g, "");
  const lineas = raw.split("\n").map(l => l.trim()).filter(Boolean);

  let ref = "", refCompleta = "";
  const labelRe = /(?:n[uú]mero\s+de\s+)?(?:referencia|ref\.?|operaci[oó]n|nro\.?\s*op(?:eraci[oó]n)?|comprobante|recibo|confirmaci[oó]n|secuencia|transacci[oó]n|nro\.?\s*control)/i;
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    if (!labelRe.test(l)) continue;
    const mSame = l.match(/(?:referencia|ref\.?|operaci[oó]n|nro\.?\s*op(?:eraci[oó]n)?|comprobante|recibo|confirmaci[oó]n|secuencia|transacci[oó]n|control)[^\d]{0,16}(\d{6,16})/i);
    if (mSame && !recEsTelVe(mSame[1]) && !recEsCedulaLinea(l, mSame[1])) {
      ref = mSame[1].slice(-6); refCompleta = mSame[1]; break;
    }
    const sig = (lineas[i + 1] || "").trim();
    const mNext = sig.match(/^[^\d]{0,6}(\d{6,16})\b/);
    if (mNext && !recEsTelVe(mNext[1]) && !recEsCedulaLinea(sig, mNext[1])) {
      ref = mNext[1].slice(-6); refCompleta = mNext[1]; break;
    }
  }
  if (!ref) {
    for (const l of lineas) {
      if (/(?:tel[eé]fono|cel(?:ular)?|m[oó]vil|c[eé]dula|c\.?i\.?|rif|documento|fecha|hora|bs\.?|ves|monto|total|cuenta|tarjeta)/i.test(l)) continue;
      for (const d of (l.match(/\b\d{6,14}\b/g) || [])) {
        if (recEsTelVe(d) || recEsCedulaLinea(l, d) || REC_CODIGOS_BANCOS.has(d)) continue;
        ref = d.slice(-6); refCompleta = d; break;
      }
      if (ref) break;
    }
  }
  if (!ref) {
    const limpio = raw.trim();
    if (/^\d{6,14}$/.test(limpio) && !recEsTelVe(limpio) && !REC_CEDULAS_PROPIAS.has(limpio)) {
      ref = limpio.slice(-6); refCompleta = limpio;
    }
  }

  const ignorarRe = /(?:comisi[oó]n|saldo|disponible|iva|descuento|impuesto)/i;
  const monedaRe = /\b(?:bs\.?s?|ves|bol[ií]vares)(?![a-z])\s*[:.]?\s*(\d[\d.,]*)|(\d[\d.,]*)\s*(?:bs\.?s?|ves|bol[ií]vares)\b/ig;
  const labelMontoRe = /\b(?:monto|total|importe|valor)\s*(?:a\s+pagar|pagado|en\s+bs\.?)?\s*[:.]?\s*(?:bs\.?s?|ves)?\s*(\d[\d.,]*)/i;
  const labelSoloRe = /^(?:monto|total|importe|valor)(?:\s+pagado)?\s*[:.]?$/i;
  const prio = [], sec = [];
  for (let i = 0; i < lineas.length; i++) {
    const l = lineas[i];
    if (ignorarRe.test(l)) continue;
    let hubo = false;
    monedaRe.lastIndex = 0;
    let m;
    while ((m = monedaRe.exec(l)) !== null) {
      const v = recParsearNumVe(m[1] || m[2]);
      if (v > 0) { prio.push(v); hubo = true; }
    }
    const ml = l.match(labelMontoRe);
    if (ml) { const v = recParsearNumVe(ml[1]); if (v > 0) { prio.push(v); hubo = true; } }
    if (labelSoloRe.test(l) && lineas[i + 1]) {
      const mSig = lineas[i + 1].match(/\d[\d.,]*/);
      const v = mSig ? recParsearNumVe(mSig[0]) : 0;
      if (v > 0) { prio.push(v); hubo = true; }
    }
    if (!hubo && !/(?:fecha|hora|tel|c[eé]dula|ref|op|recibo|comprobante)/i.test(l)) {
      const md = l.match(/(?:^|\s)(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})(?:\s|$)/);
      if (md) { const v = recParsearNumVe(md[1]); if (v > 0) sec.push(v); }
    }
  }
  const montosCandidatos = [...new Set([...prio, ...sec])];
  const montoBs = montosCandidatos.length ? montosCandidatos[0] : null;

  let banco = "";
  for (let i = 0; i < lineas.length; i++) {
    if (/banco\s*(?:de\s*)?origen|desde\s+el\s+banco|emisor/i.test(lineas[i])) {
      banco = recDetectarBanco(lineas[i]) || recDetectarBanco(lineas[i + 1] || "");
      if (banco) break;
    }
  }
  if (!banco) {
    for (const l of lineas.filter(x => !/(?:banco\s*)?(?:destino|beneficiario|receptor|afiliado)/i.test(x))) {
      banco = recDetectarBanco(l);
      if (banco) break;
    }
  }
  if (!banco) banco = recDetectarBanco(raw);

  return { ref, refCompleta, montoBs, montosCandidatos, banco };
}

function compararPagoConPedido(datos, esperadoBs) {
  const esp = Number(esperadoBs) > 0 ? Math.round(Number(esperadoBs) * 100) / 100 : 0;
  const cands = Array.isArray(datos?.montosCandidatos) && datos.montosCandidatos.length
    ? datos.montosCandidatos
    : (datos?.montoBs > 0 ? [datos.montoBs] : []);
  if (!esp) return { estado: "sin_total", esperadoBs: 0, montoBs: cands[0] || null, diferenciaBs: 0 };
  if (!cands.length) return { estado: "sin_monto", esperadoBs: esp, montoBs: null, diferenciaBs: 0 };
  const tol = Math.max(1, esp * 0.01);
  const elegido = cands.find(v => Math.abs(v - esp) <= tol) || cands[0];
  const dif = Math.round((elegido - esp) * 100) / 100;
  const estado = Math.abs(dif) <= tol ? "coincide" : (dif < 0 ? "falta" : "sobra");
  return { estado, esperadoBs: esp, montoBs: elegido, diferenciaBs: dif };
}

function nuevoBorrador(base, modo = "nuevo") {
  const ah = ahoraCaracas();
  return {
    modo,
    pedido: base,
    pagos: [],
    merma: false,
    texto: "",
    avisarPago: modo === "nuevo",
    creado: Date.now(),
    hoy: ah.fecha,
  };
}

function pedidoVacio(origen) {
  const ah = ahoraCaracas();
  const L = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const r = () => L[Math.floor(Math.random() * L.length)];
  return {
    id: (origen === "mostrador" ? "M" : "") + `${ah.mmdd}-${ah.hhmm}-${r()}${r()}`,
    cliente: origen === "mostrador" ? "Cliente en el local" : "",
    telefono: "",
    entrega: origen === "mostrador" ? "Mostrador" : "Delivery",
    direccion: "",
    ubicacion: "",
    nota: "",
    mototaxi: "",
    items: [],
    delivery: 0,
    origen,
    pagos: [],
    estado: "cocina",
    rev: 0,
  };
}

function pagoNuevo(forma, usd) {
  const t = tasaHoy();
  const esUsdt = forma === "USDT";
  return {
    id: uid(),
    forma,
    ref: "",
    banco: esUsdt ? "Binance" : "",
    bs: forma === "Pago móvil" || forma === "Punto" || forma === "Efectivo Bs" ? (t ? Math.round(usd * t * 100) / 100 : "") : "",
    usdIn: forma === "Efectivo $" || forma === "Devolución" || esUsdt ? Math.round(usd * 100) / 100 : "",
    cobrado: forma !== "Efectivo $" && forma !== "Efectivo Bs",
    pagaCon: 0,
    vueltoMedio: "",
    vueltoRef: "",
    visto: false,
    medio: "Pago móvil",
  };
}

function usdDe(x) {
  if (x.forma === "Efectivo $" || x.forma === "USDT") return num(x.usdIn);
  if (x.forma === "Devolución") return -num(x.usdIn);
  const t = tasaHoy();
  return t ? num(x.bs) / t : 0;
}

function recTienePagoMovil(b) {
  return !!(b && (b.pagos || []).some(x => x.forma === "Pago móvil" || x.forma === "USDT" || (x.forma === "Devolución" && (x.medio === "Pago móvil" || x.medio === "USDT"))));
}

function recTieneUsdtSolo(b) {
  if (!b) return false;
  const pagos = b.pagos || [];
  return pagos.some(x => x.forma === "USDT") && !pagos.some(x => x.forma === "Pago móvil");
}

function recRecalcularDescUsdt(p) {
  if (!p || p.descuentoPct !== 10 || p.descuentoMotivo !== "USDT 10%") return false;
  const sub = (p.items || []).reduce((a, i) => a + i.q * i.p, 0) + (p.delivery || 0);
  p.descuento = Math.round(sub * 0.10 * 100) / 100;
  return true;
}

function recEsPagoFisico(b) {
  if (!b || b.modo === "devolver") return false;
  const pagos = b.pagos || [];
  if (!pagos.length) return b.pedido?.origen === "mostrador";
  return !recTienePagoMovil(b);
}

function guardarBorrador() {
  LS.set("pa.borrador", borrador);
}

function pNuevo() {
  const mostrarEditor = !!borrador && !recibirPausado;
  if (!mostrarEditor && window.PA_WA && PA_WA.activo()) {
    return `${PA_WA.enManual && PA_WA.enManual() && !tasaHoy() ? `<p class="msg w" style="margin-bottom:10px">Falta la tasa del día arriba. Sin ella no se pueden revisar los pagos en Bs.</p>` : ""}${PA_WA.renderRecibir()}`;
  }
  if (!mostrarEditor) {
    return `
    <section class="drop" id="drop">
      <h2>Recibir un pedido</h2>
      <p class="hint">Desde el teléfono: en WhatsApp toca el pedido y el capture, Compartir y "Caja Pa'l Antojo". En la PC con WhatsApp Web: copia el mensaje del pedido y pégalo aquí (Ctrl+V). El capture también se puede pegar o arrastrar.</p>
      <label for="pegar">Mensaje del pedido</label>
      <textarea id="pegar" rows="5" placeholder="Pega aquí el mensaje que llegó por WhatsApp (empieza con 'ID de venta')"></textarea>
      <div class="acts"><button class="btn brand big" data-a="leer">Leer pedido</button></div>
    </section>
    ${!tasaHoy() ? `<p class="msg w">Falta la tasa del día arriba. Sin ella no se pueden revisar los pagos en Bs.</p>` : ""}`;
  }
  return editorHTML();
}

function recCaptureDockHTML() {
  if (!capturas.length) return "";
  if (capIdx >= capturas.length) capIdx = capturas.length - 1;
  if (capIdx < 0) capIdx = 0;
  const multi = capturas.length > 1;
  const u = capturas[capIdx];
  return `
  <aside class="recCapDock" id="recCapDock">
    <div class="recCapBar">
      <div class="recCapTit">
        <b class="icoTxt">${recIco("camara")}<span>Capture${multi ? ` (${capIdx + 1}/${capturas.length})` : ""}</span></b>
        ${multi ? `<span class="recCapNav">
          <button type="button" class="btn ghost recMiniBtn" data-rec="capPrev" aria-label="Capture anterior">‹</button>
          <button type="button" class="btn ghost recMiniBtn" data-rec="capNext" aria-label="Siguiente capture">›</button>
        </span>` : ""}
      </div>
      <div class="recCapBtns">
        <button type="button" class="btn ghost recMiniBtn" data-rec="capTam" ${capModo === "mini" ? "hidden" : ""}>${capModo === "grande" ? "Normal" : "Agrandar"}</button>
        <button type="button" class="btn ghost recMiniBtn" data-rec="capMini">${capModo === "mini" ? "Ver capture" : "Ocultar"}</button>
        <button type="button" class="btn ghost recMiniBtn" data-a="verCap" data-k="${capIdx}" aria-label="Pantalla completa">${recIco("lupa")}</button>
        <button type="button" class="x" data-a="qCap" data-k="${capIdx}" aria-label="Quitar capture">×</button>
      </div>
    </div>
    ${capModo !== "mini" ? `<div class="recCapFrame ${capModo}"><img src="${u}" alt="Capture del pago" data-a="verCap" data-k="${capIdx}"></div>` : ""}
  </aside>`;
}

function recResumenItemsHTML(p) {
  if (!p.items.length) return `<p class="note">Sin productos todavía.</p>`;
  return `<div class="recMiniItems">${p.items.map(i => `<span class="recItemPill"><b>${i.q}×</b> ${esc(i.n)}${i.d ? ` (${esc(i.d)})` : ""}</span>`).join("")}${p.delivery ? `<span class="recItemPill">🛵 Delivery ${fmt(p.delivery)}</span>` : ""}</div>`;
}

function editorHTML() {
  const b = borrador, p = b.pedido, existe = !!pedidos[p.id] && b.modo !== "nuevo";
  const tot = totalDe(p);
  const t = tasaHoy();
  const bsTot = t ? Math.round(tot * t * 100) / 100 : 0;
  const hay = existencias();
  const agotados = p.items.filter(i => { const a = alcanza(i.n, i.d, hay); return a !== null && a - (existe ? 0 : i.q) < 0; });
  const linkMapa = /^https?:\/\//i.test(p.ubicacion || "") ? p.ubicacion : "";
  const conWa = window.PA_WA && PA_WA.activo();
  const puedeAvisar = conWa && b.modo === "nuevo" && (b.waJid || p.telefono);
  const puedeAvisarCancel = false;
  const cobradoPrev = vivos(p).filter(x => x.cobrado && x.usd > 0.01).reduce((a, x) => a + x.usd, 0);
  const dlvAct = recDeliveryActivo(p.id);
  const dlvEstTxt = dlvAct ? ({ buscando: "buscando repartidor", asignado: "repartidor asignado", en_camino: "en camino", sin_repartidor: "sin repartidor" }[dlvAct.estado] || dlvAct.estado) : "";
  const dlvRepNom = dlvAct && (dlvAct.repartidor || dlvAct.oferta_a) && typeof dlvNombre === "function"
    ? dlvNombre(dlvAct.repartidor || dlvAct.oferta_a)
    : (p.mototaxi || "");
  const soloPorCobrar = (b.pagos || []).length > 0 && b.pagos.every(x => x.forma !== "Pago móvil" && x.forma !== "USDT" && x.forma !== "Devolución" && !x.cobrado);
  const usaPm = recTienePagoMovil(b);
  const usaUsdt = recTieneUsdtSolo(b);
  const esFisico = recEsPagoFisico(b);
  const mostrarCap = capturas.length > 0 && usaPm;
  const usaBs = (b.pagos || []).some(x => x.forma === "Pago móvil" || x.forma === "Efectivo Bs" || x.forma === "Punto" || (x.forma === "Devolución" && x.medio === "Pago móvil"));
  const titulo = b.modo === "devolver"
    ? (cobradoPrev > 0.01 ? "Cancelar y devolver" : "Cancelar pedido")
    : existe
      ? "Cambiar pedido"
      : p.origen === "mostrador"
        ? "Venta de mostrador"
        : esFisico
          ? (soloPorCobrar ? "Cobrar al entregar" : "Pago en físico")
          : usaUsdt
            ? "Validar pago USDT"
            : "Validar pago móvil";
  const pasoHeader = usaPm
    ? `<h3>${usaUsdt ? "1. Verifica el pago USDT" : "1. Verifica el pago móvil"}</h3>${!capturas.length ? `<label class="btn ghost recMiniBtn subir">📷 Subir capture<input type="file" accept="image/*" id="capSubir"></label>` : ""}`
    : esFisico
      ? `<h3>${soloPorCobrar ? "1. Cobro al entregar" : "1. Cobro en físico"}</h3><span class="pill">${soloPorCobrar ? "💵 Cobra al entregar" : "💵 Pago en físico"}</span>`
      : `<h3>1. Forma de pago</h3>`;
  const avisoTexto = soloPorCobrar
    ? `Avisar al cliente por WhatsApp <b>"Pedido recibido (cobra al entregar)"</b>`
    : esFisico
      ? `Avisar al cliente por WhatsApp <b>"Pago en físico recibido ✓"</b> al guardar`
      : `Avisar al cliente por WhatsApp <b>"Pago verificado ✓"</b> al guardar`;

  return `
  <div class="recTopBar">
    <div class="recTopIzq">
      ${conWa ? `<button type="button" class="btn ghost recMiniBtn" data-rec="volverChat">← Chat</button>` : ""}
      <div>
        <h2 class="recTit">${titulo}</h2>
        <span class="id">${esc(p.id)}${p.cliente ? ` · ${esc(p.cliente)}` : ""}</span>
      </div>
    </div>
    <div class="recTotPill">
      <div class="recTotNums">
        <b id="recTotUsd">${fmt(tot)}</b>
        ${t ? `<small id="recTotBs">${fbs(tot * t)}</small>` : ""}
      </div>
      ${t && bsTot > 0 && usaBs ? `<button type="button" class="btn ghost recMiniBtn" data-rec="copiarBs">Copiar Bs</button>` : ""}
    </div>
  </div>

  <div class="recLayout${mostrarCap ? " conCap" : ""}">
    ${mostrarCap ? recCaptureDockHTML() : ""}
    <div class="recCol">
      ${b.modo !== "devolver" ? `
      <section class="card recPaso">
        <div class="oh">
          ${pasoHeader}
        </div>
        ${existe ? `<h4>Pagos ya registrados</h4><div class="lines">${vivos(p).map(x => `<div class="ln"><span></span><span class="nm">${x.forma === "Vuelto" ? `Vuelto (${esc(x.medio || "")})` : esc(x.forma)}${x.ref ? ` · ref. ${esc(x.ref)}` : ""}${x.cobrado ? "" : " · por cobrar"}</span><span>${fmt(x.usd)}</span><span></span></div>`).join("") || `<p class="note">Ninguno.</p>`}</div>` : ""}
        <div id="recOcrSlot">${usaPm ? recOcrBoxHTML() : ""}</div>
        <div id="pagos" style="display:grid;gap:10px">${b.pagos.map(pagoHTML).join("")}</div>
        <div class="chips">${["Pago móvil", "USDT", "Punto", "Efectivo $", "Efectivo Bs", "Devolución"].map(f => `<button data-a="pago" data-f="${f}">+ ${f === "Devolución" ? "Devolver diferencia" : f}</button>`).join("")}</div>
        ${b.modo === "nuevo" && typeof cajaAbiertaHoy === "function" && !cajaAbiertaHoy() ? `<p class="msg bad">🔒 La caja de hoy está cerrada. Administración o Encargado debe abrirla antes de registrar pedidos nuevos.</p>` : ""}
        <div id="revision"></div>
        ${puedeAvisar ? `<label class="recAvisoCard${b.avisarPago ? " on" : ""}"><input type="checkbox" id="e-avisarPago"${b.avisarPago ? " checked" : ""}><span>${avisoTexto}</span></label>` : ""}
        ${b.modo === "nuevo" && p.entrega === "Delivery" && typeof dlvPedir === "function" ? `<label class="recAvisoCard${b.pedirDelivery ? " on" : ""}"><input type="checkbox" id="e-pedirDelivery"${b.pedirDelivery ? " checked" : ""}><span>🛵 Buscar repartidor automáticamente al confirmar</span></label>` : ""}
        <div class="recAcciones">
          <button class="btn brand big recGuardarBtn" data-a="guardar" id="btnGuardar">${cfg.imprime ? "✅ Guardar e imprimir" : "✅ Confirmar y pasar a Cocina"}</button>
          ${existe
            ? `<button type="button" class="btn ghost recMiniBtn recDescartarAvisar" data-a="irDevolver">${cobradoPrev > 0.01 ? "❌ Cancelar y devolver" : "❌ Cancelar pedido"}</button>
               <button type="button" class="btn link" data-a="descartar">Salir sin cambiar</button>`
            : `<button type="button" class="btn link recDescartar${descartarArmado ? " confirmar" : ""}" data-a="descartar">${descartarArmado ? "Confirmar descartar" : "Descartar"}</button>
               ${descartarArmado && puedeAvisar ? `<button type="button" class="btn ghost recMiniBtn recDescartarAvisar" data-a="descartarAvisar">Descartar y avisar cliente</button>` : ""}`}
        </div>
      </section>

      <details class="card recSec" id="recDatosSec"${verDatosPed ? " open" : ""}>
        <summary class="recSecSum">
          <div>
            <b>2. Pedido y cliente</b>
            <small>${p.items.length} ítem${p.items.length === 1 ? "" : "s"} · ${esc(p.entrega)}${p.cliente ? ` · ${esc(p.cliente)}` : ""}</small>
          </div>
          <span class="pill">Editar ▾</span>
        </summary>
        ${!verDatosPed ? `<div class="recSecPrev">${recResumenItemsHTML(p)}${agotados.length ? `<p class="msg bad">Según el inventario no alcanza: ${agotados.map(i => esc(i.n)).join(", ")}.</p>` : ""}</div>` : ""}
        <div class="recSecBody">
          ${usaPm ? (capturas.length ? `<div class="acts"><label class="btn ghost recMiniBtn subir">📷 Agregar otro capture<input type="file" accept="image/*" id="capSubir"></label></div>` : `<p class="note">Si tienes el capture, pégalo (Ctrl+V), arrástralo o súbelo aquí para leerlo sin salir de esta pantalla.</p>`) : ""}
          <div class="fields">
            <label>Cliente<input id="e-cliente" value="${esc(p.cliente)}"></label>
            <label>Teléfono<input id="e-telefono" value="${esc(p.telefono)}"></label>
            <label>Entrega<select id="e-entrega">${["Delivery", "Retiro", "Mostrador"].map(x => `<option${x === p.entrega ? " selected" : ""}>${x}</option>`).join("")}</select></label>
            ${p.entrega === "Delivery" ? `<label>Mototaxi<input id="e-mototaxi" value="${esc(p.mototaxi)}" placeholder="Quién lo lleva"></label>` : ""}
            ${p.entrega === "Delivery" ? `<label class="ancho">Dirección<input id="e-direccion" value="${esc(p.direccion || "")}" placeholder="Sector, calle o referencia"></label>` : ""}
            <label class="ancho">Nota<input id="e-nota" value="${esc(p.nota || "")}" placeholder="Ej. sin cebolla, llamar al llegar"></label>
          </div>
          ${linkMapa ? `<p class="note"><a href="${esc(linkMapa)}" target="_blank" rel="noopener">📍 Abrir ubicación en el mapa ↗</a></p>` : ""}
          <h3>Productos</h3>
          <div class="lines">${p.items.map((i, k) => `<div class="ln">
              <span class="q"><button data-a="menos" data-k="${k}" aria-label="Quitar uno">−</button><span>${i.q}</span><button data-a="mas" data-k="${k}" aria-label="Agregar uno">+</button></span>
              <span class="nm">${esc(i.n)}${i.d ? `<small>${esc(i.d)}</small>` : ""}</span><span>${fmt(i.q * i.p)}</span>
              <button class="x" data-a="quitar" data-k="${k}" aria-label="Quitar ${esc(i.n)}">×</button></div>`).join("") || `<p class="note">Sin productos todavía.</p>`}</div>
          <details id="agregar"${verAgregar ? " open" : ""}><summary>Agregar producto</summary>
            <input type="search" id="recProdBuscar" placeholder="Buscar producto…" aria-label="Buscar producto" style="margin-top:8px">
            <div class="chips" id="recProdLista" style="margin-top:8px">${(recProdsCache = productos()).map((x, k) => `<button data-a="add" data-k="${k}" data-nm="${esc(norm(x.label + " " + x.n))}">${esc(x.label)} · ${x.bsFijo ? `${fbs(x.bsFijo)} · ` : ""}${fmt(x.p)}</button>`).join("")}</div></details>
          ${agotados.length ? `<p class="msg bad">Según el inventario no alcanza: ${agotados.map(i => esc(i.n)).join(", ")}. Revisa antes de cobrar.</p>` : ""}
          ${p.entrega === "Delivery" ? `<label style="max-width:180px">Delivery ($)<input id="e-delivery" inputmode="decimal" value="${p.delivery ? String(p.delivery).replace(".", ",") : ""}"></label>` : ""}
          ${num(p.descuento) > 0.004 ? `<div class="lines"><div class="ln"><span></span><span class="nm">Descuento (${esc(p.descuentoMotivo || "−10%")})</span><span style="color:var(--ok);font-weight:800">−${fmt(num(p.descuento))}</span><span></span></div></div>` : ""}
          <div class="tot"><span>Total</span><span id="recTotTxt">${fmt(tot)}${t ? ` · ${fbs(tot * t)}` : ""}</span></div>
        </div>
      </details>` : `
      <section class="card recPaso">
        <h3>${cobradoPrev > 0.01 ? "Cancelar pedido y devolver pago" : "Cancelar pedido"}</h3>
        <p class="hint">${cobradoPrev > 0.01 ? "Se devuelve lo cobrado y el pedido queda cancelado. No suma a la venta." : "Este pedido no tenía pago cobrado: quedará cancelado y no suma a la venta."}</p>
        ${dlvAct || (p.entrega === "Delivery" && p.mototaxi)
          ? `<p class="msg w">🛵 Delivery activo (${esc(dlvEstTxt || "asignado")}${dlvRepNom ? ` · ${esc(dlvRepNom)}` : ""}). Al confirmar, se cancelará el delivery y se notificará al repartidor.</p>`
          : p.entrega === "Delivery"
            ? `<p class="note">🛵 Si había un delivery solicitado, también se cancelará automáticamente y se avisará al repartidor.</p>`
            : ""}
        <label class="chk"><input type="checkbox" id="e-merma"${b.merma ? " checked" : ""}> Ya se había preparado (se descuenta del inventario igual)</label>
        ${existe ? `<h4>Pagos registrados</h4><div class="lines">${vivos(p).map(x => `<div class="ln"><span></span><span class="nm">${x.forma === "Vuelto" ? `Vuelto (${esc(x.medio || "")})` : esc(x.forma)}${x.ref ? ` · ref. ${esc(x.ref)}` : ""}${x.cobrado ? "" : " · por cobrar"}</span><span>${fmt(x.usd)}</span><span></span></div>`).join("") || `<p class="note">Ninguno.</p>`}</div>` : ""}
        <div id="pagos" style="display:grid;gap:10px">${b.pagos.map(pagoHTML).join("")}</div>
        ${cobradoPrev > 0.01 ? `<div class="chips"><button data-a="pago" data-f="Devolución">+ Devolución</button></div>` : ""}
        <div id="revision"></div>
        ${puedeAvisarCancel ? `<label class="recAvisoCard${b.avisarCancelacion ? " on" : ""}"><input type="checkbox" id="e-avisarCancelacion"${b.avisarCancelacion ? " checked" : ""}><span>Avisar al cliente por WhatsApp <b>"Pedido cancelado"</b>${p.entrega === "Delivery" ? " (y delivery cancelado)" : ""}</span></label>` : ""}
        <div class="recAcciones">
          <button class="btn brand big recGuardarBtn" data-a="guardar" id="btnGuardar">${cobradoPrev > 0.01 ? "❌ Confirmar cancelación y devolución" : "❌ Confirmar cancelación"}</button>
          <button type="button" class="btn link recDescartar${descartarArmado ? " confirmar" : ""}" data-a="descartar">${descartarArmado ? "Confirmar salir" : "Volver sin cancelar"}</button>
        </div>
      </section>`}
    </div>
  </div>`;
}

function pagoHTML(x) {
  const k = x.id;
  const quitar = `<button class="x" data-a="qpago" data-id="${k}" aria-label="Quitar este pago">×</button>`;
  if (x.forma === "Pago móvil") {
    const refOk = /^\d{6}$/.test(x.ref || "");
    return `<div class="pago recPagoMovil" data-pago-card="${k}">
      <div class="oh"><b class="icoTxt">${recIco("movil")}<span>Pago móvil</span></b>${quitar}</div>
      <div class="recPmGrid">
        <label>Últimos 6 dígitos ref.
          <input class="recRefInp${refOk ? " ok" : ""}" data-p="${k}" data-f="ref" inputmode="numeric" maxlength="6" value="${esc(x.ref)}" placeholder="000000">
        </label>
        <label>Monto (Bs)
          <div class="recBsRow">
            <input data-p="${k}" data-f="bs" inputmode="decimal" value="${esc(String(x.bs).replace(".", ","))}">
            ${tasaHoy() ? `<button type="button" class="btn ghost recMiniBtn" data-rec="bsExacto" data-id="${k}" title="Llenar monto exacto en Bs">= Exacto</button>` : ""}
          </div>
        </label>
      </div>
      <div class="recBancoBloque">
        <span class="recLbl">Banco de origen</span>
        <div class="recBancoChips">${REC_BANCOS_RAPIDOS.map(b => `<button type="button" class="recBancoChip" data-rec="setBanco" data-id="${k}" data-banco="${b}" aria-pressed="${norm(x.banco) === norm(b)}">${b}</button>`).join("")}</div>
        <input data-p="${k}" data-f="banco" value="${esc(x.banco)}" list="bancos" placeholder="Otro banco…">
      </div>
      <label class="recVistoCard${x.visto ? " on" : ""}"><input type="checkbox" data-p="${k}" data-f="visto"${x.visto ? " checked" : ""}><span>Ya lo vi en el banco</span></label>
    </div>`;
  }
  if (x.forma === "Punto") return `<div class="pago"><div class="oh"><b class="icoTxt">${recIco("tarjeta")}<span>Punto de venta</span></b>${quitar}</div><div class="fields">
      <label>Monto (Bs)<div class="recBsRow"><input data-p="${k}" data-f="bs" inputmode="decimal" value="${esc(String(x.bs).replace(".", ","))}">${tasaHoy() ? `<button type="button" class="btn ghost recMiniBtn" data-rec="montoExacto" data-id="${k}" title="Llenar monto exacto">= Exacto</button>` : ""}</div></label>
      <label>Estado<select data-p="${k}" data-f="cobrado"><option value="1"${x.cobrado ? " selected" : ""}>Ya cobrado</option><option value="0"${x.cobrado ? "" : " selected"}>Cobrar al entregar</option></select></label></div></div>`;
  if (x.forma === "Efectivo $" || x.forma === "Efectivo Bs") {
    const usd = x.forma === "Efectivo $";
    const t = tasaHoy();
    const montoUsd = usd ? num(x.usdIn) : 0;
    const pagaCon = usd ? num(x.pagaCon) : 0;
    const billetes = usd ? [0, 5, 10, 20, 50, 100].filter(v => v === 0 || v > montoUsd + 0.01) : [];
    const vuelto = usd && pagaCon > montoUsd + 0.01 ? Math.round((pagaCon - montoUsd) * 100) / 100 : 0;
    const vMedio = x.vueltoMedio || "";
    const vEnBs = (vMedio === "Efectivo Bs" || vMedio === "Pago móvil") && t > 0;
    const vLbl = vMedio === "Efectivo $" ? "Divisas $" : vMedio;
    const vOps = [["Efectivo $", "Divisas $"], ["Efectivo Bs", "Efectivo Bs"], ["Pago móvil", "Pago móvil"]];
    return `<div class="pago"><div class="oh"><b class="icoTxt">${recIco(usd ? "dinero" : "billetes")}<span>${x.forma}</span></b>${quitar}</div><div class="fields">
      <label>Monto (${usd ? "$" : "Bs"})<div class="recBsRow"><input data-p="${k}" data-f="${usd ? "usdIn" : "bs"}" inputmode="decimal" value="${esc(String(usd ? x.usdIn : x.bs).replace(".", ","))}">${usd || t ? `<button type="button" class="btn ghost recMiniBtn" data-rec="montoExacto" data-id="${k}" title="Llenar monto exacto">= Exacto</button>` : ""}</div></label>
      <label>Estado<select data-p="${k}" data-f="cobrado"><option value="0"${x.cobrado ? "" : " selected"}>Cobrar al entregar</option><option value="1"${x.cobrado ? " selected" : ""}>Ya cobrado</option></select></label></div>
      ${usd ? `<div class="recVueltoBloque">
        <span class="recLbl">¿Con qué billete paga?</span>
        <div class="recBancoChips">${billetes.map(v => `<button type="button" class="recBancoChip" data-rec="setPagaCon" data-id="${k}" data-val="${v}" aria-pressed="${pagaCon === v}">${v === 0 ? "Exacto" : `$${v}`}</button>`).join("")}</div>
        <label style="max-width:200px">Otro billete ($)<input data-p="${k}" data-f="pagaCon" inputmode="decimal" value="${pagaCon > 0 ? esc(String(pagaCon).replace(".", ",")) : ""}" placeholder="Ej. 20"></label>
        ${vuelto > 0.01 ? `<div class="recVueltoRes">${recIco("dinero")} Paga con <b>${fmt(pagaCon)}</b> → vuelto <b>${fmt(vuelto)}</b>${vEnBs ? ` (${fbs(vuelto * t)})` : ""}${vLbl ? ` en <b>${esc(vLbl)}</b>` : ""}</div>
          <div class="vvueltoTit" style="margin-top:4px">¿En qué se entrega el vuelto?</div>
          <div class="vvueltoOpts" style="grid-template-columns:repeat(3,minmax(0,1fr))">${vOps.map(([val, lbl]) => `<button type="button" class="vvueltoBtn" data-rec="setVueltoMedio" data-id="${k}" data-val="${esc(val)}" aria-pressed="${vMedio === val ? "true" : "false"}">${esc(lbl)}</button>`).join("")}</div>
          ${vMedio === "Pago móvil" ? `<label style="max-width:220px">Ref. del vuelto (opcional)<input data-p="${k}" data-f="vueltoRef" inputmode="numeric" maxlength="6" value="${esc(x.vueltoRef || "")}" placeholder="Últimos 6 dígitos"></label>` : ""}` : ""}
      </div>` : ""}</div>`;
  }
  if (x.forma === "USDT") {
    const refOk = /^[A-Za-z0-9]{6,24}$/.test(String(x.ref || "").trim());
    const pBor = borrador && borrador.pedido;
    const subBor = pBor && Array.isArray(pBor.items) ? pBor.items.reduce((a, i) => a + i.q * i.p, 0) + (pBor.delivery || 0) : 0;
    const descAct = num(pBor && pBor.descuento);
    const tieneDesc = descAct > 0.004;
    const descEst = Math.round(subBor * 0.10 * 100) / 100;
    return `<div class="pago recPagoMovil" data-pago-card="${k}">
      <div class="oh"><b class="icoTxt">${recIco("usdt")}<span>USDT (${esc(x.banco || "Binance")})</span></b>${quitar}</div>
      <div class="vusdtDescBox">
        <button type="button" class="vusdtDescBtn" data-rec="toggleDescUsdt" data-id="${k}" aria-pressed="${tieneDesc ? "true" : "false"}">
          ${tieneDesc
            ? `✓ Descuento −10% USDT aplicado (−${fmt(descAct)}) · Tocar para quitar`
            : `% Aplicar −10% descuento USDT (opcional · −${fmt(descEst)})`}
        </button>
      </div>
      <div class="recPmGrid">
        <label>ID de orden / Ref.
          <input class="recRefInp${refOk ? " ok" : ""}" data-p="${k}" data-f="ref" maxlength="24" value="${esc(x.ref)}" placeholder="6+ caracteres">
        </label>
        <label>Monto (USDT · 1:1)
          <div class="recBsRow">
            <input data-p="${k}" data-f="usdIn" inputmode="decimal" value="${esc(String(x.usdIn).replace(".", ","))}">
            <button type="button" class="btn ghost recMiniBtn" data-rec="montoExacto" data-id="${k}" title="Llenar monto exacto en USDT">= Exacto</button>
          </div>
        </label>
      </div>
      <label>Exchange<input data-p="${k}" data-f="banco" value="${esc(x.banco || "Binance")}" list="exchangesUsdtRec" placeholder="Ej. Binance"></label>
      <datalist id="exchangesUsdtRec"><option value="Binance"><option value="Bybit"><option value="OKX"><option value="El Dorado"><option value="KuCoin"></datalist>
      <label class="recVistoCard${x.visto ? " on" : ""}"><input type="checkbox" data-p="${k}" data-f="visto"${x.visto ? " checked" : ""}><span>Ya lo vi recibido en ${esc(x.banco || "Binance")}</span></label>
    </div>`;
  }
  return `<div class="pago"><div class="oh"><b>↩️ Devolución al cliente</b>${quitar}</div><div class="fields">
      <label>Monto ($)<input data-p="${k}" data-f="usdIn" inputmode="decimal" value="${esc(String(x.usdIn).replace(".", ","))}"></label>
      <label>Cómo<select data-p="${k}" data-f="medio">${["Pago móvil", "USDT", "Punto", "Efectivo $", "Efectivo Bs"].map(m => `<option${m === x.medio ? " selected" : ""}>${m}</option>`).join("")}</select></label>
      ${x.medio === "Pago móvil" ? `<label>Ref. (6 dígitos)<input data-p="${k}" data-f="ref" inputmode="numeric" maxlength="6" value="${esc(x.ref)}"></label>` : ""}
      ${x.medio === "USDT" ? `<label>ID / Ref. USDT<input data-p="${k}" data-f="ref" maxlength="24" value="${esc(x.ref)}"></label>` : ""}</div></div>`;
}

function revisar() {
  const b = borrador, p = b.pedido, existe = !!pedidos[p.id] && b.modo !== "nuevo";
  const errores = [];
  if (!p.items.length && b.modo !== "devolver") errores.push("Agrega al menos un producto.");
  if (!p.cliente.trim()) errores.push("Falta el nombre del cliente.");
  if (!existe && pedidos[p.id]) errores.push(`El pedido ${p.id} ya está en la caja. Ábrelo desde Pedidos para cambiarlo.`);
  const usadas = refsUsadas(p.id), vistas = new Set();
  const enBs = b.pagos.some(x => x.forma === "Pago móvil" || x.forma === "Punto" || x.forma === "Efectivo Bs"
    || (x.forma === "Efectivo $" && num(x.pagaCon) > num(x.usdIn) + 0.01 && (x.vueltoMedio === "Efectivo Bs" || x.vueltoMedio === "Pago móvil"))
    || (x.forma === "Devolución" && x.medio !== "Efectivo $" && x.medio !== "USDT"));
  if (enBs && !tasaHoy()) errores.push("Pon la tasa del día arriba para pasar los Bs a dólares.");
  b.pagos.forEach(x => {
    if (x.forma === "Pago móvil") {
      if (!/^\d{6}$/.test(x.ref)) errores.push("Escribe los últimos 6 dígitos de la referencia.");
      else if (usadas.has(x.ref)) errores.push(`La referencia ${x.ref} ya se usó en el pedido ${usadas.get(x.ref)}. Puede ser un capture reenviado.`);
      else if (vistas.has(x.ref)) errores.push(`La referencia ${x.ref} está repetida en este pedido.`);
      vistas.add(x.ref);
      if (!(num(x.bs) > 0)) errores.push("Falta el monto del pago móvil en Bs.");
      if (!x.visto) errores.push("Marca \"Ya lo vi en el banco\" cuando el pago aparezca en tu banco.");
    } else if (x.forma === "USDT") {
      const refU = String(x.ref || "").trim();
      if (!/^[A-Za-z0-9]{6,24}$/.test(refU)) errores.push("Escribe el ID de orden o referencia USDT (mínimo 6 caracteres).");
      else if (usadas.has(refU)) errores.push(`La referencia ${refU} ya se usó en el pedido ${usadas.get(refU)}. Puede ser un capture reenviado.`);
      else if (vistas.has(refU)) errores.push(`La referencia ${refU} está repetida en este pedido.`);
      vistas.add(refU);
      if (!(num(x.usdIn) > 0)) errores.push("Falta el monto recibido en USDT.");
      if (!x.visto) errores.push(`Marca "Ya lo vi recibido en ${x.banco || "Binance"}" cuando el pago aparezca en tu exchange.`);
    } else if (x.forma === "Devolución") {
      if (!(num(x.usdIn) > 0)) errores.push("Falta el monto de la devolución.");
      if (x.medio === "Pago móvil" && !/^\d{6}$/.test(x.ref || "")) errores.push("Escribe los últimos 6 dígitos de la ref. de devolución.");
    } else if (!(usdDe(x) > 0)) {
      errores.push(`Falta el monto de ${x.forma.toLowerCase()}.`);
    } else if (x.forma === "Efectivo $" && num(x.pagaCon) > num(x.usdIn) + 0.01 && !["Efectivo $", "Efectivo Bs", "Pago móvil"].includes(x.vueltoMedio)) {
      errores.push("Elige en qué se entrega el vuelto (Divisas $, Efectivo Bs o Pago móvil).");
    }
  });
  const tot = b.modo === "devolver" ? 0 : totalDe(p);
  const base = b.modo === "devolver" ? vivos(p).filter(x => x.cobrado) : vivos(p);
  const cub = base.reduce((a, x) => a + x.usd, 0) + b.pagos.reduce((a, x) => a + usdDe(x), 0);
  const falta = tot - cub, tol = Math.max(0.02, tot * 0.01);
  let estado;
  if (falta > tol) {
    estado = `<p class="msg bad">Faltan ${fmt(falta)}${tasaHoy() ? ` (${fbs(falta * tasaHoy())})` : ""}. Agrega el pago que falta.</p>`;
    errores.push("");
  } else if (falta < -tol) {
    estado = b.modo === "devolver"
      ? `<p class="msg bad">Falta devolver ${fmt(-falta)}${tasaHoy() ? ` (${fbs(-falta * tasaHoy())})` : ""} para cubrir lo cobrado.</p>`
      : `<p class="msg w">Hay ${fmt(-falta)} de más. Si el cliente pagó de más, registra la devolución o dale el vuelto.</p>`;
    if (b.modo === "devolver") errores.push("");
  } else {
    estado = `<p class="msg ok">${b.modo === "devolver" ? "Devolución completa." : "Cubierto."}${porCobrarSim(p, b) > 0.01 ? ` El ticket sale con COBRAR ${fmt(porCobrarSim(p, b))}.` : ""}</p>`;
  }
  return { ok: !errores.length, html: estado + [...new Set(errores.filter(Boolean))].map(e => `<p class="msg bad">${esc(e)}</p>`).join("") };
}

const porCobrarSim = (p, b) => (b.modo === "devolver" ? 0 : porCobrarDe(p)) + b.pagos.filter(x => (x.forma === "Efectivo $" || x.forma === "Efectivo Bs" || x.forma === "Punto") && !x.cobrado).reduce((a, x) => a + usdDe(x), 0);

function refrescarRevision() {
  if (!borrador || !$("#revision")) return;
  const r = revisar();
  $("#revision").innerHTML = r.html;
  $("#btnGuardar").disabled = !r.ok;
}

function despuesNuevo() {
  if (borrador && !recibirPausado) {
    refrescarRevision();
    if (capturas.length && recTienePagoMovil(borrador)) {
      const u = capturas[capIdx] || capturas[0];
      const meta = capturaMeta.get(u);
      if (!meta || !meta.ocr) setTimeout(() => recEjecutarOcr(capIdx, false), 0);
    }
  }
  if (!$("#bancos")) {
    document.body.insertAdjacentHTML("beforeend", `<datalist id="bancos">${["Banesco", "Venezuela", "Mercantil", "Provincial", "BNC", "Bancamiga", "Tesoro", "Bicentenario", "Exterior", "Plaza"].map(x => `<option value="${x}">`).join("")}</datalist>`);
  }
}

function recEsperadoBs() {
  if (!borrador) return 0;
  const t = tasaHoy();
  return t ? Math.round(totalDe(borrador.pedido) * t * 100) / 100 : 0;
}

function recOcrComparacionHTML(datos, espBs) {
  const cmp = compararPagoConPedido(datos, espBs);
  if (cmp.estado === "coincide") {
    return `<div class="recOcrEstado ok">✅ Monto coincide exacto (${fbs(cmp.montoBs)})</div>`;
  }
  if (cmp.estado === "falta") {
    return `<div class="recOcrEstado bad">❌ No coincide · Leyó ${fbs(cmp.montoBs)} y faltan ${fbs(Math.abs(cmp.diferenciaBs))}</div>`;
  }
  if (cmp.estado === "sobra") {
    return `<div class="recOcrEstado warn">⚠️ Pagó de más · Leyó ${fbs(cmp.montoBs)} (+${fbs(cmp.diferenciaBs)})</div>`;
  }
  if (cmp.estado === "sin_monto") {
    return `<div class="recOcrEstado warn">⚠️ No se detectó el monto — verifica visualmente en el capture</div>`;
  }
  return "";
}

function recAlertaRefRepetidaHTML(ref, excluirPedidoId) {
  const refLimpia = String(ref || "").trim();
  if (!/^[A-Za-z0-9]{6,24}$/.test(refLimpia) || typeof refsUsadas !== "function") return "";
  const pedDup = refsUsadas(excluirPedidoId || "").get(refLimpia);
  if (!pedDup) return "";
  return `<div class="recOcrEstado bad">🚨 Referencia ${esc(refLimpia)} ya se usó en el pedido #${esc(pedDup)} (posible capture reenviado)</div>`;
}

function recOcrBoxHTML() {
  if (!borrador || !recTienePagoMovil(borrador)) return "";
  const u = capturas[capIdx];
  const meta = u ? capturaMeta.get(u) : null;
  const ocr = meta && meta.ocr ? meta.ocr : null;
  const txtPago = borrador.datosTextoPago || null;
  const espBs = recEsperadoBs();

  if (ocr && ocr.cargando) {
    return `<div class="recOcrBox loading icoTxt">${recIco("lupa")}<span>Leyendo referencia, banco y monto del capture (OCR)…</span></div>`;
  }

  if (ocr && ocr.error) {
    return `<div class="recOcrBox err">
      <div class="recOcrHead"><span class="icoTxt">${recIco("alerta")}<span>${esc(ocr.error)}</span></span><button type="button" class="btn ghost recMiniBtn" data-rec="ocrReleer">Reintentar</button></div>
    </div>`;
  }

  const esUsdt = recTieneUsdtSolo(borrador);
  const datos = (ocr && ocr.datos) || (txtPago && txtPago.datos) || null;
  if (!datos) return "";
  if (esUsdt) {
    const montoUsdt = Number(datos.montoUsd) || 0;
    const espUsd = Math.round(totalDe(borrador.pedido) * 100) / 100;
    const dif = montoUsdt > 0 && espUsd > 0 ? Math.round((montoUsdt - espUsd) * 100) / 100 : 0;
    const tol = Math.max(0.02, espUsd * 0.01);
    const est = !montoUsdt ? "warn" : Math.abs(dif) <= tol ? "ok" : dif < 0 ? "bad" : "warn";
    const estMsg = !montoUsdt
      ? `<div class="recOcrEstado warn">⚠️ No se detectó el monto USDT — verifica en el capture</div>`
      : est === "ok"
        ? `<div class="recOcrEstado ok">✅ Monto USDT coincide exacto (${montoUsdt.toFixed(2).replace(".", ",")} USDT)</div>`
        : dif < 0
          ? `<div class="recOcrEstado bad">❌ No coincide · Leyó ${montoUsdt.toFixed(2).replace(".", ",")} USDT y faltan ${Math.abs(dif).toFixed(2).replace(".", ",")} USDT</div>`
          : `<div class="recOcrEstado warn">⚠️ Pagó de más · Leyó ${montoUsdt.toFixed(2).replace(".", ",")} USDT (+${dif.toFixed(2).replace(".", ",")} USDT)</div>`;
    const dupHtml = recAlertaRefRepetidaHTML(datos.ref, borrador.pedido.id);
    return `<div class="recOcrBox ${dupHtml ? "bad" : est}">
      <div class="recOcrHead">
        <b class="icoTxt">${ocr ? `${recIco("lupa")}<span>Lectura del capture USDT (OCR)</span>` : `${recIco("chat")}<span>Datos enviados por el cliente</span>`}</b>
        <div class="acts">
          <button type="button" class="btn ghost recMiniBtn" data-rec="ocrAplicar">Aplicar datos</button>
          ${u ? `<button type="button" class="btn ghost recMiniBtn" data-rec="ocrReleer">${recIco("recargar")} Releer</button>` : ""}
        </div>
      </div>
      ${dupHtml}
      ${estMsg}
      <div class="recOcrChips">
        <span class="recOcrChip">ID / Ref: <b>${datos.ref ? esc(datos.ref) : "Sin detectar"}</b></span>
        <span class="recOcrChip">Monto: <b>${montoUsdt ? `${montoUsdt.toFixed(2).replace(".", ",")} USDT` : "Sin detectar"}</b></span>
        <span class="recOcrChip">Exchange: <b>${datos.banco ? esc(datos.banco) : "Binance"}</b></span>
      </div>
      ${ocr && ocr.texto ? `<details class="recOcrRaw"><summary>Ver texto leído del capture</summary><pre>${esc(ocr.texto)}</pre></details>` : ""}
    </div>`;
  }
  const cmp = compararPagoConPedido(datos, espBs);
  const montoFinal = cmp.montoBs || datos.montoBs;
  const dupHtml = recAlertaRefRepetidaHTML(datos.ref, borrador.pedido.id);

  return `<div class="recOcrBox ${dupHtml ? "bad" : cmp.estado === "coincide" ? "ok" : cmp.estado === "falta" ? "bad" : "warn"}">
    <div class="recOcrHead">
      <b class="icoTxt">${ocr ? `${recIco("lupa")}<span>Lectura del capture (OCR)</span>` : `${recIco("chat")}<span>Datos enviados por el cliente</span>`}</b>
      <div class="acts">
        <button type="button" class="btn ghost recMiniBtn" data-rec="ocrAplicar">Aplicar datos</button>
        ${u ? `<button type="button" class="btn ghost recMiniBtn" data-rec="ocrReleer">${recIco("recargar")} Releer</button>` : ""}
      </div>
    </div>
    ${dupHtml}
    ${recOcrComparacionHTML(datos, espBs)}
    <div class="recOcrChips">
      <span class="recOcrChip">Ref: <b>${datos.ref ? esc(datos.ref) : "Sin detectar"}</b></span>
      <span class="recOcrChip">Monto: <b>${montoFinal ? fbs(montoFinal) : "Sin detectar"}</b></span>
      <span class="recOcrChip">Banco: <b>${datos.banco ? esc(datos.banco) : "Sin detectar"}</b></span>
    </div>
    ${txtPago && txtPago.texto ? `<div class="recOcrQuote">“${esc(txtPago.texto)}”</div>` : ""}
    ${ocr && ocr.texto ? `<details class="recOcrRaw"><summary>Ver texto leído del capture</summary><pre>${esc(ocr.texto)}</pre></details>` : ""}
  </div>`;
}

function recVisorInfoHTML(u) {
  const meta = u ? capturaMeta.get(u) : null;
  const ocr = meta && meta.ocr ? meta.ocr : null;
  if (!ocr) return "";
  if (ocr.cargando) return `<div class="icoTxt">${recIco("lupa")}<span>Leyendo datos y monto del capture (OCR)…</span></div>`;
  if (ocr.error) return `<div class="msg w">${esc(ocr.error)}</div>`;
  const d = ocr.datos || {};
  const dupHtml = recAlertaRefRepetidaHTML(d.ref, borrador?.pedido?.id);
  if (recTieneUsdtSolo(borrador)) {
    const montoUsdt = Number(d.montoUsd) || 0;
    const espUsd = Math.round(totalDe(borrador.pedido) * 100) / 100;
    const dif = montoUsdt > 0 && espUsd > 0 ? Math.round((montoUsdt - espUsd) * 100) / 100 : 0;
    const tol = Math.max(0.02, espUsd * 0.01);
    const estMsg = !montoUsdt
      ? `<div class="recOcrEstado warn">⚠️ No se detectó el monto USDT — verifica en el capture</div>`
      : Math.abs(dif) <= tol
        ? `<div class="recOcrEstado ok">✅ Monto USDT coincide exacto (${montoUsdt.toFixed(2).replace(".", ",")} USDT)</div>`
        : dif < 0
          ? `<div class="recOcrEstado bad">❌ No coincide · Leyó ${montoUsdt.toFixed(2).replace(".", ",")} USDT y faltan ${Math.abs(dif).toFixed(2).replace(".", ",")} USDT</div>`
          : `<div class="recOcrEstado warn">⚠️ Pagó de más · Leyó ${montoUsdt.toFixed(2).replace(".", ",")} USDT (+${dif.toFixed(2).replace(".", ",")} USDT)</div>`;
    return `${dupHtml}${estMsg}
      <div class="visorOcrChips">
        <span class="visorOcrChip">ID / Ref: ${d.ref ? esc(d.ref) : "—"}</span>
        <span class="visorOcrChip">Monto: ${montoUsdt ? `${montoUsdt.toFixed(2).replace(".", ",")} USDT` : "—"}</span>
        <span class="visorOcrChip">Exchange: ${d.banco ? esc(d.banco) : "Binance"}</span>
      </div>`;
  }
  const espBs = recEsperadoBs();
  const cmp = compararPagoConPedido(d, espBs);
  const m = cmp.montoBs || d.montoBs;
  return `${dupHtml}${recOcrComparacionHTML(d, espBs)}
    <div class="visorOcrChips">
      <span class="visorOcrChip">Ref: ${d.ref ? esc(d.ref) : "—"}</span>
      <span class="visorOcrChip">Monto: ${m ? fbs(m) : "—"}</span>
      <span class="visorOcrChip">Banco: ${d.banco ? esc(d.banco) : "—"}</span>
    </div>`;
}

function recAplicarDatosPago(datos, opts = {}) {
  if (!borrador || !datos) return;
  if (recTieneUsdtSolo(borrador)) {
    const xU = borrador.pagos.find(y => y.forma === "USDT");
    if (!xU) return;
    const main = document.getElementById("main");
    let cambio = false;
    if (datos.ref && (opts.forzar || !xU.ref)) {
      xU.ref = String(datos.ref).replace(/[^A-Za-z0-9]/g, "").slice(0, 24);
      const inpRef = main?.querySelector(`input[data-p="${CSS.escape(xU.id)}"][data-f="ref"]`);
      if (inpRef) { inpRef.value = xU.ref; inpRef.classList.toggle("ok", /^[A-Za-z0-9]{6,24}$/.test(xU.ref)); }
      cambio = true;
    }
    if (datos.banco && (opts.forzar || !xU.banco)) {
      xU.banco = datos.banco;
      const inpB = main?.querySelector(`input[data-p="${CSS.escape(xU.id)}"][data-f="banco"]`);
      if (inpB) inpB.value = xU.banco;
      cambio = true;
    }
    if (Number(datos.montoUsd) > 0 && (opts.forzar || !xU._editado)) {
      xU.usdIn = Number(datos.montoUsd);
      const inpU = main?.querySelector(`input[data-p="${CSS.escape(xU.id)}"][data-f="usdIn"]`);
      if (inpU) inpU.value = String(xU.usdIn).replace(".", ",");
      cambio = true;
    }
    if (cambio) { guardarBorrador(); refrescarRevision(); }
    return;
  }
  const x = borrador.pagos.find(y => y.forma === "Pago móvil");
  if (!x) return;
  const main = document.getElementById("main");
  let cambio = false;

  if (datos.ref && (opts.forzar || !x.ref)) {
    x.ref = String(datos.ref).replace(/\D/g, "").slice(-6);
    const inpRef = main?.querySelector(`input[data-p="${CSS.escape(x.id)}"][data-f="ref"]`);
    if (inpRef) {
      inpRef.value = x.ref;
      inpRef.classList.toggle("ok", /^\d{6}$/.test(x.ref));
    }
    cambio = true;
  }

  if (datos.banco && (opts.forzar || !x.banco)) {
    x.banco = datos.banco;
    const card = main?.querySelector(`[data-pago-card="${CSS.escape(x.id)}"]`);
    const inpBanco = card?.querySelector(`input[data-p="${CSS.escape(x.id)}"][data-f="banco"]`);
    if (inpBanco) inpBanco.value = x.banco;
    card?.querySelectorAll("[data-rec='setBanco']").forEach(c => {
      c.setAttribute("aria-pressed", norm(c.dataset.banco) === norm(x.banco) ? "true" : "false");
    });
    cambio = true;
  }

  const cmp = compararPagoConPedido(datos, recEsperadoBs());
  const montoUsar = cmp.montoBs || datos.montoBs;
  if (montoUsar > 0 && (opts.forzar || !x._bsEditado)) {
    x.bs = montoUsar;
    const inpBs = main?.querySelector(`input[data-p="${CSS.escape(x.id)}"][data-f="bs"]`);
    if (inpBs) inpBs.value = String(montoUsar).replace(".", ",");
    cambio = true;
  }

  if (cambio) {
    guardarBorrador();
    refrescarRevision();
  }
}

function recBlobUrlABase64(url) {
  return fetch(url).then(r => r.blob()).then(blob => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ base64: String(reader.result || ""), mime: blob.type || "image/png" });
    reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
    reader.readAsDataURL(blob);
  }));
}

async function recEjecutarOcr(idx = capIdx, forzar = false) {
  const u = capturas[idx];
  if (!u || !borrador || recibirPausado) return;
  const borradorRef = borrador;
  const pedidoIdInicio = borrador.pedido?.id || "";
  const prev = capturaMeta.get(u) || {};
  if (!forzar && prev.ocr && (prev.ocr.cargando || prev.ocr.datos)) {
    if (prev.ocr.datos) recAplicarDatosPago(prev.ocr.datos, { forzar: false });
    return;
  }
  capturaMeta.set(u, { ...prev, ocr: { cargando: true } });
  const slot = $("#recOcrSlot");
  if (slot && idx === capIdx) slot.innerHTML = recOcrBoxHTML();

  try {
    const s = typeof sesionViva === "function" ? await sesionViva().catch(() => null) : null;
    if (!s || !s.access_token) throw new Error("Inicia sesión para leer el capture.");
    const esUsdt = recTieneUsdtSolo(borrador);
    const espBs = recEsperadoBs();
    const espUsd = Math.round(totalDe(borrador.pedido) * 100) / 100;
    const baseImg = prev.mediaPath ? { mediaPath: prev.mediaPath } : (await recBlobUrlABase64(u));
    const payload = esUsdt
      ? { ...baseImg, tipo: "usdt", esperadoUsd: espUsd }
      : { ...baseImg, tipo: "pm", esperadoBs: espBs };

    const r = await fetch(`${SB_URL}/api/wa/ocr`, {
      method: "POST",
      headers: { authorization: "Bearer " + s.access_token, "content-type": "application/json" },
      body: JSON.stringify(payload),
    });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d?.ok) throw new Error((d && d.message) || "No se pudo leer el capture.");
    capturaMeta.set(u, { ...prev, ocr: { cargando: false, texto: d.texto, datos: d.datos, comparacion: d.comparacion } });
    if (borrador !== borradorRef || recibirPausado || (borrador?.pedido?.id || "") !== pedidoIdInicio) return;
    if (capturas[capIdx] === u) {
      const s2 = $("#recOcrSlot");
      if (s2) s2.innerHTML = recOcrBoxHTML();
    }
    recAplicarDatosPago(d.datos, { forzar });
  } catch (err) {
    capturaMeta.set(u, { ...prev, ocr: { cargando: false, error: err.message || "Error al leer OCR." } });
    if (borrador !== borradorRef || recibirPausado || (borrador?.pedido?.id || "") !== pedidoIdInicio) return;
    if (capturas[capIdx] === u) {
      const s2 = $("#recOcrSlot");
      if (s2) s2.innerHTML = recOcrBoxHTML();
    }
  }
}

const REC_MEDIOS_DEV = ["Pago móvil", "USDT", "Punto", "Efectivo Bs", "Efectivo $"];
function recMediosCobrado(pedido) {
  const mapa = new Map(REC_MEDIOS_DEV.map(m => [m, 0]));
  vivos(pedido).filter(x => x.cobrado).forEach(x => {
    const m = (x.forma === "Vuelto" || x.forma === "Devolución") ? (x.medio || "") : x.forma;
    if (mapa.has(m)) mapa.set(m, mapa.get(m) + num(x.usd));
  });
  return REC_MEDIOS_DEV.map(medio => ({ medio, usd: Math.round(mapa.get(medio) * 100) / 100 }));
}
function recMedioPrincipal(pedido) {
  const lista = recMediosCobrado(pedido).filter(o => o.usd > 0.01);
  if (!lista.length) return "Efectivo $";
  return lista.sort((a, b) => b.usd - a.usd)[0].medio;
}

function abrirBorrador(pedido, modo, opts = {}) {
  limpiarDescarte();
  recibirPausado = false;
  capIdx = 0;
  capModo = "normal";
  const b = nuevoBorrador(JSON.parse(JSON.stringify(pedido)), modo);
  b.avisarPago = modo === "nuevo" && pedido.origen !== "mostrador";
  b.avisarCancelacion = false;
  b.pedirDelivery = modo === "nuevo" && pedido.entrega === "Delivery" && typeof dlvPedir === "function" && (typeof dlv === "undefined" || !dlv.sinSQL);
  verDatosPed = modo === "editar" || !pedido.items.length || !String(pedido.cliente || "").trim();
  if (modo === "nuevo") {
    const formaRaw = opts.forma || pedido.pago || "";
    const forma = /usdt|binance/i.test(formaRaw) ? "USDT" : /efectivo \$/i.test(formaRaw) ? "Efectivo $" : /efectivo/i.test(formaRaw) ? "Efectivo Bs" : /punto/i.test(formaRaw) ? "Punto" : "Pago móvil";
    if (pedido.origen === "mostrador" && !opts.forma) b.pagos = [];
    else {
      const pg = pagoNuevo(forma, totalDe(pedido));
      if (forma === "Efectivo $" || forma === "Efectivo Bs" || forma === "Punto") pg.cobrado = pedido.entrega === "Mostrador";
      if (forma === "Efectivo $" && num(pedido.pagaCon) > totalDe(pedido) + 0.01) {
        pg.pagaCon = num(pedido.pagaCon);
        const vmRaw = String(pedido.vueltoMedio || "").trim();
        if (/pago\s*m[oó]vil/i.test(vmRaw)) pg.vueltoMedio = "Pago móvil";
        else if (/efectivo\s*bs|bol[ií]vares|\bbs\b/i.test(vmRaw)) pg.vueltoMedio = "Efectivo Bs";
        else if (/divisa|efectivo\s*\$|\$/i.test(vmRaw)) pg.vueltoMedio = "Efectivo $";
      }
      b.pagos = [pg];
    }
  }
  if (modo === "devolver") {
    const cobrado = Math.round(vivos(pedido).filter(x => x.cobrado).reduce((a, x) => a + x.usd, 0) * 100) / 100;
    if (cobrado > 0.01) {
      const porMedio = recMediosCobrado(pedido);
      const devs = porMedio.filter(o => o.usd > 0.01).map(o => {
        const d = pagoNuevo("Devolución", Math.round(o.usd * 100) / 100);
        d.medio = o.medio;
        return d;
      });
      const sumDevs = devs.reduce((a, d) => a + num(d.usdIn), 0);
      if (devs.length && Math.abs(sumDevs - cobrado) <= 0.02) {
        b.pagos = devs;
      } else {
        const d = pagoNuevo("Devolución", cobrado);
        d.medio = recMedioPrincipal(pedido);
        b.pagos = [d];
      }
    }
  }
  borrador = b;
  guardarBorrador();
  tab = "nuevo";
  LS.set("pa.tab", tab);
  pintar();
  window.scrollTo(0, 0);
}

function leerTexto(t) {
  const d = leerPedido(t);
  if (!d.items.length) { toast("No encontré productos en ese mensaje. Revisa que sea el pedido completo."); return; }
  // Un ID igual de hace más de 3 días (por ejemplo, del año pasado) no es un cambio: es otro pedido
  if (d.id && pedidos[d.id] && Date.now() - (pedidos[d.id].creado || 0) > 3 * 864e5) {
    let n = 2;
    while (pedidos[`${d.id}-${n}`]) n++;
    d.id = `${d.id}-${n}`;
  }
  if (d.id && pedidos[d.id]) {
    // Mismo ID: si ya fue cancelado no reabrir; si sigue activo es un cambio
    const p = pedidos[d.id];
    if (p.devuelto || p.estado === "devuelto") {
      toast(`El pedido ${d.id} ya fue cancelado.`);
      return;
    }
    abrirBorrador(p, "editar");
    borrador.pedido.items = d.items;
    if (d.delivery) borrador.pedido.delivery = d.delivery;
    const dif = totalDe(borrador.pedido) - cubiertoDe(p);
    if (dif > 0.01) borrador.pagos.push(pagoNuevo("Pago móvil", dif));
    else if (dif < -0.01) borrador.pagos.push(pagoNuevo("Devolución", -dif));
    guardarBorrador();
    pintar();
    toast("Ese pedido ya estaba. Lo abrí para cambiarlo.");
    return;
  }
  const p = Object.assign(pedidoVacio("enlace"), d, { id: d.id || pedidoVacio("enlace").id, entrega: d.entrega || "Delivery" });
  abrirBorrador(p, "nuevo");
}

function guardarPedido() {
  const b = borrador, ah = ahoraCaracas(), quien = cfg.equipo || "Sin nombre";
  if (b && b.modo === "nuevo" && typeof cajaAbiertaHoy === "function" && !cajaAbiertaHoy()) {
    toast(typeof msgCajaCerrada === "function" ? msgCajaCerrada() : "La caja está cerrada. Administración o Encargado debe abrirla para vender.");
    return;
  }
  const r = revisar();
  if (!r.ok) { refrescarRevision(); return; }
  const anterior = pedidos[b.pedido.id];
  if ((b.modo === "editar" || b.modo === "devolver") && anterior && anterior.devuelto) {
    recibirPausado = false;
    borrador = null;
    guardarBorrador();
    toast("Este pedido ya fue devuelto en otro equipo.");
    pintar();
    return;
  }
  const p = Object.assign({}, b.pedido);
  if (!anterior) { p.creado = typeof ahoraReal === "function" ? ahoraReal().getTime() : Date.now(); p.fecha = ah.fecha; p.hora = ah.hora; p.turno = turnoDe(ah.h); p.por = quien; p.estado = "cocina"; }
  const red2 = n => Math.round(n * 100) / 100;
  const t = tasaHoy();
  const nuevos = b.pagos.flatMap(x => {
    const forma = x.forma === "Devolución" ? "Devolución" : x.forma;
    const usdVal = red2(usdDe(x));
    const pagaCon = forma === "Efectivo $" && num(x.pagaCon) > usdVal + 0.01 ? red2(num(x.pagaCon)) : 0;
    if (forma === "Efectivo $" && pagaCon > usdVal + 0.01) {
      const vuelto = red2(pagaCon - usdVal);
      const vMedio = ["Efectivo $", "Efectivo Bs", "Pago móvil"].includes(x.vueltoMedio) ? x.vueltoMedio : "Efectivo $";
      return [
        {
          id: x.id,
          forma: "Efectivo $",
          ref: "",
          banco: "",
          bs: 0,
          tasa: t,
          usd: pagaCon,
          cobrado: !!x.cobrado,
          pagaCon,
          vuelto,
          vueltoMedio: vMedio,
          quien,
          hora: ah.hora,
          fecha: ah.fecha,
        },
        {
          id: uid(),
          forma: "Vuelto",
          medio: vMedio,
          ref: vMedio === "Pago móvil" ? String(x.vueltoRef || "").trim() : "",
          telefono: "",
          banco: "",
          bs: vMedio === "Efectivo $" ? 0 : -(t ? red2(vuelto * t) : 0),
          tasa: t,
          usd: -vuelto,
          cobrado: !!x.cobrado,
          revisado: true,
          quien,
          hora: ah.hora,
          fecha: ah.fecha,
        },
      ];
    }
    let bsVal = x.forma === "USDT" ? 0 : num(x.bs);
    if (forma === "Devolución") {
      if (x.medio === "Efectivo $" || x.medio === "USDT") {
        bsVal = 0;
      } else {
        const origPagos = anterior ? vivos(anterior).filter(y => y.forma === x.medio && y.usd > 0) : [];
        const sumOrigUsd = origPagos.reduce((a, y) => a + num(y.usd), 0);
        const sumOrigBs = origPagos.reduce((a, y) => a + num(y.bs), 0);
        if (origPagos.length && sumOrigBs > 0 && Math.abs(sumOrigUsd - Math.abs(usdVal)) <= 0.02) {
          bsVal = -red2(sumOrigBs);
        } else {
          bsVal = -(t ? red2(Math.abs(usdVal) * t) : 0);
        }
      }
    }
    return [{
      id: x.id,
      forma,
      medio: x.forma === "Devolución" ? x.medio : undefined,
      ref: x.ref,
      banco: x.banco || (x.forma === "USDT" ? "Binance" : ""),
      bs: bsVal,
      tasa: t,
      usd: usdVal,
      cobrado: x.forma === "Pago móvil" || x.forma === "USDT" || x.forma === "Devolución" ? true : !!x.cobrado,
      revisado: x.forma === "Devolución" ? true : undefined,
      quien,
      hora: ah.hora,
      fecha: ah.fecha,
    }];
  });
  p.pagos = [...(anterior ? anterior.pagos.map(pago => ({ ...pago })) : []), ...nuevos];
  let esDeliveryCancel = false;
  let avisarCancel = false;
  let conDevolucion = false;
  let cancelarDlvPorCambio = false;
  if (b.modo === "devolver") {
    p.pagos.forEach(x => { if (!x.cobrado) x.anulado = true; });
    p.devuelto = true;
    p.merma = b.merma;
    p.estado = "devuelto";
    p.mototaxi = "";
    esDeliveryCancel = p.entrega === "Delivery" || anterior?.entrega === "Delivery" || !!recDeliveryActivo(p.id);
    avisarCancel = false;
    conDevolucion = nuevos.some(x => x.forma === "Devolución" && Math.abs(x.usd) > 0.01);
  } else if (anterior) {
    p.cambio = (anterior.cambio || 0) + 1;
    if (p.estado === "entregado" && p.origen !== "mostrador") p.estado = "cocina";
    if (anterior.entrega === "Delivery" && p.entrega !== "Delivery") {
      p.mototaxi = "";
      cancelarDlvPorCambio = true;
    }
  }
  p.impreso = false;
  p.rev = (anterior ? anterior.rev || 0 : 0) + 1;
  p.actualizado = Date.now();
  const waJid = b.waJid;
  const avisarPago = Boolean(b.avisarPago && b.modo === "nuevo");
  const pedirDlv = Boolean(b.pedirDelivery && b.modo === "nuevo" && p.entrega === "Delivery" && !p.mototaxi && typeof dlvPedir === "function");
  const volverAWa = Boolean(waJid && b.modo === "nuevo" && window.PA_WA && PA_WA.activo());
  if (!registrarPedido(p, { "pa.borrador": null })) return;
  if (waJid && window.PA_WA) PA_WA.vincular(waJid, p.id);
  if (b.modo === "devolver") {
    if (typeof deudaAnularPorPedido === "function") deudaAnularPorPedido(p.id, "Venta cancelada");
    if (esDeliveryCancel) {
      recCancelarDeliverySiActivo(p.id, true).then(res => {
        if (res.cancelado) toast(res.habiaRepartidor ? "Delivery cancelado y repartidor notificado." : "Delivery cancelado.");
      });
    }
    if (avisarCancel && window.PA_WA && PA_WA.avisarCancelacion) {
      PA_WA.avisarCancelacion(waJid, p, { conDevolucion, deliveryCancelado: esDeliveryCancel });
    }
  } else {
    if (window.PA_WA && PA_WA.desmarcarDescartado) PA_WA.desmarcarDescartado(p.id);
    if (cancelarDlvPorCambio) {
      recCancelarDeliverySiActivo(p.id, true).then(res => {
        if (res.cancelado) toast(res.habiaRepartidor ? "Delivery cancelado y repartidor notificado." : "Delivery cancelado.");
      });
    } else if (anterior && recDeliveryActivo(p.id) && typeof dlvRpc === "function" && typeof dlvDatosPedido === "function") {
      dlvRpc("dlv_pedir", { p: dlvDatosPedido(p, "") }).then(() => typeof dlvTraer === "function" && dlvTraer(true)).catch(() => {});
    }
    if (pedirDlv) dlvPedir(p.id, "").catch(() => {});
    if (avisarPago && window.PA_WA && PA_WA.avisarPagoVerificado) PA_WA.avisarPagoVerificado(waJid, p);
  }
  if (window.PA_WA && PA_WA.refrescarEstados) PA_WA.refrescarEstados();
  limpiarDescarte();
  recibirPausado = false;
  borrador = null;
  capturas = [];
  capIdx = 0;
  limpiarCompartidos();
  if (cfg.imprime && b.modo !== "devolver") imprimir([p]);
  recienLlego = p.id;
  if (volverAWa) {
    tab = "nuevo";
    LS.set("pa.tab", tab);
    pintar();
    toast(`${p.id} enviado a Cocina${pedirDlv ? " · buscando repartidor" : ""}.`, {
      accionLabel: "Ver Pedidos",
      ms: 4500,
      onAccion: () => { tab = "cocina"; LS.set("pa.tab", tab); pintar(); },
    });
  } else {
    toast(b.modo === "devolver" ? `${p.id} cancelado.` : anterior ? `${p.id} cambiado.` : `${p.id} registrado.`);
    tab = "cocina";
    LS.set("pa.tab", tab);
    pintar();
  }
  if (b.modo === "nuevo" && !anterior && typeof mostrarCompraExitosa === "function") {
    const tHoy = tasaHoy();
    const tot = totalDe(p);
    const vObj = vivos(p).find(x => x.forma === "Vuelto");
    const vAbs = vObj ? Math.abs(num(vObj.usd)) : 0;
    const vLbl = vObj ? (vObj.medio === "Efectivo $" ? "Divisas $" : vObj.medio) : "";
    const vTxt = vObj ? `${(vObj.medio === "Efectivo Bs" || vObj.medio === "Pago móvil") && tHoy ? fbs(vAbs * tHoy) : fmt(vAbs)} · ${vLbl}` : "";
    mostrarCompraExitosa({
      id: p.id,
      cliente: p.cliente || "",
      total: tot,
      totalBs: tHoy ? Math.round(tot * tHoy * 100) / 100 : 0,
      formas: vivos(p).filter(x => x.forma !== "Vuelto").map(x => x.banco ? `${x.forma} · ${x.banco}` : x.forma),
      vuelto: vAbs,
      vueltoTxt: vTxt,
      sub: pedirDlv ? "Enviado a Cocina · Buscando repartidor 🛵" : "Enviado a Cocina",
      botonLabel: volverAWa ? "Volver a WhatsApp" : "Continuar",
      onImprimir: () => imprimir([p]),
    });
  }
  sincronizar();
}

function agregarImagen(file) {
  if (!file || !file.type.startsWith("image/")) return false;
  const u = URL.createObjectURL(file);
  capturas.push(u);
  capturaMeta.set(u, { mediaPath: null, ocr: null });
  capIdx = capturas.length - 1;
  return true;
}

function abrirDB() {
  return new Promise((ok, mal) => {
    const r = indexedDB.open("pa-compartidos", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("items", { keyPath: "t" });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => mal(r.error);
  });
}

async function leerCompartidos() {
  // Lo compartido se queda guardado hasta que el pedido se guarda o se descarta, porque cada Compartir vuelve a abrir la app
  try {
    const db = await abrirDB();
    const todos = await new Promise(ok => {
      const q = db.transaction("items").objectStore("items").getAll();
      q.onsuccess = () => ok(q.result || []);
      q.onerror = () => ok([]);
    });
    const recientes = todos.filter(x => Date.now() - x.t < 30 * 60e3);
    const pendientes = recientes.filter(x => !x.usado);
    if (!pendientes.length) return;
    capturas.forEach(u => u.startsWith("blob:") && URL.revokeObjectURL(u));
    capturas = [];
    let fotos = 0;
    recientes.forEach(x => (x.files || []).forEach(f => { if (agregarImagen(f)) fotos++; }));
    const texto = pendientes.filter(x => x.text).map(x => x.text).join("\n");
    await new Promise(ok => {
      const tx = db.transaction("items", "readwrite");
      pendientes.forEach(x => tx.objectStore("items").put({ ...x, usado: true }));
      tx.oncomplete = ok;
      tx.onerror = ok;
    });
    tab = "nuevo";
    LS.set("pa.tab", tab);
    if (texto.trim() && !borrador) leerTexto(texto);
    else {
      pintar();
      if (!texto.trim() && fotos) toast(borrador ? "Capture agregado al pedido." : "Llegó el capture. Ahora comparte el mensaje del pedido.");
    }
  } catch (_) {}
}

async function limpiarCompartidos() {
  try {
    const db = await abrirDB();
    const tx = db.transaction("items", "readwrite");
    tx.objectStore("items").clear();
  } catch (_) {}
}

window.PA_RECIBIR = {
  estaPausado: () => recibirPausado,
  pausar: () => { recibirPausado = true; pintar(); },
  reanudar: () => { recibirPausado = false; tab = "nuevo"; LS.set("pa.tab", tab); pintar(); window.scrollTo(0, 0); },
  limpiarPausa: () => { recibirPausado = false; },
  resumenBorrador: () => borrador ? { id: borrador.pedido.id, cliente: borrador.pedido.cliente, items: (borrador.pedido.items || []).length, total: totalDe(borrador.pedido) } : null,
  extraerDatosPagoTexto,
  compararPagoConPedido,
  alertaRefRepetidaHTML: recAlertaRefRepetidaHTML,
  registrarCapturaMeta: (url, meta) => { if (url) capturaMeta.set(url, meta || {}); },
  aplicarDatosPago: (datos, opts) => recAplicarDatosPago(datos, opts),
  descartar: opts => ejecutarDescarte(opts),
};

function recActualizarTotalesUI(p) {
  const tot = totalDe(p), t = tasaHoy();
  const usdEl = $("#recTotUsd");
  if (usdEl) usdEl.textContent = fmt(tot);
  const bsEl = $("#recTotBs");
  if (bsEl && t) bsEl.textContent = fbs(tot * t);
  const totSpan = $("#recTotTxt");
  if (totSpan) totSpan.textContent = `${fmt(tot)}${t ? ` · ${fbs(tot * t)}` : ""}`;
}

function recRefrescarCapDock() {
  const dock = $("#recCapDock");
  if (dock) dock.outerHTML = recCaptureDockHTML();
  const slot = $("#recOcrSlot");
  if (slot) slot.innerHTML = recOcrBoxHTML();
  const u = capturas[capIdx];
  const meta = u ? capturaMeta.get(u) : null;
  if (u && (!meta || !meta.ocr)) recEjecutarOcr(capIdx, false);
}

// Eventos propios de Recibir
function iniciarEventosRecibir() {
  if (recEventosListos) return;
  const main = document.getElementById("main");
  if (!main) return;
  recEventosListos = true;

  main.addEventListener("click", e => {
    const recBtn = e.target.closest("[data-rec]");
    if (recBtn) {
      const act = recBtn.dataset.rec;
      if (act === "volverChat") { window.PA_RECIBIR.pausar(); return; }
      if (act === "copiarBs" && borrador) {
        const t = tasaHoy();
        const bs = t ? (Math.round(totalDe(borrador.pedido) * t * 100) / 100).toFixed(2).replace(".", ",") : "";
        if (bs && navigator.clipboard) {
          navigator.clipboard.writeText(bs).then(() => toast(`Copiado: ${bs} Bs`)).catch(() => {});
        }
        return;
      }
      if (act === "capPrev" && capturas.length > 1) {
        capIdx = (capIdx - 1 + capturas.length) % capturas.length;
        recRefrescarCapDock();
        return;
      }
      if (act === "capNext" && capturas.length > 1) {
        capIdx = (capIdx + 1) % capturas.length;
        recRefrescarCapDock();
        return;
      }
      if (act === "capTam") {
        capModo = capModo === "grande" ? "normal" : "grande";
        recRefrescarCapDock();
        return;
      }
      if (act === "capMini") {
        capModo = capModo === "mini" ? "normal" : "mini";
        recRefrescarCapDock();
        return;
      }
      if (act === "toggleDescUsdt" && borrador) {
        const p = borrador.pedido;
        const totPrev = totalDe(p);
        const sub = (p.items || []).reduce((a, i) => a + i.q * i.p, 0) + (p.delivery || 0);
        if (num(p.descuento) > 0.004) {
          p.descuento = 0;
          delete p.descuentoPct;
          delete p.descuentoMotivo;
        } else {
          p.descuento = Math.round(sub * 0.10 * 100) / 100;
          p.descuentoPct = 10;
          p.descuentoMotivo = "USDT 10%";
        }
        const totNuevo = totalDe(p);
        const x = borrador.pagos.find(y => y.id === recBtn.dataset.id);
        if (x && x.forma === "USDT" && (!x._editado || Math.abs(num(x.usdIn) - totPrev) <= 0.02)) {
          const otros = cubiertoDe(p, borrador.pagos.filter(y => y.id !== x.id).map(y => ({ usd: usdDe(y) })));
          x.usdIn = Math.max(0, Math.round((totNuevo - otros) * 100) / 100);
          x._editado = false;
        }
        guardarBorrador();
        pintar();
        return;
      }
      if (act === "setBanco" && borrador) {
        const x = borrador.pagos.find(y => y.id === recBtn.dataset.id);
        if (!x) return;
        x.banco = recBtn.dataset.banco || "";
        const card = recBtn.closest("[data-pago-card]");
        if (card) {
          const inp = card.querySelector(`input[data-p="${CSS.escape(x.id)}"][data-f="banco"]`);
          if (inp) inp.value = x.banco;
          card.querySelectorAll("[data-rec='setBanco']").forEach(c => {
            c.setAttribute("aria-pressed", norm(c.dataset.banco) === norm(x.banco) ? "true" : "false");
          });
        }
        guardarBorrador();
        refrescarRevision();
        return;
      }
      if (act === "setPagaCon" && borrador) {
        const x = borrador.pagos.find(y => y.id === recBtn.dataset.id);
        if (!x) return;
        x.pagaCon = Number(recBtn.dataset.val) || 0;
        if (x.pagaCon === 0) { x.vueltoMedio = ""; x.vueltoRef = ""; }
        guardarBorrador();
        pintar();
        return;
      }
      if (act === "setVueltoMedio" && borrador) {
        const x = borrador.pagos.find(y => y.id === recBtn.dataset.id);
        if (!x) return;
        x.vueltoMedio = recBtn.dataset.val || "";
        if (x.vueltoMedio !== "Pago móvil") x.vueltoRef = "";
        guardarBorrador();
        pintar();
        return;
      }
      if ((act === "bsExacto" || act === "montoExacto") && borrador) {
        const x = borrador.pagos.find(y => y.id === recBtn.dataset.id);
        if (!x) return;
        const p = borrador.pedido;
        const otros = cubiertoDe(p, borrador.pagos.filter(y => y.id !== x.id).map(y => ({ usd: usdDe(y) })));
        const restaUsd = Math.max(0, totalDe(p) - otros);
        if (x.forma === "Efectivo $" || x.forma === "USDT") {
          const exactUsd = Math.round(restaUsd * 100) / 100;
          x.usdIn = exactUsd;
          const inp = main.querySelector(`input[data-p="${CSS.escape(x.id)}"][data-f="usdIn"]`);
          if (inp) inp.value = String(exactUsd).replace(".", ",");
        } else {
          const t = tasaHoy();
          if (!t) return;
          const exactBs = Math.round(restaUsd * t * 100) / 100;
          x.bs = exactBs;
          x._bsEditado = true;
          const inp = main.querySelector(`input[data-p="${CSS.escape(x.id)}"][data-f="bs"]`);
          if (inp) inp.value = String(exactBs).replace(".", ",");
        }
        guardarBorrador();
        refrescarRevision();
        return;
      }
      if (act === "ocrReleer" && capturas[capIdx]) {
        recEjecutarOcr(capIdx, true);
        return;
      }
      if (act === "ocrAplicar" && borrador) {
        const u = capturas[capIdx];
        const meta = u ? capturaMeta.get(u) : null;
        const datos = (meta && meta.ocr && meta.ocr.datos) || (borrador.datosTextoPago && borrador.datosTextoPago.datos);
        if (datos) {
          recAplicarDatosPago(datos, { forzar: true });
          toast("Datos aplicados al pago.");
        }
        return;
      }
    }

    const b = e.target.closest("[data-a]");
    if (!b || tab !== "nuevo") return;
    const a = b.dataset.a;
    if (a === "leer") { leerTexto($("#pegar").value); return; }
    if (!borrador || recibirPausado) return;
    if (!["menos", "mas", "quitar", "add", "pago", "qpago", "descartar", "descartarAvisar", "irDevolver", "guardar", "verCap", "qCap"].includes(a)) return;

    const p = borrador.pedido;
    if (a === "verCap") { const u = capturas[+b.dataset.k]; if (u) mostrarFoto(u, { infoHTML: recVisorInfoHTML(u) }); return; }
    if (a === "qCap") {
      const u = capturas.splice(+b.dataset.k, 1)[0];
      if (u) {
        capturaMeta.delete(u);
        if (u.startsWith("blob:")) URL.revokeObjectURL(u);
      }
      if (capIdx >= capturas.length) capIdx = Math.max(0, capturas.length - 1);
      pintar();
      return;
    }
    if (a === "menos" || a === "mas") { const it = p.items[+b.dataset.k]; it.q += a === "mas" ? 1 : -1; if (it.q <= 0) p.items.splice(+b.dataset.k, 1); recRecalcularDescUsdt(p); }
    if (a === "quitar") { p.items.splice(+b.dataset.k, 1); recRecalcularDescUsdt(p); }
    if (a === "add") {
      const lista = recProdsCache.length ? recProdsCache : productos();
      const x = lista[+b.dataset.k];
      if (!x) return;
      const f = p.items.find(i => norm(i.n) === norm(x.n) && norm(i.d) === norm(x.d || ""));
      if (f) f.q++;
      else p.items.push({ q: 1, n: x.n, d: x.d || "", p: x.p, ...(x.bsFijo ? { bsFijo: x.bsFijo } : {}) });
      recRecalcularDescUsdt(p);
    }
    if (a === "pago") {
      const nuevaForma = b.dataset.f;
      const unico = borrador.modo === "nuevo" && borrador.pagos.length === 1 ? borrador.pagos[0] : null;
      const cardIntacta = unico && !unico._editado && !unico.visto && !String(unico.ref || "").trim();
      if (cardIntacta && nuevaForma !== "Devolución" && nuevaForma !== unico.forma) {
        if (unico.forma === "USDT" && p.descuentoMotivo === "USDT 10%") {
          p.descuento = 0;
          delete p.descuentoPct;
          delete p.descuentoMotivo;
        }
        const pg = pagoNuevo(nuevaForma, totalDe(p));
        if (nuevaForma === "Efectivo $" || nuevaForma === "Efectivo Bs" || nuevaForma === "Punto") pg.cobrado = p.entrega === "Mostrador";
        borrador.pagos = [pg];
      } else if (borrador.modo === "devolver") {
        const cobradoPrev = vivos(p).filter(x => x.cobrado).reduce((sum, x) => sum + x.usd, 0);
        const yaDev = borrador.pagos.reduce((sum, x) => sum + Math.abs(usdDe(x)), 0);
        const faltaDev = Math.max(0, cobradoPrev - yaDev);
        const d = pagoNuevo("Devolución", faltaDev);
        d.medio = recMedioPrincipal(p);
        borrador.pagos.push(d);
      } else {
        const cub = cubiertoDe(p, borrador.pagos.map(x => ({ usd: usdDe(x) })));
        const falta = Math.max(0, totalDe(p) - cub);
        const pg = pagoNuevo(nuevaForma, nuevaForma === "Devolución" ? Math.max(0, cub - totalDe(p)) : falta);
        if (nuevaForma === "Efectivo $" || nuevaForma === "Efectivo Bs" || nuevaForma === "Punto") pg.cobrado = p.entrega === "Mostrador";
        borrador.pagos.push(pg);
      }
    }
    if (a === "qpago") {
      borrador.pagos = borrador.pagos.filter(x => x.id !== b.dataset.id);
      if (!borrador.pagos.some(x => x.forma === "USDT") && p.descuentoMotivo === "USDT 10%") {
        p.descuento = 0;
        delete p.descuentoPct;
        delete p.descuentoMotivo;
      }
    }
    if (a === "descartar") {
      if (borrador.modo === "editar") {
        limpiarDescarte();
        capturas.forEach(u => u.startsWith("blob:") && URL.revokeObjectURL(u));
        recibirPausado = false;
        borrador = null;
        capturas = [];
        capIdx = 0;
        guardarBorrador();
        pintar();
        return;
      }
      if (!descartarArmado) {
        descartarArmado = true;
        if (descartarTimer) clearTimeout(descartarTimer);
        descartarTimer = setTimeout(() => {
          descartarArmado = false;
          descartarTimer = null;
          if (borrador) pintar();
        }, 5000);
        pintar();
        return;
      }
      ejecutarDescarte();
      return;
    }
    if (a === "descartarAvisar") { ejecutarDescarte({ avisarCliente: true }); return; }
    if (a === "irDevolver") {
      const real = pedidos[p.id];
      if (real && !real.devuelto && real.estado !== "devuelto") abrirBorrador(real, "devolver");
      else toast("Este pedido ya fue cancelado.");
      return;
    }
    if (a === "guardar") { guardarPedido(); return; }
    guardarBorrador();
    pintar();
  });

  main.addEventListener("input", e => {
    const el = e.target;
    if (el.id === "recProdBuscar") { filtrarBloque(el.value, $("#recProdLista"), "button[data-nm]"); return; }
    if (!borrador || recibirPausado) return;
    if (el.dataset.p) {
      const x = borrador.pagos.find(y => y.id === el.dataset.p);
      if (!x) return;
      const f = el.dataset.f;
      if (f === "visto") {
        x.visto = el.checked;
        el.closest(".recVistoCard")?.classList.toggle("on", x.visto);
      } else if (f === "cobrado") {
        x.cobrado = el.value === "1";
        guardarBorrador();
        pintar();
        return;
      } else if (f === "medio") {
        x.medio = el.value;
        if (x.medio !== "Pago móvil" && x.medio !== "USDT") x.ref = "";
        guardarBorrador();
        pintar();
        return;
      } else if (f === "ref") {
        const esRefUsdt = x.forma === "USDT" || (x.forma === "Devolución" && x.medio === "USDT");
        x.ref = esRefUsdt
          ? el.value.replace(/[^A-Za-z0-9]/g, "").slice(0, 24)
          : el.value.replace(/\D/g, "").slice(0, 6);
        if (el.value !== x.ref) el.value = x.ref;
        el.classList.toggle("ok", esRefUsdt ? /^[A-Za-z0-9]{6,24}$/.test(x.ref) : /^\d{6}$/.test(x.ref));
      } else if (f === "vueltoRef") {
        x.vueltoRef = el.value.replace(/\D/g, "").slice(0, 6);
        if (el.value !== x.vueltoRef) el.value = x.vueltoRef;
      } else if (f === "pagaCon") {
        const habiaVuelto = num(x.pagaCon) > num(x.usdIn) + 0.01;
        x.pagaCon = el.value;
        const hayVueltoAhora = num(x.pagaCon) > num(x.usdIn) + 0.01;
        if (!hayVueltoAhora) { x.vueltoMedio = ""; x.vueltoRef = ""; }
        guardarBorrador();
        if (habiaVuelto !== hayVueltoAhora) {
          pintar();
          const reInp = main.querySelector(`input[data-p="${CSS.escape(x.id)}"][data-f="pagaCon"]`);
          if (reInp) { reInp.focus(); reInp.setSelectionRange(reInp.value.length, reInp.value.length); }
        } else {
          refrescarRevision();
        }
        return;
      } else {
        x[f] = el.value;
        if (f === "bs" || f === "usdIn") x._editado = true;
        if (f === "bs") x._bsEditado = true;
        if (f === "banco") {
          const card = el.closest("[data-pago-card]");
          card?.querySelectorAll("[data-rec='setBanco']").forEach(c => {
            c.setAttribute("aria-pressed", norm(c.dataset.banco) === norm(x.banco) ? "true" : "false");
          });
        }
      }
      guardarBorrador();
      refrescarRevision();
      return;
    }
    if (el.id && el.id.startsWith("e-")) {
      const p = borrador.pedido, k = el.id.slice(2);
      if (k === "avisarPago") {
        borrador.avisarPago = el.checked;
        el.closest(".recAvisoCard")?.classList.toggle("on", borrador.avisarPago);
        guardarBorrador();
        return;
      }
      if (k === "avisarCancelacion") {
        borrador.avisarCancelacion = el.checked;
        el.closest(".recAvisoCard")?.classList.toggle("on", borrador.avisarCancelacion);
        guardarBorrador();
        return;
      }
      if (k === "pedirDelivery") {
        borrador.pedirDelivery = el.checked;
        el.closest(".recAvisoCard")?.classList.toggle("on", borrador.pedirDelivery);
        guardarBorrador();
        return;
      }
      if (k === "delivery") {
        p.delivery = Math.max(0, num(el.value));
        recRecalcularDescUsdt(p);
        guardarBorrador();
        recActualizarTotalesUI(p);
        refrescarRevision();
        return;
      }
      if (k === "entrega") {
        p[k] = el.value;
        if (el.value !== "Delivery") {
          p.delivery = 0;
          p.mototaxi = "";
        }
        if (borrador.modo === "nuevo") {
          borrador.pedirDelivery = el.value === "Delivery" && typeof dlvPedir === "function" && (typeof dlv === "undefined" || !dlv.sinSQL);
          if (borrador.pagos?.length === 1 && !borrador.pagos[0]._editado && !borrador.pagos[0]._bsEditado) {
            const pg = pagoNuevo(borrador.pagos[0].forma, totalDe(p));
            if (pg.forma === "Efectivo $" || pg.forma === "Efectivo Bs" || pg.forma === "Punto") pg.cobrado = p.entrega === "Mostrador";
            borrador.pagos = [pg];
          }
        }
        guardarBorrador();
        pintar();
        return;
      }
      if (k === "merma") borrador.merma = el.checked;
      else p[k] = el.value;
      guardarBorrador();
      refrescarRevision();
    }
  });

  main.addEventListener("toggle", e => {
    if (e.target.id === "agregar") verAgregar = e.target.open;
    if (e.target.id === "recDatosSec") {
      verDatosPed = e.target.open;
      const prev = e.target.querySelector(".recSecPrev");
      if (prev) prev.hidden = verDatosPed;
    }
  }, true);

  main.addEventListener("change", e => {
    if (e.target.id === "capSubir") {
      const f = e.target.files[0];
      e.target.value = "";
      if (f && agregarImagen(f)) pintar();
      return;
    }
    if (e.target.id === "e-entrega" || e.target.dataset.f === "cobrado" || e.target.dataset.f === "medio") {
      e.target.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
}

if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciarEventosRecibir);
else iniciarEventosRecibir();

document.addEventListener("paste", e => {
  if (tab !== "nuevo") return;
  const enWaCampo = !!e.target.closest?.(".waWrap input, .waWrap textarea");
  const items = [...(e.clipboardData?.items || [])];
  const img = items.find(i => i.type.startsWith("image/"));
  if (img && !enWaCampo) {
    e.preventDefault();
    if (borrador && recEsPagoFisico(borrador)) { toast("Este pedido es en pago físico. Cambia a Pago móvil para usar capture."); return; }
    agregarImagen(img.getAsFile()); pintar(); toast("Capture agregado."); return;
  }
  if (enWaCampo) return;
  const t = e.clipboardData?.getData("text/plain") || "";
  if (!borrador && /ID de venta|PEDIDO/i.test(t) && e.target.id !== "pegar") { e.preventDefault(); leerTexto(t); }
  else if (!borrador && e.target.id === "pegar" && /ID de venta|PEDIDO/i.test(t)) { setTimeout(() => leerTexto($("#pegar").value), 0); }
});

document.addEventListener("dragover", e => {
  if (tab === "nuevo") { e.preventDefault(); $("#drop")?.classList.add("over"); }
});

document.addEventListener("dragleave", () => $("#drop")?.classList.remove("over"));

document.addEventListener("drop", e => {
  if (tab !== "nuevo") return;
  e.preventDefault();
  $("#drop")?.classList.remove("over");
  const files = [...(e.dataTransfer?.files || [])];
  if (files.some(f => f && f.type.startsWith("image/")) && borrador && recEsPagoFisico(borrador)) {
    toast("Este pedido es en pago físico. Cambia a Pago móvil para usar capture.");
    return;
  }
  let n = 0;
  files.forEach(f => { if (agregarImagen(f)) n++; });
  const t = e.dataTransfer?.getData("text/plain");
  if (t && !borrador) leerTexto(t);
  else if (n) pintar();
});

// Estilos del flujo móvil-primero de Recibir
document.head.insertAdjacentHTML("beforeend", `<style>
  .recTopBar { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:10px; min-width:0; max-width:100%; }
  .recTopIzq { display:flex; align-items:center; gap:10px; min-width:0; max-width:100%; }
  .recTopIzq > div { min-width:0; }
  .recTopIzq .id { display:block; overflow-wrap:anywhere; }
  .recTit { margin:0; font:800 1.12rem var(--display); line-height:1.1; }
  .recTotPill { display:flex; align-items:center; gap:8px; background:var(--surface); border:1.5px solid var(--line); border-radius:12px; padding:6px 10px; max-width:100%; flex-wrap:wrap; }
  .recTotNums { display:grid; line-height:1.15; text-align:right; font-variant-numeric:tabular-nums; }
  .recTotNums b { font:800 1.02rem var(--display); }
  .recTotNums small { color:var(--muted); font-size:.76rem; font-weight:700; }
  .recMiniBtn { padding:5px 10px !important; font-size:.78rem !important; min-height:32px; border-radius:8px !important; }
  .recLayout { display:grid; gap:12px; align-items:start; min-width:0; max-width:100%; }
  .recLayout.conCap { grid-template-columns:1fr; }
  @media (min-width:960px) {
    .recLayout.conCap { grid-template-columns:minmax(290px, 370px) minmax(0, 1fr); gap:16px; }
    .recCapDock { position:sticky; top:calc(var(--topH, 52px) + 10px); }
  }
  @media (max-width:959px) {
    .recCapDock { position:sticky; top:var(--topH, 52px); z-index:12; box-shadow:0 6px 18px rgba(0,0,0,.14); }
  }
  .recCapDock { background:var(--surface); border:1.5px solid var(--brand); border-radius:14px; overflow:hidden; display:grid; min-width:0; max-width:100%; }
  .recCapBar { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:7px 10px; background:var(--warnbg); border-bottom:1px solid var(--line); flex-wrap:wrap; }
  .recCapTit { display:flex; align-items:center; gap:6px; font-size:.86rem; }
  .recCapNav { display:inline-flex; gap:4px; }
  .recCapBtns { display:flex; align-items:center; gap:5px; }
  .recCapFrame { background:#111; display:flex; justify-content:center; align-items:center; overflow:hidden; }
  .recCapFrame.normal { height:clamp(180px, 34dvh, 300px); }
  .recCapFrame.grande { height:clamp(280px, 52dvh, 480px); }
  @media (min-width:960px) {
    .recCapFrame.normal { height:auto; max-height:calc(100dvh - 160px); }
    .recCapFrame.grande { height:auto; max-height:calc(100dvh - 120px); }
  }
  .recCapFrame img { width:100%; height:100%; object-fit:contain; cursor:zoom-in; display:block; }
  .recCol { display:grid; gap:12px; min-width:0; }
  .recPaso { border-width:2px; grid-template-columns:minmax(0, 1fr); min-width:0; max-width:100%; }
  .recPagoMovil { display:grid; grid-template-columns:minmax(0, 1fr); gap:10px; min-width:0; max-width:100%; }
  .recPmGrid { display:grid; grid-template-columns:repeat(auto-fit, minmax(min(100%, 150px), 1fr)); gap:10px; }
  .recRefInp { font:800 1.28rem ui-monospace, SFMono-Regular, Menlo, monospace !important; letter-spacing:.14em; text-align:center; }
  .recRefInp.ok { border-color:var(--ok) !important; background:var(--okbg); }
  .recBsRow { display:flex; gap:6px; align-items:center; }
  .recBsRow input { flex:1; min-width:0; }
  .recBancoBloque { display:grid; gap:6px; }
  .recLbl { font-size:.82rem; font-weight:700; color:var(--muted); }
  .recBancoChips { display:flex; flex-wrap:wrap; gap:6px; }
  .recBancoChip { border:1px solid var(--line); background:var(--surface); color:var(--fg); border-radius:999px; padding:6px 11px; font:700 .8rem var(--body); cursor:pointer; }
  .recBancoChip[aria-pressed="true"] { background:var(--brand); color:var(--onbrand); border-color:var(--brand); }
  .recVueltoBloque { display:grid; grid-template-columns:minmax(0, 1fr); gap:6px; padding-top:4px; border-top:1px dashed var(--line); min-width:0; max-width:100%; }
  .recVueltoRes { background:var(--warnbg); color:var(--fg); border:1px solid #F2B705; border-radius:8px; padding:6px 9px; font-size:.83rem; }
  .recVistoCard { display:flex; align-items:center; gap:10px; padding:11px 12px; border-radius:12px; border:1.5px solid var(--line); background:var(--surface); cursor:pointer; font-weight:800; transition:background .15s, border-color .15s; }
  .recVistoCard input { width:22px; height:22px; accent-color:var(--ok); flex:none; }
  .recVistoCard.on { border-color:var(--ok); background:var(--okbg); color:var(--ok); }
  .recAvisoCard { display:flex; align-items:center; gap:10px; padding:9px 12px; border-radius:10px; border:1px solid var(--line); background:var(--bg); cursor:pointer; font-size:.86rem; }
  .recAvisoCard input { width:19px; height:19px; accent-color:var(--ok); flex:none; }
  .recAvisoCard.on { border-color:#00a884; background:rgba(0,168,132,.1); }
  .recAcciones { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
  .recGuardarBtn { flex:1 1 200px; min-width:0; }
  .recDescartar.confirmar { background:var(--badbg); color:var(--bad); border:1.5px solid var(--bad); border-radius:10px; padding:8px 12px; font-weight:800; text-decoration:none; }
  .recDescartarAvisar { border-color:var(--bad) !important; color:var(--bad) !important; font-weight:800; }
  .recSec { padding:0; overflow:hidden; }
  .recSecSum { list-style:none; cursor:pointer; padding:12px; display:flex; align-items:center; justify-content:space-between; gap:10px; }
  .recSecSum::-webkit-details-marker { display:none; }
  .recSecSum b { display:block; font-size:.96rem; }
  .recSecSum small { color:var(--muted); font-size:.82rem; }
  .recSecPrev { padding:0 12px 12px; display:grid; gap:6px; }
  .recMiniItems { display:flex; flex-wrap:wrap; gap:6px; }
  .recItemPill { background:var(--bg); border:1px solid var(--line); border-radius:8px; padding:4px 8px; font-size:.8rem; }
  .recSecBody { padding:0 12px 12px; display:grid; grid-template-columns:minmax(0, 1fr); gap:10px; border-top:1px dashed var(--line); padding-top:10px; min-width:0; max-width:100%; }
  .recOcrBox { border:1.5px solid var(--line); border-radius:12px; padding:10px; display:grid; grid-template-columns:minmax(0, 1fr); gap:7px; background:var(--bg); font-size:.84rem; min-width:0; max-width:100%; }
  .recOcrBox.loading { background:var(--warnbg); border-color:#F2B705; font-weight:700; }
  .recOcrBox.ok { border-color:var(--ok); background:var(--okbg); }
  .recOcrBox.bad { border-color:var(--bad); background:var(--badbg); }
  .recOcrBox.warn { border-color:#F2B705; background:var(--warnbg); }
  .recOcrHead { display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; }
  .recOcrEstado { font-weight:800; font-size:.88rem; }
  .recOcrEstado.ok { color:var(--ok); }
  .recOcrEstado.bad { color:var(--bad); }
  .recOcrEstado.warn { color:var(--fg); }
  .recOcrChips { display:flex; flex-wrap:wrap; gap:6px; }
  .recOcrChip { background:var(--surface); border:1px solid var(--line); border-radius:8px; padding:4px 8px; font-size:.8rem; }
  .recOcrQuote { background:var(--surface); border-left:3px solid #00a884; padding:6px 9px; border-radius:6px; font-size:.81rem; white-space:pre-wrap; }
  .recOcrRaw summary { cursor:pointer; font-size:.76rem; color:var(--muted); font-weight:700; }
  .recOcrRaw pre { margin:6px 0 0; white-space:pre-wrap; word-break:break-word; font-size:.74rem; max-height:140px; overflow:auto; background:var(--surface); padding:8px; border-radius:8px; border:1px solid var(--line); }
  @media (max-width:899px), (pointer:coarse) {
    .recBancoChip { min-height:38px; padding:8px 12px; touch-action:manipulation; }
    .recMiniBtn { min-height:36px; touch-action:manipulation; }
  }
</style>`);
