const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const pool = require('../services/db');
const { subirFotoEmpleado } = require('../services/firmaSyncService');
const {
  buscarTrabajadorCesantias,
  obtenerFondosCesantias,
  obtenerMotivosCesantias,
  obtenerLimitesCesantias,
} = require('../services/cesantiasService');
const {
  obtenerLimitesInspeccion,
  obtenerResumenPlantillasInspeccion,
  obtenerPlantillaInspeccion,
  listarVehiculosHabitualesColaborador,
  buscarPlacasEnMaestro,
  listarInspeccionesColaborador,
  calcularEstadisticasMesColaborador,
  resolverCoordinadorReporta,
  crearInspeccionVehiculo,
  generarFormatoBlancoPDF,
} = require('../services/inspeccionesVehiculoService');
const { obtenerUrlFirmaReciente } = require('../services/storage');
const { educativoEmpleadoRouter } = require('./educativo');
const { listarCursosParaEmpleado } = require('../services/educativoService');
const authService = require('../services/authService');
const authEmp = require('../services/authEmpleadoService');
const renovacionDocs = require('../services/renovacionDocs');
const { ID_OTROSI_ACOSO, obtenerDocOtrosiAcoso } = require('../services/docsSeleccion');
const { asegurarAspiranteParaTrabajador } = require('../services/clouddocsFirmas');
const { IDENTIDAD, POLITICAS, MAPA_PROCESOS, DOCUMENTOS_NORMATIVOS } = require('../data/identidadCorporativa');
const { cargarSesionEmpleadoOpcional, requerirSesionEmpleado } = require('../middleware/sesionEmpleado');
const { requerirSesion } = require('../middleware/sesion');

const router = express.Router();
// Límite de intentos por IP en el inicio de sesión y la recuperación de clave del Portal
const { limitarPorIp } = require('../middleware/seguridad');
const uploadFotoEmp = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });
router.use('/api/capacitaciones', requerirSesionEmpleado(), educativoEmpleadoRouter);
const HTML_INDEX_PATH = path.join(__dirname, '../views/empleado/index.html');

function obtenerIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return req.ip || (req.socket && req.socket.remoteAddress) || null;
}

function obtenerBaseUrl(req) {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  return `${proto}://${req.get('host')}`;
}

function limpiarNombre(nombre) {
  if (!nombre) return '';
  const partes = String(nombre).split(' ** ');
  return (partes.length > 1 ? partes[1] : nombre).trim();
}

function construirUrlTalenthub(docPath) {
  if (!docPath) return null;
  if (docPath.startsWith('http://') || docPath.startsWith('https://')) return docPath;
  return `https://storage.googleapis.com/talenthub_central/${docPath.replace(/^\/+/, '')}`;
}

/**
 * Busca la vinculación más relevante para una identificación (priorizando Activo y más reciente).
 */
async function buscarVinculacionPorIdentificacion(identificacion) {
  const idLimpio = String(identificacion || '').replace(/[^0-9A-Za-z-]/g, '').trim();
  if (!idLimpio) return null;

  const [rows] = await pool.execute(
    `SELECT
       \`Id Vinculación\` AS idVinculacion,
       \`Identificación\` AS identificacion,
       Trabajador AS trabajador,
       Cargo AS cargo,
       \`Operación\` AS operacion,
       Regional AS regional,
       Estado AS estado,
       DATE_FORMAT(\`Fecha de Ingreso\`, '%Y-%m-%d') AS fechaIngreso,
       DATE_FORMAT(\`Fecha de Retiro\`, '%Y-%m-%d') AS fechaRetiro
     FROM \`Maestro_Vinculación\`
     WHERE \`Identificación\` = ?
     ORDER BY (Estado = 'Activo') DESC, \`Fecha de Ingreso\` DESC, \`Id Vinculación\` DESC
     LIMIT 1`,
    [idLimpio]
  );

  if (!rows.length) return null;
  const r = rows[0];
  return {
    idVinculacion: r.idVinculacion,
    identificacion: String(r.identificacion),
    nombre: limpiarNombre(r.trabajador),
    trabajadorCompleto: r.trabajador,
    cargo: r.cargo || '—',
    operacion: r.operacion || '—',
    regional: r.regional || '—',
    estado: r.estado || '—',
    fechaIngreso: r.fechaIngreso || null,
    fechaRetiro: r.fechaRetiro || null,
  };
}

