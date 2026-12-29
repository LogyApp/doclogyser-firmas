const pool = require('./db');
const { computarAccesoSst } = require('./accesoSst');
const { normalizar } = require('./maestroMenu');

// Quién puede crear, eliminar y gestionar plantillas en las pestañas de SST
// (Config_Parametros, Modulo 'sst', una Sección por pestaña con el mismo nombre de Maestro_Menu).
// Ver o no la pestaña lo decide Maestro_Menu; esto decide qué puede hacer adentro.
// Si la fila no existe se usan los roles que tenía el código.
const MODULO = 'sst';
const ROLES_ESCRITURA_ANTERIOR = 'AdmSst, AnaSst, AuxSst, LiderSst, Sistema, AuxiliarRSst';

const PERMISOS_SST = {
  'Evaluación SST': {
    clave: 'ev',
    crear: 'Roles que pueden crear evaluaciones en SST',
    eliminar: 'Roles que pueden eliminar evaluaciones en SST',
    editarFirmado: 'Roles que pueden editar y regenerar PDF de evaluaciones firmadas en SST',
    eliminarFirmado: 'Roles que pueden eliminar evaluaciones firmadas en SST',
  },
  'Capacitación SST': {
    clave: 'cap',
    crear: 'Roles que pueden crear capacitaciones en SST',
    eliminar: 'Roles que pueden eliminar capacitaciones en SST',
    plantillas: 'Roles que pueden gestionar plantillas de capacitación',
    editarFirmado: 'Roles que pueden editar y regenerar PDF de capacitaciones firmadas en SST',
    eliminarFirmado: 'Roles que pueden eliminar capacitaciones firmadas en SST',
  },
  'Prueba de Consumo': {
    clave: 'pc',
    crear: 'Roles que pueden crear pruebas de consumo',
    eliminar: 'Roles que pueden eliminar pruebas de consumo',
    editarFirmado: 'Roles que pueden editar y regenerar PDF de pruebas de consumo firmadas',
    eliminarFirmado: 'Roles que pueden eliminar pruebas de consumo firmadas',
  },
  // ARO (Análisis de Riesgo por Oficio): src/routes/aro.js
  ARO: {
    clave: 'aro',
    crear: 'Roles que pueden crear ARO',
    eliminar: 'Roles que pueden eliminar ARO',
    editarFirmado: 'Roles que pueden editar y regenerar PDF de ARO firmados',
    eliminarFirmado: 'Roles que pueden eliminar ARO firmados',
  },
  // PESV (Declaración del Plan Estratégico de Seguridad Vial): src/routes/pesv.js
  PESV: {
    clave: 'pesv',
    crear: 'Roles que pueden crear declaraciones PESV',
    eliminar: 'Roles que pueden eliminar declaraciones PESV',
    editarFirmado: 'Roles que pueden editar y regenerar PDF de declaraciones PESV firmadas',
    eliminarFirmado: 'Roles que pueden eliminar declaraciones PESV firmadas',
  },
  // EVIN (Evaluación de Inducción Corporativa): src/routes/evin.js
  EVIN: {
    clave: 'evin',
    crear: 'Roles que pueden crear EVIN',
    eliminar: 'Roles que pueden eliminar EVIN',
    editarFirmado: 'Roles que pueden editar y regenerar PDF de EVIN firmadas',
    eliminarFirmado: 'Roles que pueden eliminar EVIN firmadas',
  },
  // INGE (Comprobante de Inducción General): src/routes/inge.js
  INGE: {
    clave: 'inge',
    crear: 'Roles que pueden crear INGE',
    eliminar: 'Roles que pueden eliminar INGE',
    editarFirmado: 'Roles que pueden editar y regenerar PDF de INGE firmados',
    eliminarFirmado: 'Roles que pueden eliminar INGE firmados',
  },
  'Compromiso SST': {
    clave: 'csst',
    crear: 'Roles que pueden crear compromisos SST',
    eliminar: 'Roles que pueden eliminar compromisos SST',
    editarFirmado: 'Roles que pueden editar y regenerar PDF de compromisos SST firmados',
    eliminarFirmado: 'Roles que pueden eliminar compromisos SST firmados',
  },
  ATS: {
    clave: 'ats',
    crear: 'Roles que pueden registrar ATS en SST',
    eliminar: 'Roles que pueden eliminar ATS en SST',
  },
  // Inspecciones por formato (Ambiental, Botiquín, Extintores, ...): src/routes/inspeccionesSst.js.
  // Una sola fila de permisos para todos los formatos; ver cada subpestaña lo decide Maestro_Menu.
  Inspecciones: {
    clave: 'insp',
    crear: 'Roles que pueden registrar inspecciones SST',
    eliminar: 'Roles que pueden eliminar inspecciones SST',
    defectos: {
      crear: 'AdmSst, AnaSst, AuxSst, LiderSst, Sistema, AuxiliarRSst',
      eliminar: 'AdmSst, LiderSst, Sistema',
    },
  },
  'Participación': {
    clave: 'part',
    crear: 'Roles que pueden crear formatos de participación',
    eliminar: 'Roles que pueden eliminar cualquier formato de participación',
    editarFirmado: 'Roles que pueden editar y regenerar PDF de formatos firmados en Participación',
    eliminarFirmado: 'Roles que pueden eliminar formatos firmados en Participación',
  },
  // Casos Médicos: quien creó el caso siempre puede editarlo, eliminarlo y gestionar sus actas
  'Casos Medicos': {
    clave: 'cm',
    crear: 'Roles que pueden crear casos médicos',
    editar: 'Roles que pueden editar cualquier caso médico y regenerar sus actas',
    eliminar: 'Roles que pueden eliminar cualquier caso médico o seguimiento',
    bitacora: 'Roles que pueden registrar seguimientos en la bitácora de casos médicos',
    actas: 'Roles que pueden generar y enviar enlaces de firma de actas de casos médicos',
    defectos: {
      crear: 'Sistema, AdmSst, LiderSst',
      editar: 'Sistema, AdmSst, LiderSst',
      eliminar: 'Sistema, AdmSst, LiderSst',
      bitacora: 'Sistema, AdmSst, LiderSst, AnaSst, AuxSst, AuxiliarRSst',
      actas: 'Sistema, AdmSst, LiderSst',
    },
  },
};

