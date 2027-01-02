const test = require('node:test');
const assert = require('node:assert/strict');
const { limpiarPlaca, placaValida } = require('../src/services/formatoPlaca');

test('limpia minúsculas, espacios y símbolos', () => {
  assert.equal(limpiarPlaca(' wgr-275 '), 'WGR275');
  assert.equal(limpiarPlaca('Tjy 946'), 'TJY946');
  assert.equal(limpiarPlaca(',WEQ283'), 'WEQ283');
  assert.equal(limpiarPlaca('BMD15q'), 'BMD15Q');
  assert.equal(limpiarPlaca(null), '');
});

test('solo acepta exactamente 6 caracteres y nunca recorta', () => {
  assert.equal(placaValida('WGR275'), true);
  assert.equal(placaValida('R54321'), true);
  for (const mala of ['PPM1267', 'KSP1', 'LLL685J', '', 'wgr275', 'WGR-27', 'ÑOR110']) assert.equal(placaValida(mala), false, mala);
  assert.equal(limpiarPlaca('PPM1267'), 'PPM1267');
});
