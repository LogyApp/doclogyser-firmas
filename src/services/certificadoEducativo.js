/**
 * certificadoEducativo.js
 * Genera el certificado PDF horizontal de Logyser Educativo (Tipo de documento 97,
 * prefijo CAP) usando la plantilla 'certificado_capacitacion' de Maestro_Plantillas
 * (migraciones/plantillas/certificado_capacitacion.html).
 *
 * Incluye respaldo con la firma digital registrada del Director de Talento Humano
 * (rol configurable en Config_Parametros) más el responsable del curso.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const pool = require('./db');
const { obtenerPlantilla, reemplazarVariables } = require('./plantilla');
const { LOGO_BASE64 } = require('./assets');
const { generarPDFDesdeHTML } = require('./renderer');
const { obtenerFirmaBase64Reciente, subirPDFCertificadoEducativo } = require('./storage');
const { claveFirmaUsuario } = require('./firmaUsuario');
const { obtenerConfigEducativoParaRol } = require('./configEducativo');
const {
  obtenerTipoDocumentoConfig,
  obtenerVinculacionReciente,
  registrarDocTrabajador,
} = require('./documentRegistry');

const NOMBRE_PLANTILLA = 'certificado_capacitacion';
const TIPO_DOC_CAPACITACIONES = 97;
const FALLBACK_HTML_PATH = path.join(__dirname, '../../migraciones/plantillas/certificado_capacitacion.html');

const esc = (v) => String(v == null ? '' : v)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const limpiarNombre = (v) => {
  const s = String(v || '').trim();
  const partes = s.split(' ** ');
  return (partes.length > 1 ? partes[1] : s).trim();
};

function formatearFechaLargaBogota(fecha) {
  const d = fecha instanceof Date ? fecha : new Date(fecha || Date.now());
  if (isNaN(d)) return '';
  return d.toLocaleDateString('es-CO', {
    timeZone: 'America/Bogota',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function formatearDuracion(curso) {
  let mins = Number(curso && curso.duracion_minutos);
  if (!mins || isNaN(mins) || mins <= 0) {
    const h = Number(curso && curso.duracion_horas);
    mins = (h && !isNaN(h) && h > 0) ? Math.round(h * 60) : 60;
  }
  mins = Math.max(1, Math.round(mins));
  if (mins < 60) {
    return `${mins} ${mins === 1 ? 'minuto' : 'minutos'}`;
  }
  const horas = Math.floor(mins / 60);
  const resto = mins % 60;
  if (resto === 0) {
    return `${horas} ${horas === 1 ? 'hora' : 'horas'}`;
  }
  return `${horas} ${horas === 1 ? 'hora' : 'horas'} ${resto} min`;
}

function generarCodigoCertificado(cursoId) {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `LGY-CAP-${cursoId || 0}-${y}${m}${d}-${rand}`;
}

async function obtenerFirmanteInstitucional() {
  const cfg = await obtenerConfigEducativoParaRol('');
  const rolFirmante = cfg.rolFirmanteInstitucional || 'Directorth';
  try {
    const [rows] = await pool.execute(
      'SELECT ID, Nombre, Colaborador, Cargo FROM Maestro_Usuarios WHERE LOWER(Rol) = LOWER(?) LIMIT 1',
      [rolFirmante]
    );
    if (rows.length) {
      const u = rows[0];
      const clave = await claveFirmaUsuario(u.ID).catch(() => null);
      const firmaB64 = clave ? await obtenerFirmaBase64Reciente(clave).catch(() => null) : null;
      return {
        nombre: limpiarNombre(u.Colaborador || u.Nombre) || 'DIRECTOR TALENTO HUMANO',
        cargo: u.Cargo || 'Director de Talento Humano',
        firmaBase64: firmaB64,
      };
    }
  } catch (err) {
    console.warn('[certificadoEducativo] No se pudo obtener firmante institucional:', err.message);
  }
  return {
    nombre: 'DIRECTOR TALENTO HUMANO',
    cargo: 'Dirección de Talento Humano · LOG&SER S.A.S.',
    firmaBase64: null,
  };
}

async function obtenerFirmanteResponsable(curso) {
  const usuarioId = curso.responsable_usuario_id || curso.creado_por || '';
  let nombre = limpiarNombre(curso.responsable_nombre || '');
  let cargo = String(curso.responsable_cargo || '').trim();
  let firmaBase64 = null;

  if (usuarioId) {
    try {
      const [rows] = await pool.execute(
        'SELECT ID, Nombre, Colaborador, Cargo FROM Maestro_Usuarios WHERE ID = ? LIMIT 1',
        [usuarioId]
      );
      if (rows.length) {
        const u = rows[0];
        if (!nombre) nombre = limpiarNombre(u.Colaborador || u.Nombre);
        if (!cargo) cargo = u.Cargo || '';
        const clave = await claveFirmaUsuario(u.ID).catch(() => null);
        if (clave) firmaBase64 = await obtenerFirmaBase64Reciente(clave).catch(() => null);
      }
    } catch (err) {
      console.warn('[certificadoEducativo] Error obteniendo firma responsable:', err.message);
    }
  }

  const area = String(curso.area_propietaria || 'Talento Humano').trim();
  return {
    nombre: nombre || `Responsable ${area}`,
    cargo: cargo ? `${cargo} · Área ${area}` : `Responsable de Formación · Área ${area}`,
    firmaBase64,
  };
}

async function obtenerHtmlPlantillaCertificado() {
  try {
    const plantilla = await obtenerPlantilla(NOMBRE_PLANTILLA);
    if (plantilla && plantilla.contenido_html) return plantilla.contenido_html;
  } catch {
    // Fallback local si no se ha ejecutado aún la migración de Maestro_Plantillas
  }
  const fallback = fs.readFileSync(FALLBACK_HTML_PATH, 'utf8');
  return fallback
    .replace(/\{\{\s*codigo_formato\s*\}\}/g, 'TH-F-097')
    .replace(/\{\{\s*version_formato\s*\}\}/g, '1')
    .replace(/\{\{\s*fecha_formato\s*\}\}/g, '01/12/2026');
}

async function construirHtmlCertificado({ curso, trabajador, fechaAprobacion, puntaje, codigoCertificado }) {
  const [tplHtml, director, responsable] = await Promise.all([
    obtenerHtmlPlantillaCertificado(),
    obtenerFirmanteInstitucional(),
    obtenerFirmanteResponsable(curso),
  ]);

  const cat = String(curso.categoria || 'Capacitación').trim().toUpperCase();
  const categoriaBadge = cat.startsWith('CERTIFICADO') ? cat : `CERTIFICADO DE ${cat}`;
  const puntajeNum = puntaje !== null && puntaje !== undefined && !isNaN(Number(puntaje)) ? Math.round(Number(puntaje)) : null;
  const puntajeBloque = puntajeNum !== null
    ? `<span class="sep">|</span><span><strong>Calificación:</strong> ${puntajeNum}%</span>`
    : '';

  const firmaDirectorImg = director.firmaBase64
    ? `<img src="${director.firmaBase64}" alt="Firma Director TH">`
    : '';
  const firmaResponsableImg = responsable.firmaBase64
    ? `<img src="${responsable.firmaBase64}" alt="Firma Responsable">`
    : '';

  return reemplazarVariables(tplHtml, {
    logo_src: LOGO_BASE64,
    categoria_badge: esc(categoriaBadge),
    nombre_trabajador: esc(limpiarNombre(trabajador.nombre || trabajador.trabajador || '')),
    identificacion: esc(trabajador.identificacion || ''),
    cargo_trabajador: esc(trabajador.cargo || 'Colaborador'),
    operacion_trabajador: esc(trabajador.operacion || ''),
    titulo_curso: esc(curso.titulo || ''),
    area_propietaria: esc(curso.area_propietaria || 'Talento Humano'),
    duracion_texto: esc(formatearDuracion(curso)),
    fecha_aprobacion_texto: esc(formatearFechaLargaBogota(fechaAprobacion || new Date())),
    puntaje_bloque: puntajeBloque,
    codigo_certificado: esc(codigoCertificado),
    firma_director_img: firmaDirectorImg,
    director_nombre: esc(director.nombre),
    director_cargo: esc(director.cargo),
    firma_responsable_img: firmaResponsableImg,
    responsable_nombre: esc(responsable.nombre),
    responsable_cargo: esc(responsable.cargo),
  });
}

async function renderizarCertificadoPdfBuffer(params) {
  const htmlBody = await construirHtmlCertificado(params);
  const htmlCompleto = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"></head><body>${htmlBody}</body></html>`;
  const pdf = await generarPDFDesdeHTML(htmlCompleto, {
    format: 'A4',
    landscape: true,
    printBackground: true,
    margin: { top: '0mm', bottom: '0mm', left: '0mm', right: '0mm' },
  });
  return Buffer.from(pdf);
}

/**
 * Emite el certificado oficial de un trabajador para un curso, lo sube a GCS
 * y lo registra en Maestro_docTrabajador como TipoDocumento = 97 (Prefijo CAP).
 */
