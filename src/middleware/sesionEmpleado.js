'use strict';

// ── Middleware de sesión firmada del Portal Empleado (cookie logyser_empleado) ──

const authEmp = require('../services/authEmpleadoService');

async function cargarSesionEmpleadoOpcional(req, res, next) {
  req.sesionEmpleado = null;
  try {
    const sesion = await authEmp.resolverSesionEmpleado(req);
    if (!sesion) {
      const cookies = require('../services/authService').parsearCookies(req);
      if (cookies[authEmp.COOKIE_EMPLEADO]) authEmp.limpiarCookieEmpleado(res, req);
      return next();
    }
    req.sesionEmpleado = sesion;
    return next();
  } catch (err) {
    console.error('[middleware/sesionEmpleado] Error:', err.message);
    return next();
  }
}

function requerirSesionEmpleado({ permitirCambioPendiente = false } = {}) {
  return async (req, res, next) => {
    const continuar = () => {
      if (!req.sesionEmpleado) {
        return res.status(401).json({ ok: false, error: 'Debes iniciar sesión en Mi Portal Colaborador.' });
      }
      if (req.sesionEmpleado.debeCambiarClave && !permitirCambioPendiente) {
        return res.status(403).json({
          ok: false,
          codigo: 'DEBE_CAMBIAR_CLAVE',
          error: 'Debes cambiar tu contraseña inicial antes de continuar.',
        });
      }
      // Fuente única de verdad: ignora cualquier idvinculacion manipulado en query o body
      req.query.idvinculacion = req.sesionEmpleado.idVinculacion;
      req.query.idVinculacion = req.sesionEmpleado.idVinculacion;
      if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
        req.body.idvinculacion = req.sesionEmpleado.idVinculacion;
        req.body.idVinculacion = req.sesionEmpleado.idVinculacion;
      }
      return next();
    };
    if (req.sesionEmpleado !== undefined) return continuar();
    return cargarSesionEmpleadoOpcional(req, res, continuar);
  };
}

module.exports = {
  cargarSesionEmpleadoOpcional,
  requerirSesionEmpleado,
};
