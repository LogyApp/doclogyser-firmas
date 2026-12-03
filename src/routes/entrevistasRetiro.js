/**
 * Talent Hub › Entrevistas de Retiro: respuestas de la entrevista que diligencia el trabajador al
 * retirarse (Maestro_evaluacionretiro), para que Selección y Bienestar analicen los puntos a mejorar.
 * Se monta dentro del router de Talent Hub (/talenthub/api/entrevistas-retiro/...).
 * Ver la pestaña: Maestro_Menu talenthub / EntrevistasRetiro.
 * Regenerar el PDF, descargar el reporte (Excel / CSV) y recibir la campana de nuevas entrevistas: Config_Parametros
 * talenthub / Entrevistas de Retiro (ver services/entrevistasRetiro.js).
 */
const express = require('express');
const router = express.Router();
const pool = require('../services/db');
const { computarAccesoTalenthub } = require('../services/accesoTalenthub');
const {
  puedeRegenerarEntrevistas, puedeDescargarEntrevistas, limitesReporteEntrevistas, indiceSatisfaccion, PREGUNTAS,
} = require('../services/entrevistasRetiro');
const { generarXlsx, encabezadoCsv, filaCsv, nombreArchivo } = require('../services/exportarReporte');
const { obtenerNotificacionesUsuario, marcarNotificacionesLeidas, marcarTodasLeidas } = require('../services/notificacionesService');

const SECCION_MENU = 'EntrevistasRetiro';
const MODULO_NOTIF = 'entrevistasretiro';

const limpiarNombre = (t) => { const p = String(t || '').split(' ** '); return (p.length > 1 ? p[1] : t || '').trim(); };
const normalizar = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const fechaISO = (v) => {
  if (!v) return null;
  if (v instanceof Date) return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  return String(v).slice(0, 10);
};

async function acceso(req) {
  const usuario = req.query.usuario || (req.body && req.body.usuario) || '';
  return computarAccesoTalenthub(usuario, SECCION_MENU);
}

// Coordinador de cada operación: rol Coordinador de esa operación o, si no hay, CoordinadorR de su
// regional (igual que los responsables de Retiros). Es el coordinador actual, no el de la fecha del retiro.
async function mapaCoordinadores() {
  const [rows] = await pool.execute(
    "SELECT Nombre, Colaborador, Rol, Regional, `Operación` AS operacion FROM Maestro_Usuarios WHERE Rol IN ('Coordinador', 'CoordinadorR')"
  );
  const porOperacion = new Map();
  const porRegional = new Map();
  rows.forEach((u) => {
    const nombre = limpiarNombre(u.Colaborador || u.Nombre);
    if (!nombre) return;
    const [mapa, clave] = u.Rol === 'Coordinador' ? [porOperacion, normalizar(u.operacion)] : [porRegional, normalizar(u.Regional)];
    if (!clave) return;
    if (!mapa.has(clave)) mapa.set(clave, new Set());
    mapa.get(clave).add(nombre);
  });
  return (operacion, regional) => {
    const lista = porOperacion.get(normalizar(operacion)) || porRegional.get(normalizar(regional));
    return lista ? [...lista].join(', ') : '';
  };
}

