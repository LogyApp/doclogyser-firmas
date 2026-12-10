const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const ExcelJS = require('exceljs');
const { computarAccesoTalenthub } = require('../services/accesoTalenthub');
const { obtenerConfigEducativoParaRol } = require('../services/configEducativo');
const { subirArchivoEducativo, subirArchivoEducativoDesdeRuta } = require('../services/storage');
const { generarPreviewCertificadoPDF } = require('../services/certificadoEducativo');
const notifEdu = require('../services/notificacionEducativo');
const eduService = require('../services/educativoService');

const adminRouter = express.Router();
const empleadoRouter = express.Router();

const uploadDirecto = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 28 * 1024 * 1024 }, // 28 MB para subida directa (límite Cloud Run = 32 MB)
});

const uploadChunk = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 12 * 1024 * 1024 }, // Chunks de hasta 12 MB
});

const TIPOS_ARCHIVO_PERMITIDOS = new Set([
  'application/pdf',
  'image/jpeg', 'image/png', 'image/webp', 'image/gif',
  'video/mp4', 'video/webm', 'video/ogg',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
]);

// Sesiones temporales de subida por fragmentos (videos grandes > 20 MB)
const chunkSessions = new Map();
function limpiarChunksExpirados() {
  const ahora = Date.now();
  for (const [id, s] of chunkSessions.entries()) {
    if (ahora - s.updatedAt > 20 * 60 * 1000) {
      fs.promises.unlink(s.tempPath).catch(() => {});
      chunkSessions.delete(id);
    }
  }
}

async function validarAccesoAdmin(req, res) {
  const usuario = req.query.usuario || req.body?.usuario || req.headers['x-usuario'];
  if (!usuario) {
    res.status(400).json({ ok: false, error: 'Parámetro usuario requerido' });
    return null;
  }
  const acceso = await computarAccesoTalenthub(usuario, 'LogyserEducativo');
  if (!acceso) {
    res.status(403).json({ ok: false, error: 'No autorizado para Logyser Educativo' });
    return null;
  }
  const cfg = await obtenerConfigEducativoParaRol(acceso.rol);
  return { acceso, cfg };
}

function responderError(res, err, fallback) {
  const status = err.status || 500;
  if (status >= 500) console.error('[educativo]', err);
  res.status(status).json({ ok: false, error: err.message || fallback });
}

// ════════════════════════════════════════════════════════════════════════════
// RUTAS ADMINISTRADOR (/talenthub/api/educativo/*)
// ════════════════════════════════════════════════════════════════════════════

const limpiarNombre = (v) => {
  const s = String(v || '').trim();
  const partes = s.split(' ** ');
  return (partes.length > 1 ? partes[1] : s).trim();
};

adminRouter.get('/catalogos', async (req, res) => {
  try {
    const auth = await validarAccesoAdmin(req, res);
    if (!auth) return;
    const catalogos = await eduService.obtenerCatalogosAdmin(auth.cfg);
    res.json({
      ok: true,
      ...catalogos,
      usuario: {
        id: auth.acceso.usuarioId,
        nombre: limpiarNombre(auth.acceso.colaborador || auth.acceso.usuarioNombre),
        cargo: auth.acceso.cargo,
        rol: auth.acceso.rol,
      },
    });
  } catch (err) {
    responderError(res, err, 'Error cargando catálogos de Logyser Educativo');
  }
});

adminRouter.get('/cursos', async (req, res) => {
  try {
    const auth = await validarAccesoAdmin(req, res);
    if (!auth) return;
    const cursos = await eduService.listarCursosAdmin(auth.cfg, {
      area: req.query.area,
      estado: req.query.estado,
      categoria: req.query.categoria,
      q: req.query.q,
    });
    res.json({ ok: true, cursos, esSuperAdmin: auth.cfg.esSuperAdmin, areaAsignada: auth.cfg.areaAsignada });
  } catch (err) {
    responderError(res, err, 'Error listando cursos');
  }
});

adminRouter.get('/cursos/:id', async (req, res) => {
  try {
    const auth = await validarAccesoAdmin(req, res);
    if (!auth) return;
    const curso = await eduService.obtenerCursoCompletoAdmin(Number(req.params.id), auth.cfg);
    if (!curso) return res.status(404).json({ ok: false, error: 'Curso no encontrado' });
    res.json({ ok: true, curso });
  } catch (err) {
    responderError(res, err, 'Error cargando detalle del curso');
  }
});

adminRouter.post('/cursos', async (req, res) => {
  try {
    const auth = await validarAccesoAdmin(req, res);
    if (!auth) return;
    const curso = await eduService.guardarCursoCompleto(req.body || {}, auth.acceso, auth.cfg);
    res.status(201).json({ ok: true, curso });
  } catch (err) {
    responderError(res, err, 'Error creando curso');
  }
});

