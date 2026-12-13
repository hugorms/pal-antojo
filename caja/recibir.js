// Módulo Recibir: borrador de pedido, capture fijo en pantalla, verificación de pago móvil, pegado y compartir Android
"use strict";

let verAgregar = false;
let capturas = []; // URLs de imágenes solo para mirar mientras se registra (no se guardan)
let recibirPausado = false;
let capIdx = 0;
let capModo = "normal"; // "normal" | "grande" | "mini"
let verDatosPed = false;

const REC_BANCOS_RAPIDOS = ["Venezuela", "Bancamiga", "Banesco", "Mercantil", "Provincial", "BNC"];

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
  return {
    id: uid(),
    forma,
    ref: "",
    banco: "",
    bs: forma === "Pago móvil" || forma === "Punto" || forma === "Efectivo Bs" ? (t ? Math.round(usd * t * 100) / 100 : "") : "",
    usdIn: forma === "Efectivo $" || forma === "Devolución" ? Math.round(usd * 100) / 100 : "",
    cobrado: forma !== "Efectivo $" && forma !== "Efectivo Bs",
    visto: false,
    medio: "Pago móvil",
  };
}

function usdDe(x) {
  if (x.forma === "Efectivo $") return num(x.usdIn);
  if (x.forma === "Devolución") return -num(x.usdIn);
  const t = tasaHoy();
  return t ? num(x.bs) / t : 0;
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
      <h2>Recibir un pedido pagado</h2>
      <p class="hint">Desde el teléfono: en WhatsApp toca el pedido y el capture, Compartir y "Caja Pa'l Antojo". En la PC con WhatsApp Web: copia el mensaje del pedido y pégalo aquí (Ctrl+V). El capture también se puede pegar o arrastrar.</p>
      <label for="pegar">Mensaje del pedido</label>
      <textarea id="pegar" rows="5" placeholder="Pega aquí el mensaje que llegó por WhatsApp (empieza con 'ID de venta')"></textarea>
      <div class="acts"><button class="btn brand big" data-a="leer">Leer pedido</button>
      <button class="btn ghost" data-a="mostrador">+ Venta de mostrador</button></div>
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
        <b>📷 Capture${multi ? ` (${capIdx + 1}/${capturas.length})` : ""}</b>
        ${multi ? `<span class="recCapNav">
          <button type="button" class="btn ghost recMiniBtn" data-rec="capPrev" aria-label="Capture anterior">‹</button>
          <button type="button" class="btn ghost recMiniBtn" data-rec="capNext" aria-label="Siguiente capture">›</button>
        </span>` : ""}
      </div>
      <div class="recCapBtns">
        <button type="button" class="btn ghost recMiniBtn" data-rec="capTam" ${capModo === "mini" ? "hidden" : ""}>${capModo === "grande" ? "Normal" : "Agrandar"}</button>
        <button type="button" class="btn ghost recMiniBtn" data-rec="capMini">${capModo === "mini" ? "Ver capture" : "Ocultar"}</button>
        <button type="button" class="btn ghost recMiniBtn" data-a="verCap" data-k="${capIdx}" aria-label="Pantalla completa">🔍</button>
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
  const titulo = b.modo === "devolver" ? "Cancelar y devolver" : existe ? "Cambiar pedido" : p.origen === "mostrador" ? "Venta de mostrador" : "Validar pago";
  const hay = existencias();
  const agotados = p.items.filter(i => { const a = alcanza(i.n, i.d, hay); return a !== null && a - (existe ? 0 : i.q) < 0; });
  const linkMapa = /^https?:\/\//i.test(p.ubicacion || "") ? p.ubicacion : "";
  const conWa = window.PA_WA && PA_WA.activo();
  const puedeAvisar = conWa && b.modo === "nuevo" && (b.waJid || p.telefono);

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
      ${t && bsTot > 0 ? `<button type="button" class="btn ghost recMiniBtn" data-rec="copiarBs">Copiar Bs</button>` : ""}
    </div>
  </div>

  <div class="recLayout${capturas.length ? " conCap" : ""}">
    ${recCaptureDockHTML()}
    <div class="recCol">
      ${b.modo !== "devolver" ? `
      <section class="card recPaso">
        <div class="oh">
          <h3>1. Verifica el pago</h3>
          ${!capturas.length ? `<label class="btn ghost recMiniBtn subir">📷 Subir capture<input type="file" accept="image/*" id="capSubir"></label>` : ""}
        </div>
        ${existe ? `<h4>Pagos ya registrados</h4><div class="lines">${vivos(p).map(x => `<div class="ln"><span></span><span class="nm">${esc(x.forma)}${x.ref ? ` · ref. ${esc(x.ref)}` : ""}${x.cobrado ? "" : " · por cobrar"}</span><span>${fmt(x.usd)}</span><span></span></div>`).join("") || `<p class="note">Ninguno.</p>`}</div>` : ""}
        <div id="pagos" style="display:grid;gap:10px">${b.pagos.map(pagoHTML).join("")}</div>
        <div class="chips">${["Pago móvil", "Punto", "Efectivo $", "Efectivo Bs", "Devolución"].map(f => `<button data-a="pago" data-f="${f}">+ ${f === "Devolución" ? "Devolver diferencia" : f}</button>`).join("")}</div>
        <div id="revision"></div>
        ${puedeAvisar ? `<label class="recAvisoCard${b.avisarPago ? " on" : ""}"><input type="checkbox" id="e-avisarPago"${b.avisarPago ? " checked" : ""}><span>Avisar al cliente por WhatsApp <b>"Pago verificado ✓"</b> al guardar</span></label>` : ""}
        <div class="recAcciones">
          <button class="btn brand big recGuardarBtn" data-a="guardar" id="btnGuardar">${cfg.imprime ? "✅ Guardar e imprimir" : "✅ Confirmar y pasar a Cocina"}</button>
          <button class="btn link" data-a="descartar">Descartar</button>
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
          ${capturas.length ? `<div class="acts"><label class="btn ghost recMiniBtn subir">📷 Agregar otro capture<input type="file" accept="image/*" id="capSubir"></label></div>` : `<p class="note">Si tienes el capture, pégalo (Ctrl+V), arrástralo o súbelo aquí para leerlo sin salir de esta pantalla.</p>`}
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
            <div class="chips" id="recProdLista" style="margin-top:8px">${productos().map((x, k) => `<button data-a="add" data-k="${k}" data-nm="${esc(norm(x.label + " " + x.n))}">${esc(x.label)} · ${x.bsFijo ? `${fbs(x.bsFijo)} · ` : ""}${fmt(x.p)}</button>`).join("")}</div></details>
          ${agotados.length ? `<p class="msg bad">Según el inventario no alcanza: ${agotados.map(i => esc(i.n)).join(", ")}. Revisa antes de cobrar.</p>` : ""}
          ${p.entrega === "Delivery" ? `<label style="max-width:180px">Delivery ($)<input id="e-delivery" inputmode="decimal" value="${p.delivery ? String(p.delivery).replace(".", ",") : ""}"></label>` : ""}
          <div class="tot"><span>Total</span><span id="recTotTxt">${fmt(tot)}${t ? ` · ${fbs(tot * t)}` : ""}</span></div>
        </div>
      </details>` : `
      <section class="card recPaso">
        <h3>Devolución del pedido</h3>
        <p class="hint">Se devuelve lo cobrado y el pedido queda como Devuelto. No suma a la venta.</p>
        <label class="chk"><input type="checkbox" id="e-merma"${b.merma ? " checked" : ""}> Ya se había preparado (se descuenta del inventario igual)</label>
        ${existe ? `<h4>Pagos registrados</h4><div class="lines">${vivos(p).map(x => `<div class="ln"><span></span><span class="nm">${esc(x.forma)}${x.ref ? ` · ref. ${esc(x.ref)}` : ""}${x.cobrado ? "" : " · por cobrar"}</span><span>${fmt(x.usd)}</span><span></span></div>`).join("") || `<p class="note">Ninguno.</p>`}</div>` : ""}
        <div id="pagos" style="display:grid;gap:10px">${b.pagos.map(pagoHTML).join("")}</div>
        <div class="chips"><button data-a="pago" data-f="Devolución">+ Devolución</button></div>
        <div id="revision"></div>
        <div class="recAcciones">
          <button class="btn brand big recGuardarBtn" data-a="guardar" id="btnGuardar">Guardar devolución</button>
          <button class="btn link" data-a="descartar">Descartar</button>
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
      <div class="oh"><b>📱 Pago móvil</b>${quitar}</div>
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
  if (x.forma === "Punto") return `<div class="pago"><div class="oh"><b>💳 Punto de venta</b>${quitar}</div><div class="fields">
      <label>Monto (Bs)<input data-p="${k}" data-f="bs" inputmode="decimal" value="${esc(String(x.bs).replace(".", ","))}"></label>
      <label>Voucher / ref. (opcional)<input data-p="${k}" data-f="ref" inputmode="numeric" maxlength="6" value="${esc(x.ref)}" placeholder="Opcional"></label>
      <label>Estado<select data-p="${k}" data-f="cobrado"><option value="1"${x.cobrado ? " selected" : ""}>Ya cobrado</option><option value="0"${x.cobrado ? "" : " selected"}>Cobrar al entregar</option></select></label></div></div>`;
  if (x.forma === "Efectivo $" || x.forma === "Efectivo Bs") {
    const usd = x.forma === "Efectivo $";
    return `<div class="pago"><div class="oh"><b>💵 ${x.forma}</b>${quitar}</div><div class="fields">
      <label>Monto (${usd ? "$" : "Bs"})<input data-p="${k}" data-f="${usd ? "usdIn" : "bs"}" inputmode="decimal" value="${esc(String(usd ? x.usdIn : x.bs).replace(".", ","))}"></label>
      <label>Estado<select data-p="${k}" data-f="cobrado"><option value="0"${x.cobrado ? "" : " selected"}>Cobrar al entregar</option><option value="1"${x.cobrado ? " selected" : ""}>Ya cobrado</option></select></label></div></div>`;
  }
  return `<div class="pago"><div class="oh"><b>↩️ Devolución al cliente</b>${quitar}</div><div class="fields">
      <label>Monto ($)<input data-p="${k}" data-f="usdIn" inputmode="decimal" value="${esc(String(x.usdIn).replace(".", ","))}"></label>
      <label>Cómo<select data-p="${k}" data-f="medio">${["Pago móvil", "Efectivo $", "Efectivo Bs"].map(m => `<option${m === x.medio ? " selected" : ""}>${m}</option>`).join("")}</select></label>
      <label>Ref. (si fue pago móvil)<input data-p="${k}" data-f="ref" inputmode="numeric" maxlength="6" value="${esc(x.ref)}"></label></div></div>`;
}

function revisar() {
  const b = borrador, p = b.pedido, existe = !!pedidos[p.id] && b.modo !== "nuevo";
  const errores = [];
  if (!p.items.length && b.modo !== "devolver") errores.push("Agrega al menos un producto.");
  if (!p.cliente.trim()) errores.push("Falta el nombre del cliente.");
  if (!existe && pedidos[p.id]) errores.push(`El pedido ${p.id} ya está en la caja. Ábrelo desde Pedidos para cambiarlo.`);
  const usadas = refsUsadas(p.id), vistas = new Set();
  const enBs = b.pagos.some(x => x.forma === "Pago móvil" || x.forma === "Punto" || x.forma === "Efectivo Bs" || (x.forma === "Devolución" && x.medio !== "Efectivo $"));
  if (enBs && !tasaHoy()) errores.push("Pon la tasa del día arriba para pasar los Bs a dólares.");
  b.pagos.forEach(x => {
    if (x.forma === "Pago móvil") {
      if (!/^\d{6}$/.test(x.ref)) errores.push("Escribe los últimos 6 dígitos de la referencia.");
      else if (usadas.has(x.ref)) errores.push(`La referencia ${x.ref} ya se usó en el pedido ${usadas.get(x.ref)}. Puede ser un capture reenviado.`);
      else if (vistas.has(x.ref)) errores.push(`La referencia ${x.ref} está repetida en este pedido.`);
      vistas.add(x.ref);
      if (!(num(x.bs) > 0)) errores.push("Falta el monto del pago móvil en Bs.");
      if (!x.visto) errores.push("Marca \"Ya lo vi en el banco\" cuando el pago aparezca en tu banco.");
    } else if (x.forma === "Devolución") {
      if (!(num(x.usdIn) > 0)) errores.push("Falta el monto de la devolución.");
      if (x.medio === "Pago móvil" && !/^\d{6}$/.test(x.ref || "")) errores.push("Escribe los últimos 6 dígitos de la ref. de devolución.");
    } else if (!(usdDe(x) > 0)) {
      errores.push(`Falta el monto de ${x.forma.toLowerCase()}.`);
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
  if (borrador && !recibirPausado) refrescarRevision();
  if (!$("#bancos")) {
    document.body.insertAdjacentHTML("beforeend", `<datalist id="bancos">${["Banesco", "Venezuela", "Mercantil", "Provincial", "BNC", "Bancamiga", "Tesoro", "Bicentenario", "Exterior", "Plaza"].map(x => `<option value="${x}">`).join("")}</datalist>`);
  }
}

function abrirBorrador(pedido, modo) {
  recibirPausado = false;
  capIdx = 0;
  capModo = "normal";
  const b = nuevoBorrador(JSON.parse(JSON.stringify(pedido)), modo);
  b.avisarPago = modo === "nuevo" && pedido.origen !== "mostrador";
  verDatosPed = modo === "editar" || !pedido.items.length || !String(pedido.cliente || "").trim();
  if (modo === "nuevo") {
    const forma = /efectivo \$/i.test(pedido.pago || "") ? "Efectivo $" : /efectivo/i.test(pedido.pago || "") ? "Efectivo Bs" : /punto/i.test(pedido.pago || "") ? "Punto" : "Pago móvil";
    if (pedido.origen === "mostrador") b.pagos = [];
    else {
      const pg = pagoNuevo(forma, totalDe(pedido));
      if (forma === "Punto") pg.cobrado = false;
      b.pagos = [pg];
    }
  }
  if (modo === "devolver") {
    const cobrado = vivos(pedido).filter(x => x.cobrado).reduce((a, x) => a + x.usd, 0);
    if (cobrado > 0.01) {
      const d = pagoNuevo("Devolución", cobrado);
      d.medio = vivos(pedido).some(x => x.forma === "Pago móvil") ? "Pago móvil" : "Efectivo $";
      b.pagos = [d];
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
    // Mismo ID: es un cambio de un pedido ya pagado
    const p = pedidos[d.id];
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
  const r = revisar();
  if (!r.ok) { refrescarRevision(); return; }
  const b = borrador, ah = ahoraCaracas(), quien = cfg.equipo || "Sin nombre";
  const anterior = pedidos[b.pedido.id];
  if (b.modo === "editar" && anterior && anterior.devuelto) {
    recibirPausado = false;
    borrador = null;
    guardarBorrador();
    toast("Este pedido ya fue devuelto en otro equipo.");
    pintar();
    return;
  }
  const p = Object.assign({}, b.pedido);
  if (!anterior) { p.creado = Date.now(); p.fecha = ah.fecha; p.hora = ah.hora; p.turno = turnoDe(ah.h); p.por = quien; p.estado = "cocina"; }
  const nuevos = b.pagos.map(x => {
    const forma = x.forma === "Devolución" ? "Devolución" : x.forma;
    return {
      id: x.id,
      forma,
      medio: x.forma === "Devolución" ? x.medio : undefined,
      ref: x.ref,
      banco: x.banco,
      bs: num(x.bs),
      tasa: tasaHoy(),
      usd: Math.round(usdDe(x) * 100) / 100,
      cobrado: x.forma === "Pago móvil" || x.forma === "Devolución" ? true : !!x.cobrado,
      quien,
      hora: ah.hora,
      fecha: ah.fecha,
    };
  });
  p.pagos = [...(anterior ? anterior.pagos.map(pago => ({ ...pago })) : []), ...nuevos];
  if (b.modo === "devolver") {
    p.pagos.forEach(x => { if (!x.cobrado) x.anulado = true; });
    p.devuelto = true;
    p.merma = b.merma;
    p.estado = "devuelto";
  } else if (anterior) {
    p.cambio = (anterior.cambio || 0) + 1;
    if (p.estado === "entregado") p.estado = "cocina";
  }
  p.impreso = false;
  p.rev = (anterior ? anterior.rev || 0 : 0) + 1;
  p.actualizado = Date.now();
  const waJid = b.waJid;
  const avisarPago = Boolean(b.avisarPago && b.modo === "nuevo");
  if (!registrarPedido(p, { "pa.borrador": null })) return;
  if (waJid && window.PA_WA) PA_WA.vincular(waJid, p.id);
  if (avisarPago && window.PA_WA && PA_WA.avisarPagoVerificado) PA_WA.avisarPagoVerificado(waJid, p);
  recibirPausado = false;
  borrador = null;
  capturas = [];
  capIdx = 0;
  limpiarCompartidos();
  toast(b.modo === "devolver" ? `${p.id} devuelto.` : anterior ? `${p.id} cambiado.` : `${p.id} registrado.`);
  if (cfg.imprime && b.modo !== "devolver") imprimir([p]);
  tab = "cocina";
  LS.set("pa.tab", tab);
  recienLlego = p.id;
  pintar();
  sincronizar();
}

function agregarImagen(file) {
  if (!file || !file.type.startsWith("image/")) return false;
  capturas.push(URL.createObjectURL(file));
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
  if (!dock) return;
  dock.outerHTML = recCaptureDockHTML();
}

// Eventos propios de Recibir
document.addEventListener("DOMContentLoaded", () => {
  const main = document.getElementById("main");
  if (!main) return;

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
      if (act === "bsExacto" && borrador) {
        const x = borrador.pagos.find(y => y.id === recBtn.dataset.id);
        const t = tasaHoy();
        if (!x || !t) return;
        const p = borrador.pedido;
        const otros = cubiertoDe(p, borrador.pagos.filter(y => y.id !== x.id).map(y => ({ usd: usdDe(y) })));
        const restaUsd = Math.max(0, totalDe(p) - otros);
        const exactBs = Math.round(restaUsd * t * 100) / 100;
        x.bs = exactBs;
        const inp = main.querySelector(`input[data-p="${CSS.escape(x.id)}"][data-f="bs"]`);
        if (inp) inp.value = String(exactBs).replace(".", ",");
        guardarBorrador();
        refrescarRevision();
        return;
      }
    }

    const b = e.target.closest("[data-a]");
    if (!b || tab !== "nuevo") return;
    const a = b.dataset.a;
    if (a === "leer") { leerTexto($("#pegar").value); return; }
    if (!borrador || recibirPausado) return;
    if (!["menos", "mas", "quitar", "add", "pago", "qpago", "descartar", "guardar", "verCap", "qCap"].includes(a)) return;

    const p = borrador.pedido;
    if (a === "verCap") { const u = capturas[+b.dataset.k]; if (u) mostrarFoto(u); return; }
    if (a === "qCap") {
      capturas.splice(+b.dataset.k, 1);
      if (capIdx >= capturas.length) capIdx = Math.max(0, capturas.length - 1);
      pintar();
      return;
    }
    if (a === "menos" || a === "mas") { const it = p.items[+b.dataset.k]; it.q += a === "mas" ? 1 : -1; if (it.q <= 0) p.items.splice(+b.dataset.k, 1); }
    if (a === "quitar") p.items.splice(+b.dataset.k, 1);
    if (a === "add") {
      const x = productos()[+b.dataset.k];
      const f = p.items.find(i => norm(i.n) === norm(x.n) && norm(i.d) === norm(x.d || ""));
      if (f) f.q++;
      else p.items.push({ q: 1, n: x.n, d: x.d || "", p: x.p, ...(x.bsFijo ? { bsFijo: x.bsFijo } : {}) });
    }
    if (a === "pago") {
      const cub = cubiertoDe(p, borrador.pagos.map(x => ({ usd: usdDe(x) })));
      const falta = Math.max(0, totalDe(p) - cub);
      borrador.pagos.push(pagoNuevo(b.dataset.f, b.dataset.f === "Devolución" ? Math.max(0, cub - totalDe(p)) : falta));
    }
    if (a === "qpago") borrador.pagos = borrador.pagos.filter(x => x.id !== b.dataset.id);
    if (a === "descartar") {
      if (!confirm("¿Descartar este pedido sin guardarlo?")) return;
      capturas.forEach(u => u.startsWith("blob:") && URL.revokeObjectURL(u));
      recibirPausado = false;
      borrador = null;
      capturas = [];
      capIdx = 0;
      guardarBorrador();
      limpiarCompartidos();
      pintar();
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
      } else if (f === "ref") {
        x.ref = el.value.replace(/\D/g, "").slice(0, 6);
        if (el.value !== x.ref) el.value = x.ref;
        el.classList.toggle("ok", /^\d{6}$/.test(x.ref));
      } else {
        x[f] = el.value;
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
      if (k === "delivery") {
        p.delivery = Math.max(0, num(el.value));
        guardarBorrador();
        recActualizarTotalesUI(p);
        refrescarRevision();
        return;
      }
      if (k === "entrega") { p[k] = el.value; guardarBorrador(); pintar(); return; }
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
    if (e.target.id === "e-entrega" || e.target.dataset.f === "cobrado") {
      e.target.dispatchEvent(new Event("input", { bubbles: true }));
    }
  });
});

document.addEventListener("paste", e => {
  if (tab !== "nuevo") return;
  const enWaCampo = !!e.target.closest?.(".waWrap input, .waWrap textarea");
  const items = [...(e.clipboardData?.items || [])];
  const img = items.find(i => i.type.startsWith("image/"));
  if (img && !enWaCampo) { e.preventDefault(); agregarImagen(img.getAsFile()); pintar(); toast("Capture agregado."); return; }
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
  let n = 0;
  files.forEach(f => { if (agregarImagen(f)) n++; });
  const t = e.dataTransfer?.getData("text/plain");
  if (t && !borrador) leerTexto(t);
  else if (n) pintar();
});

// Estilos del flujo móvil-primero de Recibir
document.head.insertAdjacentHTML("beforeend", `<style>
  .recTopBar { display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap; margin-bottom:10px; }
  .recTopIzq { display:flex; align-items:center; gap:10px; min-width:0; }
  .recTit { margin:0; font:800 1.12rem var(--display); line-height:1.1; }
  .recTotPill { display:flex; align-items:center; gap:8px; background:var(--surface); border:1.5px solid var(--line); border-radius:12px; padding:6px 10px; }
  .recTotNums { display:grid; line-height:1.15; text-align:right; font-variant-numeric:tabular-nums; }
  .recTotNums b { font:800 1.02rem var(--display); }
  .recTotNums small { color:var(--muted); font-size:.76rem; font-weight:700; }
  .recMiniBtn { padding:5px 10px !important; font-size:.78rem !important; min-height:32px; border-radius:8px !important; }
  .recLayout { display:grid; gap:12px; align-items:start; }
  .recLayout.conCap { grid-template-columns:1fr; }
  @media (min-width:960px) {
    .recLayout.conCap { grid-template-columns:minmax(290px, 370px) minmax(0, 1fr); gap:16px; }
    .recCapDock { position:sticky; top:calc(var(--topH, 52px) + 10px); }
  }
  @media (max-width:959px) {
    .recCapDock { position:sticky; top:var(--topH, 52px); z-index:12; box-shadow:0 6px 18px rgba(0,0,0,.14); }
  }
  .recCapDock { background:var(--surface); border:1.5px solid var(--brand); border-radius:14px; overflow:hidden; display:grid; }
  .recCapBar { display:flex; align-items:center; justify-content:space-between; gap:8px; padding:7px 10px; background:var(--warnbg); border-bottom:1px solid var(--line); }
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
  .recPaso { border-width:2px; }
  .recPagoMovil { display:grid; gap:10px; }
  .recPmGrid { display:grid; grid-template-columns:repeat(auto-fit, minmax(150px, 1fr)); gap:10px; }
  .recRefInp { font:800 1.28rem ui-monospace, SFMono-Regular, Menlo, monospace !important; letter-spacing:.14em; text-align:center; }
  .recRefInp.ok { border-color:var(--ok) !important; background:var(--okbg); }
  .recBsRow { display:flex; gap:6px; align-items:center; }
  .recBsRow input { flex:1; min-width:0; }
  .recBancoBloque { display:grid; gap:6px; }
  .recLbl { font-size:.82rem; font-weight:700; color:var(--muted); }
  .recBancoChips { display:flex; flex-wrap:wrap; gap:6px; }
  .recBancoChip { border:1px solid var(--line); background:var(--surface); color:var(--fg); border-radius:999px; padding:6px 11px; font:700 .8rem var(--body); cursor:pointer; }
  .recBancoChip[aria-pressed="true"] { background:var(--brand); color:var(--onbrand); border-color:var(--brand); }
  .recVistoCard { display:flex; align-items:center; gap:10px; padding:11px 12px; border-radius:12px; border:1.5px solid var(--line); background:var(--surface); cursor:pointer; font-weight:800; transition:background .15s, border-color .15s; }
  .recVistoCard input { width:22px; height:22px; accent-color:var(--ok); flex:none; }
  .recVistoCard.on { border-color:var(--ok); background:var(--okbg); color:var(--ok); }
  .recAvisoCard { display:flex; align-items:center; gap:10px; padding:9px 12px; border-radius:10px; border:1px solid var(--line); background:var(--bg); cursor:pointer; font-size:.86rem; }
  .recAvisoCard input { width:19px; height:19px; accent-color:var(--ok); flex:none; }
  .recAvisoCard.on { border-color:#00a884; background:rgba(0,168,132,.1); }
  .recAcciones { display:flex; flex-wrap:wrap; gap:8px; align-items:center; }
  .recGuardarBtn { flex:1; min-width:220px; }
  .recSec { padding:0; overflow:hidden; }
  .recSecSum { list-style:none; cursor:pointer; padding:12px; display:flex; align-items:center; justify-content:space-between; gap:10px; }
  .recSecSum::-webkit-details-marker { display:none; }
  .recSecSum b { display:block; font-size:.96rem; }
  .recSecSum small { color:var(--muted); font-size:.82rem; }
  .recSecPrev { padding:0 12px 12px; display:grid; gap:6px; }
  .recMiniItems { display:flex; flex-wrap:wrap; gap:6px; }
  .recItemPill { background:var(--bg); border:1px solid var(--line); border-radius:8px; padding:4px 8px; font-size:.8rem; }
  .recSecBody { padding:0 12px 12px; display:grid; gap:10px; border-top:1px dashed var(--line); padding-top:10px; }
</style>`);
