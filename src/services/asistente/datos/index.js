// Catálogo de herramientas de datos (solo lectura) y cuáles se ofrecen a cada usuario.
// Una herramienta se ofrece solo si:
//   1. "Consultas de datos habilitadas" = SI en Config_Parametros (interruptor general), y
//   2. el rol del usuario tiene la sección de la herramienta en Maestro_Menu (misma autoridad
//      que la plataforma). El backend vuelve a validar el acceso al ejecutarla.
const config = require('../config');
const { poolSalud, poolSistema } = require('../db');
const { computarAccesoNomina } = require('../../accesoNomina');
const { computarAccesoFacturacion } = require('../../accesoFacturacion');
const { HERRAMIENTAS_NOMINA } = require('./nomina');
const { HERRAMIENTAS_FACTURACION } = require('./facturacion');
const { HERRAMIENTAS_SISTEMA, esSistema } = require('./sistema');

const VERIFICADORES = {
  nomina: (usuarioId, seccion) => computarAccesoNomina(usuarioId, seccion),
  facturacion: (usuarioId, seccion) => computarAccesoFacturacion(usuarioId, seccion),
};

// Se conserva cada herramienta tal cual (su ejecutar usa this.seccion) y se le agrega el módulo.
const conModulo = (h, modulo) => Object.assign(Object.create(Object.getPrototypeOf(h)), h, { modulo });
const CATALOGO = [
  ...HERRAMIENTAS_NOMINA.map((h) => conModulo(h, 'nomina')),
  ...HERRAMIENTAS_FACTURACION.map((h) => conModulo(h, 'facturacion')),
];

// Modo global (rol Sistema): consulta de cualquier tabla con SQL de solo lectura. Hacen falta el rol
// Sistema (leído de Maestro_Usuarios en cada petición), "Acceso global para Sistema" = SI y el
// usuario de MySQL ia_sistema configurado.
async function modoGlobal(rol) {
  if (!esSistema(rol)) return false;
  return config.esSi(await config.parametro('Sistema', 'Acceso global para Sistema')) && !!poolSistema();
}

async function herramientasDisponibles(usuarioId, rol) {
  if (!config.esSi(await config.parametro('Gobierno', 'Consultas de datos habilitadas'))) return [];
  if (await modoGlobal(rol)) return [...HERRAMIENTAS_SISTEMA];
  const disponibles = [];
  const cache = new Map();
  for (const h of CATALOGO) {
    const clave = `${h.modulo}|${h.seccion}`;
    if (h.requiereSalud && !(await saludHabilitada())) continue;
    if (!cache.has(clave)) cache.set(clave, !!(await VERIFICADORES[h.modulo](usuarioId, h.seccion)));
    if (cache.get(clave)) disponibles.push(h);
  }
  return disponibles;
}

// Salud (fase 5): hacen falta las DOS cosas: "Habilitar salud" = SI (decisión de Jurídica) y el
// usuario de MySQL ia_salud configurado. Sin cualquiera de las dos, las incapacidades salen reservadas.
async function saludHabilitada() {
  return config.esSi(await config.parametro('Datos', 'Habilitar salud')) && !!poolSalud();
}

async function contextoDatos(ia, seudonimos) {
  return {
    usuarioId: ia.usuarioId,
    rol: ia.rol,
    seudonimos,
    maxFilas: await config.numero('Limites', 'Filas por consulta'),
    maxFilasGlobal: await config.numero('Sistema', 'Filas por consulta global'),
    saludHabilitada: await saludHabilitada(),
    // Sistema en modo global ve nombres reales; los demás roles, alias.
    global: await modoGlobal(ia.rol),
  };
}

module.exports = { CATALOGO, herramientasDisponibles, contextoDatos, saludHabilitada, modoGlobal };
