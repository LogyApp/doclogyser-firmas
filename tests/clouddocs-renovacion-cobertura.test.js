const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');
const puppeteer = require('puppeteer');

let trabajadores = [], digitales = [], legados = [], pendientes = [], sstFilas = {}, archivos = new Map(), consultas = [], configuracion = [];
const plantillas = [
  { nombre_proceso: 'ACTCON', version: 3, actualizacion: '2026-11-10' },
  { nombre_proceso: 'ESPECIAL', version: 3, actualizacion: '2026-11-10' },
  { nombre_proceso: 'ARO', version: 5, actualizacion: '2026-11-20' },
  { nombre_proceso: 'pruebaconsumo', version: 2, actualizacion: '2026-10-31' },
];
const pool = {
  async execute(sql, params) {
    consultas.push({ sql, params });
    if (sql.includes('FROM Config_Parametros')) return [configuracion];
    if (sql.includes('FROM Maestro_Plantillas')) return [plantillas];
    if (sql.includes('FROM `Maestro_Vinculación` v')) return [trabajadores];
    throw new Error(`Consulta inesperada: ${sql}`);
  },
  async query(sql, params) {
    consultas.push({ sql, params });
    if (sql.includes('FROM Dynamic_hv_documentos')) return [digitales];
    if (sql.includes('FROM Maestro_docTrabajador')) return [legados];
    if (sql.includes('FROM Dynamic_renovacion_docs_detalle')) return [pendientes];
    const clave = { Dynamic_aro: 'ARO', Dynamic_pruebaconsumo: 'CPC', Dynamic_evin: 'EVIN', Dynamic_inge: 'INGE', Dynamic_pesv: 'PESV', Dynamic_compromisosst: 'CSST' };
    const tabla = Object.keys(clave).find((t) => sql.includes(`FROM ${t}`));
    if (tabla) return [sstFilas[clave[tabla]] || []];
    throw new Error(`Consulta inesperada: ${sql}`);
  },
};
const storage = { bucket: (bucket) => ({ file: (ruta) => ({
  async getMetadata() {
    const dato = archivos.get(`${bucket}/${ruta}`);
    if (dato === 'error') throw Object.assign(new Error('Sin acceso'), { code: 500 });
    if (!dato) throw Object.assign(new Error('No existe'), { code: 404 });
    return [{ timeCreated: `${dato.fecha || '2026-11-25'}T12:00:00Z`, updated: `${dato.fecha || '2026-11-25'}T12:00:00Z` }];
  },
  async download() { return [Buffer.from('pdf')]; },
}) }) };
const catalogo = [{ id: 33, prefijo: 'ACTCON', etiqueta: 'Contrato' }, { id: 34, prefijo: 'ESPECIAL', etiqueta: 'Formato especial' }];
const docSst = { DOCS: [{ clave: 'ARO', nombre: 'ARO' }, { clave: 'CPC', nombre: 'Prueba de Consumo' }],
  configuracionesAplicacion: async () => ({}), aplica: async (clave, cargo) => clave === 'CPC' || cargo === 'Operativo' };
const original = Module._load;
Module._load = function (request, parent, isMain) {
  if (parent && parent.filename.endsWith('renovacionCobertura.js')) {
    if (request === './db') return pool;
    if (request === './storage') return { storage };
    if (request === './docSstPortal') return docSst;
    if (request === './docsSeleccion') return { obtenerDocsFirmaParaOperacion: async (op) => op === 'Especial' ? catalogo : [catalogo[0]] };
  }
  return original.call(this, request, parent, isMain);
};
let servicio;
try { servicio = require('../src/services/renovacionCobertura'); } finally { Module._load = original; }

