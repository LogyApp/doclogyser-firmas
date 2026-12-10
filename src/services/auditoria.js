const crypto = require('crypto');
const pool = require('./db');

// ── Auditoría de cambios (tabla Auditoria_Cambios) ──────────────────────────
// Una sola bitácora para todo el ERP: quién cambió qué, cuándo, y de qué valor a qué valor.
// Diseño: migraciones/2026-12-02_auditoria_cambios.sql.
//
// Reglas:
//   - Un evento por cada guardado (no una fila por columna); `cambios` es un JSON
//     { "Columna": { "antes": x, "despues": y } } solo con las columnas que cambiaron.
//   - Se registra en la MISMA transacción que el cambio: si la auditoría falla, el cambio
//     se deshace (conTransaccion / editarFila / eliminarFila).
//   - Esta tabla solo se lee y se agrega; el código nunca la edita ni la borra.
//   - Contraseñas y tokens nunca se guardan; los textos muy largos (base64, firmas) se resumen.
//   - Quién ve qué: Config_Parametros configuracion / Auditoria / "Ver auditoría: <modulo>".
//     Si la fila no existe, solo Sistema.

const MODULO_CONFIG = 'configuracion';
const SECCION_CONFIG = 'Auditoria';
const ROL_TOTAL = 'Sistema';
const PREFIJO_VER = 'Ver auditoría: ';

// Módulos que se pueden auditar (mismos nombres de Config_Parametros.Modulo) y su nombre visible
const MODULOS = {
  facturacion: 'Facturación',
  configuracion: 'Configuración',
  talenthub: 'TalentHub',
  nomina: 'Nómina',
  CloudDocs: 'Cloud Docs',
  sst: 'SST',
  inventario: 'Inventario',
  contabilidad: 'Contabilidad',
};

const ACCIONES = ['CREAR', 'EDITAR', 'ELIMINAR'];
const ORIGENES = ['APP', 'OFFLINE', 'PROCESO', 'BD'];

// Columnas que nunca se guardan con su valor (en cualquier tabla)
const PATRON_SENSIBLE = /(contrase|password|passwd|secret|token)/i;
const VALOR_OCULTO = '(modificado)';
// Columnas técnicas que nunca se auditan (tokens de enlaces de firma y su vencimiento)
const PATRON_RUIDO = /^token_|_expira$/i;
const MAX_TEXTO = 500;

function normalizar(valor) {
  return String(valor == null ? '' : valor).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
}

function listaRoles(texto) {
  return String(texto == null ? '' : texto).split(',').map((s) => s.trim()).filter(Boolean);
}

function rolEnLista(texto, rol) {
  const buscado = normalizar(rol);
  return !!buscado && listaRoles(texto).some((r) => normalizar(r) === buscado);
}

// Solo nombres de tabla/columna simples (se interpolan en el SQL entre comillas invertidas)
function identificador(nombre) {
  const n = String(nombre || '');
  if (!/^[A-Za-z0-9_ÁÉÍÓÚáéíóúÑñ ]{1,64}$/.test(n)) throw new Error(`Identificador no válido para auditoría: ${n}`);
  return '`' + n + '`';
}

// ── Valores ──────────────────────────────────────────────────────────────────
function fechaBogota(d) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  });
  const p = Object.fromEntries(fmt.formatToParts(d).map((x) => [x.type, x.value]));
  const hora = p.hour === '24' ? '00' : p.hour;
  return `${p.year}-${p.month}-${p.day} ${hora}:${p.minute}:${p.second}`;
}

// Deja el valor listo para comparar y guardar en JSON
function valorAuditable(columna, valor) {
  if (valor === undefined || valor === null || valor === '') return null;
  if (PATRON_SENSIBLE.test(columna)) return VALOR_OCULTO;
  if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? null : fechaBogota(valor);
  if (Buffer.isBuffer(valor)) return `(binario, ${valor.length} bytes)`;
  if (typeof valor === 'object') valor = JSON.stringify(valor);
  if (typeof valor === 'string') {
    const t = valor.trim();
    if (t.startsWith('data:') || t.length > MAX_TEXTO) return `(texto largo, ${t.length} caracteres)`;
    return t;
  }
  return valor;
}

