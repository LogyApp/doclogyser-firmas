// Modo global de Logy (rol Sistema): validación de SQL y a quién se le ofrece. No usa base de datos.
const test = require('node:test');
const assert = require('node:assert/strict');
const { validarSql, esSistema, HERRAMIENTAS_SISTEMA } = require('../src/services/asistente/datos/sistema');

test('acepta consultas de lectura, incluidas funciones de texto y nombres entre comillas', () => {
  for (const sql of [
    'SELECT COUNT(*) FROM Dynamic_Asistencia',
    'WITH x AS (SELECT 1 a) SELECT * FROM x;',
    "SELECT REPLACE(Nombre, 'a', 'b'), INSERT(Nombre, 1, 2, 'x') FROM `Maestro_Vinculación`",
    "SELECT * FROM t WHERE c = '; DROP TABLE x'",
    'SELECT `Lock`, `Set` FROM t',
  ]) assert.doesNotThrow(() => validarSql(sql), sql);
});

test('rechaza todo lo que no sea una sola lectura', () => {
  for (const sql of [
    'DELETE FROM t', 'UPDATE t SET a = 1', '/* x */ UPDATE t SET a = 1', 'SELECT 1; DROP TABLE t',
    'select * from t -- ;\n; drop table t', 'SELECT * FROM t INTO OUTFILE "/tmp/x"', 'SELECT 1 INTO @a',
    'SELECT SLEEP(10)', 'SELECT BENCHMARK(1, 1)', 'SELECT * FROM mysql.user', 'SELECT * FROM `mysql`.`user`',
    'SELECT * FROM t FOR UPDATE', 'SELECT @@version', 'SELECT LOAD_FILE("/etc/passwd")', '', 'x'.repeat(7000),
  ]) assert.throws(() => validarSql(sql), undefined, sql);
});

test('solo el rol Sistema (sin importar mayúsculas ni tildes)', () => {
  assert.equal(esSistema('Sistema'), true);
  assert.equal(esSistema(' SISTEMA '), true);
  assert.equal(esSistema('Lider'), false);
  assert.equal(esSistema(''), false);
});

test('las herramientas globales vuelven a exigir el rol Sistema al ejecutarse', async () => {
  for (const h of HERRAMIENTAS_SISTEMA) {
    await assert.rejects(h.ejecutar({ sql: 'SELECT 1' }, { rol: 'Lider' }), /solo para el usuario Sistema/);
    await assert.rejects(h.ejecutar({ sql: 'SELECT 1' }, null), /solo para el usuario Sistema/);
  }
});
