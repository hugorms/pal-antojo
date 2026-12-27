// Deudas y fiados: ventas fiadas desde Vender y deudas/préstamos manuales, con abonos y cobros integrados a Cierre y Banco.
// Se carga ANTES del script principal de caja/index.html: aquí solo se declaran funciones y datos;
// las utilidades de la caja ($, esc, num, fmt, fbs, tasaHoy, ahoraCaracas, turnoDe, uid, cola, LS, sincronizar...) se usan cuando ya existen.
//
// Registros en la nube (tabla registros, se unen por rev como el resto):
//   "deu:<id>" → { id, tipo: "fiado"|"manual", pedidoId, deudor, telefono, concepto, nota, usd, bsOrig, tasaOrig, fecha, hora, turno, por, t, abonos: [...], anulado, motivo, anuladoPor, anuladoT, rev, actualizado }
"use strict";

const DEU_FORMAS = ["Efectivo $", "Efectivo Bs", "Pago móvil", "USDT", "Punto"];
const deuIco = k => (typeof icono === "function" ? icono(k) : "");
const deuLeer = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; } };
let deudas = deuLeer("pa.deudas", {}); // id → deuda
let deuVista = deuLeer("pa.deuVista", "pendientes");
let deuQ = "";
let deuForm = null;   // { deudor, telefono, concepto, monto, mon, nota }
let deuCobrar = null; // { modo: "deuda"|"persona", deudaId, deudor, forma, monto, mon, ref, banco, telefono, nota }
let deuTimer = 0;

// ---------- utilidades internas ----------
const deuRed = n => Math.round((Number(n) || 0) * 100) / 100;
const deuDec = n => String(deuRed(n)).replace(".", ",");
const deuDiaCorto = f => {
  if (!f) return "";
  try {
    return new Date(f + "T12:00:00Z").toLocaleDateString("es-VE", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).replace(/[.,]/g, "");
  } catch (_) { return f; }
};
const deuPersonaKey = s => (typeof norm === "function" ? norm(s) : String(s || "").trim().toLowerCase());

// ---------- cálculos ----------
function deuAbonosVivos(d) {
  return (d && Array.isArray(d.abonos) ? d.abonos : []).filter(a => a && !a.anulado);
}
function deuPagadoUsd(d) {
  return deuRed(deuAbonosVivos(d).reduce((s, a) => s + (num(a.usd) || 0), 0));
}
function deuSaldoUsd(d) {
  if (!d || d.anulado) return 0;
  return Math.max(0, deuRed((num(d.usd) || 0) - deuPagadoUsd(d)));
}
function deudasPendientes() {
  return Object.values(deudas).filter(d => d && !d.anulado && deuSaldoUsd(d) > 0.009);
}
function deudasPendientesCount() {
  return deudasPendientes().length;
}
function deudasTotalPendiente() {
  return deuRed(deudasPendientes().reduce((s, d) => s + deuSaldoUsd(d), 0));
}
function deudasDeudoresLista() {
  const mapa = new Map();
  const meter = n => {
    const t = String(n || "").trim();
    if (!t) return;
    const k = deuPersonaKey(t);
    if (!mapa.has(k)) mapa.set(k, t);
  };
  Object.values(deudas).forEach(d => { if (d && d.deudor) meter(d.deudor); });
  if (typeof per !== "undefined" && per && Array.isArray(per.empleados)) {
    per.empleados.forEach(e => { if (e && e.activo !== false && e.n) meter(e.n); });
  }
  return [...mapa.values()].sort((a, b) => a.localeCompare(b, "es"));
}
function deudaEstadoPedido(pedidoId) {
  const d = deudas["d_" + pedidoId];
  if (!d) return null;
  if (d.anulado) return "anulada";
  return deuSaldoUsd(d) > 0.009 ? "pendiente" : "pagada";
}
function deudasAbonosDe(fecha) {
  const out = [];
  Object.values(deudas).forEach(d => {
    if (!d || d.anulado) return;
    deuAbonosVivos(d).forEach(a => {
      if (a.fecha === fecha) out.push({ d, a });
    });
  });
  return out;
}
function deudasAbonosPmBanco(hoy, ayer) {
  const out = [];
  Object.values(deudas).forEach(d => {
    if (!d || d.anulado) return;
    deuAbonosVivos(d).forEach(a => {
      if (a.forma !== "Pago móvil" && a.forma !== "USDT") return;
      if (a.fecha === hoy) out.push({ d, a, ayer: false });
      else if (ayer && a.fecha === ayer && !(a.estadoBanco === "verificado" || (!a.estadoBanco && a.revisado))) out.push({ d, a, ayer: true });
    });
  });
  return out;
}
function deudasRefsUsadas(excluirDid) {
  const m = new Map();
  Object.values(deudas).forEach(d => {
    if (!d || d.anulado || d.id === excluirDid) return;
    deuAbonosVivos(d).forEach(a => {
      if ((a.forma === "Pago móvil" || a.forma === "USDT") && /^[A-Za-z0-9]{6,24}$/.test(String(a.ref || "").trim())) {
        m.set(String(a.ref).trim(), `Fiado ${d.deudor || d.id}`);
      }
    });
  });
  return m;
}

// ---------- persistencia y sincronización ----------
function deuGuardar() {
  try { localStorage.setItem("pa.deudas", JSON.stringify(deudas)); }
  catch (_) { if (typeof toast === "function") toast("No se pudo guardar en este equipo. Revisa el espacio."); }
}
function deuTocar(id, suave) {
  const fullId = id.startsWith("deu:") ? id : "deu:" + id;
  const rawId = fullId.slice(4);
  const d = deudas[rawId]; if (!d) return;
  d.rev = (d.rev || 0) + 1;
  d.actualizado = Date.now();
  cola.push(fullId);
  if (typeof LS !== "undefined" && LS.set) LS.set("pa.cola", cola);
  deuGuardar();
  clearTimeout(deuTimer);
  if (suave) deuTimer = setTimeout(() => { if (typeof sincronizar === "function") sincronizar(); }, 600);
  else if (typeof sincronizar === "function") sincronizar();
}

