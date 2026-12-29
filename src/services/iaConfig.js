'use strict';

// ── Configuración del Agente IA (Config_Parametros: Modulo='ia', Seccion='General') ──
// Si una fila no existe en la tabla se usan valores por defecto seguros.

const pool = require('./db');
const { normalizar } = require('./maestroMenu');

const MODULO_IA = 'ia';
const SECCION_IA = 'General';

const P = {
  HABILITAR_IA:          'Habilitar agente IA',
  NOMBRE_ASISTENTE:      'Nombre del asistente IA',
  REGION_VERTEX:         'Región Vertex AI',
  MODELO_DEFECTO:        'Modelo por defecto',
  MODELO_AVANZADO:       'Modelo avanzado',
  ROLES_MODELO_AVANZADO: 'Roles con modelo avanzado',
  TEMPERATURA:           'Temperatura del modelo',
  LIMITE_DIARIO_USUARIO: 'Límite diario de consultas por usuario',
  PRESUPUESTO_MENSUAL:   'Presupuesto mensual máximo USD',
  LIMITE_FILAS_TOOL:     'Límite de filas por herramienta',
  DIAS_RETENCION:        'Días de retención de conversaciones',
  PROMPT_BASE:           'Prompt base corporativo',
  HABILITAR_CORREOS:     'Habilitar notificaciones de correo en IA',
  ALERTA_PRESUPUESTO:    'Alerta de presupuesto IA - Para:',
  HABILITAR_NAVEGACION:  'Habilitar navegación guiada en IA',
  ROLES_REVISORES:       'Roles revisores de fichas IA',
  HABILITAR_SALUD:       'Habilitar salud en consultas IA',
  SEUDONIMIZAR_PERSONAS: 'Seudonimizar personas hacia Gemini',
  HABILITAR_ACCIONES:    'Habilitar acciones asistidas IA',
  ROLES_ACCIONES:        'Roles con acciones asistidas IA',
  HABILITAR_PERFIL:      'Habilitar perfil y apariencia IA',
  HABILITAR_RAG:         'Habilitar RAG documentos corporativos',
};

const DEFAULTS_IA = {
  [P.HABILITAR_IA]:          '1',
  [P.NOMBRE_ASISTENTE]:      'LIA',
  [P.REGION_VERTEX]:         'global',
  [P.MODELO_DEFECTO]:        'gemini-3-flash-preview',
  [P.MODELO_AVANZADO]:       'gemini-3.1-pro-preview',
  [P.ROLES_MODELO_AVANZADO]: 'Sistema',
  [P.TEMPERATURA]:           '0.2',
  [P.LIMITE_DIARIO_USUARIO]: '40',
  [P.PRESUPUESTO_MENSUAL]:   '50',
  [P.LIMITE_FILAS_TOOL]:     '50',
  [P.DIAS_RETENCION]:        '90',
  [P.PROMPT_BASE]:
    'Eres LIA, la asistente de IA interna del ERP de LOG&SER S.A.S. Si te preguntan tu nombre, responde que te llamas LIA. Responde siempre en español, de forma clara, ejecutiva y verificable. Usa únicamente las herramientas autorizadas para consultar datos reales del ERP; nunca inventes cifras ni supongas datos fuera del alcance del usuario. Si una información no está disponible para su rol o regional, indícalo con claridad.',
  [P.HABILITAR_CORREOS]:     '1',
  [P.ALERTA_PRESUPUESTO]:    'Sistema',
  [P.HABILITAR_NAVEGACION]:  '1',
  [P.ROLES_REVISORES]:       'Sistema',
  [P.HABILITAR_SALUD]:       '0',
  [P.SEUDONIMIZAR_PERSONAS]: '1',
  [P.HABILITAR_ACCIONES]:    '1',
  [P.ROLES_ACCIONES]:        'Sistema',
  [P.HABILITAR_PERFIL]:      '1',
  [P.HABILITAR_RAG]:         '1',
};

const CACHE_TTL_MS = 30 * 1000;
let cacheParams = { t: 0, data: null };

async function obtenerParametrosIA(forzar = false) {
  if (!forzar && cacheParams.data && Date.now() - cacheParams.t < CACHE_TTL_MS) {
    return { ...cacheParams.data };
  }
  try {
    const [rows] = await pool.execute(
      'SELECT `Concepto`, `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ?',
      [MODULO_IA, SECCION_IA]
    );
    const mapa = {};
    rows.forEach((r) => {
      mapa[r.Concepto] = r.Parametro == null ? '' : String(r.Parametro);
    });
    cacheParams = { t: Date.now(), data: mapa };
    return { ...mapa };
  } catch (err) {
    console.error('[iaConfig] Error leyendo Config_Parametros (se usan defaults):', err.message);
    return {};
  }
}

