const express = require('express');
const router = express.Router();
const { requerirSesion } = require('../middleware/sesion');

// Rutas públicas de firma de documentos por token (sin login de ERP)
function esRutaPublicaLogysign(req) {
  const p = req.path || '';
  if (p.startsWith('/sign/')) return true;
  if (p.startsWith('/api/pdf/')) return true;
  if (p.startsWith('/api/signed-pdf/')) return true;
  if (['/api/apertura', '/api/firma-reciente', '/api/firmar'].includes(p)) return true;
  return false;
}

const exigirSesionLogysign = requerirSesion();
router.use((req, res, next) => {
  if (esRutaPublicaLogysign(req)) return next();
  return exigirSesionLogysign(req, res, next);
});
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const { v4: uuidv4 } = require('uuid');
const pool = require('../services/db');
const auditoria = require('../services/auditoria');
const { storage, obtenerFirmaBase64Reciente } = require('../services/storage');
const { transporter, encabezadoLogo, LOGO_HEADER_ATTACHMENT } = require('../services/email');
const { enviarCorreoSolicitud, registrarApertura } = require('../services/logysignEnvios');

const upload = multer({ storage: multer.memoryStorage() });

// Nota: las columnas firmas_coordenadas, causa e id_descuento_auto de Dynamic_Logysign
// ya existen en producción; se retiraron los ALTER TABLE de arranque porque la app
// usa un usuario sin permisos DDL (app_logyser).

const { obtenerCcEmails } = require('../services/logysignScheduler');
const { obtenerConfigLogysign, prefijoEn, diasMs, normalizar, usuarioLogysign, rolEn } = require('../services/configLogysign');
const { correoSolicitudFirma, urlReunionValida, fechaCitacion, sancionValida } = require('../services/logysignCorreos');
const { obtenerMotivosJuridica, prefijosConRetiro, validarRetiroJuridica, confirmarRetiroJuridica } = require('../services/retiroJuridica');
const { notificarRetiro } = require('../services/email');

// URL pública de GCS → { bucket, ruta } (el bucket sale de la URL, no se asume)
function rutaGcs(url) {
  const partes = new URL(url).pathname.replace(/^\//, '').split('/');
  return { bucket: partes[0], ruta: decodeURIComponent(partes.slice(1).join('/')) };
}

// ═════ SERVIR INTERFAZ CREADOR (form.html) ═════
router.get('/', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) {
      return res.status(400).send('<h2>Error: Parámetro ?usuario requerido</h2>');
    }

    const u = await usuarioLogysign(usuario);
    if (!u) {
      return res.status(403).send('<h2>Error: Usuario sin acceso a LogySign</h2>');
    }
    const uRows = [u];

    const pathTemplate = path.join(__dirname, '../views/logysign/form.html');
    const html = fs.readFileSync(pathTemplate, 'utf8');

    // Config_Parametros CloudDocs / LogySign (documentos por Prefijo)
    const cfg = await obtenerConfigLogysign();
    const config = JSON.stringify({
      usuarioId: uRows[0].ID,
      usuarioNombre: uRows[0].Nombre,
      usuarioRol: uRows[0].Rol || '',
      parametros: {
        docsCausa: cfg.docsCausa,
        docsConDescuento: cfg.docsConDescuento,
        docsCitacion: cfg.docsCitacion,
        docsSancion: cfg.docsSancion,
        preseleccion: cfg.preseleccion[normalizar(uRows[0].Rol)] || '',
        // Documentos de terminación: Jurídica confirma la Fecha de Retiro y el motivo
        puedeConfirmarRetiro: rolEn(cfg.rolesConfirmarRetiro, uRows[0].Rol),
        prefijosRetiro: await prefijosConRetiro(),
        diasPeriodoPrueba: cfg.diasPeriodoPrueba,
      },
    }).replace(/<\/script>/gi, '<\\/script>');

    res.send(html.replace('__CONFIG__', config));
  } catch (err) {
    console.error('[logysign] Error serving form page:', err);
    res.status(500).send('<h2>Error interno del servidor</h2>');
  }
});

// ═════ SERVIR INTERFAZ FIRMA TRABAJADOR (sign.html) ═════
router.get('/sign/:token', async (req, res) => {
  try {
    const { token } = req.params;
    const [rows] = await pool.execute(
      `SELECT dl.*, cdt.Documento AS nombre_documento 
       FROM Dynamic_Logysign dl
       LEFT JOIN Config_Doc_Trabajador cdt ON dl.id_config_doc = cdt.Id
       WHERE dl.token = ? AND dl.estado = "PENDIENTE"`,
      [token]
    );
    if (!rows.length) {
      return res.status(404).send('<h2>Error: Enlace de firma inválido, ya utilizado o expirado</h2>');
    }

    const logysign = rows[0];
    if (logysign.token_expira && new Date() > new Date(logysign.token_expira)) {
      return res.status(410).send('<h2>Error: El enlace de firma ha expirado</h2>');
    }

    const pathTemplate = path.join(__dirname, '../views/logysign/sign.html');
    const html = fs.readFileSync(pathTemplate, 'utf8');

    const config = JSON.stringify({
      logysignId: logysign.id,
      token: logysign.token,
      identificacion: logysign.identificacion,
      nombreTrabajador: logysign.nombre_trabajador,
      emailTrabajador: logysign.email_trabajador,
      prefijo: logysign.prefijo,
      nombreDocumento: logysign.nombre_documento || logysign.prefijo,
      originalPdfUrl: `/logysign/api/pdf/${logysign.id}`,
      idConfigDoc: logysign.id_config_doc,
      firmasCoordenadas: logysign.firmas_coordenadas,
      firmaX: logysign.firma_x,
      firmaY: logysign.firma_y,
      firmaW: logysign.firma_w,
      firmaH: logysign.firma_h,
      firmaPage: logysign.firma_page
    }).replace(/<\/script>/gi, '<\\/script>');

    res.send(html.replace('__CONFIG__', config));
  } catch (err) {
    console.error('[logysign] Error serving sign page:', err);
    res.status(500).send('<h2>Error interno del servidor</h2>');
  }
});