(window.PA_EXTRA = window.PA_EXTRA || []).push({
  nombre: "deudas",
  es: id => id.startsWith("deu:"),
  fija: () => false,
  todos: "id.like.deu:*",
  dato: id => deudas[id.slice(4)],
  poner(id, d) {
    deudas[id.slice(4)] = Object.assign({ abonos: [] }, d);
    deuGuardar();
  },
  unir(id, u, l, r, o, ganaL) {
    u.abonos = unirLista(l.abonos, r.abonos, o.abonos, {}, ganaL).map(a => {
      const la = (l.abonos || []).find(y => y && y.id === a.id);
      const ra = (r.abonos || []).find(y => y && y.id === a.id);
      if (!la || !ra) return a;
      const bGan = (Number(la.revisadoT) || 0) >= (Number(ra.revisadoT) || 0) ? la : ra;
      const tieneMarca = (Number(la.revisadoT) || 0) > 0 || (Number(ra.revisadoT) || 0) > 0;
      return {
        ...a,
        anulado: !!(la.anulado || ra.anulado),
        revisado: tieneMarca ? !!bGan.revisado : !!(la.revisado || ra.revisado),
        estadoBanco: tieneMarca ? (bGan.estadoBanco || "") : (a.estadoBanco || ""),
        motivoBanco: tieneMarca ? (bGan.motivoBanco || "") : (a.motivoBanco || ""),
        revisadoPor: tieneMarca ? (bGan.revisadoPor || "") : (a.revisadoPor || ""),
        revisadoT: Math.max(Number(la.revisadoT) || 0, Number(ra.revisadoT) || 0),
      };
    });
    if (l.anulado || r.anulado) {
      const x = l.anulado ? l : r;
      Object.assign(u, { anulado: true, motivo: x.motivo || "", anuladoPor: x.anuladoPor || "", anuladoT: x.anuladoT || Date.now() });
    }
  },
  respaldo: () => ({ deudas }),
});

// ---------- integración con ventas y banco ----------
function deudaDesdeVenta(p) {
  if (!p || !p.id) return null;
  const fiados = (p.pagos || []).filter(x => x && !x.anulado && x.forma === "Fiado" && (num(x.usd) || 0) > 0.004);
  if (!fiados.length) return null;
  const did = "d_" + p.id;
  if (deudas[did] && !deudas[did].anulado) return deudas[did];
  const usd = deuRed(fiados.reduce((s, x) => s + (num(x.usd) || 0), 0));
  const deudor = String(fiados.find(x => (x.deudor || "").trim())?.deudor || p.cliente || "Cliente").trim();
  const telefono = String(fiados.find(x => (x.telefono || "").trim())?.telefono || "").trim();
  const nota = fiados.map(x => (x.nota || "").trim()).filter(Boolean).join(" · ");
  const t = tasaHoy();
  const bsOrig = deuRed(fiados.reduce((s, x) => s + (num(x.bs) || 0), 0)) || (t ? deuRed(usd * t) : 0);
  const concepto = (p.items || []).map(i => `${i.q}× ${i.n}${i.d ? ` (${i.d})` : ""}`).join(", ").slice(0, 260) || "Compra en mostrador";
  const ah = ahoraCaracas();
  deudas[did] = {
    id: did,
    tipo: "fiado",
    pedidoId: p.id,
    deudor,
    telefono,
    concepto,
    nota,
    usd,
    bsOrig,
    tasaOrig: t || 0,
    fecha: p.fecha || ah.fecha,
    hora: p.hora || ah.hora,
    turno: p.turno || turnoDe(ah.h),
    por: p.por || cfg.equipo || "",
    t: p.creado || Date.now(),
    abonos: [],
    anulado: false,
    motivo: "",
    anuladoPor: "",
    anuladoT: 0,
    rev: 0,
    actualizado: Date.now(),
  };
  deuTocar("deu:" + did);
  return deudas[did];
}

function deudaAnularPorPedido(pedidoId, motivo) {
  const did = "d_" + pedidoId;
  const d = deudas[did];
  if (!d || d.anulado) return false;
  Object.assign(d, {
    anulado: true,
    motivo: String(motivo || "Venta cancelada").trim(),
    anuladoPor: cfg.equipo || "",
    anuladoT: Date.now(),
  });
  deuTocar("deu:" + did);
  return true;
}

function deudaSetEstadoBancoAbono(did, aid, estado, motivo) {
  if (typeof esAdmin === "function" && !esAdmin()) {
    if (typeof toast === "function") toast("Solo Administración puede verificar pagos en Banco.");
    return;
  }
  const d = deudas[did];
  if (!d || !Array.isArray(d.abonos)) return;
  const a = d.abonos.find(x => x && x.id === aid);
  if (!a) return;
  if (estado === "verificado") {
    a.revisado = true;
    a.estadoBanco = "verificado";
    a.motivoBanco = "";
  } else if (estado === "rechazado") {
    a.revisado = false;
    a.estadoBanco = "rechazado";
    a.motivoBanco = String(motivo || "").trim();
  } else {
    a.revisado = false;
    a.estadoBanco = "";
    a.motivoBanco = "";
  }
  a.revisadoPor = typeof operadorActual === "function" ? operadorActual() : ((typeof cfg !== "undefined" && cfg && cfg.equipo) || "Admin");
  a.revisadoT = Date.now();
  deuTocar("deu:" + did);
  pintar();
}
function deudaToggleRevisadoAbono(did, aid) {
  const d = deudas[did];
  const a = d && Array.isArray(d.abonos) ? d.abonos.find(x => x && x.id === aid) : null;
  if (!a) return;
  const ver = a.estadoBanco === "verificado" || (!a.estadoBanco && a.revisado);
  deudaSetEstadoBancoAbono(did, aid, ver ? "" : "verificado", "");
}

