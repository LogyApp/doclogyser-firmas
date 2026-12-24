const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');

const archivoJs = path.join(__dirname, '../public/js/clouddocs-renovacion.js');
const js = fs.readFileSync(archivoJs, 'utf8');
const html = fs.readFileSync(path.join(__dirname, '../src/views/clouddocs/index.html'), 'utf8');

function renovacion(id, nombre, trabajadoresBusqueda = []) {
  return { id_renovacion: id, nombre, usuarioNombre: 'Creador', trabajadores: 2, trabajadores_pendientes: 1,
    documentos: 4, firmados: 2, trabajadoresBusqueda };
}

function preparar(datos = [], detalle = {}) {
  const elementos = new Map();
  const elemento = (id) => {
    if (!elementos.has(id)) elementos.set(id, { value: '', innerHTML: '', style: {}, textContent: '', classList: { toggle() {} } });
    return elementos.get(id);
  };
  elemento('rn-det-estado').value = 'pendiente';
  const peticiones = [];
  const context = {
    document: { getElementById: elemento },
    URLSearchParams, CONFIG: { usuarioId: 'admin' }, activeTab: 'renovacion',
    CargaSuave: { tieneDatos: (tbody) => tbody.innerHTML.includes('<td><strong>'), tabla: (_id, tarea) => tarea() },
    fetch: async (url) => {
      peticiones.push(url);
      const respuesta = url.includes('/api/renovacion?') ? datos : detalle;
      return { ok: true, json: async () => respuesta };
    },
  };
  vm.createContext(context);
  vm.runInContext(js, context);
  return { context, elemento, peticiones };
}

function buscar(datos, valor) {
  datos.elemento('rn-buscar').value = valor;
  datos.context.rnPintarLista();
  return datos.elemento('rn-tbody').innerHTML;
}

test('el buscador agrupa por renovación y encuentra nombre o documento sin distinguir mayúsculas ni tildes', async () => {
  const datos = preparar([
    renovacion('uno', 'Auditoría inicial', [
      { identificacion: '12345678', trabajador: 'María José Pérez' },
      { identificacion: '987654', trabajador: 'Otro Trabajador' },
    ]),
    renovacion('dos', 'Seguimiento', [{ identificacion: '12345678', trabajador: 'María José Pérez' }]),
    renovacion('tres', 'Otra renovación', [{ identificacion: '777777', trabajador: 'Persona Distinta' }]),
  ]);
  await datos.context.rnCargarLista();
  for (const texto of ['maria', 'MARÍA', 'JOSE PEREZ', 'PÉREZ MARÍA', '123456', 'MARIA 12345678']) {
    const tabla = buscar(datos, texto);
    assert.match(tabla, /Auditoría inicial/);
    assert.match(tabla, /Seguimiento/);
    assert.doesNotMatch(tabla, /Otra renovación/);
    assert.equal((tabla.match(/<tr /g) || []).length, 2);
    assert.equal(datos.elemento('cd-tab-badge').textContent, '2 Registros');
  }
  assert.match(buscar(datos, '987654'), /Otro Trabajador · CC 987654/);
  assert.match(buscar(datos, 'auditoria'), /Auditoría inicial/);
  assert.match(buscar(datos, 'creador'), /Otra renovación/);
  assert.match(buscar(datos, 'ausente'), /Ninguna renovación coincide/);
  assert.doesNotMatch(buscar(datos, '12345678'), /Persona Distinta/);
  assert.equal(datos.peticiones.length, 1);
});

test('el detalle de una coincidencia busca al trabajador entre pendientes y completos, sin arrastrar filtros a otras renovaciones', async () => {
  const detalle = {
    renovacion: { nombre: 'Auditoría', fecha_creacion: '2026-12-23' },
    trabajadores: [
      { identificacion: '12345678', trabajador: 'María Pérez', operacion: 'Norte', cargo: 'Cargo', total: 1, firmados: 1, docs: [] },
      { identificacion: '777', trabajador: 'Otro', operacion: 'Sur', cargo: 'Otro', total: 1, firmados: 0, docs: [] },
    ],
  };
  const datos = preparar([renovacion('uno', 'Auditoría', [{ identificacion: '12345678', trabajador: 'María Pérez' }]),
    renovacion('dos', 'Otra')], detalle);
  await datos.context.rnCargarLista();
  buscar(datos, '12345678');
  await datos.context.rnAbrirDetalle('uno');
  assert.equal(datos.elemento('rn-det-buscar').value, '12345678');
  assert.equal(datos.elemento('rn-det-estado').value, '');
  assert.match(datos.elemento('rn-det-tbody').innerHTML, /María Pérez/);
  assert.doesNotMatch(datos.elemento('rn-det-tbody').innerHTML, /Otro/);

  datos.context.rnVolverLista();
  await datos.context.rnAbrirDetalle('dos');
  assert.equal(datos.elemento('rn-det-buscar').value, '');
  assert.equal(datos.elemento('rn-det-estado').value, 'pendiente');
  assert.match(datos.elemento('rn-det-tbody').innerHTML, /Otro/);
  assert.doesNotMatch(datos.elemento('rn-det-tbody').innerHTML, /María Pérez/);
});

