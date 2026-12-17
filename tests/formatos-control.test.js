'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const fmt = require('../src/services/formatosPlantillas');
const control = require('../src/services/formatosControl');

const HTML = '<html><head><title>Prueba — LOG&SER</title></head><body><h1>Título del formato</h1><p>Yo, {{nombre}}, acepto.</p><p>Texto final</p></body></html>';

test('aplicarTextos devuelve el detalle antes → después de cada texto cambiado', () => {
  const segs = fmt.segmentosEditables(HTML);
  const titulo = segs.find((s) => s.texto === 'Título del formato');
  const r = fmt.aplicarTextos(HTML, [{ indice: titulo.indice, texto: 'Título nuevo' }]);
  assert.equal(r.aplicados, 1);
  assert.deepEqual(r.detalle, [{ antes: 'Título del formato', despues: 'Título nuevo' }]);
  assert.ok(r.html.includes('<h1>Título nuevo</h1>'));
});

test('aplicarTextos: borrar un texto completo lo quita con su etiqueta y su renglón', () => {
  const html = '<td class="t">\n  <div class="titulo">Título</div>\n  <div class="sub">Subtítulo</div>\n  <div class="det">Área: bodegas &bull; SST</div>\n</td>';
  const segs = fmt.segmentosEditables(html);
  const quitar = segs.filter((s) => s.texto !== 'Título').map((s) => ({ indice: s.indice, texto: '' }));
  const r = fmt.aplicarTextos(html, quitar);
  assert.equal(r.html, '<td class="t">\n  <div class="titulo">Título</div>\n</td>');
  assert.equal(r.aplicados, 2);
  assert.deepEqual(r.detalle.map((d) => d.despues), ['', '']);
});

test('aplicarTextos: en una celda de tabla solo se borra el texto, la celda se deja', () => {
  const html = '<table><tr><td>Nota</td><td>Otra</td></tr></table>';
  const seg = fmt.segmentosEditables(html).find((s) => s.texto === 'Nota');
  assert.equal(fmt.aplicarTextos(html, [{ indice: seg.indice, texto: '  ' }]).html, '<table><tr><td></td><td>Otra</td></tr></table>');
});

test('aplicarTextos: un texto con variables no se puede quitar completo', () => {
  const seg = fmt.segmentosEditables(HTML).find((s) => s.variables.length);
  assert.throws(() => fmt.aplicarTextos(HTML, [{ indice: seg.indice, texto: '' }]), /datos que se llenan solos/);
});

test('diferenciasTextos lista los textos quitados y agregados al cambiar el código', () => {
  const nuevo = HTML.replace('<p>Texto final</p>', '<p>Otro cierre</p><div>Texto final</div>');
  const d = fmt.diferenciasTextos(HTML, nuevo);
  assert.deepEqual(d.quitados, []);
  assert.deepEqual(d.agregados, ['Otro cierre']);
  const d2 = fmt.diferenciasTextos(HTML, HTML.replace('Texto final', 'Cierre'));
  assert.deepEqual(d2.quitados, ['Texto final']);
  assert.deepEqual(d2.agregados, ['Cierre']);
});

function acceso(extra = {}) {
  return {
    usuarioId: 'Calidad - 1', puedeEditar: true, puedeRevisar: false, puedeAprobar: false, mismaPersona: true, ...extra,
  };
}

test('accionesDe: revisar y aprobar según el estado y el rol', () => {
  const enRevision = { estado: 'En revisión', elaboro_usuario: 'Otro' };
  const enAprobacion = { estado: 'En aprobación', elaboro_usuario: 'Otro', reviso_usuario: 'Otro' };
  assert.equal(control.accionesDe(acceso({ puedeRevisar: true }), enRevision).revisar, true);
  assert.equal(control.accionesDe(acceso({ puedeRevisar: true }), enAprobacion).aprobar, false);
  assert.equal(control.accionesDe(acceso({ puedeAprobar: true }), enAprobacion).aprobar, true);
  assert.equal(control.accionesDe(acceso({ puedeAprobar: true }), enRevision).revisar, false);
});

test('accionesDe: con "misma persona" apagado, quien elaboró no revisa ni aprueba', () => {
  const propio = { estado: 'En revisión', elaboro_usuario: 'calidad - 1' };
  assert.equal(control.accionesDe(acceso({ puedeRevisar: true, mismaPersona: true }), propio).revisar, true);
  assert.equal(control.accionesDe(acceso({ puedeRevisar: true, mismaPersona: false }), propio).revisar, false);
  const revisadoPorMi = { estado: 'En aprobación', elaboro_usuario: 'Otro', reviso_usuario: 'Calidad - 1' };
  assert.equal(control.accionesDe(acceso({ puedeAprobar: true, mismaPersona: false }), revisadoPorMi).aprobar, false);
});

test('accionesDe: anular un pendiente propio o una versión registrada a mano', () => {
  assert.equal(control.accionesDe(acceso(), { estado: 'En revisión', elaboro_usuario: 'Calidad - 1' }).anular, true);
  assert.equal(control.accionesDe(acceso(), { estado: 'En revisión', elaboro_usuario: 'Otro' }).anular, false);
  assert.equal(control.accionesDe(acceso({ puedeAprobar: true }), { estado: 'En aprobación', elaboro_usuario: 'Otro' }).anular, true);
  assert.equal(control.accionesDe(acceso(), { estado: 'Registrada', elaboro_usuario: 'Otro' }).anular, true);
  assert.equal(control.accionesDe(acceso(), { estado: 'Aprobada', elaboro_usuario: 'Calidad - 1' }).anular, false);
});

test('siguienteVersion conserva los ceros a la izquierda', () => {
  assert.equal(fmt.siguienteVersion('03'), '04');
  assert.equal(fmt.siguienteVersion('1'), '2');
  assert.equal(fmt.siguienteVersion(''), '1');
});
