const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const ExcelJS = require('exceljs');
const pool = require('../services/db');
const { storage, obtenerFirmaBase64Reciente, subirFirma, subirArchivoCloudDocs } = require('../services/storage');
const { computarAccesoTalenthub } = require('../services/accesoTalenthub');
const { guardarEmpleadoFirma, asegurarFirmaPngActual } = require('../services/firmaSyncService');
const { notificarCreacionRequisicion } = require('../services/email');
const { calcularSlaRequisiciones, calcularAnsSeleccion } = require('../services/slaRequisiciones');
const { obtenerReporteAnsSeleccion } = require('../services/reportesSeleccionService');
const { obtenerPermisosActivos } = require('../services/configActivos');
const { programarRellenoVinculacion } = require('../services/rellenoAsistencia');
const auditoria = require('../services/auditoria');

// Auditoría de cambios: columnas que cambian en cada guardado y no aportan (quién y cuándo ya quedan en el evento)
const AUDIT_IGNORAR_TRABAJADOR = ['usuarioactualiza', 'Fecha Actualización', 'Fecha de Actualización'];
// Cambios de Config_Parametros hechos desde las pestañas de parámetros del módulo (se ven en Configuración)
const metaParametroAuditoria = (id, desde) => ({
  modulo: 'configuracion', seccion: `Parámetros (${desde})`, tabla: 'Config_Parametros', llave: 'id', registroId: id,
  referencia: (f) => f && `${f.Modulo} / ${f.Seccion} / ${f.Concepto}`.slice(0, 120),
});
const {
  obtenerNotificacionesUsuario,
  marcarNotificacionesLeidas,
  marcarTodasLeidas
} = require('../services/notificacionesService');
const {
  obtenerTipoDocumentoConfig,
  obtenerVinculacionReciente,
  registrarDocTrabajador,
} = require('../services/documentRegistry');

const router = express.Router();
const { requerirSesion } = require('../middleware/sesion');
router.use(requerirSesion());
const uploadFotoPerfil = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const HTML_PATH = path.join(__dirname, '../views/talenthub/index.html');

const BUCKET_FIRMAS = process.env.BUCKET_FIRMAS || 'firmas-images';
const BUCKET_PDFS = process.env.BUCKET_PDFS || 'talenthub_central';
const BUCKET_HOJAS_VIDA = 'hojas_vida_logyser';

const BUCKETS = [BUCKET_FIRMAS, BUCKET_HOJAS_VIDA, BUCKET_PDFS];

// Tablas hijas del módulo de Selección dependientes de Dynamic_hv_aspirante (por id_aspirante)
const TABLAS_SELECCION_HIJAS = [
  'Dynamic_hv_documentos',
  'Dynamic_hv_experiencia_laboral',
  'Dynamic_hv_educacion',
  'Dynamic_hv_contacto_emergencia',
  'Dynamic_hv_familiares',
  'Dynamic_Aspirante_Hijos',
  'Dynamic_hv_referencias',
  'Dynamic_hv_seguridad',
  'Dynamic_hv_metas_personales',
  'tokens_seleccion'
];

// Tablas directas vinculadas por Identificación del trabajador
const TABLES = [
  { table: 'Dynamic_Asistencia', column: 'Cédula' },
  { table: 'Dynamic_Encuesta_Satisfaccion', column: 'identificacion' },
  { table: 'Dynamic_Actas', column: 'identificacion' },
  { table: 'Dynamic_Solicitud_Vacaciones', column: 'Identificación' },
  { table: 'Dynamic_traslados_trabajador', column: 'Identificación' },
  { table: 'Maestro_Examenes', column: 'Identificación' },
  { table: 'Maestro_Vinculación', column: 'Identificación' },
  { table: 'Maestro_firma_corporativa', column: 'Identificacion' },
  { table: 'facial_marcaciones', column: 'identificacion' },
  { table: 'facial_movimientos', column: 'identificacion' },
  { table: 'Maestro_docTrabajador', column: 'Identificación' },
  { table: 'Maestro_capacitacionsst', column: 'identificacion' },
  { table: 'Maestro_evaluacionsst', column: 'identificacion' },
  { table: 'Maestro_movilidadyriesgosst', column: 'identificacion' },
  { table: 'Maestro_ok_carpeta', column: 'Identificación' },
  { table: 'Maestro_pazysalvo', column: 'identificacion' },
  { table: 'Maestro_responsablegastos', column: 'identificacion' },
  { table: 'Dynamic_hv_aspirante', column: 'identificacion' },
  // Dynamic_Logueo_Trabajadores se retiró en la Fase 4 de la Auditoría de cambios (ver Auditoria_Cambios)
  { table: 'Dynamic_formato_itemsAsistencia', column: 'identificacion' },
  { table: 'Dynamic_gasto_trabajador', column: 'identificacion' },
  { table: 'Dynamic_gastos', column: 'numero_identificacion' },
  { table: 'Dynamic_compromisosst', column: 'identificaciontrabajador' },
  { table: 'Dynamic_pruebaconsumo', column: 'identificacion' },
  { table: 'Dynamic_Kardex', column: 'UsuarioAsignado' },
  { table: 'Dynamic_Logysign', column: 'identificacion' },
  { table: 'Maestro_casosmedicos', column: 'identificacion' },
  { table: 'facial_embeddings', column: 'identificacion' },
  { table: 'Dynamic_ats_trabajadores', column: 'identificacion' },
  { table: 'Dynamic_descuentonomina', column: 'identificacion' },
  { table: 'Dynamic_Inspecciones_Vehiculo', column: 'identificacion' },
  { table: 'Maestro_notificaciones', column: 'identificacion_trabajador' },
  { table: 'Edu_Inscripciones', column: 'identificacion' },
  { table: 'Maestro_Segmentación', column: 'Identificación' }
];

// Columnas con el texto "CÉDULA ** NOMBRE" que hay que rehacer con la nueva cédula.
// id = columna de identificación de la tabla; si es null se busca por el prefijo del texto.
const COLUMNAS_TRABAJADOR = [
  { table: 'Maestro_Segmentación', column: 'Trabajador', id: 'Identificación' },
  { table: 'Maestro_Vinculación', column: 'Trabajador', id: 'Identificación' },
  { table: 'Maestro_Examenes', column: 'Trabajador', id: 'Identificación' },
  { table: 'Maestro_firma_corporativa', column: 'Trabajador', id: 'Identificacion' },
  { table: 'Dynamic_Asistencia', column: 'Trabajador', id: 'Cédula' },
  { table: 'Dynamic_Encuesta_Satisfaccion', column: 'trabajador', id: 'identificacion' },
  { table: 'Dynamic_Solicitud_Vacaciones', column: 'Trabajador', id: 'Identificación' },
  { table: 'Dynamic_traslados_trabajador', column: 'Trabajador', id: 'Identificación' },
  { table: 'facial_marcaciones', column: 'trabajador', id: 'identificacion' },
  { table: 'facial_movimientos', column: 'trabajador', id: 'identificacion' },
  { table: 'facial_embeddings', column: 'trabajador', id: 'identificacion' },
  { table: 'Dynamic_Logysign', column: 'nombre_trabajador', id: 'identificacion' },
  { table: 'Dynamic_formato_itemsAsistencia', column: 'nombre_trabajador', id: 'identificacion' },
  { table: 'Dynamic_ats_trabajadores', column: 'nombre_trabajador', id: 'identificacion' },
  { table: 'Dynamic_descuentonomina', column: 'nombre_trabajador', id: 'identificacion' },
  { table: 'Dynamic_Registro_Asistencia', column: 'Trabajador', id: null }
];
// Dynamic_Data_Nomina es una vista: su columna TRABAJADOR sale de Dynamic_Servicios.Auxiliares,
// que guarda uno o varios "CÉDULA ** NOMBRE" separados por coma. Esa tabla es grande, así que se
// corrige después de confirmar la transacción para no bloquear el registro de servicios.
const COLUMNAS_TRABAJADOR_LISTA = [
  { table: 'Dynamic_Servicios', column: 'Auxiliares' }
];

// Cambia "VIEJA ** NOMBRE" por "NUEVA ** NOMBRE" en una columna que puede tener varias personas
// separadas por coma, sin tocar cédulas que solo terminan igual (ej. 18100317 vs 8100317).
async function actualizarTextoTrabajador(db, c, oldId, newId) {
  const patron = `(^|,[[:space:]]*)${oldId} [*][*]`;
  const [r] = await db.execute(
    `UPDATE \`${c.table}\` SET \`${c.column}\` = REGEXP_REPLACE(\`${c.column}\`, ?, ?)
     WHERE \`${c.column}\` LIKE ? AND \`${c.column}\` REGEXP ?`,
    [patron, `$1${newId} **`, `%${oldId} **%`, patron]
  );
  return r.affectedRows;
}

async function tiposIdentificacion() {
  const [rows] = await pool.execute(
    'SELECT `Descripción` AS descripcion, `Cod Identificación` AS codigo FROM `Config_Tipo_Identificación` ORDER BY `Descripción`'
  );
  return rows;
}

function paginaNoAcceso(mensaje = 'No tienes permiso para ver este módulo.') {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sin acceso — TalentHub</title><style>*{box-sizing:border-box}body{font-family:'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif;display:flex;justify-content:center;align-items:center;min-height:100vh;margin:0;background:#0f172a;color:#cbd5e1}.card{background:#1e293b;padding:2.5rem 2rem;border-radius:12px;text-align:center;box-shadow:0 10px 25px rgba(0,0,0,0.4);max-width:420px;width:90%;border:1px solid #334155}h2{color:#f8fafc;margin-bottom:10px;font-size:1.3rem}p{color:#94a3b8;font-size:.9rem;margin:0 0 1.5rem}.icon{font-size:2.8rem;margin-bottom:12px}.btn{display:inline-block;padding:10px 18px;background:#5b5fc7;color:#fff;border-radius:8px;text-decoration:none;font-size:.85rem;font-weight:600}</style><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet"></head><body><div class="card"><div class="icon">🔒</div><h2>Acceso Restringido</h2><p>${mensaje}</p><a href="javascript:history.back()" class="btn">Regresar</a></div></body></html>`;
}

// ── GET / (Vista Principal TalentHub) ──────────────────────────────────────────
router.get('/', async (req, res) => {
  try {
    const { usuario, tab } = req.query;
    if (!usuario) {
      return res.status(400).send(paginaNoAcceso('Parámetro ?usuario requerido para iniciar sesión en TalentHub.'));
    }

    const acceso = await computarAccesoTalenthub(usuario);
    if (!acceso || !acceso.secciones.length) {
      return res.status(403).send(paginaNoAcceso('Tu rol actual no tiene permisos configurados en TalentHub (Maestro_Menu).'));
    }

    let activeTab = tab || 'Requisiciones';
    if (!acceso.secciones.includes(activeTab)) {
      activeTab = acceso.secciones[0];
    }
    acceso.activeTab = activeTab;

    if (!fs.existsSync(HTML_PATH)) {
      return res.status(500).send('<h2>Error: Vista de TalentHub en construcción.</h2>');
    }

    const html = fs.readFileSync(HTML_PATH, 'utf8');
    const config = JSON.stringify(acceso).replace(/<\/script>/gi, '<\\/script>');
    res.send(html.replace('__CONFIG__', config));
  } catch (err) {
    console.error('[talenthub] Error al servir la página:', err);
    res.status(500).send(paginaNoAcceso('Error interno del servidor al cargar TalentHub.'));
  }
});

// ── Perfil de Usuario Corporativo ───────────────────────────────────────────
async function obtenerPerfilTalenthub(usuarioId) {
  if (!usuarioId) return { error: 'Parámetro usuario requerido', status: 400 };

  const [usuarios] = await pool.execute(
    'SELECT ID, Nombre, Rol, Colaborador FROM Maestro_Usuarios WHERE ID = ? LIMIT 1',
    [usuarioId]
  );
  if (!usuarios.length) return { error: 'Usuario no registrado', status: 403 };

  const user = usuarios[0];
  const acceso = await computarAccesoTalenthub(user.ID);
  if (!acceso) {
    return { error: 'Usuario no autorizado para TalentHub', status: 403 };
  }
  if (!user.Colaborador) return { perfil: null, user };

  const [segmentos] = await pool.execute(
    `SELECT DISTINCT \`Identificación\` AS identificacion, Trabajador, \`Operación\` AS operacion
     FROM \`Maestro_Segmentación\`
     WHERE TRIM(Trabajador) = TRIM(?) AND \`Identificación\` IS NOT NULL`,
    [user.Colaborador]
  );
  let identificaciones = [...new Set(segmentos.map(row => String(row.identificacion).trim()).filter(Boolean))];
  if (!identificaciones.length && user.Colaborador && user.Colaborador.includes('**')) {
    const cedulaFromColab = user.Colaborador.split('**')[0].trim();
    if (cedulaFromColab) identificaciones = [cedulaFromColab];
  }

  if (identificaciones.length > 1) {
    return { error: 'El usuario está relacionado con más de una identificación; contacte al Administrador.', status: 409 };
  }
  if (!identificaciones.length) return { perfil: null, user };

  const [perfiles] = await pool.execute(
    `SELECT Identificacion AS identificacion, nombre, cargo, regional, operacion,
            area, direccion, email, celular, foto_url, firma_url
     FROM Maestro_firma_corporativa
     WHERE Identificacion = ?
     LIMIT 1`,
    [identificaciones[0]]
  );

  if (perfiles.length) {
    return { perfil: perfiles[0], user };
  }

  // Fallback si aún no existe en Maestro_firma_corporativa
  const [segRows] = await pool.execute(
    `SELECT Identificación AS identificacion, Trabajador AS nombre, \`Operación\` AS operacion
     FROM Maestro_Segmentación WHERE Identificación = ? LIMIT 1`,
    [identificaciones[0]]
  );
  const base = segRows[0] || {};
  return {
    perfil: {
      identificacion: identificaciones[0],
      nombre: base.nombre || user.Nombre || '',
      cargo: '',
      regional: acceso.regional || '',
      operacion: base.operacion || acceso.operacion || '',
      area: 'TalentHub',
      direccion: '',
      email: '',
      celular: '',
      foto_url: '',
      firma_url: ''
    },
    user
  };
}

// GET /api/perfil
router.get('/api/perfil', async (req, res) => {
  try {
    const resultado = await obtenerPerfilTalenthub(req.query.usuario);
    if (resultado.error) return res.status(resultado.status).json({ error: resultado.error });
    if (!resultado.perfil) return res.status(404).json({ error: 'No se encontró un perfil corporativo relacionado con este usuario.' });
    if (resultado.perfil) resultado.perfil.firma_url = await asegurarFirmaPngActual(resultado.perfil);
    let firmaDigital = null;
    try {
      firmaDigital = await obtenerFirmaBase64Reciente(resultado.perfil.identificacion);
    } catch (err) {
      console.warn('[talenthub] No se pudo leer la firma digital reciente:', err.message);
    }
    res.json({ ok: true, perfil: resultado.perfil, firmaDigital });
  } catch (err) {
    console.error('[talenthub] GET /api/perfil', err);
    res.status(500).json({ error: 'No se pudo cargar el perfil.' });
  }
});

// POST /api/perfil
router.post('/api/perfil', (req, res, next) => {
  uploadFotoPerfil.single('foto')(req, res, err => {
    if (err) return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'La foto no puede superar 10 MB.' : 'No se pudo recibir la foto.' });
    next();
  });
}, async (req, res) => {
  try {
    const resultado = await obtenerPerfilTalenthub(req.body.usuario);
    if (resultado.error) return res.status(resultado.status).json({ error: resultado.error });
    if (!resultado.perfil) return res.status(404).json({ error: 'No se encontró un perfil corporativo relacionado con este usuario.' });

    if (req.file && !['image/png', 'image/jpeg', 'image/webp'].includes(req.file.mimetype)) {
      return res.status(400).json({ error: 'La foto debe ser PNG, JPG o WEBP.' });
    }

    const actual = resultado.perfil;
    const nombre = String(req.body.nombre || '').trim();
    if (!nombre) return res.status(400).json({ error: 'El nombre es obligatorio.' });

    const campos = {
      nombre: [nombre, 100],
      cargo: [String(req.body.cargo || '').trim(), 100],
      direccion: [String(req.body.direccion || '').trim(), 255],
      email: [String(req.body.email || '').trim(), 100],
      celular: [String(req.body.celular || '').trim(), 20],
    };
    if (!campos.cargo[0] || !campos.email[0] || !campos.celular[0]) {
      return res.status(400).json({ error: 'Cargo, correo electrónico y celular son obligatorios para generar la firma.' });
    }
    const campoLargo = Object.entries(campos).find(([, [valor, max]]) => valor.length > max);
    if (campoLargo) return res.status(400).json({ error: `${campoLargo[0]} supera el máximo de ${campoLargo[1][1]} caracteres.` });

    let firmaDigital = null;
    if (req.body.firmaDigital) {
      const match = String(req.body.firmaDigital).match(/^data:image\/png;base64,([A-Za-z0-9+/]+={0,2})$/);
      if (!match) return res.status(400).json({ error: 'La firma digital dibujada no tiene un formato PNG válido.' });
      const firmaBuffer = Buffer.from(match[1], 'base64');
      if (!firmaBuffer.length || firmaBuffer.length > 5 * 1024 * 1024 || firmaBuffer.toString('hex', 0, 8) !== '89504e470d0a1a0a') {
        return res.status(400).json({ error: 'La firma digital debe ser un PNG válido de máximo 5 MB.' });
      }
      await subirFirma(actual.identificacion, firmaBuffer);
      firmaDigital = req.body.firmaDigital;
    } else {
      try {
        firmaDigital = await obtenerFirmaBase64Reciente(actual.identificacion);
      } catch (err) {
        console.warn('[talenthub] No se pudo conservar la firma digital reciente:', err.message);
      }
    }

    const guardado = await guardarEmpleadoFirma({
      identificacion: actual.identificacion,
      nombre: campos.nombre[0],
      cargo: campos.cargo[0],
      regional: actual.regional,
      operacion: actual.operacion,
      area: actual.area || 'TalentHub',
      direccion: campos.direccion[0],
      email: campos.email[0],
      celular: campos.celular[0],
      foto_url: actual.foto_url,
      usuario: resultado.user.ID,
    }, req.file, true, resultado.user.ID);

    res.json({ ok: true, perfil: {
      ...actual,
      ...Object.fromEntries(Object.entries(campos).map(([k, [v]]) => [k, v])),
      foto_url: guardado.foto_url,
      firma_url: guardado.firma_url || actual.firma_url,
      firma_generada: Boolean(guardado.firma_url),
    }, firmaDigital });
  } catch (err) {
    console.error('[talenthub] POST /api/perfil', err);
    res.status(500).json({ error: err.code === 'EMPLEADO_RETIRADO' ? err.message : 'No se pudieron guardar los cambios del perfil.' });
  }
});

