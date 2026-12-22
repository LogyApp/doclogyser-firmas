'use strict';
// Operaciones de Asistencia y Novedades que Logy propone y el usuario confirma. Comprueba que cada
// tarjeta, al confirmarse, llama a la MISMA ruta y con los mismos campos que usa la pantalla, y que lo
// que la pantalla exige (adjuntos, rango de fechas, un trabajador por rango) se respeta.
// Sin base de datos ni servidor reales: permisos, tablas IA_* y rutas de la plataforma simulados.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const raiz = path.join(__dirname, '..');
require.cache[require.resolve(path.join(raiz, 'src/services/accesoNomina'))] = {
  exports: { computarAccesoNomina: async () => ({ sinFiltro: true, operacionesFiltro: [] }) },
};
require.cache[require.resolve(path.join(raiz, 'src/services/accesoFacturacion'))] = {
  exports: { computarAccesoFacturacion: async () => null },
};

// Config_Parametros (módulo asistente) simulado.
const parametros = {
  'Operaciones|Operaciones habilitadas': 'SI',
  'Operaciones|Minutos para confirmar': '10',
  'Operaciones|Permitir eliminar asistencia': 'SI',
};
const db = require('../src/services/asistente/db');
db.poolLectura = () => ({
  execute: async () => [Object.entries(parametros).map(([k, v]) => {
    const [Seccion, Concepto] = k.split('|');
    return { Seccion, Concepto, Parametro: v };
  })],
});
// config se carga después de simular la conexión (toma poolLectura al cargarse).
const config = require('../src/services/asistente/config');
function fijarParametro(clave, valor) { parametros[clave] = valor; config.limpiarCache(); }

// IA_Operaciones en memoria: guardar la propuesta y confirmarla.
const operaciones = [];
db.poolRegistro = () => ({
  execute: async (sql, p) => {
    if (sql.includes('INSERT INTO IA_Operaciones')) {
      operaciones.push({ id: operaciones.length + 1, tipo: p[3], parametros: p[4], resumen: p[5], estado: 'pendiente', conversacion_id: null });
      return [{ insertId: operaciones.length }];
    }
    if (sql.includes("SET estado = 'ejecutando'")) {
      const op = operaciones[p[0] - 1];
      if (!op || op.estado !== 'pendiente') return [{ affectedRows: 0 }];
      op.estado = 'ejecutando';
      return [{ affectedRows: 1 }];
    }
    if (sql.startsWith('SELECT')) return [[operaciones[p[0] - 1]].filter(Boolean)];
    return [{ affectedRows: 1 }];
  },
});

