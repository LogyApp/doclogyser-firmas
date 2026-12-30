'use strict';

// ── Servicio de autenticación y sesión firmada (Fase 1) ─────────────────────
// Tablas: Auth_Usuarios (satélite 1-a-1 de Maestro_Usuarios.ID) y Auth_Tokens_Recuperacion.
// Configuración: Config_Parametros configuracion / Autenticacion.
// Migración: migraciones/2026-12-15_autenticacion_sesion.sql.

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const pool = require('./db');
const auditoria = require('./auditoria');

const COOKIE_SESION = 'logyser_session';
const MODULO_CONFIG = 'configuracion';
const SECCION_CONFIG = 'Autenticacion';

const CONFIG_POR_DEFECTO = {
  duracionHoras: 12,
  maxIntentos: 5,
  minutosBloqueo: 15,
  minutosRecuperacion: 30,
  notificacionesCorreo: true,
  correoPersonalRecuperacion: true,
  verComoHabilitado: true,
  rolesVerComo: ['Sistema'],
  minutosVerComo: 120,
};

let _cacheConfig = null;
let _cacheConfigTs = 0;
const CACHE_CONFIG_MS = 60 * 1000;

const normalizar = (s) =>
  String(s == null ? '' : s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();

const esSi = (v) => ['si', 's', 'true', '1', 'yes'].includes(normalizar(v));

function ahoraColombia(offsetMs = 0) {
  const d = new Date(Date.now() - 5 * 3600000 + offsetMs);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

function parsearFechaColombia(valor) {
  if (!valor) return null;
  if (valor instanceof Date) return valor;
  const s = String(valor).trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] + 5, +m[5], +m[6]));
}

async function leerConfigAuth(forzar = false) {
  if (!forzar && _cacheConfig && Date.now() - _cacheConfigTs < CACHE_CONFIG_MS) {
    return _cacheConfig;
  }
  const cfg = { ...CONFIG_POR_DEFECTO };
  try {
    const [rows] = await pool.execute(
      'SELECT `Concepto`, `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ?',
      [MODULO_CONFIG, SECCION_CONFIG]
    );
    const val = (concepto) => {
      const f = rows.find((r) => normalizar(r.Concepto) === normalizar(concepto));
      return f && String(f.Parametro || '').trim() !== '' ? String(f.Parametro).trim() : null;
    };
    const horas = parseInt(val('Duración de sesión (horas)'), 10);
    if (horas >= 1 && horas <= 168) cfg.duracionHoras = horas;
    const intentos = parseInt(val('Intentos fallidos antes de bloqueo'), 10);
    if (intentos >= 3 && intentos <= 20) cfg.maxIntentos = intentos;
    const bloqueo = parseInt(val('Minutos de bloqueo por intentos fallidos'), 10);
    if (bloqueo >= 1 && bloqueo <= 1440) cfg.minutosBloqueo = bloqueo;
    const recup = parseInt(val('Minutos de vigencia del enlace de recuperación'), 10);
    if (recup >= 5 && recup <= 120) cfg.minutosRecuperacion = recup;
    const notif = val('Habilitar notificaciones de correo en Autenticación');
    if (notif !== null) cfg.notificacionesCorreo = esSi(notif);
    const personal = val('Recuperar clave con el correo personal si el usuario no tiene correo');
    if (personal !== null) cfg.correoPersonalRecuperacion = esSi(personal);
    const verComoHab = val('Habilitar Ver como usuario');
    if (verComoHab !== null) cfg.verComoHabilitado = esSi(verComoHab);
    const rolesVerComo = val('Roles permitidos para Ver como usuario');
    if (rolesVerComo !== null) {
      const lista = rolesVerComo.split(',').map((s) => s.trim()).filter(Boolean);
      if (lista.length) cfg.rolesVerComo = lista;
    }
    const minVerComo = parseInt(val('Minutos de duración de Ver como usuario'), 10);
    if (minVerComo >= 15 && minVerComo <= 480) cfg.minutosVerComo = minVerComo;
  } catch (err) {
    console.error('[authService] No se pudo leer Config_Parametros, usando valores por defecto:', err.message);
  }
  _cacheConfig = cfg;
  _cacheConfigTs = Date.now();
  return cfg;
}

// ── Contraseñas (scrypt nativo de Node.js) ──────────────────────────────────
function hashearClave(clave) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(clave), salt, 64).toString('hex');
  return `scrypt$${salt}$${derived}`;
}

