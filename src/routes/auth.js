'use strict';

// ── Rutas de autenticación (/login, /logout, /cambiar-clave, /recuperar-clave, /restablecer-clave, /auth/*) ──

const express = require('express');
const path = require('path');
const authService = require('../services/authService');
const authEmp = require('../services/authEmpleadoService');
const { cargarSesionOpcional, requerirSesion, requerirRol } = require('../middleware/sesion');
const { cargarSesionEmpleadoOpcional } = require('../middleware/sesionEmpleado');

const router = express.Router();
const VIEWS_DIR = path.join(__dirname, '../views/auth');

// Límite de intentos por IP (compartido, usa la IP real de Cloud Run): /auth/login,
// /auth/recuperar-clave y /auth/restablecer-clave
const { limitarPorIp } = require('../middleware/seguridad');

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
  if (req.sesion && req.sesion.suplantacion && req.sesion.suplantacion.activa) {
    return res.redirect(302, '/home');
  }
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
    return res.json({ ok: true, autenticado: false, usuario: null, puedeVerComo: false, suplantacion: null });
  }
  let tienePortalEmpleado = false;
  if (req.sesion.identificacion) {
    try {
      const vinc = await authEmp.buscarVinculacionActiva(req.sesion.identificacion);
      tienePortalEmpleado = Boolean(vinc);
    } catch {}
  }
  const cfg = await authService.leerConfigAuth();
  const puedeVerComo = req.sesion.suplantacion && req.sesion.suplantacion.activa
    ? true
    : authService.puedeVerComo(req.sesion, cfg);

  return res.json({
    ok: true,
    autenticado: true,
    tienePortalEmpleado,
    puedeVerComo,
    suplantacion: req.sesion.suplantacion
      ? {
          activa: true,
          adminId: req.sesion.suplantacion.adminId,
          adminNombre: req.sesion.suplantacion.adminNombre,
          soloLectura: req.sesion.suplantacion.soloLectura,
        }
      : null,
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
    if (req.sesion && req.sesion.suplantacion && req.sesion.suplantacion.activa) {
      return res.status(403).json({ ok: false, error: 'No puedes cambiar la contraseña mientras ves como otro usuario.' });
    }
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
      if (req.sesion && req.sesion.suplantacion && req.sesion.suplantacion.activa) {
        return res.status(403).json({ ok: false, error: 'Vuelve a tu cuenta para reiniciar contraseñas.' });
      }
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

// ── Modo "Ver como usuario" (ERP + Portal Colaborador) ──────────────────────
async function resolverAdminVerComo(req) {
  const cfg = await authService.leerConfigAuth();
  if (!cfg.verComoHabilitado) {
    return { ok: false, status: 403, error: 'La función "Ver como usuario" está deshabilitada en Config_Parametros.' };
  }

  let adminId = null;
  if (req.sesion && req.sesion.suplantacion && req.sesion.suplantacion.activa) {
    adminId = req.sesion.suplantacion.adminId;
  } else if (req.sesionEmpleado && req.sesionEmpleado.suplantacion && req.sesionEmpleado.suplantacion.activa) {
    adminId = req.sesionEmpleado.suplantacion.adminId;
  } else if (req.sesion && !req.sesion.debeCambiarClave) {
    adminId = req.sesion.id;
  }

  if (!adminId) {
    return { ok: false, status: 401, error: 'Debes iniciar sesión en el ERP con un rol autorizado.' };
  }

  const admin = await authService.obtenerCuentaPorId(adminId);
  if (!admin || !admin.activo || !authService.puedeVerComo(admin, cfg)) {
    return { ok: false, status: 403, error: 'Tu rol no tiene permiso para usar "Ver como usuario".' };
  }

  return { ok: true, admin, cfg };
}

router.get('/auth/ver-como/estado', cargarSesionOpcional, cargarSesionEmpleadoOpcional, async (req, res) => {
  try {
    const cfg = await authService.leerConfigAuth();
    const supErp = req.sesion && req.sesion.suplantacion && req.sesion.suplantacion.activa ? req.sesion.suplantacion : null;
    const supEmp = req.sesionEmpleado && req.sesionEmpleado.suplantacion && req.sesionEmpleado.suplantacion.activa ? req.sesionEmpleado.suplantacion : null;

    let puedeVerComo = false;
    if (cfg.verComoHabilitado) {
      if (supErp || supEmp) {
        puedeVerComo = true;
      } else if (req.sesion && !req.sesion.debeCambiarClave) {
        puedeVerComo = authService.puedeVerComo(req.sesion, cfg);
      }
    }

    return res.json({
      ok: true,
      habilitado: cfg.verComoHabilitado,
      puedeVerComo,
      erp: supErp
        ? {
            activa: true,
            adminId: supErp.adminId,
            adminNombre: supErp.adminNombre,
            soloLectura: supErp.soloLectura,
            objetivo: {
              id: req.sesion.id,
              nombre: req.sesion.nombre,
              rol: req.sesion.rol,
              cargo: req.sesion.cargo,
              operacion: req.sesion.operacion,
              regional: req.sesion.regional,
            },
          }
        : { activa: false },
      empleado: supEmp
        ? {
            activa: true,
            adminId: supEmp.adminId,
            adminNombre: supEmp.adminNombre,
            soloLectura: supEmp.soloLectura,
            objetivo: {
              idVinculacion: req.sesionEmpleado.idVinculacion,
              identificacion: req.sesionEmpleado.identificacion,
              nombre: req.sesionEmpleado.nombre,
              cargo: req.sesionEmpleado.cargo,
              operacion: req.sesionEmpleado.operacion,
              regional: req.sesionEmpleado.regional,
            },
          }
        : { activa: false },
    });
  } catch (err) {
    console.error('[auth] GET /auth/ver-como/estado:', err.message);
    return res.status(500).json({ ok: false, error: 'Error consultando estado de Ver como.' });
  }
});

router.get('/auth/ver-como/buscar', cargarSesionOpcional, cargarSesionEmpleadoOpcional, async (req, res) => {
  try {
    const check = await resolverAdminVerComo(req);
    if (!check.ok) return res.status(check.status).json({ ok: false, error: check.error });

    const tipo = String(req.query.tipo || 'erp').toLowerCase() === 'empleado' ? 'empleado' : 'erp';
    const q = String(req.query.q || '').trim();
    const items = tipo === 'empleado'
      ? await authEmp.buscarColaboradoresParaVerComo(q, 30)
      : await authService.buscarUsuariosParaVerComo(q, 30);

    return res.json({ ok: true, tipo, items });
  } catch (err) {
    console.error('[auth] GET /auth/ver-como/buscar:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo buscar usuarios.' });
  }
});

router.post('/auth/ver-como/iniciar', cargarSesionOpcional, cargarSesionEmpleadoOpcional, async (req, res) => {
  try {
    const check = await resolverAdminVerComo(req);
    if (!check.ok) return res.status(check.status).json({ ok: false, error: check.error });

    const { admin, cfg } = check;
    const tipo = String((req.body && req.body.tipo) || 'erp').toLowerCase() === 'empleado' ? 'empleado' : 'erp';
    const id = String((req.body && req.body.id) || '').trim();
    const soloLectura = req.body && req.body.soloLectura !== undefined ? Boolean(req.body.soloLectura) : true;
    const ip = obtenerIp(req);

    if (!id) {
      return res.status(400).json({ ok: false, error: 'Selecciona un usuario o colaborador.' });
    }

    if (tipo === 'empleado') {
      const vinc = await authEmp.buscarVinculacionActiva(id);
      if (!vinc) {
        return res.status(404).json({ ok: false, error: 'No se encontró una vinculación activa para esa identificación.' });
      }
      const tokenEmp = authEmp.firmarTokenEmpleado(
        {
          identificacion: vinc.identificacion,
          idVinculacion: vinc.idVinculacion,
          sessionVersion: 1,
          usuarioErpId: null,
          debeCambiarClave: false,
          impersonatedBy: admin.id,
          impersonatedBySv: admin.sessionVersion,
          soloLectura,
        },
        cfg.duracionHoras,
        cfg.minutosVerComo
      );
      authEmp.establecerCookieEmpleado(res, req, tokenEmp, cfg.duracionHoras, cfg.minutosVerComo);
      await authService.registrarAuditoriaVerComo(admin, {
        tipo: 'empleado',
        objetivoId: vinc.identificacion,
        objetivoNombre: `${vinc.nombre} (${vinc.cargo})`,
        evento: 'INICIAR',
        soloLectura,
        ip,
      });
      return res.json({ ok: true, tipo: 'empleado', soloLectura, redirectTo: '/empleado' });
    }

    // tipo === 'erp'
    if (id === admin.id) {
      return res.status(400).json({ ok: false, error: 'Ya estás usando tu propia cuenta.' });
    }
    const objetivo = await authService.asegurarCuentaPorId(id);
    if (!objetivo) {
      return res.status(404).json({ ok: false, error: 'Usuario no encontrado en Maestro_Usuarios.' });
    }
    const tokenErp = authService.firmarTokenSesion(
      {
        usuarioId: objetivo.id,
        sessionVersion: objetivo.sessionVersion,
        debeCambiarClave: false,
        impersonatedBy: admin.id,
        impersonatedBySv: admin.sessionVersion,
        soloLectura,
      },
      cfg.duracionHoras,
      cfg.minutosVerComo
    );
    authService.establecerCookieSesion(res, req, tokenErp, cfg.duracionHoras, cfg.minutosVerComo);
    await authService.registrarAuditoriaVerComo(admin, {
      tipo: 'erp',
      objetivoId: objetivo.id,
      objetivoNombre: `${objetivo.nombre} (${objetivo.rol})`,
      evento: 'INICIAR',
      soloLectura,
      ip,
    });
    return res.json({ ok: true, tipo: 'erp', soloLectura, redirectTo: '/home' });
  } catch (err) {
    console.error('[auth] POST /auth/ver-como/iniciar:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo iniciar el modo Ver como.' });
  }
});

