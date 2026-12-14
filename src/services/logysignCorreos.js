const pool = require('./db');
const { encabezadoLogo } = require('./email');

// Correo al trabajador con el enlace de firma de LogySign. Lo usan el envío inmediato
// (routes/logysign.js), el envío programado (logysignScheduler.js) y el reenvío
// (routes/registrologysign.js), para que los tres lleven el mismo contenido. Si el documento
// va con la Autorización de Descuento (linkDescuento), se arma el correo de ingreso con los dos enlaces.
// Si es una citación a descargos (citacion = { fecha, url }), el correo agrega la fecha, la hora y
// el enlace de la reunión.

const escaparHtml = txt => String(txt == null ? '' : txt)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

// Solo enlaces http(s); cualquier otra cosa se descarta
function urlReunionValida(url) {
  const txt = String(url || '').trim();
  if (!txt || txt.length > 500) return null;
  try {
    const u = new URL(txt);
    return (u.protocol === 'https:' || u.protocol === 'http:') ? u.href : null;
  } catch (_) {
    return null;
  }
}

// Fecha de la citación como Date: acepta un Date (columna DATETIME) o 'AAAA-MM-DD HH:mm' / 'AAAA-MM-DDTHH:mm' en hora Colombia
function fechaCitacion(valor) {
  if (!valor) return null;
  if (valor instanceof Date) return isNaN(valor) ? null : valor;
  const m = String(valor).trim().match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
  if (!m) return null;
  const d = new Date(`${m[1]}T${m[2]}:00-05:00`);
  return isNaN(d) ? null : d;
}

// Datos de la citación guardados en Dynamic_Logysign (null si el registro no tiene citación)
function citacionDeRegistro(doc) {
  if (!doc || !doc.citacion_fecha || !doc.citacion_url) return null;
  return { fecha: doc.citacion_fecha, url: doc.citacion_url };
}

function bloqueCitacion(citacion) {
  const fecha = citacion && fechaCitacion(citacion.fecha);
  const url = citacion && urlReunionValida(citacion.url);
  if (!fecha || !url) return '';
  const zona = { timeZone: 'America/Bogota' };
  const dia = fecha.toLocaleDateString('es-CO', { ...zona, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
  const hora = fecha.toLocaleTimeString('es-CO', { ...zona, hour: 'numeric', minute: '2-digit', hour12: true });
  const u = escaparHtml(url);
  return `
              <div style="margin:20px 0;padding:16px 18px;border:1px solid #c7d2fe;border-left:4px solid #000b59;border-radius:6px;background:#f5f7ff">
                <p style="margin:0 0 10px;font-weight:bold;color:#000b59;font-size:1.05rem">Citación a diligencia de descargos</p>
                <p style="margin:0 0 12px;color:#4a5568;line-height:1.6;font-size:0.95rem">Por medio de este correo se le cita a la diligencia de descargos, que se realizará de manera virtual en la fecha y hora indicadas. Le solicitamos conectarse puntualmente por medio del enlace de la reunión.</p>
                <table style="width:100%;border-collapse:collapse;font-size:0.92rem">
                  <tr><td style="padding:6px 0;font-weight:bold;color:#4a5568;width:35%">Fecha</td><td style="padding:6px 0;color:#2d3748">${escaparHtml(dia.charAt(0).toUpperCase() + dia.slice(1))}</td></tr>
                  <tr><td style="padding:6px 0;font-weight:bold;color:#4a5568">Hora</td><td style="padding:6px 0;color:#2d3748">${escaparHtml(hora)} (hora Colombia)</td></tr>
                  <tr><td style="padding:6px 0;font-weight:bold;color:#4a5568;vertical-align:top">Enlace de la reunión</td><td style="padding:6px 0;word-break:break-all"><a href="${u}" target="_blank" style="color:#000b59">${u}</a></td></tr>
                </table>
                <div style="margin-top:14px">
                  <a href="${u}" target="_blank" style="background:#ffffff;color:#000b59;border:2px solid #000b59;padding:8px 18px;text-decoration:none;font-weight:bold;border-radius:4px;display:inline-block;font-size:0.9rem">Unirse a la reunión</a>
                </div>
                <p style="margin:12px 0 0;color:#718096;font-size:0.85rem;line-height:1.5">Si no puede asistir en la fecha y hora indicadas, por favor infórmelo con anticipación.</p>
              </div>`;
}

// ── Sanción programada en el cierre del proceso disciplinario (suspensión) ──

// Fecha (solo día) como Date al mediodía de Colombia: acepta un Date (columna DATE) o 'AAAA-MM-DD'
function fechaDia(valor) {
  if (!valor) return null;
  let txt;
  if (valor instanceof Date) {
    if (isNaN(valor)) return null;
    txt = valor.toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }); // AAAA-MM-DD
  } else {
    txt = String(valor).trim().slice(0, 10);
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(txt)) return null;
  const d = new Date(`${txt}T12:00:00-05:00`);
  return isNaN(d) || d.toISOString().slice(0, 10) !== txt ? null : d;
}