/**
 * Obtiene toda la información del portal del colaborador a partir de su Id Vinculación.
 */
async function obtenerDatosPortalPorVinculacion(idVinculacion) {
  const idVinc = String(idVinculacion || '').trim();
  if (!idVinc) return null;

  const [vinRows] = await pool.execute(
    `SELECT
       \`Id Vinculación\` AS idVinculacion,
       \`Identificación\` AS identificacion,
       Trabajador AS trabajador,
       Cargo AS cargo,
       \`Operación\` AS operacion,
       Regional AS regional,
       Estado AS estado,
       DATE_FORMAT(\`Fecha de Ingreso\`, '%Y-%m-%d') AS fechaIngreso,
       DATE_FORMAT(\`Fecha de Retiro\`, '%Y-%m-%d') AS fechaRetiro
     FROM \`Maestro_Vinculación\`
     WHERE \`Id Vinculación\` = ?
     LIMIT 1`,
    [idVinc]
  );

  if (!vinRows.length) return null;
  const vin = vinRows[0];
  const identificacion = String(vin.identificacion);

  // Consultar datos en Maestro_Segmentación
  const [segRows] = await pool.execute(
    `SELECT
       Trabajador,
       \`Operación\` AS Operacion,
       Estado,
       Celular,
       Email,
       \`Nombre Contacto de Emergencia\` AS nombreEmergencia,
       \`Telefono Contacto de Emergencia\` AS telefonoEmergencia,
       Camiseta,
       Numero,
       Pantalon,
       Botas,
       Banco,
       \`N° Cuenta Bancaria\` AS nCuentaBancaria,
       \`Cesantías\` AS fondoCesantias,
       DATE_FORMAT(\`Fecha de Actualización\`, '%Y-%m-%d %H:%i') AS fechaActualizacion
     FROM \`Maestro_Segmentación\`
     WHERE \`Identificación\` = ?
     LIMIT 1`,
    [identificacion]
  );
  const seg = segRows[0] || {};

  // Consultar historial de solicitudes de Cesantías del trabajador
  const [cesRows] = await pool.execute(
    `SELECT
       c.Id,
       c.identificacion,
       c.ciudad_solicitud,
       c.fondo_cesantias,
       c.monto_solicitado,
       c.motivo_retiro,
       m.tipo_retiro,
       m.motivo_retiro AS motivo_texto,
       IF(c.estado = 'cancelado', 'anulado', c.estado) AS estado,
       c.observaciones,
       DATE_FORMAT(c.fecha_registro, '%Y-%m-%d %H:%i') AS fecha_registro,
       DATE_FORMAT(c.fecha_validacion, '%Y-%m-%d %H:%i') AS fecha_validacion,
       DATE_FORMAT(c.fecha_gestion, '%Y-%m-%d %H:%i') AS fecha_gestion,
       DATE_FORMAT(c.fecha_tramite, '%Y-%m-%d %H:%i') AS fecha_tramite,
       pdf.Doc AS pdf_solicitud
     FROM Dynamic_Cesantias c
     LEFT JOIN Config_MotivoCesantias m ON c.motivo_retiro = m.Id
     LEFT JOIN (
       SELECT recurso, MAX(Doc) AS Doc
       FROM Maestro_docTrabajador
       WHERE TipoDocumento = '46' AND Observaciones = 'Formato de Solicitud de Retiro de Cesantías'
       GROUP BY recurso
     ) pdf ON c.Id = pdf.recurso
     WHERE c.identificacion = ?
     ORDER BY c.fecha_registro DESC
     LIMIT 50`,
    [identificacion]
  );

  const solicitudesCesantias = cesRows.map(r => ({
    ...r,
    pdf_solicitud: r.pdf_solicitud ? construirUrlTalenthub(r.pdf_solicitud) : null,
  }));

  // Datos prellenados para el formulario de cesantías (si está activo)
  let datosCesantiasForm = null;
  let errorCesantiasForm = null;
  try {
    datosCesantiasForm = await buscarTrabajadorCesantias(identificacion);
  } catch (err) {
    errorCesantiasForm = err.message;
  }

  // Firma registrada del colaborador (para cesantías e inspecciones)
  let firmaUrl = datosCesantiasForm
    ? (datosCesantiasForm.firmaPreviaUrl || datosCesantiasForm.firmaUrl || null)
    : null;
  if (!firmaUrl) {
    try {
      firmaUrl = await obtenerUrlFirmaReciente(identificacion);
    } catch (_) { /* ignorar error de bucket opcional */ }
  }
  if (!firmaUrl) {
    try {
      const [fRows] = await pool.execute(
        `SELECT Doc FROM Maestro_docTrabajador
         WHERE \`Identificación\` = ? AND TipoDocumento = '22'
         ORDER BY FechaRegistro DESC LIMIT 1`,
        [identificacion]
      );
      if (fRows.length && fRows[0].Doc) {
        firmaUrl = construirUrlTalenthub(fRows[0].Doc);
      }
    } catch (_) { /* ignorar error de firma opcional */ }
  }

  // Consultar estadísticas, historial, persona a quien reporta y foto de perfil
  const operacionCol = vin.operacion || seg.Operacion || '';
  const [inspeccionesStats, inspeccionesRecientes, limitesInspeccion, vehiculosHabituales, reportaPorDefecto, capacitacionesResumen, fotoCorpRows, fotoEmpRows] = await Promise.all([
    calcularEstadisticasMesColaborador(identificacion).catch(() => ({
      totalMonth: 0, aptoCount: 0, novedadCount: 0, noAptoCount: 0, uniqueVehicles: 0,
    })),
    listarInspeccionesColaborador(identificacion, 30).catch(() => []),
    obtenerLimitesInspeccion().catch(() => ({ maxFotos: 4 })),
    listarVehiculosHabitualesColaborador(identificacion, vin.idVinculacion, limpiarNombre(vin.trabajador || '')).catch(() => ({ placas: [], equipos: [] })),
    resolverCoordinadorReporta(operacionCol, vin.regional).catch(() => ''),
    listarCursosParaEmpleado(vin.idVinculacion).then(d => d?.resumen || null).catch(() => null),
    pool.execute('SELECT foto_url FROM Maestro_firma_corporativa WHERE Identificacion = ? LIMIT 1', [identificacion]).then(([r]) => r).catch(() => []),
    pool.execute('SELECT foto_url FROM Auth_Empleados WHERE identificacion = ? LIMIT 1', [identificacion]).then(([r]) => r).catch(() => []),
  ]);

  const esFotoValida = (u) => Boolean(u && typeof u === 'string' && u.trim() && !u.includes('/usuario.png'));
  const fotoCorp = fotoCorpRows && fotoCorpRows[0] && fotoCorpRows[0].foto_url;
  const fotoEmp = fotoEmpRows && fotoEmpRows[0] && fotoEmpRows[0].foto_url;
  const fotoUrl = esFotoValida(fotoCorp) ? fotoCorp.trim() : (esFotoValida(fotoEmp) ? fotoEmp.trim() : null);

  return {
    idVinculacion: vin.idVinculacion,
    identificacion,
    nombre: limpiarNombre(vin.trabajador || seg.Trabajador || ''),
    trabajadorCompleto: vin.trabajador || seg.Trabajador || '',
    cargo: vin.cargo || '—',
    operacion: vin.operacion || seg.Operacion || '—',
    regional: vin.regional || '—',
    estado: vin.estado || seg.Estado || '—',
    fechaIngreso: vin.fechaIngreso || null,
    fechaRetiro: vin.fechaRetiro || null,
    firmaUrl: firmaUrl || null,
    fotoUrl,
    datosPersonales: {
      trabajador: vin.trabajador || seg.Trabajador || '',
      operacion: seg.Operacion || vin.operacion || '',
      estado: seg.Estado || vin.estado || '',
      cargo: vin.cargo || '',
      fechaIngreso: vin.fechaIngreso || null,
      regional: vin.regional || '',
      celular: seg.Celular || '',
      email: seg.Email || '',
      nombreEmergencia: seg.nombreEmergencia || '',
      telefonoEmergencia: seg.telefonoEmergencia || '',
      camiseta: seg.Camiseta || '',
      numero: seg.Numero || '',
      pantalon: seg.Pantalon || '',
      botas: seg.Botas || '',
      banco: seg.Banco || '',
      nCuentaBancaria: seg.nCuentaBancaria || '',
      fondoCesantias: (seg.fondoCesantias || '').trim(),
      fechaActualizacion: seg.fechaActualizacion || null,
    },
    solicitudesCesantias,
    datosCesantiasForm,
    errorCesantiasForm,
    inspecciones: {
      stats: inspeccionesStats,
      recent: inspeccionesRecientes,
      templates: obtenerResumenPlantillasInspeccion(),
      maxFotos: limitesInspeccion.maxFotos || 4,
      vehiculosHabituales: vehiculosHabituales || { placas: [], equipos: [] },
      reportaPorDefecto: reportaPorDefecto || '',
    },
    capacitacionesResumen: capacitacionesResumen || {
      total: 0, pendientes: 0, enProgreso: 0, completados: 0, certificados: 0, obligatoriosPendientes: 0,
    },
  };
}

