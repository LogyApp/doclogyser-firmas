const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// Base de datos y auditoría simuladas: estas pruebas no tocan la base.
const rutaDb = path.resolve(__dirname, '../src/services/db.js');
const rutaAud = path.resolve(__dirname, '../src/services/auditoria.js');
const rutaTarea = path.resolve(__dirname, '../src/services/tareaProgramadaUnica.js');

const consultas = [];
let responder = () => [[]];
const fakePool = { query: async (sql, params) => { consultas.push({ sql, params }); return responder(sql, params); } };
const eventos = [];
const fakeAud = {
  contextoProceso: (n) => ({ proceso: n }),
  contexto: () => ({}),
  conTransaccion: async (fn) => fn(fakePool),
  editarFila: async (ctx, meta, fn) => { eventos.push(['EDITAR', meta.registroId, meta.motivo]); return fn(fakePool); },
  editarFilaEn: async (conn, ctx, meta, fn) => { eventos.push(['EDITAR', meta.registroId, meta.motivo]); return fn(conn); },
  eliminarFilaEn: async (conn, ctx, meta, fn) => { eventos.push(['ELIMINAR', meta.registroId, meta.motivo]); return fn(conn); },
  registrar: async (e, ctx, ev) => { eventos.push(['RESUMEN', ev.registroId, ev.cambios]); },
};
require.cache[rutaDb] = { id: rutaDb, filename: rutaDb, loaded: true, exports: fakePool };
require.cache[rutaAud] = { id: rutaAud, filename: rutaAud, loaded: true, exports: fakeAud };
require.cache[rutaTarea] = { id: rutaTarea, filename: rutaTarea, loaded: true, exports: { reclamarTareaDiaria: async () => true, terminarTareaDiaria: async () => {} } };

const placas = require('../src/services/placasDepuracion');

function reiniciar(fn) { consultas.length = 0; eventos.length = 0; responder = fn; }

test('nitParaPlaca descarta consumidor final, 0 y vacíos', () => {
  assert.equal(placas.nitParaPlaca(222222222222), null);
  assert.equal(placas.nitParaPlaca('222222222222'), null);
  assert.equal(placas.nitParaPlaca(0), null);
  assert.equal(placas.nitParaPlaca(''), null);
  assert.equal(placas.nitParaPlaca(null), null);
  assert.equal(placas.nitParaPlaca('900.123.456'), 900123456);
  assert.equal(placas.nitParaPlaca(1117500123), 1117500123);
});

// Escenario: una placa con consumidor final, una placa sin NIT que se completa y una que choca y se unifica
function escenario(sql, params) {
  if (/WHERE Nit = \?$/.test(sql.trim()) && /SELECT ID FROM Maestro_Placas/.test(sql)) return [[{ ID: 'cf1' }]];
  if (/WITH por_servicio/.test(sql)) return [[
    { id: 'p1', placa: 'ABC123', nit: 111, fuente: 'servicio' },
    { id: 'p2', placa: 'XYZ999', nit: 222, fuente: 'servicio' },
  ]];
  if (/SELECT COUNT\(\*\) AS n FROM Maestro_Placas WHERE UPPER/.test(sql)) return [[{ n: params[0] === 'XYZ999' ? 1 : 0 }]];
  if (/SELECT \* FROM Maestro_Placas WHERE ID = \? FOR UPDATE/.test(sql)) {
    return [[params[0] === 'p1'
      ? { ID: 'p1', Placa: 'ABC123', Nit: null, 'Cliente Credito': null }
      : { ID: 'p2', Placa: 'XYZ999', Nit: null, 'Cliente Credito': null, tipo_vehiculo: 'MOTO', empleado: null }]];
  }
  if (/AND Nit = \? AND ID <> \? ORDER BY/.test(sql)) {
    return [[params[0] === 'XYZ999' ? { ID: 'q2', Placa: 'XYZ999', Nit: 222, tipo_vehiculo: null, empleado: 'Ana' } : undefined].filter(Boolean)];
  }
  if (/UPDATE Dynamic_Servicios SET PL1 = \? WHERE PL1 = \?/.test(sql)) return [{ affectedRows: 4 }];
  if (/SELECT COUNT\(\*\) AS n FROM Dynamic_Servicios/.test(sql)) return [[{ n: 0 }]];
  return [{ affectedRows: 1 }];
}

test('simulación (seco): cuenta lo que haría sin escribir nada', async () => {
  reiniciar(escenario);
  const r = await placas.ejecutarDepuracionPlacas({ seco: true });
  assert.equal(r.consumidorFinalQuitados, 1);
  assert.equal(r.nitCompletados, 1);
  assert.equal(r.filasUnificadas, 1);
  assert.equal(eventos.length, 0);
  assert.ok(!consultas.some((c) => /^\s*(UPDATE|DELETE)/i.test(c.sql)), 'no debe haber UPDATE ni DELETE');
});

