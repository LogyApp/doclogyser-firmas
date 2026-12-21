// Configuración › Accesos y Claves: crear, editar y eliminar usuarios del ERP (exclusivo rol Sistema).
//
// Tablas: Maestro_Usuarios (datos del usuario) y Auth_Usuarios (cuenta de ingreso, 1 a 1).
// Listas de cada campo:
//   Rol         → Config_Rol
//   Operación   → Maestro_Operaciones (llave foránea real); Regional sale de la operación
//   Cargo       → Config_Cargo_Laboral
//   Area        → Config_Area (se guarda su ID), áreas de la operación elegida
//   Dispositivo → Maestro_Operaciones.SOCIODEMOGRAFICA (varios, separados por coma)
//   Colaborador → Maestro_Vinculación / Maestro_Segmentación ("cédula ** NOMBRE")
// El ID ("Nombre - código SIESA de la operación") no se puede cambiar después de creado: otras
// tablas lo guardan como texto (quién registró, quién firmó...). Eliminar solo borra usuarios sin
// registros en el sistema; si tiene registros, se desactiva su cuenta.
const pool = require('./db');
const auditoria = require('./auditoria');

const FOTO_DEFECTO = 'https://storage.googleapis.com/logyser-recursos-corporativos/foto-usuarios/Usuario.svg';
const VISTA_PERIODO_DEFECTO = 'Todo';
const ID_SISTEMA = 'Sistema';
const SECCION_AUDITORIA = 'Accesos';

function errorValidacion(mensaje, status = 400) {
  const err = new Error(mensaje);
  err.status = status;
  return err;
}

function norm(v) {
  return String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
}

function texto(valor, max, nombre, requerido = false) {
  const v = String(valor == null ? '' : valor).replace(/\s+/g, ' ').trim();
  if (requerido && !v) throw errorValidacion(`${nombre} es obligatorio.`);
  if (v.length > max) throw errorValidacion(`${nombre} admite máximo ${max} caracteres.`);
  return v;
}

function extraerCedula(colaborador) {
  const m = String(colaborador || '').trim().match(/^(\d{5,15})\s*\*\*/);
  return m ? m[1] : null;
}

// "Juan Carlos" "PEREZ" → "Juan Perez"
function nombreCorto(primerNombre, primerApellido) {
  const cap = (s) => String(s || '').trim().toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase());
  return [cap(primerNombre), cap(primerApellido)].filter(Boolean).join(' ');
}

// ── Listas para el formulario ──────────────────────────────────────────────
async function opciones() {
  const [roles] = await pool.query("SELECT DISTINCT Rol FROM Config_Rol WHERE Rol IS NOT NULL AND TRIM(Rol) <> '' ORDER BY Rol");
  const [ops] = await pool.query(
    "SELECT `OPERACIÓN` AS operacion, REGIONAL AS regional, `CODIGO CO SIESA` AS codigo, SOCIODEMOGRAFICA AS sociodemografica " +
    "FROM Maestro_Operaciones WHERE `OPERACIÓN` IS NOT NULL ORDER BY REGIONAL, `OPERACIÓN`"
  );
  const [cargos] = await pool.query("SELECT DISTINCT Cargo FROM Config_Cargo_Laboral WHERE Cargo IS NOT NULL AND TRIM(Cargo) <> '' ORDER BY Cargo");
  const [areas] = await pool.query("SELECT ID AS id, AREA AS area, `OPERACIÓN` AS operacion FROM Config_Area WHERE AREA IS NOT NULL ORDER BY AREA");
  const dispositivos = [...new Map(ops
    .map((o) => String(o.sociodemografica || '').trim())
    .filter(Boolean)
    .map((d) => [norm(d), d])).values()].sort((a, b) => a.localeCompare(b, 'es'));
  return {
    roles: roles.map((r) => r.Rol),
    operaciones: ops.map((o) => ({ operacion: o.operacion, regional: o.regional || '', codigo: o.codigo == null ? '' : String(o.codigo) })),
    cargos: cargos.map((c) => c.Cargo),
    areas: areas.map((a) => ({ id: String(a.id), area: a.area, operacion: a.operacion || '' })),
    dispositivos,
  };
}

