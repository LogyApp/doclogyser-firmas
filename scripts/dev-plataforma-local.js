// Arranca la PLATAFORMA COMPLETA (app.js, todos los módulos) 100 % en local, para probar con Logy.
//
// Uso:  node scripts/dev-plataforma-local.js
// Abre: http://localhost:3000/nomina?usuario=prueba.lider
//
// Candados: usa .env.asistente.local (nunca el .env de producción), se niega a arrancar si la base
// o el correo no son de este equipo, y apaga siempre las tareas programadas (PDF, correos, etc.).
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env.asistente.local') });

const LOCALES = ['127.0.0.1', 'localhost'];
const esLocal = (v) => LOCALES.includes(String(v || '').trim());
if (!esLocal(process.env.DB_HOST) || process.env.INSTANCE_CONNECTION_NAME || process.env.INSTANCE_UNIX_SOCKET) {
  console.error('[plataforma-local] Bloqueado: la base de datos no es local.');
  process.exit(1);
}
if (!esLocal(process.env.SMTP_HOST)) {
  console.error('[plataforma-local] Bloqueado: el correo no va a MailHog local.');
  process.exit(1);
}
process.env.DISABLE_BACKGROUND_JOBS = 'true';

require('../app');