// ── Autenticación Portal Empleado (contraseña + sesión firmada) ──────────────
router.post('/api/login', limitarPorIp('empleado-login', 25, 15 * 60 * 1000), async (req, res) => {
  try {
    const { identificacion, clave } = req.body || {};
    if (!identificacion || !clave) {
      return res.status(400).json({ ok: false, error: 'Ingresa tu identificación y contraseña.' });
    }
    const r = await authEmp.autenticarEmpleado(identificacion, clave, { ip: obtenerIp(req) });
    if (!r.ok) {
      const status = r.codigo === 'BLOQUEADO' ? 423 : r.codigo === 'INACTIVO' ? 403 : 401;
      return res.status(status).json({ ok: false, codigo: r.codigo, error: r.error });
    }
    authEmp.establecerCookieEmpleado(res, req, r.tokenEmpleado, r.duracionHoras);
    if (r.tokenErp) {
      authService.establecerCookieSesion(res, req, r.tokenErp, r.duracionHoras);
    }
    return res.json({
      ok: true,
      debeCambiarClave: r.debeCambiarClave,
      tieneAccesoErp: r.tieneAccesoErp,
      empleado: r.empleado,
    });
  } catch (err) {
    console.error('[empleado] POST /api/login:', err.message);
    return res.status(500).json({ ok: false, error: 'Error al iniciar sesión.' });
  }
});