// Entrevistas del alcance del usuario (operaciones de Maestro_Menu). Con ids, solo esas.
async function consultarEntrevistas(a, ids = null) {
  const filtros = [];
  const params = [];
  if (!a.sinFiltro) {
    if (!a.operacionesFiltro.length) return [];
    filtros.push(`v.\`Operación\` IN (${a.operacionesFiltro.map(() => '?').join(',')})`);
    params.push(...a.operacionesFiltro);
  }
  if (ids) {
    if (!ids.length) return [];
    filtros.push(`e.id_evaluacion IN (${ids.map(() => '?').join(',')})`);
    params.push(...ids);
  }
  const [rows] = await pool.query(`
    SELECT e.id_evaluacion, e.id_vinculacion, e.completada, e.fecha_entrevista, e.fecha_registro, e.url_pdf,
           e.motivo_principal, e.relacion_companeros, e.relacion_jefe, e.claridad_funciones, e.condiciones_trabajo,
           e.satisfaccion_sueldo, e.satisfaccion_beneficios, e.oportunidad_formacion, e.oportunidad_crecimiento,
           e.valoracion_principal, e.aspectos_mejorar, e.recomienda_empresa, e.comentarios_adicionales,
           v.Trabajador, v.\`Identificación\` AS identificacion, v.Cargo AS cargo, v.\`Operación\` AS operacion,
           v.Regional AS regional, v.\`Fecha de Ingreso\` AS fecha_ingreso, v.\`Fecha de Retiro\` AS fecha_retiro,
           v.\`Motivo del Retiro\` AS motivo_retiro
      FROM Maestro_evaluacionretiro e
      JOIN \`Maestro_Vinculación\` v ON v.\`Id Vinculación\` = e.id_vinculacion
     ${filtros.length ? 'WHERE ' + filtros.join(' AND ') : ''}
     ORDER BY COALESCE(e.fecha_entrevista, DATE(e.fecha_registro)) DESC, e.fecha_registro DESC`, params);

  const coordinadorDe = await mapaCoordinadores();
  return rows.map((r) => ({
    id_evaluacion: r.id_evaluacion,
    id_vinculacion: r.id_vinculacion,
    completada: Number(r.completada) === 1,
    fecha_entrevista: fechaISO(r.fecha_entrevista),
    fecha_registro: fechaISO(r.fecha_registro),
    url_pdf: r.url_pdf || '',
    trabajador: limpiarNombre(r.Trabajador),
    identificacion: String(r.identificacion || ''),
    cargo: r.cargo || '',
    operacion: r.operacion || '',
    regional: r.regional || '',
    coordinador: coordinadorDe(r.operacion, r.regional),
    fecha_ingreso: fechaISO(r.fecha_ingreso),
    fecha_retiro: fechaISO(r.fecha_retiro),
    motivo_retiro: r.motivo_retiro || '',
    motivo_principal: r.motivo_principal || '',
    relacion_companeros: r.relacion_companeros || '',
    relacion_jefe: r.relacion_jefe || '',
    claridad_funciones: r.claridad_funciones || '',
    condiciones_trabajo: r.condiciones_trabajo || '',
    satisfaccion_sueldo: r.satisfaccion_sueldo || '',
    satisfaccion_beneficios: r.satisfaccion_beneficios || '',
    oportunidad_formacion: r.oportunidad_formacion || '',
    oportunidad_crecimiento: r.oportunidad_crecimiento || '',
    valoracion_principal: r.valoracion_principal || '',
    aspectos_mejorar: r.aspectos_mejorar || '',
    recomienda_empresa: r.recomienda_empresa == null ? null : Number(r.recomienda_empresa) === 1,
    comentarios_adicionales: r.comentarios_adicionales || '',
  }));
}

// ── Listado (todas las del alcance del usuario; los filtros se aplican en el navegador) ──
router.get('/api/entrevistas-retiro', async (req, res) => {
  try {
    const a = await acceso(req);
    if (!a) return res.status(403).json({ ok: false, error: 'No tienes acceso a Entrevistas de Retiro.' });
    const [entrevistas, puedeRegenerar, puedeDescargar, limitesReporte] = await Promise.all([
      consultarEntrevistas(a), puedeRegenerarEntrevistas(a.rol), puedeDescargarEntrevistas(a.rol), limitesReporteEntrevistas(),
    ]);
    res.json({ ok: true, puedeRegenerar, puedeDescargar, limitesReporte, entrevistas });
  } catch (err) {
    console.error('[entrevistas-retiro] listado:', err);
    res.status(500).json({ ok: false, error: 'No se pudieron cargar las entrevistas de retiro.' });
  }
});

