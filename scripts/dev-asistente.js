// Servidor liviano y 100 % LOCAL para probar el Asistente IA, sin levantar los ~70 routers
// ni las tareas programadas de app.js.
//
// Uso:  node scripts/dev-asistente.js
// Abre: http://localhost:3000/nomina?usuario=prueba.lider    (pantalla real de Nómina con el panel)
//       http://127.0.0.1:8025                                (correos capturados por MailHog)
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env.asistente.local') });

const HOSTS_LOCALES = ['127.0.0.1', 'localhost'];
if (!HOSTS_LOCALES.includes(String(process.env.DB_HOST || '').trim())) {
  console.error(`[dev-asistente] Bloqueado: DB_HOST="${process.env.DB_HOST}" no es local.`);
  process.exit(1);
}
if (!HOSTS_LOCALES.includes(String(process.env.SMTP_HOST || '').trim())) {
  console.error(`[dev-asistente] Bloqueado: SMTP_HOST="${process.env.SMTP_HOST}" no es local (los correos deben ir a MailHog).`);
  process.exit(1);
}

const express = require('express');
const asistenteRoutes = require('../src/routes/asistente');

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(path.join(__dirname, '..', 'public')));
app.use('/asistente', asistenteRoutes);

// Pantallas REALES de la plataforma que usan los líderes, contra la misma base LOCAL (datos ficticios).
// Abra: http://localhost:3000/nomina?usuario=prueba.lider
app.use('/nomina', require('../src/routes/nomina'));
app.use('/facturacion', require('../src/routes/facturacion'));
app.use('/perfil', require('../src/routes/perfil')); // menú superior (lanzador) y preferencias
app.get('/', (req, res) => res.redirect('/nomina?usuario=prueba.lider'));

// Página de demostración con la misma estructura que un módulo (barra lateral + contenido).
app.get('/demo', (req, res) => {
  res.send(`<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Demo · Nómina</title>
<style>body{margin:0;font-family:Arial,sans-serif;display:flex;min-height:100vh;background:#f3f4f6}
.sidebar{width:240px;background:#fff;border-right:1px solid #e5e7eb;padding:12px 0}.sidebar-brand{padding:8px 16px;font-weight:bold;color:#1B2A5E}
.nav-list{list-style:none;padding:0;margin:0}.nav-list li{padding:10px 18px;color:#374151}
main{flex:1;padding:24px}</style></head><body>
<div class="sidebar"><div class="sidebar-brand">Logyser · Nómina (demo local)</div>
<ul class="nav-list"><li>Activos</li><li>Retiros</li><li>Traslados</li></ul></div>
<main><h1>Nómina · Retiros (página de prueba)</h1><p>Esta página solo existe en el servidor de desarrollo local.</p></main>
<script src="/js/asistente-panel.js"></script></body></html>`);
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, '127.0.0.1', () => {
  console.log(`[dev-asistente] Base de datos local ${process.env.DB_HOST}:${process.env.DB_PORT} · correos a MailHog`);
  console.log(`[dev-asistente] Abra: http://localhost:${PORT}/nomina?usuario=prueba.lider`);
});
