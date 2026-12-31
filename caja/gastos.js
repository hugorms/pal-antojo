// Gastos fijos del local, nómina, recurrentes, imprevistos y cálculo de metas para Reportes y Cierre.
// Se carga después de personal.js y antes del script principal de caja/index.html.
//
// Registros en la nube (tabla public.registros):
//   "gf:cfg"        → { diasMes, gananciaMetaUsd, margenModo, margenManualPct, factorNominaSem, impuestoPctDefault, rev, actualizado }
//   "gf:rec:<id>"   → gasto recurrente { id, n, cat, freq, monto, mon, diaVenc, activo, nota, borrado, rev, actualizado }
//   "gf:pag:<id>"   → pago ejecutado (recurrente o imprevisto) { id, tipo, recId, n, cat, usd, bs, mon, tasa, forma, ref, banco, fecha, hora, mes, nota, gastoId, quien, t, anulado, motivo, anuladoPor, anuladoT, rev, actualizado }
"use strict";

const GF_CATS = ["Local y Servicios", "Impuestos y Permisos", "Cuotas y Fijos", "Otros"];
const GF_FREQS = [
  ["mensual", "Mensual"],
  ["semanal", "Semanal"],
  ["quincenal", "Quincenal"],
  ["diario", "Diario"],
  ["anual", "Anual (÷12)"],
  ["pct_venta", "% sobre ventas"],
];
const GF_FORMAS = ["Pago móvil", "Efectivo Bs", "Punto", "Efectivo $"];
const gfFormaLabel = x => x === "Efectivo $" ? "Efectivo $ (divisas físicas)"
  : x === "Pago móvil" ? "Pago móvil (Bs · ref. BCV)"
  : x === "Efectivo Bs" ? "Efectivo Bs (bolívares)"
  : x === "Punto" ? "Punto (Bs · ref. BCV)"
  : x;
const gfMonOptsHTML = (mon, forma) => forma === "Efectivo $"
  ? `<option value="$" selected>$ (divisas físicas)</option>`
  : `<option value="$"${mon === "$" ? " selected" : ""}>$ ref. BCV (a Bs)</option><option value="Bs"${mon === "Bs" ? " selected" : ""}>Bs (bolívares)</option>`;
const gfEquivHTML = (m, mon, forma, t) => {
  if (!m) return "";
  const usd = gfUsdDe(m, mon, t), bs = mon === "Bs" ? m : m * t;
  if (forma === "Efectivo $") return `${fmt(usd)} en divisas físicas ($)`;
  if (!t) return `<span class="bad">Falta la tasa del día arriba para pasar a Bs.</span>`;
  return `${fmt(usd)} ref. BCV = ${fbs(bs)} (a ${gfDec(t)} Bs/$ BCV)`;
};

const GF_PALABRAS_MERCANCIA = [
  "hielo", "etiqueta", "sticker", "carne", "pollo", "queso", "jamon", "tocineta",
  "chorizo", "salchicha", "pernil", "mechada", "molida", "pabellon", "cazon", "camaron",
  "calamar", "marisco", "atun", "caraota", "platano", "tajada", "huevo", "harina",
  "aceite", "azucar", "sal", "mantequilla", "margarina", "leche", "condensada", "nescafe",
  "cafe", "chocolate", "toddy", "sirop", "salsa", "mayonesa", "ketchup", "mostaza",
  "ajo", "cebolla", "tomate", "pimenton", "cilantro", "alino", "pan", "fruta",
  "patilla", "melon", "guayaba", "parchita", "mora", "fresa", "pina", "durazno",
  "guanabana", "lechosa", "limon", "papelon", "tamarindo", "mango", "refresco", "malta",
  "pepsi", "coca", "bebida", "vaso", "tapa", "domo", "pitillo", "bolsa",
  "servilleta", "envase", "empaque", "aluminio", "envoplast", "mercancia", "insumo", "ingrediente",
  "carniceria", "charcuteria", "verdura", "papa",
];
const GF_PALABRAS_OPERATIVO = [
  "reparacion", "arreglo", "mantenimiento", "tecnico", "plomero", "electricista", "alquiler",
  "impuesto", "permiso", "flete", "pasaje", "taxi", "delivery", "internet", "luz",
  "cerradura", "llave", "bombillo", "limpieza", "cloro", "detergente", "escoba", "multa",
  "nomina", "sueldo",
];
function gfNormTxt(s) {
  return String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}
function gfTokenCoincide(tok, kw) {
  if (tok === kw || tok === kw + "s" || tok === kw + "es") return true;
  if (kw.length >= 4 && tok.length >= 4 && (tok.startsWith(kw) || tok.includes(kw))) return true;
  return false;
}
function gfClasificarConcepto(txt) {
  const s = gfNormTxt(txt);
  if (!s) return "";
  const tokens = s.replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
  if (!tokens.length) return "";
  if (GF_PALABRAS_OPERATIVO.some(kw => tokens.some(tok => gfTokenCoincide(tok, kw)))) return "operativo";
  if (GF_PALABRAS_MERCANCIA.some(kw => tokens.some(tok => gfTokenCoincide(tok, kw)))) return "mercancia";
  if (typeof inv !== "undefined" && inv && Array.isArray(inv.insumos)) {
    const limpio = " " + tokens.join(" ") + " ";
    const hayIns = inv.insumos.some(x => {
      const n = x && gfNormTxt(x.n).replace(/[^a-z0-9\s]/g, " ").trim();
      return n && n.length >= 3 && limpio.includes(" " + n + " ");
    });
    if (hayIns) return "mercancia";
  }
  return "";
}
window.gfClasificarConcepto = gfClasificarConcepto;

const gfLeer = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (_) { return d; } };
const gfDefCfg = () => ({
  diasMes: 30,
  gananciaMetaUsd: 500,
  margenModo: "auto",
  margenManualPct: 51,
  factorNominaSem: 4.33,
  impuestoPctDefault: 1,
  rev: 0,
});

let gfCfg = Object.assign(gfDefCfg(), gfLeer("pa.gfCfg", {}));
let gfRec = gfLeer("pa.gfRec", {}); // id → recurrente
let gfPag = gfLeer("pa.gfPag", {}); // id → pago
let gfVista = gfLeer("pa.gfVista", "resumen");
let gfMes = gfLeer("pa.gfMes", "");
let gfHistFiltro = gfLeer("pa.gfHistFiltro", "todos");
let gfPagar = null;   // formulario pagar recurrente
let gfRecForm = null; // formulario crear/editar recurrente
let gfImpForm = null; // formulario nuevo imprevisto
let gfShowCfg = false;
let gfTimer = 0;
let gfGuardando = false;

const gfRed = n => Math.round((Number(n) || 0) * 100) / 100;
const gfDec = n => String(gfRed(n)).replace(".", ",");
const gfMesActual = () => gfMes || (typeof ahoraCaracas === "function" ? ahoraCaracas().fecha.slice(0, 7) : "2026-12");
const gfTasa = () => (typeof tasaHoy === "function" ? tasaHoy() : 0);
const gfUsdDe = (monto, mon, tasa) => {
  const m = num(monto);
  if (mon === "Bs") return tasa > 0 ? m / tasa : 0;
  return m;
};
const gfMesNombre = m => {
  const [y, mm] = String(m || "").split("-").map(Number);
  if (!y || !mm) return m || "";
  return new Date(Date.UTC(y, mm - 1, 15, 12)).toLocaleDateString("es-VE", { timeZone: "UTC", month: "long", year: "numeric" });
};
const gfMesMas = (m, delta) => {
  const [y, mm] = String(m || "").split("-").map(Number);
  const d = new Date(Date.UTC(y || 2026, (mm || 1) - 1 + delta, 15, 12));
  return d.toISOString().slice(0, 7);
};

// ---------- persistencia y sincronización (window.PA_EXTRA) ----------
function gfGuardar() {
  try {
    localStorage.setItem("pa.gfCfg", JSON.stringify(gfCfg));
    localStorage.setItem("pa.gfRec", JSON.stringify(gfRec));
    localStorage.setItem("pa.gfPag", JSON.stringify(gfPag));
  } catch (_) {
    if (typeof toast === "function") toast("No se pudo guardar Gastos en este equipo.");
  }
}
function gfDato(id) {
  if (id === "gf:cfg") return gfCfg;
  if (id.startsWith("gf:rec:")) return gfRec[id.slice(7)];
  if (id.startsWith("gf:pag:")) return gfPag[id.slice(7)];
}
function gfTocar(id, suave) {
  const d = gfDato(id); if (!d) return;
  d.rev = (d.rev || 0) + 1;
  d.actualizado = Date.now();
  cola.push(id);
  if (typeof LS !== "undefined" && LS.set) LS.set("pa.cola", cola);
  gfGuardar();
  clearTimeout(gfTimer);
  if (suave) gfTimer = setTimeout(() => { if (typeof sincronizar === "function") sincronizar(); }, 700);
  else if (typeof sincronizar === "function") sincronizar();
}
function gfLimpiarPrivado() {
  gfCfg = gfDefCfg();
  gfRec = {};
  gfPag = {};
  gfPagar = null;
  gfRecForm = null;
  gfImpForm = null;
  gfShowCfg = false;
  gfGuardar();
}
(window.PA_EXTRA = window.PA_EXTRA || []).push({
  nombre: "gastos",
  es: id => id.startsWith("gf:"),
  fija: id => id === "gf:cfg",
  todos: "id.like.gf:*",
  dato: gfDato,
  poner(id, d) {
    if (id === "gf:cfg") gfCfg = Object.assign(gfDefCfg(), d);
    else if (id.startsWith("gf:rec:")) gfRec[id.slice(7)] = d;
    else if (id.startsWith("gf:pag:")) gfPag[id.slice(7)] = d;
    gfGuardar();
  },
  unir(id, u, l, r) {
    if (id.startsWith("gf:rec:") && (l.borrado || r.borrado)) {
      const x = l.borrado ? l : r;
      u.borrado = true;
      u.actualizado = Math.max(l.actualizado || 0, r.actualizado || 0, x.actualizado || 0);
    } else if (id.startsWith("gf:pag:") && (l.anulado || r.anulado)) {
      const x = l.anulado ? l : r;
      Object.assign(u, { anulado: true, motivo: x.motivo || "", anuladoPor: x.anuladoPor || "", anuladoT: x.anuladoT || Date.now() });
    }
  },
  respaldo: () => ({ gfCfg, gfRec, gfPag }),
});