function iguales(a, b) {
  if (a === b) return true;
  if (a == null || b == null) return false;
  return String(a) === String(b);
}

// { Columna: { antes, despues } } solo con lo que cambió; null si no cambió nada
function calcularCambios(antes, despues, { ignorar = [] } = {}) {
  const omitir = new Set(ignorar.map(normalizar));
  const columnas = new Set([...Object.keys(antes || {}), ...Object.keys(despues || {})]);
  const cambios = {};
  columnas.forEach((col) => {
    if (omitir.has(normalizar(col)) || PATRON_RUIDO.test(col)) return;
    const a = valorAuditable(col, antes ? antes[col] : null);
    const d = valorAuditable(col, despues ? despues[col] : null);
    if (iguales(a, d)) {
      // Un campo sensible que cambió de valor se marca aunque los dos se vean "(modificado)"
      if (a === VALOR_OCULTO && antes && despues && String(antes[col]) !== String(despues[col])) {
        cambios[col] = { antes: VALOR_OCULTO, despues: VALOR_OCULTO };
      }
      return;
    }
    cambios[col] = { antes: a, despues: d };
  });
  return Object.keys(cambios).length ? cambios : null;
}

// Fila completa como "antes" (para ELIMINAR) o como "despues" (para CREAR)
function filaComoCambios(fila, lado) {
  const cambios = {};
  Object.keys(fila || {}).forEach((col) => {
    if (PATRON_RUIDO.test(col)) return;
    const v = valorAuditable(col, fila[col]);
    if (v === null) return;
    cambios[col] = lado === 'antes' ? { antes: v, despues: null } : { antes: null, despues: v };
  });
  return cambios;
}

// ── Contexto de quien hace el cambio ────────────────────────────────────────
// acceso: el objeto de computarAcceso<Modulo> (usuarioId, usuarioNombre, rol)
function contexto(req, acceso, { origen = 'APP', fechaOrigen = null } = {}) {
  const xff = req && req.headers ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '';
  return {
    usuarioId: String((acceso && acceso.usuarioId) || (req && req.query && req.query.usuario) || 'desconocido').slice(0, 50),
    usuarioNombre: String((acceso && (acceso.usuarioNombre || acceso.usuarioId)) || 'desconocido').slice(0, 120),
    rol: acceso && acceso.rol ? String(acceso.rol).slice(0, 50) : null,
    ip: (xff || (req && req.ip) || '').slice(0, 45) || null,
    requestId: crypto.randomUUID(),
    origen: ORIGENES.includes(origen) ? origen : 'APP',
    fechaOrigen,
  };
}

