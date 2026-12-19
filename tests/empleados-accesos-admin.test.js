'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const pool = require('../src/services/db');
const auditoria = require('../src/services/auditoria');
const authService = require('../src/services/authService');
const authEmp = require('../src/services/authEmpleadoService');
const empleadosAccesosAdmin = require('../src/services/empleadosAccesosAdmin');
const accesoConfig = require('../src/services/accesoConfiguracion');

test('estaBloqueadoAhora distingue bloqueos futuros y vencidos en hora Colombia', () => {
  assert.equal(empleadosAccesosAdmin.estaBloqueadoAhora(null), false);
  assert.equal(empleadosAccesosAdmin.estaBloqueadoAhora('2020-01-01 00:00:00'), false);
  assert.equal(empleadosAccesosAdmin.estaBloqueadoAhora('2099-01-01 00:00:00'), true);
});

test('reiniciarClave reinicia Auth_Empleados para empleados puros y exige Sistema si comparte clave ERP', async () => {
  const origBuscarVinc = authEmp.buscarVinculacionActiva;
  const origBuscarErp = authService.buscarCuentaPorIdentificador;
  const origReiniciarErp = authService.reiniciarClavePorAdmin;
  const origConTx = auditoria.conTransaccion;
  const origRegistrar = auditoria.registrar;

  const ejecutados = [];
  const auditorias = [];
  auditoria.conTransaccion = async (fn) => fn({
    execute: async (sql, params) => { ejecutados.push({ sql, params }); return [{ affectedRows: 1 }]; },
  });
  auditoria.registrar = async (_conn, _ctx, ev) => { auditorias.push(ev); return true; };

  try {
    // 1. Empleado sin cuenta ERP -> un rol delegado (Talento Humano) puede reiniciar su clave
    authEmp.buscarVinculacionActiva = async (id) => ({ identificacion: id, nombre: 'JUAN PEREZ', estado: 'Activo' });
    authService.buscarCuentaPorIdentificador = async () => null;

    const r1 = await empleadosAccesosAdmin.reiniciarClave('1035000999', {
      usuarioId: 'TH - 101', usuarioNombre: 'TH', rol: 'Talento Humano', ip: '127.0.0.1',
    });
    assert.equal(r1.compartidaErp, false);
    assert.ok(ejecutados.some((e) => e.sql.includes('INSERT INTO Auth_Empleados') && e.params[0] === '1035000999'));
    assert.equal(auditorias.length, 1);
    assert.equal(auditorias[0].tabla, 'Auth_Empleados');

    // 2. Empleado con cuenta ERP activa -> rol Talento Humano recibe 403
    authService.buscarCuentaPorIdentificador = async () => ({ id: 'Juan Perez - 304', activo: true });
    await assert.rejects(
      () => empleadosAccesosAdmin.reiniciarClave('1035000999', {
        usuarioId: 'TH - 101', usuarioNombre: 'TH', rol: 'Talento Humano', ip: '127.0.0.1',
      }),
      /Solo el rol Sistema/
    );

    // 3. Empleado con cuenta ERP activa -> rol Sistema delega a authService.reiniciarClavePorAdmin
    let llamadoErp = null;
    authService.reiniciarClavePorAdmin = async (uid) => { llamadoErp = uid; return { ok: true }; };
    const r3 = await empleadosAccesosAdmin.reiniciarClave('1035000999', {
      usuarioId: 'Sistema', usuarioNombre: 'Sistema', rol: 'Sistema', ip: '127.0.0.1',
    });
    assert.equal(r3.compartidaErp, true);
    assert.equal(llamadoErp, 'Juan Perez - 304');
  } finally {
    authEmp.buscarVinculacionActiva = origBuscarVinc;
    authService.buscarCuentaPorIdentificador = origBuscarErp;
    authService.reiniciarClavePorAdmin = origReiniciarErp;
    auditoria.conTransaccion = origConTx;
    auditoria.registrar = origRegistrar;
  }
});