// ---------- listas vivas ----------
const gfRecVivos = () => Object.values(gfRec).filter(r => r && !r.borrado);
const gfRecActivos = () => gfRecVivos().filter(r => r.activo !== false);
const gfPagVivos = () => Object.values(gfPag).filter(p => p && !p.anulado);

// ---------- motor financiero ----------
function gfNominaMensual() {
  if (typeof per === "undefined" || !Array.isArray(per.empleados)) return 0;
  const factor = num(gfCfg.factorNominaSem) || 4.33;
  return gfRed(per.empleados.filter(e => e && e.activo !== false).reduce((s, e) => s + num(e.sueldo) * factor, 0));
}
function gfRecMensualUsd(r, tasa) {
  if (!r || r.borrado || r.activo === false) return 0;
  const f = r.freq || "mensual";
  if (f === "pct_venta") return 0;
  const u = gfUsdDe(r.monto, r.mon || "$", tasa || gfTasa());
  if (f === "semanal") return gfRed(u * (num(gfCfg.factorNominaSem) || 4.33));
  if (f === "quincenal") return gfRed(u * 2);
  if (f === "diario") return gfRed(u * (num(gfCfg.diasMes) || 30));
  if (f === "anual") return gfRed(u / 12);
  return gfRed(u);
}
function gfImpuestoVentaPct() {
  const todos = gfRecVivos();
  const pctItems = todos.filter(r => r.freq === "pct_venta");
  if (pctItems.length) return gfRed(pctItems.filter(r => r.activo !== false).reduce((s, r) => s + num(r.monto), 0));
  return todos.length ? 0 : (num(gfCfg.impuestoPctDefault) || 0);
}
function gfPagosRecMes(recId, mes) {
  return gfPagVivos().filter(p => p.tipo === "recurrente" && p.recId === recId && p.mes === mes);
}
function gfEstadoRecMes(r, mes) {
  if (!r || r.activo === false) return { cls: "off", txt: "Pausado", alerta: false };
  if (r.freq === "pct_venta") return { cls: "", txt: "Auto (% ventas)", alerta: false };
  if (r.freq === "anual") {
    const anio = mes.slice(0, 4);
    const pagAnio = gfPagVivos().filter(p => p.tipo === "recurrente" && p.recId === r.id && String(p.fecha || "").startsWith(anio));
    if (pagAnio.length) return { cls: "g", txt: "Pagado año ✓", alerta: false };
    return { cls: "b", txt: "Reserva ÷12", alerta: false };
  }
  const pags = gfPagosRecMes(r.id, mes);
  const esperado = r.freq === "quincenal" ? 2 : r.freq === "semanal" ? 4 : 1;
  if (pags.length >= esperado) return { cls: "g", txt: "Pagado ✓", alerta: false };
  const hoy = typeof ahoraCaracas === "function" ? ahoraCaracas().fecha : (mes + "-15");
  const mesHoy = hoy.slice(0, 7);
  if (mes < mesHoy) return { cls: "r", txt: "Atrasado", alerta: true };
  if (mes > mesHoy) return { cls: "", txt: "Programado", alerta: false };
  if (r.freq === "diario") return { cls: "", txt: `${pags.length} pago(s)`, alerta: false };
  const diaHoy = Number(hoy.slice(8, 10)) || 1;
  const diaVenc = Math.min(31, Math.max(1, Number(r.diaVenc) || 1));
  const dif = diaVenc - diaHoy;
  if (dif < 0) return { cls: "r", txt: `Vencido (día ${diaVenc})`, alerta: true };
  if (dif <= 3) return { cls: "w", txt: dif === 0 ? "Vence hoy" : `Vence en ${dif} d`, alerta: true };
  return { cls: "", txt: `Día ${diaVenc}`, alerta: false };
}
function gfAlertasCount() {
  if (typeof esEncargadoOAdmin === "function" && !esEncargadoOAdmin()) return 0;
  const mes = typeof ahoraCaracas === "function" ? ahoraCaracas().fecha.slice(0, 7) : "";
  if (!mes) return 0;
  return gfRecActivos().filter(r => gfEstadoRecMes(r, mes).alerta).length;
}
function gfCostoInsumoMapa() {
  const m = {};
  if (typeof inv !== "undefined" && inv && Array.isArray(inv.insumos)) {
    inv.insumos.forEach(x => {
      if (!x || !x.id) return;
      const cu = num(x.costo) || num(x.cu) || num(x.precio);
      if (cu > 0) m[x.id] = { u: cu, t: 0 };
    });
  }
  if (typeof movs === "undefined" || !movs) return m;
  const tFallback = gfTasa();
  Object.values(movs).forEach(x => {
    if (!x || x.anulado || x.porConfirmar || x.tipo !== "entrada") return;
    const c = num(x.c);
    const tMov = num(x.tasa) || tFallback;
    const usd = num(x.usd) > 0 ? num(x.usd) : (num(x.bs) > 0 && tMov > 0 ? num(x.bs) / tMov : 0);
    if (!(c > 0 && usd > 0)) return;
    const prev = m[x.ins];
    if (!prev || (x.t || 0) >= prev.t) m[x.ins] = { u: usd / c, t: x.t || 0 };
  });
  return m;
}
function gfNormKey(s) {
  return typeof norm === "function" ? norm(s) : gfNormTxt(s);
}
function gfMapaPreciosActuales() {
  const mapa = new Map();
  if (typeof menuVenta === "undefined" || !Array.isArray(menuVenta)) return mapa;
  const tasa = gfTasa();
  menuVenta.forEach(c => {
    if (!c || !Array.isArray(c.items)) return;
    c.items.forEach(it => {
      if (!it || typeof it !== "object") return;
      const n = typeof nombreVenta === "function" ? nombreVenta(c, it) : String(it.name || "");
      const nk = gfNormKey(n);
      if (!nk) return;
      const flvs = Array.isArray(it.flavors) && it.flavors.length ? it.flavors : [null];
      flvs.forEach(f => {
        if (typeof opcionesVenta === "function") {
          opcionesVenta(it, f).forEach(op => {
            const pUsd = op.bsFijo > 0 && tasa > 0 ? (op.bsFijo / tasa) : num(op.p);
            if (pUsd > 0) {
              mapa.set(`${nk}|${gfNormKey(op.d || "")}`, pUsd);
              if (!mapa.has(nk)) mapa.set(nk, pUsd);
            }
          });
        } else {
          const pUsd = num(it.price) > 0 ? num(it.price) : (num(it.priceBs) > 0 && tasa > 0 ? num(it.priceBs) / tasa : 0);
          if (pUsd > 0) {
            mapa.set(`${nk}|${gfNormKey(f || "")}`, pUsd);
            if (!mapa.has(nk)) mapa.set(nk, pUsd);
          }
        }
      });
    });
  });
  return mapa;
}
function gfPrecioActualDeItem(nombre, detalle, mapa) {
  if (!mapa || !mapa.size) return 0;
  const nk = gfNormKey(nombre);
  const dk = gfNormKey(detalle || "");
  if (mapa.has(`${nk}|${dk}`)) return mapa.get(`${nk}|${dk}`);
  if (mapa.has(`${nk}|`)) return mapa.get(`${nk}|`);
  const dLimpio = dk.replace(/^sabor\s+/, "").trim();
  if (nk === "yukery 250 ml") {
    const p = (dLimpio && mapa.get(`yukery ${dLimpio} 250 ml`)) || mapa.get("yukery durazno 250 ml");
    if (p) return p;
  } else if (nk === "refresco botella 350 ml") {
    const p = (dLimpio && mapa.get(`${dLimpio} botella 350 ml`)) || mapa.get("pepsi botella 350 ml");
    if (p) return p;
  } else if (nk === "glup pequeno 400 ml") {
    const p = (dLimpio && mapa.get(`glup ${dLimpio} 400 ml`)) || mapa.get("glup limon fresh 400 ml");
    if (p) return p;
  } else if (nk === "justy 400 ml") {
    const p = (dLimpio && mapa.get(`justy ${dLimpio} 400 ml`)) || mapa.get("justy manzana 400 ml");
    if (p) return p;
  }
  if (dLimpio) {
    const marca = nk.split(" ")[0];
    if (marca) {
      for (const [k, v] of mapa.entries()) {
        if (!k.includes("|") && k.includes(marca) && k.includes(dLimpio)) return v;
      }
    }
  }
  return mapa.get(nk) || 0;
}
function gfMargenCatalogoActual(costos) {
  if (typeof menuVenta === "undefined" || !Array.isArray(menuVenta) || typeof consumoDe !== "function") return null;
  const tasa = gfTasa();
  let rev = 0, costo = 0, cont = 0;
  menuVenta.forEach(c => {
    if (!c || c.oculta || !Array.isArray(c.items)) return;
    c.items.forEach(it => {
      if (!it || it.agotado) return;
      const n = typeof nombreVenta === "function" ? nombreVenta(c, it) : String(it.name || "");
      const tams = Array.isArray(it.sizes) && it.sizes.length ? it.sizes : [[null, it.price, it.priceBs]];
      const [tam, p, pBs] = tams[0] || [];
      const pUsd = num(pBs) > 0 && tasa > 0 ? (num(pBs) / tasa) : num(p);
      if (!(pUsd > 0)) return;
      const d = tam ? String(tam) : "";
      const cons = consumoDe(n, d);
      const entries = Object.entries(cons);
      if (!entries.length) return;
      let cUnit = 0, conPrecio = 0;
      entries.forEach(([iid, cant]) => {
        if (costos[iid] && cant > 0) { cUnit += cant * costos[iid].u; conPrecio++; }
      });
      if (conPrecio > 0 && cUnit > 0) {
        rev += pUsd;
        costo += cUnit;
        cont++;
      }
    });
  });
  if (cont >= 3 && rev > 0) {
    const pctRaw = ((rev - costo) / rev) * 100;
    return {
      pct: Math.min(88, Math.max(15, gfRed(pctRaw))),
      fuente: "Automático (catálogo vigente)",
      coberturaPct: 100,
    };
  }
  return null;
}
function gfCalcularMargen(fechas, opts = {}) {
  const manual = Math.min(92, Math.max(5, num(gfCfg.margenManualPct) || 51));
  if (gfCfg.margenModo === "manual") return { pct: gfRed(manual), fuente: "Manual fijo (cámbialo en Metas)", coberturaPct: 0 };
  if (typeof consumoDe !== "function" || typeof pedidos === "undefined") return { pct: gfRed(manual), fuente: "Respaldo editable", coberturaPct: 0 };

  const costos = gfCostoInsumoMapa();
  if (!Object.keys(costos).length) return { pct: gfRed(manual), fuente: "Respaldo editable (sin costos en Inventario)", coberturaPct: 0 };

  const usarActuales = opts.usarPreciosActuales != null ? Boolean(opts.usarPreciosActuales) : !Array.isArray(fechas);
  const mapaPrecios = usarActuales ? gfMapaPreciosActuales() : null;

  const setF = Array.isArray(fechas) && fechas.length ? new Set(fechas) : null;
  let lista = Object.values(pedidos).filter(p => p && !p.devuelto && p.estado !== "por_cobrar" && (!setF || setF.has(p.fecha)));
  let cayoAHistorial = false;
  if (!lista.length) {
    lista = Object.values(pedidos).filter(p => p && !p.devuelto && p.estado !== "por_cobrar");
    cayoAHistorial = true;
  }
  const mapaFallback = cayoAHistorial && !mapaPrecios ? gfMapaPreciosActuales() : mapaPrecios;

  let revTotal = 0, revConCosto = 0, costoTotal = 0;
  lista.forEach(p => {
    const desc = (!usarActuales && !cayoAHistorial) ? Math.max(0, num(p.descuento)) : 0;
    const subBruto = desc > 0
      ? (p.items || []).reduce((s, x) => s + Math.max(0, num(x.q)) * Math.max(0, num(x.p)), 0)
      : 0;
    const facDesc = (desc > 0 && subBruto > 0) ? Math.max(0, (subBruto - desc) / subBruto) : 1;
    (p.items || []).forEach(it => {
      const q = num(it.q);
      const pr = (usarActuales || cayoAHistorial)
        ? (gfPrecioActualDeItem(it.n, it.d, mapaFallback) || num(it.p))
        : num(it.p);
      if (!(q > 0 && pr > 0)) return;
      const rev = q * pr * facDesc;
      revTotal += rev;
      const cons = consumoDe(it.n, it.d);
      const entries = Object.entries(cons);
      if (!entries.length) return;
      let cUnit = 0, conPrecio = 0;
      entries.forEach(([iid, cant]) => {
        if (costos[iid] && cant > 0) { cUnit += cant * costos[iid].u; conPrecio++; }
      });
      if (conPrecio > 0 && cUnit > 0) {
        revConCosto += rev;
        costoTotal += cUnit * q;
      }
    });
  });

  const cobertura = revTotal > 0 ? (revConCosto / revTotal) : 0;
  if (revConCosto > 0 && cobertura >= 0.25) {
    const pctRaw = ((revConCosto - costoTotal) / revConCosto) * 100;
    const pct = Math.min(88, Math.max(15, gfRed(pctRaw)));
    const fuente = (usarActuales || cayoAHistorial)
      ? "Automático (precios actuales + recetas)"
      : "Automático (recetas e inventario)";
    return { pct, fuente, coberturaPct: Math.round(cobertura * 100) };
  }

  const catM = gfMargenCatalogoActual(costos);
  if (catM) return catM;
  return { pct: gfRed(manual), fuente: `Respaldo editable (cobertura ${Math.round(cobertura * 100)}%)`, coberturaPct: Math.round(cobertura * 100) };
}
function gfDesgloseMargen(fechas) {
  const costos = gfCostoInsumoMapa();
  const mapaPrecios = gfMapaPreciosActuales();
  const setF = Array.isArray(fechas) && fechas.length ? new Set(fechas) : null;
  let lista = typeof pedidos !== "undefined" ? Object.values(pedidos).filter(p => p && !p.devuelto && p.estado !== "por_cobrar" && (!setF || setF.has(p.fecha))) : [];
  if (!lista.length && typeof pedidos !== "undefined") lista = Object.values(pedidos).filter(p => p && !p.devuelto && p.estado !== "por_cobrar");

  const porProd = new Map();
  const sinReceta = new Set();
  const sinCosto = new Set();

  lista.forEach(p => {
    const desc = Math.max(0, num(p.descuento));
    const subBruto = desc > 0
      ? (p.items || []).reduce((s, x) => s + Math.max(0, num(x.q)) * Math.max(0, num(x.p)), 0)
      : 0;
    const facDesc = (desc > 0 && subBruto > 0) ? Math.max(0, (subBruto - desc) / subBruto) : 1;
    (p.items || []).forEach(it => {
      const q = num(it.q), pHist = num(it.p);
      if (!(q > 0 && pHist > 0)) return;
      const pAct = gfPrecioActualDeItem(it.n, it.d, mapaPrecios) || pHist;
      const cons = typeof consumoDe === "function" ? consumoDe(it.n, it.d) : {};
      const entries = Object.entries(cons);
      if (!entries.length) { sinReceta.add(it.n); return; }
      let cUnit = 0, conPrecio = 0;
      entries.forEach(([iid, cant]) => {
        if (costos[iid] && cant > 0) { cUnit += cant * costos[iid].u; conPrecio++; }
      });
      if (!(conPrecio > 0 && cUnit > 0)) { sinCosto.add(it.n); return; }
      const k = `${gfNormKey(it.n)}|${gfNormKey(it.d || "")}`;
      const cur = porProd.get(k) || { n: it.n, d: it.d || "", q: 0, revHist: 0, revAct: 0, costoTotal: 0 };
      cur.q += q;
      cur.revHist += q * pHist * facDesc;
      cur.revAct += q * pAct;
      cur.costoTotal += q * cUnit;
      porProd.set(k, cur);
    });
  });

  const items = [...porProd.values()].map(x => {
    const precioHist = x.revHist / x.q;
    const precioActual = x.revAct / x.q;
    const costoUnit = x.costoTotal / x.q;
    const margenHistPct = precioHist > 0 ? gfRed(((precioHist - costoUnit) / precioHist) * 100) : 0;
    const margenActualPct = precioActual > 0 ? gfRed(((precioActual - costoUnit) / precioActual) * 100) : 0;
    return {
      n: x.n,
      d: x.d,
      q: x.q,
      precioHist: gfRed(precioHist),
      precioActual: gfRed(precioActual),
      costoUnit: gfRed(costoUnit),
      margenHistPct,
      margenActualPct,
      cambioPrecio: Math.abs(precioActual - precioHist) >= 0.01,
    };
  }).sort((a, b) => a.margenActualPct - b.margenActualPct);

  return { items, sinReceta: [...sinReceta], sinCosto: [...sinCosto] };
}
window.gfDesgloseMargen = gfDesgloseMargen;
function gfGastosCierreOperativosEn(fechas) {
  if (typeof dias === "undefined" || !Array.isArray(fechas)) return 0;
  const t = gfTasa();
  let sum = 0;
  fechas.forEach(f => {
    const gList = (dias[f] && Array.isArray(dias[f].gastos)) ? dias[f].gastos : [];
    gList.forEach(g => {
      const gid = String(g.id || "");
      if (gid.startsWith("gf_") || gid.startsWith("s") || gid.startsWith("inv_") || g.cat === "mercancia") return;
      sum += g.mon === "$" ? num(g.m) : ((g.tasa || t) ? num(g.m) / (g.tasa || t) : 0);
    });
  });
  return gfRed(sum);
}
function gfCalcularMetas(fechas, mesRef) {
  const tasa = gfTasa();
  const mes = mesRef || gfMesActual();
  const diasMes = Math.max(1, num(gfCfg.diasMes) || 30);
  const nominaMes = gfNominaMensual();
  const recFijosMes = gfRed(gfRecActivos().reduce((s, r) => s + gfRecMensualUsd(r, tasa), 0));
  const gastoFijoMes = gfRed(nominaMes + recFijosMes);
  const baseFijaDia = gfRed(gastoFijoMes / diasMes);

  const imprevistosGfMes = gfPagVivos()
    .filter(p => p.tipo === "imprevisto" && p.mes === mes)
    .reduce((s, p) => s + (num(p.usd) || 0), 0);
  const fechasDelMes = typeof dias !== "undefined" ? Object.keys(dias).filter(f => f.startsWith(mes)) : [];
  const cierreOpMes = gfGastosCierreOperativosEn(fechasDelMes);
  const imprevistosMes = gfRed(imprevistosGfMes + cierreOpMes);

  const impPct = gfImpuestoVentaPct();
  const margenInfo = gfCalcularMargen(fechas);
  const margenActual = Array.isArray(fechas) ? gfCalcularMargen(null, { usarPreciosActuales: true }) : margenInfo;
  const margenMetaPct = margenActual.pct;
  const margenNetoFrac = Math.max(0.05, (margenMetaPct - impPct) / 100);
  const aCubrir = gastoFijoMes + imprevistosMes;
  const ventaMinMes = gfRed(aCubrir / margenNetoFrac);
  const metaMinDia = gfRed(ventaMinMes / diasMes);
  const gananciaMetaUsd = Math.max(0, num(gfCfg.gananciaMetaUsd));
  const ventaGanMes = gfRed((aCubrir + gananciaMetaUsd) / margenNetoFrac);
  const metaGanDia = gfRed(ventaGanMes / diasMes);

  return {
    mes, diasMes, nominaMes, recFijosMes, gastoFijoMes, baseFijaDia,
    imprevistosMes, impPct, margenPct: margenInfo.pct, margenFuente: margenInfo.fuente,
    margenActualPct: margenActual.pct, margenActualFuente: margenActual.fuente,
    margenMetaPct, margenMetaFuente: margenActual.fuente,
    coberturaPct: margenInfo.coberturaPct, gananciaMetaUsd,
    ventaMinMes, metaMinDia, ventaGanMes, metaGanDia,
  };
}
function gfPrimeraFechaOperacion() {
  if (typeof pedidos === "undefined" || !pedidos) return "";
  let minF = "";
  Object.values(pedidos).forEach(p => {
    if (!p || p.devuelto || p.estado === "devuelto") return;
    const f = String(p.fecha || "").trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(f) && (!minF || f < minF)) minF = f;
  });
  return minF;
}
function gfEstadoResultados(fechas, ventaCobrada) {
  const fList = Array.isArray(fechas) ? fechas : [];
  const mesRef = fList.length ? fList[fList.length - 1].slice(0, 7) : gfMesActual();
  const metas = gfCalcularMetas(fList, mesRef);
  const setF = new Set(fList);
  const diasCalendario = Math.max(1, fList.length);
  const primeraOp = gfPrimeraFechaOperacion();
  const diasActivos = primeraOp ? fList.filter(f => f >= primeraOp).length : diasCalendario;
  const diasPeriodo = Math.max(1, diasActivos || diasCalendario);
  const costoMercancia = gfRed(ventaCobrada * (1 - metas.margenPct / 100));
  const gananciaBruta = gfRed(ventaCobrada - costoMercancia);
  const fijosProrrateados = gfRed((metas.gastoFijoMes / metas.diasMes) * diasPeriodo);
  const imprevistosGf = gfRed(gfPagVivos().filter(p => p.tipo === "imprevisto" && setF.has(p.fecha)).reduce((s, p) => s + (num(p.usd) || 0), 0));
  const gastosCierreExtra = gfGastosCierreOperativosEn(fList);
  const impuestosVenta = gfRed(ventaCobrada * (metas.impPct / 100));
  const gananciaNeta = gfRed(gananciaBruta - fijosProrrateados - imprevistosGf - gastosCierreExtra - impuestosVenta);
  return {
    metas, diasPeriodo, diasCalendario, ventaCobrada, costoMercancia, gananciaBruta,
    fijosProrrateados, imprevistosGf, gastosCierreExtra, impuestosVenta, gananciaNeta,
  };
}
function gfSalidasPmBanco(hoy, ayer) {
  const out = [];
  gfPagVivos().forEach(p => {
    if (p.forma !== "Pago móvil") return;
    if (p.fecha === hoy || (ayer && p.fecha === ayer)) {
      out.push({ origen: p.tipo === "imprevisto" ? "Imprevisto" : "Gasto fijo", n: p.n, ref: p.ref || "", banco: p.banco || "", bs: p.bs || 0, usd: p.usd || 0, hora: p.hora || "", quien: p.quien || "", ayer: p.fecha === ayer });
    }
  });
  if (typeof perPagosVivos === "function") {
    perPagosVivos().forEach(p => {
      if (p.forma !== "Pago móvil") return;
      if (p.fecha === hoy || (ayer && p.fecha === ayer)) {
        const e = typeof perEmp === "function" ? perEmp(p.emp) : null;
        out.push({ origen: p.tipo || "Nómina", n: e ? e.n : "Personal", ref: "", banco: "", bs: p.bs || 0, usd: p.usd || 0, hora: p.hora || "", quien: p.quien || "", ayer: p.fecha === ayer });
      }
    });
  }
  return out.sort((a, b) => (a.ayer ? 1 : 0) - (b.ayer ? 1 : 0));
}