router.post('/auth/ver-como/modo', cargarSesionOpcional, cargarSesionEmpleadoOpcional, async (req, res) => {
  try {
    const check = await resolverAdminVerComo(req);
    if (!check.ok) return res.status(check.status).json({ ok: false, error: check.error });

    const { admin, cfg } = check;
    const tipo = String((req.body && req.body.tipo) || 'erp').toLowerCase() === 'empleado' ? 'empleado' : 'erp';
    const soloLectura = req.body && req.body.soloLectura !== undefined ? Boolean(req.body.soloLectura) : true;
    const ip = obtenerIp(req);

    if (tipo === 'empleado') {
      if (!req.sesionEmpleado || !req.sesionEmpleado.suplantacion || !req.sesionEmpleado.suplantacion.activa) {
        return res.status(400).json({ ok: false, error: 'No hay una vista de colaborador activa.' });
      }
      const tokenEmp = authEmp.firmarTokenEmpleado(
        {
          identificacion: req.sesionEmpleado.identificacion,
          idVinculacion: req.sesionEmpleado.idVinculacion,
          sessionVersion: 1,
          usuarioErpId: req.sesionEmpleado.usuarioErpId || null,
          debeCambiarClave: false,
          impersonatedBy: admin.id,
          impersonatedBySv: admin.sessionVersion,
          soloLectura,
        },
        cfg.duracionHoras,
        cfg.minutosVerComo
      );
      authEmp.establecerCookieEmpleado(res, req, tokenEmp, cfg.duracionHoras, cfg.minutosVerComo);
      await authService.registrarAuditoriaVerComo(admin, {
        tipo: 'empleado',
        objetivoId: req.sesionEmpleado.identificacion,
        objetivoNombre: req.sesionEmpleado.nombre,
        evento: 'CAMBIAR_MODO',
        soloLectura,
        ip,
      });
      return res.json({ ok: true, tipo: 'empleado', soloLectura });
    }

    if (!req.sesion || !req.sesion.suplantacion || !req.sesion.suplantacion.activa) {
      return res.status(400).json({ ok: false, error: 'No hay una vista de usuario ERP activa.' });
    }
    const tokenErp = authService.firmarTokenSesion(
      {
        usuarioId: req.sesion.id,
        sessionVersion: req.sesion.sessionVersion,
        debeCambiarClave: false,
        impersonatedBy: admin.id,
        impersonatedBySv: admin.sessionVersion,
        soloLectura,
      },
      cfg.duracionHoras,
      cfg.minutosVerComo
    );
    authService.establecerCookieSesion(res, req, tokenErp, cfg.duracionHoras, cfg.minutosVerComo);
    await authService.registrarAuditoriaVerComo(admin, {
      tipo: 'erp',
      objetivoId: req.sesion.id,
      objetivoNombre: req.sesion.nombre,
      evento: 'CAMBIAR_MODO',
      soloLectura,
      ip,
    });
    return res.json({ ok: true, tipo: 'erp', soloLectura });
  } catch (err) {
    console.error('[auth] POST /auth/ver-como/modo:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo cambiar el modo.' });
  }
});