// ---------- agrupación y vistas ----------
function deuAgruparPendientes() {
  const grupos = new Map();
  deudasPendientes().forEach(d => {
    const k = deuPersonaKey(d.deudor) || d.id;
    let g = grupos.get(k);
    if (!g) {
      g = { key: k, deudor: d.deudor || "Sin nombre", telefono: d.telefono || "", totalUsd: 0, items: [] };
      grupos.set(k, g);
    }
    if (!g.telefono && d.telefono) g.telefono = d.telefono;
    const saldo = deuSaldoUsd(d);
    g.totalUsd = deuRed(g.totalUsd + saldo);
    g.items.push(d);
  });
  const arr = [...grupos.values()];
  arr.forEach(g => g.items.sort((a, b) => (a.t || 0) - (b.t || 0)));
  arr.sort((a, b) => b.totalUsd - a.totalUsd || a.deudor.localeCompare(b.deudor, "es"));
  return arr;
}

function deuAbrirNueva() {
  deuCobrar = null;
  deuForm = { deudor: "", telefono: "", concepto: "", monto: "", mon: "$", nota: "" };
}

function deuAbrirCobro({ modo, deudaId, personaKey, deudor, saldoUsd }) {
  deuForm = null;
  const t = tasaHoy();
  const s = deuRed(saldoUsd);
  deuCobrar = {
    modo: modo || "deuda",
    deudaId: deudaId || "",
    personaKey: personaKey || deuPersonaKey(deudor),
    deudor: deudor || "Cliente",
    saldoUsd: s,
    forma: "Efectivo $",
    monto: s > 0 ? deuDec(s) : "",
    mon: "$",
    ref: "",
    banco: "",
    telefono: "",
    nota: "",
    foto: "",
    _tasaAutoFill: t,
  };
}

async function deuProcesarFotoCobro(file, dataUrlDirecto) {
  if (!deuCobrar || !file) return;
  const imgOk = typeof esArchivoImagen === "function"
    ? esArchivoImagen(file)
    : (!file.type || file.type.startsWith("image/") || /\.(jpe?g|png|webp|gif|heic|heif)$/i.test(file.name || ""));
  if (!imgOk) return;
  try {
    const dataUrl = dataUrlDirecto || (typeof achicarFoto === "function" ? await achicarFoto(file, 2200, 0.90) : "");
    if (!dataUrl || !deuCobrar) return;
    const ah = typeof ahoraCaracas === "function" ? ahoraCaracas() : { fecha: new Date().toISOString().slice(0, 10) };
    const ruta = `pagos/${ah.fecha}/${uid()}.jpg`;
    const ant = deuCobrar.foto;
    if (ant) {
      if (typeof pagoFotoPreview !== "undefined") pagoFotoPreview.delete(ant);
      if (typeof fotosDB !== "undefined") fotosDB.quitar(ant).catch(() => {});
    }
    if (typeof fotosDB !== "undefined") await fotosDB.poner(ruta, dataUrl);
    if (typeof pagoFotoPreview !== "undefined") pagoFotoPreview.set(ruta, dataUrl);
    deuCobrar.foto = ruta;
    if (typeof subirFotos === "function") subirFotos();
    if (typeof toast === "function") toast("Comprobante guardado.");
    if (typeof pintar === "function") pintar();
  } catch (_) {
    if (typeof toast === "function") toast("No se pudo guardar esa imagen.");
  }
}

function deuEquivCobroHTML(f) {
  const t = tasaHoy(), m = num(f.monto);
  if (!(m > 0)) return "";
  if (f.mon === "Bs") {
    if (!(t > 0)) return `<span class="bad">Falta la tasa del día arriba para pasar Bs a $.</span>`;
    return `${fbs(m)} = <b>${fmt(m / t)}</b> a ${deuDec(t)} Bs/$`;
  }
  return t > 0 ? `${fmt(m)} = ${fbs(m * t)} a ${deuDec(t)} Bs/$` : fmt(m);
}

function deuEquivNuevaHTML(f) {
  const t = tasaHoy(), m = num(f.monto);
  if (!(m > 0)) return "";
  if (f.mon === "Bs") {
    if (!(t > 0)) return `<span class="bad">Falta la tasa del día arriba para pasar Bs a $.</span>`;
    return `${fbs(m)} = <b>${fmt(m / t)}</b> a ${deuDec(t)} Bs/$`;
  }
  return t > 0 ? `${fmt(m)} = ${fbs(m * t)}` : fmt(m);
}

