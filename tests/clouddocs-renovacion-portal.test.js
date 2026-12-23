const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');

const leer = (archivo) => fs.readFileSync(path.join(__dirname, '..', archivo), 'utf8');
const base = 'https://ejemplo.test';
const id = '12345678-1234-1234-1234-123456789012';
const otro = '87654321-1234-1234-1234-123456789012';
const aspirante = 'abc123def456';
let filas = [], habilitados = [], consultas = [], sstRegistros = [];
const pool = {
  async execute(sql, params) {
    consultas.push({ sql, params });
    if (sql.includes('SELECT 1 FROM Dynamic_renovacion_docs_detalle')) return [filas.length ? [{ '1': 1 }] : []];
    if (sql.includes('SELECT d.id_renovacion')) return [filas];
    if (sql.includes('AS token_firma')) return [sstRegistros];
    if (sql.includes('FROM Dynamic_hv_aspirante')) return [[{ id_aspirante: aspirante, primer_nombre: 'María', identificacion: '123', estado_proceso: 'contratado' }]];
    if (sql.includes('FROM Maestro_Vinculación')) return [[{ 'Operación': 'Norte', Cargo: 'Cargo' }]];
    if (sql.includes('FROM Dynamic_hv_documentos') || sql.includes('FROM Maestro_docTrabajador')) return [[]];
    throw new Error(`Consulta inesperada: ${sql}`);
  },
};
const docSst = {
  DOCS: [{ clave: 'ARO', nombre: 'ARO', accion: 'Leer y firmar' }, { clave: 'EVIN', nombre: 'EVIN', accion: 'Responder y firmar' }],
  enlacesPortal: async () => habilitados,
  enlaceRenovacion: async (_req, clave, idRegistro) => idRegistro ? `${base}/${clave.toLowerCase()}/firmar?t=${idRegistro}&desde=portal` : '',
};
const original = Module._load;
Module._load = function (request, parent, isMain) {
  if (parent && parent.filename.endsWith('renovacionDocs.js')) {
    if (request === './db') return pool;
    if (request === './docSstPortal') return docSst;
    if (request === './configClouddocsGeneral' || request === './docsSeleccion') return {};
  }
  if (parent && parent.filename.endsWith('docSstPortal.js')) {
    if (request === './db') return pool;
    if (request === './aro' || request === './evin' || request === './inge' || request === './pesv' ||
      request === './compromisoSst' || request === './configSst' || request === './firmaUsuario') return {};
  }
  if (parent && parent.filename.endsWith('firmaUnica.js')) {
    if (request === './db') return pool;
    if (request === './formulariosSeleccion') return { obtenerPreguntas: async () => [] };
    if (request === './formatosItalcol') return { CAMPOS_DILIGENCIAR: {} };
    if (request === './plantilla') return {};
    if (request === './storage') return { obtenerFirmaBase64Reciente: async () => null };
    if (request === './docsSeleccion') return { obtenerDocsFirmaParaOperacion: async () => [
      { id: 33, nombre: 'Contrato', prefijo: 'CT' }, { id: 34, nombre: 'Otro', prefijo: 'OT' },
    ] };
    if (request === './manualFunciones') return {};
    if (request === './renovacionDocs') return { documentosPortal: async () => filas, pendientesSeleccion: async () => new Set() };
    if (request === './seleccionFirmas') return { obtenerPartesDocumento: async () => [], motivoBloqueoFirma: () => null };
  }
  return original.call(this, request, parent, isMain);
};
let renovacion, sst, portal, firma;
try {
  renovacion = require('../src/services/renovacionDocs');
  sst = require('../src/services/docSstPortal');
  portal = require('../src/services/vistaRenovacionPortal');
  firma = require('../src/services/firmaUnica');
} finally { Module._load = original; }

function fila(idRenovacion, origen, documento, estado = 'Pendiente', idRegistro = null) {
  return { id_renovacion: idRenovacion, renovacion_nombre: 'Auditoría', origen, documento, nombre_documento: documento,
    estado, id_registro_sst: idRegistro };
}

