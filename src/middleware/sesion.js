'use strict';

// ── Middleware de sesión firmada (cookie HttpOnly) ──────────────────────────
// Lee la cookie `logyser_session`, valida firma JWT, estado activo y `session_version`
// en Auth_Usuarios + Maestro_Usuarios.

const authService = require('../services/authService');

function esPeticionApi(req) {
  if (req.xhr) return true;
  if (req.path.startsWith('/api') || req.originalUrl.startsWith('/auth/')) return true;
  const accept = String(req.headers.accept || '').toLowerCase();
  if (accept.includes('application/json') && !accept.includes('text/html')) return true;
  return false;
}

/**
 * Carga `req.sesion` si existe una cookie válida, sin bloquear si no hay sesión.
 */
async function cargarSesionOpcional(req, res, next) {
  req.sesion = null;
  try {
    const cookies = authService.parsearCookies(req);
    const token = cookies[authService.COOKIE_SESION];
    if (!token) return next();

    const payload = authService.verificarTokenSesion(token);
    if (!payload) {
      authService.limpiarCookieSesion(res, req);
      return next();
    }

    if (payload.imp) {
      const [admin, cfg] = await Promise.all([
        authService.obtenerCuentaPorId(payload.imp),
        authService.leerConfigAuth(),
      ]);
      if (
        !admin ||
        !admin.activo ||
        admin.sessionVersion !== Number(payload.impSv) ||
        !authService.puedeVerComo(admin, cfg)
      ) {
        authService.limpiarCookieSesion(res, req);
        return next();
      }
      const cuenta = await authService.obtenerCuentaPorId(payload.uid);
      if (!cuenta) {
        authService.limpiarCookieSesion(res, req);
        return next();
      }
      req.sesion = {
        id: cuenta.id,
        nombre: cuenta.nombre,
        rol: cuenta.rol,
        cargo: cuenta.cargo,
        operacion: cuenta.operacion,
        regional: cuenta.regional,
        area: cuenta.area,
        colaborador: cuenta.colaborador,
        email: cuenta.email,
        foto: cuenta.foto,
        identificacion: cuenta.identificacion,
        debeCambiarClave: false,
        sessionVersion: cuenta.sessionVersion,
        suplantacion: {
          activa: true,
          adminId: admin.id,
          adminNombre: admin.nombre,
          adminRol: admin.rol,
          adminSv: admin.sessionVersion,
          soloLectura: Boolean(payload.ro),
        },
      };
      return next();
    }

    const cuenta = await authService.obtenerCuentaPorId(payload.uid);
    if (!cuenta || !cuenta.activo || cuenta.sessionVersion !== Number(payload.sv)) {
      authService.limpiarCookieSesion(res, req);
      return next();
    }

    req.sesion = {
      id: cuenta.id,
      nombre: cuenta.nombre,
      rol: cuenta.rol,
      cargo: cuenta.cargo,
      operacion: cuenta.operacion,
      regional: cuenta.regional,
      area: cuenta.area,
      colaborador: cuenta.colaborador,
      email: cuenta.email,
      foto: cuenta.foto,
      identificacion: cuenta.identificacion,
      debeCambiarClave: cuenta.debeCambiarClave,
      sessionVersion: cuenta.sessionVersion,
      suplantacion: null,
    };
    return next();
  } catch (err) {
    console.error('[middleware/sesion] Error cargando sesión:', err.message);
    return next();
  }
}

const RUTAS_MODULOS_RAIZ = new Set([
  '/', '/home', '/nomina', '/facturacion', '/contabilidad', '/sst',
  '/talenthub', '/cloud-docs', '/clouddocs', '/inventario',
  '/configuracion', '/auditoria', '/directorio', '/directoriocorporativo', '/ia',
]);

