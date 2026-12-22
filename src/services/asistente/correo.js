const { transporter, encabezadoLogo, LOGO_HEADER_ATTACHMENT, COLOR_ENCABEZADO_AZUL } = require('../email');

function esc(valor) {
  return String(valor == null ? '' : valor).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// Enlace de activación del asistente. Va SOLO al correo registrado en Maestro_Usuarios.
async function enviarEnlaceActivacion({ email, nombre, enlace, minutos }) {
  const html = `
  <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1f2937">
    ${encabezadoLogo(COLOR_ENCABEZADO_AZUL || '#1B2A5E')}
    <div style="padding:24px">
      <p>Hola, ${esc(nombre)}:</p>
      <p>Usted pidió activar a <strong>Logy, el asistente de la plataforma Logyser</strong> en su navegador.</p>
      <p style="text-align:center;margin:28px 0">
        <a href="${esc(enlace)}" style="background:#1B2A5E;color:#fff;padding:12px 22px;border-radius:6px;text-decoration:none;font-weight:bold">Activar Logy</a>
      </p>
      <p style="font-size:13px;color:#4b5563">El enlace sirve una sola vez y vence en ${Number(minutos)} minutos. Ábralo en el mismo navegador donde usa la plataforma.</p>
      <p style="font-size:13px;color:#4b5563">Si usted no lo pidió, ignore este correo: nadie podrá entrar sin abrir este enlace. No lo reenvíe.</p>
    </div>
  </div>`;
  await transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER || 'asistente@logyser.local',
    to: email,
    subject: 'Activación de Logy, el asistente de la plataforma Logyser',
    html,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

// Aviso interno de gasto del asistente (80 % y 100 % del tope). `html` lo arma gasto.js con cifras, sin datos personales.
async function enviarAlertaGasto({ para, asunto, html }) {
  await transporter.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER || 'asistente@logyser.local',
    to: para.join(', '),
    subject: asunto,
    html: `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#1f2937">
      ${encabezadoLogo(COLOR_ENCABEZADO_AZUL || '#1B2A5E')}<div style="padding:24px">${html}</div></div>`,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

module.exports = { enviarEnlaceActivacion, enviarAlertaGasto };