adminRouter.put('/cursos/:id', async (req, res) => {
  try {
    const auth = await validarAccesoAdmin(req, res);
    if (!auth) return;
    const payload = { ...(req.body || {}), id: Number(req.params.id) };
    const curso = await eduService.guardarCursoCompleto(payload, auth.acceso, auth.cfg);
    res.json({ ok: true, curso });
  } catch (err) {
    responderError(res, err, 'Error actualizando curso');
  }
});

adminRouter.patch('/cursos/:id/estado', async (req, res) => {
  try {
    const auth = await validarAccesoAdmin(req, res);
    if (!auth) return;
    const resultado = await eduService.cambiarEstadoCurso(Number(req.params.id), req.body?.estado, auth.acceso, auth.cfg);
    res.json({ ok: true, ...resultado });
  } catch (err) {
    responderError(res, err, 'Error cambiando estado del curso');
  }
});

adminRouter.post('/cursos/:id/duplicar', async (req, res) => {
  try {
    const auth = await validarAccesoAdmin(req, res);
    if (!auth) return;
    const curso = await eduService.duplicarCurso(Number(req.params.id), auth.acceso, auth.cfg);
    res.status(201).json({ ok: true, curso });
  } catch (err) {
    responderError(res, err, 'Error duplicando curso');
  }
});

adminRouter.delete('/cursos/:id', async (req, res) => {
  try {
    const auth = await validarAccesoAdmin(req, res);
    if (!auth) return;
    await eduService.eliminarCurso(Number(req.params.id), auth.cfg);
    res.json({ ok: true });
  } catch (err) {
    responderError(res, err, 'Error eliminando curso');
  }
});

// Vista previa de Documento / Certificado PDF desde Maestro_Plantillas
adminRouter.post('/cursos/preview-certificado', async (req, res) => {
  try {
    const auth = await validarAccesoAdmin(req, res);
    if (!auth) return;
    const body = req.body || {};
    const formatoDoc = String(body.formato_documento || 'CERTIFICADO').toUpperCase() === 'EVALUACION'
      ? 'EVALUACION'
      : 'CERTIFICADO';
    const cursoPreview = {
      id: body.id || 0,
      titulo: body.titulo || 'Curso Corporativo de Ejemplo',
      descripcion: body.descripcion || '',
      categoria: body.categoria || 'Capacitación',
      area_propietaria: auth.cfg.esSuperAdmin ? (body.area_propietaria || auth.cfg.areaAsignada) : auth.cfg.areaAsignada,
      duracion_horas: body.duracion_horas || 1,
      duracion_minutos: body.duracion_minutos || Math.round((Number(body.duracion_horas) || 1) * 60),
      requiere_evaluacion: formatoDoc === 'EVALUACION' ? true : !!body.requiere_evaluacion,
      nota_minima: Number(body.nota_minima) || 80,
      formato_documento: formatoDoc,
      preguntas: Array.isArray(body.preguntas) ? body.preguntas : [],
      responsable_usuario_id: body.responsable_usuario_id || auth.acceso.usuarioId,
      responsable_nombre: limpiarNombre(body.responsable_nombre || auth.acceso.colaborador || auth.acceso.usuarioNombre),
      responsable_cargo: body.responsable_cargo || auth.acceso.cargo,
    };
    const pdfBuffer = Buffer.from(await generarPreviewCertificadoPDF(cursoPreview));
    const nombreArchivo = formatoDoc === 'EVALUACION'
      ? 'vista-previa-evaluacion.pdf'
      : 'vista-previa-certificado.pdf';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `inline; filename="${nombreArchivo}"`);
    res.send(pdfBuffer);
  } catch (err) {
    responderError(res, err, 'No se pudo generar la vista previa del documento');
  }
});

// Vista previa de notificación masiva por correo (lotes BCC)
adminRouter.get('/cursos/:id/notificar-preview', async (req, res) => {
  try {
    const auth = await validarAccesoAdmin(req, res);
    if (!auth) return;
    const alcance = req.query.alcance === 'TODOS_OBJETIVO' ? 'TODOS_OBJETIVO' : 'PENDIENTES';
    const preview = await notifEdu.previsualizarNotificacionCurso(req.params.id, auth.cfg, alcance);
    res.json({ ok: true, preview });
  } catch (err) {
    responderError(res, err, 'Error consultando vista previa de notificación');
  }
});

