const pool = require('./db');

// ── Parámetros de Cloud Docs (Config_Parametros, Modulo = 'CloudDocs') ──
// Secciones: Solicitudes, Duplicados, Permisos, RenovacionDocs y General.
// Si una fila no existe en la tabla se usa el valor por defecto de abajo, que es el mismo
// comportamiento que tenía el código. Filas: migraciones/2026-12-19_clouddocs_parametros_faltantes.sql
const MODULO = 'CloudDocs';

const P = {
  // Solicitudes de acceso a documentos restringidos
  SOL_HABILITAR:   ['Solicitudes', 'Habilitar notificaciones de correo en Solicitudes'],
  ELIM_HABILITAR:  ['Eliminaciones', 'Habilitar notificaciones de correo en Eliminaciones'],
  ELIM_AVISO_PARA: ['Eliminaciones', 'Aviso de documento eliminado - Para:'],
  SOL_AVISO_PARA:  ['Solicitudes', 'Aviso de nueva solicitud de acceso - Para:'],
  SOL_RESP_COPIA:  ['Solicitudes', 'Respuesta de solicitud de acceso - Copia:'],
  SOL_ROLES_GESTIONAR: ['Solicitudes', 'Roles que pueden gestionar solicitudes'],
  SOL_DIAS_VIGENCIA:   ['Solicitudes', 'Días de vigencia del acceso autorizado'],
  // Pestaña Documento: marcar tipos de documento que aceptan duplicados
  DUP_ROLES_MARCAR: ['Duplicados', 'Roles que pueden marcar tipos de documento que aceptan duplicados'],
  // Pestaña Permisos: guardar qué documentos ve cada rol (Config_Rol)
  PER_ROLES_GUARDAR: ['Permisos', 'Roles que pueden guardar los permisos por rol'],
  // Renovación de documentos
  REN_MAX_TRAB:    ['RenovacionDocs', 'Máximo de trabajadores por renovación'],
  REN_ROLES_ELIMINAR: ['RenovacionDocs', 'Roles que pueden eliminar renovaciones'],
  // Límites de listados y exportación
  GEN_MAX_LISTADO: ['General', 'Máximo de registros en Validar carpetas, Solicitudes y Duplicados'],
  GEN_MAX_EXPORT:  ['General', 'Máximo de filas en la exportación a Excel'],
};

const clave = ([seccion, concepto]) => `${seccion}|${concepto}`;

const DEFAULTS = {
  [clave(P.SOL_HABILITAR)]:     '1',
  [clave(P.ELIM_HABILITAR)]:    '0',
  [clave(P.ELIM_AVISO_PARA)]:   'Archivo',
  [clave(P.SOL_AVISO_PARA)]:    'Archivo',
  [clave(P.SOL_RESP_COPIA)]:    'Archivo, Sistema',
  [clave(P.SOL_ROLES_GESTIONAR)]: 'Archivo, Sistema, Asistencial',
  [clave(P.SOL_DIAS_VIGENCIA)]:   '30',
  [clave(P.DUP_ROLES_MARCAR)]:  'Archivo, Sistema',
  [clave(P.PER_ROLES_GUARDAR)]: 'Archivo, Sistema',
  [clave(P.REN_MAX_TRAB)]:      '500',
  [clave(P.REN_ROLES_ELIMINAR)]: 'Sistema',
  [clave(P.GEN_MAX_LISTADO)]:   '1000',
  [clave(P.GEN_MAX_EXPORT)]:    '10000',
};

const SECCIONES = [...new Set(Object.values(P).map(([s]) => s))];

const TTL_MS = 60 * 1000;
let cache = { t: 0, data: null };

