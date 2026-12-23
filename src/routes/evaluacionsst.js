const express = require('express');
const fs      = require('fs');
const path    = require('path');
const crypto  = require('crypto');
const { v4: uuidv4 } = require('uuid');
const pool    = require('../services/db');
const auditoria = require('../services/auditoria');
const metaEvaluacion = (id, motivo) => ({
  modulo: 'sst', seccion: 'Evaluaciones', tabla: 'Maestro_evaluacionsst', llave: 'id_evaluacion', registroId: id,
  referencia: (f) => f && [f.identificacion, f.tipo].filter(Boolean).join(' · '), motivo,
});
const { subirFirma, obtenerFirmaBase64Reciente } = require('../services/storage');
const { notificarFirmaEvaluacionSST, notificarEvaluacionSSTCompletada } = require('../services/email');
const {
  crearNotificacionEvaluacionSST,
  obtenerNotificacionesUsuario,
  marcarNotificacionesLeidas,
  marcarTodasLeidas
} = require('../services/notificacionesService');
const { renderPDF } = require('../services/evsstPdfGenerator');
const { subirPDFEvaluacionSST } = require('../services/storage');
const { computarAccesoSst } = require('../services/accesoSst');
const { rolPuedeSst, permisosSstDelRol, puedeProcesarRetiradosSst } = require('../services/configSst');

const { requerirSesion, requerirSesionApiSalvo } = require('../middleware/sesion');
const router = express.Router();
// Seguridad: toda la API exige la sesión del ERP, salvo las rutas públicas con token (firmas y respuestas por enlace).
router.use('/api', requerirSesionApiSalvo(['/responder/:id']));

// Seguridad: listados de trabajadores y datos de contacto solo con la sesión del personal del
// ERP (las páginas que los usan se abren desde el ERP). Los enlaces de firma usan su token.
const exigirSesionPersonal = requerirSesion();

const HTML_INDEX_PATH = path.join(__dirname, '../views/evaluacionsst/index.html');
const HTML_FORM_PATH  = path.join(__dirname, '../views/formevaluacionsst/form.html');
const HTML_SIGN_PATH  = path.join(__dirname, '../views/evaluacionsst/responder.html');

const SECCION_MENU_SST = 'Evaluación SST';

function formatTimestamp() {
  const date = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota' }));
  const yy = String(date.getFullYear()).slice(-2);
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const ss = String(date.getSeconds()).padStart(2, '0');
  return `${yy}${mm}${dd}${hh}${ss}`;
}

function hoyBogotaStr() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
}

async function registrarDocumentoTrabajador(identificacion, urlDoc, usuarioId, tipoDocumento, prefijo) {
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
       VALUES (?, 'PEND', ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, ?)`,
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
        usuarioId
      ]
    );
    console.log(`[Maestro_docTrabajador] Registrado documento tipo ${tipoDocumento} (${prefijo}) para ${identificacion}`);
  } catch (err) {
    console.error(`[Maestro_docTrabajador] Error registrando documento para ${identificacion}:`, err.message);
  }
}

// Acceso gobernado por Maestro_Menu (sst, Sección "Evaluación SST"), igual
// que Nómina/Facturación/Cloud Docs vía su propio Maestro_Menu_<Módulo>.
// La escritura (crear/responder/eliminar/reenviar firma) queda limitada
// aparte a los roles de Config_Parametros (sst / pestaña) donde corresponda — ver configSst.js.
async function computarAccesoEVSST(usuarioId) {
  return computarAccesoSst(usuarioId, SECCION_MENU_SST);
}

// ═════ REDIRECCIÓN A SST HUB O FORMULARIO ═════
router.get('/', async (req, res) => {
  try {
    const isForm = (req.baseUrl || '').toLowerCase().includes('/formevaluacionsst');
    if (!isForm) {
      const q = new URLSearchParams(req.query);
      if (!q.has('tab')) q.set('tab', 'evaluacion');
      return res.redirect(302, `/sst?${q.toString()}`);
    }

    const { usuario } = req.query;
    if (!usuario) {
      return res.status(400).send('<h2>Error: Parámetro ?usuario requerido</h2>');
    }

    const acceso = await computarAccesoEVSST(usuario);
    if (!acceso) {
      return res.status(403).send('<h2>Error: Usuario no autorizado</h2>');
    }

    const html = fs.readFileSync(HTML_FORM_PATH, 'utf8');

    const config = JSON.stringify({
      ...acceso,
      regionalesFiltro: Object.keys(acceso.opsPorRegional),
      permisosSst: await permisosSstDelRol(acceso.rol), // Config_Parametros (sst)
      initialView: 'formulario',
    }).replace(/<\/script>/gi, '<\\/script>');

    res.send(html.replace('__CONFIG__', config));
  } catch (err) {
    console.error('[evaluacionsst] Error serving page:', err);
    res.status(500).send('<h2>Error interno del servidor</h2>');
  }
});

// ═════ VISTA DE RESPUESTA Y FIRMA DEL TRABAJADOR ═════
router.get('/responder', async (req, res) => {
  try {
    const { item } = req.query;
    if (!item) {
      return res.status(400).send('<h2>Error: Código de evaluación ?item requerido</h2>');
    }

    const [rows] = await pool.execute(
      'SELECT * FROM Maestro_evaluacionsst WHERE id_evaluacion = ?',
      [item]
    );

    if (!rows.length) {
      return res.status(404).send('<h2>Error: Evaluación no encontrada</h2>');
    }

    const ev = rows[0];
    if (ev.url_doc) {
      return res.status(400).send('<h2>Esta evaluación ya ha sido completada y guardada anteriormente.</h2>');
    }

    if (ev.token_expira && new Date(ev.token_expira) < new Date()) {
      return res.status(400).send('<h2>Este enlace de respuesta ha expirado (plazo de 48 horas superado).</h2>');
    }

    // Fetch worker details from Maestro_Vinculación
    const [vinRows] = await pool.execute(
      `SELECT Trabajador, \`Id Vinculación\`
       FROM \`Maestro_Vinculación\`
       WHERE Identificación = ?
       ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1`,
      [ev.identificacion]
    );
    if (!vinRows.length) {
      return res.status(404).send('<h2>Error: Datos del trabajador no encontrados en vinculaciones.</h2>');
    }
    const vin = vinRows[0];

    // Fetch evaluator details
    const [uRows] = await pool.execute(
      'SELECT Nombre FROM Maestro_Usuarios WHERE ID = ? LIMIT 1',
      [ev.usuario]
    );
    const evaluadorNombre = uRows.length ? uRows[0].Nombre : ev.usuario;

    // Check if worker has recent signature in bucket
    const tieneFirmaGcs = await obtenerFirmaBase64Reciente(ev.identificacion).catch(() => null);

    const config = JSON.stringify({
      id_evaluacion: ev.id_evaluacion,
      fecha: ev.fecha,
      tipo: ev.tipo,
      identificacion: ev.identificacion,
      nombre_trabajador: vin.Trabajador,
      evaluadorNombre: evaluadorNombre,
      firmaBase64: tieneFirmaGcs
    }).replace(/<\/script>/gi, '<\\/script>');

    const html = fs.readFileSync(HTML_SIGN_PATH, 'utf8');
    res.send(html.replace('__CONFIG_RESPONDER__', config));
  } catch (err) {
    console.error('[evaluacionsst] Error serving responder page:', err);
    res.status(500).send('<h2>Error interno del servidor</h2>');
  }
});

