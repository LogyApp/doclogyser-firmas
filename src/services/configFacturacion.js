const pool = require('./db');

// ── Parámetros configurables del módulo Facturación (Config_Parametros) ──────
// Modulo = 'facturacion', Seccion = 'Servicios'.
// Si una fila no existe aún en Config_Parametros se usa el valor por defecto,
// garantizando que el módulo funcione incluso antes de ejecutar la migración SQL.
const MODULO = 'facturacion';
const SECCION_SERVICIOS = 'Servicios';

const P = {
  ROLES_CARGA_MASIVA:    'Roles que pueden usar carga masiva de servicios',
  LIMITE_SERVICIOS:      'Límite máximo de servicios por carga',
  TOPE_VALOR_BASE:       'Tope del Valor Base por servicio',
  OPS_AREA_USUARIO:      'Operaciones donde el Área del servicio se prellena con la del usuario',
  OPS_FILTRO_BODEGA:     'Operaciones con filtro Bodega en Servicios',
  DIAS_APOYO_AUX:        'Días de Asistencia para listar auxiliares de apoyo',
};

const DEFAULTS = {
  [P.ROLES_CARGA_MASIVA]: 'Sistema, Facturación, AuxiliarR, CoordinadorR, AuxiliarRSst',
  [P.LIMITE_SERVICIOS]:   '500',
  [P.TOPE_VALOR_BASE]:    '3000000',
  [P.OPS_AREA_USUARIO]:   '',
  [P.OPS_FILTRO_BODEGA]:  'D1 Cúcuta',
  [P.DIAS_APOYO_AUX]:     '7',
};

