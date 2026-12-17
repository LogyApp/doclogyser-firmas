'use strict';

// ── Rutas de autenticación (/login, /logout, /cambiar-clave, /recuperar-clave, /restablecer-clave, /auth/*) ──

const express = require('express');
const path = require('path');
const authService = require('../services/authService');
const { cargarSesionOpcional, requerirSesion, requerirRol } = require('../middleware/sesion');

const router = express.Router();
const VIEWS_DIR = path.join(__dirname, '../views/auth');

// Limitador simple en memoria por IP (protege /auth/login y /auth/recuperar-clave)
const _ventanaIp = new Map();
function limitarPorIp(clave, maxPeticiones, ventanaMs) {
  return (req, res, next) => {
    const ip = obtenerIp(req) || 'desconocida';
    const k = `${clave}:${ip}`;
    const ahora = Date.now();
    const lista = (_ventanaIp.get(k) || []).filter((ts) => ahora - ts < ventanaMs);
    if (lista.length >= maxPeticiones) {
      return res.status(429).json({
        ok: false,
        error: 'Demasiados intentos desde tu conexión. Espera unos minutos e intenta de nuevo.',
      });
    }
    lista.push(ahora);
    _ventanaIp.set(k, lista);
    if (_ventanaIp.size > 2000) {
      for (const [key, arr] of _ventanaIp) {
        if (!arr.some((ts) => ahora - ts < ventanaMs)) _ventanaIp.delete(key);
      }
    }
    return next();
  };
}

function obtenerIp(req) {
  const xff = req.headers['x-forwarded-for'];
  if (xff) return String(xff).split(',')[0].trim();
  return req.ip || (req.socket && req.socket.remoteAddress) || null;
}

function obtenerBaseUrl(req) {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  const host = req.get('host');
  return `${proto}://${host}`;
}

// ── Vistas HTML ─────────────────────────────────────────────────────────────
router.get('/login', cargarSesionOpcional, (req, res) => {
  if (req.sesion) {
    const destino = authService.sanitizarDestino(req.query.next);
    if (req.sesion.debeCambiarClave) {
      return res.redirect(302, `/cambiar-clave?next=${encodeURIComponent(destino)}`);
    }
    return res.redirect(302, destino);
  }
  return res.sendFile(path.join(VIEWS_DIR, 'login.html'));
});

router.get('/cambiar-clave', requerirSesion({ permitirCambioPendiente: true }), (req, res) => {
  return res.sendFile(path.join(VIEWS_DIR, 'cambiar-clave.html'));
});

router.get('/recuperar-clave', (req, res) => {
  return res.sendFile(path.join(VIEWS_DIR, 'recuperar-clave.html'));
});

router.get('/restablecer-clave', (req, res) => {
  return res.sendFile(path.join(VIEWS_DIR, 'restablecer-clave.html'));
});

router.get('/logout', (req, res) => {
  authService.limpiarCookieSesion(res, req);
  return res.redirect(302, '/login');
});

// ── API de autenticación ────────────────────────────────────────────────────
router.post('/auth/login', limitarPorIp('login', 25, 15 * 60 * 1000), async (req, res) => {
  try {
    const { identificador, clave, next: destinoRaw } = req.body || {};
    if (!identificador || !clave) {
      return res.status(400).json({ ok: false, error: 'Ingresa tu identificación o usuario y tu contraseña.' });
    }
    const r = await authService.autenticar(identificador, clave, { ip: obtenerIp(req) });
    if (!r.ok) {
      const status = r.codigo === 'BLOQUEADO' ? 423 : r.codigo === 'INACTIVO' ? 403 : 401;
      return res.status(status).json({ ok: false, codigo: r.codigo, error: r.error });
    }
    authService.establecerCookieSesion(res, req, r.token, r.duracionHoras);
    const destino = authService.sanitizarDestino(destinoRaw);
    const redirectTo = r.usuario.debeCambiarClave
      ? `/cambiar-clave?next=${encodeURIComponent(destino)}`
      : destino;
    return res.json({
      ok: true,
      debeCambiarClave: r.usuario.debeCambiarClave,
      redirectTo,
      usuario: r.usuario,
    });
  } catch (err) {
    console.error('[auth] Error en POST /auth/login:', err.message);
    return res.status(500).json({ ok: false, error: 'Error interno al iniciar sesión.' });
  }
});

router.post('/auth/logout', (req, res) => {
  authService.limpiarCookieSesion(res, req);
  return res.json({ ok: true, redirectTo: '/login' });
});