// ── Buscar trabajadores y prellenar ────────────────────────────────────────
async function buscarTrabajadores(q) {
  const term = String(q || '').trim();
  if (term.length < 3) return [];
  const like = `%${term}%`;
  const [rows] = await pool.execute(
    `SELECT v.Identificación AS cedula, COALESCE(NULLIF(TRIM(s.Trabajador), ''), v.Trabajador) AS trabajador,
            v.\`Operación\` AS operacion, v.Cargo AS cargo, v.Estado AS estado
       FROM \`Maestro_Vinculación\` v
       INNER JOIN (
         SELECT Identificación, MAX(\`Fecha de Ingreso\`) AS MaxFecha FROM \`Maestro_Vinculación\` GROUP BY Identificación
       ) ult ON v.Identificación = ult.Identificación AND v.\`Fecha de Ingreso\` = ult.MaxFecha
       LEFT JOIN \`Maestro_Segmentación\` s ON s.Identificación = v.Identificación
      WHERE CAST(v.Identificación AS CHAR) LIKE ?
         OR COALESCE(NULLIF(TRIM(s.Trabajador), ''), v.Trabajador) COLLATE utf8mb4_general_ci LIKE ?
      ORDER BY v.Estado = 'Activo' DESC, trabajador
      LIMIT 15`,
    [like, like]
  );
  return rows.map((r) => ({ ...r, cedula: String(r.cedula), trabajador: String(r.trabajador || '').replace(/^\s*\d{5,15}\s*\*\*\s*/, '').trim() }));
}

async function datosTrabajador(cedula) {
  const ced = String(cedula || '').replace(/\D/g, '');
  if (!ced) throw errorValidacion('Cédula requerida.');
  const [vin] = await pool.execute(
    `SELECT Identificación, Trabajador, Cargo, \`Operación\` AS operacion, Area, Estado
       FROM \`Maestro_Vinculación\` WHERE Identificación = ? ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1`,
    [ced]
  );
  const [seg] = await pool.execute(
    `SELECT Trabajador, \`Primer Nombre\` AS pn, \`Primer Apellido\` AS pa, Celular, Email, \`Operación\` AS operacion
       FROM \`Maestro_Segmentación\` WHERE Identificación = ? LIMIT 1`,
    [ced]
  );
  const v = vin[0] || {};
  const s = seg[0] || {};
  // En algunas filas el Trabajador ya viene como "cédula ** NOMBRE"; se deja solo el nombre
  const trabajador = String(s.Trabajador || v.Trabajador || '').replace(/^\s*\d{5,15}\s*\*\*\s*/, '').trim();
  if (!trabajador) throw errorValidacion('No se encontró un trabajador con esa cédula.', 404);
  const [usado] = await pool.execute(
    'SELECT mu.ID FROM Maestro_Usuarios mu LEFT JOIN Auth_Usuarios au ON au.usuario_id = mu.ID WHERE au.identificacion = ? OR mu.Colaborador LIKE ? LIMIT 1',
    [ced, `${ced} **%`]
  );
  const celular = String(s.Celular || '').replace(/\D/g, '');
  return {
    cedula: ced,
    colaborador: `${ced} ** ${trabajador}`.slice(0, 100),
    nombre: nombreCorto(s.pn, s.pa) || trabajador.split(/\s+/).slice(0, 2).join(' '),
    operacion: v.operacion || s.operacion || '',
    cargo: v.Cargo || '',
    area: v.Area == null ? '' : String(v.Area),
    telefono: /^\d{7,15}$/.test(celular) ? celular : '',
    // El correo no se prellena: se registra a mano (a veces se crea uno corporativo en Gmail)
    estado: v.Estado || '',
    usuarioExistente: usado.length ? usado[0].ID : null,
  };
}

// ── Leer un usuario ────────────────────────────────────────────────────────
async function obtener(usuarioId) {
  const [rows] = await pool.execute(
    `SELECT mu.ID, mu.Nombre, mu.Colaborador, mu.\`Operación\` AS Operacion, mu.Regional, mu.Rol, mu.Cargo, mu.Area,
            mu.Dispositivo, mu.Telefono, mu.Email, mu.\`Vista Periodo\` AS VistaPeriodo,
            au.identificacion, COALESCE(au.activo, 1) AS activo, au.ultimo_ingreso
       FROM Maestro_Usuarios mu LEFT JOIN Auth_Usuarios au ON au.usuario_id = mu.ID
      WHERE mu.ID = ? LIMIT 1`,
    [usuarioId]
  );
  if (!rows.length) throw errorValidacion('Usuario no encontrado.', 404);
  const r = rows[0];
  return {
    id: r.ID, nombre: r.Nombre || '', colaborador: r.Colaborador || '', operacion: r.Operacion || '',
    regional: r.Regional || '', rol: r.Rol || '', cargo: r.Cargo || '', area: r.Area == null ? '' : String(r.Area),
    dispositivo: r.Dispositivo || '', telefono: r.Telefono == null ? '' : String(r.Telefono), email: r.Email || '',
    vistaPeriodo: r.VistaPeriodo || '', identificacion: r.identificacion || '', activo: Number(r.activo) === 1,
    ultimoIngreso: r.ultimo_ingreso || null,
  };
}

