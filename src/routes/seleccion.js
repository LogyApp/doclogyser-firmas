const express = require('express');
const path = require('path');
const fs = require('fs');
const multer = require('multer');
const { Storage } = require('@google-cloud/storage');
const { GoogleAuth } = require('google-auth-library');
const pool = require('../services/db');
const crypto = require('crypto');
const { notificarBloqueoAspirante, enviarCorreoPortalAspirante, correoUsuarioPorId } = require('../services/email');
const { notificarNuevoIngreso } = require('../services/notificacionIngreso');
const {
  obtenerDocsFirmaParaOperacion,
  obtenerDatosAspiranteParaFirma,
  generarHtmlVistaFirma,
  procesarFirmaDocumento
} = require('../services/seleccionFirmas');
const { obtenerDocsSeleccion, ID_HOJA_VIDA, ID_OTROSI_ACOSO, obtenerDocOtrosiAcoso, MARCA_HV_ASPIRANTE, rutaHvAspirante, validarPasoEnProceso, validarFirmasParaContratar, puedeDesbloquearAspirante, puedeIniciarReingreso, prefijosConservarReingreso, puedeRegenerarHv } = require('../services/docsSeleccion');
const { regenerarHojaVidaAspirante } = require('../services/hojaVidaService');
const { motivoBloqueoFirma, regenerarDocumentoFirmado } = require('../services/seleccionFirmas');
const { avisarFirmasCompletas } = require('../services/avisosSeleccion');
const { crearNotificacionCargaDocumentosAspirante } = require('../services/notificacionesService');
const firmaUnica = require('../services/firmaUnica');
const { programarRelleno } = require('../services/rellenoAsistencia');
const { generarHtmlFirmaUnica } = require('../services/vistaFirmaUnica');
const { generarHtmlRenovacionPortal } = require('../services/vistaRenovacionPortal');
const docSstPortal = require('../services/docSstPortal');
const renovacionDocs = require('../services/renovacionDocs');
const { obtenerSalarioPredeterminado, validarSalario } = require('../services/salarioContratacion');
const reingresos = require('../services/reingresosJuridica');

// Multer in-memory storage
const { opcionesSubida } = require('../middleware/seguridad');
const upload = multer({ storage: multer.memoryStorage(), ...opcionesSubida() }); // 30 MB, 30 archivos, sin programas ni scripts

// Google Cloud Storage configuration
const storage = process.env.GCS_KEYFILE
  ? new Storage({ keyFilename: path.resolve(process.env.GCS_KEYFILE) })
  : new Storage();

const BUCKET_ASPIRANTES = process.env.BUCKET_ASPIRANTES || 'hojas_vida_logyser';
const BUCKET_EMPLEADOS = process.env.BUCKET_PDFS || 'talenthub_central';

function getBucketAspirantes() {
  return storage.bucket(BUCKET_ASPIRANTES);
}

function getBucketEmpleados() {
  return storage.bucket(BUCKET_EMPLEADOS);
}

// ─── Document AI Invocation ──────────────────────────────────────────────────
async function extractFieldsFromBuffer(fileBuffer, mimeType, pages = null) {
  const authOptions = { scopes: 'https://www.googleapis.com/auth/cloud-platform' };
  if (process.env.GCS_KEYFILE) {
    authOptions.keyFilename = path.resolve(process.env.GCS_KEYFILE);
  }
  const auth = new GoogleAuth(authOptions);
  const client = await auth.getClient();
  const credentials = await client.getAccessToken();

  const projectId = process.env.DOCAI_PROJECT_ID;
  const location = process.env.DOCAI_LOCATION || 'us';
  const processorId = process.env.DOCAI_PROCESSOR_ID;
  const url = `https://${location}-documentai.googleapis.com/v1/projects/${projectId}/locations/${location}/processors/${processorId}:process`;

  const base64Content = fileBuffer.toString('base64');
  const requestBody = {
    rawDocument: {
      content: base64Content,
      mimeType: mimeType,
    },
  };

  if (mimeType === 'application/pdf' && Array.isArray(pages) && pages.length > 0) {
    requestBody.processOptions = {
      individualPageSelector: {
        pages: pages
      }
    };
  }

  console.log(`[DocAI Selection] Invoking Document AI: ${url}`);
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${credentials.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
    });
  } catch (fetchErr) {
    console.warn(`[DocAI Selection] Regional fetch failed, retrying with global endpoint... Error: ${fetchErr.message}`);
    const fallbackUrl = `https://documentai.googleapis.com/v1/projects/${projectId}/locations/${location}/processors/${processorId}:process`;
    response = await fetch(fallbackUrl, {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${credentials.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
    });
  }

  if (!response.ok) {
    const errorText = await response.text();
    console.error('[DocAI Selection] API Error:', errorText);
    throw new Error(`Document AI API error: ${errorText}`);
  }

  const data = await response.json();
  return data.document;
}

// ─── Normalization & Matching Helpers ─────────────────────────────────────────
const normalizeText = (text) =>
  (text ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\d+/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const STOPWORDS = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'en', 'y', 'a', 'al', 'por', 'con', 'para']);

function matchScore(candidate, extracted) {
  const words = normalizeText(candidate).split(/\s+/).filter(w => w.length > 2 && !STOPWORDS.has(w));
  if (words.length === 0) return 0;
  const extractedNorm = normalizeText(extracted);
  const matched = words.filter(w => extractedNorm.includes(w));
  return matched.length / words.length;
}

let cachedCiudades = null;
let cachedDocs = null;

async function getCachedCiudades() {
  if (cachedCiudades) return cachedCiudades;
  console.log('[Cache] Loading Config_Ciudades into cache...');
  const [rows] = await pool.execute('SELECT Ciudad, Departamento, Pais FROM Config_Ciudades');
  cachedCiudades = rows;
  return cachedCiudades;
}

async function getCachedDocs() {
  if (cachedDocs) return cachedDocs;
  console.log('[Cache] Loading Config_Doc_Trabajador into cache...');
  const [rows] = await pool.execute('SELECT Id, Prefijo, Documento FROM Config_Doc_Trabajador');
  cachedDocs = rows;
  return cachedDocs;
}

async function getPrefijo(docTitle) {
  const allRows = await getCachedDocs();
  const exactMatch = allRows.find(r => r.Documento && r.Documento.trim().toLowerCase() === docTitle.trim().toLowerCase());
  if (exactMatch) {
    return { idConfig: exactMatch.Id, prefijo: exactMatch.Prefijo, documento: exactMatch.Documento };
  }

  const THRESHOLD = 0.6;
  let best = null;
  let bestScore = 0;

  for (const row of allRows) {
    const score = matchScore(row.Documento, docTitle);
    if (score > bestScore) {
      bestScore = score;
      best = row;
    }
  }

  if (best && bestScore >= THRESHOLD) {
    return { idConfig: best.Id, prefijo: best.Prefijo, documento: best.Documento };
  }
  return null;
}

async function matchCity(lugar) {
  if (!lugar) return null;
  const lugarNorm = normalizeText(lugar);
  const rows = await getCachedCiudades();
  return rows.find(r => normalizeText(r.Ciudad) === lugarNorm) || null;
}

async function matchBirthPlace(lugar) {
  if (!lugar) return null;
  const match = lugar.match(/^([^(]+)\s*(?:\(([^)]+)\))?$/);
  if (!match) return null;
  const city = match[1].trim();
  const dept = match[2] ? match[2].trim() : '';

  const cityNorm = normalizeText(city);
  const deptNorm = normalizeText(dept);

  const rows = await getCachedCiudades();
  
  if (dept) {
    const found = rows.find(r => normalizeText(r.Ciudad) === cityNorm && normalizeText(r.Departamento) === deptNorm);
    if (found) return found;
  }
  return rows.find(r => normalizeText(r.Ciudad) === cityNorm) || null;
}

function getMimeType(extension) {
  const mimeTypes = {
    '.pdf': 'application/pdf',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.tiff': 'image/tiff',
    '.bmp': 'image/bmp'
  };
  return mimeTypes[extension.toLowerCase()] || 'application/octet-stream';
}

function splitNames(fullName) {
  if (!fullName) return { first: '', second: '' };
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { first: '', second: '' };
  const first = parts[0];
  const second = parts.slice(1).join(' ');
  return { first, second };
}