function valorParametro(params, concepto) {
  if (Object.prototype.hasOwnProperty.call(params || {}, concepto)) {
    const v = params[concepto];
    if (concepto === P.PROMPT_BASE && !String(v || '').trim()) {
      return DEFAULTS_IA[concepto];
    }
    return v;
  }
  return DEFAULTS_IA[concepto];
}

function parametroActivo(params, concepto) {
  return ['1', 'true', 'si', 'sí', 'yes'].includes(normalizar(valorParametro(params, concepto)));
}

function listaParametro(params, concepto) {
  return String(valorParametro(params, concepto) || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

function numeroParametro(params, concepto, { min = 0, max = 100000, defecto = 0 } = {}) {
  const n = Number(valorParametro(params, concepto));
  if (!Number.isFinite(n)) return defecto;
  return Math.min(max, Math.max(min, n));
}

function rolEnParametro(params, concepto, rol) {
  const buscado = normalizar(rol);
  if (!buscado) return false;
  return listaParametro(params, concepto).some((item) => normalizar(item) === buscado);
}

async function obtenerConfigEfectivaIA() {
  const params = await obtenerParametrosIA();
  return {
    habilitado: parametroActivo(params, P.HABILITAR_IA),
    nombreAsistente: String(valorParametro(params, P.NOMBRE_ASISTENTE) || 'LIA').trim() || 'LIA',
    regionVertex: String(valorParametro(params, P.REGION_VERTEX) || 'global').trim() || 'global',
    modeloDefecto: String(valorParametro(params, P.MODELO_DEFECTO) || 'gemini-3-flash-preview').trim(),
    modeloAvanzado: String(valorParametro(params, P.MODELO_AVANZADO) || 'gemini-3.1-pro-preview').trim(),
    rolesModeloAvanzado: listaParametro(params, P.ROLES_MODELO_AVANZADO),
    temperatura: numeroParametro(params, P.TEMPERATURA, { min: 0, max: 1, defecto: 0.2 }),
    limiteDiarioUsuario: Math.floor(numeroParametro(params, P.LIMITE_DIARIO_USUARIO, { min: 0, max: 10000, defecto: 40 })),
    presupuestoMensualUsd: numeroParametro(params, P.PRESUPUESTO_MENSUAL, { min: 0, max: 100000, defecto: 50 }),
    limiteFilasTool: Math.floor(numeroParametro(params, P.LIMITE_FILAS_TOOL, { min: 5, max: 200, defecto: 50 })),
    diasRetencion: Math.floor(numeroParametro(params, P.DIAS_RETENCION, { min: 7, max: 3650, defecto: 90 })),
    promptBase: String(valorParametro(params, P.PROMPT_BASE) || DEFAULTS_IA[P.PROMPT_BASE]).trim(),
    habilitarCorreos: parametroActivo(params, P.HABILITAR_CORREOS),
    alertaPresupuestoRoles: listaParametro(params, P.ALERTA_PRESUPUESTO),
    habilitarNavegacion: parametroActivo(params, P.HABILITAR_NAVEGACION),
    rolesRevisoresFichas: listaParametro(params, P.ROLES_REVISORES),
    habilitarSalud: parametroActivo(params, P.HABILITAR_SALUD),
    seudonimizarPersonas: parametroActivo(params, P.SEUDONIMIZAR_PERSONAS),
    habilitarAccionesAsistidas: parametroActivo(params, P.HABILITAR_ACCIONES),
    rolesAccionesAsistidas: listaParametro(params, P.ROLES_ACCIONES),
    habilitarPerfilApariencia: parametroActivo(params, P.HABILITAR_PERFIL),
    habilitarRag: parametroActivo(params, P.HABILITAR_RAG),
    paramsRaw: params,
  };
}

function puedeUsarModeloAvanzado(config, rol) {
  const buscado = normalizar(rol);
  if (!buscado) return false;
  return (config.rolesModeloAvanzado || []).some((r) => normalizar(r) === buscado);
}

function puedeAccionesAsistidas(config, rol) {
  if (!config || !config.habilitarAccionesAsistidas) return false;
  const buscado = normalizar(rol);
  if (!buscado) return false;
  return (config.rolesAccionesAsistidas || []).some((r) => normalizar(r) === buscado);
}

module.exports = {
  MODULO_IA,
  SECCION_IA,
  P,
  DEFAULTS_IA,
  obtenerParametrosIA,
  obtenerConfigEfectivaIA,
  puedeUsarModeloAvanzado,
  puedeAccionesAsistidas,
  rolEnParametro,
  listaParametro,
  parametroActivo,
};