// Rutas de la plataforma simuladas. Se guardan las llamadas para revisar qué ejecuta cada tarjeta.
const llamadas = [];
const NOVEDADES = {
  ok: true,
  novedades: [
    { novedad: 'Ausentismo', prefijoNovedad: 'AUS', esRangoFechas: true },
    { novedad: 'Ausentismo Pendiente Incapacidad', prefijoNovedad: 'API', sinAdjunto: true },
    { novedad: 'Descanso', prefijoNovedad: 'DES' },
    { novedad: 'Vacaciones', prefijoNovedad: 'VAC', esRangoFechas: true, requiereSoporte: true, descripcionSoporte: 'formato de vacaciones' },
    { novedad: 'Incapacidad', prefijoNovedad: 'INC', esRangoFechas: true, esIncapacidad: true },
  ],
  incapacidades: [
    { novedad: 'Incapacidad Reconocida AFP (+180)', prefijoNovedad: 'AFP', sinAdjunto: true },
    { novedad: 'Incapacidad Por Enfermedad General', prefijoNovedad: 'INC' },
  ],
};
const REGISTROS = [
  { idAsistencia: 'A1', dia: '2026-12-10', operacion: 'OP', area: '51', novedad: 'Asistencia', nombre: 'TRABAJADOR PRUEBA', estado: 'Yellow', horaLlegada: '08:00' },
  { idAsistencia: 'A2', dia: '2026-12-10', operacion: 'OP', area: '51', novedad: 'Descanso', nombre: 'OTRO TRABAJADOR', estado: 'Yellow' },
  { idAsistencia: 'R1', dia: '2026-12-10', operacion: 'OP', area: '51', novedad: 'Retirado', nombre: 'TRABAJADOR PRUEBA', estado: 'Yellow' },
];
function respuesta(metodo, ruta) {
  if (metodo !== 'GET') return { ok: true };
  if (ruta === '/nomina/api/asistencia/novedades') return NOVEDADES;
  if (ruta === '/nomina/api/asistencia/areas') return { ok: true, areas: [{ id: 51, area: 'OPERATIVO' }, { id: 52, area: 'BODEGA' }] };
  if (ruta === '/nomina/api/asistencia/trabajadores') {
    return { ok: true, trabajadores: [{ identificacion: '123', nombreCompleto: 'TRABAJADOR PRUEBA' }, { identificacion: '456', nombreCompleto: 'OTRO TRABAJADOR' }] };
  }
  if (ruta === '/nomina/api/asistencia/registros') return { ok: true, registros: REGISTROS, total: REGISTROS.length };
  if (ruta === '/nomina/api/asistencia/diagnosticos') return { ok: true, diagnosticos: [{ cod: 'M545', descripcion: 'LUMBAGO NO ESPECIFICADO' }] };
  if (ruta === '/nomina/api/asistencia/control') return { ok: true, quincena: { nombre: 'Dic Q1', desde: '2026-12-01', hasta: '2026-12-15' }, operaciones: [] };
  if (ruta === '/nomina/api/asistencia/tickets-admin/77') return { ok: true, ticket: { ticket: '77', estado: 'En Proceso', operacion: 'OP', modulo: 'Asistencia', motivo: 'Corregir hora' } };
  if (ruta === '/nomina/api/asistencia/tickets-admin/78') return { ok: true, ticket: { ticket: '78', estado: 'Resuelto' } };
  return { ok: false, error: 'ruta no simulada' };
}
global.fetch = async (url, opciones = {}) => {
  const u = new URL(url);
  const metodo = opciones.method || 'GET';
  llamadas.push({ metodo, ruta: u.pathname, query: Object.fromEntries(u.searchParams), body: opciones.body ? JSON.parse(opciones.body) : undefined });
  const json = respuesta(metodo, u.pathname);
  return { ok: json.ok !== false, status: json.ok === false ? 400 : 200, json: async () => json };
};

const ops = require('../src/services/asistente/operaciones');
const herramienta = (n) => ops.HERRAMIENTAS_OPERACION.find((h) => h.declaracion.name === n);
const ctx = () => ({ usuarioId: 'Sistema', global: true, seudonimos: null, maxFilas: 50 });
const ultima = () => operaciones.at(-1);
const parametrosDe = (op) => JSON.parse(op.parametros);

// Propone y confirma; devuelve la llamada que llegó a la plataforma al confirmar.
async function proponerYConfirmar(nombre, args, c = ctx()) {
  const r = await herramienta(nombre).ejecutar(args, c);
  assert.equal(r.preparada, true);
  const desde = llamadas.length;
  const conf = await ops.confirmar({ id: r.id, ia: { usuarioId: c.usuarioId }, ip: null });
  assert.equal(conf.ok, true, conf.mensaje);
  const escrituras = llamadas.slice(desde).filter((l) => l.metodo !== 'GET');
  assert.equal(escrituras.length, 1, 'al confirmar se hace una sola escritura');
  return escrituras[0];
}