test('el buscador mantiene el filtro por nombre de renovación y no falla con respuestas antiguas', async () => {
  const datos = preparar([{ id_renovacion: 'uno', nombre: 'Renovación anterior', usuarioNombre: 'Creador' }]);
  await datos.context.rnCargarLista();
  assert.match(buscar(datos, 'RENOVACIÓN'), /Renovación anterior/);
  assert.match(buscar(datos, 'creador'), /Renovación anterior/);
  assert.match(buscar(datos, '123'), /Ninguna renovación coincide/);
  assert.match(html, /id="rn-buscar"[^>]+placeholder="[^"]*trabajador o cédula/);
  assert.match(html, /clouddocs-renovacion\.js\?v=\d+/);
});

test('permite encontrar documentos sin nombre y conserva filas mientras se recarga el listado', async () => {
  const datos = preparar([renovacion('uno', 'Renovación', [{ identificacion: '123456', trabajador: '' }])]);
  await datos.context.rnCargarLista();
  assert.match(buscar(datos, '123'), /Sin nombre · CC 123456/);
  let liberar;
  datos.context.fetch = () => new Promise((resolve) => { liberar = resolve; });
  const carga = datos.context.rnCargarLista();
  assert.match(datos.elemento('rn-tbody').innerHTML, /Sin nombre · CC 123456/);
  liberar({ ok: true, json: async () => [] });
  await carga;
  assert.match(datos.elemento('rn-tbody').innerHTML, /Aún no hay renovaciones/);
});

let filas = [], trabajadores = [], usuarios = [], consultas = [];
const pool = {
  async execute(sql, params) {
    consultas.push({ sql, params });
    if (sql.includes('COUNT(DISTINCT d.identificacion)')) return [filas];
    if (sql.includes('SELECT DISTINCT d.id_renovacion')) return [trabajadores];
    throw new Error(`Consulta inesperada: ${sql}`);
  },
  async query(sql) {
    assert.match(sql, /SELECT ID, Nombre FROM Maestro_Usuarios/);
    return [usuarios];
  },
};
const original = Module._load;
Module._load = function (request, parent, isMain) {
  if (parent && parent.filename.endsWith('renovacionDocs.js')) {
    if (request === './db') return pool;
    if (request === './docSstPortal' || request === './configClouddocsGeneral' || request === './docsSeleccion') return {};
  }
  return original.call(this, request, parent, isMain);
};
let servicio;
try { servicio = require('../src/services/renovacionDocs'); } finally { Module._load = original; }

test('el listado agrega trabajadores distintos sin duplicar documentos y conserva el alcance del rol', async () => {
  filas = [{ ...renovacion('uno', 'Auditoría'), usuario: 'admin' }, renovacion('dos', 'Seguimiento')];
  trabajadores = [
    { id_renovacion: 'uno', identificacion: '123', trabajador: 'María' },
    { id_renovacion: 'uno', identificacion: '456', trabajador: 'Otro' },
    { id_renovacion: 'dos', identificacion: '123', trabajador: 'María' },
  ];
  usuarios = [{ ID: 'admin', Nombre: 'Administrador' }];
  consultas = [];
  const acceso = { sinFiltro: false, operacionesFiltro: ['Norte', 'Sur'] };
  const listado = await servicio.listar(acceso);
  assert.deepEqual(listado[0].trabajadoresBusqueda, [
    { identificacion: '123', trabajador: 'María' }, { identificacion: '456', trabajador: 'Otro' },
  ]);
  assert.deepEqual(listado[1].trabajadoresBusqueda, [{ identificacion: '123', trabajador: 'María' }]);
  assert.equal(consultas.length, 2);
  assert.match(consultas[1].sql, /SELECT DISTINCT d\.id_renovacion, d\.identificacion, d\.trabajador/);
  assert.match(consultas[1].sql, /d\.operacion IN \(\?,\?\)/);
  assert.deepEqual(consultas[1].params, ['Norte', 'Sur']);
  assert.equal(listado[0].usuarioNombre, 'Administrador');

  consultas = [];
  await servicio.listar({ sinFiltro: true });
  assert.doesNotMatch(consultas[1].sql, /d\.operacion IN/);
  assert.deepEqual(consultas[1].params, []);
  consultas = [];
  await servicio.listar({ sinFiltro: false, operacionesFiltro: [] });
  assert.match(consultas[1].sql, /1 = 0/);
});

test('sin renovaciones no consulta trabajadores y devuelve un listado vacío', async () => {
  filas = []; trabajadores = []; usuarios = []; consultas = [];
  assert.deepEqual(await servicio.listar({ sinFiltro: true }), []);
  assert.equal(consultas.length, 1);
});
