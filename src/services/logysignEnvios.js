const crypto = require('crypto');
const pool = require('./db');
const { storage } = require('./storage');
const { transporter, LOGO_HEADER_ATTACHMENT } = require('./email');
const { obtenerConfigLogysign } = require('./configLogysign');

// ── Evidencia de los correos de LogySign ──
// Todos los correos de solicitud de firma (envío inmediato, programado, recordatorio automático y
// reenvío manual) salen por enviarCorreoSolicitud(), que:
//   1. Adjunta el PDF enviado al trabajador si 'Adjuntar el documento al correo de solicitud de firma'
//      está activo (Config_Parametros CloudDocs / LogySign) y no supera el tamaño máximo.
//   2. Guarda en Historial_Envios_Logysign la respuesta del servidor de correo (aceptado o error),
//      el identificador del mensaje y la huella SHA-256 del adjunto.
// Las aperturas del enlace de firma se guardan en Historial_Aperturas_Logysign (registrarApertura).
// Si las tablas aún no existen, el correo sale igual y solo se omite el registro.

const REMITENTE = () => `"LOG&SER Gestión Documental" <${process.env.EMAIL_FROM || 'noreply@logyser.com'}>`;
const corto = (txt, max) => (txt == null ? null : String(txt).slice(0, max));

function rutaGcs(url) {
  const partes = new URL(url).pathname.replace(/^\//, '').split('/');
  return { bucket: partes[0], ruta: decodeURIComponent(partes.slice(1).join('/')) };
}

async function pdfOriginal(doc, pdfBuffer) {
  if (pdfBuffer) return pdfBuffer;
  const { bucket, ruta } = rutaGcs(doc.original_pdf_url);
  const [buf] = await storage.bucket(bucket).file(ruta).download();
  return buf;
}

async function registrarEnvio(datos) {
  try {
    await pool.execute(
      `INSERT INTO Historial_Envios_Logysign
       (id_logysign, tipo, fecha, destinatario, copia, estado, message_id, respuesta_servidor,
        aceptados, rechazados, adjunto_pdf, hash_adjunto, error)
       VALUES (?, ?, NOW(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        datos.idLogysign, datos.tipo, corto(datos.destinatario, 255), corto(datos.copia, 2000),
        datos.estado, corto(datos.messageId, 255), corto(datos.respuesta, 500),
        corto(datos.aceptados, 1000), corto(datos.rechazados, 1000),
        datos.adjunto ? 1 : 0, datos.hash || null, corto(datos.error, 500),
      ]
    );
  } catch (err) {
    console.warn(`[logysignEnvios] No se registró el envío de ${datos.idLogysign}:`, err.message);
  }
}

/**
 * Envía el correo de solicitud de firma y guarda la evidencia.
 * doc: fila de Dynamic_Logysign (id, email_trabajador, original_pdf_url, prefijo, identificacion).
 * tipo: 'SOLICITUD' | 'PROGRAMADO' | 'RECORDATORIO' | 'REENVIO'.
 * correo: { subject, html } de correoSolicitudFirma. cc: lista de correos. pdfBuffer: opcional.
 * Devuelve la respuesta de nodemailer; si el envío falla, lo registra y relanza el error.
 */
async function enviarCorreoSolicitud({ doc, tipo, correo, cc = [], pdfBuffer = null }) {
  const cfg = await obtenerConfigLogysign();
  const attachments = [LOGO_HEADER_ATTACHMENT];
  let hash = null;
  if (cfg.adjuntarPdf && doc.original_pdf_url) {
    try {
      const buf = await pdfOriginal(doc, pdfBuffer);
      if (buf.length <= cfg.maxAdjuntoMb * 1024 * 1024) {
        hash = crypto.createHash('sha256').update(buf).digest('hex');
        attachments.push({
          filename: `${doc.prefijo || 'Documento'}_${doc.identificacion}.pdf`,
          content: buf,
          contentType: 'application/pdf',
        });
      } else {
        console.warn(`[logysignEnvios] ${doc.id}: el PDF supera ${cfg.maxAdjuntoMb} MB, se envía solo el enlace`);
      }
    } catch (err) {
      console.warn(`[logysignEnvios] ${doc.id}: no se pudo adjuntar el PDF, se envía solo el enlace:`, err.message);
    }
  }

  const copia = cc.length ? cc.join(', ') : undefined;
  const base = { idLogysign: doc.id, tipo, destinatario: doc.email_trabajador, copia, adjunto: !!hash, hash };
  try {
    const info = await transporter.sendMail({
      from: REMITENTE(),
      to: doc.email_trabajador,
      cc: copia,
      subject: correo.subject,
      html: correo.html,
      attachments,
    });
    await registrarEnvio({
      ...base,
      estado: 'ACEPTADO',
      messageId: info.messageId,
      respuesta: info.response,
      aceptados: (info.accepted || []).join(', '),
      rechazados: (info.rejected || []).join(', '),
    });
    return info;
  } catch (err) {
    await registrarEnvio({ ...base, estado: 'ERROR', error: err.message, respuesta: err.response });
    throw err;
  }
}

// IP real del visitante detrás de Cloud Run
function ipCliente(req) {
  const xff = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return xff || req.ip || req.socket?.remoteAddress || '';
}

/**
 * Registra que el trabajador abrió la página de firma (la llama la propia página cuando el PDF ya se
 * mostró, así no cuentan los revisores automáticos de enlaces de los servidores de correo).
 * No repite el registro de la misma IP en menos de 10 minutos. Devuelve true si guardó una fila.
 */
async function registrarApertura(token, req) {
  if (!token) return false;
  try {
    const [rows] = await pool.execute(
      "SELECT id FROM Dynamic_Logysign WHERE token = ? AND estado = 'PENDIENTE' LIMIT 1",
      [token]
    );
    if (!rows.length) return false;
    const ip = corto(ipCliente(req), 64);
    const [r] = await pool.execute(
      `INSERT INTO Historial_Aperturas_Logysign (id_logysign, fecha, ip, navegador)
       SELECT ?, NOW(), ?, ?
       WHERE NOT EXISTS (
         SELECT 1 FROM Historial_Aperturas_Logysign
         WHERE id_logysign = ? AND ip = ? AND fecha > NOW() - INTERVAL 10 MINUTE)`,
      [rows[0].id, ip, corto(req.get('user-agent'), 255), rows[0].id, ip]
    );
    return r.affectedRows > 0;
  } catch (err) {
    console.warn('[logysignEnvios] No se registró la apertura:', err.message);
    return false;
  }
}

// Evidencia para la constancia: envíos y aperturas (listas vacías si las tablas no existen)
async function evidenciaRegistro(idLogysign) {
  const leer = async (sql) => {
    try { const [rows] = await pool.execute(sql, [idLogysign]); return rows; } catch { return []; }
  };
  const envios = await leer(
    `SELECT tipo, fecha, destinatario, estado, message_id, respuesta_servidor, aceptados, rechazados, adjunto_pdf, hash_adjunto, error
     FROM Historial_Envios_Logysign WHERE id_logysign = ? ORDER BY fecha, id`
  );
  const aperturas = await leer(
    'SELECT fecha, ip, navegador FROM Historial_Aperturas_Logysign WHERE id_logysign = ? ORDER BY fecha, id'
  );
  return { envios, aperturas };
}

module.exports = { enviarCorreoSolicitud, registrarApertura, evidenciaRegistro };