router.post('/api/logout', (req, res) => {
  authEmp.limpiarCookieEmpleado(res, req);
  return res.json({ ok: true });
});

router.post('/api/cambiar-clave', requerirSesionEmpleado({ permitirCambioPendiente: true }), async (req, res) => {
  try {
    if (req.sesionEmpleado && req.sesionEmpleado.suplantacion && req.sesionEmpleado.suplantacion.activa) {
      return res.status(403).json({ ok: false, error: 'No puedes cambiar la contraseña mientras ves como otro colaborador.' });
    }
    const { claveActual, claveNueva, confirmar } = req.body || {};
    const r = await authEmp.cambiarClaveEmpleado(req.sesionEmpleado, {
      claveActual,
      claveNueva,
      confirmar,
      ip: obtenerIp(req),
    });
    if (!r.ok) return res.status(400).json({ ok: false, error: r.error });
    authEmp.establecerCookieEmpleado(res, req, r.tokenEmpleado, r.duracionHoras);
    if (r.tokenErp) {
      authService.establecerCookieSesion(res, req, r.tokenErp, r.duracionHoras);
    }
    return res.json({ ok: true });
  } catch (err) {
    console.error('[empleado] POST /api/cambiar-clave:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo cambiar la contraseña.' });
  }
});

router.post('/api/recuperar-clave', limitarPorIp('empleado-recuperar', 10, 15 * 60 * 1000), async (req, res) => {
  try {
    const { identificacion } = req.body || {};
    if (!identificacion || !String(identificacion).trim()) {
      return res.status(400).json({ ok: false, error: 'Ingresa tu número de identificación.' });
    }
    const r = await authEmp.solicitarRecuperacionEmpleado(identificacion, {
      baseUrl: obtenerBaseUrl(req),
      ip: obtenerIp(req),
    });
    return res.json({ ok: true, mensaje: r.mensaje });
  } catch (err) {
    console.error('[empleado] POST /api/recuperar-clave:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo procesar la solicitud.' });
  }
});

router.post('/api/restablecer-clave', limitarPorIp('empleado-restablecer', 15, 15 * 60 * 1000), async (req, res) => {
  try {
    const { token, claveNueva, confirmar } = req.body || {};
    const r = await authEmp.restablecerClaveEmpleadoConToken(token, {
      claveNueva,
      confirmar,
      ip: obtenerIp(req),
    });
    if (!r.ok) return res.status(400).json({ ok: false, error: r.error });
    return res.json({ ok: true });
  } catch (err) {
    console.error('[empleado] POST /api/restablecer-clave:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo restablecer la contraseña.' });
  }
});