const ACCIONES = ['crear', 'eliminar', 'plantillas', 'editarFirmado', 'eliminarFirmado', 'editar', 'bitacora', 'actas'];

const DEFECTO_POR_ACCION = {
  crear: ROLES_ESCRITURA_ANTERIOR,
  eliminar: ROLES_ESCRITURA_ANTERIOR,
  plantillas: 'LiderSst, Sistema',
  editarFirmado: 'Sistema',
  eliminarFirmado: 'Sistema',
};

async function leerParametros() {
  try {
    const [rows] = await pool.execute(
      'SELECT `Seccion`, `Concepto`, `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ?',
      [MODULO]
    );
    return rows;
  } catch (err) {
    console.error('[configSst] No se pudieron leer los parámetros de SST, se usan los valores por defecto:', err.message);
    return [];
  }
}

function rolesDe(filas, seccion, accion) {
  const def = PERMISOS_SST[seccion] || {};
  const concepto = def[accion];
  if (!concepto) return [];
  const fila = filas.find((f) => normalizar(f.Seccion) === normalizar(seccion) && normalizar(f.Concepto) === normalizar(concepto));
  const defecto = (def.defectos && def.defectos[accion]) || DEFECTO_POR_ACCION[accion] || '';
  const texto = fila ? String(fila.Parametro == null ? '' : fila.Parametro) : defecto;
  return texto.split(',').map((s) => s.trim()).filter(Boolean);
}

function rolEn(roles, rol) {
  const buscado = normalizar(rol);
  return !!buscado && roles.some((r) => normalizar(r) === buscado);
}

// ¿El rol puede hacer la acción ('crear', 'eliminar', 'plantillas', ...) en la pestaña?
async function rolPuedeSst(rol, seccion, accion) {
  return rolEn(rolesDe(await leerParametros(), seccion, accion), rol);
}

// Acceso del usuario si ve la pestaña (Maestro_Menu) y su rol puede hacer la acción; si no, null.
async function autorizarAccionSst(usuario, seccion, accion) {
  if (!usuario) return null;
  const acceso = await computarAccesoSst(usuario, seccion);
  if (!acceso) return null;
  return (await rolPuedeSst(acceso.rol, seccion, accion)) ? acceso : null;
}

// Permisos del rol para la pantalla: { ev: { crear, eliminar, editarFirmado, eliminarFirmado }, cap: { crear, eliminar, plantillas }, ... }
async function permisosSstDelRol(rol) {
  const filas = await leerParametros();
  const permisos = {};
  Object.entries(PERMISOS_SST).forEach(([seccion, def]) => {
    permisos[def.clave] = {};
    ACCIONES.forEach((accion) => {
      if (def[accion]) permisos[def.clave][accion] = rolEn(rolesDe(filas, seccion, accion), rol);
    });
  });
  permisos.puedeProcesarRetirados = await puedeProcesarRetiradosSst(rol);
  return permisos;
}

const CONCEPTO_ROLES_RETIRADOS = 'Roles que pueden realizar procesos a personal retirado';
const DEFECTO_ROLES_RETIRADOS = 'Archivo, Sistema';

async function rolesProcesarRetiradosSst() {
  const filas = await leerParametros();
  const fila = filas.find((f) => normalizar(f.Concepto) === normalizar(CONCEPTO_ROLES_RETIRADOS));
  const texto = fila ? String(fila.Parametro == null ? '' : fila.Parametro) : DEFECTO_ROLES_RETIRADOS;
  return texto.split(',').map((s) => s.trim()).filter(Boolean);
}

async function puedeProcesarRetiradosSst(rol) {
  const roles = await rolesProcesarRetiradosSst();
  return rolEn(roles, rol);
}

// Nombre de la pestaña que agrupa ARO, EVIN, INGE, Prueba de Consumo y Compromiso SST (data-tab "docinicial")
const CONCEPTO_NOMBRE_DOC_INICIAL = 'Nombre de la pestaña Documentos de Inducción';
const DEFECTO_NOMBRE_DOC_INICIAL = 'Documentos de Inducción';

async function nombrePestanaDocInicial() {
  const filas = await leerParametros();
  const fila = filas.find((f) => normalizar(f.Concepto) === normalizar(CONCEPTO_NOMBRE_DOC_INICIAL));
  return (fila && String(fila.Parametro || '').trim()) || DEFECTO_NOMBRE_DOC_INICIAL;
}

module.exports = {
  nombrePestanaDocInicial,
  rolPuedeSst,
  autorizarAccionSst,
  permisosSstDelRol,
  PERMISOS_SST,
  rolesProcesarRetiradosSst,
  puedeProcesarRetiradosSst,
  CONCEPTO_ROLES_RETIRADOS,
};
