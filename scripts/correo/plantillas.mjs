// Correos de las cuentas: asunto y diseño. Los envía un programa de Google (Codigo.gs) desde el Gmail de EquisDos, porque
// Firebase no deja cambiar el contenido del suyo. Tablas y estilos en línea porque los
// programas de correo no admiten otra cosa. %LINK% y %EMAIL% los rellena el programa.
const correo = ({ titulo, texto, boton, nota }) => `<div style="background-color:#f3f5f9;padding:28px 12px;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" align="center" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;margin:0 auto;background-color:#ffffff;border:1px solid #e3e8f0;border-radius:16px">
<tr><td align="center" style="padding:36px 28px 8px"><h1 style="margin:0;font-size:24px;line-height:1.25;color:#0f1a2b">${titulo}</h1></td></tr>
<tr><td align="center" style="padding:8px 28px 22px;font-size:16px;line-height:1.5;color:#4b5a70">${texto}</td></tr>
<tr><td align="center" style="padding:0 28px 24px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="#0f9d63" style="border-radius:12px"><a href="%LINK%" style="display:inline-block;padding:15px 34px;font-size:17px;font-weight:bold;color:#ffffff;text-decoration:none">${boton}</a></td></tr></table></td></tr>
<tr><td align="center" style="padding:0 28px 26px;font-size:13px;line-height:1.5;color:#7a879a">${nota}<br>Si el botón no funciona, <a href="%LINK%" style="color:#0f9d63">pulsa aquí</a>.</td></tr>
<tr><td align="center" style="padding:20px 28px 26px;border-top:1px solid #e3e8f0"><a href="https://equisdos.web.app"><img src="https://equisdos.web.app/logo-correo.png" width="130" alt="EquisDos" style="display:block;border:0;margin:0 auto"></a><p style="margin:6px 0 0;font-size:12px;color:#7a879a">Pronósticos de fútbol explicados · +18</p></td></tr>
</table></div>`;

export const PLANTILLAS = {
  VERIFY_EMAIL: { subject: 'Verifica tu dirección de correo electrónico de EquisDos', body: correo({
    titulo: 'Confirma tu correo', texto: 'Ya casi está. Pulsa el botón para confirmar que esta dirección es tuya y terminar de crear tu cuenta de EquisDos.',
    boton: 'Confirmar email', nota: 'Si no has creado una cuenta en EquisDos, ignora este mensaje.' }) },
  PASSWORD_RESET: { subject: 'Cambia tu contraseña de EquisDos', body: correo({
    titulo: 'Cambia tu contraseña', texto: 'Has pedido una contraseña nueva para tu cuenta <b>%EMAIL%</b>. Pulsa el botón para elegirla.',
    boton: 'Cambiar contraseña', nota: 'Si no lo has pedido tú, ignora este mensaje: tu contraseña sigue siendo la misma.' }) },
  // Avisos al cliente: los lanza el administrador al contestar o dar acceso
  RESPUESTA: { subject: 'Te hemos contestado en EquisDos', body: correo({
    titulo: 'Tienes una respuesta', texto: 'Hemos contestado a tu mensaje. Entra en tu cuenta para leerlo y seguir la conversación.',
    boton: 'Ver la respuesta', nota: 'Contesta desde la web, no a este correo.' }) },
  ACCESO: { subject: 'Ya tienes acceso a EquisDos', body: correo({
    titulo: 'Ya puedes entrar', texto: 'Hemos activado el acceso de tu cuenta. Entra con tu correo y tu contraseña para ver los pronósticos.',
    boton: 'Entrar en EquisDos', nota: 'Si tienes alguna duda, escríbenos desde tu cuenta en la web.' }) },
};