// ── Reporte (Excel / CSV) ───────────────────────────────────────────────────
// Roles: Config_Parametros 'Roles que pueden descargar reporte de entrevistas de retiro'. Límites de filas:
// 'Límite de filas reporte Excel / CSV - Entrevistas de Retiro'. Siempre dentro del alcance del usuario.
// Body: { formato: 'xlsx' | 'csv', ids: [id_evaluacion...] } (las que se ven con los filtros) o { todas: true }.
const COLUMNAS_REPORTE = [
  { titulo: 'Fecha entrevista', campo: 'fecha', tipo: 'fecha', ancho: 14 },
  { titulo: 'Estado', campo: 'estado', ancho: 14 },
  { titulo: 'Trabajador', campo: 'trabajador', ancho: 32 },
  { titulo: 'Identificación', campo: 'identificacion', ancho: 15 },
  { titulo: 'Cargo', campo: 'cargo', ancho: 26 },
  { titulo: 'Regional', campo: 'regional', ancho: 16 },
  { titulo: 'Operación', campo: 'operacion', ancho: 20 },
  { titulo: 'Coordinador', campo: 'coordinador', ancho: 28 },
  { titulo: 'Fecha de ingreso', campo: 'fecha_ingreso', tipo: 'fecha', ancho: 14 },
  { titulo: 'Fecha de retiro', campo: 'fecha_retiro', tipo: 'fecha', ancho: 14 },
  { titulo: 'Motivo del retiro', campo: 'motivo_retiro', ancho: 26 },
  { titulo: 'Motivo principal (trabajador)', campo: 'motivo_principal', ancho: 30 },
  ...PREGUNTAS.map((p) => ({ titulo: p.l, campo: p.k, ancho: 20 })),
  { titulo: 'Índice de satisfacción (%)', campo: 'indice', tipo: 'numero', ancho: 14 },
  { titulo: '¿Recomendaría la empresa?', campo: 'recomienda', ancho: 14 },
  { titulo: 'Lo que más valoró', campo: 'valoracion_principal', ancho: 40 },
  { titulo: 'Aspectos a mejorar', campo: 'aspectos_mejorar', ancho: 40 },
  { titulo: 'Comentarios', campo: 'comentarios_adicionales', ancho: 40 },
  { titulo: 'Documento', campo: 'url_pdf', ancho: 40 },
];

const filaReporte = (r) => ({
  ...r,
  fecha: r.fecha_entrevista || r.fecha_registro,
  estado: r.completada ? 'Diligenciada' : 'Pendiente',
  indice: r.completada ? indiceSatisfaccion(r) : null,
  recomienda: r.recomienda_empresa == null ? '' : (r.recomienda_empresa ? 'Sí' : 'No'),
});

router.post('/api/entrevistas-retiro/reporte', async (req, res) => {
  try {
    const a = await acceso(req);
    if (!a) return res.status(403).json({ ok: false, error: 'No tienes acceso a Entrevistas de Retiro.' });
    if (!(await puedeDescargarEntrevistas(a.rol))) {
      return res.status(403).json({ ok: false, error: 'Tu rol no puede descargar el reporte de entrevistas de retiro.' });
    }
    const body = req.body || {};
    const formato = String(body.formato || '').toLowerCase();
    if (!['xlsx', 'csv'].includes(formato)) return res.status(400).json({ ok: false, error: 'Formato inválido. Use Excel o CSV.' });
    const ids = body.todas ? null : [...new Set((Array.isArray(body.ids) ? body.ids : []).map((v) => String(v).trim()).filter(Boolean))];
    if (ids && !ids.length) return res.status(400).json({ ok: false, error: 'No hay entrevistas para descargar con estos filtros.' });

    const limites = await limitesReporteEntrevistas();
    const fmt = (n) => Number(n).toLocaleString('es-CO');
    if (ids && ids.length > limites.csv) {
      return res.status(400).json({ ok: false, error: `El reporte tiene ${fmt(ids.length)} filas y el máximo permitido es ${fmt(limites.csv)}. Aplique más filtros.` });
    }
    const filas = (await consultarEntrevistas(a, ids)).map(filaReporte);
    if (!filas.length) return res.status(400).json({ ok: false, error: 'No hay entrevistas para descargar con estos filtros.' });
    if (formato === 'xlsx' && filas.length > limites.excel) {
      return res.status(400).json({ ok: false, error: `El reporte tiene ${fmt(filas.length)} filas. En Excel se permiten hasta ${fmt(limites.excel)}; descárguelo en CSV.` });
    }
    if (filas.length > limites.csv) {
      return res.status(400).json({ ok: false, error: `El reporte tiene ${fmt(filas.length)} filas y el máximo permitido es ${fmt(limites.csv)}. Aplique más filtros.` });
    }

    const archivo = nombreArchivo(body.todas ? 'Entrevistas_Retiro' : 'Entrevistas_Retiro_filtradas', formato);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(archivo)}"; filename*=UTF-8''${encodeURIComponent(archivo)}`);
    if (formato === 'xlsx') {
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      return res.send(generarXlsx({ hoja: 'Entrevistas de Retiro', columnas: COLUMNAS_REPORTE, filas }));
    }
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.send(encabezadoCsv(COLUMNAS_REPORTE) + filas.map((f) => filaCsv(COLUMNAS_REPORTE, f)).join(''));
  } catch (err) {
    console.error('[entrevistas-retiro] reporte:', err);
    if (!res.headersSent) res.status(500).json({ ok: false, error: 'No se pudo generar el reporte.' });
    else res.end();
  }
});

