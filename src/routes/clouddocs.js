const express = require('express');
const fs = require('fs');
const path = require('path');
const ExcelJS = require('exceljs');
const pool = require('../services/db');
const auditoria = require('../services/auditoria');
const {
  computarAccesoCloudDocs,
  construirFiltroRolTrabajador,
  construirFiltroRolGeneral,
} = require('../services/clouddocsAccess');
const {
  crearSolicitudAcceso,
  gestionarSolicitudAcceso,
} = require('../services/clouddocsRequests');

const { accesoSeccion } = require('../services/maestroMenu');
const formatos = require('../services/formatosPlantillas');
const formatosControl = require('../services/formatosControl');
const { notificarCambio: notificarCambioFormato } = require('../services/formatosNotificaciones');
const {
  obtenerRolesPermitidosFirmas,
  verificarPermisoFirmas,
  obtenerDetallePortalTrabajador,
  actualizarContactoTrabajador,
  enviarCorreoPortalTrabajador
} = require('../services/clouddocsFirmas');
const configTrabajadores = require('../services/configClouddocsTrabajadores');
const configDocRetiros = require('../services/configClouddocsDocRetiros');
const configGeneral = require('../services/configClouddocsGeneral');
const { faltantesPorTrabajador } = require('../services/docRetirosFaltantes');

const router = express.Router();
const { requerirSesion } = require('../middleware/sesion');
router.use(requerirSesion());

const HTML_INDEX_PATH = path.join(__dirname, '../views/clouddocs/index.html');

// Pestaña Renovación de documentos: /api/renovacion...
router.use(require('./clouddocsRenovacion'));

// Servir la interfaz
router.get('/', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) {
      return res.status(400).send('<h2>Error: Parámetro ?usuario requerido</h2>');
    }

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) {
      // Roles sin acceso base a Cloud Docs pero con la pestaña Formatos (Maestro_Menu clouddocs /
      // Formatos, ej. Calidad): entran solo a esa pestaña. Las demás APIs del módulo siguen
      // respondiendo 403 para ellos porque usan computarAccesoCloudDocs.
      const accesoFmt = await formatos.accesoFormatos(usuario).catch(() => null);
      if (!accesoFmt) {
        return res.status(403).send('<h2>Error: Usuario no autorizado</h2>');
      }
      const htmlFmt = fs.readFileSync(HTML_INDEX_PATH, 'utf8');
      const configFmt = JSON.stringify({
        usuarioId: accesoFmt.usuarioId,
        usuarioNombre: accesoFmt.usuarioNombre,
        rol: accesoFmt.rol,
        soloFormatos: true,
        secciones: ['Formatos'],
        seccionAcceso: { Formatos: 1 },
        opsPorRegional: {},
        regionalesFiltro: [],
        operacionesFiltro: [],
        permisos: { doc_activo: [], doc_retirado: [], doc_general: [] },
        puedeVerSociodemografica: false,
        rolesFirmasActivos: [],
        rolesFirmasRetirados: []
      }).replace(/<\/script>/gi, '<\\/script>');
      return res.send(htmlFmt.replace('__CONFIG__', configFmt));
    }

    const html = fs.readFileSync(HTML_INDEX_PATH, 'utf8');
    // Botón "Sociodemografica" en la ventana de documentos del trabajador: solo para roles con
    // la Sección Sociodemografica del módulo talenthub en Maestro_Menu.
    const puedeVerSociodemografica = Boolean(await accesoSeccion('talenthub', acceso.rol, 'Sociodemografica').catch(() => null));
    const rolesFirmas = await obtenerRolesPermitidosFirmas();
    // Permisos de Trabajadores (Config_Parametros CloudDocs / Trabajadores)
    const permisosTrab = await configTrabajadores.permisosInterfaz(acceso.rol);
    // Doc. Retiros (Config_Parametros CloudDocs / DocRetiros)
    const puedeValidarRetiros = await configDocRetiros.puedeValidar(acceso.rol);
    const docRetirosClasificaciones = await configDocRetiros.clasificacionesRetiro();
    // Duplicados y Permisos (Config_Parametros CloudDocs / Duplicados y Permisos)
    const permisosGen = await configGeneral.permisosInterfaz(acceso.rol);
    const config = JSON.stringify({
      ...acceso,
      ...permisosTrab,
      ...permisosGen,
      puedeValidarRetiros,
      docRetirosClasificaciones,
      regionalesFiltro: Object.keys(acceso.opsPorRegional),
      puedeVerSociodemografica,
      rolesFirmasActivos: rolesFirmas.rolesActivos,
      rolesFirmasRetirados: rolesFirmas.rolesRetirados
    }).replace(/<\/script>/gi, '<\\/script>');

    res.send(html.replace('__CONFIG__', config));
  } catch (err) {
    console.error('[cloud-docs] Error serving page:', err);
    res.status(500).send('<h2>Error interno del servidor</h2>');
  }
});

