/**
 * Talent Hub › Reingresos: aval de Jurídica (Apto / No apto) de los aspirantes que ya trabajaron en Logyser.
 * Se monta dentro del router de Talent Hub (/talenthub/api/reingresos/...).
 * Ver la pestaña: Maestro_Menu talenthub / Reingresos. Reglas: Config_Parametros talenthub / Reingresos
 * (services/reingresosJuridica.js). La solicitud la crea "Enviar a Jurídica para aprobación" en el Admin del
 * aspirante (routes/seleccion.js › finalizar-contratacion).
 */
const express = require('express');
const multer = require('multer');
const pool = require('../services/db');
const { computarAccesoTalenthub } = require('../services/accesoTalenthub');
const reingresos = require('../services/reingresosJuridica');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });
const AHORA_BOGOTA = "CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '-05:00')";
const BUCKET_ASPIRANTES = process.env.BUCKET_ASPIRANTES || 'hojas_vida_logyser';

const seleccion = () => require('./seleccion'); // ejecutarContratacion y guardarArchivoAspirante

function usuarioDe(req) {
  return String(req.query.usuario || (req.body && req.body.usuario) || '').trim();
}

// Usuario con la pestaña Reingresos y sus permisos de acción
async function permisos(req) {
  const usuario = usuarioDe(req);
  const acceso = await computarAccesoTalenthub(usuario, reingresos.SECCION_MENU);
  const u = await reingresos.usuarioPorId(usuario);
  const cfg = await reingresos.obtenerConfigReingresos();
  const rol = u ? u.Rol : '';
  return {
    usuario,
    u,
    acceso,
    cfg,
    puedeAprobar: reingresos.rolEn(cfg.rolesAprueban, rol),
    puedeAnularRol: reingresos.rolEn(cfg.rolesAnulan, rol),
    puedeReabrir: reingresos.rolEn(cfg.rolesReabren, rol),
  };
}

const errorRespuesta = (res, status, error) => res.status(status).json({ ok: false, error });

function manejarError(res, err, contexto) {
  console.error(`[reingresos] ${contexto}:`, err);
  const falta = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(err.code);
  errorRespuesta(res, 500, falta ? 'Falta ejecutar la migración de Reingresos (2026-12-14_talenthub_reingresos_juridica.sql).' : err.message);
}

// Vinculación anterior de cada cédula (la más reciente que no sea la creada al aprobar)
async function anterioresPorCedula(filas) {
  const cedulas = [...new Set(filas.map(f => String(f.identificacion)))];
  if (!cedulas.length) return () => null;
  const [vincs] = await pool.query(
    `SELECT \`Id Vinculación\` AS id, \`Identificación\` AS identificacion, Cargo AS cargo, \`Operación\` AS operacion,
            Estado AS estado, \`Fecha de Ingreso\` AS fecha_ingreso, \`Fecha de Retiro\` AS fecha_retiro,
            \`Motivo del Retiro\` AS motivo_retiro, \`Origen Retiro\` AS origen_retiro
       FROM \`Maestro_Vinculación\` WHERE \`Identificación\` IN (?)
      ORDER BY \`Fecha de Ingreso\` DESC`,
    [cedulas]
  );
  return (fila) => {
    const v = vincs.find(x => String(x.identificacion) === String(fila.identificacion) && x.id !== fila.id_vinculacion);
    if (!v) return null;
    return {
      cargo: v.cargo, operacion: v.operacion, estado: v.estado,
      fechaIngreso: reingresos.fechaISO(v.fecha_ingreso), fechaRetiro: reingresos.fechaISO(v.fecha_retiro),
      motivoRetiro: v.motivo_retiro, origenRetiro: v.origen_retiro,
    };
  };
}