// ── Validación de los datos del formulario ─────────────────────────────────
// actual: fila actual (al editar), para aceptar valores antiguos que ya no están en las listas.
async function validar(datos, actual = null) {
  const d = datos || {};
  const listas = await opciones();
  const nombre = texto(d.nombre, 50, 'El nombre', true);

  const operacion = texto(d.operacion, 50, 'La operación', true);
  const op = listas.operaciones.find((o) => o.operacion === operacion);
  if (!op) throw errorValidacion('La operación no existe en Maestro_Operaciones.');

  const esSistema = Boolean(actual && actual.id === ID_SISTEMA);
  const rol = texto(d.rol, 50, 'El rol', true);
  if (esSistema && norm(rol) !== norm(ID_SISTEMA)) {
    throw errorValidacion('El usuario Sistema debe conservar el rol Sistema.');
  }
  if (!listas.roles.some((r) => r === rol) && !(actual && actual.rol === rol)) {
    throw errorValidacion('El rol no existe en Config_Rol.');
  }

  const cargo = texto(d.cargo, 50, 'El cargo');
  if (cargo && !listas.cargos.includes(cargo) && !(actual && actual.cargo === cargo)) {
    throw errorValidacion('El cargo no existe en Config_Cargo_Laboral.');
  }

  const area = texto(d.area, 50, 'El área');
  if (area && !listas.areas.some((a) => a.id === area) && !(actual && actual.area === area)) {
    throw errorValidacion('El área no existe en Config_Area.');
  }

  const dispList = (Array.isArray(d.dispositivo) ? d.dispositivo : String(d.dispositivo || '').split(','))
    .map((x) => String(x).trim()).filter(Boolean);
  const dispActual = actual ? String(actual.dispositivo || '').split(',').map((x) => x.trim()) : [];
  for (const x of dispList) {
    if (!listas.dispositivos.includes(x) && !dispActual.includes(x)) throw errorValidacion(`El dispositivo "${x}" no existe en Maestro_Operaciones.`);
  }
  const dispositivo = texto([...new Set(dispList)].join(', '), 50, 'Dispositivo');

  const colaborador = texto(d.colaborador, 100, 'El colaborador', !esSistema);
  const cedula = colaborador ? extraerCedula(colaborador) : null;
  if (!esSistema && !cedula) {
    throw errorValidacion('El colaborador debe tener el formato "cédula ** NOMBRE". Elígelo del buscador de trabajadores.');
  }
  if (esSistema && colaborador && !cedula) {
    throw errorValidacion('El colaborador debe tener el formato "cédula ** NOMBRE". Elígelo del buscador de trabajadores.');
  }

  const email = texto(d.email, 100, 'El correo');
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw errorValidacion('El correo no tiene un formato válido.');

  const telefonoTxt = String(d.telefono == null ? '' : d.telefono).replace(/\D/g, '');
  if (telefonoTxt && !/^\d{7,15}$/.test(telefonoTxt)) throw errorValidacion('El teléfono debe tener entre 7 y 15 dígitos.');

  return {
    nombre, operacion, regional: op.regional, codigo: op.codigo, rol, cargo: cargo || null, area: area || null,
    dispositivo: dispositivo || null, colaborador, cedula, email: email || null,
    telefono: telefonoTxt ? Number(telefonoTxt) : null,
  };
}

// Otro usuario con la misma cédula (en Auth_Usuarios o en Colaborador)
async function cedulaEnUso(conn, cedula, excluirId = null) {
  const [rows] = await conn.execute(
    `SELECT mu.ID FROM Maestro_Usuarios mu LEFT JOIN Auth_Usuarios au ON au.usuario_id = mu.ID
      WHERE (au.identificacion = ? OR mu.Colaborador LIKE ?) AND mu.ID <> ? LIMIT 1`,
    [cedula, `${cedula} **%`, excluirId || '']
  );
  return rows.length ? rows[0].ID : null;
}

