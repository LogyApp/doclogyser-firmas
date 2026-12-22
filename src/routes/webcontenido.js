'use strict';

// ── Información de la página web (/web-logyser) ─────────────────────────────
// Panel para editar los textos de logyser.com (contacto, horario, misión, valores, cifras).
//   GET  /web-logyser/publico.js → PÚBLICO: los textos editados, para que la web los lea
//   GET  /web-logyser            → panel (sesión)
//   GET  /web-logyser/api        → campos y valores actuales (sesión)
//   PUT  /web-logyser/api        → guardar cambios (sesión + rol con permiso)

const express = require('express');
const path = require('path');
const { requerirSesion } = require('../middleware/sesion');
const webContenido = require('../services/webContenidoService');

const router = express.Router();
const HTML_VIEW = path.join(__dirname, '../views/webcontenido/index.html');

function obtenerIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return req.ip || (req.socket && req.socket.remoteAddress) || null;
}

// Público: la web lo carga con <script>, así no necesita permisos de CORS.
// Solo contiene información pública (la misma que ya se ve en la web).
router.get('/publico.js', async (req, res) => {
  res.type('application/javascript; charset=utf-8');
  res.set('Cache-Control', 'public, max-age=60');
  res.set('X-Content-Type-Options', 'nosniff');
  try {
    const datos = await webContenido.obtenerPublico();
    // \u003c evita que un texto cierre la etiqueta <script>
    const json = JSON.stringify(datos).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    return res.send(`window.LGS_CONTENIDO=${json};`);
  } catch (err) {
    console.error('[webContenido] Error en publico.js:', err.message);
    // Si falla, la web conserva sus textos de siempre
    return res.send('window.LGS_CONTENIDO={};');
  }
});

router.use(requerirSesion());

router.get('/', (req, res) => res.sendFile(HTML_VIEW));

router.get('/api', async (req, res) => {
  try {
    const panel = await webContenido.obtenerPanel(req.sesion.rol);
    return res.json({ ok: true, usuario: { nombre: req.sesion.nombre, rol: req.sesion.rol }, ...panel });
  } catch (err) {
    console.error('[webContenido] Error en GET /api:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo cargar la información de la página web.' });
  }
});

router.put('/api', async (req, res) => {
  try {
    const r = await webContenido.guardar(req.sesion, req.body && req.body.cambios, { ip: obtenerIp(req) });
    if (!r.ok) return res.status(r.status || 400).json({ ok: false, error: r.error, clave: r.clave });
    const panel = await webContenido.obtenerPanel(req.sesion.rol);
    return res.json({ ok: true, guardados: r.guardados, ...panel });
  } catch (err) {
    console.error('[webContenido] Error en PUT /api:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudieron guardar los cambios.' });
  }
});

module.exports = router;
