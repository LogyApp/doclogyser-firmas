const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');

let filas = [], seleccion = [], historial = [], control = null, configuracion = [], consultas = [], correos = [], fallarCorreo = false, asegurados = [];
const pool = {
  async execute(sql, params) {
    consultas.push({ sql, params });
    if (sql.includes('FROM Config_Parametros')) return [configuracion];
    if (sql.includes('UNION ALL') || sql.includes('AS clave')) return [filas];
    if (sql.startsWith('UPDATE Dynamic_aro')) return [{ affectedRows: 1 }];
    if (sql.startsWith('INSERT INTO Dynamic_sst_recordatorios')) return [{}];
    throw new Error(`Consulta inesperada: ${sql}`);
  },
  async query(sql, params) {
    consultas.push({ sql, params });
    if (sql.includes('FROM Dynamic_sst_recordatorio_control')) return [historial];
    if (sql.includes('FROM Dynamic_renovacion_docs_detalle')) return [seleccion];
    throw new Error(`Consulta inesperada: ${sql}`);
  },
  async withTransaction(fn) {
    return fn({
      async execute(sql, params) {
        consultas.push({ sql, params });
        if (sql.startsWith('INSERT INTO Dynamic_sst_recordatorio_control')) return [{}];
        if (sql.startsWith('SELECT fecha_envio')) return [control ? [control] : []];
        if (sql.startsWith('UPDATE Dynamic_sst_recordatorio_control')) { control = { segundos: 0 }; return [{}]; }
        if (sql.startsWith('INSERT INTO Dynamic_sst_recordatorios')) return [{}];
        if (sql.includes('UNION ALL') || sql.includes('AS clave')) return [filas];
        if (sql.startsWith('UPDATE Dynamic_aro')) return [{ affectedRows: 1 }];
        throw new Error(`Consulta inesperada: ${sql}`);
      },
      async query(sql, params) {
        consultas.push({ sql, params });
        if (sql.includes('FROM Dynamic_renovacion_docs_detalle')) return [seleccion];
        throw new Error(`Consulta inesperada: ${sql}`);
      },
    });
  },
};
const email = { correoUsuarioPorId: async () => 'analista@ejemplo.com', enviarRecordatorioSst: async (datos) => {
  if (fallarCorreo) throw new Error('SMTP');
  correos.push(datos);
} };
const original = Module._load;
Module._load = function (request, parent, isMain) {
  if (parent && parent.filename.endsWith('recordatoriosSst.js')) {
    if (request === './db') return pool;
    if (request === './email') return email;
    if (request === './configSst') return {};
    if (request === './accesoSst') return { normalizarSeccionSst: (s) => String(s || '').toLowerCase() };
  }
  if (request === './clouddocsFirmas' && parent && parent.filename.endsWith('recordatoriosSst.js')) return {
    asegurarAspiranteParaTrabajador: async ({ identificacion }) => { asegurados.push(identificacion); return { idAspirante: 'nuevo-portal' }; },
  };
  return original.call(this, request, parent, isMain);
};
let servicio;
try { servicio = require('../src/services/recordatoriosSst'); } finally { Module._load = original; }

const cfg = { habilitado: true, puede: true, dias: 7, maximo: 100, puedeForzar: false };
const acceso = { usuarioId: 'analista', rol: 'AnaSst', secciones: ['ARO', 'EVIN', 'Compromiso SST'],
  alcancePorSeccion: { ARO: { sinFiltro: false, operacionesFiltro: ['Norte'] }, EVIN: { sinFiltro: false, operacionesFiltro: ['Norte'] },
    'Compromiso SST': { sinFiltro: false, operacionesFiltro: ['Norte'] } }, puedeRetirados: false };
const fila = (clave, id = '123', extra = {}) => ({ clave, id: `registro-${clave}`, identificacion: id, trabajador: '123 ** María Pérez',
  cargo: 'Cargo', operacion: 'Norte', correo: 'trabajador@ejemplo.com', tiene_segmentacion: '123', id_aspirante: 'portal123',
  portal_aspirante: 'portal123', renovacion: 1, ...extra });

test('configuración usa valores por defecto y respeta roles, interruptor y límites', async () => {
  configuracion = [];
  const base = await servicio.configuracion('AnaSst');
  assert.equal(base.puede, true);
  assert.equal(base.habilitado, true);
  assert.equal(base.dias, 7);
  assert.equal(base.maximo, 100);
  assert.equal(base.puedeForzar, false);
  configuracion = [{ Concepto: servicio.CONCEPTOS.roles, Parametro: 'Sistema' }, { Concepto: servicio.CONCEPTOS.habilitado, Parametro: '0' },
    { Concepto: servicio.CONCEPTOS.maximo, Parametro: '999' }, { Concepto: servicio.CONCEPTOS.forzar, Parametro: 'AnaSst' }];
  const otro = await servicio.configuracion('AnaSst');
  assert.equal(otro.puede, false); assert.equal(otro.habilitado, false); assert.equal(otro.maximo, 500); assert.equal(otro.puedeForzar, true);
});