// ---------- acciones ----------
function gfCargarBase() {
  const presets = [
    { n: "Alquiler del local", cat: "Local y Servicios", freq: "mensual", monto: "300", mon: "$", diaVenc: "1", nota: "Renta mensual" },
    { n: "Servicios (Luz, Agua, Internet, Gas)", cat: "Local y Servicios", freq: "mensual", monto: "145", mon: "$", diaVenc: "10", nota: "Servicios básicos del local" },
    { n: "Impuesto municipal (Libertador)", cat: "Impuestos y Permisos", freq: "pct_venta", monto: "1", mon: "%", diaVenc: "5", nota: "1% sobre ventas brutas (emprendimiento)" },
    { n: "Renovaciones anuales (prorrateo)", cat: "Impuestos y Permisos", freq: "anual", monto: "444", mon: "$", diaVenc: "15", nota: "Permisos anuales divididos entre 12 meses" },
  ];
  presets.forEach(p => {
    const id = "r" + uid() + uid();
    gfRec[id] = { id, ...p, activo: true, borrado: false, rev: 0 };
    gfTocar("gf:rec:" + id, true);
  });
  if (typeof toast === "function") toast("Estructura base cargada. Ajusta montos si hace falta.");
}
function gfGuardarRecForm() {
  const f = gfRecForm; if (!f) return;
  const n = String(f.n || "").trim();
  const monto = num(f.monto);
  if (!n) { toast("Escribe el nombre del gasto recurrente."); return; }
  if (!(monto >= 0)) { toast("Pon un monto válido."); return; }
  const id = f.id || ("r" + uid() + uid());
  const prev = gfRec[id] || { rev: 0 };
  gfRec[id] = {
    ...prev,
    id,
    n,
    cat: GF_CATS.includes(f.cat) ? f.cat : GF_CATS[0],
    freq: GF_FREQS.some(x => x[0] === f.freq) ? f.freq : "mensual",
    monto: String(monto),
    mon: f.freq === "pct_venta" ? "%" : (f.mon === "Bs" ? "Bs" : "$"),
    diaVenc: String(Math.min(31, Math.max(1, parseInt(f.diaVenc, 10) || 1))),
    nota: String(f.nota || "").trim(),
    activo: f.activo !== false,
    borrado: false,
  };
  gfRecForm = null;
  gfTocar("gf:rec:" + id);
  toast(f.id ? "Gasto recurrente actualizado." : "Gasto recurrente agregado.");
}
function gfEjecutarPago(f, tipo) {
  const t = gfTasa(), m = num(f.monto);
  if (!(m > 0)) { toast("El monto debe ser mayor que cero."); return false; }
  if ((f.mon === "Bs" || f.forma !== "Efectivo $") && !t) { toast("Pon la tasa del día arriba para pasar a Bs."); return false; }
  const usd = gfRed(f.mon === "Bs" ? m / t : m);
  const bs = f.forma === "Efectivo $" && f.mon === "$" ? 0 : gfRed(f.mon === "Bs" ? m : m * t);
  const ah = ahoraCaracas();
  const id = "gp" + uid() + uid();
  const pag = {
    id,
    tipo,
    recId: f.recId || "",
    n: String(f.n || "").trim(),
    cat: f.cat || "Otros",
    usd,
    bs,
    mon: f.mon || "$",
    tasa: t || 0,
    forma: f.forma || "Pago móvil",
    ref: f.forma === "Pago móvil" ? String(f.ref || "").trim() : "",
    banco: f.forma === "Pago móvil" ? String(f.banco || "").trim() : "",
    fecha: ah.fecha,
    hora: ah.hora,
    mes: ah.fecha.slice(0, 7),
    nota: String(f.nota || "").trim(),
    gastoId: "",
    quien: (cfg && cfg.equipo) || "Sin nombre",
    t: Date.now(),
    anulado: false,
    rev: 0,
  };
  if (f.gasto) {
    const d = diaDe(ah.fecha);
    const enBs = pag.forma !== "Efectivo $" || pag.mon === "Bs";
    const gid = "gf_" + pag.id;
    d.gastos.push({
      id: gid,
      c: (tipo === "imprevisto" ? "Imprevisto: " : "") + pag.n,
      m: gfDec(enBs ? pag.bs : pag.usd),
      mon: enBs ? "Bs" : "$",
      pago: pag.forma,
      cat: "operativo",
      tasa: t || undefined,
    });
    pag.gastoId = gid;
    tocarDia(ah.fecha);
  }
  gfPag[id] = pag;
  gfTocar("gf:pag:" + id);
  toast(`Pago de ${fmt(usd)} registrado.`);
  return true;
}
function gfAnularPago(id) {
  const p = gfPag[id];
  if (!p || p.anulado) return;
  const motivo = (prompt(`¿Por qué anulas "${p.n}" (${fmt(p.usd)})?`) || "").trim();
  if (!motivo) { toast("Escribe el motivo para anular."); return; }
  Object.assign(p, {
    anulado: true,
    motivo,
    anuladoPor: (cfg && cfg.equipo) || "",
    anuladoT: Date.now(),
  });
  if (p.gastoId && typeof dias !== "undefined" && dias[p.fecha]) {
    const d = diaDe(p.fecha);
    const idx = d.gastos.findIndex(g => g.id === p.gastoId);
    if (idx >= 0) {
      d.gastos.splice(idx, 1);
      (d.quitados = d.quitados || {})[p.gastoId] = Date.now();
      tocarDia(p.fecha);
    }
  }
  gfTocar("gf:pag:" + id);
  toast("Pago anulado.");
}
function gfAnularDesdeCierre(id) {
  const p = gfPag[id];
  if (!p || p.anulado) return;
  Object.assign(p, {
    anulado: true,
    motivo: "Quitado desde Cierre",
    anuladoPor: (cfg && cfg.equipo) || "",
    anuladoT: Date.now(),
  });
  gfTocar("gf:pag:" + id);
}

