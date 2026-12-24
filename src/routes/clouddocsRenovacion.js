// Cloud-Docs › Renovación de documentos (/cloud-docs/api/renovacion...). Lógica: services/renovacionDocs.js.
// Acceso: Maestro_Menu clouddocs / RenovacionDocs; los trabajadores, dentro del alcance del rol en Cloud-Docs.
const express = require('express');
const pool = require('../services/db');
const auditoria = require('../services/auditoria');
const renovacion = require('../services/renovacionDocs');
const cobertura = require('../services/renovacionCobertura');
const configGeneral = require('../services/configClouddocsGeneral');
const { computarAccesoCloudDocs } = require('../services/clouddocsAccess');
const { enviarCorreoPortalTrabajador } = require('../services/clouddocsFirmas');
const { urlFirmaRegistrada } = require('../services/firmaUsuario');
const { generarXlsx, nombreArchivo } = require('../services/exportarReporte');

const router = express.Router();

async function accesoRenovacion(req, res) {
  const usuario = req.query.usuario || (req.body && req.body.usuario);
  if (!usuario) { res.status(400).json({ error: 'usuario requerido' }); return null; }
  const acceso = await computarAccesoCloudDocs(pool, usuario);
  if (!acceso || !renovacion.tieneSeccion(acceso)) { res.status(403).json({ error: 'Su rol no tiene acceso a Renovación de documentos.' }); return null; }
  return acceso;
}

const baseUrl = (req) => `${req.protocol}://${req.get('host')}`;

