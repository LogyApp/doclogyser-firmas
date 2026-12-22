const { seccionesDelRol, normalizar } = require('../maestroMenu');

// Módulos que cubre el asistente en la primera versión (mismos nombres de Maestro_Menu.Modulo).
const MODULOS_ASISTENTE = ['nomina', 'sst', 'talenthub', 'facturacion', 'inventario', 'contabilidad'];
const MODULOS_SIEMPRE_VISIBLES = ['general'];

// Qué fichas puede ver un rol: misma autoridad que la plataforma (Maestro_Menu vía seccionesDelRol).
// Devuelve Map modulo -> Set(secciones normalizadas) | '*' (todo el módulo).
async function alcanceDelRol(rol, leerSecciones = seccionesDelRol) {
  const alcance = new Map(MODULOS_SIEMPRE_VISIBLES.map((m) => [m, '*']));
  for (const modulo of MODULOS_ASISTENTE) {
    const secciones = await leerSecciones(modulo, rol);
    if (secciones.length) alcance.set(modulo, new Set(secciones.map((s) => normalizar(s.seccion))));
  }
  return alcance;
}

function fichaVisible(ficha, alcance) {
  const permitido = alcance.get(ficha.modulo);
  if (!permitido) return false;
  if (permitido === '*' || !ficha.seccion) return true;
  return permitido.has(normalizar(ficha.seccion));
}

function modulosVisibles(alcance) {
  return [...alcance.keys()];
}

module.exports = { MODULOS_ASISTENTE, alcanceDelRol, fichaVisible, modulosVisibles };
