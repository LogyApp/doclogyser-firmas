// Fase 5: datos de salud (incapacidades y diagnósticos) contra la base LOCAL de Docker.
// Si la base local no está encendida, las pruebas se omiten. "Habilitar salud" se enciende solo
// durante la prueba y se deja como estaba al terminar.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env.asistente.local') });
const local = ['127.0.0.1', 'localhost'].includes(process.env.DB_HOST) && process.env.IA_SALUD_PASSWORD;

const db = require('../src/services/asistente/db');
const config = require('../src/services/asistente/config');
const { Seudonimos } = require('../src/services/asistente/seudonimos');
const { HERRAMIENTAS_NOMINA } = require('../src/services/asistente/datos/nomina');
const { herramientasDisponibles, contextoDatos } = require('../src/services/asistente/datos');
const bitacora = require('../src/services/asistente/bitacora');

const herramienta = (n) => HERRAMIENTAS_NOMINA.find((h) => h.declaracion.name === n);

let disponible = false;
let raiz = null; // root SOLO de la base local de Docker
let DIA = null;
let saludOriginal = 'NO';

async function fijarSalud(valor) {
  await raiz.query("UPDATE Config_Parametros SET Parametro = ? WHERE Modulo = 'asistente' AND Seccion = 'Datos' AND Concepto = 'Habilitar salud'", [valor]);
  config.limpiarCache();
}
const ctxDe = async (usuarioId) => contextoDatos({ usuarioId, rol: 'Lider' }, new Seudonimos(`salud-${usuarioId}`));

test.before(async () => {
  if (!local) return;
  try {
    raiz = require('mysql2/promise').createPool({
      host: process.env.DB_HOST, port: Number(process.env.DB_PORT), database: process.env.DB_NAME,
      user: 'root', password: process.env.LOCAL_MYSQL_ROOT_PASSWORD,
    });
    const [[f]] = await raiz.query("SELECT DATE_FORMAT(`Día`, '%Y-%m-%d') AS dia FROM Dynamic_Asistencia WHERE IdAsistencia = 'AS-L-3'");
    DIA = f.dia;
    const [[p]] = await raiz.query("SELECT Parametro FROM Config_Parametros WHERE Modulo = 'asistente' AND Seccion = 'Datos' AND Concepto = 'Habilitar salud'");
    saludOriginal = p ? p.Parametro : 'NO';
    disponible = true;
  } catch { disponible = false; }
});
test.after(async () => {
  if (raiz) { await fijarSalud(saludOriginal); await raiz.end(); }
  await db.cerrar();
  try { await require('../src/services/db').end(); } catch { /* pool de la plataforma */ }
});

test('MySQL: ia_lectura no lee diagnósticos; ia_salud lee el diagnóstico pero no nombres, cédulas, soportes ni escribe', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  await assert.rejects(db.poolLectura().query('SELECT Diagnostico FROM Dynamic_Asistencia LIMIT 1'), /denied/i);
  const [filas] = await db.poolSalud().query("SELECT `Cod Diagnostico`, Diagnostico FROM Dynamic_Asistencia WHERE IdAsistencia = 'AS-L-3'");
  assert.equal(filas[0]['Cod Diagnostico'], 'J00');
  for (const sql of [
    'SELECT Nombre FROM Dynamic_Asistencia LIMIT 1',
    'SELECT `Cédula` FROM Dynamic_Asistencia LIMIT 1',
    'SELECT `Url Incapacidad` FROM Dynamic_Asistencia LIMIT 1',
    'SELECT * FROM Dynamic_Asistencia LIMIT 1',
    'SELECT Trabajador FROM `Maestro_Vinculación` LIMIT 1',
    "UPDATE Dynamic_Asistencia SET Diagnostico = 'x' WHERE IdAsistencia = 'AS-L-3'",
    "DELETE FROM Dynamic_Asistencia WHERE IdAsistencia = 'AS-L-3'",
  ]) {
    await assert.rejects(db.poolSalud().query(sql), /denied/i, sql);
  }
});

