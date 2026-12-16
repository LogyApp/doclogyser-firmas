'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { IDENTIDAD, POLITICAS, MAPA_PROCESOS } = require('../src/data/identidadCorporativa');
const { validarDatosNovedad, normalizarRolesVisibles, novedadVisibleParaRol } = require('../src/services/homeService');

test('identidadCorporativa contiene Misión, Visión 2030, 6 Valores, 3 Políticas y Mapa de Procesos GE-D-006 V02', () => {
  assert.match(IDENTIDAD.mision.texto, /cadena de abastecimiento/i);
  assert.match(IDENTIDAD.vision.texto, /2030/);
  assert.equal(IDENTIDAD.valores.length, 6);
  assert.deepEqual(
    IDENTIDAD.valores.map((v) => v.nombre),
    ['Solidaridad', 'Honestidad', 'Responsabilidad', 'Respeto', 'Comunicación', 'Mejora Continua']
  );

  assert.equal(POLITICAS.length, 3);
  assert.ok(POLITICAS.some((p) => p.codigo === 'GE-D-012' && p.version === 'Versión 04'));
  assert.ok(POLITICAS.some((p) => p.codigo === 'GE-D-013' && p.version === 'Versión 01'));

  assert.equal(MAPA_PROCESOS.codigo, 'GE-D-006');
  assert.equal(MAPA_PROCESOS.niveles.length, 3);
  const nombresProcesos = MAPA_PROCESOS.niveles.flatMap((n) => n.procesos.map((p) => p.nombre));
  assert.ok(nombresProcesos.includes('Gestión Estratégica'));
  assert.ok(nombresProcesos.includes('Gestión Comercial'));
  assert.ok(nombresProcesos.includes('Gestión de Operaciones'));
  assert.ok(nombresProcesos.includes('Gestión Tecnológica'));

  // Sin rutas locales quemadas en el archivo de datos
  const raw = fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'identidadCorporativa.js'), 'utf8');
  assert.doesNotMatch(raw, /C:\\Users|New implementacion/i);
});

test('validarDatosNovedad permite solo título + imagen/adjunto/detalle y bloquea javascript:', () => {
  assert.ok(validarDatosNovedad({ titulo: 'ab', resumen: 'algo' }).error);
  assert.ok(validarDatosNovedad({ titulo: 'Solo título sin nada más' }).error);
  assert.equal(validarDatosNovedad({ titulo: 'Comunicado en imagen' }, { tieneArchivo: true }).error, undefined);
  assert.ok(
    validarDatosNovedad({
      titulo: 'Título válido',
      resumen: 'Resumen válido',
      enlaceUrl: 'javascript:alert(1)',
    }).error
  );
  const ok = validarDatosNovedad({
    titulo: 'Nueva Política de Calidad',
    categoria: 'Comunicado',
    resumen: 'Se publicó la versión 04 de la Política de Calidad GE-D-012.',
    enlaceUrl: '/home?tab=politicas',
    fijada: true,
    rolesVisibles: ['Facturación', 'Sistema', 'Nomina'],
  });
  assert.equal(ok.error, undefined);
  assert.equal(ok.fijada, 1);
  assert.equal(ok.rolesVisibles, 'Facturación, Nomina');
});

test('visibilidad por roles en Home_Novedades: Todos por defecto y Sistema ve todo', () => {
  assert.equal(normalizarRolesVisibles(''), 'Todos');
  assert.equal(normalizarRolesVisibles('Sistema'), 'Todos');
  assert.equal(novedadVisibleParaRol('Todos', 'Lider'), true);
  assert.equal(novedadVisibleParaRol('Facturación, Nomina', 'Sistema'), true);
  assert.equal(novedadVisibleParaRol('Facturación, Nomina', 'facturacion'), true);
  assert.equal(novedadVisibleParaRol('Facturación, Nomina', 'Lider'), false);
});

test('migración del Home es idempotente y lleva Descripcion en Config_Parametros', () => {
  const sql = fs.readFileSync(
    path.join(__dirname, '..', 'migraciones', '2026-12-15_home_corporativo.sql'),
    'utf8'
  );
  assert.match(sql, /CREATE TABLE IF NOT EXISTS Home_Novedades/i);
  assert.match(sql, /Descripcion/i);
  assert.match(sql, /WHERE NOT EXISTS/i);
});