const metaUsuario = (id) => ({
  modulo: 'configuracion', seccion: SECCION_AUDITORIA, tabla: 'Maestro_Usuarios', llave: 'ID', registroId: id,
  referencia: (f) => f && `${f.Nombre || f.ID} (${f.Rol || 'sin rol'})`.slice(0, 120),
});

// ── Crear ──────────────────────────────────────────────────────────────────
async function crear(datos, ctx) {
  const v = await validar(datos);
  const idPedido = texto(datos && datos.id, 50, 'El ID');
  const id = idPedido || `${v.nombre} - ${v.codigo}`.slice(0, 50);
  if (!id) throw errorValidacion('El ID es obligatorio.');
  return auditoria.conTransaccion(async (conn) => {
    const [existe] = await conn.execute('SELECT ID FROM Maestro_Usuarios WHERE LOWER(TRIM(ID)) = LOWER(?) LIMIT 1', [id]);
    if (existe.length) throw errorValidacion(`Ya existe un usuario con el ID "${existe[0].ID}".`, 409);
    const otro = await cedulaEnUso(conn, v.cedula);
    if (otro) throw errorValidacion(`La cédula ${v.cedula} ya pertenece al usuario "${otro}".`, 409);
    await conn.execute(
      `INSERT INTO Maestro_Usuarios
         (ID, Regional, \`Operación\`, Nombre, Rol, Cargo, Colaborador, Area, Foto, Telefono, Email, Dispositivo, \`Vista Periodo\`)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [id, v.regional, v.operacion, v.nombre, v.rol, v.cargo, v.colaborador, v.area, FOTO_DEFECTO, v.telefono, v.email, v.dispositivo, VISTA_PERIODO_DEFECTO]
    );
    // Cuenta de ingreso: la primera clave es la cédula y se obliga a cambiarla (igual que Reiniciar clave)
    await conn.execute(
      'INSERT INTO Auth_Usuarios (usuario_id, identificacion, clave_hash, debe_cambiar_clave, activo) VALUES (?, ?, NULL, 1, 1)',
      [id, v.cedula]
    );
    await auditoria.registrarCreacionEn(conn, ctx, { ...metaUsuario(id), motivo: 'Usuario creado desde Accesos y Claves' });
    return { id };
  });
}

// ── Editar ─────────────────────────────────────────────────────────────────
async function editar(usuarioId, datos, ctx) {
  const actual = await obtener(usuarioId);
  const v = await validar(datos, actual);
  return auditoria.conTransaccion(async (conn) => {
    if (v.cedula) {
      const otro = await cedulaEnUso(conn, v.cedula, usuarioId);
      if (otro) throw errorValidacion(`La cédula ${v.cedula} ya pertenece al usuario "${otro}".`, 409);
    }
    await auditoria.editarFilaEn(conn, ctx, { ...metaUsuario(usuarioId), motivo: 'Usuario editado desde Accesos y Claves' }, (c) => c.execute(
      `UPDATE Maestro_Usuarios SET Regional = ?, \`Operación\` = ?, Nombre = ?, Rol = ?, Cargo = ?, Colaborador = ?, Area = ?,
              Telefono = ?, Email = ?, Dispositivo = ? WHERE ID = ?`,
      [v.regional, v.operacion, v.nombre, v.rol, v.cargo, v.colaborador, v.area, v.telefono, v.email, v.dispositivo, usuarioId]
    ));
    // La cédula con la que inicia sesión sigue al colaborador
    if (usuarioId !== ID_SISTEMA && v.cedula && v.cedula !== actual.identificacion) {
      await auditoria.editarFilaEn(conn, ctx, {
        modulo: 'configuracion', seccion: SECCION_AUDITORIA, tabla: 'Auth_Usuarios', llave: 'usuario_id', registroId: usuarioId,
        referencia: usuarioId, motivo: 'Cambio de cédula del colaborador',
      }, (c) => c.execute(
        'INSERT INTO Auth_Usuarios (usuario_id, identificacion, clave_hash, debe_cambiar_clave, activo) VALUES (?, ?, NULL, 1, 1) ' +
        'ON DUPLICATE KEY UPDATE identificacion = VALUES(identificacion)',
        [usuarioId, v.cedula]
      ));
    }
    return { id: usuarioId };
  });
}

// ── Eliminar ───────────────────────────────────────────────────────────────
// Columnas de otras tablas que guardan quién hizo algo (usuario, registrado por, responsable...).
const PATRON_COLUMNAS = 'usuario|registrad|creado_por|creadopor|modificado_por|actualizado_por|editado_por|responsable|elaboro|reviso|aprobo|aprobado_por|revisado_por|solicitante|^user|_por$';