// { inicio: 'AAAA-MM-DD', fin: 'AAAA-MM-DD' } válido (fin >= inicio, máximo 60 días) o null
function sancionValida(inicio, fin) {
  const a = fechaDia(inicio);
  const b = fechaDia(fin);
  if (!a || !b || b < a) return null;
  const dias = Math.round((b - a) / 86400000) + 1;
  if (dias > 60) return null;
  return { inicio: a.toISOString().slice(0, 10), fin: b.toISOString().slice(0, 10), dias };
}

function sancionDeRegistro(doc) {
  if (!doc || !doc.sancion_fecha_inicio || !doc.sancion_fecha_fin) return null;
  return { inicio: doc.sancion_fecha_inicio, fin: doc.sancion_fecha_fin };
}

function bloqueSancion(sancion) {
  const s = sancion && sancionValida(sancion.inicio, sancion.fin);
  if (!s) return '';
  const largo = txt => {
    const d = fechaDia(txt).toLocaleDateString('es-CO', { timeZone: 'America/Bogota', weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    return escaparHtml(d.charAt(0).toUpperCase() + d.slice(1));
  };
  const dias = `${s.dias} ${s.dias === 1 ? 'día calendario' : 'días calendario'}`;
  return `
              <div style="margin:20px 0;padding:16px 18px;border:1px solid #fed7aa;border-left:4px solid #c2410c;border-radius:6px;background:#fff7ed">
                <p style="margin:0 0 10px;font-weight:bold;color:#9a3412;font-size:1.05rem">Sanción disciplinaria: suspensión</p>
                <p style="margin:0 0 12px;color:#4a5568;line-height:1.6;font-size:0.95rem">Como resultado del cierre del proceso disciplinario, se aplicará una sanción de suspensión durante los días indicados. En ese periodo no debe presentarse a laborar; al terminar la suspensión debe reintegrarse a sus labores en su horario habitual.</p>
                <table style="width:100%;border-collapse:collapse;font-size:0.92rem">
                  <tr><td style="padding:6px 0;font-weight:bold;color:#4a5568;width:35%">Fecha inicial</td><td style="padding:6px 0;color:#2d3748">${largo(s.inicio)}</td></tr>
                  <tr><td style="padding:6px 0;font-weight:bold;color:#4a5568">Fecha final</td><td style="padding:6px 0;color:#2d3748">${largo(s.fin)}</td></tr>
                  <tr><td style="padding:6px 0;font-weight:bold;color:#4a5568">Duración</td><td style="padding:6px 0;color:#2d3748">${dias}</td></tr>
                </table>
              </div>`;
}

function correoSolicitudFirma({ nombreTrabajador, identificacion, nombreDocumento, cargo, operacion, linkFirma, linkDescuento, citacion = null, sancion = null, recordatorio = false }) {
  const pie = `
            <div style="background:#f7fafc;padding:16px;border-bottom-left-radius:8px;border-bottom-right-radius:8px;text-align:center;border-top:1px solid #edf2f7">
              <p style="font-size:0.8rem;color:#a0aec0;margin:0">Este es un correo automático. Por favor no responda directamente a este mensaje.</p>
            </div>`;

  if (linkDescuento) {
    const subject = recordatorio
      ? `LOG&SER: RECORDATORIO — Documentos pendientes de ingreso (Contrato y Autorización Descuento) — ${nombreTrabajador}`
      : `LOG&SER: Documentos pendientes de ingreso (Contrato y Autorización Descuento) — ${nombreTrabajador}`;
    const saludo = recordatorio
      ? `<h2 style="color:#000b59;margin:0 0 12px;font-size:1.3rem">Recordatorio de Ingreso</h2>
              <p style="font-size:1.05rem;color:#2d3748">¡Hola <strong>${nombreTrabajador}</strong>!</p>
              <p style="color:#4a5568;line-height:1.6">Le recordamos que tiene documentos obligatorios pendientes de firma para completar su proceso de ingreso a Logyser. Por favor acceda a los siguientes enlaces para firmarlos de forma segura:</p>`
      : `<h2 style="color:#000b59;margin:0 0 12px;font-size:1.3rem">Proceso de Ingreso</h2>
              <p style="font-size:1.05rem;color:#2d3748">¡Hola <strong>${nombreTrabajador}</strong>!</p>
              <p style="color:#4a5568;line-height:1.6">Te saludamos desde el equipo de vinculación de Logyser. Nos da muchísimo gusto darte la bienvenida al equipo.</p>
              <p style="color:#4a5568;line-height:1.6">Para completar tu proceso de ingreso de forma rápida, por favor ingresa a los siguientes enlaces para revisar y firmar digitalmente tus documentos de ingreso obligatorios:</p>`;
    const html = `
          <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #edf2f7;border-radius:8px;box-shadow:0 4px 12px rgba(0,0,0,0.05)">
${encabezadoLogo('#000b59')}
            <div style="padding:24px;background:#ffffff">
              ${saludo}

              <div style="margin:24px 0;border-left:4px solid #000b59;padding-left:16px">
                <p style="margin:0 0 8px 0;font-weight:bold;color:#2d3748">📄 1. Contrato de Trabajo:</p>
                <p style="margin:0 0 12px 0;font-size:0.9rem;color:#4a5568">(Por favor verifica que tus datos personales estén correctos y lee las condiciones antes de firmar).</p>
                <a href="${linkFirma}" target="_blank" style="background:#000b59;color:#ffffff;padding:8px 16px;text-decoration:none;font-weight:bold;border-radius:4px;display:inline-block;font-size:0.85rem">Firmar Contrato de Trabajo</a>
              </div>

              <div style="margin:24px 0;border-left:4px solid #000b59;padding-left:16px">
                <p style="margin:0 0 8px 0;font-weight:bold;color:#2d3748">📝 2. Autorización de Descuento por Nómina:</p>
                <p style="margin:0 0 12px 0;font-size:0.9rem;color:#4a5568">(Este formato es un requisito estándar de la compañía que se firma de manera preventiva para respaldar los activos y herramientas de trabajo frente a daños o pérdidas).</p>
                <a href="${linkDescuento}" target="_blank" style="background:#000b59;color:#ffffff;padding:8px 16px;text-decoration:none;font-weight:bold;border-radius:4px;display:inline-block;font-size:0.85rem">Firmar Autorización de Descuento</a>
              </div>

              <p style="color:#4a5568;line-height:1.6;font-size:0.95rem">Una vez firmes ambos documentos, el sistema enviará los respaldos directamente a nuestro soporte legal.</p>
              <p style="color:#4a5568;line-height:1.6;font-size:0.95rem">Por último, si deseas afiliar beneficiarios a la caja de compensación, dime qué beneficiario deseas afiliar y te indicaré los documentos que me debes enviar para su respectiva afiliación.</p>
              ${recordatorio ? '' : '<p style="color:#4a5568;line-height:1.6;font-weight:bold">¡Muchos éxitos en esta nueva etapa con nosotros!</p>'}
            </div>${pie}
          </div>
        `;
    return { subject, html };
  }

  const subject = recordatorio
    ? `LOG&SER: RECORDATORIO — Documento pendiente de firma (${nombreDocumento})`
    : `LOG&SER: Documento pendiente de firma (${nombreDocumento}) — ${nombreTrabajador}`;
  const html = `
          <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #edf2f7;border-radius:8px;box-shadow:0 4px 12px rgba(0,0,0,0.05)">
${encabezadoLogo('#000b59')}
            <div style="padding:24px;background:#ffffff">
              <h2 style="color:#000b59;margin:0 0 12px;font-size:1.3rem">${recordatorio ? 'Recordatorio de Firma' : 'Firma de Documento'}</h2>
              <p style="font-size:1.05rem;color:#2d3748">Hola <strong>${nombreTrabajador}</strong>,</p>
              <p style="color:#4a5568;line-height:1.6">${recordatorio
                ? 'Le recordamos que tiene un documento oficial pendiente que requiere su firma electrónica.'
                : 'Se ha generado un documento oficial que requiere su firma electrónica.'} Por favor haga clic en el siguiente enlace para revisarlo y firmarlo de forma segura:</p>

              <table style="width:100%;border-collapse:collapse;margin:20px 0;font-size:0.9rem">
                <tr style="background:#f7fafc"><td style="padding:10px;font-weight:bold;color:#4a5568;width:35%">Trabajador</td><td style="padding:10px">${nombreTrabajador} (${identificacion})</td></tr>
                <tr><td style="padding:10px;font-weight:bold;color:#4a5568">Cargo</td><td style="padding:10px">${cargo || '—'}</td></tr>
                <tr style="background:#f7fafc"><td style="padding:10px;font-weight:bold;color:#4a5568">Operación</td><td style="padding:10px">${operacion || '—'}</td></tr>
                <tr><td style="padding:10px;font-weight:bold;color:#4a5568">Documento</td><td style="padding:10px">${nombreDocumento}</td></tr>
              </table>
${bloqueCitacion(citacion)}
${bloqueSancion(sancion)}

              <div style="text-align:center;margin:32px 0">
                <a href="${linkFirma}" target="_blank" style="background:#000b59;color:#ffffff;padding:14px 28px;text-decoration:none;font-weight:bold;border-radius:6px;display:inline-block;box-shadow:0 4px 6px rgba(0,11,89,0.15)">Ver y Firmar Documento</a>
              </div>

              <p style="font-size:0.85rem;color:#718096;line-height:1.4">Si el botón no funciona, copie y pegue este enlace en la barra de direcciones de su navegador:</p>
              <p style="font-size:0.85rem;color:#000b59;word-break:break-all">${linkFirma}</p>
            </div>${pie}
          </div>
        `;
  return { subject, html };
}

// Enlace de la Autorización de Descuento que acompaña al documento (solo si sigue sin firmar)
async function enlaceDescuentoPendiente(baseUrl, idDescuento) {
  if (!idDescuento) return null;
  const [rows] = await pool.execute(
    'SELECT id_descuento, token_firma FROM Dynamic_descuentonomina WHERE id_descuento = ? AND (url_doc IS NULL OR url_doc = \'\')',
    [idDescuento]
  );
  if (!rows.length || !rows[0].token_firma) return null;
  return `${baseUrl}/descuentonomina/firmar?item=${rows[0].id_descuento}&token=${rows[0].token_firma}`;
}

module.exports = {
  correoSolicitudFirma, enlaceDescuentoPendiente,
  citacionDeRegistro, urlReunionValida, fechaCitacion,
  sancionDeRegistro, sancionValida,
};