// Documentos que se pueden renovar, regionales y operaciones del alcance, y si quien crea tiene firma registrada
// (EVIN, INGE y el Compromiso SST llevan la firma de quien los habilita)
router.get('/api/renovacion/opciones', async (req, res) => {
  try {
    const acceso = await accesoRenovacion(req, res);
    if (!acceso) return;
    res.json({
      documentos: await renovacion.documentosDisponibles(),
      opsPorRegional: acceso.opsPorRegional || {},
      tieneFirma: !!(await urlFirmaRegistrada(acceso.usuarioId).catch(() => null)),
      maxTrabajadores: await configGeneral.maxTrabajadoresRenovacion(),
      puedeEliminar: await configGeneral.puedeEliminarRenovacion(acceso.rol),
    });
  } catch (err) {
    console.error('[renovacion] GET opciones:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/renovacion/trabajadores', async (req, res) => {
  try {
    const acceso = await accesoRenovacion(req, res);
    if (!acceso) return;
    const regional = String(req.query.regional || '').trim();
    const operacion = String(req.query.operacion || '').trim();
    if (!regional && !operacion) return res.status(400).json({ error: 'Escoja la regional o la operación.' });
    res.json(await renovacion.trabajadoresActivos(acceso, { regional, operacion }));
  } catch (err) {
    console.error('[renovacion] GET trabajadores:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/renovacion/cobertura', async (req, res) => {
  try {
    const acceso = await accesoRenovacion(req, res);
    if (!acceso) return;
    res.json(await cobertura.cobertura(acceso, { forzar: req.query.refrescar === '1' }));
  } catch (err) {
    console.error('[renovacion] GET cobertura:', err);
    res.status(500).json({ error: 'No se pudo calcular la cobertura de la renovación.' });
  }
});

router.get('/api/renovacion', async (req, res) => {
  try {
    const acceso = await accesoRenovacion(req, res);
    if (!acceso) return;
    await renovacion.conciliar();
    res.json(await renovacion.listar(acceso));
  } catch (err) {
    console.error('[renovacion] GET listado:', err);
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/renovacion/:id', async (req, res) => {
  try {
    const acceso = await accesoRenovacion(req, res);
    if (!acceso) return;
    const d = await renovacion.detalle(req.params.id, acceso, baseUrl(req));
    if (!d) return res.status(404).json({ error: 'Renovación no encontrada.' });
    d.puedeEliminar = await configGeneral.puedeEliminarRenovacion(acceso.rol);
    res.json(d);
  } catch (err) {
    console.error('[renovacion] GET detalle:', err);
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/renovacion', express.json({ limit: '1mb' }), async (req, res) => {
  try {
    const acceso = await accesoRenovacion(req, res);
    if (!acceso) return;
    const b = req.body || {};
    const r = await renovacion.crear({
      nombre: b.nombre, docsSeleccion: b.docsSeleccion, docsSst: b.docsSst, identificaciones: b.identificaciones, acceso,
    });
    if (r.status && !r.ok) return res.status(r.status).json(r);
    // Auditoría: la renovación creada (los documentos anteriores solo cambian cuando el trabajador firma)
    try {
      const ctx = auditoria.contexto(req, acceso);
      await auditoria.registrar(null, ctx, {
        modulo: 'CloudDocs', seccion: renovacion.SECCION_MENU, tabla: 'Dynamic_renovacion_docs', registroId: r.idRenovacion,
        referencia: r.nombre, accion: 'CREAR',
        cambios: {
          Nombre: { antes: null, despues: r.nombre },
          'Documentos de Selección': { antes: null, despues: (b.docsSeleccion || []).join(', ') || null },
          'Documentos SST': { antes: null, despues: (b.docsSst || []).join(', ') || null },
          Trabajadores: { antes: null, despues: r.trabajadores },
          'Documentos generados': { antes: null, despues: r.creados },
        },
      });
    } catch (e) { console.error('[renovacion] auditoría:', e.message); }
    console.log(`[renovacion] ${acceso.usuarioId} creó "${r.nombre}": ${r.creados} documentos para ${r.trabajadores} trabajadores, ${r.omitidos.length} omitidos`);
    res.json(r);
  } catch (err) {
    console.error('[renovacion] POST crear:', err);
    res.status(500).json({ error: err.message });
  }
});

// Eliminar una renovación completa (Config_Parametros CloudDocs / RenovacionDocs; sin fila, Sistema)
router.delete('/api/renovacion/:id', async (req, res) => {
  try {
    const acceso = await accesoRenovacion(req, res);
    if (!acceso) return;
    if (!(await configGeneral.puedeEliminarRenovacion(acceso.rol))) {
      return res.status(403).json({ error: 'Su rol no puede eliminar renovaciones.' });
    }
    const r = await renovacion.eliminarRenovacion(req.params.id, acceso, auditoria.contexto(req, acceso));
    if (r.status) return res.status(r.status).json(r);
    console.log(`[renovacion] ${acceso.usuarioId} eliminó "${r.nombre}": ${r.quitados} pendientes quitados, ${r.firmados} firmados conservados`);
    res.json(r);
  } catch (err) {
    console.error('[renovacion] DELETE renovación:', err);
    res.status(500).json({ error: err.message });
  }
});

// Quitar un documento pendiente
router.delete('/api/renovacion/detalle/:idDetalle', async (req, res) => {
  try {
    const acceso = await accesoRenovacion(req, res);
    if (!acceso) return;
    const r = await renovacion.quitar(Number(req.params.idDetalle) || 0, acceso);
    if (r.status) return res.status(r.status).json(r);
    res.json(r);
  } catch (err) {
    console.error('[renovacion] DELETE detalle:', err);
    res.status(500).json({ error: err.message });
  }
});

// Correo con el enlace del portal: a un trabajador o a todos los pendientes con correo
router.post('/api/renovacion/:id/correo', express.json(), async (req, res) => {
  try {
    const acceso = await accesoRenovacion(req, res);
    if (!acceso) return;
    const d = await renovacion.detalle(req.params.id, acceso, baseUrl(req));
    if (!d) return res.status(404).json({ error: 'Renovación no encontrada.' });
    const pedidos = Array.isArray(req.body && req.body.identificaciones) ? req.body.identificaciones.map(String) : null;
    const destino = d.trabajadores.filter((t) => (pedidos ? pedidos.includes(t.identificacion) : t.firmados < t.total));
    const enviados = [];
    const fallidos = [];
    for (const t of destino) {
      if (!t.correo) { fallidos.push({ identificacion: t.identificacion, trabajador: t.trabajador, motivo: 'Sin correo registrado' }); continue; }
      try {
        await enviarCorreoPortalTrabajador({ identificacion: t.identificacion, correo: t.correo, telefono: t.telefono,
          baseUrl: baseUrl(req), usuario: acceso.usuarioId, portalUrl: t.portalUrl, renovacion: true });
        enviados.push(t.identificacion);
      } catch (e) {
        fallidos.push({ identificacion: t.identificacion, trabajador: t.trabajador, motivo: e.message });
      }
    }
    res.json({ ok: true, enviados: enviados.length, fallidos });
  } catch (err) {
    console.error('[renovacion] POST correo:', err);
    res.status(500).json({ error: err.message });
  }
});

// Excel de la renovación: una fila por trabajador y documento
const COLUMNAS_EXCEL = [
  { titulo: 'Identificación', campo: 'identificacion', ancho: 16 },
  { titulo: 'Trabajador', campo: 'trabajador', ancho: 34 },
  { titulo: 'Cargo', campo: 'cargo', ancho: 26 },
  { titulo: 'Operación', campo: 'operacion', ancho: 22 },
  { titulo: 'Regional', campo: 'regional', ancho: 14 },
  { titulo: 'Origen', campo: 'origen', ancho: 10 },
  { titulo: 'Documento', campo: 'documento', ancho: 36 },
  { titulo: 'Estado', campo: 'estado', ancho: 12 },
  { titulo: 'Fecha de firma', campo: 'fechaFirma', ancho: 18 },
  { titulo: 'Documento anterior', campo: 'docAnterior', ancho: 50 },
  { titulo: 'Documento nuevo', campo: 'docNuevo', ancho: 50 },
  { titulo: 'Teléfono', campo: 'telefono', ancho: 14 },
  { titulo: 'Correo', campo: 'correo', ancho: 30 },
  { titulo: 'Enlace del portal', campo: 'portalUrl', ancho: 50 },
];
router.get('/api/renovacion/:id/excel', async (req, res) => {
  try {
    const acceso = await accesoRenovacion(req, res);
    if (!acceso) return;
    const d = await renovacion.detalle(req.params.id, acceso, baseUrl(req));
    if (!d) return res.status(404).json({ error: 'Renovación no encontrada.' });
    const filas = d.trabajadores.flatMap((t) => t.docs.map((x) => ({
      identificacion: t.identificacion, trabajador: t.trabajador, cargo: t.cargo, operacion: t.operacion, regional: t.regional,
      origen: x.origen === 'Seleccion' ? 'Selección' : 'SST', documento: x.nombre, estado: x.estado, fechaFirma: x.fechaFirma || '',
      docAnterior: x.docAnterior || '', docNuevo: x.docNuevo || '', telefono: t.telefono, correo: t.correo, portalUrl: t.portalUrl,
    })));
    const archivo = nombreArchivo(`Renovacion_${d.renovacion.nombre.replace(/[^\wÁÉÍÓÚÑáéíóúñ-]+/g, '_').slice(0, 40)}`, 'xlsx');
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(archivo)}"; filename*=UTF-8''${encodeURIComponent(archivo)}`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(generarXlsx({ hoja: 'Renovación', columnas: COLUMNAS_EXCEL, filas }));
  } catch (err) {
    console.error('[renovacion] GET excel:', err);
    if (!res.headersSent) res.status(500).json({ error: err.message });
  }
});

module.exports = router;
