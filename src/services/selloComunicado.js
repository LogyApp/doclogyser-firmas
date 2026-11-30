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

// Sello que reemplaza la firma del trabajador en las plantillas de retiro (certificado laboral,
// aceptación de renuncia, examen de egreso y cesantías). Lleva la marca data-sello-comunicado para que
// aplicarSelloComunicado quite del recuadro el rótulo ("Confirma recibido"), la línea y el nombre.
function selloComunicadoHtml(fecha) {
  return `<div data-sello-comunicado="1" style="display:inline-block;transform:rotate(-5deg);opacity:0.78;border:2.5px double #1B2A5E;border-radius:6px;padding:7px 14px;color:#1B2A5E;text-align:center;font-family:Arial,sans-serif;line-height:1.25;margin:6px auto;background:transparent">
    <div style="font-size:9px;font-weight:800;letter-spacing:1px;text-transform:uppercase">Comunicado por</div>
    <div style="font-size:9px;font-weight:800;letter-spacing:1px;text-transform:uppercase">correo electrónico</div>
    <div style="font-size:8px;font-weight:700;margin-top:3px;border-top:1px solid #1B2A5E;padding-top:3px">${fechaCorta(fecha)}</div>
    <div style="font-size:6.5px;font-weight:600;margin-top:2px;letter-spacing:0.3px">Soporte: constancia de comunicación (SCCE)</div>
  </div>`;
}

// En el recuadro donde va el sello se quitan el rótulo, la línea de firma, el nombre y la cédula del
// trabajador: el documento no lo firma él, solo queda el sello. Sin sello devuelve el HTML igual.
function aplicarSelloComunicado(html) {
  const s = String(html || '');
  const i = s.indexOf('data-sello-comunicado');
  if (i < 0) return s;
  const ini = s.lastIndexOf('<td', i);
  const fin = s.indexOf('</td>', i);
  if (ini < 0 || fin < 0) return s;
  const celda = s.slice(ini, fin)
    .replace(/<div class="sig-role">[\s\S]*?<\/div>/, '')
    .replace(/<div class="sig-line"><\/div>/, '')
    .replace(/<div class="sig-name">[\s\S]*?<\/div>/, '')
    .replace(/<div class="sig-details">[\s\S]*?<\/div>/, '');
  return s.slice(0, ini) + celda + s.slice(fin);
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
  aplicarSelloComunicado,
  guardarDocumentoComunicado,
};