// ── Puente bidireccional (SSO transparente) ERP <-> /empleado ────────────────
router.get('/desde-erp', requerirSesion(), async (req, res) => {
  try {
    const r = await authEmp.emitirSesionEmpleadoDesdeErp(req.sesion);
    if (!r.ok) {
      return res.status(403).send(
        `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><title>Mi Portal Colaborador</title><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet"></head>`
        + `<body style="font-family:'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f4f5f9;color:#101425">`
        + `<div style="background:#fff;padding:28px;border-radius:14px;max-width:440px;text-align:center;box-shadow:0 10px 30px rgba(0,0,0,.08)">`
        + `<h2 style="margin:0 0 10px;color:#000b59">Portal Empleado no disponible</h2>`
        + `<p style="color:#6b7280;font-size:14px;margin:0 0 18px">${String(r.error).replace(/[<>&]/g, '')}</p>`
        + `<a href="/home" style="display:inline-block;padding:10px 18px;border-radius:8px;background:#F55400;color:#fff;text-decoration:none;font-weight:700">Volver al Home</a>`
        + `</div></body></html>`
      );
    }
    authEmp.establecerCookieEmpleado(res, req, r.tokenEmpleado, r.duracionHoras, r.duracionMinutos);
    return res.redirect(302, '/empleado');
  } catch (err) {
    console.error('[empleado] GET /desde-erp:', err.message);
    return res.redirect(302, '/empleado');
  }
});

router.get('/ir-al-erp', requerirSesionEmpleado(), async (req, res) => {
  try {
    const r = await authEmp.emitirSesionErpDesdeEmpleado(req.sesionEmpleado);
    if (!r.ok) {
      return res.status(r.status || 403).json({ ok: false, error: r.error });
    }
    authService.establecerCookieSesion(res, req, r.tokenErp, r.duracionHoras, r.duracionMinutos);
    return res.redirect(302, r.redirectTo);
  } catch (err) {
    console.error('[empleado] GET /ir-al-erp:', err.message);
    return res.redirect(302, '/login');
  }
});

// ── API: Obtener todos los datos del portal (protegido por cookie firmada) ───
router.get('/api/datos', requerirSesionEmpleado(), async (req, res) => {
  try {
    const idVinculacion = req.sesionEmpleado.idVinculacion;

    const portalData = await obtenerDatosPortalPorVinculacion(idVinculacion);
    if (!portalData) {
      return res.status(404).json({
        ok: false,
        error: `No se encontró la vinculación "${idVinculacion}".`,
      });
    }

    const [motivos, fondos, limites] = await Promise.all([
      obtenerMotivosCesantias().catch(() => []),
      obtenerFondosCesantias().catch(() => []),
      obtenerLimitesCesantias().catch(() => ({ maxSoporteMB: 15 })),
    ]);

    res.json({
      ok: true,
      colaborador: portalData,
      tieneAccesoErp: req.sesionEmpleado.tieneAccesoErp,
      usuarioErpRol: req.sesionEmpleado.usuarioErpRol,
      catalogosCesantias: {
        motivos,
        fondos,
        maxSoporteMB: limites.maxSoporteMB || 15,
      },
    });
  } catch (err) {
    console.error('[empleado] Error en GET /api/datos:', err);
    res.status(500).json({ ok: false, error: 'Error interno al cargar los datos del portal.' });
  }
});