// ═════ API: GET /api/trabajadores-por-operacion ═════
router.get('/api/trabajadores-por-operacion', exigirSesionPersonal, async (req, res) => {
  try {
    const { regional, operacion, usuario } = req.query;
    if (!regional || !operacion) {
      return res.status(400).json({ error: 'regional y operacion requeridos' });
    }

    const acceso = await computarAccesoEVSST(usuario);
    const puedeRetirados = acceso ? await puedeProcesarRetiradosSst(acceso.rol) : false;
    const condEstado = puedeRetirados ? "Estado IN ('Activo', 'Retirado')" : "Estado = 'Activo'";

    const [rows] = await pool.execute(
      `SELECT DISTINCT Trabajador, Identificación AS identificacion, Cargo, Estado 
       FROM \`Maestro_Vinculación\` 
       WHERE Regional = ? AND \`Operación\` = ? AND ${condEstado}
       ORDER BY Trabajador`,
      [regional, operacion]
    );

    res.json(rows);
  } catch (err) {
    console.error('[evaluacionsst] GET /api/trabajadores-por-operacion:', err);
    res.status(500).json([]);
  }
});

// ═════ API: GET /api/contacto/:identificacion ═════
router.get('/api/contacto/:identificacion', exigirSesionPersonal, async (req, res) => {
  try {
    const { identificacion } = req.params;
    const [rows] = await pool.execute(
      'SELECT Email, Celular FROM Maestro_Segmentación WHERE Identificación = ? LIMIT 1',
      [identificacion]
    );
    if (rows.length) {
      res.json(rows[0]);
    } else {
      res.json({ Email: null, Celular: null });
    }
  } catch (err) {
    console.error('[evaluacionsst] GET /api/contacto:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: POST /api/actualizar-contacto ═════
router.post('/api/actualizar-contacto', exigirSesionPersonal, async (req, res) => {
  try {
    const { identificacion, email, celular } = req.body;
    if (!identificacion) {
      return res.status(400).json({ error: 'identificacion requerida' });
    }

    await auditoria.editarFila(auditoria.contextoTrabajador(req, identificacion, 'Evaluaciones SST'),
      auditoria.metaSegmentacion(identificacion, 'Contacto (Evaluaciones SST)'), (conn) => conn.execute(
        `INSERT INTO Maestro_Segmentación (Identificación, Email, Celular)
         VALUES (?, ?, ?)
         ON DUPLICATE KEY UPDATE Email = VALUES(Email), Celular = VALUES(Celular)`,
        [identificacion, email || null, celular || null]
      ));

    res.json({ ok: true });
  } catch (err) {
    console.error('[evaluacionsst] POST /api/actualizar-contacto:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: GET /api/conteos-filtros ═════
router.get('/api/conteos-filtros', async (req, res) => {
  try {
    const { usuario, trabajador, fechaDesde, fechaHasta, regional, operacion, resultado } = req.query;
    if (!usuario) {
      return res.status(400).json({ error: 'usuario requerido' });
    }

    const acceso = await computarAccesoEVSST(usuario);
    if (!acceso) {
      return res.status(403).json({ error: 'Usuario no autorizado' });
    }

    const baseConds = [];
    const baseParams = [];

    if (!acceso.sinFiltro) {
      if (acceso.operacionesFiltro.length > 0) {
        baseConds.push(`vin.Operación IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
        acceso.operacionesFiltro.forEach(op => baseParams.push(op));
      } else {
        baseConds.push('1 = 0');
      }
    }

    const sharedConds = [];
    const sharedParams = [];

    if (trabajador) {
      sharedConds.push('(ev.identificacion LIKE ? OR vin.Trabajador LIKE ?)');
      sharedParams.push(`%${trabajador.toUpperCase()}%`, `%${trabajador.toUpperCase()}%`);
    }
    if (fechaDesde) {
      sharedConds.push('ev.fecha >= ?');
      sharedParams.push(fechaDesde);
    }
    if (fechaHasta) {
      sharedConds.push('ev.fecha <= ?');
      sharedParams.push(fechaHasta);
    }
    if (resultado) {
      if (resultado === 'PENDIENTE') {
        sharedConds.push('ev.url_doc IS NULL');
      } else if (resultado === 'APROBADO') {
        sharedConds.push('ev.url_doc IS NOT NULL AND ev.resultado = "APROBADO"');
      } else if (resultado === 'NO APROBADO') {
        sharedConds.push('ev.url_doc IS NOT NULL AND (ev.resultado IS NULL OR ev.resultado != "APROBADO")');
      }
    }

    // Consulta consolidada para Regionales y Operaciones
    const combConds = [...baseConds, ...sharedConds];
    const combParams = [...baseParams, ...sharedParams];
    const combWhere = combConds.length ? 'WHERE ' + combConds.join(' AND ') : '';

    const [combRows] = await pool.execute(
      `SELECT vin.Regional, vin.\`Operación\` AS operacion, COUNT(*) AS total
       FROM Maestro_evaluacionsst ev
       LEFT JOIN (
         SELECT t1.Identificación, t1.Regional, t1.\`Operación\`, t1.Trabajador
         FROM Maestro_Vinculación t1
         INNER JOIN (
           SELECT Identificación, MAX(\`Fecha de Ingreso\`) AS MaxFecha
           FROM Maestro_Vinculación
           GROUP BY Identificación
         ) t2 ON t1.Identificación = t2.Identificación AND t1.\`Fecha de Ingreso\` = t2.MaxFecha
       ) vin ON ev.identificacion = vin.Identificación
       ${combWhere}
       GROUP BY vin.Regional, vin.\`Operación\``,
      combParams
    );

    const regionales = {};
    const operaciones = {};

    combRows.forEach(r => {
      if (!operacion || r.operacion === operacion) {
        if (r.Regional) {
          regionales[r.Regional] = (regionales[r.Regional] || 0) + r.total;
        }
      }
      if (!regional || r.Regional === regional) {
        if (r.operacion) {
          operaciones[r.operacion] = (operaciones[r.operacion] || 0) + r.total;
        }
      }
    });

    res.json({ regionales, operaciones });
  } catch (err) {
    console.error('[evaluacionsst] GET /api/conteos-filtros:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: GET /api/evaluaciones ═════
router.get('/api/evaluaciones', async (req, res) => {
  try {
    const { usuario, trabajador, fechaDesde, fechaHasta, regional, operacion } = req.query;
    if (!usuario) {
      return res.status(400).json({ error: 'usuario requerido' });
    }

    const acceso = await computarAccesoEVSST(usuario);
    if (!acceso) {
      return res.status(403).json({ error: 'Usuario no autorizado' });
    }

    const conds = [];
    const params = [];

    // Filter by user role permissions
    if (!acceso.sinFiltro) {
      if (acceso.operacionesFiltro.length > 0) {
        conds.push(`vin.Operación IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
        acceso.operacionesFiltro.forEach(op => params.push(op));
      } else {
        conds.push('1 = 0'); // Block access if no operations allowed
      }
    }

    // Grid filters
    if (regional) {
      conds.push('vin.Regional = ?');
      params.push(regional);
    }
    if (operacion) {
      conds.push('vin.Operación = ?');
      params.push(operacion);
    }
    if (trabajador) {
      conds.push('(ev.identificacion LIKE ? OR vin.Trabajador LIKE ?)');
      params.push(`%${trabajador.toUpperCase()}%`, `%${trabajador.toUpperCase()}%`);
    }
    if (fechaDesde) {
      conds.push('ev.fecha >= ?');
      params.push(fechaDesde);
    }
    if (fechaHasta) {
      conds.push('ev.fecha <= ?');
      params.push(fechaHasta);
    }

    const whereClause = conds.length ? 'WHERE ' + conds.join(' AND ') : '';

    const query = `
      SELECT ev.id_evaluacion, ev.fecha, ev.identificacion, ev.usuario, ev.tipo, ev.url_doc, 
             ev.token_firma, ev.token_expira, ev.puntaje, ev.resultado, ev.fecha_registro,
             IF(ev.firma_trabajador IS NOT NULL AND ev.firma_trabajador <> '', 1, NULL) AS firma_trabajador,
             vin.Trabajador AS nombre_trabajador, vin.Cargo, vin.\`Operación\` AS operacion, vin.Regional,
             seg.Email AS email_trabajador, seg.Celular AS celular_trabajador,
             usu.Nombre AS nombre_evaluador
      FROM Maestro_evaluacionsst ev
      LEFT JOIN (
        SELECT t1.Identificación, t1.Trabajador, t1.Cargo, t1.Regional, t1.\`Operación\`
        FROM Maestro_Vinculación t1
        INNER JOIN (
          SELECT Identificación, MAX(\`Fecha de Ingreso\`) AS MaxFecha
          FROM Maestro_Vinculación
          GROUP BY Identificación
        ) t2 ON t1.Identificación = t2.Identificación AND t1.\`Fecha de Ingreso\` = t2.MaxFecha
      ) vin ON ev.identificacion = vin.Identificación
      LEFT JOIN Maestro_Segmentación seg ON ev.identificacion = seg.Identificación
      LEFT JOIN Maestro_Usuarios usu ON ev.usuario = usu.ID
      ${whereClause}
      ORDER BY ev.fecha_registro DESC
    `;

    const [rows] = await pool.execute(query, params);
    const cleanedRows = rows.map(r => {
      if (r.nombre_trabajador && r.nombre_trabajador.includes('**')) {
        r.nombre_trabajador = r.nombre_trabajador.split('**').pop().trim();
      }
      return r;
    });
    res.json(cleanedRows);
  } catch (err) {
    console.error('[evaluacionsst] GET /api/evaluaciones:', err);
    res.status(500).json([]);
  }
});

// ═════ API: POST /api/crear ═════
router.post('/api/crear', async (req, res) => {
  try {
    const {
      fecha,
      identificacion,
      tipo,
      usuario,
      enviar_correo
    } = req.body;

    if (!fecha || !identificacion || !tipo || !usuario) {
      return res.status(400).json({ error: 'Todos los campos obligatorios deben ser diligenciados' });
    }

    if (String(fecha).slice(0, 10) > hoyBogotaStr()) {
      return res.status(400).json({ error: 'La fecha de evaluación no puede ser superior a hoy.' });
    }

    const accesoCrear = await computarAccesoSst(usuario, SECCION_MENU_SST);
    if (!accesoCrear || !(await rolPuedeSst(accesoCrear.rol, SECCION_MENU_SST, 'crear'))) {
      return res.status(403).json({ error: 'No autorizado para crear evaluaciones.' });
    }

    const [vinTrab] = await pool.execute(
      'SELECT Estado FROM `Maestro_Vinculación` WHERE `Identificación` = ? ORDER BY `Fecha de Ingreso` DESC LIMIT 1',
      [identificacion]
    );
    const esRetirado = vinTrab.length && String(vinTrab[0].Estado || '').toLowerCase() === 'retirado';
    if (esRetirado && !(await puedeProcesarRetiradosSst(accesoCrear.rol))) {
      return res.status(403).json({ error: 'Su rol no está autorizado para realizar procesos a personal retirado.' });
    }

    const id_evaluacion = uuidv4();
    const tokenFirma = crypto.randomBytes(32).toString('hex');
    const tokenExpira = new Date(Date.now() + 48 * 60 * 60 * 1000); // 48 hours

    await pool.execute(
      `INSERT INTO Maestro_evaluacionsst 
       (id_evaluacion, fecha, identificacion, tipo, usuario,
        p1, p2, p3, p4, p5, p6, p7, p8, p9, p10, p11, p12, p13,
        puntaje, resultado, firma_trabajador, url_doc, token_firma, token_expira)
       VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, ?, ?)`,
      [
        id_evaluacion,
        fecha,
        identificacion,
        tipo,
        usuario,
        tokenFirma,
        tokenExpira
      ]
    );

    // Get contact info and URL
    const [segRows] = await pool.execute('SELECT Email FROM Maestro_Segmentación WHERE Identificación = ? LIMIT 1', [identificacion]);
    const [vinRows] = await pool.execute('SELECT Trabajador FROM Maestro_Vinculación WHERE Identificación = ? ORDER BY `Fecha de Ingreso` DESC LIMIT 1', [identificacion]);
    const [usuRows] = await pool.execute('SELECT Email FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario]);

    const emailTrabajador = segRows.length ? segRows[0].Email : null;
    const trabajadorNombre = vinRows.length ? vinRows[0].Trabajador : identificacion;
    const emailUsuario = usuRows.length ? usuRows[0].Email : null;

    const protocol = req.secure ? 'https' : 'http';
    const host = req.get('host');
    const urlFirma = `${protocol}://${host}/evaluacionsst/responder?item=${id_evaluacion}`;

    if (enviar_correo && !esRetirado && emailTrabajador) {
      notificarFirmaEvaluacionSST({
        email: emailTrabajador,
        nombreTrabajador: trabajadorNombre,
        tipo,
        urlFirma,
        emailUsuario
      }).catch(e => console.error('[evaluacionsst] Error sending email:', e.message));
    }

    res.json({ ok: true, id_evaluacion, urlFirma });
  } catch (err) {
    console.error('[evaluacionsst] POST /api/crear:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: POST /api/crear-masivo ═════
router.post('/api/crear-masivo', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const {
      fecha,
      identificaciones,
      tipo,
      usuario,
      enviar_correo
    } = req.body;

    if (!fecha || !identificaciones || !identificaciones.length || !tipo || !usuario) {
      return res.status(400).json({ error: 'Todos los campos obligatorios deben ser diligenciados' });
    }

    if (String(fecha).slice(0, 10) > hoyBogotaStr()) {
      return res.status(400).json({ error: 'La fecha de evaluación no puede ser superior a hoy.' });
    }

    const accesoCrearMasivo = await computarAccesoSst(usuario, SECCION_MENU_SST);
    if (!accesoCrearMasivo || !(await rolPuedeSst(accesoCrearMasivo.rol, SECCION_MENU_SST, 'crear'))) {
      return res.status(403).json({ error: 'No autorizado para crear evaluaciones.' });
    }
    const puedeRetiradosMasivo = await puedeProcesarRetiradosSst(accesoCrearMasivo.rol);

    const protocol = req.secure ? 'https' : 'http';
    const host = req.get('host');
    const resultados = [];

    await conn.beginTransaction();

    for (const identificacion of identificaciones) {
      // Get worker name
      const [vinRows] = await conn.execute(
        `SELECT Trabajador, Estado 
         FROM \`Maestro_Vinculación\` 
         WHERE Identificación = ? 
         ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1`,
        [identificacion]
      );
      if (!vinRows.length) continue;
      const esRetiradoTrab = String(vinRows[0].Estado || '').toLowerCase() === 'retirado';
      if (esRetiradoTrab && !puedeRetiradosMasivo) continue;

      const trabajadorNombre = vinRows[0].Trabajador;

      // Limpieza de nombre
      let cleanNombreTrabajador = trabajadorNombre || '';
      if (cleanNombreTrabajador.includes(' ** ')) {
        cleanNombreTrabajador = cleanNombreTrabajador.split(' ** ')[1] || cleanNombreTrabajador;
      }
      cleanNombreTrabajador = cleanNombreTrabajador.trim();

      const id_evaluacion = uuidv4();
      const tokenFirma = crypto.randomBytes(32).toString('hex');
      const tokenExpira = new Date(Date.now() + 48 * 60 * 60 * 1000); // 48h

      await conn.execute(
        `INSERT INTO Maestro_evaluacionsst 
         (id_evaluacion, fecha, identificacion, tipo, usuario,
          p1, p2, p3, p4, p5, p6, p7, p8, p9, p10, p11, p12, p13,
          puntaje, resultado, firma_trabajador, url_doc, token_firma, token_expira)
         VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, NULL, ?, ?)`,
        [
          id_evaluacion,
          fecha,
          identificacion,
          tipo,
          usuario,
          tokenFirma,
          tokenExpira
        ]
      );

      // Obtener email y celular para notificación
      const [segRows] = await conn.execute('SELECT Email, Celular FROM Maestro_Segmentación WHERE Identificación = ? LIMIT 1', [identificacion]);
      const [usuRows] = await conn.execute('SELECT Email FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario]);

      const emailTrabajador = segRows.length ? segRows[0].Email : null;
      const celular = segRows.length ? segRows[0].Celular : null;
      const emailUsuario = usuRows.length ? usuRows[0].Email : null;

      const urlFirma = `${protocol}://${host}/evaluacionsst/responder?item=${id_evaluacion}`;

      resultados.push({
        identificacion,
        trabajador: cleanNombreTrabajador,
        celular,
        email: emailTrabajador,
        urlFirma
      });

      if (enviar_correo && !esRetiradoTrab && emailTrabajador) {
        notificarFirmaEvaluacionSST({
          email: emailTrabajador,
          nombreTrabajador: cleanNombreTrabajador,
          tipo,
          urlFirma,
          emailUsuario
        }).catch(e => console.error('[evaluacionsst] Error enviando correo masivo al trabajador:', e.message));
      }
    }

    await conn.commit();
    res.json({ ok: true, resultados });
  } catch (err) {
    await conn.rollback();
    console.error('[evaluacionsst] POST /api/crear-masivo:', err);
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// ═════ API: POST /api/responder/:id ═════
router.post('/api/responder/:id', async (req, res) => {
  try {
    const id_evaluacion = req.params.id;
    const { p1, p2, p3, p4, p5, p6, p7, p8, p9, p10, p11, p12, p13, firma } = req.body;

    if (!firma) {
      return res.status(400).json({ error: 'La firma es obligatoria.' });
    }

    // Validar obligatoriedad de todas las 13 preguntas
    const requiredQuestions = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10', 'p11', 'p12', 'p13'];
    for (const q of requiredQuestions) {
      if (!req.body[q] || (typeof req.body[q] === 'string' && !req.body[q].trim())) {
        return res.status(400).json({ error: `La pregunta ${q.toUpperCase()} es obligatoria. Debe responder todas las 13 preguntas.` });
      }
    }

    try {
      const p9Parsed = typeof p9 === 'string' ? JSON.parse(p9) : p9;
      if (!Array.isArray(p9Parsed) || p9Parsed.length === 0) {
        return res.status(400).json({ error: 'Debe seleccionar al menos un riesgo en la Pregunta 9.' });
      }
    } catch {
      return res.status(400).json({ error: 'Formato inválido para la Pregunta 9.' });
    }

    const [evRows] = await pool.execute(
      'SELECT * FROM Maestro_evaluacionsst WHERE id_evaluacion = ? LIMIT 1', [id_evaluacion]
    );
    if (!evRows.length) return res.status(404).json({ error: 'Evaluación no encontrada' });
    const ev = evRows[0];

    if (ev.url_doc) return res.status(400).json({ error: 'Esta evaluación ya fue respondida anteriormente' });

    // 1. Calculate Score
    const CORRECT_ANSWERS = {
      p1: 'Imagen 2',
      p2: 'c',
      p3: 'd',
      p4: 'a',
      p5: 'a',
      p6: 'a',
      p7: 'b',
      p8: 'a',
      // p9 is wildcard
      p10: 'a',
      p11: 'c',
      p12: 'b',
      p13: 'a'
    };

    let score = 0;
    if (p1 === CORRECT_ANSWERS.p1) score++;
    if (p2 === CORRECT_ANSWERS.p2) score++;
    if (p3 === CORRECT_ANSWERS.p3) score++;
    if (p4 === CORRECT_ANSWERS.p4) score++;
    if (p5 === CORRECT_ANSWERS.p5) score++;
    if (p6 === CORRECT_ANSWERS.p6) score++;
    if (p7 === CORRECT_ANSWERS.p7) score++;
    if (p8 === CORRECT_ANSWERS.p8) score++;
    
    // p9 is always correct (adds 1 point)
    score++;

    if (p10 === CORRECT_ANSWERS.p10) score++;
    if (p11 === CORRECT_ANSWERS.p11) score++;
    if (p12 === CORRECT_ANSWERS.p12) score++;
    if (p13 === CORRECT_ANSWERS.p13) score++;

    const resultado = score >= 10 ? 'APROBADO' : 'NO APROBADO';

    // 2. Save Signature to GCS
    const base64Data = firma.replace(/^data:image\/png;base64,/, "");
    const buffer = Buffer.from(base64Data, 'base64');
    const urlFirmaGcs = await subirFirma(ev.identificacion, buffer);
    const fechaFirma = new Date();

    // Temp object for PDF rendering
    const tempEv = {
      ...ev,
      p1, p2, p3, p4, p5, p6, p7, p8, p9, p10, p11, p12, p13,
      puntaje: score,
      resultado,
      firma_trabajador: urlFirmaGcs,
      fecha_firma: fechaFirma
    };

    // 3. Fetch details for PDF
    const [vinRows] = await pool.execute(
      `SELECT Trabajador, \`Id Vinculación\`, Regional, \`Operación\`, Estado, \`Fecha de Ingreso\`
       FROM \`Maestro_Vinculación\`
       WHERE Identificación = ?
       ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1`,
      [ev.identificacion]
    );
    if (!vinRows.length) return res.status(404).json({ error: 'Vinculación no encontrada' });
    const vin = vinRows[0];

    const [uRows] = await pool.execute('SELECT Nombre FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [ev.usuario]);
    const evaluadorNombre = uRows.length ? uRows[0].Nombre : ev.usuario;

    // 4. Render and Upload PDF
    const pdfBuffer = await renderPDF(tempEv, vin, evaluadorNombre);
    const timestamp = formatTimestamp();
    const urlDoc = await subirPDFEvaluacionSST(ev.identificacion, timestamp, pdfBuffer);

    // 5. Update DB
    await pool.execute(
      `UPDATE Maestro_evaluacionsst SET
         p1 = ?, p2 = ?, p3 = ?, p4 = ?, p5 = ?, p6 = ?, p7 = ?, p8 = ?, p9 = ?, p10 = ?, p11 = ?, p12 = ?, p13 = ?,
         puntaje = ?, resultado = ?, firma_trabajador = ?, fecha_firma = ?, url_doc = ?, token_firma = NULL, token_expira = NULL
       WHERE id_evaluacion = ?`,
      [
        p1 || null, p2 || null, p3 || null, p4 || null, p5 || null, p6 || null, p7 || null, p8 || null,
        p9 ? (typeof p9 === 'string' ? p9 : JSON.stringify(p9)) : null,
        p10 || null, p11 || null, p12 || null, p13 || null,
        score, resultado, urlFirmaGcs, fechaFirma, urlDoc, id_evaluacion
      ]
    );

    // 6. Register in docTrabajador
    await registrarDocumentoTrabajador(ev.identificacion, urlDoc, ev.usuario, 73, 'EVSST');

    // 7. Notify completion
    const [segRows] = await pool.execute('SELECT Email FROM Maestro_Segmentación WHERE Identificación = ? LIMIT 1', [ev.identificacion]);
    if (segRows.length && segRows[0].Email) {
      // Sin await: ya se guardó el resultado y el documento.
      notificarEvaluacionSSTCompletada({
        email: segRows[0].Email,
        nombreTrabajador: vin.Trabajador,
        tipo: ev.tipo,
        puntaje: score,
        resultado,
        urlDoc
      }).catch(e => console.error('[evaluacionsst] Error sending completed email:', e.message));
    }

    // 8. Crear notificación interna en Maestro_notificaciones para analistas y líderes SST
    crearNotificacionEvaluacionSST(pool, {
      id_evaluacion,
      identificacion: ev.identificacion,
      tipo: ev.tipo,
      resultado,
      puntaje: score,
      url_doc: urlDoc
    }).catch(e => console.error('[evaluacionsst] Error creando notificación interna:', e.message));

    res.json({ ok: true, urlDoc, resultado, score });
  } catch (err) {
    console.error('[evaluacionsst] POST /api/responder:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: POST /api/reenviar-firma ═════
router.post('/api/reenviar-firma', async (req, res) => {
  try {
    const { id_evaluacion, canal } = req.body;
    if (!id_evaluacion) return res.status(400).json({ error: 'id_evaluacion requerido' });
    const accesoAccion = await computarAccesoEVSST(req.body.usuario || req.query.usuario);
    if (!accesoAccion || !(await rolPuedeSst(accesoAccion.rol, SECCION_MENU_SST, 'crear'))) {
      return res.status(403).json({ error: 'No autorizado para reenviar la firma.' });
    }

    const [rows] = await pool.execute('SELECT * FROM Maestro_evaluacionsst WHERE id_evaluacion = ? LIMIT 1', [id_evaluacion]);
    if (!rows.length) return res.status(404).json({ error: 'Evaluación no encontrada' });
    const ev = rows[0];

    if (ev.url_doc) return res.status(400).json({ error: 'Esta evaluación ya fue completada' });

    // Regenerate token and expiry to extend/refresh
    const tokenFirma = crypto.randomBytes(32).toString('hex');
    const tokenExpira = new Date(Date.now() + 48 * 60 * 60 * 1000);

    await pool.execute(
      'UPDATE Maestro_evaluacionsst SET token_firma = ?, token_expira = ? WHERE id_evaluacion = ?',
      [tokenFirma, tokenExpira, id_evaluacion]
    );

    const protocol = req.secure ? 'https' : 'http';
    const host = req.get('host');
    const urlFirma = `${protocol}://${host}/evaluacionsst/responder?item=${id_evaluacion}`;

    const [segRows] = await pool.execute('SELECT Email, Celular FROM Maestro_Segmentación WHERE Identificación = ? LIMIT 1', [ev.identificacion]);
    const [vinRows] = await pool.execute('SELECT Trabajador FROM Maestro_Vinculación WHERE Identificación = ? ORDER BY `Fecha de Ingreso` DESC LIMIT 1', [ev.identificacion]);

    const emailTrabajador = segRows.length ? segRows[0].Email : null;
    const trabajadorNombre = vinRows.length ? vinRows[0].Trabajador : ev.identificacion;

    const [vinRowsEst] = await pool.execute('SELECT Estado FROM `Maestro_Vinculación` WHERE `Identificación` = ? ORDER BY `Fecha de Ingreso` DESC LIMIT 1', [ev.identificacion]);
    if (vinRowsEst.length && String(vinRowsEst[0].Estado || '').toLowerCase() === 'retirado') {
      return res.status(400).json({ error: 'No se pueden enviar correos a personal retirado; copie el enlace de firma directamente.' });
    }
    if (canal === 'email' && emailTrabajador) {
      await notificarFirmaEvaluacionSST({
        email: emailTrabajador,
        nombreTrabajador: trabajadorNombre,
        tipo: ev.tipo,
        urlFirma
      });
    }

    res.json({ ok: true, urlFirma });
  } catch (err) {
    console.error('[evaluacionsst] POST /api/reenviar-firma:', err);
    res.status(500).json({ error: err.message });
  }
});

// Helper: regenera el PDF de una evaluación SST ya completada/firmada y actualiza url_doc
async function regenerarPdfEvaluacion(evActualizado, oldUrlDoc) {
  const [vinRows] = await pool.execute(
    `SELECT Trabajador, \`Id Vinculación\`, Regional, \`Operación\`, Estado, \`Fecha de Ingreso\`
     FROM \`Maestro_Vinculación\`
     WHERE Identificación = ?
     ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1`,
    [evActualizado.identificacion]
  );
  const vin = vinRows.length ? vinRows[0] : { Trabajador: evActualizado.identificacion };

  const [uRows] = await pool.execute(
    'SELECT Nombre FROM Maestro_Usuarios WHERE ID = ? LIMIT 1',
    [evActualizado.usuario]
  );
  const evaluadorNombre = uRows.length ? uRows[0].Nombre : evActualizado.usuario;

  const pdfBuffer = await renderPDF(evActualizado, vin, evaluadorNombre);
  const timestamp = formatTimestamp();
  const nuevoUrlDoc = await subirPDFEvaluacionSST(evActualizado.identificacion, timestamp, pdfBuffer);

  await pool.execute(
    'UPDATE Maestro_evaluacionsst SET url_doc = ?, fecha_registro = fecha_registro WHERE id_evaluacion = ?', // regenerar no cambia la fecha de registro
    [nuevoUrlDoc, evActualizado.id_evaluacion]
  );

  if (oldUrlDoc) {
    const [updRes] = await pool.execute(
      "UPDATE Maestro_docTrabajador SET Doc = ? WHERE Identificación = ? AND Prefijo = 'EVSST' AND Doc = ?",
      [nuevoUrlDoc, evActualizado.identificacion, oldUrlDoc]
    );
    if (!updRes.affectedRows) {
      await registrarDocumentoTrabajador(evActualizado.identificacion, nuevoUrlDoc, evActualizado.usuario, 73, 'EVSST');
    }
  } else {
    await registrarDocumentoTrabajador(evActualizado.identificacion, nuevoUrlDoc, evActualizado.usuario, 73, 'EVSST');
  }

  return nuevoUrlDoc;
}

// ═════ API: PUT /api/evaluacion/:id (Editar y regenerar PDF) ═════
router.put('/api/evaluacion/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const usuario = req.body.usuario || req.query.usuario;
    const { fecha, tipo } = req.body;

    if (!usuario) {
      return res.status(400).json({ error: 'Parámetro usuario requerido' });
    }
    if (!fecha || !tipo) {
      return res.status(400).json({ error: 'Fecha y tipo de evaluación son obligatorios.' });
    }
    if (String(fecha).slice(0, 10) > hoyBogotaStr()) {
      return res.status(400).json({ error: 'La fecha de evaluación no puede ser superior a hoy.' });
    }

    const acceso = await computarAccesoEVSST(usuario);
    if (!acceso) {
      return res.status(403).json({ error: 'Usuario no autenticado o no autorizado' });
    }

    const [rows] = await pool.execute(
      'SELECT * FROM Maestro_evaluacionsst WHERE id_evaluacion = ? LIMIT 1',
      [id]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Evaluación no encontrada' });
    }
    const ev = rows[0];
    const estaFirmado = !!(ev.url_doc || ev.firma_trabajador);

    if (estaFirmado) {
      if (!(await rolPuedeSst(acceso.rol, SECCION_MENU_SST, 'editarFirmado'))) {
        return res.status(403).json({ error: 'Tu rol no tiene permiso para editar y regenerar el PDF de una evaluación ya firmada.' });
      }
    } else if (!(await rolPuedeSst(acceso.rol, SECCION_MENU_SST, 'crear'))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para editar evaluaciones.' });
    }

    await auditoria.editarFila(auditoria.contexto(req, acceso), metaEvaluacion(id, estaFirmado ? 'Editada firmada (se regenera el PDF)' : null),
      (conn) => conn.execute('UPDATE Maestro_evaluacionsst SET fecha = ?, tipo = ? WHERE id_evaluacion = ?', [String(fecha).slice(0, 10), tipo, id]));

    let urlDoc = ev.url_doc;
    if (estaFirmado) {
      const evActualizado = { ...ev, fecha: String(fecha).slice(0, 10), tipo };
      urlDoc = await regenerarPdfEvaluacion(evActualizado, ev.url_doc);
    }

    res.json({ ok: true, id_evaluacion: id, fecha: String(fecha).slice(0, 10), tipo, url_doc: urlDoc });
  } catch (err) {
    console.error('[evaluacionsst] PUT /api/evaluacion/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: POST /api/evaluacion/:id/regenerar-pdf ═════
router.post('/api/evaluacion/:id/regenerar-pdf', async (req, res) => {
  try {
    const { id } = req.params;
    const usuario = req.body.usuario || req.query.usuario;

    if (!usuario) {
      return res.status(400).json({ error: 'Parámetro usuario requerido' });
    }

    const acceso = await computarAccesoEVSST(usuario);
    if (!acceso) {
      return res.status(403).json({ error: 'Usuario no autenticado o no autorizado' });
    }

    if (!(await rolPuedeSst(acceso.rol, SECCION_MENU_SST, 'editarFirmado'))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para regenerar el PDF de una evaluación firmada.' });
    }

    const [rows] = await pool.execute(
      'SELECT * FROM Maestro_evaluacionsst WHERE id_evaluacion = ? LIMIT 1',
      [id]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Evaluación no encontrada' });
    }
    const ev = rows[0];

    if (!ev.url_doc && !ev.firma_trabajador) {
      return res.status(400).json({ error: 'Esta evaluación aún no ha sido respondida ni firmada.' });
    }

    const urlDoc = await regenerarPdfEvaluacion(ev, ev.url_doc);
    res.json({ ok: true, id_evaluacion: id, url_doc: urlDoc });
  } catch (err) {
    console.error('[evaluacionsst] POST /api/evaluacion/:id/regenerar-pdf:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: DELETE /api/evaluacion/:id ═════
router.delete('/api/evaluacion/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario } = req.query;

    if (!usuario) {
      return res.status(400).json({ error: 'Parámetro usuario requerido' });
    }

    const acceso = await computarAccesoEVSST(usuario);
    if (!acceso) {
      return res.status(403).json({ error: 'Usuario no autenticado o no autorizado' });
    }

    // 1. Verificar si existe la evaluación y su estado de firma
    const [rows] = await pool.execute(
      'SELECT identificacion, usuario, url_doc, firma_trabajador FROM Maestro_evaluacionsst WHERE id_evaluacion = ? LIMIT 1',
      [id]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Evaluación no encontrada' });
    }
    const ev = rows[0];
    const estaFirmado = !!(ev.url_doc || ev.firma_trabajador);

    if (estaFirmado) {
      // 2a. Si ya está firmado/generado el PDF, solo los roles en "Roles que pueden eliminar evaluaciones firmadas en SST"
      if (!(await rolPuedeSst(acceso.rol, SECCION_MENU_SST, 'eliminarFirmado'))) {
        return res.status(403).json({ error: 'No se puede eliminar un registro que ya ha sido firmado o completado.' });
      }
      if (ev.url_doc) {
        await pool.execute(
          "DELETE FROM Maestro_docTrabajador WHERE Identificación = ? AND Prefijo = 'EVSST' AND Doc = ?",
          [ev.identificacion, ev.url_doc]
        );
      }
    } else {
      // 2b. Si NO está firmado, aplica "Roles que pueden eliminar evaluaciones en SST"
      if (!(await rolPuedeSst(acceso.rol, SECCION_MENU_SST, 'eliminar'))) {
        return res.status(403).json({ error: 'Tu rol no tiene permiso para eliminar estos registros.' });
      }

      const esSistema = acceso.rol === 'Sistema';
      const creador = String(ev.usuario || '').trim().toLowerCase();
      const usuSolicitante = String(usuario).trim().toLowerCase();
      const nombreSolicitante = String(acceso.usuarioNombre || '').trim().toLowerCase();
      const esPropio = creador && (creador === usuSolicitante || creador === nombreSolicitante);

      if (!esSistema && !esPropio) {
        return res.status(403).json({ error: 'Solo puedes eliminar registros creados por tu propio usuario.' });
      }
    }

    await auditoria.eliminarFila(auditoria.contexto(req, acceso), metaEvaluacion(id, estaFirmado ? 'Eliminado firmado (se quitó el documento de la carpeta del trabajador)' : 'Eliminada pendiente'),
      (conn) => conn.execute('DELETE FROM Maestro_evaluacionsst WHERE id_evaluacion = ?', [id]));
    res.json({ ok: true, id_evaluacion: id });
  } catch (err) {
    console.error('[evaluacionsst] DELETE /api/evaluacion/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: NOTIFICACIONES SST (CENTRALIZADAS) ═════
router.get('/api/notificaciones', async (req, res) => {
  try {
    const { usuario, limit } = req.query;
    if (!usuario) return res.status(400).json({ error: 'Parámetro usuario requerido' });

    const data = await obtenerNotificacionesUsuario(pool, {
      usuarioId: usuario,
      modulo: 'evaluacionsst',
      limit
    });

    res.json(data);
  } catch (err) {
    console.error('[evaluacionsst] GET /api/notificaciones:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/notificaciones/marcar-leidas', async (req, res) => {
  try {
    const { usuario, ids } = req.body;
    if (!usuario || !ids) return res.status(400).json({ error: 'usuario e ids requeridos' });

    const result = await marcarNotificacionesLeidas(pool, {
      usuarioId: usuario,
      ids
    });

    res.json(result);
  } catch (err) {
    console.error('[evaluacionsst] POST /api/notificaciones/marcar-leidas:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/notificaciones/marcar-todas-leidas', async (req, res) => {
  try {
    const { usuario } = req.body;
    if (!usuario) return res.status(400).json({ error: 'Parámetro usuario requerido' });

    const result = await marcarTodasLeidas(pool, {
      usuarioId: usuario,
      modulo: 'evaluacionsst'
    });

    res.json(result);
  } catch (err) {
    console.error('[evaluacionsst] POST /api/notificaciones/marcar-todas-leidas:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
