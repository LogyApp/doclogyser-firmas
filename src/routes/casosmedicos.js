const express = require('express');
const multer = require('multer');
const pool = require('../services/db');
const { subirArchivoAptCasoMedico } = require('../services/storage');
const uploadApt = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok = /^(application\/pdf|image\/(jpeg|jpg|png|webp))$/i.test(file.mimetype || '');
    cb(ok ? null : new Error('Solo se permiten archivos PDF o imagen (JPG, PNG, WEBP)'), ok);
  },
});
const auditoria = require('../services/auditoria');
const metaCasoMedico = (id, motivo) => ({
  modulo: 'sst', seccion: 'Casos médicos', tabla: 'Maestro_casosmedicos', llave: 'id', registroId: id,
  referencia: (f) => f && (f.codigo_caso || f.identificacion), motivo,
});
const { computarAccesoSST } = require('./sst');
const { generarToken, validarToken } = require('../services/token');
const {
  construirDatosPlantillaCasoMedico,
  notificarActaCasoMedico,
  generarPdfActaCasoMedico,
} = require('../services/casosmedicos_actas');
const { rolPuedeSst, puedeProcesarRetiradosSst } = require('../services/configSst');
const matriz = require('../services/casosMedicosMatriz');

// Permisos de la pestaña en Config_Parametros (sst / Casos Medicos), ver configSst.js.
// Quien creó el caso siempre puede editarlo, eliminarlo y gestionar sus actas.
const SECCION_CM = 'Casos Medicos';

function esCreadorDe(registro, usuario) {
  const creador = String((registro && registro.usuario) || '').trim().toLowerCase();
  return !!creador && creador === String(usuario || '').trim().toLowerCase();
}

async function puedeEnCaso(acceso, usuario, registro, accion) {
  return esCreadorDe(registro, usuario) || rolPuedeSst(acceso.rol, SECCION_CM, accion);
}

// Alertas (vencimiento de recomendaciones y días sin seguimiento) recalculadas con la fecha de hoy
const { recalcularAlertasCasos } = require('../services/casosMedicosAlertas');

const router = express.Router();
const { requerirSesion } = require('../middleware/sesion');
router.use(requerirSesion());

function normalizarNombreColumna(nombre) {
  return String(nombre || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function citarIdentificador(nombre) {
  return `\`${String(nombre).replace(/`/g, '``')}\``;
}

// Columnas de Dynamic_Asistencia (cambian muy rara vez): en caché 10 minutos en vez de
// preguntarlas en cada carga.
let cacheColumnasAsistencia = null;
async function columnasAsistencia() {
  if (cacheColumnasAsistencia && Date.now() - cacheColumnasAsistencia.t < 10 * 60 * 1000) return cacheColumnasAsistencia.columnas;
  const [columnas] = await pool.query('SHOW COLUMNS FROM Dynamic_Asistencia');
  cacheColumnasAsistencia = { t: Date.now(), columnas };
  return columnas;
}

// Novedades de incapacidad (valores exactos: con LIKE '%Incapacidad%' se recorría toda la tabla)
const NOVEDADES_INCAPACIDAD = ['Incapacidad', 'Ausentismo Pendiente Incapacidad'];
// Margen de días alrededor del rango pedido, para que los periodos continuos que empiezan
// antes o terminan después del rango se vean completos (el listado agrupa por periodo).
const MARGEN_DIAS_INCAPACIDAD = 31;