test('el enlace identifica la renovación, valida el identificador y conserva el enlace general separado', () => {
  assert.equal(renovacion.modoRenovacion(id), id);
  assert.equal(renovacion.modoRenovacion('1'), '1');
  assert.equal(renovacion.modoRenovacion('otro'), '');
  assert.equal(renovacion.modoRenovacion([id]), '');
  assert.equal(renovacion.urlPortalRenovacion(aspirante, id, base), `${base}/seleccion/portal/${aspirante}?renovacion=${id}`);
  assert.equal(renovacion.urlSiguienteRenovacion(aspirante, id), `/seleccion/portal/${aspirante}/renovacion-siguiente?renovacion=${id}`);
});

test('el portal solo obtiene los documentos de ese trabajador y de la renovación compartida', async () => {
  filas = [fila(id, 'Seleccion', '33'), fila(id, 'SST', 'ARO', 'Firmado', 'token')];
  consultas = [];
  assert.deepEqual(await renovacion.documentosPortal(aspirante, id), filas);
  assert.match(consultas[0].sql, /d\.id_aspirante = \? AND d\.estado <> 'Quitado' AND d\.id_renovacion = \?/);
  assert.deepEqual(consultas[0].params, [aspirante, id]);
  assert.deepEqual(await renovacion.documentosPortal(aspirante, 'invalido'), []);
  assert.equal(await renovacion.tieneRenovacion(aspirante), true);
  assert.match(consultas.at(-1).sql, /estado <> 'Quitado'/);
  filas = [];
  assert.equal(await renovacion.tieneRenovacion(aspirante), false);
});

test('los enlaces antiguos agrupan solo renovaciones con pendientes y, al terminar, conservan la última', async () => {
  filas = [fila(otro, 'Seleccion', '33', 'Firmado'), fila(id, 'SST', 'ARO')];
  consultas = [];
  assert.deepEqual(await renovacion.documentosPortal(aspirante, '1'), [filas[1]]);
  assert.deepEqual(consultas[0].params, [aspirante]);
  filas = [fila(otro, 'Seleccion', '33', 'Firmado'), fila(id, 'SST', 'ARO', 'Firmado')];
  assert.deepEqual(await renovacion.documentosPortal(aspirante, '1'), [filas[0]]);
});

test('el recorrido agrega SST habilitados sin duplicar los de la renovación y usa su registro exacto', async () => {
  filas = [fila(id, 'SST', 'ARO', 'Pendiente', 'registro-aro')];
  habilitados = [{ clave: 'ARO', nombre: 'ARO', enlace: 'ultimo-incorrecto', firmado: false },
    { clave: 'EVIN', nombre: 'EVIN', enlace: 'evin-pendiente', firmado: false }];
  const docs = await renovacion.documentosSstPortal(aspirante, filas, {});
  assert.equal(docs.length, 2);
  assert.equal(docs[0].enlace, `${base}/aro/firmar?t=registro-aro&desde=portal`);
  assert.equal(docs[1].enlace, 'evin-pendiente');
  habilitados = [{ clave: 'EVIN', nombre: 'EVIN', firmado: true }];
  assert.equal((await renovacion.documentosSstPortal(aspirante, filas, {})).length, 1);
});

test('el enlace SST de renovación requiere el registro y el aspirante y conserva el token para la firma', async () => {
  sstRegistros = [{ id: 'registro-aro', token_firma: 'token-aleatorio' }];
  consultas = [];
  const req = { protocol: 'https', get: () => 'ejemplo.test', query: {} };
  assert.equal(await sst.enlaceRenovacion(req, 'ARO', 'registro-aro', aspirante),
    `${base}/aro/firmar?t=token-aleatorio&desde=portal`);
  assert.match(consultas[0].sql, /id_aro = \? AND id_aspirante = \? AND url_doc IS NULL/);
  assert.deepEqual(consultas[0].params, ['registro-aro', aspirante]);
  assert.equal(await sst.enlaceRenovacion(req, 'ARO', null, aspirante), '');
  assert.equal(sst.conRenovacion(`${base}/aro/firmar?t=token&desde=portal`, id),
    `${base}/aro/firmar?t=token&desde=portal&renovacion=${id}`);
});

