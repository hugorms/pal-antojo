let seccion = "pedidos", billetera = null, editandoPago = false, guardandoPago = false, falloPago = "", filtroHist = "Todos";
const fechaDlv = (valor, opciones) => new Date(valor).toLocaleString("es-VE", {timeZone:"America/Caracas", ...opciones});
let ultimaConsultaPago = 0;
function abrirSeccion(destino) {
  seccion = destino;
  if (typeof pintarAvisoVersionDlv === "function") pintarAvisoVersionDlv();
  pintar(); scrollTo(0,0);
  if (destino === "dinero") operarBilletera("ver");
}
async function operarBilletera(accion, p = {}, silencioso = false) {
  if (guardandoPago) return;
  guardandoPago = true; falloPago = "";
  if (!silencioso) pintar();
  try {
    billetera = await rpc("dlv_billetera", {accion, p});
    ultimaConsultaPago = Date.now();
    if (accion === "guardar") { editandoPago = false; toast("Datos de pago guardados."); }
    if (accion === "solicitar") toast("Caja recibió tu solicitud.");
  } catch(e) { falloPago = e.message; if (!silencioso) toast(e.message); }
  finally { guardandoPago = false; if (!silencioso || seccion === "dinero") pintar(); }
}
function iniciarFicha() { editandoPago = true; pintar(); }
function campoPago(nombre, etiqueta, atributos) {
  return `<label>${etiqueta}<input name="${nombre}" required ${atributos} value="${esc(billetera.ficha?.[nombre] || "")}"></label>`;
}
function miDinero() {
  const retiros = billetera?.retiros || [], pendiente = retiros.find(r => !r.pagado), ficha = billetera?.ficha;
  return `<h2>Mi dinero</h2><section class="saldo"><span>Pa’l Antojo te debe</span><strong>${fmt(datos.por_cobrar)}</strong><small>Por tus envíos entregados</small></section>
  ${falloPago && !editandoPago ? '<p class="msg bad">'+esc(falloPago)+'</p>' : ""}
  ${!billetera ? '<button class="btn ghost" onclick="operarBilletera(\'ver\')">'+(guardandoPago?"Cargando…":"Volver a cargar")+'</button>' :
    `<section class="card"><h3>Pago Móvil</h3>${editandoPago ? `<form id="fichaPago" class="ficha">
    <p id="falloPago" class="msg bad"${falloPago ? "" : " hidden"}>${esc(falloPago)}</p>
    ${campoPago("titular","Titular",'maxlength="80" minlength="2"')}
    ${campoPago("banco","Banco",'maxlength="80" minlength="2" placeholder="Nombre o código del banco"')}
    ${campoPago("cedula","Cédula o RIF",'pattern="[VEJPvejp]-?[0-9]{5,10}" maxlength="12" placeholder="V12345678" title="Empieza con V, E, J o P seguido de números"')}
    ${campoPago("telefono","Teléfono de Pago Móvil",'type="tel" pattern="04[0-9]{2}-?[0-9]{7}" maxlength="12" placeholder="0412-1234567"')}
    <div class="fila"><button id="btnGuardarPago" class="btn brand"${guardandoPago ? " disabled" : ""}>Guardar datos</button><button type="button" class="btn ghost" onclick="editandoPago=false;falloPago='';pintar()">Cancelar</button></div></form>` :
    `<p>${ficha ? '<b>'+esc(ficha.titular)+'</b><br>'+esc(ficha.banco)+' · '+esc(ficha.cedula)+'<br>'+esc(ficha.telefono) : "Agrega la cuenta donde quieres recibir tus envíos."}</p>
    <button class="btn ghost" onclick="iniciarFicha()">${ficha?"Editar":"Agregar"} datos de pago</button>`}</section>
    <section class="card"><h3>Retirar dinero</h3><p>${pendiente ? "Caja tiene tu solicitud por "+fmt(pendiente.monto)+" pendiente de pago." : "Caja revisa tu solicitud y realiza el pago."}</p>${pendiente && datos.por_cobrar > Number(pendiente.monto) + 0.01 ? `<p class="hint">Además tienes ${fmt(datos.por_cobrar - Number(pendiente.monto))} acumulados después de esa solicitud.</p>` : ""}
    <button class="btn brand" ${!ficha || pendiente || guardandoPago || editandoPago || !(datos.por_cobrar>0) ? "disabled" : ""} onclick="operarBilletera('solicitar')">Solicitar retiro</button></section>
    ${retiros.length ? `<section class="card"><h3>Mis retiros</h3>${retiros.map(r=>`<div class="mov"><div><b>${fmt(r.monto)}</b><small>${fechaDlv(r.creado,{day:"numeric",month:"short",year:"numeric"})}</small></div><span class="pill ${r.pagado?"g":"w"}">${r.pagado?"Pagado":"Solicitado"}</span></div>`).join("")}</section>` : ""}`}`;
}
function historialDelivery() {
  const lista = datos.historial.filter(h=>filtroHist==="Todos" || Boolean(h.pagado)===(filtroHist==="Pagados"));
  return `<h2>Historial de entregas</h2><div class="filtros">${["Todos","Por cobrar","Pagados"].map(f=>`<button aria-pressed="${f===filtroHist}" onclick="filtroHist=this.textContent;pintar()">${f}</button>`).join("")}</div>
    <section class="card">${lista.map(h=>`<div class="mov"><div><b>${esc(h.cliente || "Cliente")}</b><small>${fechaDlv(h.entregado,{day:"numeric",month:"short",hour:"2-digit",minute:"2-digit"})}</small></div><div><b>${fmt(h.envio)}</b><small>${h.pagado?"Pagado":"Por cobrar"}</small></div></div>`).join("") || "<p>Todavía no hay entregas en esta vista.</p>"}</section>`;
}
function activarGpsAjustes() {
  if (!navigator.geolocation) { toast("Este teléfono no ofrece ubicación."); return; }
  navigator.geolocation.getCurrentPosition(() => { permisoGps="granted"; actualizarGps(); pintar(); toast("Ubicación habilitada."); },
    e=>{ if(e.code===1) permisoGps="denied"; pintar(); toast(e.code===1?"Habilita Ubicación en los permisos del teléfono.":"No se pudo obtener tu ubicación."); },
    {enableHighAccuracy:true,timeout:20000});
}
function ajustesDelivery() {
  const hayNueva = typeof nuevaVerDlv !== "undefined" && nuevaVerDlv;
  const verAct = typeof DLV_VERSION !== "undefined" ? DLV_VERSION : "";
  return `<h2>Ajustes</h2>
    <section class="card"><h3>🔄 Versión de Delivery</h3>
      ${hayNueva ? `<p class="msg w">🆕 Hay una versión nueva disponible (<b>${esc(nuevaVerDlv)}</b>). Toca <b>Actualizar app</b> para instalarla.</p>` : `<p class="hint">Versión instalada: <b>${esc(verAct)}</b></p>`}
      <button id="btnActualizarDlv" class="btn ${hayNueva ? "brand" : "ghost"}" onclick="actualizarAppDlv()">Actualizar app</button>
    </section>
    <section class="card"><h3>Mis datos</h3><b>${esc(cuenta.nombre)}</b><p>${esc(cuenta.email)}<br>${esc(cuenta.telefono || "")}</p></section>
    <section class="card"><h3>Ubicación GPS</h3><p>${permisoGps==="granted"?"Permiso activo. La ubicación se comparte durante el turno o una entrega.":permisoGps==="denied"?"Ubicación bloqueada. Abre los permisos de Delivery en el teléfono y permite la ubicación.":"Activa la ubicación para recibir pedidos por cercanía."}</p>
    <button class="btn ghost" onclick="activarGpsAjustes()">${permisoGps==="granted"?"Comprobar GPS":"Activar GPS"}</button></section>
    <section class="card"><h3>Avisos de pedidos</h3><p>${datos.yo.avisos && avisoPermiso==="granted"?"Avisos activados en este teléfono.":"Permite los avisos para recibir pedidos con la app cerrada."}</p><div class="fila"><button class="btn ghost" onclick="activarAvisos()">Activar avisos</button><button class="btn ghost" onclick="probarAvisoDlv(this)">Probar aviso</button></div></section>`;
}
async function probarAvisoDlv(b) {
  if (b) b.disabled = true;
  try {
    const s = await sesion();
    if (!s || !s.access_token) { toast("Vuelve a entrar para probar el aviso."); return; }
    const r = await fetch(`${SB_URL}/api/dlv/push-test`, {
      method: "POST",
      headers: { apikey: SB_KEY, authorization: "Bearer " + s.access_token, "content-type": "application/json" },
    });
    const d = await r.json().catch(() => null);
    toast((d && d.message) || (r.ok ? "Aviso enviado." : "No se pudo enviar el aviso de prueba."));
    if (d && d.expirado) latido(true);
  } catch (e) {
    toast("No se pudo probar el aviso: " + (e.message || "revisa la conexión."));
  } finally {
    if (b && b.isConnected) b.disabled = false;
  }
}
document.addEventListener("submit", e=>{
  if(e.target.id!=="fichaPago") return;
  e.preventDefault();
  const d = Object.fromEntries(new FormData(e.target));
  if (d.telefono) d.telefono = d.telefono.replace(/\D/g, "");
  operarBilletera("guardar", d);
});
