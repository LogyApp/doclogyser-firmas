'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'clave-de-prueba-super-larga-para-tests-12345';

const authEmp = require('../src/services/authEmpleadoService');
const { requerirSesionEmpleado } = require('../src/middleware/sesionEmpleado');

test('firmarTokenEmpleado y verificarTokenEmpleado validan firma y rechazan tokens alterados', () => {
  const token = authEmp.firmarTokenEmpleado(
    { identificacion: '1117517812', idVinculacion: 'V-123', sessionVersion: 2, usuarioErpId: 'William Wande - 901', debeCambiarClave: false },
    12
  );
  const payload = authEmp.verificarTokenEmpleado(token);
  assert.equal(payload.emp, '1117517812');
  assert.equal(payload.vinc, 'V-123');
  assert.equal(payload.sv, 2);
  assert.equal(payload.erp, 'William Wande - 901');
  assert.equal(authEmp.verificarTokenEmpleado(token + 'x'), null);
});

test('limpiarIdentificacion elimina puntos, espacios y caracteres inválidos', () => {
  assert.equal(authEmp.limpiarIdentificacion(' 1.117.517.812 '), '1117517812');
});

test('requerirSesionEmpleado bloquea sin sesión (401), exige cambio de clave (403) y sobrescribe idvinculacion manipulado', () => {
  const mw = requerirSesionEmpleado();

  let r401 = null;
  mw(
    { sesionEmpleado: null, query: { idvinculacion: 'OTRO' }, body: {} },
    { status: (c) => ({ json: (b) => { r401 = { c, b }; } }) },
    () => assert.fail('No debía pasar sin sesión')
  );
  assert.equal(r401.c, 401);

  let r403 = null;
  mw(
    { sesionEmpleado: { idVinculacion: 'V-1', debeCambiarClave: true }, query: {}, body: {} },
    { status: (c) => ({ json: (b) => { r403 = { c, b }; } }) },
    () => assert.fail('No debía pasar con cambio de clave pendiente')
  );
  assert.equal(r403.c, 403);
  assert.equal(r403.b.codigo, 'DEBE_CAMBIAR_CLAVE');

  let paso = false;
  const req = {
    sesionEmpleado: { idVinculacion: 'V-REAL', debeCambiarClave: false },
    query: { idvinculacion: 'V-AJENO' },
    body: { idVinculacion: 'V-AJENO' },
  };
  mw(req, {}, () => { paso = true; });
  assert.equal(paso, true);
  assert.equal(req.query.idvinculacion, 'V-REAL');
  assert.equal(req.body.idVinculacion, 'V-REAL');
});

test('migración del Portal Empleado es idempotente y no altera Maestro_Vinculación ni Maestro_Segmentación', () => {
  const sql = fs.readFileSync(
    path.join(__dirname, '..', 'migraciones', '2026-12-16_portal_empleado_autenticacion.sql'),
    'utf8'
  );
  assert.match(sql, /CREATE TABLE IF NOT EXISTS Auth_Empleados/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS Auth_Tokens_Recuperacion_Empleado/i);
  assert.doesNotMatch(sql, /ALTER TABLE\s+`?Maestro_/i);
});