test('Asistencia: va a POST /diaria con los mismos campos que la pantalla', async () => {
  const w = await proponerYConfirmar('proponer_registrar_asistencia', {
    operacion: 'OP', area: '51', dia: '2026-12-10', hora_entrada: '10:30', hora_salida: '18:30', trabajadores: ['123'],
  });
  assert.equal(w.metodo, 'POST');
  assert.equal(w.ruta, '/nomina/api/asistencia/diaria');
  assert.deepEqual(
    { novedad: w.body.novedad, prefijo: w.body.prefijoNovedad, entrada: w.body.horaEntrada, ids: w.body.trabajadoresIds, apoyo: w.body.apoyoOtraOperacion },
    { novedad: 'Asistencia', prefijo: 'SI', entrada: '10:30', ids: ['123'], apoyo: 'NO' },
  );
});

test('Asistencia: otra novedad se rechaza y se indica la herramienta correcta', async () => {
  await assert.rejects(herramienta('proponer_registrar_asistencia').ejecutar({
    operacion: 'OP', area: '51', dia: '2026-12-14', novedad: 'Ausentismo', hora_entrada: '08:00', trabajadores: ['123'],
  }, ctx()), /proponer_registrar_novedad/);
});

test('Novedad de un día (sin adjunto): POST /novedad con trabajadoresIds y dia, buscando trabajadores como Novedad', async () => {
  const desde = llamadas.length;
  const w = await proponerYConfirmar('proponer_registrar_novedad', {
    operacion: 'OP', area: 'operativo', novedad: 'ausentismo pendiente incapacidad', trabajadores: ['123', '456'], dia_inicio: '2026-12-14',
  });
  assert.equal(w.ruta, '/nomina/api/asistencia/novedad');
  assert.equal(w.body.novedad, 'Ausentismo Pendiente Incapacidad');
  assert.equal(w.body.prefijoNovedad, 'API');
  assert.equal(w.body.area, '51');
  assert.deepEqual(w.body.trabajadoresIds, ['123', '456']);
  assert.equal(w.body.dia, '2026-12-14');
  const busqueda = llamadas.slice(desde).find((l) => l.ruta === '/nomina/api/asistencia/trabajadores');
  assert.equal(busqueda.query.tipoEvento, 'Novedad');
});

test('Novedad de un día: no acepta un rango', async () => {
  await assert.rejects(herramienta('proponer_registrar_novedad').ejecutar({
    operacion: 'OP', area: '51', novedad: 'Descanso', trabajadores: ['123'], dia_inicio: '2026-12-14', dia_fin: '2026-12-15',
  }, ctx()), /día por día/);
});

test('Novedad por rango: un trabajador de dia_inicio a dia_fin', async () => {
  const w = await proponerYConfirmar('proponer_registrar_novedad', {
    operacion: 'OP', area: '51', novedad: 'Ausentismo', trabajadores: ['123'], dia_inicio: '2026-12-10', dia_fin: '2026-12-12',
  });
  assert.equal(w.body.trabajadorIdentificacion, '123');
  assert.equal(w.body.diaInicio, '2026-12-10');
  assert.equal(w.body.diaFin, '2026-12-12');
  assert.equal(w.body.trabajadoresIds, undefined);
  assert.match(ultima().resumen, /3 días/);
  await assert.rejects(herramienta('proponer_registrar_novedad').ejecutar({
    operacion: 'OP', area: '51', novedad: 'Ausentismo', trabajadores: ['123', '456'], dia_inicio: '2026-12-10', dia_fin: '2026-12-12',
  }, ctx()), /de a un trabajador/);
  await assert.rejects(herramienta('proponer_registrar_novedad').ejecutar({
    operacion: 'OP', area: '51', novedad: 'Ausentismo', trabajadores: ['123'], dia_inicio: '2026-12-12', dia_fin: '2026-12-10',
  }, ctx()), /posterior/);
});

