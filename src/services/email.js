const nodemailer = require('nodemailer');
const path = require('path');
const pool = require('./db');

const authConfig = process.env.SMTP_USER
  ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' }
  : undefined;

const transporter = nodemailer.createTransport({
  host:   process.env.SMTP_HOST,
  port:   parseInt(process.env.SMTP_PORT) || 587,
  secure: process.env.SMTP_SECURE === 'true',
  auth:   authConfig,
  pool:   false, // Evita conexiones ociosas que Office 365 / servidores SMTP resetean con ECONNRESET
  connectionTimeout: 15000,
  greetingTimeout: 15000,
  socketTimeout: 30000,
});

// NOTIFICACIONES POR CORREO ACTIVAS
const NOTIFICACIONES_EMAIL_DESACTIVADAS = false;

// Interceptor global para limpiar la identificación del trabajador (ej. "12345678 ** NOMBRE")
// de los asuntos y cuerpos de los correos electrónicos antes de ser enviados.
const originalSendMail = transporter.sendMail.bind(transporter);
transporter.sendMail = function (mailOptions, callback) {
  if (NOTIFICACIONES_EMAIL_DESACTIVADAS) {
    const destino = mailOptions ? (mailOptions.to || mailOptions.envelope?.to) : 'desconocido';
    const asunto = mailOptions ? mailOptions.subject : '';
    console.log(`[email] [PRUEBAS] Notificaciones desactivadas temporalmente. Envío omitido hacia: "${destino}" | Asunto: "${asunto}"`);
    const mockResult = {
      messageId: `mock-test-disabled-${Date.now()}`,
      response: '250 Mock email delivery disabled for testing'
    };
    if (typeof callback === 'function') {
      return callback(null, mockResult);
    }
    return Promise.resolve(mockResult);
  }

  if (mailOptions) {
    const cleanRegex = /\b\d{5,15}\s+\*\*\s+([^<\r\n]+)\b/g;
    if (typeof mailOptions.subject === 'string') {
      mailOptions.subject = mailOptions.subject.replace(cleanRegex, '$1');
    }
    if (typeof mailOptions.html === 'string') {
      mailOptions.html = mailOptions.html.replace(cleanRegex, '$1');
      if (mailOptions.html.includes(`cid:${LOGO_HEADER_CID}`)) {
        const atts = Array.isArray(mailOptions.attachments) ? mailOptions.attachments : [];
        if (!atts.some(a => a && a.cid === LOGO_HEADER_CID)) {
          mailOptions.attachments = [...atts, LOGO_HEADER_ATTACHMENT];
        }
      }
    }
    if (typeof mailOptions.text === 'string') {
      mailOptions.text = mailOptions.text.replace(cleanRegex, '$1');
    }
  }
  return originalSendMail(mailOptions, callback);
};

const EMAIL_FROM = process.env.EMAIL_FROM || 'noreply@logyser.com';

// Encabezado compacto de color con logo incrustado (CID). Se usa en tabla con
// bgcolor y tamaños fijos porque Outlook de escritorio ignora el CSS de imágenes remotas.
const LOGO_HEADER_CID = 'logo-logyser-header';
const LOGO_HEADER_ATTACHMENT = {
  filename: 'logo-logyser.png',
  path: path.join(__dirname, '../assets/email/logo-logyser-header.png'),
  cid: LOGO_HEADER_CID,
  contentDisposition: 'inline',
};
// Azul corporativo del encabezado de las notificaciones de Traslados y Cesantías.
// Azul corporativo oficial (igual a --primary de theme-tokens.css). Antes era #1B2A5E.
const COLOR_ENCABEZADO_AZUL = '#000b59';

function encabezadoLogo(color) {
  return `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${color}" style="background-color:${color};border-collapse:collapse">
        <tr>
          <td align="center" bgcolor="${color}" style="background-color:${color};padding:10px 24px;line-height:0;font-size:0">
            <img src="cid:${LOGO_HEADER_CID}" width="210" height="59" alt="LOG&amp;SER Apoyo Logístico y Operativo" style="display:block;width:210px;height:59px;border:0;-ms-interpolation-mode:bicubic">
          </td>
        </tr>
      </table>`;
}

const HEADER = encabezadoLogo(COLOR_ENCABEZADO_AZUL);

const FOOTER = `
  <div style="padding:14px 24px;background:#f8f9fb;font-size:.78rem;color:#aaa;text-align:center">
    Sistema de Gestión Documental — LOG&amp;SER S.A.S.
  </div>`;

const BASE_URL_CORREO = (process.env.BASE_URL || 'https://digital.logyser.com').replace(/\/+$/, '');

function botonEnlaceApp(ruta, texto = 'Abrir en LogyApp', baseUrl = null) {
  const base = (baseUrl || BASE_URL_CORREO).replace(/\/+$/, '');
  const url = `${base}${String(ruta || '/home').startsWith('/') ? ruta : '/' + ruta}`;
  return `
        <div style="text-align:center;margin:20px 0 6px;">
          <a href="${url}" target="_blank" rel="noopener"
             style="display:inline-block;background:${COLOR_ENCABEZADO_AZUL};color:#ffffff;text-decoration:none;padding:11px 24px;border-radius:8px;font-weight:700;font-size:13.5px;font-family:Arial,sans-serif;">
            ${texto} &rarr;
          </a>
        </div>
        <p style="text-align:center;font-size:11.5px;color:#64748b;margin:4px 0 0;">
          Si no tienes sesión iniciada, LogyApp te pedirá autenticarte y te llevará directo a esta vista.
        </p>`;
}

function formatFecha(val) {
  if (!val) return '';
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return '';
    try {
      return val.toLocaleDateString('es-CO', {
        timeZone: 'America/Bogota',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
      });
    } catch {
      const pad = n => String(n).padStart(2, '0');
      const d = pad(val.getDate());
      const m = pad(val.getMonth() + 1);
      const y = val.getFullYear();
      return `${d}/${m}/${y}`;
    }
  }

  const s = String(val).trim();
  if (!s) return '';

  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    const pad = n => String(n).padStart(2, '0');
    return `${pad(isoMatch[3])}/${pad(isoMatch[2])}/${isoMatch[1]}`;
  }

  const dmyMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
  if (dmyMatch) {
    const pad = n => String(n).padStart(2, '0');
    return `${pad(dmyMatch[1])}/${pad(dmyMatch[2])}/${dmyMatch[3]}`;
  }

  const parsed = new Date(s);
  if (!isNaN(parsed.getTime())) {
    try {
      return parsed.toLocaleDateString('es-CO', {
        timeZone: 'America/Bogota',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
      });
    } catch {
      const pad = n => String(n).padStart(2, '0');
      const d = pad(parsed.getDate());
      const m = pad(parsed.getMonth() + 1);
      const y = parsed.getFullYear();
      return `${d}/${m}/${y}`;
    }
  }

  return s;
}

function buildCC(emailUsuario) {
  return ['directorrh@logyser.com', 'gestor.nomina@logyser.com', 'admin@logyser.com', emailUsuario]
    .filter(Boolean).join(', ');
}

// Destinatarios de las notificaciones de Traslados: Config_Parametros
// (Modulo 'nomina', Seccion 'Traslados') — ver configTraslados.js.
function destinatariosTraslado(tipo, datos) {
  const { obtenerDestinatariosTraslado } = require('./configTraslados');
  return obtenerDestinatariosTraslado(tipo, datos);
}

async function notificarNuevoTraslado({ trabajador, identificacion, operacionOrigen, operacionDestino, direccionDestino, fechaTraslado, horaTraslado, usuario, emailUsuario, observaciones, cargo }) {
  const dest = await destinatariosTraslado('nuevo', { operacionDestino, cargo, emailRegistrador: emailUsuario });
  if (!dest.habilitado) { console.log('[notificarNuevoTraslado] Notificaciones de Traslados desactivadas por Config_Parametros.'); return false; }
  if (!dest.para.length && !dest.copia.length) { console.warn('[notificarNuevoTraslado] Sin destinatarios configurados.'); return false; }
  const asunto = `Nuevo traslado pendiente de revisión — ${trabajador}`;

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;background:#fff;border:1px solid #eee">
        <h2 style="color:#1a1a2e;margin-top:0">Nuevo traslado registrado</h2>
        <p style="color:#555">Se ha registrado un nuevo traslado que requiere revisión y validación.</p>
        <table style="width:100%;border-collapse:collapse;margin-top:16px;font-size:.93rem">
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888;width:40%">Trabajador</td><td style="padding:8px 12px;font-weight:bold">${trabajador}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Identificación</td><td style="padding:8px 12px">${identificacion}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Cargo</td><td style="padding:8px 12px">${cargo || '—'}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Operación origen</td><td style="padding:8px 12px">${operacionOrigen || '—'}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Operación destino</td><td style="padding:8px 12px;font-weight:bold;color:#1a5fa8">${operacionDestino}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Dirección destino</td><td style="padding:8px 12px">${direccionDestino || '—'}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Fecha de traslado</td><td style="padding:8px 12px">${formatFecha(fechaTraslado)}${horaTraslado ? ' — ' + horaTraslado : ''}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Registrado por</td><td style="padding:8px 12px">${usuario}</td></tr>
          ${observaciones ? `<tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888;vertical-align:top">Observaciones</td><td style="padding:8px 12px">${observaciones}</td></tr>` : ''}
        </table>
        <div style="margin-top:24px;padding:12px 16px;background:#fffbea;border-left:4px solid #f0d060;color:#7a6000;font-size:.88rem">
          Estado: <strong>Pendiente de revisión</strong>
        </div>
        ${botonEnlaceApp('/nomina?tab=traslados', 'Ver traslados en LogyApp')}
      </div>
      ${FOOTER}
    </div>`;

  await transporter.sendMail({
    from:    `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to:      (dest.para.length ? dest.para : dest.copia).join(', '),
    cc:      dest.para.length && dest.copia.length ? dest.copia.join(', ') : undefined,
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
  return true;
}