async function emitirYRegistrarCertificado({ inscripcion, curso, trabajador }) {
  const codigo = inscripcion.codigo_certificado || generarCodigoCertificado(curso.id);
  const fecha = inscripcion.fecha_completado || new Date();

  const pdfBuffer = await renderizarCertificadoPdfBuffer({
    curso,
    trabajador,
    fechaAprobacion: fecha,
    puntaje: curso.requiere_evaluacion ? inscripcion.mejor_puntaje : null,
    codigoCertificado: codigo,
  });

  const pdfUrl = await subirPDFCertificadoEducativo(trabajador.identificacion, codigo, pdfBuffer);

  // Registrar en Maestro_docTrabajador (TipoDocumento 97 - Prefijo CAP)
  let idDocTrabajador = inscripcion.id_doc_trabajador || null;
  if (!idDocTrabajador) {
    const [tipoDoc, vinc] = await Promise.all([
      obtenerTipoDocumentoConfig(pool, TIPO_DOC_CAPACITACIONES).catch(() => null),
      obtenerVinculacionReciente(pool, trabajador.identificacion).catch(() => null),
    ]);
    const prefijo = (tipoDoc && tipoDoc.Prefijo) ? tipoDoc.Prefijo : 'CAP';
    const obs = `Certificado Logyser Educativo: ${curso.titulo} (${codigo})`.slice(0, 250);
    idDocTrabajador = await registrarDocTrabajador(pool, {
      identificacion: String(trabajador.identificacion),
      tipoDocumentoId: TIPO_DOC_CAPACITACIONES,
      prefijo,
      regional: trabajador.regional || (vinc && vinc.Regional) || null,
      operacion: trabajador.operacion || (vinc && vinc['Operación']) || null,
      estado: trabajador.estado || (vinc && vinc.Estado) || 'Activo',
      fechaIngreso: trabajador.fechaIngreso || (vinc && vinc.FechaIngreso) || null,
      usuario: 'Logyser Educativo',
      observaciones: obs,
      url: pdfUrl,
    });
  }

  await pool.execute(
    `UPDATE Edu_Inscripciones
        SET codigo_certificado = ?, certificado_url = ?, id_doc_trabajador = ?, fecha_certificado = COALESCE(fecha_certificado, NOW())
      WHERE id = ?`,
    [codigo, pdfUrl, idDocTrabajador, inscripcion.id]
  );

  return {
    codigoCertificado: codigo,
    certificadoUrl: pdfUrl,
    idDocTrabajador,
  };
}

/**
 * Genera un PDF de vista previa en memoria para el administrador sin guardar en BD ni GCS.
 */
async function generarPreviewCertificadoPDF(curso) {
  return renderizarCertificadoPdfBuffer({
    curso,
    trabajador: {
      nombre: 'NOMBRE DEL COLABORADOR DE PRUEBA',
      identificacion: '1000000000',
      cargo: 'AUXILIAR LOGÍSTICO',
      operacion: 'Administración',
    },
    fechaAprobacion: new Date(),
    puntaje: curso.requiere_evaluacion ? 95 : null,
    codigoCertificado: generarCodigoCertificado(curso.id || 0),
  });
}

module.exports = {
  TIPO_DOC_CAPACITACIONES,
  NOMBRE_PLANTILLA,
  generarCodigoCertificado,
  construirHtmlCertificado,
  emitirYRegistrarCertificado,
  generarPreviewCertificadoPDF,
};
