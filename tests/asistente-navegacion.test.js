// Navegación entre pestañas de Logy: solo direcciones del menú del rol. No usa base de datos.
const test = require('node:test');
const assert = require('node:assert/strict');
const { validarDestino, normalizarUrl } = require('../src/services/asistente/navegacion');
const { ejecutarHerramienta } = require('../src/services/asistente/orquestador');

const PANTALLAS = [
  { modulo: 'Nómina', etiqueta: 'Retiros', url: '/nomina?tab=retiros' },
  { modulo: 'SST', etiqueta: 'Análisis de Riesgo', url: '/sst?tab=docinicial&subtab=aro' },
];

test('normaliza direcciones internas y quita el usuario', () => {
  assert.equal(normalizarUrl('/nomina?tab=retiros&usuario=Sistema'), '/nomina?tab=retiros');
  for (const malo of ['https://otro.com/nomina', '//otro.com/x', 'javascript:alert(1)', '/\\otro.com', '', null]) {
    assert.equal(normalizarUrl(malo), null, String(malo));
  }
});

test('solo acepta pestañas del menú del rol', () => {
  assert.equal(validarDestino('/nomina?tab=retiros', PANTALLAS).etiqueta, 'Retiros');
  assert.equal(validarDestino('/nomina?tab=retiros&usuario=otro', PANTALLAS).etiqueta, 'Retiros');
  assert.equal(validarDestino('/nomina?tab=activos', PANTALLAS), null);
  assert.equal(validarDestino('/configuracion?tab=parametros', PANTALLAS), null);
});

test('abrir_pantalla avisa al navegador una sola vez y rechaza lo que no está en el menú', async () => {
  const pedidas = [];
  const registro = [];
  const datos = {
    herramientas: [], ctx: null, registrar: async (e) => registro.push(e.estado),
    navegacion: { pantallas: PANTALLAS, alNavegar: (d) => pedidas.push(d) },
  };
  const malo = await ejecutarHerramienta({ name: 'abrir_pantalla', args: { url: 'https://otro.com' } }, new Map(), new Set(), datos);
  assert.match(malo.error, /no está entre las pantallas/);
  const bueno = await ejecutarHerramienta({ name: 'abrir_pantalla', args: { url: '/nomina?tab=retiros' } }, new Map(), new Set(), datos);
  assert.equal(bueno.resultado.abriendo, 'Nómina › Retiros');
  const otra = await ejecutarHerramienta({ name: 'abrir_pantalla', args: { url: '/sst?tab=docinicial&subtab=aro' } }, new Map(), new Set(), datos);
  assert.match(otra.error, /Solo se abre una/);
  assert.deepEqual(pedidas, [{ url: '/nomina?tab=retiros', etiqueta: 'Nómina › Retiros' }]);
  assert.deepEqual(registro, ['denegado', 'ok']);
});

test('sin navegación habilitada, abrir_pantalla no es una herramienta permitida', async () => {
  const r = await ejecutarHerramienta({ name: 'abrir_pantalla', args: { url: '/nomina?tab=retiros' } }, new Map(), new Set(), { herramientas: [], ctx: null });
  assert.match(r.error, /no permitida/);
});
