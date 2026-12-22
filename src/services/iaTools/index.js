'use strict';

// ── Registro dinámico de herramientas IA filtradas por RBAC del usuario ──────

const { crearHerramientasHome } = require('./homeTools');
const { crearHerramientasFacturacion } = require('./facturacionTools');
const { crearHerramientasInventario } = require('./inventarioTools');
const { crearHerramientasTalenthub } = require('./talenthubTools');

function construirHerramientasParaUsuario({ accesoIA, contextoModulos, limiteFilas = 50 }) {
  const todas = [
    ...crearHerramientasHome({ accesoIA, contextoModulos }),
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
