const express = require('express');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const pool = require('../services/db');
const { programarRelleno } = require('../services/rellenoAsistencia');
const { aplicarTrasladoEnVinculacion } = require('../services/trasladoVinculacion');
const { obtenerParametrosTraslados, documentoTraslado } = require('../services/configTraslados');
const { obtenerPlantilla, preprocesarDatos, reemplazarVariables } = require('../services/plantilla');
const { generarPDF, generarPDFDesdeHTML } = require('../services/renderer');
const {
  obtenerFirmaBase64Reciente,
  obtenerUrlFirmaReciente,
  subirFirma,
  subirPDF,
  subirPDFActa,
} = require('../services/storage');
const { validarToken } = require('../services/token');
const { notificarDocumentoGenerado } = require('../services/email');
const {
  construirDatosPlantilla,
  resolverTipoDocumentoActa,
  registrarDocumentoTrabajadorActa,
  actaAdmiteFirma,
} = require('../services/actas');
const {
  construirDatosPlantillaCasoMedico,
  generarPdfActaCasoMedico,
} = require('../services/casosmedicos_actas');

const router = express.Router();

const DOCUMENTO_HTML = path.join(__dirname, '../views/firma/documento.html');
const URL_FIRMA_REPRESENTANTE =
  'https://storage.googleapis.com/logyser-recursos-corporativos/firmas-corporativas/Firma%20Representante.png';

