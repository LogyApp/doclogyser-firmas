'use strict';

// ── Registro dinámico de herramientas IA filtradas por RBAC del usuario ──────

const { crearHerramientasHome } = require('./homeTools');
const { crearHerramientasConocimiento } = require('./conocimientoTools');
const { crearHerramientasFacturacion } = require('./facturacionTools');
const { crearHerramientasInventario } = require('./inventarioTools');
const { crearHerramientasTalenthub } = require('./talenthubTools');
const { crearHerramientasNomina } = require('./nominaTools');
const { crearHerramientasSst } = require('./sstTools');
const { crearHerramientasClouddocs } = require('./clouddocsTools');
const { crearHerramientasContabilidad } = require('./contabilidadTools');
const { crearHerramientasExtras } = require('./extrasTools');

function construirHerramientasParaUsuario({
  accesoIA,
  contextoModulos,
  limiteFilas = 50,
  habilitarNavegacion = true,
  habilitarRag = true,
  habilitarSalud = false,
  habilitarPerfilApariencia = true,
  permitirAccionesAsistidas = false,
  conversacionId = null,
  seudonimizador = null,
  accionesNavegacion = [],
  propuestasCreadas = [],
  cambiosUI = {},
}) {
  const todas = [
    ...crearHerramientasHome({ accesoIA, contextoModulos }),
    ...crearHerramientasConocimiento({
      contextoModulos,
      habilitarNavegacion,
      habilitarRag,
      accionesNavegacion,
    }),
    ...crearHerramientasFacturacion({
      usuarioId: accesoIA.usuarioId,
      accesoFacturacion: contextoModulos.facturacion,
      limiteFilas,
    }),
    ...crearHerramientasInventario({
      usuarioId: accesoIA.usuarioId,
      accesoInventario: contextoModulos.inventario,
      limiteFilas,
    }),
    ...crearHerramientasTalenthub({
      usuarioId: accesoIA.usuarioId,
      accesoTalenthub: contextoModulos.talenthub,
      limiteFilas,
      seudonimizador,
    }),
    ...crearHerramientasNomina({
      usuarioId: accesoIA.usuarioId,
      accesoNomina: contextoModulos.nomina,
      limiteFilas,
      habilitarSalud,
      seudonimizador,
    }),
    ...crearHerramientasSst({
      usuarioId: accesoIA.usuarioId,
      accesoSst: contextoModulos.sst,
      limiteFilas,
    }),
    ...crearHerramientasClouddocs({
      usuarioId: accesoIA.usuarioId,
      accesoClouddocs: contextoModulos.clouddocs,
      limiteFilas,
    }),
    ...crearHerramientasContabilidad({
      usuarioId: accesoIA.usuarioId,
      accesoContabilidad: contextoModulos.contabilidad,
      limiteFilas,
    }),
    ...crearHerramientasExtras({
      accesoIA,
      conversacionId,
      habilitarPerfilApariencia,
      permitirAccionesAsistidas,
      accesoNomina: contextoModulos.nomina,
      accesoFacturacion: contextoModulos.facturacion,
      propuestasCreadas,
      cambiosUI,
    }),
  ];

  const porNombre = new Map();
  const declarations = [];
  for (const tool of todas) {
    porNombre.set(tool.declaration.name, tool);
    declarations.push(tool.declaration);
  }

  return {
    declarations,
    porNombre,
    resumenDisponibles: todas.map((t) => ({
      nombre: t.declaration.name,
      modulo: t.modulo,
      descripcion: t.declaration.description,
    })),
  };
}

module.exports = { construirHerramientasParaUsuario };
