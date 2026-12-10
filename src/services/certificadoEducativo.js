/**
 * certificadoEducativo.js
 * Genera el documento PDF de Logyser Educativo (Tipo de documento 97, prefijo CAP):
 *  - Formato 'CERTIFICADO': diploma corporativo horizontal ('certificado_capacitacion').
 *  - Formato 'EVALUACION' : documento vertical A4 estilo Capacitación SST con preguntas,
 *    respuestas marcadas, respuesta correcta, puntaje y firmas ('evaluacion_capacitacion_educativo').
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const pool = require('./db');
const { obtenerPlantilla, reemplazarVariables, firmaConFecha } = require('./plantilla');
const { LOGO_BASE64 } = require('./assets');
const { generarPDFDesdeHTML } = require('./renderer');
const { obtenerFirmaBase64Reciente, subirPDFCertificadoEducativo } = require('./storage');
const { claveFirmaUsuario } = require('./firmaUsuario');
const {
  obtenerConfigEducativoParaRol,
  obtenerDeclaracionEvaluacion,
  normalizarTexto,
} = require('./configEducativo');
const {
  obtenerTipoDocumentoConfig,
  obtenerVinculacionReciente,
  registrarDocTrabajador,
} = require('./documentRegistry');

const NOMBRE_PLANTILLA = 'certificado_capacitacion';
const NOMBRE_PLANTILLA_EVAL = 'evaluacion_capacitacion_educativo';
const TIPO_DOC_CAPACITACIONES = 97;
const FALLBACK_HTML_PATH = path.join(__dirname, '../../migraciones/plantillas/certificado_capacitacion.html');
const FALLBACK_EVAL_HTML_PATH = path.join(__dirname, '../../migraciones/plantillas/evaluacion_capacitacion_educativo.html');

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

function formatearFechaCortaBogota(fecha) {
  const d = fecha instanceof Date ? fecha : new Date(fecha || Date.now());
  if (isNaN(d)) return '';
  return d.toLocaleDateString('es-CO', {
    timeZone: 'America/Bogota',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

function formatearFechaHoraBogota(fecha) {
  const d = fecha instanceof Date ? fecha : new Date(fecha || Date.now());
  if (isNaN(d)) return '';
  return d.toLocaleString('es-CO', {
    timeZone: 'America/Bogota',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });
}

async function obtenerHtmlPlantillaEvaluacion(esSST) {
  let html = '';
  try {
    const plantilla = await obtenerPlantilla(NOMBRE_PLANTILLA_EVAL);
    if (plantilla && plantilla.contenido_html) html = plantilla.contenido_html;
  } catch {
    // Fallback local si no se ha ejecutado aún la migración de Maestro_Plantillas
  }
  if (!html) {
    html = fs.readFileSync(FALLBACK_EVAL_HTML_PATH, 'utf8')
      .replace(/\{\{\s*codigo_formato\s*\}\}/g, esSST ? 'F-SST-002' : 'EDU-EVAL')
      .replace(/\{\{\s*version_formato\s*\}\}/g, '02')
      .replace(/\{\{\s*fecha_formato\s*\}\}/g, '07/12/2026');
  } else if (!esSST) {
    // Para áreas diferentes a SST, evitar código exclusivo F-SST-* en el encabezado
    html = html.replace(/<div class="meta-code">F-SST-[^<]*<\/div>/i, '<div class="meta-code">EDU-EVAL</div>');
  }
  return html;
}

function armarCuestionarioEvaluacionHtml(respuestas = []) {
  const lista = Array.isArray(respuestas) ? respuestas : [];
  if (!lista.length) {
    return '<div class="intro-box"><p>No se registraron preguntas para esta evaluación.</p></div>';
  }
  return lista.map((q, idx) => {
    const opciones = Array.isArray(q.opciones) ? q.opciones : [];
    const respCorrecta = Number(q.respuesta_correcta);
    const sel = q.seleccionada !== undefined && q.seleccionada !== null && q.seleccionada !== ''
      ? Number(q.seleccionada)
      : -1;
    const esCorrecta = typeof q.correcta === 'boolean' ? q.correcta : (sel === respCorrecta);

    const opcionesHtml = opciones.map((opt, oi) => {
      const letra = String.fromCharCode(97 + oi);
      const esSel = oi === sel;
      const esCorr = oi === respCorrecta;
      let cls = '';
      let check = '&nbsp;';
      let tag = '';

      if (esSel && esCorr) {
        cls = ' is-correct-selected';
        check = '&#10003;';
        tag = '<span class="q-tag">&#10003; Correcta</span>';
      } else if (esSel && !esCorr) {
        cls = ' is-wrong-selected';
        check = '&#10007;';
        tag = '<span class="q-tag">&#10007; Seleccionada</span>';
      } else if (!esSel && esCorr) {
        cls = ' is-correct-answer';
        check = '&#10003;';
        tag = '<span class="q-tag">&#10003; Respuesta correcta</span>';
      }

      return `<div class="q-option${cls}"><span class="q-check">${check}</span><span><strong>${letra}.</strong> ${esc(opt)}</span>${tag}</div>`;
    }).join('');

    return `
      <div class="q-card">
        <div class="q-header">
          <div class="q-title">${idx + 1}. ${esc(q.enunciado || '')}</div>
          <span class="q-status ${esCorrecta ? 'ok' : 'bad'}">${esCorrecta ? '&#10003; Correcta' : '&#10007; Incorrecta'}</span>
        </div>
        <div class="q-options">${opcionesHtml}</div>
      </div>`;
  }).join('\n');
}

async function construirHtmlEvaluacion({
  curso,
  trabajador,
  fechaAprobacion,
  aciertos,
  totalPreguntas,
  puntajePct,
  codigoCertificado,
  respuestas,
  firmaTrabajadorBase64,
  fechaFirmaTrabajador,
}) {
  const area = String(curso.area_propietaria || 'Talento Humano').trim();
  const esSST = normalizarTexto(area) === 'sst';

  const [tplHtml, responsable, declaracionTexto] = await Promise.all([
    obtenerHtmlPlantillaEvaluacion(esSST),
    obtenerFirmanteResponsable(curso),
    obtenerDeclaracionEvaluacion(area),
  ]);

  const listaResp = Array.isArray(respuestas) ? respuestas : [];
  const total = totalPreguntas != null ? Number(totalPreguntas) : listaResp.length;
  const ac = aciertos != null ? Number(aciertos) : listaResp.filter((r) => r.correcta).length;
  const pct = puntajePct != null && !isNaN(Number(puntajePct))
    ? Math.round(Number(puntajePct))
    : (total > 0 ? Math.round((ac * 100) / total) : 100);
  const notaMinima = Number(curso.nota_minima) || 80;
  const aprobado = pct >= notaMinima;
  const resultadoHtml = aprobado
    ? '<span class="badge-aprobado">APROBADO</span>'
    : '<span class="badge-no-aprobado">NO APROBADO</span>';

  const tituloDocumento = esSST
    ? 'EVALUACIÓN DE CAPACITACIÓN SST'
    : 'EVALUACIÓN DE CAPACITACIÓN';
  const subtituloArea = esSST
    ? 'SISTEMA DE GESTIÓN DE SEGURIDAD Y SALUD EN EL TRABAJO'
    : `ÁREA DE ${area.toUpperCase()}`;

  const objetivoTexto = String(curso.descripcion || '').trim()
    || `Validar la comprensión de los contenidos de la capacitación "${curso.titulo || ''}".`;

  const declaracionHtml = String(declaracionTexto || '')
    .split(/\n+/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => `<p>${esc(p)}</p>`)
    .join('');

  const fechaDoc = fechaAprobacion || new Date();
  const firmaTrabajadorHtml = firmaTrabajadorBase64
    ? firmaConFecha(`<img src="${firmaTrabajadorBase64}" class="sig-img" alt="Firma Colaborador">`, fechaFirmaTrabajador || fechaDoc)
    : '<span class="firma-nota">Firma digital del colaborador (se registra al aprobar)</span>';

  const firmaResponsableHtml = responsable.firmaBase64
    ? firmaConFecha(`<img src="${responsable.firmaBase64}" class="sig-img" alt="Firma Responsable">`, fechaDoc)
    : '<span class="firma-nota">Respaldo institucional de formación</span>';

  return reemplazarVariables(tplHtml, {
    logo_src: LOGO_BASE64,
    titulo_documento: esc(tituloDocumento),
    tema: esc(curso.titulo || ''),
    subtitulo_area: esc(subtituloArea),
    codigo_documento: esc(codigoCertificado || ''),
    fecha: esc(formatearFechaCortaBogota(fechaDoc)),
    aciertos: String(ac),
    total_preguntas: String(total),
    puntaje_pct: String(pct),
    nota_minima: String(notaMinima),
    resultado_html: resultadoHtml,
    nombre_trabajador: esc(limpiarNombre(trabajador.nombre || trabajador.trabajador || '')),
    identificacion: esc(trabajador.identificacion || ''),
    cargo: esc(trabajador.cargo || 'Colaborador'),
    operacion: esc(trabajador.operacion || '—'),
    regional: esc(trabajador.regional || '—'),
    area_propietaria: esc(area),
    categoria: esc(curso.categoria || 'Capacitación'),
    nombre_responsable: esc(responsable.nombre),
    cargo_responsable: esc(responsable.cargo),
    objetivo: esc(objetivoTexto),
    cuestionario_html: armarCuestionarioEvaluacionHtml(listaResp),
    declaracion_html: declaracionHtml,
    firma_trabajador_html: firmaTrabajadorHtml,
    firma_responsable_html: firmaResponsableHtml,
    fecha_generacion: esc(formatearFechaHoraBogota(new Date())),
  });
}

async function renderizarEvaluacionPdfBuffer(params) {
  const htmlCompleto = await construirHtmlEvaluacion(params);
  const pdf = await generarPDFDesdeHTML(htmlCompleto, {
    format: 'A4',
    landscape: false,
    printBackground: true,
    margin: { top: '10mm', bottom: '10mm', left: '10mm', right: '10mm' },
  });
  return Buffer.from(pdf);
}

/**
 * Emite el documento oficial de un trabajador para un curso (Certificado horizontal
 * o Evaluación de Capacitación vertical), lo sube a GCS y lo registra en
 * Maestro_docTrabajador como TipoDocumento = 97 (Prefijo CAP).
 */