// ---------- render ----------
function gfPanelCfgHTML(metas) {
  if (!gfShowCfg) return "";
  return `<section class="card velegir" id="gfCfgPanel">
    <div class="oh"><h3>Metas y parámetros financieros</h3><span class="meta">Se refleja al instante en Reportes y Cierre</span></div>
    <div class="fields">
      <label>Días abiertos al mes<input data-gfc="diasMes" inputmode="numeric" value="${esc(gfCfg.diasMes)}"></label>
      <label>Ganancia mensual objetivo ($)<input data-gfc="gananciaMetaUsd" inputmode="decimal" value="${esc(gfCfg.gananciaMetaUsd)}"></label>
      <label>Cálculo de margen bruto<select data-gfc="margenModo">
        <option value="auto"${gfCfg.margenModo === "auto" ? " selected" : ""}>Automático (recetas e inventario)</option>
        <option value="manual"${gfCfg.margenModo === "manual" ? " selected" : ""}>Manual fijo (%)</option>
      </select></label>
      <label>${gfCfg.margenModo === "manual" ? "Margen manual (%)" : "Margen respaldo si faltan costos (%)"}<input data-gfc="margenManualPct" inputmode="decimal" value="${esc(gfCfg.margenManualPct)}"></label>
      <label>Semanas por mes (nómina)<input data-gfc="factorNominaSem" inputmode="decimal" value="${esc(gfCfg.factorNominaSem)}"></label>
    </div>
    <p class="hint">Margen activo ahora: <b>${metas.margenPct}%</b> (${esc(metas.margenFuente)}). Impuesto sobre ventas activo: <b>${metas.impPct}%</b>.</p>
    <div class="acts"><button type="button" class="btn brand" data-gf="cerrarCfg">Listo</button></div>
  </section>`;
}
function gfFormPagoHTML() {
  const f = gfPagar; if (!f) return "";
  const t = gfTasa(), m = num(f.monto);
  const usd = gfUsdDe(m, f.mon, t), bs = f.mon === "Bs" ? m : m * t;
  return `<section class="card velegir" id="gfPagarCard">
    <div class="oh"><h3>Registrar pago: ${esc(f.n)}</h3><span class="meta">${esc(f.cat)}</span></div>
    <div class="fields">
      <label>Forma de pago<select data-gfp="forma">${GF_FORMAS.map(x => `<option value="${x}"${x === f.forma ? " selected" : ""}>${gfFormaLabel(x)}</option>`).join("")}</select></label>
      <label>Monto<input data-gfp="monto" inputmode="decimal" value="${esc(f.monto)}" placeholder="Ej. 145"></label>
      <label>Moneda<select data-gfp="mon">${gfMonOptsHTML(f.mon, f.forma)}</select></label>
      ${f.forma === "Pago móvil" ? `<label>Referencia<input data-gfp="ref" value="${esc(f.ref)}" placeholder="Últimos 4–6 dígitos"></label>
      <label>Banco<input data-gfp="banco" value="${esc(f.banco)}" placeholder="Ej. Banesco"></label>` : ""}
      <label class="ancho">Nota (opcional)<input data-gfp="nota" value="${esc(f.nota)}" placeholder="Ej. Mes de diciembre"></label>
    </div>
    ${f.forma === "Efectivo $" ? `<p class="msg w" style="margin:0 0 6px">⚠️ Descuenta de <b>Divisas físicas ($ en billetes)</b>. Si pagaste en Bs a tasa BCV, elige Pago móvil, Efectivo Bs o Punto.</p>` : ""}
    <p class="meta" id="gfPagEquiv">${gfEquivHTML(m, f.mon, f.forma, t)}</p>
    <label class="chk"><input type="checkbox" data-gfp="gasto"${f.gasto ? " checked" : ""}> Anotar también como gasto de hoy en Cierre</label>
    <div class="acts"><button type="button" class="btn brand" data-gf="confirmarPago">✓ Confirmar pago</button><button type="button" class="btn ghost" data-gf="cancelarPago">Cancelar</button></div>
  </section>`;
}
function gfFormRecHTML() {
  const f = gfRecForm; if (!f) return "";
  const esPct = f.freq === "pct_venta";
  return `<section class="card velegir" id="gfRecCard">
    <div class="oh"><h3>${f.id ? "Editar gasto recurrente" : "Nuevo gasto recurrente"}</h3></div>
    <div class="fields">
      <label class="ancho">Concepto<input data-gfr="n" value="${esc(f.n)}" placeholder="Ej. Alquiler del local"></label>
      <label>Categoría<select data-gfr="cat">${GF_CATS.map(c => `<option${c === f.cat ? " selected" : ""}>${c}</option>`).join("")}</select></label>
      <label>Frecuencia<select data-gfr="freq">${GF_FREQS.map(([k, l]) => `<option value="${k}"${k === f.freq ? " selected" : ""}>${l}</option>`).join("")}</select></label>
      <label>${esPct ? "Porcentaje (%)" : "Monto"}<input data-gfr="monto" inputmode="decimal" value="${esc(f.monto)}" placeholder="${esPct ? "Ej. 1" : "Ej. 300"}"></label>
      ${esPct ? "" : `<label>Moneda<select data-gfr="mon">${["$", "Bs"].map(m => `<option${m === f.mon ? " selected" : ""}>${m}</option>`).join("")}</select></label>`}
      ${esPct || f.freq === "diario" ? "" : `<label>Día que vence (1–31)<input data-gfr="diaVenc" inputmode="numeric" value="${esc(f.diaVenc)}" placeholder="1"></label>`}
      <label class="ancho">Nota (opcional)<input data-gfr="nota" value="${esc(f.nota)}" placeholder="Detalle o referencia"></label>
    </div>
    <div class="acts"><button type="button" class="btn brand" data-gf="guardarRec">Guardar</button><button type="button" class="btn ghost" data-gf="cancelarRec">Cancelar</button></div>
  </section>`;
}
function gfImpAlertaHTML(f) {
  if (!f || gfClasificarConcepto(f.n) !== "mercancia") return "";
  const nom = String(f.n || "").trim();
  return `<div class="msg w" style="display:grid;gap:8px;margin-top:8px">
    <span>⚠️ <b>"${esc(nom)}"</b> parece mercancía o insumo de venta. Guardarlo aquí infla tus imprevistos y altera la ganancia en Reportes.</span>
    <div class="acts" style="margin:0">
      <button type="button" class="btn brand" data-gf="impACierreMerc">Guardar en Cierre como Compra mercancía</button>
      <button type="button" class="btn ghost" data-gf="impAInventario">Ir a Inventario › Movimientos ↗</button>
    </div>
  </div>`;
}
function gfFormImpHTML() {
  const f = gfImpForm; if (!f) return "";
  const t = gfTasa(), m = num(f.monto), usd = gfUsdDe(m, f.mon, t), bs = f.mon === "Bs" ? m : m * t;
  return `<section class="card velegir" id="gfImpCard">
    <div class="oh"><h3>Registrar gasto imprevisto</h3><span class="meta">Reparaciones, repuestos, fletes</span></div>
    <p class="hint" style="margin-top:0">Aquí van solo gastos fuera de mercancía (reparaciones, fletes, limpieza, imprevistos del local). <b>Carne, hielo, etiquetas, vasos e ingredientes</b> van en <b>Inventario › Movimientos</b> o en <b>Cierre</b> como <b>Compra mercancía</b>.</p>
    <div class="fields">
      <label class="ancho">Concepto<input data-gfi="n" value="${esc(f.n)}" placeholder="Ej. Reparación cerradura"></label>
      <label>Categoría<select data-gfi="cat">${["Mantenimiento / Reparación", "Flete / Transporte", "Operativo", "Otros"].map(c => `<option${c === f.cat ? " selected" : ""}>${c}</option>`).join("")}</select></label>
      <label>Forma de pago<select data-gfi="forma">${GF_FORMAS.map(x => `<option value="${x}"${x === f.forma ? " selected" : ""}>${gfFormaLabel(x)}</option>`).join("")}</select></label>
      <label>Monto<input data-gfi="monto" inputmode="decimal" value="${esc(f.monto)}" placeholder="Ej. 25"></label>
      <label>Moneda<select data-gfi="mon">${gfMonOptsHTML(f.mon, f.forma)}</select></label>
      ${f.forma === "Pago móvil" ? `<label>Referencia<input data-gfi="ref" value="${esc(f.ref)}" placeholder="Últimos 4–6 dígitos"></label>
      <label>Banco<input data-gfi="banco" value="${esc(f.banco)}" placeholder="Ej. Banesco"></label>` : ""}
      <label class="ancho">Nota (opcional)<input data-gfi="nota" value="${esc(f.nota)}" placeholder="Detalle breve"></label>
    </div>
    ${f.forma === "Efectivo $" ? `<p class="msg w" style="margin:0 0 6px">⚠️ Descuenta de <b>Divisas físicas ($ en billetes)</b>. Si pagaste en Bs a tasa BCV, elige Pago móvil, Efectivo Bs o Punto.</p>` : ""}
    <div id="gfImpAlerta">${gfImpAlertaHTML(f)}</div>
    <p class="meta" id="gfImpEquiv">${gfEquivHTML(m, f.mon, f.forma, t)}</p>
    <label class="chk"><input type="checkbox" data-gfi="gasto"${f.gasto ? " checked" : ""}> Anotar también como gasto de hoy en Cierre</label>
    <div class="acts"><button type="button" class="btn brand" data-gf="guardarImp">✓ Guardar imprevisto</button><button type="button" class="btn ghost" data-gf="cancelarImp">Cancelar</button></div>
  </section>`;
}
function gfBarraMesHTML(mes) {
  const act = typeof ahoraCaracas === "function" ? ahoraCaracas().fecha.slice(0, 7) : mes;
  return `<div class="psembar"><button type="button" class="btn ghost" data-gf="mes" data-k="-1">‹</button>
    <div><b>${esc(gfMesNombre(mes))}</b><span class="meta">Estructura y pagos del mes</span></div>
    <button type="button" class="btn ghost" data-gf="mes" data-k="1"${mes >= act ? " disabled" : ""}>›</button></div>`;
}