function normalizarFecha(str) {
  if (!str) return null;
  if (str instanceof Date || Object.prototype.toString.call(str) === '[object Date]') {
    if (isNaN(str.getTime())) return null;
    // Formato local YYYY-MM-DD
    const yyyy = str.getFullYear();
    const mm = String(str.getMonth() + 1).padStart(2, '0');
    const dd = String(str.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  if (typeof str !== 'string') {
    str = String(str);
  }
  str = str.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;

  // Limpiar horas (ej. 00:00:00) si vienen incluidas
  const cleanStr = str.split(/\s+/)[0];
  
  const parts = cleanStr.split(/[-/]/);
  if (parts.length === 3) {
    const p0 = parts[0].padStart(2, '0');
    let p1 = parts[1].toLowerCase();
    let p2 = parts[2];
    
    // Map Spanish month abbreviations/names
    const MESES = {
      ene: '01', enero: '01',
      feb: '02', febrero: '02',
      mar: '03', marzo: '03',
      abr: '04', abril: '04',
      may: '05', mayo: '05',
      jun: '06', junio: '06',
      jul: '07', julio: '07',
      ago: '08', agosto: '08',
      sep: '09', septiembre: '09',
      oct: '10', octubre: '10',
      nov: '11', noviembre: '11',
      dic: '12', diciembre: '12'
    };
    
    if (MESES[p1]) {
      p1 = MESES[p1];
    } else {
      p1 = p1.padStart(2, '0');
    }
    
    if (p2.length === 4) {
      // DD/MM/YYYY -> YYYY-MM-DD
      return `${p2}-${p1}-${p0}`;
    } else if (p0.length === 4) {
      // YYYY/MM/DD -> YYYY-MM-DD
      p2 = p2.padStart(2, '0');
      return `${p0}-${p1}-${p2}`;
    }
  }

  const d = new Date(str);
  if (!isNaN(d.getTime())) {
    // Formato local YYYY-MM-DD
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  return null;
}

// Helper to save file to GCS and update DB
async function guardarArchivo(id_aspirante, id_config_doc, file) {
  const [datos] = await pool.execute(
    `SELECT a.identificacion, c.Prefijo, c.Documento 
     FROM Dynamic_hv_aspirante a 
     JOIN Config_Doc_Trabajador c ON c.Id = ? 
     WHERE a.id_aspirante = ?`,
    [id_config_doc, id_aspirante]
  );

  if (datos.length === 0) throw new Error('Datos no encontrados para el aspirante o documento');

  const { identificacion, Prefijo, Documento } = datos[0];
  const extension = path.extname(file.originalname);

  // Hoja de Vida (Id 30): la que se carga a mano es la versión del aspirante. Va en un
  // archivo aparte para no sobrescribir la que genera el sistema y se marca en observaciones.
  if (Number(id_config_doc) === ID_HOJA_VIDA) {
    const nombrePropio = `${identificacion}.${Prefijo}.${id_aspirante}.ASPIRANTE${extension}`;
    const rutaPropia = `${identificacion}/${nombrePropio}`;
    const bucketHv = getBucketAspirantes();
    const [hvRows] = await pool.execute(
      'SELECT observaciones FROM Dynamic_hv_documentos WHERE id_aspirante = ? AND id_config_doc = ?',
      [id_aspirante, id_config_doc]
    );
    const rutaAnterior = hvRows.length ? rutaHvAspirante(hvRows[0].observaciones) : null;
    await bucketHv.file(rutaPropia).save(file.buffer, { contentType: file.mimetype || 'application/pdf' });
    if (rutaAnterior && rutaAnterior !== rutaPropia) await bucketHv.file(rutaAnterior).delete().catch(() => {});
    await pool.execute(
      `INSERT INTO Dynamic_hv_documentos (id_aspirante, id_config_doc, gcs_path, estado, fuente, observaciones)
       VALUES (?, ?, ?, 'Pendiente', 'Carga Manual', ?)
       ON DUPLICATE KEY UPDATE observaciones = VALUES(observaciones), fecha_actualizacion = CURRENT_TIMESTAMP`,
      [id_aspirante, id_config_doc, rutaPropia, `${MARCA_HV_ASPIRANTE}: ${rutaPropia}`]
    );
    return nombrePropio;
  }

  const nombreArchivo = `${identificacion}.${Prefijo}.${id_aspirante}${extension}`;
  const gcsPath = `${identificacion}/${nombreArchivo}`; 

  const bucket = getBucketAspirantes();
  const blob = bucket.file(gcsPath);
  
  await blob.save(file.buffer, { contentType: file.mimetype || 'application/pdf' });

  await pool.execute(
    `INSERT INTO Dynamic_hv_documentos (id_aspirante, id_config_doc, gcs_path, estado) 
     VALUES (?, ?, ?, 'Pendiente') 
     ON DUPLICATE KEY UPDATE gcs_path = VALUES(gcs_path), estado = VALUES(estado), fecha_actualizacion = CURRENT_TIMESTAMP`,
    [id_aspirante, id_config_doc, gcsPath]
  );

  // Background training collection for Document AI
  try {
    const { registrarEntrenamientoDocumentIA } = require('../services/documentAiTraining');
    registrarEntrenamientoDocumentIA(identificacion, Documento, file.buffer, file.mimetype);
  } catch (errDocAi) {
    console.warn('[DocAI Training] Call initialization failed:', errDocAi.message);
  }

  return nombreArchivo;
}

const router = express.Router();
const { requerirSesion } = require('../middleware/sesion');

// Rutas públicas del portal de aspirantes/candidatos (sin login de ERP)
function esRutaPublicaSeleccion(req) {
  const p = req.path || '';
  if (p.startsWith('/portal/')) return true;
  if (p.startsWith('/firma-unica/')) return true;
  if (p.startsWith('/firmar/')) return true;
  if (['/api/classify-doc', '/api/confirm-doc', '/upload-multiple', '/delete-doc', '/api/ciudades', '/api/regionales'].includes(p)) return true;
  if (p.startsWith('/api/operaciones/')) return true;
  return false;
}

const exigirSesionSeleccion = requerirSesion();
router.use((req, res, next) => {
  if (esRutaPublicaSeleccion(req)) return next();
  return exigirSesionSeleccion(req, res, next);
});

// ══════════════════════════════════════════════════════════════
// Vistas (páginas HTML)
// ══════════════════════════════════════════════════════════════

// Portal del Aspirante
router.get('/portal/:uuid', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  const { uuid } = req.params;
  const usuario = req.query.usuario || '';
  

  try {
    // Renovación de documentos (Cloud-Docs): lo que ya firmó queda al día antes de pintar el portal
    await renovacionDocs.conciliar({ idAspirante: uuid }).catch(err => console.warn('[Portal Aspirante] Renovación:', err.message));
    const modo = renovacionDocs.modoRenovacion(req.query.renovacion);
    if (req.query.renovacion && !modo) return res.status(400).send('El enlace de renovación no es válido.');
    if (!modo && req.query.portal !== 'general' && await renovacionDocs.tieneRenovacion(uuid).catch((err) => {
      console.warn('[Portal Aspirante] No se pudo identificar la renovación:', err.message);
      return false;
    })) {
      return res.redirect(renovacionDocs.urlPortalRenovacion(uuid, '1', '', usuario));
    }
    const [ [aspiranteRows], [cargados], docsSel ] = await Promise.all([
      pool.execute('SELECT primer_nombre, identificacion, pdf_public_url, estado_proceso, docs_pendientes_vinculacion, IdRequisicion FROM Dynamic_hv_aspirante WHERE id_aspirante = ?', [uuid]),
      pool.execute('SELECT id_config_doc, estado, gcs_path, observaciones FROM Dynamic_hv_documentos WHERE id_aspirante = ?', [uuid]),
      obtenerDocsSeleccion()
    ]);

    if (aspiranteRows.length === 0) {
      return res.status(404).send("Aspirante no encontrado");
    }

    // Documentos del aspirante (Config_Doc_Trabajador "1.") con la etiqueta del portal.
    // La Hoja de Vida va aparte, en su propio bloque opcional al final.
    const docsAspirante = docsSel.aspirante
      .filter(d => d.id !== ID_HOJA_VIDA)
      .map(d => ({ id: d.id, nombre: d.etiqueta }));

    const asp = aspiranteRows[0];
    const nombre = asp.primer_nombre || 'Aspirante';
    if (modo) {
      if (asp.estado_proceso === 'bloqueado') return res.status(403).send('El acceso al portal está bloqueado. Contacta a Selección.');
      const filas = await renovacionDocs.documentosPortal(uuid, modo);
      if (!filas.length && modo !== '1') return res.status(404).send('Esta renovación no pertenece a este trabajador o ya no está disponible.');
      const seleccion = filas.filter((f) => f.origen === 'Seleccion').map((f) => ({
        nombre: f.nombre_documento, firmado: f.estado === 'Firmado',
      }));
      // Si el trabajador ya firmó el Otrosí de Acoso Sexual/VBG (Id 106) por fuera de la renovación
      // (ej. desde el Portal del Empleado), mostrarlo también como "✓ Firmado" en la lista de chequeo.
      const otrosiEnFilas = filas.some((f) => f.origen === 'Seleccion' && Number(f.documento) === ID_OTROSI_ACOSO);
      if (!otrosiEnFilas && asp.identificacion) {
        const yaHv = cargados.some((c) => Number(c.id_config_doc) === ID_OTROSI_ACOSO && ['firmado', 'aprobado'].includes(String(c.estado || '').trim().toLowerCase()) && c.gcs_path);
        let yaMdt = false;
        if (!yaHv) {
          const [[rMdt]] = await pool.execute(
            `SELECT 1 FROM Maestro_docTrabajador
              WHERE \`Identificación\` = ? AND TipoDocumento = ?
                AND COALESCE(\`Validación\`, '') NOT IN ('DESACTUALIZADO', 'ERROR')
                AND Doc IS NOT NULL LIMIT 1`,
            [String(asp.identificacion), String(ID_OTROSI_ACOSO)]
          ).catch(() => [[null]]);
          yaMdt = !!rMdt;
        }
        if (yaHv || yaMdt) {
          const metaOtrosi = await obtenerDocOtrosiAcoso();
          seleccion.unshift({ nombre: metaOtrosi.nombre, firmado: true });
        }
      }
      const sst = await renovacionDocs.documentosSstPortal(uuid, filas, req);
      return res.send(generarHtmlRenovacionPortal({
        nombre, renovacion: filas.length ? filas[0].renovacion_nombre : '',
        seleccion, sst, siguiente: renovacionDocs.urlSiguienteRenovacion(uuid, modo, usuario),
      }));
    }
    const pdfUrlRaw = (asp.pdf_public_url || '').trim();
    const pdfUrl = pdfUrlRaw ? `${pdfUrlRaw}${pdfUrlRaw.includes('?') ? '&' : '?'}v=${Date.now()}` : '';

    let operacionAspirante = '';
    const tieneRequisicion = !!(asp.IdRequisicion && String(asp.IdRequisicion).trim());
    if (tieneRequisicion) {
      const [reqRows] = await pool.execute(
        'SELECT `Operación` FROM Dynamic_Requisiciones WHERE IdRequisicion = ? LIMIT 1',
        [asp.IdRequisicion]
      );
      if (reqRows.length > 0) {
        operacionAspirante = (reqRows[0]['Operación'] || '').toString().trim();
      }
    } else {
      // Buscar en Maestro_Vinculación si viene desde vinculación/CloudDocs
      const [vRows] = await pool.execute(
        'SELECT `Operación` FROM Maestro_Vinculación WHERE `Identificación` = ? ORDER BY `Fecha de Ingreso` DESC LIMIT 1',
        [asp.identificacion]
      );
      if (vRows.length > 0) {
        operacionAspirante = (vRows[0]['Operación'] || '').toString().trim();
      }
    }

    const docsFirmaFiltrados = (await obtenerDocsFirmaParaOperacion(operacionAspirante))
      .map(d => ({ ...d, nombre: d.etiqueta }));

    const mapaDocs = {};
    cargados.forEach(c => {
      mapaDocs[c.id_config_doc] = { estado: c.estado, path: c.gcs_path };
    });

    try {
      const [docsTrab] = await pool.execute(
        'SELECT TipoDocumento, Doc FROM Maestro_docTrabajador WHERE `Identificación` = ?',
        [asp.identificacion]
      );
      docsTrab.forEach(dt => {
        const id = Number(dt.TipoDocumento);
        if (!mapaDocs[id]) {
          mapaDocs[id] = { estado: 'Firmado', path: dt.Doc, carpeta: true };
        } else {
          mapaDocs[id].enCarpeta = true;
        }
      });
    } catch (errMdt) {
      console.warn('[Portal Aspirante] No se pudo consultar Maestro_docTrabajador:', errMdt.message);
    }
    // Documentos con renovación pendiente: se muestran por firmar aunque ya estén firmados o aprobados
    const renovar = await renovacionDocs.pendientesSeleccion(asp.identificacion).catch(() => new Set());
    renovar.forEach(id => { mapaDocs[id] = { ...(mapaDocs[id] || {}), estado: 'Pendiente', renovar: true }; });

    const docHv = docsSel.aspirante.find(d => d.id === ID_HOJA_VIDA);
    const filaHv = cargados.find(c => Number(c.id_config_doc) === ID_HOJA_VIDA);
    const hvPropiaPath = filaHv ? rutaHvAspirante(filaHv.observaciones) : null;
    const docsSst = await docSstPortal.enlacesPortal(uuid, req).catch(err => { console.warn('[Portal Aspirante] Documentos SST:', err.message); return []; });
    res.send(generarHtmlPortal(uuid, nombre, docsAspirante, mapaDocs, pdfUrl, usuario, asp.estado_proceso, docsFirmaFiltrados, tieneRequisicion || Boolean(operacionAspirante), docHv ? docHv.etiqueta : undefined, hvPropiaPath, Boolean(asp.docs_pendientes_vinculacion), docsSst));
  } catch (error) {
    console.error("Error en Portal Aspirante:", error);
    res.status(500).send("Error interno al cargar el portal");
  }
});

router.get('/portal/:uuid/renovacion-siguiente', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  const modo = renovacionDocs.modoRenovacion(req.query.renovacion || '1');
  if (!modo) return res.status(400).send('El enlace de renovación no es válido.');
  try {
    const { uuid } = req.params;
    await renovacionDocs.conciliar({ idAspirante: uuid });
    const filas = await renovacionDocs.documentosPortal(uuid, modo);
    if (!filas.length && modo !== '1') return res.status(404).send('Esta renovación no pertenece a este trabajador o ya no está disponible.');
    const seleccion = filas.some((f) => f.origen === 'Seleccion' && f.estado === 'Pendiente');
    const usuario = req.query.usuario || '';
    if (seleccion) {
      // Verifica que realmente haya al menos un paso firmable en Selección antes de redirigir;
      // si todos los pendientes de Selección están no disponibles (ej. manual sin publicar),
      // continúa hacia los documentos SST en lugar de entrar en bucle infinito.
      const datosFirma = await firmaUnica.obtenerPasos(uuid, { renovacion: modo }).catch(() => null);
      if (datosFirma && Array.isArray(datosFirma.pasos) && datosFirma.pasos.length > 0) {
        const params = new URLSearchParams({ renovacion: modo });
        if (usuario) params.set('usuario', usuario);
        return res.redirect(`/seleccion/firma-unica/${encodeURIComponent(uuid)}?${params}`);
      }
    }
    const sst = await renovacionDocs.documentosSstPortal(uuid, filas, req);
    const siguiente = sst.find((d) => !d.firmado && d.enlace);
    if (siguiente) {
      const url = docSstPortal.conRenovacion(siguiente.enlace, modo);
      return res.redirect(url);
    }
    const noDisponible = sst.find((d) => !d.firmado && !d.enlace);
    if (noDisponible) return res.status(409).send('Un documento SST ya no está disponible. Contacta a SST para volver a habilitarlo.');
    return res.redirect(renovacionDocs.urlPortalRenovacion(uuid, modo, '', usuario));
  } catch (err) {
    console.error('[Portal Aspirante] Siguiente documento de renovación:', err);
    res.status(500).send('No se pudo continuar con la renovación. Intenta de nuevo.');
  }
});

// Habilitar Doc. SST (Panel Admin del aspirante y Cloud-Docs): estado de cada documento y habilitación
router.get('/api/doc-sst/:uuid', async (req, res) => {
  try {
    res.json(await docSstPortal.estado(req.params.uuid, String(req.query.usuario || ''), req));
  } catch (err) {
    console.error('[seleccion] GET /api/doc-sst:', err);
    res.status(500).json({ error: 'No se pudieron consultar los documentos SST' });
  }
});

router.post('/api/doc-sst/:uuid/habilitar', async (req, res) => {
  try {
    const r = await docSstPortal.habilitar(req.params.uuid, (req.body || {}).claves, String(req.query.usuario || ''), req);
    if (r.error) return res.status(r.status || 400).json({ error: r.error });
    res.json(r);
  } catch (err) {
    console.error('[seleccion] POST /api/doc-sst/habilitar:', err);
    res.status(500).json({ error: 'No se pudieron habilitar los documentos SST' });
  }
});

router.post('/api/doc-sst/:uuid/deshabilitar', async (req, res) => {
  try {
    const r = await docSstPortal.deshabilitar(req.params.uuid, (req.body || {}).claves, String(req.query.usuario || ''), req);
    if (r.error) return res.status(r.status || 400).json({ error: r.error });
    res.json(r);
  } catch (err) {
    console.error('[seleccion] POST /api/doc-sst/deshabilitar:', err);
    res.status(500).json({ error: 'No se pudieron deshabilitar los documentos SST' });
  }
});

// Panel Administrativo del Aspirante
// Reingresos (aval de Jurídica) para el panel Admin: si es reingreso, la solicitud vigente y permisos.
// Si falta la migración o algo falla, el panel funciona como antes (null).
async function infoReingresoAdmin(idAspirante, a, usuario) {
  try {
    const noAptoEstado = reingresos.normalizar(a.estado_proceso) === reingresos.normalizar(reingresos.ESTADO_NO_APTO);
    const det = await reingresos.detectarReingreso(a.identificacion);
    const solicitud = await reingresos.solicitudVigente(idAspirante, a.proceso_numero);
    if (!det.esReingreso && !solicitud && !noAptoEstado) return null;
    const cfg = await reingresos.obtenerConfigReingresos();
    const u = await reingresos.usuarioPorId(usuario);
    const rol = u ? u.Rol : '';
    const previo = await reingresos.ultimoNoApto(a.identificacion);
    const pendiente = !!solicitud && ['PENDIENTE', 'PROCESANDO'].includes(solicitud.estado);
    const noApto = noAptoEstado || (!!solicitud && solicitud.estado === 'NO APTO');
    return {
      requiereAval: det.requiereAval && a.estado_proceso !== 'contratado' && !pendiente && !noApto,
      activo: det.activo,
      anterior: det.anterior,
      pendiente,
      noApto,
      apto: !!solicitud && solicitud.estado === 'APTO',
      solicitud: solicitud ? {
        id: solicitud.id,
        estado: solicitud.estado,
        fechaSolicitud: reingresos.fechaISO(solicitud.fecha_solicitud),
        solicitadoNombre: solicitud.solicitado_nombre || solicitud.solicitado_por || '',
        fechaDecision: reingresos.fechaISO(solicitud.fecha_decision),
        decididoNombre: solicitud.decidido_nombre || solicitud.decidido_por || '',
        observaciones: solicitud.observaciones || '',
        documentoUrl: solicitud.documento_path ? `https://storage.googleapis.com/${BUCKET_ASPIRANTES}/${solicitud.documento_path}` : '',
      } : null,
      noAptoPrevio: !noApto && previo ? { fecha: reingresos.fechaISO(previo.fecha_decision), por: previo.decidido_nombre || '' } : null,
      puedeAnular: pendiente && solicitud.estado === 'PENDIENTE' && (solicitud.solicitado_por === usuario || reingresos.rolEn(cfg.rolesAnulan, rol)),
      puedeReabrir: noApto && reingresos.rolEn(cfg.rolesReabren, rol),
    };
  } catch (err) {
    if (!['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(err.code)) console.error('[seleccion] Info de reingreso:', err.message);
    return null;
  }
}

router.get('/admin/:uuid', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  const { uuid } = req.params;
  const usuario = req.query.usuario || '';


  try {
    const [
      [aspiranteRows],
      [cargados],
      [todasRequisiciones],
      docsSel,
      procesosAnteriores
    ] = await Promise.all([
      pool.execute(
        `SELECT a.primer_nombre, a.segundo_nombre, a.primer_apellido, a.segundo_apellido, 
                a.identificacion, a.estado_proceso, a.IdRequisicion, a.pdf_public_url,
                a.telefono, a.correo_electronico, a.proceso_numero,
                r.\`Requisición\`, r.\`Operación\`, r.\`Cargo Requerido\`, r.\`Fecha Requisición\`, r.\`Regional\`, r.\`Estado\` AS req_estado, r.\`N° Personas Requeridas\`
         FROM Dynamic_hv_aspirante a
         LEFT JOIN Dynamic_Requisiciones r ON r.IdRequisicion = a.IdRequisicion
         WHERE a.id_aspirante = ? LIMIT 1`, 
        [uuid]
      ),
      pool.execute('SELECT id_config_doc, estado, gcs_path, observaciones, fuente FROM Dynamic_hv_documentos WHERE id_aspirante = ?', [uuid]),
      pool.execute(`
        SELECT IdRequisicion, \`Requisición\`, \`Operación\`, \`Cargo Requerido\`, \`N° Personas Requeridas\`, Estado 
        FROM Dynamic_Requisiciones 
        WHERE UPPER(TRIM(Estado)) = 'EN PROCESO'
        ORDER BY \`Fecha Requisición\` DESC, IdRequisicion DESC
      `),
      obtenerDocsSeleccion(),
      obtenerProcesosAnteriores(uuid)
    ]);

    if (aspiranteRows.length === 0) return res.status(404).send("Aspirante no encontrado");
    
    const a = aspiranteRows[0];
    const pdfUrlRaw = (a.pdf_public_url || '').trim();
    const pdfUrl = pdfUrlRaw ? `${pdfUrlRaw}${pdfUrlRaw.includes('?') ? '&' : '?'}v=${Date.now()}` : '';
    const nombreCompleto = [a.primer_nombre, a.segundo_nombre, a.primer_apellido, a.segundo_apellido]
                            .filter(n => n && n.trim() !== "").join(" ");

    let requisicionInfo = '';
    const regionalSugerida = (a['Regional'] || '').toString().trim();
    const operacionSugerida = (a['Operación'] || '').toString().trim();

    if (a.IdRequisicion) {
      const f = a['Fecha Requisición'];
      const fecStr = f instanceof Date ? f.toLocaleString('es-CO', { timeZone: 'America/Bogota' }) : f;

      requisicionInfo = [a['Requisición'], a['Operación'], a['Cargo Requerido'], fecStr]
                        .filter(x => x).map(x => String(x).trim()).join(' | ');

      const yaEnLista = todasRequisiciones.some(req => String(req.IdRequisicion) === String(a.IdRequisicion));
      if (!yaEnLista && a['Requisición']) {
        todasRequisiciones.unshift({
          IdRequisicion: a.IdRequisicion,
          'Requisición': a['Requisición'],
          'Operación': a['Operación'],
          'Cargo Requerido': a['Cargo Requerido'],
          'Fecha Requisición': a['Fecha Requisición'],
          'Regional': a['Regional'],
          'Estado': a.req_estado || 'EN PROCESO',
          'N° Personas Requeridas': a['N° Personas Requeridas']
        });
      }
    }

    // Panel Admin: nombres oficiales de Config_Doc_Trabajador y permisos de usuario en paralelo
    const [docsFirmar, puedeDesbloquear, puedeReingreso, puedeRegenerar] = await Promise.all([
      obtenerDocsFirmaParaOperacion(operacionSugerida),
      String(a.estado_proceso || '').trim().toLowerCase() === 'bloqueado'
        ? puedeDesbloquearAspirante(usuario) : Promise.resolve(false),
      a.estado_proceso === 'contratado'
        ? puedeIniciarReingreso(usuario) : Promise.resolve(false),
      puedeRegenerarHv(usuario)
    ]);

    const mapaDocs = {};
    cargados.forEach(c => { mapaDocs[c.id_config_doc] = { estado: c.estado, path: c.gcs_path, rutaPropia: rutaHvAspirante(c.observaciones), fuente: c.fuente }; });

    const reingreso = await infoReingresoAdmin(uuid, a, usuario);
    const bloqueadoAdmin = a.estado_proceso === 'contratado' || (reingreso && (reingreso.pendiente || reingreso.noApto));

    res.send(generarHtmlAdmin(
      uuid,
      {
        nombreCompleto,
        identificacion: a.identificacion,
        IdRequisicion: a.IdRequisicion,
        pdfUrl,
        requisicionInfo,
        regionalSugerida,
        operacionSugerida,
        estadoProceso: a.estado_proceso,
        puedeDesbloquear,
        puedeReingreso,
        puedeRegenerar,
        procesosAnteriores,
        telefono: a.telefono || '',
        correoElectronico: a.correo_electronico || '',
        reingreso
      },
      docsSel.aspirante, docsSel.tecnicos, docsFirmar, mapaDocs, 
      bloqueadoAdmin,
      usuario,
      todasRequisiciones
    ));
  } catch (error) {
    console.error("Error en Admin Panel:", error);
    res.status(500).send("Error interno al cargar el panel administrativo");
  }
});

// ══════════════════════════════════════════════════════════════
// Rutas de Vinculación y Comunicación del Aspirante
// ══════════════════════════════════════════════════════════════

// ══════════════════════════════════════════════════════════════
// Reingreso: un aspirante ya contratado inicia un nuevo proceso con otra requisición.
// El proceso anterior queda en Dynamic_hv_procesos y sus documentos en Dynamic_hv_documentos_historial.
// Se conservan solo los documentos configurados (talenthub/Aspirantes › Documentos que se conservan en
// un reingreso, por defecto la Cédula); el resto (incluidas las firmas) se pide de nuevo.
// Si la persona sigue activa en Activos, solo se permite si la requisición es de otro cargo.
// ══════════════════════════════════════════════════════════════
const normalizarTxt = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toUpperCase();

router.post('/iniciar-reingreso', async (req, res) => {
  const usuario = req.query.usuario || req.body.usuario || '';
  const { id_aspirante, id_requisicion } = req.body;
  const responder = (status, error) => res.status(status).json({ ok: false, error });
  let connection;
  try {
    if (!id_aspirante || !id_requisicion) return responder(400, 'Falta el aspirante o la requisición.');
    if (!(await puedeIniciarReingreso(usuario))) return responder(403, 'Tu rol no puede iniciar reingresos.');

    const [[asp]] = await pool.execute(
      'SELECT id_aspirante, identificacion, estado_proceso, IdRequisicion, proceso_numero FROM Dynamic_hv_aspirante WHERE id_aspirante = ?',
      [id_aspirante]
    );
    if (!asp) return responder(404, 'Aspirante no encontrado.');
    if (String(asp.estado_proceso || '').toLowerCase() !== 'contratado') {
      return responder(400, 'Solo se puede iniciar un reingreso a un aspirante contratado. Si está en proceso, cambia la requisición desde este panel.');
    }
    if (String(asp.IdRequisicion || '') === String(id_requisicion)) return responder(400, 'Escoge una requisición distinta a la del proceso anterior.');

    const [[reqNueva]] = await pool.execute(
      'SELECT IdRequisicion, `Requisición` AS requisicion, `Operación` AS operacion, `Cargo Requerido` AS cargo, Estado FROM Dynamic_Requisiciones WHERE IdRequisicion = ? LIMIT 1',
      [id_requisicion]
    );
    if (!reqNueva) return responder(404, 'La requisición no existe.');
    if (normalizarTxt(reqNueva.Estado) !== 'EN PROCESO') return responder(400, 'La requisición debe estar EN PROCESO.');

    // ¿Sigue activo? Solo se permite si es para otro cargo (p. ej. un ascenso)
    const [activos] = await pool.execute(
      "SELECT Cargo, `Operación` AS operacion FROM `Maestro_Vinculación` WHERE `Identificación` = ? AND Estado = 'Activo'",
      [asp.identificacion]
    );
    if (activos.length && activos.some(v => normalizarTxt(v.Cargo) === normalizarTxt(reqNueva.cargo))) {
      return responder(400, `La persona sigue activa como ${activos[0].Cargo} en ${activos[0].operacion}. Para volver a vincularla en el mismo cargo primero debe retirarse en Activos.`);
    }
    const motivo = activos.length ? `Cambio de cargo (activo como ${activos[0].Cargo})` : 'Reingreso';

    const [[reqAnterior]] = asp.IdRequisicion
      ? await pool.execute('SELECT `Operación` AS operacion, `Cargo Requerido` AS cargo FROM Dynamic_Requisiciones WHERE IdRequisicion = ? LIMIT 1', [asp.IdRequisicion])
      : [[null]];
    const procesoActual = Number(asp.proceso_numero || 1);
    const prefijos = await prefijosConservarReingreso();
    const [usuRows] = await pool.execute('SELECT Colaborador FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario]);
    const nombreUsuario = usuRows.length && usuRows[0].Colaborador ? usuRows[0].Colaborador : usuario;

    // Las firmas y cargas del nuevo proceso usan la misma ruta en el bucket de aspirantes y
    // reemplazarían los archivos de este proceso: se archiva una copia con .P{n} antes del nombre
    // de la extensión y el historial apunta a esa copia.
    const rutaArchivo = ruta => String(ruta).replace(/(\.[^./]+)?$/, m => `.P${procesoActual}${m}`);
    const bucketAsp = getBucketAspirantes();
    const archivados = {};
    const [docsCerrar] = await pool.execute('SELECT gcs_path FROM Dynamic_hv_documentos WHERE id_aspirante = ? AND gcs_path IS NOT NULL', [id_aspirante]);
    let partesCerrar = [];
    try {
      [partesCerrar] = await pool.execute('SELECT gcs_path FROM Dynamic_hv_documentos_partes WHERE id_aspirante = ? AND gcs_path IS NOT NULL', [id_aspirante]);
    } catch (e) { if (e.code !== 'ER_NO_SUCH_TABLE') throw e; }
    for (const { gcs_path } of [...docsCerrar, ...partesCerrar]) {
      if (!gcs_path || archivados[gcs_path]) continue;
      try {
        await bucketAsp.file(gcs_path).copy(bucketAsp.file(rutaArchivo(gcs_path)));
        archivados[gcs_path] = rutaArchivo(gcs_path);
      } catch (e) {
        console.error('[seleccion] Reingreso: no se pudo archivar', gcs_path, e.message);
      }
    }

    connection = await pool.getConnection();
    await connection.beginTransaction();

    await connection.query(
      `INSERT INTO Dynamic_hv_procesos
         (id_aspirante, proceso_numero, IdRequisicion, operacion, cargo, estado_final, fecha_cierre, usuario_cierre, motivo_cierre, IdRequisicion_siguiente)
       VALUES (?, ?, ?, ?, ?, ?, CONVERT_TZ(NOW(), '+00:00', '-05:00'), ?, ?, ?)`,
      [id_aspirante, procesoActual, asp.IdRequisicion || null, reqAnterior ? reqAnterior.operacion : null,
       reqAnterior ? reqAnterior.cargo : null, asp.estado_proceso, nombreUsuario, motivo, reqNueva.IdRequisicion]
    );
    // Documentos y partes del proceso que se cierra
    await connection.query(
      `INSERT INTO Dynamic_hv_documentos_historial
         (id_aspirante, proceso_numero, id_config_doc, id_plantilla, nombre_proceso, observaciones, gcs_path, estado, fecha_firma, codigo_verificacion, fecha_registro_original)
       SELECT d.id_aspirante, ?, d.id_config_doc, NULL, NULL, d.observaciones, d.gcs_path, d.estado, d.fecha_firma, d.codigo_verificacion, d.fecha_registro
         FROM Dynamic_hv_documentos d WHERE d.id_aspirante = ?`,
      [procesoActual, id_aspirante]
    );
    try {
      await connection.query(
        `INSERT INTO Dynamic_hv_documentos_historial
           (id_aspirante, proceso_numero, id_config_doc, id_plantilla, nombre_proceso, observaciones, gcs_path, estado, fecha_firma, codigo_verificacion, fecha_registro_original)
         SELECT p.id_aspirante, ?, p.id_config_doc, p.id_plantilla, p.nombre_proceso, p.observaciones, p.gcs_path, 'Firmado', p.fecha_firma, p.codigo_verificacion, p.fecha_firma
           FROM Dynamic_hv_documentos_partes p WHERE p.id_aspirante = ?`,
        [procesoActual, id_aspirante]
      );
      await connection.query('DELETE FROM Dynamic_hv_documentos_partes WHERE id_aspirante = ?', [id_aspirante]);
    } catch (errPartes) {
      if (errPartes.code !== 'ER_NO_SUCH_TABLE') throw errPartes;
    }
    for (const [original, copia] of Object.entries(archivados)) {
      await connection.query(
        'UPDATE Dynamic_hv_documentos_historial SET gcs_path = ? WHERE id_aspirante = ? AND proceso_numero = ? AND gcs_path = ?',
        [copia, id_aspirante, procesoActual, original]
      );
    }
    // Se quitan los documentos que se piden de nuevo (los archivos no se borran)
    const phPref = prefijos.length ? prefijos.map(() => '?').join(',') : "''";
    const [del] = await connection.query(
      `DELETE d FROM Dynamic_hv_documentos d JOIN Config_Doc_Trabajador c ON c.Id = d.id_config_doc
        WHERE d.id_aspirante = ? AND UPPER(c.Prefijo) NOT IN (${phPref})`,
      [id_aspirante, ...prefijos]
    );
    await connection.query(
      `UPDATE Dynamic_hv_aspirante
          SET IdRequisicion = ?, estado_proceso = 'Registro', docs_pendientes_vinculacion = 0,
              proceso_numero = ?, Usuario = ?
        WHERE id_aspirante = ?`,
      [reqNueva.IdRequisicion, procesoActual + 1, nombreUsuario, id_aspirante]
    );
    await connection.commit();

    console.log(`[seleccion] Reingreso de ${asp.identificacion} (proceso ${procesoActual + 1}) por ${usuario}: requisición ${reqNueva.requisicion}, ${del.affectedRows} documentos para cargar de nuevo.`);
    res.json({
      ok: true,
      proceso: procesoActual + 1,
      mensaje: `${motivo} iniciado (proceso ${procesoActual + 1}) con la requisición ${reqNueva.requisicion} · ${reqNueva.cargo} · ${reqNueva.operacion}. `
        + `Se conservó: ${prefijos.join(', ') || 'ningún documento'}. El aspirante debe cargar de nuevo ${del.affectedRows} documento(s) y firmar los documentos del nuevo ingreso.`
    });
  } catch (err) {
    if (connection) await connection.rollback().catch(() => {});
    console.error('[seleccion] Error al iniciar reingreso:', err);
    const falta = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(err.code);
    responder(500, falta ? 'Falta ejecutar la migración de reingresos (2026-11-20_aspirantes_reingreso.sql).' : err.message);
  } finally {
    if (connection) connection.release();
  }
});

// Historial de procesos anteriores del aspirante (reingresos)
async function obtenerProcesosAnteriores(idAspirante) {
  try {
    const [procesos] = await pool.execute(
      `SELECT p.proceso_numero, p.IdRequisicion, r.\`Requisición\` AS requisicion, p.operacion, p.cargo, p.estado_final,
              DATE_FORMAT(p.fecha_cierre, '%Y-%m-%d') AS fecha_cierre, p.usuario_cierre, p.motivo_cierre
         FROM Dynamic_hv_procesos p LEFT JOIN Dynamic_Requisiciones r ON r.IdRequisicion = p.IdRequisicion
        WHERE p.id_aspirante = ? ORDER BY p.proceso_numero`,
      [idAspirante]
    );
    if (!procesos.length) return [];
    const [docs] = await pool.execute(
      `SELECT h.proceso_numero, h.gcs_path, h.estado, COALESCE(h.observaciones, c.Prefijo) AS nombre, c.Prefijo
         FROM Dynamic_hv_documentos_historial h JOIN Config_Doc_Trabajador c ON c.Id = h.id_config_doc
        WHERE h.id_aspirante = ? ORDER BY h.proceso_numero, c.Prefijo`,
      [idAspirante]
    );
    return procesos.map(p => ({ ...p, documentos: docs.filter(d => d.proceso_numero === p.proceso_numero) }));
  } catch (err) {
    if (!['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(err.code)) console.error('[seleccion] Historial de procesos:', err.message);
    return [];
  }
}

// Vincular o desvincular Requisición al aspirante desde el Admin Panel
router.post('/vincular-requisicion', async (req, res) => {
  const { id_aspirante, id_requisicion } = req.body;
  const usuario = req.query.usuario || req.body.usuario || '';
  try {
    if (!id_aspirante) {
      if (req.headers['content-type']?.includes('application/json')) {
        return res.status(400).json({ ok: false, error: 'Falta id_aspirante' });
      }
      return res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${usuario}&msg=error&info=${encodeURIComponent('Falta id_aspirante')}`);
    }

    const valorIdReq = id_requisicion && String(id_requisicion).trim() !== '' ? String(id_requisicion).trim() : null;

    await pool.execute(
      'UPDATE Dynamic_hv_aspirante SET IdRequisicion = ? WHERE id_aspirante = ?',
      [valorIdReq, id_aspirante]
    );

    if (req.headers['content-type']?.includes('application/json')) {
      return res.json({ ok: true, mensaje: 'Requisición vinculada correctamente' });
    }

    res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${usuario}&msg=success&info=${encodeURIComponent('Requisición vinculada con éxito')}`);
  } catch (error) {
    console.error('Error al vincular requisición:', error);
    if (req.headers['content-type']?.includes('application/json')) {
      return res.status(500).json({ ok: false, error: error.message });
    }
    res.status(500).send('Error al vincular requisición: ' + error.message);
  }
});

// Actualizar teléfono y correo del aspirante desde el Admin Panel
router.post('/actualizar-contacto', async (req, res) => {
  const { id_aspirante, telefono, correo_electronico } = req.body;
  try {
    if (!id_aspirante) {
      return res.status(400).json({ ok: false, error: 'Falta id_aspirante' });
    }
    await pool.execute(
      'UPDATE Dynamic_hv_aspirante SET telefono = ?, correo_electronico = ? WHERE id_aspirante = ?',
      [(telefono || '').trim(), (correo_electronico || '').trim(), id_aspirante]
    );
    res.json({ ok: true, mensaje: 'Datos de contacto actualizados correctamente' });
  } catch (error) {
    console.error('Error al actualizar contacto aspirante:', error);
    res.status(500).json({ ok: false, error: error.message });
  }
});

// Enviar correo con enlace del portal al aspirante
router.post('/enviar-correo-portal', async (req, res) => {
  const { id_aspirante, correo, usuario } = req.body;
  try {
    if (!id_aspirante) {
      return res.status(400).json({ ok: false, error: 'Falta id_aspirante' });
    }

    const [rows] = await pool.execute(
      `SELECT primer_nombre, segundo_nombre, primer_apellido, segundo_apellido, correo_electronico
       FROM Dynamic_hv_aspirante WHERE id_aspirante = ?`,
      [id_aspirante]
    );
    if (!rows.length) {
      return res.status(404).json({ ok: false, error: 'Aspirante no encontrado' });
    }

    const a = rows[0];
    const destino = (correo || a.correo_electronico || '').trim();
    if (!destino) {
      return res.status(400).json({ ok: false, error: 'El aspirante no tiene un correo electrónico registrado' });
    }

    // Si enviaron un correo modificado, actualizarlo en la BD
    if (correo && correo.trim() !== (a.correo_electronico || '').trim()) {
      await pool.execute('UPDATE Dynamic_hv_aspirante SET correo_electronico = ? WHERE id_aspirante = ?', [destino, id_aspirante]);
    }

    const nombreCompleto = [a.primer_nombre, a.segundo_nombre, a.primer_apellido, a.segundo_apellido]
      .filter(n => n && n.trim() !== '').join(' ') || 'Aspirante';

    const baseUrl = `${req.protocol}://${req.get('host')}`;
    const portalUrl = `${baseUrl}/seleccion/portal/${id_aspirante}`;

    // Quien presiona "Enviar por correo" va en copia
    const correoQuienEnvia = await correoUsuarioPorId(usuario);

    await enviarCorreoPortalAspirante({
      correo: destino,
      nombreAspirante: nombreCompleto,
      portalUrl,
      copia: correoQuienEnvia ? [correoQuienEnvia] : []
    });

    const notaCopia = correoQuienEnvia && correoQuienEnvia.toLowerCase() !== destino.toLowerCase() ? ` (copia a ${correoQuienEnvia})` : '';
    res.json({ ok: true, mensaje: `Correo de acceso enviado con éxito a ${destino}${notaCopia}` });
  } catch (error) {
    console.error('Error al enviar correo del portal:', error);
    res.status(500).json({ ok: false, error: error.message });
  }
});

// ══════════════════════════════════════════════════════════════
// Rutas de Firma Digital de Selección
// ══════════════════════════════════════════════════════════════

// Firma única: el aspirante confirma su firma una vez y pasa documento por documento
// (ver services/firmaUnica.js). ?doc=<Id> vuelve a firmar solo ese documento; ?todos=1 todos.
router.get('/firma-unica/:uuid', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  const { uuid } = req.params;
  const usuario = req.query.usuario || '';
  try {
    const renovacion = renovacionDocs.modoRenovacion(req.query.renovacion);
    if (req.query.renovacion && !renovacion) return res.status(400).send('El enlace de renovación no es válido.');
    const soloDoc = renovacion ? null : req.query.doc ? Number(req.query.doc) || null : null;
    const todos = !renovacion && req.query.todos === '1';
    const datos = await firmaUnica.obtenerPasos(uuid, { soloDoc, todos, renovacion });
    if (!datos) return res.status(404).send('Aspirante no encontrado');
    if (String(datos.motivoBloqueo || '').includes('bloqueado')) {
      return res.redirect(renovacion ? renovacionDocs.urlPortalRenovacion(uuid, renovacion, '', usuario) : `/seleccion/portal/${uuid}?usuario=${encodeURIComponent(usuario)}`);
    }
    res.send(generarHtmlFirmaUnica({ datos, usuario, bucket: BUCKET_ASPIRANTES, soloDoc, todos, renovacion }));
  } catch (err) {
    console.error('Error al cargar la firma única:', err);
    res.status(500).send('Error interno al cargar la firma de documentos: ' + err.message);
  }
});

// Vista de un paso de la firma única (documento con los datos del aspirante y su formulario)
router.get('/firma-unica/:uuid/paso', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  try {
    const renovacion = renovacionDocs.modoRenovacion(req.query.renovacion);
    if (req.query.renovacion && !renovacion) return res.status(400).json({ ok: false, error: 'El enlace de renovación no es válido.' });
    if (renovacion) {
      const filas = await renovacionDocs.documentosPortal(req.params.uuid, renovacion);
      const doc = Number(String(req.query.clave || '').split('-')[0]);
      if (!filas.some((f) => f.origen === 'Seleccion' && Number(f.documento) === doc && f.estado === 'Pendiente')) return res.status(403).json({ ok: false, error: 'Este documento no está pendiente en tu renovación.' });
    }
    const vista = await firmaUnica.vistaPaso(req.params.uuid, req.query.clave);
    res.json({ ok: true, ...vista });
  } catch (err) {
    if (err.validacion) return res.status(400).json({ ok: false, error: err.message });
    console.error('Error al cargar paso de la firma única:', err);
    res.status(500).json({ ok: false, error: 'No se pudo cargar el documento. Intenta de nuevo.' });
  }
});

// La pantalla de un solo documento se reemplazó por la firma única (con ?vista=individual se
// conserva la pantalla anterior para documentos de una sola plantilla)
router.get('/firmar/:uuid/:idConfigDoc', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
  const { uuid, idConfigDoc } = req.params;
  const usuario = req.query.usuario || '';
  if (req.query.vista !== 'individual') {
    return res.redirect(`/seleccion/firma-unica/${uuid}?doc=${encodeURIComponent(idConfigDoc)}${usuario ? `&usuario=${encodeURIComponent(usuario)}` : ''}`);
  }

  try {
    const datos = await obtenerDatosAspiranteParaFirma(uuid, idConfigDoc);
    if (!datos) {
      return res.status(404).send('Aspirante no encontrado');
    }
    if (datos.aspirante.estado_proceso === 'bloqueado') {
      return res.redirect(`/seleccion/portal/${uuid}?usuario=${usuario}`);
    }
    // Firma bloqueada: aspirante contratado, fase de firmas no habilitada o documento ya aprobado
    const motivoBloqueo = motivoBloqueoFirma(datos.aspirante, datos.docActual, datos.motivoManual);
    if (motivoBloqueo) {
      return res.redirect(`/seleccion/portal/${uuid}?usuario=${usuario}&msg=firma_bloqueada&info=${encodeURIComponent(motivoBloqueo)}`);
    }

    const { reemplazarVariables } = require('../services/plantilla');
    const contenidoHtmlConVariables = reemplazarVariables(datos.contenidoHtml, {
      ...datos.variables,
      firma_colaborador: '<div style="color:#64748b;font-style:italic;font-size:11px;text-align:center;padding:12px 0;background:#f8fafc;border:1px dashed #cbd5e1;border-radius:6px;">[Tu firma digital aparecerá aquí tras confirmar]</div>'
    }).replace(/\{\{\s*resp_[^}]+\}\}/g, '<em style="color:#94a3b8">(según tu respuesta en el formulario)</em>');

    const html = generarHtmlVistaFirma({
      aspirante: datos.aspirante,
      docItem: datos.docItem,
      contenidoHtmlConVariables,
      firmaPrevia: datos.firmaPrevia,
      docActual: datos.docActual,
      usuario,
      bucketAspirantes: BUCKET_ASPIRANTES,
      formulario: datos.formulario
    });

    res.send(html);
  } catch (err) {
    console.error('Error al cargar pantalla de firma:', err);
    res.status(500).send('Error interno al cargar la firma del documento: ' + err.message);
  }
});

// Procesar firma del documento y compilar PDF oficial con Puppeteer
router.post('/firmar/:uuid/:idConfigDoc', express.json({ limit: '10mb' }), async (req, res) => {
  const { uuid, idConfigDoc } = req.params;
  const { firma_base64, es_nueva_firma } = req.body;

  if (!firma_base64) {
    return res.status(400).json({ ok: false, error: 'Falta la imagen de la firma' });
  }

  try {
    const renovacion = renovacionDocs.modoRenovacion(req.query.renovacion);
    if (req.query.renovacion && !renovacion) return res.status(400).json({ ok: false, error: 'El enlace de renovación no es válido.' });
    if (renovacion) {
      const filas = await renovacionDocs.documentosPortal(uuid, renovacion);
      if (!filas.some((f) => f.origen === 'Seleccion' && Number(f.documento) === Number(idConfigDoc) && f.estado === 'Pendiente')) return res.status(403).json({ ok: false, error: 'Este documento no está pendiente en tu renovación.' });
    }
    // Estado previo del documento: el aviso de "firmas completas" solo sale cuando
    // esta firma completa el paquete (no al volver a firmar uno ya firmado)
    const [previo] = await pool.execute(
      'SELECT estado FROM Dynamic_hv_documentos WHERE id_aspirante = ? AND id_config_doc = ?',
      [uuid, idConfigDoc]
    );
    const yaEstabaFirmado = previo.length > 0 && ['firmado', 'aprobado'].includes(String(previo[0].estado || '').toLowerCase());

    const resultado = await procesarFirmaDocumento({
      idAspirante: uuid,
      idConfigDoc,
      firmaBase64: firma_base64,
      esNuevaFirma: !!es_nueva_firma,
      bucketAspirantes: BUCKET_ASPIRANTES,
      ip: req.headers['x-forwarded-for'] || req.ip || req.socket?.remoteAddress,
      dispositivo: req.get('user-agent'),
      respuestas: req.body.respuestas || null,
      diligenciados: req.body.diligenciados || null
    });

    if (!yaEstabaFirmado) {
      setImmediate(() => avisarFirmasCompletas({ idAspirante: uuid }));
    }
    res.json(resultado);
  } catch (err) {
    if (err.bloqueado) {
      return res.status(403).json({ ok: false, error: err.message });
    }
    if (err.validacion) {
      return res.status(400).json({ ok: false, error: err.message });
    }
    console.error('Error al procesar firma de selección:', err);
    res.status(500).json({ ok: false, error: err.message });
  }
});

// Cambiar estado del proceso del aspirante (Admin: Registro <-> En proceso; bloqueado -> En proceso solo roles autorizados)
router.post('/cambiar-estado-proceso', async (req, res) => {
  const { id_aspirante, nuevo_estado } = req.body;
  const usuario = req.query.usuario || req.body.usuario || '';

  try {
    const estadosValidos = ['Registro', 'En proceso'];
    if (!estadosValidos.includes(nuevo_estado)) {
      return res.status(400).send('Estado no permitido');
    }

    const [aspRows] = await pool.execute(
      'SELECT IdRequisicion, estado_proceso FROM Dynamic_hv_aspirante WHERE id_aspirante = ?',
      [id_aspirante]
    );
    const estadoAnterior = aspRows.length ? aspRows[0].estado_proceso : null;

    // Aspirante bloqueado (documento de identidad no coincide): solo los roles de Config_Parametros
    // talenthub/Aspirantes "Roles que pueden desbloquear aspirantes" pueden pasarlo, y solo a "En proceso".
    if (String(estadoAnterior || '').trim().toLowerCase() === 'bloqueado') {
      if (nuevo_estado !== 'En proceso' || !(await puedeDesbloquearAspirante(usuario))) {
        return res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${usuario}&msg=error&info=${encodeURIComponent('El aspirante está bloqueado. Solo los roles autorizados (CoorSelección o Sistema) pueden pasarlo a "En proceso".')}`);
      }
    }

    if (nuevo_estado === 'En proceso') {
      if (!aspRows.length || !aspRows[0].IdRequisicion) {
        return res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${usuario}&msg=error&info=${encodeURIComponent('No es posible pasar a "En proceso": El aspirante no tiene una requisición vinculada.')}`);
      }

      // Regla configurable: documentos obligatorios aprobados (Config_Parametros talenthub/Aspirantes)
      const validacion = await validarPasoEnProceso(id_aspirante);
      if (!validacion.ok) {
        return res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${usuario}&msg=error&info=${encodeURIComponent('No es posible pasar a "En proceso". Faltan documentos aprobados: ' + validacion.faltantes.join(', ') + '.')}`);
      }
    }

    const [resultado] = await pool.execute(
      'UPDATE Dynamic_hv_aspirante SET estado_proceso = ? WHERE id_aspirante = ? AND estado_proceso != "contratado"',
      [nuevo_estado, id_aspirante]
    );

    // Al pasar a "En proceso" ya no se envía correo automático: el enlace del portal se envía
    // a mano desde el portal (copiar enlace, WhatsApp o "Enviar por correo").

    res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${usuario}&msg=success&info=${encodeURIComponent('Estado del aspirante actualizado a ' + nuevo_estado)}`);
  } catch (error) {
    console.error('Error al cambiar estado proceso:', error);
    res.status(500).send('Error al cambiar el estado del aspirante: ' + error.message);
  }
});

// ══════════════════════════════════════════════════════════════
// Acciones sobre Documentos
// ══════════════════════════════════════════════════════════════

// Aprobar Documento Individual
router.post('/aprobar-doc', async (req, res) => {
  const { id_aspirante, id_config_doc } = req.body;
  const usuario = req.query.usuario || req.body.usuario || '';
  try {
    await pool.execute(
      "UPDATE Dynamic_hv_documentos SET estado = 'Aprobado' WHERE id_aspirante = ? AND id_config_doc = ?",
      [id_aspirante, id_config_doc]
    );
    res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${usuario}&msg=aprobado`);
  } catch (error) {
    console.error("Error al aprobar documento:", error);
    res.status(500).send("Error al aprobar documento");
  }
});

// Aprobar Documentos en Lote
router.post('/aprobar-masivo', async (req, res) => {
  const { id_aspirante, ids_docs } = req.body;
  const usuario = req.query.usuario || req.body.usuario || '';
  try {
    const list = JSON.parse(ids_docs);
    if (list.length > 0) {
      const placeholders = list.map(() => '?').join(',');
      await pool.execute(
        `UPDATE Dynamic_hv_documentos SET estado = 'Aprobado' 
         WHERE id_aspirante = ? AND id_config_doc IN (${placeholders})`,
        [id_aspirante, ...list]
      );
    }
    res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${usuario}&msg=aprobado`);
  } catch (error) {
    console.error("Error al aprobar lote de documentos:", error);
    res.status(500).send("Error al aprobar lote de documentos");
  }
});

