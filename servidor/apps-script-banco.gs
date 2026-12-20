// Pa'l Antojo · Plantilla de referencia para Google Apps Script (100% gratis)
// Nota: desde Caja › Banco › "Verificación automática por Gmail (Gratis)" puedes copiar
// este mismo código ya con tu URL y clave secreta real rellenadas.
//
// Pasos:
// 1. Abre https://script.google.com con el Gmail donde llegan los correos del banco.
// 2. Crea un "Proyecto nuevo", borra lo que trae y pega el código copiado desde Caja.
// 3. Guarda (Ctrl+S), selecciona la función "instalarActivadorCadaMinuto" y pulsa "Ejecutar".
// 4. Acepta los permisos de Gmail y listo: revisará cada 1 minuto automáticamente.

const WEBHOOK_URL = "https://palantojo.piramide.com.ve/api/banco/correo";
const BANCO_SECRET = "PEGA_AQUI_TU_CLAVE_SECRETA";
const ETIQUETA_PROCESADO = "PalAntojoProcesado";
const BUSQUEDA = 'newer_than:2d ("pago movil" OR "pago móvil" OR "pagomovil" OR "bdvenlinea" OR "bancodevenezuela" OR "bancamiga" OR "p2p" OR "p2c") -label:' + ETIQUETA_PROCESADO;

function obtenerEtiqueta_() {
  return GmailApp.getUserLabelByName(ETIQUETA_PROCESADO) || GmailApp.createLabel(ETIQUETA_PROCESADO);
}

function leerProcesados_() {
  try {
    const raw = PropertiesService.getScriptProperties().getProperty("pa_msg_ids") || "[]";
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch (e) {
    return [];
  }
}

function guardarProcesados_(lista) {
  const recorte = lista.slice(-300);
  PropertiesService.getScriptProperties().setProperty("pa_msg_ids", JSON.stringify(recorte));
}

function revisarCorreosPagoMovil() {
  const etiqueta = obtenerEtiqueta_();
  const threads = GmailApp.search(BUSQUEDA, 0, 25);
  if (!threads.length) return;

  const vistosArr = leerProcesados_();
  const vistos = {};
  vistosArr.forEach(function (id) { vistos[id] = true; });

  const correos = [];
  const hilosAfectados = [];

  threads.forEach(function (thread) {
    let tieneNuevos = false;
    thread.getMessages().forEach(function (msg) {
      const id = msg.getId();
      if (vistos[id]) return;
      tieneNuevos = true;
      const cuerpoPlano = (msg.getPlainBody() || "").trim();
      const cuerpo = cuerpoPlano || (msg.getBody() || "");
      correos.push({
        msgId: id,
        remitente: msg.getFrom() || "",
        asunto: msg.getSubject() || "",
        cuerpo: cuerpo.slice(0, 8000),
        fecha: msg.getDate() ? msg.getDate().toISOString() : "",
      });
    });
    if (tieneNuevos) hilosAfectados.push(thread);
  });

  if (!correos.length) {
    threads.forEach(function (t) { t.addLabel(etiqueta); });
    return;
  }

  for (let i = 0; i < correos.length; i += 20) {
    const lote = correos.slice(i, i + 20);
    const resp = UrlFetchApp.fetch(WEBHOOK_URL, {
      method: "post",
      contentType: "application/json",
      headers: { "X-Banco-Secret": BANCO_SECRET },
      payload: JSON.stringify({ correos: lote }),
      muteHttpExceptions: true,
    });
    const code = resp.getResponseCode();
    if (code < 200 || code >= 300) {
      Logger.log("Error enviando a Pa'l Antojo (" + code + "): " + resp.getContentText());
      return;
    }
    const json = JSON.parse(resp.getContentText() || "{}");
    if (!json.ok) {
      Logger.log("Respuesta inválida de Pa'l Antojo: " + resp.getContentText());
      return;
    }
    lote.forEach(function (c) {
      if (!vistos[c.msgId]) {
        vistos[c.msgId] = true;
        vistosArr.push(c.msgId);
      }
    });
  }

  guardarProcesados_(vistosArr);
  hilosAfectados.forEach(function (t) { t.addLabel(etiqueta); });
  Logger.log("Procesados " + correos.length + " correo(s) en Pa'l Antojo.");
}

function instalarActivadorCadaMinuto() {
  ScriptApp.getProjectTriggers().forEach(function (tr) {
    if (tr.getHandlerFunction() === "revisarCorreosPagoMovil") {
      ScriptApp.deleteTrigger(tr);
    }
  });
  ScriptApp.newTrigger("revisarCorreosPagoMovil").timeBased().everyMinutes(1).create();
  revisarCorreosPagoMovil();
  Logger.log("Listo: activador instalado cada 1 minuto.");
}