router.get('/auth/me', cargarSesionOpcional, async (req, res) => {
  if (!req.sesion) {
    return res.json({ ok: true, autenticado: false, usuario: null });
  }
  let tienePortalEmpleado = false;
  if (req.sesion.identificacion) {
    try {
      const authEmp = require('../services/authEmpleadoService');
      const vinc = await authEmp.buscarVinculacionActiva(req.sesion.identificacion);
      tienePortalEmpleado = Boolean(vinc);
    } catch {}
  }
  return res.json({
    ok: true,
    autenticado: true,
    tienePortalEmpleado,
    usuario: {
      id: req.sesion.id,
      nombre: req.sesion.nombre,
      rol: req.sesion.rol,
      cargo: req.sesion.cargo,
      operacion: req.sesion.operacion,
      email: req.sesion.email,
      debeCambiarClave: req.sesion.debeCambiarClave,
    },
  });
});

router.post('/auth/cambiar-clave', requerirSesion({ permitirCambioPendiente: true }), async (req, res) => {
  try {
    const { claveActual, claveNueva, confirmar, next: destinoRaw } = req.body || {};
    const r = await authService.cambiarClave(req.sesion.id, {
      claveActual,
      claveNueva,
      confirmar,
      forzado: req.sesion.debeCambiarClave,
      ip: obtenerIp(req),
    });
    if (!r.ok) {
      return res.status(400).json({ ok: false, error: r.error });
    }
    authService.establecerCookieSesion(res, req, r.token, r.duracionHoras);
    return res.json({
      ok: true,
      redirectTo: authService.sanitizarDestino(destinoRaw),
    });
  } catch (err) {
    console.error('[auth] Error en POST /auth/cambiar-clave:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo actualizar la contraseña.' });
  }
});

router.post('/auth/recuperar-clave', limitarPorIp('recuperar', 10, 15 * 60 * 1000), async (req, res) => {
  try {
    const { identificador } = req.body || {};
    if (!identificador || !String(identificador).trim()) {
      return res.status(400).json({ ok: false, error: 'Ingresa tu identificación o usuario.' });
    }
    const r = await authService.solicitarRecuperacion(identificador, {
      baseUrl: obtenerBaseUrl(req),
      ip: obtenerIp(req),
    });
    return res.json({ ok: true, mensaje: r.mensaje });
  } catch (err) {
    console.error('[auth] Error en POST /auth/recuperar-clave:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo procesar la solicitud.' });
  }
});

router.get('/auth/validar-token-recuperacion', async (req, res) => {
  try {
    const info = await authService.validarTokenRecuperacion(req.query.token);
    if (!info) return res.json({ ok: false, error: 'El enlace es inválido o ya venció.' });
    return res.json({ ok: true, nombre: info.nombre, usuarioId: info.usuarioId });
  } catch (err) {
    console.error('[auth] Error validando token:', err.message);
    return res.status(500).json({ ok: false, error: 'Error validando el enlace.' });
  }
});

router.post('/auth/restablecer-clave', limitarPorIp('restablecer', 15, 15 * 60 * 1000), async (req, res) => {
  try {
    const { token, claveNueva, confirmar } = req.body || {};
    const r = await authService.restablecerConToken(token, {
      claveNueva,
      confirmar,
      ip: obtenerIp(req),
    });
    if (!r.ok) return res.status(400).json({ ok: false, error: r.error });
    return res.json({ ok: true, redirectTo: '/login?restablecida=1' });
  } catch (err) {
    if (err.message === 'TOKEN_USADO') {
      return res.status(400).json({ ok: false, error: 'Este enlace ya fue utilizado.' });
    }
    console.error('[auth] Error en POST /auth/restablecer-clave:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo restablecer la contraseña.' });
  }
});

router.post(
  '/auth/admin/reiniciar-clave',
  requerirSesion(),
  requerirRol('Sistema'),
  async (req, res) => {
    try {
      const { usuarioId } = req.body || {};
      if (!usuarioId) return res.status(400).json({ ok: false, error: 'Falta usuarioId.' });
      const r = await authService.reiniciarClaveAdmin(req.sesion, usuarioId, { ip: obtenerIp(req) });
      if (!r.ok) return res.status(r.status || 400).json({ ok: false, error: r.error });
      return res.json(r);
    } catch (err) {
      console.error('[auth] Error reiniciando clave:', err.message);
      return res.status(500).json({ ok: false, error: 'No se pudo reiniciar la contraseña.' });
    }
  }
);

module.exports = router;
