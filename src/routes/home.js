'use strict';

// ── Rutas del Home Corporativo (/home) ──────────────────────────────────────
// 100% protegido por sesión firmada (requerirSesion). Cero dependencia de ?usuario=.

const express = require('express');
const path = require('path');
const { requerirSesion } = require('../middleware/sesion');
const homeService = require('../services/homeService');
const { menuDelRol, accesoSeccion } = require('../services/maestroMenu');
const { listarColaboradoresDirectorio } = require('../services/firmaSyncService');

const router = express.Router();
const HTML_VIEW = path.join(__dirname, '../views/home/index.html');

function obtenerIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return req.ip || (req.socket && req.socket.remoteAddress) || null;
}

// Todas las rutas de /home requieren sesión válida
router.use(requerirSesion());

// Vista principal del Home
router.get('/', (req, res) => {
  res.sendFile(HTML_VIEW);
});

// API Bootstrap: usuario de sesión, módulos permitidos, identidad, políticas, mapa de procesos, novedades y resumen de directorio
router.get('/api/bootstrap', async (req, res) => {
  try {
    const sesion = req.sesion;
    const [modulos, novedades, puedePublicar, puedeVerTickets, colaboradores] = await Promise.all([
      menuDelRol(sesion.rol).catch(() => []),
      homeService.listarNovedades().catch(() => []),
      homeService.puedePublicarNovedades(sesion.rol).catch(() => false),
      accesoSeccion('directorio', sesion.rol, 'Tickets').then(Boolean).catch(() => true),
      listarColaboradoresDirectorio().catch(() => []),
    ]);

    const regionales = new Set();
    const areas = new Set();
    for (const c of colaboradores) {
      if (c.regional) regionales.add(String(c.regional).trim().toUpperCase());
      if (c.area) areas.add(String(c.area).trim().toLowerCase());
    }

    const { identidad, politicas, mapaProcesos } = homeService.obtenerContenidoCorporativo();

    return res.json({
      ok: true,
      usuario: {
        id: sesion.id,
        nombre: sesion.nombre,
        rol: sesion.rol,
        cargo: sesion.cargo,
        operacion: sesion.operacion,
        regional: sesion.regional,
        email: sesion.email,
        foto: sesion.foto,
        esSistema: String(sesion.rol || '').trim().toLowerCase() === 'sistema',
      },
      permisos: {
        puedePublicarNovedades: puedePublicar,
        puedeVerTickets,
      },
      modulos,
      identidad,
      politicas,
      mapaProcesos,
      novedades,
      directorioResumen: {
        totalColaboradores: colaboradores.length,
        totalRegionales: regionales.size,
        totalAreas: areas.size,
      },
    });
  } catch (err) {
    console.error('[home] Error en GET /home/api/bootstrap:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo cargar la información del Home.' });
  }
});

// CRUD Novedades
router.get('/api/novedades', async (req, res) => {
  try {
    const novedades = await homeService.listarNovedades();
    return res.json({ ok: true, novedades });
  } catch (err) {
    console.error('[home] Error listando novedades:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudieron cargar las novedades.' });
  }
});

router.post('/api/novedades', async (req, res) => {
  try {
    const r = await homeService.crearNovedad(req.sesion, req.body, { ip: obtenerIp(req) });
    if (!r.ok) return res.status(r.status || 400).json({ ok: false, error: r.error });
    const novedades = await homeService.listarNovedades();
    return res.json({ ok: true, id: r.id, novedades });
  } catch (err) {
    console.error('[home] Error creando novedad:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo publicar la novedad.' });
  }
});

router.put('/api/novedades/:id', async (req, res) => {
  try {
    const r = await homeService.editarNovedad(req.sesion, req.params.id, req.body, { ip: obtenerIp(req) });
    if (!r.ok) return res.status(r.status || 400).json({ ok: false, error: r.error });
    const novedades = await homeService.listarNovedades();
    return res.json({ ok: true, id: r.id, novedades });
  } catch (err) {
    console.error('[home] Error editando novedad:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo actualizar la novedad.' });
  }
});

router.delete('/api/novedades/:id', async (req, res) => {
  try {
    const r = await homeService.archivarNovedad(req.sesion, req.params.id, { ip: obtenerIp(req) });
    if (!r.ok) return res.status(r.status || 400).json({ ok: false, error: r.error });
    const novedades = await homeService.listarNovedades();
    return res.json({ ok: true, id: r.id, novedades });
  } catch (err) {
    console.error('[home] Error archivando novedad:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo archivar la novedad.' });
  }
});

module.exports = router;