// ── Listado ─────────────────────────────────────────────────────────────────
router.get('/api/reingresos', async (req, res) => {
  try {
    const p = await permisos(req);
    if (!p.acceso) return errorRespuesta(res, 403, 'No tiene acceso a Reingresos.');
    const soloPendientes = String(req.query.estado || 'pendientes') !== 'todos';
    const [filas] = await pool.query(
      `SELECT r.*, a.estado_proceso
         FROM Dynamic_Reingresos_Juridica r LEFT JOIN Dynamic_hv_aspirante a ON a.id_aspirante = r.id_aspirante
        ${soloPendientes ? "WHERE r.estado IN ('PENDIENTE', 'PROCESANDO')" : ''}
        ORDER BY r.fecha_solicitud DESC LIMIT 1000`
    );
    const anterior = await anterioresPorCedula(filas);
    const datos = filas.map(f => ({
      id: f.id,
      idAspirante: f.id_aspirante,
      identificacion: f.identificacion,
      nombre: f.nombre,
      operacion: f.operacion,
      regional: f.regional,
      cargo: f.cargo,
      fechaIngreso: reingresos.fechaISO(f.fecha_ingreso),
      fechaIngresoOriginal: reingresos.fechaISO(f.fecha_ingreso_original),
      responsable: f.solicitado_nombre || f.solicitado_por || '',
      solicitadoPor: f.solicitado_por,
      fechaSolicitud: f.fecha_solicitud,
      estado: f.estado,
      esCambioCargo: !!f.es_cambio_cargo,
      decididoPor: f.decidido_nombre || f.decidido_por || '',
      fechaDecision: f.fecha_decision,
      observaciones: f.observaciones || '',
      documentoUrl: f.documento_path ? `https://storage.googleapis.com/${BUCKET_ASPIRANTES}/${f.documento_path}` : '',
      motivoCierre: f.motivo_cierre || '',
      estadoAspirante: f.estado_proceso || '',
      anterior: anterior(f),
      puedeAnular: f.estado === 'PENDIENTE' && (p.puedeAnularRol || f.solicitado_por === p.usuario),
    }));
    res.json({
      ok: true,
      datos,
      hoy: reingresos.hoyBogota(),
      permisos: { puedeAprobar: p.puedeAprobar, puedeReabrir: p.puedeReabrir },
    });
  } catch (err) {
    manejarError(res, err, 'listado');
  }
});