const acceso = { sinFiltro: true, operacionesFiltro: [], usuarioId: 'admin' };
// Cada prueba cambia los datos simulados: se fuerza el recálculo (el servicio guarda el resultado unos minutos)
const calcular = (a = acceso) => servicio.cobertura(a, { forzar: true });
const trabajador = (id, operacion = 'Norte', cargo = 'Operativo') => ({ identificacion: id, trabajador: `${id} ** Trabajador ${id}`, cargo, operacion, regional: 'Centro' });
const digital = (id, doc, fecha = '2026-11-25 10:00:00') => ({ identificacion: id, id_config_doc: doc, gcs_path: `${id}/${id}.ACTCON.portal.pdf`, estado: 'Firmado', fuente: 'Sistema', fecha_firma: fecha });
const sst = (id, clave, fecha = '2026-11-25 10:00:00') => ({ identificacion: id, id: `${id}-${clave}`, url_doc: `https://storage.googleapis.com/talenthub_central/${id}/${id}.${clave}.pdf`, fecha_firma: fecha });
function archivo(id, clave) { archivos.set(`hojas_vida_logyser/${id}/${id}.${clave}.portal.pdf`, { fecha: '2026-11-25' }); }
function archivoSst(id, clave) { archivos.set(`talenthub_central/${id}/${id}.${clave}.pdf`, { fecha: '2026-11-25' }); }
const docDe = (t, clave) => t.documentos.find((d) => d.clave === clave);

test('separa completos, pendientes de firma y faltantes por renovar; la Prueba de Consumo no cuenta', async () => {
  configuracion = [];
  trabajadores = [trabajador('1'), trabajador('2'), trabajador('3'), trabajador('4', 'Especial', 'Administrativo')];
  digitales = [digital('1', 33), digital('2', 33)];
  legados = [{ identificacion: '3', tipo: 33, ruta: '3/3.ACTCON.old.pdf', fecha: '2026-01-01' }];
  pendientes = [{ identificacion: '2', origen: 'SST', documento: 'ARO' }];
  sstFilas = { ARO: [sst('1', 'ARO'), sst('3', 'ARO', '2026-10-01 10:00:00')], CPC: [] };
  archivos = new Map(); archivo('1', 'ACTCON'); archivo('2', 'ACTCON'); archivoSst('1', 'ARO');
  consultas = [];
  const datos = await calcular();
  assert.deepEqual(datos.resumen, { activos: 4, completos: 1, pendientesFirma: 1, faltaRenovar: 2, sinAplicables: 0, conVigente: 2, antiguos: 1, sinArchivo: 0, erroresArchivo: 0, docsPendientes: 1, docsFaltantes: 4, no: 3, porcentaje: 25 });
  assert.deepEqual(datos.trabajadores.map((t) => t.estado), ['completo', 'pendiente_firma', 'falta_renovar', 'falta_renovar']);
  assert.equal(docDe(datos.trabajadores[2], 'SST:ARO').estado, 'Diseño anterior');
  assert.ok(datos.trabajadores.every((t) => !docDe(t, 'SST:CPC')), 'la Prueba de Consumo no se exige por defecto');
  assert.ok(datos.calculado);
  assert.ok(consultas.some((c) => c.sql.includes('estado = \'Pendiente\'')));
  assert.ok(consultas.every((c) => !c.sql.includes('id_renovacion = ?')));
});

test('un documento en renovación se muestra pendiente de firma aunque exista una versión anterior', async () => {
  configuracion = [];
  trabajadores = [trabajador('5')];
  digitales = [digital('5', 33, '2026-01-05 10:00:00')];
  legados = [{ identificacion: '5', tipo: 7, ruta: '5/5.ARO.old.pdf', fecha: '2025-01-01' }];
  pendientes = [{ identificacion: '5', origen: 'Seleccion', documento: '33' }, { identificacion: '5', origen: 'SST', documento: 'ARO' }];
  sstFilas = {}; archivos = new Map();
  const [t] = (await calcular()).trabajadores;
  assert.equal(docDe(t, 'Seleccion:33').estado, 'Pendiente');
  assert.equal(docDe(t, 'SST:ARO').estado, 'Pendiente');
  assert.equal(t.estado, 'pendiente_firma');
  assert.equal(t.pendientes, 2);
});

test('la Prueba de Consumo vuelve a contar si se deja vacío el parámetro', async () => {
  configuracion = [{ Concepto: 'Documentos SST que no cuentan en cobertura', Parametro: '' }];
  trabajadores = [trabajador('1')]; digitales = []; legados = []; pendientes = []; sstFilas = {}; archivos = new Map();
  assert.ok(docDe((await calcular()).trabajadores[0], 'SST:CPC'));
  configuracion = [];
});

