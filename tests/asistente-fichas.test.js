const test = require('node:test');
const assert = require('node:assert/strict');

// Solo lee archivos: no se conecta a ninguna base de datos.
const { leerFicha, archivosMd, CARPETA } = require('../local/asistente/cargar-fichas');

const MODULOS = ['general', 'nomina', 'sst', 'talenthub', 'facturacion', 'inventario', 'contabilidad'];
const TIPOS = ['modulo', 'pantalla', 'proceso', 'estado', 'error', 'regla', 'normativa'];
const AREAS = ['sistema', 'nomina', 'sst', 'talenthub', 'facturacion', 'inventario', 'contabilidad', 'juridica'];

const fichas = archivosMd(CARPETA).map((archivo) => ({ archivo, ficha: leerFicha(archivo) }));

test('hay fichas para todos los módulos de la primera versión', () => {
  const modulos = new Set(fichas.map(({ ficha }) => ficha.modulo));
  MODULOS.forEach((m) => assert.ok(modulos.has(m), `falta ficha del módulo ${m}`));
});

test('cada ficha tiene módulo, tipo y área revisora válidos', () => {
  fichas.forEach(({ archivo, ficha }) => {
    assert.ok(MODULOS.includes(ficha.modulo), `${archivo}: módulo ${ficha.modulo}`);
    assert.ok(TIPOS.includes(ficha.tipo), `${archivo}: tipo ${ficha.tipo}`);
    assert.ok(AREAS.includes(ficha.revisor_area), `${archivo}: revisor ${ficha.revisor_area}`);
  });
});

test('las claves no se repiten y coinciden con la carpeta del módulo', () => {
  const claves = fichas.map(({ ficha }) => ficha.clave);
  assert.equal(new Set(claves).size, claves.length);
  fichas.forEach(({ archivo, ficha }) => assert.ok(ficha.clave.startsWith(`${ficha.modulo}/`), archivo));
});

test('solo Jurídica o SST aprueban fichas de normativa', () => {
  fichas.filter(({ ficha }) => ficha.tipo === 'normativa')
    .forEach(({ archivo, ficha }) => assert.ok(['juridica', 'sst'].includes(ficha.revisor_area), archivo));
});

test('ninguna ficha contiene datos que parezcan personales (cédulas o correos)', () => {
  fichas.forEach(({ archivo, ficha }) => {
    assert.doesNotMatch(ficha.contenido, /\b\d{7,10}\b/, `${archivo}: posible cédula`);
    assert.doesNotMatch(ficha.contenido, /[\w.+-]+@[\w-]+\.[\w.]+/, `${archivo}: posible correo`);
  });
});