// ── API: Buscar trabajador para Integridad ──────────────────────────────────────
router.get('/api/integridad/buscar/:identificacion', async (req, res) => {
  try {
    const { identificacion } = req.params;
    const { usuario } = req.query;

    const acceso = await computarAccesoTalenthub(usuario, 'Integridad');
    if (!acceso) {
      return res.status(403).json({ error: 'No tienes permiso para acceder a la pestaña de Integridad.' });
    }

    // 1. Buscar en Maestro_Segmentación (Sociodemográfica)
    const [rows] = await pool.execute(
      `SELECT ms.Identificación AS identificacion, 
              ms.Trabajador AS nombre, 
              ms.\`Tipo de Documento\` AS tipoDocumento,
              ms.\`Operación\` AS operacion,
              mv.Regional AS regional,
              mv.Cargo AS cargo,
              mv.Estado AS estado,
              DATE_FORMAT(mv.\`Fecha de Ingreso\`, '%Y-%m-%d') AS fechaIngreso
       FROM Maestro_Segmentación ms
       LEFT JOIN (
         SELECT v1.Identificación, v1.Regional, v1.Cargo, v1.Estado, v1.\`Fecha de Ingreso\`
         FROM Maestro_Vinculación v1
         INNER JOIN (
           SELECT Identificación, MAX(\`Fecha de Ingreso\`) AS max_fecha
           FROM Maestro_Vinculación
           GROUP BY Identificación
         ) v2 ON v1.Identificación = v2.Identificación AND v1.\`Fecha de Ingreso\` = v2.max_fecha
       ) mv ON ms.Identificación = mv.Identificación
       WHERE ms.Identificación = ? LIMIT 1`,
      [identificacion]
    );

    let t = null;
    let tieneSociodemografica = false;
    let tieneAspirante = false;

    if (rows.length) {
      t = rows[0];
      tieneSociodemografica = true;
    } else {
      // 2. Si no está en Sociodemográfica, buscar en Dynamic_hv_aspirante (Previnculación / Selección)
      const [hvRows] = await pool.execute(
        `SELECT identificacion,
                TRIM(CONCAT_WS(' ', primer_nombre, segundo_nombre, primer_apellido, segundo_apellido)) AS nombre,
                tipo_documento AS tipoDocumento,
                'Selección / Aspirantes' AS operacion,
                COALESCE(departamento, ciudad, 'N/A') AS regional,
                'Aspirante' AS cargo,
                COALESCE(estado_proceso, 'Aspirante en Selección') AS estado,
                DATE_FORMAT(fecha_registro, '%Y-%m-%d') AS fechaIngreso
         FROM Dynamic_hv_aspirante
         WHERE identificacion = ? LIMIT 1`,
        [identificacion]
      );

      if (!hvRows.length) {
        return res.status(404).json({ error: 'Trabajador o aspirante no encontrado en el sistema.' });
      }

      t = hvRows[0];
      tieneSociodemografica = false;
      tieneAspirante = true;
    }

    // Conteo rápido de registros relacionados en tablas clave
    const [[cDoc]] = await pool.execute('SELECT COUNT(*) as cnt FROM Maestro_docTrabajador WHERE `Identificación` = ?', [identificacion]);
    const [[cAct]] = await pool.execute('SELECT COUNT(*) as cnt FROM Dynamic_Actas WHERE identificacion = ?', [identificacion]);
    const [[cKar]] = await pool.execute('SELECT COUNT(*) as cnt FROM Dynamic_Kardex WHERE UsuarioAsignado = ?', [identificacion]);
    const [[cBio]] = await pool.execute('SELECT COUNT(*) as cnt FROM facial_marcaciones WHERE identificacion = ?', [identificacion]);
    const [[cHv]]  = await pool.execute('SELECT COUNT(*) as cnt FROM Dynamic_hv_aspirante WHERE identificacion = ?', [identificacion]);
    const [[cMed]] = await pool.execute('SELECT COUNT(*) as cnt FROM Maestro_casosmedicos WHERE identificacion = ?', [identificacion]);

    if (tieneSociodemografica) {
      tieneAspirante = cHv.cnt > 0;
    }

    const [hvInfoRows] = await pool.execute('SELECT estado_proceso FROM Dynamic_hv_aspirante WHERE identificacion = ? LIMIT 1', [identificacion]);
    const estadoAspirante = hvInfoRows.length ? hvInfoRows[0].estado_proceso : null;

    const tiposDocumento = await tiposIdentificacion().catch(() => []);

    res.json({
      ok: true,
      tiposDocumento,
      trabajador: {
        identificacion: t.identificacion,
        tipoDocumento: t.tipoDocumento || '',
        nombre: t.nombre || 'Sin nombre registrado',
        operacion: t.operacion || 'N/A',
        regional: t.regional || 'N/A',
        cargo: t.cargo || 'N/A',
        estado: t.estado || (tieneSociodemografica ? 'Activo' : 'Aspirante en Selección'),
        estadoAspirante,
        fechaIngreso: t.fechaIngreso || 'N/A',
        tieneSociodemografica,
        tieneAspirante,
        origen: tieneSociodemografica ? 'sociodemografica' : 'aspirante',
        conteos: {
          documentos: cDoc.cnt,
          actas: cAct.cnt,
          kardex: cKar.cnt,
          biometrico: cBio.cnt,
          seleccion: cHv.cnt,
          casosMedicos: cMed.cnt
        }
      }
    });
  } catch (err) {
    console.error('[talenthub] GET /api/integridad/buscar:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── API: Historial de eliminaciones (Maestro_integridad) ───────────────────────
router.get('/api/integridad/historial', async (req, res) => {
  try {
    const { usuario } = req.query;
    const acceso = await computarAccesoTalenthub(usuario, 'Integridad');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado para ver auditoría de Integridad.' });
    }

    const [rows] = await pool.execute(
      `SELECT id, identificacion, nombre_trabajador, operacion, usuario, 
              DATE_FORMAT(fecha, '%Y-%m-%d %H:%i:%s') AS fecha,
              archivo_evidencia_url, total_registros_eliminados, resumen_tablas
       FROM Maestro_integridad
       ORDER BY fecha DESC
       LIMIT 100`
    );

    res.json({ ok: true, historial: rows });
  } catch (err) {
    console.error('[talenthub] GET /api/integridad/historial:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── API: Eliminar trabajador con reporte en GCS y registro en Maestro_integridad ───
// Auditoría de cambios: resumen del trabajador que se elimina (no se guardan todos sus datos personales)
async function resumenTrabajadorParaAuditoria(conn, identificacion) {
  const [rows] = await conn.query(
    'SELECT Trabajador, `Operación`, Estado FROM `Maestro_Segmentación` WHERE `Identificación` = ? LIMIT 1',
    [identificacion]
  );
  const r = rows[0] || {};
  return {
    'Identificación': { antes: String(identificacion), despues: null },
    Trabajador: { antes: r.Trabajador || null, despues: null },
    'Operación': { antes: r['Operación'] || null, despues: null },
    Estado: { antes: r.Estado || null, despues: null },
  };
}

router.post('/api/integridad/eliminar', async (req, res) => {
  const { identificacion, usuario, soloSociodemografica } = req.body;
  if (!identificacion || !usuario) {
    return res.status(400).json({ error: 'identificacion y usuario requeridos' });
  }

  try {
    const acceso = await computarAccesoTalenthub(usuario, 'Integridad');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado para ejecutar eliminaciones de integridad.' });
    }

    const esSoloSociodemo = Boolean(soloSociodemografica);
    console.log(`[talenthub-integridad] Iniciando eliminación del trabajador ${identificacion} por ${usuario} (SoloSociodemo: ${esSoloSociodemo})`);

    // Obtener información del trabajador antes de borrarlo para la evidencia
    const [wRows] = await pool.execute(
      'SELECT Trabajador, `Operación` AS Operacion FROM Maestro_Segmentación WHERE Identificación = ? LIMIT 1',
      [identificacion]
    );
    let nombreTrabajador = wRows.length ? wRows[0].Trabajador : '';
    let operacionTrabajador = wRows.length ? (wRows[0].Operacion || 'N/A') : '';

    if (!nombreTrabajador) {
      const [hvUser] = await pool.execute(
        "SELECT TRIM(CONCAT_WS(' ', primer_nombre, segundo_nombre, primer_apellido, segundo_apellido)) AS nombre FROM Dynamic_hv_aspirante WHERE identificacion = ? LIMIT 1",
        [identificacion]
      );
      if (hvUser.length) {
        nombreTrabajador = hvUser[0].nombre;
        operacionTrabajador = 'Selección / Aspirantes';
      } else {
        nombreTrabajador = 'Desconocido';
        operacionTrabajador = 'N/A';
      }
    }

    const conn = await pool.getConnection();
    const resumenEliminacion = {};
    let totalEliminados = 0;

    try {
      await conn.beginTransaction();
      await conn.execute('SET foreign_key_checks = 0');
      const cambiosAuditoria = await resumenTrabajadorParaAuditoria(conn, identificacion);

      // 1. Eliminar dependencias por Id Vinculación de Maestro_Vinculación
      const [rAuto] = await conn.execute(
        'DELETE FROM `Dynamic_AutoIngreso_Procesados` WHERE `IdVinculacion` IN (SELECT `Id Vinculación` FROM `Maestro_Vinculación` WHERE `Identificación` = ?)',
        [identificacion]
      );
      if (rAuto.affectedRows > 0) {
        resumenEliminacion['Dynamic_AutoIngreso_Procesados'] = rAuto.affectedRows;
        totalEliminados += rAuto.affectedRows;
      }

      const [rEval] = await conn.execute(
        'DELETE FROM `Maestro_evaluacionretiro` WHERE `id_vinculacion` IN (SELECT `Id Vinculación` FROM `Maestro_Vinculación` WHERE `Identificación` = ?)',
        [identificacion]
      );
      if (rEval.affectedRows > 0) {
        resumenEliminacion['Maestro_evaluacionretiro'] = rEval.affectedRows;
        totalEliminados += rEval.affectedRows;
      }

      // 2. Eliminar bitácora dependiente de Maestro_casosmedicos
      const [rBit] = await conn.execute(
        'DELETE FROM `Maestro_bitacora_cmedicos` WHERE `idcaso` IN (SELECT `id` FROM `Maestro_casosmedicos` WHERE `identificacion` = ?)',
        [identificacion]
      );
      if (rBit.affectedRows > 0) {
        resumenEliminacion['Maestro_bitacora_cmedicos'] = rBit.affectedRows;
        totalEliminados += rBit.affectedRows;
      }

      // 3. Eliminar items dependientes de Dynamic_Actas
      const [rActItems] = await conn.execute(
        'DELETE FROM `Dynamic_Actas_Items` WHERE `IdActa` IN (SELECT `IdActa` FROM `Dynamic_Actas` WHERE `identificacion` = ?)',
        [identificacion]
      );
      if (rActItems.affectedRows > 0) {
        resumenEliminacion['Dynamic_Actas_Items'] = rActItems.affectedRows;
        totalEliminados += rActItems.affectedRows;
      }

      // 4. Eliminar dependencias de Selección vinculadas por id_aspirante
      // (SOLO SE ELIMINAN SI NO ES "Solo Sociodemográfica")
      if (!esSoloSociodemo) {
        for (const tablaHija of TABLAS_SELECCION_HIJAS) {
          const [rSelHija] = await conn.execute(
            `DELETE FROM \`${tablaHija}\` WHERE \`id_aspirante\` IN (SELECT \`id_aspirante\` FROM \`Dynamic_hv_aspirante\` WHERE \`identificacion\` = ?)`,
            [identificacion]
          );
          if (rSelHija.affectedRows > 0) {
            resumenEliminacion[tablaHija] = rSelHija.affectedRows;
            totalEliminados += rSelHija.affectedRows;
          }
        }
      }

      // 5. Eliminar de todas las tablas registradas en TABLES
      for (const item of TABLES) {
        if (item.table === 'Maestro_Segmentación') continue;
        // Si es Solo Sociodemográfica, CONSERVAR Dynamic_hv_aspirante
        if (esSoloSociodemo && item.table === 'Dynamic_hv_aspirante') continue;

        const [rTbl] = await conn.execute(`DELETE FROM \`${item.table}\` WHERE \`${item.column}\` = ?`, [identificacion]);
        if (rTbl.affectedRows > 0) {
          resumenEliminacion[item.table] = rTbl.affectedRows;
          totalEliminados += rTbl.affectedRows;
        }
      }

      // 6. Eliminar de Maestro_Segmentación
      const [rSeg] = await conn.execute('DELETE FROM `Maestro_Segmentación` WHERE `Identificación` = ?', [identificacion]);
      if (rSeg.affectedRows > 0) {
        resumenEliminacion['Maestro_Segmentación'] = rSeg.affectedRows;
        totalEliminados += rSeg.affectedRows;
      }

      // 6b. Si es Solo Sociodemográfica, cambiar estado_proceso a 'En proceso' en Dynamic_hv_aspirante
      if (esSoloSociodemo) {
        const [rAsp] = await conn.execute(
          'UPDATE `Dynamic_hv_aspirante` SET `estado_proceso` = "En proceso" WHERE `identificacion` = ?',
          [identificacion]
        );
        if (rAsp.affectedRows > 0) {
          resumenEliminacion['Dynamic_hv_aspirante (estado -> En proceso)'] = `${rAsp.affectedRows} actualizado(s)`;
          console.log(`[talenthub-integridad] Se actualizó estado_proceso a "En proceso" en Dynamic_hv_aspirante para ${identificacion} (${rAsp.affectedRows} reg.)`);
        }
      }

      cambiosAuditoria['Registros eliminados'] = { antes: totalEliminados, despues: null };
      cambiosAuditoria['Tablas afectadas'] = { antes: Object.keys(resumenEliminacion).length, despues: null };
      await auditoria.registrar(conn, auditoria.contexto(req, acceso), {
        modulo: 'talenthub', seccion: 'Integridad', tabla: 'Maestro_Segmentación', registroId: identificacion,
        referencia: identificacion, accion: 'ELIMINAR', cambios: cambiosAuditoria,
        motivo: esSoloSociodemo ? 'Eliminación de la sociodemográfica (Integridad)' : 'Eliminación total del trabajador en todas las tablas (Integridad)',
      });
      await conn.execute('SET foreign_key_checks = 1');
      await conn.commit();
      console.log(`[talenthub-integridad] DB completada con éxito. Registros eliminados: ${totalEliminados} (SoloSociodemo: ${esSoloSociodemo})`);
    } catch (dbErr) {
      await conn.rollback();
      throw dbErr;
    } finally {
      conn.release();
    }

    // ── 7. Generar reporte de evidencia y subir a GCS en la carpeta 'integridad/' ──
    const timestampStr = new Date().toISOString();
    const cleanDate = timestampStr.replace(/[:.]/g, '-');
    const fileName = `reporte_eliminacion_${identificacion}_${cleanDate}.html`;
    const gcsRelativePath = `integridad/${fileName}`;

    // Armar HTML de evidencia visual
    const filasTablaHtml = Object.entries(resumenEliminacion)
      .map(([tbl, cnt]) => `<tr><td style="padding:8px 12px;border:1px solid #e2e8f0;font-family:monospace;font-weight:600">${tbl}</td><td style="padding:8px 12px;border:1px solid #e2e8f0;text-align:right;font-weight:700;color:#5b5fc7">${cnt}</td></tr>`)
      .join('');

    const htmlContent = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <title>Certificado de Eliminación — ${identificacion}</title>
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet">
  <style>
    body { font-family: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; background:#f8fafc; color:#1e293b; padding:40px 20px; line-height:1.5; }
    .card { max-width:720px; margin:0 auto; background:#fff; border-radius:12px; padding:32px; box-shadow:0 4px 20px rgba(0,0,0,0.06); border:1px solid #e2e8f0; }
    .badge { display:inline-block; padding:4px 10px; border-radius:20px; font-size:12px; font-weight:700; text-transform:uppercase; background:#ede9fe; color:#5b5fc7; }
    h1 { margin:16px 0 6px; font-size:22px; color:#0f172a; }
    .sub { color:#64748b; font-size:13px; margin-bottom:24px; }
    .meta-grid { display:grid; grid-template-columns:1fr 1fr; gap:12px; background:#f1f5f9; padding:16px; border-radius:8px; margin-bottom:24px; font-size:13px; }
    .meta-item b { color:#475569; display:block; font-size:11px; text-transform:uppercase; }
    table { width:100%; border-collapse:collapse; margin-top:12px; font-size:13px; }
    th { background:#f8fafc; padding:10px 12px; border:1px solid #e2e8f0; text-align:left; color:#475569; font-size:12px; }
    .total-box { margin-top:20px; padding:14px; background:#faf5ff; border:1px solid #e9d5ff; border-radius:8px; text-align:right; font-size:15px; font-weight:700; color:#6b21a8; }
    .footer { margin-top:28px; text-align:center; font-size:11px; color:#94a3b8; border-top:1px solid #f1f5f9; padding-top:16px; }
  </style>
</head>
<body>
  <div class="card">
    <span class="badge">Auditoría TalentHub</span>
    <h1>Reporte Oficial de Purga de Colaborador</h1>
    <div class="sub">Constancia digital de borrado seguro en cascada generado automáticamente.</div>
    <div class="meta-grid">
      <div class="meta-item"><b>Identificación</b> ${identificacion}</div>
      <div class="meta-item"><b>Colaborador</b> ${nombreTrabajador}</div>
      <div class="meta-item"><b>Operación</b> ${operacionTrabajador}</div>
      <div class="meta-item"><b>Responsable de la Acción</b> ${usuario}</div>
      <div class="meta-item"><b>Fecha y Hora</b> ${timestampStr}</div>
      <div class="meta-item"><b>Modalidad</b> ${esSoloSociodemo ? 'Solo Sociodemográfica (Aspirante pasado a "En proceso")' : 'Purga Total'}</div>
    </div>
    <h3 style="font-size:15px;margin:20px 0 8px;">Detalle de Registros Eliminados por Tabla</h3>
    <table>
      <thead>
        <tr><th>Tabla Afectada</th><th style="text-align:right">Registros Purgados</th></tr>
      </thead>
      <tbody>
        ${filasTablaHtml || '<tr><td colspan="2" style="padding:12px;text-align:center;color:#94a3b8">No se encontraron registros en las tablas maestras.</td></tr>'}
      </tbody>
    </table>
    <div class="total-box">
      Total de registros eliminados en base de datos: ${totalEliminados}
    </div>
    <div class="footer">
      LOG&SER S.A.S. — Sistema de Integridad Corporativo TalentHub — Generado de forma inmutable.
    </div>
  </div>
</body>
</html>`;

    let fileUrl = null;
    try {
      const gcsBucket = storage.bucket(BUCKET_PDFS);
      const gcsFile = gcsBucket.file(gcsRelativePath);
      await gcsFile.save(Buffer.from(htmlContent, 'utf8'), {
        contentType: 'text/html; charset=utf-8',
        resumable: false
      });
      fileUrl = `https://storage.googleapis.com/${BUCKET_PDFS}/${gcsRelativePath}`;
      console.log(`[talenthub-integridad] Evidencia guardada en GCS: ${fileUrl}`);
    } catch (gcsSaveErr) {
      console.error('[talenthub-integridad] Error guardando archivo de evidencia en GCS:', gcsSaveErr.message);
    }

    // ── 8. Registrar en Maestro_integridad ──
    const operacionConModo = esSoloSociodemo ? `${operacionTrabajador} [Solo Sociodemográfica]` : operacionTrabajador;
    try {
      await pool.execute(
        `INSERT INTO Maestro_integridad 
         (identificacion, nombre_trabajador, operacion, usuario, fecha, archivo_evidencia_url, archivo_evidencia_path, total_registros_eliminados, resumen_tablas)
         VALUES (?, ?, ?, ?, NOW(), ?, ?, ?, ?)`,
        [
          identificacion,
          nombreTrabajador,
          operacionConModo,
          usuario,
          fileUrl,
          gcsRelativePath,
          totalEliminados,
          JSON.stringify(resumenEliminacion)
        ]
      );
      console.log('[talenthub-integridad] Registro creado exitosamente en Maestro_integridad.');
    } catch (auditErr) {
      console.error('[talenthub-integridad] Error registrando en Maestro_integridad:', auditErr.message);
    }

    // ── 9. Eliminación de carpetas GCS del trabajador (${identificacion}/) ──
    const bucketsABorrar = esSoloSociodemo
      ? BUCKETS.filter(b => b !== BUCKET_HOJAS_VIDA)
      : BUCKETS;

    for (const bucketName of bucketsABorrar) {
      try {
        const b = storage.bucket(bucketName);
        const [files] = await b.getFiles({ prefix: `${identificacion}/` });
        if (files.length > 0) {
          console.log(`[GCS] Eliminando ${files.length} archivos de ${bucketName} bajo ${identificacion}/`);
          await Promise.all(files.map(f => f.delete()));
        }
      } catch (gcsErr) {
        console.error(`[GCS] Error eliminando carpeta en ${bucketName}:`, gcsErr.message);
      }
    }

    res.json({
      ok: true,
      mensaje: `Trabajador ${identificacion} eliminado exitosamente.`,
      totalEliminados,
      resumen: resumenEliminacion,
      evidenciaUrl: fileUrl
    });

  } catch (err) {
    console.error('[talenthub] Error en POST /api/integridad/eliminar:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── API: Modificar identificación de trabajador ──────────────────────────────
router.post('/api/integridad/modificar', async (req, res) => {
  const { oldIdentificacion, usuario } = req.body;
  const newIdentificacion = String(req.body.newIdentificacion || '').trim();
  const nuevoTipoDocumento = String(req.body.tipoDocumento || '').trim();
  if (!oldIdentificacion || !newIdentificacion || !usuario) {
    return res.status(400).json({ error: 'oldIdentificacion, newIdentificacion y usuario requeridos' });
  }

  if (!/^\d+$/.test(newIdentificacion)) {
    return res.status(400).json({ error: 'La nueva identificación debe contener solo números.' });
  }

  const cambiaNumero = oldIdentificacion !== newIdentificacion;

  try {
    const acceso = await computarAccesoTalenthub(usuario, 'Integridad');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado para modificar identificaciones.' });
    }

    // Tipo de documento (Config_Tipo_Identificación)
    let tipo = null;
    if (nuevoTipoDocumento) {
      const tipos = await tiposIdentificacion();
      tipo = tipos.find(t => t.descripcion === nuevoTipoDocumento);
      if (!tipo) return res.status(400).json({ error: `El tipo de documento "${nuevoTipoDocumento}" no está en Config_Tipo_Identificación.` });
    }
    const [actualRows] = await pool.execute(
      'SELECT `Tipo de Documento` AS tipo FROM `Maestro_Segmentación` WHERE `Identificación` = ? LIMIT 1',
      [oldIdentificacion]
    );
    const [actualHv] = await pool.execute(
      'SELECT tipo_documento AS tipo FROM Dynamic_hv_aspirante WHERE identificacion = ? LIMIT 1',
      [oldIdentificacion]
    );
    const tipoActual = (actualRows[0] && actualRows[0].tipo) || (actualHv[0] && actualHv[0].tipo) || '';
    const cambiaTipo = Boolean(tipo) && tipo.descripcion !== tipoActual;

    if (!cambiaNumero && !cambiaTipo) {
      return res.status(400).json({ error: 'No hay cambios: la identificación y el tipo de documento son los mismos.' });
    }

    if (cambiaNumero) {
      const [existRows] = await pool.execute(
        'SELECT Identificación FROM Maestro_Segmentación WHERE Identificación = ? LIMIT 1',
        [newIdentificacion]
      );
      const [existHv] = await pool.execute(
        'SELECT identificacion FROM Dynamic_hv_aspirante WHERE identificacion = ? LIMIT 1',
        [newIdentificacion]
      );
      if (existRows.length || existHv.length) {
        return res.status(400).json({ error: `La identificación de destino (${newIdentificacion}) ya existe en el sistema.` });
      }
    }

    console.log(`[talenthub-integridad] Corrigiendo ${oldIdentificacion} -> ${newIdentificacion}` +
      `${cambiaTipo ? ` (tipo: ${tipoActual || '—'} -> ${tipo.descripcion})` : ''} por ${usuario}`);

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute('SET foreign_key_checks = 0');

      if (cambiaNumero) {
        // 1. Modificar en todas las tablas hijas
        for (const item of TABLES) {
          if (item.table !== 'Maestro_Segmentación') {
            await conn.execute(`UPDATE \`${item.table}\` SET \`${item.column}\` = ? WHERE \`${item.column}\` = ?`, [newIdentificacion, oldIdentificacion]);
          }
        }

        // 2. Modificar en la tabla maestra
        await conn.execute(
          'UPDATE `Maestro_Segmentación` SET `Identificación` = ? WHERE `Identificación` = ?',
          [newIdentificacion, oldIdentificacion]
        );

        // 3. Texto "CÉDULA ** NOMBRE" con la nueva cédula
        const prefijo = `${oldIdentificacion} **%`;
        for (const c of COLUMNAS_TRABAJADOR) {
          if (c.id) {
            await conn.execute(
              `UPDATE \`${c.table}\` SET \`${c.column}\` = CONCAT(?, SUBSTRING(\`${c.column}\`, ?)) WHERE \`${c.id}\` = ? AND \`${c.column}\` LIKE ?`,
              [newIdentificacion, oldIdentificacion.length + 1, newIdentificacion, prefijo]
            );
          } else {
            await actualizarTextoTrabajador(conn, c, oldIdentificacion, newIdentificacion);
          }
        }

        // 4. Modificar contenido de URLs en Maestro_docTrabajador.Doc
        await conn.execute(
          'UPDATE `Maestro_docTrabajador` SET `Doc` = REPLACE(`Doc`, ?, ?) WHERE `Identificación` = ?',
          [oldIdentificacion, newIdentificacion, newIdentificacion]
        );

        // 5. Modificar gcs_path en Dynamic_hv_documentos
        await conn.execute(
          'UPDATE `Dynamic_hv_documentos` SET `gcs_path` = REPLACE(`gcs_path`, ?, ?) WHERE `gcs_path` LIKE ?',
          [oldIdentificacion, newIdentificacion, `%${oldIdentificacion}%`]
        );
        // La versión propia de la Hoja de Vida guarda su ruta en observaciones ("Versión del aspirante: <ruta>")
        await conn.execute(
          "UPDATE `Dynamic_hv_documentos` SET `observaciones` = REPLACE(`observaciones`, ?, ?) WHERE `observaciones` LIKE ?",
          [oldIdentificacion, newIdentificacion, `Versión del aspirante:%${oldIdentificacion}%`]
        );
      }

      // 6. Tipo de documento en la Sociodemográfica y en el aspirante
      if (cambiaTipo) {
        await conn.execute(
          'UPDATE `Maestro_Segmentación` SET `Tipo de Documento` = ?, `Cod. Tipo Doc` = ? WHERE `Identificación` = ?',
          [tipo.descripcion, tipo.codigo, newIdentificacion]
        );
        await conn.execute(
          'UPDATE Dynamic_hv_aspirante SET tipo_documento = ? WHERE identificacion = ?',
          [tipo.descripcion, newIdentificacion]
        );
      }

      // Auditoría de quién cambió y cuándo en la Sociodemográfica
      await conn.execute(
        "UPDATE `Maestro_Segmentación` SET usuarioactualiza = ?, `Fecha de Actualización` = CONVERT_TZ(NOW(), 'SYSTEM', '-05:00') WHERE `Identificación` = ?",
        [usuario, newIdentificacion]
      );

      // Auditoría de cambios: un solo evento con el cambio de número y/o de tipo de documento
      const cambiosAuditoria = {};
      if (cambiaNumero) cambiosAuditoria['Identificación'] = { antes: String(oldIdentificacion), despues: String(newIdentificacion) };
      if (cambiaTipo) cambiosAuditoria['Tipo de Documento'] = { antes: tipoActual || null, despues: tipo.descripcion };
      await auditoria.registrar(conn, auditoria.contexto(req, acceso), {
        modulo: 'talenthub', seccion: 'Integridad', tabla: 'Maestro_Segmentación', registroId: newIdentificacion,
        referencia: newIdentificacion, accion: 'EDITAR', cambios: cambiosAuditoria,
        motivo: cambiaNumero ? 'Cambio de identificación en todas las tablas (Integridad)' : 'Cambio de tipo de documento (Integridad)',
      });

      await conn.execute('SET foreign_key_checks = 1');
      await conn.commit();
      console.log(`[talenthub-integridad] Corrección exitosa ${oldIdentificacion} -> ${newIdentificacion}`);
    } catch (dbErr) {
      await conn.rollback();
      throw dbErr;
    } finally {
      conn.release();
    }

    if (!cambiaNumero) {
      return res.json({ ok: true, mensaje: `Tipo de documento actualizado a ${tipo.descripcion}.` });
    }

    // Servicios (Facturación / Data Nómina): fuera de la transacción por ser una tabla grande
    const avisos = [];
    for (const c of COLUMNAS_TRABAJADOR_LISTA) {
      try {
        const n = await actualizarTextoTrabajador(pool, c, oldIdentificacion, newIdentificacion);
        console.log(`[talenthub-integridad] ${c.table}.${c.column}: ${n} fila(s) con la nueva cédula`);
      } catch (e) {
        console.error(`[talenthub-integridad] No se pudo actualizar ${c.table}.${c.column}:`, e.message);
        avisos.push(`${c.table}: ${e.message}`);
      }
    }

    // 7. Renombrar archivos en Google Cloud Storage bajo el prefijo
    for (const bucketName of BUCKETS) {
      try {
        const bucket = storage.bucket(bucketName);
        const [files] = await bucket.getFiles({ prefix: `${oldIdentificacion}/` });
        for (const file of files) {
          const oldName = file.name;
          const fileNameOnly = oldName.split('/').slice(1).join('/');
          const newFileNameOnly = fileNameOnly.split(oldIdentificacion).join(newIdentificacion);
          const newName = `${newIdentificacion}/${newFileNameOnly}`;

          await file.copy(bucket.file(newName));
          await file.delete();
        }
      } catch (gcsErr) {
        console.error(`[GCS] Error renombrando archivos en ${bucketName}:`, gcsErr.message);
      }
    }

    res.json({ ok: true, mensaje: `Identificación actualizada exitosamente de ${oldIdentificacion} a ${newIdentificacion}` +
      `${cambiaTipo ? ` y tipo de documento a ${tipo.descripcion}` : ''}.` +
      `${avisos.length ? ` Atención, no se pudo actualizar: ${avisos.join('; ')}` : ''}` });
  } catch (err) {
    console.error('[talenthub] Error en POST /api/integridad/modificar:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ── SUBMÓDULO: REQUISICIONES DE PERSONAL (Dynamic_Requisiciones) ──────────────
// ══════════════════════════════════════════════════════════════════════════════

// ── HELPER DE PARÁMETROS CONFIGURABLES ───────────────────────────────────────
// Caché corta de Config_Parametros (talenthub). Se limpia al guardar parámetros desde la pestaña.
const PARAMS_TTL_MS = 60 * 1000;
let cacheParametrosTalenthub = { t: 0, data: null };
function limpiarCacheParametrosTalenthub() { cacheParametrosTalenthub = { t: 0, data: null }; }

async function obtenerParametrosTalenthub() {
  if (cacheParametrosTalenthub.data && Date.now() - cacheParametrosTalenthub.t < PARAMS_TTL_MS) {
    return { ...cacheParametrosTalenthub.data };
  }
  const [rows] = await pool.execute(
    'SELECT `Modulo`, `Seccion`, `Concepto`, `Condicion`, `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ?',
    ['talenthub']
  );
  const mapa = {};
  for (const r of rows) {
    mapa[r.Concepto] = r.Parametro;
    mapa[`${r.Seccion}:${r.Concepto}`] = r.Parametro;
  }
  cacheParametrosTalenthub = { t: Date.now(), data: mapa };
  return { ...mapa };
}

// Reporte interactivo de ANS Selección: monitoreo de cumplimiento y tiempos sobre datos reales
router.get('/api/ans-seleccion', async (req, res) => {
  try {
    const acceso = await computarAccesoTalenthub(req.query.usuario, 'AnsSeleccion');
    if (!acceso) return res.status(403).json({ ok: false, error: 'No tienes permiso para consultar ANS Selección.' });

    const { desde, hasta, regional, operacion, responsable, analista } = req.query;
    const regexFecha = /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/;
    if (desde && !regexFecha.test(String(desde))) {
      return res.status(400).json({ ok: false, error: 'Indica una fecha inicial válida (AAAA-MM-DD).' });
    }
    if (hasta && !regexFecha.test(String(hasta))) {
      return res.status(400).json({ ok: false, error: 'Indica una fecha final válida (AAAA-MM-DD).' });
    }
    if (desde && hasta && desde > hasta) {
      return res.status(400).json({ ok: false, error: 'La fecha inicial no puede ser posterior a la fecha final.' });
    }

    const data = await obtenerReporteAnsSeleccion({
      fechaDesde: desde,
      fechaHasta: hasta,
      regional,
      operacion,
      responsable: responsable || analista,
      acceso
    });

    res.json({ ok: true, ...data });
  } catch (error) {
    console.error('[talenthub] GET /api/ans-seleccion:', error);
    res.status(500).json({ ok: false, error: 'No se pudo consultar el reporte de ANS Selección.' });
  }
});

function rolPermitidoEnParametro(rolUsuario, parametroStr) {
  if (!rolUsuario || !parametroStr) return false;
  const roles = parametroStr.split(',').map(s => s.trim().toLowerCase());
  return roles.includes(rolUsuario.trim().toLowerCase());
}

function rolPermitidoNormalizado(rol, parametro) {
  const normalizar = valor => String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  const rolNormalizado = normalizar(rol);
  return !!rolNormalizado && typeof parametro === 'string' && parametro.split(',').some(item => normalizar(item) === rolNormalizado);
}

function puedeModificarFechaRequisicion(rol, paramsConfig) {
  return rolPermitidoNormalizado(rol, paramsConfig['Requisiciones:Modificar Fecha de Requisición']);
}

function fechaHoraRequisicionValida(valor) {
  if (typeof valor !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/.test(valor)) return false;
  const [fecha, hora] = valor.split('T');
  const [anio, mes, dia] = fecha.split('-').map(Number);
  const [hh, mm, ss = 0] = hora.split(':').map(Number);
  if (anio < 1000 || hh > 23 || mm > 59 || ss > 59) return false;
  const comprobacion = new Date(Date.UTC(anio, mes - 1, dia));
  return comprobacion.getUTCFullYear() === anio && comprobacion.getUTCMonth() === mes - 1 && comprobacion.getUTCDate() === dia;
}

// 1. GET /api/requisiciones/catalogos
// Carga datos del usuario actual, listas desplegables de regionales, operaciones, cargos y responsables
router.get('/api/requisiciones/catalogos', async (req, res) => {
  try {
    const { usuario } = req.query;
    const acceso = await computarAccesoTalenthub(usuario, 'Requisiciones');
    if (!acceso) {
      return res.status(403).json({ error: 'No tienes permiso para acceder al módulo de Requisiciones.' });
    }

    const rol = acceso.rol || '';
    const cargoUsuario = (acceso.cargo || '').toUpperCase().trim();
    const esAdminOp = acceso.operacion === 'Administracion';

    // Cargar parámetros dinámicos de Config_Parametros
    const paramsConfig = await obtenerParametrosTalenthub();

    // Permisos basados en parámetros de configuración
    const puedeEditarDespuesDeGuardar = rolPermitidoNormalizado(rol, paramsConfig['Editar Requisición despues de guardar']);
    const puedeVerSalario = rolPermitidoEnParametro(rol, paramsConfig['Editar y ver Salario en Requisición']);
    const puedeModificarSalario = puedeVerSalario;
    const tiempoLimiteRequisicion = parseInt(paramsConfig['Tiempo limite de Requisición']) || 8;
    const puedeVincularAspirante = esRolSistema(rol) || rolPermitidoEnParametro(rol, paramsConfig['Responsables area de Selección']);
    const puedeEscogerResponsableVacio = rolPermitidoEnParametro(rol, paramsConfig['Escoger responsables area de Selección en Requisición']);
    const puedeEditarResponsableAsignado = rolPermitidoEnParametro(rol, paramsConfig['Editar responsables area de Selección en Requisición']);
    const puedeAgregarIntegridad = rolPermitidoEnParametro(rol, paramsConfig['Agregar Registros a Integridad']);
    const puedeEditarParametros = (acceso.secciones && acceso.secciones.includes('Requisiciones_Parametros')) ||
      rolPermitidoEnParametro(rol, paramsConfig['Editar parametros de Requisiciones']);

    // 1. Quincena actual y Fecha Desde por defecto si el rol no tiene excepción
    const noAplicaFiltroFechaDesde = rolPermitidoEnParametro(rol, paramsConfig['No aplica el filtro de FECHA DESDE']);
    let fechaDesdeDefecto = null;
    let quincenaActual = null;
    try {
      const hoy = new Date();
      const anioHoy = hoy.getFullYear();
      const mesHoy = hoy.getMonth() + 1;
      const diaHoy = hoy.getDate();
      const qHoy = diaHoy <= 15 ? 'Q1' : 'Q2';
      const [fMinRows] = await pool.execute(
        `SELECT DATE_FORMAT(MIN(f2.\`Fecha\`), '%Y-%m-%d') AS fechaMinima,
                f1.\`Quincena\` AS quincenaNombre,
                f1.\`Año\` AS anio,
                f1.\`Mes\` AS mes
         FROM \`Maestro_Fechas\` f1
         JOIN \`Maestro_Fechas\` f2 ON f2.\`Quincena\` = f1.\`Quincena\` AND f2.\`Año\` = f1.\`Año\`
         WHERE f1.\`Fecha\` = CURDATE()
         GROUP BY f1.\`Quincena\`, f1.\`Año\`, f1.\`Mes\``
      );
      if (fMinRows.length > 0) {
        quincenaActual = {
          anio: fMinRows[0].anio || anioHoy,
          mes: fMinRows[0].mes || mesHoy,
          quincena: qHoy,
          fechaMinima: fMinRows[0].fechaMinima,
          nombre: fMinRows[0].quincenaNombre
        };
        if (!noAplicaFiltroFechaDesde) {
          fechaDesdeDefecto = fMinRows[0].fechaMinima;
        }
      } else {
        quincenaActual = {
          anio: anioHoy,
          mes: mesHoy,
          quincena: qHoy,
          fechaMinima: `${anioHoy}-${String(mesHoy).padStart(2, '0')}-${qHoy === 'Q1' ? '01' : '16'}`
        };
      }
    } catch (errFecha) {
      console.error('[talenthub] Error consultando quincena actual en Maestro_Fechas:', errFecha.message);
    }

    // Reglas de permisos dinámicas desde Config_Parametros
    const puedeEditarEstado = rolPermitidoEnParametro(rol, paramsConfig['Modificar Estado en Requisición'] || 'Sistema, CoorSelección, Selección Centro');
    const puedeEditarFechaFin = rolPermitidoEnParametro(rol, paramsConfig['Modificar Fecha Fin en Requisición'] || 'Sistema, CoorSelección, Selección Centro');
    const puedeReabrirRequisicion = rolPermitidoEnParametro(rol, paramsConfig['Reabrir Requisición Finalizada o Cancelada'] || 'Sistema, CoorSelección, Directorth');

    // Operaciones según alcance del usuario
    let opQuery = "SELECT DISTINCT `OPERACIÓN` as operacion, `REGIONAL` as regional, `C.C.` as ciudad FROM `Maestro_Operaciones` WHERE `REGIONAL` != 'INACTIVO'";
    const opParams = [];

    if (!acceso.sinFiltro) {
      if (acceso.operacionesFiltro && acceso.operacionesFiltro.length > 0) {
        const ph = acceso.operacionesFiltro.map(() => '?').join(',');
        opQuery += ` AND \`OPERACIÓN\` IN (${ph})`;
        opParams.push(...acceso.operacionesFiltro);
      } else if (acceso.regional) {
        opQuery += " AND `REGIONAL` = ?";
        opParams.push(acceso.regional);
      }
    }
    opQuery += " ORDER BY `OPERACIÓN` ASC";


    // Cargos de Config_Cargo_Laboral según Config_Parametros
    const puedeTodosLosCargos = rolPermitidoEnParametro(rol, paramsConfig['Puede escoger todos los cargos en la Requisición']);
    const puedeCargosAdministrativos = rolPermitidoEnParametro(rol, paramsConfig['Puede escoger cargos administrativos en la Requisición']);

    let cargosQuery = "";
    if (puedeTodosLosCargos) {
      cargosQuery = "SELECT `Cargo` as cargo, `Grupo Nomina` as grupoNomina FROM `Config_Cargo_Laboral` ORDER BY `Cargo` ASC";
    } else if (puedeCargosAdministrativos) {
      cargosQuery = "SELECT `Cargo` as cargo, `Grupo Nomina` as grupoNomina FROM `Config_Cargo_Laboral` WHERE `Grupo Nomina` = 'Administrativo' ORDER BY `Cargo` ASC";
    } else {
      cargosQuery = "SELECT `Cargo` as cargo, `Grupo Nomina` as grupoNomina FROM `Config_Cargo_Laboral` WHERE `Grupo Nomina` = 'Operativo' ORDER BY `Cargo` ASC";
    }
    // Responsables de Selección: pobladas con Nombre y Rol de Maestro_Usuarios según roles en "Responsables area de Selección"
    const rolesRespParam = paramsConfig['Responsables area de Selección'] || 'Selección, Selección Centro, Directorth, Generalista, AuxiliarR, AuxiliarRSst';
    const rolesRespLista = rolesRespParam.split(',').map(r => r.trim()).filter(Boolean);

    // Operaciones, cargos y responsables no dependen entre sí: se consultan en paralelo
    const [[opRows], [cargoRows], respRows] = await Promise.all([
      pool.execute(opQuery, opParams),
      pool.execute(cargosQuery),
      rolesRespLista.length > 0
        ? pool.execute(
            `SELECT \`ID\` as id, \`Nombre\` as nombre, \`Cargo\` as cargo, \`Rol\` as rol 
             FROM \`Maestro_Usuarios\` 
             WHERE \`Rol\` IN (${rolesRespLista.map(() => '?').join(',')}) 
             ORDER BY \`Nombre\` ASC`,
            rolesRespLista
          ).then(([uRows]) => uRows)
        : Promise.resolve([])
    ]);

    // Regionales únicas permitidas
    const regionalesSet = new Set();
    opRows.forEach(r => { if (r.regional) regionalesSet.add(r.regional); });
    const regionales = Array.from(regionalesSet).sort();

    const listaResponsables = respRows.map(r => ({
      id: r.nombre,
      nombre: r.nombre,
      cargo: r.cargo || '',
      rol: r.rol || '',
      label: r.rol ? `${r.nombre} - ${r.rol}` : r.nombre
    }));

    const operacionesFormateadas = opRows.map(o => ({
      operacion: o.operacion,
      Operacion: o.operacion,
      regional: o.regional,
      Regional: o.regional,
      ciudad: o.ciudad,
      Ciudad: o.ciudad
    }));

    const permisosObj = {
      puedeEditarDespuesDeGuardar,
      puedeVerSalario,
      puedeModificarSalario,
      tiempoLimiteRequisicion,
      puedeVincularAspirante,
      puedeEscogerResponsableVacio,
      puedeEditarResponsableAsignado,
      puedeAgregarIntegridad,
      puedeEditarParametros,
      puedeModificarEstado: puedeEditarEstado,
      puedeModificarFechaFin: puedeEditarFechaFin,
      puedeModificarFechaRequisicion: puedeModificarFechaRequisicion(rol, paramsConfig),
      puedeReabrirRequisicion,
      puedeTodosLosCargos,
      puedeCargosAdministrativos,
      esCoordinadorSeleccion: cargoUsuario === 'COORDINADOR DE SELECCIÓN',
      rol: acceso.rol,
      cargo: acceso.cargo,
      operacion: acceso.operacion,
      regional: acceso.regional
    };

    res.json({
      ok: true,
      usuarioInfo: {
        id: acceso.usuarioId,
        nombre: acceso.usuarioNombre,
        colaborador: acceso.colaborador,
        ...permisosObj
      },
      permisos: permisosObj,
      estados: ['EN PROCESO', 'FINALIZADO', 'SUSPENDIDO', 'CANCELADO'],
      operaciones: operacionesFormateadas,
      regionales,
      cargos: cargoRows.map(c => c.cargo),
      responsablesSeleccion: listaResponsables,
      coordinadores: listaResponsables,
      tiempoLimiteRequisicion,
      noAplicaFiltroFechaDesde: !!noAplicaFiltroFechaDesde,
      quincenaActual,
      fechaDesdeDefecto
    });
  } catch (err) {
    console.error('[talenthub] GET /api/requisiciones/catalogos:', err);
    res.status(500).json({ error: err.message });
  }
});

// 2. GET /api/requisiciones
// Lista requisiciones con filtros, conteos KPI y ordenamiento dinámico
router.get('/api/requisiciones', async (req, res) => {
  try {
    const { usuario, estado, regional, operacion, cargo, responsable, q, sortBy, sortDir, anio, mes, quincena, cumplimiento } = req.query;
    let fechaDesde = req.query.fechaDesde || req.query.desde;
    let fechaHasta = req.query.fechaHasta || req.query.hasta;

    const acceso = await computarAccesoTalenthub(usuario, 'Requisiciones');
    if (!acceso) {
      return res.status(403).json({ error: 'No tienes permiso para acceder al módulo de Requisiciones.' });
    }

    let whereClauses = ["1=1"];
    const params = [];

    // Alcance por rol / acceso
    if (!acceso.sinFiltro) {
      if (acceso.operacionesFiltro && acceso.operacionesFiltro.length > 0) {
        const ph = acceso.operacionesFiltro.map(() => '?').join(',');
        whereClauses.push(`\`Operación\` IN (${ph})`);
        params.push(...acceso.operacionesFiltro);
      } else if (acceso.regional) {
        whereClauses.push("`Regional` = ?");
        params.push(acceso.regional);
      }
    }

    // Filtros de usuario
    if (estado && estado.toUpperCase() !== 'TODOS') {
      whereClauses.push("UPPER(`Estado`) = UPPER(?)");
      params.push(estado.trim());
    }
    if (regional && regional !== 'todas') {
      whereClauses.push("`Regional` = ?");
      params.push(regional);
    }
    if (operacion && operacion !== 'todas') {
      whereClauses.push("`Operación` = ?");
      params.push(operacion);
    }
    if (cargo && cargo !== 'todos') {
      whereClauses.push("`Cargo Requerido` = ?");
      params.push(cargo);
    }
    if (responsable && responsable !== 'todos') {
      if (responsable === 'sin_asignar') {
        whereClauses.push("(`Responsable de Selección` IS NULL OR TRIM(`Responsable de Selección`) = '')");
      } else {
        whereClauses.push("TRIM(`Responsable de Selección`) = ?");
        params.push(responsable.trim());
      }
    }
    // Filtro por período (Año / Mes / Quincena) con prioridad directa en SQL
    if (anio && anio !== 'todos') {
      const anioNum = parseInt(anio, 10);
      whereClauses.push("YEAR(`Fecha Requisición`) = ?");
      params.push(anioNum);

      if (mes && mes !== 'todos') {
        const mesNum = parseInt(mes, 10);
        whereClauses.push("MONTH(`Fecha Requisición`) = ?");
        params.push(mesNum);

        if (quincena === 'Q1') {
          whereClauses.push("DAY(`Fecha Requisición`) <= 15");
        } else if (quincena === 'Q2') {
          whereClauses.push("DAY(`Fecha Requisición`) > 15");
        }
      }
    } else {
      // Sin DATE() sobre la columna, para que use el índice de `Fecha Requisición`
      if (fechaDesde && RE_FECHA_YMD.test(fechaDesde)) {
        whereClauses.push("`Fecha Requisición` >= ?");
        params.push(fechaDesde);
      }
      if (fechaHasta && RE_FECHA_YMD.test(fechaHasta)) {
        whereClauses.push("`Fecha Requisición` < ?");
        params.push(siguienteDia(fechaHasta));
      }
    }
    if (q && q.trim()) {
      const qWild = `%${q.trim()}%`;
      whereClauses.push("(`Requisición` LIKE ? OR `Cargo Requerido` LIKE ? OR `Solicitante` LIKE ? OR `Ciudad` LIKE ? OR `Observaciones` LIKE ?)");
      params.push(qWild, qWild, qWild, qWild, qWild);
    }

    // Ordenamiento permitido
    const allowedSortCols = {
      'Fecha Requisición': 'r.`Fecha Requisición`',
      'Requisición': 'r.`Requisición`',
      'Estado': 'r.`Estado`',
      'Regional': 'r.`Regional`',
      'Operación': 'r.`Operación`',
      'Cargo Requerido': 'r.`Cargo Requerido`',
      'N° Personas Requeridas': 'r.`N° Personas Requeridas`',
      'Solicitante': 'r.`Solicitante`',
      'Responsable de Selección': 'r.`Responsable de Selección`',
      'Ciudad': 'r.`Ciudad`'
    };
    const sortCol = allowedSortCols[sortBy] || 'r.`Fecha Requisición`';
    const sortDirection = (sortDir && sortDir.toUpperCase() === 'ASC') ? 'ASC' : 'DESC';

    const whereSql = whereClauses.join(' AND ');

    // Consulta de registros con restricción de salario (las métricas SLA se calculan en slaRequisiciones)
    const paramsConfig = await obtenerParametrosTalenthub();
    const puedeVerSalario = rolPermitidoEnParametro(acceso.rol, paramsConfig['Editar y ver Salario en Requisición']);

    // Alcance base del usuario (KPIs y conteos de los filtros)
    const baseScopeClauses = ["1=1"];
    const baseScopeParams = [];
    if (!acceso.sinFiltro) {
      if (acceso.operacionesFiltro && acceso.operacionesFiltro.length > 0) {
        baseScopeClauses.push(`\`Operación\` IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
        baseScopeParams.push(...acceso.operacionesFiltro);
      } else if (acceso.regional) {
        baseScopeClauses.push("`Regional` = ?");
        baseScopeParams.push(acceso.regional);
      }
    }
    const baseScopeSql = baseScopeClauses.join(' AND ');

    // El listado lleva solo las columnas que muestra la tabla: el detalle y la edición
    // consultan /api/requisiciones/:id. El listado, los KPIs y los conteos van en paralelo.
    const anioScopeSql = (anio && anio !== 'todos') ? ` AND YEAR(\`Fecha Requisición\`) = ${parseInt(anio, 10)}` : '';

    const [
      [rows], [kpiRows], [facetEstados], [facetRegionales], [facetOperaciones], [facetCargos], [facetResponsables], [facetAnios], [facetMeses]
    ] = await Promise.all([
      pool.execute(
        `SELECT r.IdRequisicion, r.\`Requisición\`,
                DATE_FORMAT(r.\`Fecha Requisición\`, '%Y-%m-%d %H:%i') as fechaRequisicion,
                r.\`Estado\`, r.\`Regional\`, r.\`Operación\`, r.\`Ciudad\`, r.\`Cargo Requerido\`, r.\`Tipo de Pago\`,
                ${puedeVerSalario ? 'r.`Salario`' : 'NULL AS `Salario`'},
                r.\`Solicitante\`, r.\`Cargo Solicitante\`, r.\`N° Personas Requeridas\`,
                r.\`Motivo de la Solicitud\`, r.\`Turno Requerido\`,
                DATE_FORMAT(r.\`Fecha de Finalización\`, '%Y-%m-%d') as fechaFinalizacion,
                r.\`Responsable de Selección\`,
                DATE_FORMAT(r.\`Fecha Actualización\`, '%Y-%m-%d %H:%i') as fechaActualizacion,
                r.\`usuario_actualizacion\`
         FROM \`Dynamic_Requisiciones\` r
         WHERE ${whereSql}
         ORDER BY ${sortCol} ${sortDirection}
         LIMIT 500`,
        params
      ),
      pool.execute(
        `SELECT 
           COUNT(*) as total,
           SUM(CASE WHEN UPPER(\`Estado\`) = 'EN PROCESO' THEN 1 ELSE 0 END) as enProceso,
           SUM(CASE WHEN UPPER(\`Estado\`) = 'FINALIZADO' THEN 1 ELSE 0 END) as finalizado,
           SUM(CASE WHEN UPPER(\`Estado\`) = 'SUSPENDIDO' THEN 1 ELSE 0 END) as suspendido,
           SUM(CASE WHEN UPPER(\`Estado\`) = 'CANCELADO' THEN 1 ELSE 0 END) as cancelado,
           COALESCE(SUM(\`N° Personas Requeridas\`), 0) as totalVacantes
         FROM \`Dynamic_Requisiciones\`
         WHERE ${baseScopeSql}`,
        baseScopeParams
      ),
      pool.execute(`SELECT UPPER(\`Estado\`) as valor, COUNT(*) as cnt FROM \`Dynamic_Requisiciones\` WHERE ${baseScopeSql} AND \`Estado\` IS NOT NULL GROUP BY UPPER(\`Estado\`) ORDER BY cnt DESC`, baseScopeParams),
      pool.execute(`SELECT \`Regional\` as valor, COUNT(*) as cnt FROM \`Dynamic_Requisiciones\` WHERE ${baseScopeSql} AND \`Regional\` IS NOT NULL GROUP BY \`Regional\` ORDER BY cnt DESC`, baseScopeParams),
      pool.execute(`SELECT \`Operación\` as valor, COUNT(*) as cnt FROM \`Dynamic_Requisiciones\` WHERE ${baseScopeSql} AND \`Operación\` IS NOT NULL GROUP BY \`Operación\` ORDER BY cnt DESC`, baseScopeParams),
      pool.execute(`SELECT \`Cargo Requerido\` as valor, COUNT(*) as cnt FROM \`Dynamic_Requisiciones\` WHERE ${baseScopeSql} AND \`Cargo Requerido\` IS NOT NULL GROUP BY \`Cargo Requerido\` ORDER BY cnt DESC`, baseScopeParams),
      pool.execute(`SELECT NULLIF(TRIM(\`Responsable de Selección\`), '') as valor, COUNT(*) as cnt FROM \`Dynamic_Requisiciones\` WHERE ${baseScopeSql} GROUP BY NULLIF(TRIM(\`Responsable de Selección\`), '') ORDER BY cnt DESC`, baseScopeParams),
      pool.execute(`SELECT YEAR(\`Fecha Requisición\`) as valor, COUNT(*) as cnt FROM \`Dynamic_Requisiciones\` WHERE ${baseScopeSql} AND \`Fecha Requisición\` IS NOT NULL GROUP BY YEAR(\`Fecha Requisición\`) ORDER BY valor DESC`, baseScopeParams),
      pool.execute(`SELECT MONTH(\`Fecha Requisición\`) as valor, COUNT(*) as cnt FROM \`Dynamic_Requisiciones\` WHERE ${baseScopeSql} AND \`Fecha Requisición\` IS NOT NULL ${anioScopeSql} GROUP BY MONTH(\`Fecha Requisición\`) ORDER BY valor ASC`, baseScopeParams)
    ]);

    // Aspirantes de las requisiciones listadas con su fecha de ingreso más reciente
    const aspirantesPorReq = new Map();
    if (rows.length) {
      const ids = rows.map(r => r.IdRequisicion);
      const [aspRows] = await pool.execute(
        `SELECT a.IdRequisicion, DATE_FORMAT(v.max_ingreso, '%Y-%m-%d') AS fecha_ingreso
         FROM \`Dynamic_hv_aspirante\` a
         LEFT JOIN (
           SELECT mv.\`Identificación\` AS id_vinc, MAX(mv.\`Fecha de Ingreso\`) AS max_ingreso
           FROM \`Maestro_Vinculación\` mv
           WHERE mv.\`Identificación\` IN (
             SELECT CAST(identificacion AS UNSIGNED) FROM \`Dynamic_hv_aspirante\` WHERE IdRequisicion IN (${ids.map(() => '?').join(',')})
           )
           GROUP BY mv.\`Identificación\`
         ) v ON v.id_vinc = CAST(a.identificacion AS UNSIGNED)
         WHERE a.IdRequisicion IN (${ids.map(() => '?').join(',')})`,
        [...ids, ...ids]
      );
      aspRows.forEach(a => {
        if (!aspirantesPorReq.has(a.IdRequisicion)) aspirantesPorReq.set(a.IdRequisicion, []);
        aspirantesPorReq.get(a.IdRequisicion).push(a);
      });
    }

    const { porRequisicion: slaPorReq } = await calcularSlaRequisiciones(rows, aspirantesPorReq, paramsConfig);

    let requisicionesFormateadas = rows.map(r => {
      const sla = slaPorReq.get(r.IdRequisicion);
      return {
        ...r,
        ...sla.resumen,
        sla_inicio_conteo: sla.inicioConteo,
        sla_dias_suspendidos: sla.diasSuspendidosTotal
      };
    });

    // El cumplimiento SLA se calcula en Node, por eso este orden se aplica después de la consulta
    if (sortBy === 'Cumplimiento SLA' || sortBy === 'Cumplimiento ANS') {
      const dir = sortDirection === 'ASC' ? 1 : -1;
      requisicionesFormateadas.sort((a, b) =>
        dir * ((a.sla_pct - b.sla_pct) || (a.aspirantes_cumple - b.aspirantes_cumple)));
    }

    const facetaCumplimiento = {
        todos: requisicionesFormateadas.length,
        cumple: requisicionesFormateadas.filter(r => r.sla_nivel === 'verde').length,
        alerta: requisicionesFormateadas.filter(r => r.sla_nivel === 'rojo').length,
        regular: requisicionesFormateadas.filter(r => r.sla_nivel === 'amarillo').length,
        tramite: requisicionesFormateadas.filter(r => r.sla_nivel === 'tramite').length,
        sin_candidatos: requisicionesFormateadas.filter(r => r.sla_nivel === 'sin_candidatos').length
      };

      if (cumplimiento && cumplimiento !== 'todos') {
        requisicionesFormateadas = requisicionesFormateadas.filter(r => {
          if (cumplimiento === 'cumple') return r.sla_nivel === 'verde';
          if (cumplimiento === 'alerta') return r.sla_nivel === 'rojo';
          if (cumplimiento === 'regular') return r.sla_nivel === 'amarillo';
          if (cumplimiento === 'tramite') return r.sla_nivel === 'tramite';
          if (cumplimiento === 'sin_candidatos') return r.sla_nivel === 'sin_candidatos';
          return r.sla_nivel === cumplimiento;
        });
      }

      res.json({
        ok: true,
        requisiciones: requisicionesFormateadas,
        kpis: kpiRows[0] || { total: 0, enProceso: 0, finalizado: 0, suspendido: 0, cancelado: 0, totalVacantes: 0 },
        facetas: {
          estados: facetEstados,
          regionales: facetRegionales,
          operaciones: facetOperaciones,
          cargos: facetCargos,
          responsables: facetResponsables,
          anios: facetAnios,
          meses: facetMeses,
          cumplimiento: facetaCumplimiento
        }
      });
      return;

  } catch (err) {
    console.error('[talenthub] GET /api/requisiciones:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── REPORTE DE REQUISICIONES (Excel / CSV) ───────────────────────────────────
// Respeta el alcance del rol (Regional / Operación, igual que el listado) y se filtra
// solo por la Fecha Requisición: por mes y año, por rango de fechas o todo.
// Los límites de filas están en Config_Parametros (talenthub / Requisiciones).
const LIMITE_FILAS_EXCEL_DEFECTO = 10000;
const LIMITE_FILAS_CSV_DEFECTO = 100000;
const LOTE_REPORTE = 5000;

function leerLimitesReporte(paramsConfig) {
  const excel = parseInt(paramsConfig['Límite de filas reporte Excel - Requisiciones']);
  const csv = parseInt(paramsConfig['Límite de filas reporte CSV - Requisiciones']);
  return {
    excel: excel > 0 ? excel : LIMITE_FILAS_EXCEL_DEFECTO,
    csv: csv > 0 ? csv : LIMITE_FILAS_CSV_DEFECTO
  };
}

const RE_FECHA_YMD = /^\d{4}-\d{2}-\d{2}$/;

function siguienteDia(ymd) {
  const d = new Date(`${ymd}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().substring(0, 10);
}

// modo: 'mes' (mes, anio) | 'rango' (desde, hasta) | 'todo'.
// Devuelve { whereSql, params, etiqueta } o { error }.
function construirFiltroReporte(acceso, query) {
  const clauses = ['1=1'];
  const params = [];

  if (!acceso.sinFiltro) {
    if (acceso.operacionesFiltro && acceso.operacionesFiltro.length > 0) {
      clauses.push(`r.\`Operación\` IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
      params.push(...acceso.operacionesFiltro);
    } else if (acceso.regional) {
      clauses.push('r.`Regional` = ?');
      params.push(acceso.regional);
    } else {
      clauses.push('1=0');
    }
  }

  const modo = String(query.modo || 'mes').toLowerCase();
  let etiqueta;
  if (modo === 'mes') {
    const mes = parseInt(query.mes);
    const anio = parseInt(query.anio);
    if (!(mes >= 1 && mes <= 12) || !(anio >= 2000 && anio <= 2100)) {
      return { error: 'Selecciona un mes y año válidos.' };
    }
    const desde = `${anio}-${String(mes).padStart(2, '0')}-01`;
    const hasta = mes === 12 ? `${anio + 1}-01-01` : `${anio}-${String(mes + 1).padStart(2, '0')}-01`;
    clauses.push('r.`Fecha Requisición` >= ? AND r.`Fecha Requisición` < ?');
    params.push(desde, hasta);
    etiqueta = `${anio}-${String(mes).padStart(2, '0')}`;
  } else if (modo === 'rango') {
    const { desde, hasta } = query;
    if (!RE_FECHA_YMD.test(desde || '') || !RE_FECHA_YMD.test(hasta || '')) {
      return { error: 'Selecciona la fecha inicial y la fecha final.' };
    }
    if (desde > hasta) {
      return { error: 'La fecha inicial no puede ser mayor que la fecha final.' };
    }
    clauses.push('r.`Fecha Requisición` >= ? AND r.`Fecha Requisición` < ?');
    params.push(desde, siguienteDia(hasta));
    etiqueta = `${desde}_a_${hasta}`;
  } else if (modo === 'todo') {
    etiqueta = 'todas';
  } else {
    return { error: 'Opción de reporte inválida.' };
  }

  return { whereSql: clauses.join(' AND '), params, etiqueta };
}

async function contarFilasReporte(filtro) {
  const [[row]] = await pool.execute(
    `SELECT COUNT(*) AS total FROM \`Dynamic_Requisiciones\` r WHERE ${filtro.whereSql}`,
    filtro.params
  );
  return Number(row.total || 0);
}

// Columnas del reporte: [encabezado, función que obtiene el valor de la fila]
function columnasReporte(puedeVerSalario) {
  const campo = (nombre) => (r) => r[nombre];
  const cols = [
    ['Requisición', campo('Requisición')],
    ['Fecha Requisición', campo('fechaRequisicion')],
    ['Estado', campo('Estado')],
    ['Regional', campo('Regional')],
    ['Operación', campo('Operación')],
    ['Ciudad', campo('Ciudad')],
    ['Cargo Requerido', campo('Cargo Requerido')],
    ['N° Personas Requeridas', campo('N° Personas Requeridas')],
    ['Tipo de Pago', campo('Tipo de Pago')],
  ];
  if (puedeVerSalario) cols.push(['Salario', campo('Salario')]);
  cols.push(
    ['Solicitante', campo('Solicitante')],
    ['Cargo Solicitante', campo('Cargo Solicitante')],
    ['Responsable de Selección', campo('Responsable de Selección')],
    ['Perfil del Cargo', campo('Perfil del Cargo')],
    ['Conocimientos Adicionales', campo('Conocimientos Adicionales')],
    ['Experiencia Requerida', campo('Experiencia Requerida')],
    ['Turno Requerido', campo('Turno Requerido')],
    ['Descripción del Turno', campo('Descripción del Turno')],
    ['Manipulación de Alimentos - BPM', campo('Manipulación de Alimentos - BPM')],
    ['Requiere Curso por el Cliente', campo('Requiere Curso por el Cliente')],
    ['Descripción Curso Requerido', campo('Descripción Curso Requerido')],
    ['Motivo de la Solicitud', campo('Motivo de la Solicitud')],
    ['Motivo del Reemplazo', campo('Motivo del Reemplazo')],
    ['Duración de la Temporalidad', campo('Duración de la Temporalidad')],
    ['Dotación Requerida', campo('Dotación Requerida')],
    ['EPP Requeridos', campo('EPP Requeridos')],
    ['Observaciones', campo('Observaciones')],
    ['Fecha de Finalización', campo('fechaFinalizacion')],
    ['Fecha Actualización', campo('fechaActualizacion')],
    ['Usuario Actualización', campo('usuario_actualizacion')],
    ['Total Aspirantes', campo('total_aspirantes')],
    ['Aspirantes Cumplen SLA', campo('aspirantes_cumple')],
    ['Aspirantes No Cumplen SLA', campo('aspirantes_nocumple')],
    ['Aspirantes Pendientes', campo('aspirantes_pendientes')],
    ['Aspirantes por Revisar', campo('aspirantes_revisar')],
    ['% Cumplimiento ANS', campo('sla_pct')],
    ['Inicio Conteo SLA', campo('sla_inicio_conteo')],
    ['Días Suspendidos', campo('sla_dias_suspendidos')]
  );
  return cols;
}

// Lee las requisiciones por lotes (con su SLA) y entrega cada lote a `alProcesar`.
async function recorrerFilasReporte(filtro, puedeVerSalario, paramsConfig, alProcesar) {
  for (let offset = 0; ; offset += LOTE_REPORTE) {
    const [rows] = await pool.execute(
      `SELECT r.IdRequisicion, r.\`Requisición\`,
              DATE_FORMAT(r.\`Fecha Requisición\`, '%Y-%m-%d %H:%i') as fechaRequisicion,
              r.\`Estado\`, r.\`Regional\`, r.\`Operación\`, r.\`Ciudad\`, r.\`Cargo Requerido\`, r.\`Tipo de Pago\`,
              ${puedeVerSalario ? 'r.`Salario`' : 'NULL AS `Salario`'},
              r.\`Solicitante\`, r.\`Cargo Solicitante\`, r.\`N° Personas Requeridas\`, r.\`Perfil del Cargo\`,
              r.\`Conocimientos Adicionales\`, r.\`Experiencia Requerida\`, r.\`Turno Requerido\`, r.\`Descripción del Turno\`,
              r.\`Manipulación de Alimentos - BPM\`, r.\`Requiere Curso por el Cliente\`, r.\`Descripción Curso Requerido\`,
              r.\`Motivo de la Solicitud\`, r.\`Motivo del Reemplazo\`, r.\`Duración de la Temporalidad\`, r.\`Observaciones\`,
              r.\`Dotación Requerida\`, r.\`EPP Requeridos\`,
              DATE_FORMAT(r.\`Fecha de Finalización\`, '%Y-%m-%d') as fechaFinalizacion,
              r.\`Responsable de Selección\`,
              DATE_FORMAT(r.\`Fecha Actualización\`, '%Y-%m-%d %H:%i') as fechaActualizacion,
              r.\`usuario_actualizacion\`
       FROM \`Dynamic_Requisiciones\` r
       WHERE ${filtro.whereSql}
       ORDER BY r.\`Fecha Requisición\` DESC, r.IdRequisicion DESC
       LIMIT ${LOTE_REPORTE} OFFSET ${offset}`,
      filtro.params
    );
    if (!rows.length) break;

    const ids = rows.map(r => r.IdRequisicion);
    const [aspRows] = await pool.execute(
      `SELECT a.IdRequisicion, DATE_FORMAT(v.max_ingreso, '%Y-%m-%d') AS fecha_ingreso
       FROM \`Dynamic_hv_aspirante\` a
       LEFT JOIN (
         SELECT \`Identificación\` AS id_vinc, MAX(\`Fecha de Ingreso\`) AS max_ingreso
         FROM \`Maestro_Vinculación\`
         GROUP BY \`Identificación\`
       ) v ON CAST(v.id_vinc AS CHAR) = CAST(a.identificacion AS CHAR)
       WHERE a.IdRequisicion IN (${ids.map(() => '?').join(',')})`,
      ids
    );
    const aspirantesPorReq = new Map();
    aspRows.forEach(a => {
      if (!aspirantesPorReq.has(a.IdRequisicion)) aspirantesPorReq.set(a.IdRequisicion, []);
      aspirantesPorReq.get(a.IdRequisicion).push(a);
    });

    const { porRequisicion } = await calcularSlaRequisiciones(rows, aspirantesPorReq, paramsConfig);
    await alProcesar(rows.map(r => {
      const sla = porRequisicion.get(r.IdRequisicion);
      return { ...r, ...sla.resumen, sla_inicio_conteo: sla.inicioConteo, sla_dias_suspendidos: sla.diasSuspendidosTotal };
    }));

    if (rows.length < LOTE_REPORTE) break;
  }
}

function celdaCsv(valor) {
  if (valor === null || valor === undefined) return '';
  return `"${String(valor).replace(/"/g, '""')}"`;
}

// GET /api/requisiciones/reporte/conteo — cuántas filas tendría el reporte y qué formatos se permiten
router.get('/api/requisiciones/reporte/conteo', async (req, res) => {
  try {
    const acceso = await computarAccesoTalenthub(req.query.usuario, 'Requisiciones');
    if (!acceso) {
      return res.status(403).json({ error: 'No tienes permiso para acceder al módulo de Requisiciones.' });
    }
    const filtro = construirFiltroReporte(acceso, req.query);
    if (filtro.error) return res.status(400).json({ error: filtro.error });

    const limites = leerLimitesReporte(await obtenerParametrosTalenthub());
    const total = await contarFilasReporte(filtro);
    res.json({
      ok: true,
      total,
      limites,
      permiteExcel: total > 0 && total <= limites.excel,
      permiteCsv: total > 0 && total <= limites.csv
    });
  } catch (err) {
    console.error('[talenthub] GET /api/requisiciones/reporte/conteo:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/requisiciones/reporte?formato=xlsx|csv — descarga el reporte
router.get('/api/requisiciones/reporte', async (req, res) => {
  try {
    const acceso = await computarAccesoTalenthub(req.query.usuario, 'Requisiciones');
    if (!acceso) {
      return res.status(403).json({ error: 'No tienes permiso para acceder al módulo de Requisiciones.' });
    }
    const formato = String(req.query.formato || '').toLowerCase();
    if (formato !== 'xlsx' && formato !== 'csv') {
      return res.status(400).json({ error: 'Formato inválido. Usa Excel o CSV.' });
    }
    const filtro = construirFiltroReporte(acceso, req.query);
    if (filtro.error) return res.status(400).json({ error: filtro.error });

    const paramsConfig = await obtenerParametrosTalenthub();
    const limites = leerLimitesReporte(paramsConfig);
    const total = await contarFilasReporte(filtro);
    if (total === 0) {
      return res.status(400).json({ error: 'No hay requisiciones para el periodo seleccionado.' });
    }
    if (formato === 'xlsx' && total > limites.excel) {
      return res.status(400).json({ error: `El reporte tiene ${total} filas. En Excel se permiten hasta ${limites.excel}; descárgalo en CSV.` });
    }
    if (total > limites.csv) {
      return res.status(400).json({ error: `El reporte tiene ${total} filas y el máximo permitido es ${limites.csv}. Elige un periodo más corto.` });
    }

    const puedeVerSalario = rolPermitidoEnParametro(acceso.rol, paramsConfig['Editar y ver Salario en Requisición']);
    const columnas = columnasReporte(puedeVerSalario);
    const nombreArchivo = `Requisiciones_${filtro.etiqueta}.${formato}`;
    res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo}"`);

    if (formato === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.write('﻿' + columnas.map(c => celdaCsv(c[0])).join(';') + '\r\n');
      await recorrerFilasReporte(filtro, puedeVerSalario, paramsConfig, async (filas) => {
        res.write(filas.map(f => columnas.map(c => celdaCsv(c[1](f))).join(';')).join('\r\n') + '\r\n');
      });
      return res.end();
    }

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: res, useStyles: true });
    const hoja = workbook.addWorksheet('Requisiciones', { views: [{ state: 'frozen', ySplit: 1 }] });
    hoja.columns = columnas.map(c => ({ header: c[0], width: Math.min(Math.max(c[0].length + 4, 14), 40) }));
    const encabezado = hoja.getRow(1);
    encabezado.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    encabezado.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B2A5E' } };
    encabezado.commit();
    await recorrerFilasReporte(filtro, puedeVerSalario, paramsConfig, async (filas) => {
      filas.forEach(f => hoja.addRow(columnas.map(c => {
        const v = c[1](f);
        return v === undefined ? null : v;
      })).commit());
    });
    hoja.commit();
    await workbook.commit();
  } catch (err) {
    console.error('[talenthub] GET /api/requisiciones/reporte:', err);
    if (!res.headersSent) {
      res.status(500).json({ error: err.message });
    } else {
      res.end();
    }
  }
});

// 3. GET /api/requisiciones/:id
// Obtiene el detalle completo de una requisición y los candidatos vinculados (REF_ROWS) con Fecha de Ingreso y Responsable
router.get('/api/requisiciones/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario } = req.query;
    const acceso = await computarAccesoTalenthub(usuario, 'Requisiciones');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado.' });
    }

    const [rows] = await pool.execute(
      `SELECT *,
              DATE_FORMAT(\`Fecha Requisición\`, '%Y-%m-%d %H:%i') as fechaRequisicionFormatted,
              DATE_FORMAT(\`Fecha Requisición\`, '%Y-%m-%dT%H:%i:%s') as fechaRequisicionEditable,
              DATE_FORMAT(\`Fecha de Finalización\`, '%Y-%m-%d') as fechaFinalizacionFormatted,
              DATE_FORMAT(\`Fecha Actualización\`, '%Y-%m-%d %H:%i') as fechaActualizacionFormatted
       FROM \`Dynamic_Requisiciones\`
       WHERE \`IdRequisicion\` = ? LIMIT 1`,
      [id]
    );

    if (!rows.length) {
      return res.status(404).json({ error: 'Requisición no encontrada.' });
    }

    const paramsConfig = await obtenerParametrosTalenthub();
    const puedeVerSalario = rolPermitidoEnParametro(acceso.rol, paramsConfig['Editar y ver Salario en Requisición']);
    if (!puedeVerSalario && rows[0]) {
      rows[0].Salario = null;
    }

    // Consultar candidatos vinculados a esta requisición: REF_ROWS("HV Aspirante", "IdRequisicion")
    // Con Fecha de Ingreso de Maestro_Vinculación y Usuario de Dynamic_hv_aspirante
    const [aspirantes] = await pool.execute(
      `SELECT a.id_aspirante, a.tipo_documento, a.identificacion,
              CONCAT_WS(' ', a.primer_nombre, a.segundo_nombre, a.primer_apellido, a.segundo_apellido) AS nombre_completo,
              a.ciudad, a.telefono, a.correo_electronico, a.estado_proceso, a.pdf_public_url, a.foto_public_url,
              a.Usuario AS responsable_aspirante,
              DATE_FORMAT(a.fecha_registro, '%Y-%m-%d %H:%i') AS fecha_registro_formatted,
              DATE_FORMAT(v.max_fecha_ingreso, '%Y-%m-%d') AS fecha_ingreso
       FROM \`Dynamic_hv_aspirante\` a
       LEFT JOIN (
         SELECT \`Identificación\` AS id_vinc, MAX(\`Fecha de Ingreso\`) AS max_fecha_ingreso
         FROM \`Maestro_Vinculación\`
         GROUP BY \`Identificación\`
       ) v ON CAST(v.id_vinc AS CHAR) = CAST(a.identificacion AS CHAR)
       WHERE a.\`IdRequisicion\` = ?
       ORDER BY a.\`fecha_registro\` DESC`,
      [id]
    );

    // Cumplimiento SLA con la misma lógica que el listado
    const reqSla = { IdRequisicion: rows[0].IdRequisicion, fechaRequisicion: rows[0].fechaRequisicionFormatted };
    const { porRequisicion, config: slaConfig } = await calcularSlaRequisiciones(
      [reqSla], new Map([[reqSla.IdRequisicion, aspirantes]]), paramsConfig
    );
    const sla = porRequisicion.get(reqSla.IdRequisicion);
    aspirantes.forEach((a, i) => { a.sla = sla.evaluaciones[i]; });

    res.json({
      ok: true,
      requisicion: rows[0],
      aspirantes: aspirantes || [],
      sla: {
        ...sla.resumen,
        inicioConteo: sla.inicioConteo,
        suspendidaActualmente: sla.suspendidaActualmente,
        diasSuspendidos: sla.diasSuspendidosTotal,
        limite: slaConfig.limite,
        horaCorte: slaConfig.horaCorte
      }
    });
  } catch (err) {
    console.error('[talenthub] GET /api/requisiciones/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// Sistema siempre puede vincular aspirantes (sin figurar como responsable de Selección).
const esRolSistema = (rol) => String(rol || '').trim().toLowerCase() === 'sistema';

// Aspirantes que no se pueden vincular desde Requisiciones (deben pasar por su Admin).
function motivoNoVinculable(estado) {
  const e = String(estado || '').trim().toLowerCase();
  if (e === 'contratado') return 'Este aspirante ya fue contratado antes: es un reingreso. Ábrelo en Aspirantes › Admin y usa "Iniciar reingreso" con esta requisición, para que pase por Jurídica.';
  if (e === 'no apto') return 'Jurídica marcó a este aspirante como No apto. Solo un rol autorizado puede reabrirlo desde TalentHub › Reingresos.';
  return '';
}

// 3.1 GET /api/aspirantes-disponibles
// Consulta aspirantes sin requisición asignada (IdRequisicion IS NULL OR 0) con búsqueda en vivo
router.get('/api/aspirantes-disponibles', async (req, res) => {
  try {
    const { usuario, q } = req.query;
    const acceso = await computarAccesoTalenthub(usuario, 'Requisiciones');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado.' });
    }

    let sql = `SELECT id_aspirante, tipo_documento, identificacion,
                      CONCAT_WS(' ', primer_nombre, segundo_nombre, primer_apellido, segundo_apellido) AS nombre_completo,
                      ciudad, telefono, correo_electronico, estado_proceso, pdf_public_url,
                      DATE_FORMAT(fecha_registro, '%Y-%m-%d') AS fecha_registro_formatted
               FROM \`Dynamic_hv_aspirante\`
               WHERE (\`IdRequisicion\` IS NULL OR \`IdRequisicion\` = 0)`;
    const params = [];

    if (q && q.trim()) {
      const qWild = `%${q.trim()}%`;
      sql += ` AND (\`identificacion\` LIKE ? OR \`primer_nombre\` LIKE ? OR \`segundo_nombre\` LIKE ? OR \`primer_apellido\` LIKE ? OR \`segundo_apellido\` LIKE ? OR \`ciudad\` LIKE ?)`;
      params.push(qWild, qWild, qWild, qWild, qWild, qWild);
    }

    sql += ` ORDER BY \`fecha_registro\` DESC LIMIT 50`;

    const [rows] = await pool.execute(sql, params);
    rows.forEach(r => { r.motivo_no_vinculable = motivoNoVinculable(r.estado_proceso) || null; });
    res.json({ ok: true, aspirantes: rows });
  } catch (err) {
    console.error('[talenthub] GET /api/aspirantes-disponibles:', err);
    res.status(500).json({ error: err.message });
  }
});

// 3.2 POST /api/requisiciones/:id/vincular-aspirante
// Asigna un aspirante a una requisición (validando permiso Responsables area de Selección)
router.post('/api/requisiciones/:id/vincular-aspirante', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario, id_aspirante } = req.body;
    const acceso = await computarAccesoTalenthub(usuario, 'Requisiciones');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado.' });
    }

    const paramsConfig = await obtenerParametrosTalenthub();
    const puedeVincular = esRolSistema(acceso.rol) || rolPermitidoEnParametro(acceso.rol, paramsConfig['Responsables area de Selección']);
    if (!puedeVincular) {
      return res.status(403).json({ error: 'Solo los usuarios con rol en "Responsables area de Selección" pueden vincular aspirantes.' });
    }

    if (!id_aspirante) {
      return res.status(400).json({ error: 'id_aspirante es obligatorio.' });
    }

    // Un contratado (o No apto) no se vincula aquí: vincularlo cambiaría la requisición sin cerrar su
    // proceso anterior ni pasar por Jurídica. Eso se hace con "Iniciar reingreso" en su Admin.
    const [[asp]] = await pool.execute(
      'SELECT estado_proceso, IdRequisicion FROM `Dynamic_hv_aspirante` WHERE `id_aspirante` = ? LIMIT 1',
      [id_aspirante]
    );
    if (!asp) {
      return res.status(404).json({ error: 'Aspirante no encontrado.' });
    }
    const motivoBloqueo = motivoNoVinculable(asp.estado_proceso);
    if (motivoBloqueo) {
      return res.status(400).json({ error: motivoBloqueo });
    }
    if (asp.IdRequisicion && Number(asp.IdRequisicion) !== 0 && String(asp.IdRequisicion) !== String(id)) {
      return res.status(400).json({ error: 'El aspirante ya está en otra requisición. Cámbiala desde su Admin en Aspirantes.' });
    }

    const [result] = await pool.execute(
      `UPDATE \`Dynamic_hv_aspirante\` SET \`IdRequisicion\` = ?, \`fecha_actualizacion\` = NOW()
        WHERE \`id_aspirante\` = ? AND (\`IdRequisicion\` IS NULL OR \`IdRequisicion\` = 0 OR \`IdRequisicion\` = ?)
          AND LOWER(TRIM(COALESCE(estado_proceso, ''))) NOT IN ('contratado', 'no apto')`,
      [id, id_aspirante, id]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Aspirante no encontrado.' });
    }

    res.json({ ok: true, mensaje: 'Aspirante vinculado exitosamente a la requisición.' });
  } catch (err) {
    console.error('[talenthub] POST /api/requisiciones/:id/vincular-aspirante:', err);
    res.status(500).json({ error: err.message });
  }
});

// 3.3 POST /api/requisiciones/:id/desvincular-aspirante
// Quita un aspirante de una requisición (NO permitido si el estado_proceso es 'Contratado')
router.post('/api/requisiciones/:id/desvincular-aspirante', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario, id_aspirante } = req.body;
    const acceso = await computarAccesoTalenthub(usuario, 'Requisiciones');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado.' });
    }

    if (!id_aspirante) {
      return res.status(400).json({ error: 'id_aspirante es obligatorio.' });
    }

    const [aspRows] = await pool.execute(
      'SELECT id_aspirante, estado_proceso FROM `Dynamic_hv_aspirante` WHERE `id_aspirante` = ? AND `IdRequisicion` = ? LIMIT 1',
      [id_aspirante, id]
    );
    if (!aspRows.length) {
      return res.status(404).json({ error: 'Aspirante no encontrado en esta requisición.' });
    }

    if ((aspRows[0].estado_proceso || '').trim().toLowerCase() === 'contratado') {
      return res.status(400).json({
        error: 'No es posible quitar un aspirante con estado "Contratado". Para eliminarlo debe realizarse el proceso de purga desde el módulo de Integridad.'
      });
    }

    await pool.execute(
      'UPDATE `Dynamic_hv_aspirante` SET `IdRequisicion` = NULL, `fecha_actualizacion` = NOW() WHERE `id_aspirante` = ? AND `IdRequisicion` = ?',
      [id_aspirante, id]
    );

    res.json({ ok: true, mensaje: 'Aspirante quitado de la requisición con éxito.' });
  } catch (err) {
    console.error('[talenthub] POST /api/requisiciones/:id/desvincular-aspirante:', err);
    res.status(500).json({ error: err.message });
  }
});

// 3.4 PATCH /api/requisiciones/:id/responsable
// Asigna o edita el responsable de selección inline o en detalle según reglas de Config_Parametros
router.patch('/api/requisiciones/:id/responsable', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario, responsable } = req.body;
    const acceso = await computarAccesoTalenthub(usuario, 'Requisiciones');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado.' });
    }

    const [rows] = await pool.execute(
      'SELECT IdRequisicion, `Requisición`, `Responsable de Selección` FROM `Dynamic_Requisiciones` WHERE `IdRequisicion` = ? LIMIT 1',
      [id]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Requisición no encontrada.' });
    }
    const current = rows[0];
    const actual = (current['Responsable de Selección'] || '').trim();

    const paramsConfig = await obtenerParametrosTalenthub();
    const rol = acceso.rol || '';

    if (!actual) {
      // Requisición sin responsable: roles en "Escoger responsables area de Selección en Requisición"
      const puedeEscoger = rolPermitidoEnParametro(rol, paramsConfig['Escoger responsables area de Selección en Requisición']);
      if (!puedeEscoger) {
        return res.status(403).json({ error: 'No tienes permiso para asignar responsable a esta requisición.' });
      }
    } else {
      // Requisición con responsable: roles en "Editar responsables area de Selección en Requisición"
      const puedeEditar = rolPermitidoEnParametro(rol, paramsConfig['Editar responsables area de Selección en Requisición']);
      if (!puedeEditar) {
        return res.status(403).json({ error: 'Solo los roles autorizados pueden modificar un responsable ya asignado.' });
      }
    }

    const nuevoResponsable = responsable ? String(responsable).trim() : null;

    await pool.execute(
      `UPDATE \`Dynamic_Requisiciones\` SET
        \`Responsable de Selección\` = ?,
        \`usuario_actualizacion\` = ?,
        \`Fecha Actualización\` = CONVERT_TZ(NOW(),'SYSTEM','-05:00')
       WHERE \`IdRequisicion\` = ?`,
      [nuevoResponsable, acceso.usuarioId, id]
    );

    console.log(`[talenthub-requisiciones] Responsable de ${current['Requisición']} (ID: ${id}) actualizado a "${nuevoResponsable}" por ${acceso.usuarioId}`);
    res.json({ ok: true, mensaje: 'Responsable de Selección actualizado con éxito.', responsable: nuevoResponsable });
  } catch (err) {
    console.error('[talenthub] PATCH /api/requisiciones/:id/responsable:', err);
    res.status(500).json({ error: err.message });
  }
});

// 4. POST /api/requisiciones
// Crear una nueva requisición con lógica de trigger en Node y control de permisos
router.post('/api/requisiciones', async (req, res) => {
  try {
    const { usuario } = req.body;
    const acceso = await computarAccesoTalenthub(usuario, 'Requisiciones');
    if (!acceso) {
      return res.status(403).json({ error: 'No tienes permiso para crear requisiciones.' });
    }

    const rol = acceso.rol || '';
    const cargoUsuario = (acceso.cargo || '').toUpperCase().trim();
    const b = req.body;

    if (!b['Operación'] || !b['Cargo Requerido']) {
      return res.status(400).json({ error: 'Operación y Cargo Requerido son obligatorios.' });
    }

    // Calcular siguiente valor de IdRequisicion y formatear Requisición (ej. RQ01074)
    const [[maxRow]] = await pool.execute(
      'SELECT COALESCE(MAX(IdRequisicion), 0) + 1 AS nextVal FROM `Dynamic_Requisiciones`'
    );
    const nextVal = maxRow.nextVal;
    const codigoReq = 'RQ' + String(nextVal).padStart(5, '0');

    // Buscar regional y ciudad predeterminada de Maestro_Operaciones si no fueron enviadas
    let regional = b['Regional'] || '';
    let ciudad = b['Ciudad'] || '';
    if (!regional || !ciudad) {
      const [opInfo] = await pool.execute(
        'SELECT `REGIONAL` as regional, `C.C.` as ciudad FROM `Maestro_Operaciones` WHERE `OPERACIÓN` = ? LIMIT 1',
        [b['Operación']]
      );
      if (opInfo.length) {
        if (!regional) regional = opInfo[0].regional || 'SIN REGIONAL';
        if (!ciudad) ciudad = opInfo[0].ciudad || '';
      }
    }

    // Permisos según Config_Parametros al crear
    const paramsConfig = await obtenerParametrosTalenthub();
    const puedeEditarSalario = rolPermitidoEnParametro(rol, paramsConfig['Editar y ver Salario en Requisición']);
    const salario = puedeEditarSalario && b['Salario'] !== undefined && b['Salario'] !== '' ? parseFloat(b['Salario']) : null;

    // Permisos de Responsable de Selección
    const puedeEscogerResponsable = rolPermitidoEnParametro(rol, paramsConfig['Escoger responsables area de Selección en Requisición']);
    const responsable = puedeEscogerResponsable ? (b['Responsable de Selección'] || null) : null;

    // Permisos de Fecha de Finalización
    const puedeEditarFechaFin = rolPermitidoEnParametro(rol, paramsConfig['Modificar Fecha Fin en Requisición'] || 'Sistema, CoorSelección, Selección Centro');
    const fechaFin = puedeEditarFechaFin && b['Fecha de Finalización'] ? b['Fecha de Finalización'] : null;

    // Reglas de campos condicionales
    const reqCurso = b['Requiere Curso por el Cliente'] === 'SI' ? 'SI' : 'NO';
    const descCurso = reqCurso === 'SI' ? (b['Descripción Curso Requerido'] || null) : null;

    const motivo = b['Motivo de la Solicitud'] || 'Ampliación de Personal';
    const motivoReemplazo = motivo === 'Reemplazo' ? (b['Motivo del Reemplazo'] || null) : null;
    const duracionTemp = motivo === 'Temporal' ? (b['Duración de la Temporalidad'] || null) : null;

    // Solicitante y Cargo Solicitante
    const solicitante = `${acceso.colaborador || acceso.usuarioNombre} - ${acceso.usuarioId}`;
    const cargoSolicitante = acceso.cargo || '';

    // Insertar registro
    await pool.execute(
      `INSERT INTO \`Dynamic_Requisiciones\` (
        \`IdRequisicion\`, \`Requisición\`, \`Fecha Requisición\`, \`Estado\`, \`Regional\`, \`Operación\`,
        \`Ciudad\`, \`Cargo Requerido\`, \`Tipo de Pago\`, \`Salario\`, \`Solicitante\`, \`Cargo Solicitante\`,
        \`N° Personas Requeridas\`, \`Perfil del Cargo\`, \`Conocimientos Adicionales\`, \`Experiencia Requerida\`,
        \`Turno Requerido\`, \`Descripción del Turno\`, \`Manipulación de Alimentos - BPM\`,
        \`Requiere Curso por el Cliente\`, \`Descripción Curso Requerido\`,
        \`Motivo de la Solicitud\`, \`Motivo del Reemplazo\`, \`Duración de la Temporalidad\`,
        \`Observaciones\`, \`Dotación Requerida\`, \`EPP Requeridos\`,
        \`Fecha de Finalización\`, \`Responsable de Selección\`,
        \`Fecha Actualización\`, \`usuario_actualizacion\`
      ) VALUES (
        ?, ?, CONVERT_TZ(NOW(),'SYSTEM','-05:00'), 'EN PROCESO', ?, ?,
        ?, ?, ?, ?, ?, ?,
        ?, ?, ?, ?,
        ?, ?, ?,
        ?, ?,
        ?, ?, ?,
        ?, ?, ?,
        ?, ?,
        CONVERT_TZ(NOW(),'SYSTEM','-05:00'), ?
      )`,
      [
        nextVal,
        codigoReq,
        regional,
        b['Operación'],
        ciudad,
        b['Cargo Requerido'],
        b['Tipo de Pago'] || 'Salario Fijo',
        salario,
        solicitante,
        cargoSolicitante,
        parseInt(b['N° Personas Requeridas']) || 1,
        b['Perfil del Cargo'] || null,
        b['Conocimientos Adicionales'] || null,
        b['Experiencia Requerida'] || null,
        b['Turno Requerido'] || 'Rotativo',
        b['Descripción del Turno'] || null,
        b['Manipulación de Alimentos - BPM'] === 'SI' ? 'SI' : 'NO',
        reqCurso,
        descCurso,
        motivo,
        motivoReemplazo,
        duracionTemp,
        b['Observaciones'] || null,
        b['Dotación Requerida'] || null,
        b['EPP Requeridos'] || null,
        fechaFin,
        responsable,
        acceso.usuarioId
      ]
    );

    // Notificación por correo electrónico según Config_Parametros y regional
    notificarCreacionRequisicion({
      idRequisicion: nextVal,
      codigoRequisicion: codigoReq,
      requisicion: {
        'IdRequisicion': nextVal,
        'Requisición': codigoReq,
        'Regional': regional,
        'Operación': b['Operación'],
        'Ciudad': ciudad,
        'Cargo Requerido': b['Cargo Requerido'],
        'Tipo de Pago': b['Tipo de Pago'] || 'Salario Fijo',
        'Salario': salario,
        'Solicitante': solicitante,
        'Cargo Solicitante': cargoSolicitante,
        'N° Personas Requeridas': parseInt(b['N° Personas Requeridas']) || 1,
        'Perfil del Cargo': b['Perfil del Cargo'] || null,
        'Conocimientos Adicionales': b['Conocimientos Adicionales'] || null,
        'Experiencia Requerida': b['Experiencia Requerida'] || null,
        'Turno Requerido': b['Turno Requerido'] || 'Rotativo',
        'Descripción del Turno': b['Descripción del Turno'] || null,
        'Manipulación de Alimentos - BPM': b['Manipulación de Alimentos - BPM'] === 'SI' ? 'SI' : 'NO',
        'Requiere Curso por el Cliente': reqCurso,
        'Descripción Curso Requerido': descCurso,
        'Motivo de la Solicitud': motivo,
        'Motivo del Reemplazo': motivoReemplazo,
        'Duración de la Temporalidad': duracionTemp,
        'Observaciones': b['Observaciones'] || null,
        'Dotación Requerida': b['Dotación Requerida'] || null,
        'EPP Requeridos': b['EPP Requeridos'] || null,
        'Fecha de Finalización': fechaFin,
        'Responsable de Selección': responsable
      },
      usuarioCreadorId: acceso.usuarioId || usuario
    }).catch(err => {
      console.error('[talenthub-requisiciones] Error al enviar notificación por correo:', err);
    });

    console.log(`[talenthub-requisiciones] Creada requisición ${codigoReq} (ID: ${nextVal}) por ${acceso.usuarioId}`);
    res.json({ ok: true, id: nextVal, requisicion: codigoReq, mensaje: `Requisición ${codigoReq} registrada con éxito.` });

  } catch (err) {
    console.error('[talenthub] POST /api/requisiciones:', err);
    res.status(500).json({ error: err.message });
  }
});

// 5. PUT /api/requisiciones/:id
// Editar una requisición existente con validación estricta de roles y trazabilidad
router.put('/api/requisiciones/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario } = req.body;
    const acceso = await computarAccesoTalenthub(usuario, 'Requisiciones');
    if (!acceso) {
      return res.status(403).json({ error: 'No tienes permiso para editar requisiciones.' });
    }

    const paramsConfig = await obtenerParametrosTalenthub();
    const rol = acceso.rol || '';

    // Permiso de editar después de guardar según Config_Parametros
    const puedeEditarDespues = rolPermitidoNormalizado(rol, paramsConfig['Editar Requisición despues de guardar']);
    if (!puedeEditarDespues) {
      return res.status(403).json({ error: 'No tienes permiso para editar requisiciones después de guardadas.' });
    }

    const [existing] = await pool.execute(
      'SELECT * FROM `Dynamic_Requisiciones` WHERE `IdRequisicion` = ? LIMIT 1',
      [id]
    );
    if (!existing.length) {
      return res.status(404).json({ error: 'Requisición no encontrada.' });
    }
    const current = existing[0];

    const cargoUsuario = (acceso.cargo || '').toUpperCase().trim();
    const b = req.body;

    const modificaFechaRequisicion = Object.prototype.hasOwnProperty.call(b, 'Fecha Requisición');
    if (modificaFechaRequisicion) {
      if (!puedeModificarFechaRequisicion(rol, paramsConfig)) {
        return res.status(403).json({ error: 'No tienes permiso para modificar la fecha de requisición.' });
      }
      if (!fechaHoraRequisicionValida(b['Fecha Requisición'])) {
        return res.status(400).json({ error: 'Indica una fecha y hora de requisición válidas.' });
      }
    }

    // Permisos especiales según Config_Parametros
    const puedeEditarEstado = rolPermitidoEnParametro(rol, paramsConfig['Modificar Estado en Requisición'] || 'Sistema, CoorSelección, Selección Centro');
    const puedeEditarFechaFin = rolPermitidoEnParametro(rol, paramsConfig['Modificar Fecha Fin en Requisición'] || 'Sistema, CoorSelección, Selección Centro');
    const puedeReabrir = rolPermitidoEnParametro(rol, paramsConfig['Reabrir Requisición Finalizada o Cancelada'] || 'Sistema, CoorSelección, Directorth');
    const puedeEditarSalario = rolPermitidoEnParametro(rol, paramsConfig['Editar y ver Salario en Requisición']);
    const puedeEditarResponsable = rolPermitidoEnParametro(rol, paramsConfig['Editar responsables area de Selección en Requisición'] || 'Sistema, CoorSelección, Directorth');

    const estadoAnterior = (current.Estado || 'EN PROCESO').toUpperCase().trim();
    const esCerrada = ['FINALIZADO', 'CANCELADO'].includes(estadoAnterior);

    // Validación de cambio de Estado
    if (b['Estado'] && String(b['Estado']).toUpperCase().trim() !== estadoAnterior) {
      if (esCerrada && !puedeReabrir) {
        return res.status(403).json({ error: 'No tienes permiso para reabrir o modificar el estado de una requisición finalizada o cancelada.' });
      }
      if (!puedeEditarEstado) {
        return res.status(403).json({ error: 'No tienes permiso para modificar el estado de la requisición.' });
      }
    }

    // Validación de cambio de Fecha de Finalización
    const fechaFinAnterior = current['Fecha de Finalización'] ? String(current['Fecha de Finalización']).substring(0, 10) : '';
    const fechaFinNueva = b['Fecha de Finalización'] ? String(b['Fecha de Finalización']).substring(0, 10) : '';
    if (b['Fecha de Finalización'] !== undefined && fechaFinNueva !== fechaFinAnterior) {
      if (!puedeEditarFechaFin) {
        return res.status(403).json({ error: 'No tienes permiso para modificar la fecha de finalización de la requisición.' });
      }
    }

    // Resolver campos protegidos
    const nuevoEstado = (puedeEditarEstado && (!esCerrada || puedeReabrir) && b['Estado'])
      ? String(b['Estado']).toUpperCase().trim()
      : estadoAnterior;
    const nuevoSalario = puedeEditarSalario && b['Salario'] !== undefined ? (b['Salario'] !== '' ? parseFloat(b['Salario']) : null) : current.Salario;
    const nuevoResponsable = puedeEditarResponsable && b['Responsable de Selección'] !== undefined ? (b['Responsable de Selección'] || null) : current['Responsable de Selección'];
    const nuevaFechaFin = (puedeEditarFechaFin && b['Fecha de Finalización'] !== undefined)
      ? (b['Fecha de Finalización'] || null)
      : current['Fecha de Finalización'];

    // Resolver campos condicionales
    const reqCurso = b['Requiere Curso por el Cliente'] !== undefined ? (b['Requiere Curso por el Cliente'] === 'SI' ? 'SI' : 'NO') : current['Requiere Curso por el Cliente'];
    const descCurso = reqCurso === 'SI' ? (b['Descripción Curso Requerido'] || null) : null;

    const motivo = b['Motivo de la Solicitud'] || current['Motivo de la Solicitud'];
    const motivoReemplazo = motivo === 'Reemplazo' ? (b['Motivo del Reemplazo'] || null) : null;
    const duracionTemp = motivo === 'Temporal' ? (b['Duración de la Temporalidad'] || null) : null;

    await pool.execute(
      `UPDATE \`Dynamic_Requisiciones\` SET
        \`Estado\` = ?,
        \`Regional\` = ?,
        \`Operación\` = ?,
        \`Ciudad\` = ?,
        \`Cargo Requerido\` = ?,
        \`Tipo de Pago\` = ?,
        \`Salario\` = ?,
        \`N° Personas Requeridas\` = ?,
        \`Perfil del Cargo\` = ?,
        \`Conocimientos Adicionales\` = ?,
        \`Experiencia Requerida\` = ?,
        \`Turno Requerido\` = ?,
        \`Descripción del Turno\` = ?,
        \`Manipulación de Alimentos - BPM\` = ?,
        \`Requiere Curso por el Cliente\` = ?,
        \`Descripción Curso Requerido\` = ?,
        \`Motivo de la Solicitud\` = ?,
        \`Motivo del Reemplazo\` = ?,
        \`Duración de la Temporalidad\` = ?,
        \`Observaciones\` = ?,
        \`Dotación Requerida\` = ?,
        \`EPP Requeridos\` = ?,
        \`Fecha de Finalización\` = ?,
        \`Responsable de Selección\` = ?,
        ${modificaFechaRequisicion ? '`Fecha Requisición` = ?,' : ''}
        \`usuario_actualizacion\` = ?,
        \`Fecha Actualización\` = CONVERT_TZ(NOW(),'SYSTEM','-05:00')
      WHERE \`IdRequisicion\` = ?`,
      [
        nuevoEstado,
        b['Regional'] || current.Regional,
        b['Operación'] || current['Operación'],
        b['Ciudad'] || current.Ciudad,
        b['Cargo Requerido'] || current['Cargo Requerido'],
        b['Tipo de Pago'] || current['Tipo de Pago'],
        nuevoSalario,
        parseInt(b['N° Personas Requeridas']) || current['N° Personas Requeridas'],
        b['Perfil del Cargo'] !== undefined ? b['Perfil del Cargo'] : current['Perfil del Cargo'],
        b['Conocimientos Adicionales'] !== undefined ? b['Conocimientos Adicionales'] : current['Conocimientos Adicionales'],
        b['Experiencia Requerida'] !== undefined ? b['Experiencia Requerida'] : current['Experiencia Requerida'],
        b['Turno Requerido'] || current['Turno Requerido'],
        b['Descripción del Turno'] !== undefined ? b['Descripción del Turno'] : current['Descripción del Turno'],
        b['Manipulación de Alimentos - BPM'] !== undefined ? b['Manipulación de Alimentos - BPM'] : current['Manipulación de Alimentos - BPM'],
        reqCurso,
        descCurso,
        motivo,
        motivoReemplazo,
        duracionTemp,
        b['Observaciones'] !== undefined ? b['Observaciones'] : current['Observaciones'],
        b['Dotación Requerida'] !== undefined ? b['Dotación Requerida'] : current['Dotación Requerida'],
        b['EPP Requeridos'] !== undefined ? b['EPP Requeridos'] : current['EPP Requeridos'],
        nuevaFechaFin,
        nuevoResponsable,
        ...(modificaFechaRequisicion ? [b['Fecha Requisición'].replace('T', ' ')] : []),
        acceso.usuarioId,
        id
      ]
    );

    // Periodos de suspensión: detienen el conteo de días SLA mientras la requisición esté SUSPENDIDA
    if (nuevoEstado !== estadoAnterior) {
      if (nuevoEstado === 'SUSPENDIDO') {
        await pool.execute(
          `INSERT INTO \`Dynamic_Requisiciones_Suspension\` (IdRequisicion, fecha_inicio, usuario_inicio)
           VALUES (?, CONVERT_TZ(NOW(),'SYSTEM','-05:00'), ?)`,
          [id, acceso.usuarioId]
        );
      } else if (estadoAnterior === 'SUSPENDIDO') {
        await pool.execute(
          `UPDATE \`Dynamic_Requisiciones_Suspension\`
           SET fecha_fin = CONVERT_TZ(NOW(),'SYSTEM','-05:00'), usuario_fin = ?
           WHERE IdRequisicion = ? AND fecha_fin IS NULL`,
          [acceso.usuarioId, id]
        );
      }
    }

    console.log(`[talenthub-requisiciones] Requisición ${current['Requisición']} (ID: ${id}) actualizada por ${acceso.usuarioId}`);
    res.json({ ok: true, mensaje: `Requisición ${current['Requisición']} actualizada correctamente.` });

  } catch (err) {
    console.error('[talenthub] PUT /api/requisiciones/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// 6. GET /api/parametros (y /api/parametros/requisiciones para compatibilidad)
// Lista todos los parámetros del módulo TalentHub y catálogo de roles
router.get(['/api/parametros', '/api/parametros/requisiciones'], async (req, res) => {
  try {
    const { usuario, seccion } = req.query;
    const acceso = await computarAccesoTalenthub(usuario, 'Parametros');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado.' });
    }

    const tienePermiso = (acceso.secciones && (acceso.secciones.includes('Parametros') || acceso.secciones.includes('Requisiciones_Parametros'))) ||
      rolPermitidoEnParametro(acceso.rol, 'CoorSelección, Sistema');
    if (!tienePermiso) {
      return res.status(403).json({ error: 'No tienes permiso para acceder a los Parámetros de TalentHub.' });
    }

    let sql = 'SELECT id, Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion FROM Config_Parametros WHERE Modulo = ?';
    const params = ['talenthub'];
    if (seccion) {
      sql += ' AND Seccion = ?';
      params.push(seccion);
    }
    sql += ' ORDER BY Seccion ASC, Concepto ASC';

    const [rows] = await pool.execute(sql, params);
    const [roles] = await pool.execute('SELECT DISTINCT Rol FROM Config_Rol ORDER BY Rol ASC');

    res.json({
      ok: true,
      parametros: rows,
      roles: roles.map(r => r.Rol).filter(Boolean)
    });
  } catch (err) {
    console.error('[talenthub] GET /api/parametros:', err);
    res.status(500).json({ error: err.message });
  }
});

// 6.1 PUT /api/parametros/:id (y /api/parametros/requisiciones/:id para compatibilidad)
// Modifica un parámetro individual (valor y descripción)
router.put(['/api/parametros/:id', '/api/parametros/requisiciones/:id'], async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario, parametro, descripcion } = req.body;
    const acceso = await computarAccesoTalenthub(usuario, 'Parametros');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado.' });
    }

    const tienePermiso = (acceso.secciones && (acceso.secciones.includes('Parametros') || acceso.secciones.includes('Requisiciones_Parametros'))) ||
      rolPermitidoEnParametro(acceso.rol, 'CoorSelección, Sistema');
    if (!tienePermiso) {
      return res.status(403).json({ error: 'Solo los roles autorizados (CoorSelección, Sistema) pueden modificar los parámetros de TalentHub.' });
    }

    const [rows] = await pool.execute(
      'SELECT id, Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion FROM Config_Parametros WHERE id = ? AND Modulo = ?',
      [id, 'talenthub']
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Parámetro no encontrado en TalentHub.' });
    }

    const row = rows[0];
    let finalParam = String(parametro == null ? '' : parametro).trim();

    // Validaciones según condición
    const condicionNorm = (row.Condicion || '').trim().toLowerCase();
    if (condicionNorm === 'porcentaje') {
      if (!/^(100|[1-9]?\d)$/.test(finalParam)) {
        return res.status(400).json({ error: `"${row.Concepto}" debe ser un número entero entre 0 y 100.` });
      }
      const numVal = parseInt(finalParam, 10);
      const paramsConfig = await obtenerParametrosTalenthub();
      if (row.Concepto === 'Porcentaje semáforo amarillo SLA') {
        const verdeVal = parseInt(paramsConfig['Porcentaje semáforo verde SLA'] ?? '80', 10);
        if (numVal > verdeVal) {
          return res.status(400).json({ error: 'El porcentaje del semáforo amarillo no puede ser mayor que el del verde.' });
        }
      } else if (row.Concepto === 'Porcentaje semáforo verde SLA') {
        const amarilloVal = parseInt(paramsConfig['Porcentaje semáforo amarillo SLA'] ?? '50', 10);
        if (numVal < amarilloVal) {
          return res.status(400).json({ error: 'El porcentaje del semáforo verde no puede ser menor que el del amarillo.' });
        }
      }
    } else if (condicionNorm === 'hora') {
      if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(finalParam)) {
        return res.status(400).json({ error: `"${row.Concepto}" debe ser una hora válida en formato HH:mm (por ejemplo 12:00).` });
      }
    } else if (condicionNorm === 'filas') {
      if (!(/^\d+$/.test(finalParam) && Number(finalParam) >= 1 && Number(finalParam) <= 1000000)) {
        return res.status(400).json({ error: `"${row.Concepto}" debe ser un número entero entre 1 y 1.000.000.` });
      }
    } else if (condicionNorm === 'número' || condicionNorm === 'numero') {
      if (!/^\d+$/.test(finalParam) || Number(finalParam) < 0) {
        return res.status(400).json({ error: `"${row.Concepto}" debe ser un número entero positivo.` });
      }
    } else if (condicionNorm === 'booleano') {
      if (!['0', '1', 'true', 'false'].includes(finalParam.toLowerCase())) {
        finalParam = finalParam === '1' || finalParam.toLowerCase() === 'true' ? '1' : '0';
      } else {
        finalParam = ['1', 'true'].includes(finalParam.toLowerCase()) ? '1' : '0';
      }
    } else if (condicionNorm === 'rol') {
      const dbRoles = (row.Parametro || '').split(',').map(s => s.trim());
      const hasSistema = dbRoles.some(r => r.toLowerCase() === 'sistema');
      if (hasSistema) {
        const newRoles = finalParam.split(',').map(s => s.trim()).filter(Boolean);
        if (!newRoles.some(r => r.toLowerCase() === 'sistema')) {
          newRoles.unshift('Sistema');
        }
        finalParam = newRoles.join(', ');
      }
    }

    const nuevaDesc = descripcion !== undefined ? String(descripcion).trim() : row.Descripcion;
    if (nuevaDesc && nuevaDesc.length > 500) {
      return res.status(400).json({ error: 'La descripción admite como máximo 500 caracteres.' });
    }

    await auditoria.editarFila(auditoria.contexto(req, acceso), metaParametroAuditoria(id, 'Talent Hub'), (conn) => conn.execute(
      'UPDATE Config_Parametros SET Parametro = ?, Descripcion = ? WHERE id = ? AND Modulo = ?',
      [finalParam, nuevaDesc, id, 'talenthub']
    ));

    console.log(`[talenthub-parametros] Parámetro id=${id} ("${row.Concepto}" - ${row.Seccion}) actualizado por ${acceso.usuarioId}: "${finalParam}"`);
    limpiarCacheParametrosTalenthub();
    res.json({ ok: true, mensaje: 'Parámetro actualizado exitosamente.' });
  } catch (err) {
    console.error('[talenthub] PUT /api/parametros/:id error:', err);
    res.status(500).json({ error: err.message });
  }
});


router.post('/api/parametros/requisiciones', async (req, res) => {
  try {
    const { usuario, parametros } = req.body;
    const acceso = await computarAccesoTalenthub(usuario, 'Requisiciones');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado.' });
    }

    const paramsConfig = await obtenerParametrosTalenthub();
    const puedeEditarParams = rolPermitidoEnParametro(acceso.rol, paramsConfig['Editar parametros de Requisiciones']);
    if (!puedeEditarParams) {
      return res.status(403).json({ error: 'Solo los roles autorizados pueden modificar los parámetros de Requisiciones.' });
    }

    if (!Array.isArray(parametros)) {
      return res.status(400).json({ error: 'El listado de parámetros es inválido.' });
    }

    // Validación de umbrales del semáforo SLA y hora de corte
    const valorEnviado = (concepto) => {
      const p = parametros.find(x => x.Concepto === concepto);
      return p && p.Parametro !== undefined ? String(p.Parametro).trim() : String(paramsConfig[concepto] ?? '').trim();
    };
    for (const p of parametros) {
      const val = String(p.Parametro ?? '').trim();
      if (p.Condicion === 'Porcentaje' && !/^(100|[1-9]?\d)$/.test(val)) {
        return res.status(400).json({ error: `"${p.Concepto}" debe ser un número entero entre 0 y 100.` });
      }
      if (p.Condicion === 'Hora' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(val)) {
        return res.status(400).json({ error: `"${p.Concepto}" debe ser una hora válida (HH:mm).` });
      }
      if (p.Condicion === 'Filas' && !(/^\d+$/.test(val) && Number(val) >= 1 && Number(val) <= 1000000)) {
        return res.status(400).json({ error: `"${p.Concepto}" debe ser un número entero entre 1 y 1.000.000.` });
      }
    }
    const verde = parseInt(valorEnviado('Porcentaje semáforo verde SLA'));
    const amarillo = parseInt(valorEnviado('Porcentaje semáforo amarillo SLA'));
    if (Number.isFinite(verde) && Number.isFinite(amarillo) && amarillo > verde) {
      return res.status(400).json({ error: 'El porcentaje del semáforo amarillo no puede ser mayor que el del verde.' });
    }

    for (const p of parametros) {
      if (p.id && p.Parametro !== undefined) {
        // Consultar valor previo en BD para asegurar que 'Sistema' se conserve si existía
        const [existing] = await pool.execute(
          'SELECT Condicion, Parametro FROM Config_Parametros WHERE id = ?',
          [p.id]
        );
        let finalParam = String(p.Parametro).trim();
        if (existing.length > 0 && existing[0].Condicion === 'Rol') {
          const dbRoles = (existing[0].Parametro || '').split(',').map(s => s.trim());
          const hasSistema = dbRoles.some(r => r.toLowerCase() === 'sistema');
          if (hasSistema) {
            const newRoles = finalParam.split(',').map(s => s.trim()).filter(Boolean);
            if (!newRoles.some(r => r.toLowerCase() === 'sistema')) {
              newRoles.unshift('Sistema');
            }
            finalParam = newRoles.join(', ');
          }
        }

        await auditoria.editarFila(auditoria.contexto(req, acceso), metaParametroAuditoria(p.id, 'Talent Hub'), (conn) => conn.execute(
          `UPDATE Config_Parametros 
           SET Parametro = ? 
           WHERE id = ? AND Modulo = 'talenthub' AND Seccion = 'Requisiciones' AND Concepto != 'Editar parametros de Requisiciones'`,
          [finalParam, p.id]
        ));
      }
    }

    console.log(`[talenthub-parametros] Parámetros de Requisiciones actualizados por ${acceso.usuarioId}`);
    limpiarCacheParametrosTalenthub();
    res.json({ ok: true, mensaje: 'Parámetros actualizados exitosamente.' });
  } catch (err) {
    console.error('[talenthub] POST /api/parametros/requisiciones:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// 5. MÓDULO: ASPIRANTES Y HOJAS DE VIDA (Dynamic_hv_aspirante + Tablas Hijas)
// ══════════════════════════════════════════════════════════════════════════════

// 5.1 GET /api/aspirantes (Listado maestro con filtros, facetas y conteos)
router.get('/api/aspirantes', async (req, res) => {
  try {
    const {
      usuario, q, estado, requisicion, regional, operacion,
      departamento, medio, desde, hasta, quincena, sortBy, sortDir
    } = req.query;

    const acceso = await computarAccesoTalenthub(usuario, 'Aspirantes')
                || await computarAccesoTalenthub(usuario, 'Requisiciones')
                || await computarAccesoTalenthub(usuario);

    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado para acceder al módulo de Aspirantes.' });
    }

    let sql = `
      SELECT
        a.id_aspirante,
        a.tipo_documento,
        a.identificacion,
        CONCAT_WS(' ', a.primer_nombre, a.segundo_nombre, a.primer_apellido, a.segundo_apellido) AS nombre_completo,
        a.primer_nombre, a.segundo_nombre, a.primer_apellido, a.segundo_apellido,
        a.departamento, a.ciudad,
        a.telefono, a.correo_electronico,
        a.medio_reclutamiento,
        COALESCE(a.estado_proceso, 'Registro') AS estado_proceso,
        a.fecha_registro,
        a.foto_public_url,
        a.pdf_public_url,
        a.IdRequisicion,
        r.\`Requisición\` AS req_codigo,
        r.\`Operación\` AS req_operacion,
        r.\`Cargo Requerido\` AS req_cargo,
        r.\`Regional\` AS req_regional,
        r.Estado AS req_estado,
        EXISTS (SELECT 1 FROM \`Maestro_Vinculación\` mv WHERE mv.\`Identificación\` = a.identificacion) AS en_socio,
        EXISTS (SELECT 1 FROM Dynamic_Reingresos_Juridica rj WHERE rj.id_aspirante = a.id_aspirante AND rj.estado IN ('PENDIENTE', 'PROCESANDO')) AS reingreso_pendiente,
        COALESCE(d.docs_cargados, 0) AS docs_cargados,
        COALESCE(d.docs_aprobados, 0) AS docs_aprobados,
        COALESCE(d.docs_firmados, 0) AS docs_firmados
      FROM Dynamic_hv_aspirante a
      LEFT JOIN Dynamic_Requisiciones r ON r.IdRequisicion = a.IdRequisicion
      -- Conteo de documentos agrupado antes de unir (evita agrupar todo el listado: ~5 veces más rápido)
      LEFT JOIN (
        SELECT id_aspirante,
               COUNT(*) AS docs_cargados,
               SUM(estado = 'Aprobado') AS docs_aprobados,
               SUM(estado = 'Firmado') AS docs_firmados
        FROM Dynamic_hv_documentos
        GROUP BY id_aspirante
      ) d ON d.id_aspirante = a.id_aspirante
      WHERE 1=1
    `;
    const params = [];

    // Filtros de acceso según rol del usuario
    if (!acceso.sinFiltro) {
      if (acceso.regional && !acceso.operacionesFiltro?.length) {
        sql += ` AND (r.\`Regional\` = ? OR (r.\`Regional\` IS NULL AND a.departamento = ?))`;
        params.push(acceso.regional, acceso.regional);
      } else if (acceso.operacionesFiltro?.length) {
        const ph = acceso.operacionesFiltro.map(() => '?').join(',');
        sql += ` AND (r.\`Operación\` IN (${ph}) OR a.IdRequisicion IS NULL)`;
        params.push(...acceso.operacionesFiltro);
      }
    }

    // Buscador general de texto
    if (q && q.trim()) {
      const qWild = `%${q.trim()}%`;
      sql += ` AND (
        a.identificacion LIKE ? OR
        a.primer_nombre LIKE ? OR
        a.segundo_nombre LIKE ? OR
        a.primer_apellido LIKE ? OR
        a.segundo_apellido LIKE ? OR
        a.telefono LIKE ? OR
        a.correo_electronico LIKE ? OR
        r.\`Requisición\` LIKE ? OR
        r.\`Cargo Requerido\` LIKE ?
      )`;
      params.push(qWild, qWild, qWild, qWild, qWild, qWild, qWild, qWild, qWild);
    }

    // Filtro por Estado ("TODOS" llega en mayúsculas desde la pestaña)
    if (estado && String(estado).trim().toLowerCase() !== 'todos') {
      sql += ` AND LOWER(TRIM(COALESCE(a.estado_proceso, 'Registro'))) = LOWER(TRIM(?))`;
      params.push(estado);
    }

    // Filtro por Requisición
    if (requisicion && String(requisicion).trim().toLowerCase() !== 'todas') {
      if (requisicion === 'sin_requisicion') {
        sql += ` AND (a.IdRequisicion IS NULL OR a.IdRequisicion = 0)`;
      } else if (requisicion === 'con_requisicion') {
        sql += ` AND (a.IdRequisicion IS NOT NULL AND a.IdRequisicion > 0)`;
      } else {
        sql += ` AND a.IdRequisicion = ?`;
        params.push(requisicion);
      }
    }

    // Filtro por Regional
    if (regional && String(regional).trim().toLowerCase() !== 'todas') {
      sql += ` AND r.\`Regional\` = ?`;
      params.push(regional);
    }

    // Filtro por Operación
    if (operacion && String(operacion).trim().toLowerCase() !== 'todas') {
      sql += ` AND r.\`Operación\` = ?`;
      params.push(operacion);
    }

    // Filtro por Departamento del Aspirante
    if (departamento && String(departamento).trim().toLowerCase() !== 'todos') {
      sql += ` AND a.departamento = ?`;
      params.push(departamento);
    }

    // Filtro por Medio de Reclutamiento
    if (medio && String(medio).trim().toLowerCase() !== 'todos') {
      sql += ` AND a.medio_reclutamiento = ?`;
      params.push(medio);
    }

    // Quincena ("AÑO|Nombre quincena" de Maestro_Fechas) convertida a rango de fecha de registro
    if (quincena && String(quincena).includes('|')) {
      const [anioQ, ...restoQ] = String(quincena).split('|');
      const [rangoQ] = await pool.execute(
        'SELECT DATE_FORMAT(MIN(`Fecha`), "%Y-%m-%d") AS ini, DATE_FORMAT(MAX(`Fecha`), "%Y-%m-%d") AS fin FROM `Maestro_Fechas` WHERE `Año` = ? AND `Quincena` = ?',
        [parseInt(anioQ, 10) || 0, restoQ.join('|')]
      );
      if (rangoQ[0]?.ini) {
        sql += ` AND a.fecha_registro >= ? AND a.fecha_registro < DATE_ADD(?, INTERVAL 1 DAY)`;
        params.push(rangoQ[0].ini, rangoQ[0].fin);
      } else {
        sql += ` AND 1 = 0`;
      }
    }

    // Filtros de fecha de registro (sin DATE() sobre la columna, para usar su índice)
    if (desde && RE_FECHA_YMD.test(desde)) {
      sql += ` AND a.fecha_registro >= ?`;
      params.push(desde);
    }
    if (hasta && RE_FECHA_YMD.test(hasta)) {
      sql += ` AND a.fecha_registro < ?`;
      params.push(siguienteDia(hasta));
    }

    // Mapeo seguro de columnas ordenables
    const colMap = {
      'nombre': 'nombre_completo',
      'identificacion': 'a.identificacion',
      'fecha_registro': 'a.fecha_registro',
      'estado_proceso': 'a.estado_proceso',
      'departamento': 'a.departamento',
      'medio_reclutamiento': 'a.medio_reclutamiento',
      'req_codigo': 'r.`Requisición`',
      'req_operacion': 'r.`Operación`',
      'docs_cargados': 'docs_cargados'
    };
    const colOrder = colMap[sortBy] || 'a.fecha_registro';
    const dirOrder = (sortDir || 'DESC').toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

    sql += ` ORDER BY ${colOrder} ${dirOrder} LIMIT 1000`;

    // Listado, KPIs por Estado y facetas de los filtros, en paralelo
    const [[rows], [kpiRows], [facetasDeptos], [facetasMedios], [facetasReqs], [facetasRegs], [facetasOps], [facetasQuincenas]] = await Promise.all([
      pool.execute(sql, params),
      pool.execute(`
        SELECT 
          COUNT(*) AS total,
          SUM(CASE WHEN LOWER(TRIM(COALESCE(estado_proceso, 'Registro'))) = 'registro' THEN 1 ELSE 0 END) AS registro,
          SUM(CASE WHEN LOWER(TRIM(estado_proceso)) = 'en proceso' THEN 1 ELSE 0 END) AS en_proceso,
          SUM(CASE WHEN LOWER(TRIM(estado_proceso)) = 'contratado' THEN 1 ELSE 0 END) AS contratado,
          SUM(CASE WHEN LOWER(TRIM(estado_proceso)) = 'bloqueado' THEN 1 ELSE 0 END) AS bloqueado
        FROM Dynamic_hv_aspirante
      `),
      pool.execute(`SELECT departamento AS valor, COUNT(*) AS cnt FROM Dynamic_hv_aspirante WHERE departamento IS NOT NULL AND departamento != '' GROUP BY departamento ORDER BY departamento`),
      pool.execute(`SELECT medio_reclutamiento AS valor, COUNT(*) AS cnt FROM Dynamic_hv_aspirante WHERE medio_reclutamiento IS NOT NULL AND medio_reclutamiento != '' GROUP BY medio_reclutamiento ORDER BY medio_reclutamiento`),
      pool.execute(`
        SELECT DISTINCT r.IdRequisicion, r.\`Requisición\`, r.\`Operación\`, r.\`Cargo Requerido\`
        FROM Dynamic_Requisiciones r
        INNER JOIN Dynamic_hv_aspirante a ON a.IdRequisicion = r.IdRequisicion
        ORDER BY r.\`Requisición\` DESC
        LIMIT 100
      `),
      pool.execute(`
        SELECT r.\`Regional\` AS valor, COUNT(DISTINCT a.id_aspirante) AS cnt
        FROM Dynamic_hv_aspirante a
        INNER JOIN Dynamic_Requisiciones r ON r.IdRequisicion = a.IdRequisicion
        WHERE r.\`Regional\` IS NOT NULL AND r.\`Regional\` != ''
        GROUP BY r.\`Regional\` ORDER BY r.\`Regional\`
      `),
      pool.execute(`
        SELECT r.\`Operación\` AS valor, COUNT(DISTINCT a.id_aspirante) AS cnt
        FROM Dynamic_hv_aspirante a
        INNER JOIN Dynamic_Requisiciones r ON r.IdRequisicion = a.IdRequisicion
        WHERE r.\`Operación\` IS NOT NULL AND r.\`Operación\` != ''
        GROUP BY r.\`Operación\` ORDER BY r.\`Operación\`
      `),
      pool.execute(`
        SELECT \`Año\` AS anio, \`Quincena\` AS quincena
        FROM Maestro_Fechas
        WHERE \`Año\` >= 2025 AND \`Quincena\` IS NOT NULL
        GROUP BY \`Año\`, \`Quincena\`
        HAVING MIN(\`Fecha\`) <= CURDATE()
        ORDER BY MIN(\`Fecha\`) DESC
        LIMIT 48
      `)
    ]);

    res.json({
      ok: true,
      aspirantes: rows.map(r => ({
        ...r,
        docs_cargados: parseInt(r.docs_cargados, 10) || 0,
        docs_aprobados: parseInt(r.docs_aprobados, 10) || 0,
        docs_firmados: parseInt(r.docs_firmados, 10) || 0,
        en_socio: Number(r.en_socio) === 1
      })),
      kpis: { ...(kpiRows[0] || {}), enProceso: Number(kpiRows[0]?.en_proceso) || 0 },
      facetas: {
        departamentos: facetasDeptos,
        mediosReclutamiento: facetasMedios,
        requisiciones: facetasReqs,
        regionales: facetasRegs,
        operaciones: facetasOps,
        quincenas: facetasQuincenas.map(q => ({ valor: `${q.anio}|${q.quincena}`, etiqueta: `${q.quincena} · ${q.anio}` }))
      }
    });

  } catch (err) {
    console.error('[talenthub] GET /api/aspirantes:', err);
    res.status(500).json({ error: err.message });
  }
});

// 5.2 GET /api/aspirantes/:id (Ficha Completa con todas las Tablas Dependientes)
router.get('/api/aspirantes/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario } = req.query;

    const acceso = await computarAccesoTalenthub(usuario, 'Aspirantes')
                || await computarAccesoTalenthub(usuario, 'Requisiciones')
                || await computarAccesoTalenthub(usuario);

    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado para consultar la ficha del aspirante.' });
    }

    const [aspRows] = await pool.execute(
      `SELECT a.*,
              CONCAT_WS(' ', a.primer_nombre, a.segundo_nombre, a.primer_apellido, a.segundo_apellido) AS nombre_completo,
              r.\`Requisición\` AS req_codigo,
              r.\`Operación\` AS req_operacion,
              r.\`Cargo Requerido\` AS req_cargo,
              r.\`Regional\` AS req_regional,
              r.\`Solicitante\` AS req_solicitante,
              r.\`Responsable de Selección\` AS req_responsable,
              r.\`N° Personas Requeridas\` AS req_vacantes,
              r.\`Fecha Requisición\` AS req_fecha,
              r.Estado AS req_estado
       FROM Dynamic_hv_aspirante a
       LEFT JOIN Dynamic_Requisiciones r ON r.IdRequisicion = a.IdRequisicion
       WHERE a.id_aspirante = ?`,
      [id]
    );

    if (!aspRows.length) {
      return res.status(404).json({ error: 'Aspirante no encontrado.' });
    }

    const aspirante = aspRows[0];

    // Consultar simultáneamente todas las tablas hijas dependientes
    const [
      [docsRows],
      [expRows],
      [eduRows],
      [refRows],
      [emergRows],
      [famRows],
      [hijosRows],
      [segRows],
      [metasRows]
    ] = await Promise.all([
      pool.execute(
        `SELECT d.id_documento, d.id_config_doc, d.estado, d.gcs_path, d.observaciones, d.fecha_actualizacion,
                c.Documento AS nombre_doc, c.Prefijo AS prefijo, c.Clasificacion AS clasificacion
         FROM Dynamic_hv_documentos d
         LEFT JOIN Config_Doc_Trabajador c ON c.Id = d.id_config_doc
         WHERE d.id_aspirante = ?
         ORDER BY d.id_config_doc ASC`,
        [id]
      ),
      pool.execute(
        `SELECT * FROM Dynamic_hv_experiencia_laboral WHERE id_aspirante = ? ORDER BY id_experiencia DESC`,
        [id]
      ),
      pool.execute(
        `SELECT * FROM Dynamic_hv_educacion WHERE id_aspirante = ? ORDER BY id_educacion DESC`,
        [id]
      ),
      pool.execute(
        `SELECT * FROM Dynamic_hv_referencias WHERE id_aspirante = ? ORDER BY id_referencia DESC`,
        [id]
      ),
      pool.execute(
        `SELECT * FROM Dynamic_hv_contacto_emergencia WHERE id_aspirante = ? ORDER BY id_emergencia DESC`,
        [id]
      ),
      pool.execute(
        `SELECT * FROM Dynamic_hv_familiares WHERE id_aspirante = ? ORDER BY id_familiar DESC`,
        [id]
      ),
      pool.execute(
        `SELECT * FROM Dynamic_Aspirante_Hijos WHERE id_aspirante = ? ORDER BY id_hijo DESC`,
        [id]
      ),
      pool.execute(
        `SELECT * FROM Dynamic_hv_seguridad WHERE id_aspirante = ? LIMIT 1`,
        [id]
      ),
      pool.execute(
        `SELECT * FROM Dynamic_hv_metas_personales WHERE id_aspirante = ? LIMIT 1`,
        [id]
      )
    ]);

    res.json({
      ok: true,
      aspirante,
      documentos: docsRows,
      experiencia: expRows,
      educacion: eduRows,
      referencias: refRows,
      emergencia: emergRows,
      familiares: famRows,
      hijos: hijosRows,
      seguridad: segRows[0] || null,
      metas: metasRows[0] || null
    });

  } catch (err) {
    console.error('[talenthub] GET /api/aspirantes/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// 5.3 NOTIFICACIONES INTERNAS DE ASPIRANTES (Campanita estilo SST)
// ══════════════════════════════════════════════════════════════════════════════

router.get('/api/notificaciones-aspirantes', async (req, res) => {
  try {
    const usuarioId = req.query.usuario || (req.user && req.user.id);
    const limit = req.query.limit || 50;
    const data = await obtenerNotificacionesUsuario(pool, {
      usuarioId,
      modulo: 'aspirantes',
      limit
    });
    res.json(data);
  } catch (err) {
    console.error('[talenthub] GET /api/notificaciones-aspirantes:', err);
    res.status(500).json({ error: err.message, notificaciones: [], totalNoLeidos: 0 });
  }
});

router.post('/api/notificaciones-aspirantes/marcar-leidas', async (req, res) => {
  try {
    const { usuario, ids } = req.body;
    const usuarioId = usuario || (req.user && req.user.id);
    const result = await marcarNotificacionesLeidas(pool, {
      usuarioId,
      ids
    });
    res.json(result);
  } catch (err) {
    console.error('[talenthub] POST /api/notificaciones-aspirantes/marcar-leidas:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

router.post('/api/notificaciones-aspirantes/marcar-todas-leidas', async (req, res) => {
  try {
    const { usuario } = req.body;
    const usuarioId = usuario || (req.user && req.user.id);
    const result = await marcarTodasLeidas(pool, {
      usuarioId,
      modulo: 'aspirantes'
    });
    res.json(result);
  } catch (err) {
    console.error('[talenthub] POST /api/notificaciones-aspirantes/marcar-todas-leidas:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// =============================================================================
// 6. PESTAÑA SOCIODEMOGRÁFICA (Colaboradores, Datos Generales, Info Personal,
//    Dotación, Info Bancaria, Seguridad Social, Exámenes — Activos y Retirados)
// =============================================================================

const OPCIONES_SOCIODEMOGRAFICA = [
  { key: 'colaboradores',    label: 'Colaboradores' },
  { key: 'datos_generales',  label: 'Datos Generales' },
  { key: 'info_personal',    label: 'Información Personal' },
  { key: 'dotacion',         label: 'Dotación' },
  { key: 'info_bancaria',    label: 'Información Bancaria' },
  { key: 'seguridad_social', label: 'Seguridad Social' },
  { key: 'examenes',         label: 'Examenes' }
];

const DEFAULT_ROLES_SOCIO_VER = 'Contratación, CoorSelección, Directorth, Selección, Selección Centro, AuxiliarR, Auxiliar, Coordinador, Sistema, AuxiliarRSst';
const DEFAULT_ROLES_SOCIO_EDITAR_ACTIVO = {
  colaboradores:    'Contratación, CoorSelección, Directorth, Sistema',
  datos_generales:  'Contratación, CoorSelección, Directorth, Selección, Selección Centro, Sistema',
  info_personal:    'Contratación, CoorSelección, Directorth, Selección, Selección Centro, AuxiliarR, Auxiliar, Coordinador, Sistema, AuxiliarRSst',
  dotacion:         'Contratación, CoorSelección, Directorth, Selección, Selección Centro, AuxiliarR, Auxiliar, Coordinador, Sistema, AuxiliarRSst',
  info_bancaria:    'Contratación, CoorSelección, Directorth, Sistema',
  seguridad_social: 'Contratación, CoorSelección, Directorth, Sistema',
  examenes:         'Contratación, CoorSelección, Directorth, Selección, Selección Centro, AuxiliarR, Sistema, AuxiliarRSst'
};
const DEFAULT_ROLES_SOCIO_EDITAR_RETIRADO = 'Contratación, CoorSelección, Directorth, Sistema';

function normTokenSocio(str) {
  return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

function rolEstaEnListaSocio(rolUsuario, listaCsv) {
  const target = normTokenSocio(rolUsuario);
  if (!target || !listaCsv) return false;
  return String(listaCsv)
    .split(',')
    .map(normTokenSocio)
    .filter(Boolean)
    .includes(target);
}

async function obtenerPermisosSociodemografica(rolUsuario) {
  const [rows] = await pool.execute(
    "SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = 'talenthub' AND Seccion = 'Sociodemografica'"
  );
  const map = {};
  for (const r of rows) {
    map[normTokenSocio(r.Concepto)] = r.Parametro !== null && r.Parametro !== undefined ? String(r.Parametro) : '';
  }
  const getParam = (concepto, fallback) => {
    const k = normTokenSocio(concepto);
    return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : fallback;
  };

  const puedeVerRetirados = rolEstaEnListaSocio(
    rolUsuario,
    getParam('Activar o desactivar vista Activos y Retirados', DEFAULT_ROLES_SOCIO_VER)
  );

  const verActivo = {};
  const verRetirado = {};
  const editarActivo = {};
  const editarRetirado = {};

  for (const opt of OPCIONES_SOCIODEMOGRAFICA) {
    // Maestro_Menu controla el acceso a Colaboradores en Activos; para las demás opciones rige Config_Parametros
    if (opt.key === 'colaboradores') {
      verActivo[opt.key] = true;
    } else {
      verActivo[opt.key] = rolEstaEnListaSocio(
        rolUsuario,
        getParam(`Ver ${opt.label} - Activo`, DEFAULT_ROLES_SOCIO_VER)
      );
    }

    verRetirado[opt.key] = puedeVerRetirados && rolEstaEnListaSocio(
      rolUsuario,
      getParam(`Ver ${opt.label} - Retirado`, DEFAULT_ROLES_SOCIO_VER)
    );

    editarActivo[opt.key] = rolEstaEnListaSocio(
      rolUsuario,
      getParam(`Editar ${opt.label} - Activo`, DEFAULT_ROLES_SOCIO_EDITAR_ACTIVO[opt.key])
    );

    editarRetirado[opt.key] = puedeVerRetirados && rolEstaEnListaSocio(
      rolUsuario,
      getParam(`Editar ${opt.label} - Retirado`, DEFAULT_ROLES_SOCIO_EDITAR_RETIRADO)
    );
  }

  // Columna CONTRATO FIRMADO de Colaboradores: abrir el contrato y cambiar la Condición
  // (En Proceso / Contratado) de Maestro_Vinculación. Sin la fila, nadie tiene el permiso.
  const puedeVerContrato = rolEstaEnListaSocio(rolUsuario, getParam('Puede ver Contrato', ''));
  const puedeCambiarCondicion = rolEstaEnListaSocio(
    rolUsuario,
    getParam('Puede cambiar la Condicion de contrato del trabajador', '')
  );

  return {
    puedeVerRetirados,
    verActivo,
    verRetirado,
    editarActivo,
    editarRetirado,
    puedeVerContrato,
    puedeCambiarCondicion
  };
}

// Contrato firmado: registro de Maestro_docTrabajador con TipoDocumento 18 (alias v = Maestro_Vinculación).
const SQL_CONTRATO_FIRMADO = `EXISTS (SELECT 1 FROM Maestro_docTrabajador dc
  WHERE dc.\`Identificación\` = v.\`Identificación\` AND dc.TipoDocumento = '18')`;
const SQL_CONTRATO_URL = `(SELECT dc.Url FROM Maestro_docTrabajador dc
  WHERE dc.\`Identificación\` = v.\`Identificación\` AND dc.TipoDocumento = '18'
  ORDER BY dc.FechaRegistro DESC, dc.id DESC LIMIT 1)`;
const CONDICIONES_VINCULACION = ['En Proceso', 'Contratado'];

function calcularEdadAnios(fechaNac) {
  if (!fechaNac) return null;
  const s = String(fechaNac).trim();
  if (!s) return null;
  let y, m, d;
  const isoMatch = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  const dmyMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  if (isoMatch) {
    y = parseInt(isoMatch[1], 10);
    m = parseInt(isoMatch[2], 10);
    d = parseInt(isoMatch[3], 10);
  } else if (dmyMatch) {
    d = parseInt(dmyMatch[1], 10);
    m = parseInt(dmyMatch[2], 10);
    y = parseInt(dmyMatch[3], 10);
  } else {
    const dt = new Date(s);
    if (isNaN(dt.getTime())) return null;
    y = dt.getUTCFullYear();
    m = dt.getUTCMonth() + 1;
    d = dt.getUTCDate();
  }
  if (!y || y < 1900 || y > 2100) return null;
  const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota' }));
  let age = now.getFullYear() - y;
  const curM = now.getMonth() + 1;
  const curD = now.getDate();
  if (curM < m || (curM === m && curD < d)) {
    age--;
  }
  return age >= 0 ? age : null;
}

function formatearFechaYMD(val) {
  if (!val) return '';
  if (val instanceof Date) {
    if (isNaN(val.getTime())) return '';
    return val.toISOString().slice(0, 10);
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  return s;
}

// 6.1 GET /api/sociodemografica/catalogos
router.get('/api/sociodemografica/catalogos', async (req, res) => {
  try {
    const { usuario } = req.query;
    const acceso = await computarAccesoTalenthub(usuario, 'Sociodemografica');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado para acceder a Sociodemográfica.' });
    }

    const [
      permisos,
      [opRows],
      [cargoRows],
      [areaRows],
      [tipoDocRows],
      [estadoCivilRows],
      [ciudadRows],
      [bancoRows],
      [epsRows],
      [pensionRows],
      [cesantiasRows],
      [ccfRows],
      [rhRows],
      [escRows],
      [depRows]
    ] = await Promise.all([
      obtenerPermisosSociodemografica(acceso.rol),
      pool.execute("SELECT DISTINCT `OPERACIÓN` AS operacion, REGIONAL AS regional FROM Maestro_Operaciones WHERE REGIONAL != 'INACTIVO' ORDER BY REGIONAL, `OPERACIÓN`"),
      pool.execute("SELECT DISTINCT Cargo FROM Config_Cargo_Laboral WHERE Cargo IS NOT NULL AND Cargo != '' ORDER BY Cargo"),
      pool.execute("SELECT ID, AREA, `OPERACIÓN` AS operacion FROM Config_Area ORDER BY AREA"),
      pool.execute("SELECT `Descripción` AS descripcion, `Cod Identificación` AS codigo FROM Config_Tipo_Identificación ORDER BY `Descripción`"),
      pool.execute("SELECT `Condición` AS condicion FROM Config_Estado_Civil ORDER BY `Condición`"),
      pool.execute("SELECT DISTINCT Ciudad AS ciudad, Departamento AS departamento FROM Config_Ciudades WHERE Ciudad IS NOT NULL AND Ciudad != '' ORDER BY Ciudad"),
      pool.execute("SELECT Banco AS banco FROM Config_Bancos ORDER BY Banco"),
      pool.execute("SELECT EPS AS eps FROM Config_EPS ORDER BY EPS"),
      pool.execute("SELECT `Fondo de Pensión` AS pension FROM Config_Pensión ORDER BY `Fondo de Pensión`"),
      pool.execute("SELECT `Administradora de Cesantias` AS cesantias FROM Config_Cesantias ORDER BY `Administradora de Cesantias`"),
      pool.execute("SELECT DISTINCT Entidad AS entidad FROM Config_Caja_Compensación ORDER BY Entidad"),
      pool.execute("SELECT DISTINCT `Tipo de Sangre (RH)` AS rh FROM Config_Grupo_Sanguineo WHERE `Tipo de Sangre (RH)` IS NOT NULL AND `Tipo de Sangre (RH)` != '' ORDER BY `Tipo de Sangre (RH)`"),
      pool.execute("SELECT DISTINCT Nivel AS nivel FROM Config_Grado_Escolaridad WHERE Nivel IS NOT NULL AND Nivel != '' ORDER BY Nivel"),
      pool.execute("SELECT DISTINCT Departamento AS departamento FROM Config_Departamentos WHERE Departamento IS NOT NULL AND Departamento != '' ORDER BY Departamento")
    ]);

    // Filtrar operaciones según el alcance de Maestro_Menu
    const opsVisibles = acceso.sinFiltro
      ? opRows
      : opRows.filter(o => acceso.operacionesFiltro.includes(o.operacion));

    const regionalesSet = new Set(opsVisibles.map(o => o.regional).filter(Boolean));

    res.json({
      ok: true,
      acceso: {
        nivel: acceso.nivelAcceso,
        rol: acceso.rol,
        sinFiltro: acceso.sinFiltro,
        operacionesFiltro: acceso.operacionesFiltro
      },
      permisos,
      opciones: OPCIONES_SOCIODEMOGRAFICA,
      catalogos: {
        regionales: Array.from(regionalesSet).sort(),
        operaciones: opsVisibles,
        todasOperaciones: opRows,
        cargos: cargoRows.map(r => r.Cargo),
        areas: areaRows,
        tiposDocumento: tipoDocRows,
        estadosCiviles: estadoCivilRows.map(r => r.condicion),
        ciudades: ciudadRows.map(r => r.ciudad),
        bancos: bancoRows.map(r => r.banco),
        eps: epsRows.map(r => r.eps),
        pensiones: pensionRows.map(r => r.pension),
        cesantias: cesantiasRows.map(r => r.cesantias),
        cajasCompensacion: ccfRows.map(r => r.entidad),
        gruposSanguineos: rhRows.map(r => r.rh),
        gradosEscolaridad: escRows.map(r => r.nivel),
        departamentos: depRows.map(r => r.departamento)
      }
    });
  } catch (err) {
    console.error('[talenthub] GET /api/sociodemografica/catalogos:', err);
    res.status(500).json({ error: err.message });
  }
});

// 6.2 GET /api/sociodemografica
router.get('/api/sociodemografica', async (req, res) => {
  try {
    const {
      usuario,
      estado = 'Activo',
      opcion = 'colaboradores',
      regional = '',
      operacion = '',
      cargo = '',
      area = '',
      q = ''
    } = req.query;

    const acceso = await computarAccesoTalenthub(usuario, 'Sociodemografica');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado para consultar Sociodemográfica.' });
    }

    const estadoNorm = String(estado).toLowerCase() === 'retirado' ? 'Retirado' : 'Activo';
    const opcionKey = OPCIONES_SOCIODEMOGRAFICA.some(o => o.key === opcion) ? opcion : 'colaboradores';

    const permisos = await obtenerPermisosSociodemografica(acceso.rol);
    if (estadoNorm === 'Retirado' && !permisos.puedeVerRetirados) {
      return res.status(403).json({ error: 'Su rol no tiene permiso para ver la vista de Retirados.' });
    }
    const mapaVer = estadoNorm === 'Retirado' ? permisos.verRetirado : permisos.verActivo;
    if (!mapaVer[opcionKey]) {
      return res.status(403).json({ error: 'Su rol no tiene permiso para ver esta opción en ' + estadoNorm + 's.' });
    }

    if (!acceso.sinFiltro && (!acceso.operacionesFiltro || !acceso.operacionesFiltro.length)) {
      return res.json({
        ok: true,
        estado: estadoNorm,
        opcion: opcionKey,
        puedeEditar: false,
        total: 0,
        registros: [],
        counts: { regionales: {}, operaciones: {}, cargos: {}, areas: {} }
      });
    }

    // Subconsulta optimizada (MySQL 8 ROW_NUMBER + índice idx_mv_ident_estado_ingreso)
    // para obtener la vinculación más reciente por Identificación en el Estado consultado
    const subqueryVincPorEstado = `
      SELECT \`Id Vinculación\`, \`Identificación\`, Estado, Regional, \`Operación\`, Cargo, \`Fecha de Ingreso\`, \`Fecha de Retiro\`
      FROM (
        SELECT \`Id Vinculación\`, \`Identificación\`, Estado, Regional, \`Operación\`, Cargo, \`Fecha de Ingreso\`, \`Fecha de Retiro\`,
               ROW_NUMBER() OVER (
                 PARTITION BY \`Identificación\`
                 ORDER BY \`Fecha de Ingreso\` DESC, \`Fecha Actualización\` DESC, \`Id Vinculación\` DESC
               ) AS rn
        FROM \`Maestro_Vinculación\`
        WHERE Estado = ? AND \`Identificación\` IS NOT NULL
      ) vr
      WHERE vr.rn = 1
    `;

    let rows = [];
    if (opcionKey === 'colaboradores') {
      const conds = ['v.Estado = ?'];
      const params = [estadoNorm];
      if (!acceso.sinFiltro) {
        const ph = acceso.operacionesFiltro.map(() => '?').join(',');
        conds.push(`v.\`Operación\` IN (${ph})`);
        params.push(...acceso.operacionesFiltro);
      }
      const sql = `
        SELECT
          v.\`Id Vinculación\` AS id_registro,
          v.\`Identificación\` AS identificacion,
          v.Regional AS regional,
          v.\`Operación\` AS operacion,
          mo.\`CODIGO CO SIESA\` AS cod_operacion,
          COALESCE(s.Trabajador, v.Trabajador) AS trabajador,
          v.Estado AS estado,
          v.Cargo AS cargo,
          v.Area AS area_id,
          ca.AREA AS area,
          v.\`Fecha de Ingreso\` AS fecha_ingreso,
          v.\`Fecha de Retiro\` AS fecha_retiro,
          v.\`Tipo de Contrato\` AS tipo_contrato,
          v.\`Grupo Nomina\` AS grupo_nomina,
          v.Salario AS salario,
          v.\`Auxilio de Transporte\` AS auxilio_transporte,
          v.\`Observaciones Vinculación\` AS observaciones_vinculacion,
          COALESCE(v.usuarioactualiza, v.Usuario) AS usuario_actualiza,
          v.\`Fecha Actualización\` AS fecha_actualizacion,
          v.Condicion AS condicion,
          ${SQL_CONTRATO_FIRMADO} AS contrato_firmado,
          ${permisos.puedeVerContrato ? SQL_CONTRATO_URL : 'NULL'} AS contrato_url
        FROM \`Maestro_Vinculación\` v
        LEFT JOIN \`Maestro_Segmentación\` s ON s.\`Identificación\` = v.\`Identificación\`
        LEFT JOIN Config_Area ca ON ca.ID = v.Area
        LEFT JOIN Maestro_Operaciones mo ON mo.\`OPERACIÓN\` = v.\`Operación\`
        WHERE ${conds.join(' AND ')}
        ORDER BY v.\`Fecha de Ingreso\` DESC, v.\`Fecha Actualización\` DESC
      `;
      const [r] = await pool.execute(sql, params);
      rows = r.map(item => ({
        id_registro: item.id_registro,
        identificacion: item.identificacion,
        regional: item.regional || '',
        operacion: item.operacion || '',
        cod_operacion: (item.cod_operacion !== null && item.cod_operacion !== undefined) ? String(item.cod_operacion) : '',
        trabajador: item.trabajador || '',
        estado: item.estado || '',
        cargo: item.cargo || '',
        area_id: item.area_id || '',
        area: item.area || '',
        fecha_ingreso: formatearFechaYMD(item.fecha_ingreso),
        fecha_retiro: formatearFechaYMD(item.fecha_retiro),
        tipo_contrato: item.tipo_contrato || '',
        grupo_nomina: item.grupo_nomina || '',
        salario: (item.salario !== null && item.salario !== undefined) ? item.salario : '',
        auxilio_transporte: item.auxilio_transporte || '',
        observaciones_vinculacion: item.observaciones_vinculacion || '',
        usuario_actualiza: item.usuario_actualiza || '',
        fecha_actualizacion: item.fecha_actualizacion || null,
        condicion: item.condicion || '',
        contrato_firmado: item.contrato_firmado ? 1 : 0,
        contrato_url: item.contrato_url || ''
      }));
    } else if (opcionKey === 'examenes') {
      const conds = ['me.Estado = ?'];
      const params = [estadoNorm, estadoNorm];
      if (!acceso.sinFiltro) {
        const ph = acceso.operacionesFiltro.map(() => '?').join(',');
        conds.push(`COALESCE(v.\`Operación\`, me.\`Operación\`) IN (${ph})`);
        params.push(...acceso.operacionesFiltro);
      }
      const sql = `
        SELECT
          me.\`Id Vinculación\` AS id_registro,
          me.\`Identificación\` AS identificacion,
          COALESCE(v.Regional, mo.REGIONAL) AS regional,
          COALESCE(v.\`Operación\`, me.\`Operación\`) AS operacion,
          COALESCE(s.Trabajador, me.Trabajador) AS trabajador,
          v.Cargo AS cargo,
          v.\`Fecha de Ingreso\` AS fecha_ingreso,
          v.\`Fecha de Retiro\` AS fecha_retiro,
          me.\`Fecha Examen Medico Ingreso\` AS fecha_examen_ingreso,
          me.\`Fecha Examen Medico Periodico\` AS fecha_examen_periodico,
          me.\`Recomendaciones Medicas\` AS recomendaciones_medicas,
          me.\`Fecha Examen BPM\` AS fecha_examen_bpm,
          me.\`Fecha Carnet BPM\` AS fecha_carnet_bpm,
          me.\`Trabajo en Alturas\` AS trabajo_alturas,
          me.\`Fecha Curso de Alturas\` AS fecha_curso_alturas,
          me.\`Fecha Psicosesometrico\` AS fecha_psicosensometrico,
          me.\`Estudio de Seguridad\` AS estudio_seguridad,
          me.\`Observaciones Examenes\` AS observaciones_examenes,
          COALESCE(me.usuarioactualiza, me.Usuario) AS usuario_actualiza,
          me.\`Fecha Actualización\` AS fecha_actualizacion
        FROM \`Maestro_Examenes\` me
        LEFT JOIN \`Maestro_Segmentación\` s ON s.\`Identificación\` = me.\`Identificación\`
        LEFT JOIN (${subqueryVincPorEstado}) v ON v.\`Identificación\` = me.\`Identificación\`
        LEFT JOIN Maestro_Operaciones mo ON mo.\`OPERACIÓN\` = COALESCE(v.\`Operación\`, me.\`Operación\`)
        WHERE ${conds.join(' AND ')}
        ORDER BY v.\`Fecha de Ingreso\` DESC, me.\`Fecha Actualización\` DESC
      `;
      const [r] = await pool.execute(sql, params);
      rows = r.map(item => ({
        id_registro: item.id_registro,
        identificacion: item.identificacion,
        regional: item.regional || '',
        operacion: item.operacion || '',
        trabajador: item.trabajador || '',
        cargo: item.cargo || '',
        fecha_ingreso: formatearFechaYMD(item.fecha_ingreso),
        fecha_retiro: formatearFechaYMD(item.fecha_retiro),
        fecha_examen_ingreso: formatearFechaYMD(item.fecha_examen_ingreso),
        fecha_examen_periodico: formatearFechaYMD(item.fecha_examen_periodico),
        recomendaciones_medicas: item.recomendaciones_medicas || '',
        fecha_examen_bpm: formatearFechaYMD(item.fecha_examen_bpm),
        fecha_carnet_bpm: formatearFechaYMD(item.fecha_carnet_bpm),
        trabajo_alturas: item.trabajo_alturas || '',
        fecha_curso_alturas: formatearFechaYMD(item.fecha_curso_alturas),
        fecha_psicosensometrico: formatearFechaYMD(item.fecha_psicosensometrico),
        estudio_seguridad: item.estudio_seguridad || '',
        observaciones_examenes: item.observaciones_examenes || '',
        usuario_actualiza: item.usuario_actualiza || '',
        fecha_actualizacion: item.fecha_actualizacion || null
      }));
    } else {
      // Opciones basadas en Maestro_Segmentación:
      // datos_generales, info_personal, dotacion, info_bancaria, seguridad_social
      const conds = ['s.Estado = ?'];
      const params = [estadoNorm, estadoNorm];
      if (!acceso.sinFiltro) {
        const ph = acceso.operacionesFiltro.map(() => '?').join(',');
        conds.push(`COALESCE(v.\`Operación\`, s.\`Operación\`) IN (${ph})`);
        params.push(...acceso.operacionesFiltro);
      }

      const sql = `
        SELECT
          s.\`Identificación\` AS id_registro,
          s.\`Identificación\` AS identificacion,
          COALESCE(v.Regional, mo.REGIONAL) AS regional,
          COALESCE(v.\`Operación\`, s.\`Operación\`) AS operacion,
          s.Trabajador AS trabajador,
          v.Cargo AS cargo,
          v.\`Fecha de Ingreso\` AS fecha_ingreso,
          v.\`Fecha de Retiro\` AS fecha_retiro,
          s.\`Tipo de Documento\` AS tipo_documento,
          s.\`Primer Nombre\` AS primer_nombre,
          s.\`Segundo Nombre\` AS segundo_nombre,
          s.\`Primer Apellido\` AS primer_apellido,
          s.\`Segundo Apellido\` AS segundo_apellido,
          s.\`Género\` AS genero,
          s.\`Fecha Nacimiento\` AS fecha_nacimiento,
          s.RH AS rh,
          s.\`Fecha Expedición\` AS fecha_expedicion,
          s.\`Estado Civil\` AS estado_civil,
          s.Celular AS celular,
          s.Email AS email,
          s.\`Departamento Residencia\` AS departamento_residencia,
          s.\`Ciudad de Residencia\` AS ciudad_residencia,
          s.\`Dirección de Residencia\` AS direccion_residencia,
          s.\`Grado Escolaridad\` AS grado_escolaridad,
          s.\`Nombre Contacto de Emergencia\` AS nombre_contacto_emergencia,
          s.\`Telefono Contacto de Emergencia\` AS telefono_contacto_emergencia,
          s.Camiseta AS camiseta,
          s.Numero AS numero_buzo,
          s.Pantalon AS pantalon,
          s.Botas AS botas,
          s.Fecha_Ultima_Entrega AS fecha_ultima_entrega,
          s.\`Observaciones dotacion\` AS observaciones_dotacion,
          s.Banco AS banco,
          s.\`N° Cuenta Bancaria\` AS cuenta_bancaria,
          s.EPS AS eps,
          s.\`Radicacion EPS\` AS radicacion_eps,
          s.\`Tipo afiliado\` AS tipo_afiliado,
          s.\`Pensión\` AS pension,
          s.\`Radicacion AFP\` AS radicacion_afp,
          s.\`Cesantías\` AS cesantias,
          s.\`Caja de Compensación\` AS caja_compensacion,
          s.\`Radicacion CCF\` AS radicacion_ccf,
          s.ARL AS arl,
          s.\`Riesgo ARL\` AS riesgo_arl,
          COALESCE(s.usuarioactualiza, s.Usuario) AS usuario_actualiza,
          s.\`Fecha de Actualización\` AS fecha_actualizacion
        FROM \`Maestro_Segmentación\` s
        LEFT JOIN (${subqueryVincPorEstado}) v ON v.\`Identificación\` = s.\`Identificación\`
        LEFT JOIN Maestro_Operaciones mo ON mo.\`OPERACIÓN\` = COALESCE(v.\`Operación\`, s.\`Operación\`)
        WHERE ${conds.join(' AND ')}
        ORDER BY ${(opcionKey === 'datos_generales' || opcionKey === 'info_personal') ? 's.\`Fecha de Actualización\` DESC' : 'v.\`Fecha de Ingreso\` DESC, s.\`Fecha de Actualización\` DESC'}
      `;
      // Documentos más recientes de Maestro_docTrabajador (info_bancaria / seguridad_social):
      // no dependen del listado, así que se consultan al mismo tiempo
      const tiposDoc = opcionKey === 'info_bancaria' ? ['10']
        : opcionKey === 'seguridad_social' ? ['15', '14', '12', '6'] : null;
      const consultaDocs = tiposDoc
        ? pool.execute(
            `SELECT identificacion, tipo_doc, url
             FROM (
               SELECT mdt.\`Identificación\` AS identificacion,
                      mdt.TipoDocumento AS tipo_doc,
                      mdt.Url AS url,
                      ROW_NUMBER() OVER (
                        PARTITION BY mdt.\`Identificación\`, mdt.TipoDocumento
                        ORDER BY mdt.FechaRegistro DESC, mdt.id DESC
                      ) AS rn
               FROM Maestro_docTrabajador mdt INNER JOIN \`Maestro_Segmentación\` s ON s.\`Identificación\` = mdt.\`Identificación\`
               WHERE s.Estado = ? AND mdt.TipoDocumento IN (${tiposDoc.map(() => '?').join(',')})
                 AND mdt.Url IS NOT NULL AND mdt.Url != ''
             ) dt
             WHERE dt.rn = 1`,
            [estadoNorm, ...tiposDoc]
          )
        : Promise.resolve([[]]);
      const [[r], [docRows]] = await Promise.all([pool.execute(sql, params), consultaDocs]);

      const docsPorIdentificacion = new Map();
      for (const d of docRows) {
        const key = `${d.identificacion}_${d.tipo_doc}`;
        if (!docsPorIdentificacion.has(key)) {
          docsPorIdentificacion.set(key, d.url);
        }
      }

      rows = r.map(item => {
        const base = {
          id_registro: item.id_registro,
          identificacion: item.identificacion,
          regional: item.regional || '',
          operacion: item.operacion || '',
          trabajador: item.trabajador || '',
          cargo: item.cargo || '',
          fecha_ingreso: formatearFechaYMD(item.fecha_ingreso),
          fecha_retiro: formatearFechaYMD(item.fecha_retiro),
          usuario_actualiza: item.usuario_actualiza || '',
          fecha_actualizacion: item.fecha_actualizacion || null
        };
        if (opcionKey === 'datos_generales') {
          const fnac = formatearFechaYMD(item.fecha_nacimiento);
          return {
            ...base,
            tipo_documento: item.tipo_documento || '',
            primer_nombre: item.primer_nombre || '',
            segundo_nombre: item.segundo_nombre || '',
            primer_apellido: item.primer_apellido || '',
            segundo_apellido: item.segundo_apellido || '',
            genero: item.genero || '',
            rh: item.rh || '',
            fecha_nacimiento: fnac,
            edad: calcularEdadAnios(fnac),
            fecha_expedicion: formatearFechaYMD(item.fecha_expedicion)
          };
        }
        if (opcionKey === 'info_personal') {
          return {
            ...base,
            estado_civil: item.estado_civil || '',
            celular: item.celular || '',
            email: item.email || '',
            departamento_residencia: item.departamento_residencia || '',
            ciudad_residencia: item.ciudad_residencia || '',
            direccion_residencia: item.direccion_residencia || '',
            grado_escolaridad: item.grado_escolaridad || '',
            nombre_contacto_emergencia: item.nombre_contacto_emergencia || '',
            telefono_contacto_emergencia: item.telefono_contacto_emergencia || ''
          };
        }
        if (opcionKey === 'dotacion') {
          return {
            ...base,
            camiseta: item.camiseta || '',
            numero_buzo: item.numero_buzo || '',
            pantalon: item.pantalon || '',
            botas: item.botas || '',
            fecha_ultima_entrega: formatearFechaYMD(item.fecha_ultima_entrega),
            observaciones_dotacion: item.observaciones_dotacion || ''
          };
        }
        if (opcionKey === 'info_bancaria') {
          return {
            ...base,
            banco: item.banco || '',
            cuenta_bancaria: item.cuenta_bancaria || '',
            doc_banco: docsPorIdentificacion.get(`${item.identificacion}_10`) || ''
          };
        }
        if (opcionKey === 'seguridad_social') {
          return {
            ...base,
            eps: item.eps || '',
            radicacion_eps: formatearFechaYMD(item.radicacion_eps),
            tipo_afiliado: item.tipo_afiliado || '',
            doc_eps: docsPorIdentificacion.get(`${item.identificacion}_15`) || '',
            pension: item.pension || '',
            radicacion_afp: formatearFechaYMD(item.radicacion_afp),
            doc_afp: docsPorIdentificacion.get(`${item.identificacion}_14`) || '',
            cesantias: item.cesantias || '',
            caja_compensacion: item.caja_compensacion || '',
            radicacion_ccf: formatearFechaYMD(item.radicacion_ccf),
            doc_ccf: docsPorIdentificacion.get(`${item.identificacion}_12`) || '',
            arl: item.arl || '',
            riesgo_arl: item.riesgo_arl || '',
            doc_arl: docsPorIdentificacion.get(`${item.identificacion}_6`) || ''
          };
        }
        return base;
      });
    }

    // Filtrado en memoria y cálculo de facetas (Regional, Operación, Cargo, Area, Búsqueda)
    const qNorm = normTokenSocio(q);
    const matchSearch = (row) => {
      if (!qNorm) return true;
      const texto = normTokenSocio(`${row.identificacion || ''} ${row.trabajador || ''} ${row.cargo || ''} ${row.operacion || ''} ${row.regional || ''} ${row.email || ''} ${row.celular || ''}`);
      return texto.includes(qNorm);
    };

    const counts = { regionales: {}, operaciones: {}, cargos: {}, areas: {} };
    for (const row of rows) {
      if (!matchSearch(row)) continue;
      const okReg = !regional || row.regional === regional;
      const okOp = !operacion || row.operacion === operacion;
      const okCargo = !cargo || row.cargo === cargo;
      const okArea = !area || row.area === area;

      if (okOp && okCargo && okArea && row.regional) {
        counts.regionales[row.regional] = (counts.regionales[row.regional] || 0) + 1;
      }
      if (okReg && okCargo && okArea && row.operacion) {
        counts.operaciones[row.operacion] = (counts.operaciones[row.operacion] || 0) + 1;
      }
      if (okReg && okOp && okArea && row.cargo) {
        counts.cargos[row.cargo] = (counts.cargos[row.cargo] || 0) + 1;
      }
      if (okReg && okOp && okCargo && row.area) {
        counts.areas[row.area] = (counts.areas[row.area] || 0) + 1;
      }
    }

    const filtrados = rows.filter(row => {
      if (!matchSearch(row)) return false;
      if (regional && row.regional !== regional) return false;
      if (operacion && row.operacion !== operacion) return false;
      if (cargo && row.cargo !== cargo) return false;
      if (area && row.area !== area) return false;
      return true;
    });

    const mapaEditar = estadoNorm === 'Retirado' ? permisos.editarRetirado : permisos.editarActivo;

    res.json({
      ok: true,
      estado: estadoNorm,
      opcion: opcionKey,
      puedeEditar: !!mapaEditar[opcionKey],
      total: filtrados.length,
      registros: filtrados,
      counts
    });
  } catch (err) {
    console.error('[talenthub] GET /api/sociodemografica:', err);
    res.status(500).json({ error: err.message });
  }
});

// 6.2.1 GET /api/sociodemografica/detalle/:identificacion
// Devuelve el consolidado completo del trabajador (Vinculación, Segmentación, Exámenes, Documentos,
// historial de Maestro_Vinculación y Actas de Entrega de Dotación) para el panel de Detalle del Trabajador.
router.get('/api/sociodemografica/detalle/:identificacion', async (req, res) => {
  try {
    const identificacion = String(req.params.identificacion || '').trim();
    const { usuario, estado = 'Activo', id_vinculacion = '', id_examen = '' } = req.query;

    if (!identificacion) {
      return res.status(400).json({ error: 'Identificación requerida.' });
    }

    const acceso = await computarAccesoTalenthub(usuario, 'Sociodemografica');
    if (!acceso) {
      return res.status(403).json({ error: 'No tiene acceso a la pestaña Sociodemográfica.' });
    }

    const [permisos, permisosNominaActivos] = await Promise.all([
      obtenerPermisosSociodemografica(acceso.rol),
      obtenerPermisosActivos(acceso.rol)
    ]);
    const estadoNorm = (String(estado).toLowerCase() === 'retirado' && permisos.puedeVerRetirados)
      ? 'Retirado'
      : 'Activo';

    const [allVincRows, segRows, allExamRows, docRows, actasDotRows, aspHvRows] = await Promise.all([
      pool.execute(
        `SELECT v.\`Id Vinculación\` AS id_vinculacion, v.\`Identificación\` AS identificacion,
                v.Regional AS regional, v.\`Operación\` AS operacion, v.Trabajador AS trabajador_vinc,
                v.Estado AS estado, v.Cargo AS cargo, v.Area AS area_id, ca.AREA AS area,
                v.\`Fecha de Ingreso\` AS fecha_ingreso, v.\`Fecha de Retiro\` AS fecha_retiro,
                v.\`Motivo del Retiro\` AS motivo_retiro,
                v.\`Tipo de Contrato\` AS tipo_contrato,
                v.\`Grupo Nomina\` AS grupo_nomina,
                v.Salario AS salario,
                v.\`Auxilio de Transporte\` AS auxilio_transporte,
                v.\`Observaciones Vinculación\` AS observaciones_vinculacion,
                COALESCE(v.usuarioactualiza, v.Usuario) AS usuario_actualiza_vinc,
                v.\`Fecha Actualización\` AS fecha_actualizacion_vinc,
                v.Condicion AS condicion,
                ${SQL_CONTRATO_FIRMADO} AS contrato_firmado,
                ${permisos.puedeVerContrato ? SQL_CONTRATO_URL : 'NULL'} AS contrato_url
         FROM \`Maestro_Vinculación\` v
         LEFT JOIN Config_Area ca ON ca.ID = v.Area
         WHERE v.\`Identificación\` = ?
         ORDER BY v.\`Fecha de Ingreso\` DESC, v.\`Fecha Actualización\` DESC, v.\`Id Vinculación\` DESC`,
        [identificacion]
      ).then(r => r[0]),

      pool.execute(
        `SELECT s.*,
                mo.REGIONAL AS regional_op,
                COALESCE(s.usuarioactualiza, s.Usuario) AS usuario_actualiza_seg
         FROM \`Maestro_Segmentación\` s
         LEFT JOIN Maestro_Operaciones mo ON mo.\`OPERACIÓN\` = s.\`Operación\`
         WHERE s.\`Identificación\` = ?
         LIMIT 1`,
        [identificacion]
      ).then(r => r[0]),

      pool.execute(
        `SELECT me.*,
                COALESCE(me.usuarioactualiza, me.Usuario) AS usuario_actualiza_exam
         FROM \`Maestro_Examenes\` me
         WHERE me.\`Identificación\` = ?
         ORDER BY me.\`Fecha Actualización\` DESC, me.\`Id Vinculación\` DESC`,
        [identificacion]
      ).then(r => r[0]),

      pool.execute(
        `SELECT TipoDocumento AS tipo_doc, Url AS url
         FROM Maestro_docTrabajador
         WHERE \`Identificación\` = ?
           AND TipoDocumento IN ('10', '15', '14', '12', '6')
           AND Url IS NOT NULL AND Url != ''
         ORDER BY FechaRegistro DESC, id DESC`,
        [identificacion]
      ).then(r => r[0]),

      pool.execute(
        `SELECT da.IdActa AS id_acta,
                da.operacion AS operacion,
                da.Fecha_Entrega AS fecha_entrega,
                da.Categoria AS categoria,
                da.Estado AS estado,
                da.Observaciones AS observaciones,
                da.Usuario AS usuario,
                da.Fecha_Registro AS fecha_registro,
                da.Url_Acta AS url_acta,
                (SELECT GROUP_CONCAT(CONCAT(COALESCE(a.Articulo, CONCAT('Art. #', i.IdArticulo)), ' (x', i.Cantidad, ')') ORDER BY i.IdElemento SEPARATOR ', ')
                 FROM Dynamic_Actas_Items i
                 LEFT JOIN Dynamic_Articulos a ON a.Id = i.IdArticulo
                 WHERE i.IdActa = da.IdActa) AS elementos_resumen
         FROM Dynamic_Actas da
         WHERE da.identificacion = ?
           AND da.Categoria = 'DOTACIÓN'
         ORDER BY da.Fecha_Entrega DESC, da.IdActa DESC`,
        [identificacion]
      ).then(r => r[0]),

      pool.execute(
        `SELECT id_aspirante FROM Dynamic_hv_aspirante WHERE identificacion = ? ORDER BY id_aspirante DESC LIMIT 1`,
        [identificacion]
      ).then(r => r[0]).catch(() => [])
    ]);

    const v = (id_vinculacion && allVincRows.find(r => String(r.id_vinculacion) === String(id_vinculacion)))
      || allVincRows.find(r => String(r.estado || '').toLowerCase() === estadoNorm.toLowerCase())
      || allVincRows[0]
      || {};
    const s = segRows[0] || {};
    const me = (id_examen && allExamRows.find(r => String(r['Id Vinculación']) === String(id_examen)))
      || allExamRows.find(r => String(r.Estado || '').toLowerCase() === estadoNorm.toLowerCase())
      || allExamRows[0]
      || {};

    const docsMap = {};
    for (const d of docRows) {
      if (!docsMap[d.tipo_doc]) {
        docsMap[d.tipo_doc] = d.url;
      }
    }

    const fnac = formatearFechaYMD(s['Fecha Nacimiento']);
    const regionalConsolidada = v.regional || s.regional_op || '';
    const operacionConsolidada = v.operacion || s['Operación'] || me['Operación'] || '';
    const trabajadorConsolidado = s.Trabajador || v.trabajador_vinc || me.Trabajador || identificacion;

    const extraerNombreLimpio = (rawTexto) => {
      const porNombres = [s['Primer Nombre'], s['Segundo Nombre'], s['Primer Apellido'], s['Segundo Apellido']]
        .map(x => String(x || '').trim()).filter(Boolean).join(' ');
      if (porNombres) return porNombres;
      const raw = String(rawTexto || s.Trabajador || '').trim();
      return raw.includes('**') ? raw.split('**').slice(1).join('**').trim() : raw;
    };

    const vinculaciones = allVincRows.map(r => ({
      id_vinculacion: r.id_vinculacion || '',
      estado: r.estado || '',
      identificacion: String(r.identificacion || identificacion),
      nombre_trabajador: extraerNombreLimpio(r.trabajador_vinc),
      cargo: r.cargo || '',
      operacion: r.operacion || '',
      tipo_contrato: r.tipo_contrato || '',
      grupo_nomina: r.grupo_nomina || '',
      salario: (r.salario !== null && r.salario !== undefined) ? r.salario : '',
      auxilio_transporte: r.auxilio_transporte || '',
      observaciones_vinculacion: r.observaciones_vinculacion || '',
      fecha_ingreso: formatearFechaYMD(r.fecha_ingreso),
      fecha_retiro: formatearFechaYMD(r.fecha_retiro),
      motivo_retiro: r.motivo_retiro || ''
    }));

    const actas_dotacion = actasDotRows.map(a => ({
      id_acta: a.id_acta,
      operacion: a.operacion || '',
      fecha_entrega: formatearFechaYMD(a.fecha_entrega),
      categoria: a.categoria || 'DOTACIÓN',
      estado: a.estado || '',
      elementos_resumen: a.elementos_resumen || '',
      observaciones: a.observaciones || '',
      usuario: a.usuario || '',
      fecha_registro: a.fecha_registro || null,
      url_acta: a.url_acta || ''
    }));

    const examenes_historial = allExamRows.map(ex => ({
      id_examen: ex['Id Vinculación'] || '',
      identificacion: String(ex['Identificación'] || identificacion),
      estado: ex.Estado || '',
      operacion: ex['Operación'] || '',
      fecha_examen_ingreso: formatearFechaYMD(ex['Fecha Examen Medico Ingreso']),
      fecha_examen_periodico: formatearFechaYMD(ex['Fecha Examen Medico Periodico']),
      recomendaciones_medicas: ex['Recomendaciones Medicas'] || '',
      fecha_examen_bpm: formatearFechaYMD(ex['Fecha Examen BPM']),
      fecha_carnet_bpm: formatearFechaYMD(ex['Fecha Carnet BPM']),
      trabajo_alturas: ex['Trabajo en Alturas'] || '',
      fecha_curso_alturas: formatearFechaYMD(ex['Fecha Curso de Alturas']),
      fecha_psicosensometrico: formatearFechaYMD(ex['Fecha Psicosesometrico']),
      estudio_seguridad: ex['Estudio de Seguridad'] || '',
      observaciones_examenes: ex['Observaciones Examenes'] || '',
      usuario_actualiza: ex.usuario_actualiza_exam || '',
      fecha_actualizacion: ex['Fecha Actualización'] || null
    }));

    const idAspiranteHv = (aspHvRows && aspHvRows[0] && aspHvRows[0].id_aspirante) ? aspHvRows[0].id_aspirante : null;

    const detalle = {
      identificacion,
      id_aspirante_hv: idAspiranteHv,
      id_vinculacion: v.id_vinculacion || id_vinculacion || '',
      id_examen: me['Id Vinculación'] || id_examen || '',
      regional: regionalConsolidada,
      operacion: operacionConsolidada,
      trabajador: trabajadorConsolidado,
      estado: v.estado || s.Estado || me.Estado || estadoNorm,
      cargo: v.cargo || '',
      area_id: v.area_id || '',
      area: v.area || '',
      fecha_ingreso: formatearFechaYMD(v.fecha_ingreso),
      fecha_retiro: formatearFechaYMD(v.fecha_retiro),
      motivo_retiro: v.motivo_retiro || '',
      tipo_contrato: v.tipo_contrato || '',
      grupo_nomina: v.grupo_nomina || '',
      salario: (v.salario !== null && v.salario !== undefined) ? v.salario : '',
      auxilio_transporte: v.auxilio_transporte || '',
      observaciones_vinculacion: v.observaciones_vinculacion || '',
      condicion: v.condicion || '',
      contrato_firmado: v.contrato_firmado ? 1 : 0,
      contrato_url: v.contrato_url || '',

      // Datos Generales
      tipo_documento: s['Tipo de Documento'] || '',
      primer_nombre: s['Primer Nombre'] || '',
      segundo_nombre: s['Segundo Nombre'] || '',
      primer_apellido: s['Primer Apellido'] || '',
      segundo_apellido: s['Segundo Apellido'] || '',
      genero: s['Género'] || '',
      rh: s.RH || '',
      fecha_nacimiento: fnac,
      edad: calcularEdadAnios(fnac),
      fecha_expedicion: formatearFechaYMD(s['Fecha Expedición']),

      // Información Personal
      estado_civil: s['Estado Civil'] || '',
      celular: s.Celular || '',
      email: s.Email || '',
      departamento_residencia: s['Departamento Residencia'] || '',
      ciudad_residencia: s['Ciudad de Residencia'] || '',
      direccion_residencia: s['Dirección de Residencia'] || '',
      grado_escolaridad: s['Grado Escolaridad'] || '',
      nombre_contacto_emergencia: s['Nombre Contacto de Emergencia'] || '',
      telefono_contacto_emergencia: s['Telefono Contacto de Emergencia'] || '',

      // Dotación
      camiseta: s.Camiseta || '',
      numero_buzo: s.Numero || '',
      pantalon: s.Pantalon || '',
      botas: s.Botas || '',
      fecha_ultima_entrega: formatearFechaYMD(s.Fecha_Ultima_Entrega),
      observaciones_dotacion: s['Observaciones dotacion'] || '',

      // Información Bancaria
      banco: s.Banco || '',
      cuenta_bancaria: s['N° Cuenta Bancaria'] || '',
      doc_banco: docsMap['10'] || '',

      // Seguridad Social
      eps: s.EPS || '',
      radicacion_eps: formatearFechaYMD(s['Radicacion EPS']),
      tipo_afiliado: s['Tipo afiliado'] || '',
      doc_eps: docsMap['15'] || '',
      pension: s['Pensión'] || '',
      radicacion_afp: formatearFechaYMD(s['Radicacion AFP']),
      doc_afp: docsMap['14'] || '',
      cesantias: s['Cesantías'] || '',
      caja_compensacion: s['Caja de Compensación'] || '',
      radicacion_ccf: formatearFechaYMD(s['Radicacion CCF']),
      doc_ccf: docsMap['12'] || '',
      arl: s.ARL || '',
      riesgo_arl: s['Riesgo ARL'] || '',
      doc_arl: docsMap['6'] || '',

      // Exámenes
      fecha_examen_ingreso: formatearFechaYMD(me['Fecha Examen Medico Ingreso']),
      fecha_examen_periodico: formatearFechaYMD(me['Fecha Examen Medico Periodico']),
      recomendaciones_medicas: me['Recomendaciones Medicas'] || '',
      fecha_examen_bpm: formatearFechaYMD(me['Fecha Examen BPM']),
      fecha_carnet_bpm: formatearFechaYMD(me['Fecha Carnet BPM']),
      trabajo_alturas: me['Trabajo en Alturas'] || '',
      fecha_curso_alturas: formatearFechaYMD(me['Fecha Curso de Alturas']),
      fecha_psicosensometrico: formatearFechaYMD(me['Fecha Psicosesometrico']),
      estudio_seguridad: me['Estudio de Seguridad'] || '',
      observaciones_examenes: me['Observaciones Examenes'] || '',

      // Auditoría por tabla
      auditoria: {
        colaboradores: {
          usuario_actualiza: v.usuario_actualiza_vinc || '',
          fecha_actualizacion: v.fecha_actualizacion_vinc || null
        },
        segmentacion: {
          usuario_actualiza: s.usuario_actualiza_seg || '',
          fecha_actualizacion: s['Fecha de Actualización'] || null
        },
        examenes: {
          usuario_actualiza: me.usuario_actualiza_exam || '',
          fecha_actualizacion: me['Fecha Actualización'] || null
        }
      }
    };

    const mapaVer = estadoNorm === 'Retirado' ? permisos.verRetirado : permisos.verActivo;
    const mapaEditar = estadoNorm === 'Retirado' ? permisos.editarRetirado : permisos.editarActivo;

    res.json({
      ok: true,
      estado: estadoNorm,
      detalle,
      vinculaciones,
      actas_dotacion,
      examenes_historial,
      permisosVer: mapaVer,
      permisosEditar: mapaEditar,
      permisosNominaActivos
    });
  } catch (err) {
    console.error('[talenthub] GET /api/sociodemografica/detalle/:identificacion:', err);
    res.status(500).json({ error: err.message });
  }
});

// 6.2.2 POST /api/sociodemografica/condicion-contrato
// Cambia la Condición de la vinculación (En Proceso ↔ Contratado). Solo los roles de
// "Puede cambiar la Condicion de contrato del trabajador" y dentro de sus operaciones.
router.post('/api/sociodemografica/condicion-contrato', async (req, res) => {
  try {
    const { usuario, id_vinculacion, condicion } = req.body || {};

    const acceso = await computarAccesoTalenthub(usuario, 'Sociodemografica');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado para modificar Sociodemográfica.' });
    }
    const permisos = await obtenerPermisosSociodemografica(acceso.rol);
    if (!permisos.puedeCambiarCondicion) {
      return res.status(403).json({ error: `Su rol (${acceso.rol}) no tiene permiso para cambiar la Condición del contrato.` });
    }

    const nuevaCondicion = CONDICIONES_VINCULACION.find(c => normTokenSocio(c) === normTokenSocio(condicion));
    if (!nuevaCondicion) {
      return res.status(400).json({ error: 'Condición no válida. Use "En Proceso" o "Contratado".' });
    }
    if (!id_vinculacion) {
      return res.status(400).json({ error: 'Vinculación requerida.' });
    }

    const [exist] = await pool.execute(
      'SELECT `Id Vinculación`, `Identificación`, `Operación` FROM `Maestro_Vinculación` WHERE `Id Vinculación` = ? LIMIT 1',
      [String(id_vinculacion)]
    );
    if (!exist.length) return res.status(404).json({ error: 'Registro de vinculación no encontrado.' });
    if (!acceso.sinFiltro && !acceso.operacionesFiltro.includes(exist[0]['Operación'])) {
      return res.status(403).json({ error: 'No tiene alcance sobre la operación de este registro.' });
    }

    const usuarioAuditoria = `${acceso.usuarioNombre} - ${acceso.usuarioId}`;
    await auditoria.editarFila(auditoria.contexto(req, acceso), {
      modulo: 'talenthub', seccion: 'Sociodemográfica - Condición', tabla: 'Maestro_Vinculación', llave: 'Id Vinculación',
      registroId: exist[0]['Id Vinculación'], referencia: exist[0]['Identificación'], ignorar: AUDIT_IGNORAR_TRABAJADOR,
    }, (conn) => conn.execute(
      `UPDATE \`Maestro_Vinculación\`
       SET Condicion = ?,
           usuarioactualiza = ?,
           \`Fecha Actualización\` = CONVERT_TZ(NOW(), 'SYSTEM', '-05:00')
       WHERE \`Id Vinculación\` = ?`,
      [nuevaCondicion, usuarioAuditoria, exist[0]['Id Vinculación']]
    ));

    return res.json({ ok: true, condicion: nuevaCondicion, mensaje: `Condición actualizada a "${nuevaCondicion}".` });
  } catch (err) {
    console.error('[talenthub] POST /api/sociodemografica/condicion-contrato:', err);
    res.status(500).json({ error: err.message });
  }
});

// 6.3 PUT /api/sociodemografica/:opcion/:id
router.put('/api/sociodemografica/:opcion/:id', async (req, res) => {
  try {
    const { opcion, id } = req.params;
    const { usuario, estadoVista = 'Activo', datos = {} } = req.body;

    const acceso = await computarAccesoTalenthub(usuario, 'Sociodemografica');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado para modificar Sociodemográfica.' });
    }

    const opcionKey = OPCIONES_SOCIODEMOGRAFICA.some(o => o.key === opcion) ? opcion : null;
    if (!opcionKey) {
      return res.status(400).json({ error: 'Opción de Sociodemográfica no válida.' });
    }

    const estadoNorm = String(estadoVista).toLowerCase() === 'retirado' ? 'Retirado' : 'Activo';
    const permisos = await obtenerPermisosSociodemografica(acceso.rol);
    const mapaEditar = estadoNorm === 'Retirado' ? permisos.editarRetirado : permisos.editarActivo;
    if (!mapaEditar[opcionKey]) {
      return res.status(403).json({ error: `Su rol (${acceso.rol}) no tiene permiso para editar en ${opcionKey} (${estadoNorm}).` });
    }

    const usuarioAuditoria = `${acceso.usuarioNombre} - ${acceso.usuarioId}`;
    const ctxAuditoria = auditoria.contexto(req, acceso);
    const auditarFila = (tabla, llave, registroId, referencia, seccion, actualizar) => auditoria.editarFila(ctxAuditoria, {
      modulo: 'talenthub', seccion: `Sociodemográfica - ${seccion}`, tabla, llave, registroId, referencia,
      ignorar: AUDIT_IGNORAR_TRABAJADOR,
    }, actualizar);
    const limpiarFecha = (val) => (val && String(val).trim() ? String(val).trim().slice(0, 10) : null);
    const limpiarTexto = (val) => (val !== undefined && val !== null && String(val).trim() !== '' ? String(val).trim() : null);

    if (opcionKey === 'colaboradores') {
      const [exist] = await pool.execute(
        "SELECT `Id Vinculación`, `Identificación`, `Operación`, DATE_FORMAT(`Fecha de Ingreso`, '%Y-%m-%d') AS fi, DATE_FORMAT(`Fecha de Retiro`, '%Y-%m-%d') AS fr FROM `Maestro_Vinculación` WHERE `Id Vinculación` = ? OR (`Identificación` = ? AND Estado = ?) ORDER BY `Fecha de Ingreso` DESC, `Fecha Actualización` DESC LIMIT 1", [id, id, estadoNorm]
      );
      if (!exist.length) return res.status(404).json({ error: 'Registro de vinculación no encontrado.' });
      if (!acceso.sinFiltro && !acceso.operacionesFiltro.includes(exist[0]['Operación'])) {
        return res.status(403).json({ error: 'No tiene alcance sobre la operación de este registro.' });
      }

      const nuevaRegional = limpiarTexto(datos.regional);
      const nuevaOperacion = limpiarTexto(datos.operacion);
      const nuevoEstado = limpiarTexto(datos.estado) === 'Retirado' ? 'Retirado' : 'Activo';
      const nuevoCargo = limpiarTexto(datos.cargo);
      const nuevaArea = datos.area_id ? parseInt(datos.area_id, 10) || null : null;
      const nuevaFechaIngreso = limpiarFecha(datos.fecha_ingreso);
      const nuevaFechaRetiro = limpiarFecha(datos.fecha_retiro);
      const nuevoTipoContrato = limpiarTexto(datos.tipo_contrato);
      const nuevoGrupoNomina = limpiarTexto(datos.grupo_nomina);
      const nuevoSalario = (datos.salario !== undefined && datos.salario !== null && String(datos.salario).trim() !== '')
        ? parseInt(String(datos.salario).replace(/[^0-9]/g, ''), 10) || null
        : null;
      const nuevoAuxTransporte = limpiarTexto(datos.auxilio_transporte);
      const nuevasObsVinc = limpiarTexto(datos.observaciones_vinculacion);

      await auditarFila('Maestro_Vinculación', 'Id Vinculación', exist[0]['Id Vinculación'], exist[0]['Identificación'], 'Colaboradores', (conn) => conn.execute(
        `UPDATE \`Maestro_Vinculación\`
         SET Regional = ?,
             \`Operación\` = ?,
             Estado = ?,
             Cargo = ?,
             Area = ?,
             \`Fecha de Ingreso\` = ?,
             \`Fecha de Retiro\` = ?,
             \`Tipo de Contrato\` = ?,
             \`Grupo Nomina\` = ?,
             Salario = ?,
             \`Auxilio de Transporte\` = ?,
             \`Observaciones Vinculación\` = ?,
             usuarioactualiza = ?,
             \`Fecha Actualización\` = CONVERT_TZ(NOW(), 'SYSTEM', '-05:00')
         WHERE \`Id Vinculación\` = ?`,
        [
          nuevaRegional, nuevaOperacion, nuevoEstado, nuevoCargo, nuevaArea,
          nuevaFechaIngreso, nuevaFechaRetiro, nuevoTipoContrato, nuevoGrupoNomina,
          nuevoSalario, nuevoAuxTransporte, nuevasObsVinc,
          usuarioAuditoria, exist[0]['Id Vinculación']
        ]
      ));
      programarRellenoVinculacion(exist[0]['Id Vinculación'], [exist[0].fi, exist[0].fr]);

      return res.json({ ok: true, mensaje: 'Registro de Colaboradores actualizado correctamente.' });
    }

    if (opcionKey === 'examenes') {
      const [exist] = await pool.execute(
        'SELECT `Id Vinculación`, `Identificación`, `Operación` FROM `Maestro_Examenes` WHERE `Id Vinculación` = ? OR (`Identificación` = ? AND Estado = ?) ORDER BY `Fecha Actualización` DESC LIMIT 1', [id, id, estadoNorm]
      );
      if (!exist.length) {
        // Caso reingreso o colaborador sin fila aún en Maestro_Examenes: la creamos automáticamente
        const [vincBase] = await pool.execute(
          `SELECT v.\`Id Vinculación\` AS id_vinc, v.\`Identificación\` AS ident,
                  COALESCE(NULLIF(TRIM(s.Trabajador), ''), v.Trabajador) AS trabajador,
                  COALESCE(v.\`Operación\`, s.\`Operación\`) AS operacion,
                  COALESCE(v.Estado, s.Estado, ?) AS estado
           FROM \`Maestro_Segmentación\` s
           LEFT JOIN \`Maestro_Vinculación\` v ON v.\`Identificación\` = s.\`Identificación\` AND (v.\`Id Vinculación\` = ? OR v.Estado = ?)
           WHERE s.\`Identificación\` = ? OR v.\`Id Vinculación\` = ?
           ORDER BY v.\`Fecha de Ingreso\` DESC LIMIT 1`,
          [estadoNorm, id, estadoNorm, id, id]
        );
        if (!vincBase.length) return res.status(404).json({ error: 'No se encontró trabajador base para registrar exámenes.' });
        const vb = vincBase[0];
        await pool.execute(
          `INSERT INTO \`Maestro_Examenes\`
           (\`Id Vinculación\`, Trabajador, \`Identificación\`, \`Operación\`, Estado,
            \`Fecha Examen Medico Ingreso\`, \`Fecha Examen Medico Periodico\`, \`Recomendaciones Medicas\`,
            \`Fecha Examen BPM\`, \`Fecha Carnet BPM\`, \`Trabajo en Alturas\`, \`Fecha Curso de Alturas\`,
            \`Fecha Psicosesometrico\`, \`Estudio de Seguridad\`, \`Observaciones Examenes\`,
            Usuario, usuarioactualiza, \`Fecha Actualización\`)
           VALUES (UUID(), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CONVERT_TZ(NOW(), 'SYSTEM', '-05:00'))`,
          [
            vb.trabajador || vb.ident,
            vb.ident,
            vb.operacion || null,
            vb.estado || estadoNorm,
            limpiarFecha(datos.fecha_examen_ingreso),
            limpiarFecha(datos.fecha_examen_periodico),
            limpiarTexto(datos.recomendaciones_medicas),
            limpiarFecha(datos.fecha_examen_bpm),
            limpiarFecha(datos.fecha_carnet_bpm),
            limpiarTexto(datos.trabajo_alturas),
            limpiarFecha(datos.fecha_curso_alturas),
            limpiarFecha(datos.fecha_psicosensometrico),
            limpiarTexto(datos.estudio_seguridad),
            limpiarTexto(datos.observaciones_examenes),
            usuarioAuditoria,
            usuarioAuditoria
          ]
        );
        return res.json({ ok: true, mensaje: 'Registro de Exámenes creado y actualizado correctamente.' });
      }

      await auditarFila('Maestro_Examenes', 'Id Vinculación', exist[0]['Id Vinculación'], exist[0]['Identificación'], 'Exámenes', (conn) => conn.execute(
        `UPDATE \`Maestro_Examenes\`
         SET \`Fecha Examen Medico Ingreso\` = ?,
             \`Fecha Examen Medico Periodico\` = ?,
             \`Recomendaciones Medicas\` = ?,
             \`Fecha Examen BPM\` = ?,
             \`Fecha Carnet BPM\` = ?,
             \`Trabajo en Alturas\` = ?,
             \`Fecha Curso de Alturas\` = ?,
             \`Fecha Psicosesometrico\` = ?,
             \`Estudio de Seguridad\` = ?,
             \`Observaciones Examenes\` = ?,
             usuarioactualiza = ?,
             \`Fecha Actualización\` = CONVERT_TZ(NOW(), 'SYSTEM', '-05:00')
         WHERE \`Id Vinculación\` = ?`,
        [
          limpiarFecha(datos.fecha_examen_ingreso),
          limpiarFecha(datos.fecha_examen_periodico),
          limpiarTexto(datos.recomendaciones_medicas),
          limpiarFecha(datos.fecha_examen_bpm),
          limpiarFecha(datos.fecha_carnet_bpm),
          limpiarTexto(datos.trabajo_alturas),
          limpiarFecha(datos.fecha_curso_alturas),
          limpiarFecha(datos.fecha_psicosensometrico),
          limpiarTexto(datos.estudio_seguridad),
          limpiarTexto(datos.observaciones_examenes), usuarioAuditoria, exist[0]['Id Vinculación']
        ]
      ));

      return res.json({ ok: true, mensaje: 'Registro de Exámenes actualizado correctamente.' });
    }

    // Opciones de Maestro_Segmentación (id = Identificación)
    const [existSeg] = await pool.execute(
      'SELECT `Identificación`, `Operación` FROM `Maestro_Segmentación` WHERE `Identificación` = ? LIMIT 1',
      [id]
    );
    if (!existSeg.length) {
      return res.status(404).json({ error: 'Registro en Maestro_Segmentación no encontrado.' });
    }

    if (opcionKey === 'datos_generales') {
      const tipoDoc = limpiarTexto(datos.tipo_documento);
      let codTipoDoc = null;
      if (tipoDoc) {
        const [tdRows] = await pool.execute(
          'SELECT `Cod Identificación` AS cod FROM Config_Tipo_Identificación WHERE `Descripción` = ? LIMIT 1',
          [tipoDoc]
        );
        if (tdRows.length) codTipoDoc = tdRows[0].cod;
      }
      const pNombre = (limpiarTexto(datos.primer_nombre) || '').toUpperCase();
      const sNombre = (limpiarTexto(datos.segundo_nombre) || '').toUpperCase() || null;
      const pApellido = (limpiarTexto(datos.primer_apellido) || '').toUpperCase();
      const sApellido = (limpiarTexto(datos.segundo_apellido) || '').toUpperCase() || null;
      const genero = limpiarTexto(datos.genero);
      const fechaNac = limpiarFecha(datos.fecha_nacimiento);
      const rh = limpiarTexto(datos.rh);
      const fechaExp = limpiarFecha(datos.fecha_expedicion);

      const nombreCompleto = [pNombre, sNombre, pApellido, sApellido].filter(Boolean).join(' ');
      const trabajadorStr = `${id} ** ${nombreCompleto}`;

      await auditarFila('Maestro_Segmentación', 'Identificación', id, id, 'Datos generales', (conn) => conn.execute(
        `UPDATE \`Maestro_Segmentación\`
         SET \`Tipo de Documento\` = ?,
             \`Cod. Tipo Doc\` = COALESCE(?, \`Cod. Tipo Doc\`),
             \`Primer Nombre\` = ?,
             \`Segundo Nombre\` = ?,
             \`Primer Apellido\` = ?,
             \`Segundo Apellido\` = ?,
             Trabajador = ?,
             \`Género\` = ?,
             \`Fecha Nacimiento\` = ?,
             RH = ?,
             \`Fecha Expedición\` = ?,
             usuarioactualiza = ?,
             \`Fecha de Actualización\` = CONVERT_TZ(NOW(), 'SYSTEM', '-05:00')
         WHERE \`Identificación\` = ?`,
        [tipoDoc, codTipoDoc, pNombre || null, sNombre, pApellido || null, sApellido, trabajadorStr, genero, fechaNac, rh, fechaExp, usuarioAuditoria, id]
      ));

      // Sincronizar también en Maestro_Vinculación y Maestro_Examenes mientras persista la columna Trabajador
      await Promise.all([
        pool.execute('UPDATE `Maestro_Vinculación` SET Trabajador = ? WHERE `Identificación` = ?', [trabajadorStr, id]).catch(() => {}),
        pool.execute('UPDATE `Maestro_Examenes` SET Trabajador = ? WHERE `Identificación` = ?', [trabajadorStr, id]).catch(() => {})
      ]);

      return res.json({ ok: true, mensaje: 'Datos Generales actualizados correctamente.' });
    }

    if (opcionKey === 'info_personal') {
      await auditarFila('Maestro_Segmentación', 'Identificación', id, id, 'Información personal', (conn) => conn.execute(
        `UPDATE \`Maestro_Segmentación\`
         SET \`Estado Civil\` = ?,
             Celular = ?,
             Email = ?,
             \`Departamento Residencia\` = ?,
             \`Ciudad de Residencia\` = ?,
             \`Dirección de Residencia\` = ?,
             \`Grado Escolaridad\` = ?,
             \`Nombre Contacto de Emergencia\` = ?,
             \`Telefono Contacto de Emergencia\` = ?,
             usuarioactualiza = ?,
             \`Fecha de Actualización\` = CONVERT_TZ(NOW(), 'SYSTEM', '-05:00')
         WHERE \`Identificación\` = ?`,
        [
          limpiarTexto(datos.estado_civil),
          limpiarTexto(datos.celular),
          limpiarTexto(datos.email),
          limpiarTexto(datos.departamento_residencia),
          limpiarTexto(datos.ciudad_residencia),
          limpiarTexto(datos.direccion_residencia),
          limpiarTexto(datos.grado_escolaridad),
          limpiarTexto(datos.nombre_contacto_emergencia),
          limpiarTexto(datos.telefono_contacto_emergencia),
          usuarioAuditoria,
          id
        ]
      ));
      return res.json({ ok: true, mensaje: 'Información Personal actualizada correctamente.' });
    }

    if (opcionKey === 'dotacion') {
      await auditarFila('Maestro_Segmentación', 'Identificación', id, id, 'Dotación', (conn) => conn.execute(
        `UPDATE \`Maestro_Segmentación\`
         SET Camiseta = ?,
             Numero = ?,
             Pantalon = ?,
             Botas = ?,
             Fecha_Ultima_Entrega = ?,
             \`Observaciones dotacion\` = ?,
             usuarioactualiza = ?,
             \`Fecha de Actualización\` = CONVERT_TZ(NOW(), 'SYSTEM', '-05:00')
         WHERE \`Identificación\` = ?`,
        [
          limpiarTexto(datos.camiseta),
          limpiarTexto(datos.numero_buzo),
          limpiarTexto(datos.pantalon),
          limpiarTexto(datos.botas),
          limpiarFecha(datos.fecha_ultima_entrega),
          limpiarTexto(datos.observaciones_dotacion),
          usuarioAuditoria,
          id
        ]
      ));
      return res.json({ ok: true, mensaje: 'Dotación actualizada correctamente.' });
    }

    if (opcionKey === 'info_bancaria') {
      await auditarFila('Maestro_Segmentación', 'Identificación', id, id, 'Información bancaria', (conn) => conn.execute(
        `UPDATE \`Maestro_Segmentación\`
         SET Banco = ?,
             \`N° Cuenta Bancaria\` = ?,
             usuarioactualiza = ?,
             \`Fecha de Actualización\` = CONVERT_TZ(NOW(), 'SYSTEM', '-05:00')
         WHERE \`Identificación\` = ?`,
        [
          limpiarTexto(datos.banco),
          limpiarTexto(datos.cuenta_bancaria),
          usuarioAuditoria,
          id
        ]
      ));
      return res.json({ ok: true, mensaje: 'Información Bancaria actualizada correctamente.' });
    }

    if (opcionKey === 'seguridad_social') {
      await auditarFila('Maestro_Segmentación', 'Identificación', id, id, 'Seguridad social', (conn) => conn.execute(
        `UPDATE \`Maestro_Segmentación\`
         SET EPS = ?,
             \`Radicacion EPS\` = ?,
             \`Tipo afiliado\` = ?,
             \`Pensión\` = ?,
             \`Radicacion AFP\` = ?,
             \`Cesantías\` = ?,
             \`Caja de Compensación\` = ?,
             \`Radicacion CCF\` = ?,
             ARL = ?,
             \`Riesgo ARL\` = ?,
             usuarioactualiza = ?,
             \`Fecha de Actualización\` = CONVERT_TZ(NOW(), 'SYSTEM', '-05:00')
         WHERE \`Identificación\` = ?`,
        [
          limpiarTexto(datos.eps),
          limpiarFecha(datos.radicacion_eps),
          limpiarTexto(datos.tipo_afiliado),
          limpiarTexto(datos.pension),
          limpiarFecha(datos.radicacion_afp),
          limpiarTexto(datos.cesantias),
          limpiarTexto(datos.caja_compensacion),
          limpiarFecha(datos.radicacion_ccf),
          limpiarTexto(datos.arl),
          limpiarTexto(datos.riesgo_arl),
          usuarioAuditoria,
          id
        ]
      ));
      return res.json({ ok: true, mensaje: 'Seguridad Social actualizada correctamente.' });
    }

    return res.status(400).json({ error: 'Opción no soportada.' });
  } catch (err) {
    console.error('[talenthub] PUT /api/sociodemografica/:opcion/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// 6.4 POST /api/sociodemografica/subir-documento
// Permite subir directamente un soporte (Doc Banco=10, Doc EPS=15, Doc AFP=14, Doc CCF=12, Doc ARL=6)
// desde el detalle del trabajador en Sociodemográfica, guardándolo en GCS y Maestro_docTrabajador.
router.post('/api/sociodemografica/subir-documento', uploadFotoPerfil.single('documento'), async (req, res) => {
  try {
    const { usuario, identificacion, tipo_documento_id, estadoVista = 'Activo', observaciones = '' } = req.body;
    if (!usuario || !identificacion || !tipo_documento_id || !req.file) {
      return res.status(400).json({ error: 'Faltan parámetros o el archivo del soporte.' });
    }

    const acceso = await computarAccesoTalenthub(usuario, 'Sociodemografica');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado para cargar soportes en Sociodemográfica.' });
    }

    const tipoIdStr = String(tipo_documento_id).trim();
    const tabRequerida = tipoIdStr === '10' ? 'info_bancaria' : 'seguridad_social';
    const estadoNorm = String(estadoVista).toLowerCase() === 'retirado' ? 'Retirado' : 'Activo';
    const permisos = await obtenerPermisosSociodemografica(acceso.rol);
    const mapaEditar = estadoNorm === 'Retirado' ? permisos.editarRetirado : permisos.editarActivo;
    if (!mapaEditar[tabRequerida]) {
      return res.status(403).json({ error: `Su rol (${acceso.rol}) no tiene permiso para subir soportes en esta sección (${estadoNorm}).` });
    }

    const docConfig = await obtenerTipoDocumentoConfig(pool, tipoIdStr);
    if (!docConfig) {
      return res.status(400).json({ error: 'Tipo de documento no configurado en Config_Doc_Trabajador.' });
    }

    const vinculacion = await obtenerVinculacionReciente(pool, String(identificacion).trim());
    if (!vinculacion) {
      return res.status(400).json({ error: 'El trabajador no tiene vinculación registrada para asociar el soporte.' });
    }

    const fileUrl = await subirArchivoCloudDocs(
      String(identificacion).trim(),
      docConfig.Prefijo,
      req.file.buffer,
      req.file.originalname,
      req.file.mimetype
    );

    await registrarDocTrabajador(pool, {
      identificacion: String(identificacion).trim(),
      tipoDocumentoId: tipoIdStr,
      prefijo: docConfig.Prefijo,
      regional: vinculacion.Regional,
      operacion: vinculacion['Operación'] || vinculacion.Operación,
      estado: vinculacion.Estado || estadoNorm,
      fechaIngreso: vinculacion.FechaIngreso,
      usuario: acceso.usuarioNombre,
      observaciones: observaciones || 'Cargado desde Sociodemográfica',
      url: fileUrl,
    });

    res.json({
      ok: true,
      url: fileUrl,
      mensaje: `Soporte (${docConfig.Documento || docConfig.Prefijo}) cargado exitosamente.`
    });
  } catch (err) {
    console.error('[talenthub] POST /api/sociodemografica/subir-documento:', err);
    res.status(500).json({ error: err.message });
  }
});

// 6.5 GET /api/sociodemografica/reporte
// Descarga en Excel (.xlsx) o CSV (.csv) la vista actual o la Sábana Sociodemográfica Completa
// respetando los permisos del rol en Config_Parametros y los filtros activos.
router.get('/api/sociodemografica/reporte', async (req, res) => {
  try {
    const {
      usuario,
      estado = 'Activo',
      opcion = 'colaboradores',
      alcance = 'vista_actual',
      formato = 'xlsx',
      q = '',
      regional = '',
      operacion = '',
      cargo = '',
      area = ''
    } = req.query;

    const acceso = await computarAccesoTalenthub(usuario, 'Sociodemografica');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado para descargar reportes de Sociodemográfica.' });
    }

    const permisos = await obtenerPermisosSociodemografica(acceso.rol);
    const estadoNorm = (String(estado).toLowerCase() === 'retirado' && permisos.puedeVerRetirados) ? 'Retirado' : 'Activo';
    const mapaVer = estadoNorm === 'Retirado' ? permisos.verRetirado : permisos.verActivo;

    if (!acceso.sinFiltro && (!acceso.operacionesFiltro || acceso.operacionesFiltro.length === 0)) {
      return res.status(400).json({ error: 'Su usuario no tiene operaciones asignadas para generar el reporte.' });
    }

    const conds = ['s.Estado = ?'];
    const params = [estadoNorm, estadoNorm, estadoNorm];
    if (!acceso.sinFiltro) {
      const ph = acceso.operacionesFiltro.map(() => '?').join(',');
      conds.push(`COALESCE(v.\`Operación\`, s.\`Operación\`) IN (${ph})`);
      params.push(...acceso.operacionesFiltro);
    }

    const subqueryVinc = `
      SELECT id_vinc, \`Identificación\`, Regional, \`Operación\`, Cargo, Area,
             \`Fecha de Ingreso\`, \`Fecha de Retiro\`, Estado, usuario_actualiza_vinc, fecha_actualizacion_vinc
      FROM (
        SELECT \`Id Vinculación\` AS id_vinc, \`Identificación\`, Regional, \`Operación\`, Cargo, Area,
               \`Fecha de Ingreso\`, \`Fecha de Retiro\`, Estado,
               COALESCE(usuarioactualiza, Usuario) AS usuario_actualiza_vinc,
               \`Fecha Actualización\` AS fecha_actualizacion_vinc,
               ROW_NUMBER() OVER (
                 PARTITION BY \`Identificación\`
                 ORDER BY \`Fecha de Ingreso\` DESC, \`Fecha Actualización\` DESC, \`Id Vinculación\` DESC
               ) AS rn
        FROM \`Maestro_Vinculación\`
        WHERE Estado = ?
      ) t
      WHERE t.rn = 1
    `;

    const subqueryExam = `
      SELECT \`Identificación\`,
             \`Fecha Examen Medico Ingreso\` AS fecha_examen_ingreso,
             \`Fecha Examen Medico Periodico\` AS fecha_examen_periodico,
             \`Recomendaciones Medicas\` AS recomendaciones_medicas,
             \`Fecha Examen BPM\` AS fecha_examen_bpm,
             \`Fecha Carnet BPM\` AS fecha_carnet_bpm,
             \`Trabajo en Alturas\` AS trabajo_alturas,
             \`Fecha Curso de Alturas\` AS fecha_curso_alturas,
             \`Fecha Psicosesometrico\` AS fecha_psicosensometrico,
             \`Estudio de Seguridad\` AS estudio_seguridad,
             \`Observaciones Examenes\` AS observaciones_examenes,
             COALESCE(usuarioactualiza, Usuario) AS usuario_actualiza_exam,
             \`Fecha Actualización\` AS fecha_actualizacion_exam
      FROM (
        SELECT me.*,
               ROW_NUMBER() OVER (
                 PARTITION BY me.\`Identificación\`
                 ORDER BY me.\`Fecha Actualización\` DESC, me.\`Id Vinculación\` DESC
               ) AS rn
        FROM \`Maestro_Examenes\` me
        WHERE me.Estado = ?
      ) te
      WHERE te.rn = 1
    `;

    const sql = `
      SELECT
        s.\`Identificación\` AS identificacion,
        COALESCE(v.Regional, mo.REGIONAL) AS regional,
        COALESCE(v.\`Operación\`, s.\`Operación\`) AS operacion,
        mo.\`CODIGO CO SIESA\` AS cod_operacion,
        s.Trabajador AS trabajador,
        COALESCE(v.Estado, s.Estado) AS estado,
        v.Cargo AS cargo,
        ca.AREA AS area,
        s.\`Centro de costos\` AS centro_costos,
        ${SQL_CONTRATO_FIRMADO} AS contrato_firmado,
        v.\`Fecha de Ingreso\` AS fecha_ingreso,
        v.\`Fecha de Retiro\` AS fecha_retiro,
        s.\`Tipo de Documento\` AS tipo_documento,
        s.\`Primer Nombre\` AS primer_nombre,
        s.\`Segundo Nombre\` AS segundo_nombre,
        s.\`Primer Apellido\` AS primer_apellido,
        s.\`Segundo Apellido\` AS segundo_apellido,
        s.\`Género\` AS genero,
        s.\`Fecha Nacimiento\` AS fecha_nacimiento,
        s.\`Estado Civil\` AS estado_civil,
        s.Celular AS celular,
        s.Email AS email,
        s.\`Ciudad de Residencia\` AS ciudad_residencia,
        s.\`Dirección de Residencia\` AS direccion_residencia,
        s.Camiseta AS camiseta,
        s.Numero AS numero_buzo,
        s.Pantalon AS pantalon,
        s.Botas AS botas,
        s.Fecha_Ultima_Entrega AS fecha_ultima_entrega,
        s.\`Observaciones dotacion\` AS observaciones_dotacion,
        s.Banco AS banco,
        s.\`N° Cuenta Bancaria\` AS cuenta_bancaria,
        s.EPS AS eps,
        s.\`Radicacion EPS\` AS radicacion_eps,
        s.\`Pensión\` AS pension,
        s.\`Radicacion AFP\` AS radicacion_afp,
        s.\`Cesantías\` AS cesantias,
        s.\`Caja de Compensación\` AS caja_compensacion,
        s.\`Radicacion CCF\` AS radicacion_ccf,
        s.ARL AS arl,
        s.\`Riesgo ARL\` AS riesgo_arl,
        ex.fecha_examen_ingreso,
        ex.fecha_examen_periodico,
        ex.recomendaciones_medicas,
        ex.fecha_examen_bpm,
        ex.fecha_carnet_bpm,
        ex.trabajo_alturas,
        ex.fecha_curso_alturas,
        ex.fecha_psicosensometrico,
        ex.estudio_seguridad,
        ex.observaciones_examenes,
        COALESCE(s.usuarioactualiza, s.Usuario) AS usuario_actualiza,
        s.\`Fecha de Actualización\` AS fecha_actualizacion
      FROM \`Maestro_Segmentación\` s
      LEFT JOIN (${subqueryVinc}) v ON v.\`Identificación\` = s.\`Identificación\`
      LEFT JOIN Config_Area ca ON ca.ID = v.Area
      LEFT JOIN Maestro_Operaciones mo ON mo.\`OPERACIÓN\` = COALESCE(v.\`Operación\`, s.\`Operación\`)
      LEFT JOIN (${subqueryExam}) ex ON ex.\`Identificación\` = s.\`Identificación\`
      WHERE ${conds.join(' AND ')}
      ORDER BY v.\`Fecha de Ingreso\` DESC, s.\`Fecha de Actualización\` DESC
    `;

    const [rawRows] = await pool.execute(sql, params);

    // Consultar URLs de soportes bancarios y seguridad social
    const docsPorIdent = new Map();
    if (rawRows.length > 0 && (mapaVer.info_bancaria || mapaVer.seguridad_social)) {
      const [docRows] = await pool.execute(
        `SELECT identificacion, tipo_doc, url
         FROM (
           SELECT mdt.\`Identificación\` AS identificacion,
                  mdt.TipoDocumento AS tipo_doc,
                  mdt.Url AS url,
                  ROW_NUMBER() OVER (
                    PARTITION BY mdt.\`Identificación\`, mdt.TipoDocumento
                    ORDER BY mdt.FechaRegistro DESC, mdt.id DESC
                  ) AS rn
           FROM Maestro_docTrabajador mdt
           INNER JOIN \`Maestro_Segmentación\` s ON s.\`Identificación\` = mdt.\`Identificación\`
           WHERE s.Estado = ? AND mdt.TipoDocumento IN ('10', '15', '14', '12', '6')
             AND mdt.Url IS NOT NULL AND mdt.Url != ''
         ) dt
         WHERE dt.rn = 1`,
        [estadoNorm]
      );
      for (const d of docRows) {
        docsPorIdent.set(`${d.identificacion}_${d.tipo_doc}`, d.url);
      }
    }

    const qNorm = normTokenSocio(q);
    const filasFiltradas = rawRows
      .map(item => {
        const fnac = formatearFechaYMD(item.fecha_nacimiento);
        return {
          identificacion: item.identificacion || '',
          regional: item.regional || '',
          operacion: item.operacion || '',
          cod_operacion: (item.cod_operacion !== null && item.cod_operacion !== undefined) ? String(item.cod_operacion) : '',
          trabajador: item.trabajador || '',
          estado: item.estado || estadoNorm,
          cargo: item.cargo || '',
          area: item.area || '',
          centro_costos: item.centro_costos ?? '',
          contrato_firmado: item.contrato_firmado ? 'Sí' : 'No',
          fecha_ingreso: formatearFechaYMD(item.fecha_ingreso),
          fecha_retiro: formatearFechaYMD(item.fecha_retiro),
          tipo_documento: item.tipo_documento || '',
          primer_nombre: item.primer_nombre || '',
          segundo_nombre: item.segundo_nombre || '',
          primer_apellido: item.primer_apellido || '',
          segundo_apellido: item.segundo_apellido || '',
          genero: item.genero || '',
          fecha_nacimiento: fnac,
          edad: calcularEdadAnios(fnac) ?? '',
          estado_civil: item.estado_civil || '',
          celular: item.celular || '',
          email: item.email || '',
          ciudad_residencia: item.ciudad_residencia || '',
          direccion_residencia: item.direccion_residencia || '',
          camiseta: item.camiseta || '',
          numero_buzo: item.numero_buzo || '',
          pantalon: item.pantalon || '',
          botas: item.botas || '',
          fecha_ultima_entrega: formatearFechaYMD(item.fecha_ultima_entrega),
          observaciones_dotacion: item.observaciones_dotacion || '',
          banco: item.banco || '',
          cuenta_bancaria: item.cuenta_bancaria || '',
          doc_banco: docsPorIdent.get(`${item.identificacion}_10`) || '',
          eps: item.eps || '',
          radicacion_eps: formatearFechaYMD(item.radicacion_eps),
          doc_eps: docsPorIdent.get(`${item.identificacion}_15`) || '',
          pension: item.pension || '',
          radicacion_afp: formatearFechaYMD(item.radicacion_afp),
          doc_afp: docsPorIdent.get(`${item.identificacion}_14`) || '',
          cesantias: item.cesantias || '',
          caja_compensacion: item.caja_compensacion || '',
          radicacion_ccf: formatearFechaYMD(item.radicacion_ccf),
          doc_ccf: docsPorIdent.get(`${item.identificacion}_12`) || '',
          arl: item.arl || '',
          riesgo_arl: item.riesgo_arl || '',
          doc_arl: docsPorIdent.get(`${item.identificacion}_6`) || '',
          fecha_examen_ingreso: formatearFechaYMD(item.fecha_examen_ingreso),
          fecha_examen_periodico: formatearFechaYMD(item.fecha_examen_periodico),
          recomendaciones_medicas: item.recomendaciones_medicas || '',
          fecha_examen_bpm: formatearFechaYMD(item.fecha_examen_bpm),
          fecha_carnet_bpm: formatearFechaYMD(item.fecha_carnet_bpm),
          trabajo_alturas: item.trabajo_alturas || '',
          fecha_curso_alturas: formatearFechaYMD(item.fecha_curso_alturas),
          fecha_psicosensometrico: formatearFechaYMD(item.fecha_psicosensometrico),
          estudio_seguridad: item.estudio_seguridad || '',
          observaciones_examenes: item.observaciones_examenes || '',
          usuario_actualiza: item.usuario_actualiza || '',
          fecha_actualizacion: item.fecha_actualizacion ? new Date(item.fecha_actualizacion).toISOString().replace('T', ' ').slice(0, 16) : ''
        };
      })
      .filter(row => {
        if (qNorm) {
          const texto = normTokenSocio(`${row.identificacion} ${row.trabajador} ${row.cargo} ${row.operacion} ${row.regional} ${row.email} ${row.celular}`);
          if (!texto.includes(qNorm)) return false;
        }
        if (regional && row.regional !== regional) return false;
        if (operacion && row.operacion !== operacion) return false;
        if (cargo && row.cargo !== cargo) return false;
        if (area && row.area !== area) return false;
        return true;
      });

    const DEFINICION_COLUMNAS_POR_OPCION = {
      colaboradores: [
        { key: 'trabajador', header: 'Trabajador', width: 36 },
        { key: 'estado', header: 'Estado', width: 12 },
        { key: 'cargo', header: 'Cargo', width: 26 },
        { key: 'regional', header: 'Regional', width: 18 },
        { key: 'operacion', header: 'Operación', width: 22 },
        { key: 'cod_operacion', header: 'COD. OPERACIÓN', width: 16 },
        { key: 'area', header: 'Área', width: 20 },
        { key: 'centro_costos', header: 'Centro de costos', width: 22 },
        { key: 'fecha_ingreso', header: 'Fecha de Ingreso', width: 16 },
        { key: 'fecha_retiro', header: 'Fecha de Retiro', width: 16 },
        { key: 'contrato_firmado', header: 'Contrato firmado', width: 18 }
      ],
      datos_generales: [
        { key: 'identificacion', header: 'Identificación', width: 16 },
        { key: 'regional', header: 'Regional', width: 18 },
        { key: 'operacion', header: 'Operación', width: 22 },
        { key: 'trabajador', header: 'Trabajador', width: 36 },
        { key: 'tipo_documento', header: 'Tipo de Documento', width: 22 },
        { key: 'primer_nombre', header: 'Primer Nombre', width: 18 },
        { key: 'segundo_nombre', header: 'Segundo Nombre', width: 18 },
        { key: 'primer_apellido', header: 'Primer Apellido', width: 18 },
        { key: 'segundo_apellido', header: 'Segundo Apellido', width: 18 },
        { key: 'genero', header: 'Género', width: 10 },
        { key: 'fecha_nacimiento', header: 'Fecha Nacimiento', width: 16 },
        { key: 'edad', header: 'Edad', width: 10 },
        { key: 'usuario_actualiza', header: 'Usuario Actualiza', width: 24 },
        { key: 'fecha_actualizacion', header: 'Fecha de Actualización', width: 20 }
      ],
      info_personal: [
        { key: 'identificacion', header: 'Identificación', width: 16 },
        { key: 'regional', header: 'Regional', width: 18 },
        { key: 'operacion', header: 'Operación', width: 22 },
        { key: 'trabajador', header: 'Trabajador', width: 36 },
        { key: 'estado_civil', header: 'Estado Civil', width: 16 },
        { key: 'celular', header: 'Celular', width: 16 },
        { key: 'email', header: 'Email', width: 28 },
        { key: 'ciudad_residencia', header: 'Ciudad de Residencia', width: 22 },
        { key: 'direccion_residencia', header: 'Dirección de Residencia', width: 32 },
        { key: 'usuario_actualiza', header: 'Usuario Actualiza', width: 24 },
        { key: 'fecha_actualizacion', header: 'Fecha de Actualización', width: 20 }
      ],
      dotacion: [
        { key: 'identificacion', header: 'Identificación', width: 16 },
        { key: 'regional', header: 'Regional', width: 18 },
        { key: 'operacion', header: 'Operación', width: 22 },
        { key: 'trabajador', header: 'Trabajador', width: 36 },
        { key: 'cargo', header: 'Cargo', width: 26 },
        { key: 'fecha_ingreso', header: 'Fecha de Ingreso', width: 16 },
        { key: 'fecha_retiro', header: 'Fecha de Retiro', width: 16 },
        { key: 'camiseta', header: 'Camiseta', width: 12 },
        { key: 'numero_buzo', header: 'Numero Buzo', width: 14 },
        { key: 'pantalon', header: 'Pantalon', width: 12 },
        { key: 'botas', header: 'Botas', width: 12 },
        { key: 'fecha_ultima_entrega', header: 'Fecha Ultima Entrega', width: 18 },
        { key: 'observaciones_dotacion', header: 'Observaciones Dotación', width: 30 },
        { key: 'usuario_actualiza', header: 'Usuario Actualiza', width: 24 },
        { key: 'fecha_actualizacion', header: 'Fecha de Actualización', width: 20 }
      ],
      info_bancaria: [
        { key: 'identificacion', header: 'Identificación', width: 16 },
        { key: 'regional', header: 'Regional', width: 18 },
        { key: 'operacion', header: 'Operación', width: 22 },
        { key: 'trabajador', header: 'Trabajador', width: 36 },
        { key: 'cargo', header: 'Cargo', width: 26 },
        { key: 'fecha_ingreso', header: 'Fecha de Ingreso', width: 16 },
        { key: 'fecha_retiro', header: 'Fecha de Retiro', width: 16 },
        { key: 'banco', header: 'Banco', width: 22 },
        { key: 'cuenta_bancaria', header: 'N° Cuenta Bancaria', width: 22 },
        { key: 'doc_banco', header: 'Doc Banco (URL)', width: 36 },
        { key: 'usuario_actualiza', header: 'Usuario Actualiza', width: 24 },
        { key: 'fecha_actualizacion', header: 'Fecha de Actualización', width: 20 }
      ],
      seguridad_social: [
        { key: 'identificacion', header: 'Identificación', width: 16 },
        { key: 'regional', header: 'Regional', width: 18 },
        { key: 'operacion', header: 'Operación', width: 22 },
        { key: 'trabajador', header: 'Trabajador', width: 36 },
        { key: 'cargo', header: 'Cargo', width: 26 },
        { key: 'fecha_ingreso', header: 'Fecha de Ingreso', width: 16 },
        { key: 'fecha_retiro', header: 'Fecha de Retiro', width: 16 },
        { key: 'eps', header: 'EPS', width: 20 },
        { key: 'radicacion_eps', header: 'Radicación EPS', width: 16 },
        { key: 'doc_eps', header: 'Doc EPS (URL)', width: 34 },
        { key: 'pension', header: 'Pensión', width: 20 },
        { key: 'radicacion_afp', header: 'Radicación AFP', width: 16 },
        { key: 'doc_afp', header: 'Doc AFP (URL)', width: 34 },
        { key: 'cesantias', header: 'Cesantías', width: 20 },
        { key: 'caja_compensacion', header: 'Caja de Compensación', width: 22 },
        { key: 'radicacion_ccf', header: 'Radicación CCF', width: 16 },
        { key: 'doc_ccf', header: 'Doc CCF (URL)', width: 34 },
        { key: 'arl', header: 'ARL', width: 18 },
        { key: 'riesgo_arl', header: 'Riesgo ARL', width: 12 },
        { key: 'doc_arl', header: 'Doc ARL (URL)', width: 34 },
        { key: 'usuario_actualiza', header: 'Usuario Actualiza', width: 24 },
        { key: 'fecha_actualizacion', header: 'Fecha de Actualización', width: 20 }
      ],
      examenes: [
        { key: 'identificacion', header: 'Identificación', width: 16 },
        { key: 'regional', header: 'Regional', width: 18 },
        { key: 'operacion', header: 'Operación', width: 22 },
        { key: 'trabajador', header: 'Trabajador', width: 36 },
        { key: 'cargo', header: 'Cargo', width: 26 },
        { key: 'fecha_ingreso', header: 'Fecha de Ingreso', width: 16 },
        { key: 'fecha_retiro', header: 'Fecha de Retiro', width: 16 },
        { key: 'fecha_examen_ingreso', header: 'Fecha Examen Médico Ingreso', width: 22 },
        { key: 'fecha_examen_periodico', header: 'Fecha Examen Médico Periódico', width: 22 },
        { key: 'recomendaciones_medicas', header: 'Recomendaciones Médicas', width: 30 },
        { key: 'fecha_examen_bpm', header: 'Fecha Examen BPM', width: 18 },
        { key: 'fecha_carnet_bpm', header: 'Fecha Carnet BPM', width: 18 },
        { key: 'trabajo_alturas', header: 'Trabajo en Alturas', width: 16 },
        { key: 'fecha_curso_alturas', header: 'Fecha Curso de Alturas', width: 20 },
        { key: 'fecha_psicosensometrico', header: 'Fecha Psicosensométrico', width: 20 },
        { key: 'estudio_seguridad', header: 'Estudio de Seguridad', width: 20 },
        { key: 'observaciones_examenes', header: 'Observaciones Exámenes', width: 30 },
        { key: 'usuario_actualiza', header: 'Usuario Actualiza', width: 24 },
        { key: 'fecha_actualizacion', header: 'Fecha de Actualización', width: 20 }
      ]
    };

    let columnasFinales = [];
    if (alcance === 'sabana_completa') {
      const vistasKeys = new Set();
      if (mapaVer.colaboradores) {
        vistasKeys.add('identificacion');
        columnasFinales.push({ key: 'identificacion', header: 'Identificación', width: 16 });
      }
      const ordenOpciones = ['colaboradores', 'datos_generales', 'info_personal', 'dotacion', 'info_bancaria', 'seguridad_social', 'examenes'];
      for (const opKey of ordenOpciones) {
        if (!mapaVer[opKey]) continue;
        for (const col of (DEFINICION_COLUMNAS_POR_OPCION[opKey] || [])) {
          if (col.key === 'usuario_actualiza' || col.key === 'fecha_actualizacion') continue;
          if (!vistasKeys.has(col.key)) {
            vistasKeys.add(col.key);
            columnasFinales.push(col);
          }
        }
      }
      columnasFinales.push(
        { key: 'usuario_actualiza', header: 'Usuario Actualiza', width: 24 },
        { key: 'fecha_actualizacion', header: 'Fecha de Actualización', width: 20 }
      );
    } else {
      const opKey = DEFINICION_COLUMNAS_POR_OPCION[opcion] ? opcion : 'colaboradores';
      if (!mapaVer[opKey]) {
        return res.status(403).json({ error: 'Su rol no tiene permiso para exportar esta vista.' });
      }
      columnasFinales = DEFINICION_COLUMNAS_POR_OPCION[opKey];
    }

    const fechaHoy = new Date().toISOString().slice(0, 10);
    const sufijoNombre = alcance === 'sabana_completa' ? 'Sabana_Completa' : opcion;
    const baseFilename = `Sociodemografica_${estadoNorm}_${sufijoNombre}_${fechaHoy}`;

    if (String(formato).toLowerCase() === 'csv') {
      const escCsv = (val) => {
        const sVal = val === null || val === undefined ? '' : String(val);
        if (sVal.includes('"') || sVal.includes(',') || sVal.includes(';') || sVal.includes('\n')) {
          return `"${sVal.replace(/"/g, '""')}"`;
        }
        return sVal;
      };
      const headerLine = columnasFinales.map(c => escCsv(c.header)).join(';');
      const bodyLines = filasFiltradas.map(row => columnasFinales.map(c => escCsv(row[c.key])).join(';'));
      const csvContent = '\uFEFF' + [headerLine, ...bodyLines].join('\r\n');

      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="${baseFilename}.csv"`);
      return res.send(csvContent);
    }

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Logyser TalentHub';
    const sheet = workbook.addWorksheet(`Sociodemografica ${estadoNorm}`);
    sheet.columns = columnasFinales.map(c => ({ header: c.header, key: c.key, width: c.width || 18 }));

    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: estadoNorm === 'Activo' ? 'FF1B2A5E' : 'FF991B1B' }
    };
    headerRow.alignment = { vertical: 'middle', horizontal: 'center' };
    headerRow.height = 24;

    filasFiltradas.forEach(row => {
      sheet.addRow(row);
    });

    sheet.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: columnasFinales.length }
    };

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${baseFilename}.xlsx"`);
    await workbook.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('[talenthub] GET /api/sociodemografica/reporte:', err);
    res.status(500).json({ error: err.message });
  }
});

// Cargos y Funciones (manual de funciones por cargo): /api/cargos-funciones/...
router.use(require('./cargosFunciones'));

// Entrevistas de Retiro (análisis de las entrevistas de retiro): /api/entrevistas-retiro/...
router.use(require('./entrevistasRetiro'));
router.use(require('./reingresosJuridica'));

// Logyser Educativo (administrador de capacitaciones y cursos): /api/educativo/...
router.use('/api/educativo', require('./educativo').educativoAdminRouter);

module.exports = router;