test('Novedades que exigen adjunto se rechazan (se hacen en la pantalla)', async () => {
  await assert.rejects(herramienta('proponer_registrar_novedad').ejecutar({
    operacion: 'OP', area: '51', novedad: 'Vacaciones', trabajadores: ['123'], dia_inicio: '2026-12-10', dia_fin: '2026-12-20',
  }, ctx()), /exige adjuntar el soporte/);
  await assert.rejects(herramienta('proponer_registrar_novedad').ejecutar({
    operacion: 'OP', area: '51', novedad: 'Incapacidad', trabajadores: ['123'], dia_inicio: '2026-12-10',
  }, ctx()), /tipo de incapacidad/);
  await assert.rejects(herramienta('proponer_registrar_novedad').ejecutar({
    operacion: 'OP', area: '51', novedad: 'Incapacidad', tipo_incapacidad: 'Incapacidad Por Enfermedad General', trabajadores: ['123'], dia_inicio: '2026-12-10',
  }, ctx()), /exige adjuntar el documento de incapacidad/);
});

test('Incapacidad sin adjunto (AFP) con diagnóstico del catálogo', async () => {
  const w = await proponerYConfirmar('proponer_registrar_novedad', {
    operacion: 'OP', area: '51', novedad: 'Incapacidad', tipo_incapacidad: 'incapacidad reconocida afp (+180)',
    trabajadores: ['123'], dia_inicio: '2026-12-10', dia_fin: '2026-12-11', cod_diagnostico: 'm545',
  });
  assert.equal(w.body.tipoIncapacidad, 'Incapacidad Reconocida AFP (+180)');
  assert.equal(w.body.codDiagnostico, 'M545');
  assert.equal(w.body.diagnostico, 'LUMBAGO NO ESPECIFICADO');
  // Sin perfil de salud no se manejan diagnósticos.
  await assert.rejects(herramienta('proponer_registrar_novedad').ejecutar({
    operacion: 'OP', area: '51', novedad: 'Incapacidad', tipo_incapacidad: 'Incapacidad Reconocida AFP (+180)',
    trabajadores: ['123'], dia_inicio: '2026-12-10', cod_diagnostico: 'M545',
  }, { ...ctx(), global: false, saludHabilitada: false }), /datos de salud/);
});

test('Editar: PUT /:id con solo lo que cambia', async () => {
  const w = await proponerYConfirmar('proponer_editar_asistencia', { idAsistencia: 'A1', dia: '2026-12-10', hora_entrada: '09:00', area: 'BODEGA' });
  assert.equal(w.metodo, 'PUT');
  assert.equal(w.ruta, '/nomina/api/asistencia/A1');
  assert.deepEqual(w.body, { horaEntrada: '09:00', area: '52' });
});

test('Editar Nuevo/Retirado/Traslado: solo el área, por PUT /:id/area', async () => {
  const w = await proponerYConfirmar('proponer_editar_asistencia', { idAsistencia: 'R1', dia: '2026-12-10', area: '52' });
  assert.equal(w.ruta, '/nomina/api/asistencia/R1/area');
  assert.deepEqual(w.body, { area: '52' });
  await assert.rejects(herramienta('proponer_editar_asistencia').ejecutar({ idAsistencia: 'R1', dia: '2026-12-10', hora_entrada: '08:00' }, ctx()),
    /registro automático/);
});

test('Eliminar: uno por DELETE, varios por eliminar-lote; tarjeta en rojo', async () => {
  const uno = await proponerYConfirmar('proponer_eliminar_asistencia', { registros: [{ idAsistencia: 'A1', dia: '2026-12-10' }] });
  assert.equal(uno.metodo, 'DELETE');
  assert.equal(uno.ruta, '/nomina/api/asistencia/A1');
  const tarjetas = [];
  const c = { ...ctx(), alProponer: (t) => tarjetas.push(t) };
  const varios = await proponerYConfirmar('proponer_eliminar_asistencia',
    { registros: [{ idAsistencia: 'A1', dia: '2026-12-10' }, { idAsistencia: 'A2', dia: '2026-12-10' }] }, c);
  assert.equal(varios.ruta, '/nomina/api/asistencia/eliminar-lote');
  assert.deepEqual(varios.body, { ids: ['A1', 'A2'] });
  assert.equal(tarjetas[0].peligro, true);
  await assert.rejects(herramienta('proponer_eliminar_asistencia').ejecutar({ registros: [{ idAsistencia: 'NOEXISTE', dia: '2026-12-10' }] }, ctx()),
    /No encontré el registro/);
});