// ═════ API: REGISTRAR APERTURA DEL ENLACE (evidencia para la constancia de No firma) ═════
// La página de firma la llama cuando ya mostró el documento. Solo guarda fecha, IP y navegador.
router.post('/api/apertura', async (req, res) => {
  const token = String((req.body && req.body.token) || '').slice(0, 64);
  const registrada = await registrarApertura(token, req);
  res.json({ ok: true, registrada });
});

// ═════ API: SERVIR PDF TEMPORAL ORIGINAL DESDE GCS ═════
router.get('/api/pdf/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const [rows] = await pool.execute(
      'SELECT original_pdf_url FROM Dynamic_Logysign WHERE id = ?',
      [id]
    );
    if (!rows.length) {
      return res.status(404).send('PDF no encontrado');
    }

    const { original_pdf_url } = rows[0];
    const parsedUrl = new URL(original_pdf_url);
    const pathInBucket = parsedUrl.pathname.replace(/^\/[^\/]+\//, ''); // strip bucket name
    
    const bucketName = process.env.BUCKET_PDFS || 'talenthub_central';
    const originalPdfFile = storage.bucket(bucketName).file(pathInBucket);
    
    const [pdfBuffer] = await originalPdfFile.download();
    
    res.setHeader('Content-Type', 'application/pdf');
    res.send(pdfBuffer);
  } catch (err) {
    console.error('[logysign] Error proxying PDF:', err);
    res.status(500).send('Error al descargar el PDF de la nube');
  }
});

// ═════ API: SERVIR PDF FIRMADO FINAL DESDE GCS ═════
router.get('/api/signed-pdf/:id', async (req, res) => {
  try {
    const { id } = req.params;
    let [rows] = await pool.execute(
      'SELECT Doc FROM Maestro_docTrabajador WHERE id = ?',
      [`logysign-${id}`]
    );
    if (!rows.length) {
      // El documento pudo reemplazarse en Cloud Docs (otra fila): se busca el del mismo trabajador,
      // tipo y prefijo cargado desde la fecha del registro. Solo si hay uno, para no mostrar otro documento.
      const [lRows] = await pool.execute(
        "SELECT identificacion, id_config_doc, prefijo, fecha_registro FROM Dynamic_Logysign WHERE id = ? AND estado = 'FIRMADO'",
        [id]
      );
      if (lRows.length) {
        const l = lRows[0];
        [rows] = await pool.execute(
          `SELECT Doc FROM Maestro_docTrabajador
           WHERE Identificación = ? AND TipoDocumento = ? AND Prefijo = ? AND FechaRegistro >= ?
             AND Doc LIKE 'https://storage.googleapis.com/%'`,
          [l.identificacion, String(l.id_config_doc), l.prefijo, l.fecha_registro]
        );
        if (rows.length !== 1) rows = [];
      }
    }
    if (!rows.length) {
      return res.status(404).send('<h2>El documento firmado ya no está en Cloud Docs. Búsquelo en los documentos del trabajador.</h2>');
    }

    const { bucket, ruta } = rutaGcs(rows[0].Doc);
    const [pdfBuffer] = await storage.bucket(bucket).file(ruta).download();
    
    res.setHeader('Content-Type', 'application/pdf');
    res.send(pdfBuffer);
  } catch (err) {
    console.error('[logysign] Error proxying signed PDF:', err);
    res.status(500).send('Error al descargar el PDF firmado');
  }
});

