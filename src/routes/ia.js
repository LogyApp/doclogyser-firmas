'use strict';

// ── Rutas del Agente IA Gemini (/ia) ────────────────────────────────────────
// 100% protegido por sesión firmada (requerirSesion) + Maestro_Menu (Modulo='ia').

const express = require('express');
const path = require('path');
const { requerirSesion } = require('../middleware/sesion');
const { computarAccesoIA, resolverContextoModulosUsuario } = require('../services/iaPermisos');
const { obtenerConfigEfectivaIA, puedeUsarModeloAvanzado, puedeAccionesAsistidas } = require('../services/iaConfig');
const { construirHerramientasParaUsuario } = require('../services/iaTools');
const iaAgent = require('../services/iaAgentService');
const iaConocimiento = require('../services/iaConocimiento');
const iaBloqueD = require('../services/iaBloqueD');
const iaRag = require('../services/iaRag');

const router = express.Router();
const HTML_VIEW = path.join(__dirname, '../views/ia/index.html');

router.use(requerirSesion());

function obtenerIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return req.ip || (req.socket && req.socket.remoteAddress) || null;
}

function paginaSinAcceso(mensaje) {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Asistente IA — LOG&amp;SER</title><link rel="preconnect" href="https://fonts.googleapis.com"><link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet"></head>
<body style="font-family:'Inter', system-ui, -apple-system, 'Segoe UI', sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f4f6fb;color:#1B2A5E">
<div style="text-align:center;padding:24px;max-width:460px">
  <h2>Asistente IA</h2>
  <p style="margin-top:10px;color:#475569">${String(mensaje).replace(/[<>&]/g, '')}</p>
  <p style="margin-top:18px"><a href="/home" style="color:#1B2A5E;font-weight:700">Volver al Home</a></p>
</div></body></html>`;
}

async function exigirAccesoIA(req, res, { requiereConsumo = false, requiereFichas = false } = {}) {
  const acceso = await computarAccesoIA(req.sesion.id);
  const okAsistente = !requiereConsumo && !requiereFichas && acceso && acceso.puedeUsarAsistente;
  const okConsumo = requiereConsumo && acceso && acceso.puedeVerConsumo;
  const okFichas = requiereFichas && acceso && acceso.puedeGestionarFichas;
  if (!acceso || (!okAsistente && !okConsumo && !okFichas)) {
    res.status(403).json({ ok: false, error: 'Tu rol no tiene acceso a esta sección del Agente IA.' });
    return null;
  }
  return acceso;
}

// Vista principal
router.get('/', async (req, res) => {
  try {
    const acceso = await computarAccesoIA(req.sesion.id);
    if (!acceso) {
      return res.status(403).send(paginaSinAcceso('Tu rol aún no tiene habilitado el Asistente IA en Maestro_Menu.'));
    }
    return res.sendFile(HTML_VIEW);
  } catch (err) {
    console.error('[ia] GET /:', err.message);
    return res.status(500).send(paginaSinAcceso('No se pudo cargar el Asistente IA.'));
  }
});

// Bootstrap: permisos, módulos, herramientas autorizadas, cuota del día y conversaciones
router.get('/api/bootstrap', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res);
    if (!acceso) return;

    const [config, contextoModulos, conversaciones, usadasHoy, perfil] = await Promise.all([
      obtenerConfigEfectivaIA(),
      resolverContextoModulosUsuario(acceso.usuarioId, acceso.rol),
      iaAgent.listarConversacionesUsuario(acceso.usuarioId),
      iaAgent.contarConsultasHoyUsuario(acceso.usuarioId),
      iaBloqueD.obtenerPerfilUsuario(acceso.usuarioId),
    ]);

    const { resumenDisponibles } = construirHerramientasParaUsuario({
      accesoIA: acceso,
      contextoModulos,
      limiteFilas: config.limiteFilasTool,
      habilitarNavegacion: config.habilitarNavegacion,
      habilitarRag: config.habilitarRag,
      habilitarSalud: config.habilitarSalud,
      habilitarPerfilApariencia: config.habilitarPerfilApariencia,
      permitirAccionesAsistidas: puedeAccionesAsistidas(config, acceso.rol),
    });

    return res.json({
      ok: true,
      usuario: {
        id: acceso.usuarioId,
        nombre: acceso.usuarioNombre,
        rol: acceso.rol,
        cargo: acceso.cargo,
        regional: acceso.regional,
        operacion: acceso.operacion,
      },
      permisos: {
        puedeUsarAsistente: acceso.puedeUsarAsistente,
        puedeVerConsumo: acceso.puedeVerConsumo,
        puedeGestionarFichas: acceso.puedeGestionarFichas,
        puedeModeloAvanzado: puedeUsarModeloAvanzado(config, acceso.rol),
        puedeAccionesAsistidas: puedeAccionesAsistidas(config, acceso.rol),
      },
      perfil,
      config: {
        habilitado: config.habilitado,
        nombreAsistente: config.nombreAsistente,
        regionVertex: config.regionVertex,
        modeloDefecto: config.modeloDefecto,
        modeloAvanzado: config.modeloAvanzado,
        limiteDiarioUsuario: config.limiteDiarioUsuario,
        consultasHoy: usadasHoy,
      },
      modulosActivos: contextoModulos.modulosActivos,
      herramientas: resumenDisponibles,
      conversaciones,
    });
  } catch (err) {
    console.error('[ia] GET /api/bootstrap:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo inicializar el Asistente IA.' });
  }
});

// Listar conversaciones activas del usuario
router.get('/api/conversaciones', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res);
    if (!acceso) return;
    const conversaciones = await iaAgent.listarConversacionesUsuario(acceso.usuarioId);
    return res.json({ ok: true, conversaciones });
  } catch (err) {
    console.error('[ia] GET /api/conversaciones:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudieron listar las conversaciones.' });
  }
});

// Mensajes de una conversación propia
router.get('/api/conversaciones/:id', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res);
    if (!acceso) return;
    const data = await iaAgent.obtenerMensajesConversacion(acceso.usuarioId, req.params.id);
    if (!data) return res.status(404).json({ ok: false, error: 'Conversación no encontrada.' });
    return res.json({ ok: true, ...data });
  } catch (err) {
    console.error('[ia] GET /api/conversaciones/:id:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo cargar la conversación.' });
  }
});

// Archivar conversación propia (borrado lógico)
router.delete('/api/conversaciones/:id', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res);
    if (!acceso) return;
    const ok = await iaAgent.archivarConversacion(acceso.usuarioId, req.params.id);
    if (!ok) return res.status(404).json({ ok: false, error: 'Conversación no encontrada.' });
    return res.json({ ok: true });
  } catch (err) {
    console.error('[ia] DELETE /api/conversaciones/:id:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo archivar la conversación.' });
  }
});

// Enviar mensaje al Agente Gemini (respuesta progresiva SSE)
router.post('/api/chat-stream', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res);
    if (!acceso) return;

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    if (typeof res.flushHeaders === 'function') res.flushHeaders();

    let clienteCerrado = false;
    req.on('close', () => { clienteCerrado = true; });

    const enviarEvento = (obj) => {
      if (clienteCerrado || res.writableEnded) return;
      res.write(`data: ${JSON.stringify(obj)}\n\n`);
    };

    const { mensaje, conversacionId, moduloContexto, rutaActual, usarModeloAvanzado } = req.body || {};
    const resultado = await iaAgent.procesarMensajeChat({
      accesoIA: acceso,
      mensaje,
      conversacionId: conversacionId || null,
      moduloContexto: moduloContexto || 'ia',
      rutaActual: rutaActual || '',
      usarModeloAvanzado: Boolean(usarModeloAvanzado),
      ip: obtenerIp(req),
      onEvento: enviarEvento,
    });

    if (!resultado.ok) {
      enviarEvento({ tipo: 'error', error: resultado.error, detalleTecnico: resultado.detalleTecnico });
    } else {
      enviarEvento({ tipo: 'fin', ...resultado });
    }
    if (!res.writableEnded) res.end();
  } catch (err) {
    console.error('[ia] POST /api/chat-stream:', err.message);
    if (!res.headersSent) {
      return res.status(500).json({ ok: false, error: 'Error procesando la consulta en streaming.' });
    }
    try {
      res.write(`data: ${JSON.stringify({ tipo: 'error', error: 'Error procesando la consulta.' })}\n\n`);
      res.end();
    } catch (_) {}
  }
});

// Enviar mensaje al Agente Gemini (JSON clásico de respaldo)
router.post('/api/chat', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res);
    if (!acceso) return;

    const { mensaje, conversacionId, moduloContexto, rutaActual, usarModeloAvanzado } = req.body || {};
    const resultado = await iaAgent.procesarMensajeChat({
      accesoIA: acceso,
      mensaje,
      conversacionId: conversacionId || null,
      moduloContexto: moduloContexto || 'ia',
      rutaActual: rutaActual || '',
      usarModeloAvanzado: Boolean(usarModeloAvanzado),
      ip: obtenerIp(req),
    });

    if (!resultado.ok) {
      return res.status(resultado.status || 400).json(resultado);
    }
    return res.json(resultado);
  } catch (err) {
    console.error('[ia] POST /api/chat:', err.message);
    return res.status(500).json({ ok: false, error: 'Error procesando la consulta.' });
  }
});

// Tablero de consumo y auditoría (solo roles con sección 'Consumo' en Maestro_Menu)
router.get('/api/consumo', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res, { requiereConsumo: true });
    if (!acceso) return;
    const resumen = await iaAgent.obtenerResumenConsumo({ mes: req.query.mes });
    return res.json({ ok: true, ...resumen });
  } catch (err) {
    console.error('[ia] GET /api/consumo:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo consultar el consumo de IA.' });
  }
});

// ── Administración de Fichas de Conocimiento (IA_Fichas) ────────────────────
router.get('/api/fichas', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res, { requiereFichas: true });
    if (!acceso) return;
    const fichas = await iaConocimiento.listarFichasAdmin({
      modulo: req.query.modulo || '',
      estado: req.query.estado || '',
    });
    return res.json({ ok: true, fichas });
  } catch (err) {
    console.error('[ia] GET /api/fichas:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudieron listar las fichas.' });
  }
});

router.post('/api/fichas', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res, { requiereFichas: true });
    if (!acceso) return;
    const b = req.body || {};
    const r = await iaConocimiento.crearOActualizarFicha({
      clave: b.clave,
      modulo: b.modulo,
      seccion: b.seccion,
      ruta: b.ruta,
      tipo: b.tipo,
      titulo: b.titulo,
      contenido: b.contenido,
      revisorArea: b.revisorArea || 'sistema',
      aprobadaPor: acceso.usuarioNombre,
      aprobar: Boolean(b.aprobar),
    });
    if (!r.ok) return res.status(400).json(r);
    return res.json(r);
  } catch (err) {
    console.error('[ia] POST /api/fichas:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo guardar la ficha.' });
  }
});

router.put('/api/fichas/:id', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res, { requiereFichas: true });
    if (!acceso) return;
    const b = req.body || {};
    const r = await iaConocimiento.crearOActualizarFicha({
      id: req.params.id,
      clave: b.clave,
      modulo: b.modulo,
      seccion: b.seccion,
      ruta: b.ruta,
      tipo: b.tipo,
      titulo: b.titulo,
      contenido: b.contenido,
      revisorArea: b.revisorArea || 'sistema',
      aprobadaPor: acceso.usuarioNombre,
      aprobar: Boolean(b.aprobar),
    });
    if (!r.ok) return res.status(400).json(r);
    return res.json(r);
  } catch (err) {
    console.error('[ia] PUT /api/fichas/:id:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo actualizar la ficha.' });
  }
});

router.post('/api/fichas/:id/estado', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res, { requiereFichas: true });
    if (!acceso) return;
    const estado = String((req.body || {}).estado || '').trim().toLowerCase();
    const r = await iaConocimiento.cambiarEstadoFicha(req.params.id, estado, acceso.usuarioNombre);
    if (!r.ok) return res.status(400).json(r);
    return res.json(r);
  } catch (err) {
    console.error('[ia] POST /api/fichas/:id/estado:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo cambiar el estado de la ficha.' });
  }
});

// ── Bloque D: Perfil/Apariencia por usuario y Propuestas Confirmables ───────
router.put('/api/perfil', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res);
    if (!acceso) return;
    const r = await iaBloqueD.guardarPerfilUsuario(acceso.usuarioId, req.body || {});
    if (!r.ok) return res.status(400).json(r);
    return res.json(r);
  } catch (err) {
    console.error('[ia] PUT /api/perfil:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudieron guardar las preferencias.' });
  }
});

router.delete('/api/perfil', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res);
    if (!acceso) return;
    const r = await iaBloqueD.olvidarPerfilUsuario(acceso.usuarioId);
    return res.json(r);
  } catch (err) {
    console.error('[ia] DELETE /api/perfil:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudieron borrar las preferencias.' });
  }
});

router.post('/api/propuestas/:id/confirmar', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res);
    if (!acceso) return;
    const r = await iaBloqueD.confirmarPropuesta(req, acceso, req.params.id);
    if (!r.ok) return res.status(r.status || 400).json(r);
    return res.json(r);
  } catch (err) {
    console.error('[ia] POST /api/propuestas/:id/confirmar:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo confirmar la propuesta.' });
  }
});

router.post('/api/propuestas/:id/cancelar', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res);
    if (!acceso) return;
    const r = await iaBloqueD.cancelarPropuesta(acceso.usuarioId, req.params.id);
    if (!r.ok) return res.status(400).json(r);
    return res.json(r);
  } catch (err) {
    console.error('[ia] POST /api/propuestas/:id/cancelar:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo cancelar la propuesta.' });
  }
});

// ── RAG: Documentos normativos y PDFs corporativos indexados ────────────────
router.get('/api/documentos', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res, { requiereFichas: true });
    if (!acceso) return;
    const documentos = await iaRag.resumenDocumentosIndexados();
    return res.json({ ok: true, documentos });
  } catch (err) {
    console.error('[ia] GET /api/documentos:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudieron consultar los documentos indexados.' });
  }
});

router.post('/api/documentos/indexar', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res, { requiereFichas: true });
    if (!acceso) return;
    const forzar = Boolean(req.body && req.body.forzar);
    const reporte = await iaRag.indexarDocumentosCorporativos({ forzar });
    const documentos = await iaRag.resumenDocumentosIndexados();
    return res.json({ ok: true, reporte, documentos });
  } catch (err) {
    console.error('[ia] POST /api/documentos/indexar:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudieron indexar los documentos normativos.' });
  }
});

module.exports = router;
