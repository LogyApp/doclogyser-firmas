'use strict';

// ── Información de la página web logyser.com ────────────────────────────────
//   GET /web-logyser/publico.js → PÚBLICO: los datos de Config_Parametros (Modulo = 'web') para
//   que la web los ponga en su lugar (logyser-web: js/contenido.js).
// Solo lectura y solo información que ya es pública en logyser.com. Se edita en
// Configuración > Parámetros, filtrando el módulo "web".

const express = require('express');
const webContenido = require('../services/webContenidoService');

const router = express.Router();

// La web lo carga con <script>: así no necesita permisos de CORS.
router.get('/publico.js', async (req, res) => {
  res.type('application/javascript; charset=utf-8');
  res.set('Cache-Control', 'public, max-age=60');
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Cross-Origin-Resource-Policy', 'cross-origin');
  try {
    const datos = await webContenido.obtenerPublico();
    // Escapa < y los separadores de línea de JavaScript: ningún texto puede cerrar el <script>.
    const json = JSON.stringify(datos).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
    return res.send(`window.LGS_CONTENIDO=${json};`);
  } catch (err) {
    console.error('[webContenido] Error en publico.js:', err.message);
    // Si falla, la web conserva sus textos de siempre.
    return res.send('window.LGS_CONTENIDO={};');
  }
});

module.exports = router;
