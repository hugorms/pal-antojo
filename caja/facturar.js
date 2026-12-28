// Módulo Facturar / Vender / Pasar a Caja / Cobro / QR / Cámara / OCR / Vuelto.
// Se carga ANTES del script principal de caja/index.html (mismo patrón que deudas.js, gastos.js y recibir.js):
// aquí se declaran funciones y estado; las utilidades de la caja ($, esc, num, fmt, fbs, LS, pedidos, tab, cfg...) se usan al ejecutarse.
"use strict";

const facLeer = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; } };
let facVista = "auto";      // PC/Tablet: "auto" | "factura" | "por_cobrar"
let facMobVista = "catalogo"; // Teléfono: "catalogo" | "por_cobrar"

function esCuentaPorCobrar(p) { return Boolean(p && !p.devuelto && p.estado === "por_cobrar"); }
function cuentasPorCobrarLista() { return Object.values(pedidos).filter(esCuentaPorCobrar).sort((a, b) => (b.actualizado || b.creado || 0) - (a.actualizado || a.creado || 0)); }
function ventaVacia(extra = {}) {
  return {
    items: [], pagos: [], paso: "agregar", cat: null, elegir: null,
    vueltoForma: "", vueltoUsdParte: "", vueltoMixBsMedio: "Efectivo Bs", vueltoRef: "",
    cuentaId: "", cliente: "", nota: "", atendio: "", pasarCaja: false, descUsdt: false,
    ...extra,
  };
}
let venta = (() => {
  const raw = facLeer("pa.venta", null);
  const v = ventaVacia(raw && typeof raw === "object" ? raw : {});
  if (!Array.isArray(v.items)) v.items = [];
  if (!Array.isArray(v.pagos)) v.pagos = [];
  if (typeof v.vueltoForma !== "string") v.vueltoForma = "";
  if (typeof v.vueltoUsdParte !== "string") v.vueltoUsdParte = "";
  if (v.vueltoMixBsMedio !== "Pago móvil") v.vueltoMixBsMedio = "Efectivo Bs";
  if (typeof v.vueltoRef !== "string") v.vueltoRef = "";
  if (typeof v.cuentaId !== "string") v.cuentaId = "";
  if (typeof v.cliente !== "string") v.cliente = "";
  if (typeof v.nota !== "string") v.nota = "";
  if (typeof v.atendio !== "string") v.atendio = "";
  v.pasarCaja = Boolean(v.pasarCaja);
  v.descUsdt = Boolean(v.descUsdt);
  return v;
})();
const guardarVenta = () => LS.set("pa.venta", venta);
const catsVenta = (hay = existencias()) => {
  const ahora = turnoDe(ahoraCaracas().h) === "Día" ? "dia" : "noche";
  const vis = menuVenta.filter(c => !c.oculta && filasVenta(c).some(f => filaVendible(c, f, hay)));
  // Primero lo que se vende en este turno
  return [...vis.filter(c => (c.turnos || []).includes(ahora)), ...vis.filter(c => !(c.turnos || []).includes(ahora))];
};
// Mismo nombre que pone el enlace en el mensaje, para que Pedidos, Cierre e inventario lo reconozcan
function nombreVenta(c, it) {
  if (c.prefijo === "Empanada") return `Empanada de ${it.name.toLowerCase()}`.replace("de pa'l antojo", "Pa'l Antojo");
  if (c.prefijo === "Hamburguesa") return `Hamburguesa ${it.name}`;
  return it.name;
}
function filaVendible(c, f, hay = existencias()) {
  return Boolean(f && f.it && !f.it.agotado);
}
// Una fila por sabor; cada fila da sus opciones (tamaño y extras) ya armadas, cada una con su precio
function filasVenta(c) {
  const out = [];
  (c && Array.isArray(c.items) ? c.items : []).forEach((it, ii) => (it && Array.isArray(it.flavors) && it.flavors.length ? it.flavors : [null]).forEach((f, fi) => out.push({ c, it, ii, f, fi, label: f || (it && it.name) || "", sub: f && c.items.length > 1 ? it.name : ((it && it.desc) || "") })));
  return out;
}
function opcionesVenta(it, f) {
  const tams = it.sizes && it.sizes.length ? it.sizes : [[null, it.price, it.priceBs]];
  const ex = it.extras || [], out = [];
  const t = tasaHoy() || 939.3233;
  tams.forEach(([tam, p, pBs]) => {
    const baseBs = Number(pBs) > 0 ? Number(pBs) : 0;
    for (let m = 0; m < (1 << ex.length); m++) {
      const parts = [], usados = ex.filter((_, i) => m & (1 << i));
      if (f) parts.push(f); if (tam) parts.push(tam); usados.forEach(e => parts.push(e.label.toLowerCase()));
      let precioUsd = Number(p) || 0, bsFijo = 0;
      const extrasCompatBs = usados.every(e => Number(e.priceBs) > 0 || ((Number(e.priceBs) || 0) === 0 && (Number(e.price) || 0) === 0));
      if (baseBs > 0 && extrasCompatBs) {
        bsFijo = baseBs + usados.reduce((a, e) => a + (Number(e.priceBs) || 0), 0);
        precioUsd = bsFijo / t;
      } else {
        precioUsd = (baseBs > 0 ? baseBs / t : precioUsd) + usados.reduce((a, e) => a + (Number(e.priceBs) > 0 ? Number(e.priceBs) / t : (Number(e.price) || 0)), 0);
      }
      out.push({ d: parts.join(" · "), p: precioUsd, bsFijo, etiqueta: [tam, ...usados.map(e => e.label)].filter(Boolean).join(" + ") || "Normal" });
    }
  });
  return out;
}
const sinFotoCaja = new Set();
if (typeof precargarFotosCaja === "function" && typeof menuVenta !== "undefined") precargarFotosCaja(menuVenta);
const foto = (c, it, sabor) => fotoUrlVer(c.fotoPorProducto && it ? ((sabor && it.flavorFotos && it.flavorFotos[sabor]) || it.fotoUrl || "") : c.fotoUrl || "");
const fotoHTML = (url, icono, cls) => {
  if (!url || sinFotoCaja.has(url)) return `<span class="vph ${cls || ""}" aria-hidden="true">${esc(icono || "🍽️")}</span>`;
  return `<span class="vph ${cls || ""} con-foto" aria-hidden="true"><img src="${esc(url)}" data-fb="${esc(url)}" data-ico="${esc(icono || "🍽️")}" alt="" decoding="sync" onerror="sinFotoCaja.add(this.dataset.fb); const p=this.parentElement; if(p){p.classList.remove('con-foto'); p.textContent=this.dataset.ico||'🍽️';} else this.remove()"></span>`;
};
const precioItemVenta = i => (i.bsFijo > 0 && tasaHoy() > 0) ? (i.bsFijo / tasaHoy()) : i.p;
const subtotalVenta = () => venta.items.reduce((a, i) => a + i.q * precioItemVenta(i), 0);
const tienePagoUsdt = () => Array.isArray(venta.pagos) && venta.pagos.some(x => x && x.forma === "USDT");
const descuentoVenta = () => venta.descUsdt ? Math.round(subtotalVenta() * 0.10 * 100) / 100 : 0;
const totalVenta = () => Math.max(0, Math.round((subtotalVenta() - descuentoVenta()) * 100) / 100);

const esFormaUsd = f => f === "Efectivo $" || f === "Fiado" || f === "USDT";
const esFormaDigital = f => f === "Pago móvil" || f === "USDT";
const fmtUsdt = n => `${(Math.round((Number(n) || 0) * 100) / 100).toFixed(2).replace(".", ",")} USDT`;

// Cuánto vale cada pago en $ y el vuelto: efectivo, pago móvil y USDT pueden pasar del total (el sobrante se devuelve en la moneda elegida)
function cuentaVenta() {
  const t = tasaHoy(), tot = totalVenta();
  const listaPagos = Array.isArray(venta.pagos) ? venta.pagos : [];
  const pagos = listaPagos.map(x => ({
    x,
    recibidoUsd: esFormaUsd(x.forma) ? num(x.monto) : (t ? num(x.monto) / t : 0),
    aplica: 0,
  }));
  let falta = tot, vueltoUsd = 0, ultimoConVuelto = null, vueltoDesdePm = false;
  const esExacto = x => x.forma === "Punto" || x.forma === "Fiado";
  const orden = [
    ...pagos.filter(p => esExacto(p.x)),
    ...pagos.filter(p => esFormaDigital(p.x.forma)),
    ...pagos.filter(p => !esExacto(p.x) && !esFormaDigital(p.x.forma)).sort((a, b) => a.recibidoUsd - b.recibidoUsd),
  ];
  for (const p of orden) {
    const ap = Math.min(p.recibidoUsd, Math.max(0, falta));
    p.aplica = ap;
    if (!esExacto(p.x) && p.recibidoUsd - ap > 0.004) {
      vueltoUsd += p.recibidoUsd - ap;
      ultimoConVuelto = p.x;
      if (esFormaDigital(p.x.forma)) vueltoDesdePm = true;
    }
    falta -= ap;
  }
  const vueltoPorDefecto = ultimoConVuelto
    ? (ultimoConVuelto.forma === "Efectivo $" ? "Efectivo $"
      : ultimoConVuelto.forma === "Efectivo Bs" ? "Efectivo Bs"
      : (t > 0 ? "Efectivo Bs" : "Efectivo $"))
    : (listaPagos.some(x => x.forma === "Efectivo Bs") && !listaPagos.some(x => x.forma === "Efectivo $") ? "Efectivo Bs" : "Efectivo $");
  const formasVueltoValidas = ["Efectivo $", "Efectivo Bs", "Pago móvil", "Mixto"];
  const requiereElegirVuelto = vueltoUsd > 0.009 && (vueltoDesdePm || (ultimoConVuelto && ultimoConVuelto.forma === "Efectivo $"));
  const vueltoForma = formasVueltoValidas.includes(venta.vueltoForma) ? venta.vueltoForma : (requiereElegirVuelto ? "" : vueltoPorDefecto);
  const vueltoMixBsMedio = venta.vueltoMixBsMedio === "Pago móvil" ? "Pago móvil" : "Efectivo Bs";
  const vueltoEnBs = vueltoForma === "Efectivo Bs" || vueltoForma === "Pago móvil";
  const vueltoUsdParte = vueltoForma === "Mixto" ? Math.max(0, num(venta.vueltoUsdParte)) : 0;
  const vueltoBsParteUsd = Math.max(0, vueltoUsd - vueltoUsdParte);
  return {
    tot, pagos, falta: Math.max(0, falta), vueltoUsd, vueltoEnBs,
    vueltoForma, vueltoPorDefecto, vueltoMixBsMedio,
    faltaElegirVuelto: Boolean(vueltoUsd > 0.009 && !vueltoForma),
    vueltoDesdePm: Boolean(vueltoUsd > 0.009 && vueltoDesdePm),
    vueltoDesdeUsdt: Boolean(vueltoUsd > 0.009 && ultimoConVuelto && ultimoConVuelto.forma === "USDT"),
    vueltoUsdParte, vueltoBsParteUsd, ultimoConVuelto,
  };
}
function ajustarPmMixtoVenta(idxEditado) {
  const t = tasaHoy();
  const listaPagos = Array.isArray(venta.pagos) ? venta.pagos : [];
  if (listaPagos.length < 2) return false;
  const editado = listaPagos[idxEditado];
  if (!editado || esFormaDigital(editado.forma)) return false;
  const autos = listaPagos.map((p, idx) => ({ p, idx })).filter(o => esFormaDigital(o.p.forma) && !o.p._montoManual);
  if (autos.length !== 1) return false;
  const { p: digAuto, idx: digIdx } = autos[0];
  const esUsdt = digAuto.forma === "USDT";
  if (!esUsdt && !(t > 0)) return false;
  const necesitaTasa = listaPagos.some((p, idx) => idx !== digIdx && !esFormaUsd(p.forma) && num(p.monto) > 0);
  if (necesitaTasa && !(t > 0)) return false;
  const otrosUsd = listaPagos.reduce((s, p, idx) => {
    if (idx === digIdx) return s;
    const m = num(p.monto);
    if (!(m > 0)) return s;
    return s + (esFormaUsd(p.forma) ? m : m / t);
  }, 0);
  const restoUsd = Math.max(0, totalVenta() - otrosUsd);
  const nuevoMonto = restoUsd > 0.004
    ? String(Math.round((esUsdt ? restoUsd : restoUsd * t) * 100) / 100).replace(".", ",")
    : "";
  if (digAuto.monto === nuevoMonto) return false;
  digAuto.monto = nuevoMonto;
  if (typeof document !== "undefined") {
    const inp = document.querySelector(`input[data-vp="${digIdx}"][data-f="monto"]`);
    if (inp && inp !== document.activeElement) inp.value = nuevoMonto;
    const qrM = document.querySelector(`[data-vqrm="${digIdx}"]`);
    if (qrM) qrM.textContent = num(nuevoMonto) > 0 ? (esUsdt ? fmtUsdt(num(nuevoMonto)) : fbs(num(nuevoMonto))) : "";
  }
  return true;
}
function erroresCobro() {
  const e = [], usadas = refsUsadas(""), vistas = new Set(), c = cuentaVenta(), listaPagos = Array.isArray(venta.pagos) ? venta.pagos : [];
  if (listaPagos.some(x => !esFormaUsd(x.forma)) && !tasaHoy()) e.push("Falta la tasa del día arriba.");
  listaPagos.forEach(x => {
    if (!(num(x.monto) > 0)) e.push(x.forma === "Fiado" ? "Escribe el monto fiado en $." : x.forma === "USDT" ? "Escribe el monto recibido en USDT." : `Escribe con cuánto paga en ${x.forma.toLowerCase()}.`);
    if (x.forma === "Fiado" && String(x.deudor || "").trim().length < 2) e.push("Escribe el nombre de a quién se le fía.");
    if (x.forma === "Pago móvil") {
      if (!/^\d{6}$/.test(x.ref || "")) e.push("Escribe los últimos 6 dígitos de la referencia.");
      else if (usadas.has(x.ref)) e.push(`La referencia ${x.ref} ya se usó en ${usadas.get(x.ref)}.`);
      else if (vistas.has(x.ref)) e.push(`La referencia ${x.ref} está repetida en esta venta.`);
      else vistas.add(x.ref);
      const telDig = String(x.telefono || "").replace(/\D/g, "");
      if (telDig.length < 10) e.push("Escribe el teléfono de quien hizo el pago móvil (ej. 04141234567).");
      if (!x.foto) e.push("Toma o adjunta la foto del comprobante de pago móvil.");
      if (!x.visto) e.push("Marca \"Ya lo vi en el banco\".");
    }
    if (x.forma === "USDT") {
      const refU = String(x.ref || "").trim();
      if (!/^[A-Za-z0-9]{6,24}$/.test(refU)) e.push("Escribe el ID de orden o referencia USDT (mínimo 6 caracteres).");
      else if (usadas.has(refU)) e.push(`La referencia ${refU} ya se usó en ${usadas.get(refU)}.`);
      else if (vistas.has(refU)) e.push(`La referencia ${refU} está repetida en esta venta.`);
      else vistas.add(refU);
      if (!x.foto) e.push("Toma o adjunta la foto del comprobante de USDT.");
      if (!x.visto) e.push(`Marca "Ya lo vi recibido en ${x.banco || "Binance"}".`);
    }
  });
  if (c.pagos.some(p => p.x.forma === "Punto" && p.recibidoUsd - p.aplica > 0.02)) e.push("El pago por punto es más que el total: revisa el monto.");
  if (c.pagos.some(p => p.x.forma === "Fiado" && p.recibidoUsd - p.aplica > 0.02)) e.push("El monto fiado es más que el total: revisa el monto.");
  if (c.vueltoUsd > 0.009) {
    if (!c.vueltoForma) {
      e.push("Elige en qué entregaste el vuelto: Divisas $, Efectivo Bs, Pago móvil o Mixto.");
    }
    if ((c.vueltoForma === "Efectivo Bs" || c.vueltoForma === "Pago móvil" || c.vueltoForma === "Mixto") && !tasaHoy()) {
      e.push("Falta la tasa del día arriba para calcular el vuelto en Bs.");
    }
    if (c.vueltoForma === "Mixto" && !(c.vueltoUsdParte > 0.004 && c.vueltoUsdParte < c.vueltoUsd - 0.004)) {
      e.push("En vuelto mixto escribe cuántos $ diste en divisa (menos que el vuelto total), o elige solo Divisas $, Efectivo Bs o Pago móvil.");
    }
  }
  if (c.pagos.length > 1 && c.vueltoUsd > 0.009 && c.pagos.some(p => p.recibidoUsd > 0.004 && p.aplica <= 0.004)) {
    e.push("Un pago ya cubre todo el total y el otro sale completo como vuelto. Si es pago mixto, ajusta el monto del Pago móvil o USDT al monto real que transfirió el cliente.");
  }
  if (c.falta > 0.01) e.push("");
  return [...new Set(e)];
}

