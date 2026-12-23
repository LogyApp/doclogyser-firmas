'use strict';

// ── Servicio de autenticación del Portal Empleado (/empleado) ───────────────
// Reglas:
//   - Solo trabajadores con Estado = 'Activo' en Maestro_Vinculación.
//   - Si el trabajador también está en Maestro_Usuarios (Auth_Usuarios), comparte
//     la MISMA contraseña del ERP (una sola clave por persona) y habilita el salto
//     bidireccional sin reingresar entre /empleado y /home.
//   - Si NO está en Maestro_Usuarios, usa Auth_Empleados (clave inicial = cédula,
//     con cambio obligatorio al primer ingreso) y recuperación vía Maestro_Segmentación.Email.

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const pool = require('./db');
const authService = require('./authService');
const auditoria = require('./auditoria');

const COOKIE_EMPLEADO = 'logyser_empleado';

function limpiarIdentificacion(raw) {
  return String(raw || '').replace(/[^0-9A-Za-z-]/g, '').trim();
}

function limpiarNombre(nombre) {
  if (!nombre) return '';
  const partes = String(nombre).split(' ** ');
  return (partes.length > 1 ? partes[1] : nombre).trim();
}

function ahoraColombia(offsetMs = 0) {
  const d = new Date(Date.now() - 5 * 3600000 + offsetMs);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

function parsearFechaColombia(valor) {
  if (!valor) return null;
  if (valor instanceof Date) return valor;
  const m = String(valor).trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return null;
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] + 5, +m[5], +m[6]));
}

