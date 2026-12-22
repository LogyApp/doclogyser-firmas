const mysql = require('mysql2/promise');

// Dos conexiones separadas, con usuarios de MySQL distintos:
//   lectura  (ia_lectura):  solo SELECT. Es la única que usan las consultas de datos de la IA.
//   registro (ia_registro): escribe solo en las tablas IA_* (sesiones, conversaciones, fichas).
// Pools pequeños para no competir con el pool de la plataforma.
// Mismo transporte que la plataforma (src/services/db.js): socket de Cloud SQL en Cloud Run,
// host/puerto en local.
function transporte() {
  const socketPath = process.env.INSTANCE_UNIX_SOCKET ||
    (process.env.INSTANCE_CONNECTION_NAME ? `/cloudsql/${process.env.INSTANCE_CONNECTION_NAME}` : null);
  if (socketPath) return { socketPath };
  return { host: process.env.DB_HOST || '127.0.0.1', port: parseInt(process.env.DB_PORT, 10) || 3306 };
}

function crearPool(usuario, password, limite) {
  return mysql.createPool({
    ...transporte(),
    database: process.env.DB_NAME,
    user: usuario,
    password,
    waitForConnections: true,
    connectionLimit: limite,
    maxIdle: limite,
    idleTimeout: 60000,
    queueLimit: 20,
    charset: 'utf8mb4',
    timezone: '-05:00',
  });
}

let lectura = null;
let registro = null;

function poolLectura() {
  if (!lectura) lectura = crearPool(process.env.IA_LECTURA_USER || 'ia_lectura', process.env.IA_LECTURA_PASSWORD, 2);
  return lectura;
}

function poolRegistro() {
  if (!registro) registro = crearPool(process.env.IA_REGISTRO_USER || 'ia_registro', process.env.IA_REGISTRO_PASSWORD, 2);
  return registro;
}

// salud (ia_salud): el ÚNICO usuario que puede leer diagnósticos, y solo esas columnas (sin nombres,
// cédulas ni soportes). Si no está configurado, devuelve null y la salud queda bloqueada.
let salud = null;
function poolSalud() {
  if (!process.env.IA_SALUD_PASSWORD) return null;
  if (!salud) salud = crearPool(process.env.IA_SALUD_USER || 'ia_salud', process.env.IA_SALUD_PASSWORD, 1);
  return salud;
}

// sistema (ia_sistema): consulta global SOLO para el rol Sistema. Tiene SELECT sobre toda la base
// menos las columnas de contraseñas, tokens y secretos (ver scripts/asistente-permisos-sistema.js).
// Si no está configurado, devuelve null y el modo global no se ofrece.
let sistema = null;
function poolSistema() {
  if (!process.env.IA_SISTEMA_PASSWORD) return null;
  if (!sistema) sistema = crearPool(process.env.IA_SISTEMA_USER || 'ia_sistema', process.env.IA_SISTEMA_PASSWORD, 2);
  return sistema;
}

async function cerrar() {
  await Promise.all([lectura && lectura.end(), registro && registro.end(), salud && salud.end(), sistema && sistema.end()]);
  lectura = null;
  registro = null;
  salud = null;
  sistema = null;
}

module.exports = { poolLectura, poolRegistro, poolSalud, poolSistema, cerrar };