test('no cuenta archivos ausentes, errores de bucket o documentos que no aplican al cargo', async () => {
  trabajadores = [trabajador('9'), trabajador('8', 'Norte', 'Administrativo')]; digitales = [digital('9', 33)]; legados = []; pendientes = [];
  sstFilas = {}; archivos = new Map(); configuracion = [];
  const datos = await calcular();
  assert.equal(docDe(datos.trabajadores[0], 'Seleccion:33').estado, 'Sin archivo');
  assert.equal(datos.trabajadores[0].estado, 'falta_renovar');
  assert.equal(datos.resumen.sinArchivo, 1);
  assert.equal(docDe(datos.trabajadores[1], 'SST:ARO'), undefined);
  trabajadores = [trabajador('6')]; digitales = [digital('6', 33)];
  archivos.set('hojas_vida_logyser/6/6.ACTCON.portal.pdf', 'error');
  const error = await calcular();
  assert.equal(error.trabajadores[0].documentos[0].estado, 'No se pudo verificar');
});

test('el corte es la mayor entre la fecha fija configurada y la fecha de la versión; no usa la última edición', async () => {
  trabajadores = [trabajador('7')]; digitales = [digital('7', 33, '2026-11-09 10:00:00')]; legados = []; pendientes = []; sstFilas = {}; archivos = new Map();
  archivo('7', 'ACTCON');
  // La plantilla se editó el 2026-11-10, pero el corte fijo es 2026-11-08: lo firmado el 09 es vigente
  configuracion = [{ Concepto: 'Fecha inicio del diseño vigente - ACTCON', Parametro: '2026-11-08' }];
  assert.equal((await calcular()).trabajadores[0].documentos[0].estado, 'Vigente');
  configuracion = [{ Concepto: 'Fecha inicio del diseño vigente', Parametro: '2026-11-11' }];
  assert.equal((await calcular()).trabajadores[0].documentos[0].estado, 'Diseño anterior');
  // Una versión nueva publicada en Formatos (fecha_version) mueve el corte por encima del fijo
  plantillas[0].fecha_version = '2026-11-20';
  configuracion = [{ Concepto: 'Fecha inicio del diseño vigente - ACTCON', Parametro: '2026-11-08' }];
  try {
    assert.equal((await calcular()).trabajadores[0].documentos[0].estado, 'Diseño anterior');
  } finally { delete plantillas[0].fecha_version; configuracion = []; }
});

test('el cálculo se comparte entre usuarios y cada uno ve solo sus operaciones', async () => {
  configuracion = [];
  trabajadores = [trabajador('1'), trabajador('4', 'Especial', 'Administrativo')]; digitales = []; legados = []; pendientes = []; sstFilas = {}; archivos = new Map();
  await calcular();
  consultas = [];
  const norte = await servicio.cobertura({ sinFiltro: false, operacionesFiltro: ['norte'] });
  assert.deepEqual(norte.trabajadores.map((t) => t.identificacion), ['1']);
  assert.equal(norte.resumen.activos, 1);
  const todos = await servicio.cobertura(acceso);
  assert.equal(todos.resumen.activos, 2);
  assert.equal(consultas.length, 0, 'sin forzar, usa el cálculo guardado');
  const ninguno = await servicio.cobertura({ sinFiltro: false, operacionesFiltro: [] });
  assert.equal(ninguno.resumen.activos, 0);
});