// ═════ API: AUTOCOMPLETADO TRABAJADORES ═════
router.get('/api/search-trabajadores', async (req, res) => {
  try {
    const { q, usuario } = req.query;
    if (!(await usuarioLogysign(usuario))) return res.status(403).json({ error: 'Usuario sin acceso a LogySign' });
    if (!q) return res.json([]);

    const [rows] = await pool.execute(
      'SELECT DISTINCT Trabajador FROM Maestro_Segmentación WHERE Trabajador LIKE ? LIMIT 30',
      [`%${q.toUpperCase()}%`]
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: DATOS TRABAJADOR ═════
router.get('/api/vinculacion', async (req, res) => {
  try {
    const { trabajador, usuario } = req.query;
    if (!(await usuarioLogysign(usuario))) return res.status(403).json({ error: 'Usuario sin acceso a LogySign' });
    if (!trabajador) {
      return res.status(400).json({ error: 'Trabajador requerido' });
    }

    const [vRows] = await pool.execute(
      'SELECT Regional, `Operación` AS operacion, Cargo, `Fecha de Ingreso` AS fecha_ingreso, Estado FROM `Maestro_Vinculación` WHERE Trabajador = ? ORDER BY `Fecha de Ingreso` DESC LIMIT 1',
      [trabajador]
    );

    const [sRows] = await pool.execute(
      'SELECT Identificación AS identificacion, Celular, Email FROM Maestro_Segmentación WHERE Trabajador = ? LIMIT 1',
      [trabajador]
    );

    res.json({
      vinculacion: vRows[0] || null,
      segmentacion: sRows[0] || null
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: CONFIGURACIÓN DOCUMENTOS ═════
router.get('/api/config-docs', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT Id, Prefijo, Documento, Clasificacion FROM Config_Doc_Trabajador ORDER BY Clasificacion, Documento'
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: OBTENER FIRMA RECIENTE ═════
// La pide la página de firma del trabajador: se entrega solo con un enlace de firma PENDIENTE y
// vigente, y es la firma de ese trabajador (antes bastaba conocer la cédula).
router.get('/api/firma-reciente', async (req, res) => {
  try {
    const { token } = req.query;
    const [rows] = await pool.execute(
      'SELECT identificacion, token_expira FROM Dynamic_Logysign WHERE token = ? AND estado = "PENDIENTE"',
      [token || '']
    );
    if (!rows.length || (rows[0].token_expira && new Date() > new Date(rows[0].token_expira))) {
      return res.status(404).json({ error: 'Enlace de firma inválido o vencido' });
    }
    const base64 = await obtenerFirmaBase64Reciente(rows[0].identificacion);
    res.json({ base64 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: OBTENER CAUSAS/MOTIVOS DE DOCUMENTO ═════
router.get('/api/motivos', async (req, res) => {
  try {
    const { idConfigDoc } = req.query;
    if (!idConfigDoc) {
      return res.status(400).json({ error: 'Parámetro idConfigDoc requerido' });
    }
    const [rows] = await pool.execute(
      'SELECT id, motivo FROM Config_Motivos_Documento WHERE id_config_doc = ? ORDER BY motivo ASC',
      [idConfigDoc]
    );
    res.json(rows);
  } catch (err) {
    console.error('[logysign] Error en /api/motivos:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: MOTIVOS DE RETIRO QUE CONFIRMA JURÍDICA (TCR, TCRP, TCRPOL) ═════
router.get('/api/motivos-retiro', async (req, res) => {
  try {
    const u = await usuarioLogysign(req.query.usuario);
    if (!u) return res.status(403).json({ error: 'Usuario sin acceso a LogySign' });
    res.json(await obtenerMotivosJuridica(req.query.prefijo));
  } catch (err) {
    console.error('[logysign] Error en /api/motivos-retiro:', err);
    res.status(500).json({ error: err.message });
  }
});

// Revisa la Fecha de Retiro antes de enviar: errores que bloquean y advertencias que se confirman
router.post('/api/validar-retiro', async (req, res) => {
  try {
    const { usuario, prefijo, identificacion, idCondicionRetiro, fechaRetiro } = req.body || {};
    const u = await usuarioLogysign(usuario);
    if (!u) return res.status(403).json({ error: 'Usuario sin acceso a LogySign' });
    const cfg = await obtenerConfigLogysign();
    const r = await validarRetiroJuridica({ prefijo, identificacion, idCondicion: idCondicionRetiro, fechaRetiro, diasPeriodoPrueba: cfg.diasPeriodoPrueba });
    if (r.error) return res.status(400).json({ error: r.error });
    res.json({ ok: true, motivo: r.motivo.nombre, advertencias: r.advertencias });
  } catch (err) {
    console.error('[logysign] Error en /api/validar-retiro:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: ENVIAR FLUJO DE FIRMA ═════
router.post('/api/enviar', upload.single('file'), async (req, res) => {
  try {
    const {
      usuarioId,
      trabajador,
      identificacion,
      emailTrabajador,
      celularTrabajador,
      regional,
      operacion,
      cargo,
      fechaIngreso,
      estadoTrabajador,
      idConfigDoc,
      prefijo,
      firmaX,
      firmaY,
      firmaW,
      firmaH,
      firmaPage,
      firmasCoordenadas,
      fechaProgramada,
      causa,
      force,
      incluirDescuento,
      idCondicionRetiro,
      fechaRetiro,
      citacionFecha,
      citacionUrl,
      sancionInicio,
      sancionFin
    } = req.body;

    const usuarioLs = await usuarioLogysign(usuarioId);
    if (!usuarioLs) {
      return res.status(403).json({ error: 'Usuario sin acceso a LogySign' });
    }
    if (!req.file) {
      return res.status(400).json({ error: 'Debe cargar un archivo PDF' });
    }

    const cfg = await obtenerConfigLogysign();
    const [cRows] = await pool.execute(
      'SELECT Documento, Prefijo FROM Config_Doc_Trabajador WHERE Id = ?',
      [idConfigDoc]
    );
    const prefijoDoc = cRows.length ? cRows[0].Prefijo : prefijo;
    const nombreDocumento = cRows.length ? cRows[0].Documento : (prefijo || 'Documento');
    const pideCausa = prefijoEn(cfg.docsCausa, prefijoDoc);

    // Citación a descargos ('Documentos con citación a descargos'): fecha/hora y enlace de la reunión obligatorios
    let citacion = null;
    if (prefijoEn(cfg.docsCitacion, prefijoDoc)) {
      const fechaCit = fechaCitacion(citacionFecha);
      const urlCit = urlReunionValida(citacionUrl);
      if (!fechaCit) return res.status(400).json({ error: 'Indique la fecha y hora de la citación a descargos.' });
      if (!urlCit) return res.status(400).json({ error: 'Indique un enlace de reunión válido (debe empezar por https://).' });
      const m = String(citacionFecha).trim().match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
      citacion = { fecha: `${m[1]} ${m[2]}:00`, url: urlCit };
    }

    // Cierre de proceso disciplinario ('Documentos con sanción programada'): la sanción es opcional;
    // si se envía alguna de las dos fechas, deben venir ambas y ser válidas.
    let sancion = null;
    if (prefijoEn(cfg.docsSancion, prefijoDoc) && (sancionInicio || sancionFin)) {
      sancion = sancionValida(sancionInicio, sancionFin);
      if (!sancion) return res.status(400).json({ error: 'Revise las fechas de la sanción: la fecha final no puede ser anterior a la inicial y la suspensión no puede superar 60 días.' });
    }

    // Documento de terminación enviado por quien confirma retiros (Jurídica, Sistema): la Fecha de
    // Retiro y el motivo son obligatorios y se escriben en Maestro_Vinculación al guardar.
    let retiroJuridica = null;
    const esDocRetiro = (await prefijosConRetiro()).includes(String(prefijoDoc || '').toUpperCase());
    if (esDocRetiro && rolEn(cfg.rolesConfirmarRetiro, usuarioLs.Rol)) {
      retiroJuridica = await validarRetiroJuridica({
        prefijo: prefijoDoc, identificacion, idCondicion: idCondicionRetiro, fechaRetiro, diasPeriodoPrueba: cfg.diasPeriodoPrueba,
      });
      if (retiroJuridica.error) return res.status(400).json({ error: retiroJuridica.error });
    }

    // Verificar si ya existe una solicitud PENDIENTE del mismo documento para este trabajador
    const [pendingRows] = await pool.execute(
      'SELECT id, usuario_creador, fecha_registro FROM Dynamic_Logysign WHERE identificacion = ? AND id_config_doc = ? AND estado = "PENDIENTE"',
      [identificacion, idConfigDoc]
    );

    if (pendingRows.length > 0) {
      if (force !== 'true' && force !== true) {
        return res.status(409).json({
          conflict: true,
          message: `El trabajador ya tiene una solicitud pendiente de firma para este documento (creada por ${pendingRows[0].usuario_creador || 'otro usuario'}). ¿Deseas anular la anterior y continuar con esta nueva versión?`,
          pendingId: pendingRows[0].id
        });
      } else {
        // Anular solicitudes anteriores pendientes
        for (const p of pendingRows) {
          await pool.execute('UPDATE Dynamic_Logysign SET estado = "CANCELADO" WHERE id = ?', [p.id]);
          console.log(`[logysign] Solicitud previa ${p.id} cancelada para reemplazarla con nuevo envío.`);
        }
      }
    }

    // 1. Update celular/email in Maestro_Segmentación
    await auditoria.editarFila(await auditoria.contextoDeUsuario(req, usuarioId), auditoria.metaSegmentacion(identificacion, 'Contacto (LogySign)'), (conn) => conn.execute(
      'UPDATE Maestro_Segmentación SET Celular = ?, Email = ? WHERE Identificación = ?',
      [celularTrabajador, emailTrabajador, identificacion]
    ));

    // Save custom causa in Config_Motivos_Documento if new
    if (pideCausa && causa && causa.trim()) {
      const cleanCausa = causa.trim();
      const [mRows] = await pool.execute(
        'SELECT id FROM Config_Motivos_Documento WHERE id_config_doc = ? AND LOWER(motivo) = ?',
        [idConfigDoc, cleanCausa.toLowerCase()]
      );
      if (!mRows.length) {
        await pool.execute(
          'INSERT INTO Config_Motivos_Documento (id_config_doc, motivo) VALUES (?, ?)',
          [idConfigDoc, cleanCausa]
        );
      }
    }

    // 2. Upload original PDF as a temporary file to GCS
    const uuid = uuidv4();
    const cleanUuid = uuid.replace(/-/g, '');
    const originalPdfName = `${identificacion}/pending_${cleanUuid}.pdf`;
    const bucketName = process.env.BUCKET_PDFS || 'talenthub_central';
    const file = storage.bucket(bucketName).file(originalPdfName);
    
    await file.save(req.file.buffer, { contentType: 'application/pdf' });
    const originalPdfUrl = `https://storage.googleapis.com/${bucketName}/${originalPdfName}`;

    // 3. Create long safe token and expiry
    const token = uuidv4();
    const tokenExpira = new Date(Date.now() + diasMs(cfg.diasEnlace)); // 'Días de vigencia del enlace de firma'

    const cleanFechaIngreso = (fechaIngreso && typeof fechaIngreso === 'string') 
      ? fechaIngreso.split('T')[0] 
      : null;

    const parsedFechaProgramada = fechaProgramada ? fechaProgramada.replace('T', ' ') + ':00' : null;
    const baseUrl = `${req.secure ? 'https' : 'http'}://${req.get('host')}`;

    let idDescuentoAuto = null;
    let tokenFirmaDescuento = null;

    // Documentos de 'Documentos que se envían con la Autorización de Descuento' (por defecto el
    // Contrato, CONT): se agrupan con la Autorización de Descuento por Nómina, pero puede
    // desmarcarse desde el formulario para enviar solo el documento (incluirDescuento = 'false').
    if (prefijoEn(cfg.docsConDescuento, prefijoDoc) && incluirDescuento !== 'false') {
      let ciudad = '';
      const [ccRows] = await pool.execute(
        'SELECT `C.C.` FROM Maestro_Operaciones WHERE OPERACIÓN = ? LIMIT 1',
        [operacion || '']
      );
      if (ccRows.length) {
        ciudad = ccRows[0]['C.C.'] || '';
      }

      const crypto = require('crypto');
      const idDescuento = uuidv4();
      const tokenFirma = crypto.randomBytes(32).toString('hex');
      const tokenExpiraDescuento = new Date(Date.now() + diasMs(cfg.diasDescuento));

      // El formulario envía el trabajador como "CÉDULA ** NOMBRE" (formato de Maestro_Vinculación):
      // en la autorización de descuento va solo el nombre, porque se imprime en el PDF ("Yo, NOMBRE...").
      let cleanTrabajador = String(trabajador || '').trim();
      if (cleanTrabajador.includes('**')) {
        cleanTrabajador = cleanTrabajador.slice(cleanTrabajador.indexOf('**') + 2).trim() || cleanTrabajador;
      }
      cleanTrabajador = cleanTrabajador.replace(/</g, ' ').replace(/\s+/g, ' ').trim();

      // Si el formulario no trae el cargo, se toma el de la vinculación más reciente del trabajador.
      let cargoDescuento = String(cargo || '').trim();
      if (!cargoDescuento && identificacion) {
        const [vRows] = await pool.execute(
          'SELECT Cargo FROM `Maestro_Vinculación` WHERE `Identificación` = ? AND Cargo IS NOT NULL AND Cargo <> \'\' ORDER BY `Fecha de Ingreso` DESC LIMIT 1',
          [identificacion]
        );
        if (vRows.length) cargoDescuento = vRows[0].Cargo;
      }
      const fechaHoy = new Date().toISOString().slice(0, 10);

      await pool.execute(
        `INSERT INTO Dynamic_descuentonomina 
         (id_descuento, fecha, identificacion, nombre_trabajador, cargo, ciudad, tipo_descuento, token_firma, token_expira, usuario)
         VALUES (?, ?, ?, ?, ?, ?, 'Anticipada', ?, ?, ?)`,
        [
          idDescuento,
          fechaHoy,
          identificacion,
          cleanTrabajador,
          cargoDescuento,
          ciudad,
          tokenFirma,
          tokenExpiraDescuento,
          usuarioId
        ]
      );

      idDescuentoAuto = idDescuento;
      tokenFirmaDescuento = tokenFirma;
    }

    // 4. Save metadata in Dynamic_Logysign (including id_descuento_auto link)
    await pool.execute(
      `INSERT INTO Dynamic_Logysign 
       (id, token, token_expira, identificacion, nombre_trabajador, email_trabajador, 
        regional, operacion, cargo, fecha_ingreso, id_config_doc, prefijo, 
        original_pdf_url, firma_x, firma_y, firma_w, firma_h, firma_page, 
        usuario_creador, estado, firmas_coordenadas, fecha_envio_programado, base_url, causa, id_descuento_auto,
        citacion_fecha, citacion_url, sancion_fecha_inicio, sancion_fecha_fin)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        uuid,
        token,
        tokenExpira,
        identificacion,
        trabajador,
        emailTrabajador,
        regional || null,
        operacion || null,
        cargo || null,
        cleanFechaIngreso,
        idConfigDoc,
        prefijo || null,
        originalPdfUrl,
        firmaX,
        firmaY,
        firmaW,
        firmaH,
        firmaPage,
        usuarioId,
        fechaProgramada ? 'PROGRAMADO' : 'PENDIENTE',
        firmasCoordenadas || null,
        parsedFechaProgramada,
        baseUrl,
        (pideCausa && causa) ? causa.trim() : null,
        idDescuentoAuto,
        citacion ? citacion.fecha : null,
        citacion ? citacion.url : null,
        sancion ? sancion.inicio : null,
        sancion ? sancion.fin : null
      ]
    );

    // Correo inmediato si no está programado y 'Habilitar notificaciones de correo en LogySign' está activo
    let correoEnviado = false;
    if (!fechaProgramada && cfg.notificaciones) {
      const ccEmails = await obtenerCcEmails(usuarioId, identificacion, idConfigDoc);
      const correo = correoSolicitudFirma({
        nombreTrabajador: trabajador,
        identificacion,
        nombreDocumento,
        cargo,
        operacion,
        linkFirma: `${baseUrl}/logysign/sign/${token}`,
        linkDescuento: idDescuentoAuto
          ? `${baseUrl}/descuentonomina/firmar?item=${idDescuentoAuto}&token=${tokenFirmaDescuento}`
          : null,
        citacion,
        sancion,
      });

      // No se espera (await) el envío: el registro ya quedó guardado en Dynamic_Logysign, así
      // que el éxito de la operación para el usuario no depende de que el correo salga en ese
      // instante. Evita que una respuesta lenta del SMTP (ver nota en email.js) bloquee esta
      // petición — que además incluye la subida del PDF — hasta que el navegador la corte.
      enviarCorreoSolicitud({
        doc: { id: uuid, email_trabajador: emailTrabajador, original_pdf_url: originalPdfUrl, prefijo: prefijo || prefijoDoc, identificacion },
        tipo: 'SOLICITUD',
        correo,
        cc: ccEmails,
        pdfBuffer: req.file.buffer,
      }).catch(err => {
        console.error(`[logysign] Error enviando email de notificación para ${uuid} (no bloqueante):`, err.message);
      });
      correoEnviado = true;
    }

    // Retiro confirmado por Jurídica: se escribe en la vinculación y se avisa a los responsables
    let retiro = null;
    if (retiroJuridica) {
      try {
        const r = await confirmarRetiroJuridica({
          idLogysign: uuid, identificacion, motivo: retiroJuridica.motivo, fechaRetiro, usuario: usuarioId,
        });
        retiro = { motivo: retiroJuridica.motivo.nombre, fechaRetiro, programado: r.programado };
        notificarRetiro({
          trabajador: r.vin.Trabajador || trabajador,
          identificacion: String(identificacion),
          cargo: r.vin.Cargo || cargo,
          operacion: r.vin.operacion || operacion,
          fechaIngreso: r.vin.fechaIngreso,
          fechaRetiro,
          motivoRetiro: retiroJuridica.motivo.nombre,
          registradoPor: `${usuarioLs.Nombre || usuarioId} (Jurídica)`,
          emailRegistrador: usuarioLs.Email || null,
          rolRegistrador: usuarioLs.Rol,
          origenJuridica: true,
          programado: r.programado,
          anterior: r.anterior,
        }).catch(e => console.error('[logysign retiro email]', e.message));
      } catch (e) {
        console.error('[logysign] El documento se guardó pero no se pudo marcar el retiro:', e);
        return res.json({ success: true, logysignId: uuid, correoEnviado, retiroError: `El documento se envió, pero no se pudo marcar el retiro: ${e.message}` });
      }
    }

    res.json({ success: true, logysignId: uuid, correoEnviado, retiro });
  } catch (err) {
    console.error('[logysign] Error en /api/enviar:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: FIRMAR (Incrustar firma, subir a talenthub, crear registro, notificar) ═════
router.post('/api/firmar', async (req, res) => {
  try {
    const { token, firmaBase64, usarFirmaReciente } = req.body;
    if (!token) {
      return res.status(400).json({ error: 'Token requerido' });
    }

    // 1. Fetch Dynamic_Logysign record
    const [dRows] = await pool.execute(
      `SELECT dl.*, cdt.Documento AS nombre_documento 
       FROM Dynamic_Logysign dl
       LEFT JOIN Config_Doc_Trabajador cdt ON dl.id_config_doc = cdt.Id
       WHERE dl.token = ? AND dl.estado = "PENDIENTE"`,
      [token]
    );
    if (!dRows.length) {
      return res.status(404).json({ error: 'El documento no existe, ya fue firmado o el enlace expiró' });
    }

    const logysign = dRows[0];
    if (logysign.token_expira && new Date() > new Date(logysign.token_expira)) {
      return res.status(410).json({ error: 'El enlace de firma ha expirado. Solicite un nuevo enlace a quien le envió el documento.' });
    }
    let signatureBuffer;

    if (usarFirmaReciente) {
      // Download the most recent signature from firmas-images
      const bucketFirmas = storage.bucket(process.env.BUCKET_FIRMAS || 'firmas-images');
      const [files] = await bucketFirmas.getFiles({ prefix: `${logysign.identificacion}/` });
      
      const filesSorted = files
        .filter(f => f.name.endsWith('.png'))
        .sort((a, b) => {
          const ta = new Date(a.metadata?.timeCreated || 0).getTime();
          const tb = new Date(b.metadata?.timeCreated || 0).getTime();
          return tb - ta;
        });

      if (!filesSorted.length) {
        return res.status(400).json({ error: 'No se encontró una firma previa para este trabajador.' });
      }
      
      const [buf] = await filesSorted[0].download();
      signatureBuffer = buf;
    } else {
      // Decode custom drawn signature
      if (!firmaBase64) {
        return res.status(400).json({ error: 'Debe dibujar y registrar una firma.' });
      }
      const match = firmaBase64.match(/^data:image\/(\w+);base64,(.+)$/);
      if (!match) {
        return res.status(400).json({ error: 'Formato de imagen de firma inválido.' });
      }
      signatureBuffer = Buffer.from(match[2], 'base64');

      // Save new signature to firmas-images so it becomes the latest for future requests
      const timestampFirma = Date.now();
      const signatureName = `${logysign.identificacion}/firma_${timestampFirma}.png`;
      const fileFirma = storage.bucket(process.env.BUCKET_FIRMAS || 'firmas-images').file(signatureName);
      await fileFirma.save(signatureBuffer, { contentType: 'image/png' });
    }

    // 2. Download original PDF
    const bucketPdfs = storage.bucket(process.env.BUCKET_PDFS || 'talenthub_central');
    const parsedUrl = new URL(logysign.original_pdf_url);
    const pathInBucket = parsedUrl.pathname.replace(/^\/[^\/]+\//, ''); // strip bucket name
    const originalPdfFile = bucketPdfs.file(pathInBucket);
    const [originalPdfBuffer] = await originalPdfFile.download();

    // 3. Overlay signature on PDF using pdf-lib
    const { PDFDocument, StandardFonts, rgb } = require('pdf-lib');
    const pdfDoc = await PDFDocument.load(originalPdfBuffer);
    const signatureImage = await pdfDoc.embedPng(signatureBuffer);
    const fontFecha = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const pages = pdfDoc.getPages();

    // Fecha/hora de firma (Bogotá) — se usa tanto para el sello bajo la firma
    // como para el nombre del archivo final
    const now = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota' }));
    const yyyy = now.getFullYear();
    const mm   = String(now.getMonth() + 1).padStart(2, '0');
    const dd   = String(now.getDate()).padStart(2, '0');
    const hh   = String(now.getHours()).padStart(2, '0');
    const min  = String(now.getMinutes()).padStart(2, '0');
    const ss   = String(now.getSeconds()).padStart(2, '0');
    const fechaFirmaTexto = `Firmado: ${dd}/${mm}/${yyyy} ${hh}:${min}`;

    let boxes = [];
    if (logysign.firmas_coordenadas) {
      try {
        boxes = JSON.parse(logysign.firmas_coordenadas);
      } catch (err) {
        console.warn('[logysign] Error parsing firmas_coordenadas:', err.message);
      }
    }

    if (!Array.isArray(boxes) || boxes.length === 0) {
      // Legacy single box fallback
      boxes = [{
        page: logysign.firma_page,
        x: logysign.firma_x,
        y: logysign.firma_y,
        w: logysign.firma_w,
        h: logysign.firma_h
      }];
    }

    // Embed each box
    for (const box of boxes) {
      const pageIdx = Math.min(box.page, pages.length) - 1;
      if (pageIdx >= 0 && pageIdx < pages.length) {
        const targetPage = pages[pageIdx];
        const { width: pageWidth, height: pageHeight } = targetPage.getSize();

        // Transform relative coordinate system (top-left) to PDF points (bottom-left)
        const pdfX = box.x * pageWidth;
        const pdfY = (1 - box.y - box.h) * pageHeight;
        const pdfW = box.w * pageWidth;
        const pdfH = box.h * pageHeight;

        targetPage.drawImage(signatureImage, {
          x: pdfX,
          y: pdfY,
          width: pdfW,
          height: pdfH,
        });

        // Fecha/hora de firma: discreta, centrada, justo debajo del recuadro
        const fechaFontSize = Math.max(5, Math.min(7, pdfH * 0.22));
        const fechaWidth = fontFecha.widthOfTextAtSize(fechaFirmaTexto, fechaFontSize);
        targetPage.drawText(fechaFirmaTexto, {
          x: pdfX + (pdfW - fechaWidth) / 2,
          y: Math.max(pdfY - fechaFontSize - 2, 2),
          size: fechaFontSize,
          font: fontFecha,
          color: rgb(0.45, 0.45, 0.45),
        });
      }
    }

    const signedPdfBytes = await pdfDoc.save();

    // 4. Upload signed PDF
    const timestampStr = `${yyyy}${mm}${dd}${hh}${min}${ss}`;

    const finalPdfName = `${logysign.identificacion}/${logysign.identificacion}.${logysign.prefijo}.${timestampStr}.pdf`;
    const finalPdfFile = bucketPdfs.file(finalPdfName);
    
    await finalPdfFile.save(Buffer.from(signedPdfBytes), { contentType: 'application/pdf' });
    const finalPdfUrl = `https://storage.googleapis.com/${bucketPdfs.name}/${finalPdfName}`;

    // 5-7. Estado FIRMADO y registro en Cloud Docs juntos: si algo falla, el documento sigue
    // PENDIENTE (y se borra el PDF recién subido) en vez de quedar firmado sin documento.
    // El UPDATE reclama el registro: si dos firmas llegan a la vez, solo una lo procesa.
    const [vRows] = await pool.execute(
      'SELECT Estado FROM `Maestro_Vinculación` WHERE Identificación = ? ORDER BY `Fecha de Ingreso` DESC LIMIT 1',
      [logysign.identificacion]
    );
    const estadoTrabajador = vRows.length ? vRows[0].Estado : 'Activo';
    const docTrabajadorId = `logysign-${logysign.id}`;

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      const [claim] = await conn.execute(
        'UPDATE Dynamic_Logysign SET estado = "FIRMADO" WHERE token = ? AND estado = "PENDIENTE"',
        [token]
      );
      if (!claim.affectedRows) {
        // Otra firma simultánea ganó; su PDF puede tener este mismo nombre, así que no se borra
        await conn.rollback();
        return res.status(409).json({ error: 'Este documento ya fue firmado.' });
      }
      await conn.execute(
        `INSERT INTO Maestro_docTrabajador
         (id, Validación, Regional, Operación, Identificación, Estado, Fecha_Ingreso,
          TipoDocumento, Prefijo, Doc, Observaciones, Visualizar, Solicitud, Justificacion_Solicitud, Usuario, FechaRegistro)
         VALUES (?, 'PEND', ?, ?, ?, ?, ?, ?, ?, ?, 'Cargado desde el modulo logysign', NULL, NULL, NULL, ?, NOW())`,
        [
          docTrabajadorId,
          logysign.regional,
          logysign.operacion,
          logysign.identificacion,
          estadoTrabajador,
          logysign.fecha_ingreso,
          logysign.id_config_doc,
          logysign.prefijo,
          finalPdfUrl,
          logysign.usuario_creador
        ]
      );
      await conn.commit();
    } catch (errTx) {
      await conn.rollback().catch(() => {});
      await finalPdfFile.delete().catch(() => {});
      throw errTx;
    } finally {
      conn.release();
    }

    // 8. Get final CC notification emails list
    const ccEmails = await obtenerCcEmails(logysign.usuario_creador, logysign.identificacion, logysign.id_config_doc);

    const scheme = req.secure ? 'https' : 'http';
    const host = req.get('host');
    const finalPdfProxyUrl = `${scheme}://${host}/logysign/api/signed-pdf/${logysign.id}`;

    // 9. Send email notification
    const mailBody = `
      <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;padding:24px;border:1px solid #edf2f7;border-radius:8px;box-shadow:0 4px 12px rgba(0,0,0,0.05)">
${encabezadoLogo('#27ae60')}
        <div style="padding:24px;background:#ffffff">
          <h2 style="color:#1e8449;margin:0 0 12px;font-size:1.3rem">Documento Firmado Completado</h2>
          <p style="font-size:1.05rem;color:#2d3748">Hola,</p>
          <p style="color:#4a5568;line-height:1.6">Se informa que el colaborador <strong>${logysign.nombre_trabajador}</strong> ha completado exitosamente la firma del documento.</p>
          
          <table style="width:100%;border-collapse:collapse;margin:20px 0;font-size:0.9rem">
            <tr style="background:#f7fafc"><td style="padding:10px;font-weight:bold;color:#4a5568;width:35%">Trabajador</td><td style="padding:10px">${logysign.nombre_trabajador} (${logysign.identificacion})</td></tr>
            <tr><td style="padding:10px;font-weight:bold;color:#4a5568">Cargo</td><td style="padding:10px">${logysign.cargo || '—'}</td></tr>
            <tr style="background:#f7fafc"><td style="padding:10px;font-weight:bold;color:#4a5568">Operación</td><td style="padding:10px">${logysign.operacion || '—'}</td></tr>
            <tr><td style="padding:10px;font-weight:bold;color:#4a5568">Documento</td><td style="padding:10px">${logysign.nombre_documento || logysign.prefijo}</td></tr>
            <tr style="background:#f7fafc"><td style="padding:10px;font-weight:bold;color:#4a5568">Fecha Firma</td><td style="padding:10px">${new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' })}</td></tr>
          </table>

          <div style="text-align:center;margin:32px 0">
            <a href="${finalPdfProxyUrl}" target="_blank" style="background:#27ae60;color:#ffffff;padding:14px 28px;text-decoration:none;font-weight:bold;border-radius:6px;display:inline-block;box-shadow:0 4px 6px rgba(39,174,96,0.15)">Ver Documento Firmado</a>
          </div>
        </div>
        <div style="background:#f7fafc;padding:16px;border-bottom-left-radius:8px;border-bottom-right-radius:8px;text-align:center;border-top:1px solid #edf2f7">
          <p style="font-size:0.8rem;color:#a0aec0;margin:0">Este es un correo automático. Por favor no responda directamente a este mensaje.</p>
        </div>
      </div>
    `;

    // Sin await: el documento firmado ya quedó guardado (PDF + registro), el aviso por correo
    // a los destinatarios en copia es secundario y no debe retrasar la confirmación al
    // colaborador que acaba de firmar. Respeta 'Habilitar notificaciones de correo en LogySign'.
    const cfgFirma = await obtenerConfigLogysign();
    if (cfgFirma.notificaciones && ccEmails.length) transporter.sendMail({
      from: `"LOG&SER Gestión Documental" <${process.env.EMAIL_FROM || 'noreply@logyser.com'}>`,
      to: ccEmails.join(', '),
      subject: `LOG&SER: Documento firmado completado (${logysign.nombre_documento || logysign.prefijo}) — ${logysign.nombre_trabajador}`,
      html: mailBody,
      attachments: [LOGO_HEADER_ATTACHMENT],
    }).catch(err => {
      console.error(`[logysign] Error enviando email de documento firmado para ${logysign.id} (no bloqueante):`, err.message);
    });

    // 10. Conservar el PDF temporal original como respaldo de auditoría
    // (Mantiene vivo original_pdf_url en Dynamic_Logysign y permite reconstrucción ante cualquier pérdida)
    console.log(`[logysign] PDF original sin firmar conservado para auditoría en: ${pathInBucket}`);

    res.json({ success: true, pdfUrl: `/logysign/api/signed-pdf/${logysign.id}` });
  } catch (err) {
    console.error('[logysign] Error en /api/firmar:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