// Eliminar Documento (Portal Aspirante)
// Regenera un documento firmado con la plantilla actual (misma firma, respuestas y huella)
// Regenera la Hoja de Vida institucional con la plantilla actual
router.post('/regenerar-hoja-vida', async (req, res) => {
  const { id_aspirante } = req.body;
  const usuario = req.query.usuario || req.body.usuario || '';
  const volver = (msg, info, extra = '') => res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${encodeURIComponent(usuario)}&msg=${msg}&info=${encodeURIComponent(info)}${extra}`);

  try {
    if (!id_aspirante) throw new Error('Falta id_aspirante');

    const tienePermiso = await puedeRegenerarHv(usuario);
    if (!tienePermiso) {
      return volver('error', 'No tienes permisos para regenerar la Hoja de Vida.');
    }

    const [aspRows] = await pool.execute(
      'SELECT estado_proceso, identificacion FROM Dynamic_hv_aspirante WHERE id_aspirante = ? LIMIT 1',
      [id_aspirante]
    );
    if (!aspRows.length) throw new Error('Aspirante no encontrado');
    if (String(aspRows[0].estado_proceso || '').toLowerCase() === 'contratado') {
      return volver('error', 'No es posible regenerar la Hoja de Vida de un aspirante contratado.');
    }

    await regenerarHojaVidaAspirante({
      idAspirante: id_aspirante,
      bucketAspirantes: BUCKET_ASPIRANTES
    });

    volver('success', 'Hoja de Vida regenerada exitosamente.', '&pdf_actualizado=1');
  } catch (err) {
    console.error('Error al regenerar hoja de vida:', err);
    volver('error', 'No se pudo regenerar la Hoja de Vida: ' + err.message);
  }
});

router.post('/regenerar-firma', async (req, res) => {
  const { id_aspirante, id_config_doc } = req.body;
  const usuario = req.query.usuario || req.body.usuario || '';
  const volver = (msg, info) => res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${encodeURIComponent(usuario)}&msg=${msg}&info=${encodeURIComponent(info)}`);
  try {
    await regenerarDocumentoFirmado({ idAspirante: id_aspirante, idConfigDoc: id_config_doc, bucketAspirantes: BUCKET_ASPIRANTES });
    volver('success', 'Documento regenerado. Ábrelo con "VER" para revisarlo.');
  } catch (err) {
    console.error('Error al regenerar documento firmado:', err);
    volver('error', err.validacion ? err.message : 'No se pudo regenerar el documento: ' + err.message);
  }
});

router.post('/delete-doc', async (req, res) => {
  const { id_aspirante, id_config_doc } = req.body;
  const usuario = req.query.usuario || req.body.usuario || '';
  try {
    // Hoja de Vida: desde el portal solo se elimina la versión propia del aspirante;
    // la que genera el sistema nunca se borra aquí.
    if (Number(id_config_doc) === ID_HOJA_VIDA) {
      const [hvRows] = await pool.execute(
        'SELECT gcs_path, observaciones FROM Dynamic_hv_documentos WHERE id_aspirante = ? AND id_config_doc = ?',
        [id_aspirante, ID_HOJA_VIDA]
      );
      const rutaPropia = hvRows.length ? rutaHvAspirante(hvRows[0].observaciones) : null;
      if (rutaPropia) {
        await getBucketAspirantes().file(rutaPropia).delete().catch(() => console.warn(`Archivo no encontrado en GCS (HV propia): ${rutaPropia}`));
        if (hvRows[0].gcs_path === rutaPropia) {
          await pool.execute('DELETE FROM Dynamic_hv_documentos WHERE id_aspirante = ? AND id_config_doc = ?', [id_aspirante, ID_HOJA_VIDA]);
        } else {
          await pool.execute('UPDATE Dynamic_hv_documentos SET observaciones = NULL WHERE id_aspirante = ? AND id_config_doc = ?', [id_aspirante, ID_HOJA_VIDA]);
        }
        return res.redirect(`/seleccion/portal/${id_aspirante}?usuario=${usuario}&msg=deleted`);
      }
      return res.redirect(`/seleccion/portal/${id_aspirante}?usuario=${usuario}`);
    }

    const [rows] = await pool.execute(
      'SELECT gcs_path FROM Dynamic_hv_documentos WHERE id_aspirante = ? AND id_config_doc = ?',
      [id_aspirante, id_config_doc]
    );

    if (rows.length > 0) {
      const filePath = rows[0].gcs_path;
      try {
        await getBucketAspirantes().file(filePath).delete();
      } catch (gcsError) {
        console.warn(`Archivo no encontrado en GCS (Portal): ${filePath}`);
      }

      await pool.execute(
        'DELETE FROM Dynamic_hv_documentos WHERE id_aspirante = ? AND id_config_doc = ?', 
        [id_aspirante, id_config_doc]
      );
      return res.redirect(`/seleccion/portal/${id_aspirante}?usuario=${usuario}&msg=deleted`);
    }
    res.redirect(`/seleccion/portal/${id_aspirante}?usuario=${usuario}`);
  } catch (error) {
    console.error("Error al eliminar documento (Portal):", error);
    res.status(500).send("Error al eliminar documento");
  }
});

// Eliminar Documento (Admin Panel)
router.post('/delete-doc-admin', async (req, res) => {
  const { id_aspirante, id_config_doc } = req.body;
  const usuario = req.query.usuario || req.body.usuario || '';
  try {
    const [rows] = await pool.execute(
      'SELECT gcs_path FROM Dynamic_hv_documentos WHERE id_aspirante = ? AND id_config_doc = ?',
      [id_aspirante, id_config_doc]
    );

    if (rows.length > 0) {
      const filePath = rows[0].gcs_path;
      try {
        await getBucketAspirantes().file(filePath).delete();
      } catch (gcsError) {
        console.warn(`Archivo no encontrado en GCS (Admin): ${filePath}`);
      }

      await pool.execute(
        'DELETE FROM Dynamic_hv_documentos WHERE id_aspirante = ? AND id_config_doc = ?', 
        [id_aspirante, id_config_doc]
      );
      return res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${usuario}&msg=deleted`);
    }
    res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${usuario}`);
  } catch (error) {
    console.error("Error al eliminar documento (Admin):", error);
    res.status(500).send("Error al eliminar documento");
  }
});

// ─── API Endpoints para Procesamiento Interactivo (Document AI) ───────────────

