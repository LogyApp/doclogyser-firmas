const express = require('express');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const pool = require('../services/db');
const { subirArchivoCloudDocs } = require('../services/storage');
const { computarAccesoCloudDocs } = require('../services/clouddocsAccess');
const {
  obtenerTipoDocumentoConfig,
  obtenerVinculacionReciente,
  registrarDocTrabajador,
  registrarDocGeneral,
} = require('../services/documentRegistry');
const configTrabajadores = require('../services/configClouddocsTrabajadores');

const { requerirSesionApiSalvo, usuarioDeSesionEnCuerpo } = require('../middleware/sesion');
const router = express.Router();
// Seguridad: toda la API exige la sesión del ERP.
router.use('/api', requerirSesionApiSalvo([]));
const { opcionesSubida } = require('../middleware/seguridad');
const upload = multer({ storage: multer.memoryStorage(), ...opcionesSubida() }); // 30 MB, 30 archivos, sin programas ni scripts

const HTML_FORM_PATH = path.join(__dirname, '../views/formclouddocs/form.html');

// Servir la interfaz del formulario
router.get('/', async (req, res) => {
  try {
    const { usuario, identificacion } = req.query;
    if (!usuario) {
      return res.status(400).send('<h2>Error: Parámetro ?usuario requerido</h2>');
    }

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) {
      return res.status(403).send('<h2>Error: Usuario no autorizado</h2>');
    }

    const html = fs.readFileSync(HTML_FORM_PATH, 'utf8');
    // Roles que crean tipos de documento: Config_Parametros CloudDocs / Trabajadores
    const puedeCrearTipoDoc = await configTrabajadores.puedeCrearTiposDocumento(acceso.rol);
    const config = JSON.stringify({
      ...acceso,
      puedeCrearTipoDoc,
      regionalesFiltro: Object.keys(acceso.opsPorRegional),
      prefillIdentificacion: identificacion ? String(identificacion).trim() : ''
    }).replace(/<\/script>/gi, '<\\/script>');

    res.send(html.replace('__CONFIG__', config));
  } catch (err) {
    console.error('[formcloud-docs] Error serving page:', err);
    res.status(500).send('<h2>Error interno del servidor</h2>');
  }
});

