const pool = require('./db');

const MODULO = 'talenthub';
const SECCION = 'LogyserEducativo';

const P = {
  ROLES_SUPERADMIN: 'Roles superadministradores',
  AREAS_DISPONIBLES: 'Areas disponibles',
  MAPEO_ROL_AREA: 'Mapeo rol a area',
  TAMANO_MAX_MB: 'Tamano maximo archivo MB',
  ROL_FIRMANTE: 'Rol firmante institucional',
  DIAS_MAX_PROGRAMACION: 'Dias maximos programacion',
  HABILITAR_NOTIF_CORREO: 'Habilitar notificaciones de correo en Logyser Educativo',
  TAMANO_LOTE_BCC: 'Tamano lote BCC notificaciones',
  LIMITE_DIARIO_CORREO: 'Limite diario destinatarios correo',
  HORAS_ENFRIAMIENTO: 'Horas enfriamiento reenvio curso',
  PAUSA_LOTES_SEG: 'Pausa entre lotes BCC segundos',
  URL_PORTAL_EMPLEADO: 'URL portal empleado notificaciones',
  PLANTILLA_TEMA_PART: 'Plantilla tema registro participacion educativo',
  PLANTILLA_OBJ_PART: 'Plantilla objetivo registro participacion educativo',
  ROLES_GESTION_PART_SST: 'Roles gestionan registros educativos en SST',
  ROLES_GESTION_PART_TH: 'Roles gestionan registros educativos en TalentHub',
  DECL_EVAL_SST: 'Declaracion evaluacion educativa SST',
  DECL_EVAL_GENERAL: 'Declaracion evaluacion educativa General',
};

const DEFAULTS = {
  [P.ROLES_SUPERADMIN]: 'CoorSelección, Directorth, Calidad, Sistema',
  [P.AREAS_DISPONIBLES]: 'Talento Humano, SST, Calidad, Jurídica, Nómina, Financiero, Inventario, Operaciones, Tecnología, Gerencia',
  [P.MAPEO_ROL_AREA]: 'LiderSst=SST; AdmSst=SST; AuxSst=SST; AuxiliarRSst=SST; AnaSst=SST; Calidad=Calidad; Juridica=Jurídica; Nomina=Nómina; Contabilidad=Financiero; Facturación=Financiero; Cuentas=Financiero; Inventario=Inventario; AuxInventario=Inventario; Contratación=Talento Humano; Selección=Talento Humano; Selección Centro=Talento Humano; Generalista=Talento Humano; CoorSelección=Talento Humano; Directorth=Talento Humano; Control=Operaciones; CoordinadorR=Operaciones; Coordinador=Operaciones; Sistema=Tecnología; subgerente=Gerencia',
  [P.TAMANO_MAX_MB]: '100',
  [P.ROL_FIRMANTE]: 'Directorth',
  [P.DIAS_MAX_PROGRAMACION]: '15',
  [P.HABILITAR_NOTIF_CORREO]: 'SI',
  [P.TAMANO_LOTE_BCC]: '40',
  [P.LIMITE_DIARIO_CORREO]: '2000',
  [P.HORAS_ENFRIAMIENTO]: '24',
  [P.PAUSA_LOTES_SEG]: '5',
  [P.URL_PORTAL_EMPLEADO]: 'https://digital.logyser.com/empleado',
  [P.PLANTILLA_TEMA_PART]: 'Socialización capacitación virtual: {titulo}',
  [P.PLANTILLA_OBJ_PART]: 'Informar y retroalimentar a los colaboradores asignados sobre la habilitación de la capacitación "{titulo}" en el Portal del Empleado (digital.logyser.com/empleado, pestaña Capacitaciones), indicando los pasos de ingreso para su realización oportuna.',
  [P.ROLES_GESTION_PART_SST]: 'AdmSst, AnaSst, AuxSst, Calidad, LiderSst, Sistema, AuxiliarRSst',
  [P.ROLES_GESTION_PART_TH]: 'Coordinador, CoordinadorR, Auxiliar, AuxiliarR, Contratación, CoorSelección, Directorth, Selección, Selección Centro, Generalista, Calidad, Nomina, Facturación, Contabilidad, Cuentas, Inventario, Juridica, LiderSst, AdmSst, AnaSst, AuxSst, Asistencial, Archivo, subgerente, Sistema, AuxiliarRSst',
  [P.DECL_EVAL_SST]: 'Declaro que he recibido y comprendido la capacitación en Seguridad y Salud en el Trabajo, incluyendo las políticas, normas, procedimientos, riesgos asociados a mi labor, medidas de prevención, reporte de incidentes y accidentes, uso adecuado de los elementos de protección personal y demás aspectos aplicables a mis funciones. Me comprometo a cumplir las normas SST establecidas por la empresa. En constancia, firmo el presente documento.',
  [P.DECL_EVAL_GENERAL]: 'Declaro que he recibido, revisado y comprendido el contenido completo de la capacitación corporativa, sus lineamientos, políticas y procedimientos aplicables a mi cargo, y me comprometo a aplicarlos en el desarrollo de mis funciones dentro de la organización. En constancia, firmo el presente documento.',
};

const CACHE_TTL_MS = 60 * 1000;
let cache = { t: 0, params: null };

