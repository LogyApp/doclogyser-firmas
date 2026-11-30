const { v4: uuidv4 } = require('uuid');
const pool = require('./db');

// ── Documentos de retiro enviados sin firma del trabajador ──
// En los motivos de "Motivos con envío de documentos sin firma del trabajador" (Config_Parametros
// nomina / Retiros) el certificado laboral, la aceptación de renuncia, la autorización del examen de
// egreso, la carta de cesantías y el paz y salvo se envían al correo del trabajador sin pedirle firma.
// En el recuadro de su firma va este sello, y la constancia de comunicación por correo (doc. 100,
// SCCE) es la que les da soporte.

const OBS_COMUNICADO = 'Comunicado por correo electrónico (sin firma del trabajador)';

function partesBogota(fecha) {
  const d = fecha ? new Date(fecha) : new Date();
  const p = {};
  new Intl.DateTimeFormat('en-GB', {
    timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric',
  }).formatToParts(d).forEach(x => { p[x.type] = x.value; });
  return p;
}

// "dd/mm/aaaa" en hora de Bogotá
function fechaCorta(fecha) {
  const p = partesBogota(fecha);
  return `${p.day}/${p.month}/${p.year}`;
}

function textoComunicado(fecha) {
  return `Comunicado por correo electrónico el ${fechaCorta(fecha)}`;
}

// Recuadro que reemplaza la firma del trabajador en las plantillas de retiro
function selloComunicadoHtml(fecha) {
  return `<div style="border:1.5px solid #1B2A5E;border-radius:4px;padding:8px 10px;color:#1B2A5E;font-size:8px;font-weight:700;display:inline-block;width:220px;text-align:center;line-height:1.4;margin-bottom:4px;background:#f4f6fb">${textoComunicado(fecha)}</div>`;
}

function fechaHoraBogota() {
  const b = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota' }));
  const p = n => String(n).padStart(2, '0');
  return `${b.getFullYear()}-${p(b.getMonth() + 1)}-${p(b.getDate())} ${p(b.getHours())}:${p(b.getMinutes())}:${p(b.getSeconds())}`;
}

function toDateStr(val) {
  if (!val) return null;
  if (val instanceof Date) return `${val.getFullYear()}-${String(val.getMonth() + 1).padStart(2, '0')}-${String(val.getDate()).padStart(2, '0')}`;
  return String(val).slice(0, 10);
}

/**
 * Registra (o actualiza) en Maestro_docTrabajador un documento de retiro comunicado sin firma y
 * anula su enlace de firma. Devuelve { prefijo, tipoDocumento, nombre, url, buffer }.
 * vin: fila completa de Maestro_Vinculación. colToken: columna del enlace de firma (token_firma_ct…).
 */
async function guardarDocumentoComunicado({ vin, prefijo, tipoDocumento, nombre, colToken, url, buffer, usuario }) {
  const identificacion = String(vin['Identificación']);
  const fechaIngreso = toDateStr(vin['Fecha de Ingreso']);
  const [existe] = await pool.execute(
    `SELECT id FROM Maestro_docTrabajador
      WHERE Identificación = ? AND Prefijo = ? AND DATE(Fecha_Ingreso) = DATE(?)
      ORDER BY FechaRegistro DESC LIMIT 1`,
    [identificacion, prefijo, fechaIngreso]
  );
  if (existe.length) {
    await pool.execute(
      "UPDATE Maestro_docTrabajador SET Doc = ?, `Validación` = 'PEND', Observaciones = ?, FechaRegistro = ? WHERE id = ?",
      [url, OBS_COMUNICADO, fechaHoraBogota(), existe[0].id]
    );
  } else {
    await pool.execute(
      `INSERT INTO Maestro_docTrabajador
       (id, Validación, Regional, Operación, Identificación, Estado, Fecha_Ingreso,
        TipoDocumento, Prefijo, Doc, Observaciones, Visualizar, Solicitud,
        Justificacion_Solicitud, FechaRegistro, Usuario)
       VALUES (?, 'PEND', ?, ?, ?, 'Retirado', ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`,
      [uuidv4(), vin.Regional || null, vin['Operación'] || null, identificacion, fechaIngreso,
       tipoDocumento, prefijo, url, OBS_COMUNICADO, fechaHoraBogota(), usuario || vin.Usuario || 'sistema']
    );
  }
  if (colToken) {
    await pool.execute(
      `UPDATE \`Maestro_Vinculación\` SET \`${colToken}\` = NULL, \`${colToken}_expira\` = NULL WHERE \`Id Vinculación\` = ?`,
      [vin['Id Vinculación']]
    );
  }
  return { prefijo, tipoDocumento, nombre, url, buffer };
}

module.exports = {
  OBS_COMUNICADO,
  fechaCorta,
  textoComunicado,
  selloComunicadoHtml,
  guardarDocumentoComunicado,
};
