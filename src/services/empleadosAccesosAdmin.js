'use strict';

// Configuración › Accesos y Claves › Portal Empleado (/empleado).
// Gestiona los accesos de trabajadores activos (Maestro_Vinculación + Auth_Empleados):
// listar/buscar, reiniciar clave a la cédula, desbloquear intentos fallidos y activar/desactivar acceso.
// Los trabajadores que también tienen cuenta activa en Maestro_Usuarios comparten clave con el ERP:
// solo el rol Sistema puede reiniciar o desbloquear esas cuentas compartidas.

const pool = require('./db');
const auditoria = require('./auditoria');
const authService = require('./authService');
const authEmp = require('./authEmpleadoService');

const SECCION_AUDITORIA = 'Portal Empleado';

function errorHttp(mensaje, status = 400) {
  const err = new Error(mensaje);
  err.status = status;
  return err;
}

function norm(v) {
  return String(v == null ? '' : v)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function limpiarNombre(nombre) {
  if (!nombre) return '';
  const partes = String(nombre).split(' ** ');
  return (partes.length > 1 ? partes[1] : nombre).trim();
}

function estaBloqueadoAhora(bloqueadoHasta) {
  if (!bloqueadoHasta) return false;
  const s = bloqueadoHasta instanceof Date ? bloqueadoHasta.toISOString().replace('T', ' ').slice(0, 19) : String(bloqueadoHasta);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/);
  if (!m) return false;
  const fechaUtc = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] + 5, +m[5], +m[6]));
  return fechaUtc.getTime() > Date.now();
}

function formatearFecha(v) {
  if (!v) return null;
  if (v instanceof Date) {
    const d = new Date(v.getTime() - 5 * 3600000);
    return d.toISOString().replace('T', ' ').slice(0, 16);
  }
  return String(v).replace('T', ' ').slice(0, 16);
}