// El trabajador siempre recibe su enlace de firma. Las copias (Config_Parametros)
// solo se envían si las notificaciones de Traslados están habilitadas.
async function notificarFirmaTrabajador({ email, nombreCorto, operacionDestino, direccionDestino, fechaTraslado, horaTraslado, urlFirma, emailUsuario, cargo }) {
  const asunto = 'Documento de traslado laboral pendiente de firma — LOG&SER';

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
      <div style="border-radius:8px 8px 0 0;overflow:hidden">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      </div>
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${nombreCorto}</h2>
        <p style="color:#555;margin:0 0 24px;font-size:.95rem;line-height:1.6">
          Le informamos que tiene un <strong>documento de traslado laboral</strong> pendiente de su firma digital.
          Por favor revise los detalles y firme a la brevedad.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.9rem;margin-bottom:28px">
          <tr>
            <td style="background:#f8f9fb;padding:10px 14px;color:#888;width:40%">Operación destino</td>
            <td style="background:#f8f9fb;padding:10px 14px;font-weight:700;color:#1a1a2e">${operacionDestino}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;color:#888;border-top:1px solid #f0f0f0">Dirección</td>
            <td style="padding:10px 14px;border-top:1px solid #f0f0f0">${direccionDestino || '—'}</td>
          </tr>
          <tr>
            <td style="background:#f8f9fb;padding:10px 14px;color:#888;border-top:1px solid #f0f0f0">Fecha de traslado</td>
            <td style="background:#f8f9fb;padding:10px 14px;border-top:1px solid #f0f0f0">${formatFecha(fechaTraslado)}${horaTraslado ? ' — ' + horaTraslado : ''}</td>
          </tr>
        </table>
        <div style="text-align:center;margin-bottom:28px">
          <a href="${urlFirma}"
             style="display:inline-block;background:#e67e22;color:#fff;text-decoration:none;
                    padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700;letter-spacing:.3px">
            ✍️ Firmar documento ahora
          </a>
        </div>
        <div style="background:#fffbea;border-left:4px solid #f0d060;padding:12px 16px;border-radius:0 4px 4px 0;font-size:.83rem;color:#7a6000;margin-bottom:24px">
          ⚠️ Este enlace tiene una validez de <strong>48 horas</strong>. Si no puede acceder, comuníquese con su coordinador.
        </div>
        <p style="color:#aaa;font-size:.78rem;margin:0;line-height:1.6">
          Si el botón no funciona, copie y pegue este enlace en su navegador:<br>
          <span style="color:#1a5fa8;word-break:break-all">${urlFirma}</span>
        </p>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S. · NIT 900.318.733-1
      </p>
    </div>`;

  const dest = await destinatariosTraslado('firma', { operacionDestino, cargo, emailRegistrador: emailUsuario });
  const ccFirma = dest.copia.filter(c => c.toLowerCase() !== String(email || '').trim().toLowerCase());

  await transporter.sendMail({
    from:    `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to:      email,
    cc:      ccFirma.length ? ccFirma.join(', ') : undefined,
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

// ── Notificación de firma de Acta de Entrega ─────────────────────────────────

async function notificarActaFirma({ email, nombreTrabajador, categoria, urlFirma }) {
  const asunto = `Acta de entrega pendiente de firma — ${categoria}`;

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo('#e67e22')}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${nombreTrabajador}</h2>
        <p style="color:#555;margin:0 0 24px;font-size:.95rem;line-height:1.6">
          Le informamos que tiene un <strong>Acta de entrega de ${categoria}</strong> pendiente de su firma digital.
          Por favor revise los detalles y firme a la brevedad.
        </p>
        <div style="text-align:center;margin-bottom:28px">
          <a href="${urlFirma}"
             style="display:inline-block;background:#e67e22;color:#fff;text-decoration:none;
                    padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700;letter-spacing:.3px">
            ✍️ Firmar Acta de Entrega
          </a>
        </div>
        <div style="background:#fffbea;border-left:4px solid #f0d060;padding:12px 16px;border-radius:0 4px 4px 0;font-size:.83rem;color:#7a6000;margin-bottom:24px">
          ⚠️ Este enlace tiene una validez de <strong>48 horas</strong>.
        </div>
        <p style="color:#aaa;font-size:.78rem;margin:0;line-height:1.6">
          Si el botón no funciona, copie y pegue este enlace en su navegador:<br>
          <span style="color:#1a5fa8;word-break:break-all">${urlFirma}</span>
        </p>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S. · NIT 900.318.733-1
      </p>
    </div>`;

  await transporter.sendMail({
    from:    `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to:      email,
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

// ── Notificación de Dotación de Ley (tallas registradas) ──────────────────────

async function notificarDotacionLey({ email, nombreTrabajador, tallas = {} }) {
  const asunto = 'Entrega de Dotación de Ley — Verifica tus tallas registradas';

  const filaTalla = (label, val) => val
    ? `<tr><td style="padding:6px 10px;color:#777;font-size:.85rem">${label}</td><td style="padding:6px 10px;font-weight:700;color:#1a1a2e;font-size:.85rem">${val}</td></tr>`
    : '';

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:32px 28px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${nombreTrabajador}</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.95rem;line-height:1.6">
          Te informamos que en el mes actual te será entregada la <strong>dotación de ley</strong>,
          con las siguientes tallas registradas en nuestro sistema:
        </p>
        <table style="width:100%;border-collapse:collapse;margin-bottom:24px;background:#f8f9fb;border-radius:8px;overflow:hidden">
          ${filaTalla('Pantalón', tallas.pantalon)}
          ${filaTalla('Botas', tallas.botas)}
          ${filaTalla('Camisa / Camiseta', tallas.camiseta)}
          ${filaTalla('Número de Buzo', tallas.numero)}
        </table>
        <p style="color:#555;margin:0 0 20px;font-size:.9rem;line-height:1.6">
          Si alguna talla no corresponde, o si deseas actualizar tus datos bancarios y de contacto
          (celular y correo electrónico), por favor ingresa al siguiente enlace para modificarlos:
        </p>
        <div style="text-align:center;margin-bottom:8px">
          <a href="https://digital.logyser.com/actualizardatos"
             style="display:inline-block;background:#e67e22;color:#fff;text-decoration:none;
                    padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700;letter-spacing:.3px">
            Actualizar mis datos
          </a>
        </div>
      </div>
      ${FOOTER}
    </div>`;

  await transporter.sendMail({
    from:    `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to:      email,
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function notificarDocumentoGenerado({ nombreTrabajador, operacionDestino, direccionDestino, fechaTraslado, horaTraslado, urlDoc, emailUsuario, cargo }) {
  const dest = await destinatariosTraslado('documento', { operacionDestino, cargo, emailRegistrador: emailUsuario });
  if (!dest.habilitado) { console.log('[notificarDocumentoGenerado] Notificaciones de Traslados desactivadas por Config_Parametros.'); return false; }
  if (!dest.para.length && !dest.copia.length) { console.warn('[notificarDocumentoGenerado] Sin destinatarios configurados.'); return false; }
  const asunto = `Traslado firmado y completado — ${nombreTrabajador}`;

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;background:#fff;border:1px solid #eee">
        <div style="display:inline-block;background:#eafaf1;border:1px solid #6dcf9e;border-radius:6px;padding:8px 16px;margin-bottom:20px">
          <span style="color:#1a7a4a;font-weight:700;font-size:.9rem">✅ Proceso completado</span>
        </div>
        <h2 style="color:#1a1a2e;margin:0 0 8px">Traslado firmado exitosamente</h2>
        <p style="color:#555;margin:0 0 20px;line-height:1.6">
          El trabajador ha firmado el documento de traslado. El proceso ha concluido satisfactoriamente.
          El documento ya se encuentra disponible en la <strong>carpeta digital del empleado</strong>.
          Solo queda que el trabajador se presente en la hora y lugar indicado.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.93rem;margin-bottom:24px">
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888;width:40%">Trabajador</td><td style="padding:8px 12px;font-weight:bold">${nombreTrabajador}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Cargo</td><td style="padding:8px 12px">${cargo || '—'}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Operación destino</td><td style="padding:8px 12px;font-weight:bold;color:#1a5fa8">${operacionDestino}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Dirección</td><td style="padding:8px 12px">${direccionDestino || '—'}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Fecha de presentación</td><td style="padding:8px 12px;font-weight:bold">${formatFecha(fechaTraslado)}${horaTraslado ? ' — ' + horaTraslado : ''}</td></tr>
        </table>
        <div style="text-align:center;margin-bottom:20px">
          <a href="${urlDoc}"
             style="display:inline-block;background:#1a1a2e;color:#fff;text-decoration:none;
                    padding:12px 32px;border-radius:7px;font-size:.95rem;font-weight:700">
            📄 Ver documento firmado
          </a>
        </div>
        <div style="background:#eaf3ff;border-left:4px solid #7ab3f0;padding:12px 16px;border-radius:0 4px 4px 0;font-size:.83rem;color:#1a5fa8">
          El documento PDF firmado está disponible en la carpeta digital del empleado en TalentHub.
        </div>
      </div>
      ${FOOTER}
    </div>`;

  await transporter.sendMail({
    from:    `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to:      (dest.para.length ? dest.para : dest.copia).join(', '),
    cc:      dest.para.length && dest.copia.length ? dest.copia.join(', ') : undefined,
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
  return true;
}

// ── Notificación de retiro ───────────────────────────────────────────────────

// Para, Copia, cargos con copia adicional e interruptor de envío se configuran en
// Config_Parametros (Modulo 'nomina', Seccion 'Retiros') — ver
// obtenerDestinatariosNotificacionRetiro en configRetiro.js.

// Roles que la lógica de "responsables por Operación/Regional" ya cubre —
// si quien registra el retiro tiene uno de estos roles, no se le duplica
// la notificación (ya va a quedar en el CC por la búsqueda de responsables).
const ROLES_YA_CUBIERTOS_RESPONSABLES = ['Auxiliar', 'AuxInv', 'Coordinador', 'AuxiliarR', 'AuxiliarRSst', 'CoordinadorR'];

// Diferencia en días (hoy en Bogotá − fecha de retiro). fechaRetiro puede ser
// 'YYYY-MM-DD' (string, tal como llega del formulario) o un Date (columna DB).
function diasDesdeRetiro(fechaRetiro) {
  if (!fechaRetiro) return null;
  const str = fechaRetiro instanceof Date
    ? `${fechaRetiro.getFullYear()}-${String(fechaRetiro.getMonth() + 1).padStart(2, '0')}-${String(fechaRetiro.getDate()).padStart(2, '0')}`
    : String(fechaRetiro).slice(0, 10);
  const [y, m, d] = str.split('-').map(Number);
  if (!y || !m || !d) return null;
  const fr = new Date(y, m - 1, d);
  const hoyBogota = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota' }));
  const hoyLocal = new Date(hoyBogota.getFullYear(), hoyBogota.getMonth(), hoyBogota.getDate());
  return Math.round((hoyLocal - fr) / 86400000);
}

// Devuelve true si el correo se envió (false si las notificaciones de Retiros
// están desactivadas o no hay destinatarios).
// Fecha (Date de MySQL o 'YYYY-MM-DD') → { y, m, d } en calendario local.
function partesFecha(valor) {
  if (!valor) return null;
  const str = valor instanceof Date
    ? `${valor.getFullYear()}-${String(valor.getMonth() + 1).padStart(2, '0')}-${String(valor.getDate()).padStart(2, '0')}`
    : String(valor).slice(0, 10);
  const [y, m, d] = str.split('-').map(Number);
  return y && m && d ? { y, m, d } : null;
}

// Tiempo en la empresa entre la fecha de ingreso y la de retiro, en años,
// meses y días calendario, contando ambos días (ej.: 01/10/2026 → 15/10/2026 =
// 15 días; 01/03/2024 → 15/10/2026 = 2 años, 7 meses y 15 días).
// Se suman meses completos a la fecha de ingreso (si el día no existe en ese mes,
// se usa el último día del mes) y luego se cuentan los días restantes.
function calcularAntiguedad(fechaIngreso, fechaRetiro) {
  const ini = partesFecha(fechaIngreso);
  const fin = partesFecha(fechaRetiro);
  if (!ini || !fin) return null;
  const inicio = new Date(ini.y, ini.m - 1, ini.d);
  const retiro = new Date(fin.y, fin.m - 1, fin.d);
  if (retiro < inicio) return null;
  // Se cuenta también el día de ingreso: el periodo termina al final del día de retiro.
  const final = new Date(fin.y, fin.m - 1, fin.d + 1);

  const sumarMeses = n => {
    const y = ini.y + Math.floor((ini.m - 1 + n) / 12);
    const m = (ini.m - 1 + n) % 12;
    const ultimoDia = new Date(y, m + 1, 0).getDate();
    return new Date(y, m, Math.min(ini.d, ultimoDia));
  };

  let totalMeses = (final.getFullYear() - ini.y) * 12 + (final.getMonth() + 1 - ini.m);
  if (sumarMeses(totalMeses) > final) totalMeses -= 1;
  const dias = Math.round((final - sumarMeses(totalMeses)) / 86400000);
  return { anios: Math.floor(totalMeses / 12), meses: totalMeses % 12, dias };
}

function textoAntiguedad(a) {
  if (!a) return '—';
  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  const partes = [];
  if (a.anios) partes.push(plural(a.anios, 'año', 'años'));
  if (a.meses) partes.push(plural(a.meses, 'mes', 'meses'));
  if (a.dias || !partes.length) partes.push(plural(a.dias, 'día', 'días'));
  return partes.length > 1 ? `${partes.slice(0, -1).join(', ')} y ${partes[partes.length - 1]}` : partes[0];
}

async function notificarRetiro({
  trabajador, identificacion, cargo, operacion,
  fechaIngreso, fechaRetiro, motivoRetiro, registradoPor, emailRegistrador,
  rolRegistrador,
  // Retiro marcado por Jurídica desde LogySign (documentos TCR, TCRP, TCRPOL)
  origenJuridica = false, programado = false, aplicadoProgramado = false, anterior = null,
  // Retiro deshecho porque se eliminó en LogySign el documento que lo marcó
  revertido = false, restaurado = null,
}) {
  const { obtenerDestinatariosNotificacionRetiro, obtenerFechaIngresoReciente } = require('./configRetiro');
  const { habilitado, para, copia } = await obtenerDestinatariosNotificacionRetiro({ operacion, cargo });
  // Vinculación más reciente (el trabajador pudo tener ingresos anteriores).
  fechaIngreso = await obtenerFechaIngresoReciente(identificacion, fechaRetiro, fechaIngreso);
  if (!habilitado) {
    console.log('[notificarRetiro] Notificaciones de Retiros desactivadas por Config_Parametros.');
    return false;
  }

  const notificarAlRegistrador = emailRegistrador && !ROLES_YA_CUBIERTOS_RESPONSABLES.includes(rolRegistrador);
  const enPara = new Set(para.map(c => c.toLowerCase()));
  const ccLista = [...copia, notificarAlRegistrador ? emailRegistrador : null]
    .filter(Boolean)
    .filter((c, i, arr) => !enPara.has(c.toLowerCase()) && arr.findIndex(x => x.toLowerCase() === c.toLowerCase()) === i);
  if (!para.length && !ccLista.length) {
    console.warn('[notificarRetiro] Sin destinatarios configurados en Config_Parametros; no se envía el correo.');
    return false;
  }
  const cc = ccLista.join(', ');

  const asunto = revertido
    ? `Retiro anulado — ${trabajador}`
    : programado
    ? `Retiro programado por Jurídica — ${trabajador}`
    : origenJuridica ? `Retiro de personal (Jurídica) — ${trabajador}` : `Retiro de personal — ${trabajador}`;

  // Aviso de oportunidad: mide al área que reporta el retiro; no aplica cuando lo marca Jurídica.
  const dias = origenJuridica ? null : diasDesdeRetiro(fechaRetiro);
  const enTiempo = dias !== null && dias <= 3;
  const avisoOportunidad = dias === null ? '' : `
    <div style="margin-top:14px;padding:11px 16px;border-radius:4px;font-size:.88rem;
                background:${enTiempo ? '#eafaf1' : '#fdf0f0'};
                border-left:4px solid ${enTiempo ? '#27ae60' : '#c0392b'};
                color:${enTiempo ? '#1e7e45' : '#7b241c'}">
      ${enTiempo
        ? `&#10003; Notificado ${dias} día(s) después de la fecha de retiro — dentro del tiempo establecido.`
        : `&#9888; Notificado ${dias} día(s) después de la fecha de retiro — fuera del tiempo establecido (más de 3 días), punto a mejorar en la oportunidad del reporte.`}
    </div>`;

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo('#c0392b')}
      <div style="padding:24px;background:#fff;border:1px solid #eee">

        <div style="display:inline-block;background:#fdf0f0;border:1px solid #f5c6c6;
                    border-radius:6px;padding:6px 16px;margin-bottom:18px">
          <span style="color:#c0392b;font-weight:bold;font-size:.88rem">
            &#9679; RETIRO DE PERSONAL
          </span>
        </div>

        <h2 style="color:#1a1a2e;margin:0 0 6px">${revertido ? 'Retiro anulado' : programado ? 'Retiro programado por Jurídica' : origenJuridica ? 'Jurídica marcó el retiro' : 'Retiro registrado en el sistema'}</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.92rem;line-height:1.5">
          ${revertido
            ? 'Se eliminó en LogySign el documento de terminación con el que se había marcado este retiro, así que el retiro se deshizo y la vinculación volvió a como estaba antes. La asistencia se ajusta automáticamente. Estos eran los datos del retiro anulado:'
            : programado
            ? `El área Jurídica confirmó el retiro de este colaborador con fecha <strong>${formatFecha(fechaRetiro)}</strong>. El Estado pasará a Retirado automáticamente ese día; mientras tanto sigue Activo.`
            : aplicadoProgramado
              ? 'Hoy se cumplió la fecha de retiro que confirmó el área Jurídica y el colaborador pasó a Retirado.'
              : origenJuridica
                ? 'El área Jurídica marcó el retiro de este colaborador al cargar el documento de terminación. A continuación los datos del proceso:'
                : 'Se ha registrado la novedad de retiro de un colaborador. A continuación los datos del proceso:'}
        </p>
        ${revertido && restaurado && (restaurado.fechaRetiro || (restaurado.motivo && restaurado.motivo !== 'SI')) ? `
        <div style="margin:0 0 18px;padding:11px 16px;background:#fff6e6;border-left:4px solid #d97706;border-radius:0 4px 4px 0;color:#7a4a00;font-size:.88rem">
          Queda de nuevo el retiro que estaba registrado antes: ${restaurado.fechaRetiro ? formatFecha(restaurado.fechaRetiro) : 'sin fecha'} · ${restaurado.motivo || 'sin motivo'}.
        </div>` : ''}
        ${anterior && (anterior.fechaRetiro || (anterior.motivo && anterior.motivo !== 'SI')) && (anterior.fechaRetiro !== String(fechaRetiro).slice(0, 10) || anterior.motivo !== motivoRetiro) ? `
        <div style="margin:0 0 18px;padding:11px 16px;background:#fff6e6;border-left:4px solid #d97706;border-radius:0 4px 4px 0;color:#7a4a00;font-size:.88rem">
          Jurídica reemplazó el retiro que estaba registrado: ${anterior.fechaRetiro ? formatFecha(anterior.fechaRetiro) : 'sin fecha'} · ${anterior.motivo || 'sin motivo'}.
        </div>` : ''}

        <table style="width:100%;border-collapse:collapse;margin-bottom:20px;font-size:.93rem">
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#888;width:38%">Trabajador</td>
            <td style="padding:9px 12px;font-weight:bold">${trabajador}</td>
          </tr>
          <tr>
            <td style="padding:9px 12px;color:#888">Identificación</td>
            <td style="padding:9px 12px">${identificacion}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#888">Cargo</td>
            <td style="padding:9px 12px">${cargo || '—'}</td>
          </tr>
          <tr>
            <td style="padding:9px 12px;color:#888">Operación</td>
            <td style="padding:9px 12px">${operacion || '—'}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#888">Fecha de ingreso</td>
            <td style="padding:9px 12px">${formatFecha(fechaIngreso) || '—'}</td>
          </tr>
          <tr>
            <td style="padding:9px 12px;color:#888">Fecha de retiro</td>
            <td style="padding:9px 12px;font-weight:bold">${formatFecha(fechaRetiro)}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#888">Tiempo en la empresa</td>
            <td style="padding:9px 12px;font-weight:bold">${textoAntiguedad(calcularAntiguedad(fechaIngreso, fechaRetiro))}</td>
          </tr>
          <tr>
            <td style="padding:9px 12px;color:#888">Motivo del retiro</td>
            <td style="padding:9px 12px;font-weight:bold;color:#c0392b">${motivoRetiro || '—'}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#888">Registrado por</td>
            <td style="padding:9px 12px">${registradoPor || '—'}</td>
          </tr>
        </table>

        <div style="padding:11px 16px;background:#fdf0f0;border-left:4px solid #c0392b;
                    border-radius:0 4px 4px 0;color:#7b241c;font-size:.88rem">
          Estado: <strong>${revertido ? `${(restaurado && restaurado.estado) || 'Activo'} (retiro anulado)` : programado ? `Activo — pasa a Retirado el ${formatFecha(fechaRetiro)}` : 'Retirado'}</strong>
        </div>
        ${avisoOportunidad}
        <p style="color:#555;margin:16px 0 0;font-size:.88rem;line-height:1.5">
          Se debe proceder con la <strong>legalización del retiro</strong> (generación y firma de documentos) lo más pronto posible.
        </p>
        ${botonEnlaceApp('/nomina?tab=retiros', 'Gestionar retiros en LogyApp')}
      </div>
      ${FOOTER}
    </div>`;

  await transporter.sendMail({
    from:    `"LOG&SER Notificaciones" <${EMAIL_FROM}>`,
    to:      para.length ? para.join(', ') : cc,
    cc:      para.length ? cc : undefined,
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
  return true;
}

// Nómina llenó el Módulo 1 (fecha/motivo) sin marcar Estado='Retirado' — el
// Coordinador/Auxiliar (o su fallback regional) debe confirmarlo pronto.
async function notificarInicioLegalizacionSinRetirar({
  trabajador, identificacion, cargo, operacion, motivoRetiro, destinatarios,
}) {
  if (!destinatarios || !destinatarios.length) return;
  const to = [...new Set(destinatarios.map(d => d.Email).filter(Boolean))].join(', ');
  if (!to) return;

  const asunto = `Confirmar Estado Retirado pendiente — ${trabajador}`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo('#d97706')}
      <div style="padding:24px;background:#fff;border:1px solid #eee">

        <div style="display:inline-block;background:#fff6e6;border:1px solid #ffe2ad;
                    border-radius:6px;padding:6px 16px;margin-bottom:18px">
          <span style="color:#a15c00;font-weight:bold;font-size:.88rem">
            &#9679; PROCESO DE LEGALIZACIÓN DE RETIRO INICIADO
          </span>
        </div>

        <h2 style="color:#1a1a2e;margin:0 0 6px">Falta confirmar el retiro en LogyApp</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.92rem;line-height:1.5">
          El área de Nómina ya inició el proceso de legalización (generación de documentos)
          de este colaborador, pero su Estado en el sistema todavía figura como <strong>Activo</strong>.
          Es necesario que confirme el Estado Retirado en la plataforma de LogyApp lo más
          pronto posible, para evitar novedades o que se afecten indicadores.
        </p>

        <table style="width:100%;border-collapse:collapse;margin-bottom:20px;font-size:.93rem">
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#888;width:38%">Trabajador</td>
            <td style="padding:9px 12px;font-weight:bold">${trabajador}</td>
          </tr>
          <tr>
            <td style="padding:9px 12px;color:#888">Identificación</td>
            <td style="padding:9px 12px">${identificacion}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#888">Cargo</td>
            <td style="padding:9px 12px">${cargo || '—'}</td>
          </tr>
          <tr>
            <td style="padding:9px 12px;color:#888">Operación</td>
            <td style="padding:9px 12px">${operacion || '—'}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#888">Motivo del retiro</td>
            <td style="padding:9px 12px;font-weight:bold;color:#c0392b">${motivoRetiro || '—'}</td>
          </tr>
        </table>

        <div style="padding:11px 16px;background:#fff6e6;border-left:4px solid #d97706;
                    border-radius:0 4px 4px 0;color:#a15c00;font-size:.88rem">
          Ingrese a la pestaña <strong>Activos</strong> de Nómina en LogyApp y confirme el Estado Retirado de este trabajador.
        </div>
        ${botonEnlaceApp('/nomina?tab=activos', 'Ir a Nómina · Activos en LogyApp')}
      </div>
      ${FOOTER}
    </div>`;

  await transporter.sendMail({
    from:    `"LOG&SER Notificaciones" <${EMAIL_FROM}>`,
    to,
    cc:      'admin@logyser.com, retiros@logyser.com',
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function notificarFirmaRenuncia({ emailTrabajador, nombreTrabajador, urlFirma }) {
  const asunto = 'Aceptación de renuncia — Pendiente de su firma — LOG&SER';
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo('#c0392b')}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${nombreTrabajador}</h2>
        <p style="color:#555;margin:0 0 24px;font-size:.95rem;line-height:1.6">
          Le informamos que tiene un <strong>documento de aceptación de renuncia</strong> pendiente de su firma digital.
          Por favor revise el documento y firme a la brevedad.
        </p>
        <div style="text-align:center;margin-bottom:28px">
          <a href="${urlFirma}"
             style="display:inline-block;background:#c0392b;color:#fff;text-decoration:none;
                    padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700;letter-spacing:.3px">
            ✍️ Revisar y firmar documento
          </a>
        </div>
        <div style="background:#fffbea;border-left:4px solid #f0d060;padding:12px 16px;border-radius:0 4px 4px 0;font-size:.83rem;color:#7a6000;margin-bottom:24px">
          ⚠️ Este enlace tiene una validez de <strong>48 horas</strong>. Si no puede acceder, comuníquese con el área de Recursos Humanos.
        </div>
        <p style="color:#aaa;font-size:.78rem;margin:0;line-height:1.6">
          Si el botón no funciona, copie y pegue este enlace en su navegador:<br>
          <span style="color:#1a5fa8;word-break:break-all">${urlFirma}</span>
        </p>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S. · NIT 900.318.733-1
      </p>
    </div>`;

  await transporter.sendMail({
    from:    `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to:      emailTrabajador,
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function notificarRenunciaFirmada({ nombreTrabajador, identificacion, urlDoc }) {
  const asunto = `Aceptación de renuncia firmada — ${nombreTrabajador}`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo('#27ae60')}
      <div style="padding:24px;background:#fff;border:1px solid #eee">
        <div style="display:inline-block;background:#eafaf1;border:1px solid #6dcf9e;border-radius:6px;padding:8px 16px;margin-bottom:20px">
          <span style="color:#1a7a4a;font-weight:700;font-size:.9rem">✅ Documento firmado</span>
        </div>
        <h2 style="color:#1a1a2e;margin:0 0 8px">Aceptación de renuncia completada</h2>
        <p style="color:#555;margin:0 0 20px;line-height:1.6">
          El trabajador ha firmado digitalmente el documento de Aceptación de Renuncia.
          El PDF ya se encuentra disponible en la carpeta digital del empleado.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.93rem;margin-bottom:24px">
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888;width:40%">Trabajador</td><td style="padding:8px 12px;font-weight:bold">${nombreTrabajador}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Identificación</td><td style="padding:8px 12px">${identificacion}</td></tr>
        </table>
        <div style="text-align:center;margin-bottom:20px">
          <a href="${urlDoc}"
             style="display:inline-block;background:#1a1a2e;color:#fff;text-decoration:none;
                    padding:12px 32px;border-radius:7px;font-size:.95rem;font-weight:700">
            📄 Ver documento firmado
          </a>
        </div>
      </div>
      ${FOOTER}
    </div>`;

  await transporter.sendMail({
    from:    `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to:      'retiros@logyser.com',
    cc:      'directorrh@logyser.com, gestor.nomina@logyser.com, admin@logyser.com',
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

// ── Notificación de nuevo ingreso ────────────────────────────────────────────

// Destinatarios: Config_Parametros (talenthub / Sociodemografica) según el grupo
// Notificar del cargo en Config_Cargo_Laboral — ver notificacionIngreso.js.
async function notificarIngreso({ trabajador, identificacion, cargo, operacion, fechaIngreso, registradoPor, para = [], copia = [] }) {
  // "Identificación ** NOMBRE" → solo el nombre
  const partesNombre = String(trabajador || '').split(' ** ');
  trabajador = (partesNombre.length > 1 ? partesNombre[1] : trabajador || '').trim();
  const asunto = `Nuevo ingreso de personal — ${trabajador}`;

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;background:#fff;border:1px solid #eee">

        <div style="display:inline-block;background:#eafaf1;border:1px solid #a9dfbf;
                    border-radius:6px;padding:6px 16px;margin-bottom:18px">
          <span style="color:#1e8449;font-weight:bold;font-size:.88rem">
            &#9679; NUEVO INGRESO DE PERSONAL
          </span>
        </div>

        <h2 style="color:#1a1a2e;margin:0 0 6px">Nuevo colaborador registrado en el sistema</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.92rem;line-height:1.5">
          Se ha registrado el ingreso de un nuevo colaborador.
          A continuación los datos del proceso:
        </p>

        <table style="width:100%;border-collapse:collapse;margin-bottom:20px;font-size:.93rem">
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#888;width:38%">Trabajador</td>
            <td style="padding:9px 12px;font-weight:bold">${trabajador}</td>
          </tr>
          <tr>
            <td style="padding:9px 12px;color:#888">Identificación</td>
            <td style="padding:9px 12px">${identificacion}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#888">Cargo</td>
            <td style="padding:9px 12px;font-weight:bold;color:#1e8449">${cargo || '—'}</td>
          </tr>
          <tr>
            <td style="padding:9px 12px;color:#888">Operación</td>
            <td style="padding:9px 12px">${operacion || '—'}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#888">Fecha de ingreso</td>
            <td style="padding:9px 12px;font-weight:bold">${formatFecha(fechaIngreso)}</td>
          </tr>${registradoPor ? `
          <tr>
            <td style="padding:9px 12px;color:#888">Registrado por</td>
            <td style="padding:9px 12px">${registradoPor}</td>
          </tr>` : ''}
        </table>

        <div style="padding:14px 16px;background:#eafaf1;border-left:4px solid #27ae60;
                    border-radius:0 4px 4px 0;color:#1e6f3e;font-size:.9rem;line-height:1.6">
          <strong>&#128218; Recordatorio de capacitación</strong><br>
          Si corresponde según el cargo y área, recuerde programar la capacitación de inducción
          para este nuevo colaborador a la brevedad posible.
        </div>
        ${botonEnlaceApp('/talenthub?tab=Sociodemografica', 'Ver vinculación en LogyApp')}
      </div>
      ${FOOTER}
    </div>`;

  const to = para.length ? para : copia;
  if (!to.length) return false;

  await transporter.sendMail({
    from:    `"LOG&SER Notificaciones" <${EMAIL_FROM}>`,
    to:      to.join(', '),
    cc:      para.length && copia.length ? copia.join(', ') : undefined,
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
  return true;
}

// ── Paz y Salvo: notificación al trabajador ──────────────────────────────────

async function notificarPazYSalvoTrabajador({ emailTrabajador, celularTrabajador, trabajador, identificacion, cargo, operacion, urlFirma }) {
  const asunto = 'Paz y Salvo pendiente de firma — LOG&SER';

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo('#c0392b')}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Estimado/a ${trabajador.split(' ')[0]},</h2>
        <p style="color:#555;margin:0 0 24px;font-size:.95rem;line-height:1.6">
          Tiene un <strong>Paz y Salvo de retiro</strong> pendiente de su firma digital.
          Por favor revise el documento y fírmelo a la brevedad para completar su proceso de retiro.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.9rem;margin-bottom:28px">
          <tr><td style="background:#f8f9fb;padding:10px 14px;color:#888;width:40%">Trabajador</td><td style="background:#f8f9fb;padding:10px 14px;font-weight:700">${trabajador}</td></tr>
          <tr><td style="padding:10px 14px;color:#888;border-top:1px solid #f0f0f0">Identificación</td><td style="padding:10px 14px;border-top:1px solid #f0f0f0">${identificacion}</td></tr>
          <tr><td style="background:#f8f9fb;padding:10px 14px;color:#888;border-top:1px solid #f0f0f0">Cargo</td><td style="background:#f8f9fb;padding:10px 14px;border-top:1px solid #f0f0f0">${cargo}</td></tr>
          <tr><td style="padding:10px 14px;color:#888;border-top:1px solid #f0f0f0">Operación</td><td style="padding:10px 14px;border-top:1px solid #f0f0f0">${operacion}</td></tr>
        </table>
        <div style="text-align:center;margin-bottom:28px">
          <a href="${urlFirma}"
             style="display:inline-block;background:#c0392b;color:#fff;text-decoration:none;
                    padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700;letter-spacing:.3px">
            ✍️ Revisar y firmar Paz y Salvo
          </a>
        </div>
        <div style="background:#fffbea;border-left:4px solid #f0d060;padding:12px 16px;border-radius:0 4px 4px 0;font-size:.83rem;color:#7a6000;margin-bottom:24px">
          ⚠️ Este enlace tiene una validez de <strong>120 horas</strong>. Si no puede acceder, comuníquese con el área de Recursos Humanos.
        </div>
        <p style="color:#aaa;font-size:.78rem;margin:0;line-height:1.6">
          Si el botón no funciona, copie y pegue este enlace en su navegador:<br>
          <span style="color:#1a5fa8;word-break:break-all">${urlFirma}</span>
        </p>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S. · NIT 900.318.733-1
      </p>
    </div>`;

  await transporter.sendMail({
    from:    `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to:      emailTrabajador,
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

// ── Paz y Salvo: notificación a área para firma ──────────────────────────────

const NOMBRES_AREA = {
  tecnologia:    'Tecnología',
  nomina:        'Nómina',
  sst:           'SST',
  facturacion:   'Facturación',
  contabilidad:  'Contabilidad',
  cuentas:       'Cuentas por Pagar',
  gerencia:      'Gerencia de Operaciones',
};

async function notificarAreaPazYSalvo({ area, destinatarios, trabajador, identificacion, cargo, operacion, urlFirma }) {
  const nombreArea = NOMBRES_AREA[area] || area;
  const asunto = `Paz y Salvo pendiente de validación — ${nombreArea} — ${trabajador}`;

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo('#c0392b')}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <div style="display:inline-block;background:#fdf2f2;border:1px solid #e8b4b4;border-radius:6px;padding:6px 16px;margin-bottom:18px">
          <span style="color:#c0392b;font-weight:bold;font-size:.88rem">● PAZ Y SALVO — ${nombreArea.toUpperCase()}</span>
        </div>
        <h2 style="color:#1a1a2e;margin:0 0 8px">Validación de Paz y Salvo requerida</h2>
        <p style="color:#555;margin:0 0 24px;font-size:.95rem;line-height:1.6">
          El siguiente colaborador ha completado su proceso de retiro y requiere la validación de paz y salvo
          del área de <strong>${nombreArea}</strong>.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.9rem;margin-bottom:28px">
          <tr><td style="background:#f8f9fb;padding:10px 14px;color:#888;width:40%">Trabajador</td><td style="background:#f8f9fb;padding:10px 14px;font-weight:700">${trabajador}</td></tr>
          <tr><td style="padding:10px 14px;color:#888;border-top:1px solid #f0f0f0">Identificación</td><td style="padding:10px 14px;border-top:1px solid #f0f0f0">${identificacion}</td></tr>
          <tr><td style="background:#f8f9fb;padding:10px 14px;color:#888;border-top:1px solid #f0f0f0">Cargo</td><td style="background:#f8f9fb;padding:10px 14px;border-top:1px solid #f0f0f0">${cargo}</td></tr>
          <tr><td style="padding:10px 14px;color:#888;border-top:1px solid #f0f0f0">Operación</td><td style="padding:10px 14px;border-top:1px solid #f0f0f0">${operacion}</td></tr>
        </table>
        <div style="text-align:center;margin-bottom:28px">
          <a href="${urlFirma}"
             style="display:inline-block;background:#c0392b;color:#fff;text-decoration:none;
                    padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700;letter-spacing:.3px">
            ✅ Validar y firmar Paz y Salvo
          </a>
        </div>
        <div style="background:#fffbea;border-left:4px solid #f0d060;padding:12px 16px;border-radius:0 4px 4px 0;font-size:.83rem;color:#7a6000;margin-bottom:24px">
          ⚠️ Este enlace tiene una validez de <strong>120 horas</strong>. Si no puede acceder, comuníquese con el área de Recursos Humanos.
        </div>
        <p style="color:#aaa;font-size:.78rem;margin:0;line-height:1.6">
          Si el botón no funciona, copie y pegue este enlace en su navegador:<br>
          <span style="color:#1a5fa8;word-break:break-all">${urlFirma}</span>
        </p>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S. · NIT 900.318.733-1
      </p>
    </div>`;

  await transporter.sendMail({
    from:    `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to:      destinatarios.join(', '),
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

// ── Paz y Salvo: notificación de completado ──────────────────────────────────

async function notificarPazYSalvoCompletado({ trabajador, identificacion, cargo, operacion, urlDoc }) {
  const asunto = `Paz y Salvo completado — ${trabajador}`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo('#27ae60')}
      <div style="padding:24px;background:#fff;border:1px solid #eee">
        <div style="display:inline-block;background:#eafaf1;border:1px solid #6dcf9e;border-radius:6px;padding:8px 16px;margin-bottom:20px">
          <span style="color:#1a7a4a;font-weight:700;font-size:.9rem">✅ Paz y Salvo completado</span>
        </div>
        <h2 style="color:#1a1a2e;margin:0 0 8px">Paz y Salvo firmado por todas las partes</h2>
        <p style="color:#555;margin:0 0 20px;line-height:1.6">
          El documento de Paz y Salvo ha sido firmado por el trabajador y todas las áreas requeridas.
          El PDF final ya se encuentra disponible en la carpeta digital del empleado.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.93rem;margin-bottom:24px">
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888;width:40%">Trabajador</td><td style="padding:8px 12px;font-weight:bold">${trabajador}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Identificación</td><td style="padding:8px 12px">${identificacion}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Cargo</td><td style="padding:8px 12px">${cargo}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Operación</td><td style="padding:8px 12px">${operacion}</td></tr>
        </table>
        <div style="text-align:center;margin-bottom:20px">
          <a href="${urlDoc}"
             style="display:inline-block;background:#1a1a2e;color:#fff;text-decoration:none;
                    padding:12px 32px;border-radius:7px;font-size:.95rem;font-weight:700">
            📄 Ver Paz y Salvo final
          </a>
        </div>
      </div>
      ${FOOTER}
    </div>`;

  await transporter.sendMail({
    from:    `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to:      'retiros@logyser.com',
    cc:      'directorrh@logyser.com, gestor.nomina@logyser.com, admin@logyser.com',
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

// ── Notificación unificada al trabajador (retiro) ───────────────────────────

async function notificarDocumentoRetiroTrabajador({
  emailTrabajador, nombreTrabajador, responsableNombre, responsableCargo,
  urlPZ, urlAR, urlCert, urlEMOE, urlCRS, urlAutCesantias, urlEVR, urlTCR, urlED,
  motivoRetiro, tipoRenuncia, emailUsuario,
}) {
  const esRenuncia = motivoRetiro === 'Renuncia';
  const detalleMotivo = esRenuncia && tipoRenuncia
    ? `${motivoRetiro} (${tipoRenuncia})`
    : (motivoRetiro || 'No informado');
  const asunto = `Documentación de retiro y proceso de liquidación — ${nombreTrabajador} — LOG&SER`;

  // Lista de documentos (enlaces de firma o consulta)
  const docsItems = [
    urlCert  ? `<li>📄 <a href="${urlCert}" style="color:#1a5fa8">Certificado Laboral</a></li>`                                          : '',
    urlEMOE  ? `<li>📄 <a href="${urlEMOE}" style="color:#1a5fa8">Autorización para Examen Médico de Egreso</a></li>`                   : '',
    urlCRS   ? `<li>📄 <a href="${urlCRS}"  style="color:#1a5fa8">Carta informativa de cesantías (Firma de recibido)</a></li>`          : '',
    (esRenuncia && urlAR) ? `<li>📄 <a href="${urlAR}" style="color:#1a5fa8">Aceptación de su renuncia</a></li>`                        : '',
    (esRenuncia && urlTCR) ? `<li>📎 <a href="${urlTCR}" style="color:#1a5fa8">Carta de renuncia</a></li>`                              : '',
    (!esRenuncia && urlTCR) ? `<li>📎 <a href="${urlTCR}" style="color:#1a5fa8">Terminación de contrato</a></li>`                      : '',
    urlED ? `<li>📎 <a href="${urlED}" style="color:#1a5fa8">Evaluación de desempeño</a></li>`                                          : '',
  ].filter(Boolean).join('\n');

  // Bloque Paz y Salvo (solo si hay enlace)
  const bloquePZ = urlPZ ? `
        <div style="background:#fdf2f2;border:1px solid #fca5a5;border-radius:8px;padding:16px;margin:18px 0">
          <p style="color:#991b1b;font-weight:700;margin:0 0 6px;font-size:.95rem">
            📋 Paz y Salvo Laboral
          </p>
          <p style="color:#555;margin:0 0 12px;font-size:.9rem;line-height:1.6">
            Para proceder con el trámite de su liquidación definitiva, es indispensable que realice la
            <strong>firma digital del Paz y Salvo</strong>:
          </p>
          <div style="text-align:center;margin:12px 0">
            <a href="${urlPZ}" style="display:inline-block;background:#c0392b;color:#fff;text-decoration:none;padding:13px 32px;border-radius:7px;font-size:.97rem;font-weight:700">
              ✍️ Firmar Paz y Salvo
            </a>
          </div>
          <p style="color:#aaa;font-size:.75rem;margin:4px 0 0;word-break:break-all">Si el botón no funciona: <span style="color:#1a5fa8">${urlPZ}</span></p>
        </div>` : '';

  // Bloque Solicitud y Autorización de Cesantías (solo si hay enlace urlAutCesantias)
  const bloqueAutCesantias = urlAutCesantias ? `
        <div style="background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;padding:16px;margin:18px 0">
          <p style="color:#0369a1;font-weight:700;margin:0 0 6px;font-size:.95rem">
            🏦 Solicitud y Autorización de Retiro de Cesantías
          </p>
          <p style="color:#555;margin:0 0 12px;font-size:.9rem;line-height:1.6">
            Si laboró durante el año anterior y desea que la compañía tramite ante su fondo de cesantías el desembolso total de sus saldos acumulados, por favor ingrese al siguiente enlace y confirme su autorización:
          </p>
          <div style="text-align:center;margin:12px 0">
            <a href="${urlAutCesantias}" style="display:inline-block;background:#0284c7;color:#fff;text-decoration:none;padding:13px 32px;border-radius:7px;font-size:.97rem;font-weight:700">
              ✍️ Autorizar Retiro de Cesantías ante el Fondo
            </a>
          </div>
          <p style="color:#aaa;font-size:.75rem;margin:4px 0 0;word-break:break-all">Si el botón no funciona: <span style="color:#0284c7">${urlAutCesantias}</span></p>
        </div>` : '';

  // Bloque Evaluación de retiro (solo si hay enlace)
  const bloqueEVR = urlEVR ? `
        <p style="color:#555;margin:16px 0 8px;font-size:.93rem;line-height:1.6">
          También le invitamos a diligenciar la <strong>Evaluación de Retiro</strong> (no requiere firma,
          solo completar el formulario). Su retroalimentación es muy valiosa para nosotros:
        </p>
        <div style="text-align:center;margin:14px 0">
          <a href="${urlEVR}" style="display:inline-block;background:#8e44ad;color:#fff;text-decoration:none;padding:11px 28px;border-radius:7px;font-size:.92rem;font-weight:700">
            📝 Diligenciar Evaluación de Retiro
          </a>
        </div>
        <p style="color:#aaa;font-size:.75rem;margin:4px 0 16px;word-break:break-all">Si el botón no funciona: <span style="color:#1a5fa8">${urlEVR}</span></p>` : '';

  const hayAcciones = urlPZ || urlAutCesantias || urlEVR;
  const avisoVigencia = hayAcciones ? `
        <div style="background:#fffbea;border-left:4px solid #f0d060;padding:12px 16px;border-radius:0 4px 4px 0;font-size:.83rem;color:#7a6000;margin:16px 0">
          ⚠️ Los enlaces tienen una validez de <strong>120 horas</strong>. Si no puede acceder, comuníquese con el área de Recursos Humanos.
        </div>` : '';

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo('#000b59')}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <p style="color:#555;margin:0 0 6px;font-size:.95rem">Cordial saludo, <strong>${nombreTrabajador}</strong></p>
        <p style="color:#555;margin:0 0 18px;font-size:.93rem;line-height:1.6">
          Por medio del presente, en representación de <strong>LOG&SER - Apoyo Logístico y Operativo S.A.S.</strong>,
          le hacemos entrega de los documentos correspondientes a la finalización de su vínculo laboral:
        </p>
        <div style="background:#f8f9fb;border-left:4px solid #000b59;padding:10px 14px;font-size:.88rem;color:#444;margin:0 0 16px">
          Motivo de retiro: <strong>${detalleMotivo}</strong>
        </div>
        <ul style="color:#333;font-size:.92rem;line-height:2;padding-left:18px;margin:0 0 18px">
          ${docsItems}
        </ul>
        ${bloquePZ}
        ${bloqueAutCesantias}
        ${bloqueEVR}
        ${avisoVigencia}
        <p style="color:#555;font-size:.9rem;line-height:1.6;margin:16px 0 4px">
          Le agradecemos el tiempo dedicado a nuestra organización.
          La gestión oportuna de estos documentos permitirá que el área administrativa avance sin contratiempos con su liquidación definitiva.
        </p>
        <p style="color:#555;font-size:.9rem;margin:0 0 20px">Quedamos atentos a cualquier inquietud que pueda surgir.</p>
        <p style="color:#888;font-size:.85rem;margin:0">Atentamente,</p>
        <p style="color:#1a1a2e;font-weight:700;font-size:.92rem;margin:4px 0 0">${responsableNombre || ''}</p>
        <p style="color:#888;font-size:.82rem;margin:2px 0 0">${responsableCargo || ''}</p>
        <p style="color:#888;font-size:.82rem;margin:2px 0 0">LOG&SER - Apoyo Logístico y Operativo S.A.S.</p>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S. · NIT 900.318.733-1
      </p>
    </div>`;

  const ccRetiro = ['retiros@logyser.com', 'admin@logyser.com', 'gestor.nomina@logyser.com', 'nomina@logyser.com', emailUsuario].filter(Boolean).join(', ');

  // Los documentos que ya son PDF en el bucket (firmados o cargados) van también adjuntos.
  // Los enlaces de firma (páginas de la app) siguen solo como enlace.
  const adjuntos = await adjuntosPdfDesdeUrls([
    { url: urlCert, nombre: 'Certificado laboral' }, { url: urlEMOE, nombre: 'Examen medico de egreso' },
    { url: urlCRS, nombre: 'Cesantias' }, { url: urlAR, nombre: 'Aceptacion de renuncia' },
    { url: urlTCR, nombre: esRenuncia ? 'Carta de renuncia' : 'Terminacion de contrato' },
    { url: urlED, nombre: 'Evaluacion de desempeno' },
  ]);

  await transporter.sendMail({
    from:    `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to:      emailTrabajador,
    cc:      ccRetiro,
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT, ...adjuntos],
  });
}

// PDFs del bucket a partir de sus URLs públicas de storage.googleapis.com (máx. 15 MB en total).
// Si alguno no se puede descargar, el correo sale igual con el enlace.
async function adjuntosPdfDesdeUrls(items, maxBytes = 15 * 1024 * 1024) {
  const adjuntos = [];
  let total = 0;
  let storage;
  try { ({ storage } = require('./storage')); } catch (_) { return adjuntos; }
  for (const { url, nombre } of items) {
    try {
      if (!url || !/^https:\/\/storage\.googleapis\.com\/.+\.pdf(\?.*)?$/i.test(url)) continue;
      const partes = new URL(url).pathname.replace(/^\//, '').split('/');
      const [buf] = await storage.bucket(partes[0]).file(decodeURIComponent(partes.slice(1).join('/'))).download();
      if (total + buf.length > maxBytes) continue;
      total += buf.length;
      adjuntos.push({ filename: `${nombre}.pdf`, content: buf, contentType: 'application/pdf' });
    } catch (err) {
      console.warn('[adjuntosPdfDesdeUrls] No se adjuntó', nombre, err.message);
    }
  }
  return adjuntos;
}

// ── Notificación automática: todos los documentos de retiro firmados ───────
// NOTA: Desactivada por solicitud de William para centralizar la comunicación formal en
// notificarDocumentoRetiroTrabajador ("Documentación de retiro y proceso de liquidación").
async function notificarDocumentosRetiroConcluidos() {
  return false;
}

// ── Notificación a Nómina: Extrabajador autorizó retiro de cesantías ───────
async function notificarAutorizacionCesantiasNomina({
  trabajador, identificacion, fondoCesantias, radicadoId, operacion, regional, emailUsuario,
}) {
  const asunto = `Nueva Autorización de Cesantías por Retiro — ${trabajador} — ${radicadoId}`;

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo('#000b59')}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <div style="display:inline-block;background:#e0f2fe;border:1px solid #7dd3fc;border-radius:6px;padding:6px 14px;margin-bottom:18px">
          <span style="color:#0369a1;font-weight:700;font-size:.88rem">🏦 Autorización de Retiro de Cesantías</span>
        </div>
        <h2 style="color:#1a1a2e;margin:0 0 14px;font-size:1.2rem">Nueva solicitud autorizada para trámite</h2>
        <p style="color:#555;margin:0 0 16px;font-size:.93rem;line-height:1.6">
          Se informa al área de Nómina que el/la extrabajador(a) <strong>${trabajador}</strong> ha confirmado digitalmente su autorización para tramitar el retiro definitivo de cesantías ante su fondo.
        </p>
        <table style="width:100%;border-collapse:collapse;margin:0 0 20px;font-size:.9rem">
          <tr style="border-bottom:1px solid #eee"><td style="padding:8px 0;color:#888;width:140px">Radicado:</td><td style="padding:8px 0;font-weight:700;color:#000b59">${radicadoId}</td></tr>
          <tr style="border-bottom:1px solid #eee"><td style="padding:8px 0;color:#888">Extrabajador:</td><td style="padding:8px 0;font-weight:700">${trabajador}</td></tr>
          <tr style="border-bottom:1px solid #eee"><td style="padding:8px 0;color:#888">Identificación:</td><td style="padding:8px 0">${identificacion}</td></tr>
          <tr style="border-bottom:1px solid #eee"><td style="padding:8px 0;color:#888">Fondo Cesantías:</td><td style="padding:8px 0;font-weight:700;color:#0284c7">${fondoCesantias || '—'}</td></tr>
          <tr style="border-bottom:1px solid #eee"><td style="padding:8px 0;color:#888">Operación / Regional:</td><td style="padding:8px 0">${operacion || '—'} / ${regional || '—'}</td></tr>
          <tr><td style="padding:8px 0;color:#888">Estado actual:</td><td style="padding:8px 0"><span style="background:#dcfce7;color:#15803d;padding:3px 10px;border-radius:12px;font-weight:700;font-size:.82rem">Aprobado (Listo para tramitar)</span></td></tr>
        </table>
        <div style="background:#f8f9fb;border-left:4px solid #000b59;padding:12px 16px;font-size:.85rem;color:#555;margin-bottom:20px">
          La solicitud ya se encuentra disponible en la pestaña <strong>Cesantías</strong> del módulo de Nómina, junto con la carta informativa (Tipo 60) y la cédula (Tipo 11).
        </div>
        ${botonEnlaceApp('/nomina?tab=cesantias', 'Ir a Nómina · Cesantías')}
        <p style="color:#888;font-size:.82rem;margin:12px 0 0;line-height:1.5">
          Este correo es generado automáticamente por el Sistema de Gestión Documental de LOG&amp;SER S.A.S.
        </p>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S. · NIT 900.318.733-1
      </p>
    </div>`;

  const cc = ['retiros@logyser.com', emailUsuario].filter(Boolean).join(', ');

  await transporter.sendMail({
    from:    `"LOG&SER Nómina" <${EMAIL_FROM}>`,
    to:      'nomina@logyser.com, gestor.nomina@logyser.com',
    cc:      cc || undefined,
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

// ── Notificaciones de Solicitudes de Inventario ──────────────────────────────

const SOLICITUD_ESTADO_CFG = {
  PENDIENTE:  { color: '#d97706', bg: '#fffbea', borde: '#f0d060', icono: '⏳', etiqueta: 'Pendiente de aprobación' },
  APROBADA:   { color: '#16a34a', bg: '#eafaf1', borde: '#6dcf9e', icono: '✅', etiqueta: 'Aprobada' },
  DESPACHADA: { color: '#2563eb', bg: '#eef4ff', borde: '#93c5fd', icono: '📦', etiqueta: 'Despachada' },
  PARCIAL:    { color: '#ea580c', bg: '#fff4ef', borde: '#fdba74', icono: '📦', etiqueta: 'Despacho Parcial' },
  COMPLETADA: { color: '#15803d', bg: '#eafaf1', borde: '#6dcf9e', icono: '✔️', etiqueta: 'Completada' },
  RECHAZADA:  { color: '#dc2626', bg: '#fdf0f0', borde: '#f5c6c6', icono: '❌', etiqueta: 'Rechazada' },
  CANCELADA:  { color: '#991b1b', bg: '#fdf0f0', borde: '#f5c6c6', icono: '🚫', etiqueta: 'Cancelada' },
};

async function notificarSolicitudCambioEstado({
  idSolicitud,
  operacion,
  regional,
  categoria,
  prioridad,
  estadoNuevo,
  estadoAnterior,
  fechaSolicitud,
  usuarioSolicitante,
  emailSolicitante,
  emailsAprobadores = [],
  items = [],
  observaciones = null,
  quienCambio = null,
}) {
  const est = SOLICITUD_ESTADO_CFG[estadoNuevo] || { color: '#555', bg: '#f9f9f9', borde: '#ddd', icono: '•', etiqueta: estadoNuevo };
  const esParaAprobadores = estadoNuevo === 'PENDIENTE';

  const destinatarios = esParaAprobadores
    ? emailsAprobadores.filter(Boolean).join(', ')
    : (emailSolicitante || '');
  const copia = esParaAprobadores
    ? (emailSolicitante || '')
    : emailsAprobadores.filter(Boolean).join(', ');

  if (!destinatarios) return;

  const asunto = `[${estadoNuevo}] Solicitud de ${categoria} — ${operacion}`;

  const itemsHTML = items.length
    ? `<table style="width:100%;border-collapse:collapse;font-size:.88rem;margin-top:8px">
        <thead><tr style="background:#f0ecfa">
          <th style="padding:7px 10px;text-align:left;color:#5b2c8d;font-weight:600;border-bottom:2px solid #d6c5f0">Artículo</th>
          <th style="padding:7px 10px;text-align:center;color:#5b2c8d;font-weight:600;border-bottom:2px solid #d6c5f0;width:80px">Cant.</th>
        </tr></thead>
        <tbody>${items.map((item, i) => `
          <tr style="background:${i % 2 === 0 ? '#fff' : '#f8f9fb'}">
            <td style="padding:7px 10px;border-bottom:1px solid #f0f0f0">${item.Articulo || item.articulo || '—'}</td>
            <td style="padding:7px 10px;text-align:center;font-weight:bold;border-bottom:1px solid #f0f0f0">${item.Cantidad || item.cantidad || 0}</td>
          </tr>`).join('')}
        </tbody>
      </table>`
    : '<p style="color:#aaa;font-size:.85rem;font-style:italic;margin:4px 0">Sin artículos registrados</p>';

  const tituloPrincipal = esParaAprobadores
    ? `Solicitud de ${categoria} requiere tu aprobación`
    : `Tu solicitud de ${categoria} ha sido actualizada`;

  const descripcion = esParaAprobadores
    ? `Se ha registrado una nueva solicitud de <strong>${categoria}</strong> que requiere revisión y aprobación.`
    : `El estado ha cambiado de <strong>${estadoAnterior || '—'}</strong> a <strong style="color:${est.color}">${est.etiqueta}</strong>.`;

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo('#8e44ad')}
      <div style="padding:24px;background:#fff;border:1px solid #eee">

        <div style="display:inline-block;background:${est.bg};border:1px solid ${est.borde};
                    border-radius:6px;padding:6px 16px;margin-bottom:18px">
          <span style="color:${est.color};font-weight:bold;font-size:.88rem">
            ${est.icono} ${est.etiqueta.toUpperCase()}
          </span>
        </div>

        <h2 style="color:#1a1a2e;margin:0 0 6px">${tituloPrincipal}</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.92rem;line-height:1.5">${descripcion}</p>

        <table style="width:100%;border-collapse:collapse;margin-bottom:20px;font-size:.93rem">
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#888;width:38%">Operación</td>
            <td style="padding:9px 12px;font-weight:bold">${operacion}</td>
          </tr>
          <tr>
            <td style="padding:9px 12px;color:#888">Regional</td>
            <td style="padding:9px 12px">${regional}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#888">Categoría</td>
            <td style="padding:9px 12px">${categoria}</td>
          </tr>
          <tr>
            <td style="padding:9px 12px;color:#888">Prioridad</td>
            <td style="padding:9px 12px">${prioridad || '—'}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#888">Solicitante</td>
            <td style="padding:9px 12px">${usuarioSolicitante}</td>
          </tr>
          ${fechaSolicitud ? `<tr>
            <td style="padding:9px 12px;color:#888">Fecha solicitud</td>
            <td style="padding:9px 12px">${formatFecha(fechaSolicitud)}</td>
          </tr>` : ''}
          ${quienCambio && quienCambio !== usuarioSolicitante ? `<tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#888">Gestionado por</td>
            <td style="padding:9px 12px">${quienCambio}</td>
          </tr>` : ''}
          ${observaciones ? `<tr>
            <td style="padding:9px 12px;color:#888;vertical-align:top">Observaciones</td>
            <td style="padding:9px 12px">${observaciones}</td>
          </tr>` : ''}
          <tr style="background:#f8f9fb">
            <td style="padding:9px 12px;color:#888">ID Solicitud</td>
            <td style="padding:9px 12px;font-size:.78rem;color:#8e44ad;word-break:break-all">${idSolicitud}</td>
          </tr>
        </table>

        <div style="margin-bottom:20px">
          <div style="font-weight:bold;color:#1a1a2e;font-size:.82rem;letter-spacing:1px;text-transform:uppercase;
                      padding-bottom:6px;margin-bottom:8px;border-bottom:2px solid #eef1ff">
            Artículos solicitados
          </div>
          ${itemsHTML}
        </div>

        <div style="padding:11px 16px;background:${est.bg};border-left:4px solid ${est.color};
                    border-radius:0 4px 4px 0;font-size:.88rem;color:${est.color}">
          Estado actual: <strong>${est.etiqueta}</strong>
        </div>
        ${botonEnlaceApp('/inventario?tab=solicitudes', 'Ver solicitudes en LogyApp')}
      </div>
      ${FOOTER}
    </div>`;

  const mailOpts = {
    from:    `"LOG&SER Inventario" <${EMAIL_FROM}>`,
    to:      destinatarios,
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  };
  if (copia) mailOpts.cc = copia;

  await transporter.sendMail(mailOpts);
}

// Solicitud de firma del Registro de Asistencia (SST > Participación). Va al trabajador.
async function enviarEmailAsistencia({ email, trabajador, tema, fecha, lugar, urlFirma, urlDoc }) {
  const enlace = urlFirma || urlDoc;
  const nombre = String(trabajador || '').includes(' ** ') ? String(trabajador).split(' ** ').pop().trim() : trabajador;
  const asunto = `Firma su registro de asistencia: ${tema} — LOG&SER`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;background:#fff;border:1px solid #eee">
        <h2 style="color:#1a1a2e;margin-top:0">Registro de Asistencia</h2>
        <p style="color:#555">Hola <strong>${nombre}</strong>,</p>
        <p style="color:#555">Usted fue registrado como asistente a la siguiente actividad. Por favor confirme su asistencia con su firma digital.</p>
        <table style="width:100%;border-collapse:collapse;margin-top:16px;font-size:.93rem">
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888;width:40%">Tema</td><td style="padding:8px 12px;font-weight:bold">${tema}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Fecha</td><td style="padding:8px 12px">${formatFecha(fecha)}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Lugar</td><td style="padding:8px 12px">${lugar}</td></tr>
        </table>
        ${enlace ? `
        <div style="margin-top:24px;text-align:center">
          <a href="${enlace}" target="_blank" style="background:${COLOR_ENCABEZADO_AZUL};color:white;padding:12px 24px;text-decoration:none;border-radius:6px;font-weight:bold;display:inline-block">✍️ Firmar mi asistencia</a>
        </div>
        <p style="color:#999;font-size:.78rem;margin-top:18px;line-height:1.5">Si el botón no funciona, copie este enlace en su navegador:<br><span style="color:#1a5fa8;word-break:break-all">${enlace}</span></p>
        <p style="color:#999;font-size:.78rem;line-height:1.5">Este correo queda como soporte de su participación en la actividad.</p>` : ''}
      </div>
      ${FOOTER}
    </div>`;

  await transporter.sendMail({
    from: `"LOG&SER Gestión" <${EMAIL_FROM}>`,
    to: email,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function notificarFirmaPruebaConsumo({ email, nombreTrabajador, cliente, urlFirma, emailUsuario }) {
  const asunto = 'Consentimiento Informado para Toma de Prueba de Toxicología — LOG&SER';
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo('#8e44ad')}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${nombreTrabajador}</h2>
        <p style="color:#555;margin:0 0 24px;font-size:.95rem;line-height:1.6">
          Le informamos que tiene un <strong>Consentimiento Informado para la Toma de Prueba de Toxicología</strong> (SST-F-02) pendiente de su firma digital.
          Por favor revise los detalles y proceda con la firma.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.9rem;margin-bottom:28px">
          <tr style="background:#f8f9fb">
            <td style="padding:10px 14px;color:#888;width:40%">Cliente asociado</td>
            <td style="padding:10px 14px;font-weight:700;color:#1a1a2e">${cliente}</td>
          </tr>
        </table>
        <div style="text-align:center;margin-bottom:28px">
          <a href="${urlFirma}"
             style="display:inline-block;background:#8e44ad;color:#fff;text-decoration:none;
                    padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700;letter-spacing:.3px">
            ✍️ Firmar consentimiento ahora
          </a>
        </div>
        <p style="color:#aaa;font-size:.78rem;margin:0;line-height:1.6">
          Si el botón no funciona, copie y pegue este enlace en su navegador:<br>
          <span style="color:#1a5fa8;word-break:break-all">${urlFirma}</span>
        </p>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S.
      </p>
    </div>`;

  await transporter.sendMail({
    from: `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to: email,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function notificarPruebaConsumoFirmada({ nombreTrabajador, identificacion, cliente, urlDoc, emailUsuario }) {
  const asunto = `Consentimiento de Prueba de Toxicología Firmado — ${nombreTrabajador}`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo('#8e44ad')}
      <div style="padding:24px;background:#fff;border:1px solid #eee;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <div style="display:inline-block;background:#eafaf1;border:1px solid #6dcf9e;border-radius:6px;padding:8px 16px;margin-bottom:20px">
          <span style="color:#1a7a4a;font-weight:700;font-size:.9rem">✅ Proceso completado</span>
        </div>
        <h2 style="color:#1a1a2e;margin:0 0 8px">Consentimiento Firmado Exitosamente</h2>
        <p style="color:#555;margin:0 0 20px;line-height:1.6">
          El trabajador ha firmado el consentimiento informado para la toma de prueba de toxicología (alcohol y sustancias psicoactivas).
          El documento final ya ha sido generado y cargado en el bucket.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.93rem;margin-bottom:24px">
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888;width:40%">Trabajador</td><td style="padding:8px 12px;font-weight:bold">${nombreTrabajador}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Identificación</td><td style="padding:8px 12px">${identificacion}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Cliente</td><td style="padding:8px 12px;font-weight:bold;color:#1a5fa8">${cliente}</td></tr>
        </table>
        <div style="text-align:center;margin-bottom:20px">
          <a href="${urlDoc}" target="_blank"
             style="display:inline-block;background:#8e44ad;color:#fff;text-decoration:none;
                    padding:12px 32px;border-radius:7px;font-size:.95rem;font-weight:700">
            📄 Ver consentimiento firmado
          </a>
        </div>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S.
      </p>
    </div>`;

  const ccList = ['admin@logyser.com', 'sstadmon@logyser.com'];

  await transporter.sendMail({
    from: `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to: emailUsuario,
    cc: ccList.join(', '),
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function notificarFirmaDescuentoNomina({ email, nombreTrabajador, tipoDescuento, urlFirma, emailUsuario }) {
  const asunto = 'Autorización de Descuento por Nómina — LOG&SER';
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo('#2980b9')}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${nombreTrabajador}</h2>
        <p style="color:#555;margin:0 0 24px;font-size:.95rem;line-height:1.6">
          Le informamos que tiene una <strong>Autorización de Descuento por Nómina (${tipoDescuento})</strong> pendiente de su firma digital.
          Por favor revise los detalles y proceda con la firma.
        </p>
        <div style="text-align:center;margin-bottom:28px">
          <a href="${urlFirma}"
             style="display:inline-block;background:#2980b9;color:#fff;text-decoration:none;
                    padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700;letter-spacing:.3px">
            ✍️ Firmar autorización ahora
          </a>
        </div>
        <div style="background:#fffbea;border-left:4px solid #f0d060;padding:12px 16px;border-radius:0 4px 4px 0;font-size:.83rem;color:#7a6000;margin-bottom:24px">
          ⚠️ Este enlace tiene una validez de <strong>48 horas</strong>.
        </div>
        <p style="color:#aaa;font-size:.78rem;margin:0;line-height:1.6">
          Si el botón no funciona, copie y pegue este enlace en su navegador:<br>
          <span style="color:#1a5fa8;word-break:break-all">${urlFirma}</span>
        </p>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S.
      </p>
    </div>`;

  await transporter.sendMail({
    from: `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to: email,
    cc: emailUsuario || undefined,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function notificarDescuentoNominaFirmada({ nombreTrabajador, identificacion, tipoDescuento, urlDoc, emailUsuario }) {
  const asunto = `Autorización de Descuento por Nómina Firmado — ${nombreTrabajador}`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo('#2980b9')}
      <div style="padding:24px;background:#fff;border:1px solid #eee;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <div style="display:inline-block;background:#eafaf1;border:1px solid #6dcf9e;border-radius:6px;padding:8px 16px;margin-bottom:20px">
          <span style="color:#1a7a4a;font-weight:700;font-size:.9rem">✅ Proceso completado</span>
        </div>
        <h2 style="color:#1a1a2e;margin:0 0 8px">Autorización Firmada Exitosamente</h2>
        <p style="color:#555;margin:0 0 20px;line-height:1.6">
          El trabajador ha firmado la autorización de descuento por nómina (${tipoDescuento}).
          El documento final ya ha sido generado y cargado en el bucket.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.93rem;margin-bottom:24px">
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888;width:40%">Trabajador</td><td style="padding:8px 12px;font-weight:bold">${nombreTrabajador}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Identificación</td><td style="padding:8px 12px">${identificacion}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Tipo de Descuento</td><td style="padding:8px 12px;font-weight:bold;color:#1a5fa8">${tipoDescuento}</td></tr>
        </table>
        <div style="text-align:center;margin-bottom:20px">
          <a href="${urlDoc}" target="_blank"
             style="display:inline-block;background:#2980b9;color:#fff;text-decoration:none;
                    padding:12px 32px;border-radius:7px;font-size:.95rem;font-weight:700">
            📄 Ver documento firmado
          </a>
        </div>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S.
      </p>
    </div>`;

  let mailTo = '';
  let ccList = [];

  if (String(tipoDescuento).toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") === 'especifica') {
    mailTo = 'nomina@logyser.com';
    ccList = ['gestor.nomina@logyser.com', 'admin@logyser.com'];
    if (emailUsuario) ccList.push(emailUsuario);
  } else {
    mailTo = 'contratacionnacional@logyser.com';
    ccList = ['admin@logyser.com', 'gestiondocumental@logyser.com'];
  }

  await transporter.sendMail({
    from: `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to: mailTo,
    cc: ccList.join(', '),
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function enviarCorreoFirmaTrabajadorSST({ email, nombreTrabajador, urlFirma, emailUsuario }) {
  const asunto = 'Compromiso de Cumplimiento de las Normas de SST — LOG&SER';
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo('#8e44ad')}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${nombreTrabajador}</h2>
        <p style="color:#555;margin:0 0 24px;font-size:.95rem;line-height:1.6">
          Le informamos que tiene un <strong>Compromiso de Cumplimiento de las Normas de Seguridad y Salud en el Trabajo</strong> (SST-F-005) pendiente de su firma digital.
          Por favor revise los detalles del documento y proceda con su firma.
        </p>
        <div style="text-align:center;margin-bottom:28px">
          <a href="${urlFirma}"
             style="display:inline-block;background:#8e44ad;color:#fff;text-decoration:none;
                    padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700;letter-spacing:.3px">
            ✍️ Firmar compromiso ahora
          </a>
        </div>
        <div style="background:#fffbea;border-left:4px solid #f0d060;padding:12px 16px;border-radius:0 4px 4px 0;font-size:.83rem;color:#7a6000;margin-bottom:24px">
          ⚠️ Este enlace tiene una validez de <strong>48 horas</strong>.
        </div>
        <p style="color:#aaa;font-size:.78rem;margin:0;line-height:1.6">
          Si el botón no funciona, copie y pegue este enlace en su navegador:<br>
          <span style="color:#1a5fa8;word-break:break-all">${urlFirma}</span>
        </p>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S.
      </p>
    </div>`;

  await transporter.sendMail({
    from: `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to: email,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function enviarNotificacionTrabajadorFirmoSST({ emailUsuario, nombreTrabajador, identificacion }) {
  const asunto = `Trabajador Firmó Compromiso SST — ${nombreTrabajador}`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo('#8e44ad')}
      <div style="padding:24px;background:#fff;border:1px solid #eee;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px">Firma del Trabajador Registrada</h2>
        <p style="color:#555;margin:0 0 20px;line-height:1.6;font-size:.95rem">
          El trabajador <strong>${nombreTrabajador}</strong> (C.C. ${identificacion}) ha firmado digitalmente el <strong>Compromiso de Cumplimiento SST (SST-F-005)</strong>.
        </p>
        <p style="color:#555;margin:0 0 20px;line-height:1.6;font-size:.95rem">
          Por favor, ingrese al panel de administración de Compromisos SST para realizar su firma como responsable y avanzar con el flujo.
        </p>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S.
      </p>
    </div>`;

  await transporter.sendMail({
    from: `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to: emailUsuario,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function enviarCorreoFirmaLiderSST({ emailLider, nombreTrabajador, nombreAnalista, urlDoc }) {
  const asunto = `Compromiso SST Firmado y Generado — ${nombreTrabajador}`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo('#8e44ad')}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Estimado Líder SST,</h2>
        <p style="color:#555;margin:0 0 24px;font-size:.95rem;line-height:1.6">
          Se informa que el trabajador <strong>${nombreTrabajador}</strong> y el responsable <strong>${nombreAnalista}</strong> han firmado el <strong>Compromiso de Cumplimiento de las Normas de Seguridad y Salud en el Trabajo</strong> (SST-F-005).
        </p>
        <p style="color:#555;margin:0 0 24px;font-size:.95rem;line-height:1.6">
          El documento PDF ha sido generado exitosamente con las firmas correspondientes, incluyendo su firma digital autorizada. Puede visualizar el documento final en el siguiente enlace:
        </p>
        <div style="text-align:center;margin-bottom:28px">
          <a href="${urlDoc}" target="_blank"
             style="display:inline-block;background:#8e44ad;color:#fff;text-decoration:none;
                    padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700;letter-spacing:.3px">
            📄 Ver Compromiso Completado
          </a>
        </div>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S.
      </p>
    </div>`;

  await transporter.sendMail({
    from: `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to: emailLider,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function enviarNotificacionCompletadoSST({ emailUsuario, nombreTrabajador, identificacion, urlDoc }) {
  const asunto = `Compromiso SST Completado y Guardado — ${nombreTrabajador}`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo('#8e44ad')}
      <div style="padding:24px;background:#fff;border:1px solid #eee;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <div style="display:inline-block;background:#eafaf1;border:1px solid #6dcf9e;border-radius:6px;padding:8px 16px;margin-bottom:20px">
          <span style="color:#1a7a4a;font-weight:700;font-size:.9rem">✅ Proceso completado</span>
        </div>
        <h2 style="color:#1a1a2e;margin:0 0 8px">Compromiso SST Completado</h2>
        <p style="color:#555;margin:0 0 20px;line-height:1.6">
          El <strong>Compromiso de Cumplimiento de las Normas de SST (SST-F-005)</strong> para el trabajador <strong>${nombreTrabajador}</strong> (C.C. ${identificacion}) ha sido completamente firmado por todas las partes (Trabajador, Analista y Líder SST).
        </p>
        <p style="color:#555;margin:0 0 20px;line-height:1.6">
          El documento PDF final ha sido generado y guardado en la carpeta digital del empleado en el bucket.
        </p>
        <div style="text-align:center;margin-bottom:20px">
          <a href="${urlDoc}" target="_blank"
             style="display:inline-block;background:#8e44ad;color:#fff;text-decoration:none;
                    padding:12px 32px;border-radius:7px;font-size:.95rem;font-weight:700">
            📄 Ver compromiso completado
          </a>
        </div>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S.
      </p>
    </div>`;

  const ccList = ['admin@logyser.com', 'sstadmon@logyser.com'];

  await transporter.sendMail({
    from: `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to: emailUsuario,
    cc: ccList.join(', '),
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function notificarFirmaEvaluacionSST({ email, nombreTrabajador, tipo, urlFirma, emailUsuario }) {
  const asunto = `Evaluación de Inducción/Capacitación SST (${tipo}) — LOG&SER`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo('#1abc9c')}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${nombreTrabajador}</h2>
        <p style="color:#555;margin:0 0 24px;font-size:.95rem;line-height:1.6">
          Le informamos que tiene una <strong>Evaluación de Inducción/Capacitación SST (${tipo})</strong> pendiente de diligenciar y firmar digitalmente.
          Por favor, ingrese al enlace para responder las preguntas y registrar su firma.
        </p>
        <div style="text-align:center;margin-bottom:28px">
          <a href="${urlFirma}"
             style="display:inline-block;background:#1abc9c;color:#fff;text-decoration:none;
                    padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700;letter-spacing:.3px">
            ✍️ Responder y Firmar Evaluación
          </a>
        </div>
        <div style="background:#fffbea;border-left:4px solid #f0d060;padding:12px 16px;border-radius:0 4px 4px 0;font-size:.83rem;color:#7a6000;margin-bottom:24px">
          ⚠️ Este enlace tiene una validez de <strong>48 horas</strong>.
        </div>
        <p style="color:#aaa;font-size:.78rem;margin:0;line-height:1.6">
          Si el botón no funciona, copie y pegue este enlace en su navegador:<br>
          <span style="color:#1a5fa8;word-break:break-all">${urlFirma}</span>
        </p>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S.
      </p>
    </div>
  `;

  await transporter.sendMail({
    from: `"LOG&SER Gestión Documental" <${EMAIL_FROM}>`,
    to: email,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function notificarEvaluacionSSTCompletada({ email, nombreTrabajador, tipo, puntaje, resultado, urlDoc, emailUsuario }) {
  const asunto = `Evaluación de Inducción/Capacitación SST (${tipo}) Completada — LOG&SER`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo('#2ecc71')}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${nombreTrabajador}</h2>
        <p style="color:#555;margin:0 0 24px;font-size:.95rem;line-height:1.6">
          Su <strong>Evaluación de Inducción/Capacitación SST (${tipo})</strong> ha sido calificada y completada.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.9rem;margin-bottom:28px">
          <tr style="background:#f8f9fb;border-bottom:1px solid #eee">
            <td style="padding:10px 14px;color:#888;width:40%">Puntaje</td>
            <td style="padding:10px 14px;font-weight:700;color:#1a1a2e">${puntaje} / 13</td>
          </tr>
          <tr style="border-bottom:1px solid #eee">
            <td style="padding:10px 14px;color:#888">Resultado</td>
            <td style="padding:10px 14px;font-weight:700;color:${resultado === 'APROBADO' ? '#2ecc71' : '#e74c3c'}">${resultado}</td>
          </tr>
        </table>
        ${urlDoc ? `
        <div style="text-align:center;margin-bottom:28px">
          <a href="${urlDoc}" target="_blank"
             style="display:inline-block;background:#2ecc71;color:#fff;text-decoration:none;
                    padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700;letter-spacing:.3px">
            📄 Ver PDF de Evaluación
          </a>
        </div>
        ` : ''}
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S.
      </p>
    </div>
  `;

  await transporter.sendMail({
    from: `"LOG&SER Gestión Documental" <${EMAIL_FROM}>`,
    to: email,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function notificarFirmaCapacitacionSST({ email, nombreTrabajador, tema, urlFirma, emailUsuario }) {
  const asunto = `Evaluación de Capacitación SST — ${nombreTrabajador}`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo('#1abc9c')}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${nombreTrabajador}</h2>
        <p style="color:#555;margin:0 0 24px;font-size:.95rem;line-height:1.6">
          Le informamos que tiene una <strong>Evaluación de Capacitación SST</strong> pendiente de realizar con el tema: <strong>${tema}</strong>.
          Por favor, ingrese al enlace para responder las preguntas y registrar su firma digital.
        </p>
        <div style="text-align:center;margin-bottom:28px">
          <a href="${urlFirma}"
             style="display:inline-block;background:#1abc9c;color:#fff;text-decoration:none;
                    padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700;letter-spacing:.3px">
            ✍️ Responder y Firmar Evaluación
          </a>
        </div>
        <div style="background:#fffbea;border-left:4px solid #f0d060;padding:12px 16px;border-radius:0 4px 4px 0;font-size:.83rem;color:#7a6000;margin-bottom:24px">
          ⚠️ Este enlace tiene una validez de <strong>48 horas</strong>.
        </div>
        <p style="color:#aaa;font-size:.78rem;margin:0;line-height:1.6">
          Si el botón no funciona, copie y pegue este enlace en su navegador:<br>
          <span style="color:#1a5fa8;word-break:break-all">${urlFirma}</span>
        </p>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S.
      </p>
    </div>
  `;

  await transporter.sendMail({
    from: `"LOG&SER Gestión Documental" <${EMAIL_FROM}>`,
    to: email,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function notificarCapacitacionSSTCompletada({ email, nombreTrabajador, tema, puntaje, totalPreguntas, resultado, urlDoc, emailUsuario }) {
  const asunto = `Capacitación SST Completada — ${nombreTrabajador}`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo('#2ecc71')}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${nombreTrabajador}</h2>
        <p style="color:#555;margin:0 0 24px;font-size:.95rem;line-height:1.6">
          Su <strong>Evaluación de Capacitación SST</strong> (Tema: ${tema}) ha sido calificada y completada.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.9rem;margin-bottom:28px">
          <tr style="background:#f8f9fb;border-bottom:1px solid #eee">
            <td style="padding:10px 14px;color:#888;width:40%">Puntaje</td>
            <td style="padding:10px 14px;font-weight:700;color:#1a1a2e">${puntaje} / ${totalPreguntas}</td>
          </tr>
          <tr style="border-bottom:1px solid #eee">
            <td style="padding:10px 14px;color:#888">Resultado</td>
            <td style="padding:10px 14px;font-weight:700;color:${resultado === 'APROBADO' ? '#2ecc71' : '#e74c3c'}">${resultado}</td>
          </tr>
        </table>
        ${urlDoc ? `
        <div style="text-align:center;margin-bottom:28px">
          <a href="${urlDoc}" target="_blank"
             style="display:inline-block;background:#2ecc71;color:#fff;text-decoration:none;
                    padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700;letter-spacing:.3px">
            📄 Ver PDF de Evaluación
          </a>
        </div>
        ` : ''}
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S.
      </p>
    </div>
  `;

  await transporter.sendMail({
    from: `"LOG&SER Gestión Documental" <${EMAIL_FROM}>`,
    to: email,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function notificarMovilidadRegistrada({ emailUsuario, nombreCompleto, identificacion, operacionSede, cargo, seDesplaza, medioTransporte }) {
  const asunto = `Registro Movilidad y Riesgo Vial SST — ${nombreCompleto}`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo('#f59e0b')}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <div style="display:inline-block;background:#fef3c7;border:1px solid #fde68a;border-radius:6px;padding:8px 16px;margin-bottom:20px">
          <span style="color:#92400e;font-weight:700;font-size:.9rem">✅ Registro completado</span>
        </div>
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.1rem">Registro de Movilidad y Riesgo Vial SST</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.95rem;line-height:1.6">
          Se ha registrado/actualizado la información de movilidad y riesgo vial del siguiente trabajador:
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.9rem;margin-bottom:24px">
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888;width:40%">Trabajador</td><td style="padding:8px 12px;font-weight:700">${nombreCompleto}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Identificación</td><td style="padding:8px 12px">${identificacion}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Operación / Sede</td><td style="padding:8px 12px">${operacionSede || '—'}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Cargo</td><td style="padding:8px 12px">${cargo || '—'}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">¿Se desplaza?</td><td style="padding:8px 12px;font-weight:700;color:${seDesplaza === 'Sí' ? '#065f46' : '#991b1b'}">${seDesplaza}</td></tr>
          ${seDesplaza === 'Sí' ? `<tr><td style="padding:8px 12px;color:#888">Medio de transporte</td><td style="padding:8px 12px">${medioTransporte || '—'}</td></tr>` : ''}
        </table>
        <p style="color:#94a3b8;font-size:.8rem;margin:0">
          Este registro fue diligenciado a través del Sistema de Gestión Documental de LOG&amp;SER.
        </p>
      </div>
      <p style="text-align:center;color:#bbb;font-size:.75rem;margin-top:16px">
        Sistema de Gestión Documental — LOG&amp;SER S.A.S.
      </p>
    </div>`;

  const ccList = ['admin@logyser.com', 'sstadmon@logyser.com'];

  await transporter.sendMail({
    from: `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to: emailUsuario,
    cc: ccList.join(', '),
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

function cambioFilaHtml(label, valAntes, valDespues) {
  const a = valAntes || '—';
  const d = valDespues || '—';
  if (a === d) return '';
  return `
    <tr>
      <td style="border:1px solid #ddd;padding:8px"><strong>${label}</strong></td>
      <td style="border:1px solid #ddd;padding:8px;color:#c0392b">${a}</td>
      <td style="border:1px solid #ddd;padding:8px;color:#27ae60;font-weight:bold">${d}</td>
    </tr>
  `;
}

function cleanTrabajadorName(trabajador) {
  if (!trabajador) return '';
  if (typeof trabajador !== 'string') return trabajador;
  if (trabajador.includes(' ** ')) {
    return trabajador.split(' ** ')[1].trim();
  }
  return trabajador.trim();
}

async function notificarCambiosDotacion({ trabajador, identificacion, antes, despues }) {
  const nombreLimpio = cleanTrabajadorName(trabajador);
  const asunto = `Actualización de Datos de Dotación — ${nombreLimpio}`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;background:#fff;border:1px solid #eee">
        <h3 style="color:#1a1a2e;margin-top:0">Actualización de Datos de Dotación</h3>
        <p>El trabajador <strong>${nombreLimpio}</strong> (Identificación: <strong>${identificacion}</strong>) ha actualizado sus tallas de dotación:</p>
        <table style="width:100%;border-collapse:collapse;margin-top:14px">
          <thead>
            <tr style="background:#f2f2f2">
              <th style="border:1px solid #ddd;padding:8px;text-align:left">Campo</th>
              <th style="border:1px solid #ddd;padding:8px;text-align:left">Antes</th>
              <th style="border:1px solid #ddd;padding:8px;text-align:left">Ahora</th>
            </tr>
          </thead>
          <tbody>
            ${cambioFilaHtml('Camiseta', antes.Camiseta, despues.Camiseta)}
            ${cambioFilaHtml('Número (Buzo)', antes.Numero, despues.Numero)}
            ${cambioFilaHtml('Pantalón', antes.Pantalon, despues.Pantalon)}
            ${cambioFilaHtml('Botas', antes.Botas, despues.Botas)}
          </tbody>
        </table>
        ${botonEnlaceApp('/talenthub?tab=Sociodemografica', 'Ver datos del colaborador en LogyApp')}
      </div>
      ${FOOTER}
    </div>
  `;

  await transporter.sendMail({
    from: `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to: 'auxiliarcompras@logyser.com, logyserinventarios@gmail.com, admin@logyser.com',
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function notificarCambiosPersonales({ trabajador, identificacion, antes, despues }) {
  const nombreLimpio = cleanTrabajadorName(trabajador);
  const asunto = `Actualización de Datos Personales — ${nombreLimpio}`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;background:#fff;border:1px solid #eee">
        <h3 style="color:#1a1a2e;margin-top:0">Actualización de Datos Personales</h3>
        <p>El trabajador <strong>${nombreLimpio}</strong> (Identificación: <strong>${identificacion}</strong>) ha actualizado sus datos personales:</p>
        <table style="width:100%;border-collapse:collapse;margin-top:14px">
          <thead>
            <tr style="background:#f2f2f2">
              <th style="border:1px solid #ddd;padding:8px;text-align:left">Campo</th>
              <th style="border:1px solid #ddd;padding:8px;text-align:left">Antes</th>
              <th style="border:1px solid #ddd;padding:8px;text-align:left">Ahora</th>
            </tr>
          </thead>
          <tbody>
            ${cambioFilaHtml('Celular', antes.Celular, despues.Celular)}
            ${cambioFilaHtml('Email', antes.Email, despues.Email)}
            ${cambioFilaHtml('Contacto de Emergencia', antes.nombreEmergencia, despues.nombreEmergencia)}
            ${cambioFilaHtml('Teléfono de Emergencia', antes.telefonoEmergencia, despues.telefonoEmergencia)}
          </tbody>
        </table>
        ${botonEnlaceApp('/talenthub?tab=Sociodemografica', 'Ver datos del colaborador en LogyApp')}
      </div>
      ${FOOTER}
    </div>
  `;

  await transporter.sendMail({
    from: `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to: 'gestor.nomina@logyser.com, admin@logyser.com',
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function notificarCambiosBancos({ trabajador, identificacion, antes, despues, urlDoc }) {
  const nombreLimpio = cleanTrabajadorName(trabajador);
  const asunto = `Actualización de Datos Bancarios — ${nombreLimpio}`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;background:#fff;border:1px solid #eee">
        <h3 style="color:#1a1a2e;margin-top:0">Actualización de Información Bancaria</h3>
        <p>El trabajador <strong>${nombreLimpio}</strong> (Identificación: <strong>${identificacion}</strong>) ha actualizado sus datos de cuenta bancaria:</p>
        <table style="width:100%;border-collapse:collapse;margin-top:14px">
          <thead>
            <tr style="background:#f2f2f2">
              <th style="border:1px solid #ddd;padding:8px;text-align:left">Campo</th>
              <th style="border:1px solid #ddd;padding:8px;text-align:left">Antes</th>
              <th style="border:1px solid #ddd;padding:8px;text-align:left">Ahora</th>
            </tr>
          </thead>
          <tbody>
            ${cambioFilaHtml('Banco', antes.Banco, despues.Banco)}
            ${cambioFilaHtml('N° Cuenta Bancaria', antes.nCuentaBancaria, despues.nCuentaBancaria)}
          </tbody>
        </table>
        ${urlDoc ? `
        <div style="margin-top:20px;text-align:center">
          <a href="${urlDoc}" target="_blank" style="background:#10b981;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none;font-weight:bold;display:inline-block">Ver Certificación Bancaria</a>
        </div>
        ` : ''}
        ${botonEnlaceApp('/talenthub?tab=Sociodemografica', 'Ver datos bancarios en LogyApp')}
      </div>
      ${FOOTER}
    </div>
  `;

  await transporter.sendMail({
    from: `"LOG&SER Documentos" <${EMAIL_FROM}>`,
    to: 'contratacionnacional@logyser.com, gestor.nomina@logyser.com, admin@logyser.com',
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function notificarBloqueoAspirante({ emailUsuario, nombreAspirante, registeredID, extractedID }) {
  const asunto = `PROCESO BLOQUEADO — Aspirante con error de identificación`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo('#c0392b')}
      <div style="padding:24px;background:#fff;border:1px solid #eee">
        <h3 style="color:#c0392b;margin-top:0">Proceso de Selección Bloqueado</h3>
        <p>El aspirante cometió un error al digitar su número de identificación al registrarse en la plataforma y el proceso ha sido bloqueado automáticamente por seguridad.</p>
        <p><strong>Detalles del Aspirante:</strong></p>
        <table style="width:100%;border-collapse:collapse;margin-top:14px">
          <tr style="background:#f9f9f9">
            <td style="padding:8px;border:1px solid #ddd;font-weight:bold;width:40%">Nombre</td>
            <td style="padding:8px;border:1px solid #ddd">${nombreAspirante}</td>
          </tr>
          <tr>
            <td style="padding:8px;border:1px solid #ddd;font-weight:bold">Identificación Registrada</td>
            <td style="padding:8px;border:1px solid #ddd">${registeredID}</td>
          </tr>
          <tr style="background:#f9f9f9">
            <td style="padding:8px;border:1px solid #ddd;font-weight:bold">Cédula (Document AI)</td>
            <td style="padding:8px;border:1px solid #ddd;color:#c0392b;font-weight:bold">${extractedID}</td>
          </tr>
        </table>
        <p style="margin-top:20px;font-size:0.9rem;color:#555;line-height:1.6">
          <strong>Acción requerida:</strong> Se sugirió al aspirante volver a comenzar a diligenciar su hoja de vida en <strong>curriculum.logyser.com</strong>.
          Por favor, proceda a eliminar el registro errado de la base de datos.
        </p>
        ${botonEnlaceApp('/talenthub?tab=Aspirantes', 'Ir a TalentHub · Aspirantes')}
      </div>
      ${FOOTER}
    </div>
  `;

  const toEmails = ['seleccion@logyser.com', 'admin@logyser.com', 'contratacionnacional@logyser.com'];
  if (emailUsuario) {
    toEmails.push(emailUsuario);
  }

  await transporter.sendMail({
    from: `"LOG&SER Gestión Documental" <${EMAIL_FROM}>`,
    to: toEmails.join(', '),
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function notificarConfirmacionInventario({ operacion, categoria, mes, usuarioNombre, emailUsuario, pdfUrl, destinatarios }) {
  const asunto = `Confirmación de Inventario ${categoria} — ${operacion} — ${mes}`;

  // Mismo formato que las notificaciones de Retiro y Toma de Cargo: encabezado de color con
  // el logo incrustado (CID) y centrado; azul corporativo.
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:650px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <div style="display:inline-block;background:#eaf0fb;border:1px solid #b9c8e6;border-radius:6px;padding:6px 14px;margin-bottom:18px">
          <span style="color:${COLOR_ENCABEZADO_AZUL};font-weight:bold;font-size:.88rem">
            &#10004; INVENTARIO CONFIRMADO
          </span>
        </div>

        <h2 style="color:#1a1a2e;margin:0 0 8px">Confirmación de Inventario</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.92rem;line-height:1.5">
          Se ha registrado de forma oficial el acta de confirmación de inventario con los siguientes detalles:
        </p>

        <table style="width:100%;border-collapse:collapse;margin-bottom:20px;font-size:.92rem;border:1px solid #e0e0e0">
          <tr style="background:#f8f9fb">
            <td style="padding:10px 14px;color:#777;width:38%;border:1px solid #e0e0e0">Operación / Sede</td>
            <td style="padding:10px 14px;font-weight:bold;border:1px solid #e0e0e0;color:#1a1a2e">${operacion}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;color:#777;border:1px solid #e0e0e0">Categoría</td>
            <td style="padding:10px 14px;font-weight:bold;color:${COLOR_ENCABEZADO_AZUL};border:1px solid #e0e0e0">${categoria}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:10px 14px;color:#777;border:1px solid #e0e0e0">Período (Mes)</td>
            <td style="padding:10px 14px;border:1px solid #e0e0e0">${mes} (Mensual)</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;color:#777;border:1px solid #e0e0e0">Confirmado por</td>
            <td style="padding:10px 14px;border:1px solid #e0e0e0">${usuarioNombre || '—'}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:10px 14px;color:#777;border:1px solid #e0e0e0">Área</td>
            <td style="padding:10px 14px;border:1px solid #e0e0e0">Inventario</td>
          </tr>
        </table>

        <div style="text-align:center;margin-top:8px">
          <a href="${pdfUrl}" target="_blank" style="display:inline-block;padding:12px 24px;background-color:${COLOR_ENCABEZADO_AZUL};color:#ffffff;text-decoration:none;font-weight:bold;border-radius:6px">Ver Acta Firmada (PDF)</a>
        </div>
      </div>
      ${FOOTER}
    </div>`;

  await transporter.sendMail({
    from:    `"LOG&SER Inventarios" <${EMAIL_FROM}>`,
    to:      destinatarios.join(', '),
    cc:      emailUsuario || undefined,
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}


async function enviarEmailFirmaAtsTrabajador({ email, nombreTrabajador, operacion, muelle, vigencia, urlFirma }) {
  if (!email) return;
  const asunto = `Firma de Análisis de Trabajo Seguro (ATS) — ${operacion}${muelle ? ` — Muelle ${muelle}` : ''}`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
      ${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${nombreTrabajador}</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.95rem;line-height:1.6">
          Has sido incluido en el <strong>Análisis de Trabajo Seguro (ATS) Semanal</strong> para la operación <strong>${operacion}</strong>.
          Por favor ingresa al siguiente enlace para revisar las condiciones de seguridad, controles y registrar tu firma digital.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.9rem;margin-bottom:24px">
          <tr style="background:#f8f9fb">
            <td style="padding:8px 12px;color:#888;width:35%">Operación</td>
            <td style="padding:8px 12px;font-weight:700;color:#1a1a2e">${operacion}</td>
          </tr>${muelle ? `
          <tr>
            <td style="padding:8px 12px;color:#888">Muelle / Ubicación</td>
            <td style="padding:8px 12px;font-weight:700;color:#1a1a2e">${muelle}</td>
          </tr>` : ''}
          <tr style="background:#f8f9fb">
            <td style="padding:8px 12px;color:#888">Vigencia</td>
            <td style="padding:8px 12px;color:#1a1a2e">${vigencia}</td>
          </tr>
        </table>
        <div style="text-align:center;margin-bottom:24px">
          <a href="${urlFirma}"
             style="display:inline-block;background:#0A315D;color:#fff;text-decoration:none;
                    padding:13px 32px;border-radius:6px;font-size:0.98rem;font-weight:700;letter-spacing:.3px">
            ✍️ Revisar y Firmar ATS
          </a>
        </div>
        <p style="color:#888;font-size:.78rem;margin:0;line-height:1.5">
          Si el botón no funciona, copia y pega este enlace en tu navegador:<br>
          <span style="color:#1a5fa8;word-break:break-all">${urlFirma}</span>
        </p>
      </div>
      <p style="text-align:center;color:#999;font-size:.75rem;margin-top:14px">
        Sistema de Gestión Documental y SST — LOG&amp;SER S.A.S.
      </p>
    </div>`;

  await transporter.sendMail({
    from: `"LOG&SER SST" <${EMAIL_FROM}>`,
    to: email,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function enviarEmailFirmaAtsCoordinador({ email, nombreCoordinador, operacion, muelle, vigencia, urlFirma }) {
  if (!email) return;
  const asunto = `Firma Requerida: ATS Operación ${operacion}${muelle ? ` — Muelle ${muelle}` : ''}`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
      ${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${nombreCoordinador}</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.95rem;line-height:1.6">
          Se requiere su firma como <strong>Responsable / Coordinador de Operación</strong> en el siguiente Análisis de Trabajo Seguro (ATS) semanal:
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.9rem;margin-bottom:24px">
          <tr style="background:#f8f9fb">
            <td style="padding:8px 12px;color:#888;width:35%">Operación</td>
            <td style="padding:8px 12px;font-weight:700;color:#1a1a2e">${operacion}</td>
          </tr>${muelle ? `
          <tr>
            <td style="padding:8px 12px;color:#888">Muelle / Ubicación</td>
            <td style="padding:8px 12px;font-weight:700;color:#1a1a2e">${muelle}</td>
          </tr>` : ''}
          <tr style="background:#f8f9fb">
            <td style="padding:8px 12px;color:#888">Vigencia</td>
            <td style="padding:8px 12px;color:#1a1a2e">${vigencia}</td>
          </tr>
        </table>
        <div style="text-align:center;margin-bottom:24px">
          <a href="${urlFirma}"
             style="display:inline-block;background:#0A315D;color:#fff;text-decoration:none;
                    padding:13px 32px;border-radius:6px;font-size:0.98rem;font-weight:700;letter-spacing:.3px">
            ✍️ Firmar como Coordinador
          </a>
        </div>
        <p style="color:#888;font-size:.78rem;margin:0;line-height:1.5">
          Si el botón no funciona, copia y pega este enlace en tu navegador:<br>
          <span style="color:#1a5fa8;word-break:break-all">${urlFirma}</span>
        </p>
      </div>
      <p style="text-align:center;color:#999;font-size:.75rem;margin-top:14px">
        Sistema de Gestión Documental y SST — LOG&amp;SER S.A.S.
      </p>
    </div>`;

  await transporter.sendMail({
    from: `"LOG&SER SST" <${EMAIL_FROM}>`,
    to: email,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function enviarEmailFirmaAtsSst({ email, nombreSst, operacion, muelle, vigencia, urlFirma }) {
  if (!email) return;
  const asunto = `Firma Requerida: ATS Operación ${operacion} — Responsable SST`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
      ${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${nombreSst}</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.95rem;line-height:1.6">
          Se encuentra disponible para su firma como <strong>Responsable SST</strong> el Análisis de Trabajo Seguro (ATS):
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.9rem;margin-bottom:24px">
          <tr style="background:#f8f9fb">
            <td style="padding:8px 12px;color:#888;width:35%">Operación</td>
            <td style="padding:8px 12px;font-weight:700;color:#1a1a2e">${operacion}</td>
          </tr>${muelle ? `
          <tr>
            <td style="padding:8px 12px;color:#888">Muelle / Ubicación</td>
            <td style="padding:8px 12px;font-weight:700;color:#1a1a2e">${muelle}</td>
          </tr>` : ''}
          <tr style="background:#f8f9fb">
            <td style="padding:8px 12px;color:#888">Vigencia</td>
            <td style="padding:8px 12px;color:#1a1a2e">${vigencia}</td>
          </tr>
        </table>
        <div style="text-align:center;margin-bottom:24px">
          <a href="${urlFirma}"
             style="display:inline-block;background:#0A315D;color:#fff;text-decoration:none;
                    padding:13px 32px;border-radius:6px;font-size:0.98rem;font-weight:700;letter-spacing:.3px">
            ✍️ Firmar como Responsable SST
          </a>
        </div>
      </div>
      <p style="text-align:center;color:#999;font-size:.75rem;margin-top:14px">
        Sistema de Gestión Documental y SST — LOG&amp;SER S.A.S.
      </p>
    </div>`;

  await transporter.sendMail({
    from: `"LOG&SER SST" <${EMAIL_FROM}>`,
    to: email,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

module.exports = {
  enviarEmailFirmaAtsTrabajador,
  enviarEmailFirmaAtsCoordinador,
  enviarEmailFirmaAtsSst,
  notificarConfirmacionInventario,
  notificarBloqueoAspirante,
  notificarNuevoTraslado,
  notificarFirmaTrabajador,
  notificarDocumentoGenerado,
  notificarRetiro,
  notificarFirmaRenuncia,
  notificarRenunciaFirmada,
  notificarIngreso,
  notificarAreaPazYSalvo,
  notificarPazYSalvoTrabajador,
  notificarPazYSalvoCompletado,
  notificarDocumentoRetiroTrabajador,
  notificarDocumentosRetiroConcluidos,
  notificarAutorizacionCesantiasNomina,
  notificarSolicitudCambioEstado,
  enviarEmailAsistencia,
  notificarFirmaPruebaConsumo,
  notificarPruebaConsumoFirmada,
  enviarCorreoFirmaTrabajadorSST,
  enviarNotificacionTrabajadorFirmoSST,
  enviarCorreoFirmaLiderSST,
  enviarNotificacionCompletadoSST,
  notificarFirmaEvaluacionSST,
  notificarEvaluacionSSTCompletada,
  notificarFirmaCapacitacionSST,
  notificarCapacitacionSSTCompletada,
  notificarCambiosDotacion,
  notificarCambiosPersonales,
  notificarCambiosBancos,
  transporter,
};

async function notificarReportePendientes(records) {
  const asunto = 'Reporte Diario de Servicios con Forma de Pago Pendiente (4) — LOG&SER';
  let cuerpo = '';

  if (!records || records.length === 0) {
    cuerpo = `
      <div style="font-family:Arial,sans-serif;max-width:800px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
        <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
          <h2 style="color:#1a1a2e;margin-top:0">Reporte de Forma de Pago Pendiente</h2>
          <p style="color:#555">
            El proceso diario de actualización automática se ejecutó correctamente y <strong>no hay servicios pendientes</strong> de recaudo (Forma de Pago = 4) registrados en el sistema en este momento.
          </p>
        </div>
        ${FOOTER}
      </div>`;
  } else {
    const tableRows = records.map(r => `
      <tr>
        <td style="padding:8px; border:1px solid #ddd;">${r.IdServicio}</td>
        <td style="padding:8px; border:1px solid #ddd;">${r.IdRecibo || '—'}</td>
        <td style="padding:8px; border:1px solid #ddd; font-weight:bold; color:#d68910;">${r.Operacion || '—'}</td>
        <td style="padding:8px; border:1px solid #ddd;">${formatFecha(r.HoraInicio)}</td>
        <td style="padding:8px; border:1px solid #ddd;">${r.Usuario || '—'}</td>
      </tr>
    `).join('');

    cuerpo = `
      <div style="font-family:Arial,sans-serif;max-width:800px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
        <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
          <h2 style="color:#1a1a2e;margin-top:0">Reporte de Servicios con Forma de Pago Pendiente</h2>
          <p style="color:#555">
            A continuación se detallan todos los registros que se encuentran en estado de pago <strong>Pendiente (Forma de Pago = 4)</strong>. 
          </p>
          <div style="margin:16px 0;padding:12px;background:#fffbea;border-left:4px solid #f0d060;font-size:.88rem;color:#7a6000">
            <strong>Nota de Contexto:</strong><br>
            • Los códigos de pago <strong>1 (Efectivo)</strong> y <strong>2 (Transferencia)</strong> corresponden a recaudos que deben recibirse el mismo día del servicio (cuyo recibo pasa a <strong>Verde</strong> al ser pagado).<br>
            • Si un servicio de días anteriores permanece en <strong>Amarillo</strong>, se actualiza automáticamente a <strong>Pendiente (4)</strong> para el respectivo seguimiento administrativo.
          </div>
          <p style="color:#555;font-weight:bold;margin-bottom:8px">
            Total de registros pendientes en el informe: ${records.length}
          </p>
          <table style="width:100%;border-collapse:collapse;margin-top:8px;font-size:.85rem;border:1px solid #ddd">
            <thead>
              <tr style="background:#f8f9fb">
                <th style="padding:8px; border:1px solid #ddd; text-align:left;">ID Servicio</th>
                <th style="padding:8px; border:1px solid #ddd; text-align:left;">ID Recibo</th>
                <th style="padding:8px; border:1px solid #ddd; text-align:left;">Operación</th>
                <th style="padding:8px; border:1px solid #ddd; text-align:left;">Fecha</th>
                <th style="padding:8px; border:1px solid #ddd; text-align:left;">Usuario</th>
              </tr>
            </thead>
            <tbody>
              ${tableRows}
            </tbody>
          </table>
          ${botonEnlaceApp('/contabilidad?tab=formaspago', 'Ver formas de pago en LogyApp')}
        </div>
        ${FOOTER}
      </div>`;
  }

  await transporter.sendMail({
    from: `"LOG&SER Facturación" <${EMAIL_FROM}>`,
    to: [
      'jefe.facturacion@logyser.com',
      'facturacion.electronica@logyser.com',
      'auditoria.recaudo@logyser.com'
    ].join(', '),
    cc: 'admin@logyser.com',
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

// Destinatarios: Auxiliar y Coordinador de la Operación (o AuxiliarR/CoordinadorR de la Regional si la
// Operación no tiene responsables), igual que el reporte de "Tomó Cargo" pendiente.
async function notificarPendientesCoordinador({ destinatarios, copia = [], nombres, tipoScope, scope, records }) {
  const asunto = `Servicios con Forma de Pago Pendiente (4) — ${tipoScope}: ${scope} — LOG&SER`;
  const lista = (nombres || []).filter(Boolean);
  const saludo = lista.length > 1 ? `${lista.slice(0, -1).join(', ')} y ${lista[lista.length - 1]}` : (lista[0] || 'equipo');

  const tableRows = records.map(r => `
    <tr>
      <td style="padding:8px; border:1px solid #ddd;">${r.IdServicio}</td>
      <td style="padding:8px; border:1px solid #ddd;">${r.IdRecibo || '—'}</td>
      <td style="padding:8px; border:1px solid #ddd; font-weight:bold; color:#d68910;">${r.Operacion || '—'}</td>
      <td style="padding:8px; border:1px solid #ddd;">${formatFecha(r.HoraInicio)}</td>
      <td style="padding:8px; border:1px solid #ddd;">${r.Usuario || '—'}</td>
    </tr>
  `).join('');

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:800px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin-top:0">Hola, ${saludo}</h2>
        <p style="color:#555">
          Le informamos que tiene servicios en estado de pago <strong>Pendiente (Forma de Pago = 4)</strong> para su asignación (${tipoScope}: <strong>${scope}</strong>).
        </p>
        <div style="margin:16px 0;padding:12px;background:#fffbea;border-left:4px solid #f0d060;font-size:.88rem;color:#7a6000">
          <strong>Nota de Contexto:</strong><br>
          • Los códigos de pago <strong>1 (Efectivo)</strong> y <strong>2 (Transferencia)</strong> corresponden a recaudos que deben recibirse el mismo día del servicio (cuyo recibo pasa a <strong>Verde</strong> al ser pagado).<br>
          • Si un servicio de días anteriores permanece en <strong>Amarillo</strong>, se actualiza automáticamente a <strong>Pendiente (4)</strong> para el respectivo seguimiento administrativo.
        </div>
        <p style="color:#555;font-weight:bold;margin-bottom:8px">
          Total de registros pendientes en su área: ${records.length}
        </p>
        <table style="width:100%;border-collapse:collapse;margin-top:8px;font-size:.85rem;border:1px solid #ddd">
          <thead>
            <tr style="background:#f8f9fb">
              <th style="padding:8px; border:1px solid #ddd; text-align:left;">ID Servicio</th>
              <th style="padding:8px; border:1px solid #ddd; text-align:left;">ID Recibo</th>
              <th style="padding:8px; border:1px solid #ddd; text-align:left;">Operación</th>
              <th style="padding:8px; border:1px solid #ddd; text-align:left;">Fecha</th>
              <th style="padding:8px; border:1px solid #ddd; text-align:left;">Usuario</th>
            </tr>
          </thead>
          <tbody>
            ${tableRows}
          </tbody>
        </table>
        ${botonEnlaceApp('/contabilidad?tab=formaspago', 'Gestionar formas de pago en LogyApp')}
      </div>
      ${FOOTER}
    </div>`;

  await transporter.sendMail({
    from: `"LOG&SER Facturación" <${EMAIL_FROM}>`,
    to: (destinatarios || []).join(', '),
    cc: ['admin@logyser.com', ...copia].join(', '),
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

// ── Consignaciones atrasadas (7:40 a. m.) ───────────────────────────────────
// El efectivo de un día se consigna al día siguiente; atrasado = días de antes de ayer sin comprobante.
const DIAS_SEMANA_CORTO = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const MESES_CORTO = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function fechaLegibleConsig(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso || '—';
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
  return `${DIAS_SEMANA_CORTO[d.getUTCDay()]} ${+m[3]} ${MESES_CORTO[+m[2] - 1]}`;
}
function pesosConsig(v) {
  return `$ ${Math.round(Number(v) || 0).toLocaleString('es-CO')}`;
}
function escConsig(v) {
  return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function notificarConsignacionesAtrasadasReporte({ destinatarios, fechaReporte, fechaLimite, desde, atrasadas, alDia }) {
  const totalGeneral = atrasadas.reduce((s, o) => s + o.totalAtrasado, 0);
  const asunto = atrasadas.length
    ? `Consignaciones atrasadas — ${atrasadas.length} operación(es) — ${fechaLegibleConsig(fechaReporte)} — LOG&SER`
    : `Consignaciones al día — ${fechaLegibleConsig(fechaReporte)} — LOG&SER`;

  const filas = atrasadas.map(o => `
    <tr>
      <td style="padding:8px;border:1px solid #ddd;font-weight:bold">${escConsig(o.operacion)}<div style="font-weight:normal;color:#888;font-size:.78rem">${escConsig(o.regional || '')}</div></td>
      <td style="padding:8px;border:1px solid #ddd;text-align:center;font-weight:bold;color:${o.atrasados.length >= 3 ? '#c0392b' : '#d68910'}">${o.atrasados.length}</td>
      <td style="padding:8px;border:1px solid #ddd">${o.atrasados.map(d => `${fechaLegibleConsig(d.dia)} <span style="color:#888">(${pesosConsig(d.total)}${d.totalDia && d.total < d.totalDia ? ` de ${pesosConsig(d.totalDia)}` : ''})</span>`).join('<br>')}</td>
      <td style="padding:8px;border:1px solid #ddd;text-align:right;white-space:nowrap">${pesosConsig(o.totalAtrasado)}</td>
    </tr>`).join('');

  const tabla = atrasadas.length ? `
        <table style="width:100%;border-collapse:collapse;margin-top:8px;font-size:.85rem;border:1px solid #ddd">
          <thead>
            <tr style="background:#f8f9fb">
              <th style="padding:8px;border:1px solid #ddd;text-align:left">Operación</th>
              <th style="padding:8px;border:1px solid #ddd;text-align:center">Días atrasados</th>
              <th style="padding:8px;border:1px solid #ddd;text-align:left">Días sin consignar (valor pendiente)</th>
              <th style="padding:8px;border:1px solid #ddd;text-align:right">Total</th>
            </tr>
          </thead>
          <tbody>${filas}
            <tr style="background:#f8f9fb;font-weight:bold">
              <td style="padding:8px;border:1px solid #ddd" colspan="3">Total sin consignar</td>
              <td style="padding:8px;border:1px solid #ddd;text-align:right;white-space:nowrap">${pesosConsig(totalGeneral)}</td>
            </tr>
          </tbody>
        </table>` : `
        <div style="margin:16px 0;padding:12px;background:#eafaf1;border-left:4px solid #27ae60;color:#1e7e4a">
          Todas las operaciones con efectivo están al día con sus consignaciones.
        </div>`;

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:800px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin-top:0">Reporte de consignaciones atrasadas</h2>
        <p style="color:#555">
          El efectivo de cada día debe consignarse al día siguiente. Hoy (${fechaLegibleConsig(fechaReporte)}) aún se puede
          consignar lo de ayer, por lo que se consideran <strong>atrasados</strong> los días hasta el
          <strong>${fechaLegibleConsig(fechaLimite)}</strong> que no están cubiertos por una consignación
          (revisión desde el ${fechaLegibleConsig(desde)}).
        </p>
        <p style="color:#888;font-size:.8rem">
          Si una operación consigna varios días juntos, lo que la consignación trae de más sobre su propio día cubre
          los días anteriores sin comprobante, empezando por los más antiguos. Cuando un día está cubierto solo en parte se muestra lo que falta.
        </p>
        <p style="color:#555;font-weight:bold;margin-bottom:8px">Operaciones atrasadas: ${atrasadas.length}</p>
        ${tabla}
        <p style="color:#555;font-weight:bold;margin:20px 0 6px">Operaciones al día: ${alDia.length}</p>
        <p style="color:#555;font-size:.85rem;margin-top:0">${alDia.length ? alDia.map(escConsig).join(', ') : '—'}</p>
        <p style="color:#888;font-size:.8rem;margin-top:20px">
          Los responsables de cada operación atrasada recibieron un aviso informativo. El detalle está en
          Contabilidad › Consignaciones.
        </p>
        ${botonEnlaceApp('/contabilidad?tab=consignaciones', 'Ver consignaciones en LogyApp')}
      </div>
      ${FOOTER}
    </div>`;

  await transporter.sendMail({
    from: `"LOG&SER Contabilidad" <${EMAIL_FROM}>`,
    to: destinatarios.join(', '),
    cc: 'admin@logyser.com',
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

// operaciones: [{ operacion, dias: [{ dia, servicios, total, totalDia }], totalAtrasado }]. Varias operaciones
// van juntas cuando tienen los mismos destinatarios (p. ej. las que caen en los responsables de la regional).
async function notificarConsignacionesAtrasadasOperacion({ destinatarios, copia = [], nombres, regional = '', operaciones, fechaLimite }) {
  const lista = (nombres || []).filter(Boolean);
  const saludo = lista.length > 1 ? `${lista.slice(0, -1).join(', ')} y ${lista[lista.length - 1]}` : (lista[0] || 'equipo');
  const varias = operaciones.length > 1;
  const asunto = varias
    ? `Recordatorio: consignaciones pendientes — ${regional ? `Regional: ${regional}` : `${operaciones.length} operaciones`} — LOG&SER`
    : `Recordatorio: consignaciones pendientes — Operación: ${operaciones[0].operacion} — LOG&SER`;
  const totalGeneral = operaciones.reduce((s, o) => s + o.totalAtrasado, 0);

  const tablaOperacion = (o) => `
        ${varias ? `<h3 style="color:#000b59;font-size:.95rem;margin:18px 0 4px">${escConsig(o.operacion)}</h3>` : ''}
        <table style="width:100%;border-collapse:collapse;margin-top:6px;font-size:.85rem;border:1px solid #ddd">
          <thead>
            <tr style="background:#f8f9fb">
              <th style="padding:8px;border:1px solid #ddd;text-align:left">Día</th>
              <th style="padding:8px;border:1px solid #ddd;text-align:center">Servicios en efectivo</th>
              <th style="padding:8px;border:1px solid #ddd;text-align:right">Valor pendiente</th>
            </tr>
          </thead>
          <tbody>${o.dias.map(d => `
            <tr>
              <td style="padding:8px;border:1px solid #ddd">${fechaLegibleConsig(d.dia)}</td>
              <td style="padding:8px;border:1px solid #ddd;text-align:center">${d.servicios}</td>
              <td style="padding:8px;border:1px solid #ddd;text-align:right;white-space:nowrap">${pesosConsig(d.total)}${d.totalDia && d.total < d.totalDia ? `<div style="color:#888;font-size:.75rem">de ${pesosConsig(d.totalDia)}</div>` : ''}</td>
            </tr>`).join('')}
            <tr style="background:#f8f9fb;font-weight:bold">
              <td style="padding:8px;border:1px solid #ddd" colspan="2">Total pendiente${varias ? ` — ${escConsig(o.operacion)}` : ''}</td>
              <td style="padding:8px;border:1px solid #ddd;text-align:right;white-space:nowrap">${pesosConsig(o.totalAtrasado)}</td>
            </tr>
          </tbody>
        </table>`;

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:800px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin-top:0">Hola, ${escConsig(saludo)}</h2>
        <p style="color:#555">
          ${varias
            ? `Le recordamos que en estas operaciones${regional ? ` de la regional <strong>${escConsig(regional)}</strong>` : ''} hay días con efectivo que aún no tienen consignación registrada:
               <strong>${operaciones.map(o => escConsig(o.operacion)).join(', ')}</strong>.`
            : `Le recordamos que en la operación <strong>${escConsig(operaciones[0].operacion)}</strong> hay días con efectivo que aún no tienen consignación registrada.`}
          Lo recaudado cada día debe consignarse al día siguiente.
        </p>
        <div style="margin:16px 0;padding:12px;background:#eef3fb;border-left:4px solid #000b59;font-size:.88rem;color:#000b59">
          Este mensaje es informativo. Le pedimos registrar las consignaciones pendientes en
          <strong>Contabilidad › Consignaciones</strong> para que no se acumulen más días.
        </div>
        ${operaciones.map(tablaOperacion).join('')}
        ${varias ? `<p style="color:#1a1a2e;font-weight:bold;margin-top:14px;text-align:right">Total pendiente: ${pesosConsig(totalGeneral)}</p>` : ''}
        <p style="color:#888;font-size:.8rem;margin-top:16px">
          Incluye los días hasta el ${fechaLegibleConsig(fechaLimite)}. Lo de ayer todavía se puede consignar hoy.
        </p>
        ${botonEnlaceApp('/contabilidad?tab=consignaciones', 'Ir a Contabilidad · Consignaciones')}
      </div>
      ${FOOTER}
    </div>`;

  await transporter.sendMail({
    from: `"LOG&SER Contabilidad" <${EMAIL_FROM}>`,
    to: destinatarios.join(', '),
    cc: ['admin@logyser.com', ...copia].join(', '),
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

// ── Reporte diario de "Tomó Cargo" pendiente ────────────────────────────────
// A las 7:30am se avisa a los responsables de cada Operación (o Regional, si
// no hay Auxiliar/Coordinador en la Operación) sobre los ingresos cuya Fecha
// de Ingreso ya pasó y que aún no han sido confirmados con el botón "Tomó Cargo".
async function notificarTomoCargoPendiente({ destinatarios, copia = [], scopeLabel, registros }) {
  const asunto = `Ingresos sin confirmar "Tomó Cargo" — ${scopeLabel} — LOG&SER`;

  const tableRows = registros.map(r => `
    <tr>
      <td style="padding:8px; border:1px solid #ddd;">${r.trabajador}</td>
      <td style="padding:8px; border:1px solid #ddd;">${r.cargo || '—'}</td>
      <td style="padding:8px; border:1px solid #ddd;">${r.operacion || '—'}</td>
      <td style="padding:8px; border:1px solid #ddd; font-weight:bold; color:#d68910;">${formatFecha(r.fechaIngreso)}</td>
    </tr>
  `).join('');

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:800px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo('#e67e22')}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin-top:0">Ingresos pendientes de confirmar</h2>
        <p style="color:#555">
          Los siguientes trabajadores ya tienen registrada una Fecha de Ingreso anterior a hoy, pero aún no se ha
          confirmado en Nómina que efectivamente <strong>tomaron el cargo</strong> (${scopeLabel}).
        </p>
        <div style="margin:16px 0;padding:12px;background:#fffbea;border-left:4px solid #f0d060;font-size:.88rem;color:#7a6000">
          Por favor confirme cuanto antes en el módulo de Nómina (pestaña Activos) si el trabajador tomó el cargo,
          para mantener el registro al día.
        </div>
        <p style="color:#555;font-weight:bold;margin-bottom:8px">Total de ingresos sin confirmar: ${registros.length}</p>
        <table style="width:100%;border-collapse:collapse;margin-top:8px;font-size:.85rem;border:1px solid #ddd">
          <thead>
            <tr style="background:#f8f9fb">
              <th style="padding:8px; border:1px solid #ddd; text-align:left;">Trabajador</th>
              <th style="padding:8px; border:1px solid #ddd; text-align:left;">Cargo</th>
              <th style="padding:8px; border:1px solid #ddd; text-align:left;">Operación</th>
              <th style="padding:8px; border:1px solid #ddd; text-align:left;">Fecha de Ingreso</th>
            </tr>
          </thead>
          <tbody>${tableRows}</tbody>
        </table>
        ${botonEnlaceApp('/nomina?tab=activos', 'Confirmar toma de cargo en LogyApp')}
      </div>
      ${FOOTER}
    </div>`;

  await transporter.sendMail({
    from:    `"LOG&SER Nómina" <${EMAIL_FROM}>`,
    to:      destinatarios.join(', '),
    cc:      ['admin@logyser.com', 'contratacionnacional@logyser.com', ...copia].join(', '),
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

// ── Notificación de Confirmación de "Tomó Cargo" ─────────────────────────
// Para y Copia se resuelven desde Config_Parametros según los roles configurados.
async function notificarTomoCargoConfirmado({
  trabajador,
  identificacion,
  cargo,
  operacion,
  regional,
  fechaIngreso,
  fechaConfirmacion,
  usuarioConfirmador,
}) {
  const partes = String(trabajador || '').split(' ** ');
  const nombreLimpio = (partes.length > 1 ? partes[1] : (trabajador || '')).trim();
  const opLabel = operacion || regional || 'LOG&SER';
  const asunto = `Confirmación de toma de cargo — ${nombreLimpio} — ${opLabel} — LOG&SER`;

  const conceptos = [
    'Notificación toma de cargo - Para:',
    'Notificación toma de cargo - Copia:',
  ];
  const [paramRows] = await pool.execute(
    'SELECT Concepto, Parametro FROM Config_Parametros WHERE Concepto IN (?, ?)',
    conceptos
  );
  const parametros = new Map(paramRows.map(row => [row.Concepto, row.Parametro || '']));
  const obtenerRoles = concepto => (parametros.get(concepto) || '')
    .split(',')
    .map(rol => rol.trim())
    .filter(Boolean);
  const destinatariosPara = await resolverEmailsRolesPorOperacion(
    obtenerRoles(conceptos[0]),
    operacion
  );
  const destinatariosCC = await resolverEmailsRolesPorOperacion(
    obtenerRoles(conceptos[1]),
    operacion
  );
  if (!destinatariosPara.length) {
    throw new Error(`No hay destinatarios configurados para "${conceptos[0]}"`);
  }
  const paraUnicos = [...new Set(destinatariosPara)];
  const paraSet = new Set(paraUnicos);
  const ccUnicos = [...new Set(destinatariosCC)].filter(email => !paraSet.has(email));

  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:650px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo('#27ae60')}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <div style="display:inline-block;background:#eafaf1;border:1px solid #a9dfbf;border-radius:6px;padding:6px 14px;margin-bottom:18px">
          <span style="color:#1e8449;font-weight:bold;font-size:.88rem">
            &#10004; TOMA DE CARGO CONFIRMADA
          </span>
        </div>

        <h2 style="color:#1a1a2e;margin:0 0 8px">Confirmación de Toma de Cargo</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.92rem;line-height:1.5">
          Se ha confirmado en el sistema que el siguiente colaborador tomó posesión de su cargo e inició labores efectivamente en la operación.
        </p>

        <table style="width:100%;border-collapse:collapse;margin-bottom:20px;font-size:.92rem;border:1px solid #e0e0e0">
          <tr style="background:#f8f9fb">
            <td style="padding:10px 14px;color:#777;width:38%;border:1px solid #e0e0e0">Trabajador</td>
            <td style="padding:10px 14px;font-weight:bold;border:1px solid #e0e0e0;color:#1a1a2e">${nombreLimpio}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;color:#777;border:1px solid #e0e0e0">Identificación</td>
            <td style="padding:10px 14px;border:1px solid #e0e0e0">${identificacion || '—'}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:10px 14px;color:#777;border:1px solid #e0e0e0">Cargo</td>
            <td style="padding:10px 14px;font-weight:bold;color:#1e8449;border:1px solid #e0e0e0">${cargo || '—'}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;color:#777;border:1px solid #e0e0e0">Operación</td>
            <td style="padding:10px 14px;font-weight:bold;border:1px solid #e0e0e0">${operacion || '—'}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:10px 14px;color:#777;border:1px solid #e0e0e0">Regional</td>
            <td style="padding:10px 14px;border:1px solid #e0e0e0">${regional || '—'}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;color:#777;border:1px solid #e0e0e0">Fecha de ingreso</td>
            <td style="padding:10px 14px;font-weight:bold;color:#d68910;border:1px solid #e0e0e0">${formatFecha(fechaIngreso) || '—'}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:10px 14px;color:#777;border:1px solid #e0e0e0">Confirmado por</td>
            <td style="padding:10px 14px;border:1px solid #e0e0e0">${usuarioConfirmador || '—'}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;color:#777;border:1px solid #e0e0e0">Fecha de confirmación</td>
            <td style="padding:10px 14px;border:1px solid #e0e0e0">${fechaConfirmacion || '—'}</td>
          </tr>
        </table>

        <div style="padding:12px 16px;background:#eafaf1;border-left:4px solid #27ae60;border-radius:0 4px 4px 0;color:#1e6f3e;font-size:.88rem;line-height:1.5">
          Este registro confirma el inicio de actividades para efectos de contratación, nómina y seguimiento operativo.
        </div>
        ${botonEnlaceApp('/nomina?tab=activos', 'Ver nómina en LogyApp')}
      </div>
      ${FOOTER}
    </div>`;

  await transporter.sendMail({
    from: `"LOG&SER Nómina" <${EMAIL_FROM}>`,
    to: paraUnicos.join(', '),
    cc: ccUnicos.length ? ccUnicos.join(', ') : undefined,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

// ── Notificación de Transferencia de Inventario (Kardex_Pendiente) ─────────

async function notificarTransferenciaDespachada({ operacionOrigen, operacionDestino, categoria, usuarioNombre, destinatarios, copia = [] }) {
  const asunto = `Transferencia de inventario despachada — ${categoria} — ${operacionOrigen} → ${operacionDestino}`;

  // Mismo formato que Confirmación de Inventario, Retiro y Toma de Cargo: encabezado de color
  // con el logo incrustado (CID) y centrado; azul corporativo.
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:650px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <div style="display:inline-block;background:#fff8e1;border:1px solid #f0d060;border-radius:6px;padding:6px 14px;margin-bottom:18px">
          <span style="color:#7a6000;font-weight:bold;font-size:.88rem">
            &#128666; TRANSFERENCIA DESPACHADA
          </span>
        </div>

        <h2 style="color:#1a1a2e;margin:0 0 8px">Transferencia de inventario registrada</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.92rem;line-height:1.5">
          Se ha registrado una transferencia de inventario de <strong>${categoria}</strong> desde la operación de origen.
          Tan pronto llegue a la operación destino, debe confirmarse su recepción en la plataforma <strong>LogyApp</strong>.
        </p>

        <table style="width:100%;border-collapse:collapse;margin-bottom:20px;font-size:.92rem;border:1px solid #e0e0e0">
          <tr style="background:#f8f9fb">
            <td style="padding:10px 14px;color:#777;width:38%;border:1px solid #e0e0e0">Categoría</td>
            <td style="padding:10px 14px;font-weight:bold;border:1px solid #e0e0e0;color:#1a1a2e">${categoria}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;color:#777;border:1px solid #e0e0e0">Operación origen</td>
            <td style="padding:10px 14px;border:1px solid #e0e0e0">${operacionOrigen}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:10px 14px;color:#777;border:1px solid #e0e0e0">Operación destino</td>
            <td style="padding:10px 14px;font-weight:bold;color:${COLOR_ENCABEZADO_AZUL};border:1px solid #e0e0e0">${operacionDestino}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;color:#777;border:1px solid #e0e0e0">Registrado por</td>
            <td style="padding:10px 14px;border:1px solid #e0e0e0">${usuarioNombre || '—'}</td>
          </tr>
        </table>

        <div style="padding:12px 16px;background:#fffbea;border-left:4px solid #f0d060;border-radius:0 4px 4px 0;color:#7a6000;font-size:.88rem;line-height:1.5">
          Estado: <strong>Pendiente de recepción en destino</strong> — ingrese a LogyApp para confirmar la recepción cuando llegue.
        </div>
        ${botonEnlaceApp('/inventario?tab=pendienterecibir', 'Recibir transferencia en LogyApp')}
      </div>
      ${FOOTER}
    </div>`;

  await transporter.sendMail({
    from:    `"LOG&SER Inventarios" <${EMAIL_FROM}>`,
    to:      destinatarios.join(', '),
    cc:      copia.length ? copia.join(', ') : undefined,
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function notificarTransferenciaRecibida({ operacionOrigen, operacionDestino, categoria, colaboradorReceptor, pdfUrl, emailUsuarioDespacha, copia = [] }) {
  const asunto = `Transferencia de inventario recibida — ${categoria} — ${operacionOrigen} → ${operacionDestino}`;

  // Mismo formato que Confirmación de Inventario, Retiro y Toma de Cargo: encabezado de color
  // con el logo incrustado (CID) y centrado; azul corporativo.
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:650px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <div style="display:inline-block;background:#eafaf1;border:1px solid #a9dfbf;border-radius:6px;padding:6px 14px;margin-bottom:18px">
          <span style="color:#1e8449;font-weight:bold;font-size:.88rem">
            &#10004; TRANSFERENCIA RECIBIDA
          </span>
        </div>

        <h2 style="color:#1a1a2e;margin:0 0 8px">La transferencia que registraste fue recibida</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.92rem;line-height:1.5">
          La transferencia de inventario de <strong>${categoria}</strong> que registraste ya fue confirmada en la operación destino.
        </p>

        <table style="width:100%;border-collapse:collapse;margin-bottom:20px;font-size:.92rem;border:1px solid #e0e0e0">
          <tr style="background:#f8f9fb">
            <td style="padding:10px 14px;color:#777;width:38%;border:1px solid #e0e0e0">Categoría</td>
            <td style="padding:10px 14px;font-weight:bold;border:1px solid #e0e0e0;color:#1a1a2e">${categoria}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;color:#777;border:1px solid #e0e0e0">Operación origen</td>
            <td style="padding:10px 14px;border:1px solid #e0e0e0">${operacionOrigen}</td>
          </tr>
          <tr style="background:#f8f9fb">
            <td style="padding:10px 14px;color:#777;border:1px solid #e0e0e0">Operación destino</td>
            <td style="padding:10px 14px;font-weight:bold;color:${COLOR_ENCABEZADO_AZUL};border:1px solid #e0e0e0">${operacionDestino}</td>
          </tr>
          <tr>
            <td style="padding:10px 14px;color:#777;border:1px solid #e0e0e0">Recibido por</td>
            <td style="padding:10px 14px;border:1px solid #e0e0e0">${colaboradorReceptor || '—'}</td>
          </tr>
        </table>

        ${pdfUrl ? `<div style="text-align:center;margin-top:8px"><a href="${pdfUrl}" target="_blank" style="display:inline-block;padding:12px 24px;background-color:${COLOR_ENCABEZADO_AZUL};color:#ffffff;text-decoration:none;font-weight:bold;border-radius:6px">Ver Acta de Recepción (PDF)</a></div>` : ''}
      </div>
      ${FOOTER}
    </div>`;

  await transporter.sendMail({
    from:    `"LOG&SER Inventarios" <${EMAIL_FROM}>`,
    to:      emailUsuarioDespacha,
    cc:      copia.length ? copia.join(', ') : undefined,
    subject: asunto,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

// Correo (Maestro_Usuarios.Email) del usuario que ejecuta una acción, para ponerlo en copia.
async function correoUsuarioPorId(usuarioId) {
  if (!usuarioId) return '';
  try {
    const [rows] = await pool.execute('SELECT Email FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuarioId]);
    const email = rows.length ? String(rows[0].Email || '').trim() : '';
    return email.includes('@') ? email : '';
  } catch (err) {
    console.error('[email] No se pudo obtener el correo del usuario', usuarioId, err.message);
    return '';
  }
}

// Envío manual del enlace del portal (Aspirantes y Cloud Docs › Trabajadores).
// copia: correos en CC; normalmente el usuario que presiona "Enviar por correo".
async function enviarCorreoPortalAspirante({ correo, nombreAspirante, portalUrl, copia = [], renovacion = false }) {
  const asunto = renovacion ? 'Renovación de documentos: firma tus documentos — LOG&SER S.A.S.' : 'Acceso a tu Portal de Selección y Contratación — LOG&SER S.A.S.';
  const cuerpo = `
    <div style="font-family:'Plus Jakarta Sans',Arial,sans-serif;max-width:600px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:32px 24px;color:#0F172A;line-height:1.6">
        <h2 style="color:#000b59;margin-top:0;font-size:20px;font-weight:800">¡Hola, ${nombreAspirante}!</h2>
        <p style="font-size:14px;color:#475569">
          ${renovacion ? 'Debes actualizar la firma de tus documentos en <strong>LOG&SER S.A.S.</strong>' : 'Te damos la bienvenida al proceso de vinculación y contratación de <strong>LOG&SER S.A.S.</strong>'}
        </p>
        <p style="font-size:14px;color:#475569">
          ${renovacion ? 'Ingresa con este enlace para revisar y firmar los documentos de renovación. Si tienes documentos SST habilitados, podrás continuar con ellos desde el mismo recorrido. No necesitas cargar documentos de soporte ni tu hoja de vida.' : 'Hemos habilitado tu portal personal donde podrás cargar tus documentos de soporte y gestionar la firma digital de tus documentos contractuales de forma ágil y segura.'}
        </p>
        <div style="text-align:center;margin:32px 0">
          <a href="${portalUrl}" target="_blank" 
             style="background:#F15A22;color:#ffffff;text-decoration:none;padding:14px 32px;border-radius:8px;font-weight:bold;font-size:14px;display:inline-block;box-shadow:0 4px 12px rgba(241,90,34,0.3)">
            ${renovacion ? 'Firmar mis documentos ➔' : 'Ingresar a mi Portal del Aspirante ➔'}
          </a>
        </div>
        <p style="font-size:12px;color:#94a3b8;border-top:1px solid #f1f5f9;padding-top:16px">
          Si tienes problemas con el botón, copia y pega el siguiente enlace en tu navegador:<br>
          <a href="${portalUrl}" style="color:#2563eb;word-break:break-all">${portalUrl}</a>
        </p>
      </div>
      <div style="background:#f8fafc;padding:16px;text-align:center;font-size:11px;color:#94a3b8;border-top:1px solid #e2e8f0">
        LOG&SER S.A.S. — Sistema de Gestión Documental y Talento Humano
      </div>
    </div>
  `;

  const destino = String(correo || '').trim().toLowerCase();
  const cc = [...new Set((copia || []).map(c => String(c || '').trim()).filter(c => c.includes('@') && c.toLowerCase() !== destino))];

  await transporter.sendMail({
    from: `"LOG&SER Selección" <${EMAIL_FROM}>`,
    to: correo,
    cc: cc.length ? cc : undefined,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

async function enviarRecordatorioSst({ correo, nombre, documentos = [], url, copia = [] }) {
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const destino = String(correo || '').trim().toLowerCase();
  const cc = [...new Set((copia || []).map((c) => String(c || '').trim()).filter((c) => c.includes('@') && c.toLowerCase() !== destino))];
  const lista = documentos.map((d) => `<li style="margin:5px 0">${esc(d)}</li>`).join('');
  const html = `<div style="font-family:Inter,Arial,sans-serif;max-width:600px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
    ${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
    <div style="padding:28px 24px;color:#101425;line-height:1.6">
      <h2 style="color:#000b59;margin-top:0">¡Hola, ${esc(nombre)}!</h2>
      <p>Te recordamos que tienes documentos pendientes de firma en <strong>LOG&amp;SER S.A.S.</strong>:</p>
      <ul style="padding-left:20px">${lista}</ul>
      <p>Ingresa con el siguiente enlace para revisarlos y firmarlos desde un solo recorrido. Si tienes documentos de renovación, también podrás firmarlos allí. No necesitas cargar soporte ni tu hoja de vida.</p>
      <p style="text-align:center;margin:26px 0"><a href="${esc(url)}" style="display:inline-block;background:#F55400;color:#fff;padding:13px 22px;border-radius:8px;text-decoration:none;font-weight:700">Firmar mis documentos →</a></p>
      <p style="font-size:12px;color:#475569">Si el botón no abre, copia este enlace: <a href="${esc(url)}">${esc(url)}</a></p>
    </div><div style="padding:14px 24px;text-align:center;font-size:11px;color:#475569">LOG&amp;SER S.A.S. — Seguridad y Salud en el Trabajo</div>
  </div>`;
  await transporter.sendMail({ from: `"LOG&SER SST" <${EMAIL_FROM}>`, to: correo, cc: cc.length ? cc : undefined,
    subject: 'Recordatorio: documentos SST pendientes de firma — LOG&SER S.A.S.', html, attachments: [LOGO_HEADER_ATTACHMENT] });
}

/**
 * Notificación por correo electrónico al crear una nueva requisición en TalentHub.
 * Cumple con las siguientes reglas de negocio:
 * 1. Regional ANTIOQUIA -> Config_Parametros: 'Notificación de Requisición, regional Antioquia'.
 * 2. Regional CENTRO -> Config_Parametros: 'Notificación de Requisición, regional Centro'.
 * 3. Otras regionales (diferente de ANTIOQUIA y CENTRO) -> Config_Parametros: 'Notificación de Requisición, otras regionales'.
 *    En otras regionales, el Rol 'AuxiliarR' solo recibe correo si su Regional en Maestro_Usuarios coincide con la regional de la requisición.
 * 4. Si el usuario creador no está en la columna Parametro de la opción aplicada, se envía copia (CC) del correo a su email.
 */
async function notificarCreacionRequisicion({
  idRequisicion,
  codigoRequisicion,
  requisicion = {},
  usuarioCreadorId
}) {
  try {
    // 0. Interruptor Maestro de Requisiciones en Config_Parametros
    const [habRows] = await pool.execute(
      'SELECT `Parametro` FROM `Config_Parametros` WHERE `Concepto` = "Habilitar notificicaciones de correo en Requisiciones" LIMIT 1'
    );
    if (habRows.length) {
      const pVal = String(habRows[0].Parametro || '').trim().toLowerCase();
      if (pVal === '0' || pVal === 'false' || pVal === 'no' || pVal === 'deshabilitado') {
        console.log('[notificarCreacionRequisicion] Notificaciones de Requisición desactivadas por Config_Parametros.');
        return;
      }
    }

    const regional = (requisicion['Regional'] || requisicion.regional || '').trim();
    const regUpper = regional.toUpperCase();

    // 1, 2, 3. Determinar el concepto en Config_Parametros según la regional
    let concepto = '';
    if (regUpper === 'ANTIOQUIA') {
      concepto = 'Notificación de Requisición, regional Antioquia';
    } else if (regUpper === 'CENTRO') {
      concepto = 'Notificación de Requisición, regional Centro';
    } else {
      concepto = 'Notificación de Requisición, otras regionales';
    }

    // Consultar roles permitidos en Config_Parametros
    const [paramRows] = await pool.execute(
      'SELECT `Parametro` FROM `Config_Parametros` WHERE `Concepto` = ? LIMIT 1',
      [concepto]
    );

    const parametroStr = paramRows.length ? (paramRows[0].Parametro || '') : '';
    const rolesConfig = parametroStr
      .split(',')
      .map(r => r.trim())
      .filter(Boolean);

    if (!rolesConfig.length) {
      console.warn(`[notificarCreacionRequisicion] No se encontraron roles configurados en Config_Parametros para "${concepto}".`);
    }

    const toEmails = new Set();
    const rolesSet = new Set(rolesConfig.map(r => r.toLowerCase()));

    if (rolesConfig.length > 0) {
      const placeholders = rolesConfig.map(() => '?').join(',');
      const [usuarios] = await pool.query(
        `SELECT ID, Nombre, Rol, Email, Regional FROM \`Maestro_Usuarios\` WHERE Rol IN (${placeholders})`,
        rolesConfig
      );

      for (const u of usuarios) {
        const email = (u.Email || '').trim().toLowerCase();
        if (!email || !email.includes('@')) continue;

        const rolUsuario = (u.Rol || '').trim();
        const regUsuario = (u.Regional || '').trim().toUpperCase();

        // Regla 3: Si el rol es AuxiliarR en otras regionales, solo le debe llegar coincidiendo la regional
        if (['auxiliarr', 'auxiliarrsst'].includes(rolUsuario.toLowerCase())) {
          if (regUpper === 'ANTIOQUIA' || regUpper === 'CENTRO') {
            continue;
          }
          if (regUsuario !== regUpper) {
            continue;
          }
        }

        toEmails.add(email);
      }
    }

    // 4. Copia al usuario creador si su rol no está en el parámetro de la opción aplicada
    let creadorEmail = '';
    let creadorRol = '';
    let creadorNombre = '';
    let creadorRegional = '';

    if (usuarioCreadorId) {
      const [cRows] = await pool.execute(
        'SELECT ID, Nombre, Rol, Email, Regional FROM `Maestro_Usuarios` WHERE ID = ? LIMIT 1',
        [usuarioCreadorId]
      );
      if (cRows.length) {
        creadorEmail = (cRows[0].Email || '').trim().toLowerCase();
        creadorRol = (cRows[0].Rol || '').trim();
        creadorNombre = cRows[0].Nombre || '';
        creadorRegional = (cRows[0].Regional || '').trim().toUpperCase();
      }
    }

    const estaEnParametro = rolesSet.has(creadorRol.toLowerCase());
    const leLlegaPorParametro = estaEnParametro && (
      !['auxiliarr', 'auxiliarrsst'].includes(creadorRol.toLowerCase()) ||
      (regUpper !== 'ANTIOQUIA' && regUpper !== 'CENTRO' && creadorRegional === regUpper)
    );

    const ccEmails = new Set();
    if (!leLlegaPorParametro && creadorEmail && creadorEmail.includes('@')) {
      if (!toEmails.has(creadorEmail)) {
        ccEmails.add(creadorEmail);
      }
    }

    const toList = Array.from(toEmails);
    const ccList = Array.from(ccEmails);

    if (toList.length === 0 && ccList.length === 0) {
      console.warn(`[notificarCreacionRequisicion] No se determinaron destinatarios para requisición ${codigoRequisicion}.`);
      return;
    }

    // Datos descriptivos de la requisición
    const cargo = requisicion['Cargo Requerido'] || requisicion.cargo || 'Cargo no especificado';
    const operacion = requisicion['Operación'] || requisicion.operacion || '';
    const numPersonas = requisicion['N° Personas Requeridas'] || requisicion.personas || 1;
    const solicitante = requisicion['Solicitante'] || creadorNombre || usuarioCreadorId;
    const tipoPago = requisicion['Tipo de Pago'] || 'Salario Fijo';
    const salario = requisicion['Salario'] != null && requisicion['Salario'] !== ''
      ? `$ ${Number(requisicion['Salario']).toLocaleString('es-CO')}`
      : null;
    const motivo = requisicion['Motivo de la Solicitud'] || 'Ampliación de Personal';
    const turno = requisicion['Turno Requerido'] || 'Rotativo';
    const responsable = requisicion['Responsable de Selección'] || 'Pendiente por asignar';
    const fechaFin = requisicion['Fecha de Finalización'] ? formatFecha(requisicion['Fecha de Finalización']) : null;
    const ciudad = requisicion['Ciudad'] || '';
    const cursoReq = requisicion['Requiere Curso por el Cliente'] === 'SI'
      ? `SÍ (${requisicion['Descripción Curso Requerido'] || ''})`
      : 'NO';
    const bpm = requisicion['Manipulación de Alimentos - BPM'] === 'SI' ? 'SÍ' : 'NO';
    const observaciones = requisicion['Observaciones'] || null;

    const asunto = `Nueva Requisición de Personal: ${codigoRequisicion} — ${cargo} (${operacion} / ${regional})`;

    const cuerpo = `
      <div style="font-family:'Segoe UI',Roboto,Helvetica,Arial,sans-serif;max-width:650px;margin:0 auto;background:#f8fafc;padding:24px;color:#1e293b">
        <div style="background:#ffffff;border-radius:12px;overflow:hidden;box-shadow:0 4px 12px rgba(0,0,0,0.06);border:1px solid #e2e8f0">
          
          <!-- Encabezado corporativo LOG&SER -->
${encabezadoLogo('#4f46e5')}

          <div style="padding:28px 28px 24px 28px">
            <div style="margin-bottom:20px">
              <span style="display:inline-block;background:#eef2ff;color:#4338ca;padding:4px 10px;border-radius:9999px;font-size:11px;font-weight:700;letter-spacing:0.5px;margin-right:6px">
                TALENTHUB • REQUISICIONES
              </span>
              <span style="display:inline-block;background:#10b981;color:#ffffff;font-size:11px;font-weight:700;padding:4px 10px;border-radius:6px;text-transform:uppercase;letter-spacing:0.5px">
                Estado: EN PROCESO
              </span>
              <h2 style="color:#0f172a;margin:12px 0 6px 0;font-size:20px;font-weight:700">
                Se ha generado una nueva requisición de personal
              </h2>
              <p style="color:#64748b;margin:0;font-size:14px;line-height:1.5">
                Código: <strong style="color:#4f46e5;font-size:16px">${codigoRequisicion}</strong> &nbsp;|&nbsp; Solicitante: <strong>${solicitante}</strong>
              </p>
            </div>

            <!-- Tabla Resumen Requisición -->
            <table style="width:100%;border-collapse:collapse;margin-top:16px;background:#f8fafc;border-radius:8px;overflow:hidden;border:1px solid #e2e8f0;font-size:13px">
              <tbody>
                <tr style="border-bottom:1px solid #e2e8f0">
                  <td style="padding:10px 14px;color:#64748b;font-weight:600;width:38%">Cargo Requerido:</td>
                  <td style="padding:10px 14px;color:#0f172a;font-weight:700">${cargo}</td>
                </tr>
                <tr style="border-bottom:1px solid #e2e8f0;background:#ffffff">
                  <td style="padding:10px 14px;color:#64748b;font-weight:600">N° Vacantes / Personas:</td>
                  <td style="padding:10px 14px;color:#0f172a;font-weight:600">${numPersonas}</td>
                </tr>
                <tr style="border-bottom:1px solid #e2e8f0">
                  <td style="padding:10px 14px;color:#64748b;font-weight:600">Regional:</td>
                  <td style="padding:10px 14px;color:#0f172a;font-weight:600">${regional}</td>
                </tr>
                <tr style="border-bottom:1px solid #e2e8f0;background:#ffffff">
                  <td style="padding:10px 14px;color:#64748b;font-weight:600">Operación:</td>
                  <td style="padding:10px 14px;color:#0f172a;font-weight:600">${operacion}</td>
                </tr>
                <tr style="border-bottom:1px solid #e2e8f0">
                  <td style="padding:10px 14px;color:#64748b;font-weight:600">Ciudad:</td>
                  <td style="padding:10px 14px;color:#0f172a;font-weight:600">${ciudad || 'No especificada'}</td>
                </tr>
                <tr style="border-bottom:1px solid #e2e8f0;background:#ffffff">
                  <td style="padding:10px 14px;color:#64748b;font-weight:600">Motivo Solicitud:</td>
                  <td style="padding:10px 14px;color:#0f172a;font-weight:600">
                    ${motivo}
                    ${requisicion['Motivo del Reemplazo'] ? ` (${requisicion['Motivo del Reemplazo']})` : ''}
                    ${requisicion['Duración de la Temporalidad'] ? ` (${requisicion['Duración de la Temporalidad']})` : ''}
                  </td>
                </tr>
                <tr style="border-bottom:1px solid #e2e8f0">
                  <td style="padding:10px 14px;color:#64748b;font-weight:600">Tipo de Pago / Salario:</td>
                  <td style="padding:10px 14px;color:#0f172a;font-weight:600">${tipoPago}${salario ? ` — ${salario}` : ''}</td>
                </tr>
                <tr style="border-bottom:1px solid #e2e8f0;background:#ffffff">
                  <td style="padding:10px 14px;color:#64748b;font-weight:600">Turno Requerido:</td>
                  <td style="padding:10px 14px;color:#0f172a;font-weight:600">${turno}</td>
                </tr>
                <tr style="border-bottom:1px solid #e2e8f0">
                  <td style="padding:10px 14px;color:#64748b;font-weight:600">Curso por el Cliente:</td>
                  <td style="padding:10px 14px;color:#0f172a;font-weight:600">${cursoReq}</td>
                </tr>
                <tr style="border-bottom:1px solid #e2e8f0;background:#ffffff">
                  <td style="padding:10px 14px;color:#64748b;font-weight:600">Manipulación Alimentos BPM:</td>
                  <td style="padding:10px 14px;color:#0f172a;font-weight:600">${bpm}</td>
                </tr>
                <tr style="border-bottom:1px solid #e2e8f0">
                  <td style="padding:10px 14px;color:#64748b;font-weight:600">Responsable de Selección:</td>
                  <td style="padding:10px 14px;color:#4f46e5;font-weight:700">${responsable}</td>
                </tr>
                ${fechaFin ? `
                <tr style="border-bottom:1px solid #e2e8f0;background:#ffffff">
                  <td style="padding:10px 14px;color:#64748b;font-weight:600">Fecha Estimada Fin:</td>
                  <td style="padding:10px 14px;color:#0f172a;font-weight:600">${fechaFin}</td>
                </tr>
                ` : ''}
              </tbody>
            </table>

            ${observaciones ? `
            <div style="margin-top:16px;padding:12px 16px;background:#f1f5f9;border-left:4px solid #4f46e5;border-radius:4px;font-size:13px">
              <strong style="color:#0f172a">Observaciones:</strong>
              <p style="margin:4px 0 0 0;color:#334155;line-height:1.5">${observaciones}</p>
            </div>
            ` : ''}

            ${botonEnlaceApp('/talenthub?tab=Requisiciones', 'Ir a TalentHub · Requisiciones')}

            <p style="margin-top:16px;font-size:12px;color:#94a3b8;line-height:1.5;text-align:center">
              Para gestionar los aspirantes vinculados o actualizar el estado de esta solicitud, ingrese al módulo <strong>TalentHub</strong> en la sección <strong>Requisiciones</strong>.
            </p>
          </div>

          <div style="background:#f1f5f9;padding:14px 24px;border-top:1px solid #e2e8f0;font-size:11px;color:#64748b;text-align:center">
            Sistema de Gestión Integral — LOG&amp;SER S.A.S.
          </div>
        </div>
      </div>
    `;

    const mailOptions = {
      from: `"TalentHub Requisiciones" <${EMAIL_FROM}>`,
      to: toList.length > 0 ? toList.join(', ') : undefined,
      cc: ccList.length > 0 ? ccList.join(', ') : undefined,
      subject: asunto,
      html: cuerpo,
      attachments: [LOGO_HEADER_ATTACHMENT],
    };

    if (!mailOptions.to && mailOptions.cc) {
      mailOptions.to = mailOptions.cc;
      delete mailOptions.cc;
    }

    const info = await transporter.sendMail(mailOptions);
    console.log(`[notificarCreacionRequisicion] Notificación enviada exitosamente para ${codigoRequisicion}: TO=[${toList.join(', ')}], CC=[${ccList.join(', ')}]`);
    return info;
  } catch (err) {
    console.error(`[notificarCreacionRequisicion] Error al procesar notificación de requisición:`, err);
    throw err;
  }
}

/**
 * Notificaciones automáticas por correo para el proceso de Cesantías (Req. 9, 10, 11, 12, 13, 14, 15)
 */
/**
 * Resuelve roles configurados a correos, limitando los roles territoriales al
 * alcance de la operación del trabajador y usando SOCIODEMOGRAFICA como fallback.
 */
async function resolverEmailsRolesPorOperacion(rolesArray, operacionTrabajador) {
  if (!rolesArray || !rolesArray.length) return [];
  const rolesNorm = rolesArray.map(r => r.trim().toLowerCase()).filter(Boolean);
  const territorialRoles = ['auxiliar', 'auxinv', 'auxiliarr', 'auxiliarrsst', 'coordinador', 'coordinadorr'];

  const nonTerritorial = rolesNorm.filter(r => !territorialRoles.includes(r));
  const reqTerritorial = rolesNorm.filter(r => territorialRoles.includes(r));

  const emails = new Set();

  // 1. Roles globales/no-territoriales (ej: Sistema, Juridica, Nomina)
  if (nonTerritorial.length) {
    const ph = nonTerritorial.map(() => '?').join(',');
    const [rows] = await pool.query(
      `SELECT DISTINCT Email FROM Maestro_Usuarios WHERE LOWER(TRIM(Rol)) IN (${ph}) AND Email IS NOT NULL AND Email != ''`,
      nonTerritorial
    );
    rows.forEach(r => {
      const e = (r.Email || '').trim().toLowerCase();
      if (e.includes('@')) emails.add(e);
    });
  }

  // 2. Roles territoriales (Auxiliar, AuxiliarR, Coordinador, CoordinadorR)
  if (reqTerritorial.length && operacionTrabajador) {
    const territorialEmails = new Set();
    const op = String(operacionTrabajador).trim();

    // Paso A: Buscar la Operación del trabajador en Maestro_Usuarios para obtener la Regional
    const [regRows] = await pool.execute(
      `SELECT DISTINCT Regional FROM Maestro_Usuarios WHERE Operación = ? AND Regional IS NOT NULL AND TRIM(Regional) != ''`,
      [op]
    );
    const regionales = regRows.map(r => r.Regional.trim()).filter(Boolean);

    // Si pide AuxiliarR o CoordinadorR y encontramos Regional
    const rolesRegional = reqTerritorial.filter(r => ['auxiliarr', 'auxiliarrsst', 'coordinadorr'].includes(r));
    if (rolesRegional.length && regionales.length) {
      const phReg = regionales.map(() => '?').join(',');
      const phRoles = rolesRegional.map(() => '?').join(',');
      const [uRegRows] = await pool.query(
        `SELECT DISTINCT Email FROM Maestro_Usuarios 
         WHERE Regional IN (${phReg}) AND LOWER(TRIM(Rol)) IN (${phRoles}) AND Email IS NOT NULL AND Email != ''`,
        [...regionales, ...rolesRegional]
      );
      uRegRows.forEach(r => {
        const e = (r.Email || '').trim().toLowerCase();
        if (e.includes('@')) territorialEmails.add(e);
      });
    }

    // Paso B: Buscar por Operación en Maestro_Usuarios para Auxiliar o Coordinador
    const rolesOp = reqTerritorial.filter(r => ['auxiliar', 'auxinv', 'coordinador'].includes(r));
    if (rolesOp.length) {
      const phRolesOp = rolesOp.map(() => '?').join(',');
      const [uOpRows] = await pool.query(
        `SELECT DISTINCT Email FROM Maestro_Usuarios 
         WHERE Operación = ? AND LOWER(TRIM(Rol)) IN (${phRolesOp}) AND Email IS NOT NULL AND Email != ''`,
        [op, ...rolesOp]
      );
      uOpRows.forEach(r => {
        const e = (r.Email || '').trim().toLowerCase();
        if (e.includes('@')) territorialEmails.add(e);
      });
    }

    // Paso C: Si no se encontró ningún correo en A y B:
    if (!territorialEmails.size) {
      const [opRows] = await pool.execute(
        `SELECT SOCIODEMOGRAFICA FROM Maestro_Operaciones WHERE OPERACIÓN = ? LIMIT 1`,
        [op]
      );
      if (opRows.length && opRows[0].SOCIODEMOGRAFICA) {
        const socio = String(opRows[0].SOCIODEMOGRAFICA).trim();
        if (socio) {
          const phReqTerr = reqTerritorial.map(() => '?').join(',');
          const [uDispRows] = await pool.query(
            `SELECT DISTINCT Email FROM Maestro_Usuarios 
             WHERE Dispositivo LIKE CONCAT('%', ?, '%') AND LOWER(TRIM(Rol)) IN (${phReqTerr}) AND Email IS NOT NULL AND Email != ''`,
            [socio, ...reqTerritorial]
          );
          uDispRows.forEach(r => {
            const e = (r.Email || '').trim().toLowerCase();
            if (e.includes('@')) territorialEmails.add(e);
          });
        }
      }
    }

    territorialEmails.forEach(e => emails.add(e));
  }

  return Array.from(emails);
}

/**
 * Notificaciones por correo para el ciclo de vida de Cesantías
 */
async function enviarNotificacionCesantias({
  evento, // 'pendiente' | 'validado' | 'aprobado' | 'devuelto' | 'rechazado' | 'tramitado' | 'recordatorio'
  solicitud = {},
  trabajador = {},
  observaciones = '',
  usuarioAccion = '',
  medioPago = ''
}) {
  // Devuelve true si el correo salió; false si no (interruptor apagado, sin destinatarios o error).
  try {
    // Req. 9: Interruptor Maestro de Notificaciones de Cesantías
    const [swRows] = await pool.execute(
      'SELECT `Parametro` FROM `Config_Parametros` WHERE `Concepto` = "Habilitar notificicaciones de correo en Cesantias" LIMIT 1'
    );
    if (swRows.length) {
      const swVal = String(swRows[0].Parametro || '').trim().toLowerCase();
      if (swVal === '0' || swVal === 'false' || swVal === 'no' || swVal === 'deshabilitado') {
        console.log('[enviarNotificacionCesantias] Notificaciones de Cesantías desactivadas por Config_Parametros.');
        return false;
      }
    }

    const radicadoId = solicitud.Id || solicitud.id || 'CES-...';
    let nombreColab = trabajador.nombre || solicitud.nombre_trabajador || 'Colaborador';
    const partesColab = String(nombreColab).split(' ** ');
    if (partesColab.length > 1) nombreColab = partesColab[1].trim();

    const emailColab = (trabajador.email || solicitud.email || '').trim().toLowerCase();
    const operacionColab = String(trabajador.operacion || solicitud.operacion || '').trim();
    const esMontoCeroRetiro = solicitud.tipo_retiro === 'Retiro' && (!solicitud.monto_solicitado || Number(solicitud.monto_solicitado) === 0);
    const montoFmt = esMontoCeroRetiro
      ? 'Total disponible en el fondo'
      : (solicitud.monto_solicitado ? `$ ${Number(solicitud.monto_solicitado).toLocaleString('es-CO')}` : '—');
    const fondoFmt = solicitud.fondo_cesantias || '—';
    const motivoFmt = solicitud.motivo_texto || solicitud.motivo_retiro || '—';

    let conceptoPara = '';
    let conceptoCC = '';
    let toEmails = [];
    let ccEmails = [];
    let asunto = '';
    let tituloBadge = '';
    let colorBadge = '#2563eb';
    let mensajePrincipal = '';

    const obtenerRolesConcepto = async (concepto) => {
      if (!concepto) return [];
      const [rows] = await pool.execute(
        'SELECT `Parametro` FROM `Config_Parametros` WHERE `Concepto` = ? LIMIT 1',
        [concepto]
      );
      if (!rows.length || !rows[0].Parametro) return [];
      return rows[0].Parametro.split(',').map(r => r.trim()).filter(Boolean);
    };

    if (evento === 'pendiente') {
      // Determinar si la operación requiere validación
      const [opRows] = await pool.execute(
        'SELECT `Parametro` FROM `Config_Parametros` WHERE `Concepto` = "Operación no requiere Validacion" LIMIT 1'
      );
      const opsExentas = opRows.length
        ? opRows[0].Parametro.split(',').map(o => o.trim().toLowerCase()).filter(Boolean)
        : [];
      const opNorm = operacionColab.toLowerCase();
      const noRequiereVal = opsExentas.some(o => opNorm.includes(o) || o.includes(opNorm));

      if (noRequiereVal) {
        conceptoCC = 'Notificación Cesantias registro pendiente Adm';
        asunto = `Solicitud de Cesantías Radicada — ${radicadoId} — ${nombreColab}`;
        tituloBadge = 'RADICADA · PENDIENTE DE REVISIÓN Y APROBACIÓN (JURÍDICA)';
        colorBadge = '#3b82f6';
        mensajePrincipal = `Tu solicitud de retiro de cesantías con radicado <strong>${radicadoId}</strong> ha sido radicada exitosamente y se encuentra <strong>pendiente de revisión y aprobación</strong> directa por parte del área Jurídica.`;
      } else {
        conceptoCC = 'Notificación Cesantias registro pendiente Operación';
        asunto = `Solicitud de Cesantías Radicada — ${radicadoId} — ${nombreColab}`;
        tituloBadge = 'RADICADA · PENDIENTE DE VALIDACIÓN';
        colorBadge = '#f59e0b';
        mensajePrincipal = `Tu solicitud de retiro de cesantías con radicado <strong>${radicadoId}</strong> ha sido radicada exitosamente y se encuentra <strong>pendiente de revisión y validación</strong> de soportes por parte del equipo administrativo de tu operación.`;
      }

      if (emailColab && emailColab.includes('@')) toEmails.push(emailColab);
    } else if (evento === 'validado') {
      // Req. 2 & Req. 13: Notificación Cesantias registro validado - Para: y CC
      conceptoPara = 'Notificación Cesantias registro validado - Para:';
      conceptoCC   = 'Notificación Cesantias registro validado';
      asunto = `Solicitud de Cesantías Validada por Operación — ${radicadoId} — ${nombreColab}`;
      tituloBadge = 'VALIDADO · PENDIENTE DE APROBACIÓN';
      colorBadge = '#2563eb';
      mensajePrincipal = `La Operación ha validado satisfactoriamente los documentos y soportes de la solicitud de cesantías <strong>${radicadoId}</strong> del colaborador <strong>${nombreColab}</strong> (${trabajador.identificacion || solicitud.identificacion}). La solicitud se encuentra pendiente de ser aprobada.`;
    } else if (evento === 'recordatorio') {
      // Recordatorio manual a Jurídica de una solicitud Validada que sigue sin aprobar ni devolver.
      // Destinatarios en "Notificación Cesantias recordatorio - Para:" (por defecto el rol Juridica).
      conceptoPara = 'Notificación Cesantias recordatorio - Para:';
      const fVal = solicitud.fecha_validacion ? new Date(solicitud.fecha_validacion) : null;
      const diasEspera = fVal && !isNaN(fVal) ? Math.max(0, Math.floor((Date.now() - fVal.getTime()) / 86400000)) : null;
      const textoDias = diasEspera === null ? '' : diasEspera === 0 ? ' desde hoy' : diasEspera === 1 ? ' desde hace 1 día' : ` desde hace ${diasEspera} días`;
      asunto = `Recordatorio: Solicitud de Cesantías pendiente de aprobación — ${radicadoId} — ${nombreColab}`;
      tituloBadge = 'RECORDATORIO · PENDIENTE DE APROBACIÓN (JURÍDICA)';
      colorBadge = '#7c3aed';
      mensajePrincipal = `La solicitud de cesantías <strong>${radicadoId}</strong> del colaborador <strong>${nombreColab}</strong> (${trabajador.identificacion || solicitud.identificacion}) está <strong>validada${textoDias}</strong> y aún no ha sido aprobada ni devuelta. Por favor revísela en el módulo de Nómina › Cesantías y continúe con el trámite.`;
      if (usuarioAccion) mensajePrincipal += `<br><br><span style="color:#64748b;font-size:0.85rem">Recordatorio enviado por: ${usuarioAccion}</span>`;
    } else if (evento === 'aprobado') {
      // Req. 3 & Req. 14: Notificación Cesantias registro aprobado - Para: y CC
      conceptoPara = 'Notificación Cesantias registro aprobado - Para:';
      conceptoCC   = 'Notificación Cesantias registro aprobado';
      asunto = `Solicitud de Cesantías Aprobada — ${radicadoId} — ${nombreColab}`;
      tituloBadge = 'APROBADO · A LA ESPERA DE TRÁMITE Y PAGO (NÓMINA)';
      colorBadge = '#10b981';
      mensajePrincipal = `La solicitud de retiro de cesantías con radicado <strong>${radicadoId}</strong> del colaborador <strong>${nombreColab}</strong> (${trabajador.identificacion || solicitud.identificacion}) ha sido aprobada por el área correspondiente y se encuentra a la espera de ser tramitada y pagada por Nómina.`;
    } else if (evento === 'devuelto') {
      // Req. 4: Notificación Cesantias registro devuelto - Para: y CC
      conceptoPara = 'Notificación Cesantias registro devuelto - Para:';
      conceptoCC   = 'Notificación Cesantias registro devuelto';
      asunto = `Novedad en Solicitud de Cesantías Devuelta — ${radicadoId} — ${nombreColab}`;
      tituloBadge = 'DEVUELTO · CON NOVEDAD';
      colorBadge = '#d97706';
      mensajePrincipal = `La solicitud de retiro de cesantías con radicado <strong>${radicadoId}</strong> del colaborador <strong>${nombreColab}</strong> tiene una novedad y debe ser atendida por la operación o el colaborador.`;
    } else if (evento === 'rechazado') {
      // Req. 5: Notificación Cesantias registro rechazado - Para: y CC
      conceptoPara = 'Notificación Cesantias registro rechazado - Para:';
      conceptoCC   = 'Notificación Cesantias registro rechazado';
      asunto = `Solicitud de Cesantías Rechazada — ${radicadoId} — ${nombreColab}`;
      tituloBadge = 'RECHAZADO';
      colorBadge = '#dc2626';
      mensajePrincipal = `La solicitud de retiro de cesantías con radicado <strong>${radicadoId}</strong> del colaborador <strong>${nombreColab}</strong> ha sido rechazada por el área correspondiente.`;
    } else if (evento === 'tramitado') {
      // Req. 15: Notificación Cesantias registro tramitado
      conceptoCC = 'Notificación Cesantias registro tramitado';
      asunto = `Solicitud de Cesantías Tramitada y Pagada — ${radicadoId} — ${nombreColab}`;
      tituloBadge = 'TRAMITADO · PAGO APLICADO';
      colorBadge = '#059669';
      const medioPagoNorm = String(medioPago || solicitud.medio_pago || '').trim().toLowerCase();
      if (medioPagoNorm.includes('banco')) {
        mensajePrincipal = 'Tu solicitud de retiro de cesantías fue autorizada. Por favor, acércate a la sucursal bancaria especificada en el documento adjunto, presentando tanto este soporte impreso como tu documento de identidad para realizar el cobro.';
      } else if (medioPagoNorm.includes('cheque')) {
        mensajePrincipal = 'Tu solicitud de retiro de cesantías fue autorizada. Debes dirigirte a la sede del fondo indicada en el documento adjunto, llevando contigo este soporte impreso y tu documento de identidad para reclamar el cheque y entregarlo al tercero correspondiente.';
      } else if (medioPagoNorm.includes('consignaci') || medioPagoNorm.includes('cuenta')) {
        mensajePrincipal = 'Tu solicitud de retiro de cesantías fue autorizada. El fondo realizará el abono directamente en tu cuenta de nómina registrada, de acuerdo con los tiempos y detalles indicados en el documento adjunto.';
      } else {
        mensajePrincipal = `Tu solicitud de retiro de cesantías con radicado <strong>${radicadoId}</strong> fue autorizada y tramitada formalmente. Consulta los detalles en el documento adjunto.`;
      }

      if (emailColab && emailColab.includes('@')) toEmails.push(emailColab);
    }

    // Resolver destinatarios TO desde Config_Parametros
    if (conceptoPara) {
      let rolesPara = await obtenerRolesConcepto(conceptoPara);
      if (!rolesPara.length && evento === 'recordatorio') rolesPara = ['juridica'];
      const resEmails = await resolverEmailsRolesPorOperacion(rolesPara, operacionColab);
      resEmails.forEach(e => { if (!toEmails.includes(e)) toEmails.push(e); });
    }

    // Resolver destinatarios CC desde Config_Parametros
    if (conceptoCC) {
      const rolesCC = await obtenerRolesConcepto(conceptoCC);
      ccEmails = await resolverEmailsRolesPorOperacion(rolesCC, operacionColab);
    }

    // Req. 6: Hipervínculos a los documentos relacionados en validado y aprobado
    let seccionDocumentosHtml = '';
    if (evento === 'validado' || evento === 'aprobado' || evento === 'tramitado' || evento === 'recordatorio') {
      try {
        const [docsRows] = await pool.execute(
          `SELECT Doc, Observaciones, TipoDocumento, Prefijo 
           FROM Maestro_docTrabajador 
           WHERE recurso = ? AND Doc IS NOT NULL AND TRIM(Doc) != ''
           ORDER BY FechaRegistro ASC`,
          [radicadoId]
        );
        if (docsRows.length) {
          // Si el evento es 'tramitado', se muestra exclusivamente el comprobante de autorización (Doc 46)
          // para que el colaborador se enfoque solo en llevar ese documento al banco o reclamar el cheque.
          let docsAMostrar = docsRows;
          if (evento === 'tramitado') {
            const comprobantes = docsRows.filter(d =>
              String(d.TipoDocumento) === '46' ||
              String(d.Observaciones || '').toLowerCase().includes('comprobante')
            );
            if (comprobantes.length) {
              docsAMostrar = comprobantes;
            }
          }

          const links = docsAMostrar.map(d => {
            const docUrl = d.Doc.startsWith('http') ? d.Doc : `https://storage.googleapis.com/talenthub_central/${d.Doc.replace(/^\/+/, '')}`;
            const nombre = d.Observaciones || `${d.Prefijo || 'Soporte'} (${d.TipoDocumento})`;
            const esComprobante = String(d.Observaciones || '').toLowerCase().includes('comprobante') || String(d.TipoDocumento) === '46';
            const badgeExtra = esComprobante ? ' <span style="background:#059669; color:#fff; font-size:0.72rem; padding:2px 7px; border-radius:4px; font-weight:700; margin-left:6px;">Comprobante de Trámite</span>' : '';
            return `<li style="margin-bottom:8px;"><a href="${docUrl}" target="_blank" style="color:#1d4ed8; font-weight:700; text-decoration:underline;">📄 ${nombre}</a>${badgeExtra}</li>`;
          }).join('');

          const tituloSeccionDocs = (evento === 'tramitado')
            ? '📎 Comprobante de Autorización:'
            : '📎 Documentos y Soportes Adjuntos:';

          seccionDocumentosHtml = `
            <div style="margin:20px 0; padding:16px; background:#f8fafc; border:1px solid #cbd5e1; border-radius:8px;">
              <strong style="display:block; color:#0f172a; margin-bottom:10px; font-size:0.9rem;">
                ${tituloSeccionDocs}
              </strong>
              <ul style="margin:0; padding-left:22px; font-size:0.86rem; line-height:1.6;">
                ${links}
              </ul>
            </div>
          `;
        }
      } catch (eDocs) {
        console.warn('[enviarNotificacionCesantias] Error cargando enlaces de soportes:', eDocs.message);
      }
    }

    // Quien registró la solicitud va en copia de todas las notificaciones.
    const idRegistrador = solicitud.usuario || (evento === 'pendiente' ? usuarioAccion : '');
    // En el recordatorio, quien lo envía también va en copia.
    if (evento === 'recordatorio' && usuarioAccion && usuarioAccion !== idRegistrador) {
      try {
        const [accRows] = await pool.execute('SELECT Email FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuarioAccion]);
        const emailAcc = String((accRows[0] && accRows[0].Email) || '').trim().toLowerCase();
        if (emailAcc.includes('@') && !ccEmails.includes(emailAcc)) ccEmails.push(emailAcc);
      } catch (eAcc) {
        console.warn('[enviarNotificacionCesantias] No se pudo obtener el correo de quien envía el recordatorio:', eAcc.message);
      }
    }
    if (idRegistrador) {
      try {
        const [regRows] = await pool.execute('SELECT Email FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [idRegistrador]);
        const emailRegistrador = String((regRows[0] && regRows[0].Email) || '').trim().toLowerCase();
        if (emailRegistrador.includes('@') && !ccEmails.includes(emailRegistrador)) ccEmails.push(emailRegistrador);
      } catch (eReg) {
        console.warn('[enviarNotificacionCesantias] No se pudo obtener el correo de quien registró:', eReg.message);
      }
    }

    const toSet = new Set(toEmails.map(e => String(e).toLowerCase()));
    const ccFinal = ccEmails.filter(e => !toSet.has(String(e).toLowerCase()));

    if (!toEmails.length && !ccFinal.length) {
      console.warn(`[enviarNotificacionCesantias] No se encontraron destinatarios de correo para evento "${evento}".`);
      return false;
    }

    if (!toEmails.length && ccFinal.length) {
      toEmails.push(ccFinal.shift());
    }

    // El cargo es información interna: solo se muestra si el correo no le llega
    // al trabajador (radicación y tramitado sí le llegan).
    const llegaAlTrabajador = !!emailColab && [...toEmails, ...ccFinal]
      .some(e => String(e).trim().toLowerCase() === emailColab);
    const cargoColab = String(trabajador.cargo || solicitud.cargo || '').trim();
    const filaCargoHtml = llegaAlTrabajador ? '' : `
            <tr>
              <td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0">Cargo:</td>
              <td style="padding:10px 14px;color:#0f172a;border-bottom:1px solid #e2e8f0">${cargoColab && cargoColab !== '—' ? cargoColab : '—'}</td>
            </tr>`;

    const cuerpoHtml = `
      <div style="font-family:'Plus Jakarta Sans',Arial,sans-serif;max-width:620px;margin:0 auto;background:#fff;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
        <div style="padding:28px 24px;color:#0F172A;line-height:1.55">
          <div style="display:inline-block;background:${colorBadge}15;border:1px solid ${colorBadge}50;border-radius:6px;padding:6px 14px;margin-bottom:18px">
            <span style="color:${colorBadge};font-weight:700;font-size:0.82rem;letter-spacing:0.02em">${tituloBadge}</span>
          </div>
          <h2 style="color:#000b59;margin:0 0 12px;font-size:1.25rem;font-weight:800">Actualización de Solicitud de Cesantías</h2>
          <p style="font-size:0.92rem;color:#334155;margin:0 0 18px">
            ${mensajePrincipal}
          </p>
          <table style="width:100%;border-collapse:collapse;margin:18px 0;font-size:0.88rem;background:#f8fafc;border-radius:8px;overflow:hidden;border:1px solid #e2e8f0">
            <tr>
              <td style="padding:10px 14px;color:#64748b;width:38%;border-bottom:1px solid #e2e8f0">Radicado:</td>
              <td style="padding:10px 14px;font-weight:700;color:#0f172a;border-bottom:1px solid #e2e8f0">${radicadoId}</td>
            </tr>
            <tr>
              <td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0">Colaborador:</td>
              <td style="padding:10px 14px;font-weight:600;color:#0f172a;border-bottom:1px solid #e2e8f0">${nombreColab} (${trabajador.identificacion || solicitud.identificacion})</td>
            </tr>${filaCargoHtml}
            <tr>
              <td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0">Operación:</td>
              <td style="padding:10px 14px;color:#0f172a;border-bottom:1px solid #e2e8f0">${operacionColab || '—'}</td>
            </tr>
            <tr>
              <td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0">Monto Solicitado:</td>
              <td style="padding:10px 14px;font-weight:700;color:#1e3a8a;border-bottom:1px solid #e2e8f0">${montoFmt}</td>
            </tr>
            <tr>
              <td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0">Fondo de Cesantías:</td>
              <td style="padding:10px 14px;color:#0f172a;border-bottom:1px solid #e2e8f0">${fondoFmt}</td>
            </tr>
            <tr>
              <td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0">Motivo de Retiro:</td>
              <td style="padding:10px 14px;color:#0f172a;border-bottom:1px solid #e2e8f0">${motivoFmt}</td>
            </tr>
            ${(medioPago || solicitud.medio_pago) ? `
            <tr>
              <td style="padding:10px 14px;color:#64748b;border-bottom:1px solid #e2e8f0">Medio de Pago / Entrega:</td>
              <td style="padding:10px 14px;font-weight:700;color:#059669;border-bottom:1px solid #e2e8f0">${medioPago || solicitud.medio_pago}</td>
            </tr>` : ''}
            ${observaciones ? `
            <tr>
              <td style="padding:10px 14px;color:#64748b;background:#fef2f2;">Observaciones / Novedad:</td>
              <td style="padding:10px 14px;color:#b91c1c;font-weight:700;background:#fef2f2;">${observaciones}</td>
            </tr>` : ''}
          </table>
          ${seccionDocumentosHtml}
          ${botonEnlaceApp(evento === 'tramitado' || evento === 'devuelto' || evento === 'rechazado' ? '/empleado?tab=cesantias' : '/nomina?tab=cesantias', evento === 'tramitado' || evento === 'devuelto' || evento === 'rechazado' ? 'Ver mi solicitud en Mi Portal' : 'Gestionar en LogyApp · Cesantías')}
          <p style="font-size:0.8rem;color:#94a3b8;margin-top:16px;">
            Este es un mensaje generado automáticamente por el sistema corporativo de gestión de cesantías de LOG&amp;SER S.A.S.
          </p>
        </div>
        ${FOOTER}
      </div>
    `;

    let sendSuccess = false;
    let attempt = 0;
    while (!sendSuccess && attempt < 2) {
      attempt++;
      try {
        await transporter.sendMail({
          from: `"LOG&SER Nómina" <${EMAIL_FROM}>`,
          to: toEmails.join(','),
          cc: ccFinal.length ? ccFinal.join(',') : undefined,
          subject: asunto,
          html: cuerpoHtml,
          attachments: [LOGO_HEADER_ATTACHMENT],
        });
        sendSuccess = true;
        console.log(`[enviarNotificacionCesantias] Correo enviado exitosamente para ${radicadoId} (${evento}). To: ${toEmails.join(',')} | CC: ${ccFinal.join(',')}`);
      } catch (errSend) {
        const isConnError = errSend.code === 'ECONNRESET' || (errSend.message && errSend.message.includes('ECONNRESET')) || errSend.code === 'ETIMEDOUT';
        if (attempt < 2 && isConnError) {
          console.warn(`[enviarNotificacionCesantias] Reintentando envío tras desconexión (${errSend.code || 'ECONNRESET'})...`);
          await new Promise(r => setTimeout(r, 800));
        } else {
          throw errSend;
        }
      }
    }
    return sendSuccess;
  } catch (err) {
    console.error(`[enviarNotificacionCesantias] Error enviando correo (${evento}):`, err.message);
    return false;
  }
}

// SST › PESV: enlace de firma de la Declaración del Plan Estratégico de Seguridad Vial (quien lo generó en copia)
async function notificarFirmaPESV({ email, nombreTrabajador, cargo, operacion, urlFirma, emailUsuario }) {
  const e = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${e(nombreTrabajador)}</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.95rem;line-height:1.6">
          Seguridad y Salud en el Trabajo le comparte la <strong>Declaración de cumplimiento de las recomendaciones del Plan Estratégico de Seguridad Vial</strong> (SST-F-025).
          Por favor léala completa y fírmela para confirmar su compromiso con los desplazamientos seguros.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.9rem;margin-bottom:26px">
          <tr style="background:#f8f9fb"><td style="padding:10px 14px;color:#888;width:40%">Cargo</td><td style="padding:10px 14px;font-weight:700;color:#1a1a2e">${e(cargo) || '—'}</td></tr>
          <tr><td style="padding:10px 14px;color:#888">Operación</td><td style="padding:10px 14px">${e(operacion) || '—'}</td></tr>
        </table>
        <div style="text-align:center;margin-bottom:26px">
          <a href="${e(urlFirma)}" style="display:inline-block;background:#000b59;color:#fff;text-decoration:none;padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700">Leer y firmar la declaración</a>
        </div>
        <p style="color:#aaa;font-size:.78rem;margin:0;line-height:1.6">
          Si el botón no funciona, copie y pegue este enlace en su navegador:<br>
          <span style="color:#1a5fa8;word-break:break-all">${e(urlFirma)}</span>
        </p>
      </div>
      ${FOOTER}
    </div>`;
  await transporter.sendMail({
    from: `"LOG&SER SST" <${EMAIL_FROM}>`,
    to: email,
    cc: emailUsuario || undefined,
    subject: 'Declaración del Plan Estratégico de Seguridad Vial pendiente de firma — LOG&SER',
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
  return true;
}

// SST › ARO: enlace de firma del Análisis de Riesgo por Oficio para el trabajador (quien lo generó en copia)
async function notificarFirmaARO({ email, nombreTrabajador, cargo, operacion, urlFirma, emailUsuario }) {
  const e = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${e(nombreTrabajador)}</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.95rem;line-height:1.6">
          Seguridad y Salud en el Trabajo le comparte el <strong>Análisis de Riesgo por Oficio</strong> (SST-FM-054) de su cargo.
          Por favor léalo completo y fírmelo para confirmar que lo conoce.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.9rem;margin-bottom:26px">
          <tr style="background:#f8f9fb"><td style="padding:10px 14px;color:#888;width:40%">Cargo</td><td style="padding:10px 14px;font-weight:700;color:#1a1a2e">${e(cargo) || '—'}</td></tr>
          <tr><td style="padding:10px 14px;color:#888">Operación</td><td style="padding:10px 14px">${e(operacion) || '—'}</td></tr>
        </table>
        <div style="text-align:center;margin-bottom:26px">
          <a href="${e(urlFirma)}" style="display:inline-block;background:#000b59;color:#fff;text-decoration:none;padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700">Leer y firmar el ARO</a>
        </div>
        <p style="color:#aaa;font-size:.78rem;margin:0;line-height:1.6">
          Si el botón no funciona, copie y pegue este enlace en su navegador:<br>
          <span style="color:#1a5fa8;word-break:break-all">${e(urlFirma)}</span>
        </p>
      </div>
      ${FOOTER}
    </div>`;
  await transporter.sendMail({
    from: `"LOG&SER SST" <${EMAIL_FROM}>`,
    to: email,
    cc: emailUsuario || undefined,
    subject: 'Análisis de Riesgo por Oficio pendiente de firma — LOG&SER',
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
  return true;
}

// SST › EVIN: enlace de la Evaluación de Inducción Corporativa para el trabajador (quien la generó en copia)
async function notificarFirmaEVIN({ email, nombreTrabajador, cargo, operacion, tipo, urlFirma, emailUsuario }) {
  const e = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${e(nombreTrabajador)}</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.95rem;line-height:1.6">
          Seguridad y Salud en el Trabajo le comparte la <strong>Evaluación de ${e(String(tipo || 'Inducción').toLowerCase())} corporativa</strong> (SST-F-049).
          Califique la información que recibió, responda las 27 preguntas y fírmela.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.9rem;margin-bottom:26px">
          <tr style="background:#f8f9fb"><td style="padding:10px 14px;color:#888;width:40%">Cargo</td><td style="padding:10px 14px;font-weight:700;color:#1a1a2e">${e(cargo) || '—'}</td></tr>
          <tr><td style="padding:10px 14px;color:#888">Operación</td><td style="padding:10px 14px">${e(operacion) || '—'}</td></tr>
        </table>
        <div style="text-align:center;margin-bottom:26px">
          <a href="${e(urlFirma)}" style="display:inline-block;background:#000b59;color:#fff;text-decoration:none;padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700">Responder la evaluación</a>
        </div>
        <p style="color:#aaa;font-size:.78rem;margin:0;line-height:1.6">
          Si el botón no funciona, copie y pegue este enlace en su navegador:<br>
          <span style="color:#1a5fa8;word-break:break-all">${e(urlFirma)}</span>
        </p>
      </div>
      ${FOOTER}
    </div>`;
  await transporter.sendMail({
    from: `"LOG&SER SST" <${EMAIL_FROM}>`,
    to: email,
    cc: emailUsuario || undefined,
    subject: 'Evaluación de inducción pendiente — LOG&SER',
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
  return true;
}

// SST › INGE: enlace del Comprobante de Inducción General para el trabajador (quien lo generó en copia)
async function notificarFirmaINGE({ email, nombreTrabajador, cargo, operacion, tipo, urlFirma, emailUsuario }) {
  const e = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${e(nombreTrabajador)}</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.95rem;line-height:1.6">
          Seguridad y Salud en el Trabajo le comparte el <strong>Comprobante de ${e(String(tipo || 'Inducción').toLowerCase())} general</strong> (SST-F-050).
          Marque los temas que recibió en la ${e(String(tipo || 'Inducción').toLowerCase())}, lea la declaración y fírmelo.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.9rem;margin-bottom:26px">
          <tr style="background:#f8f9fb"><td style="padding:10px 14px;color:#888;width:40%">Cargo</td><td style="padding:10px 14px;font-weight:700;color:#1a1a2e">${e(cargo) || '—'}</td></tr>
          <tr><td style="padding:10px 14px;color:#888">Operación</td><td style="padding:10px 14px">${e(operacion) || '—'}</td></tr>
        </table>
        <div style="text-align:center;margin-bottom:26px">
          <a href="${e(urlFirma)}" style="display:inline-block;background:#000b59;color:#fff;text-decoration:none;padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700">Diligenciar el comprobante</a>
        </div>
        <p style="color:#aaa;font-size:.78rem;margin:0;line-height:1.6">
          Si el botón no funciona, copie y pegue este enlace en su navegador:<br>
          <span style="color:#1a5fa8;word-break:break-all">${e(urlFirma)}</span>
        </p>
      </div>
      ${FOOTER}
    </div>`;
  await transporter.sendMail({
    from: `"LOG&SER SST" <${EMAIL_FROM}>`,
    to: email,
    cc: emailUsuario || undefined,
    subject: 'Comprobante de inducción pendiente — LOG&SER',
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
  return true;
}

// Tickets: al pasar un ticket a Resuelto o Rechazado se pide a quien lo puso que califique la atención
// (ver services/calificacionTickets.js). Solo le llega al solicitante.
async function notificarCalificacionTicket({ email, nombre, ticket, modulo, motivo, estado, observaciones, urlCalificar }) {
  const e = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const resuelto = estado === 'Resuelto';
  const estrellas = [1, 2, 3, 4, 5].map(n =>
    `<a href="${e(urlCalificar)}&amp;c=${n}" style="display:inline-block;margin:0 3px;font-size:30px;line-height:1;color:#F5B301;text-decoration:none" title="${n} de 5">&#9733;</a>`
  ).join('');
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${e(nombre)}</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.95rem;line-height:1.6">
          Su ticket <strong>#${e(ticket)}</strong> fue <strong style="color:${resuelto ? '#15803d' : '#b91c1c'}">${e(estado).toLowerCase()}</strong>.
          Nos ayuda mucho saber cómo fue la atención: califíquela de 1 a 5 y, si quiere, déjenos un comentario.
        </p>
        <table style="width:100%;border-collapse:collapse;font-size:.9rem;margin-bottom:24px">
          <tr style="background:#f8f9fb"><td style="padding:10px 14px;color:#888;width:34%">Módulo</td><td style="padding:10px 14px;font-weight:700;color:#1a1a2e">${e(modulo) || '—'}</td></tr>
          <tr><td style="padding:10px 14px;color:#888">Motivo</td><td style="padding:10px 14px">${e(motivo) || '—'}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:10px 14px;color:#888;vertical-align:top">Respuesta</td><td style="padding:10px 14px;line-height:1.5">${e(observaciones).replace(/\n/g, '<br>') || '—'}</td></tr>
        </table>
        <div style="text-align:center;margin-bottom:8px">${estrellas}</div>
        <p style="text-align:center;color:#888;font-size:.8rem;margin:0 0 20px">Toque las estrellas para calificar</p>
        <div style="text-align:center;margin-bottom:26px">
          <a href="${e(urlCalificar)}" style="display:inline-block;background:#000b59;color:#fff;text-decoration:none;padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700">Calificar atención</a>
        </div>
        <p style="color:#aaa;font-size:.78rem;margin:0;line-height:1.6">
          También puede calificarlo desde el botón Ticket de LogyApp, en Mis tickets.<br>
          Si el botón no funciona, copie y pegue este enlace en su navegador:<br>
          <span style="color:#1a5fa8;word-break:break-all">${e(urlCalificar)}</span>
        </p>
      </div>
      ${FOOTER}
    </div>`;
  await transporter.sendMail({
    from: `"LOG&SER Tickets" <${EMAIL_FROM}>`,
    to: email,
    subject: `Califique la atención de su ticket #${ticket} — LOG&SER`,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
  return true;
}

// Nómina › Informes Disciplinarios: aviso de un informe nuevo (Para / Copia por rol en Config_Parametros
// nomina / Informes Disciplinarios, ver services/informesDisciplinarios.js). Interno: no va al trabajador.
async function notificarInformeDisciplinario({ para, copia, radicado, trabajador, identificacion, cargo, operacion, tipoFalta, fechaHechos, reporta, cargoReporta, descripcion, urlDoc }) {
  if (!para.length && !copia.length) { console.warn('[notificarInformeDisciplinario] Sin destinatarios configurados.'); return false; }
  const e = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const resumen = String(descripcion || '').trim();
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;background:#fff;border:1px solid #eee">
        <h2 style="color:#1a1a2e;margin-top:0">Nuevo informe disciplinario</h2>
        <p style="color:#555">Se registró un informe disciplinario que requiere revisión de Jurídica.</p>
        <table style="width:100%;border-collapse:collapse;margin-top:16px;font-size:.93rem">
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888;width:40%">Radicado</td><td style="padding:8px 12px;font-weight:bold">${e(radicado)}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Trabajador</td><td style="padding:8px 12px;font-weight:bold">${e(trabajador)}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Identificación</td><td style="padding:8px 12px">${e(identificacion)}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Cargo</td><td style="padding:8px 12px">${e(cargo) || '—'}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Operación</td><td style="padding:8px 12px">${e(operacion) || '—'}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Tipo de falta</td><td style="padding:8px 12px;font-weight:bold;color:#b45309">${e(tipoFalta)}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Fecha de los hechos</td><td style="padding:8px 12px">${e(fechaHechos)}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Reportado por</td><td style="padding:8px 12px">${e(reporta)}${cargoReporta ? `<br><span style="color:#888">${e(cargoReporta)}</span>` : ''}</td></tr>
        </table>
        ${resumen ? `<div style="margin-top:16px;padding:12px 16px;background:#f8f9fb;border-left:4px solid #000b59;color:#333;font-size:.88rem;white-space:pre-line">${e(resumen.length > 600 ? resumen.slice(0, 600) + '…' : resumen)}</div>` : ''}
        <div style="margin-top:22px;text-align:center">
          ${urlDoc ? `<a href="${e(urlDoc)}" style="display:inline-block;background:#000b59;color:#fff;text-decoration:none;padding:10px 20px;border-radius:6px;font-weight:bold;margin:4px">Ver informe (PDF)</a>` : ''}
        </div>
        <div style="margin-top:22px;padding:12px 16px;background:#fffbea;border-left:4px solid #f0d060;color:#7a6000;font-size:.88rem">
          Estado: <strong>Recibido</strong>. Este informe es confidencial y no se envía al trabajador.
        </div>
        ${botonEnlaceApp('/nomina?tab=disciplinarios', 'Abrir Informes Disciplinarios en LogyApp')}
      </div>
      ${FOOTER}
    </div>`;
  await transporter.sendMail({
    from:    `"LOG&SER Nómina" <${EMAIL_FROM}>`,
    to:      (para.length ? para : copia).join(', '),
    cc:      para.length && copia.length ? copia.join(', ') : undefined,
    subject: `Nuevo informe disciplinario ${radicado} — ${trabajador}`,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
  return true;
}

// Contabilidad › Informe de averías: firma de la autorización de descuento Específica del trabajador implicado.
// conAnticipada: el texto recuerda la autorización anticipada firmada al contratar. Sin correo del trabajador,
// el mensaje va a la copia (auxiliar, coordinador y quien registra) para que le compartan el enlace.
async function notificarDescuentoAveria({ email, copia, nombreTrabajador, cargo, operacion, radicado, valor, cuotas, motivo, conAnticipada, fechaAnticipada, urlFirma, horasEnlace }) {
  const e = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const destino = email ? [email] : [];
  const cc = (copia || []).filter(c => !email || c.toLowerCase() !== email.toLowerCase());
  if (!destino.length && !cc.length) return false;
  const intro = conAnticipada
    ? `Como lo autorizó al momento de ser contratado${fechaAnticipada ? ` (autorización anticipada del ${e(fechaAnticipada)})` : ''}, con ocasión del informe de averías <strong>${e(radicado)}</strong> se aplicará el descuento de la siguiente manera. Por favor revíselo y fírmelo.`
    : `Con ocasión del informe de averías <strong>${e(radicado)}</strong>, se solicita su autorización para el siguiente descuento por nómina. Por favor revíselo y, si está de acuerdo, fírmelo.`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:620px;margin:0 auto;background:#f4f4f4;padding:24px">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="background:#fff;padding:32px 28px;border-radius:0 0 8px 8px;box-shadow:0 2px 8px rgba(0,0,0,.08)">
        ${email ? '' : `<div style="background:#fef2f2;border-left:4px solid #dc2626;padding:10px 14px;margin-bottom:18px;color:#991b1b;font-size:.85rem">El trabajador no tiene correo registrado: compártale este enlace para que firme.</div>`}
        <h2 style="color:#1a1a2e;margin:0 0 8px;font-size:1.2rem">Hola, ${e(nombreTrabajador)}</h2>
        <p style="color:#555;margin:0 0 18px;font-size:.95rem;line-height:1.6">${intro}</p>
        <table style="width:100%;border-collapse:collapse;font-size:.92rem;margin-bottom:22px">
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888;width:40%">Informe de averías</td><td style="padding:8px 12px;font-weight:bold">${e(radicado)}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Cargo · Operación</td><td style="padding:8px 12px">${e(cargo) || '—'} · ${e(operacion) || '—'}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Valor a descontar</td><td style="padding:8px 12px;font-weight:bold;color:#b45309">${e(valor)}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Número de cuotas</td><td style="padding:8px 12px;font-weight:bold">${e(cuotas)}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Concepto</td><td style="padding:8px 12px">${e(motivo)}</td></tr>
        </table>
        <div style="text-align:center;margin-bottom:24px">
          <a href="${e(urlFirma)}" style="display:inline-block;background:#000b59;color:#fff;text-decoration:none;padding:14px 36px;border-radius:7px;font-size:1rem;font-weight:700">Revisar y firmar la autorización</a>
        </div>
        <div style="background:#fffbea;border-left:4px solid #f0d060;padding:12px 16px;font-size:.83rem;color:#7a6000;margin-bottom:18px">
          El enlace es válido por <strong>${e(horasEnlace)} horas</strong>. El descuento solo se aplica si usted firma la autorización.
        </div>
        <p style="color:#aaa;font-size:.78rem;margin:0;line-height:1.6">Si el botón no funciona, copie este enlace en su navegador:<br><span style="color:#1a5fa8;word-break:break-all">${e(urlFirma)}</span></p>
      </div>
      ${FOOTER}
    </div>`;
  await transporter.sendMail({
    from:    `"LOG&SER Contabilidad" <${EMAIL_FROM}>`,
    to:      (destino.length ? destino : cc).join(', '),
    cc:      destino.length && cc.length ? cc.join(', ') : undefined,
    subject: `Autorización de descuento por avería ${radicado} — ${nombreTrabajador}`,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
  return true;
}

// Contabilidad › Informe de averías registrado (src/routes/informeAverias.js)
async function notificarInformeAverias({ para, copia, radicado, operacion, coordinador, fechaEvento, lugar, productos, costoTotal, valorRecuperado, descripcion, registra, cargoRegistra, urlDoc, urlFactura, descuentos = [], adjuntos = [] }) {
  if (!para.length && !copia.length) { console.warn('[notificarInformeAverias] Sin destinatarios configurados.'); return false; }
  const e = (v) => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const resumen = String(descripcion || '').trim();
  const filasProd = (productos || []).map((p, i) => `
          <tr style="${i % 2 ? '' : 'background:#f8f9fb'}"><td style="padding:6px 10px">${e(p.producto)}</td><td style="padding:6px 10px;text-align:right">${e(p.cantidad)}</td><td style="padding:6px 10px;text-align:right">${e(p.valorUnitario)}</td><td style="padding:6px 10px;text-align:right;font-weight:bold">${e(p.total)}</td></tr>`).join('');
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;background:#fff;border:1px solid #eee">
        <h2 style="color:#1a1a2e;margin-top:0">Nuevo informe de averías</h2>
        <p style="color:#555">Se registró un informe de averías en la operación <strong>${e(operacion)}</strong>.</p>
        <table style="width:100%;border-collapse:collapse;margin-top:16px;font-size:.93rem">
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888;width:40%">Radicado</td><td style="padding:8px 12px;font-weight:bold">${e(radicado)}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Operación</td><td style="padding:8px 12px;font-weight:bold">${e(operacion)}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Coordinador</td><td style="padding:8px 12px">${e(coordinador) || '—'}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Fecha y hora del evento</td><td style="padding:8px 12px">${e(fechaEvento)}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Lugar</td><td style="padding:8px 12px">${e(lugar) || '—'}</td></tr>
          <tr><td style="padding:8px 12px;color:#888">Costo total</td><td style="padding:8px 12px;font-weight:bold;color:#b45309">${e(costoTotal)}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:8px 12px;color:#888">Registrado por</td><td style="padding:8px 12px">${e(registra)}${cargoRegistra ? `<br><span style="color:#888">${e(cargoRegistra)}</span>` : ''}</td></tr>
        </table>
        ${filasProd ? `<table style="width:100%;border-collapse:collapse;margin-top:16px;font-size:.86rem;border:1px solid #eee">
          <tr style="background:#000b59;color:#fff"><th style="padding:6px 10px;text-align:left">Producto</th><th style="padding:6px 10px;text-align:right">Cant.</th><th style="padding:6px 10px;text-align:right">Valor unit.</th><th style="padding:6px 10px;text-align:right">Total</th></tr>${filasProd}
        </table>` : ''}
        ${descuentos.length ? `<h3 style="color:#1a1a2e;font-size:.95rem;margin:20px 0 6px">Autorizaciones de descuento</h3>
        <table style="width:100%;border-collapse:collapse;font-size:.86rem;border:1px solid #eee">
          <tr style="background:#000b59;color:#fff"><th style="padding:6px 10px;text-align:left">Trabajador</th><th style="padding:6px 10px;text-align:right">Valor</th><th style="padding:6px 10px;text-align:right">Cuotas</th><th style="padding:6px 10px;text-align:left">Autorización</th></tr>
          ${descuentos.map((d, i) => `<tr style="${i % 2 ? '' : 'background:#f8f9fb'}"><td style="padding:6px 10px">${e(d.trabajador)}</td><td style="padding:6px 10px;text-align:right;font-weight:bold">${e(d.valor)}</td><td style="padding:6px 10px;text-align:right">${e(d.cuotas)}</td><td style="padding:6px 10px">${d.urlDoc ? `<a href="${e(d.urlDoc)}">${e(d.estado)}</a>` : e(d.estado)}</td></tr>`).join('')}
          <tr><td style="padding:6px 10px;font-weight:bold">Valor recuperado</td><td style="padding:6px 10px;text-align:right;font-weight:bold;color:#166534">${e(valorRecuperado)}</td><td colspan="2"></td></tr>
        </table>` : ''}
        ${resumen ? `<div style="margin-top:16px;padding:12px 16px;background:#f8f9fb;border-left:4px solid #000b59;color:#333;font-size:.88rem;white-space:pre-line">${e(resumen.length > 600 ? resumen.slice(0, 600) + '…' : resumen)}</div>` : ''}
        ${adjuntos.length ? `<p style="color:#555;font-size:.85rem;margin-top:16px">Se adjuntan el PDF del informe${descuentos.length ? ' y los PDF de las autorizaciones de descuento' : ''}.</p>` : ''}
        <div style="margin-top:22px;text-align:center">
          ${urlDoc ? `<a href="${e(urlDoc)}" style="display:inline-block;background:#000b59;color:#fff;text-decoration:none;padding:10px 20px;border-radius:6px;font-weight:bold;margin:4px">Ver informe (PDF)</a>` : ''}
          ${urlFactura ? `<a href="${e(urlFactura)}" style="display:inline-block;background:#fff;color:#000b59;border:2px solid #000b59;text-decoration:none;padding:8px 18px;border-radius:6px;font-weight:bold;margin:4px">Ver factura del cliente</a>` : ''}
        </div>
        ${botonEnlaceApp('/contabilidad?tab=averias', 'Abrir Informe de averías en LogyApp')}
      </div>
      ${FOOTER}
    </div>`;
  await transporter.sendMail({
    from:    `"LOG&SER Contabilidad" <${EMAIL_FROM}>`,
    to:      (para.length ? para : copia).join(', '),
    cc:      para.length && copia.length ? copia.join(', ') : undefined,
    subject: `Nuevo informe de averías ${radicado} — ${operacion}`,
    html:    cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT, ...adjuntos],
  });
  return true;
}

module.exports = {
  notificarInformeAverias,
  notificarDescuentoAveria,
  notificarFirmaARO,
  notificarFirmaPESV,
  notificarFirmaEVIN,
  notificarFirmaINGE,
  notificarCalificacionTicket,
  notificarInformeDisciplinario,
  notificarCreacionRequisicion,
  enviarNotificacionCesantias,
  enviarCorreoPortalAspirante,
  enviarRecordatorioSst,
  notificarConfirmacionInventario,
  notificarTransferenciaDespachada,
  notificarTransferenciaRecibida,
  notificarBloqueoAspirante,
  notificarNuevoTraslado,
  notificarFirmaTrabajador,
  notificarActaFirma,
  notificarDotacionLey,
  notificarDocumentoGenerado,
  notificarRetiro,
  notificarInicioLegalizacionSinRetirar,
  notificarFirmaRenuncia,
  notificarRenunciaFirmada,
  notificarIngreso,
  notificarAreaPazYSalvo,
  notificarPazYSalvoTrabajador,
  notificarPazYSalvoCompletado,
  notificarDocumentoRetiroTrabajador,
  notificarDocumentosRetiroConcluidos,
  notificarAutorizacionCesantiasNomina,
  notificarSolicitudCambioEstado,
  enviarEmailAsistencia,
  notificarFirmaPruebaConsumo,
  notificarPruebaConsumoFirmada,
  notificarFirmaDescuentoNomina,
  notificarDescuentoNominaFirmada,
  enviarCorreoFirmaTrabajadorSST,
  enviarNotificacionTrabajadorFirmoSST,
  enviarCorreoFirmaLiderSST,
  enviarNotificacionCompletadoSST,
  notificarFirmaEvaluacionSST,
  notificarEvaluacionSSTCompletada,
  notificarFirmaCapacitacionSST,
  notificarCapacitacionSSTCompletada,
  notificarMovilidadRegistrada,
  notificarCambiosDotacion,
  notificarCambiosPersonales,
  notificarCambiosBancos,
  notificarReportePendientes,
  notificarPendientesCoordinador,
  notificarTomoCargoPendiente,
  notificarConsignacionesAtrasadasReporte,
  notificarConsignacionesAtrasadasOperacion,
  notificarTomoCargoConfirmado,
  transporter,
  HEADER,
  FOOTER,
  botonEnlaceApp,
  EMAIL_FROM,
  encabezadoLogo,
  LOGO_HEADER_ATTACHMENT,
  COLOR_ENCABEZADO_AZUL,
};

// ── Aspirantes (Selección): aviso de firmas completas ───────────────────────
// Interruptor: Config_Parametros talenthub/Aspirantes
// 'Habilitar notificaciones de correo en Aspirantes' (ver services/avisosSeleccion.js).
// El enlace del portal ya no se envía automáticamente al pasar a "En proceso": se envía
// a mano (copiar enlace, WhatsApp o "Enviar por correo" con enviarCorreoPortalAspirante).

// A Selección: el aspirante terminó de firmar todos sus documentos.
async function notificarFirmasCompletasAspirante({ nombreAspirante, identificacion, cargo, operacion, totalDocumentos, adminUrl, para = [], copia = [] }) {
  const asunto = `Firmas completas — ${nombreAspirante}`;
  const cuerpo = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;background:#fff;border:1px solid #eee">
        <div style="display:inline-block;background:#eafaf1;border:1px solid #a9dfbf;border-radius:6px;padding:6px 16px;margin-bottom:18px">
          <span style="color:#1e8449;font-weight:bold;font-size:.88rem">&#9679; FIRMAS COMPLETAS</span>
        </div>
        <h2 style="color:#1a1a2e;margin:0 0 6px">El aspirante firmó todos sus documentos</h2>
        <p style="color:#555;margin:0 0 20px;font-size:.92rem;line-height:1.5">
          Ya puede revisar los documentos firmados y continuar con la contratación.
        </p>
        <table style="width:100%;border-collapse:collapse;margin-bottom:20px;font-size:.93rem">
          <tr style="background:#f8f9fb"><td style="padding:9px 12px;color:#888;width:38%">Aspirante</td><td style="padding:9px 12px;font-weight:bold">${nombreAspirante}</td></tr>
          <tr><td style="padding:9px 12px;color:#888">Identificación</td><td style="padding:9px 12px">${identificacion || '—'}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:9px 12px;color:#888">Cargo</td><td style="padding:9px 12px;font-weight:bold;color:#1e8449">${cargo || '—'}</td></tr>
          <tr><td style="padding:9px 12px;color:#888">Operación</td><td style="padding:9px 12px">${operacion || '—'}</td></tr>
          <tr style="background:#f8f9fb"><td style="padding:9px 12px;color:#888">Documentos firmados</td><td style="padding:9px 12px">${totalDocumentos}</td></tr>
        </table>
        ${adminUrl ? `<div style="text-align:center;margin:10px 0 4px">
          <a href="${adminUrl}" target="_blank" style="background:#000b59;color:#fff;text-decoration:none;padding:11px 26px;border-radius:8px;font-weight:bold;font-size:13px;display:inline-block">Abrir Panel Admin del aspirante</a>
        </div>` : ''}
      </div>
      ${FOOTER}
    </div>`;

  await transporter.sendMail({
    from: `"LOG&SER Selección" <${EMAIL_FROM}>`,
    to: para.length ? para : copia,
    cc: para.length && copia.length ? copia : undefined,
    subject: asunto,
    html: cuerpo,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
}

Object.assign(module.exports, { notificarFirmasCompletasAspirante, correoUsuarioPorId });