function esAtajoLegadoConUsuario(req) {
  if (req.method !== 'GET' || esPeticionApi(req)) return false;
  const claves = Object.keys(req.query || {});
  if (!claves.length) return false;
  // Solo redirige al Home si ?usuario= es el ÚNICO parámetro (atajo viejo de PWA/marcador).
  // Si trae parámetros específicos (tab, idrecibo, idservicio, q, etc.), es un enlace profundo y se respeta.
  if (!claves.every((k) => k.toLowerCase() === 'usuario')) return false;
  const rutaLimpia = String(req.originalUrl || '').split('?')[0].replace(/\/+$/, '') || '/';
  return RUTAS_MODULOS_RAIZ.has(rutaLimpia.toLowerCase());
}

/**
 * Exige una sesión válida.
 * - Si llega un acceso directo legado de PWA/marcador (ej. /facturacion?usuario=ID):
 *   redirige al Home (/home si ya hay sesión, o /login sin next si no hay sesión).
 * - Si no hay sesión: redirige a /login?next=... (HTML) o responde 401 (API).
 * - Si debe_cambiar_clave = 1 (y permitirCambioPendiente = false): redirige a /cambiar-clave?next=...
 * - Sobrescribe req.query.usuario con el usuario verificado de la sesión para compatibilidad
 *   gradual con los módulos existentes.
 */
function requerirSesion({ permitirCambioPendiente = false } = {}) {
  return async (req, res, next) => {
    const continuar = () => {
      // Si la sesión ya se verificó en esta misma petición (router.use + ruta), no se repite:
      // la primera pasada pone ?usuario= y la segunda lo confundía con un atajo legado → /home.
      if (req.sesion && req.usuarioSesion === req.sesion.id && !(req.sesion.debeCambiarClave && !permitirCambioPendiente)) {
        return next();
      }
      const esAtajoLegado = esAtajoLegadoConUsuario(req);

      if (!req.sesion) {
        if (esAtajoLegado) {
          return res.redirect(302, '/login');
        }
        const destino = authService.sanitizarDestino(req.originalUrl, '/home');
        const loginUrl = destino === '/home' ? '/login' : `/login?next=${encodeURIComponent(destino)}`;
        if (esPeticionApi(req)) {
          return res.status(401).json({ ok: false, error: 'Debes iniciar sesión.', loginUrl });
        }
        return res.redirect(302, loginUrl);
      }

      if (req.sesion.debeCambiarClave && !permitirCambioPendiente) {
        const destino = esAtajoLegado ? '/home' : authService.sanitizarDestino(req.originalUrl, '/home');
        const cambiarUrl = `/cambiar-clave?next=${encodeURIComponent(destino)}`;
        if (esPeticionApi(req)) {
          return res.status(403).json({
            ok: false,
            codigo: 'DEBE_CAMBIAR_CLAVE',
            error: 'Debes cambiar tu contraseña inicial antes de continuar.',
            cambiarClaveUrl: cambiarUrl,
          });
        }
        return res.redirect(302, cambiarUrl);
      }

      if (esAtajoLegado) {
        return res.redirect(302, '/home');
      }

      // Fuente única de verdad: ignora cualquier ?usuario= manipulado en la URL,
      // y también el "usuario" del cuerpo (JSON o formulario) y el encabezado x-usuario.
      // Los formularios con archivos (multipart) se leen después: esas rutas deben usar
      // req.usuarioSesion o req.sesion.id.
      req.query.usuario = req.sesion.id;
      req.usuarioSesion = req.sesion.id;
      if (req.body && typeof req.body === 'object' && Object.prototype.hasOwnProperty.call(req.body, 'usuario')) {
        req.body.usuario = req.sesion.id;
      }
      if (req.headers && req.headers['x-usuario']) req.headers['x-usuario'] = req.sesion.id;
      return next();
    };

    if (req.sesion !== undefined) return continuar();
    return cargarSesionOpcional(req, res, continuar);
  };
}