function compararSeguro(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function verificarClave(clave, hashGuardado) {
  if (!clave || !hashGuardado) return false;
  const partes = String(hashGuardado).split('$');
  if (partes.length !== 3 || partes[0] !== 'scrypt') return false;
  const [, salt, hashHex] = partes;
  if (!salt || !hashHex) return false;
  try {
    const derived = crypto.scryptSync(String(clave), salt, 64);
    const esperado = Buffer.from(hashHex, 'hex');
    if (derived.length !== esperado.length) return false;
    return crypto.timingSafeEqual(derived, esperado);
  } catch {
    return false;
  }
}

function validarPoliticaClave(clave, identificacion) {
  const s = String(clave || '');
  if (s.length < 8) return 'La contraseña debe tener al menos 8 caracteres.';
  if (s.length > 128) return 'La contraseña no puede superar 128 caracteres.';
  if (!/[A-Za-zÁÉÍÓÚáéíóúÑñ]/.test(s) || !/[0-9]/.test(s)) {
    return 'La contraseña debe incluir al menos una letra y un número.';
  }
  const idLimpio = String(identificacion || '').replace(/\D/g, '');
  if (idLimpio && s.replace(/\D/g, '') === idLimpio && s.trim() === idLimpio) {
    return 'La nueva contraseña no puede ser igual a tu identificación.';
  }
  return null;
}

// ── Cookies y JWT ───────────────────────────────────────────────────────────
function obtenerSecretoJwt() {
  const secret = process.env.JWT_SECRET;
  if (!secret || String(secret).trim().length < 16) {
    throw new Error('JWT_SECRET no está configurado o es demasiado corto.');
  }
  return String(secret).trim();
}

function parsearCookies(req) {
  const header = req && req.headers && req.headers.cookie;
  const out = {};
  if (!header) return out;
  for (const parte of String(header).split(';')) {
    const idx = parte.indexOf('=');
    if (idx < 1) continue;
    const k = parte.slice(0, idx).trim();
    const v = parte.slice(idx + 1).trim();
    try {
      out[k] = decodeURIComponent(v);
    } catch {
      out[k] = v;
    }
  }
  return out;
}

function puedeVerComo(sesion, cfg) {
  if (!sesion || !sesion.rol || !cfg || !cfg.verComoHabilitado) return false;
  const rolNorm = normalizar(sesion.rol);
  const lista = Array.isArray(cfg.rolesVerComo) && cfg.rolesVerComo.length ? cfg.rolesVerComo : ['Sistema'];
  return lista.some((r) => normalizar(r) === rolNorm);
}

function firmarTokenSesion(
  { usuarioId, sessionVersion, debeCambiarClave, impersonatedBy = null, impersonatedBySv = null, soloLectura = false },
  duracionHoras,
  duracionMinutos = null
) {
  const payload = {
    uid: usuarioId,
    sv: Number(sessionVersion) || 1,
    dcc: debeCambiarClave ? 1 : 0,
  };
  if (impersonatedBy) {
    payload.imp = String(impersonatedBy);
    payload.impSv = Number(impersonatedBySv) || 1;
    payload.ro = soloLectura ? 1 : 0;
  }
  const expiresIn = duracionMinutos ? `${Math.max(5, Math.round(duracionMinutos))}m` : `${duracionHoras}h`;
  return jwt.sign(
    payload,
    obtenerSecretoJwt(),
    {
      algorithm: 'HS256',
      expiresIn,
    }
  );
}

function verificarTokenSesion(token) {
  if (!token) return null;
  try {
    const payload = jwt.verify(String(token), obtenerSecretoJwt(), { algorithms: ['HS256'] });
    if (!payload || !payload.uid) return null;
    return payload;
  } catch {
    return null;
  }
}

function esHttps(req) {
  if (!req) return process.env.NODE_ENV === 'production';
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return Boolean(req.secure || proto === 'https' || process.env.NODE_ENV === 'production');
}

function establecerCookieSesion(res, req, token, duracionHoras, duracionMinutos = null) {
  const maxAge = duracionMinutos
    ? Math.max(300, Math.round(duracionMinutos * 60))
    : Math.max(3600, Math.round(duracionHoras * 3600));
  const partes = [
    `${COOKIE_SESION}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (esHttps(req)) partes.push('Secure');
  res.append('Set-Cookie', partes.join('; '));
}

function limpiarCookieSesion(res, req) {
  const partes = [
    `${COOKIE_SESION}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (esHttps(req)) partes.push('Secure');
  res.append('Set-Cookie', partes.join('; '));
}

const RUTAS_MODULOS_RAIZ = new Set([
  '/', '/home', '/nomina', '/facturacion', '/contabilidad', '/sst',
  '/talenthub', '/cloud-docs', '/clouddocs', '/inventario',
  '/configuracion', '/auditoria', '/directorio', '/directoriocorporativo', '/ia',
]);
const PARAMS_GENERICOS_MODULO = new Set(['usuario', 'tab', 'vista', 'subtab']);

/**
 * Indica si una URL apunta a una pantalla general de un módulo (ej. /nomina, /nomina?tab=activos,
 * /contabilidad?usuario=X) y no a un enlace profundo de un registro puntual (ej. ?id=..., ?identificacion=...,
 * /gestionar-retiro?...).
 */
function esPantallaGeneralModulo(destino) {
  if (typeof destino !== 'string') return false;
  const s = destino.trim();
  if (!s.startsWith('/')) return false;
  const idx = s.indexOf('?');
  const ruta = (idx >= 0 ? s.slice(0, idx) : s).replace(/\/+$/, '').toLowerCase() || '/';
  if (!RUTAS_MODULOS_RAIZ.has(ruta)) return false;
  if (idx < 0) return true;
  const qs = s.slice(idx + 1).split('#')[0];
  if (!qs) return true;
  const params = new URLSearchParams(qs);
  for (const k of params.keys()) {
    if (!PARAMS_GENERICOS_MODULO.has(String(k).toLowerCase())) return false;
  }
  return true;
}

function sanitizarDestino(next, fallback = '/home') {
  if (typeof next !== 'string') return fallback;
  const s = next.trim();
  if (!s.startsWith('/') || s.startsWith('//') || s.startsWith('/\\')) return fallback;
  if (/[\r\n]/.test(s)) return fallback;
  const rutaBase = s.split('?')[0].toLowerCase();
  if (['/login', '/logout', '/recuperar-clave', '/restablecer-clave'].includes(rutaBase)) {
    return fallback;
  }
  if (esPantallaGeneralModulo(s)) {
    return fallback;
  }
  return s;
}

// ── Búsqueda y aprovisionamiento automático desde Maestro_Usuarios ──────────
function extraerCedulaDeColaborador(colaborador) {
  const m = String(colaborador || '').trim().match(/^(\d{5,15})\s*\*\*/);
  return m ? m[1] : null;
}

function mapearUsuario(row) {
  if (!row) return null;
  return {
    id: row.ID,
    nombre: row.Nombre || row.ID,
    rol: row.Rol || '',
    cargo: row.Cargo || '',
    operacion: row.Operacion || '',
    regional: row.Regional || '',
    area: row.Area || '',
    colaborador: row.Colaborador || '',
    email: row.Email ? String(row.Email).trim() : '',
    foto: row.Foto || '',
    identificacion: row.identificacion || '',
    claveHash: row.clave_hash || null,
    debeCambiarClave: Boolean(row.debe_cambiar_clave),
    activo: row.activo !== 0,
    intentosFallidos: Number(row.intentos_fallidos) || 0,
    bloqueadoHasta: row.bloqueado_hasta || null,
    sessionVersion: Number(row.session_version) || 1,
    ultimoIngreso: row.ultimo_ingreso || null,
  };
}

const SELECT_USUARIO_SQL = `
  SELECT
    mu.ID, mu.Nombre, mu.Rol, mu.Cargo, mu.\`Operación\` AS Operacion,
    mu.Regional, mu.Area, mu.Colaborador, mu.Email, mu.Foto,
    au.identificacion, au.clave_hash, au.debe_cambiar_clave, au.activo,
    au.intentos_fallidos, au.bloqueado_hasta, au.session_version, au.ultimo_ingreso
  FROM Maestro_Usuarios mu
  INNER JOIN Auth_Usuarios au ON au.usuario_id = mu.ID
`;

async function asegurarFilaAuth(muRow) {
  if (!muRow || !muRow.ID) return;
  const cedula = muRow.ID === 'Sistema' ? '900318733' : extraerCedulaDeColaborador(muRow.Colaborador);
  await pool.execute(
    `INSERT IGNORE INTO Auth_Usuarios (usuario_id, identificacion, clave_hash, debe_cambiar_clave, activo)
     VALUES (?, ?, NULL, 1, 1)`,
    [muRow.ID, cedula]
  );
}

async function obtenerCuentaPorId(usuarioId) {
  if (!usuarioId) return null;
  const [rows] = await pool.execute(`${SELECT_USUARIO_SQL} WHERE mu.ID = ? LIMIT 1`, [usuarioId]);
  return rows.length ? mapearUsuario(rows[0]) : null;
}

async function asegurarCuentaPorId(usuarioId) {
  if (!usuarioId) return null;
  const existente = await obtenerCuentaPorId(usuarioId);
  if (existente) return existente;
  const [muRows] = await pool.execute('SELECT ID, Colaborador FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuarioId]);
  if (!muRows.length) return null;
  await asegurarFilaAuth(muRows[0]);
  return obtenerCuentaPorId(usuarioId);
}

async function buscarUsuariosParaVerComo(consulta = '', limite = 30) {
  const q = String(consulta || '').trim();
  const lim = Math.min(50, Math.max(5, Number(limite) || 30));
  let sql = `
    SELECT
      mu.ID AS id,
      mu.Nombre AS nombre,
      mu.Rol AS rol,
      mu.Cargo AS cargo,
      mu.\`Operación\` AS operacion,
      mu.Regional AS regional,
      mu.Area AS area,
      mu.Colaborador AS colaborador,
      au.identificacion AS identificacion,
      COALESCE(au.activo, 1) AS activo
    FROM Maestro_Usuarios mu
    LEFT JOIN Auth_Usuarios au ON au.usuario_id = mu.ID
  `;
  const params = [];
  if (q) {
    const like = `%${q}%`;
    sql += `
      WHERE mu.Nombre LIKE ?
         OR mu.ID LIKE ?
         OR mu.Rol LIKE ?
         OR mu.Cargo LIKE ?
         OR mu.\`Operación\` LIKE ?
         OR mu.Regional LIKE ?
         OR mu.Colaborador LIKE ?
         OR au.identificacion LIKE ?
    `;
    params.push(like, like, like, like, like, like, like, like);
  }
  sql += ` ORDER BY mu.Nombre ASC, mu.ID ASC LIMIT ${lim}`;
  const [rows] = await pool.execute(sql, params);
  return rows.map((r) => ({
    id: r.id,
    nombre: r.nombre || r.id,
    rol: r.rol || '—',
    cargo: r.cargo || '—',
    operacion: r.operacion || '—',
    regional: r.regional || '—',
    area: r.area || '',
    identificacion: r.identificacion || extraerCedulaDeColaborador(r.colaborador) || '',
    activo: r.activo !== 0,
  }));
}

async function registrarAuditoriaVerComo(adminCuenta, { tipo, objetivoId, objetivoNombre, evento, soloLectura, ip = null }) {
  try {
    await auditoria.registrar(
      pool,
      {
        usuarioId: adminCuenta.id,
        usuarioNombre: adminCuenta.nombre,
        rol: adminCuenta.rol,
        ip,
        requestId: crypto.randomUUID(),
        origen: 'APP',
      },
      {
        modulo: 'configuracion',
        seccion: 'Autenticacion',
        tabla: tipo === 'empleado' ? 'Auth_Empleados' : 'Auth_Usuarios',
        registroId: String(objetivoId || adminCuenta.id),
        referencia: String(objetivoNombre || objetivoId || adminCuenta.id).slice(0, 120),
        accion: 'EDITAR',
        cambios: {
          ver_como_evento: { antes: null, despues: evento },
          ver_como_tipo: { antes: null, despues: tipo },
          ver_como_modo: { antes: null, despues: soloLectura ? 'Solo lectura' : 'Interactivo' },
        },
        motivo: `Modo Ver como (${evento}) — ${tipo === 'empleado' ? 'Portal Colaborador' : 'ERP'}: ${objetivoNombre || objetivoId} (${soloLectura ? 'Solo lectura' : 'Interactivo'})`,
      }
    );
  } catch (err) {
    console.warn('[authService] No se pudo registrar auditoría de Ver como:', err.message);
  }
}

async function sincronizarIdentificacionSiCambio(cuenta) {
  if (!cuenta || cuenta.id === 'Sistema') return cuenta;
  const cedulaActual = extraerCedulaDeColaborador(cuenta.colaborador);
  if (cedulaActual && cedulaActual !== cuenta.identificacion) {
    try {
      await pool.execute('UPDATE Auth_Usuarios SET identificacion = ? WHERE usuario_id = ?', [cedulaActual, cuenta.id]);
      cuenta.identificacion = cedulaActual;
    } catch (err) {
      console.warn('[authService] No se pudo sincronizar identificacion:', cuenta.id, err.message);
    }
  }
  return cuenta;
}

async function buscarCuentaPorIdentificador(identificador) {
  const limpio = String(identificador || '').trim();
  if (!limpio) return null;
  const soloDigitos = /^[\d.\s-]+$/.test(limpio) ? limpio.replace(/\D/g, '') : null;

  // 1. Buscar directamente en Auth_Usuarios + Maestro_Usuarios (también por cédula actual en Colaborador)
  let rows;
  if (soloDigitos && soloDigitos.length >= 5) {
    [rows] = await pool.execute(
      `${SELECT_USUARIO_SQL}
       WHERE au.identificacion = ?
          OR TRIM(COALESCE(mu.Colaborador, '')) LIKE CONCAT(?, ' **%')
          OR LOWER(TRIM(mu.ID)) = LOWER(?)
          OR LOWER(TRIM(mu.Nombre)) = LOWER(?)
       LIMIT 1`,
      [soloDigitos, soloDigitos, limpio, limpio]
    );
  } else {
    [rows] = await pool.execute(
      `${SELECT_USUARIO_SQL}
       WHERE LOWER(TRIM(mu.ID)) = LOWER(?)
          OR LOWER(TRIM(mu.Nombre)) = LOWER(?)
          OR au.identificacion = ?
       LIMIT 1`,
      [limpio, limpio, limpio]
    );
  }
  if (rows.length) return sincronizarIdentificacionSiCambio(mapearUsuario(rows[0]));

  // 2. Si el usuario fue creado recientemente en Maestro_Usuarios (ej. desde AppSheet),
  //    aprovisionar automáticamente su fila en Auth_Usuarios.
  let muRows;
  if (soloDigitos && soloDigitos.length >= 5) {
    [muRows] = await pool.execute(
      `SELECT ID, Colaborador FROM Maestro_Usuarios
       WHERE TRIM(COALESCE(Colaborador, '')) LIKE CONCAT(?, ' **%')
          OR LOWER(TRIM(ID)) = LOWER(?)
       LIMIT 1`,
      [soloDigitos, limpio]
    );
  } else {
    [muRows] = await pool.execute(
      `SELECT ID, Colaborador FROM Maestro_Usuarios
       WHERE LOWER(TRIM(ID)) = LOWER(?)
          OR LOWER(TRIM(Nombre)) = LOWER(?)
       LIMIT 1`,
      [limpio, limpio]
    );
  }
  if (!muRows.length) return null;
  await asegurarFilaAuth(muRows[0]);
  return obtenerCuentaPorId(muRows[0].ID);
}

// ── Inicio de sesión ────────────────────────────────────────────────────────
async function autenticar(identificador, clave, { ip = null } = {}) {
  const cfg = await leerConfigAuth();
  const cuenta = await buscarCuentaPorIdentificador(identificador);
  const errorGenerico = { ok: false, codigo: 'CREDENCIALES', error: 'Identificación/usuario o contraseña incorrectos.' };

  if (!cuenta) return errorGenerico;
  if (!cuenta.activo) {
    return { ok: false, codigo: 'INACTIVO', error: 'Tu cuenta está desactivada. Contacta al administrador.' };
  }

  // Verificar bloqueo temporal por intentos fallidos
  if (cuenta.bloqueadoHasta) {
    const hasta = parsearFechaColombia(cuenta.bloqueadoHasta);
    if (hasta && hasta.getTime() > Date.now()) {
      const mins = Math.max(1, Math.ceil((hasta.getTime() - Date.now()) / 60000));
      return {
        ok: false,
        codigo: 'BLOQUEADO',
        error: `Cuenta bloqueada temporalmente por intentos fallidos. Intenta de nuevo en ${mins} minuto${mins === 1 ? '' : 's'}.`,
      };
    }
  }

  let valida = false;
  const claveStr = String(clave || '');
  if (cuenta.claveHash) {
    valida = verificarClave(claveStr, cuenta.claveHash);
  } else {
    // Primer ingreso: la contraseña inicial es la identificación del usuario
    const inicialEsperada = String(cuenta.identificacion || '').trim();
    if (inicialEsperada) {
      valida = compararSeguro(claveStr.trim(), inicialEsperada);
    }
  }

  if (!valida) {
    const nuevosIntentos = cuenta.intentosFallidos + 1;
    if (nuevosIntentos >= cfg.maxIntentos) {
      const hastaSql = ahoraColombia(cfg.minutosBloqueo * 60 * 1000);
      await pool.execute(
        'UPDATE Auth_Usuarios SET intentos_fallidos = 0, bloqueado_hasta = ? WHERE usuario_id = ?',
        [hastaSql, cuenta.id]
      );
      return {
        ok: false,
        codigo: 'BLOQUEADO',
        error: `Superaste el límite de intentos. La cuenta quedó bloqueada por ${cfg.minutosBloqueo} minutos.`,
      };
    }
    await pool.execute(
      'UPDATE Auth_Usuarios SET intentos_fallidos = ? WHERE usuario_id = ?',
      [nuevosIntentos, cuenta.id]
    );
    return errorGenerico;
  }

  await pool.execute(
    'UPDATE Auth_Usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL, ultimo_ingreso = ? WHERE usuario_id = ?',
    [ahoraColombia(), cuenta.id]
  );

  const token = firmarTokenSesion(
    {
      usuarioId: cuenta.id,
      sessionVersion: cuenta.sessionVersion,
      debeCambiarClave: cuenta.debeCambiarClave,
    },
    cfg.duracionHoras
  );

  return {
    ok: true,
    token,
    duracionHoras: cfg.duracionHoras,
    usuario: {
      id: cuenta.id,
      nombre: cuenta.nombre,
      rol: cuenta.rol,
      cargo: cuenta.cargo,
      operacion: cuenta.operacion,
      email: cuenta.email,
      debeCambiarClave: cuenta.debeCambiarClave,
    },
  };
}

// ── Cambio de contraseña ────────────────────────────────────────────────────
async function cambiarClave(usuarioId, { claveActual, claveNueva, confirmar, forzado = false, ip = null } = {}) {
  const cfg = await leerConfigAuth();
  const cuenta = await obtenerCuentaPorId(usuarioId);
  if (!cuenta || !cuenta.activo) {
    return { ok: false, error: 'Cuenta no disponible.' };
  }
  if (String(claveNueva || '') !== String(confirmar || '')) {
    return { ok: false, error: 'La nueva contraseña y su confirmación no coinciden.' };
  }
  const errPolitica = validarPoliticaClave(claveNueva, cuenta.identificacion);
  if (errPolitica) return { ok: false, error: errPolitica };

  if (!forzado) {
    const actualOk = cuenta.claveHash
      ? verificarClave(claveActual, cuenta.claveHash)
      : compararSeguro(String(claveActual || '').trim(), String(cuenta.identificacion || '').trim());
    if (!actualOk) {
      return { ok: false, error: 'La contraseña actual es incorrecta.' };
    }
  }

  const nuevoHash = hashearClave(claveNueva);
  const nuevaVersion = cuenta.sessionVersion + 1;

  await pool.withTransaction(async (conn) => {
    await conn.execute(
      `UPDATE Auth_Usuarios
       SET clave_hash = ?, debe_cambiar_clave = 0, intentos_fallidos = 0,
           bloqueado_hasta = NULL, session_version = ?
       WHERE usuario_id = ?`,
      [nuevoHash, nuevaVersion, cuenta.id]
    );
    await auditoria.registrar(
      conn,
      { usuarioId: cuenta.id, usuarioNombre: cuenta.nombre, rol: cuenta.rol, ip, requestId: crypto.randomUUID(), origen: 'APP' },
      {
        modulo: 'configuracion',
        seccion: 'Autenticacion',
        tabla: 'Auth_Usuarios',
        registroId: cuenta.id,
        referencia: cuenta.identificacion || cuenta.id,
        accion: 'EDITAR',
        cambios: {
          debe_cambiar_clave: { antes: cuenta.debeCambiarClave ? 1 : 0, despues: 0 },
          session_version: { antes: cuenta.sessionVersion, despues: nuevaVersion },
        },
        motivo: forzado ? 'Cambio obligatorio de contraseña inicial' : 'Cambio de contraseña por el usuario',
      }
    );
  });

  const token = firmarTokenSesion(
    { usuarioId: cuenta.id, sessionVersion: nuevaVersion, debeCambiarClave: false },
    cfg.duracionHoras
  );

  return { ok: true, token, duracionHoras: cfg.duracionHoras };
}

// ── Recuperación de contraseña por correo ───────────────────────────────────
function escaparHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

// Correo personal del colaborador de la cuenta (Maestro_Segmentación, por su cédula), o ''.
async function correoPersonalDeCuenta(cuenta) {
  const cedula = (cuenta && (cuenta.identificacion || extraerCedulaDeColaborador(cuenta.colaborador))) || '';
  if (!/^\d{5,15}$/.test(String(cedula))) return '';
  try {
    const [rows] = await pool.execute(
      'SELECT Email FROM `Maestro_Segmentación` WHERE Identificación = ? LIMIT 1',
      [cedula]
    );
    const correo = rows.length ? String(rows[0].Email || '').trim() : '';
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo) ? correo : '';
  } catch (err) {
    console.error('[authService] No se pudo leer el correo personal:', err.message);
    return '';
  }
}

async function solicitarRecuperacion(identificador, { baseUrl, ip = null } = {}) {
  const mensajeNeutro =
    'Si la cuenta existe y tiene un correo electrónico registrado, enviamos un enlace para restablecer tu contraseña. ' +
    'Si no tienes correo registrado, solicita apoyo al administrador del sistema.';

  const cfg = await leerConfigAuth();
  const cuenta = await buscarCuentaPorIdentificador(identificador);
  if (!cuenta || !cuenta.activo || !cfg.notificacionesCorreo) {
    return { ok: true, enviado: false, mensaje: mensajeNeutro };
  }
  // Sin correo en Maestro_Usuarios: se usa el correo personal del colaborador (Maestro_Segmentación)
  const destino = cuenta.email || (cfg.correoPersonalRecuperacion ? await correoPersonalDeCuenta(cuenta) : '');
  if (!destino) {
    return { ok: true, enviado: false, mensaje: mensajeNeutro };
  }

  // Límite suave: máximo 3 solicitudes en los últimos 60 minutos por cuenta
  const haceUnaHora = ahoraColombia(-60 * 60 * 1000);
  const [[recientes]] = await pool.execute(
    'SELECT COUNT(*) AS n FROM Auth_Tokens_Recuperacion WHERE usuario_id = ? AND creado_en >= ?',
    [cuenta.id, haceUnaHora]
  );
  if (Number(recientes.n) >= 3) {
    return { ok: true, enviado: false, mensaje: mensajeNeutro };
  }

  const tokenPlano = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(tokenPlano).digest('hex');
  const expiraSql = ahoraColombia(cfg.minutosRecuperacion * 60 * 1000);
  const creadoSql = ahoraColombia();

  await pool.execute(
    `INSERT INTO Auth_Tokens_Recuperacion (usuario_id, token_hash, expira_en, creado_ip, creado_en)
     VALUES (?, ?, ?, ?, ?)`,
    [cuenta.id, tokenHash, expiraSql, ip, creadoSql]
  );

  const enlace = `${String(baseUrl || '').replace(/\/+$/, '')}/restablecer-clave?token=${encodeURIComponent(tokenPlano)}`;
  const { transporter, EMAIL_FROM, encabezadoLogo, LOGO_HEADER_ATTACHMENT, COLOR_ENCABEZADO_AZUL } = require('./email');

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden">
      ${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;color:#1f2937">
        <h2 style="color:#1B2A5E;margin:0 0 12px;font-size:20px">Restablecer contraseña</h2>
        <p style="margin:0 0 12px;font-size:14px">Hola <b>${escaparHtml(cuenta.nombre)}</b>${cuenta.cargo ? ` (${escaparHtml(cuenta.cargo)})` : ''},</p>
        <p style="margin:0 0 16px;font-size:14px">
          Recibimos una solicitud para restablecer la contraseña de tu cuenta <b>${escaparHtml(cuenta.id)}</b> en LOG&amp;SER.
        </p>
        <p style="text-align:center;margin:24px 0">
          <a href="${escaparHtml(enlace)}"
             style="display:inline-block;background:#F55400;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:8px;font-size:14px">
            Crear nueva contraseña
          </a>
        </p>
        <p style="margin:0 0 10px;font-size:13px;color:#4b5563">
          Este enlace vence en <b>${cfg.minutosRecuperacion} minutos</b> y solo puede usarse una vez.
        </p>
        <p style="margin:0;font-size:12px;color:#6b7280">
          Si no solicitaste este cambio, puedes ignorar este correo: tu contraseña actual no se ha modificado.
        </p>
      </div>
    </div>`;

  await transporter.sendMail({
    from: `"LOG&SER Acceso" <${EMAIL_FROM}>`,
    to: destino,
    subject: 'Restablecer contraseña — LOG&SER',
    html,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });

  return { ok: true, enviado: true, mensaje: mensajeNeutro };
}

async function validarTokenRecuperacion(tokenPlano) {
  if (!tokenPlano || typeof tokenPlano !== 'string' || tokenPlano.length < 32) return null;
  const tokenHash = crypto.createHash('sha256').update(tokenPlano.trim()).digest('hex');
  const [rows] = await pool.execute(
    `SELECT t.id, t.usuario_id, t.expira_en, t.usado_en,
            mu.Nombre, au.identificacion, au.activo, au.session_version, mu.Rol
     FROM Auth_Tokens_Recuperacion t
     INNER JOIN Auth_Usuarios au ON au.usuario_id = t.usuario_id
     INNER JOIN Maestro_Usuarios mu ON mu.ID = t.usuario_id
     WHERE t.token_hash = ?
     LIMIT 1`,
    [tokenHash]
  );
  if (!rows.length) return null;
  const r = rows[0];
  if (r.usado_en || r.activo === 0) return null;
  const expira = parsearFechaColombia(r.expira_en);
  if (!expira || expira.getTime() <= Date.now()) return null;
  return {
    tokenId: r.id,
    usuarioId: r.usuario_id,
    nombre: r.Nombre || r.usuario_id,
    rol: r.Rol || '',
    identificacion: r.identificacion || '',
    sessionVersion: Number(r.session_version) || 1,
  };
}

async function restablecerConToken(tokenPlano, { claveNueva, confirmar, ip = null } = {}) {
  const info = await validarTokenRecuperacion(tokenPlano);
  if (!info) {
    return { ok: false, error: 'El enlace es inválido o ya venció. Solicita uno nuevo.' };
  }
  if (String(claveNueva || '') !== String(confirmar || '')) {
    return { ok: false, error: 'La nueva contraseña y su confirmación no coinciden.' };
  }
  const errPolitica = validarPoliticaClave(claveNueva, info.identificacion);
  if (errPolitica) return { ok: false, error: errPolitica };

  const nuevoHash = hashearClave(claveNueva);
  const nuevaVersion = info.sessionVersion + 1;
  const ahoraSql = ahoraColombia();

  await pool.withTransaction(async (conn) => {
    const [upd] = await conn.execute(
      'UPDATE Auth_Tokens_Recuperacion SET usado_en = ? WHERE id = ? AND usado_en IS NULL',
      [ahoraSql, info.tokenId]
    );
    if (!upd.affectedRows) {
      throw new Error('TOKEN_USADO');
    }
    await conn.execute(
      `UPDATE Auth_Usuarios
       SET clave_hash = ?, debe_cambiar_clave = 0, intentos_fallidos = 0,
           bloqueado_hasta = NULL, session_version = ?
       WHERE usuario_id = ?`,
      [nuevoHash, nuevaVersion, info.usuarioId]
    );
    await auditoria.registrar(
      conn,
      { usuarioId: info.usuarioId, usuarioNombre: info.nombre, rol: info.rol, ip, requestId: crypto.randomUUID(), origen: 'APP' },
      {
        modulo: 'configuracion',
        seccion: 'Autenticacion',
        tabla: 'Auth_Usuarios',
        registroId: info.usuarioId,
        referencia: info.identificacion || info.usuarioId,
        accion: 'EDITAR',
        cambios: {
          session_version: { antes: info.sessionVersion, despues: nuevaVersion },
        },
        motivo: 'Restablecimiento de contraseña mediante correo electrónico',
      }
    );
  });

  return { ok: true };
}

// ── Reinicio de clave por administrador (Sistema) ───────────────────────────
async function reiniciarClaveAdmin(adminSesion, usuarioIdObjetivo, { ip = null } = {}) {
  if (!adminSesion || normalizar(adminSesion.rol) !== 'sistema') {
    return { ok: false, status: 403, error: 'Solo el rol Sistema puede reiniciar contraseñas.' };
  }
  const cuenta = await obtenerCuentaPorId(usuarioIdObjetivo);
  if (!cuenta) {
    return { ok: false, status: 404, error: 'Usuario no encontrado.' };
  }
  const nuevaVersion = cuenta.sessionVersion + 1;

  await pool.withTransaction(async (conn) => {
    await conn.execute(
      `UPDATE Auth_Usuarios
       SET clave_hash = NULL, debe_cambiar_clave = 1, intentos_fallidos = 0,
           bloqueado_hasta = NULL, session_version = ?
       WHERE usuario_id = ?`,
      [nuevaVersion, cuenta.id]
    );
    await auditoria.registrar(
      conn,
      { usuarioId: adminSesion.id, usuarioNombre: adminSesion.nombre, rol: adminSesion.rol, ip, requestId: crypto.randomUUID(), origen: 'APP' },
      {
        modulo: 'configuracion',
        seccion: 'Autenticacion',
        tabla: 'Auth_Usuarios',
        registroId: cuenta.id,
        referencia: cuenta.identificacion || cuenta.id,
        accion: 'EDITAR',
        cambios: {
          debe_cambiar_clave: { antes: cuenta.debeCambiarClave ? 1 : 0, despues: 1 },
          session_version: { antes: cuenta.sessionVersion, despues: nuevaVersion },
        },
        motivo: 'Reinicio de contraseña a identificación inicial por administrador',
      }
    );
  });

  return {
    ok: true,
    usuarioId: cuenta.id,
    mensaje: `Contraseña reiniciada. ${cuenta.nombre} podrá ingresar con su identificación y deberá elegir una clave nueva.`,
  };
}

module.exports = {
  COOKIE_SESION,
  leerConfigAuth,
  hashearClave,
  verificarClave,
  validarPoliticaClave,
  parsearCookies,
  firmarTokenSesion,
  verificarTokenSesion,
  establecerCookieSesion,
  limpiarCookieSesion,
  esPantallaGeneralModulo,
  sanitizarDestino,
  extraerCedulaDeColaborador,
  obtenerCuentaPorId,
  asegurarCuentaPorId,
  puedeVerComo,
  buscarUsuariosParaVerComo,
  registrarAuditoriaVerComo,
  buscarCuentaPorIdentificador,
  autenticar,
  cambiarClave,
  solicitarRecuperacion,
  validarTokenRecuperacion,
  restablecerConToken,
  reiniciarClaveAdmin,
  _limpiarCacheConfig: () => { _cacheConfig = null; _cacheConfigTs = 0; },
};
