// Entrada a la app de Pa'l Antojo: nadie la usa sin entrar con su correo y contraseña (Supabase Auth).
// Pueden entrar los correos de public.administradores y public.personal (función puede_entrar).
// Otra app puede pedir otro permiso con data-permiso (la de repartidores usa es_repartidor) y otro texto con data-texto.
// La sesión queda guardada en el equipo: sin internet sigue abierta; con internet se renueva sola.
// Es la misma sesión del panel del menú (pa.admin.ses), así que se entra una sola vez.
(function () {
  const BASE = document.currentScript ? document.currentScript.src : location.href;
  const DS = (document.currentScript && document.currentScript.dataset) || {};
  const PERMISO = /^[a-z_]+$/.test(DS.permiso || "") ? DS.permiso : "puede_entrar";
  const TEXTO = DS.texto || "Solo para el equipo de la tienda. Entra con tu correo y contraseña.";
  // data-registro="1": la pantalla trae "Crear mi cuenta" (la usa la app de repartidores; la cuenta nueva queda esperando que el dueño la apruebe)
  const REGISTRO = DS.registro === "1";
  const ES_LOCAL = !/vercel\.app$/i.test(location.hostname) && /^(?:(?:[a-z0-9-]+\.)*piramide\.com\.ve|localhost|127\.0\.0\.1|palantojo\.local)$/i.test(location.hostname);
  const SB_URL = ES_LOCAL ? location.origin : "https://ymzwomnzjfxznmpdouad.supabase.co";
  const CLAVE = "sb_publishable_DMUusZtVlluniqfi0nrVxQ_pljUvIk5";
  const KEY = "pa.admin.ses";
  const leer = () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch (_) { return null; } };
  const guardar = s => { try { s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); } catch (_) {} };
  const esc = t => String(t ?? "").replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  // Mientras no haya sesión, la app no se ve
  const estilo = document.createElement("style");
  estilo.textContent = `html.bloqueado body > :not(#acceso) { display: none !important; }
    #acceso { position: fixed; inset: 0; z-index: 99; display: grid; place-items: center; padding: max(16px, env(safe-area-inset-top, 16px)) max(16px, env(safe-area-inset-right, 16px)) max(16px, env(safe-area-inset-bottom, 16px)) max(16px, env(safe-area-inset-left, 16px)); background: #1A1A1A; font-family: "Nunito", "Segoe UI", system-ui, sans-serif; }
    #acceso form { width: 100%; max-width: 360px; background: #FBF8EF; color: #1A1A1A; border-radius: 18px; padding: 22px; display: grid; gap: 12px; }
    #acceso .m { display: flex; align-items: center; gap: 10px; font: 700 1.3rem "Fredoka", system-ui, sans-serif; }
    #acceso img { width: 44px; height: 44px; border-radius: 50%; }
    #acceso label { display: grid; gap: 4px; font-weight: 800; font-size: .85rem; }
    #acceso input { font: 600 16px/1.3 "Nunito", "Segoe UI", system-ui, sans-serif; min-height: 44px; padding: 10px; border: 1.5px solid #E6E0CF; border-radius: 10px; background: #fff; color: #1A1A1A; }
    #acceso button { font: 800 1rem/1.2 "Nunito", "Segoe UI", system-ui, sans-serif; padding: 12px; border: 0; border-radius: 12px; background: #F2B705; color: #1A1A1A; cursor: pointer; }
    #acceso .ojo { color: #1A1A1A; }
    #acceso .campo-clave { position: relative; }
    #acceso .campo-clave input { box-sizing: border-box; width: 100%; padding-right: 48px; }
    #acceso .ojo { position: absolute; right: 1px; top: 1px; bottom: 1px; width: 44px; padding: 0; background: transparent; }
    #acceso .ojo svg { width: 21px; vertical-align: middle; }
    html.bloqueado #acceso { overflow-y: auto; align-items: safe center; }
    #acceso button:disabled { opacity: .5; }
    #acceso p { margin: 0; font-size: .88rem; color: #6B6B6B; }
    #acceso .err { color: #B3261E; font-weight: 700; }
    #acceso .otro { background: none; color: #1A1A1A; text-decoration: underline; font-weight: 700; padding: 4px; }`;
  document.head.appendChild(estilo);

  async function token(tipo, cuerpo) {
    const r = await fetch(`${SB_URL}/auth/v1/token?grant_type=${tipo}`, { method: "POST", headers: { apikey: CLAVE, "content-type": "application/json" }, body: JSON.stringify(cuerpo) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(d.error_code === "invalid_credentials" || d.error === "invalid_grant" ? "Correo o contraseña incorrectos." : (d.msg || d.error_description || "No se pudo entrar.")); e.rechazo = true; throw e; }
    const s = { access_token: d.access_token, refresh_token: d.refresh_token, expira: Date.now() + (d.expires_in || 3600) * 1000, email: d.user && d.user.email };
    guardar(s); return s;
  }
  async function puedeEntrar(s) {
    const r = await fetch(`${SB_URL}/rest/v1/rpc/${PERMISO}`, { method: "POST", headers: { apikey: CLAVE, authorization: "Bearer " + s.access_token, "content-type": "application/json" }, body: "{}" });
    if (!r.ok) { const e = new Error("No se pudo revisar el permiso (" + r.status + ")."); if (r.status === 401 || r.status === 403) e.rechazo = true; throw e; }
    return (await r.json()) === true;
  }
  let renovandoSes = null;
  window.paRenovarSesion = async () => {
    if (renovandoSes) return renovandoSes;
    renovandoSes = (async () => {
      let s = leer();
      if (!s || !s.refresh_token) return null;
      if (Date.now() > (s.expira || 0) - 120000) {
        try {
          s = await token("refresh_token", { refresh_token: s.refresh_token });
        } catch (err) {
          if (err && err.rechazo) {
            const fresca = leer();
            if (fresca && fresca.access_token && fresca.refresh_token !== s.refresh_token && Date.now() < (fresca.expira || 0) - 30000) {
              return fresca;
            }
          }
          throw err;
        }
      }
      return s;
    })().finally(() => { renovandoSes = null; });
    return renovandoSes;
  };
  const clavePosKey = email => "pa.clavePosponer." + String(email || "").toLowerCase();
  const leerEstadoClave = () => { try { return JSON.parse(localStorage.getItem("pa.claveEstado")); } catch (_) { return null; } };
  const guardarEstadoClave = ec => { try { ec ? localStorage.setItem("pa.claveEstado", JSON.stringify(ec)) : localStorage.removeItem("pa.claveEstado"); } catch (_) {} };
  async function estadoClave(s) {
    if (PERMISO !== "puede_entrar") return null;
    try {
      const r = await fetch(`${SB_URL}/rest/v1/rpc/estado_clave`, { method: "POST", headers: { apikey: CLAVE, authorization: "Bearer " + s.access_token, "content-type": "application/json" }, body: "{}" });
      if (r.status === 404) { const d = { sinSQL: true }; guardarEstadoClave(d); return d; }
      if (!r.ok) return { error: true, status: r.status };
      const d = await r.json();
      if (d) guardarEstadoClave(d);
      return d;
    } catch (_) { return { error: true }; }
  }
  async function actualizarClave(s, nueva) {
    if (!nueva || nueva.length < 6) throw new Error("La contraseña debe tener al menos 6 caracteres.");
    const viva = await window.paRenovarSesion().catch(() => null);
    const sesUso = viva || s;
    const r = await fetch(`${SB_URL}/auth/v1/user`, {
      method: "PUT",
      headers: { apikey: CLAVE, authorization: "Bearer " + sesUso.access_token, "content-type": "application/json" },
      body: JSON.stringify({ password: nueva }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = d.msg || d.message || d.error_description || "";
      throw new Error(/different|same/i.test(msg) ? "Usa una contraseña distinta a la anterior."
        : /weak|short|6/i.test(msg) ? "La contraseña debe tener al menos 6 caracteres."
        : (msg || "No se pudo actualizar la contraseña (" + r.status + ")."));
    }
    let sesNueva = sesUso;
    if (sesUso.email) { try { sesNueva = await token("password", { email: sesUso.email, password: nueva }); } catch (_) {} }
    const rr = await fetch(`${SB_URL}/rest/v1/rpc/registrar_cambio_clave`, {
      method: "POST",
      headers: { apikey: CLAVE, authorization: "Bearer " + sesNueva.access_token, "content-type": "application/json" },
      body: "{}",
    });
    if (rr.status !== 404) {
      if (!rr.ok) throw new Error("Se actualizó la contraseña, pero no se pudo confirmar el registro. Intenta guardar otra vez o vuelve a entrar.");
      guardarEstadoClave(await rr.json());
    }
    try { localStorage.removeItem(clavePosKey(sesNueva.email)); } catch (_) {}
    return sesNueva;
  }
  function pantallaClave(s, modo, error) {
    document.documentElement.classList.add("bloqueado");
    let el = document.getElementById("acceso");
    if (!el) { el = document.createElement("div"); el.id = "acceso"; document.body.appendChild(el); }
    const obligatoria = modo === "crear";
    el.innerHTML = `<form id="accClaveForm">
      <div class="m"><img src="${new URL("icono-192.png", BASE).href}" alt="" onerror="this.remove()">${obligatoria ? "Crea tu contraseña" : "Actualiza tu contraseña"}</div>
      <p>${obligatoria
        ? `Hola <b>${esc(s.email || "")}</b>. Es tu primer ingreso: crea una contraseña personal (mínimo 6 caracteres) para entrar a la app.`
        : `Han pasado más de 3 meses desde el último cambio de contraseña para <b>${esc(s.email || "")}</b>. Si quieres, cámbiala ahora.`}</p>
      ${campoClave("accNueva", "Nueva contraseña (mínimo 6 caracteres)", true)}
      ${campoClave("accNueva2", "Confirmar contraseña", true)}
      <button id="accClaveBtn">${obligatoria ? "Guardar contraseña y entrar" : "Actualizar contraseña y entrar"}</button>
      <p class="err" id="accErr">${esc(error || "")}</p>
      ${obligatoria ? "" : `<button type="button" class="otro" id="accSeguir">Seguir con la contraseña actual</button>`}
      <button type="button" class="otro" id="accSalirOtro">Entrar con otro usuario</button>
    </form>`;
    el.querySelector("#accSalirOtro").addEventListener("click", () => window.salirApp());
    if (!obligatoria) {
      el.querySelector("#accSeguir").addEventListener("click", () => {
        try { localStorage.setItem(clavePosKey(s.email), String(Date.now() + 7 * 864e5)); } catch (_) {}
        abrir();
      });
    }
    el.querySelector("#accClaveForm").addEventListener("submit", async e => {
      e.preventDefault();
      const n1 = document.getElementById("accNueva").value;
      const n2 = document.getElementById("accNueva2").value;
      const btn = document.getElementById("accClaveBtn"), err = document.getElementById("accErr");
      if (n1.length < 6) { err.textContent = "Mínimo 6 caracteres."; document.getElementById("accNueva").focus(); return; }
      if (n1 !== n2) { err.textContent = "Las contraseñas no coinciden."; document.getElementById("accNueva2").focus(); return; }
      btn.disabled = true; err.textContent = "";
      try { await actualizarClave(s, n1); abrir(); }
      catch (x) { err.textContent = x.message; btn.disabled = false; }
    });
  }
  async function terminarEntrada(s, desdeLogin) {
    const ec = await estadoClave(s);
    if (ec && ec.error && PERMISO === "puede_entrar") {
      const prev = leerEstadoClave();
      if (desdeLogin || !prev || prev.debe_crear) {
        if (desdeLogin) guardar(null);
        return bloquear("No se pudo verificar tu estado de clave en la nube. Revisa la conexión e intenta de nuevo.");
      }
    }
    if (ec && ec.debe_crear) return pantallaClave(s, "crear");
    if (ec && ec.debe_renovar) {
      let hasta = 0; try { hasta = Number(localStorage.getItem(clavePosKey(s.email)) || 0); } catch (_) {}
      if (Date.now() > hasta) return pantallaClave(s, "renovar");
    }
    abrir();
  }
  window.cambiarClaveApp = async nueva => {
    const s = await window.paRenovarSesion().catch(() => leer());
    if (!s || !s.access_token) throw new Error("Vuelve a iniciar sesión para cambiar tu contraseña.");
    return await actualizarClave(s, nueva);
  };

  async function crearCuenta(datos) {
    const r = await fetch(`${SB_URL}/auth/v1/signup`, { method: "POST", headers: { apikey: CLAVE, "content-type": "application/json" },
      body: JSON.stringify({ email: datos.email, password: datos.clave, data: { nombre: datos.nombre, telefono: datos.telefono } }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) {
      const m = (d.msg || d.error_description || d.message || "") + " " + (d.error_code || "");
      throw new Error(/already|registered|exists/i.test(m) ? "Ese correo ya tiene cuenta. Toca \"Ya tengo cuenta\" y entra con tu contraseña."
        : /signup.*disabled|not allowed/i.test(m) ? "La tienda todavía no abrió los registros. Avísale a la tienda."
        : /password/i.test(m) ? "La contraseña debe tener al menos 6 letras o números."
        : /equipo de la tienda|Database error/i.test(m) ? "Ese correo no se puede usar aquí. Usa otro."
        : "No se pudo crear la cuenta. " + m.trim());
    }
    if (!d.access_token) return null; // la tienda pide confirmar el correo
    const s = { access_token: d.access_token, refresh_token: d.refresh_token, expira: Date.now() + (d.expires_in || 3600) * 1000, email: d.user && d.user.email };
    guardar(s); return s;
  }

  function campoClave(id, etiqueta, nueva) {
    return `<div><label for="${id}">${etiqueta}</label><div class="campo-clave">
      <input id="${id}" type="password" autocomplete="${nueva ? "new-password" : "current-password"}" ${nueva ? 'minlength="6"' : ''} required>
      <button class="ojo" type="button" aria-controls="${id}" aria-label="Mostrar u ocultar: ${etiqueta}" aria-pressed="false">
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path class="raya" d="m3 3 18 18" style="display:none"/></svg>
      </button></div></div>`;
  }
  document.addEventListener("click", e => {
    const ojo = e.target.closest("#acceso .ojo");
    if (!ojo) return;
    const campo = document.getElementById(ojo.getAttribute("aria-controls"));
    const mostrar = campo.type === "password";
    campo.type = mostrar ? "text" : "password";
    ojo.setAttribute("aria-pressed", String(mostrar));
    ojo.querySelector(".raya").style.display = mostrar ? "" : "none";
  });

  function bloquear(error, modo) {
    if (modo === "crear") return pantallaCrear(error);
    document.documentElement.classList.add("bloqueado");
    let el = document.getElementById("acceso");
    if (!el) { el = document.createElement("div"); el.id = "acceso"; document.body.appendChild(el); }
    const correo = (leer() || {}).email || localStorage.getItem("pa.admin.correo")?.replace(/"/g, "") || "";
    el.innerHTML = `<form id="accForm">
      <div class="m"><img src="${new URL("icono-192.png", BASE).href}" alt="" onerror="this.remove()">Pa'l Antojo</div>
      <p>${esc(TEXTO)}</p>
      <label>Correo<input type="email" id="accCorreo" autocomplete="username" required value="${esc(correo)}"></label>
      ${campoClave("accClave", "Contraseña", false)}
      <button id="accBtn">Entrar</button>
      <p class="err" id="accErr">${esc(error || "")}</p>
      ${REGISTRO ? `<button type="button" class="otro" id="accCrear">¿Eres nuevo? Crea tu cuenta</button>` : ""}
    </form>`;
    if (REGISTRO) el.querySelector("#accCrear").addEventListener("click", () => pantallaCrear());
    el.querySelector("form").addEventListener("submit", async e => {
      e.preventDefault();
      const btn = document.getElementById("accBtn"), err = document.getElementById("accErr");
      btn.disabled = true; err.textContent = "";
      try {
        const s = await token("password", { email: document.getElementById("accCorreo").value.trim(), password: document.getElementById("accClave").value });
        try { localStorage.setItem("pa.admin.correo", JSON.stringify(s.email || "")); } catch (_) {}
        if (!await puedeEntrar(s)) { guardar(null); throw new Error(`${s.email} no tiene permiso para entrar a la app.`); }
        await terminarEntrada(s, true);
      } catch (x) { guardar(null); err.textContent = x.message; btn.disabled = false; }
    });
  }
  function pantallaCrear(error) {
    const el = document.getElementById("acceso");
    el.innerHTML = `<form id="accForm">
      <div class="m"><img src="${new URL("icono-192.png", BASE).href}" alt="" onerror="this.remove()">Crear mi cuenta</div>
      <p>Llena tus datos. La tienda revisa tu solicitud y te aprueba para empezar a recibir pedidos.</p>
      <label>Nombre y apellido<input id="accNombre" autocomplete="name" required maxlength="60"></label>
      <label>Teléfono (WhatsApp)<input id="accTel" type="tel" inputmode="tel" autocomplete="tel" required placeholder="0412-1234567"></label>
      <label>Correo<input type="email" id="accCorreo" autocomplete="username" required></label>
      ${campoClave("accClave", "Contraseña (mínimo 6 caracteres)", true)}
      ${campoClave("accConfirmar", "Confirmar contraseña", true)}
      <button id="accBtn">Crear mi cuenta</button>
      <p class="err" id="accErr">${esc(error || "")}</p>
      <button type="button" class="otro" id="accVolver">Ya tengo cuenta</button>
    </form>`;
    el.querySelector("#accVolver").addEventListener("click", () => bloquear());
    el.querySelector("form").addEventListener("submit", async e => {
      e.preventDefault();
      const btn = document.getElementById("accBtn"), err = document.getElementById("accErr");
      const datos = { nombre: document.getElementById("accNombre").value.trim(), telefono: document.getElementById("accTel").value.trim(), email: document.getElementById("accCorreo").value.trim(), clave: document.getElementById("accClave").value };
      const confirmar = document.getElementById("accConfirmar");
      if (datos.clave !== confirmar.value) {
        err.textContent = "Las contraseñas no coinciden. Revisa la confirmación.";
        confirmar.focus();
        return;
      }
      if ((datos.telefono.match(/\d/g) || []).length < 7) { err.textContent = "Pon tu teléfono completo."; return; }
      btn.disabled = true; err.textContent = "";
      try {
        // El perfil (nombre y teléfono) lo manda la app apenas entra
        try { localStorage.setItem("dlv.registro", JSON.stringify({ nombre: datos.nombre, telefono: datos.telefono })); localStorage.setItem("pa.admin.correo", JSON.stringify(datos.email)); } catch (_) {}
        const s = await crearCuenta(datos);
        if (!s) { bloquear("Te llegó un correo para confirmar tu cuenta. Confírmalo y después entra aquí."); return; }
        if (!await puedeEntrar(s)) { guardar(null); throw new Error("Tu cuenta quedó creada. Espera a que la tienda te apruebe."); }
        await terminarEntrada(s, true);
      } catch (x) { err.textContent = x.message; btn.disabled = false; }
    });
  }
  let ultimoEmailAbierto = null;
  function abrir() {
    const estabaBloq = document.documentElement.classList.contains("bloqueado");
    document.documentElement.classList.remove("bloqueado");
    const el = document.getElementById("acceso"); if (el) el.remove();
    const em = (leer()?.email || "").toLowerCase();
    if (estabaBloq || ultimoEmailAbierto !== em) {
      ultimoEmailAbierto = em;
      try { window.dispatchEvent(new CustomEvent("pa-sesion", { detail: { email: em } })); } catch (_) {}
    }
  }

  // Revisa la sesión guardada: sin internet se respeta (si no falta crear clave inicial); con internet se renueva y se confirma el permiso
  const puedeEntrarOffline = () => !!(leer()?.refresh_token) && !(PERMISO === "puede_entrar" && leerEstadoClave()?.debe_crear === true);
  function mostrarCargandoAcceso() {
    if (!document.documentElement.classList.contains("bloqueado")) return;
    let el = document.getElementById("acceso");
    if (!el) { el = document.createElement("div"); el.id = "acceso"; document.body.appendChild(el); }
    if (!el.querySelector("form")) el.innerHTML = `<form><div class="m"><img src="${new URL("icono-192.png", BASE).href}" alt="" onerror="this.remove()">Pa'l Antojo</div><p>Verificando acceso…</p></form>`;
  }
  const conTiempo = (p, ms = 8000) => Promise.race([p, new Promise((_, mal) => setTimeout(() => mal(new Error("tiempo")), ms))]);
  async function revisar() {
    let s = leer();
    if (!s || !s.refresh_token) return bloquear();
    if (!navigator.onLine) return puedeEntrarOffline() ? abrir() : bloquear("Conéctate a internet para crear tu contraseña personal.");
    mostrarCargandoAcceso();
    try {
      s = await conTiempo(window.paRenovarSesion());
      if (!s) return bloquear();
      if (!await conTiempo(puedeEntrar(s))) { guardar(null); return bloquear("Este usuario ya no tiene permiso para entrar."); }
      await conTiempo(terminarEntrada(s, false));
    } catch (x) {
      // Si el servidor rechazó la sesión y no fue renovada por otra llamada en paralelo, vuelve a login
      if (x.rechazo) {
        const fresca = leer();
        if (!fresca || fresca.refresh_token === s?.refresh_token) {
          guardar(null); bloquear("La sesión venció. Vuelve a entrar.");
        }
      } else {
        if (puedeEntrarOffline()) abrir(); else bloquear("Conéctate a internet para crear tu contraseña personal.");
      }
    }
  }
  window.salirApp = () => {
    ultimoEmailAbierto = "";
    guardar(null);
    guardarEstadoClave(null);
    try { localStorage.removeItem("pa.rol"); } catch (_) {}
    try { window.dispatchEvent(new CustomEvent("pa-sesion", { detail: { email: "" } })); } catch (_) {}
    bloquear();
  };
  document.documentElement.classList.add("bloqueado");
  const inicio = () => { if (!navigator.onLine && puedeEntrarOffline()) abrir(); revisar(); };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", inicio); else inicio();
  setInterval(revisar, 30 * 60 * 1000);
  window.addEventListener("online", revisar);
})();