function deuFormNuevaHTML() {
  if (!deuForm) return "";
  const f = deuForm;
  return `<section class="card velegir" id="deuNuevaCard">
    <div class="oh"><h3>${deuIco("nota")} Anotar fiado de cliente</h3><span class="meta">Se suma a Clientes con fiados</span></div>
    <div class="fields">
      <label class="ancho">Cliente *<input data-df="deudor" list="deudoresConocidos" value="${esc(f.deudor)}" placeholder="Ej. Manuel o Juan Pérez"></label>
      <label>Teléfono (opcional)<input data-df="telefono" inputmode="tel" maxlength="15" value="${esc(f.telefono)}" placeholder="04141234567"></label>
      <label class="ancho">Concepto<input data-df="concepto" value="${esc(f.concepto)}" placeholder="Ej. Desayuno fiado, empanadas, jugo…"></label>
      <label>Monto *<input data-df="monto" inputmode="decimal" value="${esc(f.monto)}" placeholder="Ej. 10"></label>
      <label>Moneda<select data-df="mon">${["$", "Bs"].map(m => `<option${m === f.mon ? " selected" : ""}>${m}</option>`).join("")}</select></label>
      <label class="ancho">Nota (opcional)<input data-df="nota" value="${esc(f.nota)}" placeholder="Ej. Paga el viernes"></label>
    </div>
    <p class="meta" id="deuNuevaEquiv">${deuEquivNuevaHTML(f)}</p>
    <div class="acts">
      <button type="button" class="btn brand" data-da="guardarNueva">✓ Guardar fiado</button>
      <button type="button" class="btn ghost" data-da="cancelarNueva">Cancelar</button>
    </div>
  </section>`;
}

function deuFormCobrarHTML() {
  if (!deuCobrar) return "";
  const f = deuCobrar, t = tasaHoy();
  const esUsdt = f.forma === "USDT";
  const saldoTxt = fmt(f.saldoUsd) + (t ? ` · ${fbs(f.saldoUsd * t)}` : "");
  const mons = (f.forma === "Efectivo $" || esUsdt) ? ["$"] : ["Bs", "$"];
  let fotoHTML = "";
  if (f.forma === "Pago móvil" || esUsdt) {
    if (f.foto) {
      if (typeof hidratarFotoPago === "function") hidratarFotoPago(f.foto);
      const rawPrev = typeof pagoFotoPreview !== "undefined" ? (pagoFotoPreview.get(f.foto) || "") : "";
      const prev = typeof fotoSrcSegura === "function" ? fotoSrcSegura(rawPrev) : "";
      fotoHTML = `<div class="vpmFotoBox"><div class="vpmFotoPrev">
        <button type="button" class="vpmFotoThumbBtn" data-da="verFotoCobro" aria-label="Ver foto del comprobante">${prev ? `<img src="${esc(prev)}" data-pmfoto-img="${esc(f.foto)}" alt="Comprobante">` : `<img hidden data-pmfoto-img="${esc(f.foto)}" alt="Comprobante"><span>${deuIco("camara")}</span>`}</button>
        <div class="vpmFotoBody"><span class="meta icoTxt">${deuIco("camara")} Comprobante guardado.</span>
          <div class="vpmFotoActs">
            <button type="button" class="btn ghost" data-da="verFotoCobro">${deuIco("ojo")} Ver</button>
            <button type="button" class="btn ghost" data-da="camFotoCobro">${deuIco("camara")} Otra</button>
            <button type="button" class="btn link" data-da="quitarFotoCobro">× Quitar</button>
          </div>
          <input type="file" accept="image/*" capture="environment" data-dcfoto="cam" hidden>
          <input type="file" accept="image/*" data-dcfoto="gal" hidden>
        </div>
      </div></div>`;
    } else {
      fotoHTML = `<div class="vpmFotoBox">
        <div class="acts"><button type="button" class="btn ghost" data-da="camFotoCobro">${deuIco("camara")} Tomar foto del comprobante</button><label class="btn ghost subir">${deuIco("galeria")} Galería<input type="file" accept="image/*" data-dcfoto="gal"></label></div>
        <input type="file" accept="image/*" capture="environment" data-dcfoto="cam" hidden>
        <small class="hint">Opcional en abonos: guarda el capture en el servidor para verificarlo en Banco.</small>
      </div>`;
    }
  }
  return `<section class="card velegir" id="deuCobrarCard">
    <div class="oh">
      <h3>${deuIco("dinero")} Cobrar / Abonar a ${esc(f.deudor)}</h3>
      <span class="pill w">Debe ${saldoTxt}</span>
    </div>
    ${fotoHTML}
    <div class="fields">
      <label>Forma de pago<select data-dc="forma">${DEU_FORMAS.map(x => `<option${x === f.forma ? " selected" : ""}>${x}</option>`).join("")}</select></label>
      <label>Monto${esUsdt ? " (USDT · 1:1)" : ""}<input data-dc="monto" inputmode="decimal" value="${esc(f.monto)}" placeholder="Ej. 5"></label>
      <label>En<select data-dc="mon">${mons.map(m => `<option${m === f.mon ? " selected" : ""}>${m}</option>`).join("")}</select></label>
      ${f.forma === "Pago móvil" ? `
        <label>Últimos 6 dígitos de la ref. *<input data-dc="ref" inputmode="numeric" maxlength="6" value="${esc(f.ref)}" placeholder="123456"></label>
        <label>Banco<input data-dc="banco" list="bancos" value="${esc(f.banco)}" placeholder="Ej. Banesco"></label>
        <label>Teléfono (opcional)<input data-dc="telefono" inputmode="tel" maxlength="11" value="${esc(f.telefono)}" placeholder="04141234567"></label>
      ` : ""}
      ${esUsdt ? `
        <label>ID de orden / Referencia *<input data-dc="ref" maxlength="24" value="${esc(f.ref)}" placeholder="Últimos 6+ caracteres / ID orden"></label>
        <label>Exchange<input data-dc="banco" list="exchangesUsdt" value="${esc(f.banco || "Binance")}" placeholder="Ej. Binance"></label>
      ` : ""}
      <label class="ancho">Nota (opcional)<input data-dc="nota" value="${esc(f.nota)}" placeholder="Ej. Abono parcial"></label>
    </div>
    <datalist id="exchangesUsdt"><option value="Binance"><option value="Bybit"><option value="OKX"><option value="El Dorado"><option value="KuCoin"></datalist>
    <p class="meta" id="deuCobEquiv">${deuEquivCobroHTML(f)}</p>
    <div class="acts">
      <button type="button" class="btn brand" data-da="confirmarCobro">✓ Registrar cobro</button>
      <button type="button" class="btn ghost" data-da="todoSaldo">Monto total (${fmt(f.saldoUsd)})</button>
      <button type="button" class="btn ghost" data-da="cancelarCobro">Cancelar</button>
    </div>
  </section>`;
}