router.post('/auth/ver-como/salir', cargarSesionOpcional, cargarSesionEmpleadoOpcional, async (req, res) => {
  try {
    const supErp = req.sesion && req.sesion.suplantacion && req.sesion.suplantacion.activa ? req.sesion.suplantacion : null;
    const supEmp = req.sesionEmpleado && req.sesionEmpleado.suplantacion && req.sesionEmpleado.suplantacion.activa ? req.sesionEmpleado.suplantacion : null;

    if (!supErp && !supEmp) {
      return res.json({ ok: true, redirectTo: '/home' });
    }

    const adminId = (supErp && supErp.adminId) || (supEmp && supEmp.adminId);
    const [admin, cfg] = await Promise.all([
      authService.obtenerCuentaPorId(adminId),
      authService.leerConfigAuth(),
    ]);
    const ip = obtenerIp(req);

    if (supEmp) {
      authEmp.limpiarCookieEmpleado(res, req);
      if (admin) {
        await authService.registrarAuditoriaVerComo(admin, {
          tipo: 'empleado',
          objetivoId: req.sesionEmpleado.identificacion,
          objetivoNombre: req.sesionEmpleado.nombre,
          evento: 'SALIR',
          soloLectura: supEmp.soloLectura,
          ip,
        });
      }
    }

    if (supErp && admin && admin.activo) {
      const tokenAdmin = authService.firmarTokenSesion(
        {
          usuarioId: admin.id,
          sessionVersion: admin.sessionVersion,
          debeCambiarClave: admin.debeCambiarClave,
        },
        cfg.duracionHoras
      );
      authService.establecerCookieSesion(res, req, tokenAdmin, cfg.duracionHoras);
      await authService.registrarAuditoriaVerComo(admin, {
        tipo: 'erp',
        objetivoId: req.sesion.id,
        objetivoNombre: req.sesion.nombre,
        evento: 'SALIR',
        soloLectura: supErp.soloLectura,
        ip,
      });
    } else if (supErp) {
      authService.limpiarCookieSesion(res, req);
    }

    return res.json({ ok: true, redirectTo: '/home' });
  } catch (err) {
    console.error('[auth] POST /auth/ver-como/salir:', err.message);
    return res.status(500).json({ ok: false, error: 'No se pudo salir del modo Ver como.' });
  }
});

module.exports = router;