// ── Documentos laborales pendientes de firma (Otrosí Acoso Sexual/VBG + Renovaciones) ──
async function obtenerDocumentosFirmaPendientesEmpleado(identificacion, idVinculacion) {
  const ced = String(identificacion || '').trim();
  if (!ced) return { requiereOtrosi: false, tieneRenovacionPendiente: false, otrosiEnRenovacion: false, totalPendientes: 0, pendientes: [] };

  const [[vinc]] = await pool.execute(
    `SELECT DATE_FORMAT(\`Fecha de Ingreso\`, '%Y-%m-%d') AS fechaIngreso
       FROM \`Maestro_Vinculación\`
      WHERE (\`Id Vinculación\` = ? OR \`Identificación\` = ?) AND UPPER(TRIM(Estado)) = 'ACTIVO'
      ORDER BY (\`Id Vinculación\` = ?) DESC, \`Fecha de Ingreso\` DESC LIMIT 1`,
    [idVinculacion || '', ced, idVinculacion || '']
  );
  const fechaIngreso = vinc ? vinc.fechaIngreso : '';

  const [[asp]] = await pool.execute(
    'SELECT id_aspirante FROM Dynamic_hv_aspirante WHERE identificacion = ? LIMIT 1',
    [ced]
  );
  const idAspirante = asp ? asp.id_aspirante : null;
  if (idAspirante) {
    await renovacionDocs.conciliar({ idAspirante }).catch(() => {});
  }

  const [renPend] = await pool.execute(
    `SELECT origen, documento, nombre_documento
       FROM Dynamic_renovacion_docs_detalle
      WHERE identificacion = ? AND estado = 'Pendiente'
      ORDER BY CASE WHEN origen = 'Seleccion' AND documento = ? THEN 0 WHEN origen = 'Seleccion' THEN 1 ELSE 2 END, id`,
    [ced, String(ID_OTROSI_ACOSO)]
  );

  const limiteOtrosi = await renovacionDocs.fechaLimiteIngresoOtrosi();
  let requiereOtrosi = false;
  if (renovacionDocs.aplicaOtrosiAcoso(fechaIngreso, limiteOtrosi)) {
    const [[yaMdt]] = await pool.execute(
      `SELECT 1 FROM Maestro_docTrabajador
        WHERE \`Identificación\` = ? AND TipoDocumento = ?
          AND COALESCE(\`Validación\`, '') NOT IN ('DESACTUALIZADO', 'ERROR')
          AND Doc IS NOT NULL LIMIT 1`,
      [ced, String(ID_OTROSI_ACOSO)]
    );
    let yaHv = null;
    if (!yaMdt && idAspirante) {
      const [[rHv]] = await pool.execute(
        `SELECT 1 FROM Dynamic_hv_documentos
          WHERE id_aspirante = ? AND id_config_doc = ? AND estado IN ('Firmado', 'Aprobado')
            AND gcs_path IS NOT NULL LIMIT 1`,
        [idAspirante, ID_OTROSI_ACOSO]
      );
      yaHv = rHv;
    }
    requiereOtrosi = !yaMdt && !yaHv;
  }

  const otrosiEnRenovacion = renPend.some((r) => r.origen === 'Seleccion' && String(r.documento) === String(ID_OTROSI_ACOSO));
  const pendientes = [];
  if (requiereOtrosi && !otrosiEnRenovacion) {
    const meta = await obtenerDocOtrosiAcoso();
    pendientes.push({ origen: 'Juridica', documento: String(ID_OTROSI_ACOSO), nombre: meta.nombre, obligatorio: true });
  }
  const vistos = new Set(pendientes.map((p) => `${p.origen}:${p.documento}`));
  for (const r of renPend) {
    const k = `${r.origen}:${r.documento}`;
    if (vistos.has(k)) continue;
    vistos.add(k);
    pendientes.push({
      origen: r.origen,
      documento: String(r.documento),
      nombre: r.nombre_documento,
      obligatorio: String(r.documento) === String(ID_OTROSI_ACOSO),
    });
  }

  return {
    requiereOtrosi,
    tieneRenovacionPendiente: renPend.length > 0,
    otrosiEnRenovacion,
    totalPendientes: pendientes.length,
    pendientes,
    urlFirmar: pendientes.length ? '/empleado/firmar-documentos' : null,
  };
}

router.get('/api/documentos-firma-pendientes', requerirSesionEmpleado(), async (req, res) => {
  try {
    const info = await obtenerDocumentosFirmaPendientesEmpleado(
      req.sesionEmpleado.identificacion,
      req.sesionEmpleado.idVinculacion
    );
    res.json({ ok: true, ...info });
  } catch (err) {
    console.error('[empleado] Error en GET /api/documentos-firma-pendientes:', err.message);
    res.status(500).json({ ok: false, error: 'No se pudieron consultar los documentos pendientes de firma.' });
  }
});