function pDeudas() {
  const t = tasaHoy(), hoy = ahoraCaracas().fecha;
  const grupos = deuAgruparPendientes();
  const totUsd = deuRed(grupos.reduce((s, g) => s + g.totalUsd, 0));
  const nDeudas = grupos.reduce((s, g) => s + g.items.length, 0);
  const cobradoHoy = deuRed(deudasAbonosDe(hoy).reduce((s, { a }) => s + (num(a.usd) || 0), 0));

  const cab = `<div class="oh">
    <div class="chips seg">
      <button type="button" data-da="vista" data-k="pendientes"${deuVista === "pendientes" ? ` aria-pressed="true"` : ""}>Por cobrar (${nDeudas})</button>
      <button type="button" data-da="vista" data-k="historial"${deuVista === "historial" ? ` aria-pressed="true"` : ""}>Historial</button>
    </div>
    <button type="button" class="btn brand" data-da="nueva">+ Anotar fiado</button>
  </div>`;

  const kpis = `<div class="kpis k3">
    <div class="kpi main"><small>Por cobrar total</small><b>${fmt(totUsd)}</b>${t ? `<span class="meta">${fbs(totUsd * t)}</span>` : ""}</div>
    <div class="kpi"><small>Clientes con fiados</small><b>${grupos.length}</b><span class="meta">${nDeudas} cuenta(s) pendiente(s)</span></div>
    <div class="kpi"><small>Cobrado hoy</small><b>${fmt(cobradoHoy)}</b>${t && cobradoHoy > 0 ? `<span class="meta">${fbs(cobradoHoy * t)}</span>` : `<span class="meta">Entra al cierre de hoy</span>`}</div>
  </div>`;

  const nombres = deudasDeudoresLista();
  const datalist = `<datalist id="deudoresConocidos">${nombres.map(n => `<option value="${esc(n)}">`).join("")}</datalist>`;

  let cuerpo = "";
  if (deuVista === "historial") {
    const hist = Object.values(deudas)
      .filter(d => d && (d.anulado || deuSaldoUsd(d) <= 0.009))
      .sort((a, b) => (b.t || 0) - (a.t || 0))
      .slice(0, 100);
    cuerpo = hist.length
      ? `<div class="pila">${hist.map(d => {
          const abs = deuAbonosVivos(d);
          const pill = d.anulado ? `<span class="pill r">Anulado</span>` : `<span class="pill g">Pagado ✓</span>`;
          return `<article class="card">
            <div class="oh"><b>${esc(d.deudor)}</b>${pill}</div>
            <div class="oh"><span class="meta">${esc(deuDiaCorto(d.fecha))}, ${esc(h12(d.hora))}${d.pedidoId ? ` · ${esc(d.pedidoId)}` : ""}</span><b>${fmt(d.usd)}</b></div>
            <p class="note">${esc(d.concepto)}${d.nota ? ` · ${esc(d.nota)}` : ""}</p>
            ${d.anulado && d.motivo ? `<p class="msg bad">Anulado: ${esc(d.motivo)}</p>` : ""}
            ${abs.length ? `<div class="lines">${abs.map(a => `<div class="ln"><span>✓</span><span class="nm">${esc(a.forma)}${a.ref ? ` · ref. ${esc(a.ref)}` : ""}${a.banco ? ` (${esc(a.banco)})` : ""}${a.foto ? ` <button type="button" class="btn ghost" style="padding:3px 8px;font-size:.76rem;margin-left:4px" data-da="verFoto" data-foto="${esc(a.foto)}">${deuIco("camara")} Foto</button>` : ""}<small>${esc(deuDiaCorto(a.fecha))}, ${esc(h12(a.hora))}${a.nota ? ` · ${esc(a.nota)}` : ""}</small></span><span>${fmt(a.usd)}${a.bs ? `<br><small class="meta">${fbs(a.bs)}</small>` : ""}</span><span></span></div>`).join("")}</div>` : ""}
          </article>`;
        }).join("")}</div>`
      : `<p class="empty">Todavía no hay fiados pagados ni anulados.</p>`;
  } else {
    const q = deuPersonaKey(deuQ);
    const filtrados = q
      ? grupos.filter(g => deuPersonaKey(`${g.deudor} ${g.telefono} ${g.items.map(i => `${i.concepto} ${i.nota} ${i.pedidoId}`).join(" ")}`).includes(q))
      : grupos;
    const buscador = grupos.length ? `<input type="search" id="deuBuscar" value="${esc(deuQ)}" placeholder="Buscar cliente o concepto…" aria-label="Buscar fiado">` : "";
    const listaHTML = filtrados.length
      ? `<div class="pila">${filtrados.map(g => {
          const totBs = t ? ` · ${fbs(g.totalUsd * t)}` : "";
          return `<section class="card">
            <div class="oh">
              <div><b style="font-size:1.08rem">${esc(g.deudor)}</b>${g.telefono ? ` · <a href="tel:${esc(g.telefono)}" class="meta">${esc(g.telefono)}</a>` : ""}<br><span class="meta">${g.items.length} ${g.items.length === 1 ? "fiado pendiente" : "fiados pendientes"}</span></div>
              <div style="text-align:right">
                <b style="font:700 1.35rem var(--display);color:var(--bad)">${fmt(g.totalUsd)}</b>
                ${totBs ? `<div class="meta">${esc(totBs.slice(3))}</div>` : ""}
              </div>
            </div>
            <div class="acts">
              <button type="button" class="btn brand" data-da="cobrarPersona" data-key="${esc(g.key)}">${deuIco("dinero")} ${g.items.length > 1 ? "Cobrar todo / Abonar" : "Cobrar / Abonar"}</button>
            </div>
            <div>${g.items.map(d => {
              const pagado = deuPagadoUsd(d), saldo = deuSaldoUsd(d), abs = deuAbonosVivos(d);
              const badge = d.tipo === "fiado" ? `<span class="pill w">Fiado</span>` : `<span class="pill">Manual</span>`;
              const puedeAnular = typeof esEncargadoOAdmin === "function" && esEncargadoOAdmin();
              return `<div class="mov">
                <div>
                  ${badge} <b>${esc(d.concepto)}</b>${d.pedidoId ? ` <span class="meta">(${esc(d.pedidoId)})</span>` : ""}
                  <br><span class="meta">${esc(deuDiaCorto(d.fecha))}, ${esc(h12(d.hora))}${d.por ? ` · anotó ${esc(d.por)}` : ""}${d.nota ? ` · ${esc(d.nota)}` : ""}</span>
                  ${pagado > 0.009 ? `<br><span class="meta" style="color:var(--ok)">Abonado ${fmt(pagado)} de ${fmt(d.usd)} (${abs.map(a => `${a.forma} ${fmt(a.usd)}`).join(", ")})</span>` : ""}
                </div>
                <div class="mq">
                  <span>${fmt(saldo)}</span>
                  ${t ? `<span class="meta">${fbs(saldo * t)}</span>` : ""}
                  <div class="acts" style="margin-top:4px;justify-content:flex-end">
                    ${g.items.length > 1 ? `<button type="button" class="btn ghost" style="padding:5px 9px;font-size:.82rem" data-da="cobrarDeuda" data-id="${esc(d.id)}">Abonar</button>` : ""}
                    ${puedeAnular ? `<button type="button" class="x" style="padding:4px 0;font-size:.86rem" data-da="anularDeuda" data-id="${esc(d.id)}">Anular</button>` : ""}
                  </div>
                </div>
              </div>`;
            }).join("")}</div>
          </section>`;
        }).join("")}</div>`
      : (grupos.length ? `<p class="note">No encontré "${esc(deuQ)}" en los clientes con fiados.</p>` : `<p class="empty">No hay clientes con fiados pendientes por cobrar. Cuando fíes en Vender o anotes un fiado aquí, aparecerá ordenado por cliente.</p>`);
    cuerpo = buscador + listaHTML;
  }

  return `${cab}${kpis}${deuFormNuevaHTML()}${deuFormCobrarHTML()}${cuerpo}${datalist}`;
}