test('agrupa por trabajador, no expone correos y conserva selección y el alcance de cada documento', async () => {
  filas = [fila('ARO'), fila('EVIN'), fila('ARO', '456', { trabajador: 'Otro', correo: '', renovacion: 0 })];
  seleccion = [{ identificacion: '123', nombre_documento: 'Contrato', id_renovacion: 'ren' }];
  historial = [{ identificacion: '123', fecha: '2026-12-23 08:00', segundos: 60 }];
  consultas = [];
  const datos = await servicio.listar(acceso, cfg);
  assert.equal(datos.length, 2);
  assert.deepEqual(datos[0].documentos.map((d) => d.clave), ['ARO', 'EVIN']);
  assert.deepEqual(datos[0].seleccion, ['Contrato']);
  assert.equal(datos[0].trabajador, 'María Pérez');
  assert.equal(datos[0].tieneCorreo, true);
  assert.equal(datos[0].correo, undefined);
  assert.equal(datos[0].portalId, undefined);
  assert.equal(datos[0].reciente, true);
  assert.equal(datos[1].tieneCorreo, false);
  assert.match(consultas[0].sql, /COALESCE\(NULLIF\(v\.`Operación`, ''\), NULLIF\(t.operacion, ''\)\) IN/);
  assert.match(consultas[0].sql, /v\.Estado IS NULL/);
  assert.match(consultas[0].sql, /Dynamic_compromisosst/);
  assert.doesNotMatch(consultas[0].sql, /Dynamic_pesv/);
  assert.deepEqual(consultas[0].params.filter((x) => x === 'Norte'), ['Norte', 'Norte', 'Norte']);
});

test('envía un correo por trabajador con copia y enlace común, omite recientes y vuelve a verificar pendientes', async () => {
  filas = [fila('ARO'), fila('EVIN')]; seleccion = [{ identificacion: '123', nombre_documento: 'Contrato' }];
  historial = []; control = null; correos = []; consultas = []; fallarCorreo = false;
  const resultado = await servicio.enviar(acceso, cfg, { identificaciones: ['123', '123'], baseUrl: 'https://ejemplo.test' });
  assert.equal(resultado.enviados, 1);
  assert.equal(correos.length, 1);
  assert.deepEqual(correos[0].copia, ['analista@ejemplo.com']);
  assert.deepEqual(correos[0].documentos, ['Análisis de Riesgo por Oficio', 'Evaluación de Inducción Corporativa', 'Contrato']);
  assert.equal(correos[0].url, 'https://ejemplo.test/seleccion/portal/portal123?renovacion=1');
  assert.ok(consultas.some((c) => c.sql.includes('FOR UPDATE')));
  assert.ok(consultas.some((c) => c.sql.includes("VALUES (?, ?, 'enviado'")));
  correos = []; control = { segundos: 60 };
  const reciente = await servicio.enviar(acceso, cfg, { identificaciones: ['123'], baseUrl: 'https://ejemplo.test' });
  assert.equal(reciente.enviados, 0);
  assert.match(reciente.omitidos[0].motivo, /recientemente/);
  assert.equal(correos.length, 0);
  const forzado = await servicio.enviar(acceso, { ...cfg, puedeForzar: true }, { identificaciones: ['123'], forzar: true, baseUrl: 'https://ejemplo.test' });
  assert.equal(forzado.enviados, 1);
});

test('omite sin correo, sin pendientes o fuera del máximo y registra fallos sin exponer SMTP', async () => {
  filas = [fila('ARO', '123', { correo: '' })]; seleccion = []; historial = []; control = null; correos = []; fallarCorreo = false;
  const sinCorreo = await servicio.enviar(acceso, cfg, { identificaciones: ['123'], baseUrl: 'https://ejemplo.test' });
  assert.match(sinCorreo.omitidos[0].motivo, /Sin correo/);
  assert.equal(correos.length, 0);
  filas = []; const sinPendientes = await servicio.enviar(acceso, cfg, { identificaciones: ['123'] });
  assert.match(sinPendientes.omitidos[0].motivo, /Sin pendientes/);
  const maximo = await servicio.enviar(acceso, { ...cfg, maximo: 1 }, { identificaciones: ['1', '2'] });
  assert.equal(maximo.status, 400);
  filas = [fila('ARO')]; fallarCorreo = true; control = null;
  const error = await servicio.enviar(acceso, cfg, { identificaciones: ['123'], baseUrl: 'https://ejemplo.test' });
  assert.equal(error.fallidos.length, 1);
  assert.doesNotMatch(error.fallidos[0].motivo, /SMTP/);
  assert.ok(consultas.some((c) => c.sql.includes("VALUES (?, ?, 'error'")));
  fallarCorreo = false;
});