router.get('/firmar-documentos', requerirSesionEmpleado(), async (req, res) => {
  try {
    const ced = String(req.sesionEmpleado.identificacion || '').trim();
    const info = await obtenerDocumentosFirmaPendientesEmpleado(ced, req.sesionEmpleado.idVinculacion);
    if (!info.totalPendientes) return res.redirect(302, '/empleado');

    const { idAspirante } = await asegurarAspiranteParaTrabajador({ identificacion: ced, usuario: 'PortalEmpleado' });

    // Si tiene el Otrosí pendiente y NO está incluido en una renovación en curso, lo lleva primero a firmar el Otrosí;
    // si tiene renovación en curso (con o sin Otrosí ya incluido), lo lleva al portal de renovación para firmar todo de una vez.
    if (info.requiereOtrosi && !info.otrosiEnRenovacion) {
      return res.redirect(302, `/seleccion/firma-unica/${encodeURIComponent(idAspirante)}?doc=${ID_OTROSI_ACOSO}`);
    }
    if (info.tieneRenovacionPendiente) {
      return res.redirect(302, renovacionDocs.urlPortalRenovacion(idAspirante, '1'));
    }
    return res.redirect(302, '/empleado');
  } catch (err) {
    console.error('[empleado] Error en GET /firmar-documentos:', err.message);
    res.status(500).send('No se pudo abrir la pantalla de firma de documentos. Intenta nuevamente.');
  }
});

// ── API Inspecciones: Buscar placas en Maestro_Placas (autocompletado) ────────
router.get('/api/inspecciones/placas', requerirSesionEmpleado(), async (req, res) => {
  try {
    const lista = await buscarPlacasEnMaestro(req.query.q || '');
    res.json({ ok: true, placas: lista });
  } catch (err) {
    res.status(500).json({ ok: false, placas: [] });
  }
});

// ── API Inspecciones: Obtener plantilla completa por tipo/subtipo ─────────────
router.get('/api/inspecciones/plantilla', requerirSesionEmpleado(), (req, res) => {
  try {
    const { type, subtype } = req.query;
    const template = obtenerPlantillaInspeccion(type, subtype);
    res.json({ ok: true, template });
  } catch (err) {
    res.status(400).json({ ok: false, error: err.message || 'Plantilla no encontrada.' });
  }
});

// ── API Inspecciones: Descargar formato en blanco en PDF ─────────────────────
router.get('/api/inspecciones/formato-blanco', requerirSesionEmpleado(), async (req, res) => {
  try {
    const { type, subtype } = req.query;
    const { buffer, filename } = await generarFormatoBlancoPDF(type, subtype);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buffer);
  } catch (err) {
    console.error('[empleado] Error generando formato en blanco de inspección:', err);
    res.status(400).json({ ok: false, error: err.message || 'No se pudo generar el formato en blanco.' });
  }
});

// ── API Inspecciones: Guardar inspección preoperacional y generar PDF ─────────
router.post('/api/inspecciones/guardar', requerirSesionEmpleado(), async (req, res) => {
  try {
    const { idVinculacion } = req.body || {};
    if (!idVinculacion) {
      return res.status(400).json({ ok: false, error: 'Falta el Id de Vinculación del colaborador.' });
    }

    const portalData = await obtenerDatosPortalPorVinculacion(idVinculacion);
    if (!portalData) {
      return res.status(404).json({ ok: false, error: 'No se encontró la vinculación del colaborador.' });
    }

    const resultado = await crearInspeccionVehiculo(req.body, {
      idVinculacion: portalData.idVinculacion,
      identificacion: portalData.identificacion,
      nombre: portalData.nombre,
      cargo: portalData.cargo,
      regional: portalData.regional,
      operacion: portalData.operacion,
    });

    res.json(resultado);
  } catch (err) {
    console.error('[empleado] Error guardando inspección de vehículo:', err);
    res.status(400).json({ ok: false, error: err.message || 'Error al registrar la inspección.' });
  }
});

// ── API Foto de Perfil del Colaborador (sincronizada con Maestro_firma_corporativa) ──
router.post('/api/foto', requerirSesionEmpleado(), (req, res, next) => {
  uploadFotoEmp.single('foto')(req, res, (err) => {
    if (err) {
      return res.status(400).json({
        ok: false,
        error: err.code === 'LIMIT_FILE_SIZE' ? 'La foto no puede superar 5 MB.' : 'No se pudo recibir la foto.',
      });
    }
    next();
  });
}, async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ ok: false, error: 'Selecciona una imagen PNG, JPG o WEBP.' });
    }
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(req.file.mimetype)) {
      return res.status(400).json({ ok: false, error: 'La foto debe ser PNG, JPG o WEBP.' });
    }
    const identificacion = req.sesionEmpleado.identificacion;
    const fotoUrl = await subirFotoEmpleado(identificacion, req.file.buffer, req.file.mimetype, req.file.originalname);

    // Sincronizar en Maestro_firma_corporativa si el colaborador tiene perfil corporativo (misma foto que el ERP)
    await pool.execute(
      'UPDATE Maestro_firma_corporativa SET foto_url = ? WHERE Identificacion = ?',
      [fotoUrl, identificacion]
    ).catch(() => {});

    // Guardar también en Auth_Empleados si tiene fila allí
    await pool.execute(
      'UPDATE Auth_Empleados SET foto_url = ? WHERE identificacion = ?',
      [fotoUrl, identificacion]
    ).catch(() => {});

    res.json({ ok: true, fotoUrl });
  } catch (err) {
    console.error('[empleado] Error subiendo foto de perfil:', err);
    res.status(500).json({ ok: false, error: 'No se pudo guardar la foto de perfil.' });
  }
});