test('la interfaz carga cobertura global sin selector de campaña y permite filtrar documentos antiguos', async () => {
  const elementos = new Map();
  const el = (id) => {
    if (!elementos.has(id)) elementos.set(id, { value: '', innerHTML: '', hidden: true, style: {}, addEventListener(evento, fn) { this[evento] = fn; } });
    return elementos.get(id);
  };
  el('rn-vista-cobertura').style.display = '';
  const datos = { calculado: '2026-12-24T15:30:00Z', resumen: { activos: 2, completos: 1, pendientesFirma: 0, faltaRenovar: 1, sinAplicables: 0, antiguos: 1, docsPendientes: 0, docsFaltantes: 1, no: 1, porcentaje: 50 },
    operaciones: [{ operacion: 'Norte', activos: 2, completos: 1, no: 1, pendientesFirma: 0, faltaRenovar: 1, sinAplicables: 0, porcentaje: 50 }],
    trabajadores: [{ identificacion: '123', trabajador: 'María', operacion: 'Norte', estado: 'completo', firmados: 1, pendientes: 0, faltan: 0, total: 1, documentos: [{ nombre: 'Contrato', estado: 'Vigente' }] },
      { identificacion: '456', trabajador: 'Otro', operacion: 'Norte', estado: 'falta_renovar', firmados: 0, pendientes: 0, faltan: 1, total: 1, documentos: [{ nombre: 'Contrato', estado: 'Diseño anterior' }] }] };
  const urls = [];
  const context = { document: { getElementById: el }, CONFIG: { usuarioId: 'admin' }, URLSearchParams,
    fetch: async (url) => { urls.push(url); return { ok: true, json: async () => datos }; }, CargaSuave: { tabla: (_id, fn) => fn() } };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/clouddocs-renovacion-cobertura.js'), 'utf8'), context);
  await context.abrirCoberturaRenovacion();
  assert.deepEqual(urls, ['/cloud-docs/api/renovacion/cobertura?usuario=admin']);
  assert.match(el('rn-cob-resumen').innerHTML, /50%/);
  el('rn-cob-estado').value = 'antiguo'; el('rn-cob-estado').change();
  assert.doesNotMatch(el('rn-cob-tbody').innerHTML, /María/);
  assert.match(el('rn-cob-tbody').innerHTML, /Diseño anterior/);
  assert.match(el('rn-cob-tbody').innerHTML, /No · Falta renovar/);
  assert.match(el('rn-cob-ops').innerHTML, /<td>0<\/td><td>1<\/td>/);
  assert.match(el('rn-cob-hora').textContent, /Calculado a las/);
  // Clic en la operación del resumen: filtra los trabajadores y resalta la fila; otro clic quita el filtro
  el('rn-cob-estado').value = '';
  const filaNorte = { dataset: { op: 'Norte' } };
  el('rn-cob-ops').click({ target: { closest: () => filaNorte } });
  assert.equal(el('rn-cob-operacion').value, 'Norte');
  assert.match(el('rn-cob-ops').innerHTML, /class="rn-cob-op activa" data-op="Norte"/);
  el('rn-cob-ops').click({ target: { closest: () => filaNorte } });
  assert.equal(el('rn-cob-operacion').value, '');
  assert.doesNotMatch(el('rn-cob-ops').innerHTML, /activa/);
  await el('rn-cob-refrescar').click();
  assert.equal(urls[1], '/cloud-docs/api/renovacion/cobertura?usuario=admin&refrescar=1');
  const html = fs.readFileSync(path.join(__dirname, '../src/views/clouddocs/index.html'), 'utf8');
  assert.doesNotMatch(html, /id="rn-cob-campana"/);
  assert.match(html, /documentos digitales con el diseño vigente/);
});

test('la cobertura mantiene filtros y navegación dentro de pantalla móvil', { skip: !fs.existsSync(puppeteer.executablePath()) }, async () => {
  const html = fs.readFileSync(path.join(__dirname, '../src/views/clouddocs/index.html'), 'utf8');
  const estilos = html.match(/<style>([\s\S]*?)<\/style>/)[1];
  const tema = fs.readFileSync(path.join(__dirname, '../public/css/theme-tokens.css'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '../public/css/clouddocs-renovacion-cobertura.css'), 'utf8');
  const nav = html.match(/<div class="rn-cob-nav">[\s\S]*?<\/div>/)[0];
  const panel = html.match(/<div id="rn-vista-cobertura"[\s\S]*?<\/section>/)[0].replace('</section>', '').replace('style="display:none;"', 'style="display:block;"');
  const browser = await puppeteer.launch({ headless: true, args: ['--no-sandbox', '--disable-setuid-sandbox'] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 360, height: 800 });
    await page.setContent(`<html><head><style>${tema}</style><style>${estilos}</style><style>${css}</style></head><body><div style="padding:12px">${nav}${panel}</div></body></html>`);
    const medidas = await page.evaluate(() => [...document.querySelectorAll('.rn-cob-nav button, .rn-cob-filtros select, .rn-cob-filtros input')].map((el) => { const r = el.getBoundingClientRect(); return { x: r.x, derecha: r.right, alto: r.height }; }));
    for (const r of medidas) { assert.ok(r.x >= 0 && r.derecha <= 360); assert.ok(r.alto >= 44); }
  } finally { await browser.close(); }
});