test('la vista dedicada muestra un solo botón y no contiene soporte ni hoja de vida; los SST siguen al firmar', () => {
  const siguiente = renovacion.urlSiguienteRenovacion(aspirante, id);
  const html = portal.generarHtmlRenovacionPortal({ nombre: 'María', renovacion: 'Auditoría',
    seleccion: [{ nombre: 'Contrato', firmado: false }], sst: [{ nombre: 'ARO', firmado: true }], siguiente });
  assert.match(html, /Firmar mis documentos/);
  assert.match(html, /1 de 2 firmados/);
  assert.match(html, /Contrat[o]/);
  assert.match(html, /ARO/);
  assert.match(html, /renovacion-siguiente\?renovacion=/);
  assert.doesNotMatch(html, /Documentos de Soporte|Hoja de Vida|type="file"/);
  assert.equal((html.match(/class="accion"/g) || []).length, 1);
});

test('el script de SST vuelve al recorrido y avanza automáticamente solo en renovación', () => {
  function preparar(renovacionActiva) {
    let alCambiar;
    const panel = { style: {}, innerHTML: '', hijos: [], querySelector: () => null,
      appendChild(el) { this.hijos.push(el); } };
    const contexto = {
      window: { VOLVER_PORTAL: '/seleccion/portal/abc/renovacion-siguiente?renovacion=1', RENOVACION_PORTAL: renovacionActiva, location: {} },
      document: { getElementById: (id) => id === 'panelExito' ? panel : null, createElement: () => ({ style: {} }) },
      MutationObserver: class { constructor(fn) { alCambiar = fn; } observe() {} },
      getComputedStyle: () => ({ display: 'block' }),
      setTimeout: (fn) => { contexto.tiempo = fn; },
    };
    vm.runInNewContext(leer('public/js/volver-portal.js'), contexto);
    return { contexto, panel, alCambiar };
  }
  const con = preparar(true);
  assert.match(con.panel.hijos[0].textContent, /Continuar con mi renovación/);
  con.contexto.tiempo();
  assert.equal(con.contexto.window.location.href, '/seleccion/portal/abc/renovacion-siguiente?renovacion=1');
  const sin = preparar(false);
  assert.match(sin.panel.hijos[0].textContent, /Volver a mi portal/);
  assert.equal(sin.contexto.tiempo, undefined);
});

test('la firma única solo ofrece la selección vinculada a la renovación y excluye documentos ya firmados', async () => {
  filas = [fila(id, 'Seleccion', '33'), fila(id, 'SST', 'ARO')];
  const datos = await firma.obtenerPasos(aspirante, { renovacion: id, todos: true });
  assert.deepEqual(datos.pasos.map((p) => p.idConfigDoc), [33]);
  assert.deepEqual(datos.documentos.map((d) => d.id), [33]);
  filas = [fila(id, 'Seleccion', '33', 'Firmado'), fila(id, 'Seleccion', '34')];
  const siguiente = await firma.obtenerPasos(aspirante, { renovacion: id });
  assert.deepEqual(siguiente.pasos.map((p) => p.idConfigDoc), [34]);
  assert.equal(siguiente.documentos[0].estado, 'firmado');
  const general = await firma.obtenerPasos(aspirante);
  assert.deepEqual(general.pasos.map((p) => p.idConfigDoc), [33, 34]);
});

