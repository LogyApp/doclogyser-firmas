'use strict';
// Acceso al chat por rol: lista de roles, y "Todos" / "*" para abrirlo a cualquier rol asignado.
const test = require('node:test');
const assert = require('node:assert/strict');

// Sustituye la base de datos por filas fijas de Config_Parametros (sin conexión real).
let filas = [];
const db = require('../src/services/asistente/db');
db.poolLectura = () => ({ execute: async () => [filas] });
const config = require('../src/services/asistente/config');

function conRoles(valor) {
  filas = [{ Seccion: 'Acceso', Concepto: 'Roles con acceso al asistente', Parametro: valor }];
  config.limpiarCache();
}

test('solo los roles listados usan el chat', async () => {
  conRoles('Sistema, Lider 1');
  assert.equal(await config.rolConAcceso('Sistema'), true);
  assert.equal(await config.rolConAcceso('lider 1'), true);
  assert.equal(await config.rolConAcceso('Coordinador'), false);
});

test('"Todos" abre el chat a cualquier rol asignado, sin distinguir mayúsculas', async () => {
  conRoles('todos');
  assert.equal(await config.rolConAcceso('Coordinador'), true);
  assert.equal(await config.rolConAcceso('Facturación'), true);
  conRoles('*');
  assert.equal(await config.rolConAcceso('AuxSst'), true);
});

test('sin rol asignado nunca hay acceso, ni con "Todos"', async () => {
  conRoles('Todos');
  assert.equal(await config.rolConAcceso(''), false);
  assert.equal(await config.rolConAcceso(null), false);
});