async function emitirYRegistrarCertificado({
  inscripcion,
  curso,
  trabajador,
  respuestas = null,
  firmaTrabajadorBase64 = null,
  fechaFirmaTrabajador = null,
}) {
  const codigo = inscripcion.codigo_certificado || generarCodigoCertificado(curso.id);
  const fecha = inscripcion.fecha_completado || new Date();
  const esEvaluacion = String(curso.formato_documento || 'CERTIFICADO').toUpperCase() === 'EVALUACION';

  let pdfBuffer;
  if (esEvaluacion) {
    let listaResp = respuestas;
    if (!Array.isArray(listaResp) && inscripcion.respuestas_evaluacion) {
      try {
        listaResp = typeof inscripcion.respuestas_evaluacion === 'string'
          ? JSON.parse(inscripcion.respuestas_evaluacion)
          : inscripcion.respuestas_evaluacion;
      } catch {
        listaResp = [];
      }
    }
    const respArr = Array.isArray(listaResp) ? listaResp : [];
    const totalPreguntas = respArr.length;
    const aciertos = respArr.filter((r) => r.correcta).length;
    const puntajePct = inscripcion.mejor_puntaje != null
      ? Number(inscripcion.mejor_puntaje)
      : (totalPreguntas > 0 ? Math.round((aciertos * 100) / totalPreguntas) : 100);

    pdfBuffer = await renderizarEvaluacionPdfBuffer({
      curso,
      trabajador,
      fechaAprobacion: fecha,
      aciertos,
      totalPreguntas,
      puntajePct,
      codigoCertificado: codigo,
      respuestas: respArr,
      firmaTrabajadorBase64,
      fechaFirmaTrabajador: fechaFirmaTrabajador || inscripcion.fecha_firma_trabajador || fecha,
    });
  } else {
    pdfBuffer = await renderizarCertificadoPdfBuffer({
      curso,
      trabajador,
      fechaAprobacion: fecha,
      puntaje: curso.requiere_evaluacion ? inscripcion.mejor_puntaje : null,
      codigoCertificado: codigo,
    });
  }

  const pdfUrl = await subirPDFCertificadoEducativo(trabajador.identificacion, codigo, pdfBuffer);

  // Registrar en Maestro_docTrabajador (TipoDocumento 97 - Prefijo CAP)
  let idDocTrabajador = inscripcion.id_doc_trabajador || null;
  if (!idDocTrabajador) {
    const [tipoDoc, vinc] = await Promise.all([
      obtenerTipoDocumentoConfig(pool, TIPO_DOC_CAPACITACIONES).catch(() => null),
      obtenerVinculacionReciente(pool, trabajador.identificacion).catch(() => null),
    ]);
    const prefijo = (tipoDoc && tipoDoc.Prefijo) ? tipoDoc.Prefijo : 'CAP';
    const etiquetaDoc = esEvaluacion ? 'Evaluación de Capacitación Logyser Educativo' : 'Certificado Logyser Educativo';
    const obs = `${etiquetaDoc}: ${curso.titulo} (${codigo})`.slice(0, 250);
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
    formatoDocumento: esEvaluacion ? 'EVALUACION' : 'CERTIFICADO',
  };
}