function normalizarTexto(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function lista(texto) {
  return String(texto || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
}

function enLista(texto, buscado) {
  if (!String(buscado || '').trim()) return false;
  const b = normalizarTexto(buscado);
  return lista(texto).some(x => normalizarTexto(x) === b);
}

async function obtenerParametrosServicios() {
  try {
    const [rows] = await pool.execute(
      'SELECT `Concepto`, `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ?',
      [MODULO, SECCION_SERVICIOS]
    );
    const mapa = {};
    rows.forEach(r => {
      mapa[r.Concepto] = r.Parametro == null ? '' : String(r.Parametro);
    });
    return mapa;
  } catch (err) {
    console.error('[configFacturacion] No se pudieron leer parámetros de Servicios, usando defaults:', err.message);
    return {};
  }
}

function valor(params, concepto) {
  return Object.prototype.hasOwnProperty.call(params || {}, concepto)
    ? params[concepto]
    : DEFAULTS[concepto];
}

function enteroPositivo(val, fallback) {
  const n = parseInt(val, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

async function obtenerConfigServiciosMasivo(rol) {
  const p = await obtenerParametrosServicios();
  const maxServicios = enteroPositivo(valor(p, P.LIMITE_SERVICIOS), 500);
  return {
    puedeCargaMasiva: enLista(valor(p, P.ROLES_CARGA_MASIVA), rol),
    limites: {
      transportadoras: maxServicios,
      proveedores:     maxServicios,
      placas:          maxServicios,
      recibos:         maxServicios,
      servicios:       maxServicios,
    },
  };
}

// Tope de Cantidad × Valor Unitario de un servicio (agregar, editar y carga masiva).
async function obtenerTopeValorBaseServicio() {
  const p = await obtenerParametrosServicios();
  return enteroPositivo(valor(p, P.TOPE_VALOR_BASE), 3000000);
}

// ── Pestaña Recibos (Seccion = 'Recibos') ───────────────────────────────────
// Quién ve la pestaña y qué operaciones: Maestro_Menu (facturacion / Recibos).
const SECCION_RECIBOS = 'Recibos';
const PR = {
  DIAS_ENLACE_ID_CORTO: 'Días que sigue abierto un enlace público de recibo o servicio con ID corto',
  CREAR:          'Roles que pueden crear y editar recibos',
  EDITAR_VERDE:   'Roles que pueden editar recibos validados',
  RETENCIONES:    'Roles que pueden modificar retenciones de recibos',
  APLICAR_RETENCIONES: 'Roles que pueden aplicar retenciones en el formulario del recibo',
  ELIMINAR:       'Roles que pueden eliminar recibos',
  ELIMINAR_SERV:  'Roles que pueden eliminar servicios',
  ANULAR_SERV:    'Roles que pueden anular servicios',
  ANULAR_SERV_AMARILLO: 'Roles que pueden anular servicios en amarillo',
  REASIGNAR:    'Roles que pueden reasignar servicios a otro recibo',
  REASIGNAR_MASIVO: 'Roles que pueden pasar varios servicios a otro recibo',
  CAMBIAR_CLIENTE_FACTURAR: 'Roles que pueden cambiar el Cliente a Facturar de un recibo con servicios',
  PERIODO_BLOQUEADO: 'Roles que pueden registrar servicios en periodos bloqueados',
  NITS_RETENCION: 'NITs con retención obligatoria de Fuente e IVA',
  VER_RECIBO_ESTADO:     'Roles que ven el Recibo del Cliente en cualquier estado',
  VER_RECIBO_MODALIDAD:  'Roles que ven el Recibo del Cliente en cualquier modalidad',
  VER_SERVICIO_FPAGO:    'Roles que ven el registro del servicio en cualquier forma de pago',
  VER_SERVICIO_SIN_TEL:  'Roles que ven el registro del servicio sin teléfono',
  VERDE_SIN_FOTO_TRANSF: 'Roles que pueden pasar a verde un servicio por Transferencia sin Foto de Transferencia',
  // Aviso a los responsables de la operación cuando se pasa un servicio a Transferencia sin foto
  HABILITAR_AVISO_TRANSF: 'Habilitar notificaciones de correo en Foto de Transferencia pendiente',
  AVISO_TRANSF_ORIGEN:    'Roles que generan aviso de Foto de Transferencia pendiente',
  AVISO_TRANSF_DESTINO:   'Roles que reciben aviso de Foto de Transferencia pendiente',
};
const DEFAULTS_RECIBOS = {
  [PR.CREAR]:          'Sistema, Facturación, Auxiliar, AuxiliarR, Coordinador, CoordinadorR, Lider, AuxiliarRSst',
  [PR.EDITAR_VERDE]:   'Facturación, Sistema',
  [PR.RETENCIONES]:    'Facturación, Sistema',
  [PR.APLICAR_RETENCIONES]: 'Facturación, Sistema',
  [PR.ELIMINAR]:       'Sistema',
  [PR.ELIMINAR_SERV]:  'Sistema',
  [PR.ANULAR_SERV]:    '',
  [PR.ANULAR_SERV_AMARILLO]: '',
  [PR.REASIGNAR]:     'Sistema, Facturación, Auxiliar, AuxiliarR, Coordinador, CoordinadorR, AuxiliarRSst',
  [PR.REASIGNAR_MASIVO]: 'Sistema, Facturación',
  [PR.CAMBIAR_CLIENTE_FACTURAR]: 'Facturación, Sistema',
  [PR.PERIODO_BLOQUEADO]: '',
  [PR.NITS_RETENCION]: '860350940, 890204199',
  [PR.VER_RECIBO_ESTADO]:    'Facturación, Sistema',
  [PR.VER_RECIBO_MODALIDAD]: '',
  [PR.VER_SERVICIO_FPAGO]:   '',
  [PR.VER_SERVICIO_SIN_TEL]: '',
  [PR.VERDE_SIN_FOTO_TRANSF]: '',
  [PR.HABILITAR_AVISO_TRANSF]: '0',
  [PR.AVISO_TRANSF_ORIGEN]:   'Facturación',
  [PR.AVISO_TRANSF_DESTINO]:  'Coordinador, CoordinadorR, Auxiliar, AuxiliarR, AuxiliarRSst',
};

// Enlaces públicos /recibo/:id y /servicio/:id con ID corto (los viejos de AppSheet y las
// migraciones MIG24-R000001…, fáciles de adivinar): solo quedan abiertos al público esta
// cantidad de días desde la fecha del recibo o servicio. Después solo los ve el personal con
// sesión. 0 o vacío = sin límite (comportamiento anterior). Los ID nuevos (22 caracteres
// aleatorios) no tienen este límite.
async function obtenerDiasEnlaceIdCorto() {
  const n = parseInt(String(valorRecibos(await obtenerParametrosRecibos(), PR.DIAS_ENLACE_ID_CORTO) || '').trim(), 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

async function obtenerParametrosRecibos() {
  try {
    const [rows] = await pool.execute(
      'SELECT `Concepto`, `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ?',
      [MODULO, SECCION_RECIBOS]
    );
    const mapa = {};
    rows.forEach(r => { mapa[r.Concepto] = r.Parametro == null ? '' : String(r.Parametro); });
    return mapa;
  } catch (err) {
    console.error('[configFacturacion] No se pudieron leer parámetros de Recibos, usando defaults:', err.message);
    return {};
  }
}

function valorRecibos(params, concepto) {
  return Object.prototype.hasOwnProperty.call(params || {}, concepto) ? params[concepto] : DEFAULTS_RECIBOS[concepto];
}

// Permisos del rol en Recibos: { crear, editarValidados, modificarRetenciones, aplicarRetenciones,
// eliminarRecibos, eliminarServicios, reasignarServicios, cambiarClienteAFacturar, registrarEnPeriodoBloqueado }
async function obtenerPermisosRecibos(rol) {
  const p = await obtenerParametrosRecibos();
  const tiene = concepto => enLista(valorRecibos(p, concepto), rol);
  return {
    crear:                tiene(PR.CREAR),
    editarValidados:      tiene(PR.EDITAR_VERDE),
    modificarRetenciones: tiene(PR.RETENCIONES),
    aplicarRetenciones:   tiene(PR.APLICAR_RETENCIONES), // sección Retenciones del formulario del recibo
    eliminarRecibos:      tiene(PR.ELIMINAR),
    eliminarServicios:    tiene(PR.ELIMINAR_SERV),
    anularServicios:      tiene(PR.ANULAR_SERV), // botón Anular (detalle y masivo), en cualquier estado
    anularServiciosAmarillo: tiene(PR.ANULAR_SERV_AMARILLO), // botón Anular solo con el servicio en amarillo
    reasignarServicios:   tiene(PR.REASIGNAR),
    reasignarServiciosMasivo: tiene(PR.REASIGNAR_MASIVO), // casillas de la pestaña Servicios → un recibo
    cambiarClienteAFacturar:     tiene(PR.CAMBIAR_CLIENTE_FACTURAR), // recibo CREDITO que ya tiene servicios
    registrarEnPeriodoBloqueado: tiene(PR.PERIODO_BLOQUEADO),        // ignora Bloqueo_Nomina (Facturación)
    // Botones "Ver Recibo del Cliente" y "Ver Servicio / Firma del Cliente"
    verReciboCualquierEstado:      tiene(PR.VER_RECIBO_ESTADO),
    verReciboCualquierModalidad:   tiene(PR.VER_RECIBO_MODALIDAD),
    verServicioCualquierFormaPago: tiene(PR.VER_SERVICIO_FPAGO),
    verServicioSinTelefono:        tiene(PR.VER_SERVICIO_SIN_TEL),
    // Al editar: pasar a verde con Transferencia aunque no tenga la Foto de Transferencia
    verdeSinFotoTransferencia:     tiene(PR.VERDE_SIN_FOTO_TRANSF),
  };
}

// Aviso de Foto de Transferencia pendiente: si quien edita (rol) genera el aviso, los roles que
// lo reciben (Coordinador/Auxiliar por operación, CoordinadorR/AuxiliarR por regional).
async function obtenerAvisoFotoTransferencia(rol) {
  const p = await obtenerParametrosRecibos();
  const habilitado = ['1', 'true', 'si', 'habilitado'].includes(normalizarTexto(valorRecibos(p, PR.HABILITAR_AVISO_TRANSF)));
  return {
    aplica: habilitado && enLista(valorRecibos(p, PR.AVISO_TRANSF_ORIGEN), rol),
    rolesDestino: lista(valorRecibos(p, PR.AVISO_TRANSF_DESTINO)),
  };
}

// NITs a los que siempre se aplica ReteFuente y ReteIVA (regla heredada de AppSheet).
async function obtenerNitsRetencionObligatoria() {
  const p = await obtenerParametrosRecibos();
  return lista(valorRecibos(p, PR.NITS_RETENCION)).map(n => Number(String(n).replace(/\D/g, ''))).filter(n => n > 0);
}

// ── Pestaña Clientes: maestros de Transportadoras, Proveedores y Placas ─────
// Seccion = 'Clientes'. Depurar = eliminar, eliminar y reemplazar, unificar duplicados de
// Placas y las acciones provisionales (mayúsculas, normalizar textos). Antes era fijo: Sistema.
const SECCION_CLIENTES = 'Clientes';
const PC = {
  ROLES_DEPURAR:     'Roles que pueden depurar maestros de Clientes',
  ROLES_GESTIONAR:   'Roles que pueden editar y agregar en maestros de Clientes',
  ROLES_RETENCIONES: 'Roles que pueden editar retenciones de Clientes',
  ROLES_ELIMINAR_CLIENTES: 'Roles que pueden eliminar y corregir Nit de Clientes',
};
const DEFAULTS_CLIENTES = {
  [PC.ROLES_DEPURAR]:     'Sistema',
  [PC.ROLES_GESTIONAR]:   'Auxiliar, AuxiliarR, Coordinador, CoordinadorR, Facturación, Sistema, AuxiliarRSst',
  [PC.ROLES_RETENCIONES]: 'Facturación, Sistema',
  [PC.ROLES_ELIMINAR_CLIENTES]: 'Sistema, Facturación',
};

async function puedeDepurarMaestros(rol) {
  let texto = DEFAULTS_CLIENTES[PC.ROLES_DEPURAR];
  try {
    const [rows] = await pool.execute(
      'SELECT `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ? AND `Concepto` = ? LIMIT 1',
      [MODULO, SECCION_CLIENTES, PC.ROLES_DEPURAR]
    );
    if (rows.length) texto = rows[0].Parametro == null ? '' : String(rows[0].Parametro);
  } catch (err) {
    console.error('[configFacturacion] No se pudo leer el permiso de depurar maestros, usando default:', err.message);
  }
  return enLista(texto, rol);
}

async function puedeGestionarMaestros(rol) {
  let texto = DEFAULTS_CLIENTES[PC.ROLES_GESTIONAR];
  try {
    const [rows] = await pool.execute(
      'SELECT `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ? AND `Concepto` = ? LIMIT 1',
      [MODULO, SECCION_CLIENTES, PC.ROLES_GESTIONAR]
    );
    if (rows.length) texto = rows[0].Parametro == null ? '' : String(rows[0].Parametro);
  } catch (err) {
    console.error('[configFacturacion] No se pudo leer el permiso de gestionar maestros, usando default:', err.message);
  }
  return enLista(texto, rol);
}

// Eliminar un cliente (reemplazando su Nit en recibos y placas) y corregir su Nit.
async function puedeEliminarClientes(rol) {
  let texto = DEFAULTS_CLIENTES[PC.ROLES_ELIMINAR_CLIENTES];
  try {
    const [rows] = await pool.execute(
      'SELECT `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ? AND `Concepto` = ? LIMIT 1',
      [MODULO, SECCION_CLIENTES, PC.ROLES_ELIMINAR_CLIENTES]
    );
    if (rows.length) texto = rows[0].Parametro == null ? '' : String(rows[0].Parametro);
  } catch (err) {
    console.error('[configFacturacion] No se pudo leer el permiso de eliminar clientes, usando default:', err.message);
  }
  return enLista(texto, rol);
}

async function puedeEditarRetenciones(rol) {
  let texto = DEFAULTS_CLIENTES[PC.ROLES_RETENCIONES];
  try {
    const [rows] = await pool.execute(
      'SELECT `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ? AND `Concepto` = ? LIMIT 1',
      [MODULO, SECCION_CLIENTES, PC.ROLES_RETENCIONES]
    );
    if (rows.length) texto = rows[0].Parametro == null ? '' : String(rows[0].Parametro);
  } catch (err) {
    console.error('[configFacturacion] No se pudo leer el permiso de editar retenciones, usando default:', err.message);
  }
  return enLista(texto, rol);
}

// Área con la que se prellena el servicio en las operaciones configuradas (antes, fórmula de
// AppSheet de Cedi Vegas): la de Maestro_Usuarios.Area del usuario, si es un ID de Config_Area de
// esa operación. Devuelve { operaciones: [...], area: 'ID' | '' } para el usuario y la operación.
async function obtenerAreaUsuarioServicio(usuarioId, operacion) {
  const p = await obtenerParametrosServicios();
  const operaciones = lista(valor(p, P.OPS_AREA_USUARIO));
  if (!operacion || !enLista(operaciones.join(','), operacion) || !usuarioId) return { operaciones, area: '' };
  try {
    const [rows] = await pool.execute(
      `SELECT ca.ID AS id FROM Maestro_Usuarios mu
         JOIN Config_Area ca ON CAST(ca.ID AS CHAR) = TRIM(mu.Area) AND ca.\`OPERACIÓN\` = ? AND ca.OPERATIVO = 'V'
       WHERE mu.ID = ? LIMIT 1`,
      [operacion, usuarioId]
    );
    return { operaciones, area: rows.length ? String(rows[0].id) : '' };
  } catch (err) {
    console.error('[configFacturacion] No se pudo leer el Área del usuario:', err.message);
    return { operaciones, area: '' };
  }
}

// Operaciones donde aplica el Área del usuario y las Áreas (IDs) del usuario por operación, para la página
async function obtenerAreasUsuarioServicio(usuarioId) {
  const p = await obtenerParametrosServicios();
  const operaciones = lista(valor(p, P.OPS_AREA_USUARIO));
  const areas = {};
  if (operaciones.length && usuarioId) {
    try {
      const [rows] = await pool.query(
        `SELECT ca.\`OPERACIÓN\` AS operacion, ca.ID AS id FROM Maestro_Usuarios mu
           JOIN Config_Area ca ON CAST(ca.ID AS CHAR) = TRIM(mu.Area) AND ca.OPERATIVO = 'V'
         WHERE mu.ID = ?`,
        [usuarioId]
      );
      rows.filter(r => enLista(operaciones.join(','), r.operacion)).forEach(r => { areas[r.operacion] = String(r.id); });
    } catch (err) {
      console.error('[configFacturacion] No se pudo leer el Área del usuario:', err.message);
    }
  }
  return { operaciones, areas };
}

// Operaciones donde la pestaña Servicios habilita el filtro Bodega (valores de Etapa).
async function obtenerOpsFiltroBodega() {
  const p = await obtenerParametrosServicios();
  return lista(valor(p, P.OPS_FILTRO_BODEGA));
}

// Auxiliares del servicio: además de los activos de la Operación del recibo, los que en la
// Asistencia de los últimos N días vinieron de otra operación a apoyarla. 0 = no traer apoyos.
async function obtenerDiasApoyoAuxiliares() {
  const p = await obtenerParametrosServicios();
  const n = parseInt(valor(p, P.DIAS_APOYO_AUX), 10);
  return Number.isFinite(n) && n >= 0 ? Math.min(n, 90) : 7;
}

// Auxiliares de una o varias operaciones: activos en Maestro_Segmentación más los que asistieron
// de apoyo (Dynamic_Asistencia: Origen = operación que los recibió y registró, Operación = la suya).
// Devuelve [{ operacion, trabajador, apoyo }] donde apoyo = operación de la que vino (o null).
async function buscarAuxiliaresOperacion(operaciones, q = '', limite = 300) {
  const ops = (operaciones || []).filter(Boolean);
  if (!ops.length) return [];
  const dias = await obtenerDiasApoyoAuxiliares();
  const qLike = `%${String(q || '').trim()}%`;
  const partes = [
    `SELECT \`Operación\` AS operacion, Trabajador COLLATE utf8mb4_unicode_ci AS trabajador, NULL AS apoyo
       FROM \`Maestro_Segmentación\`
      WHERE Estado = 'Activo' AND \`Operación\` IN (?) AND Trabajador COLLATE utf8mb4_unicode_ci LIKE ?`,
  ];
  const params = [ops, qLike];
  if (dias > 0) {
    partes.push(
      `SELECT Origen AS operacion, Trabajador COLLATE utf8mb4_unicode_ci AS trabajador, \`Operación\` COLLATE utf8mb4_unicode_ci AS apoyo
         FROM Dynamic_Asistencia
        WHERE Origen IN (?) AND \`Operación\` <> Origen AND \`Prefijo Novedad\` = 'SI'
          AND \`Día\` >= CURDATE() - INTERVAL ? DAY AND Trabajador IS NOT NULL
          AND Trabajador COLLATE utf8mb4_unicode_ci LIKE ?`
    );
    params.push(ops, dias, qLike);
  }
  // Si aparece en su propia operación y también como apoyo, prima la de su operación
  const [rows] = await pool.query(
    `SELECT operacion, trabajador, IF(SUM(apoyo IS NULL) > 0, NULL, MAX(apoyo)) AS apoyo
       FROM (${partes.join(' UNION ALL ')}) t
      GROUP BY operacion, trabajador
      ORDER BY operacion, trabajador
      LIMIT ?`,
    [...params, limite]
  );
  return rows;
}

// ── Pestaña Resumen (Seccion = 'Resumen')───────────────────────────────────
// Operaciones que pueden separar el resumen por Área (Config_Area) con el interruptor "Por Área".
// Vacío = ninguna (el resumen queda solo por operación y día). "Por Bodega" (Etapa) usa la misma
// lista de 'Operaciones con filtro Bodega en Servicios'.
const SECCION_RESUMEN = 'Resumen';
const PRES = {
  OPS_DESGLOSE_AREA: 'Operaciones con desglose por Área en Resumen',
};

async function obtenerOpsDesgloseResumen() {
  let area = '';
  try {
    const [rows] = await pool.execute(
      'SELECT `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ? AND `Concepto` = ? LIMIT 1',
      [MODULO, SECCION_RESUMEN, PRES.OPS_DESGLOSE_AREA]
    );
    if (rows.length) area = rows[0].Parametro == null ? '' : String(rows[0].Parametro);
  } catch (err) {
    console.error('[configFacturacion] No se pudo leer el desglose por Área del Resumen:', err.message);
  }
  return { area: lista(area), bodega: await obtenerOpsFiltroBodega() };
}

// ── Mensajes de WhatsApp del recibo (Seccion = 'WhatsApp') ──────────────────
// Texto que se agrega al final del mensaje del recibo pendiente (amarillo, RECAUDO) de una
// operación. La llave única (Modulo, Seccion, Concepto) obliga a una fila por operación, así que
// la operación va en el Concepto: 'Texto adicional del WhatsApp del recibo pendiente · <Operación>'.
// Sin filas, el mensaje queda igual para todas.
const SECCION_WHATSAPP = 'WhatsApp';
const PREFIJO_WA_PENDIENTE = 'Texto adicional del WhatsApp del recibo pendiente · ';

// ── Pestaña Impuestos (Seccion = 'Impuestos') ──────────────────────────────
// Quién ve la pestaña: Maestro_Menu (facturacion / Impuestos).
// Quién puede agregar/editar impuestos: Config_Parametros (facturacion / Impuestos).
const SECCION_IMPUESTOS = 'Impuestos';
const PI = {
  ROLES_AGREGAR: 'Roles que pueden agregar impuestos',
};
const DEFAULTS_IMPUESTOS = {
  [PI.ROLES_AGREGAR]: 'Sistema, Facturación, Contabilidad',
};

async function puedeAgregarImpuestos(rol) {
  try {
    const [rows] = await pool.execute(
      'SELECT `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ? AND `Concepto` = ? LIMIT 1',
      [MODULO, SECCION_IMPUESTOS, PI.ROLES_AGREGAR]
    );
    const parametro = (rows.length && rows[0].Parametro != null) ? rows[0].Parametro : DEFAULTS_IMPUESTOS[PI.ROLES_AGREGAR];
    return enLista(parametro, rol);
  } catch (err) {
    console.error('[configFacturacion] Error leyendo permisos de Impuestos:', err.message);
    return enLista(DEFAULTS_IMPUESTOS[PI.ROLES_AGREGAR], rol);
  }
}

// { 'Operación': 'texto', ... }
async function obtenerTextosWhatsAppPendiente() {
  const textos = {};
  try {
    const [rows] = await pool.execute(
      'SELECT `Concepto`, `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ? AND `Concepto` LIKE ?',
      [MODULO, SECCION_WHATSAPP, `${PREFIJO_WA_PENDIENTE}%`]
    );
    rows.forEach(r => {
      const operacion = String(r.Concepto).slice(PREFIJO_WA_PENDIENTE.length).trim();
      const texto = String(r.Parametro == null ? '' : r.Parametro).trim();
      if (operacion && texto) textos[operacion] = texto;
    });
  } catch (err) {
    console.error('[configFacturacion] No se pudieron leer los textos de WhatsApp:', err.message);
  }
  return textos;
}

module.exports = {
  obtenerDiasEnlaceIdCorto,
  obtenerTextosWhatsAppPendiente,
  obtenerAreaUsuarioServicio,
  obtenerOpsFiltroBodega,
  buscarAuxiliaresOperacion,
  obtenerOpsDesgloseResumen,
  PARAMETROS_FACTURACION_RESUMEN: PRES,
  obtenerAreasUsuarioServicio,
  obtenerConfigServiciosMasivo,
  obtenerTopeValorBaseServicio,
  obtenerPermisosRecibos,
  obtenerAvisoFotoTransferencia,
  obtenerNitsRetencionObligatoria,
  PARAMETROS_FACTURACION_RECIBOS: PR,
  puedeDepurarMaestros,
  puedeGestionarMaestros,
  puedeEditarRetenciones,
  puedeEliminarClientes,
  puedeAgregarImpuestos,
  PARAMETROS_FACTURACION_IMPUESTOS: PI,
  PARAMETROS_FACTURACION_CLIENTES: PC,
  normalizarTexto,
  PARAMETROS_FACTURACION_SERVICIOS: P,
};
