const path = require('path');
const { Storage } = require('@google-cloud/storage');

const storage = process.env.GCS_KEYFILE
  ? new Storage({ keyFilename: path.resolve(process.env.GCS_KEYFILE) })
  : new Storage();

const BUCKET_FIRMAS   = process.env.BUCKET_FIRMAS   || 'firmas-images';
const BUCKET_PDFS     = process.env.BUCKET_PDFS     || 'talenthub_central';
const BUCKET_RECURSOS = process.env.BUCKET_RECURSOS || 'logyser-recursos-corporativos';

function archivosMasRecientesPrimero(files) {
  return files
    .filter(f => f.name.endsWith('.png'))
    .sort((a, b) => {
      const ta = new Date(a.metadata?.timeCreated || 0).getTime();
      const tb = new Date(b.metadata?.timeCreated || 0).getTime();
      return tb - ta;
    });
}

async function obtenerFirmaBase64Reciente(identificacion) {
  const bucket = storage.bucket(BUCKET_FIRMAS);
  const [files] = await bucket.getFiles({ prefix: `${identificacion}/` });
  const ordenados = archivosMasRecientesPrimero(files);
  if (!ordenados.length) return null;
  const [buffer] = await ordenados[0].download();
  return `data:image/png;base64,${buffer.toString('base64')}`;
}

async function obtenerUrlFirmaReciente(identificacion) {
  const bucket = storage.bucket(BUCKET_FIRMAS);
  const [files] = await bucket.getFiles({ prefix: `${identificacion}/` });
  const ordenados = archivosMasRecientesPrimero(files);
  if (!ordenados.length) return null;
  return `https://storage.googleapis.com/${BUCKET_FIRMAS}/${ordenados[0].name}`;
}

async function subirFirma(identificacion, bufferPng) {
  const timestamp = Date.now();
  const nombre = `${identificacion}/firma_${timestamp}.png`;
  const file = storage.bucket(BUCKET_FIRMAS).file(nombre);
  await file.save(bufferPng, { contentType: 'image/png' });
  return `https://storage.googleapis.com/${BUCKET_FIRMAS}/${nombre}`;
}

// Firma del cliente/conductor capturada en la vista pública de un servicio
// (BASE_URL/servicio/:idServicio). Mantiene la misma ruta que ya usan las firmas
// históricas guardadas por el servicio recibo-recaudo (credito_<id>/firma_<id>.png)
// para no romper los enlaces ya persistidos en Dynamic_Servicios.Firma_Recibido.
async function subirFirmaServicio(idServicio, bufferPng) {
  const nombre = `credito_${idServicio}/firma_${idServicio}.png`;
  const file = storage.bucket(BUCKET_FIRMAS).file(nombre);
  await file.save(bufferPng, { contentType: 'image/png', resumable: false });
  return `https://storage.googleapis.com/${BUCKET_FIRMAS}/${nombre}`;
}

// Documento de traslado: un archivo por traslado, así que regenerarlo lo reemplaza sin cambiar la
// URL (sin caché, para que se vea de inmediato). El metadato fechaFirma guarda cuándo se firmó o se
// generó por primera vez, y el PDF regenerado conserva esa fecha.
async function subirPDF(identificacion, idTraslado, bufferPdf, fechaFirma = new Date()) {
  const nombre = `${identificacion}/${identificacion}.TRAS.${idTraslado}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, {
    contentType: 'application/pdf',
    metadata: { cacheControl: CACHE_DOC_REGENERABLE, metadata: { fechaFirma: fechaFirma.toISOString() } },
  });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

// Fecha de firma del documento de traslado guardado (metadato fechaFirma o, en los documentos
// anteriores a ese metadato, la fecha en que se creó el archivo). null si no existe.
async function fechaFirmaPDFTraslado(identificacion, idTraslado) {
  try {
    const [m] = await storage.bucket(BUCKET_PDFS).file(`${identificacion}/${identificacion}.TRAS.${idTraslado}.pdf`).getMetadata();
    const f = new Date(m.metadata?.fechaFirma || m.timeCreated);
    return isNaN(f) ? null : f;
  } catch {
    return null;
  }
}

async function subirPDFRetiro(identificacion, tipo, bufferPdf) {
  const timestamp = Date.now();
  const nombre = `${identificacion}/${identificacion}.RET.${tipo}.${timestamp}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

// Documentos de retiro que se regeneran en el mismo archivo (al corregir la Fecha de Retiro
// o con el botón "Regenerar documentos"): sin caché, para que la URL pública muestre de
// inmediato la versión nueva y no la anterior durante una hora.
const CACHE_DOC_REGENERABLE = 'no-cache, max-age=0';

async function subirPDFAceptacionRenuncia(identificacion, idVinculacion, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.AR.${idVinculacion}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf', metadata: { cacheControl: CACHE_DOC_REGENERABLE } });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirPDFExamenEgreso(identificacion, idVinculacion, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.EMOE.${idVinculacion}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf', metadata: { cacheControl: CACHE_DOC_REGENERABLE } });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