/**
 * Genera un PDF de vista previa en memoria para el administrador sin guardar en BD ni GCS.
 */
async function generarPreviewCertificadoPDF(curso) {
  const trabajadorDemo = {
    nombre: 'NOMBRE DEL COLABORADOR DE PRUEBA',
    identificacion: '1000000000',
    cargo: 'AUXILIAR LOGÍSTICO',
    operacion: 'Administración',
    regional: 'Antioquia',
  };
  const codigo = generarCodigoCertificado(curso.id || 0);
  const esEvaluacion = String(curso.formato_documento || 'CERTIFICADO').toUpperCase() === 'EVALUACION';

  if (esEvaluacion) {
    const rawPreguntas = Array.isArray(curso.preguntas) && curso.preguntas.length
      ? curso.preguntas.filter((p) => String(p.enunciado || '').trim() && Array.isArray(p.opciones) && p.opciones.length >= 2)
      : [
          {
            enunciado: '¿Cuál es el propósito principal de aplicar los lineamientos revisados en esta capacitación?',
            opciones: [
              'Prevenir riesgos y asegurar el cumplimiento seguro de los procesos.',
              'Omitir los procedimientos operativos establecidos.',
              'Trabajar sin reportes ni verificación previa.',
            ],
            respuesta_correcta: 0,
          },
          {
            enunciado: '¿Qué debe hacer un colaborador si identifica una condición insegura o novedad en su operación?',
            opciones: [
              'Ignorarla si no afecta su turno.',
              'Reportarla de inmediato al jefe inmediato o área responsable.',
              'Esperar hasta el cierre de mes para mencionarla.',
            ],
            respuesta_correcta: 1,
          },
          {
            enunciado: '¿Dónde quedan registradas las evidencias de aprobación de las capacitaciones corporativas?',
            opciones: [
              'En el expediente digital del colaborador dentro de LOG&SER.',
              'No se conserva ningún registro.',
              'Solo en notas personales del trabajador.',
            ],
            respuesta_correcta: 0,
          },
        ];

    const notaMinima = Number(curso.nota_minima) || 80;
    const total = rawPreguntas.length;
    const puedeSimularError = total >= 2 && Math.round(((total - 1) * 100) / total) >= notaMinima;

    const respuestasDemo = rawPreguntas.map((p, idx) => {
      const opciones = (p.opciones || []).map((o) => String(o || '').trim()).filter(Boolean);
      const correctaIdx = Math.max(0, Math.min(opciones.length - 1, Number(p.respuesta_correcta) || 0));
      let seleccionada = correctaIdx;
      if (puedeSimularError && idx === total - 1 && opciones.length >= 2) {
        seleccionada = (correctaIdx + 1) % opciones.length;
      }
      return {
        orden: idx + 1,
        enunciado: String(p.enunciado || '').trim(),
        opciones,
        respuesta_correcta: correctaIdx,
        seleccionada,
        correcta: seleccionada === correctaIdx,
      };
    });

    const aciertos = respuestasDemo.filter((r) => r.correcta).length;
    const puntajePct = total > 0 ? Math.round((aciertos * 100) / total) : 100;

    return renderizarEvaluacionPdfBuffer({
      curso,
      trabajador: trabajadorDemo,
      fechaAprobacion: new Date(),
      aciertos,
      totalPreguntas: total,
      puntajePct,
      codigoCertificado: codigo,
      respuestas: respuestasDemo,
      firmaTrabajadorBase64: null,
      fechaFirmaTrabajador: new Date(),
    });
  }

  return renderizarCertificadoPdfBuffer({
    curso,
    trabajador: trabajadorDemo,
    fechaAprobacion: new Date(),
    puntaje: curso.requiere_evaluacion ? 95 : null,
    codigoCertificado: codigo,
  });
}

module.exports = {
  TIPO_DOC_CAPACITACIONES,
  NOMBRE_PLANTILLA,
  NOMBRE_PLANTILLA_EVAL,
  generarCodigoCertificado,
  construirHtmlCertificado,
  construirHtmlEvaluacion,
  armarCuestionarioEvaluacionHtml,
  emitirYRegistrarCertificado,
  generarPreviewCertificadoPDF,
};
