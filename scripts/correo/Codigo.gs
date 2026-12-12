// Programa de Google (script.google.com) que envía los correos de EquisDos con su diseño.
// Solo escribe a direcciones que ya tienen cuenta en la web, y solo estos dos correos.
var PROYECTO = 'football-intel-c1245';
var CLAVE_WEB = '__CLAVE_WEB__'; // la de la página: es pública, solo identifica el proyecto
var PLANTILLAS = __PLANTILLAS__;

function google_(url, cuerpo, conPermiso) {
  var r = UrlFetchApp.fetch('https://identitytoolkit.googleapis.com/v1/' + url, {
    method: 'post', contentType: 'application/json', payload: JSON.stringify(cuerpo), muteHttpExceptions: true,
    headers: conPermiso ? { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': PROYECTO } : {}
  });
  var d = JSON.parse(r.getContentText());
  if (r.getResponseCode() !== 200) throw new Error((d.error && d.error.message) || 'error de Google');
  return d;
}

function enviar_(tipo, correo) {
  var link = google_('projects/' + PROYECTO + '/accounts:sendOobCode', { requestType: tipo, email: correo, returnOobLink: true }, true).oobLink;
  if (!link) return; // no hay ninguna cuenta con ese correo: no se envía nada ni se dice
  if (!/[?&]lang=/.test(link)) link += '&lang=es';
  var seguro = function (t) { return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  var p = PLANTILLAS[tipo];
  MailApp.sendEmail({
    to: correo, name: 'EquisDos', subject: p.subject,
    htmlBody: p.body.split('%LINK%').join(seguro(link)).split('%EMAIL%').join(seguro(correo)),
    body: p.subject + ':\n\n' + link + '\n\nSi no lo has pedido tú, ignora este mensaje.\n\nEquisDos'
  });
}

/** La web llama aquí. Si algo falla, la propia web usa el correo normal de Firebase. */
function doPost(e) {
  var r;
  try {
    var d = JSON.parse(e.postData.contents), tipo = d.tipo, correo;
    if (tipo === 'VERIFY_EMAIL') {
      var u = google_('accounts:lookup?key=' + CLAVE_WEB, { idToken: String(d.token) }, false).users[0]; // demuestra que la cuenta es suya
      if (u.emailVerified) return salida_({ ok: true });
      correo = u.email;
    } else if (tipo === 'PASSWORD_RESET') correo = String(d.correo || '').trim().toLowerCase();
    else throw new Error('tipo');
    if (!/^[^\s@,;<>]{1,64}@[^\s@,;<>]{1,190}$/.test(correo)) throw new Error('correo');
    var c = CacheService.getScriptCache(), k = tipo + correo;
    if (c.get('r' + k)) return salida_({ ok: false, espera: true }); // uno por minuto
    var n = Number(c.get('n' + k) || 0);
    if (n >= 5) throw new Error('demasiados');
    c.put('r' + k, '1', 60); c.put('n' + k, String(n + 1), 21600);
    enviar_(tipo, correo);
    r = { ok: true };
  } catch (err) {
    console.error(String(err));
    r = { ok: false };
  }
  return salida_(r);
}
function salida_(r) { return ContentService.createTextOutput(JSON.stringify(r)).setMimeType(ContentService.MimeType.JSON); }

/** Pulsa «Ejecutar» con esta función elegida: pide los permisos y te manda un correo de muestra. */
function probar() {
  try { google_('projects/' + PROYECTO + '/accounts:sendOobCode', { requestType: 'PASSWORD_RESET', email: 'no-existe-prueba@equisdos.invalid', returnOobLink: true }, true); }
  catch (e) { if (!/EMAIL_NOT_FOUND|USER_NOT_FOUND/.test(String(e))) throw e; }
  var yo = Session.getEffectiveUser().getEmail(), p = PLANTILLAS.VERIFY_EMAIL;
  MailApp.sendEmail({ to: yo, name: 'EquisDos', subject: p.subject, htmlBody: p.body.split('%LINK%').join('https://equisdos.web.app'), body: 'Muestra' });
  console.log('TODO BIEN: muestra enviada a ' + yo);
}