// ── Vista Principal: /empleado y /empleado/:tab ──────────────────────────────
router.get(['/', '/:tab'], cargarSesionEmpleadoOpcional, async (req, res, next) => {
  try {
    const tabParam = (req.params.tab || '').toLowerCase();
    // Evitar interceptar subrutas estáticas o de API
    if (tabParam === 'api' || tabParam === 'formcesantias' || tabParam === 'desde-erp' || tabParam === 'ir-al-erp') {
      return next();
    }

    const tabsValidas = ['inicio', 'cesantias', 'actualizardatos', 'inspecciones', 'capacitaciones', 'cultura'];
    const tabInicial = tabsValidas.includes(tabParam)
      ? tabParam
      : (tabsValidas.includes(String(req.query.tab || '').toLowerCase()) ? String(req.query.tab).toLowerCase() : 'inicio');

    if (!fs.existsSync(HTML_INDEX_PATH)) {
      return res.status(500).send('<h2>Error: Plantilla de Mi Portal no encontrada</h2>');
    }

    const html = fs.readFileSync(HTML_INDEX_PATH, 'utf8');
    const sesionEmp = req.sesionEmpleado;

    let initialConfig = {
      modo: tabParam === 'restablecer' ? 'restablecer' : 'login',
      tokenRestablecer: tabParam === 'restablecer' ? String(req.query.token || '') : '',
      idVinculacion: '',
      tabInicial,
      errorInicial: null,
      colaborador: null,
      tieneAccesoErp: false,
      usuarioErpRol: null,
      catalogosCesantias: { motivos: [], fondos: [], maxSoporteMB: 15 },
    };

    if (sesionEmp && tabParam !== 'restablecer') {
      if (sesionEmp.debeCambiarClave) {
        initialConfig = {
          ...initialConfig,
          modo: 'cambiar_clave',
          idVinculacion: sesionEmp.idVinculacion,
          colaborador: { nombre: sesionEmp.nombre, identificacion: sesionEmp.identificacion },
          tieneAccesoErp: sesionEmp.tieneAccesoErp,
          usuarioErpRol: sesionEmp.usuarioErpRol,
        };
      } else {
        const portalData = await obtenerDatosPortalPorVinculacion(sesionEmp.idVinculacion);
        if (portalData) {
          const [motivos, fondos, limites] = await Promise.all([
            obtenerMotivosCesantias().catch(() => []),
            obtenerFondosCesantias().catch(() => []),
            obtenerLimitesCesantias().catch(() => ({ maxSoporteMB: 15 })),
          ]);
          initialConfig = {
            modo: 'portal',
            idVinculacion: portalData.idVinculacion,
            tabInicial,
            errorInicial: null,
            colaborador: portalData,
            tieneAccesoErp: sesionEmp.tieneAccesoErp,
            usuarioErpRol: sesionEmp.usuarioErpRol,
            cultura: { identidad: IDENTIDAD, politicas: POLITICAS, mapaProcesos: MAPA_PROCESOS, documentosNormativos: DOCUMENTOS_NORMATIVOS },
            catalogosCesantias: {
              motivos,
              fondos,
              maxSoporteMB: limites.maxSoporteMB || 15,
            },
          };
        }
      }
    }

    const configJson = JSON.stringify(initialConfig).replace(/<\/script>/gi, '<\\/script>');
    res.send(html.replace('__CONFIG__', configJson));
  } catch (err) {
    console.error('[empleado] Error sirviendo vista de Mi Portal:', err);
    res.status(500).send('<h2>Error interno del servidor</h2>');
  }
});

module.exports = router;