let ventaQ = "";
let cuentaQ = "";
let pcPlegado = false;
let avisoPcOculto = "";
const cuentasRecien = new Map();
function firmaCuentasPorCobrar(lista) {
  return lista.map(p => `${p.id}:${p.rev || 1}`).join("|");
}
function pintarAvisoPorCobrar() {
  const bar = $("#avisoPorCobrar"), txt = $("#avisoPcTxt");
  if (!bar || !txt) return;
  if (!puedeFacturar()) { bar.hidden = true; return; }
  const lista = cuentasPorCobrarLista();
  const firma = firmaCuentasPorCobrar(lista);
  const mostrar = lista.length > 0 && tab !== "vender" && firma !== avisoPcOculto;
  bar.hidden = !mostrar;
  if (mostrar) {
    const ult = lista[0];
    const lbl = lista.length === 1 ? "1 cuenta por cobrar en Caja" : `${lista.length} cuentas por cobrar en Caja`;
    txt.innerHTML = `${icono("campana")}<span><b>${esc(lbl)}</b> · Última: ${esc(ult.cliente || "Cliente")} (${esc(fmt(totalDe(ult)))})</span>`;
  }
}
function avisarTimbreCaja() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const c = new Ctx();
    const tocar = (freq, delay, dur) => {
      const o = c.createOscillator(), g = c.createGain();
      o.type = "sine"; o.frequency.value = freq;
      o.connect(g); g.connect(c.destination);
      const t0 = c.currentTime + delay;
      g.gain.setValueAtTime(0.001, t0);
      g.gain.exponentialRampToValueAtTime(0.22, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
      o.start(t0); o.stop(t0 + dur + 0.02);
    };
    tocar(880, 0, 0.24);
    tocar(1174.66, 0.16, 0.34);
  } catch (_) {}
}
function abrirVistaPorCobrar() {
  if (typeof tabPermitida === "function" && !tabPermitida("vender")) return;
  tab = "vender";
  pcPlegado = false;
  facVista = "por_cobrar";
  facMobVista = "por_cobrar";
  if (typeof LS !== "undefined" && LS.set) LS.set("pa.tab", tab);
  if (typeof abrirLado === "function") abrirLado(false);
  if (typeof pintar === "function") pintar();
  try { window.scrollTo(0, 0); } catch (_) {}
}
function facVistaEfectiva(nCuentas) {
  if (facVista === "por_cobrar") return nCuentas > 0 ? "por_cobrar" : "factura";
  if (facVista === "factura") return "factura";
  if (venta.items.length > 0 || venta.cuentaId) return "factura";
  return nCuentas > 0 ? "por_cobrar" : "factura";
}
function facMobVistaEfectiva(nCuentas) {
  if (nCuentas <= 0) return "catalogo";
  return facMobVista === "por_cobrar" ? "por_cobrar" : "catalogo";
}
function avisarCuentaCaja(nuevas, actualizadas) {
  const ahora = Date.now();
  (nuevas || []).forEach(p => { if (p && p.id) cuentasRecien.set(p.id, { tipo: "nueva", ts: ahora }); });
  (actualizadas || []).forEach(p => { if (p && p.id) cuentasRecien.set(p.id, { tipo: "actualizada", ts: ahora }); });
  if (!puedeFacturar()) return;
  const total = (nuevas || []).length + (actualizadas || []).length;
  if (!total) return;
  avisoPcOculto = "";
  avisarTimbreCaja();
  try { navigator.vibrate && navigator.vibrate([180, 80, 180]); } catch (_) {}
  const ult = (nuevas && nuevas[0]) || (actualizadas && actualizadas[0]);
  const esNueva = !!(nuevas && nuevas.length);
  const quien = ult ? (ult.atendio || ult.por || "Equipo") : "Equipo";
  const cli = ult ? (ult.cliente || ult.id) : "";
  const totTxt = ult ? fmt(totalDe(ult)) : "";
  const titulo = esNueva
    ? (nuevas.length === 1 ? `Cuenta nueva en Caja · ${cli}` : `${nuevas.length} cuentas nuevas en Caja`)
    : (actualizadas.length === 1 ? `Cuenta actualizada · ${cli}` : `${actualizadas.length} cuentas actualizadas`);
  const cuerpo = total === 1
    ? `${quien} ${esNueva ? "pasó" : "agregó productos a"} ${cli} (${totTxt}).`
    : `${quien} · Última: ${cli} (${totTxt}).`;
  toast(`${titulo} (${totTxt})`, {
    accionLabel: (tab !== "vender" || facVistaEfectiva(cuentasPorCobrarLista().length) !== "por_cobrar") ? "Ir a cobrar" : undefined,
    onAccion: abrirVistaPorCobrar,
    ms: 6000,
  });
  try {
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      const opts = {
        body: cuerpo,
        icon: "./inicio-caja-192.png",
        badge: "./icono-192.png",
        tag: "pa-por-cobrar-" + (ult ? ult.id : "lote"),
        renotify: true,
        vibrate: [200, 100, 200],
        data: { url: "./?modulo=vender" },
      };
      if ("serviceWorker" in navigator && navigator.serviceWorker.controller) {
        navigator.serviceWorker.ready.then(reg => reg.showNotification(titulo, opts)).catch(() => {});
      } else {
        const n = new Notification(titulo, opts);
        n.onclick = () => { try { window.focus(); } catch (_) {} abrirVistaPorCobrar(); };
      }
    }
  } catch (_) {}
}
function venderElegirHTML(c, fs, hayV, enCarrito) {
  const el = venta.elegir && c && fs.find(f => f.ii === venta.elegir.ii && f.fi === venta.elegir.fi);
  if (!el) return "";
  return `<div class="card velegir"><h3>${esc(el.label)}${el.sub ? ` <small>${esc(el.sub)}</small>` : ""}</h3><p class="hint">¿Cuál?</p>
    <div class="vopts">${opcionesVenta(el.it, el.f).map((o, k) => {
      const nm = nombreVenta(c, el.it), lim = alcanza(nm, o.d, hayV), rest = lim === null ? null : lim - enCarrito(nm, o.d);
      return `<button class="vprod" data-v="addop" data-c="${esc(c.cat)}" data-k="${k}"><b>${esc(o.etiqueta)}</b>${rest !== null && rest <= 5 ? `<small class="low">${rest < 0 ? `Stock ${rest}` : rest === 0 ? "Stock 0" : `Quedan ${rest}`}</small>` : ""}<span class="vp">${o.bsFijo ? `${fbs(o.bsFijo)} · ` : ""}${fmt(o.p)}</span></button>`;
    }).join("")}</div>
    <button class="btn link" data-v="cancelar">Cancelar</button></div>`;
}
function cantYaDescontadaEnCuenta(n, d) {
  if (!venta.cuentaId) return 0;
  const prev = pedidos[venta.cuentaId];
  if (!esCuentaPorCobrar(prev)) return 0;
  return (prev.items || []).filter(i => i.n === n && (!d || i.d === d || i.d.startsWith(d + " · "))).reduce((a, i) => a + num(i.q), 0);
}
function puedeSumarEnVenta(n, d, hayV = existencias()) {
  const est = typeof stockEstrictoDe === "function" ? stockEstrictoDe(n, d, hayV) : null;
  if (est === null) return { ok: true, est: null };
  const enCar = venta.items.filter(i => i.n === n && (!d || i.d === d || i.d.startsWith(d + " · "))).reduce((a, i) => a + i.q, 0);
  const yaDesc = cantYaDescontadaEnCuenta(n, d);
  const dispTotal = est + yaDesc;
  if (dispTotal <= 0) return { ok: false, disp: 0 };
  if (enCar >= dispTotal) return { ok: false, disp: Math.max(0, est) };
  return { ok: true, est: dispTotal, rest: dispTotal - enCar };
}
function venCatalogoHTML(cats, c, hayV) {
  const enCarrito = (n, d) => venta.items.filter(i => i.n === n && (!d || i.d === d || i.d.startsWith(d + " · "))).reduce((a, i) => a + i.q, 0);
  const enCarritoNeto = (n, d) => Math.max(0, enCarrito(n, d) - cantYaDescontadaEnCuenta(n, d));
  const tarjetaProd = (catObj, f, conCat = false) => {
    const op = opcionesVenta(f.it, f.f), n = nombreVenta(catObj, f.it);
    const estBase = typeof stockEstrictoDe === "function" ? stockEstrictoDe(n, f.f || "", hayV) : null;
    const estRest = estBase === null ? null : estBase - enCarritoNeto(n, f.f || "");
    const bloqStock = estBase !== null && estBase <= 0 && enCarrito(n, f.f || "") >= cantYaDescontadaEnCuenta(n, f.f || "");
    const baseQ = alcanza(n, f.f || "", hayV), q = baseQ === null ? null : baseQ - enCarritoNeto(n, f.f || "");
    const sinInv = !!f.it.agotado || bloqStock;
    const precioTxt = sinInv ? (bloqStock ? "Bloqueada" : "Agotado")
      : op.every(o => o.bsFijo > 0)
        ? `${op.length > 1 ? "desde " : ""}${fbs(Math.min(...op.map(o => o.bsFijo)))} · ${fmt(Math.min(...op.map(o => o.p)))}`
        : `${op.length > 1 ? "desde " : ""}${fmt(Math.min(...op.map(o => o.p)))}`;
    let stockAviso = "";
    if (bloqStock) {
      stockAviso = `<small class="vprodBadge bad">🔒 Agotado (0)</small>`;
    } else if (estRest !== null) {
      const cls = estRest <= 0 ? "bad" : estRest <= 5 ? "warn" : "ok";
      const txt = estRest <= 0 ? "Límite en factura" : estRest <= 5 ? `⚠️ Quedan ${estRest}` : `Quedan ${estRest}`;
      stockAviso = `<small class="vprodBadge ${cls}">${txt}</small>`;
    } else if (!sinInv && q !== null && q <= 5) {
      stockAviso = `<small class="low">${q < 0 ? `Stock ${q}` : q === 0 ? "Stock 0" : `Quedan ${q}`}</small>`;
    }
    return `<button class="vprod${sinInv ? " agot" : ""}" data-v="prod" data-c="${esc(catObj.cat)}" data-ii="${f.ii}" data-fi="${f.fi}"${sinInv ? " disabled" : ""}>
      ${catObj.fotoPorProducto ? fotoHTML(foto(catObj, f.it, f.f), catObj.icono, "mini") : ""}
      ${conCat ? `<small class="vprodCat">${esc(catObj.cat)}</small>` : ""}
      <b>${esc(f.label)}</b>${f.sub ? `<small>${esc(f.sub)}</small>` : ""}${stockAviso}
      <span class="vp">${precioTxt}</span></button>`;
  };
  const fsCat = c ? filasVenta(c).filter(f => filaVendible(c, f, hayV)) : [];
  const elegirHTML = venderElegirHTML(c, fsCat, hayV, enCarrito);
  const qBusq = norm(ventaQ);
  const palabras = qBusq ? qBusq.split(" ").filter(Boolean) : [];
  if (palabras.length) {
    const encontrados = [];
    cats.forEach(catObj => {
      filasVenta(catObj).forEach(f => {
        if (!filaVendible(catObj, f, hayV)) return;
        const lblNorm = norm(f.label);
        const lblSubNorm = norm(`${f.label} ${f.sub || ""}`);
        const textoBusq = norm(`${f.label} ${f.sub || ""} ${catObj.cat} ${f.it?.name || ""}`);
        if (!palabras.every(w => textoBusq.includes(w))) return;
        const score = lblNorm.startsWith(qBusq) ? 0
          : lblNorm.includes(qBusq) ? 1
          : palabras.every(w => lblSubNorm.includes(w)) ? 2 : 3;
        encontrados.push({ catObj, f, score });
      });
    });
    encontrados.sort((a, b) => a.score - b.score);
    return `${elegirHTML}
      <div class="venBusqMeta"><span>${encontrados.length} resultado${encontrados.length === 1 ? "" : "s"}</span><span>Toca o pulsa Enter para agregar</span></div>
      ${encontrados.length ? `<div class="vprods">${encontrados.map(x => tarjetaProd(x.catObj, x.f, true)).join("")}</div>` : `<p class="empty">No encontré "${esc(ventaQ)}".</p>`}`;
  }
  if (!c) {
    return `${elegirHTML}<div class="vgrid">${cats.map(x => `<button class="vcard" data-v="cat" data-c="${esc(x.cat)}">${fotoHTML(foto(x), x.icono)}<b>${esc(x.cat)}</b></button>`).join("")}</div>`;
  }
  const btnRell = c && c.prefijo === "Empanada" && tabPermitida("inventario")
    ? `<button type="button" class="btn ghost" style="margin-left:auto" data-v="irRellenos">🥟 Actualizar 60 g</button>`
    : "";
  return `<div class="vbar"><button class="btn ghost" data-v="volver">‹ Categorías</button><h2>${esc(c.cat)}</h2>${btnRell}</div>
    ${elegirHTML}
    <div class="vprods">${fsCat.map(f => tarjetaProd(c, f, false)).join("")}</div>`;
}
function actualizarBusqVender() {
  const cont = $("#venCatalogo");
  if (!cont) return;
  const hayV = existencias();
  const cats = catsVenta(hayV), c = venta.cat !== null ? cats.find(x => x.cat === venta.cat) : null;
  cont.innerHTML = venCatalogoHTML(cats, c, hayV);
  const clr = $("#venBuscarLimpiar");
  if (clr) clr.hidden = !ventaQ;
  const ref = $("#venRefHoy");
  if (ref) ref.hidden = !!ventaQ.trim();
}
function tiempoCuentaTxt(p) {
  if (!p || !p.creado) return "";
  const min = Math.floor((ahoraReal().getTime() - num(p.creado)) / 60000);
  if (!Number.isFinite(min) || min < 1) return "recién";
  if (min < 60) return `hace ${min} min`;
  const h = Math.floor(min / 60), m = min % 60;
  return m ? `hace ${h}h ${m}m` : `hace ${h}h`;
}
function filtrarCuentasPorCobrar(lista, q) {
  const nq = norm(q);
  if (!nq) return lista;
  return lista.filter(p => {
    const prods = (p.items || []).map(i => `${i.n || ""} ${i.d || ""}`).join(" ");
    return norm(`${p.cliente || ""} ${p.nota || ""} ${p.id || ""} ${p.atendio || ""} ${p.por || ""} ${prods}`).includes(nq);
  });
}
function coincidenciasCuentaNombre(nombre, excluirId = "") {
  const q = norm(nombre);
  if (q.length < 2) return [];
  return cuentasPorCobrarLista().filter(p => {
    if (excluirId && p.id === excluirId) return false;
    const nc = norm(p.cliente || "");
    return nc && (nc.includes(q) || q.includes(nc));
  });
}
function pcCardsHTML(lista, q) {
  const filtradas = filtrarCuentasPorCobrar(lista, q);
  if (!filtradas.length) {
    return `<div class="pcEmpty">
      <p>No hay cuentas abiertas para <b>"${esc(q)}"</b>.</p>
      <button type="button" class="btn brand" data-v="limpiarBusqCuentas">Ver todas (${lista.length})</button>
    </div>`;
  }
  const t = tasaHoy(), caja = puedeFacturar(), ahora = Date.now();
  return `<div class="pcGrid">${filtradas.map(p => {
    const tot = totalDe(p);
    const qTot = (p.items || []).reduce((a, i) => a + num(i.q), 0);
    const horaTxt = h12(p.atendioHora || p.hora || "");
    const haceTxt = tiempoCuentaTxt(p);
    const quienTxt = p.atendio || p.por || "Equipo";
    const rec = cuentasRecien.get(p.id);
    const esRec = rec && (ahora - rec.ts < 120000);
    const pillHTML = esRec
      ? `<span class="pill g">${rec.tipo === "actualizada" ? "¡Actualizada!" : "¡Nueva!"}</span>`
      : `<span class="pill w">Por pagar</span>`;
    const descPill = num(p.descuento) > 0.004 ? ` <span class="pill g">−${esc(p.descuentoMotivo || "10%")}</span>` : "";
    const actsHTML = caja
      ? `<button type="button" class="btn brand" data-v="cobrarCuenta" data-id="${esc(p.id)}">Cobrar ${fmt(tot)}</button>
         <button type="button" class="btn ghost" data-v="editarCuenta" data-id="${esc(p.id)}">+ Agregar</button>
         <button type="button" class="btn ghost pcDelBtn" data-v="cancelarCuenta" data-id="${esc(p.id)}" aria-label="Cancelar cuenta" title="Cancelar cuenta">${icono("basura")}</button>`
      : `<button type="button" class="btn brand" data-v="editarCuenta" data-id="${esc(p.id)}">+ Agregar productos</button>
         <button type="button" class="btn ghost" data-v="editarDatosCuenta" data-id="${esc(p.id)}">Editar nombre</button>
         <button type="button" class="btn ghost pcDelBtn" data-v="cancelarCuenta" data-id="${esc(p.id)}" aria-label="Cancelar cuenta" title="Cancelar cuenta">${icono("basura")}</button>`;
    return `<article class="pcCard${esRec ? " nueva" : ""}" data-pc-id="${esc(p.id)}">
      <div class="pcCardTop">
        <div style="min-width:0">
          <div class="pcCardTitleRow"><b>${esc(p.cliente || "Sin nombre")}</b>${pillHTML}${descPill}</div>
          <div class="meta">De: <b>${esc(quienTxt)}</b>${haceTxt ? ` · ${haceTxt}` : ""}${horaTxt ? ` (${horaTxt})` : ""} · ${esc(p.id)}</div>
        </div>
        <div class="pcCardTot"><b>${fmt(tot)}</b>${t > 0 ? `<small>${fbs(tot * t)}</small>` : ""}<small>${qTot} prod.</small></div>
      </div>
      <div class="pcItems">${(p.items || []).map(i => `<div class="pcItemRow"><span><b>${num(i.q)}×</b> ${esc(i.n)}${i.d ? ` <span class="meta">(${esc(i.d)})</span>` : ""}</span><span class="pcItemP">${fmt(num(i.q) * num(i.p))}</span></div>`).join("")}</div>
      ${p.nota ? `<div class="pcNota">${icono("nota")}<span>${esc(p.nota)}</span></div>` : ""}
      <div class="pcActs">${actsHTML}</div>
    </article>`;
  }).join("")}</div>`;
}
function actualizarBusqCuentas() {
  const wrap = $("#pcGridWrap");
  if (wrap) wrap.innerHTML = pcCardsHTML(cuentasPorCobrarLista(), cuentaQ);
  const clr = $("#pcBuscarLimpiar");
  if (clr) clr.hidden = !cuentaQ;
}
function pcDupHTML() {
  if (venta.cuentaId) return "";
  const coinc = coincidenciasCuentaNombre(venta.cliente, venta.cuentaId);
  if (!coinc.length) return "";
  const ex = coinc[0], totEx = totalDe(ex), totAct = totalVenta();
  const resumen = (ex.items || []).map(i => `${num(i.q)}× ${i.n}${i.d ? " " + i.d : ""}`).join(", ");
  return `<div class="pcDupBox">
    <div><b>${esc(ex.cliente || "Este cliente")} ya tiene cuenta abierta (${fmt(totEx)})</b>${resumen ? `<div class="meta">${esc(resumen)}</div>` : ""}</div>
    <button type="button" class="btn brand" data-v="sumarCuenta" data-id="${esc(ex.id)}">Sumar a la cuenta de ${esc(ex.cliente || "cliente")} (${fmt(totEx + totAct)})</button>
  </div>`;
}
function porCobrarPanelBodyHTML(lista) {
  const cuentas = Array.isArray(lista) ? lista : cuentasPorCobrarLista();
  if (!cuentas.length) {
    return `<p class="hint">No hay órdenes en espera por pagar.</p>`;
  }
  const t = tasaHoy(), caja = puedeFacturar();
  const totPend = cuentas.reduce((a, p) => a + totalDe(p), 0);
  const avisosHTML = caja && typeof Notification !== "undefined"
    ? (Notification.permission === "granted"
      ? `<span class="pcAvisosOk">${icono("campana")} Avisos activos</span>`
      : Notification.permission === "default"
        ? `<button type="button" class="btn ghost pcDockBtnAvisos" onclick="activarAvisosCaja()">${icono("campana")} Activar avisos</button>`
        : "")
    : "";
  const mostrarBusq = cuentas.length >= 2 || !!cuentaQ;
  return `<div class="pcDockSub">
      <div class="pcTotPend">
        <small>Total por pagar</small>
        <b>${fmt(totPend)}${t > 0 ? ` <span>· ${fbs(totPend * t)}</span>` : ""}</b>
      </div>
      ${avisosHTML}
    </div>
    ${mostrarBusq ? `<div class="pcBusqBox">
      <span class="venBusqIco">${icono("lupa")}</span>
      <input type="search" id="pcBuscar" value="${esc(cuentaQ)}" placeholder="Buscar cliente, producto o quién atendió…" aria-label="Buscar cuenta por nombre, producto o vendedor" autocomplete="off" enterkeyhint="search">
      <button type="button" class="pcBusqClear" id="pcBuscarLimpiar" data-v="limpiarBusqCuentas" aria-label="Limpiar búsqueda"${cuentaQ ? "" : " hidden"}>×</button>
    </div>` : ""}
    <div id="pcGridWrap">${pcCardsHTML(cuentas, cuentaQ)}</div>`;
}
function facDockHTML(lista) {
  const caja = puedeFacturar();
  const qCarrito = venta.items.reduce((a, i) => a + num(i.q), 0);
  const nCuentas = lista.length;
  const activa = facVistaEfectiva(nCuentas);
  const lblCuentas = "Por pagar";
  return `<aside class="card facDock" id="facDock">
    <div class="facDockTabs" role="tablist" aria-label="Factura y cuentas">
      <button type="button" class="facDockTab" role="tab" data-v="facTab" data-tab="factura" aria-selected="${activa === "factura" ? "true" : "false"}">Factura <span class="facTabBadge soft">${qCarrito}</span></button>
      <button type="button" class="facDockTab" role="tab" data-v="facTab" data-tab="por_cobrar" aria-selected="${activa === "por_cobrar" ? "true" : "false"}">${lblCuentas}${nCuentas ? ` <span class="facTabBadge">${nCuentas}</span>` : ""}</button>
    </div>
    <div class="facDockBody">
      ${activa === "por_cobrar" ? porCobrarPanelBodyHTML(lista) : `<div class="facDockFactura">${facturaHTML(true, true)}</div>`}
    </div>
  </aside>`;
}
function cuentasPorCobrarHTML() {
  const lista = cuentasPorCobrarLista();
  if (!lista.length) return "";
  return `<section class="card facMobPorCobrar" id="pcPanel">${porCobrarPanelBodyHTML(lista)}</section>`;
}
function pasarCajaModalHTML() {
  if (!venta.pasarCaja || !venta.items.length) return "";
  const tot = totalVenta(), t = tasaHoy(), caja = puedeFacturar();
  const abiertas = !venta.cuentaId ? cuentasPorCobrarLista().slice(0, 6) : [];
  const existentesHTML = abiertas.length ? `<div class="pcExistentes">
    <span class="meta">¿Sumar a una cuenta ya abierta?</span>
    <div class="pcExistChips">${abiertas.map(p => `<button type="button" class="btn ghost" data-v="sumarCuenta" data-id="${esc(p.id)}">+ ${esc(p.cliente || "Sin nombre")} · ${fmt(totalDe(p))}</button>`).join("")}</div>
  </div>` : "";
  const tituloModal = venta.cuentaId ? "Editar nombre o nota" : (caja ? "Guardar para pagar luego" : "Pasar pedido a Caja");
  const btnTxt = venta.cuentaId ? "Guardar datos ✓" : (caja ? "Guardar para pagar luego ✓" : "Pasar a Caja ✓");
  return `<div id="pasarCajaVelo" role="dialog" aria-modal="true" aria-label="${esc(tituloModal)}">
    <div class="pcModal">
      <div class="oh" style="margin:0"><h3>${tituloModal}</h3><b>${fmt(tot)}</b></div>
      <p class="hint" style="margin:0">Atendió: <b>${esc(venta.atendio || operadorActual())}</b>${t > 0 ? ` · ${fbs(tot * t)}` : ""}. ${caja ? "Después se busca por nombre para cobrar." : "Le llegará el aviso a Caja para que facturen."}</p>
      ${existentesHTML}
      <div class="fields">
        <label class="ancho">Nombre del cliente *<input id="pcCliente" value="${esc(venta.cliente || "")}" placeholder="Ej. Carlos, María o V-20123456" autocomplete="off" maxlength="60"></label>
        <div class="ancho" id="pcDupBox">${pcDupHTML()}</div>
        <label class="ancho">Nota o mesa (opcional)<input id="pcNota" value="${esc(venta.nota || "")}" placeholder="Ej. Mesa 3, camisa azul, ya llevó 2 empanadas" autocomplete="off" maxlength="160"></label>
      </div>
      <div class="pcModalItems">${venta.items.map(i => `<div class="row" style="display:flex;justify-content:space-between;gap:8px"><span><b>${i.q}×</b> ${esc(i.n)}${i.d ? ` (${esc(i.d)})` : ""}</span><span>${fmt(i.q * precioItemVenta(i))}</span></div>`).join("")}</div>
      <div class="acts" style="margin:0">
        <button type="button" class="btn brand big" style="flex:1" data-v="enviarCaja">${btnTxt}</button>
        <button type="button" class="btn ghost" data-v="cerrarPasarCaja">Volver</button>
      </div>
    </div>
  </div>`;
}
let estadoCajaHoy = facLeer("pa.estadoCajaHoy", null);
let estadoCajaCargando = false, estadoCajaUltT = 0;
function sincronizarEstadoCajaLocal(f, d) {
  if (!d || typeof d !== "object") return;
  if (f !== ahoraCaracas().fecha) return;
  estadoCajaHoy = {
    fecha: f,
    estado: d.estado === "abierto" ? "abierto" : d.estado === "cerrado" ? "cerrado" : "sin_abrir",
    abiertaPor: String((d.abrir && d.abrir.por) || ""),
    abiertaHora: String((d.abrir && d.abrir.hora) || ""),
    cerradaPor: String((d.cierre && d.cierre.por) || ""),
    cerradaHora: String((d.cierre && d.cierre.hora) || ""),
    ts: Date.now(),
  };
  LS.set("pa.estadoCajaHoy", estadoCajaHoy);
}
function estadoDiaHoyInfo() {
  const hoy = ahoraCaracas().fecha;
  if (typeof esEncargadoOAdmin === "function" && esEncargadoOAdmin() && typeof dias !== "undefined" && dias && dias[hoy] && (dias[hoy].estado === "abierto" || dias[hoy].estado === "cerrado")) {
    const d = dias[hoy];
    return {
      fecha: hoy,
      estado: d.estado,
      abiertaPor: String((d.abrir && d.abrir.por) || ""),
      abiertaHora: String((d.abrir && d.abrir.hora) || ""),
      cerradaPor: String((d.cierre && d.cierre.por) || ""),
      cerradaHora: String((d.cierre && d.cierre.hora) || ""),
      cargando: false,
    };
  }
  if (estadoCajaHoy && estadoCajaHoy.fecha === hoy && ["abierto", "cerrado", "sin_abrir"].includes(estadoCajaHoy.estado)) {
    return { ...estadoCajaHoy, cargando: estadoCajaCargando };
  }
  return { fecha: hoy, estado: "sin_abrir", abiertaPor: "", abiertaHora: "", cerradaPor: "", cerradaHora: "", cargando: estadoCajaCargando };
}
const cajaAbiertaHoy = () => estadoDiaHoyInfo().estado === "abierto";
const msgCajaCerrada = () => estadoDiaHoyInfo().estado === "cerrado"
  ? "La caja de hoy está cerrada. Administración o Encargado debe reabrirla para poder vender."
  : "La caja no está abierta. Administración o Encargado debe abrirla para poder vender.";