function normalizar(txt) {
  return (txt || '').toString().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

async function obtenerParametros() {
  if (cache.data && Date.now() - cache.t < TTL_MS) return cache.data;
  try {
    const [rows] = await pool.execute(
      `SELECT \`Seccion\`, \`Concepto\`, \`Parametro\` FROM \`Config_Parametros\`
       WHERE \`Modulo\` = ? AND \`Seccion\` IN (${SECCIONES.map(() => '?').join(',')})`,
      [MODULO, ...SECCIONES]
    );
    const mapa = {};
    rows.forEach((r) => {
      mapa[`${String(r.Seccion || '').trim()}|${String(r.Concepto || '').trim()}`] = r.Parametro == null ? '' : String(r.Parametro);
    });
    cache = { t: Date.now(), data: mapa };
    return mapa;
  } catch (err) {
    console.error('[configClouddocsGeneral] No se pudieron leer los parámetros, se usan los valores por defecto:', err.message);
    return {};
  }
}

function valor(params, p) {
  const k = clave(p);
  return Object.prototype.hasOwnProperty.call(params || {}, k) ? params[k] : DEFAULTS[k];
}

function lista(params, p) {
  return String(valor(params, p) || '').split(',').map((x) => x.trim()).filter(Boolean);
}

function activo(params, p) {
  return ['1', 'true', 'si', 'yes'].includes(normalizar(valor(params, p)));
}

function rolEnLista(params, p, rol) {
  const r = normalizar(rol);
  return !!r && lista(params, p).some((x) => normalizar(x) === r);
}

// Número entero positivo; vacío o no válido → valor por defecto. Con tope para no saturar la base.
function numero(params, p, tope) {
  const def = parseInt(DEFAULTS[clave(p)], 10);
  const n = parseInt(String(valor(params, p) || '').trim(), 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, tope) : def;
}

// Correos (Email de Maestro_Usuarios) de una lista de roles
async function correosDeRoles(roles) {
  if (!roles.length) return [];
  const [rows] = await pool.execute(
    `SELECT Email FROM Maestro_Usuarios
     WHERE Rol IN (${roles.map(() => '?').join(',')}) AND Email IS NOT NULL AND Email <> ''`,
    roles
  );
  return rows.map((r) => String(r.Email).trim());
}

function unicos(correos, excluir = []) {
  const fuera = new Set(excluir.map((c) => String(c || '').trim().toLowerCase()));
  const vistos = new Set();
  return correos.map((c) => String(c || '').trim()).filter((c) => {
    const k = c.toLowerCase();
    if (!c.includes('@') || vistos.has(k) || fuera.has(k)) return false;
    vistos.add(k);
    return true;
  });
}

// ── Solicitudes ──
// Destinatarios del aviso de nueva solicitud. null = avisos apagados.
// Quien solicita va en copia.
async function destinatariosNuevaSolicitud(correoSolicitante) {
  const params = await obtenerParametros();
  if (!activo(params, P.SOL_HABILITAR)) return null;
  const para = unicos(await correosDeRoles(lista(params, P.SOL_AVISO_PARA)));
  const copia = unicos([correoSolicitante || ''], para);
  return { para, copia };
}

// Destinatarios de la respuesta a una solicitud. null = avisos apagados.
// Para: quien solicitó. Copia: roles configurados y quien gestiona la solicitud.
async function destinatariosRespuestaSolicitud(correoSolicitante, correoGestor) {
  const params = await obtenerParametros();
  if (!activo(params, P.SOL_HABILITAR)) return null;
  const para = unicos([correoSolicitante || '']);
  const copia = unicos([...(await correosDeRoles(lista(params, P.SOL_RESP_COPIA))), correoGestor || ''], para);
  return { para, copia };
}

// ── Eliminaciones ──
// Destinatarios del aviso de documento eliminado. null = avisos apagados.
// Para: roles configurados (Archivo). Copia: quien eliminó.
async function destinatariosDocumentoEliminado(correoQuienElimina) {
  const params = await obtenerParametros();
  if (!activo(params, P.ELIM_HABILITAR)) return null;
  const para = unicos(await correosDeRoles(lista(params, P.ELIM_AVISO_PARA)));
  const copia = unicos([correoQuienElimina || ''], para);
  return { para, copia };
}

// Quién puede autorizar, rechazar o revocar una solicitud de acceso
async function puedeGestionarSolicitudes(rol) {
  return rolEnLista(await obtenerParametros(), P.SOL_ROLES_GESTIONAR, rol);
}

// Días que dura un acceso autorizado (Visualizar = OK). 0 = no vence.
async function diasVigenciaAcceso() {
  const n = parseInt(String(valor(await obtenerParametros(), P.SOL_DIAS_VIGENCIA) || '').trim(), 10);
  return Number.isFinite(n) && n > 0 ? Math.min(n, 3650) : 0;
}

// Columna Visualizar "vigente" para los SELECT. Un acceso autorizado (Visualizar = OK) vale
// solo para quien lo solicitó (Usuario_Solicitud) y solo durante los días de vigencia.
// Si no aplica, sale vacía. Los demás valores de Visualizar no cambian.
// usuario: ID de la sesión; sin usuario (pestaña Solicitudes, la ven los gestores) solo se
// aplica el vencimiento. dias es un entero ya validado.
function sqlVisualizarVigente(alias, dias, usuario) {
  const d = parseInt(dias, 10) || 0;
  const conds = [];
  if (usuario) conds.push(`NOT (${alias}.Usuario_Solicitud <=> ${pool.escape(String(usuario))})`);
  if (d) conds.push(`(${alias}.Fecha_Autorizacion IS NOT NULL AND ${alias}.Fecha_Autorizacion < (NOW() - INTERVAL ${d} DAY))`);
  if (!conds.length) return `${alias}.Visualizar`;
  return `CASE WHEN ${alias}.Visualizar = 'OK' AND (${conds.join(' OR ')}) THEN NULL ELSE ${alias}.Visualizar END`;
}

// ── Permisos de acciones ──
async function puedeMarcarDuplicados(rol) {
  return rolEnLista(await obtenerParametros(), P.DUP_ROLES_MARCAR, rol);
}

async function puedeGuardarPermisos(rol) {
  return rolEnLista(await obtenerParametros(), P.PER_ROLES_GUARDAR, rol);
}

// Permisos que necesita la interfaz (se envían en CONFIG)
async function permisosInterfaz(rol) {
  const params = await obtenerParametros();
  return {
    puedeMarcarDuplicados: rolEnLista(params, P.DUP_ROLES_MARCAR, rol),
    puedeGuardarPermisos: rolEnLista(params, P.PER_ROLES_GUARDAR, rol),
  };
}

async function puedeEliminarRenovacion(rol) {
  return rolEnLista(await obtenerParametros(), P.REN_ROLES_ELIMINAR, rol);
}

// ── Límites ──
async function maxTrabajadoresRenovacion() {
  return numero(await obtenerParametros(), P.REN_MAX_TRAB, 5000);
}

async function maxListado() {
  return numero(await obtenerParametros(), P.GEN_MAX_LISTADO, 20000);
}

async function maxExportacion() {
  return numero(await obtenerParametros(), P.GEN_MAX_EXPORT, 100000);
}

// Acceso a una pestaña según Maestro_Menu (clouddocs / Sección), con el acceso de computarAccesoCloudDocs
function tieneSeccion(acceso, seccion) {
  return !!acceso && (acceso.secciones || []).some((s) => normalizar(s) === normalizar(seccion));
}

module.exports = {
  P,
  DEFAULTS,
  obtenerParametros,
  destinatariosNuevaSolicitud,
  destinatariosRespuestaSolicitud,
  puedeGestionarSolicitudes,
  destinatariosDocumentoEliminado,
  diasVigenciaAcceso,
  sqlVisualizarVigente,
  puedeMarcarDuplicados,
  puedeGuardarPermisos,
  permisosInterfaz,
  maxTrabajadoresRenovacion,
  puedeEliminarRenovacion,
  maxListado,
  maxExportacion,
  tieneSeccion,
};