test('Eliminar: con el interruptor en NO no se ofrece ni se puede preparar', async () => {
  fijarParametro('Operaciones|Permitir eliminar asistencia', 'NO');
  try {
    const nombres = (await ops.herramientasOperacion('Sistema')).map((h) => h.declaracion.name);
    assert.ok(!nombres.includes('proponer_eliminar_asistencia'));
    assert.ok(nombres.includes('proponer_registrar_novedad'));
    await assert.rejects(herramienta('proponer_eliminar_asistencia').ejecutar({ registros: [{ idAsistencia: 'A1', dia: '2026-12-10' }] }, ctx()),
      /desactivada/);
  } finally {
    fijarParametro('Operaciones|Permitir eliminar asistencia', 'SI');
  }
});

test('Nada se escribe hasta confirmar, y cada tarjeta se confirma una sola vez', async () => {
  const desde = llamadas.length;
  const r = await herramienta('proponer_registrar_asistencia').ejecutar({
    operacion: 'OP', area: '51', dia: '2026-12-11', hora_entrada: '08:00', trabajadores: ['123'],
  }, ctx());
  assert.equal(llamadas.slice(desde).filter((l) => l.metodo !== 'GET').length, 0);
  assert.equal((await ops.confirmar({ id: r.id, ia: { usuarioId: 'Sistema' } })).ok, true);
  const otra = await ops.confirmar({ id: r.id, ia: { usuarioId: 'Sistema' } });
  assert.equal(otra.ok, false);
  assert.equal(llamadas.slice(desde).filter((l) => l.metodo !== 'GET').length, 1);
});

test('Varias tarjetas en una respuesta (por ejemplo, un día cada una), con tope', async () => {
  const c = ctx();
  for (const dia of ['2026-12-10', '2026-12-11']) {
    const r = await herramienta('proponer_registrar_asistencia').ejecutar({ operacion: 'OP', area: '51', dia, hora_entrada: '08:00', trabajadores: ['123'] }, c);
    assert.equal(r.preparada, true);
  }
  c.operacionesPropuestas = 10;
  await assert.rejects(herramienta('proponer_registrar_asistencia').ejecutar({ operacion: 'OP', area: '51', dia: '2026-12-12', hora_entrada: '08:00', trabajadores: ['123'] }, c),
    /Ya hay 10/);
});

test('Cerrar ticket administrativo y acomodar la quincena', async () => {
  const cierre = await proponerYConfirmar('proponer_cerrar_ticket_asistencia', { ticket: '#77', estado: 'resuelto', observaciones: 'Hora corregida.' });
  assert.equal(cierre.ruta, '/nomina/api/asistencia/tickets-admin/77/cerrar');
  assert.deepEqual(cierre.body, { estado: 'Resuelto', observaciones: 'Hora corregida.' });
  await assert.rejects(herramienta('proponer_cerrar_ticket_asistencia').ejecutar({ ticket: '78', estado: 'Resuelto', observaciones: 'x' }, ctx()), /ya está/);
  await assert.rejects(herramienta('proponer_cerrar_ticket_asistencia').ejecutar({ ticket: '77', estado: 'Aprobado', observaciones: 'x' }, ctx()), /Resuelto o Rechazado/);

  const acomodo = await proponerYConfirmar('proponer_acomodar_quincena', { operacion: 'OP', trabajador: '123', fecha: '2026-12-10' });
  assert.equal(acomodo.ruta, '/nomina/api/asistencia/control/acomodar');
  assert.deepEqual(acomodo.body, { identificacion: '123', fecha: '2026-12-10' });
  const toda = await proponerYConfirmar('proponer_acomodar_quincena', { operacion: 'OP', fecha: '2026-12-10' });
  assert.deepEqual(toda.body, { operacion: 'OP', fecha: '2026-12-10' });
});
