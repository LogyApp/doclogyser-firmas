'use strict';

// ── Pool MySQL dedicado de SOLO LECTURA para consultas de LIA ────────────────
// Si existen las variables de entorno IA_DB_USER e IA_DB_PASSWORD (por ejemplo
// el usuario 'ia_lectura' con permisos únicamente GRANT SELECT en Cloud SQL),
// usa un pool propio de máx. 2 conexiones con ese usuario restringido.
// Si no están configuradas, usa transparentemente el pool principal de la app.

const mysql = require('mysql2/promise');
const poolPrincipal = require('./db');

let poolLectura = null;
let usandoUsuarioDedicado = false;

function obtenerPoolLecturaIA() {
  if (poolLectura) return poolLectura;

  const user = String(process.env.IA_DB_USER || '').trim();
  const password = process.env.IA_DB_PASSWORD;
  if (!user || !password) {
    poolLectura = poolPrincipal;
    usandoUsuarioDedicado = false;
    return poolLectura;
  }

  const socketPath =
    process.env.INSTANCE_UNIX_SOCKET ||
    (process.env.INSTANCE_CONNECTION_NAME ? `/cloudsql/${process.env.INSTANCE_CONNECTION_NAME}` : null);

  const cfg = {
    user,
    password,
    database: process.env.DB_NAME,
    waitForConnections: true,
    connectionLimit: Math.min(4, Math.max(1, parseInt(process.env.IA_DB_POOL_LIMIT, 10) || 2)),
    maxIdle: 2,
    idleTimeout: 60000,
    connectTimeout: 30000,
    charset: 'utf8mb4',
    timezone: '-05:00',
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
  };

  if (socketPath) {
    cfg.socketPath = socketPath;
  } else {
    cfg.host = process.env.DB_HOST || '127.0.0.1';
    cfg.port = parseInt(process.env.DB_PORT, 10) || 3306;
  }

  poolLectura = mysql.createPool(cfg);
  usandoUsuarioDedicado = true;
  poolLectura.on('connection', (conn) => {
    conn.query("SET time_zone = '-05:00'");
  });
  poolLectura.on('error', (err) => {
    console.error('[iaDbLectura] Error en pool de solo lectura:', err.message);
  });
  console.log(`[iaDbLectura] Pool dedicado de solo lectura activo (usuario=${user}, límite=${cfg.connectionLimit}).`);
  return poolLectura;
}

module.exports = {
  execute: (...args) => obtenerPoolLecturaIA().execute(...args),
  query: (...args) => obtenerPoolLecturaIA().query(...args),
  obtenerPoolLecturaIA,
  esUsuarioLecturaDedicado: () => {
    obtenerPoolLecturaIA();
    return usandoUsuarioDedicado;
  },
};