// ── Listar trabajadores activos y su estado de acceso en /empleado ──────────
async function listar({ q = '', regional = '', operacion = '', estado = '', page = 1, pageSize = 50 } = {}) {
  const [rows] = await pool.query(`
    SELECT
      v.Identificación AS identificacion,
      v.Trabajador AS trabajador,
      v.Cargo AS cargo,
      v.\`Operación\` AS operacion,
      v.Regional AS regional,
      COALESCE(NULLIF(TRIM(s.Email), ''), '') AS email,
      ae.identificacion AS aeIdentificacion,
      (ae.clave_hash IS NOT NULL) AS aeTieneClave,
      ae.debe_cambiar_clave AS aeDebeCambiar,
      ae.activo AS aeActivo,
      ae.intentos_fallidos AS aeIntentos,
      ae.bloqueado_hasta AS aeBloqueadoHasta,
      ae.ultimo_ingreso AS aeUltimoIngreso,
      au.usuario_id AS erpUsuarioId,
      au.activo AS erpActivo,
      (au.clave_hash IS NOT NULL) AS erpTieneClave,
      au.debe_cambiar_clave AS erpDebeCambiar,
      au.intentos_fallidos AS erpIntentos,
      au.bloqueado_hasta AS erpBloqueadoHasta,
      au.ultimo_ingreso AS erpUltimoIngreso
    FROM \`Maestro_Vinculación\` v
    INNER JOIN (
      SELECT \`Identificación\`, MAX(\`Id Vinculación\`) AS maxId
      FROM \`Maestro_Vinculación\`
      WHERE LOWER(TRIM(COALESCE(Estado, ''))) = 'activo'
      GROUP BY \`Identificación\`
    ) ult ON ult.\`Identificación\` = v.\`Identificación\` AND ult.maxId = v.\`Id Vinculación\`
    LEFT JOIN \`Maestro_Segmentación\` s ON s.\`Identificación\` = v.\`Identificación\`
    LEFT JOIN Auth_Empleados ae ON ae.identificacion COLLATE utf8mb4_general_ci = CAST(v.\`Identificación\` AS CHAR) COLLATE utf8mb4_general_ci
    LEFT JOIN (
      SELECT identificacion,
             MAX(usuario_id) AS usuario_id,
             MAX(activo) AS activo,
             MAX(CASE WHEN clave_hash IS NOT NULL THEN 1 ELSE 0 END) AS clave_hash,
             MAX(debe_cambiar_clave) AS debe_cambiar_clave,
             MAX(intentos_fallidos) AS intentos_fallidos,
             MAX(bloqueado_hasta) AS bloqueado_hasta,
             MAX(ultimo_ingreso) AS ultimo_ingreso
      FROM Auth_Usuarios
      WHERE identificacion IS NOT NULL AND TRIM(identificacion) <> '' AND activo = 1
      GROUP BY identificacion
    ) au ON au.identificacion COLLATE utf8mb4_general_ci = CAST(v.\`Identificación\` AS CHAR) COLLATE utf8mb4_general_ci
    ORDER BY v.Trabajador ASC
  `);

  const todos = rows.map((r) => {
    const comparteErp = Boolean(r.erpUsuarioId && Number(r.erpActivo) === 1);
    const tieneFilaAuth = Boolean(r.aeIdentificacion);
    const activo = comparteErp ? 1 : (r.aeActivo == null ? 1 : Number(r.aeActivo));
    const tieneClavePersonal = comparteErp ? Boolean(r.erpTieneClave) : Boolean(r.aeTieneClave);
    const debeCambiarClave = comparteErp
      ? Boolean(r.erpDebeCambiar)
      : (r.aeDebeCambiar == null ? true : Boolean(r.aeDebeCambiar));
    const intentosFallidos = Number(comparteErp ? r.erpIntentos : r.aeIntentos) || 0;
    const bloqueadoHastaRaw = comparteErp ? r.erpBloqueadoHasta : r.aeBloqueadoHasta;
    const bloqueado = estaBloqueadoAhora(bloqueadoHastaRaw);
    const ultimoIngreso = formatearFecha(comparteErp ? r.erpUltimoIngreso : r.aeUltimoIngreso);

    return {
      identificacion: String(r.identificacion),
      nombre: limpiarNombre(r.trabajador),
      cargo: r.cargo || '',
      operacion: r.operacion || '',
      regional: r.regional || '',
      email: r.email || '',
      comparteErp,
      erpUsuarioId: comparteErp ? r.erpUsuarioId : null,
      tieneFilaAuth,
      activo,
      tieneClavePersonal,
      debeCambiarClave,
      intentosFallidos,
      bloqueado,
      bloqueadoHasta: bloqueado ? formatearFecha(bloqueadoHastaRaw) : null,
      ultimoIngreso,
    };
  });

  const regionales = [...new Set(todos.map((x) => x.regional).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  const operaciones = [...new Set(
    todos.filter((x) => !regional || norm(x.regional) === norm(regional)).map((x) => x.operacion).filter(Boolean)
  )].sort((a, b) => a.localeCompare(b, 'es'));

  const resumen = {
    total: todos.length,
    conIngreso: todos.filter((x) => Boolean(x.ultimoIngreso)).length,
    clavePersonal: todos.filter((x) => x.activo === 1 && x.tieneClavePersonal && !x.debeCambiarClave).length,
    bloqueados: todos.filter((x) => x.bloqueado).length,
    inactivos: todos.filter((x) => x.activo === 0).length,
    sinCorreo: todos.filter((x) => !x.email).length,
  };

  const qNorm = norm(q);
  const regNorm = norm(regional);
  const opNorm = norm(operacion);
  const estNorm = norm(estado);

  const filtrados = todos.filter((u) => {
    if (regNorm && norm(u.regional) !== regNorm) return false;
    if (opNorm && norm(u.operacion) !== opNorm) return false;
    if (estNorm === 'personal' && !(u.activo === 1 && u.tieneClavePersonal && !u.debeCambiarClave)) return false;
    if (estNorm === 'pendiente' && !(u.activo === 1 && u.debeCambiarClave && (u.tieneFilaAuth || u.comparteErp))) return false;
    if (estNorm === 'sin_ingreso' && !(u.activo === 1 && !u.ultimoIngreso)) return false;
    if (estNorm === 'bloqueado' && !u.bloqueado) return false;
    if (estNorm === 'inactivo' && u.activo !== 0) return false;
    if (estNorm === 'sin_correo' && u.email) return false;
    if (estNorm === 'erp' && !u.comparteErp) return false;
    if (qNorm) {
      const hay = norm(`${u.identificacion} ${u.nombre} ${u.cargo} ${u.operacion} ${u.regional} ${u.email}`);
      if (!hay.includes(qNorm)) return false;
    }
    return true;
  });

  const tam = Math.min(Math.max(parseInt(pageSize, 10) || 50, 10), 200);
  const totalPages = Math.max(1, Math.ceil(filtrados.length / tam));
  const pag = Math.min(Math.max(parseInt(page, 10) || 1, 1), totalPages);
  const inicio = (pag - 1) * tam;

  return {
    total: todos.length,
    filtrados: filtrados.length,
    page: pag,
    pageSize: tam,
    totalPages,
    regionales,
    operaciones,
    resumen,
    empleados: filtrados.slice(inicio, inicio + tam),
  };
}

// ── Reiniciar clave de un empleado a su cédula ──────────────────────────────
async function reiniciarClave(identificacionRaw, ctx) {
  const id = authEmp.limpiarIdentificacion(identificacionRaw);
  if (!id) throw errorHttp('Identificación requerida.');
  const vinc = await authEmp.buscarVinculacionActiva(id);
  if (!vinc) throw errorHttp('No se encontró un trabajador activo con esa identificación.', 404);

  const esSistema = norm(ctx && ctx.rol) === 'sistema';
  const cuentaErp = await authService.buscarCuentaPorIdentificador(id);
  if (cuentaErp && cuentaErp.activo) {
    if (!esSistema) {
      throw errorHttp('Esta persona comparte contraseña con el ERP LogyApp. Solo el rol Sistema puede reiniciar su clave.', 403);
    }
    if (cuentaErp.id === ctx.usuarioId) {
      throw errorHttp('No puedes reiniciar tu propia contraseña desde aquí.', 409);
    }
    const r = await authService.reiniciarClavePorAdmin(cuentaErp.id, {
      usuarioId: ctx.usuarioId,
      usuarioNombre: ctx.usuarioNombre,
      rol: ctx.rol,
      ip: ctx.ip,
    });
    if (!r.ok) throw errorHttp(r.error || 'No se pudo reiniciar la clave.', r.status || 400);
    return { identificacion: id, nombre: vinc.nombre, compartidaErp: true, usuarioErpId: cuentaErp.id };
  }

  await auditoria.conTransaccion(async (conn) => {
    await conn.execute(
      `INSERT INTO Auth_Empleados (identificacion, clave_hash, debe_cambiar_clave, activo, intentos_fallidos, bloqueado_hasta, session_version)
       VALUES (?, NULL, 1, 1, 0, NULL, 1)
       ON DUPLICATE KEY UPDATE
         clave_hash = NULL,
         debe_cambiar_clave = 1,
         intentos_fallidos = 0,
         bloqueado_hasta = NULL,
         session_version = session_version + 1`,
      [id]
    );
    await auditoria.registrar(conn, ctx, {
      modulo: 'configuracion',
      seccion: SECCION_AUDITORIA,
      tabla: 'Auth_Empleados',
      registroId: id,
      referencia: `${id} · ${vinc.nombre}`.slice(0, 120),
      accion: 'EDITAR',
      cambios: { debe_cambiar_clave: { antes: null, despues: 1 }, clave: { antes: '(anterior)', despues: '(reiniciada a cédula)' } },
      motivo: 'Reinicio de clave del Portal Empleado',
    });
  });

  return { identificacion: id, nombre: vinc.nombre, compartidaErp: false };
}

// ── Desbloquear intentos fallidos ───────────────────────────────────────────
async function desbloquear(identificacionRaw, ctx) {
  const id = authEmp.limpiarIdentificacion(identificacionRaw);
  if (!id) throw errorHttp('Identificación requerida.');
  const vinc = await authEmp.buscarVinculacionActiva(id);
  if (!vinc) throw errorHttp('No se encontró un trabajador activo con esa identificación.', 404);

  const esSistema = norm(ctx && ctx.rol) === 'sistema';
  const cuentaErp = await authService.buscarCuentaPorIdentificador(id);
  if (cuentaErp && cuentaErp.activo) {
    if (!esSistema) {
      throw errorHttp('Esta persona comparte acceso con el ERP LogyApp. Solo el rol Sistema puede desbloquear su cuenta.', 403);
    }
    await auditoria.conTransaccion(async (conn) => {
      await conn.execute(
        'UPDATE Auth_Usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE usuario_id = ?',
        [cuentaErp.id]
      );
      await auditoria.registrar(conn, ctx, {
        modulo: 'configuracion',
        seccion: SECCION_AUDITORIA,
        tabla: 'Auth_Usuarios',
        registroId: cuentaErp.id,
        referencia: `${id} · ${vinc.nombre}`.slice(0, 120),
        accion: 'EDITAR',
        cambios: { bloqueado_hasta: { antes: '(bloqueado)', despues: null }, intentos_fallidos: { antes: null, despues: 0 } },
        motivo: 'Desbloqueo de intentos fallidos desde Portal Empleado',
      });
    });
    return { identificacion: id, nombre: vinc.nombre, compartidaErp: true };
  }

  await auditoria.conTransaccion(async (conn) => {
    await conn.execute(
      'UPDATE Auth_Empleados SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE identificacion = ?',
      [id]
    );
    await auditoria.registrar(conn, ctx, {
      modulo: 'configuracion',
      seccion: SECCION_AUDITORIA,
      tabla: 'Auth_Empleados',
      registroId: id,
      referencia: `${id} · ${vinc.nombre}`.slice(0, 120),
      accion: 'EDITAR',
      cambios: { bloqueado_hasta: { antes: '(bloqueado)', despues: null }, intentos_fallidos: { antes: null, despues: 0 } },
      motivo: 'Desbloqueo de intentos fallidos en Portal Empleado',
    });
  });

  return { identificacion: id, nombre: vinc.nombre, compartidaErp: false };
}

// ── Activar / Desactivar acceso al Portal Empleado ──────────────────────────
async function cambiarEstado(identificacionRaw, activoFlag, ctx) {
  const id = authEmp.limpiarIdentificacion(identificacionRaw);
  if (!id) throw errorHttp('Identificación requerida.');
  const activo = activoFlag === true || activoFlag === 1 || activoFlag === '1' ? 1 : 0;

  const vinc = await authEmp.buscarVinculacionActiva(id);
  if (!vinc) throw errorHttp('No se encontró un trabajador activo con esa identificación.', 404);

  const cuentaErp = await authService.buscarCuentaPorIdentificador(id);
  if (cuentaErp && cuentaErp.activo) {
    throw errorHttp(
      'Esta persona tiene cuenta activa en el ERP LogyApp. Para desactivar su acceso, hazlo desde la pestaña Usuarios ERP.',
      409
    );
  }

  await auditoria.conTransaccion(async (conn) => {
    const [prev] = await conn.execute('SELECT activo FROM Auth_Empleados WHERE identificacion = ? LIMIT 1', [id]);
    const antes = prev.length ? Number(prev[0].activo) : 1;
    await conn.execute(
      `INSERT INTO Auth_Empleados (identificacion, clave_hash, debe_cambiar_clave, activo, intentos_fallidos, bloqueado_hasta, session_version)
       VALUES (?, NULL, 1, ?, 0, NULL, 1)
       ON DUPLICATE KEY UPDATE
         activo = VALUES(activo),
         intentos_fallidos = 0,
         bloqueado_hasta = NULL,
         session_version = session_version + 1`,
      [id, activo]
    );
    await auditoria.registrar(conn, ctx, {
      modulo: 'configuracion',
      seccion: SECCION_AUDITORIA,
      tabla: 'Auth_Empleados',
      registroId: id,
      referencia: `${id} · ${vinc.nombre}`.slice(0, 120),
      accion: 'EDITAR',
      cambios: { activo: { antes, despues: activo } },
      motivo: activo ? 'Reactivación de acceso al Portal Empleado' : 'Desactivación de acceso al Portal Empleado',
    });
  });

  return { identificacion: id, nombre: vinc.nombre, activo: Boolean(activo) };
}

module.exports = {
  listar,
  reiniciarClave,
  desbloquear,
  cambiarEstado,
  estaBloqueadoAhora,
};