// Contexto a partir del ID del usuario (rutas que no tienen el objeto de acceso con nombre y rol)
async function contextoDeUsuario(req, usuarioId, opciones = {}) {
  let u = null;
  if (usuarioId) {
    try {
      const [rows] = await pool.execute('SELECT ID, Nombre, Rol FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [String(usuarioId)]);
      u = rows[0] || null;
    } catch (_) { /* si falla la lectura, queda solo el ID */ }
  }
  return contexto(req, { usuarioId: usuarioId || 'desconocido', usuarioNombre: (u && u.Nombre) || usuarioId, rol: u ? u.Rol : null }, opciones);
}

// Contexto para el propio trabajador desde un portal público (sin usuario del ERP)
function contextoTrabajador(req, identificacion, portal) {
  return contexto(req, {
    usuarioId: `trabajador-${String(identificacion || '').slice(0, 30)}`,
    usuarioNombre: `Trabajador ${identificacion || ''} (${portal})`.slice(0, 120),
    rol: null,
  });
}

// ── Datos del trabajador: se registran en Talent Hub, sin importar desde qué módulo se cambien ──
// (así quien gestiona personal ve en un solo lugar quién cambió datos de un trabajador)
const IGNORAR_TRABAJADOR = ['usuarioactualiza', 'Fecha Actualización', 'Fecha de Actualización', 'Usuario'];
const metaVinculacion = (idVinculacion, seccion, motivo = null) => ({
  modulo: 'talenthub', seccion, tabla: 'Maestro_Vinculación', llave: 'Id Vinculación', registroId: idVinculacion,
  referencia: (f) => f && f['Identificación'], ignorar: IGNORAR_TRABAJADOR, motivo,
});
const metaSegmentacion = (identificacion, seccion, motivo = null) => ({
  modulo: 'talenthub', seccion, tabla: 'Maestro_Segmentación', llave: 'Identificación', registroId: identificacion,
  referencia: String(identificacion), ignorar: IGNORAR_TRABAJADOR, motivo,
});

// Contexto para procesos automáticos (sin usuario)
function contextoProceso(nombreProceso) {
  return {
    usuarioId: String(nombreProceso).slice(0, 50), usuarioNombre: String(nombreProceso).slice(0, 120),
    rol: null, ip: null, requestId: crypto.randomUUID(), origen: 'PROCESO', fechaOrigen: null,
  };
}

// ── Escritura ───────────────────────────────────────────────────────────────
// ejecutor: una conexión en transacción (o el pool, si no hay transacción)
async function registrar(ejecutor, ctx, { modulo, seccion = null, tabla, registroId, referencia = null, accion, cambios, motivo = null }) {
  if (!MODULOS[modulo]) throw new Error(`Módulo de auditoría desconocido: ${modulo}`);
  if (!ACCIONES.includes(accion)) throw new Error(`Acción de auditoría desconocida: ${accion}`);
  if (!ctx || !ctx.usuarioId) throw new Error('Auditoría sin usuario');
  if (!cambios || !Object.keys(cambios).length) return false;
  try {
    await (ejecutor || pool).execute(
      `INSERT INTO Auditoria_Cambios
         (fecha, fecha_origen, usuario_id, usuario_nombre, rol, modulo, seccion, tabla, registro_id, referencia,
          accion, cambios, motivo, origen, ip, request_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        new Date(), ctx.fechaOrigen || null, ctx.usuarioId, ctx.usuarioNombre, ctx.rol, modulo,
        seccion ? String(seccion).slice(0, 60) : null, String(tabla).slice(0, 64), String(registroId).slice(0, 64),
        referencia == null || referencia === '' ? null : String(referencia).slice(0, 120),
        accion, JSON.stringify(cambios), motivo ? String(motivo).slice(0, 255) : null,
        ctx.origen || 'APP', ctx.ip || null, ctx.requestId || null,
      ]
    );
  } catch (err) {
    // El error sigue hacia arriba (la transacción se deshace: no queda un cambio sin rastro) y se avisa por correo
    try {
      require('./auditoriaOperacion').notificarFalloAuditoria(err, { modulo, tabla, registroId, usuario: ctx.usuarioNombre || ctx.usuarioId });
    } catch (_) { /* la alerta nunca tapa el error original */ }
    throw err;
  }
  return true;
}

async function conTransaccion(trabajo) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const resultado = await trabajo(conn);
    await conn.commit();
    return resultado;
  } catch (err) {
    try { await conn.rollback(); } catch (_) { /* conexión ya cerrada */ }
    throw err;
  } finally {
    conn.release();
  }
}

async function leerFila(conn, tabla, llave, id, bloquear) {
  const [rows] = await conn.query(
    `SELECT * FROM ${identificador(tabla)} WHERE ${identificador(llave)} = ? LIMIT 1${bloquear ? ' FOR UPDATE' : ''}`,
    [id]
  );
  return rows[0] || null;
}

// Edita una fila con una conexión que YA está en transacción y registra lo que cambió.
// meta: { modulo, seccion, tabla, llave, registroId, referencia?, motivo?, ignorar? }
// actualizar(conn): hace el UPDATE con esa conexión. Devuelve lo que devuelva actualizar.
async function editarFilaEn(conn, ctx, meta, actualizar) {
  const antes = await leerFila(conn, meta.tabla, meta.llave, meta.registroId, true);
  const resultado = await actualizar(conn);
  const despues = await leerFila(conn, meta.tabla, meta.llave, meta.registroId, false);
  const cambios = calcularCambios(antes, despues, { ignorar: meta.ignorar || [] });
  if (cambios) {
    const referencia = typeof meta.referencia === 'function' ? meta.referencia(despues || antes) : meta.referencia;
    await registrar(conn, ctx, { ...meta, referencia, accion: 'EDITAR', cambios });
  }
  return resultado;
}

// Edita una fila y registra lo que cambió, todo en una transacción nueva.
async function editarFila(ctx, meta, actualizar) {
  return conTransaccion((conn) => editarFilaEn(conn, ctx, meta, actualizar));
}

// Registra una fila recién creada (con una conexión en transacción). Solo para tablas donde
// la creación importa (ej. Config_Parametros); por regla general la creación no se audita.
async function registrarCreacionEn(conn, ctx, meta) {
  const fila = await leerFila(conn, meta.tabla, meta.llave, meta.registroId, false);
  if (!fila) return false;
  const referencia = typeof meta.referencia === 'function' ? meta.referencia(fila) : meta.referencia;
  return registrar(conn, ctx, { ...meta, referencia, accion: 'CREAR', cambios: filaComoCambios(fila, 'despues') });
}

// Igual que editarFila, pero para un UPDATE que toca varias filas a la vez (ej. validación masiva).
// Deja un evento por cada fila que cambió, todos con el mismo request_id.
// meta: { modulo, seccion, tabla, llave, ids: [...], referencia?: (fila) => texto, motivo? }
async function editarFilas(ctx, meta, actualizar) {
  const ids = [...new Set((meta.ids || []).map(String))];
  if (!ids.length) return actualizar(pool);
  return conTransaccion(async (conn) => {
    const sel = `SELECT * FROM ${identificador(meta.tabla)} WHERE ${identificador(meta.llave)} IN (?)`;
    const [antesRows] = await conn.query(`${sel} FOR UPDATE`, [ids]);
    const resultado = await actualizar(conn);
    const [despuesRows] = await conn.query(sel, [ids]);
    const antesPorId = new Map(antesRows.map((r) => [String(r[meta.llave]), r]));
    for (const despues of despuesRows) {
      const id = String(despues[meta.llave]);
      const cambios = calcularCambios(antesPorId.get(id), despues, { ignorar: meta.ignorar || [] });
      if (!cambios) continue;
      const referencia = typeof meta.referencia === 'function' ? meta.referencia(despues) : meta.referencia;
      await registrar(conn, ctx, {
        modulo: meta.modulo, seccion: meta.seccion, tabla: meta.tabla, registroId: id,
        referencia, accion: 'EDITAR', cambios, motivo: meta.motivo,
      });
    }
    return resultado;
  });
}

// Elimina una fila con una conexión que YA está en transacción y guarda su contenido completo.
// hijos: filas que se borran en cascada (ej. servicios de un recibo):
//   [{ tabla, llave, llavePadre, seccion, referencia? }] — cada una queda como su propio ELIMINAR.
async function eliminarFilaEn(conn, ctx, meta, eliminar, { hijos = [] } = {}) {
  const fila = await leerFila(conn, meta.tabla, meta.llave, meta.registroId, true);
  const filasHijas = [];
  for (const h of hijos) {
    const [rows] = await conn.query(
      `SELECT * FROM ${identificador(h.tabla)} WHERE ${identificador(h.llavePadre)} = ? FOR UPDATE`,
      [meta.registroId]
    );
    rows.forEach((r) => filasHijas.push({ h, r }));
  }
  const resultado = await eliminar(conn);
  if (fila) {
    const referencia = typeof meta.referencia === 'function' ? meta.referencia(fila) : meta.referencia;
    await registrar(conn, ctx, { ...meta, referencia, accion: 'ELIMINAR', cambios: filaComoCambios(fila, 'antes') });
    for (const { h, r } of filasHijas) {
      const refHija = typeof h.referencia === 'function' ? h.referencia(r) : (h.referencia || referencia);
      await registrar(conn, ctx, {
        modulo: meta.modulo, seccion: h.seccion || meta.seccion, tabla: h.tabla, registroId: r[h.llave],
        referencia: refHija, accion: 'ELIMINAR', cambios: filaComoCambios(r, 'antes'),
        motivo: meta.motivo || `Eliminado junto con ${meta.tabla} ${meta.registroId}`,
      });
    }
  }
  return resultado;
}

// Elimina una fila y guarda su contenido completo, todo en una transacción nueva.
async function eliminarFila(ctx, meta, eliminar, opciones = {}) {
  return conTransaccion((conn) => eliminarFilaEn(conn, ctx, meta, eliminar, opciones));
}

// Igual que eliminarFila, pero para un DELETE de varias filas a la vez (ej. borrado por lote).
// Deja un ELIMINAR con el contenido completo de cada fila, todos con el mismo request_id.
// meta: { modulo, seccion, tabla, llave, ids: [...], referencia?: (fila) => texto, motivo? }
async function eliminarFilas(ctx, meta, eliminar) {
  const ids = [...new Set((meta.ids || []).map(String))];
  if (!ids.length) return eliminar(pool);
  return conTransaccion(async (conn) => {
    const [filas] = await conn.query(
      `SELECT * FROM ${identificador(meta.tabla)} WHERE ${identificador(meta.llave)} IN (?) FOR UPDATE`, [ids]
    );
    const resultado = await eliminar(conn);
    for (const fila of filas) {
      const referencia = typeof meta.referencia === 'function' ? meta.referencia(fila) : meta.referencia;
      await registrar(conn, ctx, {
        modulo: meta.modulo, seccion: meta.seccion, tabla: meta.tabla, registroId: String(fila[meta.llave]),
        referencia, accion: 'ELIMINAR', cambios: filaComoCambios(fila, 'antes'), motivo: meta.motivo,
      });
    }
    return resultado;
  });
}

// ── Permisos ────────────────────────────────────────────────────────────────
async function leerPermisos() {
  try {
    const [rows] = await pool.execute(
      'SELECT `Concepto`, `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ?',
      [MODULO_CONFIG, SECCION_CONFIG]
    );
    return rows;
  } catch (err) {
    console.error('[auditoria] No se pudieron leer los permisos, se usa solo Sistema:', err.message);
    return [];
  }
}

// { modulos: ['facturacion', ...], exportar: bool }
async function permisosDelRol(rol) {
  const filas = await leerPermisos();
  const valor = (concepto) => {
    const f = filas.find((x) => normalizar(x.Concepto) === normalizar(concepto));
    return f ? f.Parametro : ROL_TOTAL;
  };
  const modulos = Object.keys(MODULOS).filter((m) => rolEnLista(valor(PREFIJO_VER + m), rol));
  return { modulos, exportar: rolEnLista(valor('Exportar auditoría'), rol) };
}

// Usuario registrado y sus permisos de auditoría; null si no existe o no ve ningún módulo
async function computarAccesoAuditoria(usuarioId) {
  if (!usuarioId) return null;
  const [rows] = await pool.execute('SELECT ID, Nombre, Rol FROM Maestro_Usuarios WHERE ID = ? LIMIT 1', [usuarioId]);
  if (!rows.length) return null;
  const u = rows[0];
  const permisos = await permisosDelRol(u.Rol || '');
  if (!permisos.modulos.length) return null;
  return { usuarioId: u.ID, usuarioNombre: u.Nombre || u.ID, rol: u.Rol || '', ...permisos };
}

// ── Consulta ────────────────────────────────────────────────────────────────
const MAX_POR_PAGINA = 100;

function parseFila(r) {
  let cambios = r.cambios;
  if (typeof cambios === 'string') { try { cambios = JSON.parse(cambios); } catch (_) { cambios = {}; } }
  return {
    id: Number(r.id), fecha: r.fecha instanceof Date ? fechaBogota(r.fecha) : r.fecha,
    usuarioId: r.usuario_id, usuarioNombre: r.usuario_nombre, rol: r.rol,
    modulo: r.modulo, moduloNombre: MODULOS[r.modulo] || r.modulo, seccion: r.seccion,
    tabla: r.tabla, registroId: r.registro_id, referencia: r.referencia, accion: r.accion,
    cambios: cambios || {}, motivo: r.motivo, origen: r.origen,
  };
}

// Bajadas de valor: columna numérica del JSON `cambios` cuyo "despues" es menor que su "antes"
const SQL_BAJADA = (campo) => {
  const ruta = (lado) => `JSON_EXTRACT(cambios, '$."${campo}".${lado}')`;
  const num = (lado) => `CAST(JSON_UNQUOTE(${ruta(lado)}) AS DECIMAL(18,2))`;
  return `(JSON_TYPE(${ruta('antes')}) IN ('STRING','INTEGER','DOUBLE','DECIMAL')
    AND JSON_TYPE(${ruta('despues')}) IN ('STRING','INTEGER','DOUBLE','DECIMAL')
    AND ${num('despues')} < ${num('antes')})`;
};
// Formas de pago que no cuentan como bajada (Config_Parametros configuracion / Auditoria /
// "Bajadas de valor: formas de pago excluidas"); por defecto crédito (3) y anulado crédito (7)
const FORMAS_EXCLUIDAS_BAJADAS = '3,7';
const CONCEPTO_FORMAS_EXCLUIDAS = 'Bajadas de valor: formas de pago excluidas';

async function formasExcluidasBajadas() {
  const filas = await leerPermisos();
  const f = filas.find((x) => normalizar(x.Concepto) === normalizar(CONCEPTO_FORMAS_EXCLUIDAS));
  return f ? String(f.Parametro || '').replace(/\s+/g, '') : FORMAS_EXCLUIDAS_BAJADAS;
}

// filtros: { modulo?, desde?, hasta? (YYYY-MM-DD), usuario?, accion?, texto?, bajadas?, pagina?, porPagina? }
// modulosPermitidos: siempre se aplican, aunque el filtro pida otro módulo
function construirFiltro(modulosPermitidos, filtros = {}) {
  if (!modulosPermitidos || !modulosPermitidos.length) return null;
  const where = [];
  const params = [];
  let modulos = modulosPermitidos;
  if (filtros.modulo) {
    if (!modulosPermitidos.includes(filtros.modulo)) return null;
    modulos = [filtros.modulo];
  }
  where.push(`modulo IN (${modulos.map(() => '?').join(',')})`);
  params.push(...modulos);
  const fecha = /^\d{4}-\d{2}-\d{2}$/;
  if (filtros.desde && fecha.test(filtros.desde)) { where.push('fecha >= ?'); params.push(`${filtros.desde} 00:00:00`); }
  if (filtros.hasta && fecha.test(filtros.hasta)) { where.push('fecha < DATE_ADD(?, INTERVAL 1 DAY)'); params.push(filtros.hasta); }
  if (filtros.accion && ACCIONES.includes(filtros.accion)) { where.push('accion = ?'); params.push(filtros.accion); }
  if (filtros.seccion) { where.push('seccion = ?'); params.push(String(filtros.seccion).slice(0, 60)); }
  if (filtros.bajadas) {
    // Bajadas de valor: a un servicio le bajaron la Cantidad o el Valor Unitario (misma regla que tenía la vista vieja de AppSheet)
    where.push(`tabla = 'Dynamic_Servicios' AND accion = 'EDITAR' AND (${SQL_BAJADA('Valor Unitario')} OR ${SQL_BAJADA('Cantidad')})
      AND NOT EXISTS (
        SELECT 1 FROM Dynamic_Servicios ds WHERE ds.IdServicio = Auditoria_Cambios.registro_id
          AND FIND_IN_SET(CAST(ds.\`Forma De Pago\` AS CHAR), ?) > 0)`);
    params.push(filtros.formasExcluidas || FORMAS_EXCLUIDAS_BAJADAS);
  }
  if (filtros.usuario) {
    const u = `%${String(filtros.usuario).trim().slice(0, 60)}%`;
    where.push('(usuario_id LIKE ? OR usuario_nombre LIKE ?)'); params.push(u, u);
  }
  if (filtros.texto) {
    const t = String(filtros.texto).trim().slice(0, 120);
    where.push('(referencia = ? OR registro_id = ? OR referencia LIKE ?)'); params.push(t, t, `${t}%`);
  }
  return { where: where.join(' AND '), params };
}

async function consultar(modulosPermitidos, filtros = {}) {
  if (filtros.bajadas && !filtros.formasExcluidas) filtros = { ...filtros, formasExcluidas: await formasExcluidasBajadas() };
  const f = construirFiltro(modulosPermitidos, filtros);
  if (!f) return null;
  const porPagina = Math.min(Math.max(parseInt(filtros.porPagina, 10) || 50, 1), MAX_POR_PAGINA);
  const pagina = Math.max(parseInt(filtros.pagina, 10) || 1, 1);
  const [rows] = await pool.query(
    `SELECT * FROM Auditoria_Cambios WHERE ${f.where} ORDER BY fecha DESC, id DESC LIMIT ? OFFSET ?`,
    [...f.params, porPagina + 1, (pagina - 1) * porPagina]
  );
  return { pagina, porPagina, hayMas: rows.length > porPagina, registros: rows.slice(0, porPagina).map(parseFila) };
}

// Para exportar: hasta `limite` registros con los mismos filtros
async function consultarTodo(modulosPermitidos, filtros = {}, limite = 10000) {
  if (filtros.bajadas && !filtros.formasExcluidas) filtros = { ...filtros, formasExcluidas: await formasExcluidasBajadas() };
  const f = construirFiltro(modulosPermitidos, filtros);
  if (!f) return null;
  const [rows] = await pool.query(
    `SELECT * FROM Auditoria_Cambios WHERE ${f.where} ORDER BY fecha DESC, id DESC LIMIT ?`,
    [...f.params, limite]
  );
  return rows.map(parseFila);
}

// Línea de tiempo de un registro (botón Historial)
async function historial(modulosPermitidos, tabla, registroId) {
  if (!modulosPermitidos || !modulosPermitidos.length) return null;
  const [rows] = await pool.query(
    `SELECT * FROM Auditoria_Cambios
      WHERE tabla = ? AND registro_id = ? AND modulo IN (${modulosPermitidos.map(() => '?').join(',')})
      ORDER BY fecha DESC, id DESC LIMIT 500`,
    [String(tabla).slice(0, 64), String(registroId).slice(0, 64), ...modulosPermitidos]
  );
  return rows.map(parseFila);
}

// Línea de tiempo por referencia (ej. todos los cambios de un trabajador por su cédula, en varias tablas)
async function historialPorReferencia(modulosPermitidos, referencia, modulo = null) {
  if (!modulosPermitidos || !modulosPermitidos.length || !referencia) return null;
  const modulos = modulo ? modulosPermitidos.filter((m) => m === modulo) : modulosPermitidos;
  if (!modulos.length) return null;
  const [rows] = await pool.query(
    `SELECT * FROM Auditoria_Cambios
      WHERE referencia = ? AND modulo IN (${modulos.map(() => '?').join(',')})
      ORDER BY fecha DESC, id DESC LIMIT 500`,
    [String(referencia).slice(0, 120), ...modulos]
  );
  return rows.map(parseFila);
}

module.exports = {
  MODULOS, ACCIONES,
  contexto, contextoProceso, contextoDeUsuario, contextoTrabajador,
  IGNORAR_TRABAJADOR, metaVinculacion, metaSegmentacion,
  registrar, conTransaccion, editarFila, editarFilaEn, editarFilas, eliminarFila, eliminarFilaEn, eliminarFilas, registrarCreacionEn,
  calcularCambios, filaComoCambios, valorAuditable,
  permisosDelRol, computarAccesoAuditoria,
  construirFiltro, consultar, consultarTodo, historial, historialPorReferencia,
};