function compararSeguro(a, b) {
  const ba = Buffer.from(String(a || ''), 'utf8');
  const bb = Buffer.from(String(b || ''), 'utf8');
  if (ba.length !== bb.length || ba.length === 0) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function obtenerSecretoJwt() {
  const secret = process.env.JWT_SECRET;
  if (!secret || String(secret).trim().length < 16) {
    throw new Error('JWT_SECRET no está configurado o es demasiado corto.');
  }
  return String(secret).trim();
}

function esHttps(req) {
  if (!req) return process.env.NODE_ENV === 'production';
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return Boolean(req.secure || proto === 'https' || process.env.NODE_ENV === 'production');
}

function firmarTokenEmpleado(
  {
    identificacion,
    idVinculacion,
    sessionVersion,
    usuarioErpId = null,
    debeCambiarClave = false,
    impersonatedBy = null,
    impersonatedBySv = null,
    soloLectura = false,
  },
  duracionHoras,
  duracionMinutos = null
) {
  const payload = {
    emp: String(identificacion),
    vinc: String(idVinculacion),
    sv: Number(sessionVersion) || 1,
    erp: usuarioErpId || null,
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
    { algorithm: 'HS256', expiresIn }
  );
}

function verificarTokenEmpleado(token) {
  if (!token) return null;
  try {
    const p = jwt.verify(String(token), obtenerSecretoJwt(), { algorithms: ['HS256'] });
    if (!p || !p.emp || !p.vinc) return null;
    return p;
  } catch {
    return null;
  }
}

function establecerCookieEmpleado(res, req, token, duracionHoras, duracionMinutos = null) {
  const maxAge = duracionMinutos
    ? Math.max(300, Math.round(duracionMinutos * 60))
    : Math.max(3600, Math.round(duracionHoras * 3600));
  const partes = [
    `${COOKIE_EMPLEADO}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (esHttps(req)) partes.push('Secure');
  res.append('Set-Cookie', partes.join('; '));
}

function limpiarCookieEmpleado(res, req) {
  const partes = [
    `${COOKIE_EMPLEADO}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0',
    'Expires=Thu, 01 Jan 1970 00:00:00 GMT',
  ];
  if (esHttps(req)) partes.push('Secure');
  res.append('Set-Cookie', partes.join('; '));
}

// ── Búsqueda de trabajador Activo ───────────────────────────────────────────
async function buscarVinculacionActiva(identificacion) {
  const idLimpio = limpiarIdentificacion(identificacion);
  if (!idLimpio) return null;

  const [rows] = await pool.execute(
    `SELECT
       \`Id Vinculación\` AS idVinculacion,
       \`Identificación\` AS identificacion,
       Trabajador AS trabajador,
       Cargo AS cargo,
       \`Operación\` AS operacion,
       Regional AS regional,
       Estado AS estado
     FROM \`Maestro_Vinculación\`
     WHERE \`Identificación\` = ? AND LOWER(TRIM(COALESCE(Estado, ''))) = 'activo'
     ORDER BY \`Fecha de Ingreso\` DESC, \`Id Vinculación\` DESC
     LIMIT 1`,
    [idLimpio]
  );
  if (!rows.length) return null;
  const r = rows[0];

  const [seg] = await pool.execute(
    'SELECT Email FROM `Maestro_Segmentación` WHERE `Identificación` = ? LIMIT 1',
    [idLimpio]
  );
  const email = seg.length && seg[0].Email ? String(seg[0].Email).trim() : '';

  return {
    idVinculacion: String(r.idVinculacion),
    identificacion: String(r.identificacion),
    nombre: limpiarNombre(r.trabajador),
    cargo: r.cargo || '—',
    operacion: r.operacion || '—',
    regional: r.regional || '—',
    estado: r.estado || 'Activo',
    email,
  };
}

async function asegurarFilaAuthEmpleado(identificacion) {
  await pool.execute(
    `INSERT IGNORE INTO Auth_Empleados (identificacion, clave_hash, debe_cambiar_clave, activo)
     VALUES (?, NULL, 1, 1)`,
    [identificacion]
  );
  const [rows] = await pool.execute('SELECT * FROM Auth_Empleados WHERE identificacion = ? LIMIT 1', [identificacion]);
  return rows[0] || null;
}

// ── Login en /empleado (unificado con ERP si existe en Maestro_Usuarios) ────
async function autenticarEmpleado(identificacionRaw, clave, { ip = null } = {}) {
  const idLimpio = limpiarIdentificacion(identificacionRaw);
  const errorGenerico = { ok: false, codigo: 'CREDENCIALES', error: 'Identificación o contraseña incorrectos.' };
  if (!idLimpio || !clave) return errorGenerico;

  const vinc = await buscarVinculacionActiva(idLimpio);
  if (!vinc) {
    return {
      ok: false,
      codigo: 'NO_ACTIVO',
      error: 'No encontramos una vinculación activa con esa identificación. Si estás activo y no puedes ingresar, contacta a Talento Humano.',
    };
  }

  const cfg = await authService.leerConfigAuth();

  // 1. ¿También es usuario del ERP (Maestro_Usuarios)? Usa la MISMA contraseña del ERP!
  const cuentaErp = await authService.buscarCuentaPorIdentificador(idLimpio);
  if (cuentaErp) {
    const rErp = await authService.autenticar(cuentaErp.id, clave, { ip });
    if (!rErp.ok) return rErp;

    const tokenEmp = firmarTokenEmpleado(
      {
        identificacion: vinc.identificacion,
        idVinculacion: vinc.idVinculacion,
        sessionVersion: cuentaErp.sessionVersion,
        usuarioErpId: cuentaErp.id,
        debeCambiarClave: rErp.usuario.debeCambiarClave,
      },
      cfg.duracionHoras
    );

    return {
      ok: true,
      tokenEmpleado: tokenEmp,
      tokenErp: rErp.token,
      duracionHoras: cfg.duracionHoras,
      debeCambiarClave: rErp.usuario.debeCambiarClave,
      tieneAccesoErp: true,
      empleado: { ...vinc, usuarioErpId: cuentaErp.id, usuarioErpRol: cuentaErp.rol },
    };
  }

  // 2. Trabajador general (no está en Maestro_Usuarios): usa Auth_Empleados
  const fila = await asegurarFilaAuthEmpleado(vinc.identificacion);
  if (!fila || fila.activo === 0) {
    return { ok: false, codigo: 'INACTIVO', error: 'Tu acceso al portal está desactivado. Contacta a Talento Humano.' };
  }

  if (fila.bloqueado_hasta) {
    const hasta = parsearFechaColombia(fila.bloqueado_hasta);
    if (hasta && hasta.getTime() > Date.now()) {
      const mins = Math.max(1, Math.ceil((hasta.getTime() - Date.now()) / 60000));
      return {
        ok: false,
        codigo: 'BLOQUEADO',
        error: `Cuenta bloqueada temporalmente por intentos fallidos. Intenta en ${mins} minuto${mins === 1 ? '' : 's'}.`,
      };
    }
  }

  const claveStr = String(clave || '');
  const valida = fila.clave_hash
    ? authService.verificarClave(claveStr, fila.clave_hash)
    : compararSeguro(claveStr.trim(), vinc.identificacion);

  if (!valida) {
    const nuevos = (Number(fila.intentos_fallidos) || 0) + 1;
    if (nuevos >= cfg.maxIntentos) {
      await pool.execute(
        'UPDATE Auth_Empleados SET intentos_fallidos = 0, bloqueado_hasta = ? WHERE identificacion = ?',
        [ahoraColombia(cfg.minutosBloqueo * 60 * 1000), vinc.identificacion]
      );
      return {
        ok: false,
        codigo: 'BLOQUEADO',
        error: `Superaste el límite de intentos. Tu cuenta quedó bloqueada por ${cfg.minutosBloqueo} minutos.`,
      };
    }
    await pool.execute('UPDATE Auth_Empleados SET intentos_fallidos = ? WHERE identificacion = ?', [nuevos, vinc.identificacion]);
    return errorGenerico;
  }

  await pool.execute(
    'UPDATE Auth_Empleados SET intentos_fallidos = 0, bloqueado_hasta = NULL, ultimo_ingreso = ? WHERE identificacion = ?',
    [ahoraColombia(), vinc.identificacion]
  );

  const debeCambiar = Boolean(fila.debe_cambiar_clave);
  const tokenEmp = firmarTokenEmpleado(
    {
      identificacion: vinc.identificacion,
      idVinculacion: vinc.idVinculacion,
      sessionVersion: Number(fila.session_version) || 1,
      usuarioErpId: null,
      debeCambiarClave: debeCambiar,
    },
    cfg.duracionHoras
  );

  return {
    ok: true,
    tokenEmpleado: tokenEmp,
    tokenErp: null,
    duracionHoras: cfg.duracionHoras,
    debeCambiarClave: debeCambiar,
    tieneAccesoErp: false,
    empleado: vinc,
  };
}

// ── Cambio de contraseña desde /empleado ────────────────────────────────────
async function cambiarClaveEmpleado(sesionEmp, { claveActual, claveNueva, confirmar, ip = null } = {}) {
  const cfg = await authService.leerConfigAuth();

  // Si tiene cuenta ERP, cambia la contraseña unificada en Auth_Usuarios
  if (sesionEmp.usuarioErpId) {
    const r = await authService.cambiarClave(sesionEmp.usuarioErpId, {
      claveActual,
      claveNueva,
      confirmar,
      forzado: sesionEmp.debeCambiarClave,
      ip,
    });
    if (!r.ok) return r;
    const cuentaErp = await authService.obtenerCuentaPorId(sesionEmp.usuarioErpId);
    const tokenEmp = firmarTokenEmpleado(
      {
        identificacion: sesionEmp.identificacion,
        idVinculacion: sesionEmp.idVinculacion,
        sessionVersion: cuentaErp.sessionVersion,
        usuarioErpId: cuentaErp.id,
        debeCambiarClave: false,
      },
      cfg.duracionHoras
    );
    return { ok: true, tokenEmpleado: tokenEmp, tokenErp: r.token, duracionHoras: cfg.duracionHoras };
  }

  // Trabajador general: actualiza Auth_Empleados
  if (String(claveNueva || '') !== String(confirmar || '')) {
    return { ok: false, error: 'La nueva contraseña y su confirmación no coinciden.' };
  }
  const errPol = authService.validarPoliticaClave(claveNueva, sesionEmp.identificacion);
  if (errPol) return { ok: false, error: errPol };

  const fila = await asegurarFilaAuthEmpleado(sesionEmp.identificacion);
  if (!sesionEmp.debeCambiarClave) {
    const okActual = fila.clave_hash
      ? authService.verificarClave(claveActual, fila.clave_hash)
      : compararSeguro(String(claveActual || '').trim(), sesionEmp.identificacion);
    if (!okActual) return { ok: false, error: 'La contraseña actual es incorrecta.' };
  }

  const nuevoHash = authService.hashearClave(claveNueva);
  const nuevaVersion = (Number(fila.session_version) || 1) + 1;

  await pool.withTransaction(async (conn) => {
    await conn.execute(
      `UPDATE Auth_Empleados
       SET clave_hash = ?, debe_cambiar_clave = 0, intentos_fallidos = 0,
           bloqueado_hasta = NULL, session_version = ?
       WHERE identificacion = ?`,
      [nuevoHash, nuevaVersion, sesionEmp.identificacion]
    );
    await auditoria.registrar(
      conn,
      {
        usuarioId: `emp-${sesionEmp.identificacion}`,
        usuarioNombre: sesionEmp.nombre || sesionEmp.identificacion,
        rol: null,
        ip,
        requestId: crypto.randomUUID(),
        origen: 'APP',
      },
      {
        modulo: 'configuracion',
        seccion: 'Autenticacion',
        tabla: 'Auth_Empleados',
        registroId: sesionEmp.identificacion,
        referencia: sesionEmp.identificacion,
        accion: 'EDITAR',
        cambios: {
          debe_cambiar_clave: { antes: sesionEmp.debeCambiarClave ? 1 : 0, despues: 0 },
          session_version: { antes: Number(fila.session_version) || 1, despues: nuevaVersion },
        },
        motivo: sesionEmp.debeCambiarClave ? 'Cambio obligatorio de clave inicial (Portal Empleado)' : 'Cambio de clave (Portal Empleado)',
      }
    );
  });

  const tokenEmp = firmarTokenEmpleado(
    {
      identificacion: sesionEmp.identificacion,
      idVinculacion: sesionEmp.idVinculacion,
      sessionVersion: nuevaVersion,
      usuarioErpId: null,
      debeCambiarClave: false,
    },
    cfg.duracionHoras
  );
  return { ok: true, tokenEmpleado: tokenEmp, tokenErp: null, duracionHoras: cfg.duracionHoras };
}

// ── Recuperación de contraseña desde /empleado ──────────────────────────────
function escaparHtml(s) {
  return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

async function solicitarRecuperacionEmpleado(identificacionRaw, { baseUrl, ip = null } = {}) {
  const mensajeNeutro =
    'Si tu identificación está activa y tiene correo registrado, enviamos un enlace para restablecer tu contraseña. ' +
    'Si no tienes correo registrado, solicita apoyo a Talento Humano o al administrador.';

  const idLimpio = limpiarIdentificacion(identificacionRaw);
  if (!idLimpio) return { ok: true, enviado: false, mensaje: mensajeNeutro };

  const vinc = await buscarVinculacionActiva(idLimpio);
  if (!vinc) return { ok: true, enviado: false, mensaje: mensajeNeutro };

  // Si está en Maestro_Usuarios, usa el flujo unificado de recuperación del ERP
  const cuentaErp = await authService.buscarCuentaPorIdentificador(idLimpio);
  if (cuentaErp && cuentaErp.email) {
    return authService.solicitarRecuperacion(cuentaErp.id, { baseUrl, ip });
  }

  const cfg = await authService.leerConfigAuth();
  if (!vinc.email || !cfg.notificacionesCorreo) {
    return { ok: true, enviado: false, mensaje: mensajeNeutro };
  }

  const haceUnaHora = ahoraColombia(-60 * 60 * 1000);
  const [[rec]] = await pool.execute(
    'SELECT COUNT(*) AS n FROM Auth_Tokens_Recuperacion_Empleado WHERE identificacion = ? AND creado_en >= ?',
    [vinc.identificacion, haceUnaHora]
  );
  if (Number(rec.n) >= 3) return { ok: true, enviado: false, mensaje: mensajeNeutro };

  const tokenPlano = crypto.randomBytes(32).toString('hex');
  const tokenHash = crypto.createHash('sha256').update(tokenPlano).digest('hex');
  await pool.execute(
    `INSERT INTO Auth_Tokens_Recuperacion_Empleado (identificacion, token_hash, expira_en, creado_ip, creado_en)
     VALUES (?, ?, ?, ?, ?)`,
    [vinc.identificacion, tokenHash, ahoraColombia(cfg.minutosRecuperacion * 60 * 1000), ip, ahoraColombia()]
  );

  const enlace = `${String(baseUrl || '').replace(/\/+$/, '')}/empleado/restablecer?token=${encodeURIComponent(tokenPlano)}`;
  const { transporter, EMAIL_FROM, encabezadoLogo, LOGO_HEADER_ATTACHMENT, COLOR_ENCABEZADO_AZUL } = require('./email');

  const html = `
    <div style="font-family:Arial,sans-serif;max-width:600px;margin:auto;border:1px solid #e5e7eb;border-radius:8px;overflow:hidden">
      ${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
      <div style="padding:24px;color:#1f2937">
        <h2 style="color:#1B2A5E;margin:0 0 12px;font-size:20px">Restablecer contraseña — Mi Portal</h2>
        <p style="margin:0 0 12px;font-size:14px">Hola <b>${escaparHtml(vinc.nombre)}</b>,</p>
        <p style="margin:0 0 16px;font-size:14px">
          Recibimos una solicitud para restablecer la contraseña de tu Portal Colaborador (ID <b>${escaparHtml(vinc.identificacion)}</b>).
        </p>
        <p style="text-align:center;margin:24px 0">
          <a href="${escaparHtml(enlace)}"
             style="display:inline-block;background:#F55400;color:#ffffff;text-decoration:none;font-weight:bold;padding:12px 24px;border-radius:8px;font-size:14px">
            Crear nueva contraseña
          </a>
        </p>
        <p style="margin:0 0 10px;font-size:13px;color:#4b5563">Este enlace vence en <b>${cfg.minutosRecuperacion} minutos</b> y solo puede usarse una vez.</p>
        <p style="margin:0;font-size:12px;color:#6b7280">Si no solicitaste este cambio, puedes ignorar este correo.</p>
      </div>
    </div>`;

  await transporter.sendMail({
    from: `"LOG&SER Mi Portal" <${EMAIL_FROM}>`,
    to: vinc.email,
    subject: 'Restablecer contraseña — Mi Portal Colaborador LOG&SER',
    html,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });

  return { ok: true, enviado: true, mensaje: mensajeNeutro };
}

async function restablecerClaveEmpleadoConToken(tokenPlano, { claveNueva, confirmar, ip = null } = {}) {
  if (!tokenPlano || typeof tokenPlano !== 'string' || tokenPlano.length < 32) {
    return { ok: false, error: 'Enlace inválido o vencido.' };
  }
  const tokenHash = crypto.createHash('sha256').update(tokenPlano.trim()).digest('hex');
  const [rows] = await pool.execute(
    'SELECT id, identificacion, expira_en, usado_en FROM Auth_Tokens_Recuperacion_Empleado WHERE token_hash = ? LIMIT 1',
    [tokenHash]
  );
  if (!rows.length || rows[0].usado_en) {
    return { ok: false, error: 'El enlace es inválido o ya fue utilizado.' };
  }
  const expira = parsearFechaColombia(rows[0].expira_en);
  if (!expira || expira.getTime() <= Date.now()) {
    return { ok: false, error: 'El enlace ya venció. Solicita uno nuevo.' };
  }

  const identificacion = rows[0].identificacion;
  if (String(claveNueva || '') !== String(confirmar || '')) {
    return { ok: false, error: 'La nueva contraseña y su confirmación no coinciden.' };
  }
  const errPol = authService.validarPoliticaClave(claveNueva, identificacion);
  if (errPol) return { ok: false, error: errPol };

  const fila = await asegurarFilaAuthEmpleado(identificacion);
  const nuevoHash = authService.hashearClave(claveNueva);
  const nuevaVersion = (Number(fila.session_version) || 1) + 1;

  await pool.withTransaction(async (conn) => {
    const [upd] = await conn.execute(
      'UPDATE Auth_Tokens_Recuperacion_Empleado SET usado_en = ? WHERE id = ? AND usado_en IS NULL',
      [ahoraColombia(), rows[0].id]
    );
    if (!upd.affectedRows) throw new Error('TOKEN_USADO');
    await conn.execute(
      `UPDATE Auth_Empleados
       SET clave_hash = ?, debe_cambiar_clave = 0, intentos_fallidos = 0,
           bloqueado_hasta = NULL, session_version = ?
       WHERE identificacion = ?`,
      [nuevoHash, nuevaVersion, identificacion]
    );
  });

  return { ok: true };
}

async function buscarColaboradoresParaVerComo(consulta = '', limite = 30) {
  const q = String(consulta || '').trim();
  const lim = Math.min(50, Math.max(5, Number(limite) || 30));
  let sql = `
    SELECT
      \`Id Vinculación\` AS idVinculacion,
      \`Identificación\` AS identificacion,
      Trabajador AS trabajador,
      Cargo AS cargo,
      \`Operación\` AS operacion,
      Regional AS regional
    FROM \`Maestro_Vinculación\`
    WHERE LOWER(TRIM(COALESCE(Estado, ''))) = 'activo'
  `;
  const params = [];
  if (q) {
    const like = `%${q}%`;
    sql += `
      AND (
        Trabajador LIKE ?
        OR \`Identificación\` LIKE ?
        OR Cargo LIKE ?
        OR \`Operación\` LIKE ?
        OR Regional LIKE ?
      )
    `;
    params.push(like, like, like, like, like);
  }
  sql += ` ORDER BY Trabajador ASC, \`Fecha de Ingreso\` DESC LIMIT ${lim}`;
  const [rows] = await pool.execute(sql, params);
  return rows.map((r) => ({
    idVinculacion: String(r.idVinculacion),
    identificacion: String(r.identificacion),
    nombre: limpiarNombre(r.trabajador),
    cargo: r.cargo || '—',
    operacion: r.operacion || '—',
    regional: r.regional || '—',
  }));
}

// ── Puente bidireccional (SSO transparente) ─────────────────────────────────
async function emitirSesionEmpleadoDesdeErp(sesionErp) {
  if (!sesionErp || !sesionErp.identificacion) {
    return { ok: false, error: 'Tu usuario del ERP no tiene una cédula vinculada en Maestro_Vinculación.' };
  }
  const vinc = await buscarVinculacionActiva(sesionErp.identificacion);
  if (!vinc) {
    return { ok: false, error: 'No tienes una vinculación laboral activa registrada para entrar al Portal Empleado.' };
  }
  const cfg = await authService.leerConfigAuth();
  const sup = sesionErp.suplantacion && sesionErp.suplantacion.activa ? sesionErp.suplantacion : null;
  const duracionMinutos = sup ? cfg.minutosVerComo : null;
  const tokenEmp = firmarTokenEmpleado(
    {
      identificacion: vinc.identificacion,
      idVinculacion: vinc.idVinculacion,
      sessionVersion: sesionErp.sessionVersion,
      usuarioErpId: sesionErp.id,
      debeCambiarClave: sup ? false : Boolean(sesionErp.debeCambiarClave),
      impersonatedBy: sup ? sup.adminId : null,
      impersonatedBySv: sup ? sup.adminSv : null,
      soloLectura: sup ? Boolean(sup.soloLectura) : false,
    },
    cfg.duracionHoras,
    duracionMinutos
  );
  return { ok: true, tokenEmpleado: tokenEmp, duracionHoras: cfg.duracionHoras, duracionMinutos, empleado: vinc };
}

async function emitirSesionErpDesdeEmpleado(sesionEmp) {
  if (!sesionEmp || !sesionEmp.identificacion) {
    return { ok: false, status: 401, error: 'Debes iniciar sesión primero.' };
  }
  const cuentaErp = await authService.buscarCuentaPorIdentificador(sesionEmp.identificacion);
  if (!cuentaErp || !cuentaErp.activo) {
    return { ok: false, status: 403, error: 'Tu cuenta no tiene acceso habilitado al ERP LogyApp.' };
  }
  const cfg = await authService.leerConfigAuth();
  const sup = sesionEmp.suplantacion && sesionEmp.suplantacion.activa ? sesionEmp.suplantacion : null;
  const duracionMinutos = sup ? cfg.minutosVerComo : null;
  const tokenErp = authService.firmarTokenSesion(
    {
      usuarioId: cuentaErp.id,
      sessionVersion: cuentaErp.sessionVersion,
      debeCambiarClave: sup ? false : cuentaErp.debeCambiarClave,
      impersonatedBy: sup ? sup.adminId : null,
      impersonatedBySv: sup ? sup.adminSv : null,
      soloLectura: sup ? Boolean(sup.soloLectura) : false,
    },
    cfg.duracionHoras,
    duracionMinutos
  );
  return {
    ok: true,
    tokenErp,
    duracionHoras: cfg.duracionHoras,
    duracionMinutos,
    redirectTo: (!sup && cuentaErp.debeCambiarClave) ? '/cambiar-clave?next=%2Fhome' : '/home',
  };
}

// ── Validación de sesión activa de empleado ─────────────────────────────────
async function resolverSesionEmpleado(req) {
  const cookies = authService.parsearCookies(req);
  const token = cookies[COOKIE_EMPLEADO];
  if (!token) return null;

  const payload = verificarTokenEmpleado(token);
  if (!payload) return null;

  const vinc = await buscarVinculacionActiva(payload.emp);
  if (!vinc) return null;

  // Sesión de prueba "Ver como colaborador"
  if (payload.imp) {
    const [admin, cfg] = await Promise.all([
      authService.obtenerCuentaPorId(payload.imp),
      authService.leerConfigAuth(),
    ]);
    if (!admin || !admin.activo || admin.sessionVersion !== Number(payload.impSv) || !authService.puedeVerComo(admin, cfg)) {
      return null;
    }
    const cuentaErp = await authService.buscarCuentaPorIdentificador(vinc.identificacion);
    const usuarioErpId = cuentaErp && cuentaErp.activo ? cuentaErp.id : null;
    const usuarioErpRol = cuentaErp && cuentaErp.activo ? cuentaErp.rol : null;
    return {
      identificacion: vinc.identificacion,
      idVinculacion: vinc.idVinculacion,
      nombre: vinc.nombre,
      cargo: vinc.cargo,
      operacion: vinc.operacion,
      regional: vinc.regional,
      email: vinc.email,
      debeCambiarClave: false,
      tieneAccesoErp: Boolean(usuarioErpId),
      usuarioErpId,
      usuarioErpRol,
      suplantacion: {
        activa: true,
        adminId: admin.id,
        adminNombre: admin.nombre,
        adminRol: admin.rol,
        adminSv: admin.sessionVersion,
        soloLectura: Boolean(payload.ro),
      },
    };
  }

  let debeCambiarClave = false;
  let usuarioErpId = null;
  let usuarioErpRol = null;

  const cuentaErp = await authService.buscarCuentaPorIdentificador(vinc.identificacion);
  if (cuentaErp && cuentaErp.activo) {
    if (payload.erp && cuentaErp.sessionVersion !== Number(payload.sv)) return null;
    debeCambiarClave = cuentaErp.debeCambiarClave;
    usuarioErpId = cuentaErp.id;
    usuarioErpRol = cuentaErp.rol;
  } else {
    const [filas] = await pool.execute('SELECT * FROM Auth_Empleados WHERE identificacion = ? LIMIT 1', [vinc.identificacion]);
    if (!filas.length || filas[0].activo === 0 || Number(filas[0].session_version) !== Number(payload.sv)) {
      return null;
    }
    debeCambiarClave = Boolean(filas[0].debe_cambiar_clave);
  }

  return {
    identificacion: vinc.identificacion,
    idVinculacion: vinc.idVinculacion,
    nombre: vinc.nombre,
    cargo: vinc.cargo,
    operacion: vinc.operacion,
    regional: vinc.regional,
    email: vinc.email,
    debeCambiarClave,
    tieneAccesoErp: Boolean(usuarioErpId),
    usuarioErpId,
    usuarioErpRol,
    suplantacion: null,
  };
}

module.exports = {
  COOKIE_EMPLEADO,
  limpiarIdentificacion,
  buscarVinculacionActiva,
  buscarColaboradoresParaVerComo,
  firmarTokenEmpleado,
  verificarTokenEmpleado,
  establecerCookieEmpleado,
  limpiarCookieEmpleado,
  autenticarEmpleado,
  cambiarClaveEmpleado,
  solicitarRecuperacionEmpleado,
  restablecerClaveEmpleadoConToken,
  emitirSesionEmpleadoDesdeErp,
  emitirSesionErpDesdeEmpleado,
  resolverSesionEmpleado,
};