// Conteo de pendientes (insignia en el menú y en Aspirantes)
router.get('/api/reingresos/pendientes', async (req, res) => {
  try {
    const p = await permisos(req);
    if (!p.acceso) return res.json({ ok: true, pendientes: 0 });
    const [[r]] = await pool.query("SELECT COUNT(*) AS n FROM Dynamic_Reingresos_Juridica WHERE estado = 'PENDIENTE'");
    res.json({ ok: true, pendientes: Number(r.n) || 0 });
  } catch (err) {
    if (['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(err.code)) return res.json({ ok: true, pendientes: 0 });
    manejarError(res, err, 'pendientes');
  }
});

// ── Decisión de Jurídica ────────────────────────────────────────────────────
// Body (multipart): decision = 'apto' | 'no_apto', observaciones, fecha_ingreso (opcional, solo apto), archivo (opcional)
router.post('/api/reingresos/:id/decidir', upload.single('archivo'), async (req, res) => {
  const id = Number(req.params.id);
  let reclamado = false;
  try {
    const p = await permisos(req);
    if (!p.acceso || !p.puedeAprobar) return errorRespuesta(res, 403, 'Su rol no puede aprobar reingresos.');
    const decision = String(req.body.decision || '');
    if (!['apto', 'no_apto'].includes(decision)) return errorRespuesta(res, 400, 'Indique si el aspirante es Apto o No apto.');
    const apto = decision === 'apto';
    const observaciones = String(req.body.observaciones || '').trim().slice(0, 4000);
    if (!apto && !observaciones) return errorRespuesta(res, 400, 'Escriba las observaciones de por qué no es apto.');
    if (req.file && !/pdf|image\//i.test(req.file.mimetype || '')) return errorRespuesta(res, 400, 'El documento debe ser PDF o imagen.');

    const [[s]] = await pool.execute('SELECT * FROM Dynamic_Reingresos_Juridica WHERE id = ?', [id]);
    if (!s) return errorRespuesta(res, 404, 'La solicitud no existe.');
    if (s.estado !== 'PENDIENTE') return errorRespuesta(res, 409, `La solicitud ya no está pendiente (${s.estado}).`);

    const [[asp]] = await pool.execute(
      'SELECT id_aspirante, estado_proceso, IdRequisicion, proceso_numero FROM Dynamic_hv_aspirante WHERE id_aspirante = ?',
      [s.id_aspirante]
    );
    if (!asp) return errorRespuesta(res, 404, 'El aspirante ya no existe.');
    if (reingresos.normalizar(asp.estado_proceso) === 'contratado') return errorRespuesta(res, 409, 'El aspirante ya está contratado.');
    if (Number(asp.proceso_numero || 1) !== Number(s.proceso_numero || 1) || String(asp.IdRequisicion || '') !== String(s.IdRequisicion || '')) {
      return errorRespuesta(res, 409, 'La requisición o el proceso del aspirante cambió después del envío. Anule esta solicitud y que Selección la envíe de nuevo.');
    }

    // Fecha de ingreso: Jurídica puede cambiarla; si la enviada ya pasó, debe indicar una nueva
    let fechaIngreso = reingresos.fechaISO(s.fecha_ingreso);
    let fechaOriginal = null;
    if (apto) {
      const nueva = reingresos.fechaISO(req.body.fecha_ingreso);
      if (nueva && nueva !== fechaIngreso) { fechaOriginal = fechaIngreso; fechaIngreso = nueva; }
      if (!fechaIngreso) return errorRespuesta(res, 400, 'Indique la fecha de ingreso.');
      if (fechaIngreso < reingresos.hoyBogota()) {
        return errorRespuesta(res, 400, `La fecha de ingreso (${fechaIngreso}) ya pasó. Indique la nueva fecha de ingreso.`);
      }
    }

    // Se reclama la solicitud para que no se decida dos veces
    const [claim] = await pool.execute(
      "UPDATE Dynamic_Reingresos_Juridica SET estado = 'PROCESANDO' WHERE id = ? AND estado = 'PENDIENTE'",
      [id]
    );
    if (!claim.affectedRows) return errorRespuesta(res, 409, 'Otra persona está decidiendo esta solicitud.');
    reclamado = true;

    // Adjunto: carpeta del aspirante como OTROS (si ya tiene un OTROS, queda solo en la solicitud)
    let documentoPath = null;
    let avisoAdjunto = '';
    if (req.file) {
      const [[otros]] = await pool.execute("SELECT Id FROM Config_Doc_Trabajador WHERE Prefijo = 'OTROS' LIMIT 1");
      const idOtros = otros ? otros.Id : reingresos.ID_DOC_OTROS_DEFAULT;
      const [[ocupado]] = await pool.execute(
        'SELECT gcs_path FROM Dynamic_hv_documentos WHERE id_aspirante = ? AND id_config_doc = ? LIMIT 1',
        [s.id_aspirante, idOtros]
      );
      if (!ocupado) {
        await seleccion().guardarArchivoAspirante(s.id_aspirante, idOtros, req.file);
        const [[guardado]] = await pool.execute(
          'SELECT gcs_path FROM Dynamic_hv_documentos WHERE id_aspirante = ? AND id_config_doc = ? LIMIT 1',
          [s.id_aspirante, idOtros]
        );
        documentoPath = guardado ? guardado.gcs_path : null;
      } else {
        const { Storage } = require('@google-cloud/storage');
        const ext = (String(req.file.originalname || '').match(/\.[a-z0-9]{1,5}$/i) || ['.pdf'])[0];
        documentoPath = `${s.identificacion}/${s.identificacion}.OTROS.JURIDICA.${s.id}${ext}`;
        await new Storage().bucket(BUCKET_ASPIRANTES).file(documentoPath).save(req.file.buffer, { contentType: req.file.mimetype || 'application/pdf' });
        avisoAdjunto = ' El aspirante ya tenía un documento OTROS: el adjunto quedó guardado en la solicitud de Reingresos.';
      }
    }

    const nombreDecide = reingresos.nombreUsuario(p.u) || p.usuario;
    let idVinculacion = null;
    let mensaje;
    if (apto) {
      // Contratación con los datos que envió Selección (y la fecha que confirmó Jurídica)
      const r = await seleccion().ejecutarContratacion({
        id_aspirante: s.id_aspirante, regional: s.regional, operacion: s.operacion, fecha_ingreso: fechaIngreso,
        salario: s.salario == null ? null : Number(s.salario), usuario: s.solicitado_por || p.usuario,
      });
      idVinculacion = r.idVinculacion;
      mensaje = `Apto: ${s.nombre} pasó a la Sociodemográfica como contratado. ${r.mensaje}`;
    } else {
      await pool.execute('UPDATE Dynamic_hv_aspirante SET estado_proceso = ? WHERE id_aspirante = ?', [reingresos.ESTADO_NO_APTO, s.id_aspirante]);
      mensaje = `No apto: ${s.nombre} quedó bloqueado en Admin y no pasa a la Sociodemográfica.`;
    }

    await pool.execute(
      `UPDATE Dynamic_Reingresos_Juridica
          SET estado = ?, apto = ?, fecha_decision = ${AHORA_BOGOTA}, decidido_por = ?, decidido_nombre = ?,
              observaciones = ?, documento_path = COALESCE(?, documento_path), id_vinculacion = ?,
              fecha_ingreso = ?, fecha_ingreso_original = ?
        WHERE id = ?`,
      [apto ? 'APTO' : 'NO APTO', apto ? 1 : 0, p.usuario, nombreDecide, observaciones || null, documentoPath,
       idVinculacion, apto ? fechaIngreso : reingresos.fechaISO(s.fecha_ingreso), fechaOriginal, id]
    );
    reclamado = false;

    const [[final]] = await pool.execute('SELECT * FROM Dynamic_Reingresos_Juridica WHERE id = ?', [id]);
    const anterior = (await anterioresPorCedula([final]))(final);
    setImmediate(() => reingresos.notificar({ tipo: 'decision', solicitud: final, anterior, req, extraCopia: p.u && p.u.Email ? [String(p.u.Email).trim().toLowerCase()] : [] }));
    console.log(`[reingresos] Solicitud ${id} (${final.identificacion}) marcada ${final.estado} por ${p.usuario}`);
    res.json({ ok: true, mensaje: mensaje + avisoAdjunto });
  } catch (err) {
    if (reclamado) {
      await pool.execute("UPDATE Dynamic_Reingresos_Juridica SET estado = 'PENDIENTE' WHERE id = ? AND estado = 'PROCESANDO'", [id]).catch(() => {});
    }
    manejarError(res, err, 'decisión');
  }
});

// ── Anular (solicitud pendiente) ────────────────────────────────────────────
router.post('/api/reingresos/:id/anular', express.json(), async (req, res) => {
  try {
    const p = await permisos(req);
    const id = Number(req.params.id);
    const [[s]] = await pool.execute('SELECT * FROM Dynamic_Reingresos_Juridica WHERE id = ?', [id]);
    if (!s) return errorRespuesta(res, 404, 'La solicitud no existe.');
    if (!(p.puedeAnularRol || (p.usuario && s.solicitado_por === p.usuario))) {
      return errorRespuesta(res, 403, 'Solo quien envió la solicitud o un rol autorizado puede anularla.');
    }
    const motivo = String((req.body && req.body.motivo) || '').trim().slice(0, 500);
    if (!motivo) return errorRespuesta(res, 400, 'Escriba el motivo de la anulación.');
    const [upd] = await pool.execute(
      `UPDATE Dynamic_Reingresos_Juridica SET estado = 'ANULADO', fecha_cierre = ${AHORA_BOGOTA}, cerrado_por = ?, motivo_cierre = ?
        WHERE id = ? AND estado = 'PENDIENTE'`,
      [p.usuario, motivo, id]
    );
    if (!upd.affectedRows) return errorRespuesta(res, 409, 'La solicitud ya no está pendiente.');
    const [[final]] = await pool.execute('SELECT * FROM Dynamic_Reingresos_Juridica WHERE id = ?', [id]);
    final._cerradoNombre = reingresos.nombreUsuario(p.u) || p.usuario;
    const det = await reingresos.detectarReingreso(final.identificacion);
    setImmediate(() => reingresos.notificar({ tipo: 'anulacion', solicitud: final, anterior: det.anterior, req }));
    res.json({ ok: true });
  } catch (err) {
    manejarError(res, err, 'anular');
  }
});

// ── Reabrir un No apto ──────────────────────────────────────────────────────
// El aspirante vuelve a 'En proceso' y Selección puede enviarlo de nuevo a Jurídica.
router.post('/api/reingresos/:id/reabrir', express.json(), async (req, res) => {
  try {
    const p = await permisos(req);
    if (!p.puedeReabrir) return errorRespuesta(res, 403, 'Su rol no puede reabrir un No apto.');
    const id = Number(req.params.id);
    const motivo = String((req.body && req.body.motivo) || '').trim().slice(0, 500);
    if (!motivo) return errorRespuesta(res, 400, 'Escriba el motivo de la reapertura.');
    const [[s]] = await pool.execute('SELECT * FROM Dynamic_Reingresos_Juridica WHERE id = ?', [id]);
    if (!s) return errorRespuesta(res, 404, 'La solicitud no existe.');
    if (s.estado !== 'NO APTO') return errorRespuesta(res, 409, 'Solo se puede reabrir una solicitud No apto.');
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [upd] = await conn.execute(
        `UPDATE Dynamic_Reingresos_Juridica SET estado = 'REABIERTO', fecha_cierre = ${AHORA_BOGOTA}, cerrado_por = ?, motivo_cierre = ?
          WHERE id = ? AND estado = 'NO APTO'`,
        [p.usuario, motivo, id]
      );
      if (!upd.affectedRows) throw Object.assign(new Error('La solicitud ya no está como No apto.'), { status: 409 });
      await conn.execute(
        "UPDATE Dynamic_hv_aspirante SET estado_proceso = 'En proceso' WHERE id_aspirante = ? AND estado_proceso = ?",
        [s.id_aspirante, reingresos.ESTADO_NO_APTO]
      );
      await conn.commit();
    } catch (e) {
      await conn.rollback().catch(() => {});
      if (e.status) return errorRespuesta(res, e.status, e.message);
      throw e;
    } finally {
      conn.release();
    }
    const [[final]] = await pool.execute('SELECT * FROM Dynamic_Reingresos_Juridica WHERE id = ?', [id]);
    final._cerradoNombre = reingresos.nombreUsuario(p.u) || p.usuario;
    const det = await reingresos.detectarReingreso(final.identificacion);
    setImmediate(() => reingresos.notificar({ tipo: 'reapertura', solicitud: final, anterior: det.anterior, req, paraSolicitante: true }));
    res.json({ ok: true });
  } catch (err) {
    manejarError(res, err, 'reabrir');
  }
});

module.exports = router;