test('cambiarEstado bloquea cuentas compartidas con ERP y actualiza Auth_Empleados en empleados puros', async () => {
  const origBuscarVinc = authEmp.buscarVinculacionActiva;
  const origBuscarErp = authService.buscarCuentaPorIdentificador;
  const origConTx = auditoria.conTransaccion;
  const origRegistrar = auditoria.registrar;

  const ejecutados = [];
  auditoria.conTransaccion = async (fn) => fn({
    execute: async (sql, params) => {
      ejecutados.push({ sql, params });
      if (sql.startsWith('SELECT activo')) return [[{ activo: 1 }]];
      return [{ affectedRows: 1 }];
    },
  });
  auditoria.registrar = async () => true;

  try {
    authEmp.buscarVinculacionActiva = async (id) => ({ identificacion: id, nombre: 'ANA GOMEZ', estado: 'Activo' });
    authService.buscarCuentaPorIdentificador = async () => ({ id: 'Ana Gomez - 101', activo: true });
    await assert.rejects(
      () => empleadosAccesosAdmin.cambiarEstado('1035111222', false, { usuarioId: 'Sistema', rol: 'Sistema' }),
      /Usuarios ERP/
    );

    authService.buscarCuentaPorIdentificador = async () => null;
    const r = await empleadosAccesosAdmin.cambiarEstado('1035111222', false, {
      usuarioId: 'TH - 101', usuarioNombre: 'TH', rol: 'Talento Humano',
    });
    assert.equal(r.activo, false);
    assert.ok(ejecutados.some((e) => e.sql.includes('INSERT INTO Auth_Empleados') && e.params[1] === 0));
  } finally {
    authEmp.buscarVinculacionActiva = origBuscarVinc;
    authService.buscarCuentaPorIdentificador = origBuscarErp;
    auditoria.conTransaccion = origConTx;
    auditoria.registrar = origRegistrar;
  }
});

test('puedeGestionarPortalEmpleado siempre permite Sistema y respeta Config_Parametros', async () => {
  const origExecute = pool.execute;
  try {
    pool.execute = async () => [[{
      Seccion: 'Accesos',
      Concepto: accesoConfig.CONCEPTO_PORTAL_EMPLEADO,
      Parametro: 'Sistema, Talento Humano, Nómina',
    }]];
    assert.equal(await accesoConfig.puedeGestionarPortalEmpleado('Sistema'), true);
    assert.equal(await accesoConfig.puedeGestionarPortalEmpleado('talento humano'), true);
    assert.equal(await accesoConfig.puedeGestionarPortalEmpleado('Nomina'), true);
    assert.equal(await accesoConfig.puedeGestionarPortalEmpleado('Auxiliar'), false);
  } finally {
    pool.execute = origExecute;
  }
});

test('rutas y vista de Portal Empleado están protegidas y completas', () => {
  const rutas = fs.readFileSync(path.join(__dirname, '../src/routes/configuracion.js'), 'utf8');
  for (const r of [
    "router.get('/api/accesos/empleados', requerirGestionPortalEmpleado",
    "router.post('/api/accesos/empleados/reiniciar-clave', requerirGestionPortalEmpleado",
    "router.post('/api/accesos/empleados/desbloquear', requerirGestionPortalEmpleado",
    "router.post('/api/accesos/empleados/estado', requerirGestionPortalEmpleado",
  ]) {
    assert.ok(rutas.includes(r), `Falta ruta protegida: ${r}`);
  }
  const html = fs.readFileSync(path.join(__dirname, '../src/views/configuracion/index.html'), 'utf8');
  assert.ok(html.includes('subpanelAccesosEmp'));
  assert.ok(html.includes('cargarAccesosEmpleados'));
  assert.ok(html.includes('reiniciarClaveEmpleado'));
  assert.ok(html.includes('desbloquearEmpleado'));
  assert.ok(html.includes('toggleEstadoEmpleado'));
});