// ---------- guardar nueva deuda y registrar cobros ----------
function deuGuardarNueva() {
  if (!deuForm) return;
  const deudor = String(deuForm.deudor || "").trim();
  const concepto = String(deuForm.concepto || "").trim() || "Fiado manual";
  const m = num(deuForm.monto), t = tasaHoy();
  if (deudor.length < 2) { toast("Escribe el nombre del cliente."); return; }
  if (!(m > 0)) { toast("Pon el monto del fiado."); return; }
  if (deuForm.mon === "Bs" && !(t > 0)) { toast("Pon la tasa del día arriba para convertir Bs."); return; }
  const usd = deuForm.mon === "Bs" ? deuRed(m / t) : deuRed(m);
  if (!(usd > 0)) { toast("El monto en dólares es muy pequeño."); return; }
  const bsOrig = deuForm.mon === "Bs" ? deuRed(m) : (t ? deuRed(usd * t) : 0);
  const ah = ahoraCaracas();
  const id = "m_" + uid() + uid();
  deudas[id] = {
    id,
    tipo: "manual",
    pedidoId: "",
    deudor,
    telefono: String(deuForm.telefono || "").trim(),
    concepto,
    nota: String(deuForm.nota || "").trim(),
    usd,
    bsOrig,
    tasaOrig: t || 0,
    fecha: ah.fecha,
    hora: ah.hora,
    turno: turnoDe(ah.h),
    por: cfg.equipo || "",
    t: Date.now(),
    abonos: [],
    anulado: false,
    motivo: "",
    anuladoPor: "",
    anuladoT: 0,
    rev: 0,
    actualizado: Date.now(),
  };
  deuForm = null;
  deuVista = "pendientes";
  try { localStorage.setItem("pa.deuVista", JSON.stringify(deuVista)); } catch (_) {}
  deuTocar("deu:" + id);
  toast(`Fiado de ${fmt(usd)} anotado para ${deudor}.`);
  pintar();
}