// ── Regenerar el PDF de una entrevista diligenciada ─────────────────────────
router.post('/api/entrevistas-retiro/:idEvaluacion/regenerar', async (req, res) => {
  try {
    const a = await acceso(req);
    if (!a) return res.status(403).json({ ok: false, error: 'No tienes acceso a Entrevistas de Retiro.' });
    if (!(await puedeRegenerarEntrevistas(a.rol))) {
      return res.status(403).json({ ok: false, error: 'Tu rol no puede regenerar entrevistas de retiro.' });
    }
    const [rows] = await pool.execute(
      `SELECT e.id_vinculacion, e.completada, v.\`Operación\` AS operacion
         FROM Maestro_evaluacionretiro e JOIN \`Maestro_Vinculación\` v ON v.\`Id Vinculación\` = e.id_vinculacion
        WHERE e.id_evaluacion = ? LIMIT 1`,
      [req.params.idEvaluacion]
    );
    if (!rows.length) return res.status(404).json({ ok: false, error: 'Entrevista no encontrada.' });
    if (!a.sinFiltro && !a.operacionesFiltro.includes(rows[0].operacion)) {
      return res.status(403).json({ ok: false, error: 'La entrevista no está en tu alcance.' });
    }
    if (Number(rows[0].completada) !== 1) return res.status(400).json({ ok: false, error: 'La entrevista aún no ha sido diligenciada.' });
    const { regenerarEvaluacionRetiro } = require('./evaluacionretiro');
    const urlPdf = await regenerarEvaluacionRetiro(rows[0].id_vinculacion);
    res.json({ ok: true, urlPdf });
  } catch (err) {
    console.error('[entrevistas-retiro] regenerar:', err);
    res.status(500).json({ ok: false, error: 'No se pudo regenerar el documento.' });
  }
});

// ── Campana de nuevas entrevistas ───────────────────────────────────────────
router.get('/api/entrevistas-retiro/notificaciones', async (req, res) => {
  try {
    const a = await acceso(req);
    if (!a) return res.json({ notificaciones: [], totalNoLeidos: 0 });
    res.json(await obtenerNotificacionesUsuario(pool, { usuarioId: a.usuarioId, modulo: MODULO_NOTIF, limit: req.query.limit || 50 }));
  } catch (err) {
    console.error('[entrevistas-retiro] notificaciones:', err);
    res.status(500).json({ notificaciones: [], totalNoLeidos: 0 });
  }
});

router.post('/api/entrevistas-retiro/notificaciones/marcar-leidas', async (req, res) => {
  try {
    const a = await acceso(req);
    if (!a) return res.status(403).json({ ok: false });
    const { ids, todas } = req.body || {};
    res.json(todas
      ? await marcarTodasLeidas(pool, { usuarioId: a.usuarioId, modulo: MODULO_NOTIF })
      : await marcarNotificacionesLeidas(pool, { usuarioId: a.usuarioId, ids }));
  } catch (err) {
    console.error('[entrevistas-retiro] marcar leídas:', err);
    res.status(500).json({ ok: false });
  }
});

module.exports = router;
