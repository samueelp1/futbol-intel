// Programa de Google (script.google.com) que envía los correos de EquisDos con su diseño.
// Solo escribe a direcciones que ya tienen cuenta en la web, y solo los correos de PLANTILLAS.
var PROYECTO = 'football-intel-c1245';
var ADMIN = '9i9OUrh7GFXQS3Btkt7tegYiE472'; // la misma cuenta que en firestore.rules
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

/** De quién es la sesión: Google comprueba que el token es auténtico. */
function cuenta_(token) { return google_('accounts:lookup?key=' + CLAVE_WEB, { idToken: String(token) }, false).users[0]; }

function enviar_(tipo, correo) {
  var link = google_('projects/' + PROYECTO + '/accounts:sendOobCode', { requestType: tipo, email: correo, returnOobLink: true }, true).oobLink;
  if (!link) return; // no hay ninguna cuenta con ese correo: no se envía nada ni se dice
  if (!/[?&]lang=/.test(link)) link += '&lang=es';
  mandar_(tipo, correo, link);
}

function mandar_(tipo, correo, link) {
  var seguro = function (t) { return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  var p = PLANTILLAS[tipo];
  MailApp.sendEmail({
    to: correo, name: 'EquisDos', subject: p.subject,
    htmlBody: p.body.split('%LINK%').join(seguro(link)).split('%EMAIL%').join(seguro(correo)),
    body: p.subject + ':\n\n' + link + '\n\nEquisDos'
  });
}

/** La web llama aquí. Si algo falla, la propia web usa el correo normal de Firebase. */
function doPost(e) {
  var r;
  try {
    var d = JSON.parse(e.postData.contents), tipo = d.tipo, correo;
    if (tipo === 'VERIFY_EMAIL') {
      var u = cuenta_(d.token); // demuestra que la cuenta es suya
      if (u.emailVerified) return salida_({ ok: true });
      correo = u.email;
    } else if (tipo === 'PASSWORD_RESET') correo = String(d.correo || '').trim().toLowerCase();
    else if (tipo === 'RESPUESTA' || tipo === 'ACCESO') {
      if (cuenta_(d.token).localId !== ADMIN) throw new Error('solo el administrador');
      var c0 = google_('projects/' + PROYECTO + '/accounts:lookup', { localId: [String(d.uid)] }, true).users;
      if (!c0) throw new Error('cuenta borrada');
      correo = c0[0].email; // la dirección sale de su cuenta, no de lo que mande la web
    } else throw new Error('tipo');
    if (!/^[^\s@,;<>]{1,64}@[^\s@,;<>]{1,190}$/.test(correo)) throw new Error('correo');
    var c = CacheService.getScriptCache(), k = tipo + correo;
    if (c.get('r' + k)) return salida_({ ok: false, espera: true }); // uno por minuto; avisos de respuesta, uno cada 10
    var n = Number(c.get('n' + k) || 0);
    if (n >= (tipo === 'RESPUESTA' ? 20 : 5)) throw new Error('demasiados');
    c.put('r' + k, '1', tipo === 'RESPUESTA' ? 600 : 60); c.put('n' + k, String(n + 1), 21600);
    if (tipo === 'RESPUESTA' || tipo === 'ACCESO') mandar_(tipo, correo, 'https://equisdos.web.app/#/' + (tipo === 'ACCESO' ? '' : 'cuenta'));
    else enviar_(tipo, correo);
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