test('asocia un pendiente SST antiguo al portal sin crear otro registro ni reenviar recientes', async () => {
  filas = [fila('ARO', '123', { id_aspirante: null, portal_aspirante: null })]; seleccion = []; historial = []; control = null; correos = []; consultas = []; asegurados = [];
  await servicio.enviar(acceso, cfg, { identificaciones: ['123'], baseUrl: 'https://ejemplo.test' });
  assert.deepEqual(asegurados, ['123']);
  assert.ok(consultas.some((c) => c.sql.startsWith('UPDATE Dynamic_aro') && c.params[0] === 'nuevo-portal'));
  assert.equal(correos[0].url, 'https://ejemplo.test/seleccion/portal/nuevo-portal?renovacion=1');
});

test('la interfaz tiene filtros, selección masiva y confirmación', () => {
  const html = fs.readFileSync(path.join(__dirname, '../src/views/sst/index.html'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '../public/js/sst-recordatorios.js'), 'utf8');
  assert.match(html, /id="sst-btn-recordatorios"/);
  assert.match(html, /id="sr-operacion"/);
  assert.match(html, /id="sr-tipo"/);
  assert.match(html, /id="sr-todos"/);
  assert.match(js, /confirm\(/);
  assert.match(js, /identificaciones: ids/);
  assert.match(js, /forzar: forzar/);
  assert.match(js, /CargaSuave\.tabla/);
});

test('la interfaz filtra en el navegador y solo selecciona trabajadores con correo y sin recordatorio reciente', async () => {
  const elementos = new Map();
  const el = (id) => {
    if (!elementos.has(id)) elementos.set(id, { value: '', checked: false, hidden: true, disabled: false, innerHTML: '', style: {},
      addEventListener(evento, fn) { this[evento] = fn; } });
    return elementos.get(id);
  };
  el('sr-todos').indeterminate = false;
  const llamadas = [];
  const datos = { trabajadores: [
    { identificacion: '123', trabajador: 'María', operacion: 'Norte', documentos: [{ clave: 'ARO', nombre: 'ARO' }], tieneCorreo: true, reciente: false },
    { identificacion: '456', trabajador: 'Otro', operacion: 'Sur', documentos: [{ clave: 'EVIN', nombre: 'EVIN' }], tieneCorreo: false, reciente: false },
  ], tipos: [{ clave: 'ARO', nombre: 'ARO' }, { clave: 'EVIN', nombre: 'EVIN' }], habilitado: true, maximo: 100, dias: 7 };
  const context = { document: { getElementById: el }, CONFIG: { recordatoriosSst: { puede: true, habilitado: true } },
    fetch: async (url) => { llamadas.push(url); return { ok: true, json: async () => datos }; },
    CargaSuave: { tabla: (_id, fn) => fn() }, showToast() {}, confirm: () => true };
  context.window = context;
  vm.createContext(context);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/sst-recordatorios.js'), 'utf8'), context);
  el('sst-btn-recordatorios').click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(el('sst-btn-recordatorios').hidden, false);
  assert.match(el('sr-tbody').innerHTML, /María/);
  assert.match(el('sr-tbody').innerHTML, /Sin correo/);
  el('sr-operacion').value = 'Norte'; el('sr-operacion').change();
  assert.doesNotMatch(el('sr-tbody').innerHTML, /Otro/);
  el('sr-todos').checked = true; el('sr-todos').change();
  assert.equal(el('sr-enviar').disabled, false);
  assert.match(el('sr-resumen').textContent, /1 seleccionado/);
  assert.deepEqual(llamadas, ['/sst/api/recordatorios-pendientes']);
});

test('el correo agrupa los documentos, escapa el contenido y no duplica al remitente en copia', async () => {
  const enviados = [];
  const carga = Module._load;
  Module._load = function (request, parent, isMain) {
    if (parent && parent.filename.endsWith('email.js')) {
      if (request === 'nodemailer') return { createTransport: () => ({ sendMail: async (datos) => { enviados.push(datos); } }) };
      if (request === './db') return {};
    }
    return carga.call(this, request, parent, isMain);
  };
  let correo;
  try { correo = require('../src/services/email'); } finally { Module._load = carga; }
  await correo.enviarRecordatorioSst({ correo: 'trabajador@ejemplo.com', nombre: 'María', documentos: ['ARO', '<INGE>'],
    url: 'https://ejemplo.test/portal?x=1&y=2', copia: ['trabajador@ejemplo.com', 'analista@ejemplo.com'] });
  assert.equal(enviados.length, 1);
  assert.deepEqual(enviados[0].cc, ['analista@ejemplo.com']);
  assert.match(enviados[0].html, /ARO/);
  assert.match(enviados[0].html, /&lt;INGE&gt;/);
  assert.match(enviados[0].html, /x=1&amp;y=2/);
  assert.equal(enviados[0].attachments.length, 1);
});