function normalizarTexto(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

async function leerParametrosEducativo() {
  if (cache.params && Date.now() - cache.t < CACHE_TTL_MS) {
    return cache.params;
  }
  const mapa = { ...DEFAULTS };
  try {
    const [rows] = await pool.execute(
      'SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = ? AND Seccion = ?',
      [MODULO, SECCION]
    );
    rows.forEach((r) => {
      if (r.Concepto && r.Parametro !== null && r.Parametro !== undefined && String(r.Parametro).trim() !== '') {
        mapa[r.Concepto] = String(r.Parametro).trim();
      }
    });
  } catch (err) {
    console.warn('[configEducativo] No se pudo leer Config_Parametros, usando valores por defecto:', err.message);
  }
  cache = { t: Date.now(), params: mapa };
  return mapa;
}

function parsearLista(texto) {
  return String(texto || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function parsearMapeoRolArea(texto) {
  const res = new Map();
  String(texto || '')
    .split(/[;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .forEach((par) => {
      const idx = par.indexOf('=');
      if (idx > 0) {
        const rol = par.slice(0, idx).trim();
        const area = par.slice(idx + 1).trim();
        if (rol && area) res.set(normalizarTexto(rol), area);
      }
    });
  return res;
}

async function obtenerConfigEducativoParaRol(rol) {
  const params = await leerParametrosEducativo();
  const rolesSuper = parsearLista(params[P.ROLES_SUPERADMIN]);
  const areasDisponibles = parsearLista(params[P.AREAS_DISPONIBLES]);
  const mapeo = parsearMapeoRolArea(params[P.MAPEO_ROL_AREA]);

  const rolNorm = normalizarTexto(rol);
  const esSuperAdmin = !!rolNorm && rolesSuper.some((r) => normalizarTexto(r) === rolNorm);
  const areaAsignada = mapeo.get(rolNorm) || (rol ? String(rol).trim() : 'General');
  const maxMB = Math.max(5, Math.min(250, parseInt(params[P.TAMANO_MAX_MB], 10) || 100));
  const diasMaxProgramacion = Math.max(1, Math.min(365, parseInt(params[P.DIAS_MAX_PROGRAMACION], 10) || 15));
  const notifFlag = normalizarTexto(params[P.HABILITAR_NOTIF_CORREO]);
  const notificacionesHabilitadas = ['si', 'true', '1', 'activo', 'habilitado'].includes(notifFlag);
  const tamanoLoteBcc = Math.max(5, Math.min(100, parseInt(params[P.TAMANO_LOTE_BCC], 10) || 40));
  const limiteDiarioDestinatarios = Math.max(10, Math.min(20000, parseInt(params[P.LIMITE_DIARIO_CORREO], 10) || 2000));
  const horasEnfriamientoReenvio = Math.max(0, Math.min(720, parseInt(params[P.HORAS_ENFRIAMIENTO], 10) ?? 24));
  const pausaEntreLotesSeg = Math.max(1, Math.min(60, parseInt(params[P.PAUSA_LOTES_SEG], 10) || 5));
  const urlPortalEmpleado = String(params[P.URL_PORTAL_EMPLEADO] || DEFAULTS[P.URL_PORTAL_EMPLEADO]).trim();

  // Garantizar que el área asignada del rol exista en la lista seleccionable
  const areasFinal = [...areasDisponibles];
  if (areaAsignada && !areasFinal.some((a) => normalizarTexto(a) === normalizarTexto(areaAsignada))) {
    areasFinal.push(areaAsignada);
  }

  return {
    esSuperAdmin,
    areaAsignada,
    areasDisponibles: areasFinal,
    tamanoMaxArchivoMB: maxMB,
    rolFirmanteInstitucional: params[P.ROL_FIRMANTE] || 'Directorth',
    diasMaxProgramacion,
    notificacionesHabilitadas,
    tamanoLoteBcc,
    limiteDiarioDestinatarios,
    horasEnfriamientoReenvio,
    pausaEntreLotesSeg,
    urlPortalEmpleado,
    plantillaTemaParticipacion: String(params[P.PLANTILLA_TEMA_PART] || DEFAULTS[P.PLANTILLA_TEMA_PART]).trim(),
    plantillaObjetivoParticipacion: String(params[P.PLANTILLA_OBJ_PART] || DEFAULTS[P.PLANTILLA_OBJ_PART]).trim(),
    rolesGestionPartSst: parsearLista(params[P.ROLES_GESTION_PART_SST]),
    rolesGestionPartTh: parsearLista(params[P.ROLES_GESTION_PART_TH]),
  };
}

async function rolGestionaRegistroEducativo(rol, modulo = 'sst') {
  const rolNorm = normalizarTexto(rol);
  if (!rolNorm) return false;
  const params = await leerParametrosEducativo();
  const clave = String(modulo || 'sst').toLowerCase() === 'talenthub'
    ? P.ROLES_GESTION_PART_TH
    : P.ROLES_GESTION_PART_SST;
  return parsearLista(params[clave]).some((r) => normalizarTexto(r) === rolNorm);
}

async function obtenerDeclaracionEvaluacion(areaPropietaria) {
  const params = await leerParametrosEducativo();
  const esSst = normalizarTexto(areaPropietaria) === 'sst';
  return String(esSst ? (params[P.DECL_EVAL_SST] || DEFAULTS[P.DECL_EVAL_SST]) : (params[P.DECL_EVAL_GENERAL] || DEFAULTS[P.DECL_EVAL_GENERAL])).trim();
}

function limpiarCacheConfigEducativo() {
  cache = { t: 0, params: null };
}

module.exports = {
  PARAMETROS_EDUCATIVO: P,
  normalizarTexto,
  obtenerConfigEducativoParaRol,
  rolGestionaRegistroEducativo,
  obtenerDeclaracionEvaluacion,
  limpiarCacheConfigEducativo,
};
