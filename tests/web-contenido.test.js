'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { SECCIONES, CAMPOS, TIPOS } = require('../src/data/webContenidoCampos');
const web = require('../src/services/webContenidoService');

test('catálogo web: claves y Sección + Concepto únicos, dentro de los límites de Config_Parametros', () => {
  const llaves = new Set();
  for (const s of SECCIONES) {
    assert.ok(s.seccion.length <= 50, `Sección larga: ${s.seccion}`);
    for (const c of s.campos) {
      const k = `${s.seccion}|${c.concepto}`.toLowerCase();
      assert.ok(!llaves.has(k), `Sección + Concepto repetido: ${k}`);
      llaves.add(k);
      assert.ok(c.concepto.length <= 150, `Concepto largo: ${c.concepto}`);
      assert.ok(TIPOS[c.tipo], `Tipo desconocido en ${c.clave}`);
      assert.ok(c.descripcion && c.descripcion.length <= 500, `Descripción vacía o de más de 500 en ${c.clave}`);
    }
  }
  assert.equal(llaves.size, CAMPOS.size);
});

test('catálogo web: cada valor por defecto pasa su propia validación', () => {
  for (const c of CAMPOS.values()) {
    const r = web.validarValor(c, c.defecto);
    assert.equal(r.error, undefined, `${c.clave}: ${r.error}`);
    assert.equal(r.valor, c.defecto, `${c.clave} cambia al validarse`);
  }
});

test('migración web: inserta exactamente las filas del catálogo, sin duplicar', () => {
  const sql = fs.readFileSync(path.join(__dirname, '../migraciones/2026-12-22_web_parametros.sql'), 'utf8');
  assert.equal((sql.match(/INSERT INTO Config_Parametros/g) || []).length, CAMPOS.size);
  assert.equal((sql.match(/WHERE NOT EXISTS/g) || []).length, CAMPOS.size);
  for (const c of CAMPOS.values()) {
    assert.ok(sql.includes(`'${c.concepto.replace(/'/g, "''")}'`), `Falta en la migración: ${c.concepto}`);
  }
});

test('validarParametroWeb: no toca filas de otros módulos', () => {
  const p = { modulo: 'nomina', seccion: 'Retiros', concepto: 'X', condicion: 'Lista', parametro: '<cualquier cosa>', descripcion: '' };
  assert.deepEqual(web.validarParametroWeb(p), p);
});

test('validarParametroWeb: corrige mayúsculas y tildes, pone el tipo y limpia el valor', () => {
  const r = web.validarParametroWeb({
    modulo: 'WEB', seccion: 'general', concepto: 'telefono principal', condicion: 'lo que sea',
    parametro: '  604  431 0093 ', descripcion: '',
  });
  assert.equal(r.modulo, 'web');
  assert.equal(r.seccion, 'General');
  assert.equal(r.concepto, 'Teléfono principal');
  assert.equal(r.condicion, 'Teléfono');
  assert.equal(r.parametro, '604 431 0093');
  assert.ok(r.descripcion.length > 0, 'pone la descripción del catálogo si llega vacía');
});

test('validarParametroWeb: rechaza datos que la web no conoce y valores inválidos', () => {
  const base = { modulo: 'web', condicion: 'Texto', descripcion: 'x' };
  assert.throws(() => web.validarParametroWeb({ ...base, seccion: 'General', concepto: 'Inventado', parametro: 'a' }), /solo se pueden usar/);
  assert.throws(() => web.validarParametroWeb({ ...base, seccion: 'General', concepto: 'Correo general (Gerencia)', parametro: 'a@b.com, c@d.com' }), /un solo correo/);
  assert.throws(() => web.validarParametroWeb({ ...base, seccion: 'General', concepto: 'Teléfono principal', parametro: '123' }), /7 números/);
  assert.throws(() => web.validarParametroWeb({ ...base, seccion: 'General', concepto: 'Enlace botón Soy empleado', parametro: 'http://logyser.com' }), /https:\/\//);
  assert.throws(() => web.validarParametroWeb({ ...base, seccion: 'General', concepto: 'Enlace botón Soy empleado', parametro: 'javascript:alert(1)' }), /https:\/\//);
  assert.throws(() => web.validarParametroWeb({ ...base, seccion: 'Sobre Logyser', concepto: 'Misión', parametro: 'Texto <b>con</b> etiquetas' }), /< o >/);
  assert.throws(() => web.validarParametroWeb({ ...base, seccion: 'Inicio', concepto: 'Cifra clientes', parametro: '2000000' }), /1\.000\.000/);
});

test('validarParametroWeb: vacío es válido (la web conserva su texto)', () => {
  const r = web.validarParametroWeb({ modulo: 'web', seccion: 'Contacto', concepto: 'Horario domingos y festivos', condicion: 'Texto', parametro: '   ', descripcion: 'x' });
  assert.equal(r.parametro, '');
});

test('armarPublico: solo envía datos del catálogo, válidos y no vacíos, con la clave de la web', () => {
  const datos = web.armarPublico([
    { Seccion: 'General', Concepto: 'Teléfono principal', Parametro: '604 000 0000' },
    { Seccion: 'Sobre Logyser', Concepto: 'Misión', Parametro: 'Línea 1\r\nLínea 2' },
    { Seccion: 'Inicio', Concepto: 'Cifra clientes', Parametro: '1.500' },
    { Seccion: 'Contacto', Concepto: 'Horario domingos y festivos', Parametro: '' },
    { Seccion: 'General', Concepto: 'Correo general (Gerencia)', Parametro: 'no-es-correo' },
    { Seccion: 'General', Concepto: 'Fila que no existe en la web', Parametro: 'x' },
  ]);
  assert.deepEqual(datos, {
    'contacto.telefono': '604 000 0000',
    'sobre.mision': 'Línea 1\nLínea 2',
    'cifras.clientes': '1500',
  });
});