async function traerEstadoCajaHoy(forzar = false) {
  const hoy = ahoraCaracas().fecha;
  if (!navigator.onLine) return estadoDiaHoyInfo();
  if (!forzar && estadoCajaCargando) return estadoDiaHoyInfo();
  if (!forzar && estadoCajaHoy && estadoCajaHoy.fecha === hoy && Date.now() - estadoCajaUltT < 8000) return estadoDiaHoyInfo();
  estadoCajaCargando = true;
  estadoCajaUltT = Date.now();
  const prevEst = estadoDiaHoyInfo().estado;
  try {
    const ses = typeof sesionViva === "function" ? await sesionViva().catch(() => null) : null;
    if (!ses || !ses.access_token) return estadoDiaHoyInfo();
    const r = await fetch(`${SB_URL}/api/caja/estado?fecha=${encodeURIComponent(hoy)}`, {
      headers: { apikey: SB_KEY, authorization: "Bearer " + ses.access_token },
      cache: "no-store",
    });
    if (!r.ok) return estadoDiaHoyInfo();
    const j = await r.json().catch(() => null);
    if (j && j.ok && j.fecha === hoy) {
      estadoCajaHoy = {
        fecha: j.fecha,
        estado: j.estado === "abierto" ? "abierto" : j.estado === "cerrado" ? "cerrado" : "sin_abrir",
        abiertaPor: String(j.abiertaPor || ""),
        abiertaHora: String(j.abiertaHora || ""),
        cerradaPor: String(j.cerradaPor || ""),
        cerradaHora: String(j.cerradaHora || ""),
        ts: Date.now(),
      };
      LS.set("pa.estadoCajaHoy", estadoCajaHoy);
      if (estadoCajaHoy.estado !== prevEst && (tab === "vender" || tab === "nuevo" || tab === "cierre")) pintar();
    }
  } catch (_) {} finally {
    estadoCajaCargando = false;
  }
  return estadoDiaHoyInfo();
}
function notificarEntradaVender() {
  if (!cajaAbiertaHoy()) toast(msgCajaCerrada());
  traerEstadoCajaHoy(true);
}
function cajaCerradaBloqHTML(info) {
  const cerrada = info.estado === "cerrado";
  const puedeAbrir = esEncargadoOAdmin();
  const detHora = cerrada && (info.cerradaHora || info.cerradaPor)
    ? `Cerrada hoy${info.cerradaHora ? ` a las <b>${esc(h12(info.cerradaHora))}</b>` : ""}${info.cerradaPor ? ` por <b>${esc(info.cerradaPor)}</b>` : ""}. `
    : "";
  const desc = cerrada
    ? `${detHora}Para volver a vender, Administración o Encargado debe reabrir la caja.`
    : `En la mañana, Administración o Encargado debe abrir la caja antes de empezar a vender.`;
  return `<section class="cajaBloqCard${cerrada ? " cerrada" : ""}" role="alert" aria-live="polite">
    <div class="cajaBloqIco" aria-hidden="true">${icono("candado")}</div>
    <h2>${cerrada ? "Caja cerrada hoy" : "Caja sin abrir"}</h2>
    <p>${desc}</p>
    ${puedeAbrir
      ? `<div class="cajaBloqActs">
           <button type="button" class="btn brand big" data-v="abrirCajaRapido">${icono("candadoAbierto")} ${cerrada ? "Reabrir caja ahora" : "Abrir caja ahora"}</button>
           <button type="button" class="btn ghost" data-v="irCierre">Ir a Cierre (poner fondo)</button>
         </div>`
      : `<p class="msg w" style="width:100%">Pídele a Administración o al Encargado que abra la caja desde su equipo.</p>
         <div class="cajaBloqActs">
           <button type="button" class="btn brand" data-v="revisarCaja">${icono("recargar")} Verificar si ya abrieron</button>
         </div>`}
  </section>`;
}
function pVender() {
  if (venta.paso === "listo") return vListo();
  const hoyF = ahoraCaracas().fecha;
  const infoCaja = estadoDiaHoyInfo();
  const hayV = existencias();
  const cats = catsVenta(hayV), c = venta.cat !== null ? cats.find(x => x.cat === venta.cat) : null;
  const ventasHoy = !c || infoCaja.estado !== "abierto" ? pedidosDe(hoyF).filter(p => p.origen === "mostrador" && p.estado !== "por_cobrar") : [];
  const abonosHoy = (!c || infoCaja.estado !== "abierto") && typeof deudasAbonosDe === "function" ? deudasAbonosDe(hoyF) : [];
  const movsHoy = [
    ...ventasHoy.map(p => ({ t: p.creado || 0, html: ventaMostradorCard(p) })),
    ...abonosHoy.map(r => ({ t: r.a.t || 0, html: abonoDeudaMostradorCard(r) })),
  ].sort((a, b) => b.t - a.t);
  const ventasRefHTML = movsHoy.length ? `<details class="vrefDet" id="venRefHoy" style="margin-top:6px"${ventaQ.trim() ? " hidden" : ""}><summary class="icoTxt">${icono("recibo")} <span>Ventas y cobros de hoy (${ventasHoy.length}${abonosHoy.length ? ` · ${abonosHoy.length} cobro${abonosHoy.length === 1 ? "" : "s"} de fiado` : ""})</span></summary><div class="pedidos" style="margin-top:10px">${movsHoy.map(m => m.html).join("")}</div></details>` : "";
  if (infoCaja.estado !== "abierto") {
    return `${cajaCerradaBloqHTML(infoCaja)}${ventasRefHTML}`;
  }
  const caja = puedeFacturar();
  if (venta.paso === "cobrar" && !caja) {
    venta.paso = "agregar";
    guardarVenta();
  }
  if (venta.paso === "cobrar") return vCobrar();
  const cuentasLista = cuentasPorCobrarLista();
  const nCuentas = cuentasLista.length;
  const mobVista = facMobVistaEfectiva(nCuentas);
  const soloPasoBar = !caja ? `<div class="pcSoloPasoBar">${icono("campana")}<span><b>Solo Caja factura:</b> arma la cuenta y pásala a <b>Caja</b>.</span></div>` : "";
  const mobSegHTML = nCuentas > 0 ? `<div class="facMobSeg" role="tablist" aria-label="Vista en teléfono">
    <button type="button" role="tab" data-v="facMobTab" data-tab="catalogo" aria-selected="${mobVista === "catalogo" ? "true" : "false"}">${caja ? "Catálogo" : "Armar pedido"}</button>
    <button type="button" role="tab" data-v="facMobTab" data-tab="por_cobrar" aria-selected="${mobVista === "por_cobrar" ? "true" : "false"}">Por pagar <span class="facTabBadge">${nCuentas}</span></button>
  </div>` : "";
  const vpieBtns = caja
    ? `${venta.cuentaId ? `<button type="button" class="btn ghost big" data-v="guardarCuentaRapido">Guardar ✓</button>` : `<button type="button" class="btn ghost big" data-v="abrirPasarCaja">Pagar luego</button>`}<button type="button" class="btn brand big" data-v="cobrar">Cobrar</button>`
    : `${venta.cuentaId ? `<button type="button" class="btn brand big" data-v="guardarCuentaRapido">Guardar ✓</button>` : `<button type="button" class="btn brand big" data-v="abrirPasarCaja">Pasar a Caja →</button>`}`;
  const mostrarPie = venta.items.length > 0 && mobVista !== "por_cobrar";
  return `${soloPasoBar}${mobSegHTML}
  <div class="facMobWrap${mobVista === "por_cobrar" ? "" : " oculto"}">${mobVista === "por_cobrar" ? cuentasPorCobrarHTML() : ""}</div>
  <div class="vender${mobVista === "por_cobrar" ? " facWrapCatalogo oculto" : " facWrapCatalogo"}">
    <section class="vizq">
      <div class="venBusqBox">
        <span class="venBusqIco">${icono("lupa")}</span>
        <input type="search" id="venBuscar" value="${esc(ventaQ)}" placeholder="Buscar producto rápido (ej. queso, coca, café)…" aria-label="Buscar producto" autocomplete="off" enterkeyhint="search">
        <button type="button" class="venBusqClear" id="venBuscarLimpiar" data-v="limpiarBusq" aria-label="Limpiar búsqueda"${ventaQ ? "" : " hidden"}>×</button>
      </div>
      <div id="venCatalogo">${venCatalogoHTML(cats, c, hayV)}</div>
      ${venta.items.length > 0 || venta.cuentaId ? `<div class="card vfac vfacMobInline" id="vfac">${facturaHTML(true, false)}</div>` : ""}
      ${ventasRefHTML}
    </section>
    ${facDockHTML(cuentasLista)}
  </div>
  ${mostrarPie ? `<div class="vpie"><span><b>${fmt(totalVenta())}</b> · ${venta.items.reduce((a, i) => a + i.q, 0)} prod.</span><div class="vpieBtns">${vpieBtns}</div></div>` : ""}
  ${pasarCajaModalHTML()}`;
}
function abonoDeudaMostradorCard({ d, a }) {
  const det = [a.forma, a.banco ? `(${a.banco})` : "", a.ref || "", a.telefono ? `· ${a.telefono}` : "", a.nota || ""].filter(Boolean).join(" ");
  const origen = d.fecha && d.fecha !== a.fecha ? ` · Fiado del ${d.fecha}` : "";
  return `<article class="card">
    <div class="oh"><span class="id">${esc(d.pedidoId || d.id)}</span><span class="pill g">Cobro fiado</span></div>
    <div class="oh"><span class="meta"><b>${esc(d.deudor || "Cliente")}</b> · ${esc(h12(a.hora))}${a.quien ? ` · ${esc(a.quien)}` : ""}</span><b>${fmt(a.usd)}${a.bs > 0.01 ? ` <small class="meta">(${fbs(a.bs)})</small>` : ""}</b></div>
    ${d.concepto || origen ? `<p class="note">${esc(d.concepto || "Fiado")}${esc(origen)}</p>` : ""}
    ${det ? `<p class="note">${esc(det)}</p>` : ""}
  </article>`;
}
function ventaMostradorCard(p) {
  const tot = totalDe(p);
  const estDeuda = typeof deudaEstadoPedido === "function" ? deudaEstadoPedido(p.id) : null;
  const hayFiado = vivos(p).some(x => x.forma === "Fiado");
  const estado = p.estado === "devuelto"
    ? `<span class="pill r">${p.pagos.some(x => x.forma === "Devolución") ? "Devuelto" : "Cancelado"}</span>`
    : estDeuda === "pagada" ? `<span class="pill g">Fiado pagado</span>`
    : hayFiado ? `<span class="pill w">Fiado</span>`
    : `<span class="pill">Mostrador</span>`;
  const pagos = vivos(p).map(x => {
    const base = x.forma === "Vuelto" ? `Vuelto (${esc(x.medio || "")})` : esc(x.forma);
    const monto = x.forma === "Vuelto" ? `−${fmt(Math.abs(num(x.usd)))}` : fmt(Math.abs(num(x.usd)));
    return `${base} ${monto}${x.deudor ? ` (${esc(x.deudor)})` : ""}${x.banco ? ` (${esc(x.banco)})` : ""}${x.ref ? ` ${esc(x.ref)}` : ""}${x.telefono ? ` · ${esc(x.telefono)}` : ""}`;
  }).join(" · ");
  const descNum = Math.max(0, num(p.descuento));
  const cobroPor = p.cobradoPor || p.por || "";
  const quienTxt = p.atendio && p.atendio !== cobroPor
    ? `Atendió: ${esc(p.atendio)} · Cobró: ${esc(cobroPor)}`
    : esc(cobroPor);
  return `<article class="card">
    <div class="oh"><span class="id">${esc(p.id)}${descNum > 0.004 ? ` <span class="pill g">−${esc(p.descuentoMotivo || "10%")}</span>` : ""}</span>${estado}</div>
    <div class="oh"><span class="meta">${p.cliente ? `<b>${esc(p.cliente)}</b> · ` : ""}${esc(h12(p.hora))} · ${quienTxt}</span><b>${fmt(tot)}</b></div>
    ${p.nota ? `<p class="note" style="margin-top:4px">${esc(p.nota)}</p>` : ""}
    <div class="lines">${p.items.map(i => `<div class="ln"><b>${i.q} ×</b><span class="nm">${esc(i.n)}${i.d ? `<small>${esc(i.d)}</small>` : ""}</span><span>${fmt(i.q * i.p)}</span><span></span></div>`).join("")}${descNum > 0.004 ? `<div class="ln"><span></span><span class="nm">Descuento (${esc(p.descuentoMotivo || "−10%")})</span><span>−${fmt(descNum)}</span><span></span></div>` : ""}</div>
    ${pagos ? `<p class="note">${pagos}</p>` : ""}
    <div class="acts">${vivos(p).filter(x => x.foto).map(x => `<button type="button" class="btn ghost" data-a="verFotoPago" data-foto="${esc(x.foto)}">${icono("camara")} Comprobante</button>`).join("")}${p.estado === "devuelto" ? "" : `<button class="btn ghost" data-a="imprimir" data-id="${esc(p.id)}">Imprimir</button><button class="btn link" data-a="devolver" data-id="${esc(p.id)}">Cancelar y devolver</button>`}</div>
  </article>`;
}
function facturaHTML(editable, sinTitulo) {
  const sub = subtotalVenta(), desc = descuentoVenta(), tot = totalVenta(), t = tasaHoy();
  const banner = venta.cuentaId ? `<div class="pcBanner">
    <div class="pcBannerTop"><b>Cuenta abierta: ${esc(venta.cliente || "Cliente")}</b>${editable ? `<span class="pcBannerActs"><button type="button" class="x" style="padding:2px 6px;font-size:.82rem" data-v="abrirPasarCaja">Editar nombre</button><button type="button" class="x" style="padding:2px 6px;font-size:.82rem" data-v="salirCuenta">Salir</button></span>` : ""}</div>
    <span class="meta">Atendió: <b>${esc(venta.atendio || "Equipo")}</b>${venta.nota ? ` · ${esc(venta.nota)}` : ""}</span>
  </div>` : "";
  return `${sinTitulo ? "" : "<h2>Factura</h2>"}
    ${banner}
    <div class="vlin">${venta.items.map((i, k) => `<div class="vl">
      ${editable ? `<span class="vq"><button data-v="menos" data-k="${k}" aria-label="Quitar uno">−</button><b>${i.q}</b><button data-v="mas" data-k="${k}" aria-label="Agregar uno">+</button></span>` : `<b>${i.q} ×</b>`}
      <span class="nm">${esc(i.n)}${i.d ? `<small>${esc(i.d)}</small>` : ""}</span><span>${i.bsFijo ? `${fbs(i.q * i.bsFijo)} · ` : ""}${fmt(i.q * precioItemVenta(i))}</span></div>`).join("") || `<p class="hint">Toca los productos para agregarlos aquí.</p>`}</div>
    ${desc > 0.004 ? `<div class="vl vdescRow"><span></span><span class="nm">Subtotal</span><span>${fmt(sub)}</span></div><div class="vl vdescRow ok"><span></span><span class="nm">Descuento (−10%)</span><span>−${fmt(desc)}</span></div>` : ""}
    <div class="vtot"><span>Total</span><span>${fmt(tot)}${t ? `<small>${fbs(tot * t)}</small>` : ""}</span></div>
    ${editable && venta.items.length ? `<div class="vusdtDescBox">
      <button type="button" class="vusdtDescBtn" data-v="toggleDescUsdt" aria-pressed="${venta.descUsdt ? "true" : "false"}">
        ${venta.descUsdt
          ? `✓ Descuento −10% aplicado (−${fmt(desc)}) · Tocar para quitar`
          : `% Aplicar −10% descuento (opcional · −${fmt(Math.round(sub * 0.10 * 100) / 100)})`}
      </button>
    </div>` : ""}
    ${editable && venta.items.length ? `<div class="vfacActs">
      ${puedeFacturar()
        ? `<button class="btn brand big vcobrar" data-v="cobrar">Cobrar ${fmt(tot)}</button>
           ${venta.cuentaId ? `<button type="button" class="btn ghost big" data-v="guardarCuentaRapido">Guardar cambios ✓</button>` : `<button type="button" class="btn ghost big" data-v="abrirPasarCaja">Pagar luego</button>`}`
        : `${venta.cuentaId ? `<button type="button" class="btn brand big vcobrar" data-v="guardarCuentaRapido">Guardar cambios en Caja ✓</button>` : `<button type="button" class="btn brand big vcobrar" data-v="abrirPasarCaja">Pasar a Caja →</button>`}`}
      <button class="btn link" data-v="vaciar">${venta.cuentaId ? "Salir sin guardar" : "Vaciar factura"}</button>
    </div>` : ""}`;
}
const PM_QRS = {
  venezuela: {
    id: "venezuela",
    nombre: "Banco de Venezuela",
    corto: "Venezuela",
    codigo: "0102",
    cedula: "27853152",
    telefono: "04127468217",
    telefonoFmt: "0412-7468217",
    linea: "27853152 0102 04127468217",
    qr: "./qrs/qr-venezuela.jpg",
  },
  bancamiga: {
    id: "bancamiga",
    nombre: "Bancamiga",
    corto: "Bancamiga",
    codigo: "0172",
    cedula: "27853152",
    telefono: "04127468217",
    telefonoFmt: "0412-7468217",
    linea: "27853152 0172 04127468217",
    qr: "./qrs/qr-bancamiga.jpg",
  },
};
const PM_QR_ORDEN = ["venezuela", "bancamiga"];
const pmQrPorId = id => PM_QRS[String(id || "").toLowerCase()] || null;
const USDT_QRS = {
  binance: {
    id: "binance",
    nombre: "Binance Pay",
    corto: "Binance",
    alias: "TuCriptoSeguro",
    linea: "TuCriptoSeguro",
    qr: "./qrs/qr-binance-usdt.jpg",
    esUsdt: true,
  },
};
const USDT_QR_ORDEN = ["binance"];
const usdtQrPorId = id => USDT_QRS[String(id || "").toLowerCase()] || null;
const qrPagoPorId = id => pmQrPorId(id) || usdtQrPorId(id);
async function copiarDatosPm(bancoId) {
  const q = qrPagoPorId(bancoId); if (!q) return;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(q.linea);
    } else {
      const ta = document.createElement("textarea");
      ta.value = q.linea; ta.setAttribute("readonly", ""); ta.style.cssText = "position:fixed;opacity:0";
      document.body.appendChild(ta); ta.select(); document.execCommand("copy"); ta.remove();
    }
    toast(q.esUsdt ? `Copiado alias ${q.nombre}: ${q.linea}` : `Copiado: ${q.nombre} (${q.linea})`);
  } catch (_) {
    toast(`${q.nombre}: ${q.linea}`);
  }
}
function mostrarQrPago(bancoId, monto) {
  const q = qrPagoPorId(bancoId); if (!q) return;
  const prev = $("#qrPagoVelo"); if (prev) prev.remove();
  const v = document.createElement("div"); v.id = "qrPagoVelo"; v.setAttribute("role", "dialog"); v.setAttribute("aria-modal", "true");
  const montoNum = Number(monto) || 0;
  const titulo = q.esUsdt ? `${q.nombre} (USDT)` : `${q.nombre} (${q.codigo})`;
  const montoTxt = montoNum > 0 ? (q.esUsdt ? fmtUsdt(montoNum) : fbs(montoNum)) : "";
  const datosTxt = q.esUsdt ? `Usuario / Alias: ${q.alias} · 1 USDT = $1,00` : `C.I. ${q.cedula} · Telf. ${q.telefonoFmt}`;
  const btnCopiarTxt = q.esUsdt ? "Copiar alias" : "Copiar datos";
  v.innerHTML = `<div class="qrPagoCard">
    <h3>${esc(titulo)}</h3>
    <div class="qrPagoImgWrap${q.esUsdt ? " usdt" : ""}"><img src="${esc(q.qr)}" alt="QR ${esc(q.nombre)}"></div>
    ${montoTxt ? `<div class="qrPagoMonto">${esc(montoTxt)}</div>` : ""}
    <div class="qrPagoDatos">${esc(datosTxt)}</div>
    <div class="acts">
      <button type="button" class="btn brand" data-qr-act="copiar">${icono("copiar")} ${btnCopiarTxt}</button>
      <button type="button" class="btn ghost" data-qr-act="cerrar">Cerrar</button>
    </div>
  </div>`;
  const cerrar = () => {
    document.removeEventListener("keydown", onKey);
    v.remove();
  };
  const onKey = e => { if (e.key === "Escape") cerrar(); };
  v.addEventListener("click", e => {
    if (e.target.closest('[data-qr-act="copiar"]')) { copiarDatosPm(q.id); return; }
    if (e.target === v || e.target.closest('[data-qr-act="cerrar"]')) cerrar();
  });
  document.addEventListener("keydown", onKey);
  document.body.appendChild(v);
}
const ventaFotoPreview = new Map();
const pagoFotoPreview = ventaFotoPreview;
const ventaFotoOcr = new Map();
const ventaFotoOcrEnCurso = new Set();
const ventaFotoHidratando = new Set();
function ocrEstadoPagoHTML(x, k) {
  const esUsdt = x && x.forma === "USDT";
  const ocr = x && x.foto ? ventaFotoOcr.get(x.foto) : null;
  let ocrEstadoHTML = `<span class="meta icoTxt">${icono("camara")}<span>Comprobante guardado.</span></span>`;
  if (ocr?.cargando) ocrEstadoHTML = `<span class="msg w icoTxt">${icono("lupa")}<span>Leyendo comprobante… (puedes escribir los datos si deseas)</span></span>`;
  else if (ocr?.error) ocrEstadoHTML = `<span class="msg w icoTxt">${icono("camara")}<span>Capture guardado · ${esc(ocr.error)} Puedes llenar o corregir los campos manualmente.</span></span>`;
  else if (ocr?.datos && esUsdt) {
    const cmp = ocr.comparacion;
    const mOcr = Number(cmp?.montoUsd || ocr.datos.montoUsd) || 0;
    const totUsd = totalVenta();
    const difUsd = mOcr > 0 && num(x.monto) > 0 ? Math.abs(mOcr - num(x.monto)) : 0;
    const faltaOtro = mOcr > 0 && totUsd > 0 && Math.abs(mOcr - num(x.monto)) <= 0.02 && mOcr < totUsd - 0.02 && (venta.pagos || []).length === 1;
    const montoMsg = cmp?.estado === "coincide" ? ` · Monto coincide (${fmtUsdt(mOcr)})`
      : cmp?.estado === "falta" ? ` · Leído ${fmtUsdt(mOcr)} (faltan ${fmtUsdt(Math.abs(cmp.diferenciaUsd || 0))})`
      : cmp?.estado === "sobra" ? ` · Leído ${fmtUsdt(mOcr)} (+${fmtUsdt(Math.abs(cmp.diferenciaUsd || 0))})`
      : mOcr > 0 ? ` · Leído ${fmtUsdt(mOcr)}` : "";
    const cls = cmp?.estado === "falta" ? "bad" : "ok";
    const faltaDato = !/^[A-Za-z0-9]{6,24}$/.test(String(x.ref || "").trim());
    ocrEstadoHTML = `<span class="msg ${cls}">✓ Comprobante leído${esc(montoMsg)}</span>`
      + (faltaOtro ? `<span class="msg w">Faltan ${esc(fmtUsdt(totUsd - mOcr))} en otra forma de pago (agrega efectivo, punto, pago móvil o fiado).</span>` : "")
      + (faltaDato ? `<span class="hint">Verifica o escribe el ID de orden / referencia manualmente.</span>` : "")
      + (mOcr > 0 && difUsd > 0.02 ? `<button type="button" class="btn ghost" style="width:fit-content;padding:4px 10px;font-size:.8rem" data-v="pmFotoUsarBs" data-k="${k}" data-bs="${esc(mOcr)}">Usar ${esc(fmtUsdt(mOcr))}</button>` : "");
  } else if (ocr?.datos) {
    const cmp = ocr.comparacion;
    const mOcr = Number(cmp?.montoBs || ocr.datos.montoBs) || 0;
    const totBs = tasaHoy() > 0 ? totalVenta() * tasaHoy() : 0;
    const difBs = mOcr > 0 && num(x.monto) > 0 ? Math.abs(mOcr - num(x.monto)) : 0;
    const faltaOtro = mOcr > 0 && totBs > 0 && Math.abs(mOcr - num(x.monto)) <= 0.5 && mOcr < totBs - 1 && (venta.pagos || []).length === 1;
    const montoMsg = cmp?.estado === "coincide" ? ` · Monto coincide (${fbs(mOcr)})`
      : cmp?.estado === "falta" ? ` · Leído ${fbs(mOcr)} (faltan ${fbs(Math.abs(cmp.diferenciaBs || 0))})`
      : cmp?.estado === "sobra" ? ` · Leído ${fbs(mOcr)} (+${fbs(Math.abs(cmp.diferenciaBs || 0))})`
      : mOcr > 0 ? ` · Leído ${fbs(mOcr)}` : "";
    const cls = cmp?.estado === "falta" ? "bad" : "ok";
    const faltaDato = !/^\d{6}$/.test(x.ref || "") || String(x.telefono || "").replace(/\D/g, "").length < 10;
    ocrEstadoHTML = `<span class="msg ${cls}">✓ Comprobante leído${esc(montoMsg)}</span>`
      + (faltaOtro ? `<span class="msg w">Faltan ${esc(fbs(totBs - mOcr))} en otra forma de pago (agrega efectivo, punto o fiado).</span>` : "")
      + (faltaDato ? `<span class="hint">Puedes terminar de llenar o corregir los campos manualmente.</span>` : "")
      + (mOcr > 0 && difBs > 0.5 ? `<button type="button" class="btn ghost" style="width:fit-content;padding:4px 10px;font-size:.8rem" data-v="pmFotoUsarBs" data-k="${k}" data-bs="${esc(mOcr)}">Usar ${esc(fbs(mOcr))}</button>` : "");
  }
  return ocrEstadoHTML;
}
function actualizarOcrCobroDOM(k) {
  if (tab !== "vender" || venta.paso !== "cobrar") return;
  const x = venta.pagos[k];
  if (!x) return;
  const box = document.querySelector(`[data-vpm-ocr="${k}"]`);
  if (!box) {
    const hayFoco = document.activeElement && document.activeElement.closest("#main input, #main textarea, #main select");
    if (!hayFoco) pintar();
    else refrescarCobro();
    return;
  }
  box.innerHTML = ocrEstadoPagoHTML(x, k);
  for (const campo of ["ref", "telefono", "banco", "monto"]) {
    const inp = document.querySelector(`input[data-vp="${k}"][data-f="${campo}"]`);
    if (!inp || inp === document.activeElement) continue;
    const val = campo === "monto" ? String(x.monto || "").replace(".", ",") : String(x[campo] || "");
    if (inp.value !== val) inp.value = val;
  }
  refrescarCobro();
}
function hidratarFotoPago(ruta) {
  if (!ruta || pagoFotoPreview.has(ruta) || ventaFotoHidratando.has(ruta)) return;
  ventaFotoHidratando.add(ruta);
  (async () => {
    let src = await fotosDB.leer(ruta).catch(() => null);
    if (!src && navigator.onLine) {
      const s = await sesionViva().catch(() => null);
      if (s && s.access_token) {
        const { bucket, obj } = bucketDeFoto(ruta);
        const r = await fetch(`${SB_URL}/storage/v1/object/authenticated/${bucket}/${obj}`, { headers: { apikey: SB_KEY, authorization: "Bearer " + s.access_token } });
        if (r.ok) src = URL.createObjectURL(await r.blob());
      }
    }
    if (src && !pagoFotoPreview.has(ruta)) {
      pagoFotoPreview.set(ruta, src);
      document.querySelectorAll(`img[data-pmfoto-img="${CSS.escape(ruta)}"]`).forEach(el => {
        el.src = src;
        el.hidden = false;
        const next = el.nextElementSibling;
        if (next && next.tagName === "SPAN") next.hidden = true;
      });
      if (tab === "vender" && venta.paso === "cobrar") {
        const thumbs = document.querySelectorAll(`button[data-vpm-thumb="${CSS.escape(ruta)}"]`);
        if (thumbs.length) {
          const safe = fotoSrcSegura(src);
          if (safe) thumbs.forEach(tb => { tb.innerHTML = `<img src="${esc(safe)}" alt="Comprobante">`; });
        } else {
          const hayFoco = document.activeElement && document.activeElement.closest("#main input, #main textarea, #main select");
          if (!hayFoco) pintar();
        }
      }
    }
  })().catch(() => {}).finally(() => ventaFotoHidratando.delete(ruta));
}
const hidratarFotoPagoVenta = hidratarFotoPago;
async function ejecutarOcrPagoVenta(k, ruta, dataUrlOpt, forzar = false) {
  if (!ruta) return;
  const x = venta.pagos[k] || venta.pagos.find(p => p.foto === ruta);
  if (!x) return;
  if (ventaFotoOcrEnCurso.has(ruta)) return;
  const dataUrl = dataUrlOpt || ventaFotoPreview.get(ruta) || await fotosDB.leer(ruta).catch(() => null);
  if (!dataUrl) { toast("No encontré la imagen para leer."); return; }
  ventaFotoOcrEnCurso.add(ruta);
  ventaFotoOcr.set(ruta, { cargando: true });
  actualizarOcrCobroDOM(k);
  try {
    const s = await sesionViva();
    if (!s || !s.access_token) throw new Error("Inicia sesión para leer el comprobante.");
    const ctrl = typeof AbortController === "function" ? new AbortController() : null;
    const timer = ctrl ? setTimeout(() => ctrl.abort(), 12000) : null;
    let r;
    const esUsdt = x.forma === "USDT";
    try {
      const totUsdEsp = Math.round(totalVenta() * 100) / 100;
      const totBsEsp = tasaHoy() > 0 ? Math.round(totalVenta() * tasaHoy() * 100) / 100 : 0;
      const bodyReq = esUsdt
        ? { base64: dataUrl, mime: "image/jpeg", tipo: "usdt", esperadoUsd: totUsdEsp > 0 ? totUsdEsp : num(x.monto), sinCache: Boolean(forzar) }
        : { base64: dataUrl, mime: "image/jpeg", tipo: "pm", esperadoBs: totBsEsp > 0 ? totBsEsp : num(x.monto), sinCache: Boolean(forzar) };
      r = await fetch(`${SB_URL}/api/wa/ocr`, {
        method: "POST",
        headers: { authorization: "Bearer " + s.access_token, "content-type": "application/json" },
        body: JSON.stringify(bodyReq),
        ...(ctrl ? { signal: ctrl.signal } : {}),
      });
    } finally {
      if (timer) clearTimeout(timer);
    }
    const d = await r.json().catch(() => null);
    if (!r.ok || !d?.ok) throw new Error((d && d.message) || "No se pudo leer el comprobante.");
    const idxTarget = venta.pagos.findIndex(p => p.foto === ruta);
    const target = idxTarget >= 0 ? venta.pagos[idxTarget] : venta.pagos[k];
    const kDom = idxTarget >= 0 ? idxTarget : k;
    const datos = d.datos || {};
    const llenados = [];
    if (target && target.forma === "USDT") {
      const refU = String(datos.ref || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 24);
      if (refU.length >= 6 && (forzar || String(target.ref || "").trim().length < 6)) {
        target.ref = refU;
        llenados.push(`ID ${refU}`);
      }
      if (datos.banco && (forzar || !target.banco)) {
        target.banco = datos.banco;
        llenados.push(datos.banco);
      } else if (!target.banco) {
        target.banco = "Binance";
      }
      const totUsd = totalVenta();
      const mOcr = Number(datos.montoUsd) || 0;
      if (mOcr > 0 && (!totUsd || mOcr <= totUsd * 3) && (!target._montoManual || !(num(target.monto) > 0))) {
        target.monto = String(mOcr).replace(".", ",");
        target._montoOcr = mOcr;
        llenados.push(fmtUsdt(mOcr));
      }
    } else if (target && target.forma === "Pago móvil") {
      if (/^\d{6}$/.test(datos.ref || "") && (forzar || !/^\d{6}$/.test(target.ref || ""))) {
        target.ref = datos.ref;
        llenados.push(`Ref. ${datos.ref}`);
      }
      const tel = String(datos.telefono || "").replace(/\D/g, "").slice(0, 11);
      if (tel.length >= 10 && (forzar || String(target.telefono || "").replace(/\D/g, "").length < 10)) {
        target.telefono = tel;
        llenados.push(`Telf. ${tel}`);
      }
      if (datos.banco && !target.banco) {
        target.banco = datos.banco;
        llenados.push(datos.banco);
      }
      const totBs = tasaHoy() > 0 ? totalVenta() * tasaHoy() : 0;
      const mOcr = Number(datos.montoBs) || 0;
      if (mOcr >= 10 && (!totBs || mOcr <= totBs * 3) && (!target._montoManual || !(num(target.monto) > 0))) {
        target.monto = String(mOcr).replace(".", ",");
        target._montoOcr = mOcr;
        llenados.push(`Bs. ${target.monto}`);
      }
    }
    ventaFotoOcr.set(ruta, { cargando: false, error: "", datos, comparacion: d.comparacion || null });
    guardarVenta();
    actualizarOcrCobroDOM(kDom);
    toast(llenados.length ? `Capture guardado · ${llenados.join(" · ")}` : "Capture guardado. Termina de llenar los datos manualmente.");
  } catch (err) {
    const esTimeout = err && (err.name === "AbortError" || /abort/i.test(String(err.message || "")));
    const msgErr = esTimeout
      ? "Tardó demasiado en leer. Llena los datos manualmente o pulsa Releer."
      : (err?.message || "No se pudo leer el capture.");
    const idxTarget = venta.pagos.findIndex(p => p.foto === ruta);
    ventaFotoOcr.set(ruta, { cargando: false, error: msgErr });
    actualizarOcrCobroDOM(idxTarget >= 0 ? idxTarget : k);
    toast(esTimeout ? "Lectura lenta cancelada. Completa los datos manualmente." : "Capture guardado. Completa los datos manualmente.");
  } finally {
    ventaFotoOcrEnCurso.delete(ruta);
  }
}
const apkVersionActual = () => {
  try {
    if (window.AndroidApp && typeof AndroidApp.version === "function") return String(AndroidApp.version());
  } catch (_) {}
  const m = (navigator.userAgent || "").match(/PalAntojoApp\/(\d+\.\d+)/);
  return m ? m[1] : "";
};
const esApkVieja = () => { const v = apkVersionActual(); return v === "1.0" || v === "1.1" || v === "1.2"; };
const esApkSinCamara = () => { const v = apkVersionActual(); return v === "1.0" || v === "1.1"; };