test('Express registra el recorrido desde el inicio y el enlace antiguo lleva al portal dedicado y a Selección o SST', async () => {
  let tiene = true;
  const rutaRenovacion = {
    ...renovacion, conciliar: async () => 0, tieneRenovacion: async () => tiene,
    documentosPortal: async () => filas, documentosSstPortal: async () => habilitados, pendientesSeleccion: async () => new Set(),
  };
  const carga = Module._load;
  let router;
  Module._load = function (request, parent, isMain) {
    if (parent && parent.filename.endsWith('seleccion.js')) {
      if (request === '@google-cloud/storage') return { Storage: class { bucket() { return {}; } } };
      if (request === 'google-auth-library') return {};
      if (request === '../services/db') return pool;
      if (request === '../services/renovacionDocs') return rutaRenovacion;
      if (request === '../services/docSstPortal') return { conRenovacion: sst.conRenovacion, enlacesPortal: async () => [] };
      if (request === '../services/vistaRenovacionPortal') return portal;
      if (request === '../services/docsSeleccion') return { obtenerDocsSeleccion: async () => ({ aspirante: [] }) };
      if (request === '../services/seleccionFirmas') return { obtenerDocsFirmaParaOperacion: async () => [] };
      if (request === '../middleware/seguridad') return { opcionesSubida: () => ({}) };
      if (request === '../middleware/sesion') return { requerirSesion: () => (_req, _res, next) => next() };
      if (request.startsWith('../services/')) return {};
    }
    return carga.call(this, request, parent, isMain);
  };
  try { router = require('../src/routes/seleccion'); } finally { Module._load = carga; }
  assert.ok(router.stack.some((capa) => capa.route && capa.route.path === '/portal/:uuid/renovacion-siguiente'));
  const express = require('express');
  const app = express();
  app.use('/seleccion', router);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const url = `http://127.0.0.1:${server.address().port}/seleccion`;
  const get = (ruta) => fetch(`${url}${ruta}`, { redirect: 'manual' });
  try {
    filas = [fila(id, 'Seleccion', '33')]; habilitados = [];
    const antiguo = await get(`/portal/${aspirante}`);
    assert.equal(antiguo.status, 302);
    assert.equal(antiguo.headers.get('location'), `/seleccion/portal/${aspirante}?renovacion=1`);
    const pagina = await get(`/portal/${aspirante}?renovacion=1`);
    assert.equal(pagina.status, 200);
    assert.match(await pagina.text(), /Firmar mis documentos/);
    const siguiente = await get(`/portal/${aspirante}/renovacion-siguiente?renovacion=1`);
    assert.equal(siguiente.status, 302);
    assert.equal(siguiente.headers.get('location'), `/seleccion/firma-unica/${aspirante}?renovacion=1`);
    const sinQuery = await get(`/portal/${aspirante}/renovacion-siguiente`);
    assert.equal(sinQuery.status, 302);
    assert.equal(sinQuery.headers.get('location'), `/seleccion/firma-unica/${aspirante}?renovacion=1`);
    filas = [fila(id, 'Seleccion', '33', 'Firmado')];
    habilitados = [{ clave: 'ARO', firmado: false, enlace: `${base}/aro/firmar?t=token&desde=portal` }];
    const aSst = await get(`/portal/${aspirante}/renovacion-siguiente?renovacion=${id}`);
    assert.equal(aSst.status, 302);
    assert.equal(aSst.headers.get('location'), `${base}/aro/firmar?t=token&desde=portal&renovacion=${id}`);
    habilitados = [];
    const terminado = await get(`/portal/${aspirante}/renovacion-siguiente?renovacion=${id}`);
    assert.equal(terminado.status, 302);
    assert.equal(terminado.headers.get('location'), `/seleccion/portal/${aspirante}?renovacion=${id}`);
    tiene = false;
    const general = await get(`/portal/${aspirante}?portal=general`);
    assert.equal(general.status, 200);
    assert.match(await general.text(), /Portal Aspirante/);
  } finally { await new Promise((resolve, reject) => server.close((err) => err ? reject(err) : resolve())); }
});