test('con salud en NO: la incapacidad sale reservada, sin diagnóstico, y no se ofrece incapacidades_vigentes', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  await fijarSalud('NO');
  const ctx = await ctxDe('prueba.lider');
  assert.equal(ctx.saludHabilitada, false);
  const nombres = (await herramientasDisponibles('prueba.lider')).map((h) => h.declaracion.name);
  assert.ok(!nombres.includes('incapacidades_vigentes'));
  const r = await herramienta('asistencia_novedades').ejecutar({ desde: DIA }, ctx);
  const texto = JSON.stringify(r);
  assert.ok(texto.includes('Novedad reservada'));
  assert.ok(!/incapacidad|J00|Diagnóstico ficticio|datos_salud/i.test(texto));
  await assert.rejects(herramienta('incapacidades_vigentes').ejecutar({ fecha: DIA }, ctx), /no está habilitada/);
});

test('con salud en SI: tipo, fechas y diagnóstico, con alias y sin nombre, cédula ni soporte', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  await fijarSalud('SI');
  const ctx = await ctxDe('prueba.lider');
  assert.equal(ctx.saludHabilitada, true);
  const nombres = (await herramientasDisponibles('prueba.lider')).map((h) => h.declaracion.name);
  assert.ok(nombres.includes('incapacidades_vigentes'));

  // En producción cada día de incapacidad es una fila de Dynamic_Asistencia (no hay `Fecha Final`).
  const r = await herramienta('incapacidades_vigentes').ejecutar({ fecha: DIA }, ctx);
  assert.equal(r.total, 1);
  assert.equal(r.datos_salud, true);
  const [inc] = r.incapacidades;
  assert.match(inc.persona, /^PERSONA_[0-9A-F]{6}$/);
  assert.equal(inc.tipo, 'Incapacidad general');
  assert.equal(inc.desde, DIA);
  assert.deepEqual(inc.diagnostico, { codigo: 'J00', descripcion: 'Diagnóstico ficticio' });
  const texto = JSON.stringify(r);
  assert.ok(!/Carlos|900000003|ejemplo\.local|inc\.pdf/i.test(texto));

  const n = await herramienta('asistencia_novedades').ejecutar({ desde: DIA }, ctx);
  const fila = n.novedades.find((x) => x.novedad === 'Incapacidad general');
  assert.ok(fila && fila.diagnostico.codigo === 'J00');
  assert.ok(n.novedades.filter((x) => x !== fila).every((x) => !('diagnostico' in x)));
});

test('con salud en SI: un líder no ve incapacidades de otra operación', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  await fijarSalud('SI');
  const ctx = await ctxDe('prueba.lider2'); // SUR 1: la incapacidad ficticia es de NORTE 1
  const r = await herramienta('incapacidades_vigentes').ejecutar({ fecha: DIA }, ctx);
  assert.equal(r.total, 0);
  await assert.rejects(herramienta('incapacidades_vigentes').ejecutar({ fecha: DIA, operacion: 'OPERACION NORTE 1' }, ctx), /no está entre/);
});

test('sin el usuario ia_salud configurado, la salud queda bloqueada aunque el interruptor esté en SI', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  await fijarSalud('SI');
  const guardada = process.env.IA_SALUD_PASSWORD;
  delete process.env.IA_SALUD_PASSWORD;
  try {
    await db.cerrar();
    const ctx = await ctxDe('prueba.lider');
    assert.equal(ctx.saludHabilitada, false);
    const nombres = (await herramientasDisponibles('prueba.lider')).map((h) => h.declaracion.name);
    assert.ok(!nombres.includes('incapacidades_vigentes'));
  } finally {
    process.env.IA_SALUD_PASSWORD = guardada;
  }
});

test('bitácora: marca las consultas que devolvieron datos de salud', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const marca = `salud-${Date.now()}`;
  const base = { usuarioId: 'prueba.lider', rol: 'Lider', conversacionId: null, argumentos: { fecha: marca } };
  await bitacora.registrar({ ...base, herramienta: 'incapacidades_vigentes', resultado: { datos_salud: true, incapacidades: [{}] }, estado: 'ok' });
  await bitacora.registrar({ ...base, herramienta: 'asistencia_resumen', resultado: { operaciones: [] }, estado: 'ok' });
  const [filas] = await raiz.query(
    "SELECT herramienta, salud, personas FROM IA_Bitacora WHERE JSON_UNQUOTE(JSON_EXTRACT(argumentos, '$.fecha')) = ? ORDER BY id", [marca]
  );
  assert.deepEqual(filas.map((f) => [f.herramienta, f.salud, f.personas]), [['incapacidades_vigentes', 1, 1], ['asistencia_resumen', 0, 0]]);
  await raiz.query("DELETE FROM IA_Bitacora WHERE JSON_UNQUOTE(JSON_EXTRACT(argumentos, '$.fecha')) = ?", [marca]);
});