// Carta de Renuncia (55) y Evaluación de Desempeño (56): documentos cargados
// manualmente desde formretiro. El prefijo se resuelve dinámicamente desde
// Config_Doc_Trabajador (ver services/configRetiro.js) y el nombre lleva
// fecha/hora de carga (Bogotá) en vez del idVinculacion.
function resolverUrlDocumento(doc, url, identificacion) {
  if (url && typeof url === 'string' && (url.startsWith('http://') || url.startsWith('https://'))) {
    return url;
  }
  if (doc && typeof doc === 'string') {
    if (doc.startsWith('http://') || doc.startsWith('https://')) {
      return doc;
    }
    const cleanDoc = doc.replace(/^\/+/, '');
    if (identificacion && cleanDoc.startsWith(`${identificacion}/`)) {
      return `https://storage.googleapis.com/${BUCKET_PDFS}/${cleanDoc}`;
    }
    return `https://storage.googleapis.com/${BUCKET_PDFS}/${identificacion ? identificacion + '/' : ''}${cleanDoc}`;
  }
  return null;
}

async function subirDocumentoRetiro(identificacion, prefijo, bufferPdf) {
  const ahora = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota' }));
  const yy  = String(ahora.getFullYear()).slice(-2);
  const mm  = String(ahora.getMonth() + 1).padStart(2, '0');
  const dd  = String(ahora.getDate()).padStart(2, '0');
  const hh  = String(ahora.getHours()).padStart(2, '0');
  const min = String(ahora.getMinutes()).padStart(2, '0');
  const ss  = String(ahora.getSeconds()).padStart(2, '0');
  const timestamp = `${yy}${mm}${dd}${hh}${min}${ss}`;
  const nombre = `${identificacion}/${identificacion}.${prefijo}.${timestamp}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirPDFCesantias(identificacion, idVinculacion, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.CRS.${idVinculacion}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf', metadata: { cacheControl: CACHE_DOC_REGENERABLE } });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirPDFPazYSalvo(identificacion, idVinculacion, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.PZ.${idVinculacion}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf', metadata: { cacheControl: CACHE_DOC_REGENERABLE } });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirPDFCertificadoRetiro(identificacion, idVinculacion, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.CT.${idVinculacion}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf', metadata: { cacheControl: CACHE_DOC_REGENERABLE } });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirPDFEvaluacionRetiro(identificacion, idVinculacion, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.EVR.${idVinculacion}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf', metadata: { cacheControl: CACHE_DOC_REGENERABLE } });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

// Informe Disciplinario (Nómina): un archivo por informe en la carpeta del trabajador; regenerarlo
// lo reemplaza sin cambiar la URL.
async function subirPDFInformeDisciplinario(identificacion, idInforme, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.PDIS.${idInforme}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf', metadata: { cacheControl: CACHE_DOC_REGENERABLE } });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

// ARO (SST): un archivo por registro en la carpeta del trabajador; regenerarlo lo reemplaza sin cambiar la URL.
async function subirPDFARO(identificacion, idAro, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.ARO.${idAro}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf', metadata: { cacheControl: CACHE_DOC_REGENERABLE } });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

// PESV (SST): un archivo por declaración en la carpeta del trabajador; regenerarlo lo reemplaza sin cambiar la URL.
async function subirPDFPESV(identificacion, idPesv, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.PESV.${idPesv}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf', metadata: { cacheControl: CACHE_DOC_REGENERABLE } });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

// EVIN (SST): un archivo por evaluación en la carpeta del trabajador; regenerarlo lo reemplaza sin cambiar la URL.
async function subirPDFEVIN(identificacion, idEvin, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.EVIN.${idEvin}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf', metadata: { cacheControl: CACHE_DOC_REGENERABLE } });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

// INGE (SST): un archivo por comprobante en la carpeta del trabajador; regenerarlo lo reemplaza sin cambiar la URL.
async function subirPDFINGE(identificacion, idInge, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.INGE.${idInge}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf', metadata: { cacheControl: CACHE_DOC_REGENERABLE } });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

// Fotos de evidencia del Informe Disciplinario
async function subirEvidenciaInformeDisciplinario(idInforme, filename, buffer, contentType) {
  const nombre = `informes_disciplinarios/${idInforme}/evidencias/${filename}`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(buffer, { contentType: contentType || 'image/jpeg' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

// Informe de averías (Contabilidad): PDF como documento general (talenthub_central/general/AVERIA.<radicado>.pdf).
// Regenerarlo lo reemplaza sin cambiar la URL.
async function subirPDFInformeAverias(radicado, bufferPdf) {
  const nombre = `general/AVERIA.${radicado}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf', metadata: { cacheControl: CACHE_DOC_REGENERABLE } });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirFacturaInformeAverias(idAveria, filename, buffer, contentType) {
  const nombre = `averias/${idAveria}/factura/${filename}`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(buffer, { contentType: contentType || 'application/pdf' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirEvidenciaInformeAverias(idAveria, filename, buffer, contentType) {
  const nombre = `averias/${idAveria}/evidencias/${filename}`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(buffer, { contentType: contentType || 'image/jpeg' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirPDFAstAsistencia(identificacion, formattedDate, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.ACTASI.${formattedDate}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirPDFGeneralAsistencia(idAsistencia, formattedDate, bufferPdf) {
  const nombre = `asistencias/asistencia_${idAsistencia}_${formattedDate}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

// Firma guardada en el bucket de firmas, a partir de su URL pública → data URL (base64).
// Solo acepta objetos del bucket de firmas.
// Descarga un archivo del bucket de documentos (talenthub_central) a partir de su URL pública.
// Lo usa el aviso del informe de averías para adjuntar los PDF.
async function descargarArchivoDocumentosPorUrl(url) {
  const parsed = new URL(String(url || ''));
  const partes = parsed.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (parsed.hostname !== 'storage.googleapis.com' || partes[0] !== BUCKET_PDFS || partes.length < 2) {
    throw new Error('El archivo no pertenece al bucket de documentos.');
  }
  const [buffer] = await storage.bucket(BUCKET_PDFS).file(partes.slice(1).join('/')).download();
  return buffer;
}

async function descargarFirmaBase64PorUrl(url) {
  const parsed = new URL(String(url || ''));
  const partes = parsed.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (parsed.hostname !== 'storage.googleapis.com' || partes[0] !== BUCKET_FIRMAS || partes.length < 2) {
    throw new Error('La firma no pertenece al bucket de firmas.');
  }
  const [buffer] = await storage.bucket(BUCKET_FIRMAS).file(partes.slice(1).join('/')).download();
  return `data:image/png;base64,${buffer.toString('base64')}`;
}

// Registro de Asistencia (SST > Participación): talenthub_central/general/REGASIS.{id}.{timestamp}.pdf
async function subirPDFRegistroAsistencia(idAsistencia, bufferPdf) {
  const nombre = `general/REGASIS.${idAsistencia}.${Date.now()}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirPDFPruebaConsumo(identificacion, formattedDate, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.CPC.${formattedDate}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirPDFDescuentoNomina(identificacion, formattedDate, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.DCTO.${formattedDate}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function eliminarPDFDescuentoNomina(url, identificacion) {
  if (!url || !identificacion) return false;

  const parsed = new URL(url);
  const partes = parsed.pathname.split('/').filter(Boolean).map(decodeURIComponent);
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'storage.googleapis.com' || parsed.search || parsed.hash) {
    throw new Error('La URL del PDF de descuento no pertenece a Cloud Storage.');
  }
  if (partes.length !== 3 || partes[0] !== BUCKET_PDFS || partes[1] !== String(identificacion)) {
    throw new Error('El PDF no pertenece al trabajador o bucket esperado.');
  }
  if (!partes[2].startsWith(`${identificacion}.DCTO.`) || !partes[2].endsWith('.pdf')) {
    throw new Error('El objeto no coincide con el patrón de PDF DCTO.');
  }

  await storage.bucket(BUCKET_PDFS).file(partes.slice(1).join('/')).delete({ ignoreNotFound: true });
  return true;
}

async function subirPDFCompromisoSST(identificacion, formattedDate, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.CSST.${formattedDate}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirPDFEvaluacionSST(identificacion, formattedDate, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.EVSST.${formattedDate}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirPDFCapacitacionSST(identificacion, formattedDate, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.CAPSST.${formattedDate}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirEvidenciaAsistencia(idAsistencia, filename, buffer, contentType) {
  const nombre = `asistencias/${idAsistencia}/evidencias/${filename}`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(buffer, { contentType: contentType || 'image/jpeg' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirDocMovilidadTrabajador(identificacion, tipoConTs, buffer, contentType) {
  const nombre = `${identificacion}/${identificacion}.OTROS.${tipoConTs}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(buffer, { contentType: contentType || 'application/pdf' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirDocMovilidadExterno(identificacion, filename, buffer, contentType) {
  const nombre = `movilidad/${identificacion}/${filename}`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(buffer, { contentType: contentType || 'application/pdf' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirCertificadoBancario(identificacion, formattedDate, buffer, originalName) {
  const ext = path.extname(originalName) || '.pdf';
  const nombre = `${identificacion}/${identificacion}.CB.${formattedDate}${ext}`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  let contentType = 'application/pdf';
  if (ext.toLowerCase() === '.png') contentType = 'image/png';
  else if (ext.toLowerCase() === '.jpg' || ext.toLowerCase() === '.jpeg') contentType = 'image/jpeg';
  
  await file.save(buffer, { contentType });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirPDFActa(identificacion, prefijo, idActa, bufferPdf) {
  const nombre = `${identificacion}/${identificacion}.${prefijo}.${idActa}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  // Sin caché: el PDF de un acta puede reemplazarse (p. ej. al firmarse un acta "sin firma")
  // y la URL pública debe mostrar de inmediato la versión nueva.
  await file.save(bufferPdf, { contentType: 'application/pdf', metadata: { cacheControl: 'no-cache, max-age=0' } });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirEvidenciaActa(idActa, buffer, originalName, contentType) {
  const ext = path.extname(originalName || '') || '.jpg';
  const nombre = `actas-evidencias/${idActa}${ext}`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(buffer, { contentType: contentType || 'image/jpeg' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirPDFConfirmacionInventario(nombreArchivo, bufferPdf) {
  const nombre = `general/${nombreArchivo}`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirSoporteGasto(idperiodo, quincena, año, tipoGasto, tipoIdentificacion, numeroIdentificacion, base64Data) {
  const matches = base64Data.match(/^data:([a-zA-Z0-9]+\/[a-zA-Z0-9-.+]+);base64,(.+)$/);
  if (!matches) {
    throw new Error('Formato de base64 inválido.');
  }

  const contentType = matches[1];
  const base64Content = matches[2];
  const buffer = Buffer.from(base64Content, 'base64');

  let ext = '.bin';
  if (contentType === 'application/pdf') ext = '.pdf';
  else if (contentType === 'image/png') ext = '.png';
  else if (contentType === 'image/jpeg' || contentType === 'image/jpg') ext = '.jpg';
  else if (contentType === 'image/webp') ext = '.webp';

  const now = new Date();
  const YYYY = now.getFullYear();
  const MM = String(now.getMonth() + 1).padStart(2, '0');
  const DD = String(now.getDate()).padStart(2, '0');
  const HH = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  const SS = String(now.getSeconds()).padStart(2, '0');
  const timestamp = `${YYYY}${MM}${DD}${HH}${mm}${SS}`;

  const cleanQuincena = quincena.replace(/[^a-zA-Z0-9]/g, '_');
  const cleanTipoGasto = tipoGasto.replace(/[^a-zA-Z0-9]/g, '_');

  const nombreArchivo = `${cleanQuincena}-${año}-${cleanTipoGasto}-${tipoIdentificacion}-${numeroIdentificacion}-${timestamp}${ext}`;
  const pathInBucket = `Caja_Operativa/${idperiodo}/${nombreArchivo}`;
  const bucketName = 'logyser-cloud';

  const file = storage.bucket(bucketName).file(pathInBucket);
  await file.save(buffer, { contentType });

  return `https://storage.googleapis.com/${bucketName}/${pathInBucket}`;
}

// Evidencia adjunta a un ticket (Dynamic_Tickets.Evidencia), botón "+ Ticket"
// compartido entre módulos. Ruta: evidencia_tickets/<Ticket>.Evidencia.<timestamp>.<ext>
async function subirEvidenciaTicket(ticket, buffer, originalName, contentType) {
  const ext = path.extname(originalName || '') || '.bin';

  const ahora = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota' }));
  const YYYY = ahora.getFullYear();
  const MM = String(ahora.getMonth() + 1).padStart(2, '0');
  const DD = String(ahora.getDate()).padStart(2, '0');
  const HH = String(ahora.getHours()).padStart(2, '0');
  const mm = String(ahora.getMinutes()).padStart(2, '0');
  const SS = String(ahora.getSeconds()).padStart(2, '0');
  const timestamp = `${YYYY}${MM}${DD}${HH}${mm}${SS}`;

  const nombre = `evidencia_tickets/${ticket}.Evidencia.${timestamp}${ext}`;
  const file = storage.bucket(BUCKET_RECURSOS).file(nombre);
  await file.save(buffer, { contentType: contentType || 'application/octet-stream' });
  return `https://storage.googleapis.com/${BUCKET_RECURSOS}/${nombre}`;
}

function getBogotaTimestamp() {
  const ahora = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota' }));
  const p = n => String(n).padStart(2, '0');
  return `${ahora.getFullYear()}${p(ahora.getMonth() + 1)}${p(ahora.getDate())}${p(ahora.getHours())}${p(ahora.getMinutes())}${p(ahora.getSeconds())}`;
}

async function subirSoporteCesantias(identificacion, buffer, originalName) {
  const ts = getBogotaTimestamp();
  const ext = (path.extname(originalName || '') || '.pdf').toLowerCase();
  const nombre = `${identificacion}/${identificacion}.RCES.${ts}${ext}`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  let contentType = 'application/pdf';
  if (ext === '.png') contentType = 'image/png';
  else if (ext === '.jpg' || ext === '.jpeg') contentType = 'image/jpeg';
  await file.save(buffer, { contentType });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirPDFCesantiasSolicitud(identificacion, bufferPdf) {
  const ts = getBogotaTimestamp();
  const nombre = `${identificacion}/${identificacion}.RCES.${ts}.pdf`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(bufferPdf, { contentType: 'application/pdf' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function subirCedulaTrabajador(identificacion, buffer, originalName) {
  const ts = getBogotaTimestamp();
  const ext = (path.extname(originalName || '') || '.pdf').toLowerCase();
  const nombre = `${identificacion}/${identificacion}.CC.${ts}${ext}`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  let contentType = 'application/pdf';
  if (ext === '.png') contentType = 'image/png';
  else if (ext === '.jpg' || ext === '.jpeg') contentType = 'image/jpeg';
  await file.save(buffer, { contentType });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

async function eliminarArchivoBucket(docUrlOrPath) {
  if (!docUrlOrPath) return false;
  let pathInBucket = docUrlOrPath;
  const prefix = `https://storage.googleapis.com/${BUCKET_PDFS}/`;
  if (docUrlOrPath.startsWith(prefix)) {
    pathInBucket = docUrlOrPath.slice(prefix.length);
  } else if (docUrlOrPath.startsWith('http://') || docUrlOrPath.startsWith('https://')) {
    const parts = docUrlOrPath.split('/');
    pathInBucket = parts.slice(4).join('/');
  }
  pathInBucket = pathInBucket.replace(/^\/+/, '');
  try {
    await storage.bucket(BUCKET_PDFS).file(pathInBucket).delete({ ignoreNotFound: true });
    return true;
  } catch (err) {
    console.warn(`[eliminarArchivoBucket] Error al eliminar "${pathInBucket}":`, err.message);
    return false;
  }
}

async function subirComprobanteConsignacion(idConsignacion, buffer, originalName, contentType) {
  const ext = path.extname(originalName) || '.jpg';
  const cleanId = String(idConsignacion).trim().replace(/[^a-zA-Z0-9_\-\.]/g, '_');
  const nombre = `general/CONSIG_${cleanId}_${Date.now()}${ext}`;
  const file = storage.bucket(BUCKET_PDFS).file(nombre);
  await file.save(buffer, { contentType: contentType || 'image/jpeg' });
  return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
}

module.exports = {
  subirPDFARO,
  subirPDFPESV,
  subirPDFEVIN,
  subirPDFINGE,
  subirPDFInformeDisciplinario,
  subirEvidenciaInformeDisciplinario,
  subirPDFInformeAverias,
  subirEvidenciaInformeAverias,
  subirFacturaInformeAverias,
  descargarArchivoDocumentosPorUrl,
  subirComprobanteConsignacion,
  obtenerFirmaBase64Reciente,
  obtenerUrlFirmaReciente,
  subirFirma,
  subirFirmaServicio,
  subirPDF,
  fechaFirmaPDFTraslado,
  subirPDFRetiro,
  subirPDFAceptacionRenuncia,
  subirPDFExamenEgreso,
  subirDocumentoRetiro,
  resolverUrlDocumento,
  subirPDFCesantias,
  subirSoporteCesantias,
  subirCedulaTrabajador,
  subirPDFCesantiasSolicitud,
  eliminarArchivoBucket,
  subirPDFPazYSalvo,
  subirPDFCertificadoRetiro,
  subirPDFEvaluacionRetiro,
  subirPDFAstAsistencia,
  descargarFirmaBase64PorUrl,
  subirPDFRegistroAsistencia,
  subirPDFGeneralAsistencia,
  subirPDFPruebaConsumo,
  subirPDFDescuentoNomina,
  eliminarPDFDescuentoNomina,
  subirPDFCompromisoSST,
  subirPDFEvaluacionSST,
  subirPDFCapacitacionSST,
  subirEvidenciaAsistencia,
  subirDocMovilidadTrabajador,
  subirDocMovilidadExterno,
  subirCertificadoBancario,
  subirPDFConfirmacionInventario,
  subirPDFActa,
  subirEvidenciaActa,
  subirSoporteGasto,
  subirEvidenciaTicket,
  subirPDFInspeccionVehiculo: async function (identificacion, idInspeccion, bufferPdf) {
    const cleanId = String(identificacion || 'general').trim();
    const nombre = `inspecciones_vehiculo/${cleanId}/${idInspeccion}.pdf`;
    const file = storage.bucket(BUCKET_PDFS).file(nombre);
    await file.save(bufferPdf, { contentType: 'application/pdf' });
    return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
  },
  // SST › Inspecciones por formato (inspeccionesSst.js): PDF, fotos y firma del coordinador.
  // ruta: '<formato>/<id>.pdf', '<formato>/<id>_evidencia_1.jpg', ... → talenthub_central/inspecciones_sst/<ruta>
  subirArchivoInspeccionSst: async function (ruta, buffer, contentType) {
    const limpia = String(ruta || '').replace(/[^A-Za-z0-9_.\/-]+/g, '_').replace(/^\/+/, '');
    const nombre = `inspecciones_sst/${limpia}`;
    const file = storage.bucket(BUCKET_PDFS).file(nombre);
    await file.save(buffer, { contentType: contentType || 'application/octet-stream', metadata: { cacheControl: 'no-cache' } });
    return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
  },
  subirFotoInspeccionVehiculo: async function (identificacion, idInspeccion, index, bufferImg, contentType) {
    const cleanId = String(identificacion || 'general').trim();
    const ext = contentType === 'image/png' ? '.png' : '.jpg';
    const nombre = `inspecciones_vehiculo/${cleanId}/${idInspeccion}_evidencia_${index}${ext}`;
    const file = storage.bucket(BUCKET_PDFS).file(nombre);
    await file.save(bufferImg, { contentType: contentType || 'image/jpeg' });
    return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
  },
  storage,
  subirArchivoCloudDocs: async function (identificacion, prefix, buffer, originalName, contentType) {
    const ext = path.extname(originalName) || '.pdf';
    const timestamp = Date.now();
    const cleanPrefix = prefix ? String(prefix).trim().replace(/\//g, '_') : 'DOC';
    const nombre = identificacion
      ? `${identificacion}/${identificacion}.${cleanPrefix}.${timestamp}${ext}`
      : `general/${cleanPrefix}.${timestamp}${ext}`;
    const file = storage.bucket(BUCKET_PDFS).file(nombre);
    await file.save(buffer, { contentType: contentType || 'application/pdf' });
    return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
  },
  // Fotos de Dynamic_Servicios (Foto Documento / Foto Evidencia / Foto Transferencia):
  // nombre = {Prefijo}.{IdServicio}_{AAAAMMDD_HHmmss}.{ext} (hora de Bogotá), bucket talenthub_central/general/.
  // La fecha y hora en el nombre evita que una foto nueva sobrescriba la anterior del mismo servicio.
  subirFotoServicio: async function (prefix, idServicio, buffer, originalName, contentType) {
    const ext = (path.extname(originalName) || '.jpg').toLowerCase();
    const cleanPrefix = String(prefix).trim().replace(/\//g, '_');
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
    }).formatToParts(new Date()).map(x => [x.type, x.value]));
    const sello = `${p.year}${p.month}${p.day}_${p.hour === '24' ? '00' : p.hour}${p.minute}${p.second}`;
    const nombre = `general/${cleanPrefix}.${idServicio}_${sello}${ext}`;
    const file = storage.bucket(BUCKET_PDFS).file(nombre);
    await file.save(buffer, { contentType: contentType || 'image/jpeg' });
    return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
  },
  subirPDFAts: async function (nombreArchivo, bufferPdf) {
    const nombre = `general/${nombreArchivo}`;
    const file = storage.bucket(BUCKET_PDFS).file(nombre);
    await file.save(bufferPdf, { contentType: 'application/pdf' });
    return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
  },
  subirEvidenciaAts: async function (idAts, index, bufferImg, contentType) {
    const ext = contentType === 'image/png' ? '.png' : '.jpg';
    const nombre = `general/ATS_EVIDENCIA_${idAts}_${index}_${Date.now()}${ext}`;
    const file = storage.bucket(BUCKET_PDFS).file(nombre);
    await file.save(bufferImg, { contentType: contentType || 'image/jpeg' });
    return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
  },
  // Materiales de Logyser Educativo (PDF, presentaciones, imágenes, videos MP4/WebM)
  subirArchivoEducativo: async function (cursoId, buffer, originalName, contentType) {
    const ext = (path.extname(originalName || '') || '').toLowerCase().replace(/[^.a-z0-9]/g, '') || '.bin';
    const base = path.basename(originalName || 'material', path.extname(originalName || ''))
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 60) || 'material';
    const carpeta = cursoId ? `educativo/cursos/${cursoId}` : 'educativo/general';
    const nombre = `${carpeta}/${Date.now()}_${base}${ext}`;
    const file = storage.bucket(BUCKET_PDFS).file(nombre);
    await file.save(buffer, { contentType: contentType || 'application/octet-stream', resumable: false });
    return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
  },
  subirArchivoEducativoDesdeRuta: async function (cursoId, rutaLocal, originalName, contentType) {
    const fsLocal = require('fs');
    const ext = (path.extname(originalName || '') || '').toLowerCase().replace(/[^.a-z0-9]/g, '') || '.mp4';
    const base = path.basename(originalName || 'video', path.extname(originalName || ''))
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 60) || 'video';
    const carpeta = cursoId ? `educativo/cursos/${cursoId}` : 'educativo/general';
    const nombre = `${carpeta}/${Date.now()}_${base}${ext}`;
    const file = storage.bucket(BUCKET_PDFS).file(nombre);
    await new Promise((resolve, reject) => {
      fsLocal.createReadStream(rutaLocal)
        .pipe(file.createWriteStream({
          contentType: contentType || 'video/mp4',
          resumable: true,
        }))
        .on('error', reject)
        .on('finish', resolve);
    });
    return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
  },
  // Certificado de Logyser Educativo (Tipo de documento 97, Prefijo CAP)
  subirPDFCertificadoEducativo: async function (identificacion, codigoCertificado, bufferPdf) {
    const cleanId = String(identificacion || '').replace(/[^0-9A-Za-z-]/g, '');
    const cleanCode = String(codigoCertificado || Date.now()).replace(/[^0-9A-Za-z_-]/g, '');
    const nombre = `${cleanId}/${cleanId}.CAP.${cleanCode}.pdf`;
    const file = storage.bucket(BUCKET_PDFS).file(nombre);
    await file.save(bufferPdf, {
      contentType: 'application/pdf',
      metadata: { cacheControl: CACHE_DOC_REGENERABLE },
    });
    return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombre}`;
  },
  // Adjunto de novedad corporativa en /home (imagen, PDF, Excel, Word, etc.)
  subirAdjuntoNovedadHome: async function (buffer, originalName, contentType) {
    const ext = path.extname(originalName || '').toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10);
    const base = path.basename(originalName || 'adjunto', path.extname(originalName || ''))
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 60) || 'adjunto';
    const nombreObjeto = `home-novedades/${Date.now()}_${base}${ext}`;
    const file = storage.bucket(BUCKET_RECURSOS).file(nombreObjeto);
    await file.save(buffer, {
      contentType: contentType || 'application/octet-stream',
      resumable: false,
    });
    return {
      url: `https://storage.googleapis.com/${BUCKET_RECURSOS}/${nombreObjeto}`,
      nombre: String(originalName || `${base}${ext}`).slice(0, 200),
      tipo: String(contentType || 'application/octet-stream').slice(0, 100),
      // Informe APT de Casos Médicos (PDF o imagen)
  subirArchivoAptCasoMedico: async function (identificacion, buffer, originalName, contentType) {
    const cleanId = String(identificacion || 'sin-id').replace(/[^0-9A-Za-z-]/g, '');
    const ext = path.extname(originalName || '').toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10) || '.pdf';
    const base = path.basename(originalName || 'informe_apt', path.extname(originalName || ''))
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 60) || 'informe_apt';
    const nombreObjeto = `${cleanId}/APT_${Date.now()}_${base}${ext}`;
    const file = storage.bucket(BUCKET_PDFS).file(nombreObjeto);
    await file.save(buffer, {
      contentType: contentType || 'application/octet-stream',
      resumable: false,
    });
    return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombreObjeto}`;
  },
};
  },
  // Informe APT de Casos Médicos (PDF o imagen)
  subirArchivoAptCasoMedico: async function (identificacion, buffer, originalName, contentType) {
    const cleanId = String(identificacion || 'sin-id').replace(/[^0-9A-Za-z-]/g, '');
    const ext = path.extname(originalName || '').toLowerCase().replace(/[^.a-z0-9]/g, '').slice(0, 10) || '.pdf';
    const base = path.basename(originalName || 'informe_apt', path.extname(originalName || ''))
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      .replace(/[^A-Za-z0-9_-]+/g, '_').slice(0, 60) || 'informe_apt';
    const nombreObjeto = `${cleanId}/APT_${Date.now()}_${base}${ext}`;
    const file = storage.bucket(BUCKET_PDFS).file(nombreObjeto);
    await file.save(buffer, {
      contentType: contentType || 'application/octet-stream',
      resumable: false,
    });
    return `https://storage.googleapis.com/${BUCKET_PDFS}/${nombreObjeto}`;
  },
};