// API: Listado de trabajadores (Vista Trabajador)
router.get('/api/trabajadores', async (req, res) => {
  try {
    const { usuario, buscar, regional, operacion, estado } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const conds = [];
    const params = [];

    // Filtros de acceso (segmentación regional/operación)
    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro.length) return res.json([]);
      const ph = acceso.operacionesFiltro.map(() => '?').join(',');
      conds.push(`mv.Operación IN (${ph})`);
      params.push(...acceso.operacionesFiltro);
    }

    // Filtros dinámicos de UI
    if (buscar) {
      conds.push('(s.Trabajador COLLATE utf8mb4_general_ci LIKE ? OR CAST(s.`Identificación` AS CHAR) LIKE ?)');
      params.push(`%${buscar}%`, `%${buscar}%`);
    }
    if (regional) {
      conds.push('mv.Regional = ?');
      params.push(regional);
    }
    if (operacion) {
      conds.push('mv.Operación = ?');
      params.push(operacion);
    }
    if (estado) {
      conds.push('mv.Estado = ?');
      params.push(estado);
    }

    const whereClause = conds.length ? `WHERE ${conds.join(' AND ')}` : '';

    // Documentos de firma y tope del listado: Config_Doc_Trabajador (Clasificación "3.")
    // y Config_Parametros CloudDocs / Trabajadores
    const [idsFirma, limite] = await Promise.all([
      configTrabajadores.idsDocumentosFirma(),
      configTrabajadores.maxListado()
    ]);
    const idsSeguros = (idsFirma.length ? idsFirma : [0]).map(n => Number(n) || 0);
    const idsFirmaNum = idsSeguros.join(',');
    const idsFirmaTxt = idsSeguros.map(n => `'${n}'`).join(',');

    const sql = `
      SELECT
        s.Identificación AS identificacion,
        s.Trabajador AS trabajador,
        mv.Operación AS operacion,
        mv.Estado AS estado,
        DATE_FORMAT(mv.max_fecha_ingreso, '%Y-%m-%d') AS fechaIngreso,
        COALESCE(d.doc_count, 0) AS documentosCount,
        f.firmas_ids AS firmasIds
      FROM Maestro_Segmentación s
      JOIN (
        SELECT v1.Identificación, v1.Regional, v1.Operación, v1.Estado, v1.\`Fecha de Ingreso\` AS max_fecha_ingreso
        FROM Maestro_Vinculación v1
        INNER JOIN (
          SELECT Identificación, MAX(\`Fecha de Ingreso\`) AS max_fecha
          FROM Maestro_Vinculación
          GROUP BY Identificación
        ) v2 ON v1.Identificación = v2.Identificación AND v1.\`Fecha de Ingreso\` = v2.max_fecha
      ) mv ON s.Identificación = mv.Identificación
      LEFT JOIN (
        SELECT Identificación, COUNT(*) AS doc_count
        FROM Maestro_docTrabajador
        GROUP BY Identificación
      ) d ON s.Identificación = d.Identificación
      LEFT JOIN (
        SELECT Identificación, GROUP_CONCAT(DISTINCT doc_id) AS firmas_ids
        FROM (
          SELECT Identificación, CAST(TipoDocumento AS UNSIGNED) AS doc_id
          FROM Maestro_docTrabajador
          WHERE TipoDocumento IN (${idsFirmaTxt})
          UNION
          SELECT CAST(h.identificacion AS UNSIGNED) AS Identificación, d.id_config_doc AS doc_id
          FROM Dynamic_hv_aspirante h
          JOIN Dynamic_hv_documentos d ON h.id_aspirante = d.id_aspirante
          WHERE d.id_config_doc IN (${idsFirmaNum})
            AND d.estado IN ('Firmado', 'Aprobado')
        ) uf
        GROUP BY Identificación
      ) f ON s.Identificación = f.Identificación
      ${whereClause}
      ORDER BY mv.max_fecha_ingreso DESC, mv.Operación ASC, mv.Estado ASC, s.Trabajador ASC
      LIMIT ${limite}
    `;

    const [rows] = await pool.execute(sql, params);

    // Firmas requeridas según la operación del trabajador (mismas reglas del portal de firmas).
    // Solo cuentan como firmados los documentos que aplican a su operación.
    const firmasDeOperacion = configTrabajadores.crearResolverFirmasPorOperacion();
    const resultado = await Promise.all(rows.map(async r => {
      const requeridos = await firmasDeOperacion(r.operacion);
      const firmados = new Set(String(r.firmasIds || '').split(',').map(x => Number(x)).filter(Boolean));
      const { firmasIds, ...resto } = r;
      return {
        ...resto,
        firmasCount: requeridos.filter(id => firmados.has(id)).length,
        firmasRequeridas: requeridos.length
      };
    }));
    res.json(resultado);
  } catch (err) {
    console.error('[cloud-docs] GET /api/trabajadores:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Verificar permiso de firmas para un trabajador específico
router.get('/api/trabajador/:id/permiso-firmas', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario, estado } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    let estadoTrabajador = estado;
    if (!estadoTrabajador) {
      const [vinc] = await pool.execute(
        'SELECT Estado FROM Maestro_Vinculación WHERE Identificación = ? ORDER BY `Fecha de Ingreso` DESC LIMIT 1',
        [id]
      );
      estadoTrabajador = vinc.length ? vinc[0].Estado : 'Activo';
    }

    const permitido = await verificarPermisoFirmas(acceso.rol, estadoTrabajador);
    res.json({ ok: true, permitido, rol: acceso.rol, estado: estadoTrabajador });
  } catch (err) {
    console.error('[cloud-docs] GET /api/trabajador/:id/permiso-firmas:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Generar / obtener portal de firmas del trabajador (sin disparar correos automáticos)
router.post('/api/trabajador/:id/generar-portal-firmas', express.json(), async (req, res) => {
  try {
    const { id } = req.params;
    const usuario = req.query.usuario || req.body.usuario;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [vinc] = await pool.execute(
      'SELECT Estado FROM Maestro_Vinculación WHERE Identificación = ? ORDER BY `Fecha de Ingreso` DESC LIMIT 1',
      [id]
    );
    const estadoTrabajador = vinc.length ? vinc[0].Estado : 'Activo';

    const permitido = await verificarPermisoFirmas(acceso.rol, estadoTrabajador);
    if (!permitido) {
      return res.status(403).json({
        error: `Tu rol (${acceso.rol}) no tiene autorización para gestionar firmas de trabajadores ${estadoTrabajador === 'Retirado' ? 'retirados' : 'activos'}.`
      });
    }

    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const detalle = await obtenerDetallePortalTrabajador({ identificacion: id, usuario, baseUrl });
    res.json(detalle);
  } catch (err) {
    console.error('[cloud-docs] POST /api/trabajador/:id/generar-portal-firmas:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Actualizar contacto (teléfono / correo) del trabajador
router.post('/api/trabajador/:id/actualizar-contacto', express.json(), async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario, telefono, correo } = req.body;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    await actualizarContactoTrabajador({ identificacion: id, telefono, correo, usuario });
    res.json({ ok: true });
  } catch (err) {
    console.error('[cloud-docs] POST /api/trabajador/:id/actualizar-contacto:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Enviar correo manual con el enlace del portal
router.post('/api/trabajador/:id/enviar-correo-portal', express.json(), async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario, correo } = req.body;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [vinc] = await pool.execute(
      'SELECT Estado FROM Maestro_Vinculación WHERE Identificación = ? ORDER BY `Fecha de Ingreso` DESC LIMIT 1',
      [id]
    );
    const estadoTrabajador = vinc.length ? vinc[0].Estado : 'Activo';

    const permitido = await verificarPermisoFirmas(acceso.rol, estadoTrabajador);
    if (!permitido) {
      return res.status(403).json({ error: 'No autorizado para enviar portal a este trabajador' });
    }

    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const resultado = await enviarCorreoPortalTrabajador({ identificacion: id, correo, baseUrl, usuario });
    res.json(resultado);
  } catch (err) {
    console.error('[cloud-docs] POST /api/trabajador/:id/enviar-correo-portal:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Documentos de un trabajador específico (Modal de Trabajador)
router.get('/api/trabajador/:id/documentos', async (req, res) => {
  try {
    // Visualizar = OK: solo para quien lo solicitó y por los días de CloudDocs / Solicitudes "Días de vigencia del acceso autorizado"
    const diasViz = await configGeneral.diasVigenciaAcceso();
    const vizT = configGeneral.sqlVisualizarVigente('t', diasViz, req.sesion.id);
    const vizE = configGeneral.sqlVisualizarVigente('e', diasViz, req.sesion.id);
    const { id } = req.params;
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    // Consultamos todos los documentos del trabajador
    const sql = `
      SELECT 
        t.id,
        t.TipoDocumento,
        t.Prefijo,
        c.Documento,
        DATE_FORMAT(t.FechaRegistro, '%Y-%m-%d %H:%i:%s') AS FechaRegistro,
        t.Usuario,
        t.Url,
        t.Observaciones,
        t.Solicitud,
        t.Justificacion_Solicitud,
        t.Estado,
        ${vizT} AS Visualizar,
        t.\`Validación\` AS Validacion
      FROM Maestro_docTrabajador t
      LEFT JOIN Config_Doc_Trabajador c ON c.Id = t.TipoDocumento
      WHERE t.Identificación = ?
      ORDER BY t.FechaRegistro DESC
    `;

    const [rows] = await pool.execute(sql, [id]);

    // Aplicar permiso individual a cada registro
    const result = rows.map(r => {
      let permitido = false;
      const tipo = r.TipoDocumento;

      if (r.Visualizar === 'OK') {
        permitido = true;
      } else if (r.Estado === 'Activo') {
        if (acceso.permisos.doc_activo === 'Todo' || (Array.isArray(acceso.permisos.doc_activo) && acceso.permisos.doc_activo.includes(tipo))) {
          permitido = true;
        }
      } else if (r.Estado === 'Retirado') {
        if (acceso.permisos.doc_retirado === 'Todo' || (Array.isArray(acceso.permisos.doc_retirado) && acceso.permisos.doc_retirado.includes(tipo))) {
          permitido = true;
        }
      }

      return {
        ...r,
        permitido,
        // Protegemos el URL si no tiene permisos de ver
        Url: permitido ? r.Url : null
      };
    });

    res.json(result);
  } catch (err) {
    console.error('[cloud-docs] GET /api/trabajador/:id/documentos:', err);
    res.status(500).json({ error: err.message });
  }
});

// Búsqueda de trabajador en la pestaña Todo: primero se buscan las cédulas en Maestro_Segmentación
// (unas 3.600 filas, rápido) y luego se filtran los documentos con t.Identificación IN (...), que usa
// el índice idx_identificacion_tipo. Antes se cruzaban los ~130.000 documentos con Segmentación y se
// aplicaba LIKE sobre el nombre en cada consulta (listado, total y cada conteo de filtros).
// Busca por nombre o por cédula. Si hay demasiadas coincidencias se usa el método anterior.
const MAX_IDS_BUSQUEDA_TODO = 5000;
async function filtroBusquedaTrabajador(dbPool, buscar, alias = 't') {
  const texto = String(buscar || '').trim();
  if (!texto) return null;
  const [rows] = await dbPool.execute(
    `SELECT \`Identificación\` AS id FROM \`Maestro_Segmentación\`
     WHERE Trabajador COLLATE utf8mb4_general_ci LIKE ? OR CAST(\`Identificación\` AS CHAR) LIKE ?
     LIMIT ${MAX_IDS_BUSQUEDA_TODO + 1}`,
    [`%${texto}%`, `%${texto}%`]
  );
  if (!rows.length) return { cond: '0 = 1', params: [], necesitaJoin: false };
  if (rows.length > MAX_IDS_BUSQUEDA_TODO) {
    return { cond: 'v.Trabajador COLLATE utf8mb4_general_ci LIKE ?', params: [`%${texto}%`], necesitaJoin: true };
  }
  const ids = rows.map(r => Number(r.id)).filter(Number.isFinite);
  return { cond: `${alias}.\`Identificación\` IN (${ids.join(',')})`, params: [], necesitaJoin: false };
}

// Caché en memoria para conteos de trabajadores por tipo de documento (TTL: 60s)
let docTrabajadoresCountCache = {
  data: null,
  expiresAt: 0
};

async function getCachedTrabajadorCounts(dbPool) {
  const now = Date.now();
  if (docTrabajadoresCountCache.data && now < docTrabajadoresCountCache.expiresAt) {
    return docTrabajadoresCountCache.data;
  }
  const [rows] = await dbPool.execute(`
    SELECT TipoDocumento, COUNT(DISTINCT Identificación) AS trabajador_count
    FROM Maestro_docTrabajador
    GROUP BY TipoDocumento
  `);
  const map = {};
  rows.forEach(r => {
    map[String(r.TipoDocumento)] = r.trabajador_count;
  });
  docTrabajadoresCountCache = {
    data: map,
    expiresAt: now + 60 * 1000
  };
  return map;
}

// API: Listado de tipos de documentos (Vista Documentos)
router.get('/api/documentos', async (req, res) => {
  try {
    const { usuario, buscarTrabajador, tipoDoc, tipoRegistro } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const filtroTipo = tipoDoc || tipoRegistro;

    let rows = [];
    const params = [];

    if (buscarTrabajador) {
      const whereTipo = filtroTipo ? 'WHERE c.tipo_doc = ?' : '';
      const sql = `
        SELECT 
          c.Id,
          c.Documento,
          c.Clasificacion,
          c.Prefijo,
          c.tipo_doc,
          c.duplicados,
          COALESCE(t.trabajador_count, 0) AS Trabajadores
        FROM Config_Doc_Trabajador c
        INNER JOIN (
          SELECT TipoDocumento, COUNT(DISTINCT t.Identificación) AS trabajador_count
          FROM Maestro_docTrabajador t
          LEFT JOIN Maestro_Segmentación s ON t.Identificación = s.Identificación
          WHERE s.Trabajador COLLATE utf8mb4_general_ci LIKE ?
          GROUP BY TipoDocumento
        ) t ON c.Id = t.TipoDocumento
        ${whereTipo}
        ORDER BY c.Clasificacion ASC, c.Documento ASC
      `;
      params.push(`%${buscarTrabajador}%`);
      if (filtroTipo) params.push(filtroTipo);
      const [dbRows] = await pool.execute(sql, params);
      rows = dbRows;
    } else {
      const whereTipo = filtroTipo ? 'WHERE c.tipo_doc = ?' : '';
      const sql = `
        SELECT 
          c.Id,
          c.Documento,
          c.Clasificacion,
          c.Prefijo,
          c.tipo_doc,
          c.duplicados
        FROM Config_Doc_Trabajador c
        ${whereTipo}
        ORDER BY c.Clasificacion ASC, c.Documento ASC
      `;
      if (filtroTipo) params.push(filtroTipo);
      const [cRows] = await pool.execute(sql, params);
      const countMap = await getCachedTrabajadorCounts(pool);
      rows = cRows.map(r => ({
        ...r,
        Trabajadores: countMap[String(r.Id)] || 0
      }));
    }

    // Filtrar por permisos del Rol
    const p = acceso.permisos;
    const filtered = rows.filter(r => {
      const id = String(r.Id);
      const allowedActive = p.doc_activo === 'Todo' || (Array.isArray(p.doc_activo) && p.doc_activo.includes(id));
      const allowedRetired = p.doc_retirado === 'Todo' || (Array.isArray(p.doc_retirado) && p.doc_retirado.includes(id));
      const allowedGeneral = p.doc_general === 'Todo' || (Array.isArray(p.doc_general) && p.doc_general.includes(id));
      
      return allowedActive || allowedRetired || allowedGeneral;
    });

    let finalRows = filtered;
    if (filtroTipo) {
      finalRows = finalRows.filter(r => (r.tipo_doc || 'Trabajador').toLowerCase() === filtroTipo.toLowerCase());
    }

    res.json(finalRows);
  } catch (err) {
    console.error('[cloud-docs] GET /api/documentos:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Registros específicos de un tipo de documento (Modal de Documentos)
router.get('/api/documento/:id/registros', async (req, res) => {
  try {
    // Visualizar = OK: solo para quien lo solicitó y por los días de CloudDocs / Solicitudes "Días de vigencia del acceso autorizado"
    const diasViz = await configGeneral.diasVigenciaAcceso();
    const vizT = configGeneral.sqlVisualizarVigente('t', diasViz, req.sesion.id);
    const vizE = configGeneral.sqlVisualizarVigente('e', diasViz, req.sesion.id);
    const { id } = req.params;
    const { usuario, regional, operacion, buscarTrabajador } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    // Consultamos el tipo de documento para saber si es de Trabajador o General
    const [cRows] = await pool.execute('SELECT tipo_doc, Documento FROM Config_Doc_Trabajador WHERE Id = ?', [id]);
    if (!cRows.length) return res.status(404).json({ error: 'Documento no encontrado en configuración' });

    const configDoc = cRows[0];
    let sql = '';
    const params = [];

    // Construir WHERE regional/operacion
    const conds = [];
    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro.length) return res.json([]);
      const ph = acceso.operacionesFiltro.map(() => '?').join(',');
      conds.push(`t.Operación IN (${ph})`);
      params.push(...acceso.operacionesFiltro);
    }
    if (regional) {
      conds.push('t.Regional = ?');
      params.push(regional);
    }
    if (operacion) {
      conds.push('t.Operación = ?');
      params.push(operacion);
    }
    if (buscarTrabajador) {
      if (configDoc.tipo_doc === 'Trabajador') {
        conds.push('v.Trabajador COLLATE utf8mb4_general_ci LIKE ?');
        params.push(`%${buscarTrabajador}%`);
      } else {
        conds.push('0 = 1');
      }
    }

    if (configDoc.tipo_doc === 'Trabajador') {
      conds.push('t.TipoDocumento = ?');
      params.push(id);
      const whereClause = conds.length ? `WHERE ${conds.join(' AND ')}` : '';

      sql = `
        SELECT 
          t.id,
          t.Identificación,
          v.Trabajador AS TrabajadorNombre,
          t.Regional,
          t.Operación,
          t.Estado,
          DATE_FORMAT(t.FechaRegistro, '%Y-%m-%d %H:%i:%s') AS FechaRegistro,
          t.Usuario,
          t.Url,
          t.Solicitud,
          t.Justificacion_Solicitud,
          ${vizT} AS Visualizar,
          'Trabajador' AS tipo_registro
        FROM Maestro_docTrabajador t
        LEFT JOIN Maestro_Segmentación v ON t.Identificación = v.Identificación
        ${whereClause}
        ORDER BY t.FechaRegistro DESC
      `;
    } else {
      // General/Empresa
      conds.push('t.TipoDocumento = ?');
      params.push(id);
      const whereClause = conds.length ? `WHERE ${conds.join(' AND ')}` : '';

      sql = `
        SELECT 
          t.id,
          NULL AS Identificación,
          NULL AS TrabajadorNombre,
          t.Regional,
          t.Operación,
          NULL AS Estado,
          DATE_FORMAT(t.FechaRegistro, '%Y-%m-%d %H:%i:%s') AS FechaRegistro,
          t.Usuario,
          t.Url,
          t.Solicitud,
          t.Justificacion_Solicitud,
          ${vizT} AS Visualizar,
          t.Mes,
          t.\`Año\` AS Anio,
          'General' AS tipo_registro
        FROM Maestro_docEmpresa t
        ${whereClause}
        ORDER BY t.FechaRegistro DESC
      `;
    }

    const [rows] = await pool.execute(sql, params);

    // Calcular indicador "permitido" para cada fila
    const p = acceso.permisos;
    const result = rows.map(r => {
      let permitido = false;
      if (r.Visualizar === 'OK') {
        permitido = true;
      } else if (r.tipo_registro === 'Trabajador') {
        if (r.Estado === 'Activo') {
          if (p.doc_activo === 'Todo' || (Array.isArray(p.doc_activo) && p.doc_activo.includes(id))) {
            permitido = true;
          }
        } else if (r.Estado === 'Retirado') {
          if (p.doc_retirado === 'Todo' || (Array.isArray(p.doc_retirado) && p.doc_retirado.includes(id))) {
            permitido = true;
          }
        }
      } else {
        // General
        if (p.doc_general === 'Todo' || (Array.isArray(p.doc_general) && p.doc_general.includes(id))) {
          permitido = true;
        }
      }

      return {
        ...r,
        permitido,
        Url: permitido ? r.Url : null
      };
    });

    res.json(result);
  } catch (err) {
    console.error('[cloud-docs] GET /api/documento/:id/registros:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Consolidado General (Vista Todo)
router.get('/api/todo', async (req, res) => {
  try {
    // Visualizar = OK: solo para quien lo solicitó y por los días de CloudDocs / Solicitudes "Días de vigencia del acceso autorizado"
    const diasViz = await configGeneral.diasVigenciaAcceso();
    const vizT = configGeneral.sqlVisualizarVigente('t', diasViz, req.sesion.id);
    const vizE = configGeneral.sqlVisualizarVigente('e', diasViz, req.sesion.id);
    const { usuario, buscar, regional, operacion, tipoDocumento, estado, tipoRegistro, validacion, page, limit } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    // Filtros de acceso (segmentación regional/operación)
    const condsTrab = [];
    const condsGen = [];
    const paramsTrab = [];
    const paramsGen = [];

    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro.length) return res.json({ data: [], total: 0, page: 1, limit: 100, totalPages: 1 });
      const ph = acceso.operacionesFiltro.map(() => '?').join(',');
      condsTrab.push('t.Operación IN (' + ph + ')');
      condsGen.push('e.Operación IN (' + ph + ')');
      paramsTrab.push(...acceso.operacionesFiltro);
      paramsGen.push(...acceso.operacionesFiltro);
    }

    if (regional) {
      condsTrab.push('t.Regional = ?');
      condsGen.push('e.Regional = ?');
      paramsTrab.push(regional);
      paramsGen.push(regional);
    }
    if (operacion) {
      condsTrab.push('t.Operación = ?');
      condsGen.push('e.Operación = ?');
      paramsTrab.push(operacion);
      paramsGen.push(operacion);
    }

    // Filtro de Tipo de Documento
    if (tipoDocumento) {
      condsTrab.push('t.TipoDocumento = ?');
      paramsTrab.push(tipoDocumento);

      condsGen.push('e.TipoDocumento = ?');
      paramsGen.push(tipoDocumento);
    }

    // Filtro de Estado
    if (estado) {
      condsTrab.push('t.Estado = ?');
      paramsTrab.push(estado);

      condsGen.push('0 = 1');
    }

    // Filtro de Validación
    if (validacion) {
      if (validacion === 'PEND') {
        condsTrab.push('(t.Validación = ? OR t.Validación IS NULL OR t.Validación = "")');
        condsGen.push('(e.Validación = ? OR e.Validación IS NULL OR e.Validación = "")');
      } else {
        condsTrab.push('t.Validación = ?');
        condsGen.push('e.Validación = ?');
      }
      paramsTrab.push(validacion);
      paramsGen.push(validacion);
    }

    // Filtro de búsqueda textual (sólo por trabajador)
    // Búsqueda por nombre o cédula (ver filtroBusquedaTrabajador)
    const busquedaTrab = await filtroBusquedaTrabajador(pool, buscar, 't');
    if (busquedaTrab) {
      condsTrab.push(busquedaTrab.cond);
      paramsTrab.push(...busquedaTrab.params);
      condsGen.push('0 = 1');
    }

    // Aplicar filtros de roles (Config_Rol) en la base de datos para restringir visualización general
    const roleFilterTrab = construirFiltroRolTrabajador(acceso.permisos, 't');
    const roleFilterGen = construirFiltroRolGeneral(acceso.permisos, 'e');

    condsTrab.push(roleFilterTrab);
    condsGen.push(roleFilterGen);

    const whereTrab = condsTrab.length ? ('WHERE ' + condsTrab.join(' AND ')) : '';
    const whereGen = condsGen.length ? ('WHERE ' + condsGen.join(' AND ')) : '';

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(500, Math.max(10, parseInt(limit, 10) || 100));
    const offset = (pageNum - 1) * limitNum;

    // Conteo total para paginación
    let total = 0;
    const joinSegTrab = busquedaTrab && busquedaTrab.necesitaJoin ? 'LEFT JOIN Maestro_Segmentación v ON t.Identificación = v.Identificación' : '';
    if (tipoRegistro === 'Trabajador') {
      const [cntRows] = await pool.query(
        'SELECT COUNT(*) AS total FROM Maestro_docTrabajador t ' + joinSegTrab + ' ' + whereTrab,
        paramsTrab
      );
      total = cntRows[0]?.total || 0;
    } else if (tipoRegistro === 'General') {
      const [cntRows] = await pool.query(
        'SELECT COUNT(*) AS total FROM Maestro_docEmpresa e ' + whereGen,
        paramsGen
      );
      total = cntRows[0]?.total || 0;
    } else {
      const [[cntTRows], [cntGRows]] = await Promise.all([
        pool.query('SELECT COUNT(*) AS total FROM Maestro_docTrabajador t ' + joinSegTrab + ' ' + whereTrab, paramsTrab),
        pool.query('SELECT COUNT(*) AS total FROM Maestro_docEmpresa e ' + whereGen, paramsGen)
      ]);
      total = (cntTRows[0]?.total || 0) + (cntGRows[0]?.total || 0);
    }

    const selectTrab = [
      'SELECT',
      "  'Trabajador' AS tipo_registro,",
      '  t.id,',
      '  t.TipoDocumento,',
      '  t.Prefijo,',
      '  c.Documento,',
      '  t.Identificación AS Identificacion,',
      '  v.Trabajador AS TrabajadorNombre,',
      '  t.Operación,',
      '  t.Estado,',
      '  t.Validación AS Validacion,',
      "  DATE_FORMAT(t.FechaRegistro, '%Y-%m-%d %H:%i:%s') AS FechaRegistro,",
      '  t.Usuario,',
      '  t.Observaciones,',
      '  t.Url,',
      '  t.Solicitud,',
      '  t.Justificacion_Solicitud,',
      '  ' + vizT + ' AS Visualizar,',
      '  NULL AS Mes,',
      '  NULL AS Anio',
      'FROM Maestro_docTrabajador t',
      'LEFT JOIN Config_Doc_Trabajador c ON c.Id = t.TipoDocumento',
      'LEFT JOIN Maestro_Segmentación v ON t.Identificación = v.Identificación',
      whereTrab
    ].join('\n');

    const selectGen = [
      'SELECT',
      "  'General' AS tipo_registro,",
      '  e.id,',
      '  e.TipoDocumento,',
      '  e.Prefijo,',
      '  c.Documento,',
      '  NULL AS Identificacion,',
      '  NULL AS TrabajadorNombre,',
      '  e.Operación,',
      '  NULL AS Estado,',
      '  e.Validación AS Validacion,',
      "  DATE_FORMAT(e.FechaRegistro, '%Y-%m-%d %H:%i:%s') AS FechaRegistro,",
      '  e.Usuario,',
      '  e.Observaciones,',
      '  e.Url,',
      '  e.Solicitud,',
      '  e.Justificacion_Solicitud,',
      '  ' + vizE + ' AS Visualizar,',
      '  e.Mes,',
      '  e.Año AS Anio',
      'FROM Maestro_docEmpresa e',
      'LEFT JOIN Config_Doc_Trabajador c ON c.Id = e.TipoDocumento',
      whereGen
    ].join('\n');

    let sql = '';
    let allParams = [];

    // Rendimiento: cada parte se ordena por la fecha real (columna con índice: idx_mdt_fecharegistro,
    // idx_mdt_reg_op_fecha, idx_mde_fecharegistro...) y se corta en las filas que necesita la página
    // (offset + limit). Antes se armaban todas las filas (~130.000) y se ordenaban por el texto de
    // DATE_FORMAT, que no puede usar índices. El orden final por el texto 'AAAA-MM-DD HH:MM:SS' es el
    // mismo que por la fecha.
    const filasHastaPagina = offset + limitNum;
    const parteTrab = '(' + selectTrab + '\nORDER BY t.FechaRegistro DESC\nLIMIT ?)';
    const parteGen = '(' + selectGen + '\nORDER BY e.FechaRegistro DESC\nLIMIT ?)';

    if (tipoRegistro === 'Trabajador') {
      sql = 'SELECT * FROM ' + parteTrab + ' combined ORDER BY combined.FechaRegistro DESC LIMIT ? OFFSET ?';
      allParams = [...paramsTrab, filasHastaPagina, limitNum, offset];
    } else if (tipoRegistro === 'General') {
      sql = 'SELECT * FROM ' + parteGen + ' combined ORDER BY combined.FechaRegistro DESC LIMIT ? OFFSET ?';
      allParams = [...paramsGen, filasHastaPagina, limitNum, offset];
    } else {
      sql = [
        'SELECT * FROM (',
        parteTrab,
        'UNION ALL',
        parteGen,
        ') combined',
        'ORDER BY combined.FechaRegistro DESC',
        'LIMIT ? OFFSET ?'
      ].join('\n');
      allParams = [...paramsTrab, filasHastaPagina, ...paramsGen, filasHastaPagina, limitNum, offset];
    }

    const [rows] = await pool.query(sql, allParams);

    // Calcular indicador "permitido"
    const p = acceso.permisos;
    const result = rows.map(r => {
      let permitido = false;

      if (r.Visualizar === 'OK') {
        permitido = true;
      } else if (r.tipo_registro === 'Trabajador') {
        const id = r.TipoDocumento;
        if (r.Estado === 'Activo') {
          if (p.doc_activo === 'Todo' || (Array.isArray(p.doc_activo) && p.doc_activo.includes(id))) {
            permitido = true;
          }
        } else if (r.Estado === 'Retirado') {
          if (p.doc_retirado === 'Todo' || (Array.isArray(p.doc_retirado) && p.doc_retirado.includes(id))) {
            permitido = true;
          }
        }
      } else {
        const id = r.TipoDocumento;
        if (p.doc_general === 'Todo' || (Array.isArray(p.doc_general) && p.doc_general.includes(id))) {
          permitido = true;
        }
      }

      return {
        ...r,
        permitido,
        Url: permitido ? r.Url : null
      };
    });

    res.json({
      data: result,
      total,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.ceil(total / limitNum) || 1
    });
  } catch (err) {
    console.error('[cloud-docs] GET /api/todo:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Doc Retiros (Pestaña Doc Retiros)
router.get('/api/docretiros', async (req, res) => {
  try {
    // Visualizar = OK: solo para quien lo solicitó y por los días de CloudDocs / Solicitudes "Días de vigencia del acceso autorizado"
    const diasViz = await configGeneral.diasVigenciaAcceso();
    const vizT = configGeneral.sqlVisualizarVigente('t', diasViz, req.sesion.id);
    const vizE = configGeneral.sqlVisualizarVigente('e', diasViz, req.sesion.id);
    const { usuario, buscar, regional, operacion, tipoDocumento, estado, validacion } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    // Clasificación y tope: Config_Parametros CloudDocs / DocRetiros
    const [condClasif, limiteRet] = await Promise.all([
      configDocRetiros.sqlClasificacionRetiro('c'),
      configDocRetiros.maxListado()
    ]);
    const conds = [condClasif];
    const params = [];

    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro.length) return res.json([]);
      const ph = acceso.operacionesFiltro.map(() => '?').join(',');
      conds.push(`t.Operación IN (${ph})`);
      params.push(...acceso.operacionesFiltro);
    }

    if (regional) {
      conds.push('t.Regional = ?');
      params.push(regional);
    }
    if (operacion) {
      conds.push('t.Operación = ?');
      params.push(operacion);
    }
    if (tipoDocumento) {
      conds.push('t.TipoDocumento = ?');
      params.push(tipoDocumento);
    }
    if (estado) {
      conds.push('t.Estado = ?');
      params.push(estado);
    }
    if (validacion) {
      if (validacion === 'PEND') {
        conds.push('(t.Validación = ? OR t.Validación IS NULL OR t.Validación = "")');
      } else {
        conds.push('t.Validación = ?');
      }
      params.push(validacion);
    }
    if (buscar) {
      conds.push('v.Trabajador COLLATE utf8mb4_general_ci LIKE ?');
      params.push(`%${buscar}%`);
    }

    // Role filter
    const roleFilter = construirFiltroRolTrabajador(acceso.permisos, 't');
    conds.push(roleFilter);

    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';

    const sql = `
      SELECT 
        'Trabajador' AS tipo_registro,
        t.id,
        t.TipoDocumento,
        t.Prefijo,
        c.Documento,
        t.Identificación AS Identificacion,
        v.Trabajador AS TrabajadorNombre,
        t.Operación,
        t.Estado,
        t.\`Validación\` AS Validacion,
        DATE_FORMAT(t.FechaRegistro, '%Y-%m-%d %H:%i:%s') AS FechaRegistro,
        t.Usuario,
        t.Observaciones,
        t.Url,
        t.Solicitud,
        t.Justificacion_Solicitud,
        ${vizT} AS Visualizar,
        DATE_FORMAT(rv.fecha_retiro, '%Y-%m-%d') AS FechaRetiro,
        rv.motivo_retiro AS MotivoRetiro
      FROM Maestro_docTrabajador t
      LEFT JOIN Config_Doc_Trabajador c ON c.Id = t.TipoDocumento
      LEFT JOIN Maestro_Segmentación v ON t.Identificación = v.Identificación
      LEFT JOIN (
        SELECT \`Identificación\` AS ident, \`Fecha de Ingreso\` AS fi,
               MAX(\`Fecha de Retiro\`) AS fecha_retiro, MAX(\`Motivo del Retiro\`) AS motivo_retiro
        FROM Maestro_Vinculación
        GROUP BY \`Identificación\`, \`Fecha de Ingreso\`
      ) rv ON rv.ident = t.Identificación AND rv.fi = t.Fecha_Ingreso
      ${where}
      ORDER BY t.FechaRegistro DESC
      LIMIT ${limiteRet}
    `;

    const [rows] = await pool.execute(sql, params);

    // Access permissions map
    const p = acceso.permisos;
    const result = rows.map(r => {
      let permitido = false;
      if (r.Visualizar === 'OK') {
        permitido = true;
      } else {
        const id = r.TipoDocumento;
        if (r.Estado === 'Activo') {
          if (p.doc_activo === 'Todo' || (Array.isArray(p.doc_activo) && p.doc_activo.includes(id))) {
            permitido = true;
          }
        } else if (r.Estado === 'Retirado') {
          if (p.doc_retirado === 'Todo' || (Array.isArray(p.doc_retirado) && p.doc_retirado.includes(id))) {
            permitido = true;
          }
        }
      }

      return {
        ...r,
        permitido,
        Url: permitido ? r.Url : null
      };
    });

    res.json(result);
  } catch (err) {
    console.error('[cloud-docs] GET /api/docretiros:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Doc. Retiros › Faltantes por trabajador (ver services/docRetirosFaltantes.js)
router.get('/api/docretiros/faltantes', async (req, res) => {
  try {
    const { usuario, desde, hasta, regional, operacion, buscar } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!acceso.secciones.some(sec => String(sec).toLowerCase() === 'docretiros')) {
      return res.status(403).json({ error: 'Tu rol no tiene acceso a Doc. Retiros' });
    }

    const resultado = await faltantesPorTrabajador({ acceso, desde, hasta, regional, operacion, buscar: (buscar || '').trim() });
    res.json(resultado);
  } catch (err) {
    console.error('[cloud-docs] GET /api/docretiros/faltantes:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Obtener conteos dinámicos para los filtros (Faceted Search)
router.get('/api/conteos', async (req, res) => {
  try {
    const { usuario, activeTab, buscar, regional, operacion, estado, tipoDocumento, tipoRegistro, estadoSolicitud, validacion } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const response = {
      regionales: {},
      operaciones: {},
      estados: {},
      tiposRegistro: {},
      estadosSolicitud: {},
      tiposDocumento: {},
      validation: {}
    };

    if (activeTab === 'trabajador') {
      // 1. Regionales
      const regConds = [];
      const regParams = [];
      if (!acceso.sinFiltro) {
        regConds.push(`mv.Operación IN (${acceso.operacionesFiltro.map(()=>'?').join(',')})`);
        regParams.push(...acceso.operacionesFiltro);
      }
      if (buscar) {
        regConds.push('s.Trabajador COLLATE utf8mb4_general_ci LIKE ?');
        regParams.push(`%${buscar}%`);
      }
      if (estado) {
        regConds.push('mv.Estado = ?');
        regParams.push(estado);
      }
      if (operacion) {
        regConds.push('mv.Operación = ?');
        regParams.push(operacion);
      }
      const regWhere = regConds.length ? `WHERE ${regConds.join(' AND ')}` : '';
      const [regRows] = await pool.execute(
        `SELECT mv.Regional, COUNT(*) AS total
         FROM Maestro_Segmentación s
         JOIN (
           SELECT v1.Identificación, v1.Regional, v1.Operación, v1.Estado
           FROM Maestro_Vinculación v1
           INNER JOIN (
             SELECT Identificación, MAX(\`Fecha de Ingreso\`) AS max_fecha
             FROM Maestro_Vinculación
             GROUP BY Identificación
           ) v2 ON v1.Identificación = v2.Identificación AND v1.\`Fecha de Ingreso\` = v2.max_fecha
         ) mv ON s.Identificación = mv.Identificación
         ${regWhere}
         GROUP BY mv.Regional`,
        regParams
      );
      regRows.forEach(r => { if (r.Regional) response.regionales[r.Regional] = r.total; });

      // 2. Operaciones
      const opConds = [];
      const opParams = [];
      if (!acceso.sinFiltro) {
        opConds.push(`mv.Operación IN (${acceso.operacionesFiltro.map(()=>'?').join(',')})`);
        opParams.push(...acceso.operacionesFiltro);
      }
      if (buscar) {
        opConds.push('s.Trabajador COLLATE utf8mb4_general_ci LIKE ?');
        opParams.push(`%${buscar}%`);
      }
      if (estado) {
        opConds.push('mv.Estado = ?');
        opParams.push(estado);
      }
      if (regional) {
        opConds.push('mv.Regional = ?');
        opParams.push(regional);
      }
      const opWhere = opConds.length ? `WHERE ${opConds.join(' AND ')}` : '';
      const [opRows] = await pool.execute(
        `SELECT mv.Operación, COUNT(*) AS total
         FROM Maestro_Segmentación s
         JOIN (
           SELECT v1.Identificación, v1.Regional, v1.Operación, v1.Estado
           FROM Maestro_Vinculación v1
           INNER JOIN (
             SELECT Identificación, MAX(\`Fecha de Ingreso\`) AS max_fecha
             FROM Maestro_Vinculación
             GROUP BY Identificación
           ) v2 ON v1.Identificación = v2.Identificación AND v1.\`Fecha de Ingreso\` = v2.max_fecha
         ) mv ON s.Identificación = mv.Identificación
         ${opWhere}
         GROUP BY mv.Operación`,
        opParams
      );
      opRows.forEach(o => { if (o.Operación) response.operaciones[o.Operación] = o.total; });

      // 3. Estados
      const estConds = [];
      const estParams = [];
      if (!acceso.sinFiltro) {
        estConds.push(`mv.Operación IN (${acceso.operacionesFiltro.map(()=>'?').join(',')})`);
        estParams.push(...acceso.operacionesFiltro);
      }
      if (buscar) {
        estConds.push('s.Trabajador COLLATE utf8mb4_general_ci LIKE ?');
        estParams.push(`%${buscar}%`);
      }
      if (regional) {
        estConds.push('mv.Regional = ?');
        estParams.push(regional);
      }
      if (operacion) {
        estConds.push('mv.Operación = ?');
        estParams.push(operacion);
      }
      const estWhere = estConds.length ? `WHERE ${estConds.join(' AND ')}` : '';
      const [estRows] = await pool.execute(
        `SELECT mv.Estado, COUNT(*) AS total
         FROM Maestro_Segmentación s
         JOIN (
           SELECT v1.Identificación, v1.Regional, v1.Operación, v1.Estado
           FROM Maestro_Vinculación v1
           INNER JOIN (
             SELECT Identificación, MAX(\`Fecha de Ingreso\`) AS max_fecha
             FROM Maestro_Vinculación
             GROUP BY Identificación
           ) v2 ON v1.Identificación = v2.Identificación AND v1.\`Fecha de Ingreso\` = v2.max_fecha
         ) mv ON s.Identificación = mv.Identificación
         ${estWhere}
         GROUP BY mv.Estado`,
        estParams
      );
      estRows.forEach(e => { if (e.Estado) response.estados[e.Estado] = e.total; });
    }

    else if (activeTab === 'documento') {
      // 1. Regionales
      const regConds = [];
      const regParams = [];
      if (!acceso.sinFiltro) {
        regConds.push(`t.Operación IN (${acceso.operacionesFiltro.map(()=>'?').join(',')})`);
        regParams.push(...acceso.operacionesFiltro);
      }
      if (buscar) {
        regConds.push('s.Trabajador COLLATE utf8mb4_general_ci LIKE ?');
        regParams.push(`%${buscar}%`);
      }
      if (operacion) {
        regConds.push('t.Operación = ?');
        regParams.push(operacion);
      }
      const regWhere = regConds.length ? `WHERE ${regConds.join(' AND ')}` : '';
      const joinRegSeg = buscar ? 'LEFT JOIN Maestro_Segmentación s ON t.Identificación = s.Identificación' : '';
      const [regRows] = await pool.execute(
        `SELECT t.Regional, COUNT(*) AS total
         FROM Maestro_docTrabajador t
         ${joinRegSeg}
         ${regWhere}
         GROUP BY t.Regional`,
        regParams
      );
      regRows.forEach(r => { if (r.Regional) response.regionales[r.Regional] = r.total; });

      // 2. Operaciones
      const opConds = [];
      const opParams = [];
      if (!acceso.sinFiltro) {
        opConds.push(`t.Operación IN (${acceso.operacionesFiltro.map(()=>'?').join(',')})`);
        opParams.push(...acceso.operacionesFiltro);
      }
      if (buscar) {
        opConds.push('s.Trabajador COLLATE utf8mb4_general_ci LIKE ?');
        opParams.push(`%${buscar}%`);
      }
      if (regional) {
        opConds.push('t.Regional = ?');
        opParams.push(regional);
      }
      const opWhere = opConds.length ? `WHERE ${opConds.join(' AND ')}` : '';
      const joinOpSeg = buscar ? 'LEFT JOIN Maestro_Segmentación s ON t.Identificación = s.Identificación' : '';
      const [opRows] = await pool.execute(
        `SELECT t.Operación, COUNT(*) AS total
         FROM Maestro_docTrabajador t
         ${joinOpSeg}
         ${opWhere}
         GROUP BY t.Operación`,
        opParams
      );
      opRows.forEach(o => { if (o.Operación) response.operaciones[o.Operación] = o.total; });

      // 3. Tipos de Registro (Trabajador vs General)
      const p = acceso.permisos;
      let docSql = `SELECT Id, tipo_doc FROM Config_Doc_Trabajador`;
      const docParams = [];
      if (buscar) {
        docSql = `
          SELECT c.Id, c.tipo_doc
          FROM Config_Doc_Trabajador c
          INNER JOIN (
            SELECT TipoDocumento
            FROM Maestro_docTrabajador t
            LEFT JOIN Maestro_Segmentación s ON t.Identificación = s.Identificación
            WHERE s.Trabajador COLLATE utf8mb4_general_ci LIKE ?
            GROUP BY TipoDocumento
          ) t ON c.Id = t.TipoDocumento
        `;
        docParams.push(`%${buscar}%`);
      }
      const [docRows] = await pool.execute(docSql, docParams);
      let trabCount = 0;
      let genCount = 0;
      docRows.forEach(r => {
        const id = String(r.Id);
        const allowedActive = p.doc_activo === 'Todo' || (Array.isArray(p.doc_activo) && p.doc_activo.includes(id));
        const allowedRetired = p.doc_retirado === 'Todo' || (Array.isArray(p.doc_retirado) && p.doc_retirado.includes(id));
        const allowedGeneral = p.doc_general === 'Todo' || (Array.isArray(p.doc_general) && p.doc_general.includes(id));
        if (allowedActive || allowedRetired || allowedGeneral) {
          if (r.tipo_doc === 'General') {
            genCount++;
          } else {
            trabCount++;
          }
        }
      });
      response.tiposRegistro['Trabajador'] = trabCount;
      response.tiposRegistro['General'] = genCount;
    }

    else if (activeTab === 'todo') {
      const busquedaTodo = await filtroBusquedaTrabajador(pool, buscar, 't');
      const buildFiltersTodoLocal = (buscarVal, regionalVal, operacionVal, tipoDocumentoVal, estadoVal, tipoRegistroVal, validacionVal) => {
        const cT = [];
        const pT = [];
        const cG = [];
        const pG = [];

        if (!acceso.sinFiltro) {
          cT.push(`t.Operación IN (${acceso.operacionesFiltro.map(()=>'?').join(',')})`);
          cG.push(`e.Operación IN (${acceso.operacionesFiltro.map(()=>'?').join(',')})`);
          pT.push(...acceso.operacionesFiltro);
          pG.push(...acceso.operacionesFiltro);
        }

        if (buscarVal && busquedaTodo) {
          cT.push(busquedaTodo.cond);
          pT.push(...busquedaTodo.params);
          cG.push('0 = 1');
        }

        if (regionalVal) {
          cT.push('t.Regional = ?'); pT.push(regionalVal);
          cG.push('e.Regional = ?'); pG.push(regionalVal);
        }

        if (operacionVal) {
          cT.push('t.Operación = ?'); pT.push(operacionVal);
          cG.push('e.Operación = ?'); pG.push(operacionVal);
        }

        if (tipoDocumentoVal) {
          cT.push('t.TipoDocumento = ?'); pT.push(tipoDocumentoVal);
          cG.push('e.TipoDocumento = ?'); pG.push(tipoDocumentoVal);
        }

        if (estadoVal) {
          cT.push('t.Estado = ?'); pT.push(estadoVal);
          cG.push('0 = 1');
        }

        if (validacionVal) {
          if (validacionVal === 'PEND') {
            cT.push('(t.Validación = ? OR t.Validación IS NULL OR t.Validación = "")');
            cG.push('(e.Validación = ? OR e.Validación IS NULL OR e.Validación = "")');
          } else {
            cT.push('t.Validación = ?');
            cG.push('e.Validación = ?');
          }
          pT.push(validacionVal);
          pG.push(validacionVal);
        }

        cT.push(construirFiltroRolTrabajador(acceso.permisos, 't'));
        cG.push(construirFiltroRolGeneral(acceso.permisos, 'e'));

        return { cT, pT, cG, pG };
      };

      const joinSegTodo = busquedaTodo && busquedaTodo.necesitaJoin ? 'LEFT JOIN Maestro_Segmentación v ON t.Identificación = v.Identificación' : '';

      // 1. Regionales (Excluye Regional)
      const rF = buildFiltersTodoLocal(buscar, null, operacion, tipoDocumento, estado, tipoRegistro, validacion);
      if (tipoRegistro !== 'General') {
        const [rowsT] = await pool.execute(`
          SELECT t.Regional, COUNT(*) AS total FROM Maestro_docTrabajador t ${joinSegTodo} WHERE ${rF.cT.join(' AND ')} GROUP BY t.Regional
        `, rF.pT);
        rowsT.forEach(r => { if (r.Regional) response.regionales[r.Regional] = (response.regionales[r.Regional] || 0) + r.total; });
      }
      if (tipoRegistro !== 'Trabajador') {
        const [rowsG] = await pool.execute(`
          SELECT e.Regional, COUNT(*) AS total FROM Maestro_docEmpresa e WHERE ${rF.cG.join(' AND ')} GROUP BY e.Regional
        `, rF.pG);
        rowsG.forEach(r => { if (r.Regional) response.regionales[r.Regional] = (response.regionales[r.Regional] || 0) + r.total; });
      }

      // 2. Operaciones (Excluye Operación)
      const oF = buildFiltersTodoLocal(buscar, regional, null, tipoDocumento, estado, tipoRegistro, validacion);
      if (tipoRegistro !== 'General') {
        const [rowsT] = await pool.execute(`
          SELECT t.Operación, COUNT(*) AS total FROM Maestro_docTrabajador t ${joinSegTodo} WHERE ${oF.cT.join(' AND ')} GROUP BY t.Operación
        `, oF.pT);
        rowsT.forEach(r => { if (r.Operación) response.operaciones[r.Operación] = (response.operaciones[r.Operación] || 0) + r.total; });
      }
      if (tipoRegistro !== 'Trabajador') {
        const [rowsG] = await pool.execute(`
          SELECT e.Operación, COUNT(*) AS total FROM Maestro_docEmpresa e WHERE ${oF.cG.join(' AND ')} GROUP BY e.Operación
        `, oF.pG);
        rowsG.forEach(r => { if (r.Operación) response.operaciones[r.Operación] = (response.operaciones[r.Operación] || 0) + r.total; });
      }

      // 3. Estados (Excluye Estado, Trabajador sólo - counts UNIQUE worker IDs)
      const eF = buildFiltersTodoLocal(buscar, regional, operacion, tipoDocumento, null, tipoRegistro, validacion);
      if (tipoRegistro !== 'General') {
        const [rowsT] = await pool.execute(`
          SELECT t.Estado, COUNT(DISTINCT t.Identificación) AS total FROM Maestro_docTrabajador t ${joinSegTodo} WHERE ${eF.cT.join(' AND ')} GROUP BY t.Estado
        `, eF.pT);
        rowsT.forEach(r => { if (r.Estado) response.estados[r.Estado] = r.total; });
      }

      // 4. Tipos Registro
      const trF = buildFiltersTodoLocal(buscar, regional, operacion, tipoDocumento, estado, null, validacion);
      if (tipoRegistro !== 'General') {
        const [rowsT] = await pool.execute(`
          SELECT COUNT(*) AS total FROM Maestro_docTrabajador t ${joinSegTodo} WHERE ${trF.cT.join(' AND ')}
        `, trF.pT);
        response.tiposRegistro['Trabajador'] = rowsT[0].total || 0;
      }
      if (tipoRegistro !== 'Trabajador') {
        const [rowsG] = await pool.execute(`
          SELECT COUNT(*) AS total FROM Maestro_docEmpresa e WHERE ${trF.cG.join(' AND ')}
        `, trF.pG);
        response.tiposRegistro['General'] = rowsG[0].total || 0;
      }

      // 5. Tipos Documento (Excluye TipoDocumento)
      const tdF = buildFiltersTodoLocal(buscar, regional, operacion, null, estado, tipoRegistro, validacion);
      if (tipoRegistro !== 'General') {
        const [rowsT] = await pool.execute(`
          SELECT t.TipoDocumento, COUNT(*) AS total FROM Maestro_docTrabajador t ${joinSegTodo} WHERE ${tdF.cT.join(' AND ')} GROUP BY t.TipoDocumento
        `, tdF.pT);
        rowsT.forEach(r => { if (r.TipoDocumento) response.tiposDocumento[r.TipoDocumento] = (response.tiposDocumento[r.TipoDocumento] || 0) + r.total; });
      }
      if (tipoRegistro !== 'Trabajador') {
        const [rowsG] = await pool.execute(`
          SELECT e.TipoDocumento, COUNT(*) AS total FROM Maestro_docEmpresa e WHERE ${tdF.cG.join(' AND ')} GROUP BY e.TipoDocumento
        `, tdF.pG);
        rowsG.forEach(r => { if (r.TipoDocumento) response.tiposDocumento[r.TipoDocumento] = (response.tiposDocumento[r.TipoDocumento] || 0) + r.total; });
      }

      // 6. Validación (Excluye Validación)
      const valF = buildFiltersTodoLocal(buscar, regional, operacion, tipoDocumento, estado, tipoRegistro, null);
      if (tipoRegistro !== 'General') {
        const [rowsT] = await pool.execute(`
          SELECT COALESCE(t.Validación, 'PEND') AS val, COUNT(*) AS total 
          FROM Maestro_docTrabajador t 
          ${joinSegTodo} 
          WHERE ${valF.cT.join(' AND ')} 
          GROUP BY COALESCE(t.Validación, 'PEND')
        `, valF.pT);
        rowsT.forEach(r => {
          const label = r.val === '' ? 'PEND' : r.val;
          response.validation[label] = (response.validation[label] || 0) + r.total;
        });
      }
      if (tipoRegistro !== 'Trabajador') {
        const [rowsG] = await pool.execute(`
          SELECT COALESCE(e.Validación, 'PEND') AS val, COUNT(*) AS total 
          FROM Maestro_docEmpresa e 
          WHERE ${valF.cG.join(' AND ')} 
          GROUP BY COALESCE(e.Validación, 'PEND')
        `, valF.pG);
        rowsG.forEach(r => {
          const label = r.val === '' ? 'PEND' : r.val;
          response.validation[label] = (response.validation[label] || 0) + r.total;
        });
      }
    }

    else if (activeTab === 'docretiros') {
      const condClasifRet = await configDocRetiros.sqlClasificacionRetiro('c');
      const buildFiltersRetirosLocal = (buscarVal, regionalVal, operacionVal, tipoDocumentoVal, estadoVal, validacionVal) => {
        const cT = [condClasifRet];
        const pT = [];

        if (!acceso.sinFiltro) {
          cT.push(`t.Operación IN (${acceso.operacionesFiltro.map(()=>'?').join(',')})`);
          pT.push(...acceso.operacionesFiltro);
        }

        if (buscarVal) {
          cT.push('v.Trabajador COLLATE utf8mb4_general_ci LIKE ?');
          pT.push(`%${buscarVal}%`);
        }

        if (regionalVal) {
          cT.push('t.Regional = ?'); pT.push(regionalVal);
        }

        if (operacionVal) {
          cT.push('t.Operación = ?'); pT.push(operacionVal);
        }

        if (tipoDocumentoVal) {
          cT.push('t.TipoDocumento = ?'); pT.push(tipoDocumentoVal);
        }

        if (estadoVal) {
          cT.push('t.Estado = ?'); pT.push(estadoVal);
        }

        if (validacionVal) {
          if (validacionVal === 'PEND') {
            cT.push('(t.Validación = ? OR t.Validación IS NULL OR t.Validación = "")');
          } else {
            cT.push('t.Validación = ?');
          }
          pT.push(validacionVal);
        }

        cT.push(construirFiltroRolTrabajador(acceso.permisos, 't'));

        return { cT, pT };
      };

      const joinSegRet = buscar ? 'LEFT JOIN Maestro_Segmentación v ON t.Identificación = v.Identificación' : '';

      // 1. Regionales
      const rF = buildFiltersRetirosLocal(buscar, null, operacion, tipoDocumento, estado, validacion);
      const [rowsReg] = await pool.execute(`
        SELECT t.Regional, COUNT(*) AS total 
        FROM Maestro_docTrabajador t 
        LEFT JOIN Config_Doc_Trabajador c ON c.Id = t.TipoDocumento
        ${joinSegRet} 
        WHERE ${rF.cT.join(' AND ')} 
        GROUP BY t.Regional
      `, rF.pT);
      rowsReg.forEach(r => { if (r.Regional) response.regionales[r.Regional] = r.total; });

      // 2. Operaciones
      const oF = buildFiltersRetirosLocal(buscar, regional, null, tipoDocumento, estado, validacion);
      const [rowsOp] = await pool.execute(`
        SELECT t.Operación, COUNT(*) AS total 
        FROM Maestro_docTrabajador t 
        LEFT JOIN Config_Doc_Trabajador c ON c.Id = t.TipoDocumento
        ${joinSegRet} 
        WHERE ${oF.cT.join(' AND ')} 
        GROUP BY t.Operación
      `, oF.pT);
      rowsOp.forEach(r => { if (r.Operación) response.operaciones[r.Operación] = r.total; });

      // 3. Estados (Counts unique workers)
      const eF = buildFiltersRetirosLocal(buscar, regional, operacion, tipoDocumento, null, validacion);
      const [rowsEst] = await pool.execute(`
        SELECT t.Estado, COUNT(DISTINCT t.Identificación) AS total 
        FROM Maestro_docTrabajador t 
        LEFT JOIN Config_Doc_Trabajador c ON c.Id = t.TipoDocumento
        ${joinSegRet} 
        WHERE ${eF.cT.join(' AND ')} 
        GROUP BY t.Estado
      `, eF.pT);
      rowsEst.forEach(r => { if (r.Estado) response.estados[r.Estado] = r.total; });

      // 4. Tipos Documento
      const tdF = buildFiltersRetirosLocal(buscar, regional, operacion, null, estado, validacion);
      const [rowsTd] = await pool.execute(`
        SELECT t.TipoDocumento, COUNT(*) AS total 
        FROM Maestro_docTrabajador t 
        LEFT JOIN Config_Doc_Trabajador c ON c.Id = t.TipoDocumento
        ${joinSegRet} 
        WHERE ${tdF.cT.join(' AND ')} 
        GROUP BY t.TipoDocumento
      `, tdF.pT);
      rowsTd.forEach(r => { if (r.TipoDocumento) response.tiposDocumento[r.TipoDocumento] = r.total; });

      // 5. Validación
      const valF = buildFiltersRetirosLocal(buscar, regional, operacion, tipoDocumento, estado, null);
      const [rowsVal] = await pool.execute(`
        SELECT COALESCE(t.Validación, 'PEND') AS val, COUNT(*) AS total 
        FROM Maestro_docTrabajador t 
        LEFT JOIN Config_Doc_Trabajador c ON c.Id = t.TipoDocumento
        ${joinSegRet} 
        WHERE ${valF.cT.join(' AND ')} 
        GROUP BY COALESCE(t.Validación, 'PEND')
      `, valF.pT);
      rowsVal.forEach(r => {
        const label = r.val === '' ? 'PEND' : r.val;
        response.validation[label] = r.total;
      });
    }

    else if (activeTab === 'solicitudes') {
      const buildFiltersSolLocal = (buscarVal, regionalVal, operacionVal, estadoSolicitudVal) => {
        const cT = ["t.Solicitud = 'SI'"];
        const pT = [];
        const cG = ["e.Solicitud = 'SI'"];
        const pG = [];

        if (regionalVal) {
          cT.push('t.Regional = ?'); pT.push(regionalVal);
          cG.push('e.Regional = ?'); pG.push(regionalVal);
        }
        if (operacionVal) {
          cT.push('t.Operación = ?'); pT.push(operacionVal);
          cG.push('e.Operación = ?'); pG.push(operacionVal);
        }
        if (estadoSolicitudVal === 'Pendiente') {
          cT.push("(t.Estado_Solicitud = 'Pendiente' OR t.Estado_Solicitud IS NULL)");
          cG.push("(e.Estado_Solicitud = 'Pendiente' OR e.Estado_Solicitud IS NULL)");
        } else if (estadoSolicitudVal) {
          cT.push("t.Estado_Solicitud = ?"); pT.push(estadoSolicitudVal);
          cG.push("e.Estado_Solicitud = ?"); pG.push(estadoSolicitudVal);
        }
        if (buscarVal) {
          cT.push("(v.Trabajador COLLATE utf8mb4_general_ci LIKE ? OR t.Usuario_Solicitud COLLATE utf8mb4_general_ci LIKE ?)");
          pT.push(`%${buscarVal}%`, `%${buscarVal}%`);
          cG.push("e.Usuario_Solicitud COLLATE utf8mb4_general_ci LIKE ?");
          pG.push(`%${buscarVal}%`);
        }
        return { cT, pT, cG, pG };
      };

      // 1. Regionales
      const rF = buildFiltersSolLocal(buscar, null, operacion, estadoSolicitud);
      const [rowsTReg] = await pool.execute(`
        SELECT t.Regional, COUNT(*) AS total FROM Maestro_docTrabajador t LEFT JOIN Maestro_Segmentación v ON t.Identificación = v.Identificación WHERE ${rF.cT.join(' AND ')} GROUP BY t.Regional
      `, rF.pT);
      rowsTReg.forEach(r => { if (r.Regional) response.regionales[r.Regional] = (response.regionales[r.Regional] || 0) + r.total; });
      const [rowsGReg] = await pool.execute(`
        SELECT e.Regional, COUNT(*) AS total FROM Maestro_docEmpresa e WHERE ${rF.cG.join(' AND ')} GROUP BY e.Regional
      `, rF.pG);
      rowsGReg.forEach(r => { if (r.Regional) response.regionales[r.Regional] = (response.regionales[r.Regional] || 0) + r.total; });

      // 2. Operaciones
      const oF = buildFiltersSolLocal(buscar, regional, null, estadoSolicitud);
      const [rowsTOp] = await pool.execute(`
        SELECT t.Operación, COUNT(*) AS total FROM Maestro_docTrabajador t LEFT JOIN Maestro_Segmentación v ON t.Identificación = v.Identificación WHERE ${oF.cT.join(' AND ')} GROUP BY t.Operación
      `, oF.pT);
      rowsTOp.forEach(o => { if (o.Operación) response.operaciones[o.Operación] = (response.operaciones[o.Operación] || 0) + o.total; });
      const [rowsGOp] = await pool.execute(`
        SELECT e.Operación, COUNT(*) AS total FROM Maestro_docEmpresa e WHERE ${oF.cG.join(' AND ')} GROUP BY e.Operación
      `, oF.pG);
      rowsGOp.forEach(o => { if (o.Operación) response.operaciones[o.Operación] = (response.operaciones[o.Operación] || 0) + o.total; });

      // 3. Estados de Solicitud
      const estadosList = ['Pendiente', 'Autorizado', 'Rechazado', 'Revocado'];
      for (const est of estadosList) {
        const sF = buildFiltersSolLocal(buscar, regional, operacion, est);
        const [rowsT] = await pool.execute(`
          SELECT COUNT(*) AS total FROM Maestro_docTrabajador t LEFT JOIN Maestro_Segmentación v ON t.Identificación = v.Identificación WHERE ${sF.cT.join(' AND ')}
        `, sF.pT);
        const [rowsG] = await pool.execute(`
          SELECT COUNT(*) AS total FROM Maestro_docEmpresa e WHERE ${sF.cG.join(' AND ')}
        `, sF.pG);
        response.estadosSolicitud[est] = (rowsT[0].total || 0) + (rowsG[0].total || 0);
      }
    }

    res.json(response);
  } catch (err) {
    console.error('[cloud-docs] GET /api/conteos:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Solicitar acceso a un documento
router.post('/api/solicitar', async (req, res) => {
  try {
    const { id_documento, justificacion, tipo_registro } = req.body;
    const usuario = req.sesion.id; // el solicitante es quien tiene la sesión
    if (!id_documento || !justificacion || !usuario || !tipo_registro) {
      return res.status(400).json({ error: 'Parámetros incompletos' });
    }

    await crearSolicitudAcceso(pool, { id_documento, justificacion, usuario, tipo_registro });

    res.json({ ok: true });
  } catch (err) {
    console.error('[cloud-docs] Error handling request:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Listado de validaciones de carpetas (Solo para roles Archivo, Sistema y Asistencial)
router.get('/api/validarcap', async (req, res) => {
  try {
    const { usuario, buscar, regional, operacion } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    // Acceso a la pestaña: Maestro_Menu clouddocs / ValidarCap
    if (!configGeneral.tieneSeccion(acceso, 'ValidarCap')) {
      return res.status(403).json({ error: 'Rol no autorizado para validar carpetas' });
    }

    let sql = `
      SELECT 
        c.IdCargue,
        c.Estado,
        c.Identificación AS identificacion,
        s.Trabajador AS trabajador,
        c.Usuario AS usuario,
        DATE_FORMAT(c.Fecha, '%Y-%m-%d %H:%i:%s') AS fecha,
        COALESCE(d.doc_count, 0) AS documentosCount
      FROM Maestro_ok_carpeta c
      LEFT JOIN Maestro_Segmentación s ON c.Identificación = s.Identificación
      LEFT JOIN (
        SELECT Identificación, COUNT(*) AS doc_count
        FROM Maestro_docTrabajador
        GROUP BY Identificación
      ) d ON c.Identificación = d.Identificación
      LEFT JOIN (
        SELECT v1.Identificación, v1.Regional, v1.Operación, v1.Estado
        FROM Maestro_Vinculación v1
        INNER JOIN (
          SELECT Identificación, MAX(\`Fecha de Ingreso\`) AS max_fecha
          FROM Maestro_Vinculación
          GROUP BY Identificación
        ) v2 ON v1.Identificación = v2.Identificación AND v1.\`Fecha de Ingreso\` = v2.max_fecha
      ) mv ON c.Identificación = mv.Identificación
    `;
    const conds = [];
    const params = [];

    // Filter by permitted operations of the user
    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro.length) return res.json([]);
      const ph = acceso.operacionesFiltro.map(() => '?').join(',');
      conds.push(`mv.Operación IN (${ph})`);
      params.push(...acceso.operacionesFiltro);
    }

    if (regional) {
      conds.push('mv.Regional = ?');
      params.push(regional);
    }
    if (operacion) {
      conds.push('mv.Operación = ?');
      params.push(operacion);
    }
    if (buscar) {
      conds.push('(s.Trabajador COLLATE utf8mb4_general_ci LIKE ? OR CAST(c.Identificación AS CHAR) LIKE ?)');
      params.push(`%${buscar}%`, `%${buscar}%`);
    }

    if (conds.length) {
      sql += ` WHERE ${conds.join(' AND ')}`;
    }

    sql += ` ORDER BY c.Fecha DESC LIMIT ${await configGeneral.maxListado()}`;

    const [rows] = await pool.execute(sql, params);
    res.json(rows);
  } catch (err) {
    console.error('[cloud-docs] GET /api/validarcap:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Listado de duplicados (Solo para roles Archivo y Sistema)
router.get('/api/duplicados', async (req, res) => {
  try {
    const { usuario, regional, operacion, estado, buscar, tipoDocumento } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    // Acceso a la pestaña: Maestro_Menu clouddocs / Duplicados
    if (!configGeneral.tieneSeccion(acceso, 'Duplicados')) {
      return res.status(403).json({ error: 'No autorizado para ver duplicados' });
    }

    const conds = [];
    const params = [];

    if (!acceso.sinFiltro) {
      if (!acceso.operacionesFiltro.length) return res.json([]);
      const ph = acceso.operacionesFiltro.map(() => '?').join(',');
      conds.push(`mv.Operación IN (${ph})`);
      params.push(...acceso.operacionesFiltro);
    }

    if (regional) {
      conds.push('mv.Regional = ?');
      params.push(regional);
    }
    if (operacion) {
      conds.push('mv.Operación = ?');
      params.push(operacion);
    }
    if (estado) {
      conds.push('mv.Estado = ?');
      params.push(estado);
    }
    if (tipoDocumento) {
      conds.push('t.TipoDocumento = ?');
      params.push(tipoDocumento);
    }
    if (buscar) {
      conds.push('(s.Trabajador COLLATE utf8mb4_general_ci LIKE ? OR s.Identificación LIKE ?)');
      params.push(`%${buscar}%`, `%${buscar}%`);
    }

    const whereClause = conds.length ? `AND ${conds.join(' AND ')}` : '';

    const sql = `
      SELECT 
        s.Identificación AS identificacion,
        s.Trabajador AS trabajador,
        mv.Operación AS operacion,
        mv.Estado AS estado,
        DATE_FORMAT(mv.max_fecha_ingreso, '%Y-%m-%d') AS fechaIngreso,
        t.TipoDocumento,
        c.Documento,
        c.Prefijo,
        t.cantidad AS documentosCount
      FROM (
        SELECT Identificación, TipoDocumento, COUNT(*) AS cantidad
        FROM Maestro_docTrabajador
        GROUP BY Identificación, TipoDocumento
        HAVING COUNT(*) > 1
      ) t
      LEFT JOIN Config_Doc_Trabajador c ON c.Id = t.TipoDocumento
      LEFT JOIN Maestro_Segmentación s ON t.Identificación = s.Identificación
      JOIN (
        SELECT v1.Identificación, v1.Regional, v1.Operación, v1.Estado, v1.\`Fecha de Ingreso\` AS max_fecha_ingreso
        FROM Maestro_Vinculación v1
        INNER JOIN (
          SELECT Identificación, MAX(\`Fecha de Ingreso\`) AS max_fecha
          FROM Maestro_Vinculación
          GROUP BY Identificación
        ) v2 ON v1.Identificación = v2.Identificación AND v1.\`Fecha de Ingreso\` = v2.max_fecha
      ) mv ON s.Identificación = mv.Identificación
      WHERE (c.duplicados IS NULL OR c.duplicados <> 'SI') ${whereClause}
      ORDER BY s.Trabajador ASC, c.Documento ASC
      LIMIT ${await configGeneral.maxListado()}
    `;

    const [rows] = await pool.execute(sql, params);
    res.json(rows);
  } catch (err) {
    console.error('[cloud-docs] GET /api/duplicados error:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Listado de solicitudes de acceso (Solo para roles Archivo, Sistema y Asistencial)
router.get('/api/solicitudes', async (req, res) => {
  try {
    // Visualizar = OK: solo para quien lo solicitó y por los días de CloudDocs / Solicitudes "Días de vigencia del acceso autorizado"
    const diasViz = await configGeneral.diasVigenciaAcceso();
    const vizT = configGeneral.sqlVisualizarVigente('t', diasViz);
    const vizE = configGeneral.sqlVisualizarVigente('e', diasViz);
    const { usuario, regional, operacion, buscar, estadoSolicitud } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No unauthorized' });

    // Acceso a la pestaña: Maestro_Menu clouddocs / Solicitudes
    if (!configGeneral.tieneSeccion(acceso, 'Solicitudes')) {
      return res.status(403).json({ error: 'Rol no autorizado para ver solicitudes' });
    }

    const condsTrab = ["t.Solicitud = 'SI'"];
    const condsGen = ["e.Solicitud = 'SI'"];
    const paramsTrab = [];
    const paramsGen = [];

    // Filtros de regional/operación en solicitudes
    if (regional) {
      condsTrab.push('t.Regional = ?');
      condsGen.push('e.Regional = ?');
      paramsTrab.push(regional);
      paramsGen.push(regional);
    }
    if (operacion) {
      condsTrab.push('t.Operación = ?');
      condsGen.push('e.Operación = ?');
      paramsTrab.push(operacion);
      paramsGen.push(operacion);
    }

    // Filtro por Estado de Solicitud (Pendiente, Autorizado, Rechazado, Revocado)
    if (estadoSolicitud === 'Pendiente') {
      condsTrab.push("(t.Estado_Solicitud = 'Pendiente' OR t.Estado_Solicitud IS NULL)");
      condsGen.push("(e.Estado_Solicitud = 'Pendiente' OR e.Estado_Solicitud IS NULL)");
    } else if (estadoSolicitud) {
      condsTrab.push("t.Estado_Solicitud = ?");
      condsGen.push("e.Estado_Solicitud = ?");
      paramsTrab.push(estadoSolicitud);
      paramsGen.push(estadoSolicitud);
    }

    // Filtro de búsqueda por trabajador o solicitante
    if (buscar) {
      condsTrab.push("(v.Trabajador COLLATE utf8mb4_general_ci LIKE ? OR t.Usuario_Solicitud COLLATE utf8mb4_general_ci LIKE ?)");
      paramsTrab.push(`%${buscar}%`, `%${buscar}%`);

      condsGen.push("e.Usuario_Solicitud COLLATE utf8mb4_general_ci LIKE ?");
      paramsGen.push(`%${buscar}%`);
    }

    const whereTrab = `WHERE ${condsTrab.join(' AND ')}`;
    const whereGen = `WHERE ${condsGen.join(' AND ')}`;

    const sql = `
      SELECT * FROM (
        SELECT 
          'Trabajador' AS tipo_registro,
          t.id,
          t.TipoDocumento,
          t.Prefijo,
          c.Documento,
          t.Identificación AS Identificacion,
          v.Trabajador AS TrabajadorNombre,
          t.Operación,
          t.Estado,
          DATE_FORMAT(t.FechaRegistro, '%Y-%m-%d %H:%i:%s') AS FechaRegistro,
          t.Usuario,
          t.Observaciones,
          t.Url,
          t.Solicitud,
          t.Justificacion_Solicitud,
          ${vizT} AS Visualizar,
          t.Usuario_Solicitud,
          COALESCE(t.Estado_Solicitud, 'Pendiente') AS Estado_Solicitud
        FROM Maestro_docTrabajador t
        LEFT JOIN Config_Doc_Trabajador c ON c.Id = t.TipoDocumento
        LEFT JOIN Maestro_Segmentación v ON t.Identificación = v.Identificación
        ${whereTrab}

        UNION ALL

        SELECT 
          'General' AS tipo_registro,
          e.id,
          e.TipoDocumento,
          e.Prefijo,
          c.Documento,
          NULL AS Identificacion,
          NULL AS TrabajadorNombre,
          e.Operación,
          NULL AS Estado,
          DATE_FORMAT(e.FechaRegistro, '%Y-%m-%d %H:%i:%s') AS FechaRegistro,
          e.Usuario,
          e.Observaciones,
          e.Url,
          e.Solicitud,
          e.Justificacion_Solicitud,
          ${vizE} AS Visualizar,
          e.Usuario_Solicitud,
          COALESCE(e.Estado_Solicitud, 'Pendiente') AS Estado_Solicitud
        FROM Maestro_docEmpresa e
        LEFT JOIN Config_Doc_Trabajador c ON c.Id = e.TipoDocumento
        ${whereGen}
      ) combined
      ORDER BY combined.FechaRegistro DESC
      LIMIT ${await configGeneral.maxListado()}
    `;

    const allParams = [...paramsTrab, ...paramsGen];
    const [rows] = await pool.execute(sql, allParams);
    res.json(rows);
  } catch (err) {
    console.error('[cloud-docs] GET /api/solicitudes:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Gestionar solicitud (roles de CloudDocs / Solicitudes)
router.post('/api/gestionar-solicitud', async (req, res) => {
  try {
    const { id_documento, tipo_registro, visualizar, observaciones, estado_solicitud } = req.body;
    const usuario_gestor = req.sesion.id; // quien gestiona es quien tiene la sesión
    if (!id_documento || !tipo_registro || !estado_solicitud) {
      return res.status(400).json({ error: 'Parámetros incompletos' });
    }
    // Ver la pestaña: Maestro_Menu clouddocs / Solicitudes. Gestionar: Config_Parametros
    // CloudDocs / Solicitudes "Roles que pueden gestionar solicitudes".
    const acceso = await computarAccesoCloudDocs(pool, usuario_gestor);
    if (!acceso || !configGeneral.tieneSeccion(acceso, 'Solicitudes')
        || !(await configGeneral.puedeGestionarSolicitudes(acceso.rol))) {
      return res.status(403).json({ error: 'Tu rol no puede gestionar solicitudes de acceso.' });
    }

    await gestionarSolicitudAcceso(pool, {
      id_documento,
      tipo_registro,
      visualizar,
      observaciones,
      estado_solicitud,
      usuario_gestor,
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('[cloud-docs] Error managing request:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Formatos (Maestro_Plantillas) ───────────────────────────────────────────
// Ver: Maestro_Menu clouddocs / Formatos. Editar y qué campos: Config_Parametros CloudDocs / Formatos
// (ver src/services/formatosPlantillas.js).
function responderErrorFormatos(res, err, ruta) {
  const status = err && err.status ? err.status : 500;
  if (status >= 500) console.error(`[cloud-docs] ${ruta} error:`, err);
  res.status(status).json({ error: err.message || 'Error interno', faltanVariables: err.faltanVariables || undefined });
}

function permisosFormatos(acc) {
  return {
    usuarioId: acc.usuarioId,
    puedeEditar: acc.puedeEditar,
    campos: acc.campos,
    puedeEditarHtml: acc.puedeEditarHtml,
    exigirMotivo: acc.exigirMotivo,
    subirVersion: acc.subirVersion,
    exigirAprobacion: acc.exigirAprobacion,
    puedeRevisar: acc.puedeRevisar,
    puedeAprobar: acc.puedeAprobar,
    mismaPersona: acc.mismaPersona,
    clasificaciones: acc.clasificaciones,
    procesos: acc.procesos,
    sinAprobacion: acc.sinAprobacion,
  };
}

// Responde y, si la acción lo pide, envía el correo después (fuera de la transacción, sin hacer esperar)
function responderConCorreoFormato(res, acc, r) {
  const { notificar, ...cuerpo } = r || {};
  res.json(cuerpo);
  if (notificar) notificarCambioFormato(acc, notificar).catch(() => {});
}

async function accesoFormatosReq(req, res) {
  const acc = await formatos.accesoFormatos(req.query.usuario || (req.body && req.body.usuario));
  if (!acc) res.status(403).json({ error: 'No autorizado' });
  return acc;
}

router.get('/api/formatos', async (req, res) => {
  try {
    const acc = await accesoFormatosReq(req, res);
    if (!acc) return;
    const lista = await formatos.listarFormatos(acc);
    const control = await formatos.resumenControl().catch((err) => {
      console.error('[cloud-docs] resumen de control de formatos:', err.message);
      return {};
    });
    lista.forEach((f) => {
      const c = control[f.id_plantilla] || {};
      f.pendiente = c.pendiente
        ? { id: c.pendiente.id, estado: c.pendiente.estado, acciones: formatosControl.accionesDe(acc, c.pendiente) }
        : null;
      f.responsables = c.vigente
        ? { elaboro: c.vigente.elaboro_nombre, reviso: c.vigente.reviso_nombre, aprobo: c.vigente.aprobo_nombre }
        : null;
    });
    res.json({ permisos: permisosFormatos(acc), formatos: lista });
  } catch (err) {
    responderErrorFormatos(res, err, 'GET /api/formatos');
  }
});

// Imágenes que las plantillas usan como variables ({{logo_src}}, {{logo_italcol}}), para la vista previa
// (va antes de /api/formatos/:id)
router.get('/api/formatos/imagenes', async (req, res) => {
  try {
    const acc = await accesoFormatosReq(req, res);
    if (!acc) return;
    const { LOGO_BASE64, LOGO_ITALCOL_BASE64 } = require('../services/assets');
    res.set('Cache-Control', 'private, max-age=3600');
    res.json({ logo_src: LOGO_BASE64, LOGO_URL: LOGO_BASE64, logo_italcol: LOGO_ITALCOL_BASE64 });
  } catch (err) {
    responderErrorFormatos(res, err, 'GET /api/formatos/imagenes');
  }
});

// Usuarios del sistema para elegir responsables (va antes de /api/formatos/:id)
router.get('/api/formatos/usuarios', async (req, res) => {
  try {
    const acc = await accesoFormatosReq(req, res);
    if (!acc) return;
    res.json({ usuarios: await formatosControl.usuariosSeleccionables() });
  } catch (err) {
    responderErrorFormatos(res, err, 'GET /api/formatos/usuarios');
  }
});

router.get('/api/formatos/:id', async (req, res) => {
  try {
    const acc = await accesoFormatosReq(req, res);
    if (!acc) return;
    const formato = await formatos.obtenerFormato(acc, Number(req.params.id));
    if (!formato) return res.status(404).json({ error: 'Formato no encontrado' });
    const historial = await formatos.historialFormato(formato.id_plantilla).catch(() => []);
    const versiones = await formatosControl.listarVersiones(acc, formato.id_plantilla);
    res.json({ permisos: permisosFormatos(acc), formato, historial, versiones });
  } catch (err) {
    responderErrorFormatos(res, err, 'GET /api/formatos/:id');
  }
});

router.put('/api/formatos/:id', async (req, res) => {
  try {
    const acc = await accesoFormatosReq(req, res);
    if (!acc) return;
    const r = await formatos.guardarFormato(acc, Number(req.params.id), req.body || {});
    responderConCorreoFormato(res, acc, r);
  } catch (err) {
    responderErrorFormatos(res, err, 'PUT /api/formatos/:id');
  }
});

// Registrar una versión anterior del formato (o los responsables de la vigente)
router.post('/api/formatos/:id/versiones', async (req, res) => {
  try {
    const acc = await accesoFormatosReq(req, res);
    if (!acc) return;
    res.json(await formatosControl.registrarVersion(acc, Number(req.params.id), req.body || {}));
  } catch (err) {
    responderErrorFormatos(res, err, 'POST /api/formatos/:id/versiones');
  }
});

// Flujo de un cambio: revisar | aprobar (body { decision: 'aprobar' | 'devolver', observacion }) | anular ({ motivo })
router.post('/api/formatos/cambios/:idCambio/:accion', async (req, res) => {
  try {
    const acc = await accesoFormatosReq(req, res);
    if (!acc) return;
    const id = Number(req.params.idCambio);
    const cuerpo = req.body || {};
    let r;
    if (req.params.accion === 'revisar') r = await formatosControl.revisarCambio(acc, id, cuerpo);
    else if (req.params.accion === 'aprobar') r = await formatosControl.aprobarCambio(acc, id, cuerpo);
    else if (req.params.accion === 'anular') r = await formatosControl.anularCambio(acc, id, cuerpo);
    else return res.status(404).json({ error: 'Acción no válida' });
    responderConCorreoFormato(res, acc, r);
  } catch (err) {
    responderErrorFormatos(res, err, `POST /api/formatos/cambios/:id/${req.params.accion}`);
  }
});

// Documento de una versión: ?cual=documento (propuesto o aprobado) | anterior
router.get('/api/formatos/cambios/:idCambio/documento', async (req, res) => {
  try {
    const acc = await accesoFormatosReq(req, res);
    if (!acc) return;
    res.json(await formatosControl.documentoDeCambio(acc, Number(req.params.idCambio), req.query.cual));
  } catch (err) {
    responderErrorFormatos(res, err, 'GET /api/formatos/cambios/:id/documento');
  }
});

// API: Obtener roles y documentos para permisos (Solo Archivo y Sistema)
router.get('/api/permisos', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    // Acceso a la pestaña: Maestro_Menu clouddocs / Permisos
    if (!configGeneral.tieneSeccion(acceso, 'Permisos')) {
      return res.status(403).json({ error: 'No autorizado' });
    }

    const [roles] = await pool.execute('SELECT * FROM Config_Rol ORDER BY Rol ASC');
    const [documentos] = await pool.execute(
      'SELECT Id, Prefijo, Documento, tipo_doc, Clasificacion FROM Config_Doc_Trabajador ORDER BY Documento ASC'
    );

    res.json({ roles, documentos });
  } catch (err) {
    console.error('[cloud-docs] GET /api/permisos error:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Guardar permisos del Rol (roles de Config_Parametros CloudDocs / Permisos)
router.post('/api/permisos/guardar', async (req, res) => {
  try {
    const { usuario, rol, doc_activo, doc_retirado, doc_general } = req.body;
    if (!usuario || !rol) {
      return res.status(400).json({ error: 'Faltan parámetros requeridos (usuario, rol)' });
    }

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    // Ver la pestaña: Maestro_Menu clouddocs / Permisos. Guardar: Config_Parametros CloudDocs / Permisos
    if (!configGeneral.tieneSeccion(acceso, 'Permisos') || !(await configGeneral.puedeGuardarPermisos(acceso.rol))) {
      return res.status(403).json({ error: 'No autorizado para guardar permisos' });
    }

    // Actualizar permisos
    await pool.execute(
      `UPDATE Config_Rol 
       SET doc_activo = ?, doc_retirado = ?, doc_general = ? 
       WHERE Rol = ?`,
      [
        doc_activo === undefined ? null : doc_activo,
        doc_retirado === undefined ? null : doc_retirado,
        doc_general === undefined ? null : doc_general,
        rol
      ]
    );

    res.json({ ok: true });
  } catch (err) {
    console.error('[cloud-docs] POST /api/permisos/guardar error:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Obtener colaboradores de un Rol (pestaña Permisos de Maestro_Menu)
router.get('/api/permisos/colaboradores', async (req, res) => {
  try {
    const { usuario, rol } = req.query;
    if (!usuario || !rol) {
      return res.status(400).json({ error: 'Faltan parámetros requeridos (usuario, rol)' });
    }

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    // Acceso a la pestaña: Maestro_Menu clouddocs / Permisos
    if (!configGeneral.tieneSeccion(acceso, 'Permisos')) {
      return res.status(403).json({ error: 'No autorizado' });
    }

    const [rows] = await pool.execute(
      'SELECT Nombre FROM Maestro_Usuarios WHERE Rol = ? ORDER BY Nombre ASC',
      [rol]
    );

    res.json({ ok: true, colaboradores: rows.map(r => r.Nombre) });
  } catch (err) {
    console.error('[cloud-docs] GET /api/permisos/colaboradores error:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Eliminar documento (pestañas Todo y Doc. Retiros). Requiere rol autorizado y motivo;
// antes de borrar se guarda una copia del registro en Historial_Eliminaciones_CloudDocs.
router.post('/api/documento/eliminar', async (req, res) => {
  try {
    const { usuario, id, tipo_registro } = req.body;
    const motivo = String(req.body.motivo || '').trim();
    if (!usuario || !id || !tipo_registro) {
      return res.status(400).json({ error: 'Faltan parámetros requeridos (usuario, id, tipo_registro)' });
    }
    if (motivo.length < 5) {
      return res.status(400).json({ error: 'Debes escribir el motivo de la eliminación (mínimo 5 caracteres).' });
    }

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    // Roles: Config_Parametros CloudDocs / Trabajadores "Roles que pueden eliminar documentos"
    if (!acceso || !(await configTrabajadores.puedeEliminarDocumentos(acceso.rol))) {
      return res.status(403).json({ error: 'No autorizado para eliminar documentos' });
    }

    // Determine table
    const table = tipo_registro === 'Trabajador' ? 'Maestro_docTrabajador' : 'Maestro_docEmpresa';

    // Fetch the record first
    const [rows] = await pool.execute(`SELECT * FROM ${table} WHERE id = ?`, [id]);

    if (rows.length === 0) {
      return res.status(404).json({ error: 'Documento no encontrado' });
    }

    const doc = rows[0];

    // Constancia antes de borrar. Si no se puede guardar (por ejemplo, falta la tabla), no se borra.
    try {
      await pool.execute(
        `INSERT INTO Historial_Eliminaciones_CloudDocs
           (Tabla, RegistroId, Identificacion, TipoDocumento, Url, Datos, Motivo, Usuario, Rol)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          table,
          String(id),
          doc['Identificación'] != null ? String(doc['Identificación']) : null,
          doc.TipoDocumento != null ? String(doc.TipoDocumento) : null,
          doc.Url || doc.Doc || null,
          JSON.stringify(doc),
          motivo.slice(0, 500),
          String(usuario),
          acceso.rol || null
        ]
      );
    } catch (errHist) {
      console.error('[cloud-docs] No se pudo guardar el historial de eliminación:', errHist.message);
      return res.status(500).json({ error: 'No se pudo guardar la constancia de eliminación; el documento no se borró. Avisa a Sistemas.' });
    }

    // Delete record from DB
    await pool.execute(`DELETE FROM ${table} WHERE id = ?`, [id]);

    // Aviso por correo al rol de Archivo (no detiene la respuesta si falla)
    enviarAvisoDocumentoEliminado({ table, doc, motivo, acceso }).catch(() => {});

    // Delete file from GCS bucket
    if (doc.Url) {
      const gcsPrefix = 'https://storage.googleapis.com/';
      if (doc.Url.startsWith(gcsPrefix)) {
        const parts = doc.Url.substring(gcsPrefix.length).split('/');
        const bucketName = parts[0];
        const fileName = parts.slice(1).join('/');
        try {
          // Verificar si otro registro en la base de datos aún referencia este mismo archivo
          const [references] = await pool.query(
            `SELECT id FROM ${table} WHERE (Url = ? OR Doc = ?) AND id != ? LIMIT 1`,
            [doc.Url, doc.Url, id]
          );
          if (references.length > 0) {
            console.log(`[cloud-docs] Archivo GCS ${doc.Url} omitido de borrado físico porque aún está referenciado por otro registro (${references[0].id}).`);
          } else {
            const { storage } = require('../services/storage');
            const bucket = storage.bucket(bucketName);
            const file = bucket.file(fileName);
            const [exists] = await file.exists();
            if (exists) {
              await file.delete();
              console.log(`[cloud-docs] Deleted file from GCS: gs://${bucketName}/${fileName}`);
            }
          }
        } catch (gcsErr) {
          console.error(`[cloud-docs] Error deleting GCS file ${doc.Url}:`, gcsErr);
          // We continue because DB is already deleted, but we log the bucket error.
        }
      }
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('[cloud-docs] POST /api/documento/eliminar error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Aviso por correo cuando se elimina un documento (pestañas Todo y Doc. Retiros).
// Destinatarios: Config_Parametros CloudDocs / Eliminaciones "Aviso de documento eliminado - Para:"
// (Archivo). Quien elimina va en copia. Interruptor: "Habilitar notificaciones de correo en Eliminaciones".
async function enviarAvisoDocumentoEliminado({ table, doc, motivo, acceso }) {
  try {
    const dest = await configGeneral.destinatariosDocumentoEliminado(acceso && acceso.usuarioEmail);
    if (!dest) return;
    if (!dest.para.length) {
      console.log('[cloud-docs] Sin destinatarios para el aviso de documento eliminado.');
      return;
    }
    const esTrabajador = table === 'Maestro_docTrabajador';

    // Nombre del documento, del trabajador y su cargo (último ingreso)
    let documento = doc.TipoDocumento;
    let trabajador = '';
    let cargo = '';
    try {
      const [[c]] = await pool.execute('SELECT Documento FROM Config_Doc_Trabajador WHERE Id = ? LIMIT 1', [doc.TipoDocumento]);
      if (c && c.Documento) documento = c.Documento;
      if (esTrabajador && doc['Identificación'] != null) {
        const [[v]] = await pool.execute(
          `SELECT Trabajador, Cargo FROM \`Maestro_Vinculación\`
            WHERE \`Identificación\` = ? ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1`,
          [doc['Identificación']]
        );
        if (v) { trabajador = v.Trabajador || ''; cargo = v.Cargo || ''; }
      }
    } catch (e) { /* el correo sale con lo que haya */ }

    const { transporter, encabezadoLogo, LOGO_HEADER_ATTACHMENT, COLOR_ENCABEZADO_AZUL } = require('../services/email');
    const esc = (t) => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const fecha = (f) => { if (!f) return '—'; const d = new Date(f); return Number.isNaN(d.getTime()) ? esc(f) : d.toLocaleString('es-CO', { timeZone: 'America/Bogota' }); };
    const fila = (k, v) => `<tr><td style="padding:7px 10px;border-bottom:1px solid #eee;color:#475569;width:38%">${k}</td><td style="padding:7px 10px;border-bottom:1px solid #eee">${v}</td></tr>`;

    const quien = acceso && acceso.usuarioNombre ? `${esc(acceso.usuarioNombre)}${acceso.rol ? ` (${esc(acceso.rol)})` : ''}` : 'Cloud Docs';
    const filas = [
      fila('Documento', `<strong>${esc(documento)}</strong>${doc.Prefijo ? ` · ${esc(doc.Prefijo)}` : ''}`),
      esTrabajador
        ? fila('Trabajador', `${esc(trabajador || '—')}<br><span style="color:#64748b">C.C. ${esc(doc['Identificación'])}</span>`)
        : fila('Periodo', `${esc(doc['Mes'] || '—')} ${esc(doc['Año'] || '')}`),
      esTrabajador && cargo ? fila('Cargo', esc(cargo)) : '',
      fila('Regional / Operación', `${esc(doc.Regional || '—')} / ${esc(doc['Operación'] || '—')}`),
      fila('Cargado por', `${esc(doc.Usuario || '—')} · ${fecha(doc.FechaRegistro)}`),
      fila('Eliminado por', `${quien} · ${fecha(new Date())}`),
    ].join('');

    const html = `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
        <div style="padding:24px;background:#fff;border:1px solid #eee;color:#1a1a2e;line-height:1.5">
          <h2 style="color:#1B2A5E;margin:0 0 10px;font-size:1.2rem">Documento eliminado en Cloud Docs</h2>
          <p style="margin:0 0 12px;font-size:.93rem"><strong>${quien}</strong> eliminó un documento ${esTrabajador ? 'de trabajador' : 'de empresa'}.</p>
          <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:6px;padding:10px 12px;margin:0 0 16px;font-size:.9rem">
            <strong>Motivo:</strong> ${esc(motivo)}
          </div>
          <table style="width:100%;border-collapse:collapse;font-size:.9rem;text-align:left">${filas}</table>
          <p style="font-size:.85rem;color:#64748b;margin-top:20px">Queda una copia del registro en el historial de eliminaciones de Cloud Docs.</p>
        </div>
      </div>`;

    await transporter.sendMail({
      from: `"CloudDocs" <${process.env.EMAIL_FROM || 'noreply@logyser.com'}>`,
      to: dest.para.join(', '),
      cc: dest.copia.length ? dest.copia.join(', ') : undefined,
      subject: `[Cloud Docs] Documento eliminado: ${documento}${esTrabajador && trabajador ? ` - ${trabajador}` : ''}`,
      html,
      attachments: [LOGO_HEADER_ATTACHMENT],
    });
    console.log(`[cloud-docs] Aviso de documento eliminado enviado a ${dest.para.length} destinatario(s).`);
  } catch (err) {
    console.error('[cloud-docs] Error enviando el aviso de documento eliminado:', err);
  }
}

// Aviso por correo cuando se marcan documentos de retiro con ERROR.
// Destinatarios: Config_Parametros CloudDocs / DocRetiros ("Aviso de documento con ERROR - Para:" y
// "- Copia:"); Auxiliar/AuxiliarR/Coordinador/CoordinadorR se resuelven según la Operación.
// Quien marca va en copia. Interruptor: "Habilitar notificaciones de correo en Doc. Retiros".
async function enviarNotificacionErrorRetiros(operacion, documentos, { quienMarca, motivo }) {
  try {
    const dest = await configDocRetiros.destinatariosAvisoError(operacion, quienMarca && quienMarca.email);
    if (!dest) {
      console.log(`[cloud-docs] Avisos de Doc. Retiros desactivados; no se envía correo (${operacion}).`);
      return;
    }
    if (!dest.para.length) {
      console.log(`[cloud-docs] Sin destinatarios para el aviso de ERROR de Doc. Retiros (${operacion}).`);
      return;
    }

    const { transporter, encabezadoLogo, LOGO_HEADER_ATTACHMENT, COLOR_ENCABEZADO_AZUL } = require('../services/email');
    const esc = (t) => String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

    const filas = documentos.map(doc => `
      <tr>
        <td style="padding:9px 10px;border-bottom:1px solid #eee;font-weight:bold;color:#1B2A5E">${esc(doc.Documento || 'N/A')}</td>
        <td style="padding:9px 10px;border-bottom:1px solid #eee">${esc(doc.Trabajador || 'N/A')}<br><span style="color:#64748b;font-size:.85em">C.C. ${esc(doc.Identificacion || 'N/A')}</span></td>
        <td style="padding:9px 10px;border-bottom:1px solid #eee">${esc(doc.Cargo || '—')}</td>
      </tr>`).join('');

    const quien = quienMarca && quienMarca.nombre ? `${esc(quienMarca.nombre)}${quienMarca.rol ? ` (${esc(quienMarca.rol)})` : ''}` : 'Cloud Docs';

    const html = `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto">
${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
        <div style="padding:24px;background:#fff;border:1px solid #eee;color:#1a1a2e;line-height:1.5">
          <h2 style="color:#1B2A5E;margin:0 0 10px;font-size:1.2rem">Documentos de retiro con novedad</h2>
          <p style="margin:0 0 12px;font-size:.93rem">
            <strong>${quien}</strong> marcó con <strong style="color:#b91c1c">ERROR</strong> los siguientes documentos de retiro de la operación
            <strong>${esc(operacion)}</strong>. Deben revisarse y cargarse de nuevo.
          </p>
          <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:6px;padding:10px 12px;margin:0 0 16px;font-size:.9rem">
            <strong>Motivo:</strong> ${esc(motivo)}
          </div>
          <table style="width:100%;border-collapse:collapse;font-size:.9rem;text-align:left">
            <thead><tr style="background:#f1f5f9;color:#475569">
              <th style="padding:9px 10px">Documento</th><th style="padding:9px 10px">Trabajador</th><th style="padding:9px 10px">Cargo</th>
            </tr></thead>
            <tbody>${filas}</tbody>
          </table>
          <p style="font-size:.85rem;color:#64748b;margin-top:20px">Ingresa a Cloud Docs › Doc. Retiros para cargar de nuevo los soportes.</p>
        </div>
      </div>`;

    await transporter.sendMail({
      from: `"CloudDocs Retiros" <${process.env.EMAIL_FROM || 'noreply@logyser.com'}>`,
      to: dest.para.join(', '),
      cc: dest.copia.length ? dest.copia.join(', ') : undefined,
      subject: `[Novedad Retiro] Documentos de retiro con novedad - Operación ${operacion}`,
      html,
      attachments: [LOGO_HEADER_ATTACHMENT],
    });
    console.log(`[cloud-docs] Aviso de ERROR de Doc. Retiros enviado (${operacion}) a ${dest.para.length} destinatario(s).`);
  } catch (err) {
    console.error(`[cloud-docs] Error enviando el aviso de ERROR de Doc. Retiros (${operacion}):`, err);
  }
}

// API: Validación masiva de documentos de retiros.
// Roles: Config_Parametros CloudDocs / DocRetiros "Roles que pueden validar documentos de retiro".
// ERROR exige motivo. Cada cambio queda en Historial_Validacion_CloudDocs (quién, cuándo, antes/después, motivo).
router.post('/api/docretiros/validacion-masiva', async (req, res) => {
  try {
    const { usuario, ids, validacion } = req.body;
    const motivo = String(req.body.motivo || '').trim();
    if (!usuario || !Array.isArray(ids) || ids.length === 0 || !validacion) {
      return res.status(400).json({ error: 'Faltan parámetros requeridos (usuario, ids, validacion)' });
    }

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso || !(await configDocRetiros.puedeValidar(acceso.rol))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para validar documentos de retiro' });
    }

    if (!['OK', 'PEND', 'ERROR'].includes(validacion)) {
      return res.status(400).json({ error: 'Valor de validación inválido' });
    }
    if (validacion === 'ERROR' && motivo.length < 5) {
      return res.status(400).json({ error: 'Para marcar ERROR debes escribir el motivo (mínimo 5 caracteres).' });
    }

    const placeholders = ids.map(() => '?').join(',');
    const [docs] = await pool.execute(
      `SELECT t.id, t.\`Identificación\` AS Identificacion, t.\`Operación\` AS Operacion, t.TipoDocumento,
              t.\`Validación\` AS ValidacionAnterior, t.Fecha_Ingreso, c.Documento
       FROM Maestro_docTrabajador t
       LEFT JOIN Config_Doc_Trabajador c ON c.Id = t.TipoDocumento
       WHERE t.id IN (${placeholders})`,
      ids
    );
    if (!docs.length) return res.status(404).json({ error: 'No se encontraron los documentos seleccionados' });

    // Constancia antes de cambiar. Si no se puede guardar (por ejemplo, falta la tabla), no se cambia nada.
    try {
      const filas = docs.map(d => [
        String(d.id),
        d.Identificacion != null ? String(d.Identificacion) : null,
        d.TipoDocumento != null ? String(d.TipoDocumento) : null,
        d.ValidacionAnterior || null,
        validacion,
        motivo ? motivo.slice(0, 500) : null,
        String(usuario),
        acceso.rol || null
      ]);
      await pool.query(
        `INSERT INTO Historial_Validacion_CloudDocs
           (DocId, Identificacion, TipoDocumento, ValidacionAnterior, ValidacionNueva, Motivo, Usuario, Rol)
         VALUES ?`,
        [filas]
      );
    } catch (errHist) {
      console.error('[cloud-docs] No se pudo guardar el historial de validación:', errHist.message);
      return res.status(500).json({ error: 'No se pudo guardar el registro de la validación; no se cambió nada. Avisa a Sistemas.' });
    }

    // Auditoría de cambios: un evento por documento (además del Historial_Validacion_CloudDocs de arriba)
    await auditoria.editarFilas(auditoria.contexto(req, acceso), {
      modulo: 'CloudDocs', seccion: 'Validación', tabla: 'Maestro_docTrabajador', llave: 'id',
      ids: docs.map(d => d.id), referencia: (f) => f['Identificación'], motivo: motivo ? motivo.slice(0, 255) : null,
    }, (conn) => conn.execute(
      `UPDATE Maestro_docTrabajador SET \`Validación\` = ? WHERE id IN (${docs.map(() => '?').join(',')})`,
      [validacion, ...docs.map(d => d.id)]
    ));

    // Aviso por correo si es ERROR (agrupado por operación)
    if (validacion === 'ERROR') {
      const identificaciones = [...new Set(docs.map(d => d.Identificacion).filter(Boolean))];
      const datosTrab = {};
      if (identificaciones.length) {
        const [vRows] = await pool.execute(
          `SELECT \`Identificación\` AS Identificacion, Trabajador, Cargo, \`Fecha de Ingreso\` AS FechaIngreso
           FROM Maestro_Vinculación WHERE \`Identificación\` IN (${identificaciones.map(() => '?').join(',')})
           ORDER BY \`Fecha de Ingreso\` DESC`,
          identificaciones
        );
        vRows.forEach(v => { if (!datosTrab[v.Identificacion]) datosTrab[v.Identificacion] = v; });
      }

      const grupos = {};
      docs.forEach(d => {
        const op = d.Operacion || '';
        if (!op) return;
        const v = datosTrab[d.Identificacion] || {};
        (grupos[op] = grupos[op] || []).push({ ...d, Trabajador: v.Trabajador, Cargo: v.Cargo });
      });

      const quienMarca = { nombre: acceso.usuarioNombre, rol: acceso.rol, email: acceso.usuarioEmail };
      for (const op of Object.keys(grupos)) {
        setImmediate(() => enviarNotificacionErrorRetiros(op, grupos[op], { quienMarca, motivo }));
      }
    }

    res.json({ ok: true, actualizados: docs.length });
  } catch (err) {
    console.error('[cloud-docs] POST /api/docretiros/validacion-masiva error:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Actualizar valor duplicados de un tipo de documento (Rol Archivo/Sistema)
router.post('/api/documento/duplicados', async (req, res) => {
  try {
    const { usuario, id, duplicados } = req.body;
    if (!usuario || !id) {
      return res.status(400).json({ error: 'Faltan parámetros requeridos (usuario, id)' });
    }

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    // Roles: Config_Parametros CloudDocs / Duplicados
    if (!acceso || !(await configGeneral.puedeMarcarDuplicados(acceso.rol))) {
      return res.status(403).json({ error: 'No autorizado para modificar duplicados' });
    }

    const val = duplicados ? 'SI' : null;
    await pool.execute('UPDATE Config_Doc_Trabajador SET duplicados = ? WHERE Id = ?', [val, id]);

    res.json({ ok: true });
  } catch (err) {
    console.error('[cloud-docs] POST /api/documento/duplicados error:', err);
    res.status(500).json({ error: err.message });
  }
});


// Helper: Estilos corporativos para hojas de Excel en CloudDocs
function aplicarEstiloExcelCD(sheet) {
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
  headerRow.fill = {
    type: 'pattern',
    pattern: 'solid',
    fgColor: { argb: 'FF1B2A5E' } // Azul corporativo Logyser
  };
  headerRow.alignment = { vertical: 'middle', horizontal: 'center' };
  headerRow.height = 26;

  sheet.autoFilter = {
    from: { row: 1, column: 1 },
    to: { row: 1, column: sheet.columns.length }
  };

  sheet.eachRow((row, rowNumber) => {
    if (rowNumber > 1) {
      row.alignment = { vertical: 'middle' };
      row.eachCell({ includeEmpty: true }, cell => {
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
        };
      });
    }
  });
}

// API: Exportar listados a Excel (Punto 4)
router.get('/api/exportar-excel', async (req, res) => {
  try {
    // Visualizar = OK: solo para quien lo solicitó y por los días de CloudDocs / Solicitudes "Días de vigencia del acceso autorizado"
    const diasViz = await configGeneral.diasVigenciaAcceso();
    const vizT = configGeneral.sqlVisualizarVigente('t', diasViz, req.sesion.id);
    const vizE = configGeneral.sqlVisualizarVigente('e', diasViz, req.sesion.id);
    const {
      usuario,
      tab = 'trabajador',
      buscar,
      regional,
      operacion,
      estado,
      tipoDocumento,
      tipoRegistro,
      validacion,
      clasificacion
    } = req.query;

    if (!usuario) return res.status(400).send('usuario requerido');

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).send('No autorizado');

    // Máximo de filas: Config_Parametros CloudDocs / General "Máximo de filas en la exportación a Excel"
    const maxExport = await configGeneral.maxExportacion();

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Logyser CloudDocs';
    workbook.created = new Date();

    const ahora = new Date();
    const fechaHoraStr = ahora.toISOString().replace(/T/, '_').replace(/:/g, '-').slice(0, 19);

    if (tab === 'trabajador') {
      const conds = [];
      const params = [];
      if (!acceso.sinFiltro) {
        if (!acceso.operacionesFiltro.length) return res.status(400).send('Sin operaciones asignadas');
        const ph = acceso.operacionesFiltro.map(() => '?').join(',');
        conds.push('mv.Operación IN (' + ph + ')');
        params.push(...acceso.operacionesFiltro);
      }
      if (buscar) {
        conds.push('(s.Trabajador COLLATE utf8mb4_general_ci LIKE ? OR CAST(s.`Identificación` AS CHAR) LIKE ?)');
        params.push('%' + buscar + '%', '%' + buscar + '%');
      }
      if (regional) { conds.push('mv.Regional = ?'); params.push(regional); }
      if (operacion) { conds.push('mv.Operación = ?'); params.push(operacion); }
      if (estado) { conds.push('mv.Estado = ?'); params.push(estado); }

      const whereClause = conds.length ? ('WHERE ' + conds.join(' AND ')) : '';
      const sql = [
        'SELECT',
        '  s.Identificación AS identificacion,',
        '  s.Trabajador AS trabajador,',
        '  mv.Regional AS regional,',
        '  mv.Operación AS operacion,',
        '  mv.Estado AS estado,',
        "  DATE_FORMAT(mv.max_fecha_ingreso, '%Y-%m-%d') AS fechaIngreso,",
        '  COALESCE(doc_counts.activos, 0) AS docActivos,',
        '  COALESCE(doc_counts.retirados, 0) AS docRetirados,',
        '  COALESCE(doc_counts.total, 0) AS totalDocumentos',
        'FROM Maestro_Segmentación s',
        'JOIN (',
        '  SELECT v1.Identificación, v1.Regional, v1.Operación, v1.Estado, v1.`Fecha de Ingreso` AS max_fecha_ingreso',
        '  FROM Maestro_Vinculación v1',
        '  INNER JOIN (',
        '    SELECT Identificación, MAX(`Fecha de Ingreso`) AS max_fecha',
        '    FROM Maestro_Vinculación',
        '    GROUP BY Identificación',
        '  ) v2 ON v1.Identificación = v2.Identificación AND v1.`Fecha de Ingreso` = v2.max_fecha',
        ') mv ON s.Identificación = mv.Identificación',
        'LEFT JOIN (',
        '  SELECT',
        '    Identificación,',
        "    SUM(CASE WHEN Estado = 'Activo' THEN 1 ELSE 0 END) AS activos,",
        "    SUM(CASE WHEN Estado = 'Retirado' THEN 1 ELSE 0 END) AS retirados,",
        '    COUNT(*) AS total',
        '  FROM Maestro_docTrabajador',
        '  GROUP BY Identificación',
        ') doc_counts ON s.Identificación = doc_counts.Identificación',
        whereClause,
        'ORDER BY s.Trabajador ASC',
        'LIMIT ' + maxExport
      ].join('\n');
      const [rows] = await pool.query(sql, params);

      const sheet = workbook.addWorksheet('Trabajadores');
      sheet.columns = [
        { header: 'Trabajador', key: 'trabajador', width: 34 },
        { header: 'Identificación', key: 'identificacion', width: 16 },
        { header: 'Regional', key: 'regional', width: 18 },
        { header: 'Operación', key: 'operacion', width: 24 },
        { header: 'Estado', key: 'estado', width: 14 },
        { header: 'Fecha de Ingreso', key: 'fechaIngreso', width: 16 },
        { header: 'Docs Activos', key: 'docActivos', width: 14 },
        { header: 'Docs Retirados', key: 'docRetirados', width: 14 },
        { header: 'Total Docs', key: 'totalDocumentos', width: 14 }
      ];

      rows.forEach(r => sheet.addRow(r));
      aplicarEstiloExcelCD(sheet);

    } else if (tab === 'documento') {
      const conds = [];
      const params = [];
      if (clasificacion) {
        conds.push('c.Clasificacion = ?');
        params.push(clasificacion);
      }
      if (tipoDocumento) {
        conds.push('c.tipo_doc = ?');
        params.push(tipoDocumento);
      }
      if (buscar) {
        // Igual que la búsqueda de la pestaña: Documento, Clasificación o Prefijo, sin distinguir mayúsculas
        conds.push('(LOWER(c.Documento) LIKE ? OR LOWER(c.Clasificacion) LIKE ? OR LOWER(c.Prefijo) LIKE ?)');
        const q = '%' + String(buscar).toLowerCase() + '%';
        params.push(q, q, q);
      }
      const whereSql = conds.length ? ('WHERE ' + conds.join(' AND ')) : '';
      const sql = [
        'SELECT',
        '  c.Id,',
        '  c.Documento,',
        '  c.Prefijo,',
        '  c.Clasificacion,',
        '  c.tipo_doc,',
        "  COALESCE(c.duplicados, 'NO') AS duplicados,",
        '  COALESCE(t.trabajador_count, 0) AS Trabajadores',
        'FROM Config_Doc_Trabajador c',
        'LEFT JOIN (',
        '  SELECT TipoDocumento, COUNT(DISTINCT Identificación) AS trabajador_count',
        '  FROM Maestro_docTrabajador',
        '  GROUP BY TipoDocumento',
        ') t ON c.Id = t.TipoDocumento',
        whereSql,
        'ORDER BY c.Clasificacion ASC, c.Documento ASC'
      ].join('\n');
      const [rows] = await pool.query(sql, params);

      const sheet = workbook.addWorksheet('Tipos de Documento');
      sheet.columns = [
        { header: 'ID', key: 'Id', width: 8 },
        { header: 'Documento', key: 'Documento', width: 36 },
        { header: 'Prefijo', key: 'Prefijo', width: 12 },
        { header: 'Clasificación', key: 'Clasificacion', width: 26 },
        { header: 'Tipo Doc', key: 'tipo_doc', width: 16 },
        { header: 'Duplicados', key: 'duplicados', width: 14 },
        { header: 'Trabajadores con Doc', key: 'Trabajadores', width: 22 }
      ];

      rows.forEach(r => sheet.addRow(r));
      aplicarEstiloExcelCD(sheet);

    } else if (tab === 'todo' || tab === 'docretiros') {
      const condsTrab = [];
      const condsGen = [];
      const paramsTrab = [];
      const paramsGen = [];

      if (tab === 'docretiros') {
        condsTrab.push(await configDocRetiros.sqlClasificacionRetiro('c'));
      }

      if (!acceso.sinFiltro) {
        const ph = acceso.operacionesFiltro.map(() => '?').join(',');
        condsTrab.push('t.Operación IN (' + ph + ')');
        condsGen.push('e.Operación IN (' + ph + ')');
        paramsTrab.push(...acceso.operacionesFiltro);
        paramsGen.push(...acceso.operacionesFiltro);
      }
      if (regional) {
        condsTrab.push('t.Regional = ?'); condsGen.push('e.Regional = ?');
        paramsTrab.push(regional); paramsGen.push(regional);
      }
      if (operacion) {
        condsTrab.push('t.Operación = ?'); condsGen.push('e.Operación = ?');
        paramsTrab.push(operacion); paramsGen.push(operacion);
      }
      if (tipoDocumento) {
        condsTrab.push('t.TipoDocumento = ?'); condsGen.push('e.TipoDocumento = ?');
        paramsTrab.push(tipoDocumento); paramsGen.push(tipoDocumento);
      }
      if (estado) {
        condsTrab.push('t.Estado = ?'); condsGen.push('0 = 1');
        paramsTrab.push(estado);
      }
      if (validacion) {
        if (validacion === 'PEND') {
          condsTrab.push('(t.Validación = ? OR t.Validación IS NULL OR t.Validación = "")');
          condsGen.push('(e.Validación = ? OR e.Validación IS NULL OR e.Validación = "")');
        } else {
          condsTrab.push('t.Validación = ?'); condsGen.push('e.Validación = ?');
        }
        paramsTrab.push(validacion); paramsGen.push(validacion);
      }
      if (buscar) {
        condsTrab.push('v.Trabajador COLLATE utf8mb4_general_ci LIKE ?');
        paramsTrab.push('%' + buscar + '%');
        condsGen.push('0 = 1');
      }

      condsTrab.push(construirFiltroRolTrabajador(acceso.permisos, 't'));
      condsGen.push(construirFiltroRolGeneral(acceso.permisos, 'e'));

      const whereTrab = condsTrab.length ? ('WHERE ' + condsTrab.join(' AND ')) : '';
      const whereGen = condsGen.length ? ('WHERE ' + condsGen.join(' AND ')) : '';

      const selectTrab = [
        'SELECT',
        "  'Trabajador' AS tipo_registro,",
        '  t.TipoDocumento,',
        '  c.Documento,',
        '  t.Prefijo,',
        '  t.Identificación AS Identificacion,',
        '  v.Trabajador AS TrabajadorNombre,',
        '  t.Regional,',
        '  t.Operación,',
        '  t.Estado,',
        '  t.Validación AS Validacion,',
        "  DATE_FORMAT(t.FechaRegistro, '%Y-%m-%d %H:%i:%s') AS FechaRegistro,",
        '  t.Usuario,',
        '  t.Observaciones,',
        '  ' + vizT + ' AS Visualizar,',
        '  t.Url',
        'FROM Maestro_docTrabajador t',
        'LEFT JOIN Config_Doc_Trabajador c ON c.Id = t.TipoDocumento',
        'LEFT JOIN Maestro_Segmentación v ON t.Identificación = v.Identificación',
        whereTrab
      ].join('\n');

      const selectGen = [
        'SELECT',
        "  'General' AS tipo_registro,",
        '  e.TipoDocumento,',
        '  c.Documento,',
        '  e.Prefijo,',
        '  NULL AS Identificacion,',
        '  NULL AS TrabajadorNombre,',
        '  e.Regional,',
        '  e.Operación,',
        '  NULL AS Estado,',
        '  e.Validación AS Validacion,',
        "  DATE_FORMAT(e.FechaRegistro, '%Y-%m-%d %H:%i:%s') AS FechaRegistro,",
        '  e.Usuario,',
        '  e.Observaciones,',
        '  ' + vizE + ' AS Visualizar,',
        '  e.Url',
        'FROM Maestro_docEmpresa e',
        'LEFT JOIN Config_Doc_Trabajador c ON c.Id = e.TipoDocumento',
        whereGen
      ].join('\n');

      let sql = '';
      let allParams = [];
      if (tab === 'docretiros' || tipoRegistro === 'Trabajador') {
        sql = 'SELECT * FROM (' + selectTrab + ') combined ORDER BY combined.FechaRegistro DESC LIMIT ' + maxExport;
        allParams = paramsTrab;
      } else if (tipoRegistro === 'General') {
        sql = 'SELECT * FROM (' + selectGen + ') combined ORDER BY combined.FechaRegistro DESC LIMIT ' + maxExport;
        allParams = paramsGen;
      } else {
        sql = 'SELECT * FROM (' + selectTrab + ' UNION ALL ' + selectGen + ') combined ORDER BY combined.FechaRegistro DESC LIMIT ' + maxExport;
        allParams = [...paramsTrab, ...paramsGen];
      }

      const [rows] = await pool.query(sql, allParams);
      const sheetTitle = tab === 'docretiros' ? 'Doc Retiros' : 'Consolidado Documentos';
      const sheet = workbook.addWorksheet(sheetTitle);
      const incluirUrl = tab === 'todo';
      const columnas = [
        { header: 'Tipo Registro', key: 'tipo_registro', width: 14 },
        { header: 'Documento', key: 'Documento', width: 32 },
        { header: 'Prefijo', key: 'Prefijo', width: 12 },
        { header: 'Identificación', key: 'Identificacion', width: 16 },
        { header: 'Trabajador', key: 'TrabajadorNombre', width: 32 },
        { header: 'Regional', key: 'Regional', width: 18 },
        { header: 'Operación', key: 'Operación', width: 22 },
        { header: 'Estado', key: 'Estado', width: 12 },
        { header: 'Validación', key: 'Validacion', width: 14 },
        { header: 'Fecha de Registro', key: 'FechaRegistro', width: 20 },
        { header: 'Usuario Registro', key: 'Usuario', width: 20 },
        { header: 'Observaciones', key: 'Observaciones', width: 35 }
      ];
      if (incluirUrl) {
        columnas.push({ header: 'URL Documento', key: 'Url', width: 52 });
      }
      sheet.columns = columnas;

      const p = acceso.permisos;
      rows.forEach(r => {
        if (!incluirUrl) {
          sheet.addRow(r);
          return;
        }
        let permitido = false;
        if (r.Visualizar === 'OK') {
          permitido = true;
        } else if (r.tipo_registro === 'Trabajador') {
          const id = r.TipoDocumento;
          if (r.Estado === 'Activo') {
            if (p.doc_activo === 'Todo' || (Array.isArray(p.doc_activo) && p.doc_activo.includes(id))) {
              permitido = true;
            }
          } else if (r.Estado === 'Retirado') {
            if (p.doc_retirado === 'Todo' || (Array.isArray(p.doc_retirado) && p.doc_retirado.includes(id))) {
              permitido = true;
            }
          }
        } else {
          const id = r.TipoDocumento;
          if (p.doc_general === 'Todo' || (Array.isArray(p.doc_general) && p.doc_general.includes(id))) {
            permitido = true;
          }
        }

        const urlLimpia = permitido && r.Url ? String(r.Url).trim() : '';
        const rowExcel = sheet.addRow({ ...r, Url: urlLimpia });
        if (urlLimpia && /^https?:\/\//i.test(urlLimpia)) {
          try {
            const parsed = new URL(urlLimpia);
            const cell = rowExcel.getCell('Url');
            cell.value = { text: urlLimpia, hyperlink: parsed.href };
            cell.font = { color: { argb: 'FF1D4ED8' }, underline: true };
          } catch {
            // Si la URL no es estándar, conservar texto plano
          }
        }
      });
      aplicarEstiloExcelCD(sheet);

    } else if (tab === 'duplicados') {
      const conds = [];
      const params = [];
      if (!acceso.sinFiltro) {
        const ph = acceso.operacionesFiltro.map(() => '?').join(',');
        conds.push('mv.Operación IN (' + ph + ')');
        params.push(...acceso.operacionesFiltro);
      }
      if (regional) { conds.push('mv.Regional = ?'); params.push(regional); }
      if (operacion) { conds.push('mv.Operación = ?'); params.push(operacion); }
      if (estado) { conds.push('mv.Estado = ?'); params.push(estado); }
      if (tipoDocumento) { conds.push('t.TipoDocumento = ?'); params.push(tipoDocumento); }
      if (buscar) {
        conds.push('(s.Trabajador COLLATE utf8mb4_general_ci LIKE ? OR s.Identificación LIKE ?)');
        params.push('%' + buscar + '%', '%' + buscar + '%');
      }
      const whereClause = conds.length ? ('AND ' + conds.join(' AND ')) : '';
      const sql = [
        'SELECT',
        '  s.Identificación AS identificacion,',
        '  s.Trabajador AS trabajador,',
        '  c.Documento,',
        '  c.Prefijo,',
        '  t.cantidad AS documentosCount,',
        '  mv.Regional AS regional,',
        '  mv.Operación AS operacion,',
        '  mv.Estado AS estado,',
        "  DATE_FORMAT(mv.max_fecha_ingreso, '%Y-%m-%d') AS fechaIngreso",
        'FROM (',
        '  SELECT Identificación, TipoDocumento, COUNT(*) AS cantidad',
        '  FROM Maestro_docTrabajador',
        '  GROUP BY Identificación, TipoDocumento',
        '  HAVING COUNT(*) > 1',
        ') t',
        'LEFT JOIN Config_Doc_Trabajador c ON c.Id = t.TipoDocumento',
        'LEFT JOIN Maestro_Segmentación s ON t.Identificación = s.Identificación',
        'JOIN (',
        '  SELECT v1.Identificación, v1.Regional, v1.Operación, v1.Estado, v1.`Fecha de Ingreso` AS max_fecha_ingreso',
        '  FROM Maestro_Vinculación v1',
        '  INNER JOIN (',
        '    SELECT Identificación, MAX(`Fecha de Ingreso`) AS max_fecha',
        '    FROM Maestro_Vinculación',
        '    GROUP BY Identificación',
        '  ) v2 ON v1.Identificación = v2.Identificación AND v1.`Fecha de Ingreso` = v2.max_fecha',
        ') mv ON s.Identificación = mv.Identificación',
        "WHERE (c.duplicados IS NULL OR c.duplicados <> 'SI') " + whereClause,
        'ORDER BY s.Trabajador ASC, c.Documento ASC',
        'LIMIT 5000'
      ].join('\n');
      const [rows] = await pool.query(sql, params);
      const sheet = workbook.addWorksheet('Duplicados');
      sheet.columns = [
        { header: 'Trabajador', key: 'trabajador', width: 34 },
        { header: 'Identificación', key: 'identificacion', width: 16 },
        { header: 'Documento', key: 'Documento', width: 32 },
        { header: 'Prefijo', key: 'Prefijo', width: 12 },
        { header: 'Cantidad Duplicados', key: 'documentosCount', width: 18 },
        { header: 'Regional', key: 'regional', width: 18 },
        { header: 'Operación', key: 'operacion', width: 22 },
        { header: 'Estado', key: 'estado', width: 12 },
        { header: 'Fecha de Ingreso', key: 'fechaIngreso', width: 16 }
      ];
      rows.forEach(r => sheet.addRow(r));
      aplicarEstiloExcelCD(sheet);
    } else {
      return res.status(400).send('Pestaña no soportada para exportación');
    }

    const filename = 'CloudDocs_' + tab + '_' + fechaHoraStr + '.xlsx';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="' + filename + '"');
    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('[cloud-docs] GET /api/exportar-excel error:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;