test('ejecución: completa NIT, unifica sin perder servicios y deja resumen en la auditoría', async () => {
  reiniciar(escenario);
  const r = await placas.ejecutarDepuracionPlacas();
  assert.equal(r.consumidorFinalQuitados, 1);
  assert.equal(r.nitCompletados, 1);
  assert.equal(r.filasUnificadas, 1);
  assert.equal(r.serviciosReasignados, 4);
  assert.equal(r.errores, 0);

  // Los servicios pasan a la fila que se conserva ANTES de borrar la que sobra
  const iMov = consultas.findIndex((c) => /UPDATE Dynamic_Servicios SET PL1/.test(c.sql));
  const iDel = consultas.findIndex((c) => /DELETE FROM Maestro_Placas/.test(c.sql));
  assert.ok(iMov >= 0 && iDel > iMov);
  assert.deepEqual(consultas[iMov].params, ['q2', 'p2']);
  assert.deepEqual(consultas[iDel].params, ['p2']);

  // La fila conservada hereda el tipo de vehículo que no tenía (y no pisa el empleado que sí tenía)
  const her = consultas.find((c) => /UPDATE Maestro_Placas SET `tipo_vehiculo`/.test(c.sql));
  assert.ok(her, 'debe heredar tipo_vehiculo');
  assert.deepEqual(her.params, ['MOTO', 'q2']);
  assert.ok(!/empleado/.test(her.sql));

  // NIT completado en la placa sin choque
  assert.ok(consultas.some((c) => /UPDATE Maestro_Placas SET Nit = \? WHERE ID = \?/.test(c.sql) && c.params[0] === 111 && c.params[1] === 'p1'));
  assert.ok(eventos.some((e) => e[0] === 'RESUMEN'));
});

test('ejecución: un choque del índice único se omite y no detiene el resto', async () => {
  reiniciar((sql, params) => {
    if (/SELECT ID FROM Maestro_Placas WHERE Nit = \?/.test(sql)) return [[]];
    if (/WITH por_servicio/.test(sql)) return [[{ id: 'p1', placa: 'AB C12', nit: 111, fuente: 'servicio' }, { id: 'p3', placa: 'DEF456', nit: 333, fuente: 'servicio' }]];
    if (/FOR UPDATE/.test(sql) && /WHERE ID = \?/.test(sql)) return [[{ ID: params[0], Placa: 'x', Nit: null, 'Cliente Credito': null }]];
    if (/AND Nit = \? AND ID <> \? ORDER BY/.test(sql)) return [[]];
    if (/UPDATE Maestro_Placas SET Nit = \?/.test(sql) && params[1] === 'p1') { const e = new Error('dup'); e.code = 'ER_DUP_ENTRY'; throw e; }
    if (/SELECT COUNT\(\*\) AS n FROM Dynamic_Servicios/.test(sql)) return [[{ n: 0 }]];
    return [{ affectedRows: 1 }];
  });
  const r = await placas.ejecutarDepuracionPlacas();
  assert.equal(r.omitidas, 1);
  assert.equal(r.nitCompletados, 1);
  assert.equal(r.errores, 0);
});

test('al guardar un servicio: completa el NIT de la placa de contado, nunca con consumidor final', async () => {
  reiniciar((sql) => {
    if (/FROM Dynamic_Servicios s/.test(sql)) return [[{ idPlaca: 'p1', nit: 111, nitPlaca: null, placa: 'ABC123', clienteCredito: null, tipoCliente: 'CONTADO' }]];
    if (/SELECT COUNT\(\*\)/.test(sql)) return [[{ n: 0 }]];
    return [{ affectedRows: 1 }];
  });
  assert.equal(await placas.completarNitPlacaDeServicio('S1'), true);

  reiniciar((sql) => (/FROM Dynamic_Servicios s/.test(sql)
    ? [[{ idPlaca: 'p1', nit: 222222222222, nitPlaca: null, placa: 'ABC123', clienteCredito: null, tipoCliente: 'CONTADO' }]]
    : [{ affectedRows: 1 }]));
  assert.equal(await placas.completarNitPlacaDeServicio('S1'), false);

  // Placa de crédito: no se toca
  reiniciar((sql) => (/FROM Dynamic_Servicios s/.test(sql)
    ? [[{ idPlaca: 'p1', nit: 111, nitPlaca: null, placa: 'ABC123', clienteCredito: 'ACME', tipoCliente: 'CREDITO' }]]
    : [{ affectedRows: 1 }]));
  assert.equal(await placas.completarNitPlacaDeServicio('S1'), false);

  // Ya existe esa placa con ese NIT: se deja para la depuración nocturna
  reiniciar((sql) => {
    if (/FROM Dynamic_Servicios s/.test(sql)) return [[{ idPlaca: 'p1', nit: 111, nitPlaca: 0, placa: 'ABC123', clienteCredito: null, tipoCliente: 'CONTADO' }]];
    if (/SELECT COUNT\(\*\)/.test(sql)) return [[{ n: 1 }]];
    return [{ affectedRows: 1 }];
  });
  assert.equal(await placas.completarNitPlacaDeServicio('S1'), false);
  assert.ok(!consultas.some((c) => /^\s*UPDATE/.test(c.sql)));
});

test('un error al completar el NIT nunca hace fallar el guardado del servicio', async () => {
  reiniciar(() => { throw new Error('caída de la base'); });
  assert.equal(await placas.completarNitPlacaDeServicio('S1'), false);
});