function deuRegistrarCobro() {
  const f = deuCobrar; if (!f) return;
  const m = num(f.monto), t = tasaHoy();
  const esUsdt = f.forma === "USDT";
  if (!(m > 0)) { toast("Escribe el monto que pagó."); return; }
  if ((f.mon === "Bs" || (f.forma !== "Efectivo $" && !esUsdt)) && !(t > 0)) { toast("Pon la tasa del día arriba."); return; }
  let ref = "";
  if (f.forma === "Pago móvil") {
    ref = String(f.ref || "").replace(/\D/g, "").slice(0, 6);
    if (!/^\d{6}$/.test(ref)) { toast("Escribe los últimos 6 dígitos de la referencia."); return; }
    if (typeof refsUsadas === "function") {
      const usadas = refsUsadas("");
      if (usadas.has(ref)) { toast(`La referencia ${ref} ya se usó en ${usadas.get(ref)}.`); return; }
    }
  } else if (esUsdt) {
    ref = String(f.ref || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 24);
    if (!/^[A-Za-z0-9]{6,24}$/.test(ref)) { toast("Escribe el ID de orden o referencia USDT (mínimo 6 caracteres)."); return; }
    if (typeof refsUsadas === "function") {
      const usadas = refsUsadas("");
      if (usadas.has(ref)) { toast(`La referencia ${ref} ya se usó en ${usadas.get(ref)}.`); return; }
    }
  }
  const objetivos = f.modo === "persona"
    ? deudasPendientes().filter(d => deuPersonaKey(d.deudor) === f.personaKey).sort((a, b) => (a.t || 0) - (b.t || 0))
    : [deudas[f.deudaId]].filter(d => d && !d.anulado && deuSaldoUsd(d) > 0.009);
  if (!objetivos.length) { deuCobrar = null; pintar(); return; }

  const totalPend = deuRed(objetivos.reduce((s, d) => s + deuSaldoUsd(d), 0));
  const pagadoUsd = f.mon === "Bs" ? deuRed(m / t) : deuRed(m);
  if (!(pagadoUsd > 0)) { toast("El monto debe ser mayor que cero."); return; }
  if (pagadoUsd > totalPend + 0.02) {
    toast(`El cobro (${fmt(pagadoUsd)}) supera lo que debe (${fmt(totalPend)}).`);
    return;
  }

  let restaUsd = Math.min(pagadoUsd, totalPend);
  const ah = ahoraCaracas(), quien = cfg.equipo || "Sin nombre", turno = turnoDe(ah.h);
  const tocadas = [];
  objetivos.forEach(d => {
    if (restaUsd <= 0.004) return;
    const saldo = deuSaldoUsd(d);
    const ap = Math.min(saldo, restaUsd);
    if (ap <= 0.004) return;
    const apUsd = deuRed(ap);
    const apBs = ((f.forma === "Efectivo $" || esUsdt) && f.mon === "$") ? 0
      : (f.mon === "Bs" && objetivos.length === 1 && Math.abs(pagadoUsd - apUsd) <= 0.02) ? deuRed(m)
      : (t ? deuRed(apUsd * t) : 0);
    d.abonos = Array.isArray(d.abonos) ? d.abonos : [];
    d.abonos.push({
      id: uid() + uid(),
      forma: f.forma,
      usd: apUsd,
      bs: apBs,
      tasa: t || 0,
      ref,
      banco: f.forma === "Pago móvil" ? String(f.banco || "").trim() : (esUsdt ? String(f.banco || "Binance").trim() : ""),
      telefono: f.forma === "Pago móvil" ? String(f.telefono || "").replace(/\D/g, "").slice(0, 11) : "",
      ...((f.forma === "Pago móvil" || esUsdt) && f.foto ? { foto: f.foto } : {}),
      nota: String(f.nota || "").trim(),
      fecha: ah.fecha,
      hora: ah.hora,
      turno,
      quien,
      t: Date.now(),
      revisado: false,
      anulado: false,
    });
    restaUsd = deuRed(restaUsd - apUsd);
    tocadas.push(d.id);
  });

  if (!tocadas.length) return;
  const totalAplicado = deuRed(Math.min(pagadoUsd, totalPend));
  deuCobrar = null;
  tocadas.forEach(id => deuTocar("deu:" + id, true));
  if (typeof subirFotos === "function") subirFotos();
  toast(`Cobro de ${fmt(totalAplicado)} anotado para ${f.deudor}.`);
  pintar();
}

function deuAnularDeuda(id) {
  if (typeof esEncargadoOAdmin === "function" && !esEncargadoOAdmin()) {
    toast("Solo Encargado o Administración puede anular fiados.");
    return;
  }
  const d = deudas[id];
  if (!d || d.anulado) return;
  const motivo = (prompt(`¿Por qué anulas el fiado de ${d.deudor}? Ej. se anotó por error`) || "").trim();
  if (!motivo) { toast("Para anular escribe el motivo."); return; }
  Object.assign(d, {
    anulado: true,
    motivo,
    anuladoPor: cfg.equipo || "",
    anuladoT: Date.now(),
  });
  deuTocar("deu:" + id);
  toast("Fiado anulado.");
  pintar();
}