router.post('/api/classify-doc', upload.single('file'), async (req, res) => {
  try {
    const { id_aspirante, id_config_doc } = req.body;
    const file = req.file;
    if (!id_aspirante || !id_config_doc || !file) {
      return res.status(400).json({ error: 'Faltan parámetros requeridos' });
    }

    const idDoc = Number(id_config_doc);
    const extension = path.extname(file.originalname).toLowerCase();
    const mimeType = getMimeType(extension);

    // Guardar temporalmente en controldochv/
    const tempGcsPath = `controldochv/${id_aspirante}_${idDoc}_${Date.now()}${extension}`;
    const bucket = getBucketAspirantes();
    await bucket.file(tempGcsPath).save(file.buffer, { contentType: mimeType });

    // Omitir Document AI si no es Cédula (ID 11)
    if (idDoc !== 11) {
      const [configDocExpected] = await pool.execute('SELECT Documento FROM Config_Doc_Trabajador WHERE Id = ?', [idDoc]);
      const expectedDocName = configDocExpected.length > 0 ? configDocExpected[0].Documento : '';

      return res.json({
        status: 'success_other',
        tempGcsPath,
        extractedDoc: expectedDocName,
        extractedID: String(id_aspirante)
      });
    }

    // Determinar las páginas a procesar para acelerar la respuesta en PDFs (Solo Cédula)
    const targetPages = [1, 2];

    // Llamar a Document AI
    let docAiResult;
    try {
      docAiResult = await extractFieldsFromBuffer(file.buffer, mimeType, targetPages);
    } catch (err) {
      console.error('[Classify API] Document AI extraction failed:', err);
      return res.json({
        status: 'error_processing',
        message: 'No se pudo leer la información del documento mediante Inteligencia Artificial.',
        tempGcsPath
      });
    }

    const entities = docAiResult?.entities ?? [];
    const findEntity = (type) =>
      entities
        .find((e) => normalizeText(e.type) === normalizeText(type))
        ?.mentionText
        ?.trim() ?? null;

    let identificacion = findEntity('identificacion');
    if (identificacion) {
      identificacion = identificacion.replace(/[\.\s,]/g, '').trim();
    }
    const docTitle = findEntity('doc');

    // Obtener información del aspirante registrado
    const [aspRows] = await pool.execute('SELECT * FROM Dynamic_hv_aspirante WHERE id_aspirante = ?', [id_aspirante]);
    if (aspRows.length === 0) {
      return res.status(404).json({ error: 'Aspirante no encontrado' });
    }
    const asp = aspRows[0];

    // LÓGICA DE CÉDULA DE CIUDADANÍA
    if (idDoc === 11) {
      if (!identificacion) {
        return res.json({
          status: 'success_cedula',
          tempGcsPath,
          warning: 'No se pudo leer la identificación del documento. Por favor verifíquela manualmente.',
          data: {
            extracted: {
              identificacion: '',
              nombres: findEntity('nombres'),
              apellidos: findEntity('apellidos'),
              sexo: findEntity('sexo'),
              grupo_sanguineo: findEntity('grupo_sanguineo'),
              fecha_nacimiento: normalizarFecha(findEntity('fecha_nacimiento')) || normalizarFecha(asp.fecha_nacimiento),
              fecha_expedicion: normalizarFecha(findEntity('fecha_expedicion')) || normalizarFecha(asp.fecha_expedicion),
              lugar_expedicion: findEntity('lugar_expedicion'),
              lugar_nacimiento: findEntity('lugar_nacimiento')
            },
            registered: {
              identificacion: asp.identificacion,
              primer_nombre: asp.primer_nombre,
              segundo_nombre: asp.segundo_nombre,
              primer_apellido: asp.primer_apellido,
              segundo_apellido: asp.segundo_apellido,
              genero: asp.genero,
              rh: asp.rh,
              fecha_nacimiento: normalizarFecha(asp.fecha_nacimiento),
              fecha_expedicion: normalizarFecha(asp.fecha_expedicion),
              pais_nacimiento: asp.pais_nacimiento
            }
          }
        });
      }

      if (identificacion !== String(asp.identificacion)) {
        // Discrepancia de identificación crítica
        return res.json({
          status: 'mismatch_id',
          tempGcsPath,
          extractedID: identificacion,
          registeredID: String(asp.identificacion)
        });
      }

      // Si coincide el ID, preparar datos de comparación
      console.log(`[Classify API] Cédula dates pre-fallback — Extracted nacimiento: "${findEntity('fecha_nacimiento')}", expedicion: "${findEntity('fecha_expedicion')}"`);
      console.log(`[Classify API] Cédula dates pre-fallback — DB nacimiento: "${asp.fecha_nacimiento}", expedicion: "${asp.fecha_expedicion}"`);
      
      const rawNombres = findEntity('nombres');
      const rawApellidos = findEntity('apellidos');
      const rawSexo = findEntity('sexo');
      const rawRH = findEntity('grupo_sanguineo');
      const rawFNac = normalizarFecha(findEntity('fecha_nacimiento')) || normalizarFecha(asp.fecha_nacimiento);
      const rawFExp = normalizarFecha(findEntity('fecha_expedicion')) || normalizarFecha(asp.fecha_expedicion);
      
      console.log(`[Classify API] Cédula dates post-fallback — rawFNac: "${rawFNac}", rawFExp: "${rawFExp}"`);
      const rawLugarExp = findEntity('lugar_expedicion');
      const rawLugarNac = findEntity('lugar_nacimiento');

      // Buscar ciudades
      const matchExp = await matchCity(rawLugarExp);
      const matchNac = await matchBirthPlace(rawLugarNac);

      const parsedNac = rawLugarNac ? rawLugarNac.match(/^([^(]+)\s*(?:\(([^)]+)\))?$/) : null;
      const rawCiudadNac = parsedNac ? parsedNac[1].trim() : '';
      const rawDeptoNac = parsedNac && parsedNac[2] ? parsedNac[2].trim() : '';

      const respData = {
        extracted: {
          identificacion,
          nombres: rawNombres,
          apellidos: rawApellidos,
          sexo: rawSexo,
          grupo_sanguineo: rawRH,
          fecha_nacimiento: rawFNac,
          fecha_expedicion: rawFExp,
          lugar_expedicion: rawLugarExp,
          lugar_nacimiento: rawLugarNac,
          ciudad_expedicion: matchExp ? matchExp.Ciudad : rawLugarExp,
          departamento_expedicion: matchExp ? matchExp.Departamento : null,
          ciudad_nacimiento: matchNac ? matchNac.Ciudad : rawCiudadNac,
          departamento_nacimiento: matchNac ? matchNac.Departamento : rawDeptoNac
        },
        registered: {
          identificacion: asp.identificacion,
          primer_nombre: asp.primer_nombre,
          segundo_nombre: asp.segundo_nombre,
          primer_apellido: asp.primer_apellido,
          segundo_apellido: asp.segundo_apellido,
          genero: asp.genero,
          rh: asp.rh,
          fecha_nacimiento: normalizarFecha(asp.fecha_nacimiento),
          fecha_expedicion: normalizarFecha(asp.fecha_expedicion),
          ciudad_expedicion: asp.ciudad_expedicion,
          departamento_expedicion: asp.departamento_expedicion,
          ciudad_nacimiento: asp.ciudad_nacimiento,
          departamento_nacimiento: asp.departamento_nacimiento,
          pais_nacimiento: asp.pais_nacimiento
        }
      };

      return res.json({
        status: 'success_cedula',
        tempGcsPath,
        data: respData
      });
    }

    // LÓGICA DE OTROS DOCUMENTOS
    const [configDocExpected] = await pool.execute('SELECT Documento FROM Config_Doc_Trabajador WHERE Id = ?', [idDoc]);
    const expectedDocName = configDocExpected.length > 0 ? configDocExpected[0].Documento : '';

    // Solo validamos la identificación si la IA logra encontrar una
    if (identificacion && identificacion !== String(asp.identificacion)) {
      return res.json({
        status: 'mismatch_doc_id',
        tempGcsPath,
        extractedID: identificacion,
        registeredID: String(asp.identificacion),
        extractedDoc: expectedDocName
      });
    }

    // Si no hay discrepancia en la identificación o no se pudo extraer, se asume correcto
    return res.json({
      status: 'success_other',
      tempGcsPath,
      extractedDoc: expectedDocName,
      extractedID: identificacion || String(asp.identificacion)
    });

  } catch (err) {
    console.error('[Classify API] Error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/confirm-doc', async (req, res) => {
  try {
    const { id_aspirante, id_config_doc, temp_gcs_path, confirmed_data } = req.body;
    if (!id_aspirante || !id_config_doc || !temp_gcs_path) {
      return res.status(400).json({ error: 'Faltan parámetros requeridos' });
    }

    const idDoc = Number(id_config_doc);
    const extension = path.extname(temp_gcs_path).toLowerCase();

    // Obtener información del aspirante y el prefijo
    const [
      [aspRows], [configRows]
    ] = await Promise.all([
      pool.execute('SELECT identificacion, estado_proceso, docs_pendientes_vinculacion FROM Dynamic_hv_aspirante WHERE id_aspirante = ?', [id_aspirante]),
      pool.execute('SELECT Prefijo FROM Config_Doc_Trabajador WHERE Id = ?', [idDoc])
    ]);

    if (aspRows.length === 0 || configRows.length === 0) {
      return res.status(404).json({ error: 'Aspirante o tipo de documento no encontrado' });
    }

    const { identificacion } = aspRows[0];
    // Ya es trabajador (pasó a la Sociodemográfica y el enlace salió de Cloud-Docs): lo que sube va también a su carpeta
    const esTrabajadorCloudDocs = String(aspRows[0].estado_proceso || '').toLowerCase() === 'contratado' && Boolean(aspRows[0].docs_pendientes_vinculacion);
    const { Prefijo } = configRows[0];

    // Hoja de Vida (Id 30): la versión propia del aspirante va en un archivo aparte
    // para no sobrescribir la que genera el sistema, y se marca en `observaciones`.
    if (idDoc === ID_HOJA_VIDA) {
      const bucketHv = getBucketAspirantes();
      const rutaPropia = `${identificacion}/${identificacion}.${Prefijo}.${id_aspirante}.ASPIRANTE${extension}`;
      const [hvRows] = await pool.execute(
        'SELECT observaciones FROM Dynamic_hv_documentos WHERE id_aspirante = ? AND id_config_doc = ?',
        [id_aspirante, idDoc]
      );
      const rutaAnterior = hvRows.length ? rutaHvAspirante(hvRows[0].observaciones) : null;

      await bucketHv.file(temp_gcs_path).copy(bucketHv.file(rutaPropia));
      await bucketHv.file(temp_gcs_path).delete().catch(err => console.warn('No se pudo borrar temporal:', err));
      if (rutaAnterior && rutaAnterior !== rutaPropia) {
        await bucketHv.file(rutaAnterior).delete().catch(() => {});
      }

      // Si no existe el registro de la HV del sistema, la versión propia ocupa el registro.
      await pool.execute(
        `INSERT INTO Dynamic_hv_documentos (id_aspirante, id_config_doc, gcs_path, estado, fuente, observaciones)
         VALUES (?, ?, ?, 'Pendiente', 'Carga Manual', ?)
         ON DUPLICATE KEY UPDATE observaciones = VALUES(observaciones), fecha_actualizacion = CURRENT_TIMESTAMP`,
        [id_aspirante, idDoc, rutaPropia, `${MARCA_HV_ASPIRANTE}: ${rutaPropia}`]
      );
      return res.json({ ok: true });
    }

    const destPath = `${identificacion}/${identificacion}.${Prefijo}.${id_aspirante}${extension}`;

    // Copiar archivo a la ruta definitiva y borrar el temporal
    const bucket = getBucketAspirantes();
    const tempFile = bucket.file(temp_gcs_path);
    const destFile = bucket.file(destPath);

    await tempFile.copy(destFile);
    await tempFile.delete().catch(err => console.warn('No se pudo borrar temporal:', err));

    // Si es Cédula y se enviaron datos confirmados, actualizar Dynamic_hv_aspirante
    if (idDoc === 11 && confirmed_data) {
      const data = typeof confirmed_data === 'string' ? JSON.parse(confirmed_data) : confirmed_data;
      const names = splitNames(data.nombres);
      const lastNames = splitNames(data.apellidos);

      await pool.execute(
        `UPDATE Dynamic_hv_aspirante 
         SET 
           primer_nombre = ?,
           segundo_nombre = ?,
           primer_apellido = ?,
           segundo_apellido = ?,
           genero = ?,
           rh = ?,
           fecha_nacimiento = ?,
           fecha_expedicion = ?,
           departamento_expedicion = ?,
           ciudad_expedicion = ?,
           pais_nacimiento = ?,
           departamento_nacimiento = ?,
           ciudad_nacimiento = ?
         WHERE id_aspirante = ?`,
        [
          names.first || null,
          names.second || null,
          lastNames.first || null,
          lastNames.second || null,
          data.sexo || null,
          data.grupo_sanguineo || null,
          data.fecha_nacimiento || null,
          data.fecha_expedicion || null,
          data.departamento_expedicion || null,
          data.ciudad_expedicion || null,
          data.pais_nacimiento || 'Colombia',
          data.departamento_nacimiento || null,
          data.ciudad_nacimiento || null,
          id_aspirante
        ]
      );
    }

    // Registrar en Dynamic_hv_documentos
    await pool.execute(
      `INSERT INTO Dynamic_hv_documentos (id_aspirante, id_config_doc, gcs_path, estado) 
       VALUES (?, ?, ?, 'Pendiente') 
       ON DUPLICATE KEY UPDATE gcs_path = VALUES(gcs_path), estado = VALUES(estado), fecha_actualizacion = CURRENT_TIMESTAMP`,
      [id_aspirante, idDoc, destPath]
    );

    // Trabajador que viene de Cloud-Docs: no pasa por "finalizar contratación", así que el documento se guarda
    // de una vez en su carpeta digital (Maestro_docTrabajador, pendiente de validación), igual que sus firmas
    if (esTrabajadorCloudDocs) {
      const { sincronizarFirmaConDocTrabajador } = require('../services/clouddocsFirmas');
      await sincronizarFirmaConDocTrabajador({ identificacion, idConfigDoc: idDoc, prefijo: Prefijo, gcsPath: destPath, usuario: 'Portal del trabajador' });
    }

    // Notificación interna en campanita de Aspirantes
    setImmediate(async () => {
      try {
        const [cdRows] = await pool.execute('SELECT Documento FROM Config_Doc_Trabajador WHERE Id = ?', [idDoc]);
        const docName = cdRows.length ? cdRows[0].Documento : '';
        await crearNotificacionCargaDocumentosAspirante(pool, {
          id_aspirante,
          cantidadDocs: 1,
          nombresDocs: docName
        });
      } catch (e) {
        console.error('[seleccion] Error creando notificación confirm-doc:', e);
      }
    });

    res.json({ ok: true });

  } catch (err) {
    console.error('[Confirm API] Error:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/block-process', async (req, res) => {
  try {
    const { id_aspirante, usuario, temp_gcs_path, extractedID, registeredID, only_delete_temp } = req.body;
    if (!id_aspirante) {
      return res.status(400).json({ error: 'Falta id_aspirante' });
    }

    // Borrar archivo temporal si existe
    if (temp_gcs_path) {
      await getBucketAspirantes().file(temp_gcs_path).delete().catch(() => {});
    }

    if (only_delete_temp) {
      return res.json({ ok: true });
    }

    // 1. Bloquear proceso
    await pool.execute(
      "UPDATE Dynamic_hv_aspirante SET estado_proceso = 'bloqueado' WHERE id_aspirante = ?",
      [id_aspirante]
    );

    // 2. Obtener datos del aspirante
    const [aspRows] = await pool.execute('SELECT primer_nombre, primer_apellido FROM Dynamic_hv_aspirante WHERE id_aspirante = ?', [id_aspirante]);
    const nombreAspirante = aspRows.length > 0 ? `${aspRows[0].primer_nombre} ${aspRows[0].primer_apellido}` : 'Aspirante';

    // 3. Obtener correo del usuario auditor
    let emailUsuario = null;
    if (usuario) {
      const [userRows] = await pool.execute('SELECT Email FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario]);
      if (userRows.length > 0) {
        emailUsuario = userRows[0].Email;
      }
    }

    // 4. Enviar correo de bloqueo (sin await: el bloqueo ya quedó guardado arriba)
    notificarBloqueoAspirante({
      emailUsuario,
      nombreAspirante,
      registeredID: registeredID || '',
      extractedID: extractedID || ''
    }).catch(mailErr => console.error('[Block API] Error sending block email:', mailErr));

    res.json({ ok: true });

  } catch (err) {
    console.error('[Block API] Error:', err);
    res.status(500).json({ error: err.message });
  }
});

// Cargar Múltiples Archivos
router.post('/upload-multiple', upload.any(), async (req, res) => {
  const { id_aspirante, origen } = req.body;
  const usuario = req.query.usuario || req.body.usuario || '';
  const archivos = req.files;
  
  const redirectPath = origen === 'admin' 
    ? `/seleccion/admin/${id_aspirante}?usuario=${usuario}` 
    : `/seleccion/portal/${id_aspirante}?usuario=${usuario}`;

  if (!archivos || archivos.length === 0) {
    return res.redirect(`${redirectPath}&msg=no_files`);
  }

  try {
    await Promise.all(archivos.map(file => {
      const id_config_doc = Number(file.fieldname.replace('file_', ''));
      return guardarArchivo(id_aspirante, id_config_doc, file);
    }));
    
    // Notificación interna en campanita de Aspirantes
    setImmediate(async () => {
      try {
        const docIds = archivos.map(f => Number(f.fieldname.replace('file_', ''))).filter(n => !isNaN(n));
        let nombresDocs = '';
        if (docIds.length) {
          const [cdRows] = await pool.query(`SELECT Documento FROM Config_Doc_Trabajador WHERE Id IN (${docIds.map(() => '?').join(',')})`, docIds);
          nombresDocs = cdRows.map(r => r.Documento).slice(0, 3).join(', ') + (cdRows.length > 3 ? '...' : '');
        }
        await crearNotificacionCargaDocumentosAspirante(pool, {
          id_aspirante,
          cantidadDocs: archivos.length,
          nombresDocs
        });
      } catch (e) {
        console.error('[seleccion] Error creando notificación upload-multiple:', e);
      }
    });

    res.redirect(`${redirectPath}&msg=upload_success`);
  } catch (error) {
    console.error("Error en Carga Múltiple:", error);
    res.status(500).send("Error al procesar los archivos: " + error.message);
  }
});

// ══════════════════════════════════════════════════════════════
// APIs auxiliares
// ══════════════════════════════════════════════════════════════

router.get('/api/ciudades', async (req, res) => {
  try {
    const list = await getCachedCiudades();
    res.json(list);
  } catch (err) {
    console.error("Error API Ciudades:", err);
    res.status(500).json([]);
  }
});

router.get('/api/regionales', async (req, res) => {
  try {
    const [rows] = await pool.execute(
      'SELECT DISTINCT REGIONAL FROM Maestro_Operaciones WHERE REGIONAL IS NOT NULL AND REGIONAL != "INACTIVO" ORDER BY REGIONAL ASC'
    );
    res.json(rows.map(r => r.REGIONAL));
  } catch (error) {
    console.error("Error API Regionales:", error);
    res.status(500).json({ error: "No se pudieron cargar las regionales" });
  }
});

router.get('/api/operaciones/:regional', async (req, res) => {
  try {
    const { regional } = req.params;
    const [rows] = await pool.execute(
      'SELECT OPERACIÓN FROM Maestro_Operaciones WHERE REGIONAL = ? AND OPERACIÓN IS NOT NULL ORDER BY OPERACIÓN ASC', 
      [regional]
    );
    res.json(rows.map(r => r.OPERACIÓN));
  } catch (error) {
    console.error("Error API Operaciones:", error);
    res.status(500).json({ error: "No se pudieron cargar las operaciones" });
  }
});

// ══════════════════════════════════════════════════════════════
// Contratación y Finalización
// ══════════════════════════════════════════════════════════════

router.get('/api/salario-contratacion/:id', async (req, res) => {
  try {
    const salario = await obtenerSalarioPredeterminado(pool, req.params.id);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ salario });
  } catch (error) {
    console.error('[seleccion] Error consultando salario de contratación:', error);
    res.status(500).json({ error: error.message });
  }
});

// Reingreso con aval de Jurídica: si la cédula ya tuvo una vinculación (y no es un cambio de cargo de un
// activo, salvo que el parámetro lo pida), en vez de contratar se guarda la solicitud en
// Dynamic_Reingresos_Juridica y se avisa a Jurídica. Devuelve null si no aplica (se contrata normal)
// o { ok, mensaje } para mostrar en Admin.
async function enviarReingresoAJuridica(req, { id_aspirante, regional, operacion, fecha_ingreso, salario, confirmar_rechazados, usuario }) {
  const [[asp]] = await pool.execute(
    `SELECT a.identificacion, a.primer_nombre, a.segundo_nombre, a.primer_apellido, a.segundo_apellido,
            a.estado_proceso, a.IdRequisicion, a.proceso_numero, r.\`Cargo Requerido\` AS cargo
       FROM Dynamic_hv_aspirante a LEFT JOIN Dynamic_Requisiciones r ON r.IdRequisicion = a.IdRequisicion
      WHERE a.id_aspirante = ? LIMIT 1`,
    [id_aspirante]
  );
  if (!asp) return null;
  if (reingresos.normalizar(asp.estado_proceso) === reingresos.normalizar(reingresos.ESTADO_NO_APTO)) {
    return { ok: false, mensaje: 'Jurídica marcó a este aspirante como No apto. Solo un rol autorizado puede reabrirlo desde TalentHub › Reingresos.' };
  }
  if (reingresos.normalizar(asp.estado_proceso) === 'contratado') return null;

  const det = await reingresos.detectarReingreso(asp.identificacion);
  if (!det.requiereAval) return null;

  const vigente = await reingresos.solicitudVigente(id_aspirante, asp.proceso_numero);
  if (vigente && ['PENDIENTE', 'PROCESANDO'].includes(vigente.estado)) {
    return { ok: false, mensaje: `Este reingreso ya está en revisión de Jurídica desde el ${reingresos.fechaISO(vigente.fecha_solicitud)}.` };
  }
  if (vigente && vigente.estado === 'APTO') return null;

  const u = await reingresos.usuarioPorId(usuario);
  const nombre = [asp.primer_nombre, asp.segundo_nombre, asp.primer_apellido, asp.segundo_apellido]
    .filter(n => n && String(n).trim()).join(' ').toUpperCase().replace(/\s+/g, ' ');
  const [ins] = await pool.execute(
    `INSERT INTO Dynamic_Reingresos_Juridica
       (id_aspirante, proceso_numero, identificacion, nombre, IdRequisicion, regional, operacion, cargo, fecha_ingreso,
        salario, confirmar_rechazados, es_cambio_cargo, solicitado_por, solicitado_nombre, fecha_solicitud, estado)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CONVERT_TZ(UTC_TIMESTAMP(), '+00:00', '-05:00'), 'PENDIENTE')`,
    [id_aspirante, Number(asp.proceso_numero || 1), asp.identificacion, nombre, asp.IdRequisicion || null, regional || null,
     operacion || null, asp.cargo || null, fecha_ingreso || null, salario == null ? null : salario,
     String(confirmar_rechazados || '') === '1' ? 1 : 0, det.activo ? 1 : 0, usuario || null, reingresos.nombreUsuario(u) || usuario || null]
  );
  const [[solicitud]] = await pool.execute('SELECT * FROM Dynamic_Reingresos_Juridica WHERE id = ?', [ins.insertId]);
  setImmediate(() => reingresos.notificar({ tipo: 'solicitud', solicitud, anterior: det.anterior, req }));
  console.log(`[seleccion] Reingreso de ${asp.identificacion} enviado a Jurídica por ${usuario} (solicitud ${ins.insertId}).`);
  return {
    ok: true,
    mensaje: 'Esta persona es un reingreso: se envió a Jurídica para aprobación. Cuando Jurídica la marque como Apto pasará a la Sociodemográfica como contratada; mientras tanto el Admin queda bloqueado.',
  };
}

router.post('/finalizar-contratacion', async (req, res) => {
  const { id_aspirante, regional, operacion, fecha_ingreso, confirmar_rechazados, salario } = req.body;
  const usuario = req.query.usuario || req.body.usuario || '';
  let salarioValidado;
  try {
    salarioValidado = validarSalario(salario);
  } catch (error) {
    return res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${usuario}&msg=error&info=${encodeURIComponent(error.message)}`);
  }

  // Documentos rechazados: no se finaliza sin la confirmación del aviso (y no se trasladan)
  try {
    const [rech] = await pool.execute(
      "SELECT COALESCE(NULLIF(TRIM(c.Documento), ''), c.Prefijo) AS nombre FROM Dynamic_hv_documentos d JOIN Config_Doc_Trabajador c ON c.Id = d.id_config_doc WHERE d.id_aspirante = ? AND d.estado = 'Rechazado'",
      [id_aspirante]
    );
    if (rech.length && String(confirmar_rechazados || '') !== '1') {
      return res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${usuario}&msg=error&info=${encodeURIComponent('Hay documentos rechazados: ' + rech.map(r => r.nombre).join(', ') + '. Corrígelos o confirma el aviso para finalizar.')}`);
    }
  } catch (errRech) {
    console.error('Error revisando documentos rechazados:', errRech.message);
  }

  // Regla configurable: todas las firmas completas (según la operación de la requisición,
  // que es la que definió qué documentos debía firmar el aspirante)
  try {
    const [reqOp] = await pool.execute(
      `SELECT r.\`Operación\` AS operacion FROM Dynamic_hv_aspirante a
       LEFT JOIN Dynamic_Requisiciones r ON r.IdRequisicion = a.IdRequisicion
       WHERE a.id_aspirante = ? LIMIT 1`,
      [id_aspirante]
    );
    const operacionFirmas = reqOp.length && reqOp[0].operacion ? reqOp[0].operacion : operacion;
    const validacion = await validarFirmasParaContratar(id_aspirante, operacionFirmas);
    if (!validacion.ok) {
      return res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${usuario}&msg=error&info=${encodeURIComponent('No es posible finalizar la contratación. Faltan documentos por firmar: ' + validacion.faltantes.join(', ') + '.')}`);
    }
  } catch (errVal) {
    console.error('Error validando firmas para contratar:', errVal);
    return res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${usuario}&msg=error&info=${encodeURIComponent('No se pudo validar las firmas del aspirante. Intenta de nuevo.')}`);
  }

  // Reingreso (ya tuvo una vinculación): no pasa directo a la Sociodemográfica, se envía a Jurídica
  // para aval (TalentHub › Reingresos). Ver services/reingresosJuridica.js.
  try {
    const envio = await enviarReingresoAJuridica(req, { id_aspirante, regional, operacion, fecha_ingreso, salario: salarioValidado, confirmar_rechazados, usuario });
    if (envio) {
      return res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${usuario}&msg=${envio.ok ? 'success' : 'error'}&info=${encodeURIComponent(envio.mensaje)}`);
    }
  } catch (errReing) {
    console.error('[seleccion] Error enviando reingreso a Jurídica:', errReing);
    const falta = ['ER_NO_SUCH_TABLE', 'ER_BAD_FIELD_ERROR'].includes(errReing.code);
    return res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${usuario}&msg=error&info=${encodeURIComponent(falta ? 'Falta ejecutar la migración de Reingresos (2026-12-14_talenthub_reingresos_juridica.sql).' : 'No se pudo enviar a Jurídica: ' + errReing.message)}`);
  }

  try {
    const resultado = await ejecutarContratacion({ id_aspirante, regional, operacion, fecha_ingreso, salario: salarioValidado, usuario });
    res.redirect(`/seleccion/admin/${id_aspirante}?usuario=${usuario}&msg=success&info=${encodeURIComponent(resultado.mensaje)}`);
  } catch (error) {
    console.error("Error en contratación:", error);
    res.status(500).send(`Error: ${error.message}`);
  }
});

// Pasa el aspirante a la Sociodemográfica: Maestro_Segmentación, Maestro_Vinculación, Maestro_Examenes,
// documentos a la carpeta del trabajador y estado 'contratado'. La usan el botón "Finalizar y enviar a
// Sociodemográfica" y la aprobación de Jurídica en Reingresos (routes/reingresosJuridica.js).
// No valida firmas ni documentos rechazados (eso lo hace quien la llama). Devuelve { idVinculacion, mensaje }.
async function ejecutarContratacion({ id_aspirante, regional, operacion, fecha_ingreso, salario, usuario }) {
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    // 1. Obtener información base del aspirante
    const [aspRows] = await connection.query('SELECT * FROM Dynamic_hv_aspirante WHERE id_aspirante = ?', [id_aspirante]);
    if (aspRows.length === 0) throw new Error("Aspirante no encontrado");
    const a = aspRows[0];

    if (!a.IdRequisicion) {
      throw new Error("Es necesario que la hoja de vida esté vinculada a una requisición");
    }

    // 2. Buscar datos de usuario auditor si fue proporcionado
    let nombreUsuario = 'Sistema';
    if (usuario) {
      const [userRows] = await connection.query('SELECT Colaborador FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuario]);
      if (userRows.length > 0) {
        nombreUsuario = userRows[0].Colaborador;
      }
    }

    // 3. Consultas en paralelo para datos complementarios (Educación, Emergencia, Requisición, Siesa, TipoDoc)
    const [
      [eduRows], [emeRows], [reqRows], [opData], [tipoDocResult]
    ] = await Promise.all([
      connection.query('SELECT nivel_escolaridad FROM Dynamic_hv_educacion WHERE id_aspirante = ? ORDER BY ano DESC LIMIT 1', [id_aspirante]),
      connection.query('SELECT nombre_completo, telefono FROM Dynamic_hv_contacto_emergencia WHERE id_aspirante = ? LIMIT 1', [id_aspirante]),
      connection.query('SELECT `Cargo Requerido` FROM Dynamic_Requisiciones WHERE IdRequisicion = ? LIMIT 1', [a.IdRequisicion]),
      connection.query('SELECT `CODIGO CO SIESA` FROM Maestro_Operaciones WHERE OPERACIÓN = ?', [operacion]),
      connection.query('SELECT `Cod Identificación` FROM Config_Tipo_Identificación WHERE Descripción = ?', [a.tipo_documento])
    ]);

    const gradoEscolaridad = eduRows.length > 0 ? eduRows[0].nivel_escolaridad : null;
    const nombreEmergencia = emeRows.length > 0 ? emeRows[0].nombre_completo : null;
    const teleEmergencia = emeRows.length > 0 ? emeRows[0].telefono : null;
    const cargoRequerido = reqRows.length > 0 ? reqRows[0]['Cargo Requerido'] : null;
    const codSiesa = opData.length > 0 ? opData[0]['CODIGO CO SIESA'] : null;
    const codTipoDoc = tipoDocResult.length > 0 ? tipoDocResult[0]['Cod Identificación'] : 'CC';
    
    // Fecha Actualización (Bogotá -5)
    const fechaActualizacion = new Date(new Date().getTime() - (5 * 60 * 60 * 1000));
    const horaBogotaSQL = "CONVERT_TZ(NOW(),'SYSTEM','-05:00')";

    // Formatear Nombre del Trabajador: Identificación ** NOMBRES COMPLETOS
    const nombreTrabajador = `${a.identificacion} ** ${[a.primer_nombre, a.segundo_nombre, a.primer_apellido, a.segundo_apellido]
        .filter(n => n && n.trim() !== "").join(" ").toUpperCase()}`.replace(/\s+/g, ' ');

    // Lógica de Reingreso
    const [existeEnSocio] = await connection.query('SELECT Identificación FROM Maestro_Segmentación WHERE Identificación = ?', [a.identificacion]);
    const mensajeFinal = existeEnSocio.length > 0 
        ? 'Este es un reingreso, se insertará un nuevo registro, se recomienda validar en cuanto el sistema termine el proceso' 
        : 'Información enviada con éxito a la Sociodemográfica';

    // 4. INSERT/UPDATE Maestro_Segmentación (Auditoría con nombreUsuario)
    const sqlInsertSegmentacion = `
        INSERT INTO Maestro_Segmentación (
            \`Identificación\`, \`Condicion\`, \`Trabajador\`, \`Tipo de Documento\`, \`Cod. Tipo Doc\`,
            \`Primer Nombre\`, \`Segundo Nombre\`, \`Primer Apellido\`, \`Segundo Apellido\`, \`Género\`,
            \`RH\`, \`País Expedición\`, \`Departamento Expedición\`, \`Ciudad Expedición\`, \`Fecha Expedición\`,
            \`País Nacimiento\`, \`Departamento Nacimiento\`, \`Ciudad Nacimiento\`, \`Fecha Nacimiento\`,
            \`Pais Residencia\`, \`Departamento Residencia\`, \`Ciudad de Residencia\`, \`Dirección de Residencia\`,
            \`Celular\`, \`Email\`, \`Estado Civil\`, \`Grado Escolaridad\`, \`EPS\`, \`Radicacion EPS\`,
            \`Tipo afiliado\`, \`Pensión\`, \`Radicacion AFP\`, \`Cesantías\`, \`Caja de Compensación\`,
            \`Radicacion CCF\`, \`ARL\`, \`Riesgo ARL\`, \`Nombre Contacto de Emergencia\`, \`Telefono Contacto de Emergencia\`,
            \`Banco\`, \`N° Cuenta Bancaria\`, \`Chaqueta\`, \`Camiseta\`, \`Numero\`, \`Pantalon\`, \`Botas\`,
            \`Fecha_Ultima_Entrega\`, \`Observaciones dotacion\`, \`Estado\`, \`Centro de costos\`, \`Operación\`,
            \`Usuario\`, \`usuarioactualiza\`, \`Fecha de Actualización\`
        ) VALUES (
            ?, ?, ?, ?, ?, 
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?, ?,
            ?, ?, ?, ?
        ) ON DUPLICATE KEY UPDATE 
            \`Trabajador\` = VALUES(\`Trabajador\`),
            \`Estado\` = VALUES(\`Estado\`),
            \`Operación\` = VALUES(\`Operación\`),
            \`Centro de costos\` = VALUES(\`Centro de costos\`),
            \`Fecha de Actualización\` = VALUES(\`Fecha de Actualización\`),
            \`Usuario\` = VALUES(\`Usuario\`), \`usuarioactualiza\` = VALUES(\`usuarioactualiza\`)
    `;

    const valuesSegmentacion = [
        a.identificacion, null, nombreTrabajador, a.tipo_documento, codTipoDoc,
        a.primer_nombre?.toUpperCase(), a.segundo_nombre?.toUpperCase(), a.primer_apellido?.toUpperCase(), a.segundo_apellido?.toUpperCase(), a.genero || null,
        a.rh, 'Colombia', a.departamento_expedicion, a.ciudad_expedicion, a.fecha_expedicion,
        a.pais_nacimiento || null, a.departamento_nacimiento || null, a.ciudad_nacimiento || null, a.fecha_nacimiento,
        'Colombia', a.departamento, a.ciudad, a.direccion_barrio,
        a.telefono, a.correo_electronico, a.estado_civil, gradoEscolaridad, a.eps, null,
        null, a.afp, null, null, null,
        null, 'Sura', null, nombreEmergencia, teleEmergencia,
        null, null, a.camisa_talla, a.camisa_talla, null, a.talla_pantalon, a.zapatos_talla,
        null, null, 'Activo', operacion, operacion,
        nombreUsuario, nombreUsuario, fechaActualizacion
    ];

    await connection.query(sqlInsertSegmentacion, valuesSegmentacion);

    // 5. Maestro_Vinculación (el Id se genera aquí para poder notificar el ingreso después)
    const idVinculacionNueva = crypto.randomUUID();
    await connection.query(`
        INSERT INTO Maestro_Vinculación 
        (\`Id Vinculación\`, Trabajador, Identificación, Regional, Operación, Cargo, \`Cod Siesa\`, \`Fecha de Ingreso\`, Salario, Estado, Condicion, \`Fecha Actualización\`, Usuario, usuarioactualiza)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Activo', 'En Proceso', ${horaBogotaSQL}, ?, ?)
    `, [idVinculacionNueva, nombreTrabajador, a.identificacion, regional, operacion, cargoRequerido, codSiesa, fecha_ingreso, salario, nombreUsuario, nombreUsuario]);

    // 6. Maestro_Examenes
    await connection.query(`
        INSERT INTO Maestro_Examenes 
        (\`Id Vinculación\`, Trabajador, Identificación, Operación, Estado, \`Fecha Actualización\`, Usuario, usuarioactualiza)
        VALUES (UUID(), ?, ?, ?, 'Activo', ${horaBogotaSQL}, ?, ?)
    `, [nombreTrabajador, a.identificacion, operacion, nombreUsuario, nombreUsuario]);

    // 7. Traslado de Archivos
    const [docs] = await connection.query(`
        SELECT d.*, c.Prefijo FROM Dynamic_hv_documentos d 
        JOIN Config_Doc_Trabajador c ON d.id_config_doc = c.Id
        WHERE d.id_aspirante = ? AND COALESCE(d.estado, '') <> 'Rechazado'
    `, [id_aspirante]);
    
    const srcBucket = getBucketAspirantes();
    const destBucket = getBucketEmpleados();

    const sqlDocTrabajador = `
        INSERT INTO Maestro_docTrabajador 
        (id, Validación, Regional, Operación, Identificación, Estado, Fecha_Ingreso, TipoDocumento, Prefijo, Doc, Usuario, Observaciones)
        VALUES (UUID(), 'PEND', ?, ?, ?, 'Activo', ?, ?, ?, ?, ?, ?)`;

    // Documentos por partes (ej. Formatos Italcol): cada formato pasa como su propio registro
    // con la observación que lo identifica (Dynamic_hv_documentos_partes, ver seleccionFirmas.js)
    let partesPorDoc = {};
    try {
      const [partes] = await connection.query(
        'SELECT id_config_doc, gcs_path, observaciones FROM Dynamic_hv_documentos_partes WHERE id_aspirante = ? ORDER BY id_plantilla',
        [id_aspirante]
      );
      partes.forEach(pt => { (partesPorDoc[Number(pt.id_config_doc)] ||= []).push(pt); });
    } catch (errPartes) {
      if (errPartes.code !== 'ER_NO_SUCH_TABLE') throw errPartes;
      partesPorDoc = {};
    }

    // Copia el archivo al bucket de empleados; si falla, NO se crea el registro en Maestro_docTrabajador
    // (quedaría un documento listado sin archivo) y se avisa al final.
    const docsSinCopiar = [];
    // Documentos que el trabajador ya tiene para este ingreso (mismo tipo, misma fecha de ingreso y misma
    // observación): p. ej. firmados por otro medio. No se vuelven a insertar para no duplicarlos.
    const [yaExisten] = await connection.query(
      'SELECT TipoDocumento, COALESCE(Observaciones, \'\') AS obs FROM Maestro_docTrabajador WHERE `Identificación` = ? AND Fecha_Ingreso = ?',
      [a.identificacion, fecha_ingreso]
    );
    const existentes = new Set(yaExisten.map(r => `${Number(r.TipoDocumento)}|${String(r.obs).trim()}`));
    const docsYaExistian = [];
    const yaExiste = (tipo, obs, nombre) => {
      const clave = `${Number(tipo)}|${String(obs || '').trim()}`;
      if (!existentes.has(clave)) { existentes.add(clave); return false; }
      docsYaExistian.push(nombre);
      return true;
    };

    // En un reingreso (proceso 2 en adelante) el archivo del trabajador lleva el número de proceso
    // (…​.P2.pdf) para no reemplazar los documentos de su ingreso anterior en el bucket de empleados.
    const procesoNumero = Number(a.proceso_numero || 1);
    const rutaDestino = ruta => (procesoNumero > 1 ? String(ruta).replace(/(\.[^./]+)?$/, m => `.P${procesoNumero}${m}`) : ruta);
    const copiarArchivo = async (ruta, nombre) => {
      if (!ruta) { docsSinCopiar.push(nombre); return false; }
      try {
        await srcBucket.file(ruta).copy(destBucket.file(rutaDestino(ruta)));
        return true;
      } catch (e) {
        console.error('Error GCS Copy:', ruta, e.message);
        docsSinCopiar.push(nombre);
        return false;
      }
    };

    for (const doc of docs) {
      const partesDoc = partesPorDoc[Number(doc.id_config_doc)];
      if (partesDoc && partesDoc.length) {
        for (const pt of partesDoc) {
          if (yaExiste(doc.id_config_doc, pt.observaciones, pt.observaciones || doc.Prefijo)) continue;
          if (!(await copiarArchivo(pt.gcs_path, pt.observaciones || doc.Prefijo))) continue;
          await connection.query(sqlDocTrabajador, [
            regional, operacion, a.identificacion, fecha_ingreso, doc.id_config_doc, doc.Prefijo, rutaDestino(pt.gcs_path), nombreUsuario, pt.observaciones || null
          ]);
        }
        continue;
      }
      // Hoja de Vida: si el aspirante subió su propia versión, también se traslada (marcada en Observaciones)
      const rutaPropiaHv = Number(doc.id_config_doc) === ID_HOJA_VIDA ? rutaHvAspirante(doc.observaciones) : null;

      const obsPrincipal = rutaPropiaHv && rutaPropiaHv === doc.gcs_path ? MARCA_HV_ASPIRANTE : null;
      if (!yaExiste(doc.id_config_doc, obsPrincipal, doc.Prefijo) && await copiarArchivo(doc.gcs_path, doc.Prefijo)) {
        await connection.query(sqlDocTrabajador, [
          regional, operacion, a.identificacion, fecha_ingreso, doc.id_config_doc, doc.Prefijo, rutaDestino(doc.gcs_path), nombreUsuario,
          rutaPropiaHv && rutaPropiaHv === doc.gcs_path ? MARCA_HV_ASPIRANTE : null
        ]);
      }

      if (rutaPropiaHv && rutaPropiaHv !== doc.gcs_path && !yaExiste(doc.id_config_doc, MARCA_HV_ASPIRANTE, `${doc.Prefijo} (versión del aspirante)`)
          && await copiarArchivo(rutaPropiaHv, `${doc.Prefijo} (versión del aspirante)`)) {
        await connection.query(sqlDocTrabajador, [
          regional, operacion, a.identificacion, fecha_ingreso, doc.id_config_doc, doc.Prefijo, rutaDestino(rutaPropiaHv), nombreUsuario, MARCA_HV_ASPIRANTE
        ]);
      }
    }

    // 8. Bloquear proceso del aspirante y guardar el usuario creador en Dynamic_hv_aspirante
    await connection.query('UPDATE Dynamic_hv_aspirante SET estado_proceso = "contratado", Usuario = ? WHERE id_aspirante = ?', [nombreUsuario, id_aspirante]);

    await connection.commit();
    // "Nuevo" en los días de la quincena anteriores al ingreso (reemplaza el trigger trg_MaestroVinculacion_AfterInsert)
    programarRelleno(a.identificacion, [fecha_ingreso]);

    // Documentos SST habilitados desde el portal: quedan con la vinculación y los firmados pasan a la carpeta digital
    const docSst = await docSstPortal.alVincular({ idAspirante: id_aspirante, idVinculacion: idVinculacionNueva, fechaIngreso: fecha_ingreso })
      .catch(err => { console.error('[seleccion] Documentos SST al vincular:', err); return { errores: ['documentos SST'] }; });

    // Notificación de nuevo ingreso: solo después de confirmar la transacción y en
    // segundo plano, para no demorar ni afectar la contratación.
    setImmediate(() => notificarNuevoIngreso({
      idVinculacion:   idVinculacionNueva,
      trabajador:      nombreTrabajador,
      identificacion:  a.identificacion,
      cargo:           cargoRequerido,
      operacion,
      fechaIngreso:    fecha_ingreso,
      usuarioRegistro: usuario,
      nombreRegistro:  nombreUsuario,
    }));

    const avisoCopia = docsSinCopiar.length
      ? ` ATENCIÓN: no se pudieron copiar ${docsSinCopiar.length} documento(s) (${docsSinCopiar.join(', ')}); no quedaron en los documentos del trabajador. Súbanlos desde Doc Trabajadores.`
      : '';
    const avisoExistentes = docsYaExistian.length
      ? ` ${docsYaExistian.length} documento(s) ya existían en los documentos del trabajador para este ingreso y no se duplicaron (${docsYaExistian.join(', ')}).`
      : '';
    const avisoSst = docSst.errores.length
      ? ` ATENCIÓN: no se pudieron pasar a la carpeta los documentos SST (${docSst.errores.join(', ')}); avise a Sistemas.`
      : '';
    return { idVinculacion: idVinculacionNueva, mensaje: mensajeFinal + avisoCopia + avisoExistentes + avisoSst };

  } catch (error) {
    if (connection) await connection.rollback().catch(() => {});
    throw error;
  } finally {
    if (connection) connection.release();
  }
}

// ══════════════════════════════════════════════════════════════
// Plantillas HTML Inline (Ajustadas para prefijo /seleccion y query params)
// ══════════════════════════════════════════════════════════════

// Enlace "Ver" de un documento del portal: los que ya están en la carpeta digital (Maestro_docTrabajador) guardan una
// URL completa o una ruta del bucket de empleados; los cargados en el portal están en el bucket de aspirantes
function urlDocPortal(data) {
  const ruta = String((data && data.path) || '');
  if (/^https?:\/\//i.test(ruta)) return ruta;
  return `https://storage.googleapis.com/${data && data.carpeta ? BUCKET_EMPLEADOS : BUCKET_ASPIRANTES}/${ruta}?v=${Date.now()}`;
}

function generarHtmlPortal(uuid, nombre, docs, mapaDocs, pdfUrl, usuario, estadoProceso, docsFirma = [], tieneRequisicion = false, ETIQUETA_HV_PROPIA = 'Mi propia versión de la Hoja de Vida', hvPropiaPath = null, docsPendientesVinculacion = false, docsSst = []) {
  if (estadoProceso === 'bloqueado') {
    return `
    <!DOCTYPE html>
    <html lang="es">
    <head>
      <meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <title>Proceso Bloqueado | Logyser</title>
      <link rel="stylesheet" href="/css/seleccion.css">
      <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
      <style>
        body { font-family: 'Inter', sans-serif; }
      </style>
    </head>
    <body class="bg-slate-50 flex items-center justify-center min-h-screen p-6">
      <div class="max-w-md w-full bg-white shadow-2xl rounded-3xl p-8 border border-red-100 text-center">
        <div class="w-16 h-16 bg-red-100 text-red-600 rounded-full flex items-center justify-center mx-auto mb-6">
          <svg class="w-8 h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m0-6V9m0-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"></path></svg>
        </div>
        <h2 class="text-2xl font-black text-slate-800 mb-4 uppercase italic">Proceso Bloqueado</h2>
        <p class="text-slate-600 mb-8 text-sm leading-relaxed">
          Tu proceso de selección ha sido bloqueado automáticamente por seguridad debido a que el número de identificación cargado en tu documento no coincide con el registrado inicialmente.
        </p>
        <div class="bg-red-50 text-red-800 p-4 rounded-2xl text-xs font-semibold mb-8 text-left leading-relaxed">
          ⚠️ Por favor vuelve a comenzar a diligenciar tu hoja de vida ingresando a <strong><a href="https://curriculum.logyser.com" class="underline hover:text-red-900">curriculum.logyser.com</a></strong>.
        </div>
        <p class="text-xs text-slate-400 font-medium">
          Si consideras que esto es un error, por favor ponte en contacto con tu coordinador de selección.
        </p>
      </div>
    </body>
    </html>
    `;
  }

  const scriptFeedback = `
    <script>
      const params = new URLSearchParams(window.location.search);
      if (params.get('msg') === 'deleted') alert('Documento eliminado correctamente.');
      if (params.get('msg') === 'uploaded') alert('Documento guardado y cargado correctamente.');
      if (params.get('msg') === 'firmado') alert('¡Documento firmado y generado con éxito!');
      if (params.get('msg') === 'firma_bloqueada') alert(params.get('info') || 'Este documento no se puede firmar en este momento.');
    </script>
  `;

  // Condición: Firmas activas si está En Proceso o si está Contratado con documentos pendientes de vinculación
  const estadoHabilitado = (estadoProceso === 'En proceso' || (estadoProceso === 'contratado' && docsPendientesVinculacion)) && tieneRequisicion;
  // Ya es trabajador (enlace de Cloud-Docs): los documentos de soporte que sube se guardan en su carpeta digital
  const esTrabajadorCloudDocs = estadoProceso === 'contratado' && docsPendientesVinculacion;
  const allUploaded = docs.every(doc => mapaDocs[doc.id]);
  const totalCargados = docs.filter(d => mapaDocs[d.id]).length;
  const totalFirmados = docsFirma.filter(d => mapaDocs[d.id] && ['Firmado', 'Aprobado'].includes(mapaDocs[d.id].estado)).length;

  const renderDocSoporte = (doc) => {
    const data = mapaDocs[doc.id];
    const estaAprobado = data && data.estado === 'Aprobado';
    const estaCargado = data && !estaAprobado;
    
    const tieneCedula = !!mapaDocs[11];
    const esCedula = doc.id === 11;
    const estaBloqueado = !esCedula && !tieneCedula;

    return `
    <div class="flex flex-col md:flex-row md:items-center justify-between p-4 border ${estaAprobado ? 'border-green-200 bg-green-50' : (estaCargado ? 'border-blue-100 bg-blue-50/30' : 'border-slate-100 bg-white')} ${estaBloqueado ? 'opacity-50 select-none' : ''} rounded-2xl shadow-sm">
      <div class="flex items-center space-x-3 flex-1">
        <div class="${estaAprobado ? 'text-green-500' : (estaCargado ? 'text-blue-500' : 'text-slate-300')}">
          ${estaBloqueado ? 
            '<svg class="w-5 h-5 text-slate-300" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"></path></svg>' : 
            '<svg class="w-5 h-5" fill="currentColor" viewBox="0 0 20 20"><path fill-rule="evenodd" d="M10 18a8 8 0 100-16 8 8 0 000 16zm3.707-9.293a1 1 0 00-1.414-1.414L9 10.586 7.707 9.293a1 1 0 00-1.414 1.414l2 2a1 1 0 001.414 0l4-4z" clip-rule="evenodd"></path></svg>'
          }
        </div>
        <span class="text-sm font-semibold text-slate-700">${doc.nombre}</span>
      </div>
      <div class="flex items-center gap-2 mt-2 md:mt-0">
        ${estaBloqueado ? 
          '<span class="text-[10px] font-black text-slate-400 border border-slate-200 px-3 py-1 rounded-lg bg-white uppercase flex items-center gap-1">🔒 Cédula Requerida</span>' :
          (estaAprobado ? 
            '<span class="text-[10px] font-black text-green-600 border border-green-200 px-3 py-1 rounded-lg bg-white uppercase">Aprobado</span>' : 
            (estaCargado ? 
              `<a href="${urlDocPortal(data)}" target="_blank" class="text-xs font-bold text-blue-600 px-3 hover:underline">Ver</a>
               ${data.carpeta || data.enCarpeta
                 ? '<span class="text-[10px] font-black text-blue-700 border border-blue-200 px-3 py-1 rounded-lg bg-white uppercase">En su carpeta</span>'
                 : esTrabajadorCloudDocs
                 ? '<span class="text-[10px] font-black text-slate-600 border border-slate-200 px-3 py-1 rounded-lg bg-white uppercase">Cargado</span>'
                 : `<button type="button" onclick="confirmarEliminar('${doc.id}', '${doc.nombre}')" class="text-xs font-bold text-red-400 hover:text-red-600 italic">Eliminar</button>`}` : 
              `<input type="file" accept=".pdf,.jpg,.jpeg,.png" onchange="uploadAndProcess('${doc.id}', this)" class="block w-full text-[11px] text-slate-500 file:mr-4 file:py-1 file:px-3 file:rounded-full file:border-0 file:bg-blue-50 file:text-blue-700 font-bold hover:file:bg-blue-100 uppercase">`
            )
          )
        }
      </div>
    </div>`;
  };

  // Bloque de la Hoja de Vida: la que genera el sistema (ver / editar) y, opcional,
  // la versión propia del aspirante (Config_Doc_Trabajador Id 30, solo informativa).
  // Documentos SST habilitados por Selección, Archivo o SST (services/docSstPortal.js): cada uno abre su página de
  // firma de SST. Estilos en línea: seleccion.css es generado y no tiene todas las clases.
  const renderBloqueDocsSst = () => {
    if (!docsSst.length) return '';
    const pendientesSst = docsSst.filter(d => !d.firmado).length;
    const escSst = v => String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
    return `
      <div style="background:#fff;border:1px solid #f1f5f9;border-radius:24px;box-shadow:0 20px 25px -5px rgba(0,0,0,.08);padding:24px;margin-bottom:24px">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-bottom:6px">
          <div style="display:flex;align-items:center;gap:12px">
            <div style="width:40px;height:40px;border-radius:14px;background:#ecfdf5;color:#047857;display:flex;align-items:center;justify-content:center;font-size:18px;flex-shrink:0">🦺</div>
            <div>
              <h3 style="margin:0;font-size:18px;font-weight:900;color:#1e293b;text-transform:uppercase;font-style:italic;letter-spacing:-.01em">Documentos SST</h3>
              <p style="margin:2px 0 0;font-size:12px;color:#94a3b8;font-weight:500">Seguridad y Salud en el Trabajo: léelos o respóndelos y fírmalos</p>
            </div>
          </div>
          <span style="font-size:12px;font-weight:900;padding:6px 14px;border-radius:12px;border:1px solid ${pendientesSst ? '#fed7aa;background:#fff7ed;color:#c2410c' : '#a7f3d0;background:#ecfdf5;color:#047857'}">${docsSst.length - pendientesSst} de ${docsSst.length} firmados</span>
        </div>
        <div style="display:flex;flex-direction:column;gap:10px;margin-top:16px">
          ${docsSst.map(d => d.firmado ? `
            <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;border-radius:16px;border:1px solid #d1fae5;background:#f0fdf4">
              <span style="display:flex;align-items:center;gap:10px;font-size:14px;font-weight:700;color:#334155"><span style="font-size:18px">${d.icono}</span>${escSst(d.nombre)}</span>
              <span style="font-size:10px;font-weight:900;color:#047857;background:#dcfce7;padding:4px 10px;border-radius:8px;text-transform:uppercase;letter-spacing:.04em;flex-shrink:0">✓ Firmado</span>
            </div>` : `
            <a href="${escSst(d.enlace)}" style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px 16px;border-radius:16px;border:1px solid #fed7aa;background:#fff7ed;text-decoration:none">
              <span style="display:flex;align-items:center;gap:10px;min-width:0">
                <span style="font-size:18px">${d.icono}</span>
                <span style="min-width:0">
                  <span style="display:block;font-size:14px;font-weight:700;color:#334155">${escSst(d.nombre)}</span>
                  <span style="display:block;font-size:11px;font-weight:600;color:#c2410c">${escSst(d.accion)}</span>
                </span>
              </span>
              <span style="font-size:11px;font-weight:900;color:#fff;background:#ea580c;padding:6px 12px;border-radius:10px;text-transform:uppercase;flex-shrink:0">Abrir →</span>
            </a>`).join('')}
        </div>
      </div>`;
  };

  const renderBloqueHojaVida = () => {
    // Solo cuenta como subida si el registro de la HV tiene la marca "Versión del aspirante"
    const propia = hvPropiaPath ? { path: hvPropiaPath } : null;
    return `
    <div class="bg-white shadow-xl rounded-3xl overflow-hidden border border-slate-100 mb-8">
      <div class="p-6 md:p-8">
        <div class="flex items-center gap-3 mb-4">
          <div class="w-10 h-10 rounded-2xl bg-slate-100 text-slate-600 text-lg flex items-center justify-center shrink-0">📄</div>
          <div>
            <h3 class="text-lg md:text-xl font-black text-slate-800 uppercase italic tracking-tight">Hoja de Vida</h3>
            <p class="text-xs text-slate-400 font-medium">La hoja de vida que generó el sistema con tus datos. Subir tu propia versión es opcional e informativo.</p>
          </div>
        </div>

        <div class="space-y-3">
          <div class="flex flex-col md:flex-row md:items-center justify-between p-4 border border-slate-100 bg-white rounded-2xl shadow-sm gap-2">
            <span class="text-sm font-semibold text-slate-700">Hoja de vida generada por el sistema</span>
            <div class="flex flex-wrap items-center gap-3">
              <a href="https://curriculum-compact-594761951101.europe-west1.run.app" target="_blank" class="text-xs font-bold text-blue-600 hover:underline">📝 Revisar o editar</a>
              ${pdfUrl ? `<a href="${pdfUrl}" target="_blank" class="text-xs font-bold text-slate-600 hover:underline">Ver PDF ↗</a>` : ''}
            </div>
          </div>

          <div class="flex flex-col md:flex-row md:items-center justify-between p-4 border ${propia ? 'border-blue-100 bg-blue-50/30' : 'border-dashed border-slate-200 bg-slate-50/50'} rounded-2xl gap-2">
            <div>
              <span class="text-sm font-semibold text-slate-700 block">${ETIQUETA_HV_PROPIA}</span>
              <span class="text-[10px] font-bold text-slate-400 uppercase tracking-wide">Opcional</span>
            </div>
            <div class="flex items-center gap-2">
              ${propia ? `
                <a href="https://storage.googleapis.com/${BUCKET_ASPIRANTES}/${propia.path}?v=${Date.now()}" target="_blank" class="text-xs font-bold text-blue-600 px-3 hover:underline">Ver</a>
                <button type="button" onclick="confirmarEliminar('${ID_HOJA_VIDA}', 'tu versión de la hoja de vida')" class="text-xs font-bold text-red-400 hover:text-red-600 italic">Eliminar</button>
              ` : `<input type="file" accept=".pdf,.jpg,.jpeg,.png" onchange="uploadAndProcess('${ID_HOJA_VIDA}', this)" class="block w-full text-[11px] text-slate-500 file:mr-4 file:py-1 file:px-3 file:rounded-full file:border-0 file:bg-blue-50 file:text-blue-700 font-bold hover:file:bg-blue-100 uppercase">`}
            </div>
          </div>
        </div>
      </div>
    </div>`;
  };

  // Firmar o volver a firmar en "En proceso" o si tiene documentos pendientes de vinculación
  const firmasAbiertas = estadoProceso === 'En proceso' || (estadoProceso === 'contratado' && docsPendientesVinculacion);
  const renderDocFirma = (doc, idx) => {
    const data = mapaDocs[doc.id];
    const estaAprobado = data && data.estado === 'Aprobado';
    const estaFirmado = data && (data.estado === 'Firmado' || estaAprobado);
    const estaCargado = data && !estaFirmado;
    const puedeFirmar = firmasAbiertas && !estaAprobado;
    const esManualFunciones = doc.prefijo === 'MF' || (doc.nombre || '').toLowerCase().includes('manual de funciones');

    return `
    <div class="flex flex-col md:flex-row md:items-center justify-between p-4 border ${estaFirmado ? 'border-emerald-200 bg-emerald-50/50' : (estaCargado ? 'border-blue-100 bg-blue-50/30' : 'border-slate-100 bg-white')} rounded-2xl shadow-xs transition-all hover:border-slate-200">
      <div class="flex items-center space-x-3 flex-1">
        <div class="w-8 h-8 rounded-xl flex items-center justify-center font-black text-xs ${estaFirmado ? 'bg-emerald-100 text-emerald-600' : 'bg-slate-100 text-slate-500'}">
          ${estaFirmado ? '✓' : (idx + 1)}
        </div>
        <div>
          <span class="text-sm font-bold text-slate-800 block">${doc.nombre}</span>
          <span class="text-[10px] font-semibold text-slate-400 font-mono">${doc.prefijo || ''}</span>
        </div>
      </div>

      <div class="flex items-center gap-2 mt-3 md:mt-0">
        ${estaFirmado ? `
          <span class="text-[10px] font-black text-emerald-700 bg-emerald-100 px-3 py-1 rounded-lg uppercase tracking-wide">${estaAprobado ? '✓ Aprobado' : '✓ Firmado'}</span>
          ${esManualFunciones ? `
            <a href="${urlDocPortal(data)}" target="_blank" 
              class="text-xs font-extrabold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-3 py-1.5 rounded-xl transition-all">
              Ver PDF ↗
            </a>
          ` : ''}
          ${puedeFirmar ? `<a href="/seleccion/firmar/${uuid}/${doc.id}?usuario=${usuario}" 
            class="text-[10px] font-bold text-slate-400 hover:text-slate-600 underline">
            Volver a firmar
          </a>` : ''}
        ` : (estaCargado ? `
          <span class="text-[10px] font-black text-blue-700 bg-blue-100 px-3 py-1 rounded-lg uppercase tracking-wide">Cargado</span>
          ${esManualFunciones ? `
            <a href="${urlDocPortal(data)}" target="_blank" 
              class="text-xs font-extrabold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-3 py-1.5 rounded-xl transition-all">
              Ver ↗
            </a>
          ` : ''}
          ${puedeFirmar ? `<span class="text-[10px] font-black text-orange-700 bg-orange-50 px-3 py-1 rounded-lg uppercase tracking-wide">Por firmar</span>` : ''}
        ` : `<span class="text-[10px] font-black ${puedeFirmar ? 'text-orange-700 bg-orange-50' : 'text-slate-400 bg-slate-50'} px-3 py-1 rounded-lg uppercase tracking-wide">${puedeFirmar ? 'Por firmar' : 'Pendiente'}</span>`)}
      </div>
    </div>`;
  };

  return `
  <!DOCTYPE html>
  <html lang="es">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Portal Aspirante | Logyser</title>
    <link rel="stylesheet" href="/css/seleccion.css">
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
    <style>
      body { font-family: 'Inter', sans-serif; }
    </style>
  </head>
  <body class="bg-slate-50 p-4 md:p-8">
    <div class="max-w-3xl mx-auto">
      <div class="flex flex-col md:flex-row justify-between items-center mb-6 gap-4">
        <img src="https://storage.googleapis.com/logyser-recibo-public/logo.png" class="h-20 w-auto object-contain">
      </div>

      <!-- Saludo Superior Permanente -->
      <div class="bg-white shadow-xl rounded-3xl p-6 md:p-8 mb-6 border border-slate-100 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h2 class="text-2xl md:text-3xl font-black text-slate-800 italic">¡Hola, ${nombre}!</h2>
          <p class="text-slate-500 text-xs md:text-sm font-medium mt-1">
            ${estadoHabilitado 
              ? 'Has avanzado a la fase de vinculación. Puedes gestionar tus documentos y firmas digitales en las secciones a continuación.' 
              : 'Bienvenido al proceso de selección. Sube y gestiona tus documentos de soporte requeridos.'}
          </p>
        </div>
        ${estadoHabilitado ? `
          <div class="flex items-center gap-2 self-start md:self-auto bg-purple-50 border border-purple-200 px-4 py-2 rounded-2xl shrink-0">
            <span class="w-2.5 h-2.5 rounded-full bg-purple-600 animate-pulse"></span>
            <span class="text-xs font-black text-purple-800 uppercase tracking-wide">Fase: En Proceso</span>
          </div>
        ` : `
          <div class="flex items-center gap-2 self-start md:self-auto bg-blue-50 border border-blue-200 px-4 py-2 rounded-2xl shrink-0">
            <span class="w-2.5 h-2.5 rounded-full bg-blue-600"></span>
            <span class="text-xs font-black text-blue-800 uppercase tracking-wide">Fase: Registro Inicial</span>
          </div>
        `}
      </div>

      ${estadoHabilitado ? `
      <!-- Secciones agrupadas y plegables / desplegables en estado "En Proceso" -->
      
      <!-- Sección 1: Documentos de Soporte (Acordeón Plegable) -->
      <div class="bg-white shadow-xl rounded-3xl overflow-hidden border border-slate-100 mb-6 transition-all">
        <button type="button" onclick="toggleSeccion('secSoporte')" 
          class="w-full p-6 md:p-8 text-left bg-white hover:bg-slate-50/80 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-2xl bg-blue-50 text-blue-600 font-black text-sm flex items-center justify-center shrink-0">
              1
            </div>
            <div>
              <h3 class="text-lg md:text-xl font-black text-slate-800 uppercase italic tracking-tight">
                Documentos de Soporte
              </h3>
              <p class="text-xs text-slate-400 font-medium">Cédula, Antecedentes, EPS, Certificados laborales y bancarios</p>
            </div>
          </div>
          <div class="flex items-center gap-3 self-end sm:self-auto">
            <span class="text-xs font-black px-3.5 py-1.5 rounded-xl border ${totalCargados === docs.length ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-200'}">
              ${totalCargados} de ${docs.length} cargados
            </span>
            <div id="secSoporteChevron" class="w-8 h-8 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center transition-transform duration-300${esTrabajadorCloudDocs && !allUploaded ? ' rotate-180' : ''}">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M19 9l-7 7-7-7"></path></svg>
            </div>
          </div>
        </button>

        <div id="secSoporteContenido" class="${esTrabajadorCloudDocs && !allUploaded ? '' : 'hidden '}p-6 md:p-8 border-t border-slate-100 bg-slate-50/30">
          <p class="text-slate-500 mb-6 text-xs md:text-sm font-medium">
            ${esTrabajadorCloudDocs
              ? 'Completa los documentos de soporte que te faltan. Cada documento que subas queda guardado en tu carpeta digital. '
              : 'Sube o actualiza los documentos de soporte requeridos. '}
            <span class="text-red-500 block mt-1">Los documentos aprobados no podrán ser modificados. El sistema procesará cada documento con Inteligencia Artificial al subirlo.</span>
          </p>

          ${allUploaded ? `
          <div class="bg-emerald-50 border border-emerald-100 rounded-2xl p-4 mb-6 text-center">
            <div class="w-8 h-8 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-2">
              <svg class="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path fill-rule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clip-rule="evenodd"></path></svg>
            </div>
            <h4 class="text-sm font-bold text-slate-800">¡Documentos de Soporte Completados!</h4>
            <p class="text-[11px] text-slate-500">Has subido todos los documentos requeridos de esta sección.</p>
          </div>
          ` : ''}

          <div class="space-y-3">
            ${docs.map(renderDocSoporte).join('')}
          </div>
        </div>
      </div>

      <!-- Sección 2: Documentos para Firma Digital (Acordeón Plegable, Inicia Desplegado) -->
      <div class="bg-white shadow-xl rounded-3xl overflow-hidden border border-slate-100 mb-8 transition-all">
        <button type="button" onclick="toggleSeccion('secFirmas')" 
          class="w-full p-6 md:p-8 text-left bg-white hover:bg-slate-50/80 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-2xl bg-orange-50 text-orange-600 font-black text-sm flex items-center justify-center shrink-0">
              2
            </div>
            <div>
              <h3 class="text-lg md:text-xl font-black text-slate-800 uppercase italic tracking-tight flex items-center gap-2">
                Documentos para Firma Digital
                <span class="w-2.5 h-2.5 rounded-full bg-orange-500 animate-pulse"></span>
              </h3>
              <p class="text-xs text-slate-400 font-medium">Contratos laborales, acuerdos de confidencialidad y autorizaciones</p>
            </div>
          </div>
          <div class="flex items-center gap-3 self-end sm:self-auto">
            <span class="text-xs font-black px-3.5 py-1.5 rounded-xl border ${totalFirmados === docsFirma.length ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-orange-50 text-orange-700 border-orange-200'}">
              ${totalFirmados} de ${docsFirma.length} firmados
            </span>
            <div id="secFirmasChevron" class="w-8 h-8 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center transition-transform duration-300 rotate-180">
              <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M19 9l-7 7-7-7"></path></svg>
            </div>
          </div>
        </button>

        <div id="secFirmasContenido" class="p-6 md:p-8 border-t border-slate-100">
          <p class="text-slate-500 text-xs md:text-sm mb-6 font-medium">
            Confirmas tu firma una sola vez y luego revisas cada documento: los de lectura los aceptas y los que tienen preguntas los respondes. Al final se firman todos.
          </p>

          <!-- Barra de Progreso -->
          <div class="w-full bg-slate-100 h-2.5 rounded-full mb-6 overflow-hidden">
            <div class="bg-orange-500 h-full rounded-full transition-all duration-500" 
              style="width: ${Math.round((totalFirmados / (docsFirma.length || 1)) * 100)}%"></div>
          </div>

          ${firmasAbiertas && totalFirmados < docsFirma.length ? `
          <!-- Firma única: una sola firma para todos los documentos (services/firmaUnica.js).
               Estilos en línea: seleccion.css es generado y no tiene todas las clases de este botón. -->
          <a href="/seleccion/firma-unica/${uuid}${usuario ? `?usuario=${encodeURIComponent(usuario)}` : ''}"
            style="display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;margin-bottom:24px;padding:16px 18px;border-radius:18px;background:#ea580c;color:#fff;text-decoration:none;box-shadow:0 10px 24px -8px rgba(234,88,12,.55)">
            <span style="display:flex;align-items:center;gap:12px">
              <span style="width:44px;height:44px;border-radius:12px;background:rgba(255,255,255,.2);display:flex;align-items:center;justify-content:center;font-size:20px;flex-shrink:0">✍️</span>
              <span>
                <span style="display:block;font-size:15px;font-weight:900;text-transform:uppercase;letter-spacing:.03em">Firmar mis documentos</span>
                <span style="display:block;font-size:12px;font-weight:600;color:#ffedd5">${docsFirma.length - totalFirmados} pendiente(s) · una sola firma para todos</span>
              </span>
            </span>
            <span style="font-size:26px;font-weight:900;flex-shrink:0">→</span>
          </a>` : ''}

          <div class="space-y-3">
            ${docsFirma.map(renderDocFirma).join('')}
          </div>
        </div>
      </div>
      ` : `
      <!-- Vista normal no plegable en fase de Registro -->
      <div class="bg-white shadow-2xl rounded-3xl overflow-hidden border border-slate-100 p-8 md:p-12 mb-8">
        <h3 class="text-xl font-black text-slate-800 mb-2 uppercase italic">Documentos Requeridos</h3>
        <p class="text-slate-500 mb-8 text-sm font-medium">
          Sube y gestiona los documentos requeridos a continuación. 
          <span class="text-red-500 block mt-1">Los documentos aprobados no podrán ser modificados. El sistema procesará cada documento con Inteligencia Artificial al subirlo.</span>
        </p>

        ${allUploaded ? `
        <div class="bg-emerald-50 border border-emerald-100 rounded-3xl p-6 mb-8 text-center">
          <div class="w-12 h-12 bg-emerald-100 text-emerald-600 rounded-full flex items-center justify-center mx-auto mb-3">
            <svg class="w-6 h-6" fill="currentColor" viewBox="0 0 20 20"><path fill-rule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clip-rule="evenodd"></path></svg>
          </div>
          <h3 class="text-lg font-bold text-slate-800 mb-1">¡Documentos Completados!</h3>
          <p class="text-xs text-slate-500">Has subido todos los documentos requeridos. El equipo de Selección y Contratación los revisará a la brevedad.</p>
        </div>
        ` : ''}

        <div class="space-y-3">
          ${docs.map(renderDocSoporte).join('')}
        </div>
      </div>

      <!-- Card informativo cuando está en fase de Registro -->
      <div class="bg-white/80 border border-slate-200/80 rounded-3xl p-6 text-center mb-8 shadow-xs">
        <div class="inline-flex items-center justify-center w-10 h-10 rounded-2xl bg-slate-100 text-slate-400 mb-2">
          <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"></path></svg>
        </div>
        <h4 class="text-xs font-extrabold text-slate-700 uppercase tracking-wider mb-1">Fase 2: Documentos para Firma Digital (Pendiente de Activación)</h4>
        <p class="text-xs text-slate-500 max-w-lg mx-auto leading-relaxed">
          Una vez subas y el equipo de Selección valide tus documentos de soporte iniciales y se vincule tu requisición, tu estado pasará a <strong>'En Proceso'</strong> y se habilitará aquí la lista de contratos y formatos para firmar digitalmente.
        </p>
      </div>
      `}

      ${renderBloqueDocsSst()}

      ${renderBloqueHojaVida()}
    </div>
    </div>

    <!-- Spinner Overlay -->
    <div id="spinnerOverlay" class="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-50 hidden flex flex-col items-center justify-center text-white p-4">
      <div class="animate-spin rounded-full h-16 w-16 border-4 border-white border-t-transparent mb-4"></div>
      <p class="text-lg font-bold text-center" id="spinnerText">Procesando con Inteligencia Artificial...</p>
    </div>

    <!-- Mismatch ID Modal -->
    <div id="mismatchIdModal" class="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-40 hidden flex items-center justify-center p-4">
      <div class="bg-white rounded-3xl p-8 max-w-md w-full shadow-2xl border border-red-100">
        <div class="w-12 h-12 bg-red-100 text-red-600 rounded-full flex items-center justify-center mb-6">
          <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path></svg>
        </div>
        <h3 class="text-xl font-bold text-slate-800 mb-4">Discrepancia de Identificación</h3>
        <p class="text-sm text-slate-600 mb-6 leading-relaxed">
          La cédula que subiste contiene el número <strong id="mismatchExtID" class="text-red-600"></strong>, pero tu perfil está registrado con el número <strong id="mismatchRegID" class="text-slate-800"></strong>. ¿Cuál de estos es tu identificación correcta?
        </p>
        <div class="space-y-3">
          <button onclick="handleMismatchChoice('extracted')" class="w-full bg-red-600 text-white font-bold py-3 px-4 rounded-xl text-xs uppercase hover:bg-red-700 transition-all text-left flex justify-between items-center">
            <span>El número de la cédula es correcto (Mi registro inicial tiene un error)</span>
            <span>➔</span>
          </button>
          <button onclick="handleMismatchChoice('registered')" class="w-full bg-slate-100 text-slate-700 font-bold py-3 px-4 rounded-xl text-xs uppercase hover:bg-slate-200 transition-all text-left flex justify-between items-center">
            <span>El registro inicial es el correcto (Cargué el documento equivocado)</span>
            <span>➔</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Mismatch Doc Modal -->
    <div id="mismatchDocModal" class="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-40 hidden flex items-center justify-center p-4">
      <div class="bg-white rounded-3xl p-8 max-w-md w-full shadow-2xl border border-amber-100">
        <div class="w-12 h-12 bg-amber-100 text-amber-600 rounded-full flex items-center justify-center mb-6">
          <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path></svg>
        </div>
        <h3 class="text-xl font-bold text-slate-800 mb-4">¿Es este el documento correcto?</h3>
        <p class="text-sm text-slate-600 mb-4 leading-relaxed">
          Nuestro asistente virtual (en fase de aprendizaje) estima que el documento cargado es de tipo <strong id="mismatchExtDoc" class="text-amber-600"></strong>, pero lo estás subiendo en el campo de <strong id="mismatchExpDoc" class="text-slate-800"></strong>. Por favor, verifica si corresponde.
        </p>
        <a id="mismatchDocPreviewLink" href="#" target="_blank" class="block text-center text-xs font-black text-blue-600 hover:text-blue-800 border border-blue-100 bg-blue-50/30 rounded-xl py-2 mb-6 transition-all uppercase">
          🔍 Ver Archivo Cargado
        </a>
        <div class="flex gap-3">
          <button onclick="closeModal('mismatchDocModal')" class="flex-1 bg-slate-100 text-slate-700 font-bold py-3 rounded-xl text-xs uppercase hover:bg-slate-200 transition-all">
            Subir otro archivo
          </button>
          <button onclick="confirmMismatchDocType()" class="flex-1 bg-amber-600 text-white font-bold py-3 rounded-xl text-xs uppercase hover:bg-amber-700 transition-all">
            Sí, es correcto
          </button>
        </div>
      </div>
    </div>

    <!-- Mismatch Doc ID Modal (Other documents) -->
    <div id="mismatchDocIdModal" class="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-40 hidden flex items-center justify-center p-4">
      <div class="bg-white rounded-3xl p-8 max-w-md w-full shadow-2xl border border-amber-100">
        <div class="w-12 h-12 bg-amber-100 text-amber-600 rounded-full flex items-center justify-center mb-6">
          <svg class="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"></path></svg>
        </div>
        <h3 class="text-xl font-bold text-slate-800 mb-4">Identificación Diferente</h3>
        <p class="text-sm text-slate-600 mb-4 leading-relaxed">
          El documento (<span id="mismatchDocIdName" class="font-bold text-slate-800"></span>) contiene la identificación <strong id="mismatchDocIdExt" class="text-amber-600"></strong>, la cual no coincide con tu perfil (<span id="mismatchDocIdReg" class="font-bold text-slate-800"></span>).
        </p>
        <a id="mismatchDocIdPreviewLink" href="#" target="_blank" class="block text-center text-xs font-black text-blue-600 hover:text-blue-800 border border-blue-100 bg-blue-50/30 rounded-xl py-2 mb-6 transition-all uppercase">
          🔍 Ver Archivo Cargado
        </a>
        <div class="flex gap-3">
          <button onclick="closeModal('mismatchDocIdModal')" class="flex-1 bg-slate-100 text-slate-700 font-bold py-3 rounded-xl text-xs uppercase hover:bg-slate-200 transition-all">
            Cancelar
          </button>
          <button onclick="confirmOtherDocMismatch()" class="flex-1 bg-amber-600 text-white font-bold py-3 rounded-xl text-xs uppercase hover:bg-amber-700 transition-all">
            Continuar de todas formas
          </button>
        </div>
      </div>
    </div>

    <!-- Cedula Confirm Modal -->
    <div id="cedulaConfirmModal" class="fixed inset-0 bg-slate-900/60 backdrop-blur-sm z-40 hidden flex items-center justify-center p-4 overflow-y-auto">
      <div class="bg-white rounded-3xl p-8 max-w-lg w-full shadow-2xl border border-slate-100 my-8">
        <h3 class="text-2xl font-bold text-slate-800 mb-2 italic">Confirmar Datos Extraídos</h3>
        <p class="text-xs text-slate-500 mb-6">
          Por seguridad y precisión, la Inteligencia Artificial ha extraído los siguientes datos de tu Cédula. Confirma si son correctos para actualizar tu perfil:
        </p>
        
        <form id="cedulaConfirmForm" onsubmit="submitCedulaConfirmation(event)">
          <div class="space-y-4 max-h-[60vh] overflow-y-auto pr-2 mb-6">
            <div>
              <label class="block text-[10px] font-bold text-slate-400 uppercase mb-1">Nombres</label>
              <input type="text" id="confirm-nombres" required class="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm font-semibold text-slate-700 focus:outline-none focus:border-blue-500">
            </div>
            <div>
              <label class="block text-[10px] font-bold text-slate-400 uppercase mb-1">Apellidos</label>
              <input type="text" id="confirm-apellidos" required class="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm font-semibold text-slate-700 focus:outline-none focus:border-blue-500">
            </div>
            <div class="grid grid-cols-2 gap-4">
              <div>
                <label class="block text-[10px] font-bold text-slate-400 uppercase mb-1">Género</label>
                <select id="confirm-sexo" required class="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm font-semibold text-slate-700 focus:outline-none focus:border-blue-500">
                  <option value="MASCULINO">MASCULINO</option>
                  <option value="FEMENINO">FEMENINO</option>
                </select>
              </div>
              <div>
                <label class="block text-[10px] font-bold text-slate-400 uppercase mb-1">RH</label>
                <input type="text" id="confirm-rh" required class="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm font-semibold text-slate-700 focus:outline-none focus:border-blue-500">
              </div>
            </div>
            <div class="grid grid-cols-2 gap-4">
              <div>
                <label class="block text-[10px] font-bold text-slate-400 uppercase mb-1">Fecha de Nacimiento</label>
                <input type="date" id="confirm-fecha-nacimiento" required class="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm font-semibold text-slate-700 focus:outline-none focus:border-blue-500">
              </div>
              <div>
                <label class="block text-[10px] font-bold text-slate-400 uppercase mb-1">Fecha de Expedición</label>
                <input type="date" id="confirm-fecha-expedicion" required class="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm font-semibold text-slate-700 focus:outline-none focus:border-blue-500">
              </div>
            </div>
            <div>
              <label class="block text-[10px] font-bold text-slate-400 uppercase mb-1">Lugar de Expedición</label>
              <div class="grid grid-cols-2 gap-2">
                <select id="confirm-depto-expedicion" required class="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm font-semibold text-slate-700 focus:outline-none focus:border-blue-500" onchange="actualizarCiudadesExp(this.value)">
                  <option value="">Departamento</option>
                </select>
                <select id="confirm-ciudad-expedicion" required class="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm font-semibold text-slate-700 focus:outline-none focus:border-blue-500">
                  <option value="">Ciudad</option>
                </select>
              </div>
            </div>
            <div class="grid grid-cols-2 gap-4">
              <div>
                <label class="block text-[10px] font-bold text-slate-400 uppercase mb-1">País de Nacimiento</label>
                <select id="confirm-pais-nacimiento" required class="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm font-semibold text-slate-700 focus:outline-none focus:border-blue-500" onchange="onPaisNacimientoChange(this.value)">
                  <option value="Colombia">Colombia</option>
                </select>
              </div>
              <div>
                <label class="block text-[10px] font-bold text-slate-400 uppercase mb-1">Lugar de Nacimiento</label>
                <div id="lugar-nacimiento-container">
                  <!-- Se inyecta dinámicamente -->
                </div>
              </div>
            </div>
          </div>
          
          <div class="flex gap-4">
            <button type="button" onclick="closeModal('cedulaConfirmModal')" class="flex-1 bg-slate-100 text-slate-700 font-bold py-3 rounded-2xl text-xs uppercase hover:bg-slate-200 transition-all">
              Cancelar
            </button>
            <button type="submit" class="flex-1 bg-blue-600 text-white font-bold py-3 rounded-2xl text-xs uppercase hover:bg-blue-700 transition-all shadow-md">
              Confirmar y Guardar
            </button>
          </div>
        </form>
      </div>
    </div>

    <form id="deleteForm" action="/seleccion/delete-doc?usuario=${usuario}" method="POST" style="display:none;">
      <input type="hidden" name="id_aspirante" value="${uuid}">
      <input type="hidden" name="id_config_doc" id="delete_id_config_doc">
    </form>

    <script>
      let globalCiudades = [];
      let candidatePaisNacimiento = 'Colombia';

      // Cargar catálogo de ciudades desde memoria al iniciar el portal
      fetch('/seleccion/api/ciudades')
        .then(r => r.json())
        .then(data => {
          globalCiudades = data;
          populatePaisNacimientoDropdown();
        })
        .catch(err => console.error('Error cargando ciudades:', err));

      function populatePaisNacimientoDropdown() {
        const paisSelect = document.getElementById('confirm-pais-nacimiento');
        if (!paisSelect) return;
        
        const paises = [...new Set(globalCiudades.map(c => c.Pais).filter(Boolean))].sort();
        
        if (!paises.some(p => p.toLowerCase() === 'colombia')) {
          paises.unshift('Colombia');
        } else {
          const index = paises.findIndex(p => p.toLowerCase() === 'colombia');
          if (index > -1) {
            paises.splice(index, 1);
            paises.unshift('Colombia');
          }
        }
        
        paisSelect.innerHTML = '';
        paises.forEach(p => {
          const opt = document.createElement('option');
          opt.value = p;
          opt.textContent = p;
          paisSelect.appendChild(opt);
        });
        
        paisSelect.value = 'Colombia';
      }

      function onPaisNacimientoChange(pais) {
        candidatePaisNacimiento = pais;
        initLugarNacimientoDropdowns('', '', pais);
      }

      function initLugarExpedicionDropdowns(selectedDepto, selectedCiudad) {
        const deptoSelect = document.getElementById('confirm-depto-expedicion');
        const colCiudades = globalCiudades.filter(c => (c.Pais || '').trim().toLowerCase() === 'colombia');
        const deptos = [...new Set(colCiudades.map(c => c.Departamento))].sort();
        
        deptoSelect.innerHTML = '<option value="">Seleccione Departamento</option>';
        deptos.forEach(d => {
          const opt = document.createElement('option');
          opt.value = d;
          opt.textContent = d;
          deptoSelect.appendChild(opt);
        });
        
        if (selectedDepto) {
          deptoSelect.value = selectedDepto;
        }
        
        actualizarCiudadesExp(deptoSelect.value, selectedCiudad);
      }

      function actualizarCiudadesExp(depto, selectedCiudad) {
        const ciudadSelect = document.getElementById('confirm-ciudad-expedicion');
        ciudadSelect.innerHTML = '<option value="">Seleccione Ciudad</option>';
        if (!depto) return;
        
        const colCiudades = globalCiudades.filter(c => (c.Pais || '').trim().toLowerCase() === 'colombia' && c.Departamento === depto);
        const uniqueCiudades = [...new Set(colCiudades.map(c => c.Ciudad))].sort();
        
        uniqueCiudades.forEach(c => {
          const opt = document.createElement('option');
          opt.value = c;
          opt.textContent = c;
          ciudadSelect.appendChild(opt);
        });
        
        if (selectedCiudad) {
          ciudadSelect.value = selectedCiudad;
        }
      }

      function initLugarNacimientoDropdowns(selectedDepto, selectedCiudad, paisNacimiento) {
        const container = document.getElementById('lugar-nacimiento-container');
        const targetPais = (paisNacimiento || 'colombia').trim().toLowerCase();
        candidatePaisNacimiento = targetPais;
        
        const paisCiudades = globalCiudades.filter(c => (c.Pais || '').trim().toLowerCase() === targetPais);
        
        if (paisCiudades.length > 0) {
          container.innerHTML = '<div class="grid grid-cols-2 gap-2">' +
            '<select id="confirm-depto-nacimiento" required class="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm font-semibold text-slate-700 focus:outline-none focus:border-blue-500" onchange="actualizarCiudadesNac(this.value)">' +
              '<option value="">Departamento</option>' +
            '</select>' +
            '<select id="confirm-ciudad-nacimiento" required class="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm font-semibold text-slate-700 focus:outline-none focus:border-blue-500">' +
              '<option value="">Ciudad</option>' +
            '</select>' +
          '</div>';
          
          const deptoSelect = document.getElementById('confirm-depto-nacimiento');
          const deptos = [...new Set(paisCiudades.map(c => c.Departamento))].sort();
          
          deptoSelect.innerHTML = '<option value="">Seleccione Departamento</option>';
          deptos.forEach(d => {
            const opt = document.createElement('option');
            opt.value = d;
            opt.textContent = d;
            deptoSelect.appendChild(opt);
          });
          
          if (selectedDepto) {
            deptoSelect.value = selectedDepto;
          }
          
          actualizarCiudadesNac(deptoSelect.value, selectedCiudad, targetPais);
        } else {
          container.innerHTML = '<input type="text" id="confirm-lugar-nacimiento" required class="w-full bg-slate-50 border border-slate-200 rounded-xl px-4 py-2 text-sm font-semibold text-slate-700 focus:outline-none focus:border-blue-500" placeholder="Escriba lugar de nacimiento">';
          const txtInput = document.getElementById('confirm-lugar-nacimiento');
          txtInput.value = selectedCiudad || '';
        }
      }

      function actualizarCiudadesNac(depto, selectedCiudad, targetPais) {
        const ciudadSelect = document.getElementById('confirm-ciudad-nacimiento');
        if (!ciudadSelect) return;
        ciudadSelect.innerHTML = '<option value="">Seleccione Ciudad</option>';
        if (!depto) return;
        
        const pais = targetPais || candidatePaisNacimiento;
        const filtered = globalCiudades.filter(c => (c.Pais || '').trim().toLowerCase() === pais && c.Departamento === depto);
        const uniqueCiudades = [...new Set(filtered.map(c => c.Ciudad))].sort();
        
        uniqueCiudades.forEach(c => {
          const opt = document.createElement('option');
          opt.value = c;
          opt.textContent = c;
          ciudadSelect.appendChild(opt);
        });
        
        if (selectedCiudad) {
          ciudadSelect.value = selectedCiudad;
        }
      }

      let currentFileState = {
        id_aspirante: '${uuid}',
        usuario: '${usuario}',
        id_config_doc: null,
        temp_gcs_path: null,
        extractedID: null,
        registeredID: null,
        extractedDoc: null,
        extracted_data: null
      };

      function openModal(id) {
        document.getElementById(id).classList.remove('hidden');
      }

      function closeModal(id) {
        document.getElementById(id).classList.add('hidden');
      }

      let spinnerInterval = null;
      function startDynamicSpinner(messages) {
        if (spinnerInterval) clearInterval(spinnerInterval);
        let index = 0;
        showSpinner(messages[0]);
        spinnerInterval = setInterval(() => {
          index = (index + 1) % messages.length;
          document.getElementById('spinnerText').innerText = messages[index];
        }, 2500);
      }

      function stopDynamicSpinner() {
        if (spinnerInterval) {
          clearInterval(spinnerInterval);
          spinnerInterval = null;
        }
        hideSpinner();
      }

      function showSpinner(text) {
        document.getElementById('spinnerText').innerText = text || 'Procesando con Inteligencia Artificial...';
        document.getElementById('spinnerOverlay').classList.remove('hidden');
      }

      function hideSpinner() {
        document.getElementById('spinnerOverlay').classList.add('hidden');
      }

      function confirmarEliminar(id, nombre) {
        if(confirm('¿Estás seguro de eliminar el documento: ' + nombre + '?')) {
          document.getElementById('delete_id_config_doc').value = id;
          document.getElementById('deleteForm').submit();
        }
      }

      function compressImageIfNeeded(file) {
        return new Promise((resolve) => {
          if (!file.type.startsWith('image/')) {
            return resolve(file);
          }
          const img = new Image();
          img.src = URL.createObjectURL(file);
          img.onload = () => {
            URL.revokeObjectURL(img.src);
            const MAX_WIDTH = 1600;
            const MAX_HEIGHT = 1600;
            let width = img.width;
            let height = img.height;

            if (width > MAX_WIDTH || height > MAX_HEIGHT) {
              if (width > height) {
                height = Math.round((height * MAX_WIDTH) / width);
                width = MAX_WIDTH;
              } else {
                width = Math.round((width * MAX_HEIGHT) / height);
                height = MAX_HEIGHT;
              }
            }

            const canvas = document.createElement('canvas');
            canvas.width = width;
            canvas.height = height;
            const ctx = canvas.getContext('2d');
            ctx.drawImage(img, 0, 0, width, height);

            canvas.toBlob((blob) => {
              if (!blob) return resolve(file);
              const compressedFile = new File([blob], file.name.substring(0, file.name.lastIndexOf('.')) + '.jpg', {
                type: 'image/jpeg',
                lastModified: Date.now()
              });
              resolve(compressedFile);
            }, 'image/jpeg', 0.7);
          };
          img.onerror = () => resolve(file);
        });
      }

      function uploadAndProcess(idConfigDoc, inputEl) {
        if (!inputEl.files || inputEl.files.length === 0) return;
        const file = inputEl.files[0];
        
        currentFileState.id_config_doc = idConfigDoc;
        
        if (idConfigDoc === 11) {
          const messages = [
            'Preparando y optimizando imagen de la Cédula...',
            'Subiendo archivo de forma segura al servidor...',
            'Invocando Inteligencia Artificial (Document AI)...',
            'Analizando y extrayendo datos (Nombres y Fechas)...',
            'Validando información con el sistema...',
            'Casi listo, finalizando análisis...'
          ];
          startDynamicSpinner(messages);
        } else {
          showSpinner('Cargando y guardando documento...');
        }

        compressImageIfNeeded(file).then(optimizedFile => {
          const formData = new FormData();
          formData.append('file', optimizedFile);
          formData.append('id_aspirante', currentFileState.id_aspirante);
          formData.append('id_config_doc', idConfigDoc);

          fetch('/seleccion/api/classify-doc', {
            method: 'POST',
            body: formData
          })
        .then(res => res.json())
        .then(data => {
          stopDynamicSpinner();
          if (data.error) {
            alert('Error: ' + data.error);
            inputEl.value = '';
            return;
          }

          currentFileState.temp_gcs_path = data.tempGcsPath;

          if (data.status === 'error_processing') {
            alert(data.message);
            confirmWithoutDocAI();
            return;
          }

          if (data.status === 'mismatch_id') {
            currentFileState.extractedID = data.extractedID;
            currentFileState.registeredID = data.registeredID;
            document.getElementById('mismatchExtID').innerText = data.extractedID;
            document.getElementById('mismatchRegID').innerText = data.registeredID;
            openModal('mismatchIdModal');
            inputEl.value = '';
            return;
          }

          if (data.status === 'mismatch_doc') {
            document.getElementById('mismatchExtDoc').innerText = data.extractedDoc;
            document.getElementById('mismatchExpDoc').innerText = data.expectedDoc;
            document.getElementById('mismatchDocPreviewLink').href = 'https://storage.googleapis.com/hojas_vida_logyser/' + data.tempGcsPath;
            openModal('mismatchDocModal');
            inputEl.value = '';
            return;
          }

          if (data.status === 'mismatch_doc_id') {
            currentFileState.extractedID = data.extractedID;
            currentFileState.registeredID = data.registeredID;
            currentFileState.extractedDoc = data.extractedDoc;
            document.getElementById('mismatchDocIdName').innerText = data.extractedDoc;
            document.getElementById('mismatchDocIdExt').innerText = data.extractedID;
            document.getElementById('mismatchDocIdReg').innerText = data.registeredID;
            document.getElementById('mismatchDocIdPreviewLink').href = 'https://storage.googleapis.com/hojas_vida_logyser/' + data.tempGcsPath;
            openModal('mismatchDocIdModal');
            inputEl.value = '';
            return;
          }

          if (data.status === 'success_cedula') {
            const ext = data.data.extracted;
            const reg = data.data.registered;
            
            document.getElementById('confirm-nombres').value = ext.nombres || [reg.primer_nombre, reg.segundo_nombre].filter(Boolean).join(' ');
            document.getElementById('confirm-apellidos').value = ext.apellidos || [reg.primer_apellido, reg.segundo_apellido].filter(Boolean).join(' ');
            document.getElementById('confirm-sexo').value = ext.sexo === 'FEMENINO' || reg.genero === 'FEMENINO' ? 'FEMENINO' : 'MASCULINO';
            document.getElementById('confirm-rh').value = ext.grupo_sanguineo || reg.rh || '';
            document.getElementById('confirm-fecha-nacimiento').value = ext.fecha_nacimiento || reg.fecha_nacimiento || '';
            document.getElementById('confirm-fecha-expedicion').value = ext.fecha_expedicion || reg.fecha_expedicion || '';
            
            // Lugar de expedición
            const deptoExp = ext.departamento_expedicion || reg.departamento_expedicion || '';
            const ciudadExp = ext.ciudad_expedicion || reg.ciudad_expedicion || '';
            initLugarExpedicionDropdowns(deptoExp, ciudadExp);

            // Lugar de nacimiento
            const deptoNac = ext.departamento_nacimiento || reg.departamento_nacimiento || '';
            const ciudadNac = ext.ciudad_nacimiento || reg.ciudad_nacimiento || '';
            const paisNac = reg.pais_nacimiento || ext.pais_nacimiento || 'Colombia';
            const selectPaisNac = document.getElementById('confirm-pais-nacimiento');
            if (selectPaisNac) {
              let hasOption = false;
              for (let i = 0; i < selectPaisNac.options.length; i++) {
                if (selectPaisNac.options[i].value.toLowerCase() === paisNac.toLowerCase()) {
                  hasOption = true;
                  selectPaisNac.value = selectPaisNac.options[i].value;
                  break;
                }
              }
              if (!hasOption) {
                const opt = document.createElement('option');
                opt.value = paisNac;
                opt.textContent = paisNac;
                selectPaisNac.appendChild(opt);
                selectPaisNac.value = paisNac;
              }
            }
            initLugarNacimientoDropdowns(deptoNac, ciudadNac, paisNac);

            currentFileState.extracted_data = ext;

            openModal('cedulaConfirmModal');
            return;
          }

          if (data.status === 'success_other') {
            confirmDocumentDirectly();
          }
        })
        .catch(err => {
          stopDynamicSpinner();
          console.error(err);
          alert('Error de conexión al subir archivo');
          inputEl.value = '';
        });
      });
      }

      function confirmWithoutDocAI() {
        if (confirm('¿Deseas guardar este archivo de todas formas de manera manual?')) {
          confirmDocumentDirectly();
        }
      }

      function confirmDocumentDirectly() {
        showSpinner('Guardando documento en el servidor...');
        fetch('/seleccion/api/confirm-doc', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id_aspirante: currentFileState.id_aspirante,
            id_config_doc: currentFileState.id_config_doc,
            temp_gcs_path: currentFileState.temp_gcs_path
          })
        })
        .then(res => res.json())
        .then(data => {
          hideSpinner();
          if (data.ok) {
            window.location.href = '/seleccion/portal/' + currentFileState.id_aspirante + '?usuario=' + currentFileState.usuario + '&msg=uploaded';
          } else {
            alert('Error al confirmar: ' + data.error);
          }
        })
        .catch(err => {
          hideSpinner();
          console.error(err);
          alert('Error de red al confirmar');
        });
      }

      function confirmOtherDocMismatch() {
        closeModal('mismatchDocIdModal');
        confirmDocumentDirectly();
      }

      function confirmMismatchDocType() {
        closeModal('mismatchDocModal');
        confirmDocumentDirectly();
      }

      function handleMismatchChoice(choice) {
        closeModal('mismatchIdModal');
        if (choice === 'extracted') {
          showSpinner('Bloqueando proceso por discrepancia de identidad...');
          fetch('/seleccion/api/block-process', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id_aspirante: currentFileState.id_aspirante,
              usuario: currentFileState.usuario,
              temp_gcs_path: currentFileState.temp_gcs_path,
              extractedID: currentFileState.extractedID,
              registeredID: currentFileState.registeredID
            })
          })
          .then(res => res.json())
          .then(data => {
            hideSpinner();
            window.location.href = '/seleccion/portal/' + currentFileState.id_aspirante + '?usuario=' + currentFileState.usuario + '&msg=blocked';
          })
          .catch(err => {
            hideSpinner();
            console.error(err);
            window.location.href = '/seleccion/portal/' + currentFileState.id_aspirante + '?usuario=' + currentFileState.usuario + '&msg=blocked';
          });
        } else {
          fetch('/seleccion/api/block-process', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id_aspirante: currentFileState.id_aspirante,
              temp_gcs_path: currentFileState.temp_gcs_path,
              only_delete_temp: true
            })
          }).catch(console.error);
          alert('Por favor, selecciona e ingresa una copia del documento correcto correspondiente a tu ID registrado.');
        }
      }

      function submitCedulaConfirmation(event) {
        event.preventDefault();
        
        const deptoExp = document.getElementById('confirm-depto-expedicion').value;
        const ciudadExp = document.getElementById('confirm-ciudad-expedicion').value;
        
        let deptoNac = '';
        let ciudadNac = '';
        const selectDeptoNac = document.getElementById('confirm-depto-nacimiento');
        const selectCiudadNac = document.getElementById('confirm-ciudad-nacimiento');
        const inputLugarNac = document.getElementById('confirm-lugar-nacimiento');
        
        if (selectCiudadNac) {
          deptoNac = selectDeptoNac.value;
          ciudadNac = selectCiudadNac.value;
        } else if (inputLugarNac) {
          const rawLugarNac = inputLugarNac.value;
          const parsedNac = rawLugarNac.match(/^([^(]+)\s*(?:\(([^)]+)\))?$/);
          ciudadNac = parsedNac ? parsedNac[1].trim() : rawLugarNac;
          deptoNac = parsedNac && parsedNac[2] ? parsedNac[2].trim() : '';
        }

        const confirmedData = {
          nombres: document.getElementById('confirm-nombres').value,
          apellidos: document.getElementById('confirm-apellidos').value,
          sexo: document.getElementById('confirm-sexo').value,
          grupo_sanguineo: document.getElementById('confirm-rh').value,
          fecha_nacimiento: document.getElementById('confirm-fecha-nacimiento').value,
          fecha_expedicion: document.getElementById('confirm-fecha-expedicion').value,
          ciudad_expedicion: ciudadExp,
          departamento_expedicion: deptoExp,
          ciudad_nacimiento: ciudadNac,
          departamento_nacimiento: deptoNac,
          pais_nacimiento: document.getElementById('confirm-pais-nacimiento').value
        };

        closeModal('cedulaConfirmModal');
        showSpinner('Guardando datos confirmados de Cédula...');

        fetch('/seleccion/api/confirm-doc', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            id_aspirante: currentFileState.id_aspirante,
            id_config_doc: currentFileState.id_config_doc,
            temp_gcs_path: currentFileState.temp_gcs_path,
            confirmed_data: confirmedData
          })
        })
        .then(res => res.json())
        .then(data => {
          hideSpinner();
          if (data.ok) {
            window.location.href = '/seleccion/portal/' + currentFileState.id_aspirante + '?usuario=' + currentFileState.usuario + '&msg=uploaded';
          } else {
            alert('Error al confirmar cédula: ' + data.error);
          }
        })
        .catch(err => {
          hideSpinner();
          console.error(err);
          alert('Error de red al confirmar cédula');
        });
      }

      function toggleSeccion(secId) {
        const cont = document.getElementById(secId + 'Contenido');
        const chev = document.getElementById(secId + 'Chevron');
        if (!cont) return;
        if (cont.classList.contains('hidden')) {
          cont.classList.remove('hidden');
          if (chev) chev.classList.add('rotate-180');
        } else {
          cont.classList.add('hidden');
          if (chev) chev.classList.remove('rotate-180');
        }
      }
    </script>
    ${scriptFeedback}
  </body>
  </html>`;
}

function generarHtmlAdmin(uuid, asp, docsAsp, docsTec, docsFir, mapa, bloqueado, usuario, requisiciones = []) {
  // Texto seguro dentro de onclick="...('texto')" (los nombres oficiales pueden traer comillas)
  const jsAttr = (t) => String(t || '').replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/"/g, '&quot;');
  const renderOpcionReq = (r) => {
    const isSelected = String(r.IdRequisicion) === String(asp.IdRequisicion);
    const nPersonas = (r['N° Personas Requeridas'] !== null && r['N° Personas Requeridas'] !== undefined) ? ` - ${r['N° Personas Requeridas']}` : '';
    const texto = `${r['Requisición'] || 'S/R'} - ${r['Operación'] || 'S/O'} - ${r['Cargo Requerido'] || 'S/C'}${nPersonas}`;
    return `<option value="${r.IdRequisicion}" ${isSelected ? 'selected' : ''}>${texto}</option>`;
  };

  const renderFilaSeleccion = (doc) => {
    const data = mapa[doc.id];
    const estaFirmado = data && data.estado === 'Firmado';
    return `
    <div class="p-3 border-b border-slate-100 last:border-0">
      <div class="flex justify-between items-center mb-2">
        <div class="flex items-center gap-1.5 flex-1 pr-2">
          <span class="text-[11px] font-bold text-slate-700 uppercase">${doc.nombre}</span>
          ${doc.prefijo ? `<span class="text-[9px] text-slate-400 font-mono font-bold">(${doc.prefijo})</span>` : ''}
        </div>
        ${data ? `
          <div class="flex items-center gap-1.5 shrink-0">
            ${data.estado === 'Aprobado'
              ? '<span class="text-[9px] font-black text-green-700 bg-green-100 px-2 py-0.5 rounded-md uppercase tracking-wider">✓ APROBADO</span>'
              : estaFirmado 
              ? '<span class="text-[9px] font-black text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-md uppercase tracking-wider">✓ FIRMADO</span>' 
              : '<span class="text-[9px] font-black text-blue-700 bg-blue-100 px-2 py-0.5 rounded-md uppercase tracking-wider">CARGADO</span>'}
            <a href="${urlDocPortal(data)}" target="_blank" class="text-[10px] text-blue-600 font-bold hover:underline">VER</a>
            ${data.fuente === 'Sistema' && ['Firmado', 'Aprobado'].includes(data.estado)
              ? `<button type="button" onclick="regenerarFirma(${doc.id}, '${jsAttr(doc.nombre)}')" class="text-[10px] text-indigo-600 font-bold hover:underline" title="Vuelve a generar el PDF con la plantilla actual, la misma firma y la misma huella">REGENERAR</button>`
              : ''}
            ${!bloqueado ? `<button type="button" onclick="eliminar(${doc.id}, '${jsAttr(doc.nombre)}')" class="text-[10px] text-red-400 font-bold italic hover:text-red-600">ELIMINAR</button>` : ''}
          </div>
        ` : '<span class="text-[10px] text-amber-600 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md font-bold italic shrink-0">Pendiente</span>'}
      </div>
      ${!data && !bloqueado ? `
        <div class="relative border-2 border-dashed border-slate-200 rounded-lg p-2 hover:border-blue-400 transition-colors bg-slate-50">
          <input type="file" name="file_${doc.id}" accept=".pdf" 
                 onchange="this.parentElement.querySelector('.file-name').innerText = this.files[0].name; this.parentElement.classList.add('bg-blue-50', 'border-blue-400')"
                 class="absolute inset-0 w-full h-full opacity-0 cursor-pointer">
          <p class="text-[9px] text-center text-slate-400 file-name">Arrastra o haz clic para subir PDF manual</p>
        </div>
      ` : ''}
    </div>`;
  };

  const scriptFeedback = `
    <script>
      // Dentro de TalentHub (iframe): si se llega a esta página con el botón "atrás",
      // se avisa a la pestaña Aspirantes para que vuelva al listado (sin repetir alertas).
      const volvioConAtras = (function () {
        try {
          if (window.self === window.top) return false;
          const nav = performance.getEntriesByType('navigation')[0];
          if (nav && nav.type === 'back_forward') {
            window.parent.postMessage({ tipo: 'adminAspiranteAtras' }, window.location.origin);
            return true;
          }
        } catch (e) { /* sin acceso: no se hace nada */ }
        return false;
      })();

      const params = new URLSearchParams(volvioConAtras ? '' : window.location.search);
      if (params.get('msg') === 'success') {
        const info = params.get('info') || 'Proceso completado';
        if (params.get('pdf_actualizado') === '1') {
          const linkHdv = document.getElementById('linkVerHdv');
          if (linkHdv && linkHdv.href) {
            try { window.open(linkHdv.href, '_blank'); } catch (e) {}
          }
        }
        alert(info);
      }
      if (params.get('msg') === 'error') {
        const info = params.get('info') || 'Ocurrió un error en la solicitud';
        alert('⚠️ ' + info);
      }
      if (params.get('msg') === 'aprobado') alert('Documento aprobado con éxito');
      if (params.get('msg') === 'deleted') alert('Documento eliminado del sistema');

      // Regenerar la Hoja de Vida institucional
      function regenerarHojaVida() {
        if (!confirm('¿Regenerar la Hoja de Vida institucional del aspirante con la plantilla actual? Se reemplazará el documento en el sistema.')) return;
        const f = document.createElement('form');
        f.method = 'POST';
        f.action = '/seleccion/regenerar-hoja-vida' + window.location.search.replace(/[?&]msg=[^&]*/g, '').replace(/[?&]info=[^&]*/g, '');
        const i = document.createElement('input'); i.type = 'hidden'; i.name = 'id_aspirante'; i.value = window.location.pathname.split('/').pop(); f.appendChild(i);
        document.body.appendChild(f);
        document.body.style.cursor = 'wait';
        f.submit();
      }

      // Regenerar un documento firmado con la plantilla actual (misma firma y huella)
      function regenerarFirma(idDoc, nombre) {
        if (!confirm('¿Regenerar "' + nombre + '" con la plantilla actual? Se conserva la firma, las respuestas y la huella.')) return;
        const f = document.createElement('form');
        f.method = 'POST';
        f.action = '/seleccion/regenerar-firma' + window.location.search.replace(/[?&]msg=[^&]*/g, '').replace(/[?&]info=[^&]*/g, '');
        [['id_aspirante', window.location.pathname.split('/').pop()], ['id_config_doc', idDoc]].forEach(([k, v]) => {
          const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = v; f.appendChild(i);
        });
        document.body.appendChild(f);
        document.body.style.cursor = 'wait';
        f.submit();
      }
    </script>
  `;

  const totalFirmados = docsFir.filter(d => mapa[d.id] && ['Firmado', 'Aprobado'].includes(mapa[d.id].estado)).length;
  // Documentos rechazados: se avisa al finalizar y no pasan a Maestro_docTrabajador
  const docsRechazados = [...docsAsp, ...docsTec, ...docsFir]
    .filter((d, i, arr) => arr.findIndex(x => x.id === d.id) === i)
    .filter(d => mapa[d.id] && String(mapa[d.id].estado || '').toLowerCase() === 'rechazado')
    .map(d => d.nombre || d.etiqueta || `Documento ${d.id}`);

  return `
  <!DOCTYPE html>
  <html lang="es">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Gestión de Selección | Logyser</title>
    <link rel="stylesheet" href="/css/seleccion.css">
    <link rel="stylesheet" href="/css/theme-tokens.css?v=4">
    <script>
      (function () {
        try {
          var p = JSON.parse(localStorage.getItem('logyser-ui-prefs') || 'null');
          var tema = (p && (p.tema === 'claro' || p.tema === 'oscuro')) ? p.tema
            : (window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches ? 'oscuro' : 'claro');
          document.documentElement.setAttribute('data-theme', tema);
        } catch (e) {}
        if (window.self !== window.top) document.documentElement.classList.add('emb');
      })();
    </script>
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600;700;800&display=swap" rel="stylesheet">
    <style>
      body { font-family: 'Inter', sans-serif; }
      html.emb .logo-admin { display: none; }
      html.emb body { padding: 0 !important; background: transparent !important; }
      html[data-theme="oscuro"] body { background: var(--bg, #0f172a) !important; color: var(--text, #e2e8f0); }
      html[data-theme="oscuro"].emb body { background: transparent !important; }
      html[data-theme="oscuro"] .bg-white { background-color: var(--card-bg, #1e293b) !important; }
      html[data-theme="oscuro"] .bg-slate-50, html[data-theme="oscuro"] .bg-slate-100 { background-color: var(--bg-elevated, #273449) !important; }
      html[data-theme="oscuro"] .bg-slate-200 { background-color: #334155 !important; }
      html[data-theme="oscuro"] .border-slate-100, html[data-theme="oscuro"] .border-slate-200 { border-color: var(--border, #334155) !important; }
      html[data-theme="oscuro"] .text-slate-800, html[data-theme="oscuro"] .text-slate-700, html[data-theme="oscuro"] .text-slate-600 { color: var(--text, #e2e8f0) !important; }
      html[data-theme="oscuro"] .text-slate-500, html[data-theme="oscuro"] .text-slate-400, html[data-theme="oscuro"] .text-slate-300 { color: var(--text-muted, #94a3b8) !important; }
      html[data-theme="oscuro"] .text-blue-600, html[data-theme="oscuro"] .text-blue-700 { color: #93c5fd !important; }
      html[data-theme="oscuro"] .text-emerald-700, html[data-theme="oscuro"] .text-emerald-800, html[data-theme="oscuro"] .text-green-600 { color: #6ee7b7 !important; }
      html[data-theme="oscuro"] .text-amber-600, html[data-theme="oscuro"] .text-amber-700, html[data-theme="oscuro"] .text-amber-800 { color: #fcd34d !important; }
      html[data-theme="oscuro"] .text-purple-800 { color: #d8b4fe !important; }
      html[data-theme="oscuro"] .text-red-400, html[data-theme="oscuro"] .text-red-800 { color: #fca5a5 !important; }
      html[data-theme="oscuro"] .bg-amber-50, html[data-theme="oscuro"] .bg-amber-100 { background-color: rgba(245, 158, 11, 0.16) !important; }
      html[data-theme="oscuro"] .bg-blue-50, html[data-theme="oscuro"] .bg-blue-100 { background-color: rgba(59, 130, 246, 0.18) !important; }
      html[data-theme="oscuro"] .bg-emerald-50, html[data-theme="oscuro"] .bg-emerald-100, html[data-theme="oscuro"] .bg-green-50 { background-color: rgba(16, 185, 129, 0.16) !important; }
      html[data-theme="oscuro"] .bg-purple-100 { background-color: rgba(168, 85, 247, 0.18) !important; }
      html[data-theme="oscuro"] .bg-red-100 { background-color: rgba(239, 68, 68, 0.18) !important; }
      html[data-theme="oscuro"] .border-amber-200, html[data-theme="oscuro"] .border-blue-200, html[data-theme="oscuro"] .border-emerald-200,
      html[data-theme="oscuro"] .border-green-200, html[data-theme="oscuro"] .border-purple-200, html[data-theme="oscuro"] .border-red-200 { border-color: rgba(148, 163, 184, 0.35) !important; }
      html[data-theme="oscuro"] input, html[data-theme="oscuro"] select, html[data-theme="oscuro"] textarea {
        background-color: var(--card-bg, #1e293b) !important; color: var(--text, #e2e8f0) !important; border-color: var(--border, #334155) !important;
      }
      html[data-theme="oscuro"] .interfaz-bloqueada a { color: #93c5fd !important; }
      .interfaz-bloqueada { filter: grayscale(1); opacity: 0.7; }
      /* Reingresos: en revisión de Jurídica (ámbar) y No apto (vinotinto) */
      .interfaz-bloqueada.interfaz-pendiente-juridica { filter: grayscale(1) sepia(0.85) saturate(2.2) hue-rotate(-8deg); opacity: 0.75; }
      .interfaz-bloqueada.interfaz-no-apto { filter: grayscale(1) sepia(1) saturate(3.2) hue-rotate(-50deg) brightness(0.92); opacity: 0.72; }
      .interfaz-bloqueada button, .interfaz-bloqueada input, .interfaz-bloqueada select { 
        pointer-events: none !important; cursor: not-allowed; 
      }
      .interfaz-bloqueada a { 
        pointer-events: auto !important; cursor: pointer !important;
        color: #2563eb !important; text-decoration: underline;
      }
    </style>
  </head>
  <body class="bg-slate-100 p-4 md:p-6">
    ${bloqueado && asp.puedeReingreso ? `
      <div class="max-w-7xl mx-auto mb-4 bg-white rounded-2xl p-4 shadow-sm border border-emerald-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
        <div class="text-xs text-slate-600 leading-snug">
          <b class="text-slate-800">¿La persona vuelve a ingresar o pasa a otro cargo?</b><br>
          Inicia un nuevo proceso con otra requisición. Este proceso queda guardado en el historial;
          se conserva la Cédula y el resto de documentos y firmas se piden de nuevo.
        </div>
        <button type="button" onclick="document.getElementById('modalReingreso').classList.remove('hidden')"
          class="shrink-0 bg-emerald-600 hover:bg-emerald-700 text-white font-black text-[11px] uppercase tracking-wider py-2 px-4 rounded-xl shadow-sm">
          🔁 Iniciar reingreso
        </button>
      </div>
      <div id="modalReingreso" class="hidden fixed inset-0 bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4 z-50">
        <div class="bg-white rounded-3xl p-6 max-w-lg w-full shadow-2xl">
          <h3 class="text-lg font-black text-slate-800 mb-1 uppercase tracking-tight">Iniciar reingreso</h3>
          <p class="text-xs text-slate-500 mb-4">${asp.nombreCompleto} · C.C. ${asp.identificacion}</p>
          <label class="block text-[10px] font-black text-slate-600 uppercase tracking-wider mb-1">Nueva requisición (En Proceso)</label>
          <select id="selectReqReingreso" class="w-full border-2 border-slate-100 rounded-xl p-3 bg-slate-50 font-bold text-slate-700 text-xs mb-3">
            <option value="">Seleccione la requisición</option>
            ${requisiciones.filter(r => String(r.IdRequisicion) !== String(asp.IdRequisicion)).map(r => {
              const n = (r['N° Personas Requeridas'] !== null && r['N° Personas Requeridas'] !== undefined) ? ` - ${r['N° Personas Requeridas']}` : '';
              return `<option value="${r.IdRequisicion}">${r['Requisición'] || 'S/R'} - ${r['Operación'] || 'S/O'} - ${r['Cargo Requerido'] || 'S/C'}${n}</option>`;
            }).join('')}
          </select>
          <p class="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-2 mb-4 leading-snug">
            Si la persona sigue activa en Activos, solo se puede si la requisición es de otro cargo.
            El aspirante vuelve a estado Registro y debe cargar sus documentos y firmar los del nuevo ingreso.
          </p>
          <div class="flex gap-3">
            <button type="button" onclick="document.getElementById('modalReingreso').classList.add('hidden')" class="flex-1 text-slate-400 font-bold hover:text-slate-600">CANCELAR</button>
            <button type="button" id="btnReingreso" onclick="iniciarReingreso()" class="flex-1 bg-emerald-600 text-white py-3 rounded-xl font-black uppercase shadow-lg hover:bg-emerald-700">Iniciar</button>
          </div>
        </div>
      </div>
      <script>
        async function iniciarReingreso() {
          const idReq = document.getElementById('selectReqReingreso').value;
          if (!idReq) { alert('Escoge la nueva requisición.'); return; }
          if (!confirm('¿Iniciar el reingreso con la requisición escogida? El proceso actual queda en el historial.')) return;
          const btn = document.getElementById('btnReingreso');
          btn.disabled = true; btn.textContent = 'Procesando...';
          try {
            const res = await fetch('/seleccion/iniciar-reingreso?usuario=${encodeURIComponent(usuario)}', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ id_aspirante: '${uuid}', id_requisicion: idReq })
            });
            const data = await res.json();
            if (!data.ok) throw new Error(data.error || 'Error desconocido');
            alert(data.mensaje);
            window.location.href = window.location.pathname + '?usuario=${encodeURIComponent(usuario)}';
          } catch (e) {
            alert('⚠️ No se pudo iniciar el reingreso: ' + e.message);
            btn.disabled = false; btn.textContent = 'Iniciar';
          }
        }
      </script>
    ` : ''}
    ${asp.reingreso ? (() => {
      const r = asp.reingreso;
      const esc = (t) => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
      const ant = r.anterior || {};
      const lineaAnterior = r.anterior
        ? `Ingreso anterior: <b>${esc(ant.cargo || '—')}</b> en ${esc(ant.operacion || '—')} · ${esc(ant.fechaIngreso || '—')} a ${esc(ant.fechaRetiro || (r.activo ? 'hoy (sigue activo)' : '—'))}${ant.motivoRetiro ? ` · Motivo del retiro: <b>${esc(ant.motivoRetiro)}</b>${ant.origenRetiro ? ` (${esc(ant.origenRetiro)})` : ''}` : ''}`
        : '';
      const s = r.solicitud || {};
      if (r.pendiente) return `
      <div class="max-w-7xl mx-auto mb-4 rounded-2xl p-4 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3" style="background:#fffbeb;border:2px solid #d97706">
        <div class="text-xs leading-snug" style="color:#78350f">
          <b style="font-size:13px">⚖️ En revisión de Jurídica</b><br>
          Reingreso enviado el <b>${esc(s.fechaSolicitud)}</b> por <b>${esc(s.solicitadoNombre)}</b>. Cuando Jurídica lo marque como <b>Apto</b> pasará a la Sociodemográfica como contratado.
          ${lineaAnterior ? `<br>${lineaAnterior}` : ''}
        </div>
        ${r.puedeAnular ? `<button type="button" onclick="anularReingreso(${Number(s.id)})" class="shrink-0 bg-white hover:bg-amber-50 font-black text-[11px] uppercase tracking-wider py-2 px-4 rounded-xl" style="color:#92400e;border:1px solid #d97706">Anular solicitud</button>` : ''}
      </div>`;
      if (r.noApto) return `
      <div class="max-w-7xl mx-auto mb-4 rounded-2xl p-4 shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-3" style="background:#fdf2f4;border:2px solid #7f1d1d">
        <div class="text-xs leading-snug" style="color:#7f1d1d">
          <b style="font-size:13px">⛔ No apto por Jurídica</b><br>
          ${s.decididoNombre ? `Decidido por <b>${esc(s.decididoNombre)}</b> el <b>${esc(s.fechaDecision)}</b>. ` : ''}El aspirante no pasa a la Sociodemográfica.
          ${s.observaciones ? `<br>Observaciones: ${esc(s.observaciones)}` : ''}
          ${s.documentoUrl ? `<br><a href="${esc(s.documentoUrl)}" target="_blank" style="color:#7f1d1d;font-weight:bold;text-decoration:underline">Ver documento de Jurídica</a>` : ''}
          ${lineaAnterior ? `<br>${lineaAnterior}` : ''}
        </div>
        ${r.puedeReabrir ? `<button type="button" onclick="reabrirReingreso(${Number(s.id || 0)})" class="shrink-0 bg-white font-black text-[11px] uppercase tracking-wider py-2 px-4 rounded-xl" style="color:#7f1d1d;border:1px solid #7f1d1d">Reabrir</button>` : ''}
      </div>`;
      if (r.apto) return `
      <div class="max-w-7xl mx-auto mb-4 rounded-2xl p-3 shadow-sm text-xs" style="background:#f0fdf4;border:1px solid #86efac;color:#14532d">
        ✓ <b>Reingreso avalado por Jurídica</b>${s.decididoNombre ? ` (${esc(s.decididoNombre)}, ${esc(s.fechaDecision)})` : ''}.${s.observaciones ? ` Observaciones: ${esc(s.observaciones)}` : ''}
      </div>`;
      if (r.requiereAval) return `
      <div class="max-w-7xl mx-auto mb-4 rounded-2xl p-4 shadow-sm text-xs leading-snug" style="background:#fff7ed;border:1px solid #fdba74;color:#7c2d12">
        <b style="font-size:13px">🔁 Esta persona es un reingreso</b><br>
        Ya trabajó en Logyser. Al finalizar no pasa directo a la Sociodemográfica: se envía a <b>Jurídica para aprobación</b>.
        ${lineaAnterior ? `<br>${lineaAnterior}` : ''}
        ${r.noAptoPrevio ? `<br><b style="color:#7f1d1d">Atención: Jurídica la marcó No apto el ${esc(r.noAptoPrevio.fecha)}${r.noAptoPrevio.por ? ` (${esc(r.noAptoPrevio.por)})` : ''}.</b>` : ''}
      </div>`;
      return '';
    })() : ''}
    ${asp.reingreso && (asp.reingreso.puedeAnular || asp.reingreso.puedeReabrir) ? `
    <script>
      async function accionReingreso(id, accion, pregunta, exito) {
        const motivo = prompt(pregunta);
        if (motivo === null) return;
        try {
          const res = await fetch('/talenthub/api/reingresos/' + id + '/' + accion + '?usuario=${encodeURIComponent(usuario)}', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ motivo })
          });
          const data = await res.json().catch(() => ({}));
          if (!res.ok || !data.ok) throw new Error(data.error || 'No se pudo completar la acción.');
          alert(exito);
          window.location.href = window.location.pathname + '?usuario=${encodeURIComponent(usuario)}';
        } catch (e) { alert('⚠️ ' + e.message); }
      }
      function anularReingreso(id) { accionReingreso(id, 'anular', '¿Por qué se anula la solicitud a Jurídica? (por ejemplo: el aspirante desistió)', 'Solicitud anulada. El aspirante vuelve a quedar editable.'); }
      function reabrirReingreso(id) { accionReingreso(id, 'reabrir', '¿Por qué se reabre el aspirante marcado No apto?', 'Aspirante reabierto: vuelve a En proceso y se puede enviar de nuevo a Jurídica.'); }
    </script>` : ''}
    ${(asp.procesosAnteriores || []).length ? `
      <details class="max-w-7xl mx-auto mb-4 bg-white rounded-2xl p-4 shadow-sm border border-slate-200">
        <summary class="cursor-pointer text-[11px] font-black text-slate-700 uppercase tracking-wider">
          🗂️ Procesos anteriores (${asp.procesosAnteriores.length}) · proceso actual: ${asp.procesosAnteriores.length + 1}
        </summary>
        <div class="mt-3 space-y-3">
          ${asp.procesosAnteriores.map(p => `
            <div class="border border-slate-100 rounded-xl p-3">
              <div class="text-xs font-bold text-slate-700">Proceso ${p.proceso_numero} · ${p.requisicion || 'Sin requisición'} · ${p.cargo || ''} · ${p.operacion || ''}</div>
              <div class="text-[10px] text-slate-500 mb-2">Cerrado el ${p.fecha_cierre || ''} por ${p.usuario_cierre || ''} · ${p.motivo_cierre || ''}</div>
              <div class="flex flex-wrap gap-1.5">
                ${p.documentos.map(d => d.gcs_path
                  ? `<a href="https://storage.googleapis.com/${BUCKET_ASPIRANTES}/${d.gcs_path}" target="_blank" class="text-[10px] bg-slate-100 text-blue-600 font-bold px-2 py-0.5 rounded-md hover:underline" title="${d.estado || ''}">${d.nombre}</a>`
                  : `<span class="text-[10px] bg-slate-100 text-slate-400 px-2 py-0.5 rounded-md">${d.nombre}</span>`).join('') || '<span class="text-[10px] text-slate-400">Sin documentos</span>'}
              </div>
            </div>`).join('')}
        </div>
      </details>
    ` : ''}
    <div class="max-w-7xl mx-auto ${bloqueado ? 'interfaz-bloqueada' : ''} ${asp.reingreso && asp.reingreso.noApto ? 'interfaz-no-apto' : (asp.reingreso && asp.reingreso.pendiente ? 'interfaz-pendiente-juridica' : '')}">
      <!-- Consola Unificada de Control y Acciones del Aspirante -->
      <div class="bg-white rounded-2xl p-4 md:p-5 shadow-sm border border-slate-200 mb-6">
        <!-- Fila 1: Identificación y Estado Principal -->
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div class="flex items-center gap-3.5">
            <img src="https://storage.googleapis.com/logyser-recibo-public/logo.png" class="logo-admin h-9 md:h-10 w-auto object-contain shrink-0">
            <div>
              <div class="flex flex-wrap items-center gap-2">
                <h1 class="text-base md:text-lg font-black text-slate-800 uppercase tracking-tight leading-tight">${asp.nombreCompleto}</h1>
                ${asp.reingreso && asp.reingreso.noApto
                  ? '<span class="font-black text-[9px] px-2.5 py-0.5 rounded-full uppercase tracking-wider" style="background:#fdf2f4;color:#7f1d1d;border:1px solid #7f1d1d">⛔ No apto Jurídica</span>'
                  : asp.reingreso && asp.reingreso.pendiente
                  ? '<span class="font-black text-[9px] px-2.5 py-0.5 rounded-full uppercase tracking-wider" style="background:#fffbeb;color:#92400e;border:1px solid #d97706">⚖️ En revisión Jurídica</span>'
                  : asp.estadoProceso === 'En proceso' 
                  ? '<span class="bg-purple-100 text-purple-800 font-black text-[9px] px-2.5 py-0.5 rounded-full uppercase tracking-wider border border-purple-200">En Proceso (Fase de Firmas)</span>' 
                  : (asp.estadoProceso === 'contratado' 
                    ? '<span class="bg-emerald-100 text-emerald-800 font-black text-[9px] px-2.5 py-0.5 rounded-full uppercase tracking-wider border border-emerald-200">✓ Contratado</span>'
                    : (asp.estadoProceso === 'bloqueado'
                      ? '<span class="bg-red-100 text-red-800 font-black text-[9px] px-2.5 py-0.5 rounded-full uppercase tracking-wider border border-red-200">Bloqueado</span>'
                      : '<span class="bg-amber-100 text-amber-800 font-black text-[9px] px-2.5 py-0.5 rounded-full uppercase tracking-wider border border-amber-200">En Registro</span>'
                    ))}
              </div>
              <div class="flex flex-wrap items-center gap-2 text-xs text-slate-500 mt-0.5">
                <span class="font-mono font-bold text-slate-600">C.C. ${asp.identificacion}</span>
                ${asp.pdfUrl ? `
                  <span class="text-slate-300">•</span>
                  <a id="linkVerHdv" class="text-slate-600 hover:text-blue-600 transition-colors inline-flex items-center justify-center p-0.5 rounded hover:bg-slate-100 text-sm" href="${asp.pdfUrl}" target="_blank" title="Ver Hoja de Vida (PDF)" aria-label="Ver Hoja de Vida">
                    📄
                  </a>
                ` : ''}
                ${asp.puedeRegenerar ? `
                  ${asp.estadoProceso === 'contratado' ? `
                    <button type="button" disabled class="inline-flex items-center justify-center p-0.5 rounded text-slate-300 cursor-not-allowed opacity-50 text-sm" title="No se puede regenerar: el aspirante ya está contratado" aria-label="Regenerar Hoja de Vida deshabilitado">
                      🔄
                    </button>
                  ` : `
                    <button type="button" onclick="regenerarHojaVida()" class="inline-flex items-center justify-center p-0.5 rounded text-slate-600 hover:text-indigo-600 hover:bg-slate-100 transition-colors text-sm" title="Regenerar Hoja de Vida (PDF)" aria-label="Regenerar Hoja de Vida">
                      🔄
                    </button>
                  `}
                ` : ''}
                ${asp.requisicionInfo ? `
                  <span class="text-slate-300">•</span>
                  <span class="bg-slate-100 text-[10px] py-0.5 px-2 rounded-md text-slate-600 font-bold" title="Requisición vinculada">
                    📋 ${asp.requisicionInfo}
                  </span>
                ` : ''}
              </div>
            </div>
          </div>

          <!-- Botón de Estado / Fase -->
          ${!bloqueado && asp.estadoProceso === 'bloqueado' ? `
            <div class="shrink-0 flex items-center justify-end">
              ${asp.puedeDesbloquear ? `
                <button type="button" onclick="cambiarEstado('En proceso')"
                  class="${asp.IdRequisicion ? 'bg-purple-600 hover:bg-purple-700 text-white shadow-sm' : 'bg-slate-200 text-slate-400 cursor-not-allowed'} font-black text-[11px] uppercase tracking-wider py-1.5 px-3.5 rounded-xl transition-all inline-flex items-center gap-1.5"
                  title="${asp.IdRequisicion ? 'Desbloquear y habilitar la fase de firmas' : 'Requiere una Requisición vinculada'}">
                  <span>🔓</span> Desbloquear (Poner 'En Proceso')
                </button>
              ` : `
                <span class="text-[10px] text-slate-500 font-bold max-w-[260px] text-right leading-snug">
                  Aspirante bloqueado: solo CoorSelección o Sistema pueden desbloquearlo.
                </span>
              `}
            </div>
          ` : ''}
          ${!bloqueado && asp.estadoProceso !== 'contratado' && asp.estadoProceso !== 'bloqueado' ? `
            <div class="shrink-0 flex items-center justify-end">
              ${asp.estadoProceso === 'Registro' ? `
                <button type="button" onclick="cambiarEstado('En proceso')" 
                  class="${asp.IdRequisicion ? 'bg-purple-600 hover:bg-purple-700 text-white shadow-sm' : 'bg-slate-200 text-slate-400 cursor-not-allowed'} font-black text-[11px] uppercase tracking-wider py-1.5 px-3.5 rounded-xl transition-all inline-flex items-center gap-1.5"
                  title="${asp.IdRequisicion ? 'Habilitar Fase de Firmas' : 'Requiere una Requisición vinculada'}">
                  <span>✍️</span> Habilitar Fase de Firmas (Poner 'En Proceso')
                </button>
              ` : `
                <button type="button" onclick="cambiarEstado('Registro')" 
                  class="bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-[10px] uppercase py-1.5 px-3 rounded-xl transition-all inline-flex items-center gap-1 border border-slate-200">
                  <span>↩</span> Regresar a 'Registro'
                </button>
              `}
            </div>
          ` : ''}
        </div>

        <!-- Fila 2: tres bloques (Requisición · Datos de contacto · Portal del aspirante). Estilos en línea donde
             seleccion.css (generado) no trae la clase. -->
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-3 md:gap-4 pt-3">
          <!-- Bloque 1: Requisición -->
          <div class="bg-slate-50 border-slate-200" style="border-width:1px;border-style:solid;border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:8px">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
              <span class="text-[10px] font-black text-slate-600 uppercase tracking-wider">📋 Requisición</span>
              ${asp.IdRequisicion ? `
                <span class="text-[9px] font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md uppercase tracking-wider">✓ Vinculada</span>
              ` : `
                <span class="text-[9px] font-black text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md uppercase tracking-wider">⚠️ Sin vincular</span>
              `}
            </div>
            <select id="selectRequisicionAspirante"
                    class="w-full min-w-0 px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-200 rounded-lg focus:border-blue-500 outline-none transition-all truncate"
                    title="Requisiciones EN PROCESO">
              <option value="">-- Seleccionar Requisición (EN PROCESO) --</option>
              ${requisiciones.map(renderOpcionReq).join('')}
            </select>
            <div style="display:flex;align-items:center;justify-content:flex-end;gap:6px">
              ${asp.IdRequisicion ? `
                <button type="button" onclick="desvincularRequisicion()"
                        class="bg-white hover:bg-red-50 text-slate-500 hover:text-red-600 border border-slate-200 text-[11px] font-bold px-2.5 py-1.5 rounded-lg transition-all"
                        title="Desvincular Requisición">
                  ✕ Desvincular
                </button>
              ` : ''}
              <button type="button" onclick="vincularRequisicion()" id="btnVincularReq"
                      class="bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold px-3 py-1.5 rounded-lg transition-all flex items-center gap-1"
                      title="Guardar / Vincular Requisición">
                <span>🔗</span> ${asp.IdRequisicion ? 'Cambiar' : 'Vincular'}
              </button>
            </div>
          </div>

          <!-- Bloque 2: Datos de contacto del aspirante -->
          <div class="bg-slate-50 border-slate-200" style="border-width:1px;border-style:solid;border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:8px">
            <span class="text-[10px] font-black text-slate-600 uppercase tracking-wider">👤 Datos de contacto</span>
            <div style="position:relative">
              <input type="text" id="inputTelefono" value="${asp.telefono || ''}" placeholder="Celular / WhatsApp" style="padding-left:28px"
                     class="w-full pr-2 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-200 rounded-lg focus:border-blue-500 outline-none transition-all"
                     title="Celular o WhatsApp del aspirante">
              <span class="text-slate-400 text-xs" style="position:absolute;left:9px;top:50%;transform:translateY(-50%);pointer-events:none">📱</span>
            </div>
            <div style="position:relative">
              <input type="email" id="inputCorreo" value="${asp.correoElectronico || ''}" placeholder="correo@ejemplo.com" style="padding-left:28px"
                     class="w-full pr-2 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-200 rounded-lg focus:border-blue-500 outline-none transition-all truncate"
                     title="Correo electrónico del aspirante">
              <span class="text-slate-400 text-xs" style="position:absolute;left:9px;top:50%;transform:translateY(-50%);pointer-events:none">✉️</span>
            </div>
            <div style="display:flex;justify-content:flex-end">
              <button type="button" onclick="guardarContacto()" id="btnGuardarContacto"
                      class="bg-slate-800 hover:bg-slate-900 text-white text-[11px] font-bold px-3 py-1.5 rounded-lg transition-all flex items-center gap-1"
                      title="Guardar celular y correo">
                <span>💾</span> Guardar
              </button>
            </div>
          </div>

          <!-- Bloque 3: Portal del aspirante (un solo enlace: documentos, firmas y Documentos SST) -->
          <div class="bg-slate-50 border-slate-200" style="border-width:1px;border-style:solid;border-radius:14px;padding:12px;display:flex;flex-direction:column;gap:8px">
            <span class="text-[10px] font-black text-slate-600 uppercase tracking-wider">🌐 Portal del aspirante</span>
            <p class="text-slate-500" style="margin:0;font-size:11px;line-height:1.4">
              Un solo enlace para subir documentos, firmar y responder los Documentos SST habilitados.
            </p>
            <div style="display:flex;align-items:center;flex-wrap:wrap;gap:8px;margin-top:auto">
              <a href="/seleccion/portal/${uuid}" target="_blank" rel="noopener" class="portal-ico" style="background:#1d4ed8;color:#fff"
                 title="Abrir el portal del aspirante" aria-label="Abrir el portal del aspirante">🌐</a>
              <button type="button" onclick="copiarVinculoPortal()" id="btnCopiarVinculo" class="portal-ico portal-ico-suave"
                      title="Copiar enlace del portal" aria-label="Copiar enlace del portal"><span id="txtCopiar">📋</span></button>
              <button type="button" onclick="enviarWhatsAppPortal()" id="btnWhatsApp" class="portal-ico" style="background:#059669;color:#fff"
                      title="Enviar enlace por WhatsApp" aria-label="Enviar enlace por WhatsApp">
                <svg style="width:16px;height:16px" fill="currentColor" viewBox="0 0 24 24"><path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.893 11.892-1.99-.001-3.951-.5-5.688-1.448l-6.305 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 3.891 1.746 5.634l-.999 3.648 3.742-.981zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z"/></svg>
              </button>
              <button type="button" onclick="enviarCorreoPortal()" id="btnEnviarCorreo" class="portal-ico" style="background:#4f46e5;color:#fff"
                      title="Enviar enlace por correo" aria-label="Enviar enlace por correo"><span id="txtCorreo">✉️</span></button>
              <button type="button" onclick="abrirDocSst()" id="btnDocSst" class="portal-ico portal-ico-sst" style="display:none"
                      title="Habilitar Doc. SST: Prueba de Consumo, ARO, EVIN, INGE, Compromiso SST y Seguridad Vial para firmar desde el portal" aria-label="Habilitar Doc. SST">🦺</button>
            </div>
          </div>
        </div>
        <style>
          .portal-ico { display:inline-flex; align-items:center; justify-content:center; min-width:36px; height:36px; padding:0 8px; border-radius:10px; border:1px solid transparent; font-size:15px; font-weight:700; cursor:pointer; text-decoration:none; transition:transform .15s, box-shadow .15s; }
          .portal-ico:hover { transform:translateY(-1px); box-shadow:0 4px 10px rgba(15,23,42,.15); }
          .portal-ico:disabled { opacity:.6; cursor:wait; }
          .portal-ico-suave { background:#eff6ff; color:#1d4ed8; border-color:#bfdbfe; }
          .portal-ico-sst { background:#ecfdf5; color:#047857; border-color:#a7f3d0; }
          html[data-theme="oscuro"] .portal-ico-suave { background:rgba(59,130,246,.18); color:#93c5fd; border-color:rgba(147,197,253,.35); }
          html[data-theme="oscuro"] .portal-ico-sst { background:rgba(16,185,129,.18); color:#6ee7b7; border-color:rgba(110,231,183,.35); }
          .portal-ico #txtCopiar, .portal-ico #txtCorreo { font-size:12px; white-space:nowrap; }
        </style>
      </div>

      <div class="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <form action="/seleccion/upload-multiple?usuario=${usuario}" method="POST" enctype="multipart/form-data"
          class="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden h-fit">
          <input type="hidden" name="id_aspirante" value="${uuid}">
          <input type="hidden" name="origen" value="admin">
          <div class="p-4 bg-blue-600 text-white font-bold text-xs tracking-widest uppercase text-center">1. Documentos del Aspirante</div>
          <div class="p-2">
            ${docsAsp.map(doc => {
              const id = doc.id;
              const d = mapa[id];
              const esHv = id === ID_HOJA_VIDA;
              const nombreDoc = doc.nombre;
              // En la Hoja de Vida, la del sistema siempre existe; lo que se carga aquí es la versión del aspirante
              const tieneArchivoPropio = esHv ? !!(d && d.rutaPropia) : !!d;
              const aprobado = d?.estado === 'Aprobado';
              return `
              <div class="p-3 border-b border-slate-100 last:border-0 ${aprobado ? 'bg-green-50/60' : ''}">
                <div class="flex justify-between items-center ${!tieneArchivoPropio && !bloqueado ? 'mb-2' : ''}">
                  <div class="flex items-center gap-1.5 flex-1 pr-2">
                    ${d && !aprobado ? `<input type="checkbox" class="doc-check w-4 h-4 rounded text-blue-600" value="${id}">` : ''}
                    <span class="text-[11px] font-bold text-slate-700 uppercase">${nombreDoc}</span>
                    ${doc.prefijo ? `<span class="text-[9px] text-slate-400 font-mono font-bold">(${doc.prefijo})</span>` : ''}
                  </div>
                  <div class="flex gap-2 items-center shrink-0">
                    ${d && !(esHv && d.rutaPropia === d.path) ? `<a href="https://storage.googleapis.com/${BUCKET_ASPIRANTES}/${d.path}?v=${Date.now()}" target="_blank" class="text-[10px] font-bold text-blue-600 hover:underline">VER</a>` : ''}
                    ${esHv && d && d.rutaPropia ? `<a href="https://storage.googleapis.com/${BUCKET_ASPIRANTES}/${d.rutaPropia}?v=${Date.now()}" target="_blank" class="text-[10px] font-bold text-indigo-600 hover:underline" title="Versión que subió el aspirante">VER VERSIÓN ASPIRANTE</a>` : ''}
                    ${aprobado ? '<span class="text-[9px] font-black text-green-700 bg-green-100 px-2 py-0.5 rounded-md uppercase">✓ Aprobado</span>' : ''}
                    ${d && !aprobado && !bloqueado && !esHv ? `<button type="button" onclick="eliminar(${id}, '${jsAttr(nombreDoc)}')" class="text-[10px] text-red-400 italic font-bold hover:text-red-600">BORRAR</button>` : ''}
                    ${!d ? '<span class="text-[10px] text-amber-600 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-md font-bold italic">Pendiente</span>' : ''}
                  </div>
                </div>
                ${!tieneArchivoPropio && !bloqueado ? `
                  <div class="relative border-2 border-dashed border-slate-200 rounded-lg p-2 hover:border-blue-400 transition-colors bg-slate-50">
                    <input type="file" name="file_${id}" accept=".pdf,.jpg,.jpeg,.png"
                           onchange="this.parentElement.querySelector('.file-name').innerText = this.files[0].name; this.parentElement.classList.add('bg-blue-50', 'border-blue-400')"
                           class="absolute inset-0 w-full h-full opacity-0 cursor-pointer">
                    <p class="text-[9px] text-center text-slate-400 file-name">${esHv ? 'Opcional: arrastra o haz clic para subir la versión del aspirante' : 'Arrastra o haz clic para subir el documento'}</p>
                  </div>
                ` : ''}
              </div>`;
            }).join('')}
          </div>
          <div class="p-4 space-y-2">
            ${!bloqueado ? `<button type="submit" class="w-full bg-blue-600 text-white py-3 rounded-2xl font-bold text-xs hover:bg-blue-700 transition-all shadow-md">CARGAR DOCUMENTOS DEL ASPIRANTE</button>` : ''}
            <button type="button" onclick="aprobarMasivo()" class="w-full bg-green-600 text-white py-3 rounded-xl text-[10px] font-black uppercase hover:bg-green-700 shadow-md">Aprobar Seleccionados</button>
          </div>
        </form>

        <form action="/seleccion/upload-multiple?usuario=${usuario}" method="POST" enctype="multipart/form-data" 
          class="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden h-fit">
          <input type="hidden" name="id_aspirante" value="${uuid}">
          <input type="hidden" name="origen" value="admin">
          <div class="p-4 bg-orange-500 text-white font-bold text-xs tracking-widest uppercase text-center">2. Documentos Técnicos</div>
          <div class="p-2">${docsTec.map(renderFilaSeleccion).join('')}</div>
          <div class="p-4">
            <button type="submit" class="w-full bg-orange-500 text-white py-3 rounded-2xl font-bold text-xs hover:bg-orange-600 transition-all shadow-md">
              CARGAR SECCIÓN TÉCNICA
            </button>
          </div>
        </form>

        <form action="/seleccion/upload-multiple?usuario=${usuario}" method="POST" enctype="multipart/form-data" 
          class="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden">
          <input type="hidden" name="id_aspirante" value="${uuid}">
          <input type="hidden" name="origen" value="admin">
          <div class="p-4 bg-purple-600 text-white font-bold text-xs tracking-widest uppercase flex items-center justify-between">
            <span>3. Documentos para Firmas</span>
            <span class="text-[10px] bg-purple-800 text-purple-100 font-extrabold px-2.5 py-0.5 rounded-full">
              ${totalFirmados} / ${docsFir.length} firmados
            </span>
          </div>
          <div class="p-2 h-[450px] overflow-y-auto">${docsFir.map(renderFilaSeleccion).join('')}</div>
          <div class="p-4 bg-white border-t border-slate-100">
            <button type="submit" class="w-full bg-purple-600 text-white py-3 rounded-2xl font-bold text-xs hover:bg-purple-700 transition-all shadow-md">
              CARGAR SECCIÓN FIRMAS (MANUAL)
            </button>
          </div>
        </form>
      </div>

      <!-- 4. Documentos SST habilitados desde aquí o desde Cloud-Docs (public/js/doc-sst-habilitar.js) -->
      <div id="cardDocSst" style="display:none;margin-top:24px;background:#fff;border:1px solid #e2e8f0;border-radius:24px;overflow:hidden;box-shadow:0 1px 2px rgba(0,0,0,.05)">
        <div style="padding:16px;background:#059669;color:#fff;font-weight:700;font-size:12px;letter-spacing:.1em;text-transform:uppercase;display:flex;align-items:center;justify-content:space-between;gap:8px">
          <span>4. Documentos SST</span>
          <span id="docSstConteo" style="font-size:10px;background:#047857;color:#d1fae5;font-weight:800;padding:2px 10px;border-radius:999px"></span>
        </div>
        <div id="docSstLista" style="padding:8px"></div>
      </div>

      <div class="mt-12 text-center pb-20">
        ${asp.reingreso && (asp.reingreso.pendiente || asp.reingreso.noApto) ? '' : asp.reingreso && asp.reingreso.requiereAval ? `
        <button onclick="prepararEnvio('${asp.IdRequisicion}')" class="text-white px-16 py-6 rounded-3xl font-black text-xl shadow-2xl hover:scale-105 active:scale-95 transition-all" style="background:#b45309">
          ⚖️ ENVIAR A JURÍDICA PARA APROBACIÓN
        </button>
        <p class="text-xs text-slate-500 mt-3">Es un reingreso: pasará a la Sociodemográfica cuando Jurídica lo marque como Apto.</p>
        ` : `
        <button onclick="prepararEnvio('${asp.IdRequisicion}')" class="bg-slate-800 text-white px-16 py-6 rounded-3xl font-black text-xl shadow-2xl hover:scale-105 active:scale-95 transition-all">
          FINALIZAR Y ENVIAR A SOCIODEMOGRÁFICA
        </button>`}
      </div>
    </div>

    <script src="/js/doc-sst-habilitar.js?v=20261222g"></script>
    <script>
      // Habilitar Doc. SST: el botón solo sale a los roles del parámetro sst / General
      const ID_ASPIRANTE_SST = ${JSON.stringify(uuid)};
      const USUARIO_SST = ${JSON.stringify(usuario || '')};
      function pintarDocSst(estado) {
        const habilitados = (estado.opciones || []).filter(o => o.estado);
        document.getElementById('btnDocSst').style.display = estado.puede ? 'inline-flex' : 'none';
        document.getElementById('cardDocSst').style.display = (estado.puede || habilitados.length) ? '' : 'none';
        document.getElementById('docSstConteo').textContent = habilitados.length
          ? habilitados.filter(o => o.estado === 'firmado').length + ' / ' + habilitados.length + ' firmados' : 'Sin habilitar';
        document.getElementById('docSstLista').innerHTML = DocSst.htmlLista(estado);
      }
      function abrirDocSst() {
        DocSst.abrir({ idAspirante: ID_ASPIRANTE_SST, usuario: USUARIO_SST, onCambio: pintarDocSst });
      }
      DocSst.consultar(ID_ASPIRANTE_SST, USUARIO_SST).then(pintarDocSst).catch(err => console.warn('[Doc. SST]', err.message));
    </script>

    <div id="modalContratacion" class="hidden fixed inset-0 bg-slate-900/80 backdrop-blur-sm flex items-center justify-center p-4 z-50">
      <div class="bg-white rounded-3xl p-8 max-w-md w-full shadow-2xl">
        <h3 class="text-xl font-black text-slate-800 mb-6 italic uppercase tracking-tighter border-b-2 border-slate-100 pb-2">Datos de Vinculación</h3>
        <form id="formFinal" action="/seleccion/finalizar-contratacion?usuario=${usuario}" method="POST">
          <input type="hidden" name="id_aspirante" value="${uuid}">
          <input type="hidden" name="confirmar_rechazados" id="confirmarRechazados" value="">
          <div class="mb-4">
            <label class="block text-xs font-bold text-slate-500 uppercase mb-1 tracking-widest">Regional</label>
            <select id="selectRegional" name="regional" required class="w-full border-2 border-slate-100 rounded-xl p-3 focus:border-blue-500 outline-none bg-slate-50 font-bold text-slate-700">
              <option value="">Seleccione Regional</option>
            </select>
          </div>
          <div class="mb-4">
            <label class="block text-xs font-bold text-slate-500 uppercase mb-1 tracking-widest">Operación</label>
            <select id="selectOperacion" name="operacion" required class="w-full border-2 border-slate-100 rounded-xl p-3 focus:border-blue-500 outline-none bg-slate-50 font-bold text-slate-700">
              <option value="">Seleccione Operación</option>
            </select>
          </div>
          <div class="mb-6">
            <label class="block text-xs font-bold text-slate-500 uppercase mb-1 tracking-widest">Fecha de Ingreso</label>
            <input type="date" name="fecha_ingreso" required class="w-full border-2 border-slate-100 rounded-xl p-3 focus:border-blue-500 outline-none font-bold text-slate-700 bg-slate-50">
          </div>
          <div class="mb-6">
            <label for="salarioContratacion" class="block text-xs font-bold text-slate-500 uppercase mb-1 tracking-widest">Salario Base ($)</label>
            <input type="number" id="salarioContratacion" name="salario" min="0" max="2147483647" step="1" class="w-full border-2 border-slate-100 rounded-xl p-3 focus:border-blue-500 outline-none font-bold text-slate-700 bg-slate-50">
          </div>
          <div class="flex space-x-3">
            <button type="button" onclick="document.getElementById('modalContratacion').classList.add('hidden')" class="flex-1 text-slate-400 font-bold hover:text-slate-600">CANCELAR</button>
            <button type="submit" id="btnConfirmar" class="flex-1 bg-blue-600 text-white py-4 rounded-xl font-black uppercase shadow-lg hover:bg-blue-700 transition-all">
              CONFIRMAR
            </button>
          </div>
        </form>
      </div>
    </div>

    <script>
      const regionalSugerida = ${JSON.stringify(asp.regionalSugerida || '')};
      const operacionSugerida = ${JSON.stringify(asp.operacionSugerida || '')};
      const tieneRequisicion = ${!!(asp.IdRequisicion && String(asp.IdRequisicion).trim())};
      async function vincularRequisicion() {
        const idReq = document.getElementById('selectRequisicionAspirante').value;
        const btn = document.getElementById('btnVincularReq');
        const orig = btn.innerHTML;
        btn.innerHTML = '<span>⏳</span> Guardando...';
        btn.disabled = true;

        try {
          const res = await fetch('/seleccion/vincular-requisicion?usuario=${usuario}', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id_aspirante: '${uuid}',
              id_requisicion: idReq
            })
          });
          const data = await res.json();
          if (data.ok) {
            btn.innerHTML = '<span>✓</span> ¡Guardado!';
            window.location.reload();
          } else {
            alert('Error al vincular requisición: ' + (data.error || 'Error desconocido'));
            btn.innerHTML = orig;
            btn.disabled = false;
          }
        } catch (e) {
          alert('Error de conexión al vincular: ' + e.message);
          btn.innerHTML = orig;
          btn.disabled = false;
        }
      }

      async function desvincularRequisicion() {
        if (!confirm('¿Deseas desvincular la requisición de este aspirante?')) return;
        document.getElementById('selectRequisicionAspirante').value = '';
        await vincularRequisicion();
      }

      const portalUrl = window.location.origin + '/seleccion/portal/${uuid}';

      function copiarVinculoPortal() {
        navigator.clipboard.writeText(portalUrl).then(() => {
          const txt = document.getElementById('txtCopiar');
          const original = txt.innerText;
          txt.innerText = '¡Vínculo Copiado! ✓';
          setTimeout(() => { txt.innerText = original; }, 2500);
        }).catch(err => {
          prompt('Copia este enlace para el aspirante:', portalUrl);
        });
      }

      function enviarWhatsAppPortal() {
        let tel = (document.getElementById('inputTelefono').value || '').trim();
        if (!tel) {
          alert('Por favor digita primero el número de teléfono del aspirante.');
          document.getElementById('inputTelefono').focus();
          return;
        }
        tel = tel.replace(/\D/g, '');
        if (tel.length === 10 && tel.startsWith('3')) {
          tel = '57' + tel;
        }
        const nombreAsp = ${JSON.stringify(asp.nombreCompleto || 'Aspirante')};
        const mensaje = 'Hola ' + nombreAsp + ', te saludamos de LOG&SER S.A.S. Para continuar con tu proceso de selección y contratación, por favor ingresa a tu portal personal en el siguiente enlace: ' + portalUrl;
        window.open('https://wa.me/' + tel + '?text=' + encodeURIComponent(mensaje), '_blank');
      }

      async function guardarContacto() {
        const tel = (document.getElementById('inputTelefono').value || '').trim();
        const cor = (document.getElementById('inputCorreo').value || '').trim();
        const btn = document.getElementById('btnGuardarContacto');
        const originalText = btn.innerHTML;
        btn.innerHTML = '<span>⏳</span> Guardando...';
        btn.disabled = true;

        try {
          const res = await fetch('/seleccion/actualizar-contacto', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id_aspirante: '${uuid}',
              telefono: tel,
              correo_electronico: cor
            })
          });
          const data = await res.json();
          if (data.ok) {
            btn.innerHTML = '<span>✓</span> ¡Guardado!';
            setTimeout(() => { btn.innerHTML = originalText; btn.disabled = false; }, 2000);
          } else {
            alert('Error al guardar contacto: ' + (data.error || 'Error desconocido'));
            btn.innerHTML = originalText;
            btn.disabled = false;
          }
        } catch (e) {
          alert('Error de red al guardar: ' + e.message);
          btn.innerHTML = originalText;
          btn.disabled = false;
        }
      }

      async function enviarCorreoPortal() {
        const cor = (document.getElementById('inputCorreo').value || '').trim();
        if (!cor) {
          alert('Por favor digita primero el correo electrónico del aspirante.');
          document.getElementById('inputCorreo').focus();
          return;
        }

        if (!confirm('¿Deseas enviar el correo con el enlace del portal a: ' + cor + '?')) {
          return;
        }

        const btn = document.getElementById('btnEnviarCorreo');
        const txt = document.getElementById('txtCorreo');
        const origText = txt.innerText;
        txt.innerText = 'Enviando...';
        btn.disabled = true;

        try {
          const res = await fetch('/seleccion/enviar-correo-portal', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id_aspirante: '${uuid}',
              correo: cor,
              usuario: ${JSON.stringify(String(usuario || ''))}
            })
          });
          const data = await res.json();
          if (data.ok) {
            alert('✓ ' + data.mensaje);
          } else {
            alert('Error al enviar correo: ' + (data.error || 'Error desconocido'));
          }
        } catch (e) {
          alert('Error de conexión al enviar correo: ' + e.message);
        } finally {
          txt.innerText = origText;
          btn.disabled = false;
        }
      }

      function eliminar(id, nombre) {
        if(confirm('¿Deseas eliminar permanentemente el documento: ' + nombre + '?')) {
          const f = document.createElement('form'); f.method='POST'; f.action='/seleccion/delete-doc-admin?usuario=${usuario}';
          f.innerHTML = '<input type="hidden" name="id_aspirante" value="${uuid}"><input type="hidden" name="id_config_doc" value="'+id+'">';
          document.body.appendChild(f); f.submit();
        }
      }

      function aprobarMasivo() {
        const sel = Array.from(document.querySelectorAll('.doc-check:checked')).map(cb => cb.value);
        if (sel.length === 0) return alert('Por favor, selecciona al menos un documento para aprobar.');
        const f = document.createElement('form'); f.method='POST'; f.action='/seleccion/aprobar-masivo?usuario=${usuario}';
        f.innerHTML = '<input type="hidden" name="id_aspirante" value="${uuid}"><input type="hidden" name="ids_docs" value=\\''+JSON.stringify(sel)+'\\'>';
        document.body.appendChild(f); f.submit();
      }

      async function prepararEnvio(idRequisicion) {
        if (!idRequisicion || idRequisicion === 'null' || idRequisicion === '') {
          alert('ERROR: Esta hoja de vida no está vinculada a ninguna requisición activa.');
          return;
        }
        const rechazados = ${JSON.stringify(docsRechazados).replace(/</g, '\\u003c')};
        if (rechazados.length) {
          const ok = confirm('ATENCIÓN: hay ' + rechazados.length + ' documento(s) RECHAZADO(S):\\n\\n• ' + rechazados.join('\\n• ') +
            '\\n\\nLos documentos rechazados NO pasarán a la Sociodemográfica (documentos del trabajador). Lo ideal es corregirlos antes de finalizar.' +
            '\\n\\n¿Deseas finalizar de todas formas?');
          if (!ok) return;
          document.getElementById('confirmarRechazados').value = '1';
        }
        const esReingresoJuridica = ${!!(asp.reingreso && asp.reingreso.requiereAval)};
        const preguntaEnvio = esReingresoJuridica
          ? 'Esta persona es un REINGRESO: Jurídica debe avalarla.\\n\\nSe enviará a Jurídica para aprobación con los datos de vinculación que indiques. Cuando la marque como Apto pasará a la Sociodemográfica. ¿Continuar?'
          : '¿Confirmas que deseas enviar los datos a la Sociodemográfica? Esta acción bloqueará ediciones posteriores.';
        if(confirm(preguntaEnvio)) {
          try {
            const respuesta = await fetch('/seleccion/api/salario-contratacion/' + encodeURIComponent(${JSON.stringify(uuid)}), { cache: 'no-store' });
            const datos = await respuesta.json();
            if (!respuesta.ok) throw new Error(datos.error || 'No se pudo consultar el salario.');
            document.getElementById('salarioContratacion').value = datos.salario == null ? '' : datos.salario;
            document.getElementById('modalContratacion').classList.remove('hidden');
          } catch (error) {
            console.error('Error consultando salario de contratación:', error);
            alert('No se pudo preparar el envío: ' + error.message);
          }
        }
      }

      async function cargarOperaciones(regional) {
        const selOp = document.getElementById('selectOperacion');
        selOp.innerHTML = '<option value="">Cargando...</option>';
        if (!regional) return selOp.innerHTML = '<option value="">Seleccione Operación</option>';

        try {
          const data = await fetch('/seleccion/api/operaciones/' + encodeURIComponent(regional)).then(r => r.json());
          selOp.innerHTML = '<option value="">Seleccione Operación</option>';
          data.forEach(op => selOp.add(new Option(op, op)));
          if (operacionSugerida) selOp.value = operacionSugerida;
        } catch(e) { selOp.innerHTML = '<option value="">Error al cargar</option>'; }
      }

      fetch('/seleccion/api/regionales')
        .then(r => r.json())
        .then(async (data) => {
          const selReg = document.getElementById('selectRegional');
          data.forEach(reg => selReg.add(new Option(reg, reg)));
          if (regionalSugerida) {
            selReg.value = regionalSugerida;
            await cargarOperaciones(regionalSugerida);
          }
        });

      function cambiarEstado(nuevoEstado) {
        if (nuevoEstado === 'En proceso' && !tieneRequisicion) {
          alert('⚠️ No es posible habilitar la fase de firmas: el aspirante debe tener una Requisición vinculada.');
          return;
        }
        const msg = nuevoEstado === 'En proceso' && ${asp.estadoProceso === 'bloqueado' ? 'true' : 'false'}
          ? '¿Deseas desbloquear al aspirante y pasarlo a "En proceso"? Verifica antes que su documento de identidad sea correcto. El aspirante podrá firmar los ' + ${docsFir.length} + ' documentos en su portal.'
          : nuevoEstado === 'En proceso'
          ? '¿Deseas activar la fase de firmas? El aspirante podrá ver y firmar digitalmente los ' + ${docsFir.length} + ' documentos en su portal.'
          : '¿Deseas regresar el aspirante al estado Registro?';
        if (confirm(msg)) {
          const f = document.createElement('form'); f.method='POST'; f.action='/seleccion/cambiar-estado-proceso?usuario=${usuario}';
          f.innerHTML = '<input type="hidden" name="id_aspirante" value="${uuid}"><input type="hidden" name="nuevo_estado" value="'+nuevoEstado+'">';
          document.body.appendChild(f); f.submit();
        }
      }

      document.getElementById('formFinal').onsubmit = function() {
        const btn = document.getElementById('btnConfirmar');
        btn.innerText = 'PROCESANDO...';
        btn.disabled = true;
        btn.classList.add('opacity-50');
      };
    </script>
    ${scriptFeedback}
  </body>
  </html>`;
}

module.exports = router;
module.exports.ejecutarContratacion = ejecutarContratacion;
module.exports.guardarArchivoAspirante = guardarArchivo;