async function columnasDeUsuario() {
  const [cols] = await pool.query(
    `SELECT c.TABLE_NAME AS tabla, c.COLUMN_NAME AS columna
       FROM information_schema.COLUMNS c
       JOIN information_schema.TABLES t ON t.TABLE_SCHEMA = c.TABLE_SCHEMA AND t.TABLE_NAME = c.TABLE_NAME
      WHERE c.TABLE_SCHEMA = DATABASE() AND t.TABLE_TYPE = 'BASE TABLE'
        AND c.DATA_TYPE IN ('varchar', 'char', 'text') AND c.CHARACTER_MAXIMUM_LENGTH >= 20
        AND c.COLUMN_NAME REGEXP ?
        AND c.TABLE_NAME NOT IN ('Maestro_Usuarios', 'Auth_Usuarios')
      ORDER BY t.TABLE_ROWS ASC`,
    [PATRON_COLUMNAS]
  );
  return cols;
}

// Primer registro que encuentre del usuario en otra tabla, o null si no tiene ninguno.
async function buscarRegistros(usuarioId) {
  const [fk] = await pool.execute('SELECT 1 FROM Maestro_casosmedicos WHERE usuario = ? LIMIT 1', [usuarioId]).catch(() => [[]]);
  if (fk.length) return 'Maestro_casosmedicos';
  for (const { tabla, columna } of await columnasDeUsuario()) {
    const id = (s) => '`' + String(s).replace(/`/g, '``') + '`';
    try {
      const [r] = await pool.query(`SELECT 1 FROM ${id(tabla)} WHERE ${id(columna)} = ? LIMIT 1`, [usuarioId]);
      if (r.length) return tabla;
    } catch (_) { /* una tabla que no se pueda leer no bloquea la revisión de las demás */ }
  }
  return null;
}

async function eliminar(usuarioId, ctx) {
  const actual = await obtener(usuarioId);
  if (usuarioId === ID_SISTEMA) throw errorValidacion('El usuario Sistema no se puede eliminar.', 409);
  if (usuarioId === ctx.usuarioId) throw errorValidacion('No puedes eliminar tu propia cuenta.', 409);

  const tablaConRegistros = actual.ultimoIngreso ? 'Auth_Usuarios (ya ingresó al sistema)' : await buscarRegistros(usuarioId);
  if (tablaConRegistros) {
    // Tiene historia: se desactiva para no dejar registros sin dueño (si no tenía fila en Auth_Usuarios, se crea inactiva)
    const cedulaDesactivar = actual.identificacion || extraerCedula(actual.colaborador) || '';
    await auditoria.conTransaccion(async (conn) => {
      await auditoria.editarFilaEn(conn, ctx, {
        modulo: 'configuracion', seccion: SECCION_AUDITORIA, tabla: 'Auth_Usuarios', llave: 'usuario_id', registroId: usuarioId,
        referencia: actual.nombre || usuarioId, motivo: `Eliminar pedido: se desactivó porque tiene registros en ${tablaConRegistros}`,
      }, (c) => c.execute(
        'INSERT INTO Auth_Usuarios (usuario_id, identificacion, clave_hash, debe_cambiar_clave, activo) VALUES (?, ?, NULL, 1, 0) ' +
        'ON DUPLICATE KEY UPDATE activo = 0, session_version = session_version + 1, bloqueado_hasta = NULL, intentos_fallidos = 0',
        [usuarioId, cedulaDesactivar]
      ));
    });
    return { accion: 'desactivado', tabla: tablaConRegistros };
  }

  await auditoria.conTransaccion(async (conn) => {
    await auditoria.eliminarFilaEn(conn, ctx, { ...metaUsuario(usuarioId), motivo: 'Usuario eliminado desde Accesos y Claves (sin registros en el sistema)' }, async (c) => {
      await c.execute('DELETE FROM Auth_Usuarios WHERE usuario_id = ?', [usuarioId]);
      await c.execute('DELETE FROM Maestro_Usuarios WHERE ID = ?', [usuarioId]);
    }); // Auth_Usuarios no se copia a la auditoría: tiene el hash de la clave
  });
  return { accion: 'eliminado' };
}

module.exports = {
  opciones, buscarTrabajadores, datosTrabajador, obtener, crear, editar, eliminar,
  // para pruebas
  validar, extraerCedula, nombreCorto, buscarRegistros,
};