function gfVResumen(mes, metas) {
  const tasa = gfTasa();
  const recs = gfRecActivos();
  const pagRecMes = gfPagVivos().filter(p => p.tipo === "recurrente" && p.mes === mes).reduce((s, p) => s + (num(p.usd) || 0), 0);
  const pagNomMes = typeof perPagosVivos === "function" ? perPagosVivos().filter(p => String(p.fecha || "").startsWith(mes)).reduce((s, p) => s + (num(p.usd) || 0), 0) : 0;
  const pagadoMes = gfRed(pagRecMes + pagNomMes);
  const anio = mes.slice(0, 4);
  const pendRec = recs.reduce((s, r) => {
    if (!r || r.freq === "pct_venta") return s;
    const esperado = gfRecMensualUsd(r, tasa);
    if (r.freq === "anual") {
      const pagAnio = gfPagVivos().some(p => p.tipo === "recurrente" && p.recId === r.id && String(p.fecha || "").startsWith(anio));
      return s + (pagAnio ? 0 : esperado);
    }
    const pagItem = gfPagosRecMes(r.id, mes).reduce((a, p) => a + (num(p.usd) || 0), 0);
    return s + Math.max(0, esperado - pagItem);
  }, 0);
  const pendNom = Math.max(0, metas.nominaMes - pagNomMes);
  const pendMes = gfRed(pendRec + pendNom);
  const impRecientes = gfPagVivos().filter(p => p.tipo === "imprevisto" && p.mes === mes).sort((a, b) => (b.t || 0) - (a.t || 0)).slice(0, 6);

  return gfBarraMesHTML(mes) + `
    <div class="gfQuickActs">
      <button type="button" class="btn brand" data-gf="nuevoImp">+ Gasto imprevisto</button>
      <button type="button" class="btn ghost" data-gf="nuevoRec">+ Pago recurrente</button>
      <button type="button" class="btn ghost" data-gf="toggleCfg">${typeof icono === "function" ? icono("engranaje") : ""} Metas</button>
    </div>
    <div class="kpis k4">
      <div class="kpi main"><small>Gasto fijo mensual</small><b>${fmt(metas.gastoFijoMes)}</b><span class="meta">Base fija: ${fmt(metas.baseFijaDia)}/día (${metas.diasMes} d)</span></div>
      <div class="kpi"><small>Pagado este mes</small><b>${fmt(pagadoMes)}</b><span class="meta">Nómina ${fmt(pagNomMes)} · Fijos ${fmt(pagRecMes)}</span></div>
      <div class="kpi"><small>Pendiente del mes</small><b${pendMes > 0.01 ? ` class="low"` : ""}>${fmt(pendMes)}</b><span class="meta">${gfAlertasCount() ? `${gfAlertasCount()} por vencer/vencido` : "Al día"}</span></div>
      <div class="kpi"><small>Imprevistos del mes</small><b>${fmt(metas.imprevistosMes)}</b><span class="meta">Incl. operativos Cierre</span></div>
    </div>
    <section class="card gfMetasCard">
      <div class="oh"><h3>Lo mínimo para vivir hoy</h3><button type="button" class="btn ghost" data-gf="verReportes">Ver Reportes ↗</button></div>
      <div class="kpis k3">
        <div class="kpi"><small>Mínimo subsistir (0 $ gan.)</small><b>${fmt(metas.metaMinDia)}/día</b><span class="meta">${fmt(metas.ventaMinMes)}/mes</span></div>
        <div class="kpi"><small>Meta con ganancia (+${fmt(metas.gananciaMetaUsd)})</small><b class="okTxt">${fmt(metas.metaGanDia)}/día</b><span class="meta">${fmt(metas.ventaGanMes)}/mes</span></div>
        <div class="kpi"><small>Margen bruto usado</small><b>${metas.margenPct}%</b><span class="meta">${esc(metas.margenFuente)}</span></div>
      </div>
    </section>
    ${!gfRecVivos().length ? `<section class="card"><p>Todavía no has cargado los gastos recurrentes del local (alquiler, servicios, impuestos, renovaciones). Puedes cargar una plantilla base en un toque y luego editar los montos.</p>
      <div class="acts"><button type="button" class="btn brand" data-gf="cargarBase">Cargar gastos base Pa'l Antojo</button></div></section>` : ""}
    <div class="gfCols">
      <section class="card">
        <div class="oh"><h3>Estructura fija y recurrentes</h3><button type="button" class="btn ghost" data-gf="irVista" data-k="recurrentes">Gestionar</button></div>
        <div class="gfLista">
          <div class="gfItem">
            <div class="gfItemTop">
              <div class="gfItemMain">
                <div class="gfItemTit"><b>Nómina del equipo</b><span class="pill g">Auto</span></div>
                <span class="meta">Semanal · sueldos activos × ${esc(String(gfCfg.factorNominaSem || 4.33))}</span>
              </div>
              <div class="gfItemVal"><b>${fmt(metas.nominaMes)}</b><span class="meta">al mes</span></div>
            </div>
            <div class="acts gfItemActs"><button type="button" class="btn ghost" data-gf="irVista" data-k="nomina">Ir a Nómina</button></div>
          </div>
          ${recs.map(r => {
            const est = gfEstadoRecMes(r, mes);
            const yaPagado = est.txt === "Pagado ✓" || est.txt === "Pagado año ✓";
            const freqTxt = (GF_FREQS.find(x => x[0] === r.freq) || ["", r.freq])[1];
            const alMes = r.freq === "pct_venta" ? `${num(r.monto)}% ventas` : fmt(gfRecMensualUsd(r, tasa));
            return `<div class="gfItem">
              <div class="gfItemTop">
                <div class="gfItemMain">
                  <div class="gfItemTit"><b>${esc(r.n)}</b><span class="pill ${est.cls}">${esc(est.txt)}</span></div>
                  <span class="meta">${esc(r.cat)} · ${esc(freqTxt)}</span>
                </div>
                <div class="gfItemVal"><b>${alMes}</b>${r.freq === "pct_venta" ? "" : `<span class="meta">al mes</span>`}</div>
              </div>
              ${r.freq === "pct_venta" ? "" : `<div class="acts gfItemActs"><button type="button" class="btn ${est.alerta ? "brand" : "ghost"}" data-gf="pagarRec" data-id="${esc(r.id)}">${yaPagado ? "+ Otro pago" : "Pagar"}</button></div>`}
            </div>`;
          }).join("")}
        </div>
      </section>
      <section class="card">
        <div class="oh"><h3>Imprevistos del mes</h3><button type="button" class="btn ghost" data-gf="nuevoImp">+ Anotar</button></div>
        ${impRecientes.length ? `<div class="gfLista">${impRecientes.map(p => `<div class="gfItem">
          <div class="gfItemTop">
            <div class="gfItemMain">
              <b>${esc(p.n)}</b>
              <span class="meta">${esc(p.fecha)} · ${esc(p.forma)}${p.gastoId ? " · En Cierre" : ""}</span>
            </div>
            <div class="gfItemVal"><b>${fmt(p.usd)}</b>${p.bs ? `<span class="meta">${fbs(p.bs)}</span>` : ""}</div>
          </div>
        </div>`).join("")}</div>` : `<p class="note">Sin imprevistos cargados en ${esc(gfMesNombre(mes))}.</p>`}
        <p class="hint">Todo lo cargado aquí alimenta tus metas reales en <b>Reportes</b> sin duplicar los egresos en Cierre.</p>
      </section>
    </div>`;
}

function gfVRecurrentes(mes) {
  const tasa = gfTasa();
  const todos = gfRecVivos().sort((a, b) => (a.activo === false) - (b.activo === false) || a.cat.localeCompare(b.cat) || a.n.localeCompare(b.n));
  return `
    <div class="gfQuickActs">
      <button type="button" class="btn brand" data-gf="nuevoRec">+ Agregar pago recurrente</button>
      <button type="button" class="btn ghost" data-gf="toggleCfg">${typeof icono === "function" ? icono("engranaje") : ""} Metas</button>
      ${!todos.length ? `<button type="button" class="btn ghost" data-gf="cargarBase">Cargar gastos base Pa'l Antojo</button>` : ""}
    </div>
    ${todos.length ? `<div class="pila">${GF_CATS.map(cat => {
      const sub = todos.filter(r => r.cat === cat);
      if (!sub.length) return "";
      return `<section class="card"><h3>${esc(cat)}</h3><div class="gfLista">${sub.map(r => {
        const est = gfEstadoRecMes(r, mes);
        const yaPagado = est.txt === "Pagado ✓" || est.txt === "Pagado año ✓";
        const freqTxt = (GF_FREQS.find(x => x[0] === r.freq) || ["", r.freq])[1];
        const mTxt = r.freq === "pct_venta" ? `${num(r.monto)}% sobre ventas` : `${r.mon === "Bs" ? fbs(r.monto) : fmt(r.monto)} · ${freqTxt}`;
        const alMes = r.freq === "pct_venta" ? `${num(r.monto)}%` : fmt(gfRecMensualUsd(r, tasa));
        return `<div class="gfItem${r.activo === false ? " fuera" : ""}">
          <div class="gfItemTop">
            <div class="gfItemMain">
              <div class="gfItemTit"><b>${esc(r.n)}</b><span class="pill ${est.cls}">${esc(est.txt)}</span></div>
              <span class="meta">${esc(mTxt)}${r.nota ? ` · ${esc(r.nota)}` : ""}</span>
            </div>
            <div class="gfItemVal"><b>${alMes}</b>${r.freq === "pct_venta" ? "" : `<span class="meta">/mes</span>`}</div>
          </div>
          <div class="acts gfItemActs">
            ${r.freq !== "pct_venta" && r.activo !== false ? `<button type="button" class="btn ${est.alerta ? "brand" : "ghost"}" data-gf="pagarRec" data-id="${esc(r.id)}">${yaPagado ? "+ Otro pago" : "Pagar"}</button>` : ""}
            <button type="button" class="btn ghost" data-gf="editarRec" data-id="${esc(r.id)}">Editar</button>
            <button type="button" class="btn ghost" data-gf="toggleRec" data-id="${esc(r.id)}">${r.activo === false ? "Activar" : "Pausar"}</button>
            <button type="button" class="x" data-gf="borrarRec" data-id="${esc(r.id)}">× Quitar</button>
          </div>
        </div>`;
      }).join("")}</div></section>`;
    }).join("")}</div>` : `<section class="card"><p>Sin pagos recurrentes cargados todavía.</p></section>`}`;
}

function gfVImprevistos(mes) {
  const lista = gfPagVivos().filter(p => p.tipo === "imprevisto" && p.mes === mes).sort((a, b) => (b.t || 0) - (a.t || 0));
  const tot = gfRed(lista.reduce((s, p) => s + (num(p.usd) || 0), 0));
  return gfBarraMesHTML(mes) + `
    <div class="gfQuickActs"><button type="button" class="btn brand" data-gf="nuevoImp">+ Registrar gasto imprevisto</button></div>
    <section class="card">
      <div class="oh"><h3>Imprevistos de ${esc(gfMesNombre(mes))} (${lista.length})</h3><b>${fmt(tot)}</b></div>
      ${lista.length ? `<div class="gfLista">${lista.map(p => `<div class="gfItem">
        <div class="gfItemTop">
          <div class="gfItemMain">
            <div class="gfItemTit"><b>${esc(p.n)}</b><span class="pill">${esc(p.cat)}</span></div>
            <span class="meta">${esc(p.fecha)}, ${esc(h12(p.hora))} · ${esc(p.forma)}${p.ref ? ` · ref. ${esc(p.ref)}` : ""}${p.gastoId ? " · En Cierre" : ""}${p.nota ? ` · ${esc(p.nota)}` : ""}${p.quien ? ` · ${esc(p.quien)}` : ""}</span>
          </div>
          <div class="gfItemVal"><b>${fmt(p.usd)}</b>${p.bs ? `<span class="meta">${fbs(p.bs)}</span>` : ""}</div>
        </div>
        <div class="acts gfItemActs"><button type="button" class="x" data-gf="anularPag" data-id="${esc(p.id)}">Anular</button></div>
      </div>`).join("")}</div>` : `<p class="note">No hay imprevistos en este mes.</p>`}
    </section>`;
}

function gfVHistorial(mes) {
  const rows = [];
  if (gfHistFiltro === "todos" || gfHistFiltro === "recurrente" || gfHistFiltro === "imprevisto") {
    Object.values(gfPag).filter(p => p && String(p.mes || p.fecha || "").startsWith(mes)).forEach(p => {
      if (gfHistFiltro === "todos" || p.tipo === gfHistFiltro) rows.push({ src: "gf", t: p.t || 0, p });
    });
  }
  if ((gfHistFiltro === "todos" || gfHistFiltro === "nomina") && typeof perPag !== "undefined") {
    Object.values(perPag).filter(p => p && String(p.fecha || "").startsWith(mes)).forEach(p => {
      rows.push({ src: "per", t: p.t || 0, p });
    });
  }
  rows.sort((a, b) => b.t - a.t);
  return gfBarraMesHTML(mes) + `
    <div class="chips seg">${[["todos", "Todos"], ["recurrente", "Recurrentes"], ["imprevisto", "Imprevistos"], ["nomina", "Nómina"]].map(([k, l]) =>
      `<button type="button" data-gf="histF" data-k="${k}"${gfHistFiltro === k ? ` aria-pressed="true"` : ""}>${l}</button>`).join("")}</div>
    <section class="card">${rows.length ? `<div class="gfLista">${rows.map(r => {
      const p = r.p;
      if (r.src === "per") {
        const e = typeof perEmp === "function" ? perEmp(p.emp) : null;
        return `<div class="gfItem${p.anulado ? " fuera" : ""}">
          <div class="gfItemTop">
            <div class="gfItemMain">
              <div class="gfItemTit"><span class="pill b">Nómina · ${esc(p.tipo)}</span><b>${esc(e ? e.n : "Empleado")}</b>${p.anulado ? `<span class="pill r">Anulado</span>` : ""}</div>
              <span class="meta">${esc(p.fecha)}, ${esc(h12(p.hora))} · ${esc(p.forma)}${p.nota ? ` · ${esc(p.nota)}` : ""}${p.anulado && p.motivo ? ` · Anulado: ${esc(p.motivo)}` : ""}</span>
            </div>
            <div class="gfItemVal"><b>${fmt(p.usd || 0)}</b>${p.bs ? `<span class="meta">${fbs(p.bs)}</span>` : ""}</div>
          </div>
          ${p.anulado ? "" : `<div class="acts gfItemActs"><span class="meta">Se anula desde Nómina › Pagos</span></div>`}
        </div>`;
      }
      const esImp = p.tipo === "imprevisto";
      return `<div class="gfItem${p.anulado ? " fuera" : ""}">
        <div class="gfItemTop">
          <div class="gfItemMain">
            <div class="gfItemTit"><span class="pill ${esImp ? "" : "w"}">${esImp ? "Imprevisto" : "Recurrente"}</span><b>${esc(p.n)}</b>${p.anulado ? `<span class="pill r">Anulado</span>` : ""}</div>
            <span class="meta">${esc(p.fecha)}, ${esc(h12(p.hora))} · ${esc(p.forma)}${p.ref ? ` · ref. ${esc(p.ref)}` : ""}${p.gastoId ? " · En Cierre" : ""}${p.nota ? ` · ${esc(p.nota)}` : ""}${p.quien ? ` · ${esc(p.quien)}` : ""}${p.anulado && p.motivo ? ` · Anulado: ${esc(p.motivo)}` : ""}</span>
          </div>
          <div class="gfItemVal"><b>${fmt(p.usd || 0)}</b>${p.bs ? `<span class="meta">${fbs(p.bs)}</span>` : ""}</div>
        </div>
        ${p.anulado ? "" : `<div class="acts gfItemActs"><button type="button" class="x" data-gf="anularPag" data-id="${esc(p.id)}">Anular</button></div>`}
      </div>`;
    }).join("")}</div>` : `<p class="note">Sin movimientos en ${esc(gfMesNombre(mes))}.</p>`}</section>`;
}

function pGastosNomina() {
  if (typeof esEncargadoOAdmin === "function" && !esEncargadoOAdmin()) {
    return `<section class="card"><p>Solo Administración y Encargado pueden ver Gastos y Nómina.</p></section>`;
  }
  const mes = gfMesActual();
  const metas = gfCalcularMetas(null, mes);
  const vistas = [["resumen", "Resumen"], ["nomina", "Nómina"], ["recurrentes", "Recurrentes"], ["imprevistos", "Imprevistos"], ["historial", "Historial"]];
  if (!vistas.some(v => v[0] === gfVista)) gfVista = "resumen";
  const alertas = gfAlertasCount();

  const head = `<nav class="moduloMenu gfMenu" aria-label="Secciones de Gastos y Nómina">${vistas.map(([k, l]) =>
    `<button type="button" data-gf="vista" data-k="${k}" aria-current="${gfVista === k ? "page" : "false"}">${l}${k === "recurrentes" && alertas ? `<span class="badge red">${alertas}</span>` : ""}</button>`).join("")}</nav>`;

  const modals = gfPanelCfgHTML(metas) + gfFormPagoHTML() + gfFormRecHTML() + gfFormImpHTML();
  let cuerpo = "";
  if (gfVista === "nomina") cuerpo = typeof pPersonal === "function" ? pPersonal() : "";
  else if (gfVista === "recurrentes") cuerpo = gfVRecurrentes(mes);
  else if (gfVista === "imprevistos") cuerpo = gfVImprevistos(mes);
  else if (gfVista === "historial") cuerpo = gfVHistorial(mes);
  else cuerpo = gfVResumen(mes, metas);

  return head + modals + cuerpo;
}

// ---------- eventos ----------
document.addEventListener("click", e => {
  const b = e.target.closest("#main [data-gf]");
  if (!b || typeof tab === "undefined" || tab !== "personal") return;
  const a = b.dataset.gf, k = b.dataset.k, id = b.dataset.id;
  if (a === "vista" || a === "irVista") { gfVista = k; LS.set("pa.gfVista", k); pintar(); return; }
  if (a === "mes") { gfMes = gfMesMas(gfMesActual(), +k); LS.set("pa.gfMes", gfMes); pintar(); return; }
  if (a === "histF") { gfHistFiltro = k; LS.set("pa.gfHistFiltro", k); pintar(); return; }
  if (a === "verReportes") { if (tabPermitida("reportes")) { tab = "reportes"; LS.set("pa.tab", tab); pintar(); window.scrollTo(0, 0); } return; }
  if (a === "toggleCfg") { gfShowCfg = !gfShowCfg; pintar(); if (gfShowCfg) $("#gfCfgPanel")?.scrollIntoView({ behavior: "smooth", block: "start" }); return; }
  if (a === "cerrarCfg") {
    gfCfg.diasMes = Math.min(31, Math.max(1, Math.round(num(gfCfg.diasMes) || 30)));
    gfCfg.margenManualPct = Math.min(92, Math.max(5, num(gfCfg.margenManualPct) || 51));
    gfCfg.factorNominaSem = Math.min(6, Math.max(1, num(gfCfg.factorNominaSem) || 4.33));
    gfTocar("gf:cfg");
    gfShowCfg = false; pintar(); return;
  }
  if (a === "cargarBase") { gfCargarBase(); pintar(); return; }
  if (a === "nuevoRec") {
    gfRecForm = { id: "", n: "", cat: GF_CATS[0], freq: "mensual", monto: "", mon: "$", diaVenc: "1", nota: "", activo: true };
    gfPagar = null; gfImpForm = null; pintar(); $("#gfRecCard")?.scrollIntoView({ behavior: "smooth", block: "start" }); $("#gfRecCard input[data-gfr='n']")?.focus(); return;
  }
  if (a === "editarRec") {
    const r = gfRec[id]; if (!r) return;
    gfRecForm = { ...r }; gfPagar = null; gfImpForm = null; pintar(); $("#gfRecCard")?.scrollIntoView({ behavior: "smooth", block: "start" }); $("#gfRecCard input[data-gfr='n']")?.focus(); return;
  }
  if (a === "cancelarRec") { gfRecForm = null; pintar(); return; }
  if (a === "guardarRec") { gfGuardarRecForm(); pintar(); return; }
  if (a === "toggleRec") { const r = gfRec[id]; if (r) { r.activo = r.activo === false; gfTocar("gf:rec:" + id); pintar(); } return; }
  if (a === "borrarRec") {
    const r = gfRec[id];
    if (r && confirm(`¿Quitar "${r.n}" de los recurrentes?`)) { r.borrado = true; gfTocar("gf:rec:" + id); pintar(); }
    return;
  }
  if (a === "pagarRec") {
    const r = gfRec[id]; if (!r) return;
    const est = gfEstadoRecMes(r, gfMesActual());
    if ((est.txt === "Pagado ✓" || est.txt === "Pagado año ✓") && !confirm(`"${r.n}" ya está marcado como pagado en este período (${est.txt}). ¿Registrar otro pago?`)) return;
    gfPagar = { recId: r.id, n: r.n, cat: r.cat, monto: String(r.monto || ""), mon: r.mon === "Bs" ? "Bs" : "$", forma: "Pago móvil", ref: "", banco: "", nota: "", gasto: true };
    gfRecForm = null; gfImpForm = null; pintar(); $("#gfPagarCard")?.scrollIntoView({ behavior: "smooth", block: "start" }); $("#gfPagarCard input[data-gfp='monto']")?.focus(); return;
  }
  if (a === "cancelarPago") { gfPagar = null; pintar(); return; }
  if (a === "confirmarPago") {
    if (gfGuardando || !gfPagar) return;
    gfGuardando = true;
    try { if (gfEjecutarPago(gfPagar, "recurrente")) { gfPagar = null; pintar(); } } finally { gfGuardando = false; }
    return;
  }
  if (a === "nuevoImp") {
    gfImpForm = { n: "", cat: "Mantenimiento / Reparación", monto: "", mon: "$", forma: "Pago móvil", ref: "", banco: "", nota: "", gasto: true };
    gfPagar = null; gfRecForm = null; pintar(); $("#gfImpCard")?.scrollIntoView({ behavior: "smooth", block: "start" }); $("#gfImpCard input[data-gfi='n']")?.focus(); return;
  }
  if (a === "cancelarImp") { gfImpForm = null; pintar(); return; }
  if (a === "impACierreMerc") {
    if (!gfImpForm) return;
    const m = num(gfImpForm.monto);
    if (!(m > 0)) { toast("Escribe primero el monto arriba para guardarlo en Cierre."); $("#gfImpCard input[data-gfi='monto']")?.focus(); return; }
    const mon = gfImpForm.forma === "Efectivo $" ? "$" : gfImpForm.mon;
    const t = gfTasa();
    if (mon === "Bs" && !t) { toast("Pon la tasa del día arriba para pasar a Bs."); return; }
    const ah = ahoraCaracas();
    const d = diaDe(ah.fecha);
    if (d.estado === "cerrado") { toast("El día está cerrado en Cierre. Toca Abrir día primero."); return; }
    const concept = String(gfImpForm.n || "").trim() || "Compra mercancía";
    d.gastos.push({
      id: "g" + uid(),
      c: concept,
      m: gfDec(gfRed(m)),
      mon,
      pago: gfImpForm.forma || "Pago móvil",
      cat: "mercancia",
      tasa: t || undefined,
    });
    gfImpForm = null;
    tocarDia(ah.fecha);
    toast("Guardado en Cierre como Compra mercancía (sin inflar imprevistos).");
    pintar();
    return;
  }
  if (a === "impAInventario") {
    gfImpForm = null;
    if (typeof tabPermitida === "function" && tabPermitida("inventario")) {
      if (typeof invVista !== "undefined") invVista = "entradas";
      if (typeof entModo !== "undefined") entModo = "factura";
      if (typeof LS !== "undefined") { LS.set("pa.invVista", "entradas"); LS.set("pa.entModo", "factura"); LS.set("pa.tab", "inventario"); }
      tab = "inventario";
    }
    pintar();
    window.scrollTo(0, 0);
    return;
  }
  if (a === "guardarImp") {
    if (gfGuardando || !gfImpForm) return;
    const nomImp = String(gfImpForm.n || "").trim();
    if (!nomImp) { toast("Escribe qué fue el gasto."); return; }
    if (gfClasificarConcepto(nomImp) === "mercancia") {
      if (!confirm(`"${nomImp}" parece compra de mercancía o insumo (carne, hielo, etiquetas, vasos, etc.).\n\nSi lo guardas como Imprevisto subirá tus metas y afectará Reportes.\n\n¿Seguro que es un gasto imprevisto y NO mercancía?`)) return;
    }
    gfGuardando = true;
    try { if (gfEjecutarPago(gfImpForm, "imprevisto")) { gfImpForm = null; pintar(); } } finally { gfGuardando = false; }
    return;
  }
  if (a === "anularPag") { gfAnularPago(id); pintar(); return; }
});

document.addEventListener("input", e => {
  const el = e.target;
  if (!el.closest || !el.closest("#main") || typeof tab === "undefined" || tab !== "personal") return;
  if (el.dataset.gfc) {
    const k = el.dataset.gfc;
    gfCfg[k] = k === "margenModo" ? el.value : Math.max(0, num(el.value));
    gfTocar("gf:cfg", true);
    if (k === "margenModo") pintar();
    return;
  }
  if (el.dataset.gfr && gfRecForm) {
    const k = el.dataset.gfr;
    gfRecForm[k] = el.value;
    if (k === "freq") { if (el.value === "pct_venta") gfRecForm.mon = "%"; else if (gfRecForm.mon === "%") gfRecForm.mon = "$"; pintar(); }
    return;
  }
  if (el.dataset.gfp && gfPagar) {
    const k = el.dataset.gfp;
    gfPagar[k] = el.type === "checkbox" ? el.checked : el.value;
    if (k === "forma") { if (el.value === "Efectivo $") gfPagar.mon = "$"; pintar(); return; }
    if (k === "mon") { pintar(); return; }
    if (k === "monto") {
      const p = $("#gfPagEquiv");
      if (p) p.innerHTML = gfEquivHTML(num(el.value), gfPagar.mon, gfPagar.forma, gfTasa());
    }
    return;
  }
  if (el.dataset.gfi && gfImpForm) {
    const k = el.dataset.gfi;
    gfImpForm[k] = el.type === "checkbox" ? el.checked : el.value;
    if (k === "forma") { if (el.value === "Efectivo $") gfImpForm.mon = "$"; pintar(); return; }
    if (k === "mon") { pintar(); return; }
    if (k === "n") {
      const al = $("#gfImpAlerta");
      if (al) al.innerHTML = gfImpAlertaHTML(gfImpForm);
      return;
    }
    if (k === "monto") {
      const p = $("#gfImpEquiv");
      if (p) p.innerHTML = gfEquivHTML(num(el.value), gfImpForm.mon, gfImpForm.forma, gfTasa());
    }
  }
});
document.addEventListener("change", e => {
  const el = e.target;
  if (el.matches && el.matches("#main select[data-gfc], #main select[data-gfr], #main select[data-gfp], #main select[data-gfi]")) {
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
});

// Estilos propios del módulo
document.head.insertAdjacentHTML("beforeend", `<style>
.gfMenu { width: 100%; max-width: none; padding: 0; overflow-x: auto; scrollbar-width: none; -webkit-overflow-scrolling: touch; gap: 2px; }
.gfMenu::-webkit-scrollbar { display: none; }
.gfMenu button { flex: 1 0 auto; white-space: nowrap; padding: 0 12px; display: inline-flex; align-items: center; justify-content: center; gap: 4px; }
@media (max-width: 640px) {
  .gfMenu { display: flex; flex-wrap: wrap; overflow: visible; gap: 0; }
  .gfMenu button { flex: 1 1 33%; min-height: 40px; padding: 4px 6px; font-size: .83rem; white-space: nowrap; }
}
.gfQuickActs { display: flex; flex-wrap: wrap; gap: 8px; }
@media (max-width: 520px) { .gfQuickActs .btn { flex: 1 1 auto; } }
.gfCols { display: grid; gap: 12px; grid-template-columns: 1fr; }
.gfCols > * { min-width: 0; }
@media (min-width: 900px) { .gfCols { grid-template-columns: 1.5fr 1fr; } }
.gfLista { display: grid; gap: 0; }
.gfItem { display: grid; gap: 8px; padding: 12px 0; border-top: 1px solid var(--line); min-width: 0; }
.gfItem:first-child { border-top: 0; padding-top: 4px; }
.gfItem:last-child { padding-bottom: 2px; }
.gfItemTop { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 4px 12px; align-items: start; }
.gfItemMain { min-width: 0; display: grid; gap: 3px; }
.gfItemTit { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.gfItemMain b { overflow-wrap: anywhere; }
.gfItemVal { text-align: right; display: grid; gap: 2px; justify-items: end; font-variant-numeric: tabular-nums; }
.gfItemVal b { font: 700 1.02rem var(--display); white-space: nowrap; }
.gfItemActs { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.gfItemActs .btn { padding: 7px 11px; font-size: .84rem; min-height: 36px; }
.pill.b { background: rgba(59, 130, 246, .14); color: #1d4ed8; }
.pill.off { background: var(--line); color: var(--muted); }
.okTxt { color: var(--ok); }
.gfTerm { display: grid; gap: 10px; }
.gfBarWrap { display: grid; gap: 6px; }
.gfBarTrack { position: relative; display: grid; grid-template-columns: 38fr 28fr 34fr; height: 22px; border-radius: 999px; overflow: hidden; background: var(--line); font-size: .72rem; font-weight: 800; color: #fff; }
.gfZ1 { background: #dc2626; display: grid; place-items: center; }
.gfZ2 { background: #d97706; display: grid; place-items: center; }
.gfZ3 { background: #16a34a; display: grid; place-items: center; }
.gfPin { position: relative; height: 18px; }
.gfPin b { position: absolute; transform: translateX(-50%); white-space: nowrap; font-size: .78rem; background: var(--fg); color: var(--surface); padding: 2px 8px; border-radius: 999px; }
.gfPnlTotal { display: flex; justify-content: space-between; align-items: center; padding: 10px 12px; border-radius: 10px; font: 700 1rem var(--display); margin-top: 6px; }
.gfPnlTotal.pos { background: rgba(22, 163, 74, .14); color: #15803d; }
.gfPnlTotal.neg { background: rgba(220, 38, 38, .12); color: #b91c1c; }
@media (prefers-color-scheme: dark) {
  .pill.b { color: #93c5fd; }
  .gfPnlTotal.pos { color: #4ade80; }
  .gfPnlTotal.neg { color: #f87171; }
}
</style>`);
