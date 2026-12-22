// Permisos del usuario de MySQL ia_sistema (modo global de Logy, solo rol Sistema).
//
// Uso (con el .env de un usuario administrador de la base):
//   node scripts/asistente-permisos-sistema.js            -> muestra lo que haría, sin cambiar nada
//   node scripts/asistente-permisos-sistema.js --aplicar  -> crea el usuario si falta y aplica los permisos
//
// Da SELECT sobre todas las tablas y vistas de la base, MENOS:
//   - columnas de contraseñas, tokens, llaves y secretos (patrón SECRETO, por columna);
//   - tablas que solo guardan sesiones, tokens o llaves (TABLAS_BLOQUEADAS);
//   - vistas cuya definición usa una columna secreta.
// Vuelva a ejecutarlo cuando se creen tablas nuevas: los permisos son tabla por tabla.
// Si el usuario no existe, se crea con una clave aleatoria que se agrega al .env local (no se muestra).
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mysql = require('mysql2/promise');

const USUARIO = process.env.IA_SISTEMA_USER || 'ia_sistema';
const APLICAR = process.argv.includes('--aplicar');

const SECRETO = /(contrase|password|passwd|clave_hash|contrasena_hash|token|secret|private|api_?key|credencial|csrf|session_id|session_token|sesion_hash|reset_)/i;
const NO_SECRETO = [/_expira$/i, /^tokens_(entrada|salida)$/i, /^debe_cambiar/i];
const TABLAS_BLOQUEADAS = new Set([
  'Auth_Tokens_Recuperacion', 'IA_Enlaces', 'IA_Sesiones', 'Panel_Sesiones',
  'facial_sessions', 'facial_vapid_keys', 'tokens_documentos', 'tokens_seleccion',
]);

const esSecreta = (columna) => SECRETO.test(columna) && !NO_SECRETO.some((r) => r.test(columna));
const id = (nombre) => `\`${String(nombre).replace(/`/g, '``')}\``;

async function main() {
  const socketPath = process.env.INSTANCE_UNIX_SOCKET
    || (process.env.INSTANCE_CONNECTION_NAME ? `/cloudsql/${process.env.INSTANCE_CONNECTION_NAME}` : null);
  const c = await mysql.createConnection({
    ...(socketPath ? { socketPath } : { host: process.env.DB_HOST, port: parseInt(process.env.DB_PORT, 10) || 3306 }),
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  });
  const base = process.env.DB_NAME;

  const [objetos] = await c.query(
    `SELECT TABLE_NAME AS t, TABLE_TYPE AS tipo FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME`, [base]);
  const [columnas] = await c.query(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? ORDER BY TABLE_NAME, ORDINAL_POSITION`, [base]);
  const [vistas] = await c.query(
    `SELECT TABLE_NAME AS t, VIEW_DEFINITION AS d FROM information_schema.VIEWS WHERE TABLE_SCHEMA = ?`, [base]);
  const definicion = new Map(vistas.map((v) => [v.t, String(v.d || '')]));
  const porTabla = new Map();
  columnas.forEach(({ t, c: col }) => { if (!porTabla.has(t)) porTabla.set(t, []); porTabla.get(t).push(col); });

  const grants = [];
  const bloqueadas = [];
  const columnasOcultas = [];
  for (const { t, tipo } of objetos) {
    if (TABLAS_BLOQUEADAS.has(t)) { bloqueadas.push(t); continue; }
    if (tipo === 'VIEW' && esSecreta(definicion.get(t) || '')) { bloqueadas.push(`${t} (vista)`); continue; }
    const cols = porTabla.get(t) || [];
    const ocultas = cols.filter(esSecreta);
    const visibles = cols.filter((col) => !esSecreta(col));
    if (!visibles.length) { bloqueadas.push(t); continue; }
    if (!ocultas.length) {
      grants.push(`GRANT SELECT ON ${id(base)}.${id(t)} TO ?@'%'`);
    } else {
      grants.push(`GRANT SELECT (${visibles.map(id).join(', ')}) ON ${id(base)}.${id(t)} TO ?@'%'`);
      ocultas.forEach((col) => columnasOcultas.push(`${t}.${col}`));
    }
  }

  console.log(`Objetos con lectura: ${grants.length} de ${objetos.length}`);
  console.log(`Tablas bloqueadas (${bloqueadas.length}): ${bloqueadas.join(', ')}`);
  console.log(`Columnas ocultas (${columnasOcultas.length}): ${columnasOcultas.join(', ')}`);
  if (!APLICAR) {
    console.log('\nNo se cambió nada. Para aplicar: node scripts/asistente-permisos-sistema.js --aplicar');
    await c.end();
    return;
  }

  const [existe] = await c.query('SELECT 1 FROM mysql.user WHERE user = ? AND host = ?', [USUARIO, '%']);
  if (!existe.length) {
    let clave = process.env.IA_SISTEMA_PASSWORD;
    if (!clave) {
      clave = crypto.randomBytes(24).toString('base64url');
      fs.appendFileSync(path.join(__dirname, '..', '.env'),
        `\n# Logy modo global (solo rol Sistema): usuario de MySQL de solo lectura. Pasar a Secret Manager para Cloud Run.\nIA_SISTEMA_USER=${USUARIO}\nIA_SISTEMA_PASSWORD=${clave}\n`);
      console.log('Clave nueva guardada en .env (IA_SISTEMA_PASSWORD).');
    }
    await c.query('CREATE USER ?@? IDENTIFIED BY ?', [USUARIO, '%', clave]);
    console.log(`Usuario ${USUARIO} creado.`);
  } else {
    // Empieza de cero para que no queden permisos de tablas o columnas que ya no corresponden.
    await c.query('REVOKE ALL PRIVILEGES, GRANT OPTION FROM ?@?', [USUARIO, '%']);
  }
  let fallos = 0;
  for (const g of grants) {
    try { await c.query(g, [USUARIO]); } catch (err) { fallos++; console.log(`FALLÓ: ${g.slice(0, 120)} -> ${err.message}`); }
  }
  console.log(`Permisos aplicados: ${grants.length - fallos} (fallos: ${fallos}).`);
  await c.end();
}

main().catch((err) => { console.error(err.message); process.exit(1); });