function paginaError(mensaje) {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Error</title><style>*{box-sizing:border-box}body{font-family:'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0;background:#f0f0f0}div{background:#fff;padding:2rem;border-radius:8px;text-align:center;box-shadow:0 2px 10px rgba(0,0,0,.15);max-width:400px;width:90%}h2{color:#e74c3c;margin-top:0}p{color:#666;margin:0}</style><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet"></head><body><div><h2>Error</h2><p>${mensaje}</p></div></body></html>`;
}

const TITULOS_PROCESO = {
  traslado: 'DOCUMENTO DE TRASLADO',
  acta_entrega: 'ACTA DE ENTREGA',
  acta_apertura_cm: 'ACTA DE APERTURA CASO MÉDICO',
  acta_cierre_cm: 'ACTA DE CIERRE CASO MÉDICO',
};

function buildConfig(token, proceso, id, firmaPrevia, documentoHtml, sufijoTitulo = '') {
  const titulo = (TITULOS_PROCESO[proceso.toLowerCase()] || 'DOCUMENTO') + sufijoTitulo;
  return JSON.stringify({ token, proceso, id, firmaPrevia, documentoHtml, titulo }).replace(
    /<\/script>/gi,
    '<\\/script>'
  );
}

// Actas de casos médicos: el token dice quién firma ('trabajador' o 'jefe' inmediato); null si no es un acta
// de caso médico o el token no es válido para ninguno de los dos.
async function firmanteActaCm(proc, token, plantilla, id) {
  if (proc !== 'acta_apertura_cm' && proc !== 'acta_cierre_cm') return null;
  const tipo = proc === 'acta_apertura_cm' ? 'apertura' : 'cierre';
  const t = await validarToken(token, plantilla.tabla_datos, plantilla.id_campo_fk, id, `token_${tipo}`, `token_${tipo}_expira`);
  if (t.valido) return 'trabajador';
  const j = await validarToken(token, plantilla.tabla_datos, plantilla.id_campo_fk, id, `token_jefe_${tipo}`, `token_jefe_${tipo}_expira`);
  return j.valido ? 'jefe' : null;
}

router.get('/:proceso/:id', async (req, res) => {
  try {
    const { proceso, id } = req.params;
    const { token } = req.query;

    if (!token) return res.status(401).send(paginaError('Token no proporcionado'));

    const proc = proceso.toLowerCase();
    let colToken = 'token_firma';
    let colExpira = 'token_expira';
    if (proc === 'acta_apertura_cm') {
      colToken = 'token_apertura';
      colExpira = 'token_apertura_expira';
    } else if (proc === 'acta_cierre_cm') {
      colToken = 'token_cierre';
      colExpira = 'token_cierre_expira';
    }

    const plantilla = await obtenerPlantilla(proceso);
    const firmante = await firmanteActaCm(proc, token, plantilla, id);
    const resultado = firmante
      ? { valido: true }
      : await validarToken(token, plantilla.tabla_datos, plantilla.id_campo_fk, id, colToken, colExpira);

    if (!resultado.valido) return res.status(401).send(paginaError('Token inválido o expirado'));

    const [rows] = await pool.execute(
      `SELECT * FROM \`${plantilla.tabla_datos}\` WHERE \`${plantilla.id_campo_fk}\` = ?`,
      [id]
    );

    if (!rows.length) return res.status(404).send(paginaError('Registro no encontrado'));

    const datos = rows[0];

    let documentoHtml;
    if (proc === 'acta_entrega') {
      const { datos: datosPlantilla } = await construirDatosPlantilla(id, { firmaHtml: '' });
      documentoHtml = reemplazarVariables(plantilla.contenido_html || '', datosPlantilla);
    } else if (firmante) {
      const tipoActa = proc === 'acta_apertura_cm' ? 'apertura' : 'cierre';
      if (datos[firmante === 'jefe' ? `firma_jefe_${tipoActa}` : `firma_${tipoActa}`]) {
        return res.status(409).send(paginaError(`Esta acta ya fue firmada por ${firmante === 'jefe' ? 'el jefe inmediato' : 'el trabajador'}.`));
      }
      // El jefe ve el acta con la firma del trabajador si ya firmó; el trabajador la ve sin la suya
      const { datos: datosPlantilla } = await construirDatosPlantillaCasoMedico(id, proc, firmante === 'jefe' ? {} : { firmaHtml: '' });
      documentoHtml = reemplazarVariables(plantilla.contenido_html || '', datosPlantilla);
    } else {
      let htmlDoc = plantilla.contenido_html || '';
      htmlDoc = htmlDoc
        .replace('{{firma_trabajador}}', '')
        .replace('{{firma_representante}}',
          `<img src="${URL_FIRMA_REPRESENTANTE}" style="max-width:240px;max-height:96px;display:block;margin-top:4px" alt="Firma representante"/>`);
      documentoHtml = reemplazarVariables(htmlDoc, preprocesarDatos(datos));
    }

    // La firma guardada es la del trabajador: al jefe inmediato no se le ofrece
    let firmaPrevia = null;
    if (firmante !== 'jefe') {
      try {
        firmaPrevia = await obtenerFirmaBase64Reciente(datos['Identificación'] || datos['identificacion']);
      } catch {}
    }

    const template = fs.readFileSync(DOCUMENTO_HTML, 'utf8');
    const config = buildConfig(token, proceso, id, firmaPrevia, documentoHtml, firmante === 'jefe' ? ' — FIRMA DEL JEFE INMEDIATO' : '');
    res.send(template.replace('__CONFIG__', config));
  } catch (err) {
    console.error(err);
    res.status(500).send(paginaError('Error interno del servidor'));
  }
});

router.post('/:proceso/:id', async (req, res) => {
  try {
    const { proceso, id } = req.params;
    const { token, firma_base64, es_nueva_firma } = req.body;

    const proc = proceso.toLowerCase();
    let colToken = 'token_firma';
    let colExpira = 'token_expira';
    if (proc === 'acta_apertura_cm') {
      colToken = 'token_apertura';
      colExpira = 'token_apertura_expira';
    } else if (proc === 'acta_cierre_cm') {
      colToken = 'token_cierre';
      colExpira = 'token_cierre_expira';
    }

    const plantilla = await obtenerPlantilla(proceso);
    const firmante = await firmanteActaCm(proc, token, plantilla, id);
    const resultado = firmante
      ? { valido: true }
      : await validarToken(token, plantilla.tabla_datos, plantilla.id_campo_fk, id, colToken, colExpira);

    if (!resultado.valido) return res.status(401).json({ ok: false, error: 'Token inválido o expirado' });

    const [rows] = await pool.execute(
      `SELECT * FROM \`${plantilla.tabla_datos}\` WHERE \`${plantilla.id_campo_fk}\` = ?`,
      [id]
    );

    if (!rows.length) return res.status(404).json({ ok: false, error: 'Registro no encontrado' });

    const t = rows[0];

    if (firmante) {
      // Acta de caso médico: firma el trabajador o el jefe inmediato (cada uno con su enlace). El PDF se
      // genera con las firmas que haya y se reemplaza cuando firma el otro (generarPdfActaCasoMedico).
      const tipo = proc === 'acta_apertura_cm' ? 'apertura' : 'cierre';
      if (!firma_base64 || !/^data:image\/png;base64,/.test(firma_base64)) {
        return res.status(400).json({ ok: false, error: 'Firma no válida' });
      }
      const fechaFirma = new Date();

      if (firmante === 'jefe') {
        if (t[`firma_jefe_${tipo}`]) return res.status(409).json({ ok: false, error: 'El jefe inmediato ya firmó esta acta' });
        // La firma del jefe queda solo en el caso (no es la firma registrada del trabajador)
        await pool.execute(
          `UPDATE Maestro_casosmedicos SET firma_jefe_${tipo} = ?, fecha_firma_jefe_${tipo} = ?,
             token_jefe_${tipo} = NULL, token_jefe_${tipo}_expira = NULL WHERE id = ?`,
          [firma_base64, fechaFirma, id]
        );
      } else {
        if (t[`firma_${tipo}`]) return res.status(409).json({ ok: false, error: `El acta de ${tipo} ya fue firmada previamente` });
        let urlFirma;
        if (es_nueva_firma) {
          const bufferPng = Buffer.from(firma_base64.replace(/^data:image\/png;base64,/, ''), 'base64');
          urlFirma = await subirFirma(t.identificacion, bufferPng);
        } else {
          urlFirma = await obtenerUrlFirmaReciente(t.identificacion);
        }
        await pool.execute(
          `UPDATE Maestro_casosmedicos SET url_firma_${tipo} = ?, firma_${tipo} = ?, fecha_firma_${tipo} = ?,
             token_${tipo} = NULL, token_${tipo}_expira = NULL WHERE id = ?`,
          [urlFirma, firma_base64, fechaFirma, id]
        );
      }

      const urlActa = await generarPdfActaCasoMedico(id, tipo, { usuario: t.usuario });
      return res.json({ ok: true, url_doc: urlActa });
    }

    if (proc === 'acta_entrega') {
      // Pendiente, o cerrada "sin firma" con firma solicitada nuevamente: en ese caso el PDF
      // se genera en la misma ruta del bucket y reemplaza al anterior.
      if (!actaAdmiteFirma(t)) {
        return res.status(409).json({ ok: false, error: 'El acta no está disponible para firma' });
      }

      let urlFirmaActa;
      if (es_nueva_firma) {
        const base64DataActa = firma_base64.replace(/^data:image\/png;base64,/, '');
        const bufferPngActa = Buffer.from(base64DataActa, 'base64');
        urlFirmaActa = await subirFirma(t.identificacion, bufferPngActa);
      } else {
        urlFirmaActa = await obtenerUrlFirmaReciente(t.identificacion);
      }

      const firmaHtml = `<img src="${firma_base64}" style="max-height:90px;max-width:280px;" alt="Firma trabajador"/>`;
      const { datos: datosPlantillaActa } = await construirDatosPlantilla(id, { firmaHtml });
      const htmlFinalActa = reemplazarVariables(plantilla.contenido_html || '', datosPlantillaActa);

      const pdfBufferActa = await generarPDFDesdeHTML(htmlFinalActa);

      const { tipoDocumento, prefijo } = await resolverTipoDocumentoActa(t.Categoria);
      const urlActa = await subirPDFActa(t.identificacion, prefijo, id, pdfBufferActa);

      await pool.execute(
        `UPDATE Dynamic_Actas
         SET Estado = 'Firmada', Url_Firma = ?, Url_Acta = ?, token_firma = NULL, token_expira = NULL
         WHERE IdActa = ?`,
        [urlFirmaActa, urlActa, id]
      );

      // Si el acta ya tenía PDF "sin firma", el documento ya está registrado con la misma URL.
      const [[docExistente]] = await pool.execute(
        'SELECT id FROM Maestro_docTrabajador WHERE Doc = ? LIMIT 1',
        [urlActa]
      );
      if (!docExistente) {
        await registrarDocumentoTrabajadorActa({ acta: t, tipoDocumento, prefijo, urlActa });
      }

      return res.json({ ok: true, url_doc: urlActa });
    }

    if (t.estado_doc !== 'validado') {
      return res.status(409).json({ ok: false, error: 'El documento no está disponible para firma' });
    }

    let urlFirma;
    if (es_nueva_firma) {
      const base64Data = firma_base64.replace(/^data:image\/png;base64,/, '');
      const bufferPng = Buffer.from(base64Data, 'base64');
      urlFirma = await subirFirma(t['Identificación'], bufferPng);
    } else {
      urlFirma = await obtenerUrlFirmaReciente(t['Identificación']);
    }

    await pool.execute(
      `UPDATE \`${plantilla.tabla_datos}\`
       SET firma_trabajador = ?, url_firma = ?,
           token_firma = NULL, token_expira = NULL
       WHERE \`${plantilla.id_campo_fk}\` = ?`,
      [firma_base64, urlFirma, id]
    );

    const nowBogota = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota' }));
    const dd = String(nowBogota.getDate()).padStart(2, '0');
    const mm = String(nowBogota.getMonth() + 1).padStart(2, '0');
    const yyyy = nowBogota.getFullYear();
    const hh = String(nowBogota.getHours()).padStart(2, '0');
    const min = String(nowBogota.getMinutes()).padStart(2, '0');
    const fechaFirmaTexto = `Firmado: ${dd}/${mm}/${yyyy} ${hh}:${min}`;

    const firmaTrabajadorHtml = `
      <div style="display:inline-block;text-align:center;">
        <img src="${firma_base64}" style="max-width:220px;max-height:90px;display:block;margin:0 auto;" alt="Firma trabajador"/>
        <div style="font-size:7pt;color:#555;margin-top:2px;font-family:Arial,sans-serif;">${fechaFirmaTexto}</div>
      </div>
    `;

    let htmlPdf = plantilla.contenido_html || '';
    htmlPdf = htmlPdf
      .replace('{{firma_trabajador}}', firmaTrabajadorHtml)
      .replace(
        '{{firma_representante}}',
        `<img src="${URL_FIRMA_REPRESENTANTE}" style="max-width:220px;max-height:90px;display:block;" alt="Firma representante"/>`
      );
    const htmlFinal = reemplazarVariables(htmlPdf, preprocesarDatos(t));

    const pdfBuffer = await generarPDF(htmlFinal);

    const idTraslado = t['IdTraslado'] || id;
    const urlDoc = await subirPDF(t['Identificación'], idTraslado, pdfBuffer);

    const [gen] = await pool.execute(
      `UPDATE \`${plantilla.tabla_datos}\`
       SET url_doc = ?, estado_doc = 'generado'
       WHERE \`${plantilla.id_campo_fk}\` = ? AND estado_doc = 'validado'`,
      [urlDoc, id]
    );
    if (!gen.affectedRows) {
      return res.status(409).json({ ok: false, error: 'El traslado cambió de estado mientras se firmaba. Comuníquese con quien registró el traslado.' });
    }

    const [opRows] = await pool.execute(
      'SELECT REGIONAL FROM Maestro_Operaciones WHERE OPERACIÓN = ?',
      [t.operacion_destino]
    );
    const regional = opRows.length ? opRows[0].REGIONAL : null;

    const [vinRows] = await pool.execute(
      'SELECT Estado, `Fecha de Ingreso` FROM `Maestro_Vinculación` WHERE Identificación = ? ORDER BY `Fecha de Ingreso` DESC LIMIT 1',
      [t['Identificación']]
    );
    const estado = vinRows.length ? vinRows[0].Estado : null;
    const fechaIngreso = vinRows.length ? vinRows[0]['Fecha de Ingreso'] : null;

    const newId = uuidv4();
    const docTras = await documentoTraslado(await obtenerParametrosTraslados());
    await pool.execute(
      `INSERT INTO Maestro_docTrabajador
       (id, Validación, Regional, Operación, Identificación, Estado, Fecha_Ingreso,
        TipoDocumento, Prefijo, Doc, Observaciones, Visualizar, Solicitud,
        Justificacion_Solicitud, FechaRegistro, Usuario)
       VALUES (?, 'PEND', ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'Ver', NULL, NULL, CONVERT_TZ(NOW(), '+00:00', '-05:00'), ?)`,
      [
        newId,
        regional,
        t.operacion_destino,
        t['Identificación'],
        estado,
        fechaIngreso,
        docTras.tipoDocumento,
        docTras.prefijo,
        urlDoc,
        t.Usuario,
      ]
    );

    // Operación en Activos: ahora si la fecha del traslado ya llegó; si es futura, ese día (trasladoVinculacion.js)
    await aplicarTrasladoEnVinculacion(t);

    const fechaTrasladoStr = t.fecha_traslado
      ? (typeof t.fecha_traslado === 'string' ? t.fecha_traslado : t.fecha_traslado.toISOString()).slice(0, 10)
      : null;

    // Relleno de asistencia con "Traslado": en el origen desde el día del traslado hasta el fin de la
    // quincena y en el destino desde el inicio de la quincena hasta el día anterior (rellenoAsistencia.js)
    programarRelleno(t['Identificación'], fechaTrasladoStr ? [fechaTrasladoStr] : []);

    const [uRows] = await pool.execute(
      'SELECT Email FROM Maestro_Usuarios WHERE ID = ?', [t.Usuario]
    );
    const emailUsuario = (uRows[0] && uRows[0].Email) || '';

    const [cargoRows] = await pool.execute(
      'SELECT Cargo FROM `Maestro_Vinculación` WHERE `Identificación` = ? ORDER BY (Estado = \'Activo\') DESC, `Fecha de Ingreso` DESC LIMIT 1',
      [t['Identificación']]
    );
    const cargo = (cargoRows[0] && cargoRows[0].Cargo) || '';

    const partesTrab = (t.Trabajador || '').split(' ** ');
    const nombreTrabajador = partesTrab.length > 1 ? partesTrab[1].trim() : t.Trabajador;

    notificarDocumentoGenerado({
      nombreTrabajador,
      operacionDestino:  t.operacion_destino,
      direccionDestino:  t.direccion_destino || '',
      fechaTraslado:     t.fecha_traslado,
      horaTraslado:      t.hora_traslado || '',
      urlDoc,
      emailUsuario,
      cargo,
    }).catch(e => console.error('Error correo generado:', e.message));

    res.json({ ok: true, url_doc: urlDoc });
  } catch (err) {
    console.error(err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

module.exports = router;