// Disparar envío masivo por correo en lotes BCC (asíncrono en segundo plano)
adminRouter.post('/cursos/:id/notificar', async (req, res) => {
  try {
    const auth = await validarAccesoAdmin(req, res);
    if (!auth) return;
    const { alcanceEnvio = 'PENDIENTES', notaAdicional = '' } = req.body || {};
    const resultado = await notifEdu.enviarNotificacionCurso({
      cursoId: req.params.id,
      alcanceEnvio,
      notaAdicional,
      usuario: auth.acceso,
      cfg: auth.cfg,
    });
    res.json(resultado);
  } catch (err) {
    responderError(res, err, 'No se pudo iniciar la notificación por correo');
  }
});

// Subida directa (PDFs, imágenes, videos <= 25 MB)
adminRouter.post('/archivo', uploadDirecto.single('archivo'), async (req, res) => {
  try {
    const auth = await validarAccesoAdmin(req, res);
    if (!auth) return;
    if (!req.file) return res.status(400).json({ ok: false, error: 'Archivo requerido' });

    const maxBytes = auth.cfg.tamanoMaxArchivoMB * 1024 * 1024;
    if (req.file.size > maxBytes) {
      return res.status(400).json({ ok: false, error: `El archivo excede el máximo permitido (${auth.cfg.tamanoMaxArchivoMB} MB).` });
    }
    const extArchivo = path.extname(req.file.originalname || '').toLowerCase();
    const EXTS_PERMITIDAS = new Set(['.pdf', '.ppt', '.pptx', '.mp4', '.webm', '.ogg', '.jpg', '.jpeg', '.png', '.webp', '.gif']);
    const mimeOk = TIPOS_ARCHIVO_PERMITIDOS.has(req.file.mimetype) || req.file.mimetype.startsWith('video/') || req.file.mimetype.startsWith('image/');
    if (!mimeOk && !EXTS_PERMITIDAS.has(extArchivo)) {
      return res.status(400).json({ ok: false, error: 'Tipo de archivo no permitido. Usa PowerPoint (.ppt/.pptx), PDF, imagen o video MP4/WebM.' });
    }
    let contentTypeFinal = req.file.mimetype;
    if (extArchivo === '.pptx') contentTypeFinal = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    else if (extArchivo === '.ppt') contentTypeFinal = 'application/vnd.ms-powerpoint';
    else if (extArchivo === '.pdf') contentTypeFinal = 'application/pdf';

    const cursoId = req.body?.cursoId ? String(req.body.cursoId).replace(/[^0-9]/g, '') : '';
    const url = await subirArchivoEducativo(cursoId, req.file.buffer, req.file.originalname, contentTypeFinal);
    res.json({
      ok: true,
      url,
      nombre: req.file.originalname,
      contentType: contentTypeFinal,
      size: req.file.size,
    });
  } catch (err) {
    responderError(res, err, 'Error subiendo archivo');
  }
});

// Subida por fragmentos para videos propios > 20 MB (evita límite 32 MB de Cloud Run sin requerir CORS)
adminRouter.post('/archivo-chunk', uploadChunk.single('chunk'), async (req, res) => {
  try {
    limpiarChunksExpirados();
    const auth = await validarAccesoAdmin(req, res);
    if (!auth) return;
    if (!req.file) return res.status(400).json({ ok: false, error: 'Fragmento requerido' });

    const uploadId = String(req.body.uploadId || '').replace(/[^A-Za-z0-9_-]/g, '') || crypto.randomUUID();
    const chunkIndex = parseInt(req.body.chunkIndex, 10);
    const totalChunks = parseInt(req.body.totalChunks, 10);
    const totalSize = parseInt(req.body.totalSize, 10) || 0;
    const fileName = String(req.body.fileName || 'video.mp4');
    const contentType = String(req.body.contentType || 'video/mp4');
    const cursoId = req.body.cursoId ? String(req.body.cursoId).replace(/[^0-9]/g, '') : '';

    if (isNaN(chunkIndex) || isNaN(totalChunks) || totalChunks < 1 || chunkIndex < 0 || chunkIndex >= totalChunks) {
      return res.status(400).json({ ok: false, error: 'Parámetros de fragmento inválidos.' });
    }

    const maxBytes = auth.cfg.tamanoMaxArchivoMB * 1024 * 1024;
    if (totalSize > maxBytes) {
      return res.status(400).json({ ok: false, error: `El archivo excede el límite configurado de ${auth.cfg.tamanoMaxArchivoMB} MB.` });
    }

    let sesion = chunkSessions.get(uploadId);
    if (!sesion) {
      const tempPath = path.join(os.tmpdir(), `edu_upload_${uploadId}.tmp`);
      sesion = { tempPath, fileName, contentType, cursoId, received: 0, totalChunks, bytes: 0, updatedAt: Date.now() };
      chunkSessions.set(uploadId, sesion);
    }

    sesion.bytes += req.file.size;
    if (sesion.bytes > maxBytes) {
      await fs.promises.unlink(sesion.tempPath).catch(() => {});
      chunkSessions.delete(uploadId);
      return res.status(400).json({ ok: false, error: `El archivo excede el límite configurado de ${auth.cfg.tamanoMaxArchivoMB} MB.` });
    }

    await fs.promises.appendFile(sesion.tempPath, req.file.buffer);
    sesion.received += 1;
    sesion.updatedAt = Date.now();

    if (chunkIndex === totalChunks - 1) {
      try {
        const url = await subirArchivoEducativoDesdeRuta(sesion.cursoId, sesion.tempPath, sesion.fileName, sesion.contentType);
        await fs.promises.unlink(sesion.tempPath).catch(() => {});
        chunkSessions.delete(uploadId);
        return res.json({
          ok: true,
          completado: true,
          url,
          nombre: sesion.fileName,
          contentType: sesion.contentType,
          size: sesion.bytes,
        });
      } catch (uploadErr) {
        await fs.promises.unlink(sesion.tempPath).catch(() => {});
        chunkSessions.delete(uploadId);
        throw uploadErr;
      }
    }

    res.json({ ok: true, completado: false, uploadId, chunkIndex });
  } catch (err) {
    responderError(res, err, 'Error procesando fragmento de archivo');
  }
});

