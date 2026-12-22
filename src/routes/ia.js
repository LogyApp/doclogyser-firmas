'use strict';

// ── Rutas del Agente IA Gemini (/ia) ────────────────────────────────────────
// 100% protegido por sesión firmada (requerirSesion) + Maestro_Menu (Modulo='ia').

const express = require('express');
const path = require('path');
const { requerirSesion } = require('../middleware/sesion');
const { computarAccesoIA, resolverContextoModulosUsuario } = require('../services/iaPermisos');
const { obtenerConfigEfectivaIA, puedeUsarModeloAvanzado } = require('../services/iaConfig');
const { construirHerramientasParaUsuario } = require('../services/iaTools');
const iaAgent = require('../services/iaAgentService');

const router = express.Router();
const HTML_VIEW = path.join(__dirname, '../views/ia/index.html');

router.use(requerirSesion());

function obtenerIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return req.ip || (req.socket && req.socket.remoteAddress) || null;
}

function paginaSinAcceso(mensaje) {
  return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>Asistente IA — LOG&amp;SER</title></head>
<body style="font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#f4f6fb;color:#1B2A5E">
<div style="text-align:center;padding:24px;max-width:460px">
  <h2>Asistente IA</h2>
  <p style="margin-top:10px;color:#475569">${String(mensaje).replace(/[<>&]/g, '')}</p>
  <p style="margin-top:18px"><a href="/home" style="color:#1B2A5E;font-weight:700">Volver al Home</a></p>
</div></body></html>`;
}

async function exigirAccesoIA(req, res, { requiereConsumo = false } = {}) {
  const acceso = await computarAccesoIA(req.sesion.id);
  if (!acceso || (!requiereConsumo && !acceso.puedeUsarAsistente) || (requiereConsumo && !acceso.puedeVerConsumo)) {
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

    const [config, contextoModulos, conversaciones, usadasHoy] = await Promise.all([
      obtenerConfigEfectivaIA(),
      resolverContextoModulosUsuario(acceso.usuarioId),
      iaAgent.listarConversacionesUsuario(acceso.usuarioId),
      iaAgent.contarConsultasHoyUsuario(acceso.usuarioId),
    ]);

    const { resumenDisponibles } = construirHerramientasParaUsuario({
      accesoIA: acceso,
      contextoModulos,
      limiteFilas: config.limiteFilasTool,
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
        puedeModeloAvanzado: puedeUsarModeloAvanzado(config, acceso.rol),
      },
      config: {
        habilitado: config.habilitado,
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

// Enviar mensaje al Agente Gemini
router.post('/api/chat', async (req, res) => {
  try {
    const acceso = await exigirAccesoIA(req, res);
    if (!acceso) return;

    const { mensaje, conversacionId, moduloContexto, usarModeloAvanzado } = req.body || {};
    const resultado = await iaAgent.procesarMensajeChat({
      accesoIA: acceso,
      mensaje,
      conversacionId: conversacionId || null,
      moduloContexto: moduloContexto || 'ia',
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

module.exports = router;
