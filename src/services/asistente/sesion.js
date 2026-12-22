const crypto = require('crypto');
const { poolLectura, poolRegistro } = require('./db');
const config = require('./config');
const { areasQueRevisa } = require('./fichasAdmin');

// Identidad del asistente: NUNCA se toma de ?usuario=, del body ni de encabezados.
// Se obtiene de una sesión creada al abrir un enlace de un solo uso enviado al correo registrado.
const COOKIE = 'ia_sid';
const ENLACE_MINUTOS = 15;
const SESION_HORAS = 12;
const MAX_ENLACES_15_MIN = 3;
const CORREO_VALIDO = /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/;

function hash(valor) {
  return crypto.createHash('sha256').update(String(valor)).digest('hex');
}

function aleatorio() {
  return crypto.randomBytes(32).toString('base64url');
}

function iguales(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

async function cargarUsuario(usuarioId) {
  if (!usuarioId) return null;
  const [rows] = await poolLectura().execute(
    'SELECT ID, Nombre, Rol, Regional, Dispositivo, `Operación` AS Operacion, Email FROM Maestro_Usuarios WHERE ID = ? LIMIT 1',
    [String(usuarioId).trim()]
  );
  return rows[0] || null;
}

// Quién usa el chat: asistente encendido, rol en "Roles con acceso al asistente" (los líderes)
// y, si la lista piloto tiene usuarios, estar en ella.
async function usaChat(usuario) {
  if (!usuario || !String(usuario.Rol || '').trim()) return false;
  if (!(await config.asistenteHabilitado())) return false;
  if (!(await config.rolConAcceso(usuario.Rol))) return false;
  return config.esUsuarioPiloto(usuario.ID);
}

// Quién puede abrir sesión: los que usan el chat y los revisores de fichas (Sistema y los
// listados por área), que solo entran a aprobar fichas y no pueden conversar con la IA.
async function puedeUsarAsistente(usuario) {
  if (await usaChat(usuario)) return true;
  if (!usuario || !String(usuario.Rol || '').trim()) return false;
  if (!(await config.asistenteHabilitado())) return false;
  return (await areasQueRevisa({ rol: usuario.Rol, usuarioId: usuario.ID })).length > 0;
}

// Crea un enlace de un solo uso. Devuelve { token, email, nombre } o null si no corresponde
// (el llamador responde lo mismo en ambos casos, para no revelar qué usuarios existen).
async function solicitarEnlace(usuarioId) {
  const usuario = await cargarUsuario(usuarioId);
  if (!(await puedeUsarAsistente(usuario))) return null;
  const email = String(usuario.Email || '').trim();
  if (!CORREO_VALIDO.test(email)) return null;

  const [[{ recientes }]] = await poolRegistro().execute(
    'SELECT COUNT(*) AS recientes FROM IA_Enlaces WHERE usuario_id = ? AND creado > NOW() - INTERVAL 15 MINUTE',
    [usuario.ID]
  );
  if (Number(recientes) >= MAX_ENLACES_15_MIN) return null;

  const token = aleatorio();
  await poolRegistro().execute(
    'INSERT INTO IA_Enlaces (usuario_id, token_hash, expira) VALUES (?, ?, NOW() + INTERVAL ? MINUTE)',
    [usuario.ID, hash(token), ENLACE_MINUTOS]
  );
  return { token, email, nombre: usuario.Nombre || usuario.ID };
}

// Marca el enlace como usado en una sola operación: si dos pestañas lo abren a la vez, solo una gana.
async function consumirEnlace(token) {
  if (!token || String(token).length > 100) return null;
  const h = hash(token);
  const [res] = await poolRegistro().execute(
    'UPDATE IA_Enlaces SET usado_en = NOW() WHERE token_hash = ? AND usado_en IS NULL AND expira > NOW()',
    [h]
  );
  if (res.affectedRows !== 1) return null;
  const [rows] = await poolRegistro().execute('SELECT usuario_id FROM IA_Enlaces WHERE token_hash = ?', [h]);
  return rows[0] ? rows[0].usuario_id : null;
}

async function crearSesion(usuarioId) {
  const sid = aleatorio();
  const csrf = crypto.randomBytes(32).toString('hex');
  await poolRegistro().execute(
    'INSERT INTO IA_Sesiones (sesion_hash, usuario_id, csrf, expira) VALUES (?, ?, ?, NOW() + INTERVAL ? HOUR)',
    [hash(sid), usuarioId, csrf, SESION_HORAS]
  );
  return { sid, maxAgeMs: SESION_HORAS * 3600 * 1000 };
}

// Valida la sesión y vuelve a leer el usuario en cada petición: si le cambian el rol
// o lo sacan del piloto, el cambio aplica de inmediato.
async function validarSesion(sid) {
  if (!sid || String(sid).length > 100) return null;
  const [rows] = await poolRegistro().execute(
    'SELECT id, usuario_id, csrf FROM IA_Sesiones WHERE sesion_hash = ? AND revocada = 0 AND expira > NOW() LIMIT 1',
    [hash(sid)]
  );
  if (!rows.length) return null;
  const usuario = await cargarUsuario(rows[0].usuario_id);
  if (!(await puedeUsarAsistente(usuario))) return null;
  return {
    sesionId: rows[0].id,
    csrf: rows[0].csrf,
    usuarioId: usuario.ID,
    nombre: usuario.Nombre || usuario.ID,
    rol: String(usuario.Rol || '').trim(),
    regional: String(usuario.Regional || '').trim(),
    operacion: String(usuario.Operacion || '').trim(),
    usaChat: await usaChat(usuario),
  };
}

async function revocarSesion(sid) {
  if (!sid) return;
  await poolRegistro().execute('UPDATE IA_Sesiones SET revocada = 1 WHERE sesion_hash = ?', [hash(sid)]);
}

function leerCookie(req, nombre = COOKIE) {
  const cabecera = String(req.headers.cookie || '');
  for (const parte of cabecera.split(';')) {
    const i = parte.indexOf('=');
    if (i > 0 && parte.slice(0, i).trim() === nombre) {
      try { return decodeURIComponent(parte.slice(i + 1).trim()); } catch { return null; }
    }
  }
  return null;
}

// "secure" (solo HTTPS) cuando la petición llega por HTTPS o en producción, igual que la cookie de
// sesión de la plataforma (authService.esHttps). Así funciona también en la red local por HTTP
// (http://IP-del-PC:3000), donde el navegador descartaría una cookie secure.
// ASISTENTE_RED_LOCAL=true: solo para servir la plataforma desde un PC a la red local por HTTP
// (el .env local tiene NODE_ENV=production). Nunca se define en Cloud Run.
function esHttps(req) {
  if (!req) return true;
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  const https = Boolean(req.secure || proto === 'https');
  if (String(process.env.ASISTENTE_RED_LOCAL || '').trim().toLowerCase() === 'true') return https;
  return https || process.env.NODE_ENV === 'production';
}

function opcionesCookie(maxAgeMs, req) {
  return { httpOnly: true, secure: esHttps(req), sameSite: 'strict', path: '/asistente', maxAge: maxAgeMs };
}

function requiereSesion(req, res, next) {
  validarSesion(leerCookie(req))
    .then((ia) => {
      if (!ia) return res.status(401).json({ ok: false, codigo: 'sin_sesion', error: 'Debe activar el asistente con el enlace enviado a su correo.' });
      req.ia = ia;
      return next();
    })
    .catch(next);
}

function requiereCsrf(req, res, next) {
  if (!req.ia || !iguales(req.get('x-csrf-token'), req.ia.csrf)) {
    return res.status(403).json({ ok: false, codigo: 'csrf', error: 'Solicitud no válida. Recargue la página e intente de nuevo.' });
  }
  return next();
}

// Va después de requiereSesion: el chat es solo para los roles con acceso (líderes).
function requiereChat(req, res, next) {
  if (!req.ia || !req.ia.usaChat) {
    return res.status(403).json({ ok: false, codigo: 'sin_chat', error: 'Su rol no tiene acceso al chat del asistente.' });
  }
  return next();
}

module.exports = {
  COOKIE, ENLACE_MINUTOS, SESION_HORAS, hash,
  cargarUsuario, usaChat, puedeUsarAsistente, solicitarEnlace, consumirEnlace,
  crearSesion, validarSesion, revocarSesion, leerCookie, opcionesCookie,
  requiereSesion, requiereCsrf, requiereChat,
};