function mostrarFallbackCamara(opts, err) {
  const prev = $("#camPagoFallback"); if (prev) prev.remove();
  const ver = apkVersionActual(), sinCam = esApkSinCamara(), vieja = esApkVieja();
  const titulo = opts.titulo || "Tomar foto";
  let msg = "";
  if (sinCam) {
    msg = `Esta tablet tiene el APK v${ver} (sin permiso de cámara). Elige la foto aquí abajo, abre Caja en Chrome, o desinstala esta app e instala el APK v1.3.`;
  } else if (err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError")) {
    msg = "El permiso de cámara está bloqueado. Actívalo en los ajustes del navegador/app o usa el botón de cámara del equipo abajo.";
  } else {
    msg = `No se pudo abrir la cámara en vivo (${err?.name || "no disponible"}). Toca el botón de abajo para abrir la cámara del equipo.`;
  }
  const v = document.createElement("div");
  v.id = "camPagoFallback";
  v.setAttribute("role", "dialog");
  v.setAttribute("aria-modal", "true");
  v.setAttribute("aria-label", titulo);
  v.innerHTML = `<div class="camFbCard">
    <h3 class="icoTxt">${icono(opts.tituloIco || "camara")}<span>${esc(titulo)}</span></h3>
    <p class="hint" style="margin:0">${esc(msg)}</p>
    <div class="camFbActs">
      <label class="btn brand subir">${icono("camara")} Abrir cámara del equipo<input type="file" accept="image/*" capture="environment" data-camfb-inp="cam"></label>
      <label class="btn ghost subir">${icono("galeria")} Elegir de galería<input type="file" accept="image/*" data-camfb-inp="gal"></label>
      ${sinCam ? "" : `<button type="button" class="btn ghost" data-camfb="reintentar">${icono("recargar")} Reintentar cámara en vivo</button>`}
      ${vieja ? `<a class="btn ghost" href="${APK_URL}" download="pal-antojo-caja.apk">${icono("descargar")} Descargar APK v1.3</a>` : ""}
      <button type="button" class="btn link" data-camfb="cerrar">Cerrar</button>
    </div>
  </div>`;
  const cerrar = () => {
    document.removeEventListener("keydown", onKey);
    v.remove();
  };
  const onKey = e => { if (e.key === "Escape") cerrar(); };
  document.addEventListener("keydown", onKey);
  v.addEventListener("click", e => {
    const btn = e.target.closest("[data-camfb]");
    if (e.target === v || (btn && btn.dataset.camfb === "cerrar")) { cerrar(); return; }
    if (btn && btn.dataset.camfb === "reintentar") {
      cerrar();
      abrirCamaraLive(opts);
    }
  });
  v.addEventListener("change", e => {
    const inp = e.target;
    if (!inp || !inp.dataset.camfbInp) return;
    const f = inp.files && inp.files[0];
    inp.value = "";
    if (!f) return;
    cerrar();
    if (typeof opts.onFoto === "function") opts.onFoto(f);
  });
  document.body.appendChild(v);
}

