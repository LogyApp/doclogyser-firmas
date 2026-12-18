const express = require('express');
const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const crypto = require('crypto');
const pool = require('../services/db');
const auditoria = require('../services/auditoria');
const {
  subirFirma,
  subirPDFDescuentoNomina,
  eliminarPDFDescuentoNomina,
  obtenerFirmaBase64Reciente
} = require('../services/storage');
const {
  notificarFirmaDescuentoNomina,
  notificarDescuentoNominaFirmada
} = require('../services/email');
const { obtenerPlantilla, reemplazarVariables, firmaConFecha } = require('../services/plantilla');
const { LOGO_BASE64 } = require('../services/assets');
const { generarPDF } = require('../services/renderer');
const { computarAccesoCloudDocs } = require('../services/clouddocsAccess');
const { permisosDescuentos, vigenciaEnlaceMs } = require('../services/configClouddocsDescuentos');

const router = express.Router();

const HTML_INDEX_PATH = path.join(__dirname, '../views/descuentonomina/index.html');
const HTML_FORM_PATH  = path.join(__dirname, '../views/formdescuentonomina/form.html');
const HTML_SIGN_PATH  = path.join(__dirname, '../views/descuentonomina/firmar.html');
const NO_FIRMA_MARKER = 'NO_FIRMA_SOPORTE_EMAIL:';

const SECCION_MENU_DESCUENTO_NOMINA = 'DescuentoNomina';

function formatTimestamp() {
  const date = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota' }));
  const yy = String(date.getFullYear()).slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${yy}${mm}${dd}${hh}${ss}`;
}

async function registrarDocumentoTrabajador(identificacion, urlDoc, usuarioId, tipoDocumento, prefijo, observaciones = null) {
  try {
    const [vinRows] = await pool.execute(
      `SELECT Regional, \`Operación\`, Identificación, Estado, \`Fecha de Ingreso\` 
       FROM \`Maestro_Vinculación\` 
       WHERE Identificación = ? 
       ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1`,
      [identificacion]
    );

    const regional = vinRows.length ? vinRows[0].Regional : null;
    const operacion = vinRows.length ? vinRows[0]['Operación'] : null;
    const estado = vinRows.length ? vinRows[0].Estado : null;
    const fechaIngreso = vinRows.length ? vinRows[0]['Fecha de Ingreso'] : null;

    const docId = uuidv4();
    await pool.execute(
      `INSERT INTO Maestro_docTrabajador
       (id, Validación, Regional, Operación, Identificación, Estado, Fecha_Ingreso,
        TipoDocumento, Prefijo, Doc, Observaciones, Visualizar, Solicitud, Justificacion_Solicitud, Usuario)
             VALUES (?, 'PEND', ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)`,
      [
        docId,
        regional,
        operacion,
        identificacion,
        estado,
        fechaIngreso,
        tipoDocumento,
        prefijo,
        urlDoc,
        observaciones,
        usuarioId
      ]
    );
    console.log(`[Maestro_docTrabajador] Registrado documento tipo ${tipoDocumento} (${prefijo}) para ${identificacion}`);
  } catch (err) {
    console.error(`[Maestro_docTrabajador] Error registrando documento para ${identificacion}:`, err.message);
  }
}