function requerirRol(...rolesPermitidos) {
  const norm = (s) =>
    String(s || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();
  const permitidos = new Set(rolesPermitidos.map(norm));

  return (req, res, next) => {
    if (!req.sesion) {
      return res.status(401).json({ ok: false, error: 'Debes iniciar sesión.' });
    }
    if (!permitidos.has(norm(req.sesion.rol))) {
      return res.status(403).json({ ok: false, error: 'No tienes permiso para esta acción.' });
    }
    return next();
  };
}

/**
 * Para montar en un router con router.use('/api', ...): exige la sesión del ERP en todas
 * las rutas de la API, salvo las públicas (firmas y respuestas por enlace con token).
 * Las rutas públicas se escriben relativas a /api, por ejemplo '/firmar' o '/responder/:id'.
 */
function requerirSesionApiSalvo(rutasPublicas = []) {
  const exigir = requerirSesion();
  const patrones = rutasPublicas.map((r) => (r instanceof RegExp
    ? r
    : new RegExp('^' + r.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[A-Za-z_]+/g, '[^/]+') + '/?$')));
  return (req, res, next) => (patrones.some((p) => p.test(req.path)) ? next() : exigir(req, res, next));
}

/**
 * Para rutas con archivos (multer): va DESPUÉS de upload.single(...), porque ese cuerpo
 * se lee tarde. Reemplaza el campo indicado (por defecto "usuario") por el usuario de la sesión.
 */
function usuarioDeSesionEnCuerpo(campo = 'usuario') {
  return (req, res, next) => {
    const id = req.usuarioSesion || (req.sesion && req.sesion.id);
    if (id && req.body && typeof req.body === 'object') req.body[campo] = id;
    next();
  };
}

const METODOS_ESCRITURA = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

/**
 * Middleware global: si hay una sesión "Ver como usuario" activa en modo Solo lectura
 * (ERP o Portal Colaborador), bloquea cualquier escritura (POST/PUT/PATCH/DELETE)
 * salvo los controles propios de logout y de gestión de "Ver como".
 */
async function bloquearEscrituraSiSoloLectura(req, res, next) {
  if (!METODOS_ESCRITURA.has(req.method)) return next();

  const ruta = req.path || '';
  if (
    ruta === '/auth/logout' ||
    ruta.startsWith('/auth/ver-como/') ||
    ruta === '/empleado/api/logout'
  ) {
    return next();
  }

  try {
    const cookies = authService.parsearCookies(req);
    const esPortalEmpleado = ruta === '/empleado' || ruta.startsWith('/empleado/');

    if (esPortalEmpleado) {
      const authEmp = require('../services/authEmpleadoService');
      const tokenEmp = cookies[authEmp.COOKIE_EMPLEADO];
      if (!tokenEmp) return next();
      const payloadEmp = authEmp.verificarTokenEmpleado(tokenEmp);
      if (payloadEmp && payloadEmp.imp && payloadEmp.ro) {
        return res.status(403).json({
          ok: false,
          codigo: 'SOLO_LECTURA',
          error: 'Acción bloqueada: estás en modo "Ver como" (Solo lectura). Cambia a modo Interactivo en la barra superior si deseas ejecutar cambios reales.',
        });
      }
      return next();
    }

    const tokenErp = cookies[authService.COOKIE_SESION];
    if (!tokenErp) return next();
    const payloadErp = authService.verificarTokenSesion(tokenErp);
    if (payloadErp && payloadErp.imp && payloadErp.ro) {
      return res.status(403).json({
        ok: false,
        codigo: 'SOLO_LECTURA',
        error: 'Acción bloqueada: estás en modo "Ver como" (Solo lectura). Cambia a modo Interactivo en la barra superior si deseas ejecutar cambios reales.',
      });
    }
    return next();
  } catch {
    return next();
  }
}

module.exports = {
  requerirSesionApiSalvo,
  usuarioDeSesionEnCuerpo,
  cargarSesionOpcional,
  requerirSesion,
  requerirRol,
  bloquearEscrituraSiSoloLectura,
};