let camActivaCerrar = null, camAbriendo = false;
async function abrirCamaraLive(opts) {
  if (camAbriendo) return;
  if (typeof camActivaCerrar === "function") {
    try { camActivaCerrar(); } catch (_) {}
  }
  const prev = $("#camPagoVelo"); if (prev) prev.remove();
  const prevFb = $("#camPagoFallback"); if (prevFb) prevFb.remove();
  if (esApkSinCamara() || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    mostrarFallbackCamara(opts, null);
    return;
  }
  camAbriendo = true;
  let modo = "environment";
  let stream = null;
  let esperaTok = 0;
  let capturando = false;
  const pararStream = () => {
    if (stream) {
      try { stream.getTracks().forEach(t => t.stop()); } catch (_) {}
      stream = null;
    }
  };
  const pedirStream = async m => {
    const intentos = [
      { video: { facingMode: { ideal: m }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
      { video: { facingMode: { ideal: m }, width: { ideal: 1600 }, height: { ideal: 1200 } }, audio: false },
      { video: { facingMode: { ideal: m } }, audio: false },
      { video: true, audio: false },
    ];
    let ultErr = null;
    for (const c of intentos) {
      try {
        return await navigator.mediaDevices.getUserMedia(c);
      } catch (err) {
        ultErr = err;
        if (err && (err.name === "NotAllowedError" || err.name === "PermissionDeniedError" || err.name === "SecurityError")) {
          throw err;
        }
      }
    }
    throw ultErr || new Error("No se pudo iniciar la cámara.");
  };
  const intentarAutofoco = s => {
    try {
      const tr = s && s.getVideoTracks && s.getVideoTracks()[0];
      if (!tr || !tr.applyConstraints) return;
      const caps = tr.getCapabilities ? tr.getCapabilities() : {};
      if (Array.isArray(caps.focusMode) && caps.focusMode.includes("continuous")) {
        tr.applyConstraints({ advanced: [{ focusMode: "continuous" }] }).catch(() => {});
      }
    } catch (_) {}
  };
  let zoom = 1, zoomHw = false;
  const ZOOM_NIVELES = [1, 1.5, 2];
  const titulo = opts.titulo || "Tomar foto";
  const guia = opts.guia || "Enfoca claro · usa la lupa si está lejos";
  const v = document.createElement("div");
  v.id = "camPagoVelo";
  v.setAttribute("role", "dialog");
  v.setAttribute("aria-modal", "true");
  v.setAttribute("aria-label", titulo);
  v.innerHTML = `<div class="camPagoTop">
    <h3 class="icoTxt">${icono(opts.tituloIco || "camara")}<span>${esc(titulo)}</span></h3>
    <div style="display:flex;gap:8px;align-items:center">
      <button type="button" class="btn ghost" style="background:#262626;color:#F2B705;border:1px solid #3D3D3D" data-cam="zoom">${icono("lupa")} 1×</button>
      <button type="button" class="btn ghost" style="background:#262626;color:#fff" data-cam="cerrar">Cerrar</button>
    </div>
  </div>
  <div class="camPagoStage">
    <video id="camPagoVid" autoplay playsinline muted></video>
    <div class="camPagoEstado" id="camPagoEstado">Iniciando cámara…</div>
    <div class="camPagoFlash" id="camPagoFlash"></div>
    <div class="camPagoGuia"><span>${esc(guia)}</span></div>
  </div>
  <div class="camPagoBar">
    <button type="button" class="btn camSide" data-cam="girar">${icono("recargar")} Girar</button>
    <button type="button" class="camDisparo icoTxt" data-cam="capturar" disabled>${icono("camara")} Iniciando…</button>
    <button type="button" class="btn camSide camSideR" data-cam="galeria">${icono("galeria")} Galería</button>
  </div>`;
  const vid = v.querySelector("#camPagoVid");
  const zoomBtn = v.querySelector('[data-cam="zoom"]');
  const capBtn = v.querySelector('[data-cam="capturar"]');
  const estadoEl = v.querySelector("#camPagoEstado");
  const flashEl = v.querySelector("#camPagoFlash");
  const setCargando = (activo, txt = "Iniciando cámara…") => {
    if (estadoEl) {
      estadoEl.textContent = txt;
      estadoEl.hidden = !activo;
    }
    if (capBtn) {
      capBtn.disabled = Boolean(activo || capturando);
      capBtn.innerHTML = activo
        ? `${icono("camara")} Iniciando…`
        : `${icono("camara")} Tomar foto`;
    }
  };
  const cerrar = () => {
    esperaTok++;
    document.removeEventListener("keydown", onKey);
    document.removeEventListener("visibilitychange", onVis);
    window.removeEventListener("pagehide", onPageHide);
    pararStream();
    if (camActivaCerrar === cerrar) camActivaCerrar = null;
    camAbriendo = false;
    v.remove();
  };
  const onKey = e => { if (e.key === "Escape") cerrar(); };
  const onVis = () => { if (document.hidden) cerrar(); };
  const onPageHide = () => { cerrar(); };
  camActivaCerrar = cerrar;
  document.addEventListener("keydown", onKey);
  document.addEventListener("visibilitychange", onVis);
  window.addEventListener("pagehide", onPageHide);
  document.body.appendChild(v);

  const esperarVideoListo = () => {
    const tok = ++esperaTok;
    setCargando(true, "Iniciando cámara…");
    let listo = false;
    const marcarListo = () => {
      if (listo || tok !== esperaTok || !v.isConnected) return;
      if (vid.videoWidth > 0 && vid.videoHeight > 0 && vid.readyState >= 2) {
        listo = true;
        vid.removeEventListener("loadeddata", marcarListo);
        vid.removeEventListener("playing", marcarListo);
        setCargando(false);
      }
    };
    vid.addEventListener("loadeddata", marcarListo);
    vid.addEventListener("playing", marcarListo);
    let intentos = 0;
    const revisar = () => {
      if (listo || tok !== esperaTok || !v.isConnected) {
        vid.removeEventListener("loadeddata", marcarListo);
        vid.removeEventListener("playing", marcarListo);
        return;
      }
      if (vid.videoWidth > 0 && vid.videoHeight > 0 && vid.readyState >= 2) {
        marcarListo();
        return;
      }
      intentos++;
      if (intentos < 30) setTimeout(revisar, 100);
      else if (estadoEl) estadoEl.textContent = "Esperando imagen de la cámara…";
    };
    revisar();
  };
  const aplicarZoom = async nuevo => {
    zoom = nuevo;
    zoomHw = false;
    if (zoomBtn) zoomBtn.innerHTML = `${icono("lupa")} ${esc(String(zoom).replace(".", ","))}×`;
    try {
      const tr = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
      const caps = tr && tr.getCapabilities ? tr.getCapabilities() : {};
      if (caps.zoom && typeof caps.zoom.min === "number" && typeof caps.zoom.max === "number" && tr.applyConstraints) {
        const zClamped = Math.min(caps.zoom.max, Math.max(caps.zoom.min, zoom));
        if (Math.abs(zClamped - zoom) < 0.25 || zoom === 1) {
          await tr.applyConstraints({ advanced: [{ zoom: zClamped }] });
          zoomHw = true;
        }
      }
    } catch (_) {}
    vid.style.transform = !zoomHw && zoom > 1 ? `scale(${zoom})` : "";
  };

  vid.addEventListener("click", () => { if (stream) intentarAutofoco(stream); });
  v.addEventListener("click", async e => {
    const btn = e.target.closest("[data-cam]");
    if (!btn) return;
    const act = btn.dataset.cam;
    if (act === "cerrar") { cerrar(); return; }
    if (act === "zoom") {
      const idx = ZOOM_NIVELES.indexOf(zoom);
      await aplicarZoom(ZOOM_NIVELES[(idx + 1) % ZOOM_NIVELES.length]);
      return;
    }
    if (act === "galeria") {
      cerrar();
      if (typeof opts.onGaleria === "function") opts.onGaleria();
      return;
    }
    if (act === "girar") {
      if (capturando) return;
      const nextModo = modo === "environment" ? "user" : "environment";
      setCargando(true, "Cambiando cámara…");
      pararStream();
      try {
        const ns = await pedirStream(nextModo);
        if (!v.isConnected) { try { ns.getTracks().forEach(t => t.stop()); } catch (_) {} return; }
        stream = ns;
        intentarAutofoco(stream);
        modo = nextModo;
        vid.srcObject = stream;
        await vid.play().catch(() => {});
        await aplicarZoom(1);
        esperarVideoListo();
      } catch (_) {
        try {
          const ns = await pedirStream(modo);
          if (!v.isConnected) { try { ns.getTracks().forEach(t => t.stop()); } catch (_) {} return; }
          stream = ns;
          intentarAutofoco(stream);
          vid.srcObject = stream;
          await vid.play().catch(() => {});
          await aplicarZoom(1);
          esperarVideoListo();
        } catch (__) {
          toast("No se pudo cambiar de cámara.");
          cerrar();
        }
      }
      return;
    }
    if (act === "capturar") {
      if (capturando) return;
      capturando = true;
      btn.disabled = true;
      try {
        for (let i = 0; i < 20 && (!(vid.videoWidth > 0 && vid.videoHeight > 0 && vid.readyState >= 2)); i++) {
          if (!v.isConnected) return;
          await new Promise(r => setTimeout(r, 100));
        }
        if (!(vid.videoWidth > 0 && vid.videoHeight > 0 && vid.readyState >= 2)) {
          capturando = false;
          btn.disabled = false;
          toast("La cámara todavía está cargando. Espera un segundo e intenta de nuevo.");
          return;
        }
        const vw = vid.videoWidth;
        const vh = vid.videoHeight;
        const zCrop = !zoomHw && zoom > 1 ? zoom : 1;
        const sw = vw / zCrop, sh = vh / zCrop;
        const sx = (vw - sw) / 2, sy = (vh - sh) / 2;
        const maxLado = Number(opts.maxLado) || 1400;
        const calidad = Number(opts.calidad) || 0.80;
        const escMax = Math.min(maxLado / Math.max(sw, sh), zCrop > 1 ? 1.8 : 1);
        const cv = document.createElement("canvas");
        cv.width = Math.max(1, Math.round(sw * escMax));
        cv.height = Math.max(1, Math.round(sh * escMax));
        cv.getContext("2d").drawImage(vid, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
        const dataUrl = cv.toDataURL("image/jpeg", calidad);
        if (!dataUrl || dataUrl.length <= 2000) {
          throw new Error("Captura vacía");
        }
        if (flashEl) {
          flashEl.classList.add("on");
          await new Promise(r => setTimeout(r, 90));
          flashEl.classList.remove("on");
        }
        cerrar();
        if (typeof opts.onFoto === "function") await opts.onFoto(null, dataUrl);
      } catch (_) {
        capturando = false;
        if (v.isConnected) btn.disabled = false;
        toast("No se pudo capturar la foto. Intenta de nuevo.");
      }
    }
  });

  try {
    const s = await pedirStream(modo);
    if (!v.isConnected) {
      try { s.getTracks().forEach(t => t.stop()); } catch (_) {}
      return;
    }
    stream = s;
    intentarAutofoco(stream);
    vid.srcObject = stream;
    vid.play().catch(() => {});
    esperarVideoListo();
  } catch (err) {
    cerrar();
    mostrarFallbackCamara(opts, err);
  } finally {
    camAbriendo = false;
  }
}

function abrirCamaraPagoVenta(k) {
  return abrirCamaraLive({
    titulo: "Foto del comprobante",
    tituloIco: "camara",
    guia: "Enfoca el comprobante · usa la lupa si está lejos",
    maxLado: 1600,
    calidad: 0.85,
    onFoto: (file, dataUrl) => procesarFotoPagoVenta(k, file, dataUrl),
    onGaleria: () => {
      const gal = document.querySelector(`input[data-vpfoto="${k}"]`);
      if (gal) gal.click();
    },
  });
}
async function subirFotoDirecta(ruta, dataUrl) {
  if (!navigator.onLine || !ruta || !dataUrl) return false;
  try {
    const s = await sesionViva(); if (!s || !s.access_token) return false;
    const { bucket, obj } = bucketDeFoto(ruta);
    const blob = dataUrl.startsWith("data:") ? dataUrlABlob(dataUrl) : await (await fetch(dataUrl)).blob();
    const r = await fetch(`${SB_URL}/storage/v1/object/${bucket}/${obj}`, { method: "POST", headers: { apikey: SB_KEY, authorization: "Bearer " + s.access_token, "content-type": blob.type || "image/jpeg" }, body: blob });
    if (r.ok || r.status === 409) return true;
    console.warn("[subirFotoDirecta]", ruta, r.status);
  } catch (err) {
    console.warn("[subirFotoDirecta]", err);
  }
  return false;
}
async function procesarFotoPagoVenta(k, file, dataUrlDirecto) {
  const x = venta.pagos[k];
  if (!x || (!dataUrlDirecto && !esArchivoImagen(file))) return;
  try {
    const dataUrl = dataUrlDirecto || await achicarFoto(file, 1280, 0.78);
    const ruta = `pagos/${ahoraCaracas().fecha}/${uid()}.jpg`;
    const cur = venta.pagos[k];
    if (!cur || !esFormaDigital(cur.forma)) return;
    const ant = cur.foto;
    if (ant) {
      ventaFotoPreview.delete(ant);
      ventaFotoOcr.delete(ant);
      fotosDB.quitar(ant).catch(() => {});
    }
    let guardadoEnDb = false;
    try {
      await fotosDB.poner(ruta, dataUrl);
      guardadoEnDb = true;
    } catch (_) {}
    ventaFotoPreview.set(ruta, dataUrl);
    ventaFotoOcr.set(ruta, { cargando: true });
    cur.foto = ruta;
    guardarVenta();
    if (tab === "vender" && venta.paso === "cobrar") pintar();
    ejecutarOcrPagoVenta(k, ruta, dataUrl, false).finally(() => {
      if (guardadoEnDb) subirFotos();
      else subirFotoDirecta(ruta, dataUrl);
    });
  } catch (_) {
    toast("No se pudo guardar esa imagen.");
  }
}
function vCobrar() {
  const c = cuentaVenta(), t = tasaHoy(), errs = erroresCobro();
  const hayFiado = venta.pagos.some(x => x.forma === "Fiado"), soloFiado = venta.pagos.length > 0 && venta.pagos.every(x => x.forma === "Fiado");
  const deudores = typeof deudasDeudoresLista === "function" ? deudasDeudoresLista() : [];
  const pagoHTMLv = (p, k) => {
    const x = p.x, esUsdt = x.forma === "USDT", bs = !esFormaUsd(x.forma);
    const rapidos = x.forma === "Efectivo $" ? [["Exacto", ""], ...[1, 5, 10, 20, 50, 100].map(n => [n + " $", n])] : (x.forma === "Efectivo Bs" || x.forma === "Punto" || x.forma === "Fiado" || esUsdt) ? [["Exacto", ""]] : [];
    const qSel = x.forma === "Pago móvil"
      ? pmQrPorId(x.qrBanco)
      : esUsdt
        ? (usdtQrPorId(x.qrBanco) || (USDT_QR_ORDEN.length === 1 ? USDT_QRS[USDT_QR_ORDEN[0]] : null))
        : null;
    const montoQrTxt = num(x.monto) > 0 ? (esUsdt ? fmtUsdt(num(x.monto)) : fbs(num(x.monto))) : "";
    let qrBoxHTML = "";
    if (x.forma === "Pago móvil") {
      qrBoxHTML = `<div class="vqrBox">${qSel
        ? `<div class="vqrSel">
            <button type="button" class="vqrImgBtn" data-v="pmqrVer" data-k="${k}" aria-label="Agrandar QR ${esc(qSel.nombre)}"><img src="${esc(qSel.qr)}" alt="QR ${esc(qSel.nombre)}"></button>
            <div class="vqrMeta">
              <span class="pill g">QR elegido</span>
              <b>${esc(qSel.nombre)} (${esc(qSel.codigo)})</b>
              <span class="vqrDatos">C.I. ${esc(qSel.cedula)} · Telf. ${esc(qSel.telefonoFmt)}</span>
              <b class="vqrMonto" data-vqrm="${k}">${esc(montoQrTxt)}</b>
              <div class="vqrActs">
                <button type="button" class="btn brand" data-v="pmqrVer" data-k="${k}">${icono("lupa")} Agrandar QR</button>
                <button type="button" class="btn ghost" data-v="pmqrCopiar" data-b="${esc(qSel.id)}">${icono("copiar")} Copiar datos</button>
                ${esAdmin() ? `<button type="button" class="btn link" data-v="pmqrCambiar" data-k="${k}">Cambiar QR</button>` : ""}
              </div>
            </div>
          </div>`
        : `<div class="vqrTit">Elige el QR de Pago Móvil (ambos: 0412-7468217)</div>
          <div class="vqrGrid">${PM_QR_ORDEN.map(id => {
            const q = PM_QRS[id];
            return `<button type="button" class="vqrOpt" data-v="pmqr" data-k="${k}" data-b="${esc(q.id)}" aria-pressed="false">
              <span class="vqrFrame"><img src="${esc(q.qr)}" alt="QR ${esc(q.nombre)}"></span>
              <b>${esc(q.nombre)} (${esc(q.codigo)})</b>
              <small>C.I. ${esc(q.cedula)} · ${esc(q.telefonoFmt)}</small>
            </button>`;
          }).join("")}</div>`}</div>`;
    } else if (esUsdt) {
      qrBoxHTML = `<div class="vqrBox">${qSel
        ? `<div class="vqrSel">
            <button type="button" class="vqrImgBtn usdt" data-v="pmqrVer" data-k="${k}" aria-label="Agrandar QR ${esc(qSel.nombre)}"><img src="${esc(qSel.qr)}" alt="QR ${esc(qSel.nombre)}"></button>
            <div class="vqrMeta">
              <span class="pill" style="background:#181A20;color:#F0B90B">1 USDT = $1,00</span>
              <b>${esc(qSel.nombre)}</b>
              <span class="vqrDatos">Usuario / Alias: <b>${esc(qSel.alias)}</b></span>
              <b class="vqrMonto" data-vqrm="${k}">${esc(montoQrTxt)}</b>
              <div class="vqrActs">
                <button type="button" class="btn brand" data-v="pmqrVer" data-k="${k}">${icono("lupa")} Agrandar QR</button>
                <button type="button" class="btn ghost" data-v="pmqrCopiar" data-b="${esc(qSel.id)}">${icono("copiar")} Copiar alias</button>
                ${USDT_QR_ORDEN.length > 1 && esAdmin() ? `<button type="button" class="btn link" data-v="pmqrCambiar" data-k="${k}">Cambiar exchange</button>` : ""}
              </div>
            </div>
          </div>`
        : `<div class="vqrTit">Elige el exchange / QR USDT (1 USDT = $1,00)</div>
          <div class="vqrGrid">${USDT_QR_ORDEN.map(id => {
            const q = USDT_QRS[id];
            return `<button type="button" class="vqrOpt" data-v="pmqr" data-k="${k}" data-b="${esc(q.id)}" aria-pressed="false">
              <span class="vqrFrame usdt"><img src="${esc(q.qr)}" alt="QR ${esc(q.nombre)}"></span>
              <b>${esc(q.nombre)}</b>
              <small>${esc(q.alias)}</small>
            </button>`;
          }).join("")}</div>`}</div>`;
    }
    let fotoBoxHTML = "";
    if (esFormaDigital(x.forma)) {
      if (x.foto) {
        if (!ventaFotoPreview.has(x.foto)) hidratarFotoPagoVenta(x.foto);
        const srcPrev = fotoSrcSegura(ventaFotoPreview.get(x.foto) || "");
        const ocrEstadoHTML = ocrEstadoPagoHTML(x, k);
        fotoBoxHTML = `<div class="vpmFotoBox"><div class="vpmFotoPrev">
          <button type="button" class="vpmFotoThumbBtn" data-v="pmFotoVer" data-k="${k}" data-vpm-thumb="${esc(x.foto)}" aria-label="Ver foto del comprobante">${srcPrev ? `<img src="${esc(srcPrev)}" alt="Comprobante">` : icono("camara")}</button>
          <div class="vpmFotoBody"><div class="vpmFotoOcr" data-vpm-ocr="${k}">${ocrEstadoHTML}</div>
            <div class="vpmFotoActs">
              <button type="button" class="btn ghost" data-v="pmFotoVer" data-k="${k}">${icono("ojo")} Ver</button>
              <button type="button" class="btn ghost" data-v="pmFotoOcr" data-k="${k}">${icono("recargar")} Releer</button>
              <button type="button" class="btn ghost" data-v="pmFotoCam" data-k="${k}">${icono("camara")} Otra</button>
              <button type="button" class="btn link" data-v="pmFotoQuitar" data-k="${k}">× Quitar</button>
            </div>
            <input type="file" accept="image/*" capture="environment" data-vpfoto-cam="${k}" hidden>
            <input type="file" accept="image/*" data-vpfoto="${k}" hidden>
          </div>
        </div></div>`;
      } else {
        fotoBoxHTML = `<div class="vpmFotoBox">
          <div class="acts"><button type="button" class="btn brand" data-v="pmFotoCam" data-k="${k}">${icono("camara")} Tomar foto del comprobante</button><label class="btn ghost subir">${icono("galeria")} Galería<input type="file" accept="image/*" data-vpfoto="${k}"></label></div>
          <input type="file" accept="image/*" capture="environment" data-vpfoto-cam="${k}" hidden>
          <small class="hint">Obligatorio: al tomar o adjuntar la foto se guarda el comprobante como respaldo y llena los campos automáticamente.</small>
        </div>`;
      }
    }
    const formaIco = { "Efectivo $": "dinero", "Efectivo Bs": "billetes", "Pago móvil": "movil", "USDT": "usdt", "Punto": "tarjeta", "Fiado": "nota" }[x.forma] || "dinero";
    return `<div class="card vpago"><div class="oh"><b class="icoTxt">${icono(formaIco)}<span>${esc(x.forma)}</span></b><button class="x" data-v="qpago" data-k="${k}" aria-label="Quitar">×</button></div>
      ${qrBoxHTML}
      ${fotoBoxHTML}
      <label>${x.forma === "Fiado" ? "Monto fiado ($)" : esUsdt ? "Monto (USDT · 1:1 con $)" : (x.forma === "Pago móvil" || x.forma === "Punto") ? "Monto (Bs)" : `¿Con cuánto paga? (${bs ? "Bs" : "$"})`}<input class="vmonto" data-vp="${k}" data-f="monto" inputmode="decimal" value="${esc(String(x.monto || "").replace(".", ","))}"></label>
      ${x.forma === "Fiado" && t > 0 && num(x.monto) > 0 ? `<span class="meta" data-vfiadobs="${k}">≈ ${fbs(num(x.monto) * t)}</span>` : x.forma === "Fiado" ? `<span class="meta" data-vfiadobs="${k}"></span>` : ""}
      ${rapidos.length ? `<div class="chips">${rapidos.map(([l, n]) => `<button data-v="rapido" data-k="${k}" data-n="${n}">${l}</button>`).join("")}</div>` : ""}
      ${x.forma === "Pago móvil" ? `<div class="fields"><label>Últimos 6 dígitos de la ref.<input data-vp="${k}" data-f="ref" inputmode="numeric" maxlength="6" value="${esc(x.ref || "")}"></label>
        <label>Teléfono del cliente *<input data-vp="${k}" data-f="telefono" inputmode="tel" maxlength="11" value="${esc(x.telefono || "")}" placeholder="04141234567"></label>
        <label>Banco<input data-vp="${k}" data-f="banco" list="bancos" value="${esc(x.banco || "")}" placeholder="Ej. Banesco"></label></div>
        <label class="chk"><input type="checkbox" data-vp="${k}" data-f="visto"${x.visto ? " checked" : ""}> Ya lo vi en el banco</label>` : ""}
      ${esUsdt ? `<div class="fields"><label>ID de orden / Referencia *<input data-vp="${k}" data-f="ref" maxlength="24" value="${esc(x.ref || "")}" placeholder="Últimos 6+ caracteres / ID orden"></label>
        <label>Exchange<input data-vp="${k}" data-f="banco" list="exchangesUsdt" value="${esc(x.banco || "Binance")}" placeholder="Ej. Binance"></label></div>
        <label class="chk"><input type="checkbox" data-vp="${k}" data-f="visto"${x.visto ? " checked" : ""}> <span data-vusdt-lbl="${k}">Ya lo vi recibido en ${esc(x.banco || "Binance")}</span></label>` : ""}
      ${x.forma === "Fiado" ? `<div class="fields"><label class="ancho">¿A quién se le fía? *<input data-vp="${k}" data-f="deudor" list="deudoresConocidos" value="${esc(x.deudor || "")}" placeholder="Ej. Juan Pérez"></label>
        <label>Teléfono (opcional)<input data-vp="${k}" data-f="telefono" inputmode="tel" maxlength="11" value="${esc(x.telefono || "")}" placeholder="Opcional"></label>
        <label>Nota (opcional)<input data-vp="${k}" data-f="nota" value="${esc(x.nota || "")}" placeholder="Ej. Paga el viernes"></label></div>` : ""}
    </div>`;
  };
  const vuelto = c.vueltoUsd > 0.009;
  const confirmTxt = hayFiado ? (soloFiado ? "✓ Anotar fiado" : "✓ Cobrar y anotar fiado") : "✓ Cobrado";
  return `<div class="vender cobrar">
    <section class="vizq">
      <div class="vbar"><button class="btn ghost" data-v="atras">${venta.cuentaId ? "‹ Editar productos" : "‹ Volver a la factura"}</button></div>
      ${venta.cuentaId ? `<div class="pcBanner">
        <div class="pcBannerTop"><b>Cobrando cuenta de: ${esc(venta.cliente || "Sin nombre")}</b><span class="pill w">Por pagar</span></div>
        <span class="meta">Atendió: <b>${esc(venta.atendio || "Equipo")}</b>${venta.nota ? ` · Nota: ${esc(venta.nota)}` : ""}</span>
      </div>` : ""}
      <div class="vbig"><span>Total a cobrar</span>${descuentoVenta() > 0.004 ? `<span class="vbigSub"><s>${fmt(subtotalVenta())}</s> <span class="pill g">−10% (−${fmt(descuentoVenta())})</span></span>` : ""}<b>${fmt(c.tot)}</b>${t ? `<small>${fbs(c.tot * t)}</small>` : `<small class="bad">Sin tasa del día: solo efectivo $ y USDT</small>`}</div>
      <div class="vusdtDescBox" style="margin-bottom:10px">
        <button type="button" class="vusdtDescBtn" data-v="toggleDescUsdt" aria-pressed="${venta.descUsdt ? "true" : "false"}">
          ${venta.descUsdt
            ? `✓ Descuento −10% aplicado (−${fmt(descuentoVenta())}) · Tocar para quitar`
            : `% Aplicar −10% descuento (opcional · −${fmt(Math.round(subtotalVenta() * 0.10 * 100) / 100)})`}
        </button>
      </div>
      <h3>¿Cómo paga?</h3>
      <div class="vformas">${["Efectivo $", "Efectivo Bs", "Pago móvil", "USDT", "Punto", "Fiado"].map(f => {
        const ic = { "Efectivo $": "dinero", "Efectivo Bs": "billetes", "Pago móvil": "movil", "USDT": "usdt", "Punto": "tarjeta", "Fiado": "nota" }[f];
        return `<button class="vprod" data-v="pago" data-f="${f}"><b class="icoTxt">${icono(ic)}<span>${f}</span></b></button>`;
      }).join("")}</div>
      ${c.pagos.map(pagoHTMLv).join("")}
      <div id="vestado">${estadoCobro(c, errs)}</div>
      <div id="vvueltoBox">${vueltoCobroHTML(c)}</div>
      <button class="btn brand big vcobrar" data-v="confirmar" id="vconfirmar"${errs.length ? " disabled" : ""}>${confirmTxt}${cfg.imprime ? " e imprimir" : ""}</button>
      ${deudores.length ? `<datalist id="deudoresConocidos">${deudores.map(n => `<option value="${esc(n)}">`).join("")}</datalist>` : ""}
      <datalist id="exchangesUsdt"><option value="Binance"><option value="Bybit"><option value="OKX"><option value="El Dorado"><option value="KuCoin"></datalist>
    </section>
    <aside class="card vfac">${facturaHTML(false)}</aside>
  </div>`;
}
function vueltoTextoResumen(c, t) {
  if (!c || !(c.vueltoUsd > 0.009)) return { big: "", sub: "" };
  if (!c.vueltoForma) {
    return {
      big: fmt(c.vueltoUsd),
      sub: t ? fbs(c.vueltoUsd * t) : "",
    };
  }
  if (c.vueltoForma === "Mixto") {
    const pUsd = Math.round(c.vueltoUsdParte * 100) / 100;
    const rUsd = Math.max(0, c.vueltoUsd - pUsd);
    return {
      big: `${fmt(pUsd)} + ${t ? fbs(rUsd * t) : fmt(rUsd)}`,
      sub: `Total vuelto ${fmt(c.vueltoUsd)}${t ? ` · ${fbs(c.vueltoUsd * t)}` : ""}`,
    };
  }
  const enBs = c.vueltoForma === "Efectivo Bs" || c.vueltoForma === "Pago móvil";
  return {
    big: enBs && t ? fbs(c.vueltoUsd * t) : fmt(c.vueltoUsd),
    sub: t ? (enBs ? fmt(c.vueltoUsd) : fbs(c.vueltoUsd * t)) : "",
  };
}
function vueltoCobroHTML(c) {
  if (!c || !(c.vueltoUsd > 0.009)) return "";
  const t = tasaHoy();
  const res = vueltoTextoResumen(c, t);
  const ops = [
    ["Efectivo $", "Divisas $"],
    ["Efectivo Bs", "Efectivo Bs"],
    ["Pago móvil", "Pago móvil"],
    ["Mixto", "Mixto ($ + Bs)"],
  ];
  const cruzado = Boolean(c.vueltoForma) && (c.vueltoDesdePm
    || (c.ultimoConVuelto && c.vueltoForma !== c.ultimoConVuelto.forma));
  const destTxt = c.vueltoForma === "Mixto"
    ? `Divisas ($) y ${c.vueltoMixBsMedio}`
    : (c.vueltoForma === "Efectivo $" ? "Divisas $" : c.vueltoForma);
  const mixMedio = c.vueltoMixBsMedio === "Pago móvil" ? "Pago móvil" : "Efectivo Bs";
  return `<div class="vvueltoCard">
    <p class="vvuelto"><span>VUELTO</span><span style="text-align:right"><b id="vvueltoBig">${esc(res.big)}</b>${res.sub ? `<small id="vvueltoSub">${esc(res.sub)}</small>` : `<small id="vvueltoSub"></small>`}</span></p>
    ${c.vueltoDesdePm ? `<p class="msg w" style="margin:0">El cliente pasó de más por <b>${c.vueltoDesdeUsdt ? "USDT" : "Pago móvil"}</b>. Elige abajo cómo le devolviste el vuelto para que cuadren el Banco y la caja.</p>`
      : !c.vueltoForma ? `<p class="msg w" style="margin:0">Elige cómo entregaste el vuelto para cuadrar la caja y el Banco.</p>` : ""}
    <div class="vvueltoTit">¿Cómo entregaste el vuelto?</div>
    <div class="vvueltoOpts">${ops.map(([val, lbl]) => `<button type="button" class="vvueltoBtn" data-v="vforma" data-f="${esc(val)}" aria-pressed="${c.vueltoForma === val ? "true" : "false"}">${esc(lbl)}</button>`).join("")}</div>
    ${c.vueltoForma === "Mixto" ? `<div class="vvueltoMix">
      <label>¿Cuántos $ diste en divisa?<input data-vuelto="usd" inputmode="decimal" value="${esc(String(venta.vueltoUsdParte || "").replace(".", ","))}" placeholder="Ej. 5"></label>
      <div class="vvueltoTit" style="margin-top:4px">¿El resto en Bs cómo se entregó?</div>
      <div class="vvueltoOpts" style="grid-template-columns:repeat(2,minmax(0,1fr))">${["Efectivo Bs", "Pago móvil"].map(m => `<button type="button" class="vvueltoBtn" data-v="vmixbs" data-f="${esc(m)}" aria-pressed="${mixMedio === m ? "true" : "false"}">${esc(m)}</button>`).join("")}</div>
      <span class="meta" id="vvueltoMixResto">Resto en ${esc(mixMedio)}: <b>${esc(t ? fbs(c.vueltoBsParteUsd * t) : fmt(c.vueltoBsParteUsd))}</b></span>
      ${mixMedio === "Pago móvil" ? `<label>Ref. del vuelto (opcional)<input data-vuelto="ref" inputmode="numeric" maxlength="6" value="${esc(venta.vueltoRef || "")}" placeholder="Últimos 6 dígitos"></label>` : ""}
    </div>` : ""}
    ${c.vueltoForma === "Pago móvil" ? `<div class="vvueltoMix">
      <label>Ref. del vuelto (opcional)<input data-vuelto="ref" inputmode="numeric" maxlength="6" value="${esc(venta.vueltoRef || "")}" placeholder="Últimos 6 dígitos"></label>
    </div>` : ""}
    ${cruzado ? `<p class="hint" style="margin:0">✓ Tu Cierre cuadrará solo: entra lo que pagó el cliente y se descuenta este vuelto de <b>${esc(destTxt)}</b>.</p>` : ""}
  </div>`;
}
function estadoCobro(c, errs) {
  const t = tasaHoy();
  const hayFiado = venta.pagos.some(x => x.forma === "Fiado"), soloFiado = venta.pagos.length > 0 && venta.pagos.every(x => x.forma === "Fiado");
  let h = "";
  if (!venta.pagos.length) h = `<p class="msg w">Toca cómo paga el cliente.</p>`;
  else if (c.falta > 0.01) h = `<p class="vfalta">Falta <b>${fmt(c.falta)}</b>${t ? ` · ${fbs(c.falta * t)}` : ""}</p>`;
  else h = `<p class="msg ok">${soloFiado ? "Listo para anotar en Clientes con fiados." : hayFiado ? "Pagado + fiado completo." : "Pagado completo."}</p>`;
  return h + errs.filter(Boolean).map(e => `<p class="msg bad">${esc(e)}</p>`).join("");
}
function refrescarCobro() {
  if (!$("#vestado")) return;
  const c = cuentaVenta(), errs = erroresCobro(), t = tasaHoy();
  $("#vestado").innerHTML = estadoCobro(c, errs); $("#vconfirmar").disabled = errs.length > 0;
  const vb = $("#vvueltoBox");
  const activoVuelto = document.activeElement && document.activeElement.dataset && document.activeElement.dataset.vuelto;
  if (vb) {
    if (activoVuelto) {
      const res = vueltoTextoResumen(c, t);
      const bEl = $("#vvueltoBig"), sEl = $("#vvueltoSub"), rEl = $("#vvueltoMixResto");
      if (bEl) bEl.textContent = res.big;
      if (sEl) sEl.textContent = res.sub;
      if (rEl) rEl.innerHTML = `Resto en ${esc(c.vueltoMixBsMedio)}: <b>${esc(t ? fbs(c.vueltoBsParteUsd * t) : fmt(c.vueltoBsParteUsd))}</b>`;
    } else {
      vb.innerHTML = vueltoCobroHTML(c);
    }
  }
  document.querySelectorAll("[data-vqrm]").forEach(el => {
    const x = venta.pagos[+el.dataset.vqrm];
    el.textContent = x && num(x.monto) > 0 ? (x.forma === "USDT" ? fmtUsdt(num(x.monto)) : fbs(num(x.monto))) : "";
  });
  document.querySelectorAll("[data-vfiadobs]").forEach(el => {
    const x = venta.pagos[+el.dataset.vfiadobs];
    el.textContent = x && t > 0 && num(x.monto) > 0 ? `≈ ${fbs(num(x.monto) * t)}` : "";
  });
}
function compraExitosaInnerHTML(u, opts = {}) {
  const esVender = Boolean(opts.esVender);
  const formas = Array.isArray(u.formas) ? u.formas.filter(Boolean) : [];
  const totalBs = Number(u.totalBs) || 0;
  const metaTxt = [u.id, u.cliente].filter(Boolean).join(" · ");
  const sub = u.sub || (esVender ? "Venta registrada" : "Enviado a Cocina");
  const btnPri = esVender
    ? `<button type="button" class="okBtnPri" data-v="nueva">Nueva venta</button>`
    : `<button type="button" class="okBtnPri" data-ok-cerrar="1">${esc(opts.botonLabel || "Continuar")}</button>`;
  const btnImp = u.id && (esVender || opts.conImprimir)
    ? `<button type="button" class="okBtnSec icoTxt" ${esVender ? `data-v="reimprimir" data-id="${esc(u.id)}"` : `data-ok-imprimir="1"`}>${icono("impresora")} Imprimir ticket</button>`
    : "";
  return `<div class="okCaja">
    <div class="okCirc" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4.5 4.5L19 7"/></svg></div>
    <h2 class="okTit">¡Compra exitosa!</h2>
    ${sub ? `<p class="okSub">${esc(sub)}</p>` : ""}
    <div class="okResumen">
      <div class="okTotal">${fmt(u.total || 0)}</div>
      ${totalBs > 0 ? `<div class="okTotalBs">${esc(fbs(totalBs))}</div>` : ""}
      ${metaTxt ? `<div class="okId">${esc(metaTxt)}</div>` : ""}
      ${formas.length ? `<div class="okFormas">${formas.map(f => `<span class="okForma">${esc(f)}</span>`).join("")}</div>` : ""}
    </div>
    ${u.vuelto > 0.009 ? `<div class="okVuelto"><span>VUELTO</span><b>${esc(u.vueltoTxt || fmt(u.vuelto))}</b></div>` : ""}
    <div class="okBtns">${btnPri}${btnImp}</div>
  </div>`;
}
function mostrarCompraExitosa(datos = {}) {
  const prev = $("#compraExitosa");
  if (prev) prev.remove();
  const overlay = document.createElement("div");
  overlay.id = "compraExitosa";
  overlay.className = "okPantalla";
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  const onImprimir = typeof datos.onImprimir === "function" ? datos.onImprimir : null;
  overlay.innerHTML = compraExitosaInnerHTML(datos, {
    esVender: false,
    botonLabel: datos.botonLabel || "Continuar",
    conImprimir: Boolean(onImprimir),
  });
  const cerrar = () => {
    document.removeEventListener("keydown", onKey);
    overlay.remove();
  };
  const onKey = e => { if (e.key === "Escape") cerrar(); };
  overlay.addEventListener("click", e => {
    if (e.target.closest("[data-ok-imprimir]") && onImprimir) { onImprimir(); return; }
    if (e.target.closest("[data-ok-cerrar]")) cerrar();
  });
  document.addEventListener("keydown", onKey);
  document.body.appendChild(overlay);
}
function vListo() {
  const u = venta.ultima || {};
  return `<section class="vlisto okPantalla" role="status" aria-live="polite">${compraExitosaInnerHTML(u, { esVender: true })}</section>`;
}
function enviarCuentaACaja() {
  if (!cajaAbiertaHoy()) { toast(msgCajaCerrada()); venta.pasarCaja = false; pintar(); return false; }
  if (!venta.items.length) { toast("Agrega al menos un producto."); return false; }
  const cliente = String(venta.cliente || "").trim();
  const nota = String(venta.nota || "").trim();
  if (cliente.length < 2) {
    toast("Escribe el nombre o cédula del cliente.");
    const inp = $("#pcCliente"); if (inp) inp.focus();
    return false;
  }
  const ah = ahoraCaracas(), quien = operadorActual();
  const itemsClean = venta.items.map(i => ({ q: i.q, n: i.n, d: i.d, p: Math.round(precioItemVenta(i) * 1e6) / 1e6 }));
  const descUsd = descuentoVenta();
  const eraEdicion = Boolean(venta.cuentaId && pedidos[venta.cuentaId]);
  let p;
  if (eraEdicion) {
    const prev = pedidos[venta.cuentaId];
    if (!esCuentaPorCobrar(prev)) {
      toast("Esta cuenta ya fue cobrada o cancelada.");
      venta = ventaVacia(); guardarVenta(); pintar();
      return false;
    }
    p = {
      ...prev,
      items: itemsClean,
      cliente,
      nota,
      rev: (prev.rev || 1) + 1,
      actualizado: Date.now(),
    };
    if (descUsd > 0.004) {
      p.descuento = descUsd;
      p.descuentoPct = 10;
      p.descuentoMotivo = "10%";
    } else {
      p.descuento = 0;
      delete p.descuentoPct;
      delete p.descuentoMotivo;
    }
  } else {
    p = pedidoVacio("mostrador");
    for (let i = 0; pedidos[p.id] && i < 20; i++) p = pedidoVacio("mostrador");
    if (pedidos[p.id]) p.id += uid().slice(0, 3).toUpperCase();
    Object.assign(p, {
      items: itemsClean,
      pagos: [],
      cliente,
      nota,
      ...(descUsd > 0.004 ? { descuento: descUsd, descuentoPct: 10, descuentoMotivo: "10%" } : {}),
      atendio: quien,
      atendioHora: ah.hora,
      por: quien,
      creado: ahoraReal().getTime(),
      fecha: ah.fecha,
      hora: ah.hora,
      turno: turnoDe(ah.h),
      estado: "por_cobrar",
      impreso: true,
      rev: 1,
      actualizado: Date.now(),
    });
  }
  if (!registrarPedido(p, { "pa.venta": ventaVacia() })) return false;
  venta = ventaVacia();
  ventaQ = "";
  cuentaQ = "";
  facVista = "auto";
  facMobVista = "catalogo";
  sincronizar();
  pintar();
  window.scrollTo(0, 0);
  const caja = puedeFacturar();
  toast(eraEdicion ? `✓ Cuenta actualizada · ${p.cliente} (${fmt(totalDe(p))})` : caja ? `✓ Guardado para pagar luego · ${p.cliente} (${fmt(totalDe(p))})` : `✓ Enviado a Caja · ${p.cliente} (${fmt(totalDe(p))})`);
  return true;
}
function sumarACuentaExistente(id) {
  if (!cajaAbiertaHoy()) { toast(msgCajaCerrada()); venta.pasarCaja = false; pintar(); return false; }
  if (!venta.items.length) { toast("Agrega al menos un producto."); return false; }
  const prev = pedidos[id];
  if (!esCuentaPorCobrar(prev)) {
    toast("Esta cuenta ya fue cobrada o cancelada.");
    pintar();
    return false;
  }
  const itemsMerged = (prev.items || []).map(i => ({ ...i }));
  venta.items.forEach(i => {
    const pUnit = Math.round(precioItemVenta(i) * 1e6) / 1e6;
    const hit = itemsMerged.find(x => x.n === i.n && (x.d || "") === (i.d || "") && Math.abs(num(x.p) - pUnit) < 1e-4);
    if (hit) hit.q = num(hit.q) + num(i.q);
    else itemsMerged.push({ q: num(i.q), n: i.n, d: i.d || "", p: pUnit });
  });
  const notaNueva = String(venta.nota || "").trim();
  const notaPrev = String(prev.nota || "").trim();
  const notaFinal = notaNueva && !norm(notaPrev).includes(norm(notaNueva))
    ? (notaPrev ? `${notaPrev} · ${notaNueva}` : notaNueva)
    : notaPrev;
  const aplicarDescMerged = prev.descuentoPct === 10 || venta.descUsdt;
  const subMerged = itemsMerged.reduce((a, i) => a + num(i.q) * num(i.p), 0) + (prev.delivery || 0);
  const p = {
    ...prev,
    items: itemsMerged,
    nota: notaFinal,
    ...(aplicarDescMerged ? { descuento: Math.round(subMerged * 0.10 * 100) / 100, descuentoPct: 10, descuentoMotivo: "10%" } : {}),
    rev: (prev.rev || 1) + 1,
    actualizado: Date.now(),
  };
  if (!registrarPedido(p, { "pa.venta": ventaVacia() })) return false;
  venta = ventaVacia();
  ventaQ = "";
  cuentaQ = "";
  facVista = "auto";
  facMobVista = "catalogo";
  sincronizar();
  pintar();
  window.scrollTo(0, 0);
  toast(puedeFacturar() ? `✓ Sumado a la cuenta de ${p.cliente} (${fmt(totalDe(p))})` : `✓ Sumado y enviado a Caja · ${p.cliente} (${fmt(totalDe(p))})`);
  return true;
}
function confirmarVenta() {
  if (!puedeFacturar()) {
    toast("Solo el usuario de Caja puede cobrar y facturar. Pásalo a Caja.");
    venta.paso = "agregar"; guardarVenta(); pintar();
    return;
  }
  if (!cajaAbiertaHoy()) { toast(msgCajaCerrada()); venta.paso = "agregar"; pintar(); return; }
  if (erroresCobro().length) return refrescarCobro();
  const c = cuentaVenta(), ah = ahoraCaracas(), quien = operadorActual(), t = tasaHoy();
  const prevCuenta = venta.cuentaId ? pedidos[venta.cuentaId] : null;
  if (prevCuenta && !esCuentaPorCobrar(prevCuenta)) {
    toast("Esta cuenta ya fue cobrada o cancelada.");
    venta = ventaVacia(); guardarVenta(); pintar();
    return;
  }
  let p;
  if (prevCuenta) {
    p = { ...prevCuenta };
  } else {
    p = pedidoVacio("mostrador"); for (let i = 0; pedidos[p.id] && i < 20; i++) p = pedidoVacio("mostrador");
    if (pedidos[p.id]) p.id += uid().slice(0, 3).toUpperCase();
    if (venta.idPendiente && !pedidos[venta.idPendiente]) p.id = venta.idPendiente;
    venta.idPendiente = p.id;
  }
  p.items = venta.items.map(i => ({ q: i.q, n: i.n, d: i.d, p: Math.round(precioItemVenta(i) * 1e6) / 1e6 }));
  const red2 = n => Math.round(n * 100) / 100;
  const hayVuelto = c.vueltoUsd > 0.009;
  // Con vuelto: guardamos lo realmente recibido y el vuelto como salida en la moneda entregada (así cuadran todas las gavetas y el Banco)
  if (!hayVuelto) {
    p.pagos = c.pagos.filter(y => y.aplica > 0.004).map(({ x, aplica, recibidoUsd }) => {
      const esFiado = x.forma === "Fiado";
      const esUsdt = x.forma === "USDT";
      const bsExacto = (x.forma === "Pago móvil" || x.forma === "Punto" || x.forma === "Efectivo Bs") && num(x.monto) > 0 && Math.abs(recibidoUsd - aplica) <= 0.01;
      const bsVal = (x.forma === "Efectivo $" || esFiado || esUsdt) ? 0 : bsExacto ? red2(num(x.monto)) : (t ? red2(aplica * t) : 0);
      return {
        id: uid(), forma: x.forma, ref: (x.ref || "").trim(), telefono: x.telefono || "", banco: (x.banco || (esUsdt ? "Binance" : "")).trim(),
        ...(esFiado ? { deudor: (x.deudor || "").trim(), ...(x.nota ? { nota: x.nota.trim() } : {}) } : {}),
        ...(x.foto ? { foto: x.foto } : {}),
        bs: bsVal,
        tasa: t, usd: red2(aplica), cobrado: !esFiado, quien, hora: ah.hora, fecha: ah.fecha,
      };
    });
  } else {
    p.pagos = c.pagos.filter(y => y.recibidoUsd > 0.004).map(({ x, recibidoUsd }) => {
      const esFiado = x.forma === "Fiado";
      const esUsdt = x.forma === "USDT";
      return {
        id: uid(), forma: x.forma, ref: (x.ref || "").trim(), telefono: x.telefono || "", banco: (x.banco || (esUsdt ? "Binance" : "")).trim(),
        ...(esFiado ? { deudor: (x.deudor || "").trim(), ...(x.nota ? { nota: x.nota.trim() } : {}) } : {}),
        ...(x.foto ? { foto: x.foto } : {}),
        bs: (x.forma === "Efectivo $" || esFiado || esUsdt) ? 0 : red2(num(x.monto)),
        tasa: t, usd: red2(recibidoUsd), cobrado: !esFiado, quien, hora: ah.hora, fecha: ah.fecha,
      };
    });
    if (c.vueltoForma === "Efectivo $") {
      p.pagos.push({
        id: uid(), forma: "Vuelto", medio: "Efectivo $", ref: "", telefono: "", banco: "",
        bs: 0, tasa: t, usd: -red2(c.vueltoUsd), cobrado: true, revisado: true, quien, hora: ah.hora, fecha: ah.fecha,
      });
    } else if (c.vueltoForma === "Mixto") {
      const pUsd = red2(c.vueltoUsdParte);
      const rUsd = red2(Math.max(0, c.vueltoUsd - pUsd));
      if (pUsd > 0.004) {
        p.pagos.push({
          id: uid(), forma: "Vuelto", medio: "Efectivo $", ref: "", telefono: "", banco: "",
          bs: 0, tasa: t, usd: -pUsd, cobrado: true, revisado: true, quien, hora: ah.hora, fecha: ah.fecha,
        });
      }
      if (rUsd > 0.004) {
        const rBs = t ? red2(rUsd * t) : 0;
        const mixMedio = c.vueltoMixBsMedio === "Pago móvil" ? "Pago móvil" : "Efectivo Bs";
        p.pagos.push({
          id: uid(), forma: "Vuelto", medio: mixMedio,
          ref: mixMedio === "Pago móvil" ? String(venta.vueltoRef || "").trim() : "",
          telefono: "", banco: "",
          bs: -rBs, tasa: t, usd: -rUsd, cobrado: true, revisado: true, quien, hora: ah.hora, fecha: ah.fecha,
        });
      }
    } else {
      const vUsd = red2(c.vueltoUsd);
      const vBs = t ? red2(c.vueltoUsd * t) : 0;
      p.pagos.push({
        id: uid(), forma: "Vuelto", medio: c.vueltoForma,
        ref: c.vueltoForma === "Pago móvil" ? String(venta.vueltoRef || "").trim() : "",
        telefono: "", banco: "",
        bs: -vBs, tasa: t, usd: -vUsd, cobrado: true, revisado: true, quien, hora: ah.hora, fecha: ah.fecha,
      });
    }
  }
  const fiadoPagos = p.pagos.filter(x => x.forma === "Fiado");
  const hayFiado = fiadoPagos.length > 0, soloFiado = hayFiado && fiadoPagos.length === p.pagos.filter(x => x.forma !== "Vuelto").length;
  const fiadoDeudor = fiadoPagos.map(x => x.deudor).filter(Boolean).join(", ");
  const clienteFinal = fiadoDeudor || (venta.cliente || (prevCuenta && prevCuenta.cliente) || "").trim();
  const notaFinal = (venta.nota || (prevCuenta && prevCuenta.nota) || "").trim();
  const atendioFinal = (prevCuenta && prevCuenta.atendio) || venta.atendio || "";
  const atendioHoraFinal = (prevCuenta && prevCuenta.atendioHora) || "";
  const descUsd = descuentoVenta();
  Object.assign(p, {
    creado: ahoraReal().getTime(), fecha: ah.fecha, hora: ah.hora, turno: turnoDe(ah.h),
    por: quien, cobradoPor: quien,
    ...(descUsd > 0.004 ? { descuento: descUsd, descuentoPct: 10, descuentoMotivo: "10%" } : {}),
    ...(atendioFinal ? { atendio: atendioFinal } : {}),
    ...(atendioHoraFinal ? { atendioHora: atendioHoraFinal } : {}),
    ...(clienteFinal ? { cliente: clienteFinal } : {}),
    ...(notaFinal ? { nota: notaFinal } : {}),
    estado: "entregado", impreso: false, rev: (prevCuenta ? (prevCuenta.rev || 1) : 0) + 1, actualizado: Date.now(),
  });
  const formas = p.pagos.filter(x => x.forma !== "Vuelto").map(x => x.forma === "Fiado" ? `Fiado · ${x.deudor}` : x.banco ? `${x.forma} · ${x.banco}` : x.forma);
  const totalBs = t ? red2(c.tot * t) : 0;
  const descSub = descUsd > 0.004 ? ` · Descuento −10% (−${fmt(descUsd)})` : "";
  const sub = (soloFiado ? "Fiado anotado en Clientes con fiados" : hayFiado ? "Venta registrada · Fiado en Clientes con fiados" : "Venta registrada") + descSub;
  const vueltoTxt = !hayVuelto ? ""
    : c.vueltoForma === "Efectivo $" ? `${fmt(c.vueltoUsd)} · Divisas $`
    : c.vueltoForma === "Efectivo Bs" ? `${t ? fbs(c.vueltoUsd * t) : fmt(c.vueltoUsd)} · Efectivo Bs`
    : c.vueltoForma === "Pago móvil" ? `${t ? fbs(c.vueltoUsd * t) : fmt(c.vueltoUsd)} · Pago móvil`
    : `${fmt(red2(c.vueltoUsdParte))} Divisas $ + ${t ? fbs(red2(c.vueltoUsd - red2(c.vueltoUsdParte)) * t) : fmt(c.vueltoUsd - red2(c.vueltoUsdParte))} ${c.vueltoMixBsMedio}`;
  const completada = ventaVacia({
    paso: "listo",
    ultima: { id: p.id, cliente: clienteFinal, sub, total: c.tot, totalBs, formas, vuelto: c.vueltoUsd, vueltoTxt },
  });
  if (!registrarPedido(p, { "pa.venta": completada })) return;
  if (hayFiado && typeof deudaDesdeVenta === "function") deudaDesdeVenta(p);
  venta = completada;
  if (cfg.imprime) imprimir([p]);
  subirFotos();
  sincronizar();
  pintar(); window.scrollTo(0, 0);
}
function agregarVenta(n, d, precio, bsFijo = 0) {
  const f = venta.items.find(i => i.n === n && i.d === d);
  if (f) { f.q++; if (bsFijo > 0) f.bsFijo = bsFijo; }
  else venta.items.push({ n, d, p: precio, ...(bsFijo > 0 ? { bsFijo } : {}), q: 1 });
}
document.addEventListener("click", e => {
  const b = e.target.closest && e.target.closest("#main button[data-v]"); if (!b || typeof tab === "undefined" || tab !== "vender") return;
  const a = b.dataset.v, k = +b.dataset.k;
  if (a === "abrirCajaRapido") {
    if (!esEncargadoOAdmin()) { toast("Solo Administración o Encargado puede abrir la caja."); return; }
    const hoy = ahoraCaracas().fecha, d = diaDe(hoy), ah = ahoraCaracas();
    if (d.estado === "cerrado") {
      d.estado = "abierto";
      d.reabierto = { por: operadorActual(), hora: ah.hora, t: Date.now() };
    } else {
      d.estado = "abierto";
      d.abrir = { ...(d.abrir || {}), fondoUsd: num(d.fondo), fondoBs: num(d.abrir?.fondoBs), por: operadorActual(), hora: ah.hora, t: Date.now() };
    }
    sincronizarEstadoCajaLocal(hoy, d);
    tocarDia(hoy);
    pintar();
    toast("✓ Caja abierta. Ya puedes vender.");
    return;
  }
  if (a === "irCierre") {
    if (!tabPermitida("cierre")) return;
    diaSel = ahoraCaracas().fecha; tab = "cierre"; LS.set("pa.tab", tab); pintar(); window.scrollTo(0, 0);
    return;
  }
  if (a === "revisarCaja") {
    b.disabled = true;
    traerEstadoCajaHoy(true).then(info => {
      b.disabled = false;
      if (info.estado === "abierto") { pintar(); toast("✓ Caja abierta. Ya puedes vender."); }
      else toast(msgCajaCerrada());
    });
    return;
  }
  const actsVenta = ["cat", "prod", "addop", "mas", "cobrar", "abrirPasarCaja", "guardarCuentaRapido", "sumarCuenta", "enviarCaja", "cobrarCuenta", "editarCuenta", "confirmar"];
  if (actsVenta.includes(a) && !cajaAbiertaHoy()) {
    venta.paso = "agregar"; venta.pasarCaja = false;
    toast(msgCajaCerrada());
    pintar();
    return;
  }
  const cats = catsVenta();
  const c = cats.find(x => x.cat === (b.dataset.c || venta.cat)) || null;
  if (a === "limpiarBusq") {
    ventaQ = "";
    const nb = $("#venBuscar");
    if (nb) { nb.value = ""; nb.focus(); }
    actualizarBusqVender();
    return;
  }
  if (a === "cat") { ventaQ = ""; venta.cat = b.dataset.c; venta.elegir = null; window.scrollTo(0, 0); }
  if (a === "volver") { ventaQ = ""; venta.cat = null; venta.elegir = null; }
  if (a === "irRellenos") { if (tabPermitida("inventario")) { tab = "inventario"; invVista = "rellenos"; LS.set("pa.tab", tab); LS.set("pa.invVista", invVista); pintar(); } return; }
  if (a === "prod" && c) {
    const ii = +b.dataset.ii, fi = +b.dataset.fi, it = c.items[ii], f = it.flavors && it.flavors.length ? it.flavors[fi] : null;
    const op = opcionesVenta(it, f);
    const nm = nombreVenta(c, it);
    if (op.length === 1) {
      const chk = puedeSumarEnVenta(nm, op[0].d);
      if (!chk.ok) { toast(chk.disp <= 0 ? `Agotado: no quedan ${nm}.` : `Solo quedan ${chk.disp} de ${nm}.`); return; }
      agregarVenta(nm, op[0].d, op[0].p, op[0].bsFijo || 0); venta.elegir = null; facVista = "factura"; toast(`+1 ${f || it.name}`);
    } else { venta.cat = c.cat; venta.elegir = { ii, fi }; window.scrollTo(0, 0); }
  }
  if (a === "addop" && c && venta.elegir) {
    const it = c.items[venta.elegir.ii], f = it.flavors && it.flavors.length ? it.flavors[venta.elegir.fi] : null, o = opcionesVenta(it, f)[k];
    const nm = nombreVenta(c, it);
    const chk = puedeSumarEnVenta(nm, o.d);
    if (!chk.ok) { toast(chk.disp <= 0 ? `Agotado: no quedan ${nm}.` : `Solo quedan ${chk.disp} de ${nm}.`); return; }
    agregarVenta(nm, o.d, o.p, o.bsFijo || 0); venta.elegir = null; facVista = "factura"; toast(`+1 ${f || it.name}`);
  }
  if (a === "cancelar") venta.elegir = null;
  if (a === "mas") {
    const it = venta.items[k];
    if (it) {
      const chk = puedeSumarEnVenta(it.n, it.d);
      if (!chk.ok) { toast(chk.disp <= 0 ? `Agotado: no quedan ${it.n}.` : `Solo quedan ${chk.disp} de ${it.n}.`); return; }
      it.q++;
    }
  }
  if (a === "menos") { venta.items[k].q--; if (venta.items[k].q <= 0) venta.items.splice(k, 1); }
  if (a === "vaciar") {
    if (venta.cuentaId) { venta = ventaVacia(); }
    else {
      if (!confirm("¿Vaciar la factura?")) return;
      venta = ventaVacia();
    }
  }
  if (a === "abrirPasarCaja") {
    if (!venta.items.length) return;
    venta.pasarCaja = true;
    guardarVenta(); pintar();
    setTimeout(() => { const inp = $("#pcCliente"); if (inp) { inp.focus(); inp.select(); } }, 30);
    return;
  }
  if (a === "cerrarPasarCaja") { venta.pasarCaja = false; }
  if (a === "limpiarBusqCuentas") {
    cuentaQ = "";
    const cb = $("#pcBuscar");
    if (cb) { cb.value = ""; cb.focus(); }
    actualizarBusqCuentas();
    return;
  }
  if (a === "facTab") {
    facVista = b.dataset.tab === "por_cobrar" ? "por_cobrar" : "factura";
    pintar();
    return;
  }
  if (a === "facMobTab") {
    facMobVista = b.dataset.tab === "por_cobrar" ? "por_cobrar" : "catalogo";
    pintar();
    window.scrollTo(0, 0);
    return;
  }
  if (a === "togglePcPanel") {
    pcPlegado = !pcPlegado;
    pintar();
    return;
  }
  if (a === "guardarCuentaRapido") {
    if (venta.cuentaId && String(venta.cliente || "").trim().length >= 2) return enviarCuentaACaja();
    venta.pasarCaja = true;
    guardarVenta(); pintar();
    setTimeout(() => { const inp = $("#pcCliente"); if (inp) { inp.focus(); inp.select(); } }, 30);
    return;
  }
  if (a === "sumarCuenta") return sumarACuentaExistente(b.dataset.id);
  if (a === "enviarCaja") return enviarCuentaACaja();
  if (a === "cobrarCuenta" || a === "editarCuenta" || a === "editarDatosCuenta") {
    if (a === "cobrarCuenta" && !puedeFacturar()) {
      toast("Solo el usuario de Caja puede cobrar y facturar. Pásalo a Caja.");
      venta.paso = "agregar"; guardarVenta(); pintar();
      return;
    }
    const p = pedidos[b.dataset.id];
    if (!esCuentaPorCobrar(p)) { toast("Esta cuenta ya fue cobrada o cancelada."); pintar(); return; }
    if (venta.items.length && venta.cuentaId !== p.id && !confirm("Tienes una factura abierta. ¿Reemplazarla por esta cuenta?")) return;
    venta = ventaVacia({
      paso: a === "cobrarCuenta" ? "cobrar" : "agregar",
      cuentaId: p.id,
      cliente: p.cliente || "",
      nota: p.nota || "",
      atendio: p.atendio || p.por || "",
      pasarCaja: a === "editarDatosCuenta",
      descUsdt: Boolean(p.descuentoPct === 10 || num(p.descuento) > 0.004),
      items: (p.items || []).map(i => ({ ...i })),
    });
    ventaQ = "";
    if (a === "editarCuenta") { facVista = "factura"; facMobVista = "catalogo"; }
    if (a === "editarDatosCuenta") {
      guardarVenta(); pintar();
      setTimeout(() => { const inp = $("#pcCliente"); if (inp) { inp.focus(); inp.select(); } }, 30);
      return;
    }
    window.scrollTo(0, 0);
  }
  if (a === "salirCuenta") { venta = ventaVacia(); }
  if (a === "cancelarCuenta") {
    const p = pedidos[b.dataset.id];
    if (!esCuentaPorCobrar(p)) { toast("Esta cuenta ya fue cobrada o cancelada."); pintar(); return; }
    const motivo = (prompt(`¿Por qué cancelas la cuenta de "${p.cliente || "cliente"}" (${fmt(totalDe(p))})?`) || "").trim();
    if (!motivo) { toast("Escribe el motivo para cancelar."); return; }
    Object.assign(p, {
      devuelto: true,
      estado: "devuelto",
      merma: false,
      motivoCancel: motivo,
      canceladoPor: operadorActual(),
      rev: (p.rev || 1) + 1,
      actualizado: Date.now(),
    });
    if (venta.cuentaId === p.id) venta = ventaVacia();
    if (!cola.includes(p.id)) cola.push(p.id);
    LS.set("pa.venta", venta);
    guardarTodo();
    sincronizar();
    toast("Cuenta cancelada.");
  }
  if (a === "cobrar") {
    if (!puedeFacturar()) {
      toast("Solo el usuario de Caja puede cobrar y facturar. Pásalo a Caja.");
      venta.paso = "agregar"; guardarVenta(); pintar();
      return;
    }
    venta.paso = "cobrar"; window.scrollTo(0, 0);
  }
  if (a === "atras") {
    venta.paso = "agregar";
  }
  if (a === "pago") {
    let cu = cuentaVenta();
    const t = tasaHoy(), forma = b.dataset.f;
    if (!esFormaUsd(forma) && !t) { toast("Pon la tasa del día arriba."); return; }
    if (venta.pagos.length === 1) {
      const u = venta.pagos[0];
      if (u.forma !== forma && cu.falta <= 0.01 && !u.ref && !u.telefono && !u.foto && !u.visto && !u.deudor && !u.nota) {
        venta.pagos = [];
        cu = cuentaVenta();
      }
    }
    const esUsdt = forma === "USDT";
    const usdtDef = esUsdt && USDT_QR_ORDEN.length === 1 ? USDT_QRS[USDT_QR_ORDEN[0]] : null;
    const montoIni = forma === "Efectivo $" ? ""
      : (forma === "Fiado" || esUsdt) ? (cu.falta ? String(Math.round(cu.falta * 100) / 100).replace(".", ",") : "")
      : (forma === "Pago móvil" || forma === "Punto") && cu.falta ? String(Math.round(cu.falta * t * 100) / 100).replace(".", ",") : "";
    venta.pagos.push({
      forma,
      monto: montoIni,
      _montoManual: false,
      ref: "",
      telefono: "",
      banco: usdtDef ? usdtDef.corto : "",
      qrBanco: usdtDef ? usdtDef.id : "",
      foto: "",
      visto: false,
      deudor: forma === "Fiado" ? (venta.cliente || "") : "",
      nota: "",
    });
  }
  if (a === "pmqr") {
    const q = qrPagoPorId(b.dataset.b), x = venta.pagos[k];
    if (q && x) { x.qrBanco = q.id; x.banco = q.corto; }
  }
  if (a === "pmqrCambiar") {
    if (!esAdmin()) { toast("Solo Administración puede cambiar el QR."); return; }
    const x = venta.pagos[k];
    if (x) x.qrBanco = "";
  }
  if (a === "pmqrVer") {
    const x = venta.pagos[k];
    const q = x && (x.forma === "USDT"
      ? (usdtQrPorId(x.qrBanco) || (USDT_QR_ORDEN.length === 1 ? USDT_QRS[USDT_QR_ORDEN[0]] : null))
      : pmQrPorId(x.qrBanco));
    if (q) mostrarQrPago(q.id, num(x.monto));
    return;
  }
  if (a === "pmqrCopiar") { copiarDatosPm(b.dataset.b); return; }
  if (a === "pmFotoVer") {
    const x = venta.pagos[k];
    if (x && x.foto) verFoto(x.foto);
    return;
  }
  if (a === "pmFotoCam") {
    abrirCamaraPagoVenta(k);
    return;
  }
  if (a === "pmFotoOcr") {
    const x = venta.pagos[k];
    if (x && x.foto) ejecutarOcrPagoVenta(k, x.foto, null, true);
    return;
  }
  if (a === "pmFotoUsarBs") {
    const x = venta.pagos[k], mBs = num(b.dataset.bs);
    if (x && mBs > 0) { x.monto = String(mBs).replace(".", ","); x._montoManual = true; }
  }
  if (a === "pmFotoQuitar") {
    const x = venta.pagos[k];
    if (x && x.foto) {
      ventaFotoPreview.delete(x.foto);
      ventaFotoOcr.delete(x.foto);
      fotosDB.quitar(x.foto).catch(() => {});
      x.foto = "";
    }
  }
  if (a === "vforma") {
    venta.vueltoForma = b.dataset.f || "";
    if (venta.vueltoForma !== "Mixto") { venta.vueltoUsdParte = ""; venta.vueltoMixBsMedio = "Efectivo Bs"; }
    if (venta.vueltoForma !== "Pago móvil" && !(venta.vueltoForma === "Mixto" && venta.vueltoMixBsMedio === "Pago móvil")) venta.vueltoRef = "";
  }
  if (a === "vmixbs") {
    venta.vueltoMixBsMedio = b.dataset.f === "Pago móvil" ? "Pago móvil" : "Efectivo Bs";
    if (venta.vueltoMixBsMedio !== "Pago móvil") venta.vueltoRef = "";
  }
  if (a === "toggleDescUsdt") {
    const t = tasaHoy();
    const totPrev = totalVenta();
    venta.descUsdt = !venta.descUsdt;
    const totNuevo = totalVenta();
    if (venta.pagos.length === 1) {
      const x = venta.pagos[0];
      const recPrev = esFormaUsd(x.forma) ? num(x.monto) : (t > 0 ? num(x.monto) / t : 0);
      if (!x._montoManual || Math.abs(recPrev - totPrev) <= 0.02) {
        if (esFormaUsd(x.forma)) {
          x.monto = totNuevo > 0 ? String(Math.round(totNuevo * 100) / 100).replace(".", ",") : "";
          x._montoManual = false;
        } else if (t > 0) {
          x.monto = totNuevo > 0 ? String(Math.round(totNuevo * t * 100) / 100).replace(".", ",") : "";
          x._montoManual = false;
        }
      }
    } else if (venta.pagos.length > 1) {
      const autos = venta.pagos.map((p, idx) => ({ p, idx })).filter(o => !o.p._montoManual);
      if (autos.length === 1) {
        const { p: xAuto, idx: idxAuto } = autos[0];
        const otros = cuentaVenta().pagos.filter((_, i) => i !== idxAuto).reduce((s, p) => s + p.recibidoUsd, 0);
        const resto = Math.max(0, Math.round((totNuevo - otros) * 100) / 100);
        if (esFormaUsd(xAuto.forma)) xAuto.monto = resto > 0 ? String(resto).replace(".", ",") : "";
        else if (t > 0) xAuto.monto = resto > 0 ? String(Math.round(resto * t * 100) / 100).replace(".", ",") : "";
      }
    }
    if (cuentaVenta().vueltoUsd <= 0.009) venta.vueltoForma = "";
  }
  if (a === "qpago") {
    venta.pagos.splice(k, 1);
  }
  if (a === "rapido") {
    const x = venta.pagos[k], t = tasaHoy();
    const otros = cuentaVenta().pagos.filter((_, i) => i !== k).reduce((s, p) => s + p.aplica, 0), resta = Math.max(0, totalVenta() - otros);
    x.monto = b.dataset.n ? b.dataset.n : String(esFormaUsd(x.forma) ? Math.round(resta * 100) / 100 : Math.round(resta * t * 100) / 100).replace(".", ",");
    x._montoManual = true;
    ajustarPmMixtoVenta(k);
  }
  if (a === "confirmar") {
    if (!puedeFacturar()) {
      toast("Solo el usuario de Caja puede cobrar y facturar. Pásalo a Caja.");
      venta.paso = "agregar"; guardarVenta(); pintar();
      return;
    }
    return confirmarVenta();
  }
  if (a === "reimprimir") { const p = pedidos[b.dataset.id]; if (p) imprimir([p]); return; }
  if (a === "nueva") { ventaQ = ""; venta = ventaVacia(); facVista = "auto"; facMobVista = "catalogo"; }
  guardarVenta(); pintar();
});
document.addEventListener("input", e => {
  const el = e.target; if (!el.closest || !el.closest("#main") || typeof tab === "undefined" || tab !== "vender") return;
  if (el.id === "pcBuscar") { cuentaQ = el.value; actualizarBusqCuentas(); return; }
  if (el.id === "pcCliente") { venta.cliente = el.value; guardarVenta(); const dup = $("#pcDupBox"); if (dup) dup.innerHTML = pcDupHTML(); return; }
  if (el.id === "pcNota") { venta.nota = el.value; guardarVenta(); return; }
  if (el.id === "venBuscar") {
    ventaQ = el.value;
    actualizarBusqVender();
    return;
  }
  if (el.dataset.vuelto) {
    if (el.dataset.vuelto === "usd") { venta.vueltoUsdParte = el.value; guardarVenta(); refrescarCobro(); }
    else if (el.dataset.vuelto === "ref") { venta.vueltoRef = el.value.replace(/\D/g, "").slice(0, 6); if (el.value !== venta.vueltoRef) el.value = venta.vueltoRef; guardarVenta(); }
    return;
  }
  if (el.dataset.vp === undefined) return;
  const x = venta.pagos[+el.dataset.vp]; if (!x) return;
  const f = el.dataset.f;
  if (f === "visto") x.visto = el.checked;
  else if (f === "ref") {
    x.ref = x.forma === "USDT"
      ? el.value.replace(/[^A-Za-z0-9]/g, "").slice(0, 24)
      : el.value.replace(/\D/g, "").slice(0, 6);
    if (el.value !== x.ref) el.value = x.ref;
  }
  else if (f === "telefono") { x.telefono = el.value.replace(/\D/g, "").slice(0, 11); if (el.value !== x.telefono) el.value = x.telefono; }
  else if (f === "monto") { x.monto = el.value; x._montoManual = true; ajustarPmMixtoVenta(+el.dataset.vp); }
  else {
    x[f] = el.value;
    if (f === "banco" && x.forma === "USDT") {
      const lbl = document.querySelector(`[data-vusdt-lbl="${+el.dataset.vp}"]`);
      if (lbl) lbl.textContent = `Ya lo vi recibido en ${x.banco || "Binance"}`;
    }
  }
  guardarVenta(); refrescarCobro();
});
document.addEventListener("keydown", e => {
  const el = e.target; if (!el.closest || !el.closest("#main") || typeof tab === "undefined" || tab !== "vender") return;
  if (el.id === "pcBuscar") {
    if (e.key === "Escape" && (cuentaQ || el.value)) {
      e.preventDefault();
      cuentaQ = ""; el.value = "";
      actualizarBusqCuentas();
    }
    return;
  }
  if (el.id === "pcCliente" || el.id === "pcNota") {
    if (e.key === "Enter") { e.preventDefault(); enviarCuentaACaja(); }
    else if (e.key === "Escape") { e.preventDefault(); venta.pasarCaja = false; guardarVenta(); pintar(); }
    return;
  }
  if (el.id !== "venBuscar") return;
  if (e.key === "Escape") {
    if (!ventaQ && !el.value) return;
    e.preventDefault();
    ventaQ = ""; el.value = "";
    actualizarBusqVender();
    return;
  }
  if (e.key === "Enter" && ventaQ.trim()) {
    const primero = $("#venCatalogo button[data-v='prod']:not(:disabled)");
    if (primero) { e.preventDefault(); primero.click(); }
  }
});
document.addEventListener("keydown", e => {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey) return;
  if (tab !== "vender" || venta.paso !== "agregar") return;
  const tg = e.target && e.target.tagName;
  if (tg === "INPUT" || tg === "TEXTAREA" || tg === "SELECT" || (e.target && e.target.isContentEditable)) return;
  const modalAbierto = ["#actModal", "#visor", "#qrPagoVelo", "#camPagoVelo", "#camPagoFallback", "#compraExitosa", "#pickVelo", "#pasarCajaVelo"].some(sel => {
    const n = $(sel);
    return n && !n.hidden;
  });
  if (modalAbierto) return;
  const nb = $("#venBuscar");
  if (nb) { e.preventDefault(); nb.focus(); nb.select(); }
});
document.addEventListener("change", e => {
  const el = e.target;
  if (!el.closest || !el.closest("#main") || typeof tab === "undefined" || tab !== "vender") return;
  const kFoto = el.dataset.vpfoto ?? el.dataset.vpfotoCam;
  if (kFoto === undefined) return;
  const f = el.files && el.files[0]; el.value = "";
  if (f) procesarFotoPagoVenta(+kFoto, f);
});

