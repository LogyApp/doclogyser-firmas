'use strict';

// ── Control de acceso RBAC del Agente IA ────────────────────────────────────
// Fuente única de verdad: Maestro_Menu + computarAcceso<Modulo> existentes.
// Nunca duplica listas de roles en código.

const pool = require('./db');
const { seccionesDelRol, menuDelRol, normalizar } = require('./maestroMenu');
const { computarAccesoFacturacion } = require('./accesoFacturacion');
const { computarAccesoInventario } = require('./accesoInventario');
const { computarAccesoTalenthub } = require('./accesoTalenthub');
const { computarAccesoNomina } = require('./accesoNomina');
const { computarAccesoSst } = require('./accesoSst');
const { computarAccesoCloudDocs } = require('./clouddocsAccess');
const { computarAccesoContabilidad } = require('./accesoContabilidad');
const { MODULO_IA } = require('./iaConfig');

/**
 * Calcula si el usuario tiene acceso al módulo IA (Maestro_Menu Modulo='ia')
 * y qué secciones puede ver ('Asistente', 'Consumo').
 */
async function computarAccesoIA(usuarioId) {
  if (!usuarioId) return null;

  const [uRows] = await pool.execute(
    'SELECT ID, Nombre, Rol, Cargo, Regional, Dispositivo, `Operación`, Email FROM Maestro_Usuarios WHERE ID = ? LIMIT 1',
    [usuarioId]
  );
  if (!uRows.length) return null;

  const u = uRows[0];
  const rol = (u.Rol || '').trim();
  const menuRows = await seccionesDelRol(MODULO_IA, rol);
  if (!menuRows.length) return null;

  const secciones = menuRows.map((r) => r.seccion);
  const tieneSeccion = (sec) => menuRows.some((r) => normalizar(r.seccion) === normalizar(sec));

  return {
    usuarioId: u.ID,
    usuarioNombre: u.Nombre || u.ID,
    rol,
    cargo: (u.Cargo || '').trim(),
    regional: (u.Regional || '').trim(),
    dispositivo: (u.Dispositivo || '').trim(),
    operacion: (u['Operación'] || '').trim(),
    email: (u.Email || '').trim(),
    secciones,
    puedeUsarAsistente: tieneSeccion('Asistente'),
    puedeVerConsumo: tieneSeccion('Consumo'),
    puedeGestionarFichas: tieneSeccion('Fichas'),
  };
}

/**
 * Resuelve los permisos efectivos del usuario en los módulos ERP soportados por el agente.
 * Cada módulo usa su propio `computarAcceso*` oficial para garantizar el mismo alcance
 * territorial (nacional / regional / operación) y restricción de categorías que la app.
 */
async function resolverContextoModulosUsuario(usuarioId, rol = '') {
  const [facturacion, inventario, talenthub, nomina, sst, clouddocs, contabilidad, menuUsuario] = await Promise.all([
    computarAccesoFacturacion(usuarioId).catch(() => null),
    computarAccesoInventario(usuarioId).catch(() => null),
    computarAccesoTalenthub(usuarioId).catch(() => null),
    computarAccesoNomina(usuarioId).catch(() => null),
    computarAccesoSst(usuarioId).catch(() => null),
    computarAccesoCloudDocs(pool, usuarioId).catch(() => null),
    computarAccesoContabilidad(usuarioId).catch(() => null),
    rol ? menuDelRol(rol).catch(() => []) : Promise.resolve([]),
  ]);

  const modulosActivos = ['home'];
  if (facturacion) modulosActivos.push('facturacion');
  if (inventario) modulosActivos.push('inventario');
  if (talenthub) modulosActivos.push('talenthub');
  if (nomina) modulosActivos.push('nomina');
  if (sst) modulosActivos.push('sst');
  if (clouddocs) modulosActivos.push('clouddocs');
  if (contabilidad) modulosActivos.push('contabilidad');

  const modulosVisiblesFichas = new Set(['general', 'home']);
  modulosActivos.forEach((m) => modulosVisiblesFichas.add(normalizar(m)));
  (menuUsuario || []).forEach((g) => {
    if (g && g.modulo) modulosVisiblesFichas.add(normalizar(g.modulo));
  });

  return {
    modulosActivos,
    modulosVisiblesFichas: [...modulosVisiblesFichas],
    menuUsuario: menuUsuario || [],
    facturacion,
    inventario,
    talenthub,
    nomina,
    sst,
    clouddocs,
    contabilidad,
  };
}

module.exports = {
  computarAccesoIA,
  resolverContextoModulosUsuario,
};