// API: Autocomplete de trabajadores
router.get('/api/buscar-trabajadores', async (req, res) => {
  try {
    const { q, usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!q || q.trim().length < 2) {
      return res.json([]);
    }

    const searchTerm = `%${q}%`;
    const sql = `
      SELECT 
        s.Identificación AS identificacion,
        s.Trabajador AS trabajador,
        mv.Cargo AS cargo,
        mv.Regional,
        mv.Operación AS operacion,
        mv.Estado,
        DATE_FORMAT(mv.max_fecha_ingreso, '%Y-%m-%d') AS fechaIngreso
      FROM Maestro_Segmentación s
      JOIN (
        SELECT v1.Identificación, v1.Cargo, v1.Regional, v1.Operación, v1.Estado, v1.\`Fecha de Ingreso\` AS max_fecha_ingreso
        FROM Maestro_Vinculación v1
        INNER JOIN (
          SELECT Identificación, MAX(\`Fecha de Ingreso\`) AS max_fecha
          FROM Maestro_Vinculación
          GROUP BY Identificación
        ) v2 ON v1.Identificación = v2.Identificación AND v1.\`Fecha de Ingreso\` = v2.max_fecha
      ) mv ON s.Identificación = mv.Identificación
      WHERE (s.Trabajador COLLATE utf8mb4_general_ci LIKE ? OR CAST(s.Identificación AS CHAR) LIKE ?)
      LIMIT 15
    `;

    const [rows] = await pool.execute(sql, [searchTerm, searchTerm]);
    res.json(rows);
  } catch (err) {
    console.error('[formcloud-docs] buscar-trabajadores error:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Obtener tipos de documentos por tipo_doc (con área y nombre de área opcionalmente filtrados)
router.get('/api/tipos-documentos', async (req, res) => {
  try {
    const { tipo_doc, usuario, area } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!tipo_doc) return res.status(400).json({ error: 'tipo_doc requerido' });

    let sql = `
      SELECT 
        d.Id, 
        d.Documento, 
        d.Prefijo, 
        d.Clasificacion, 
        d.area,
        ca.AREA AS area_nombre
      FROM Config_Doc_Trabajador d
      LEFT JOIN Config_Area ca ON ca.ID = d.area
      WHERE d.tipo_doc = ?
    `;
    const params = [tipo_doc];

    if (area) {
      sql += ' AND d.area = ?';
      params.push(area);
    }

    sql += ' ORDER BY d.Clasificacion, d.Documento ASC';

    const [rows] = await pool.execute(sql, params);

    res.json(rows);
  } catch (err) {
    console.error('[formcloud-docs] tipos-documentos error:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Obtener áreas únicas asociadas a documentos del tipo_doc
router.get('/api/areas', async (req, res) => {
  try {
    const { tipo_doc = 'General', usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [rows] = await pool.execute(
      `SELECT DISTINCT 
         d.area AS id,
         ca.AREA AS area
       FROM Config_Doc_Trabajador d
       INNER JOIN Config_Area ca ON ca.ID = d.area
       WHERE d.tipo_doc = ? AND d.area IS NOT NULL
       ORDER BY ca.AREA ASC`,
      [tipo_doc]
    );

    res.json(rows);
  } catch (err) {
    console.error('[formcloud-docs] areas error:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Obtener opciones para nuevo tipo de documento (clasificaciones del tipo_doc y áreas de Administración)
router.get('/api/config-doc-options', async (req, res) => {
  try {
    const { tipo_doc, usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!tipo_doc) return res.status(400).json({ error: 'tipo_doc requerido' });

    // 1. Get unique classifications for tipo_doc
    const [clasifRows] = await pool.execute(
      'SELECT DISTINCT Clasificacion FROM Config_Doc_Trabajador WHERE tipo_doc = ? AND Clasificacion IS NOT NULL ORDER BY Clasificacion ASC',
      [tipo_doc]
    );

    // 2. Get Config_Area records where OPERACIÓN = 'Administracion'
    const [areaRows] = await pool.execute(
      "SELECT ID, AREA FROM Config_Area WHERE `OPERACIÓN` = 'Administracion' ORDER BY AREA ASC"
    );

    res.json({
      classifications: clasifRows.map(r => r.Clasificacion),
      areas: areaRows.map(r => ({ id: r.ID, area: r.AREA }))
    });
  } catch (err) {
    console.error('[formcloud-docs] config-doc-options error:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Crear nuevo tipo de documento
router.post('/api/config-doc/crear', async (req, res) => {
  try {
    const { prefijo, documento, clasificacion, area, tipo_doc, usuario } = req.body;
    if (!prefijo || !documento || !clasificacion || !area || !tipo_doc || !usuario) {
      return res.status(400).json({ error: 'Faltan parámetros requeridos' });
    }

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    // Roles con permiso total: Config_Parametros CloudDocs / Trabajadores "Roles que pueden crear tipos de documento"
    const isSystemOrArchivo = await configTrabajadores.puedeCrearTiposDocumento(acceso.rol);
    const isAdministracion = acceso.operacion && ['administracion', 'administración'].includes(acceso.operacion.toLowerCase().trim());

    let allowed = false;
    if (isSystemOrArchivo) {
      allowed = true;
    } else if (isAdministracion) {
      if (tipo_doc === 'General') {
        allowed = true;
      }
    }

    if (!allowed) {
      return res.status(403).json({ error: 'No tiene permisos para crear un nuevo tipo de documento.' });
    }

    // Prefijo es el único valor que debe ser irrepetible
    const [existing] = await pool.execute(
      'SELECT Id FROM Config_Doc_Trabajador WHERE Prefijo = ?',
      [prefijo.trim().toUpperCase()]
    );
    if (existing.length) {
      return res.status(400).json({ error: 'Ya existe un tipo de documento con ese prefijo.' });
    }

    // Save to database (Permisos queda NULL: no se gestiona desde esta UI)
    const [insertResult] = await pool.execute(
      `INSERT INTO Config_Doc_Trabajador
       (Prefijo, Documento, Clasificacion, Permisos, fecha_creacion, usuario, tipo_doc, area)
       VALUES (?, ?, ?, NULL, NOW(), ?, ?, ?)`,
      [
        prefijo.trim().toUpperCase(),
        documento.trim(),
        clasificacion.trim(),
        acceso.usuarioId,
        tipo_doc,
        Number(area)
      ]
    );

    res.json({ success: true, id: insertResult.insertId });
  } catch (err) {
    console.error('[formcloud-docs] config-doc/crear error:', err);
    res.status(500).json({ error: err.message });
  }
});

// API: Subir documento y guardar registro
router.post('/api/subir', upload.single('documento'), usuarioDeSesionEnCuerpo(), async (req, res) => {
  try {
    const { tipo_doc, tipo_documento_id, observaciones, usuario, identificacion, regional, operacion, mes, ano, anio } = req.body;

    if (!tipo_doc || !tipo_documento_id || !usuario || !req.file) {
      return res.status(400).json({ error: 'Parámetros o archivo faltantes' });
    }

    const acceso = await computarAccesoCloudDocs(pool, usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    // Tamaño máximo: Config_Parametros CloudDocs / Trabajadores "Tamaño máximo del archivo al cargar (MB)"
    // (vacío = sin límite, como antes)
    const maxBytes = await configTrabajadores.tamanoMaximoArchivoBytes();
    if (maxBytes && req.file.size > maxBytes) {
      const mb = (n) => (n / (1024 * 1024)).toFixed(1).replace(/\.0$/, '');
      return res.status(413).json({ error: `El archivo pesa ${mb(req.file.size)} MB y el máximo permitido es ${mb(maxBytes)} MB.` });
    }

    const docConfig = await obtenerTipoDocumentoConfig(pool, tipo_documento_id);
    if (!docConfig) {
      return res.status(400).json({ error: 'Tipo de documento no válido' });
    }
    const { Prefijo } = docConfig;

    if (tipo_doc === 'Trabajador') {
      if (!identificacion) {
        return res.status(400).json({ error: 'Identificación de trabajador requerida' });
      }

      const vinculacion = await obtenerVinculacionReciente(pool, identificacion);
      if (!vinculacion) {
        return res.status(400).json({ error: 'El trabajador no tiene vinculaciones registradas' });
      }

      // Documentos repetidos: si "Bloquear documentos repetidos al cargar" está activo
      // (Config_Parametros CloudDocs / Trabajadores) y el tipo no admite duplicados
      // (Config_Doc_Trabajador.duplicados <> 'SI'), no se permite un segundo archivo del
      // mismo documento para la misma vinculación (Fecha de Ingreso).
      if (String(docConfig.duplicados || '').trim().toUpperCase() !== 'SI' && await configTrabajadores.bloquearRepetidos()) {
        const [existentes] = await pool.execute(
          `SELECT DATE_FORMAT(FechaRegistro, '%Y-%m-%d') AS fecha
           FROM Maestro_docTrabajador
           WHERE \`Identificación\` = ? AND TipoDocumento = ? AND Fecha_Ingreso = ?
           ORDER BY FechaRegistro DESC LIMIT 1`,
          [identificacion, String(tipo_documento_id), vinculacion.FechaIngreso]
        );
        if (existentes.length) {
          return res.status(409).json({
            error: `El documento "${docConfig.Documento}" ya está cargado para este trabajador en su vinculación actual (registrado el ${existentes[0].fecha || 'sin fecha'}). Si debe reemplazarse, marca el actual con validación ERROR y elimínalo primero, o pide que el tipo de documento admita duplicados.`
          });
        }
      }

      // Subir a GCS
      const fileUrl = await subirArchivoCloudDocs(
        identificacion,
        Prefijo,
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype
      );

      await registrarDocTrabajador(pool, {
        identificacion,
        tipoDocumentoId: tipo_documento_id,
        prefijo: Prefijo,
        regional: vinculacion.Regional,
        operacion: vinculacion['Operación'] || vinculacion.Operación,
        estado: vinculacion.Estado,
        fechaIngreso: vinculacion.FechaIngreso,
        usuario: acceso.usuarioNombre,
        observaciones,
        url: fileUrl,
      });

      // Background training collection for Document AI
      try {
        const { registrarEntrenamientoDocumentIA } = require('../services/documentAiTraining');
        registrarEntrenamientoDocumentIA(identificacion, docConfig.Documento, req.file.buffer, req.file.mimetype);
      } catch (errDocAi) {
        console.warn('[DocAI Training] Call initialization failed:', errDocAi.message);
      }

    } else {
      // General / Empresa
      if (!regional || !operacion) {
        return res.status(400).json({ error: 'Regional y Operación requeridas para documentos generales' });
      }

      const valorMes = mes ? String(mes).trim() : '';
      const valorAno = (ano || anio) ? String(ano || anio).trim() : '';

      if (!valorMes || !valorAno) {
        return res.status(400).json({ error: 'Mes y Año del periodo son requeridos' });
      }

      const MESES_VALIDOS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
      if (!MESES_VALIDOS.includes(valorMes)) {
        return res.status(400).json({ error: 'Mes no válido. Debe ser de Enero a Diciembre con nombre propio' });
      }

      if (!/^2\d{3}$/.test(valorAno)) {
        return res.status(400).json({ error: 'El Año debe ser de 4 dígitos y comenzar con 2 (ej. 2026)' });
      }

      // Subir a GCS (general prefix)
      const fileUrl = await subirArchivoCloudDocs(
        null,
        Prefijo,
        req.file.buffer,
        req.file.originalname,
        req.file.mimetype
      );

      await registrarDocGeneral(pool, {
        tipoDocumentoId: tipo_documento_id,
        prefijo: Prefijo,
        regional,
        operacion,
        usuario: acceso.usuarioNombre,
        observaciones: observaciones ? String(observaciones).trim() : null,
        mes: valorMes,
        ano: valorAno,
        url: fileUrl,
      });
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('[formcloud-docs] error al subir documento:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