// ---------- eventos del módulo Deudas ----------
document.addEventListener("click", e => {
  const b = e.target.closest("#main [data-da]");
  if (!b || typeof tab === "undefined" || tab !== "deudas") return;
  const a = b.dataset.da;
  if (a === "vista") {
    deuVista = b.dataset.k === "historial" ? "historial" : "pendientes";
    try { localStorage.setItem("pa.deuVista", JSON.stringify(deuVista)); } catch (_) {}
    pintar();
    return;
  }
  if (a === "nueva") {
    deuAbrirNueva();
    pintar();
    document.querySelector("#deuNuevaCard input[data-df='deudor']")?.focus();
    return;
  }
  if (a === "cancelarNueva") { deuForm = null; pintar(); return; }
  if (a === "guardarNueva") { deuGuardarNueva(); return; }
  if (a === "cobrarPersona") {
    const g = deuAgruparPendientes().find(x => x.key === b.dataset.key);
    if (!g) return;
    deuAbrirCobro({ modo: g.items.length === 1 ? "deuda" : "persona", deudaId: g.items[0].id, personaKey: g.key, deudor: g.deudor, saldoUsd: g.totalUsd });
    pintar();
    $("#deuCobrarCard")?.scrollIntoView({ block: "nearest" });
    return;
  }
  if (a === "cobrarDeuda") {
    const d = deudas[b.dataset.id];
    if (!d || d.anulado) return;
    deuAbrirCobro({ modo: "deuda", deudaId: d.id, personaKey: deuPersonaKey(d.deudor), deudor: d.deudor, saldoUsd: deuSaldoUsd(d) });
    pintar();
    $("#deuCobrarCard")?.scrollIntoView({ block: "nearest" });
    return;
  }
  if (a === "todoSaldo" && deuCobrar) {
    const t = tasaHoy();
    deuCobrar.monto = deuCobrar.mon === "Bs" && t > 0 ? deuDec(deuCobrar.saldoUsd * t) : deuDec(deuCobrar.saldoUsd);
    pintar();
    return;
  }
  if (a === "cancelarCobro") { deuCobrar = null; pintar(); return; }
  if (a === "confirmarCobro") { deuRegistrarCobro(); return; }
  if (a === "anularDeuda") { deuAnularDeuda(b.dataset.id); return; }
  if (a === "verFoto") { if (b.dataset.foto && typeof verFoto === "function") verFoto(b.dataset.foto); return; }
  if (a === "verFotoCobro") { if (deuCobrar && deuCobrar.foto && typeof verFoto === "function") verFoto(deuCobrar.foto); return; }
  if (a === "quitarFotoCobro" && deuCobrar && deuCobrar.foto) {
    if (typeof pagoFotoPreview !== "undefined") pagoFotoPreview.delete(deuCobrar.foto);
    if (typeof fotosDB !== "undefined") fotosDB.quitar(deuCobrar.foto).catch(() => {});
    deuCobrar.foto = "";
    pintar();
    return;
  }
  if (a === "camFotoCobro") {
    if (typeof abrirCamaraLive === "function") {
      abrirCamaraLive({
        titulo: "Foto del comprobante",
        guia: "Enfoca el comprobante · usa la lupa si está lejos",
        onFoto: (file, dataUrl) => deuProcesarFotoCobro(file, dataUrl),
        onGaleria: () => {
          const gal = document.querySelector('#deuCobrarCard input[data-dcfoto="gal"]');
          if (gal) gal.click();
        },
      });
    } else {
      const cam = document.querySelector('#deuCobrarCard input[data-dcfoto="cam"]');
      if (cam) cam.click();
    }
    return;
  }
});

document.addEventListener("input", e => {
  const el = e.target;
  if (!el.closest || !el.closest("#main") || typeof tab === "undefined" || tab !== "deudas") return;
  if (el.id === "deuBuscar") {
    deuQ = el.value;
    const pos = el.selectionStart;
    pintar();
    const nb = $("#deuBuscar");
    if (nb) { nb.focus(); if (pos != null) nb.setSelectionRange(pos, pos); }
    return;
  }
  if (el.dataset.df && deuForm) {
    const k = el.dataset.df;
    deuForm[k] = el.value;
    if (k === "monto" || k === "mon") {
      const eq = $("#deuNuevaEquiv");
      if (eq) eq.innerHTML = deuEquivNuevaHTML(deuForm);
    }
    return;
  }
  if (el.dataset.dc && deuCobrar) {
    const k = el.dataset.dc;
    if (k === "ref") {
      deuCobrar.ref = deuCobrar.forma === "USDT"
        ? el.value.replace(/[^A-Za-z0-9]/g, "").slice(0, 24)
        : el.value.replace(/\D/g, "").slice(0, 6);
      if (el.value !== deuCobrar.ref) el.value = deuCobrar.ref;
      return;
    }
    if (k === "telefono") {
      deuCobrar.telefono = el.value.replace(/\D/g, "").slice(0, 11);
      if (el.value !== deuCobrar.telefono) el.value = deuCobrar.telefono;
      return;
    }
    deuCobrar[k] = el.value;
    if (k === "monto") {
      const eq = $("#deuCobEquiv");
      if (eq) eq.innerHTML = deuEquivCobroHTML(deuCobrar);
      return;
    }
  }
});

document.addEventListener("change", e => {
  const el = e.target;
  if (!el.closest || !el.closest("#main") || typeof tab === "undefined" || tab !== "deudas") return;
  if (el.dataset.df === "mon" && deuForm) {
    deuForm.mon = el.value;
    const eq = $("#deuNuevaEquiv");
    if (eq) eq.innerHTML = deuEquivNuevaHTML(deuForm);
    return;
  }
  if (el.dataset.dc && deuCobrar) {
    const k = el.dataset.dc, t = tasaHoy();
    deuCobrar[k] = el.value;
    if (k === "forma") {
      if (el.value === "Efectivo $" || el.value === "USDT") {
        deuCobrar.mon = "$";
        if (el.value === "USDT" && !deuCobrar.banco) deuCobrar.banco = "Binance";
        if (deuCobrar.saldoUsd > 0) deuCobrar.monto = deuDec(deuCobrar.saldoUsd);
      } else {
        deuCobrar.mon = t > 0 ? "Bs" : "$";
        deuCobrar.monto = t > 0 ? deuDec(deuCobrar.saldoUsd * t) : deuDec(deuCobrar.saldoUsd);
      }
      pintar();
      return;
    }
    if (k === "mon") {
      deuCobrar.monto = el.value === "Bs" && t > 0 ? deuDec(deuCobrar.saldoUsd * t) : deuDec(deuCobrar.saldoUsd);
      pintar();
    }
  }
  if (el.dataset.dcfoto) {
    const f = el.files && el.files[0];
    el.value = "";
    if (f) deuProcesarFotoCobro(f);
  }
});