function escaparHtml(texto) {
  return String(texto == null ? '' : texto).replace(/[&<>"']/g, char => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[char]));
}

function esNoFirmaDescuento(valor) {
  return String(valor || '').startsWith(NO_FIRMA_MARKER);
}

function fechaHoraSoporteBogota() {
  return new Date().toLocaleString('es-CO', {
    timeZone: 'America/Bogota', day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: false
  });
}

function construirSoporteNoFirmaDescuento(anotacion) {
  const fecha = fechaHoraSoporteBogota();
  const lineas = escaparHtml(anotacion).replace(/\r?\n/g, '<br>');
  return {
    marcador: `${NO_FIRMA_MARKER} ${anotacion}`,
    html: `<div style="border:1.5px dashed #c0392b;border-radius:4px;padding:8px 12px;color:#c0392b;font-size:8pt;font-weight:bold;line-height:1.4;display:inline-block;text-align:center;font-family:Arial,sans-serif;">${lineas}<br><span style="font-size:7pt;color:#555;font-weight:normal;">Fecha soporte: ${fecha}</span></div>`,
    fecha,
  };
}

// ── HTML del documento (Maestro_Plantillas: descuento_anticipado / descuento_especifico) ──
// Mismo diseño de los documentos recientes: el encabezado toma código, versión y fecha del
// formato de la fila de Maestro_Plantillas (obtenerPlantilla). firmaHtml va en el recuadro de firma.
const MESES_DESCUENTO = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

// Específica creada desde un informe de averías que cita la Anticipada firmada: fecha de esa Anticipada y
// radicado de la avería (plantilla 'descuento_especifico_anticipada'). null si no aplica.
async function datosAnticipadaCitada(c) {
  if (!c.id_descuento_anticipada) return null;
  const [[ant]] = await pool.execute('SELECT fecha FROM Dynamic_descuentonomina WHERE id_descuento = ? LIMIT 1', [c.id_descuento_anticipada]);
  let radicado = '';
  if (c.id_averia) {
    const [[av]] = await pool.execute('SELECT consecutivo FROM Dynamic_Averias WHERE id_averia = ? LIMIT 1', [c.id_averia]).catch(() => [[null]]);
    if (av) radicado = `AV-${String(av.consecutivo).padStart(6, '0')}`;
  }
  let fechaAnt = '';
  if (ant && ant.fecha) {
    const d = new Date(ant.fecha);
    fechaAnt = `${d.getDate()} de ${MESES_DESCUENTO[d.getMonth()].toLowerCase()} de ${d.getFullYear()}`;
  }
  return { fechaAnticipada: fechaAnt, radicado };
}

async function htmlDocumentoDescuento(c, firmaHtml) {
  const citada = c.tipo_descuento !== 'Anticipada' ? await datosAnticipadaCitada(c) : null;
  let plantilla;
  if (citada) plantilla = await obtenerPlantilla('descuento_especifico_anticipada').catch(() => null);
  if (!plantilla) plantilla = await obtenerPlantilla(c.tipo_descuento === 'Anticipada' ? 'descuento_anticipado' : 'descuento_especifico');

  const dateObj = new Date(c.fecha);
  const diaVal = dateObj.getDate();
  const mesVal = MESES_DESCUENTO[dateObj.getMonth()];
  const anioVal = dateObj.getFullYear();
  let nombre = String(c.nombre_trabajador || '');
  if (nombre.includes(' ** ')) nombre = nombre.split(' ** ').pop();

  return reemplazarVariables(plantilla.contenido_html, {
    logo_src:          LOGO_BASE64,
    ciudad:            escaparHtml(c.ciudad || ''),
    fecha:             `${diaVal} de ${mesVal} de ${anioVal}`,
    dia:               diaVal,
    mes:               mesVal,
    anio:              anioVal,
    nombre_trabajador: escaparHtml(nombre.trim().toUpperCase()),
    identificacion:    escaparHtml(String(c.identificacion)),
    cargo:             escaparHtml(c.cargo || ''),
    tipo_descuento:    escaparHtml(c.tipo_descuento || ''),
    cuotas:            escaparHtml(c.cuotas || '—'),
    valor:             escaparHtml(c.valor || '—'),
    motivo:            escaparHtml(c.motivo || '—'),
    fecha_anticipada:  escaparHtml(citada ? citada.fechaAnticipada : ''),
    radicado:          escaparHtml(citada ? citada.radicado : ''),
    firma_trabajador:  firmaHtml,
  });
}

function firmaTrabajadorDescuento(urlFirma) {
  return firmaConFecha(`<img src="${urlFirma}" alt="Firma del trabajador">`, new Date());
}

async function computarAccesoDN(usuarioId) {
  if (!usuarioId) return null;
  const accesoCloudDocs = await computarAccesoCloudDocs(pool, usuarioId);
  if (!accesoCloudDocs || !accesoCloudDocs.secciones.includes(SECCION_MENU_DESCUENTO_NOMINA)) return null;

  let ciudad = '';
  if (accesoCloudDocs.operacion) {
    const [ccRows] = await pool.execute(
      'SELECT `C.C.` FROM Maestro_Operaciones WHERE OPERACIÓN = ? LIMIT 1',
      [accesoCloudDocs.operacion]
    );
    if (ccRows.length) ciudad = ccRows[0]['C.C.'] || '';
  }

  return {
    ...accesoCloudDocs,
    filtroSQL: accesoCloudDocs.sinFiltro ? [] : accesoCloudDocs.operacionesFiltro,
    ciudad,
    // Config_Parametros CloudDocs / DescuentoNomina: regenerar, eliminar, No firma y solo Anticipadas
    permisos: await permisosDescuentos(accesoCloudDocs.rol),
  };
}

async function identificacionDentroAlcance(acceso, identificacion) {
  if (!acceso || !identificacion) return false;
  if (acceso.sinFiltro) return true;
  if (!acceso.operacionesFiltro.length) return false;

  const placeholders = acceso.operacionesFiltro.map(() => '?').join(',');
  const [rows] = await pool.execute(
    `SELECT 1 FROM \`Maestro_Vinculación\`
     WHERE Identificación = ? AND Estado = 'Activo' AND \`Operación\` IN (${placeholders})
     LIMIT 1`,
    [identificacion, ...acceso.operacionesFiltro]
  );
  return rows.length > 0;
}

async function descuentoDentroAlcance(acceso, id) {
  const [[descuento]] = await pool.execute(
    'SELECT identificacion, tipo_descuento FROM Dynamic_descuentonomina WHERE id_descuento = ? LIMIT 1',
    [id]
  );
  if (!descuento) return true;
  if (acceso.permisos?.soloAnticipada && descuento.tipo_descuento !== 'Anticipada') return false;
  return identificacionDentroAlcance(acceso, descuento.identificacion);
}

function agruparOperacionesPorRegional(opRows) {
  const map = {};
  opRows.forEach((row) => {
    const reg = row.REGIONAL || row.Regional;
    const op = row.OPERACIÓN || row.Operación;
    if (reg && op) {
      if (!map[reg]) map[reg] = [];
      map[reg].push(op);
    }
  });
  return map;
}

// ═════ SERVIR INTERFAZ ═════
function apiBaseDesdeMontaje(req) {
  return (req.baseUrl || '').startsWith('/cloud-docs/descuento-nomina')
    ? '/cloud-docs/descuento-nomina/api'
    : '/descuentonomina/api';
}

async function servirFormulario(req, res) {
  const { usuario } = req.query;
  if (!usuario) return res.status(400).send('<h2>Error: Parámetro ?usuario requerido</h2>');
  const acceso = await computarAccesoDN(usuario);
  if (!acceso) return res.status(403).send('<h2>Error: Usuario no autorizado para Autorizaciones de Descuento</h2>');

  const config = JSON.stringify({
    ...acceso,
    regionalesFiltro: Object.keys(acceso.opsPorRegional),
    apiBase: apiBaseDesdeMontaje(req),
    initialView: 'formulario',
  }).replace(/<\/script>/gi, '<\\/script>');
  const html = fs.readFileSync(HTML_FORM_PATH, 'utf8');
  return res.send(html.replace('__CONFIG__', config));
}

router.get('/', async (req, res) => {
  try {
    if ((req.baseUrl || '').toLowerCase() === '/descuentonomina') {
      return res.status(410).send('<h2>Este módulo ahora está disponible como pestaña autorizada en Cloud Docs.</h2>');
    }
    const { usuario } = req.query;
    if (!usuario) {
      return res.status(400).send('<h2>Error: Parámetro ?usuario requerido</h2>');
    }

    const acceso = await computarAccesoDN(usuario);
    if (!acceso) {
      return res.status(403).send('<h2>Error: Usuario no autorizado</h2>');
    }

    const initialView = (req.baseUrl || '').toLowerCase().includes('/formdescuentonomina')
      ? 'formulario'
      : 'listado';

    const pathTemplate = initialView === 'formulario' ? HTML_FORM_PATH : HTML_INDEX_PATH;
    const html = fs.readFileSync(pathTemplate, 'utf8');

    const config = JSON.stringify({
      ...acceso,
      regionalesFiltro: Object.keys(acceso.opsPorRegional),
      apiBase: apiBaseDesdeMontaje(req),
      initialView,
    }).replace(/<\/script>/gi, '<\\/script>');

    res.send(html.replace('__CONFIG__', config));
  } catch (err) {
    console.error('[descuentonomina] Error serving page:', err);
    res.status(500).send('<h2>Error interno del servidor</h2>');
  }
});

router.get('/form', async (req, res) => {
  try {
    if (!(req.baseUrl || '').startsWith('/cloud-docs/descuento-nomina')) {
      return res.status(410).send('<h2>El formulario ahora se abre desde Cloud Docs.</h2>');
    }
    return await servirFormulario(req, res);
  } catch (err) {
    console.error('[descuentonomina] Error serving form:', err);
    return res.status(500).send('<h2>Error interno del servidor</h2>');
  }
});

// ═════ VISTA DE FIRMA ═════
router.get('/firmar', async (req, res) => {
  try {
    const { item } = req.query;
    if (!item) {
      return res.status(400).send('<h2>Error: Código de documento ?item requerido</h2>');
    }

    const [rows] = await pool.execute(
      'SELECT * FROM Dynamic_descuentonomina WHERE id_descuento = ?',
      [item]
    );

    if (!rows.length) {
      return res.status(404).send('<h2>Error: Documento no encontrado</h2>');
    }

    const discount = rows[0];
    if (discount.url_doc) {
      return res.status(400).send('<h2>Este documento ya ha sido firmado o completado anteriormente.</h2>');
    }

    if (discount.token_expira && new Date(discount.token_expira) < new Date()) {
      return res.status(400).send('<h2>Este enlace de firma ha expirado. Solicite un nuevo enlace a quien le envió la autorización.</h2>');
    }

    const tieneFirmaGcs = await obtenerFirmaBase64Reciente(discount.identificacion).catch(() => null);
    const citada = discount.tipo_descuento !== 'Anticipada' ? await datosAnticipadaCitada(discount).catch(() => null) : null;
    const config = JSON.stringify({
      fecha_anticipada: citada ? citada.fechaAnticipada : '',
      radicado: citada ? citada.radicado : '',
      id_descuento: discount.id_descuento,
      fecha: discount.fecha,
      identificacion: discount.identificacion,
      nombre_trabajador: discount.nombre_trabajador,
      cargo: discount.cargo,
      ciudad: discount.ciudad,
      tipo_descuento: discount.tipo_descuento,
      cuotas: discount.cuotas,
      valor: discount.valor,
      motivo: discount.motivo,
      firmaBase64: tieneFirmaGcs
    }).replace(/<\/script>/gi, '<\\/script>');

    const html = fs.readFileSync(HTML_SIGN_PATH, 'utf8');
    res.send(html.replace('__CONFIG_FIRMA__', config));
  } catch (err) {
    console.error('[descuentonomina] Error serving signing page:', err);
    res.status(500).send('<h2>Error interno del servidor</h2>');
  }
});

router.use('/api', async (req, res, next) => {
  const urlOriginal = (req.originalUrl || '').toLowerCase();
  if (urlOriginal.startsWith('/descuentonomina/api/') && !urlOriginal.startsWith('/descuentonomina/api/firmar-asistente')) {
    return res.status(410).json({ error: 'Las APIs administrativas se movieron a Cloud Docs.' });
  }
  if (urlOriginal.startsWith('/descuentonomina/api/firmar-asistente')) {
    return next();
  }

  try {
    const usuario = req.query.usuario || req.body?.usuario;
    const acceso = await computarAccesoDN(usuario);
    if (!acceso) return res.status(403).json({ error: 'No tiene habilitada la sección DescuentoNomina en Cloud Docs.' });
    req.descuentoNominaAccess = acceso;
    return next();
  } catch (err) {
    console.error('[descuentonomina] Error verificando acceso API:', err);
    return res.status(500).json({ error: 'No fue posible validar el acceso.' });
  }
});

router.all('/api/prueba/:id', async (req, res, next) => {
  try {
    if (await descuentoDentroAlcance(req.descuentoNominaAccess, req.params.id)) return next();
    return res.status(403).json({ error: 'No tiene acceso a esta autorización de descuento.' });
  } catch (err) {
    console.error('[descuentonomina] Error verificando alcance del registro:', err);
    return res.status(500).json({ error: 'No fue posible validar el alcance del registro.' });
  }
});

router.all('/api/prueba/:id/:accion', async (req, res, next) => {
  try {
    if (await descuentoDentroAlcance(req.descuentoNominaAccess, req.params.id)) return next();
    return res.status(403).json({ error: 'No tiene acceso a esta autorización de descuento.' });
  } catch (err) {
    console.error('[descuentonomina] Error verificando alcance de acción:', err);
    return res.status(500).json({ error: 'No fue posible validar el alcance del registro.' });
  }
});

// ═════ API: GET /api/trabajadores-por-operacion ═════
router.get('/api/trabajadores-por-operacion', async (req, res) => {
  try {
    const { regional, operacion } = req.query;
    if (!regional || !operacion) {
      return res.status(400).json({ error: 'regional y operacion requeridos' });
    }
    const acceso = req.descuentoNominaAccess;
    if (!acceso.sinFiltro && !acceso.operacionesFiltro.includes(operacion)) {
      return res.status(403).json({ error: 'No tiene acceso a esta operación.' });
    }

    const [rows] = await pool.execute(
      `SELECT DISTINCT Trabajador, Identificación AS identificacion, Cargo 
       FROM \`Maestro_Vinculación\` 
       WHERE Regional = ? AND \`Operación\` = ? AND Estado = 'Activo'
       ORDER BY Trabajador`,
      [regional, operacion]
    );

    res.json(rows);
  } catch (err) {
    console.error('[descuentonomina] Error fetching workers:', err);
    res.status(500).json([]);
  }
});

// ═════ API: GET /api/contacto/:identificacion ═════
router.get('/api/contacto/:identificacion', async (req, res) => {
  try {
    const { identificacion } = req.params;
    if (!await identificacionDentroAlcance(req.descuentoNominaAccess, identificacion)) {
      return res.status(403).json({ error: 'No tiene acceso a este trabajador.' });
    }
    const [rows] = await pool.execute(
      'SELECT Email, Celular FROM Maestro_Segmentación WHERE Identificación = ? LIMIT 1',
      [identificacion]
    );

    if (!rows.length) {
      return res.json({ email: '', celular: '' });
    }
    res.json({
      email: rows[0].Email || '',
      celular: rows[0].Celular || ''
    });
  } catch (err) {
    console.error('[descuentonomina] Error fetching contact:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: POST /api/actualizar-contacto ═════
router.post('/api/actualizar-contacto', async (req, res) => {
  try {
    const { identificacion, email, celular } = req.body;
    if (!identificacion) {
      return res.status(400).json({ error: 'identificacion requerida' });
    }
    if (!await identificacionDentroAlcance(req.descuentoNominaAccess, identificacion)) {
      return res.status(403).json({ error: 'No tiene acceso a este trabajador.' });
    }

    await auditoria.editarFila(await auditoria.contextoDeUsuario(req, req.body.usuario || req.query.usuario), auditoria.metaSegmentacion(identificacion, 'Contacto (Descuento de nómina)'), (conn) => conn.execute(
      'UPDATE Maestro_Segmentación SET Email = ?, Celular = ? WHERE Identificación = ?',
      [email || null, celular || null, identificacion]
    ));

    res.json({ ok: true });
  } catch (err) {
    console.error('[descuentonomina] Error updating contact:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: GET /api/conteos-filtros ═════
router.get('/api/conteos-filtros', async (req, res) => {
  try {
    const { usuario, trabajador, fechaDesde, fechaHasta, regional, operacion, estado, tipoDescuento } = req.query;
    if (!usuario) {
      return res.status(400).json({ error: 'usuario requerido' });
    }

    const acceso = await computarAccesoDN(usuario);
    if (!acceso) {
      return res.status(403).json({ error: 'Usuario no authorized' });
    }

    const baseConds = [];
    const baseParams = [];

    if (acceso.permisos?.soloAnticipada) {
      baseConds.push("a.tipo_descuento = 'Anticipada'");
    }

    if (!acceso.sinFiltro) {
      if (!acceso.filtroSQL.length) {
        return res.json({ regionales: {}, operaciones: {} });
      }
      const ph = acceso.filtroSQL.map(() => '?').join(',');
      baseConds.push(`v.Operación IN (${ph})`);
      baseParams.push(...acceso.filtroSQL);
    }

    const sharedConds = [];
    const sharedParams = [];

    if (trabajador) {
      sharedConds.push('a.nombre_trabajador LIKE ?');
      sharedParams.push(`%${trabajador.toUpperCase()}%`);
    }
    if (fechaDesde) {
      sharedConds.push('a.fecha >= ?');
      sharedParams.push(fechaDesde);
    }
    if (fechaHasta) {
      sharedConds.push('a.fecha <= ?');
      sharedParams.push(fechaHasta);
    }
    if (estado) {
      if (estado === 'ACEPTADA') {
        sharedConds.push('a.url_doc IS NOT NULL');
      } else if (estado === 'PENDIENTE') {
        sharedConds.push('a.url_doc IS NULL');
      }
    }
    if (tipoDescuento) {
      sharedConds.push('a.tipo_descuento = ?');
      sharedParams.push(tipoDescuento);
    }

    // 1. Regionales (Excluye regional)
    const regConds = [...baseConds, ...sharedConds];
    const regParams = [...baseParams, ...sharedParams];
    if (operacion) {
      regConds.push('v.Operación = ?');
      regParams.push(operacion);
    }
    const regWhere = regConds.length ? `WHERE ${regConds.join(' AND ')}` : '';

    const [regRows] = await pool.execute(
      `SELECT v.Regional, COUNT(*) AS total
       FROM Dynamic_descuentonomina a
       LEFT JOIN \`Maestro_Vinculación\` v ON a.identificacion = v.Identificación AND v.Estado = 'Activo'
       ${regWhere}
       GROUP BY v.Regional`,
      regParams
    );

    // 2. Operaciones (Excluye operacion)
    const opConds = [...baseConds, ...sharedConds];
    const opParams = [...baseParams, ...sharedParams];
    if (regional) {
      opConds.push('v.Regional = ?');
      opParams.push(regional);
    }
    const opWhere = opConds.length ? `WHERE ${opConds.join(' AND ')}` : '';

    const [opRows] = await pool.execute(
      `SELECT v.Operación AS operacion, COUNT(*) AS total
       FROM Dynamic_descuentonomina a
       LEFT JOIN \`Maestro_Vinculación\` v ON a.identificacion = v.Identificación AND v.Estado = 'Activo'
       ${opWhere}
       GROUP BY v.Operación`,
      opParams
    );

    const regionales = {};
    regRows.forEach(r => {
      if (r.Regional) regionales[r.Regional] = r.total;
    });

    const operaciones = {};
    opRows.forEach(o => {
      if (o.operacion) operaciones[o.operacion] = o.total;
    });

    res.json({ regionales, operaciones });
  } catch (err) {
    console.error('[descuentonomina] GET /api/conteos-filtros:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: GET /api/pruebas ═════
router.get('/api/pruebas', async (req, res) => {
  try {
    const { usuario, trabajador, fechaDesde, fechaHasta, regional, operacion, tipoDescuento, estado } = req.query;
    if (!usuario) {
      return res.status(400).json({ error: 'usuario requerido' });
    }

    const acceso = await computarAccesoDN(usuario);
    if (!acceso) {
      return res.status(403).json({ error: 'Usuario no autorizado' });
    }

    const conds = [];
    const params = [];

    if (acceso.permisos?.soloAnticipada) {
      conds.push("a.tipo_descuento = 'Anticipada'");
    }

    if (!acceso.sinFiltro) {
      if (!acceso.filtroSQL.length) {
        return res.json([]);
      }
      const ph = acceso.filtroSQL.map(() => '?').join(',');
      conds.push(`v.Operación IN (${ph})`);
      params.push(...acceso.filtroSQL);
    }

    if (trabajador) {
      conds.push('a.nombre_trabajador LIKE ?');
      params.push(`%${trabajador.toUpperCase()}%`);
    }
    if (fechaDesde) {
      conds.push('a.fecha >= ?');
      params.push(fechaDesde);
    }
    if (fechaHasta) {
      conds.push('a.fecha <= ?');
      params.push(fechaHasta);
    }
    if (regional) {
      conds.push('v.Regional = ?');
      params.push(regional);
    }
    if (operacion) {
      conds.push('v.Operación = ?');
      params.push(operacion);
    }
    if (tipoDescuento) {
      conds.push('a.tipo_descuento = ?');
      params.push(tipoDescuento);
    }
    if (estado) {
      if (estado === 'ACEPTADA') {
        conds.push('a.url_doc IS NOT NULL');
      } else if (estado === 'PENDIENTE') {
        conds.push('a.url_doc IS NULL');
      }
    }

    const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
    const [rows] = await pool.execute(
      `SELECT 
        a.id_descuento,
        a.fecha,
        a.identificacion,
        a.nombre_trabajador,
        a.cargo,
        a.ciudad,
        a.tipo_descuento,
        a.cuotas,
        a.valor,
        a.motivo,
        a.url_doc,
        CASE WHEN a.firma_trabajador LIKE 'NO_FIRMA_SOPORTE_EMAIL:%' THEN 1 ELSE 0 END AS no_firma,
        a.usuario,
        a.fecha_registro,
        a.token_firma,
        seg.Celular AS celular_trabajador
       FROM Dynamic_descuentonomina a
       LEFT JOIN \`Maestro_Vinculación\` v ON a.identificacion = v.Identificación AND v.Estado = 'Activo'
       LEFT JOIN \`Maestro_Segmentación\` seg ON a.identificacion = seg.Identificación
       ${where}
       ORDER BY a.fecha_registro DESC
       LIMIT 500`,
      params
    );

    res.json(rows);
  } catch (err) {
    console.error('[descuentonomina] GET /api/pruebas:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: GET /api/prueba/:id ═════
router.get('/api/prueba/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario } = req.query;

    const acceso = await computarAccesoDN(usuario);
    if (!acceso) {
      return res.status(403).json({ error: 'Usuario no autorizado' });
    }

    const [[discount]] = await pool.execute(
      `SELECT a.*, u.Nombre AS nombre_creador, seg.Celular AS celular_trabajador
       FROM Dynamic_descuentonomina a
       LEFT JOIN Maestro_Usuarios u ON a.usuario = u.ID
       LEFT JOIN Maestro_Segmentación seg ON a.identificacion = seg.Identificación
       WHERE a.id_descuento = ?`,
      [id]
    );

    if (!discount) {
      return res.status(404).json({ error: 'Registro no encontrado' });
    }

    if (acceso.permisos?.soloAnticipada && discount.tipo_descuento !== 'Anticipada') {
      return res.status(403).json({ error: 'No está autorizado para ver este tipo de descuento.' });
    }

    const noFirma = esNoFirmaDescuento(discount.firma_trabajador);
    const tieneFirmaGcs = noFirma ? null : await obtenerFirmaBase64Reciente(discount.identificacion).catch(() => null);
    let estadoFirma = 'SIN_FIRMA';
    if (noFirma) {
      estadoFirma = 'NO_FIRMA';
    } else if (discount.firma_trabajador) {
      estadoFirma = 'ACEPTADA';
    } else if (tieneFirmaGcs) {
      estadoFirma = 'PREFILLED';
    }

    res.json({
      ...discount,
      no_firma: noFirma,
      tiene_firma: !noFirma && !!tieneFirmaGcs,
      estado_firma: estadoFirma
    });
  } catch (err) {
    console.error('[descuentonomina] GET /api/prueba/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: PUT /api/prueba/:id ═════
router.put('/api/prueba/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { ciudad, fecha, tipo_descuento, cuotas, valor, motivo, observaciones } = req.body;

    if (!ciudad || !fecha || !tipo_descuento) {
      return res.status(400).json({ error: 'Ciudad, fecha y Tipo de Descuento son obligatorios.' });
    }

    const [[discount]] = await pool.execute(
      'SELECT url_doc FROM Dynamic_descuentonomina WHERE id_descuento = ?',
      [id]
    );
    if (!discount) {
      return res.status(404).json({ error: 'Registro no encontrado' });
    }
    if (discount.url_doc) {
      return res.status(400).json({ error: 'No se puede editar un registro con documento PDF ya generado.' });
    }

    await pool.execute(
      `UPDATE Dynamic_descuentonomina 
       SET ciudad = ?, fecha = ?, tipo_descuento = ?, cuotas = ?, valor = ?, motivo = ?, observaciones = ? 
       WHERE id_descuento = ?`,
      [ciudad, fecha, tipo_descuento, cuotas || null, valor || null, motivo || null, observaciones || '', id]
    );

    res.json({ ok: true });
  } catch (err) {
    console.error('[descuentonomina] PUT /api/prueba/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: POST /api/crear ═════
router.post('/api/crear', async (req, res) => {
  try {
    const {
      fecha,
      identificacion,
      nombre_trabajador,
      cargo,
      ciudad,
      tipo_descuento,
      cuotas,
      valor,
      motivo,
      observaciones,
      usuario,
      enviar_correo
    } = req.body;

    if (!fecha || !identificacion || !nombre_trabajador || !cargo || !ciudad || !tipo_descuento || !usuario) {
      return res.status(400).json({ error: 'Todos los campos obligatorios deben ser diligenciados' });
    }

    if (tipo_descuento === 'Específica' && (!cuotas || !valor || !motivo)) {
      return res.status(400).json({ error: 'Cuotas, Valor y Motivo son obligatorios para el tipo de descuento Específica' });
    }
    if (!await identificacionDentroAlcance(req.descuentoNominaAccess, identificacion)) {
      return res.status(403).json({ error: 'No tiene acceso a la operación de este trabajador.' });
    }
    if (req.descuentoNominaAccess.permisos?.soloAnticipada && tipo_descuento !== 'Anticipada') {
      return res.status(403).json({ error: 'Este rol solo puede crear autorizaciones anticipadas.' });
    }

    let cleanNombreTrabajador = nombre_trabajador || '';
    if (cleanNombreTrabajador.includes(' ** ')) {
      cleanNombreTrabajador = cleanNombreTrabajador.split(' ** ')[1] || cleanNombreTrabajador;
    }
    cleanNombreTrabajador = cleanNombreTrabajador.trim();

    const id_descuento = uuidv4();
    const token_firma = crypto.randomBytes(32).toString('hex');
    const token_expira = new Date(Date.now() + await vigenciaEnlaceMs());

    await pool.execute(
      `INSERT INTO Dynamic_descuentonomina 
       (id_descuento, fecha, identificacion, nombre_trabajador, cargo, ciudad, tipo_descuento, cuotas, valor, motivo, observaciones, token_firma, token_expira, usuario)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id_descuento,
        fecha,
        identificacion,
        cleanNombreTrabajador,
        cargo,
        ciudad,
        tipo_descuento,
        tipo_descuento === 'Específica' ? cuotas : null,
        tipo_descuento === 'Específica' ? valor : null,
        tipo_descuento === 'Específica' ? motivo : null,
        observaciones || '',
        token_firma,
        token_expira,
        usuario
      ]
    );

    const [trabRows] = await pool.execute('SELECT Email FROM Maestro_Segmentación WHERE Identificación = ? LIMIT 1', [identificacion]);
    const emailTrabajador = trabRows.length ? trabRows[0].Email : null;

    if (enviar_correo && emailTrabajador) {
      const urlFirma = `${req.protocol}://${req.get('host')}/descuentonomina/firmar?item=${id_descuento}&token=${token_firma}`;
      // Sin await: el registro ya quedó creado, el correo no debe retrasar la respuesta.
      notificarFirmaDescuentoNomina({
        email: emailTrabajador,
        nombreTrabajador: cleanNombreTrabajador,
        tipoDescuento: tipo_descuento,
        urlFirma,
        emailUsuario: null
      }).catch(e => console.error('[descuentonomina] Error enviando correo al trabajador:', e.message));
    }

    res.json({ ok: true, id_descuento, token_firma });
  } catch (err) {
    console.error('[descuentonomina] POST /api/crear:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: POST /api/crear-masivo ═════
router.post('/api/crear-masivo', async (req, res) => {
  try {
    const { items, usuario } = req.body;
    if (!items || !Array.isArray(items) || !items.length || !usuario) {
      return res.status(400).json({ error: 'Parámetros inválidos' });
    }

    const creados = [];
    const errores = [];
    const acceso = req.descuentoNominaAccess;
    const vigenciaMs = await vigenciaEnlaceMs();

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      try {
        if (!item.fecha || !item.identificacion || !item.nombre_trabajador || !item.cargo || !item.ciudad || !item.tipo_descuento) {
          throw new Error('Faltan campos obligatorios');
        }

        if (item.tipo_descuento === 'Específica' && (!item.cuotas || !item.valor || !item.motivo)) {
          throw new Error('Cuotas, Valor y Motivo son obligatorios para el tipo de descuento Específica');
        }
        if (!await identificacionDentroAlcance(acceso, item.identificacion)) {
          throw new Error('No tiene acceso a la operación de este trabajador.');
        }
        if (acceso.permisos?.soloAnticipada && item.tipo_descuento !== 'Anticipada') {
          throw new Error('Este rol solo puede crear autorizaciones anticipadas.');
        }

        let cleanNombre = item.nombre_trabajador || '';
        if (cleanNombre.includes(' ** ')) {
          cleanNombre = cleanNombre.split(' ** ')[1] || cleanNombre;
        }
        cleanNombre = cleanNombre.trim();

        const id_descuento = uuidv4();
        const token_firma = crypto.randomBytes(32).toString('hex');
        const token_expira = new Date(Date.now() + vigenciaMs);

        await pool.execute(
          `INSERT INTO Dynamic_descuentonomina 
           (id_descuento, fecha, identificacion, nombre_trabajador, cargo, ciudad, tipo_descuento, cuotas, valor, motivo, observaciones, token_firma, token_expira, usuario)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            id_descuento,
            item.fecha,
            item.identificacion,
            cleanNombre,
            item.cargo,
            item.ciudad,
            item.tipo_descuento,
            item.tipo_descuento === 'Específica' ? item.cuotas : null,
            item.tipo_descuento === 'Específica' ? item.valor : null,
            item.tipo_descuento === 'Específica' ? item.motivo : null,
            item.observaciones || '',
            token_firma,
            token_expira,
            usuario
          ]
        );

        creados.push({ identificacion: item.identificacion, id_descuento });
      } catch (err) {
        errores.push({ index: i, identificacion: item.identificacion, error: err.message });
      }
    }

    res.json({ ok: true, creados, errores });
  } catch (err) {
    console.error('[descuentonomina] POST /api/crear-masivo:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: POST /api/firmar-asistente ═════
router.post('/api/firmar-asistente', async (req, res) => {
  try {
    const { id_descuento, firma_base64 } = req.body;
    if (!id_descuento || !firma_base64) {
      return res.status(400).json({ error: 'Falta id_descuento o firma_base64' });
    }

    const [[c]] = await pool.execute(
      'SELECT * FROM Dynamic_descuentonomina WHERE id_descuento = ?',
      [id_descuento]
    );
    if (!c) {
      return res.status(404).json({ error: 'Registro no encontrado' });
    }

    if (c.url_doc) {
      return res.status(400).json({ error: 'Este documento ya se encuentra firmado' });
    }
    if (await averiaAnulada(c)) {
      return res.status(409).json({ error: 'Esta autorización fue anulada junto con su informe de averías.' });
    }

    // Subir la firma en GCS
    const buffer = Buffer.from(firma_base64.replace(/^data:image\/\w+;base64,/, ''), 'base64');
    const urlFirma = await subirFirma(c.identificacion, buffer);

    const htmlFinal = await htmlDocumentoDescuento(c, firmaTrabajadorDescuento(urlFirma));
    const pdfBuffer = await generarPDF(htmlFinal);

    // Guardar PDF en el bucket
    const timestamp = formatTimestamp();
    const urlDoc = await subirPDFDescuentoNomina(c.identificacion, timestamp, pdfBuffer);

    // Actualizar base de datos
    await pool.execute(
      `UPDATE Dynamic_descuentonomina 
       SET firma_trabajador = ?, url_firma = ?, url_doc = ?, token_firma = NULL, token_expira = NULL 
       WHERE id_descuento = ?`,
      [firma_base64, urlFirma, urlDoc, id_descuento]
    );

    // Registrar en Maestro_docTrabajador (TipoDocumento: 21, Prefijo: DCTO)
    await registrarDocumentoTrabajador(c.identificacion, urlDoc, c.usuario, 21, 'DCTO');
    avisarAveria(c);

    // Notificar al creador por correo
    const [usuRows] = await pool.execute('SELECT Email FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [c.usuario]);
    const emailUsuario = usuRows.length ? usuRows[0].Email : null;

    if (emailUsuario) {
      // Sin await: el PDF y el registro ya quedaron guardados, el aviso al creador es secundario.
      notificarDescuentoNominaFirmada({
        nombreTrabajador: c.nombre_trabajador,
        identificacion: c.identificacion,
        tipoDescuento: c.tipo_descuento,
        urlDoc,
        emailUsuario
      }).catch(e => console.error('[descuentonomina] Error enviando correo al creador:', e.message));
    }

    res.json({ ok: true, urlDoc });
  } catch (err) {
    console.error('[descuentonomina] POST /api/firmar-asistente:', err);
    res.status(500).json({ error: err.message });
  }
});

// Cierra una autorización sin firma del trabajador: PDF con el soporte "se soporta por correo electrónico",
// documento DCTO en Maestro_docTrabajador y, si viene de un informe de averías, revisa su aviso final.
// También la usa Contabilidad › Informe de averías (src/routes/informeAverias.js).
async function cerrarDescuentoNoFirma(discount, anotacionTexto) {
  if (discount.url_doc) return { status: 409, error: 'Esta autorización ya tiene un documento generado.' };
  if (await averiaAnulada(discount)) return { status: 409, error: 'Esta autorización pertenece a un informe de averías anulado.' };
  const anotacion = String(anotacionTexto || 'El trabajador no firma,\nse soporta por correo electrónico').trim();
  if (!anotacion || anotacion.length > 700) return { status: 400, error: 'La anotación es obligatoria y no puede superar 700 caracteres.' };

  const soporte = construirSoporteNoFirmaDescuento(anotacion);
  const htmlFinal = await htmlDocumentoDescuento(discount, soporte.html);
  const pdfBuffer = await generarPDF(htmlFinal);
  const timestamp = formatTimestamp();
  const urlDoc = await subirPDFDescuentoNomina(discount.identificacion, timestamp, pdfBuffer);

  const notaDocumento = `No firma (soporte por correo): ${anotacion.replace(/\s+/g, ' ')}`.slice(0, 1000);
  const [actualizado] = await pool.execute(
    `UPDATE Dynamic_descuentonomina
     SET firma_trabajador = ?, url_firma = NULL, url_doc = ?, token_firma = NULL, token_expira = NULL
     WHERE id_descuento = ? AND url_doc IS NULL`,
    [soporte.marcador, urlDoc, discount.id_descuento]
  );
  if (actualizado.affectedRows !== 1) return { status: 409, error: 'La autorización cambió durante la generación del PDF.' };

  await registrarDocumentoTrabajador(discount.identificacion, urlDoc, discount.usuario, 21, 'DCTO', notaDocumento);
  avisarAveria(discount);
  return { urlDoc, fechaSoporte: soporte.fecha };
}

// Una autorización de un informe de averías anulado ya no se puede firmar ni cerrar
async function averiaAnulada(discount) {
  if (!discount || !discount.id_averia) return false;
  const [[av]] = await pool.execute('SELECT estado FROM Dynamic_Averias WHERE id_averia = ? LIMIT 1', [discount.id_averia]);
  return !!av && av.estado === 'Anulado';
}

// Si la autorización viene de un informe de averías, intenta enviar su aviso final (cuando ya no quedan
// autorizaciones pendientes). Sin await: no retrasa la respuesta al trabajador.
function avisarAveria(discount) {
  if (!discount || !discount.id_averia) return;
  require('../services/informeAverias').revisarAvisoAveria(discount.id_averia)
    .catch(e => console.error('[descuentonomina] No se pudo revisar el aviso del informe de averías:', e.message));
}

router.post('/api/prueba/:id/no-firma', async (req, res) => {
  try {
    const acceso = req.descuentoNominaAccess;
    if (!acceso?.permisos?.puedeNoFirma) {
      return res.status(403).json({ error: 'Su rol no puede generar soporte de No firma.' });
    }
    if (!await descuentoDentroAlcance(acceso, req.params.id)) {
      return res.status(403).json({ error: 'No tiene acceso a esta autorización de descuento.' });
    }

    const { id } = req.params;
    const [[discount]] = await pool.execute(
      'SELECT * FROM Dynamic_descuentonomina WHERE id_descuento = ? LIMIT 1',
      [id]
    );
    if (!discount) return res.status(404).json({ error: 'Autorización no encontrada.' });
    if (discount.url_doc) return res.status(409).json({ error: 'Esta autorización ya tiene un documento generado.' });

    const r = await cerrarDescuentoNoFirma(discount, req.body.anotacion);
    if (r.error) return res.status(r.status).json({ error: r.error });
    return res.json({ ok: true, no_firma: true, urlDoc: r.urlDoc, fechaSoporte: r.fechaSoporte });
  } catch (err) {
    console.error('[descuentonomina] POST /api/prueba/:id/no-firma:', err);
    return res.status(500).json({ error: err.message || 'No fue posible generar el soporte de No firma.' });
  }
});

// ═════ API: POST /api/prueba/:id/generar-pdf (FORZAR) ═════
router.post('/api/prueba/:id/generar-pdf', async (req, res) => {
  try {
    const { id } = req.params;
    const { force } = req.body;
    const acceso = req.descuentoNominaAccess;
    if (!acceso?.permisos?.puedeRegenerar) {
      return res.status(403).json({ error: 'Su rol no puede regenerar el PDF de autorizaciones.' });
    }
    if (!await descuentoDentroAlcance(acceso, id)) {
      return res.status(403).json({ error: 'No tiene acceso a esta autorización de descuento.' });
    }

    const [[c]] = await pool.execute(
      'SELECT * FROM Dynamic_descuentonomina WHERE id_descuento = ?',
      [id]
    );
    if (!c) {
      return res.status(404).json({ error: 'Registro no encontrado' });
    }

    if (c.url_doc && !force) {
      return res.status(400).json({ error: 'El PDF ya fue generado anteriormente para este registro.' });
    }
    if (esNoFirmaDescuento(c.firma_trabajador)) {
      return res.status(409).json({ error: 'El documento está cerrado como No firma; no se puede regenerar como una firma del trabajador.' });
    }

    const tieneFirmaGcs = await obtenerFirmaBase64Reciente(c.identificacion).catch(() => null);
    const firmaUsar = c.firma_trabajador || tieneFirmaGcs;

    if (!firmaUsar) {
      return res.status(400).json({ error: 'El trabajador no posee una firma digital registrada.' });
    }

    let urlFirma = c.url_firma;
    if (!urlFirma) {
      const buffer = Buffer.from(firmaUsar.replace(/^data:image\/\w+;base64,/, ''), 'base64');
      urlFirma = await subirFirma(c.identificacion, buffer);
    }

    const htmlFinal = await htmlDocumentoDescuento(c, firmaTrabajadorDescuento(urlFirma));
    const pdfBuffer = await generarPDF(htmlFinal);

    const timestamp = formatTimestamp();
    const urlDoc = await subirPDFDescuentoNomina(c.identificacion, timestamp, pdfBuffer);

    await pool.execute(
      `UPDATE Dynamic_descuentonomina 
       SET firma_trabajador = ?, url_firma = ?, url_doc = ?, token_firma = NULL, token_expira = NULL 
       WHERE id_descuento = ?`,
      [firmaUsar, urlFirma, urlDoc, id]
    );

    // Al regenerar, el documento de Cloud Docs pasa al PDF nuevo en vez de crear otro registro
    let reemplazado = 0;
    if (c.url_doc) {
      const [upd] = await pool.execute(
        `UPDATE Maestro_docTrabajador SET Doc = ?
         WHERE Identificación = ? AND TipoDocumento = 21 AND Prefijo = 'DCTO' AND Doc = ?`,
        [urlDoc, c.identificacion, c.url_doc]
      );
      reemplazado = upd.affectedRows;
    }
    if (!reemplazado) await registrarDocumentoTrabajador(c.identificacion, urlDoc, c.usuario, 21, 'DCTO');

    res.json({ ok: true, urlDoc });
  } catch (err) {
    console.error('[descuentonomina] POST /api/prueba/:id/generar-pdf:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: POST /api/prueba/:id/regenerar-token ═════
router.post('/api/prueba/:id/regenerar-token', async (req, res) => {
  try {
    const { id } = req.params;

    const [[c]] = await pool.execute(
      'SELECT url_doc, id_averia FROM Dynamic_descuentonomina WHERE id_descuento = ?',
      [id]
    );
    if (!c) {
      return res.status(404).json({ error: 'Registro no encontrado' });
    }
    if (c.url_doc) {
      return res.status(400).json({ error: 'Este documento ya se encuentra firmado' });
    }
    if (await averiaAnulada(c)) {
      return res.status(409).json({ error: 'Esta autorización pertenece a un informe de averías anulado.' });
    }

    const token_firma = crypto.randomBytes(32).toString('hex');
    const token_expira = new Date(Date.now() + await vigenciaEnlaceMs());

    await pool.execute(
      'UPDATE Dynamic_descuentonomina SET token_firma = ?, token_expira = ? WHERE id_descuento = ?',
      [token_firma, token_expira, id]
    );

    res.json({ ok: true, token_firma });
  } catch (err) {
    console.error('[descuentonomina] POST /api/prueba/:id/regenerar-token:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: POST /api/prueba/:id/enviar-enlace ═════
router.post('/api/prueba/:id/enviar-enlace', async (req, res) => {
  try {
    const { id } = req.params;
    const { canal } = req.body; // 'email'

    const [[c]] = await pool.execute(
      'SELECT * FROM Dynamic_descuentonomina WHERE id_descuento = ?',
      [id]
    );
    if (!c) {
      return res.status(404).json({ error: 'Registro no encontrado' });
    }
    if (c.url_doc) {
      return res.status(400).json({ error: 'Este documento ya se encuentra firmado y generado.' });
    }

    if (!c.token_firma) {
      return res.status(400).json({ error: 'No existe token de firma activo' });
    }

    const [trabRows] = await pool.execute('SELECT Email FROM Maestro_Segmentación WHERE Identificación = ? LIMIT 1', [c.identificacion]);
    const emailTrabajador = trabRows.length ? trabRows[0].Email : null;

    if (!emailTrabajador) {
      return res.status(400).json({ error: 'El trabajador no posee un correo electrónico registrado.' });
    }

    const urlFirma = `${req.protocol}://${req.get('host')}/descuentonomina/firmar?item=${c.id_descuento}&token=${c.token_firma}`;

    if (canal === 'email') {
      await notificarFirmaDescuentoNomina({
        email: emailTrabajador,
        nombreTrabajador: c.nombre_trabajador,
        tipoDescuento: c.tipo_descuento,
        urlFirma,
        emailUsuario: null
      });
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('[descuentonomina] POST /api/prueba/:id/enviar-enlace:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: DELETE /api/prueba/:id ═════
router.delete('/api/prueba/:id', async (req, res) => {
  let connection;
  try {
    const { id } = req.params;
    const acceso = req.descuentoNominaAccess;
    if (!acceso?.permisos?.puedeEliminar) {
      return res.status(403).json({ error: 'Su rol no puede eliminar autorizaciones.' });
    }
    if (!await descuentoDentroAlcance(acceso, id)) {
      return res.status(403).json({ error: 'No tiene acceso a esta autorización de descuento.' });
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();
    const [[descuento]] = await connection.execute(
      'SELECT id_descuento, identificacion, url_doc FROM Dynamic_descuentonomina WHERE id_descuento = ? FOR UPDATE',
      [id]
    );
    if (!descuento) {
      await connection.rollback();
      return res.status(404).json({ error: 'Registro no encontrado' });
    }

    if (descuento.url_doc) {
      await connection.execute(
        `DELETE FROM Maestro_docTrabajador
         WHERE Identificación = ? AND TipoDocumento = 21 AND Prefijo = 'DCTO'
           AND Doc = ?`,
        [descuento.identificacion, descuento.url_doc]
      );
      await eliminarPDFDescuentoNomina(descuento.url_doc, descuento.identificacion);
    }
    await connection.execute('DELETE FROM Dynamic_descuentonomina WHERE id_descuento = ?', [id]);
    await connection.commit();
    res.json({ ok: true });
  } catch (err) {
    if (connection) {
      try { await connection.rollback(); } catch (rollbackError) {
        console.error('[descuentonomina] Error revirtiendo eliminación:', rollbackError.message);
      }
    }
    console.error('[descuentonomina] DELETE /api/prueba/:id:', err);
    res.status(500).json({ error: err.message });
  } finally {
    if (connection) connection.release();
  }
});

module.exports = router;
module.exports.cerrarDescuentoNoFirma = cerrarDescuentoNoFirma;