function sumarDias(fechaISO, dias) {
  const d = new Date(`${fechaISO}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

router.get('/api/incapacidades', async (req, res) => {
  try {
    const { usuario, fechaDesde, fechaHasta } = req.query;
    if (!usuario) return res.status(400).json({ error: 'Parámetro ?usuario requerido' });

    const acceso = await computarAccesoSST(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado para el módulo SST' });

    const columnas = await columnasAsistencia();
    const encontrarColumna = (...nombres) => {
      const buscados = nombres.map(normalizarNombreColumna);
      const columna = columnas.find(c => buscados.includes(normalizarNombreColumna(c.Field)));
      return columna ? columna.Field : null;
    };

    const eventoCol = encontrarColumna('Evento', 'Novedad');
    const operacionCol = encontrarColumna('Operación', 'Operacion', 'Origen');
    const regionalCol = encontrarColumna('Regional');
    const fechaCol = encontrarColumna('Día', 'Dia', 'Fecha');
    const trabajadorCol = encontrarColumna('Trabajador', 'Nombre');
    const identificacionCol = encontrarColumna('Cédula', 'Cedula', 'Identificación', 'Identificacion');
    const diagnosticoCol = encontrarColumna('Cod Diagnostico', 'Código Diagnóstico', 'Codigo Diagnostico');
    const urlCol = encontrarColumna('Url Incapacidad');

    if (!eventoCol || !urlCol) {
      return res.status(500).json({ error: 'Dynamic_Asistencia no contiene las columnas Evento y Url Incapacidad requeridas' });
    }
    if (!acceso.sinFiltro && (!operacionCol || !acceso.operacionesFiltro.length)) return res.json([]);

    const opExpr = operacionCol ? `da.${citarIdentificador(operacionCol)}` : 'NULL';
    const regionalExpr = regionalCol
      ? `COALESCE(da.${citarIdentificador(regionalCol)}, mo.REGIONAL)`
      : (operacionCol ? 'mo.REGIONAL' : 'NULL');
    const joins = operacionCol
      ? `LEFT JOIN Maestro_Operaciones mo ON mo.OPERACIÓN = da.${citarIdentificador(operacionCol)}`
      : '';
    const where = [`da.${citarIdentificador(eventoCol)} IN (${NOVEDADES_INCAPACIDAD.map(() => '?').join(',')})`];
    const params = [...NOVEDADES_INCAPACIDAD];

    // Rango de fechas (la pestaña abre con el mes actual), con margen para ver periodos completos
    const esFecha = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
    if (fechaCol && esFecha(fechaDesde)) {
      where.push(`da.${citarIdentificador(fechaCol)} >= ?`);
      params.push(sumarDias(fechaDesde, -MARGEN_DIAS_INCAPACIDAD));
    }
    if (fechaCol && esFecha(fechaHasta)) {
      where.push(`da.${citarIdentificador(fechaCol)} < ?`);
      params.push(sumarDias(fechaHasta, MARGEN_DIAS_INCAPACIDAD + 1));
    }

    if (!acceso.sinFiltro) {
      where.push(`da.${citarIdentificador(operacionCol)} IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
      params.push(...acceso.operacionesFiltro);
    }

    const [rows] = await pool.execute(`
      SELECT DISTINCT
        ${fechaCol ? `da.${citarIdentificador(fechaCol)}` : 'NULL'} AS sst_fecha,
        ${trabajadorCol ? `da.${citarIdentificador(trabajadorCol)}` : 'NULL'} AS sst_trabajador,
        ${identificacionCol ? `da.${citarIdentificador(identificacionCol)}` : 'NULL'} AS sst_identificacion,
        ${regionalExpr} AS sst_regional,
        ${opExpr} AS sst_operacion,
        da.${citarIdentificador(eventoCol)} AS sst_evento,
        ${diagnosticoCol ? `da.${citarIdentificador(diagnosticoCol)}` : 'NULL'} AS sst_cod_diagnostico,
        da.${citarIdentificador(urlCol)} AS sst_url
      FROM Dynamic_Asistencia da
      ${joins}
      WHERE ${where.join(' AND ')}
      ${fechaCol ? `ORDER BY da.${citarIdentificador(fechaCol)} DESC` : ''}
    `, params);

    res.json(rows);
  } catch (err) {
    console.error('[casosmedicos] Error en /api/incapacidades:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: GET /api/trabajadores-casos
// Devuelve trabajadores que tienen casos médicos, con métricas agrupadas
// ══════════════════════════════════════════════════════════════
router.get('/api/trabajadores-casos', async (req, res) => {
  try {
    await recalcularAlertasCasos();
    const { usuario, trabajador, regional, operacion, estado, prioridad, tipoCaso, fechaDesde, fechaHasta } = req.query;

    if (!usuario) {
      return res.status(400).json({ error: 'Parámetro ?usuario requerido' });
    }

    const acceso = await computarAccesoSST(usuario);
    if (!acceso) {
      return res.status(403).json({ error: 'Usuario no autorizado para el módulo SST' });
    }

    // Condiciones de filtrado sobre casos
    const caseConds = ['cm.deleted_at IS NULL'];
    const caseParams = [];

    if (estado) {
      if (estado === 'ABIERTO' || estado === '1') {
        caseConds.push('cm.estado_general_id = 1');
      } else if (estado === 'CERRADO' || estado === '2' || estado === 'Cerrado') {
        caseConds.push('cm.estado_general_id = 2');
      } else {
        caseConds.push('COALESCE(cm.estado_caso, IF(cm.estado_general_id = 2, \'Cerrado\', \'Activo\')) = ?');
        caseParams.push(estado);
      }
    }

    if (prioridad) {
      caseConds.push('cm.prioridad_id = ?');
      caseParams.push(prioridad);
    }

    if (tipoCaso) {
      caseConds.push('cm.tipo_caso_id = ?');
      caseParams.push(tipoCaso);
    }

    if (fechaDesde) {
      caseConds.push('cm.fecha_registro >= ?');
      caseParams.push(`${fechaDesde} 00:00:00`);
    }

    if (fechaHasta) {
      caseConds.push('cm.fecha_registro <= ?');
      caseParams.push(`${fechaHasta} 23:59:59`);
    }

    const caseWhere = caseConds.length ? `WHERE ${caseConds.join(' AND ')}` : '';

    // Subconsulta agrupada de casos por trabajador
    const subquery = `
      SELECT
        cm.identificacion,
        COUNT(cm.id) AS total_casos,
        SUM(CASE WHEN cm.estado_general_id = 1 THEN 1 ELSE 0 END) AS casos_abiertos,
        SUM(CASE WHEN cm.estado_general_id = 2 THEN 1 ELSE 0 END) AS casos_cerrados,
        MIN(cm.prioridad_id) AS min_prioridad_id,
        MAX(cm.fecha_registro) AS max_fecha_caso,
        MAX(cm.ultimo_seguimiento) AS max_ultimo_seguimiento,
        SUBSTRING_INDEX(GROUP_CONCAT(cm.regional_id ORDER BY cm.id DESC SEPARATOR '||'), '||', 1) AS ultima_regional,
        SUBSTRING_INDEX(GROUP_CONCAT(COALESCE(cm.operacion, '') ORDER BY cm.id DESC SEPARATOR '||'), '||', 1) AS ultima_operacion,
        SUBSTRING_INDEX(GROUP_CONCAT(COALESCE(cm.diagnostico, '') ORDER BY cm.id DESC SEPARATOR '||'), '||', 1) AS ultimo_diagnostico_cod,
        SUBSTRING_INDEX(GROUP_CONCAT(COALESCE(cm.tipo_evento_id, '') ORDER BY cm.id DESC SEPARATOR '||'), '||', 1) AS ultimo_tipo_evento_id,
        SUBSTRING_INDEX(GROUP_CONCAT(COALESCE(cm.estado_caso, IF(cm.estado_general_id = 2, 'Cerrado', 'Activo')) ORDER BY cm.id DESC SEPARATOR '||'), '||', 1) AS ultimo_estado_caso,
        SUBSTRING_INDEX(GROUP_CONCAT(COALESCE(cm.estado_laboral, '') ORDER BY cm.id DESC SEPARATOR '||'), '||', 1) AS ultimo_estado_laboral,
        MAX(COALESCE(cm.dias_incapacidad, 0)) AS max_dias_incapacidad
      FROM Maestro_casosmedicos cm
      ${caseWhere}
      GROUP BY cm.identificacion
    `;

    // Consulta principal uniendo con datos de vinculación y segmentación
    const outerConds = [];
    const outerParams = [...caseParams];

    // Control de roles de acceso
    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro.length) {
        return res.json([]);
      }
      const ph = acceso.operacionesFiltro.map(() => '?').join(',');
      outerConds.push(`(COALESCE(v.Operación, s.Operación, c.ultima_operacion) IN (${ph}))`);
      outerParams.push(...acceso.operacionesFiltro);
    }

    // Filtros de usuario en la UI
    if (trabajador) {
      outerConds.push('(c.identificacion LIKE ? OR v.Trabajador LIKE ? OR s.Trabajador LIKE ?)');
      const trWildcard = `%${trabajador.toUpperCase()}%`;
      outerParams.push(trWildcard, trWildcard, trWildcard);
    }

    if (regional) {
      outerConds.push('COALESCE(v.Regional, c.ultima_regional) = ?');
      outerParams.push(regional);
    }

    if (operacion) {
      outerConds.push('COALESCE(v.Operación, s.Operación, c.ultima_operacion) = ?');
      outerParams.push(operacion);
    }

    const outerWhere = outerConds.length ? `WHERE ${outerConds.join(' AND ')}` : '';

    const sql = `
      SELECT
        c.identificacion,
        c.total_casos,
        c.casos_abiertos,
        c.casos_cerrados,
        c.min_prioridad_id,
        c.max_fecha_caso,
        c.max_ultimo_seguimiento,
        c.ultimo_diagnostico_cod,
        c.ultimo_tipo_evento_id,
        c.ultimo_estado_caso,
        c.ultimo_estado_laboral,
        c.max_dias_incapacidad,
        COALESCE(v.Trabajador, s.Trabajador, c.identificacion) AS nombre_trabajador,
        COALESCE(v.Cargo, '—') AS cargo,
        COALESCE(v.Regional, c.ultima_regional) AS regional,
        COALESCE(v.Operación, s.Operación, c.ultima_operacion) AS operacion,
        COALESCE(v.Estado, s.Estado, 'Activo') AS estado_trabajador,
        v.Fecha_Ingreso AS fecha_ingreso,
        p.nombre AS prioridad_nombre,
        te.nombre AS ultimo_evento_nombre,
        diag.Descripción AS ultimo_diagnostico_desc
      FROM (${subquery}) c
      LEFT JOIN (
        SELECT Identificación, Trabajador, Cargo, Regional, \`Operación\`, Estado, \`Fecha de Ingreso\` AS Fecha_Ingreso,
               ROW_NUMBER() OVER(PARTITION BY Identificación ORDER BY \`Fecha de Ingreso\` DESC) as rn
        FROM \`Maestro_Vinculación\`
      ) v ON c.identificacion = v.Identificación AND v.rn = 1
      LEFT JOIN \`Maestro_Segmentación\` s ON c.identificacion = s.Identificación
      LEFT JOIN Config_Prioridad p ON c.min_prioridad_id = p.id
      LEFT JOIN Config_Tipo_Evento te ON c.ultimo_tipo_evento_id = te.id
      LEFT JOIN Config_Diagnostico diag ON c.ultimo_diagnostico_cod = diag.Cod
      ${outerWhere}
      ORDER BY c.max_fecha_caso DESC
    `;

    const [rows] = await pool.execute(sql, outerParams);
    res.json(rows);
  } catch (err) {
    console.error('[casosmedicos] Error en /api/trabajadores-casos:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: GET /api/conteos-filtros
// Conteos dinámicos para los dropdowns de Regional y Operación
// ══════════════════════════════════════════════════════════════
router.get('/api/conteos-filtros', async (req, res) => {
  try {
    await recalcularAlertasCasos();
    const { usuario, trabajador, regional, operacion, estado, prioridad, tipoCaso } = req.query;

    if (!usuario) {
      return res.status(400).json({ error: 'Parámetro ?usuario requerido' });
    }

    const acceso = await computarAccesoSST(usuario);
    if (!acceso) {
      return res.status(403).json({ error: 'Usuario no autorizado' });
    }

    // Base condiciones sobre Maestro_casosmedicos
    const baseConds = ['cm.deleted_at IS NULL'];
    const baseParams = [];

    if (estado) {
      if (estado === 'ABIERTO' || estado === '1') {
        baseConds.push('cm.estado_general_id = 1');
      } else if (estado === 'CERRADO' || estado === '2' || estado === 'Cerrado') {
        baseConds.push('cm.estado_general_id = 2');
      } else {
        baseConds.push('COALESCE(cm.estado_caso, IF(cm.estado_general_id = 2, \'Cerrado\', \'Activo\')) = ?');
        baseParams.push(estado);
      }
    }

    if (prioridad) {
      baseConds.push('cm.prioridad_id = ?');
      baseParams.push(prioridad);
    }

    if (tipoCaso) {
      baseConds.push('cm.tipo_caso_id = ?');
      baseParams.push(tipoCaso);
    }

    // Filtros de rol
    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro.length) {
        return res.json({ regionales: {}, operaciones: {}, estados: { abiertos: 0, cerrados: 0 } });
      }
      const ph = acceso.operacionesFiltro.map(() => '?').join(',');
      baseConds.push(`(COALESCE(cm.operacion, v.Operación, s.Operación) IN (${ph}))`);
      baseParams.push(...acceso.operacionesFiltro);
    }

    // Filtro trabajador compartido
    if (trabajador) {
      baseConds.push('(cm.identificacion LIKE ? OR v.Trabajador LIKE ? OR s.Trabajador LIKE ?)');
      const trWildcard = `%${trabajador.toUpperCase()}%`;
      baseParams.push(trWildcard, trWildcard, trWildcard);
    }

    // 1. Conteo por Regional (aplica operacion si está seleccionada, pero no regional)
    const regConds = [...baseConds];
    const regParams = [...baseParams];
    if (operacion) {
      regConds.push('COALESCE(cm.operacion, v.Operación, s.Operación) = ?');
      regParams.push(operacion);
    }
    const regWhere = regConds.length ? `WHERE ${regConds.join(' AND ')}` : '';

    const [regRows] = await pool.execute(`
      SELECT Regional, COUNT(DISTINCT identificacion) AS total
      FROM (
        SELECT cm.identificacion, COALESCE(v.Regional, cm.regional_id) AS Regional
        FROM Maestro_casosmedicos cm
        LEFT JOIN (
          SELECT Identificación, Trabajador, Regional, \`Operación\`, \`Fecha de Ingreso\`,
                 ROW_NUMBER() OVER(PARTITION BY Identificación ORDER BY \`Fecha de Ingreso\` DESC) as rn
          FROM \`Maestro_Vinculación\`
        ) v ON cm.identificacion = v.Identificación AND v.rn = 1
        LEFT JOIN \`Maestro_Segmentación\` s ON cm.identificacion = s.Identificación
        ${regWhere}
      ) t
      WHERE Regional IS NOT NULL AND Regional != ''
      GROUP BY Regional
    `, regParams);

    // 2. Conteo por Operación (aplica regional si está seleccionada, pero no operacion)
    const opConds = [...baseConds];
    const opParams = [...baseParams];
    if (regional) {
      opConds.push('COALESCE(v.Regional, cm.regional_id) = ?');
      opParams.push(regional);
    }
    const opWhere = opConds.length ? `WHERE ${opConds.join(' AND ')}` : '';

    const [opRows] = await pool.execute(`
      SELECT Operacion, COUNT(DISTINCT identificacion) AS total
      FROM (
        SELECT cm.identificacion, COALESCE(cm.operacion, v.Operación, s.Operación) AS Operacion
        FROM Maestro_casosmedicos cm
        LEFT JOIN (
          SELECT Identificación, Trabajador, Regional, \`Operación\`, \`Fecha de Ingreso\`,
                 ROW_NUMBER() OVER(PARTITION BY Identificación ORDER BY \`Fecha de Ingreso\` DESC) as rn
          FROM \`Maestro_Vinculación\`
        ) v ON cm.identificacion = v.Identificación AND v.rn = 1
        LEFT JOIN \`Maestro_Segmentación\` s ON cm.identificacion = s.Identificación
        ${opWhere}
      ) t
      WHERE Operacion IS NOT NULL AND Operacion != ''
      GROUP BY Operacion
    `, opParams);

    // 3. Conteo de Estados Abierto vs Cerrado
    const [estRows] = await pool.execute(`
      SELECT
        SUM(CASE WHEN cm.estado_general_id = 1 THEN 1 ELSE 0 END) AS abiertos,
        SUM(CASE WHEN cm.estado_general_id = 2 THEN 1 ELSE 0 END) AS cerrados
      FROM Maestro_casosmedicos cm
      LEFT JOIN (
        SELECT Identificación, Trabajador, Regional, \`Operación\`, \`Fecha de Ingreso\`,
               ROW_NUMBER() OVER(PARTITION BY Identificación ORDER BY \`Fecha de Ingreso\` DESC) as rn
        FROM \`Maestro_Vinculación\`
      ) v ON cm.identificacion = v.Identificación AND v.rn = 1
      LEFT JOIN \`Maestro_Segmentación\` s ON cm.identificacion = s.Identificación
      ${regWhere}
    `, regParams);

    const regionales = {};
    regRows.forEach(r => {
      if (r.Regional) regionales[r.Regional] = r.total;
    });

    const operaciones = {};
    opRows.forEach(o => {
      if (o.Operacion) operaciones[o.Operacion] = o.total;
    });

    const estados = {
      abiertos: (estRows[0] && Number(estRows[0].abiertos)) || 0,
      cerrados: (estRows[0] && Number(estRows[0].cerrados)) || 0
    };

    res.json({ regionales, operaciones, estados });
  } catch (err) {
    console.error('[casosmedicos] Error en /api/conteos-filtros:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: GET /api/casos-trabajador/:identificacion
// Devuelve todos los casos médicos individuales de un colaborador
// ══════════════════════════════════════════════════════════════
router.get('/api/casos-trabajador/:identificacion', async (req, res) => {
  try {
    await recalcularAlertasCasos();
    const { identificacion } = req.params;
    if (!identificacion) {
      return res.status(400).json({ error: 'Cédula requerida' });
    }

    const sql = `
      SELECT
        cm.*,
        tc.nombre AS tipo_caso_nombre,
        eg.nombre AS estado_general_nombre,
        pr.nombre AS prioridad_nombre,
        te.nombre AS tipo_evento_nombre,
        tat.nombre AS tipo_accidente_transito_nombre,
        sn.nombre AS es_continuacion_nombre,
        diag.Descripción AS diagnostico_desc,
        u.Nombre AS usuario_nombre,
        padre.codigo_caso AS caso_anterior_codigo
      FROM Maestro_casosmedicos cm
      LEFT JOIN Config_Tipo_Caso tc ON cm.tipo_caso_id = tc.id
      LEFT JOIN Config_Estado_General eg ON cm.estado_general_id = eg.id
      LEFT JOIN Config_Prioridad pr ON cm.prioridad_id = pr.id
      LEFT JOIN Config_Tipo_Evento te ON cm.tipo_evento_id = te.id
      LEFT JOIN Config_Tipo_Accidente_Transito tat ON cm.tipo_accidente_transito_id = tat.id
      LEFT JOIN Config_Si_No sn ON cm.es_continuacion = sn.id
      LEFT JOIN Config_Diagnostico diag ON cm.diagnostico = diag.Cod
      LEFT JOIN Maestro_Usuarios u ON cm.usuario = u.ID
      LEFT JOIN Maestro_casosmedicos padre ON cm.caso_anterior_id = padre.id
      WHERE cm.identificacion = ? AND cm.deleted_at IS NULL
      ORDER BY cm.id DESC
    `;

    const [rows] = await pool.execute(sql, [identificacion]);

    // Anidar bitácoras asociadas a cada caso médico
    if (rows.length > 0) {
      const caseIds = rows.map(r => r.id);
      const ph = caseIds.map(() => '?').join(',');
      const [bitacoras] = await pool.execute(`
        SELECT
          b.idbitacora,
          b.idcaso,
          b.fecha_seguimiento,
          COALESCE(tc.tipo, b.tipo_contacto) AS tipo_contacto,
          b.tipo_contacto AS tipo_contacto_id,
          b.seguimiento_objetivo,
          b.compromiso_accion,
          b.fecha_compromiso,
          COALESCE(cr.resultado, b.resultado) AS resultado,
          b.resultado AS resultado_id,
          b.actividad_actual, b.responsable, b.responsable_compromiso, b.cumplido, b.fecha_cumplimiento, b.evidencia, b.proxima_gestion,
          b.usuario,
          b.fecha_registro,
          u.Nombre AS usuario_nombre
        FROM Maestro_bitacora_cmedicos b
        LEFT JOIN Config_Tipo_Contacto tc ON tc.id = CAST(b.tipo_contacto AS UNSIGNED)
        LEFT JOIN Config_Resultados cr ON cr.id = CAST(b.resultado AS UNSIGNED)
        LEFT JOIN Maestro_Usuarios u ON b.usuario = u.ID
        WHERE b.idcaso IN (${ph})
        ORDER BY b.fecha_seguimiento DESC, b.idbitacora DESC
      `, caseIds);

      const bitacorasMap = {};
      bitacoras.forEach(b => {
        if (!bitacorasMap[b.idcaso]) bitacorasMap[b.idcaso] = [];
        bitacorasMap[b.idcaso].push(b);
      });

      const [revs] = await pool.query(
        `SELECT idcaso, tipo_revision, MAX(fecha_revision) AS ultima
         FROM Maestro_cm_revisiones WHERE idcaso IN (?) AND deleted_at IS NULL
         GROUP BY idcaso, tipo_revision`, [caseIds]);
      const [comps] = await pool.query(
        `SELECT c.id, c.idcaso, c.fecha_inicial, c.fecha_vigente, c.fecha_cumplimiento,
                (SELECT COUNT(*) FROM Maestro_cm_reprogramaciones r WHERE r.idcompromiso = c.id) AS n_reprogramaciones
         FROM Maestro_cm_compromisos c WHERE c.idcaso IN (?) AND c.deleted_at IS NULL`, [caseIds]);
      const revMap = {};
      revs.forEach(rv => {
        if (!revMap[rv.idcaso]) revMap[rv.idcaso] = {};
        const t = String(rv.tipo_revision || '').toLowerCase();
        if (t.includes('quincenal')) revMap[rv.idcaso].quincenal = rv.ultima ? new Date(rv.ultima).toISOString().slice(0, 10) : null;
        else if (t.includes('comit') || t.includes('mensual')) revMap[rv.idcaso].mensual = rv.ultima ? new Date(rv.ultima).toISOString().slice(0, 10) : null;
      });
      const compMap = {};
      comps.forEach(cp => { (compMap[cp.idcaso] ||= []).push(cp); });

      rows.forEach(r => {
        r.bitacoras = bitacorasMap[r.id] || [];
        r.total_bitacoras = r.bitacoras.length;
        r.eval_matriz = matriz.evaluarCasoMatriz(r, {
          ultRevQuincenal: (revMap[r.id] || {}).quincenal || null,
          ultComiteMensual: (revMap[r.id] || {}).mensual || null,
          compromisos: compMap[r.id] || [],
        });
      });
    }

    res.json(rows);
  } catch (err) {
    console.error('[casosmedicos] Error en /api/casos-trabajador:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: GET /api/catalogos
// Devuelve los catálogos requeridos para el formulario de casos y bitácoras
// ══════════════════════════════════════════════════════════════
router.get('/api/catalogos', async (req, res) => {
  try {
    const [tiposCaso] = await pool.execute('SELECT id, nombre FROM Config_Tipo_Caso ORDER BY id');
    const [estados] = await pool.execute('SELECT id, nombre FROM Config_Estado_General ORDER BY id');
    const [prioridades] = await pool.execute('SELECT id, nombre FROM Config_Prioridad ORDER BY id');
    const [tiposEvento] = await pool.execute('SELECT id, nombre FROM Config_Tipo_Evento ORDER BY id');
    const [accidentesTransito] = await pool.execute('SELECT id, nombre FROM Config_Tipo_Accidente_Transito ORDER BY id');
    const [siNo] = await pool.execute('SELECT id, nombre, etiqueta FROM Config_Si_No ORDER BY id');
    const [regionales] = await pool.execute('SELECT Regional FROM Config_Regionales ORDER BY Regional');
    const [eps] = await pool.execute('SELECT EPS FROM Config_EPS ORDER BY EPS');
    const [afp] = await pool.execute('SELECT `Fondo de Pensión` AS Fondo FROM `Config_Pensión` ORDER BY `Fondo de Pensión`');
    const [tiposContacto] = await pool.execute('SELECT id, tipo FROM Config_Tipo_Contacto ORDER BY id');
    const [resultadosBitacora] = await pool.execute('SELECT id, resultado FROM Config_Resultados ORDER BY id');

    const listasCfg = await matriz.listas();
    const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
    // Filtrar y ordenar Tipo de Evento y Tipo de Gestión según las listas de Config_Parametros (SST-F-054)
    const mapEventoAlias = { 'accidente de trabajo': 'accidente laboral' };
    const tiposEventoFiltrados = (listasCfg.tipo_evento || []).map(etq => {
      const k = norm(etq);
      const match = tiposEvento.find(te => norm(te.nombre) === k || norm(te.nombre) === mapEventoAlias[k]);
      return match ? { id: match.id, nombre: etq } : null;
    }).filter(Boolean);
    const tiposContactoFiltrados = (listasCfg.tipo_gestion || []).map(etq => {
      const k = norm(etq);
      const match = tiposContacto.find(tc => norm(tc.tipo) === k || (k === 'inspeccion puesto' && norm(tc.tipo) === 'inspeccion de puesto'));
      return match ? { id: match.id, tipo: etq } : null;
    }).filter(Boolean);

    res.json({
      // Campos y registros de la matriz de casos médicos (services/casosMedicosMatriz.js)
      listas: listasCfg,
      matriz: matriz.definicionPantalla(),
      tiposCaso,
      estados,
      prioridades,
      tiposEvento: tiposEventoFiltrados.length ? tiposEventoFiltrados : tiposEvento,
      tiposEventoTodos: tiposEvento,
      accidentesTransito,
      siNo,
      regionales: regionales.map(r => r.Regional),
      eps: eps.map(e => e.EPS),
      afp: afp.map(a => a.Fondo),
      tiposContacto: tiposContactoFiltrados.length ? tiposContactoFiltrados : tiposContacto,
      tiposContactoTodos: tiposContacto,
      resultadosBitacora
    });
  } catch (err) {
    console.error('[casosmedicos] Error en /api/catalogos:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: GET /api/diagnosticos
// Búsqueda autocompletable de diagnósticos CIE-10
// ══════════════════════════════════════════════════════════════
router.get('/api/diagnosticos', async (req, res) => {
  try {
    const { q } = req.query;
    if (!q || q.trim().length < 2) {
      return res.json([]);
    }

    const term = `%${q.trim().toUpperCase()}%`;
    const [rows] = await pool.execute(
      'SELECT Cod, `Descripción` AS Descripcion FROM Config_Diagnostico WHERE Cod LIKE ? OR `Descripción` LIKE ? LIMIT 25',
      [term, term]
    );

    res.json(rows);
  } catch (err) {
    console.error('[casosmedicos] Error en /api/diagnosticos:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: GET /api/trabajador-info/:identificacion
// Autocompletado de datos del trabajador para el formulario
// ══════════════════════════════════════════════════════════════
router.get('/api/trabajador-info/:identificacion', async (req, res) => {
  try {
    const { identificacion } = req.params;
    if (!identificacion) {
      return res.status(400).json({ error: 'Cédula requerida' });
    }

    const [vRows] = await pool.execute(
      `SELECT Identificación, Trabajador, Cargo, Regional, \`Operación\`, Estado, \`Fecha de Ingreso\` AS Fecha_Ingreso
       FROM \`Maestro_Vinculación\`
       WHERE Identificación = ?
       ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1`,
      [identificacion]
    );

    const [sRows] = await pool.execute(
      `SELECT Identificación, Trabajador, \`Fecha Nacimiento\` AS Fecha_Nacimiento, EPS, Pensión, Celular, Email, \`Operación\`
       FROM \`Maestro_Segmentación\`
       WHERE Identificación = ?
       LIMIT 1`,
      [identificacion]
    );

    if (!vRows.length && !sRows.length) {
      return res.status(404).json({ error: 'Trabajador no encontrado' });
    }

    const vin = vRows[0] || {};
    const seg = sRows[0] || {};

    const fechaIngresoStr = vin.Fecha_Ingreso ? new Date(vin.Fecha_Ingreso).toISOString().slice(0, 10) : null;
    const fechaNacimientoStr = seg.Fecha_Nacimiento ? new Date(seg.Fecha_Nacimiento).toISOString().slice(0, 10) : null;

    // Calcular antigüedad en años
    let anosEmpresa = 0;
    if (fechaIngresoStr) {
      const fi = new Date(fechaIngresoStr);
      const hoy = new Date();
      anosEmpresa = Math.max(0, Math.floor((hoy - fi) / (1000 * 60 * 60 * 24 * 365.25)));
    }

    // Calcular edad
    let edad = 0;
    if (fechaNacimientoStr) {
      const fn = new Date(fechaNacimientoStr);
      const hoy = new Date();
      edad = Math.max(0, Math.floor((hoy - fn) / (1000 * 60 * 60 * 24 * 365.25)));
    }

    // Obtener casos previos del trabajador para selección de caso anterior
    const [casosPrevios] = await pool.execute(
      'SELECT id, codigo_caso, fecha_inicio, diagnostico FROM Maestro_casosmedicos WHERE identificacion = ? AND deleted_at IS NULL ORDER BY id DESC',
      [identificacion]
    );

    // 1) Área desde Config_Cargo_Laboral (`Grupo Nomina`) según el cargo del trabajador
    let area = '';
    if (vin.Cargo) {
      const [cgRows] = await pool.execute(
        'SELECT `Grupo Nomina` AS grupo FROM Config_Cargo_Laboral WHERE UPPER(TRIM(Cargo)) = UPPER(TRIM(?)) LIMIT 1',
        [vin.Cargo]
      );
      if (cgRows.length && cgRows[0].grupo) area = String(cgRows[0].grupo).trim();
    }

    // 2) Jefe inmediato sugerido según la operación (Coordinador) o regional (CoordinadorR), como en Averías
    const opTrab = vin['Operación'] || seg['Operación'] || '';
    const regTrab = vin.Regional || '';
    let jefeInmediato = '';
    let jefeEmail = '';
    const limpiarNomCol = (colab, nom) => {
      const s = String(colab || '').trim();
      if (s.includes(' ** ')) return s.split(' ** ').slice(1).join(' ** ').trim();
      return s || String(nom || '').trim();
    };
    if (opTrab) {
      const [cRows] = await pool.execute(
        "SELECT Nombre, Colaborador, Email FROM Maestro_Usuarios WHERE Rol = 'Coordinador' AND `Operación` = ? ORDER BY Nombre LIMIT 1",
        [opTrab]
      );
      if (cRows.length) {
        jefeInmediato = limpiarNomCol(cRows[0].Colaborador, cRows[0].Nombre);
        jefeEmail = String(cRows[0].Email || '').trim();
      }
    }
    if (!jefeInmediato && regTrab) {
      const [crRows] = await pool.execute(
        "SELECT Nombre, Colaborador, Email FROM Maestro_Usuarios WHERE Rol = 'CoordinadorR' AND Regional = ? ORDER BY Nombre LIMIT 1",
        [regTrab]
      );
      if (crRows.length) {
        jefeInmediato = limpiarNomCol(crRows[0].Colaborador, crRows[0].Nombre);
        jefeEmail = String(crRows[0].Email || '').trim();
      }
    }

    res.json({
      identificacion,
      nombre: vin.Trabajador || seg.Trabajador || '—',
      cargo: vin.Cargo || '—',
      area,
      jefeInmediato,
      jefeEmail,
      regional: regTrab,
      operacion: opTrab,
      estado: vin.Estado || 'Activo',
      fechaIngreso: fechaIngresoStr,
      anosEmpresa,
      fechaNacimiento: fechaNacimientoStr,
      edad,
      eps: seg.EPS || '',
      afp: seg.Pensión || '',
      celular: seg.Celular || '',
      email: seg.Email || '',
      casosPrevios
    });
  } catch (err) {
    console.error('[casosmedicos] Error en /api/trabajador-info:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: GET /api/search-trabajadores
// Autocompletado general para buscar cualquier trabajador
// ══════════════════════════════════════════════════════════════
router.get('/api/search-trabajadores', async (req, res) => {
  try {
    const { q } = req.query;
    if (!q || q.trim().length < 2) {
      return res.json([]);
    }

    const term = `%${q.trim().toUpperCase()}%`;
    const [rows] = await pool.execute(
      `SELECT DISTINCT Identificación AS identificacion, Trabajador AS trabajador
       FROM \`Maestro_Segmentación\`
       WHERE Trabajador LIKE ? OR Identificación LIKE ?
       LIMIT 20`,
      [term, term]
    );

    res.json(rows);
  } catch (err) {
    console.error('[casosmedicos] Error en /api/search-trabajadores:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: POST /api/crear
// Registra un nuevo caso médico en Maestro_casosmedicos
// ══════════════════════════════════════════════════════════════
router.post('/api/crear', async (req, res) => {
  try {
    const {
      usuario,
      identificacion,
      tipo_caso_id,
      estado_general_id,
      prioridad_id,
      es_continuacion,
      caso_anterior_id,
      regional_id,
      operacion,
      fecha_ingreso,
      numero_anos_empresa,
      fecha_nacimiento,
      edad,
      eps_id,
      afp_id,
      diagnostico,
      tipo_evento_id,
      tipo_accidente_transito_id,
      fecha_evento,
      dias_incapacidad,
      pcl_porcentaje,
      recomendaciones,
      fecha_inicio,
      fecha_fin,
      actividad_actual,
      historial_anterior,
      responsable_sst,
      responsable_operacion,
      proxima_accion,
      fecha_compromiso,
      ultimo_seguimiento,
      estado_gestion,
      fecha_cierre,
      motivo_cierre
    } = req.body;

    if (!usuario) {
      return res.status(400).json({ error: 'Parámetro usuario requerido' });
    }

    const acceso = await computarAccesoSST(usuario);
    if (!acceso) {
      return res.status(403).json({ error: 'Usuario no autorizado en el módulo SST' });
    }

    if (!(await rolPuedeSst(acceso.rol, SECCION_CM, 'crear'))) {
      return res.status(403).json({ error: `El rol '${acceso.rol}' no tiene permisos para crear casos médicos.` });
    }

    if (!identificacion) {
      return res.status(400).json({ error: 'La identificación del trabajador es obligatoria' });
    }
    if (!tipo_evento_id) {
      return res.status(400).json({ error: 'El tipo de evento es obligatorio' });
    }
    if (!regional_id) {
      return res.status(400).json({ error: 'La regional es obligatoria' });
    }
    if (!fecha_ingreso) {
      return res.status(400).json({ error: 'La fecha de ingreso es obligatoria' });
    }
    // Diagnóstico CIE-10, Tipo de Caso y Prioridad son opcionales (alineado con matriz SST-F-054)
    const tipoCasoIdFinal = tipo_caso_id || 1;
    const prioridadIdFinal = prioridad_id || 3;

    // Regla de validación fecha_fin >= fecha_inicio
    if (fecha_inicio && fecha_fin) {
      if (new Date(fecha_fin) < new Date(fecha_inicio)) {
        return res.status(400).json({ error: 'La fecha de fin no puede ser anterior a la fecha de inicio' });
      }
    }

    // Generar consecutivo correlativo CM-XXXX
    const [maxCodeRows] = await pool.execute(`
      SELECT codigo_caso FROM Maestro_casosmedicos
      WHERE codigo_caso REGEXP '^CM-[0-9]+$'
      ORDER BY id DESC LIMIT 1
    `);

    let nextNum = 1;
    if (maxCodeRows.length && maxCodeRows[0].codigo_caso) {
      const match = maxCodeRows[0].codigo_caso.match(/^CM-(\d+)$/);
      if (match) {
        nextNum = parseInt(match[1], 10) + 1;
      }
    }
    let codigo_caso = `CM-${String(nextNum).padStart(4, '0')}`;

    // Alertas automáticas iniciales
    let alertaVencimiento = 'SIN FECHA';
    if (fecha_fin) {
      const hoy = new Date();
      const ff = new Date(fecha_fin);
      const diffDays = Math.ceil((ff - hoy) / (1000 * 60 * 60 * 24));
      if (diffDays < 0) alertaVencimiento = 'VENCIDO';
      else if (diffDays <= 7) alertaVencimiento = 'POR VENCER';
      else alertaVencimiento = 'VIGENTE';
    }

    let alertaSeguimiento = 'SIN SEGUIMIENTO';
    let diasSinSeguimiento = null;
    if (ultimo_seguimiento) {
      const hoy = new Date();
      const us = new Date(ultimo_seguimiento);
      diasSinSeguimiento = Math.max(0, Math.floor((hoy - us) / (1000 * 60 * 60 * 24)));
      if (diasSinSeguimiento <= 15) alertaSeguimiento = 'AL DÍA';
      else if (diasSinSeguimiento <= 30) alertaSeguimiento = 'PENDIENTE';
      else alertaSeguimiento = 'CRÍTICO';
    }

    const estadoCasoBody = req.body.estado_caso ? String(req.body.estado_caso).trim() : null;
    const estadoGestionFinal = estado_gestion || 'REQUIERE ACCIÓN';
    const estadoGeneralFinal = estadoCasoBody
      ? (estadoCasoBody.toLowerCase() === 'cerrado' ? 2 : 1)
      : (estado_general_id || 1); // 1 = ABIERTO, 2 = CERRADO
    const esContinuacionFinal = es_continuacion || 2; // 2 = NO
    const casoAnteriorIdFinal = (Number(esContinuacionFinal) === 1 && caso_anterior_id) ? caso_anterior_id : null;
    const tipoAccidenteFinal = (Number(tipo_evento_id) === 4 && tipo_accidente_transito_id) ? tipo_accidente_transito_id : null;

    // Validar foreign keys opcionales para evitar rechazos por variaciones ortográficas
    let validRegionalId = regional_id;
    if (validRegionalId) {
      const [rRows] = await pool.execute('SELECT Regional FROM Config_Regionales WHERE Regional = ?', [validRegionalId]);
      if (!rRows.length) {
        const [rLike] = await pool.execute('SELECT Regional FROM Config_Regionales WHERE ? LIKE CONCAT("%", Regional, "%") OR Regional LIKE CONCAT("%", ?, "%") LIMIT 1', [validRegionalId, validRegionalId]);
        validRegionalId = rLike.length ? rLike[0].Regional : 'CENTRO';
      }
    } else {
      validRegionalId = 'CENTRO';
    }

    let validEpsId = eps_id || null;
    if (validEpsId) {
      const [epsRows] = await pool.execute('SELECT EPS FROM Config_EPS WHERE EPS = ?', [validEpsId]);
      if (!epsRows.length) validEpsId = null;
    }

    let validAfpId = afp_id || null;
    if (validAfpId) {
      const [afpRows] = await pool.execute('SELECT `Fondo de Pensión` FROM `Config_Pensión` WHERE `Fondo de Pensión` = ?', [validAfpId]);
      if (!afpRows.length) validAfpId = null;
    }

    let validUsuario = usuario || null;
    if (validUsuario) {
      const [uRows] = await pool.execute('SELECT ID FROM Maestro_Usuarios WHERE ID = ?', [validUsuario]);
      if (!uRows.length) validUsuario = null;
    }

    const insertSql = `
      INSERT INTO Maestro_casosmedicos
      (
        codigo_caso, es_continuacion, caso_anterior_id, identificacion, tipo_caso_id,
        estado_general_id, prioridad_id, regional_id, operacion, fecha_ingreso,
        numero_anos_empresa, fecha_nacimiento, edad, eps_id, afp_id,
        diagnostico, tipo_evento_id, tipo_accidente_transito_id, fecha_evento, dias_incapacidad,
        pcl_porcentaje, recomendaciones, fecha_inicio, fecha_fin, actividad_actual,
        historial_anterior, responsable_sst, responsable_operacion, proxima_accion, fecha_compromiso,
        ultimo_seguimiento, dias_sin_seguimiento, alerta_vencimiento, alerta_seguimiento, estado_gestion,
        fecha_cierre, motivo_cierre, usuario, fecha_registro, fecha_actualizacion
      )
      VALUES
      (
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, ?, ?,
        ?, ?, ?, NOW(), NOW()
      )
    `;

    const params = [
      codigo_caso,
      esContinuacionFinal,
      casoAnteriorIdFinal,
      identificacion,
      tipoCasoIdFinal,
      estadoGeneralFinal,
      prioridadIdFinal,
      validRegionalId,
      operacion || null,
      fecha_ingreso,
      numero_anos_empresa || null,
      fecha_nacimiento || null,
      edad || null,
      validEpsId,
      validAfpId,
      diagnostico || null,
      tipo_evento_id,
      tipoAccidenteFinal,
      fecha_evento || null,
      dias_incapacidad || null,
      pcl_porcentaje || null,
      recomendaciones || null,
      fecha_inicio || null,
      fecha_fin || null,
      actividad_actual || null,
      historial_anterior || null,
      responsable_sst || null,
      responsable_operacion || null,
      proxima_accion || null,
      fecha_compromiso || null,
      ultimo_seguimiento || null,
      diasSinSeguimiento,
      alertaVencimiento,
      alertaSeguimiento,
      estadoGestionFinal,
      fecha_cierre || null,
      motivo_cierre || null,
      validUsuario
    ];

    const [result] = await pool.execute(insertSql, params);

    // trg_casos_bi asigna NEW.codigo_caso = NULL, se actualiza post-insert con el ID autoincremental
    codigo_caso = `CM-${String(result.insertId).padStart(4, '0')}`;
    await pool.execute('UPDATE Maestro_casosmedicos SET codigo_caso = ? WHERE id = ?', [codigo_caso, result.insertId]);
    // Campos de la matriz (estado laboral, adaptación, calificación, APT...)
    const camposMatriz = await matriz.camposCasoDesde(req.body);
    if (Object.keys(camposMatriz).length) await pool.query('UPDATE Maestro_casosmedicos SET ? WHERE id = ?', [camposMatriz, result.insertId]);

    res.json({
      ok: true,
      id: result.insertId,
      codigo_caso,
      message: `Caso médico ${codigo_caso} registrado exitosamente`
    });
  } catch (err) {
    console.error('[casosmedicos] Error en /api/crear:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: PUT /api/caso/:id
// Actualiza un caso médico en Maestro_casosmedicos
// ══════════════════════════════════════════════════════════════
router.put('/api/caso/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const {
      usuario,
      tipo_caso_id,
      estado_general_id,
      prioridad_id,
      es_continuacion,
      caso_anterior_id,
      regional_id,
      operacion,
      fecha_ingreso,
      numero_anos_empresa,
      fecha_nacimiento,
      edad,
      eps_id,
      afp_id,
      diagnostico,
      tipo_evento_id,
      tipo_accidente_transito_id,
      fecha_evento,
      dias_incapacidad,
      pcl_porcentaje,
      recomendaciones,
      fecha_inicio,
      fecha_fin,
      actividad_actual,
      historial_anterior,
      responsable_sst,
      responsable_operacion,
      proxima_accion,
      fecha_compromiso,
      ultimo_seguimiento,
      estado_gestion,
      fecha_cierre,
      motivo_cierre
    } = req.body;

    if (!usuario) {
      return res.status(400).json({ error: 'Parámetro usuario requerido' });
    }

    const acceso = await computarAccesoSST(usuario);
    if (!acceso) {
      return res.status(403).json({ error: 'Usuario no autorizado en el módulo SST' });
    }

    // Verificar si existe el caso
    const [cRows] = await pool.execute('SELECT * FROM Maestro_casosmedicos WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!cRows.length) {
      return res.status(404).json({ error: 'Caso médico no encontrado' });
    }

    const casoExistente = cRows[0];
    if (!(await puedeEnCaso(acceso, usuario, casoExistente, 'editar'))) {
      return res.status(403).json({ error: 'No tienes permisos para editar este caso médico' });
    }

    // Validar fechas de recomendaciones
    if (fecha_inicio && fecha_fin) {
      if (new Date(fecha_fin) < new Date(fecha_inicio)) {
        return res.status(400).json({ error: 'La fecha de fin no puede ser anterior a la fecha de inicio' });
      }
    }

    // Alertas automáticas
    let alertaVencimiento = casoExistente.alerta_vencimiento || 'SIN FECHA';
    const fFinVal = fecha_fin !== undefined ? fecha_fin : casoExistente.fecha_fin;
    if (fFinVal) {
      const hoy = new Date();
      const ff = new Date(fFinVal);
      const diffDays = Math.ceil((ff - hoy) / (1000 * 60 * 60 * 24));
      if (diffDays < 0) alertaVencimiento = 'VENCIDO';
      else if (diffDays <= 7) alertaVencimiento = 'POR VENCER';
      else alertaVencimiento = 'VIGENTE';
    } else {
      alertaVencimiento = 'SIN FECHA';
    }

    let alertaSeguimiento = casoExistente.alerta_seguimiento || 'SIN SEGUIMIENTO';
    let diasSinSeguimiento = casoExistente.dias_sin_seguimiento;
    const uSegVal = ultimo_seguimiento !== undefined ? ultimo_seguimiento : casoExistente.ultimo_seguimiento;
    if (uSegVal) {
      const hoy = new Date();
      const us = new Date(uSegVal);
      diasSinSeguimiento = Math.max(0, Math.floor((hoy - us) / (1000 * 60 * 60 * 24)));
      if (diasSinSeguimiento <= 15) alertaSeguimiento = 'AL DÍA';
      else if (diasSinSeguimiento <= 30) alertaSeguimiento = 'PENDIENTE';
      else alertaSeguimiento = 'CRÍTICO';
    }

    const estadoCasoPut = req.body.estado_caso !== undefined && req.body.estado_caso !== null && String(req.body.estado_caso).trim()
      ? String(req.body.estado_caso).trim()
      : null;
    const estadoGenFinal = estadoCasoPut
      ? (estadoCasoPut.toLowerCase() === 'cerrado' ? 2 : 1)
      : (estado_general_id !== undefined ? Number(estado_general_id) : casoExistente.estado_general_id);
    let fechaCierreFinal = fecha_cierre !== undefined ? fecha_cierre : casoExistente.fecha_cierre;
    let motivoCierreFinal = motivo_cierre !== undefined ? motivo_cierre : casoExistente.motivo_cierre;

    // Si cambió a cerrado y no tiene fecha_cierre, asignar hoy
    if (estadoGenFinal === 2 && !fechaCierreFinal) {
      fechaCierreFinal = new Date().toISOString().slice(0, 10);
      if (!motivoCierreFinal) motivoCierreFinal = 'Cierre de caso médico';
    } else if (estadoGenFinal === 1) {
      // Si se reabre
      fechaCierreFinal = null;
      motivoCierreFinal = null;
    }

    const esContFinal = es_continuacion !== undefined ? Number(es_continuacion) : casoExistente.es_continuacion;
    const casoAntIdFinal = (esContFinal === 1 && caso_anterior_id) ? caso_anterior_id : null;
    const tipoEvVal = tipo_evento_id !== undefined ? Number(tipo_evento_id) : casoExistente.tipo_evento_id;
    const tipoAccFinal = (tipoEvVal === 4 && tipo_accidente_transito_id) ? tipo_accidente_transito_id : null;

    // Actualizar campos (auditado: la edición del caso y los campos de la matriz quedan en un solo evento)
    const camposMatriz = await matriz.camposCasoDesde(req.body);
    await auditoria.editarFila(auditoria.contexto(req, acceso), metaCasoMedico(id), async (conn) => {
    await conn.execute(`
      UPDATE Maestro_casosmedicos
      SET
        tipo_caso_id = COALESCE(?, tipo_caso_id),
        estado_general_id = ?,
        prioridad_id = COALESCE(?, prioridad_id),
        es_continuacion = ?,
        caso_anterior_id = ?,
        regional_id = COALESCE(?, regional_id),
        operacion = ?,
        fecha_ingreso = COALESCE(?, fecha_ingreso),
        numero_anos_empresa = ?,
        fecha_nacimiento = ?,
        edad = ?,
        eps_id = ?,
        afp_id = ?,
        diagnostico = ?,
        tipo_evento_id = COALESCE(?, tipo_evento_id),
        tipo_accidente_transito_id = ?,
        fecha_evento = ?,
        dias_incapacidad = ?,
        pcl_porcentaje = ?,
        recomendaciones = ?,
        fecha_inicio = ?,
        fecha_fin = ?,
        actividad_actual = ?,
        historial_anterior = ?,
        responsable_sst = ?,
        responsable_operacion = ?,
        proxima_accion = ?,
        fecha_compromiso = ?,
        ultimo_seguimiento = ?,
        dias_sin_seguimiento = ?,
        alerta_vencimiento = ?,
        alerta_seguimiento = ?,
        estado_gestion = COALESCE(?, estado_gestion),
        fecha_cierre = ?,
        motivo_cierre = ?,
        fecha_actualizacion = NOW()
      WHERE id = ?
    `, [
      tipo_caso_id || null,
      estadoGenFinal,
      prioridad_id || null,
      esContFinal,
      casoAntIdFinal,
      regional_id || null,
      operacion || null,
      fecha_ingreso || null,
      numero_anos_empresa || null,
      fecha_nacimiento || null,
      edad || null,
      eps_id || null,
      afp_id || null,
      diagnostico || null,
      tipo_evento_id || null,
      tipoAccFinal,
      fecha_evento || null,
      dias_incapacidad != null ? dias_incapacidad : null,
      pcl_porcentaje != null ? pcl_porcentaje : null,
      recomendaciones || null,
      fecha_inicio || null,
      fecha_fin || null,
      actividad_actual || null,
      historial_anterior || null,
      responsable_sst || null,
      responsable_operacion || null,
      proxima_accion || null,
      fecha_compromiso || null,
      ultimo_seguimiento || null,
      diasSinSeguimiento,
      alertaVencimiento,
      alertaSeguimiento,
      estado_gestion || null,
      fechaCierreFinal,
      motivoCierreFinal,
      id
    ]);
    if (Object.keys(camposMatriz).length) await conn.query('UPDATE Maestro_casosmedicos SET ? WHERE id = ?', [camposMatriz, id]);
    });

    res.json({
      ok: true,
      id,
      codigo_caso: casoExistente.codigo_caso,
      message: `Caso médico ${casoExistente.codigo_caso || '#' + id} actualizado exitosamente`
    });
  } catch (err) {
    console.error('[casosmedicos] Error en PUT /api/caso/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: POST /api/caso/:id/generar-acta-apertura
// Genera token y enlace de firma para Acta de Apertura (solo en ABIERTO)
// ══════════════════════════════════════════════════════════════
router.post('/api/caso/:id/generar-acta-apertura', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario } = req.body;
    if (!usuario) return res.status(400).json({ error: 'Parámetro usuario requerido' });

    const acceso = await computarAccesoSST(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const [rows] = await pool.execute('SELECT * FROM Maestro_casosmedicos WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Caso médico no encontrado' });

    const caso = rows[0];
    if (!(await puedeEnCaso(acceso, usuario, caso, 'actas'))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para generar enlaces de firma de actas' });
    }
    if (Number(caso.estado_general_id) !== 1) {
      return res.status(400).json({ error: 'El acta de apertura solo puede generarse cuando el estado general del caso está en ABIERTO' });
    }

    const token = await generarToken('Maestro_casosmedicos', 'id', id, 'token_apertura', 'token_apertura_expira');
    const url = `${req.protocol}://${req.get('host')}/doclogyser/acta_apertura_cm/${id}?token=${encodeURIComponent(token)}`;

    res.json({ ok: true, url, token });
  } catch (err) {
    console.error('[casosmedicos] POST /api/caso/:id/generar-acta-apertura:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: POST /api/caso/:id/generar-acta-cierre
// Genera token y enlace de firma para Acta de Cierre (solo en CERRADO)
// ══════════════════════════════════════════════════════════════
router.post('/api/caso/:id/generar-acta-cierre', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario } = req.body;
    if (!usuario) return res.status(400).json({ error: 'Parámetro usuario requerido' });

    const acceso = await computarAccesoSST(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const [rows] = await pool.execute('SELECT * FROM Maestro_casosmedicos WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Caso médico no encontrado' });

    const caso = rows[0];
    if (!(await puedeEnCaso(acceso, usuario, caso, 'actas'))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para generar enlaces de firma de actas' });
    }
    if (Number(caso.estado_general_id) !== 2) {
      return res.status(400).json({ error: 'El acta de cierre solo puede generarse cuando el estado general del caso está en CERRADO' });
    }

    const token = await generarToken('Maestro_casosmedicos', 'id', id, 'token_cierre', 'token_cierre_expira');
    const url = `${req.protocol}://${req.get('host')}/doclogyser/acta_cierre_cm/${id}?token=${encodeURIComponent(token)}`;

    res.json({ ok: true, url, token });
  } catch (err) {
    console.error('[casosmedicos] POST /api/caso/:id/generar-acta-cierre:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: POST /api/caso/:id/enviar-acta-correo
// Envía el enlace de firma del acta (apertura o cierre) por correo al trabajador
// ══════════════════════════════════════════════════════════════
router.post('/api/caso/:id/enviar-acta-correo', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario, tipo, url, email } = req.body;
    if (!usuario) return res.status(400).json({ error: 'Parámetro usuario requerido' });
    if (!tipo) return res.status(400).json({ error: 'Tipo de acta (apertura/cierre) requerido' });

    const acceso = await computarAccesoSST(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const [rows] = await pool.execute('SELECT * FROM Maestro_casosmedicos WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Caso médico no encontrado' });

    const caso = rows[0];
    if (!(await puedeEnCaso(acceso, usuario, caso, 'actas'))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para enviar enlaces de firma de actas' });
    }

    const [vinTrabActa] = await pool.execute(
      'SELECT Estado FROM `Maestro_Vinculación` WHERE `Identificación` = ? ORDER BY `Fecha de Ingreso` DESC LIMIT 1',
      [caso.identificacion]
    );
    if (vinTrabActa.length && String(vinTrabActa[0].Estado || '').toLowerCase() === 'retirado') {
      return res.status(400).json({ error: 'No se pueden enviar correos a personal retirado; copie y comparta el enlace de firma directamente.' });
    }

    // El enlace que llega de la pantalla solo se usa si es el enlace de firma vigente de este
    // caso (mismo servidor, misma acta y token válido); si no, se genera uno nuevo.
    const procActa = tipo === 'apertura' ? 'acta_apertura_cm' : 'acta_cierre_cm';
    let urlFirma = null;
    let enlace = null;
    try { enlace = url ? new URL(String(url)) : null; } catch (e) { enlace = null; }
    if (enlace && enlace.host === req.get('host') && enlace.pathname === `/doclogyser/${procActa}/${id}`) {
      const colToken = tipo === 'apertura' ? 'token_apertura' : 'token_cierre';
      const v = await validarToken(enlace.searchParams.get('token') || '', 'Maestro_casosmedicos', 'id', id, colToken, `${colToken}_expira`).catch(() => null);
      if (v && v.valido) urlFirma = enlace.toString();
    }

    if (tipo === 'apertura') {
      if (Number(caso.estado_general_id) !== 1) {
        return res.status(400).json({ error: 'El caso no está en estado ABIERTO' });
      }
      if (!urlFirma) {
        const token = await generarToken('Maestro_casosmedicos', 'id', id, 'token_apertura', 'token_apertura_expira');
        urlFirma = `${req.protocol}://${req.get('host')}/doclogyser/acta_apertura_cm/${id}?token=${encodeURIComponent(token)}`;
      }
    } else {
      if (Number(caso.estado_general_id) !== 2) {
        return res.status(400).json({ error: 'El caso no está en estado CERRADO' });
      }
      if (!urlFirma) {
        const token = await generarToken('Maestro_casosmedicos', 'id', id, 'token_cierre', 'token_cierre_expira');
        urlFirma = `${req.protocol}://${req.get('host')}/doclogyser/acta_cierre_cm/${id}?token=${encodeURIComponent(token)}`;
      }
    }

    // Buscar email si no viene en body
    let emailDestino = email && email.trim();
    if (!emailDestino) {
      const [segRows] = await pool.execute('SELECT Email, Trabajador FROM `Maestro_Segmentación` WHERE Identificación = ? LIMIT 1', [caso.identificacion]);
      if (segRows.length && segRows[0].Email) {
        emailDestino = segRows[0].Email;
      }
    }

    if (!emailDestino) {
      return res.status(400).json({ error: 'El trabajador no tiene correo electrónico registrado en el sistema' });
    }

    const { datos } = await construirDatosPlantillaCasoMedico(id, tipo === 'apertura' ? 'acta_apertura_cm' : 'acta_cierre_cm');

    await notificarActaCasoMedico({
      email: emailDestino,
      nombreTrabajador: datos.nombre_trabajador,
      tipoActa: tipo,
      codigoCaso: caso.codigo_caso || '#' + id,
      urlFirma,
    });

    res.json({ ok: true, mensaje: `Enlace de acta de ${tipo} enviado al correo ${emailDestino}` });
  } catch (err) {
    console.error('[casosmedicos] POST /api/caso/:id/enviar-acta-correo:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: POST /api/caso/:id/regenerar-acta  { usuario, tipo: 'apertura' | 'cierre' }
// Rehace el PDF de un acta ya firmada con los datos actuales del caso y la plantilla vigente,
// conservando la firma y su fecha. Mismo permiso que editar el caso (Sistema, AdmSst,
// LiderSst o quien lo creó). Se guarda en la misma ruta del bucket (sin caché).
// ══════════════════════════════════════════════════════════════
router.post('/api/caso/:id/regenerar-acta', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario, tipo } = req.body;
    if (!usuario) return res.status(400).json({ error: 'Parámetro usuario requerido' });
    if (!['apertura', 'cierre'].includes(tipo)) return res.status(400).json({ error: 'Tipo de acta inválido' });

    const acceso = await computarAccesoSST(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const [rows] = await pool.execute('SELECT * FROM Maestro_casosmedicos WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!rows.length) return res.status(404).json({ error: 'Caso médico no encontrado' });
    const caso = rows[0];

    if (!(await puedeEnCaso(acceso, usuario, caso, 'editar'))) {
      return res.status(403).json({ error: 'No tienes permisos para regenerar las actas de este caso médico' });
    }

    const urlActa = tipo === 'apertura' ? caso.url_acta_apertura : caso.url_acta_cierre;
    if (!urlActa) return res.status(400).json({ error: `El acta de ${tipo} aún no está firmada.` });

    // Mismas firmas guardadas (trabajador, jefe inmediato y Líder SST), datos y plantilla actuales
    const nuevaUrl = await generarPdfActaCasoMedico(id, tipo, { usuario });
    res.json({ ok: true, url_doc: nuevaUrl });
  } catch (err) {
    console.error('[casosmedicos] POST /api/caso/:id/regenerar-acta:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: DELETE /api/caso/:id
// Borrado lógico de un caso médico
// ══════════════════════════════════════════════════════════════
router.delete('/api/caso/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario } = req.query;

    if (!id || !usuario) {
      return res.status(400).json({ error: 'Parámetros incompletos' });
    }

    const acceso = await computarAccesoSST(usuario);
    if (!acceso) {
      return res.status(403).json({ error: 'Usuario no autorizado' });
    }

    // Verificar si existe el caso
    const [cRows] = await pool.execute('SELECT id, usuario FROM Maestro_casosmedicos WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!cRows.length) {
      return res.status(404).json({ error: 'Caso médico no encontrado' });
    }

    // Permiso para eliminar: rol de Config_Parametros (sst / Casos Medicos) o creador
    if (!(await puedeEnCaso(acceso, usuario, cRows[0], 'eliminar'))) {
      return res.status(403).json({ error: 'No tienes permisos para eliminar este caso médico' });
    }

    // Borrado lógico (deleted_at): queda como edición en la auditoría
    await auditoria.editarFila(auditoria.contexto(req, acceso), metaCasoMedico(id, 'Caso médico eliminado'),
      (conn) => conn.execute('UPDATE Maestro_casosmedicos SET deleted_at = NOW() WHERE id = ?', [id]));
    res.json({ ok: true, message: 'Caso médico eliminado exitosamente' });
  } catch (err) {
    console.error('[casosmedicos] Error en DELETE /api/caso/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: GET /api/bitacoras/:idcaso
// Obtiene el historial de bitácora para un caso médico específico
// ══════════════════════════════════════════════════════════════
router.get('/api/bitacoras/:idcaso', async (req, res) => {
  try {
    const { idcaso } = req.params;
    if (!idcaso) {
      return res.status(400).json({ error: 'ID de caso médico requerido' });
    }

    const [rows] = await pool.execute(`
      SELECT
        b.idbitacora,
        b.idcaso,
        b.fecha_seguimiento,
        COALESCE(tc.tipo, b.tipo_contacto) AS tipo_contacto,
        b.tipo_contacto AS tipo_contacto_id,
        b.seguimiento_objetivo,
        b.compromiso_accion,
        b.fecha_compromiso,
        COALESCE(cr.resultado, b.resultado) AS resultado,
        b.resultado AS resultado_id,
        b.actividad_actual, b.responsable, b.responsable_compromiso, b.cumplido, b.fecha_cumplimiento, b.evidencia, b.proxima_gestion,
        b.usuario,
        b.fecha_registro,
        u.Nombre AS usuario_nombre
      FROM Maestro_bitacora_cmedicos b
      LEFT JOIN Config_Tipo_Contacto tc ON tc.id = CAST(b.tipo_contacto AS UNSIGNED)
      LEFT JOIN Config_Resultados cr ON cr.id = CAST(b.resultado AS UNSIGNED)
      LEFT JOIN Maestro_Usuarios u ON b.usuario = u.ID
      WHERE b.idcaso = ?
      ORDER BY b.fecha_seguimiento DESC, b.idbitacora DESC
    `, [idcaso]);

    res.json(rows);
  } catch (err) {
    console.error('[casosmedicos] Error en /api/bitacoras:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: POST /api/bitacora/crear
// Agrega un registro a la bitácora de un caso médico
// Roles permitidos: Sistema, AdmSst, LiderSst, AnaSst, AuxSst
// ══════════════════════════════════════════════════════════════
router.post('/api/bitacora/crear', async (req, res) => {
  try {
    const {
      usuario,
      idcaso,
      fecha_seguimiento,
      tipo_contacto,
      seguimiento_objetivo,
      compromiso_accion,
      fecha_compromiso,
      resultado,
      actividad_actual,
      responsable,
      responsable_compromiso,
      cumplido,
      fecha_cumplimiento,
      evidencia,
      proxima_gestion
    } = req.body;

    if (!usuario) {
      return res.status(400).json({ error: 'Parámetro usuario requerido' });
    }

    const acceso = await computarAccesoSST(usuario);
    if (!acceso) {
      return res.status(403).json({ error: 'Usuario no autorizado en el módulo SST' });
    }

    if (!(await rolPuedeSst(acceso.rol, SECCION_CM, 'bitacora'))) {
      return res.status(403).json({ error: `El rol '${acceso.rol}' no tiene permisos para agregar seguimientos en la bitácora.` });
    }

    if (!idcaso) {
      return res.status(400).json({ error: 'El ID del caso médico es obligatorio' });
    }
    if (!tipo_contacto) {
      return res.status(400).json({ error: 'El tipo de contacto es obligatorio' });
    }

    // Verificar que el caso existe y no está eliminado
    const [cRows] = await pool.execute('SELECT id, codigo_caso, ultimo_seguimiento FROM Maestro_casosmedicos WHERE id = ? AND deleted_at IS NULL', [idcaso]);
    if (!cRows.length) {
      return res.status(404).json({ error: 'Caso médico no encontrado' });
    }

    // Validar tipo_contacto contra Config_Tipo_Contacto
    const [tcRows] = await pool.execute('SELECT id FROM Config_Tipo_Contacto WHERE id = ?', [tipo_contacto]);
    if (!tcRows.length) {
      return res.status(400).json({ error: `Tipo de contacto no válido: ${tipo_contacto}` });
    }

    // Validar resultado contra Config_Resultados solo si viene informado (ahora el seguimiento usa Cumplido: Sí/No/Parcial)
    let validResultado = resultado || null;
    if (validResultado) {
      const [resRows] = await pool.execute('SELECT id FROM Config_Resultados WHERE id = ?', [validResultado]);
      if (!resRows.length) validResultado = null;
    }
    const cumplidoFinal = ['Sí', 'No', 'Parcial'].includes(String(cumplido || '').trim()) ? String(cumplido).trim() : null;

    // Validar usuario contra Maestro_Usuarios
    let validUsuario = usuario || null;
    if (validUsuario) {
      const [uRows] = await pool.execute('SELECT ID FROM Maestro_Usuarios WHERE ID = ?', [validUsuario]);
      if (!uRows.length) validUsuario = null;
    }

    const fechaSeg = fecha_seguimiento || new Date().toISOString().slice(0, 10);

    const insertSql = `
      INSERT INTO Maestro_bitacora_cmedicos
      (
        idcaso, fecha_seguimiento, tipo_contacto, seguimiento_objetivo,
        compromiso_accion, fecha_compromiso, resultado, actividad_actual,
        responsable, responsable_compromiso, cumplido, fecha_cumplimiento, evidencia, proxima_gestion,
        usuario, fecha_registro
      )
      VALUES
      (
        ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, NOW()
      )
    `;

    const [resInsert] = await pool.execute(insertSql, [
      idcaso,
      fechaSeg,
      tipo_contacto,
      seguimiento_objetivo || null,
      compromiso_accion || null,
      fecha_compromiso || null,
      validResultado,
      actividad_actual || null,
      responsable ? String(responsable).trim().slice(0, 200) : null,
      responsable_compromiso ? String(responsable_compromiso).trim().slice(0, 60) : null,
      cumplidoFinal,
      fecha_cumplimiento || null,
      evidencia ? String(evidencia).trim().slice(0, 500) : null,
      proxima_gestion || null,
      validUsuario
    ]);

    // Actualizar el caso médico padre para sincronizar último seguimiento y próximos compromisos
    await pool.execute(`
      UPDATE Maestro_casosmedicos
      SET
        ultimo_seguimiento = GREATEST(COALESCE(ultimo_seguimiento, '1970-01-01'), ?),
        proxima_accion = COALESCE(?, proxima_accion),
        fecha_compromiso = COALESCE(?, fecha_compromiso),
        actividad_actual = COALESCE(?, actividad_actual),
        fecha_actualizacion = NOW()
      WHERE id = ?
    `, [fechaSeg, compromiso_accion || null, proxima_gestion || fecha_compromiso || null, actividad_actual || null, idcaso]);
    await recalcularAlertasCasos(true); // el nuevo seguimiento cambia los días sin seguimiento

    res.json({
      ok: true,
      idbitacora: resInsert.insertId,
      message: 'Registro de bitácora agregado exitosamente'
    });
  } catch (err) {
    console.error('[casosmedicos] Error en /api/bitacora/crear:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: DELETE /api/bitacora/:id
// Elimina un registro de bitácora
// Roles permitidos: Sistema, AdmSst, LiderSst o el usuario creador
// ══════════════════════════════════════════════════════════════
router.delete('/api/bitacora/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario } = req.query;

    if (!id || !usuario) {
      return res.status(400).json({ error: 'Parámetros incompletos' });
    }

    const acceso = await computarAccesoSST(usuario);
    if (!acceso) {
      return res.status(403).json({ error: 'Usuario no autorizado' });
    }

    const [bRows] = await pool.execute('SELECT idbitacora, idcaso, usuario FROM Maestro_bitacora_cmedicos WHERE idbitacora = ?', [id]);
    if (!bRows.length) {
      return res.status(404).json({ error: 'Registro de bitácora no encontrado' });
    }

    if (!(await puedeEnCaso(acceso, usuario, bRows[0], 'eliminar'))) {
      return res.status(403).json({ error: 'No tienes permisos para eliminar este registro de bitácora' });
    }

    await auditoria.eliminarFila(auditoria.contexto(req, acceso), {
      modulo: 'sst', seccion: 'Casos médicos: bitácora', tabla: 'Maestro_bitacora_cmedicos', llave: 'idbitacora', registroId: id,
      referencia: (f) => f && `Caso ${f.idcaso}`, motivo: 'Registro de bitácora eliminado',
    }, (conn) => conn.execute('DELETE FROM Maestro_bitacora_cmedicos WHERE idbitacora = ?', [id]));

    res.json({ ok: true, message: 'Registro de bitácora eliminado exitosamente' });
  } catch (err) {
    console.error('[casosmedicos] Error en DELETE /api/bitacora/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// Registros de la matriz por caso: restricciones, compromisos (con reprogramaciones),
// calificación y revisiones (services/casosMedicosMatriz.js).
// Registrar o editar: quien puede registrar seguimientos en la bitácora, editar el caso o lo creó.
// Eliminar (borrado lógico): rol con permiso de eliminar o quien creó el registro.
// ══════════════════════════════════════════════════════════════
async function casoParaMatriz(req, res, idcaso, accion) {
  const usuario = (req.body && req.body.usuario) || req.query.usuario;
  if (!usuario) { res.status(400).json({ error: 'Parámetro usuario requerido' }); return null; }
  const acceso = await computarAccesoSST(usuario);
  if (!acceso) { res.status(403).json({ error: 'Usuario no autorizado en el módulo SST' }); return null; }
  const [[caso]] = await pool.execute('SELECT id, usuario FROM Maestro_casosmedicos WHERE id = ? AND deleted_at IS NULL', [idcaso]);
  if (!caso) { res.status(404).json({ error: 'Caso médico no encontrado' }); return null; }
  if (accion === 'registrar' && !(await rolPuedeSst(acceso.rol, SECCION_CM, 'bitacora')) && !(await puedeEnCaso(acceso, usuario, caso, 'editar'))) {
    res.status(403).json({ error: 'No tienes permisos para registrar información en este caso médico' });
    return null;
  }
  return { usuario, acceso, caso };
}

router.get('/api/caso/:id/matriz', async (req, res) => {
  try {
    if (!(await casoParaMatriz(req, res, req.params.id, 'ver'))) return;
    res.json(await matriz.registrosCaso(req.params.id));
  } catch (err) {
    console.error('[casosmedicos] GET /api/caso/:id/matriz:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/caso/:id/matriz/:entidad', async (req, res) => {
  try {
    const { id, entidad } = req.params;
    if (!matriz.ENTIDADES[entidad]) return res.status(400).json({ error: 'Tipo de registro no válido' });
    const ctx = await casoParaMatriz(req, res, id, 'registrar');
    if (!ctx) return;
    const idRegistro = await matriz.guardarRegistro(entidad, id, req.body.id || null, req.body, ctx.usuario);
    res.json({ ok: true, id: idRegistro });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error('[casosmedicos] POST /api/caso/:id/matriz/:entidad:', err);
    res.status(500).json({ error: err.message });
  }
});

router.delete('/api/caso/:id/matriz/:entidad/:idRegistro', async (req, res) => {
  try {
    const { id, entidad, idRegistro } = req.params;
    const e = matriz.ENTIDADES[entidad];
    if (!e) return res.status(400).json({ error: 'Tipo de registro no válido' });
    const ctx = await casoParaMatriz(req, res, id, 'ver');
    if (!ctx) return;
    const [[reg]] = await pool.query(`SELECT id, usuario FROM ${e.tabla} WHERE id = ? AND idcaso = ? AND deleted_at IS NULL`, [idRegistro, id]);
    if (!reg) return res.status(404).json({ error: 'Registro no encontrado' });
    if (!(await puedeEnCaso(ctx.acceso, ctx.usuario, reg, 'eliminar'))) {
      return res.status(403).json({ error: 'No tienes permisos para eliminar este registro' });
    }
    await pool.query(`UPDATE ${e.tabla} SET deleted_at = NOW() WHERE id = ?`, [idRegistro]);
    res.json({ ok: true });
  } catch (err) {
    console.error('[casosmedicos] DELETE /api/caso/:id/matriz:', err);
    res.status(500).json({ error: err.message });
  }
});

// Reprograma un compromiso: conserva la fecha inicial y deja la nueva en el historial
router.post('/api/caso/:id/compromiso/:idCompromiso/reprogramar', async (req, res) => {
  try {
    const ctx = await casoParaMatriz(req, res, req.params.id, 'registrar');
    if (!ctx) return;
    const [[c]] = await pool.query('SELECT idcaso FROM Maestro_cm_compromisos WHERE id = ?', [req.params.idCompromiso]);
    if (!c || String(c.idcaso) !== String(req.params.id)) return res.status(404).json({ error: 'Compromiso no encontrado' });
    await matriz.reprogramarCompromiso(req.params.idCompromiso, req.body, ctx.usuario);
    res.json({ ok: true });
  } catch (err) {
    if (err.status) return res.status(err.status).json({ error: err.message });
    console.error('[casosmedicos] POST reprogramar compromiso:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: POST /api/caso/:id/generar-acta-jefe  { usuario, tipo: 'apertura' | 'cierre' }
// Enlace para que el jefe inmediato firme el acta (misma página de firma, con su propio token).
// El acta se completa con las firmas que existan: trabajador, jefe inmediato y Líder SST.
// ══════════════════════════════════════════════════════════════
router.post('/api/caso/:id/generar-acta-jefe', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario, tipo } = req.body;
    if (!usuario) return res.status(400).json({ error: 'Parámetro usuario requerido' });
    if (!['apertura', 'cierre'].includes(tipo)) return res.status(400).json({ error: 'Tipo de acta inválido' });

    const acceso = await computarAccesoSST(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const [[caso]] = await pool.execute('SELECT * FROM Maestro_casosmedicos WHERE id = ? AND deleted_at IS NULL', [id]);
    if (!caso) return res.status(404).json({ error: 'Caso médico no encontrado' });
    if (!(await puedeEnCaso(acceso, usuario, caso, 'actas'))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para generar enlaces de firma de actas' });
    }
    const esApertura = tipo === 'apertura';
    if (Number(caso.estado_general_id) !== (esApertura ? 1 : 2)) {
      return res.status(400).json({ error: `El acta de ${tipo} solo puede firmarse con el caso ${esApertura ? 'ABIERTO' : 'CERRADO'}` });
    }
    if (!String(caso.responsable_operacion || '').trim()) {
      return res.status(400).json({ error: 'Registre el nombre del jefe inmediato en el caso antes de generar su enlace' });
    }
    if (caso[`firma_jefe_${tipo}`]) return res.status(409).json({ error: `El jefe inmediato ya firmó el acta de ${tipo}` });

    const token = await generarToken('Maestro_casosmedicos', 'id', id, `token_jefe_${tipo}`, `token_jefe_${tipo}_expira`);
    const url = `${req.protocol}://${req.get('host')}/doclogyser/acta_${tipo}_cm/${id}?token=${encodeURIComponent(token)}`;

    // Si piden enviarlo por correo al jefe inmediato, buscamos el email del Coordinador / CoordinadorR de la operación
    let emailEnviado = null;
    if (req.body.enviar_correo) {
      let emailJefe = String(req.body.email || '').trim();
      if (!emailJefe && caso.operacion) {
        const [cRows] = await pool.execute(
          "SELECT Email FROM Maestro_Usuarios WHERE Rol = 'Coordinador' AND `Operación` = ? AND Email IS NOT NULL AND Email <> '' ORDER BY Nombre LIMIT 1",
          [caso.operacion]
        );
        if (cRows.length) emailJefe = String(cRows[0].Email).trim();
      }
      if (!emailJefe && caso.regional_id) {
        const [crRows] = await pool.execute(
          "SELECT Email FROM Maestro_Usuarios WHERE Rol = 'CoordinadorR' AND Regional = ? AND Email IS NOT NULL AND Email <> '' ORDER BY Nombre LIMIT 1",
          [caso.regional_id]
        );
        if (crRows.length) emailJefe = String(crRows[0].Email).trim();
      }
      if (!emailJefe) {
        return res.status(400).json({ error: 'No se encontró correo del Coordinador de esta operación; copie o comparta el enlace por WhatsApp.' });
      }
      await notificarActaCasoMedico({
        email: emailJefe,
        nombreTrabajador: `${caso.responsable_operacion} (Jefe inmediato)`,
        tipoActa: tipo,
        codigoCaso: caso.codigo_caso || '#' + id,
        urlFirma: url,
      });
      emailEnviado = emailJefe;
    }

    res.json({ ok: true, url, jefe: caso.responsable_operacion, emailEnviado });
  } catch (err) {
    console.error('[casosmedicos] POST /api/caso/:id/generar-acta-jefe:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: POST /api/subir-apt
// Sube el archivo del Informe APT (PDF o imagen) a GCS y devuelve su URL
// ══════════════════════════════════════════════════════════════
router.post('/api/subir-apt', (req, res) => {
  uploadApt.single('archivo')(req, res, async (errMulter) => {
    if (errMulter) return res.status(400).json({ error: errMulter.message });
    try {
      const usuario = (req.body && req.body.usuario) || req.query.usuario || (req.sesion && req.sesion.id);
      if (!usuario) return res.status(400).json({ error: 'Usuario requerido' });
      const acceso = await computarAccesoSST(usuario);
      if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado en el módulo SST' });
      if (!req.file) return res.status(400).json({ error: 'Debes adjuntar un archivo PDF o imagen' });
      const identificacion = String(req.body.identificacion || 'general').trim();
      const url = await subirArchivoAptCasoMedico(identificacion, req.file.buffer, req.file.originalname, req.file.mimetype);
      res.json({ ok: true, url, nombre: req.file.originalname });
    } catch (err) {
      console.error('[casosmedicos] POST /api/subir-apt:', err);
      res.status(500).json({ error: err.message });
    }
  });
});

// ══════════════════════════════════════════════════════════════
// API: GET /api/tablero
// Indicadores nacionales, por regional, por operación, alertas y actas (SST-F-054)
// ══════════════════════════════════════════════════════════════
router.get('/api/tablero', async (req, res) => {
  try {
    const { usuario, regional, operacion } = req.query;
    if (!usuario) return res.status(400).json({ error: 'Parámetro ?usuario requerido' });
    const acceso = await computarAccesoSST(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado para el módulo SST' });
    const data = await matriz.resumenTablero(acceso, { regional: regional || '', operacion: operacion || '' });
    res.json(data);
  } catch (err) {
    console.error('[casosmedicos] GET /api/tablero:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════
// API: GET /api/exportar-excel
// Descarga la Matriz de Casos Médicos (SST-F-054) en Excel con todas las hojas
// ══════════════════════════════════════════════════════════════
router.get('/api/exportar-excel', async (req, res) => {
  try {
    const { usuario, regional, operacion } = req.query;
    if (!usuario) return res.status(400).json({ error: 'Parámetro ?usuario requerido' });
    const acceso = await computarAccesoSST(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado para el módulo SST' });
    const wb = await matriz.generarExcelMatriz(acceso, { regional: regional || '', operacion: operacion || '' });
    const fecha = new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="Matriz_Casos_Medicos_SST-F-054_${fecha}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('[casosmedicos] GET /api/exportar-excel:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