adminRouter.get('/seguimiento', async (req, res) => {
  try {
    const auth = await validarAccesoAdmin(req, res);
    if (!auth) return;
    const data = await eduService.obtenerSeguimientoAdmin(auth.cfg, {
      area: req.query.area,
      cursoId: req.query.cursoId,
      estado: req.query.estado,
      regional: req.query.regional,
      operacion: req.query.operacion,
      q: req.query.q,
    });
    res.json({ ok: true, ...data });
  } catch (err) {
    responderError(res, err, 'Error cargando seguimiento');
  }
});

adminRouter.get('/seguimiento/excel', async (req, res) => {
  try {
    const auth = await validarAccesoAdmin(req, res);
    if (!auth) return;
    const data = await eduService.obtenerSeguimientoAdmin(auth.cfg, {
      area: req.query.area,
      cursoId: req.query.cursoId,
      estado: req.query.estado,
      regional: req.query.regional,
      operacion: req.query.operacion,
      q: req.query.q,
    });

    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Seguimiento Educativo');
    ws.columns = [
      { header: 'Código Curso', key: 'curso_codigo', width: 14 },
      { header: 'Curso / Capacitación', key: 'curso_titulo', width: 34 },
      { header: 'Categoría', key: 'curso_categoria', width: 16 },
      { header: 'Área', key: 'area_propietaria', width: 18 },
      { header: 'Cédula', key: 'identificacion', width: 15 },
      { header: 'Colaborador', key: 'trabajador_nombre', width: 30 },
      { header: 'Cargo', key: 'cargo', width: 26 },
      { header: 'Regional', key: 'regional', width: 18 },
      { header: 'Operación', key: 'operacion', width: 24 },
      { header: 'Estado', key: 'estado', width: 14 },
      { header: 'Progreso (%)', key: 'progreso_pct', width: 13 },
      { header: 'Mejor Puntaje (%)', key: 'mejor_puntaje', width: 16 },
      { header: 'Intentos', key: 'intentos_usados', width: 10 },
      { header: 'Fecha Completado', key: 'fecha_completado', width: 20 },
      { header: 'Código Certificado', key: 'codigo_certificado', width: 24 },
      { header: 'URL Certificado', key: 'certificado_url', width: 42 },
    ];

    ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
    ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B2A5E' } };

    data.filas.forEach((f) => {
      ws.addRow({
        ...f,
        mejor_puntaje: f.mejor_puntaje !== null && f.mejor_puntaje !== undefined ? Number(f.mejor_puntaje) : '',
        fecha_completado: f.fecha_completado ? new Date(f.fecha_completado).toLocaleString('es-CO', { timeZone: 'America/Bogota' }) : '',
      });
    });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="logyser-educativo-seguimiento-${new Date().toISOString().slice(0, 10)}.xlsx"`);
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    responderError(res, err, 'Error exportando Excel de seguimiento');
  }
});

adminRouter.get('/trabajadores', async (req, res) => {
  try {
    const auth = await validarAccesoAdmin(req, res);
    if (!auth) return;
    const trabajadores = await eduService.buscarTrabajadoresActivos(req.query.q);
    res.json({ ok: true, trabajadores });
  } catch (err) {
    responderError(res, err, 'Error buscando trabajadores');
  }
});

adminRouter.post('/audiencia-preview', async (req, res) => {
  try {
    const auth = await validarAccesoAdmin(req, res);
    if (!auth) return;
    const body = req.body || {};
    const data = await eduService.obtenerAudienciaPreview(
      body.alcance_tipo,
      body.alcance_filtro,
      body.manualIdentificaciones
    );
    res.json({ ok: true, ...data });
  } catch (err) {
    responderError(res, err, 'Error consultando colaboradores de la audiencia');
  }
});

// ════════════════════════════════════════════════════════════════════════════
// RUTAS COLABORADOR (/empleado/api/capacitaciones/*)
// ════════════════════════════════════════════════════════════════════════════

empleadoRouter.get('/cursos', async (req, res) => {
  try {
    const idVinc = req.query.idvinculacion || req.query.idVinculacion || '';
    if (!idVinc) return res.status(400).json({ ok: false, error: 'idvinculacion requerido' });
    const data = await eduService.listarCursosParaEmpleado(idVinc);
    if (!data) return res.status(404).json({ ok: false, error: 'Vinculación no encontrada' });
    res.json({ ok: true, ...data });
  } catch (err) {
    responderError(res, err, 'Error consultando tus capacitaciones');
  }
});

empleadoRouter.get('/cursos/:id', async (req, res) => {
  try {
    const idVinc = req.query.idvinculacion || req.query.idVinculacion || '';
    if (!idVinc) return res.status(400).json({ ok: false, error: 'idvinculacion requerido' });
    const data = await eduService.obtenerDetalleCursoEmpleado(idVinc, Number(req.params.id));
    if (!data) return res.status(404).json({ ok: false, error: 'Curso no encontrado' });
    res.json({ ok: true, ...data });
  } catch (err) {
    responderError(res, err, 'Error cargando el curso');
  }
});

empleadoRouter.post('/cursos/:id/lecciones/:leccionId/completar', async (req, res) => {
  try {
    const idVinc = req.body?.idvinculacion || req.body?.idVinculacion || req.query.idvinculacion || '';
    if (!idVinc) return res.status(400).json({ ok: false, error: 'idvinculacion requerido' });
    const resultado = await eduService.marcarLeccionCompletadaEmpleado(
      idVinc,
      Number(req.params.id),
      Number(req.params.leccionId),
      req.body?.segundosVistos || 0
    );
    res.json({ ok: true, ...resultado });
  } catch (err) {
    responderError(res, err, 'Error guardando avance de la lección');
  }
});

empleadoRouter.post('/cursos/:id/evaluacion', async (req, res) => {
  try {
    const idVinc = req.body?.idvinculacion || req.body?.idVinculacion || req.query.idvinculacion || '';
    if (!idVinc) return res.status(400).json({ ok: false, error: 'idvinculacion requerido' });
    const resultado = await eduService.calificarEvaluacionEmpleado(
      idVinc,
      Number(req.params.id),
      req.body?.respuestas || {}
    );
    res.json({ ok: true, ...resultado });
  } catch (err) {
    responderError(res, err, 'Error calificando evaluación');
  }
});

empleadoRouter.get('/cursos/:id/firma-previa', async (req, res) => {
  try {
    const idVinc = req.query.idvinculacion || req.query.idVinculacion || '';
    if (!idVinc) return res.status(400).json({ ok: false, error: 'idvinculacion requerido' });
    const resultado = await eduService.obtenerFirmaPreviaEmpleado(idVinc, Number(req.params.id));
    res.json({ ok: true, ...resultado });
  } catch (err) {
    responderError(res, err, 'Error consultando firma registrada');
  }
});

empleadoRouter.post('/cursos/:id/firmar-documento', async (req, res) => {
  try {
    const idVinc = req.body?.idvinculacion || req.body?.idVinculacion || req.query.idvinculacion || '';
    if (!idVinc) return res.status(400).json({ ok: false, error: 'idvinculacion requerido' });
    const resultado = await eduService.firmarYEmitirDocumentoEvaluacion(
      idVinc,
      Number(req.params.id),
      {
        aceptarExistente: !!req.body?.aceptarExistente,
        firmaBase64: req.body?.firmaBase64 || null,
      }
    );
    res.json({ ok: true, ...resultado });
  } catch (err) {
    responderError(res, err, 'Error confirmando firma y generando documento');
  }
});

module.exports = {
  educativoAdminRouter: adminRouter,
  educativoEmpleadoRouter: empleadoRouter,
};
