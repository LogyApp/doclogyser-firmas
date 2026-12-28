const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Module = require('node:module');

let configRows = [], usuarios = [], correos = [], llamadas = [], falloCorreo = false;
let acceso = null, permiso = false, resultado = null, falloRuta = false;
const pool = {
  async execute(sql, params) {
    if (sql.includes('FROM `Config_Parametros`')) return [configRows];
    if (sql.includes('FROM Maestro_Usuarios')) return [usuarios.filter((u) => params.includes(u.Rol))];
    throw new Error(`Consulta inesperada: ${sql}`);
  },
};
const email = {
  EMAIL_FROM: 'no-reply@ejemplo.test', FOOTER: '', LOGO_HEADER_ATTACHMENT: {}, COLOR_ENCABEZADO_AZUL: '#000b59',
  encabezadoLogo: () => '',
  transporter: { async sendMail(datos) {
    if (falloCorreo) throw new Error('SMTP');
    correos.push(datos);
  } },
};
const tarea = { reclamarTareaDiaria: async () => { throw new Error('No debe reclamar el envío manual'); } };
const original = Module._load;
Module._load = function (request, parent, isMain) {
  if (parent && parent.filename.endsWith('configInventario.js')) {
    if (request === './db') return pool;
    if (request === './configRetiro') return {};
  }
  if (parent && parent.filename.endsWith('recordatorioInventario.js')) {
    if (request === './db') return pool;
    if (request === './email') return email;
    if (request === './tareaProgramadaUnica') return tarea;
  }
  if (parent && parent.filename.endsWith('inventario.js')) {
    if (request === '../services/db') return pool;
    if (request === '../services/accesoInventario') return {
      computarAccesoInventario: async (usuario, seccion) => { llamadas.push({ usuario, seccion }); return acceso; },
    };
    if (request === '../services/configInventario') return {
      obtenerConfigPestanaInventario: async (rol) => { llamadas.push({ rol }); return { puedeReenviarRecordatorio: permiso }; },
    };
    if (request === '../services/recordatorioInventario') return {
      enviarRecordatorioInventario: async (opciones) => {
        llamadas.push(opciones);
        if (falloRuta) throw new Error('SMTP privado');
        return resultado;
      },
    };
    if (request === '../middleware/sesion') return { requerirSesion: () => (req, res, next) => next() };
    if (request === '../middleware/seguridad') return { opcionesSubida: () => ({}) };
    if (request.startsWith('../services/')) return {};
  }
  return original.call(this, request, parent, isMain);
};
let config, servicio, router;
try {
  config = require('../src/services/configInventario');
  servicio = require('../src/services/recordatorioInventario');
  router = require('../src/routes/inventario');
} finally { Module._load = original; }

const fila = (Concepto, Parametro) => ({ Concepto, Parametro });
const roles = 'Roles que pueden reenviar el recordatorio de confirmación de inventario';
const habilitar = 'Habilitar recordatorio de confirmación de inventario';
const para = 'Recordatorio de confirmación de inventario - Para:';
const copia = 'Recordatorio de confirmación de inventario - Copia:';

function preparar() {
  configRows = [];
  usuarios = [{ Rol: 'Coordinador', Email: 'coord@ejemplo.test' }, { Rol: 'Inventario', Email: 'inventario@ejemplo.test' }];
  correos = []; llamadas = []; falloCorreo = false; acceso = { rol: 'Inventario' }; permiso = true;
  resultado = { enviados: 3, para: ['coord@ejemplo.test'], copia: ['inventario@ejemplo.test', 'sistema@ejemplo.test'] };
  falloRuta = false;
}

test('permiso del reenvío es configurable y por defecto solo Inventario y Sistema', async () => {
  preparar();
  assert.equal((await config.obtenerConfigPestanaInventario('Inventario')).puedeReenviarRecordatorio, true);
  assert.equal((await config.obtenerConfigPestanaInventario('SISTEMA')).puedeReenviarRecordatorio, true);
  assert.equal((await config.obtenerConfigPestanaInventario('Coordinador')).puedeReenviarRecordatorio, false);
  configRows = [fila(roles, ' Coordinador, otro ')];
  assert.equal((await config.obtenerConfigPestanaInventario('coordinador')).puedeReenviarRecordatorio, true);
  assert.equal((await config.obtenerConfigPestanaInventario('Inventario')).puedeReenviarRecordatorio, false);
  configRows = [fila(roles, '')];
  assert.equal((await config.obtenerConfigPestanaInventario('Sistema')).puedeReenviarRecordatorio, false);
});

test('el envío manual usa los mismos destinatarios y agrega al ejecutor en copia sin duplicarlo', async () => {
  preparar();
  configRows = [fila(para, 'Coordinador'), fila(copia, 'Inventario')];
  const fecha = new Date('2026-12-28T18:00:00Z');
  const r = await servicio.enviarRecordatorioInventario({ fecha, copiaUsuario: 'Sistema@ejemplo.test' });
  assert.equal(r.enviados, 3);
  assert.deepEqual(r.copia, ['inventario@ejemplo.test', 'Sistema@ejemplo.test']);
  assert.equal(correos[0].to, 'coord@ejemplo.test');
  assert.equal(correos[0].cc, 'inventario@ejemplo.test,Sistema@ejemplo.test');
  assert.match(correos[0].subject, /diciembre de 2026/);
  assert.match(correos[0].html, /https:\/\/digital\.logyser\.com\/inventario/);
  assert.deepEqual(correos[0].attachments, [email.LOGO_HEADER_ATTACHMENT]);
  const duplicado = await servicio.enviarRecordatorioInventario({ fecha, copiaUsuario: 'COORD@ejemplo.test' });
  assert.equal(duplicado.enviados, 2);
  assert.equal(correos[1].cc, 'inventario@ejemplo.test');
  const copiaDuplicada = await servicio.enviarRecordatorioInventario({ fecha, copiaUsuario: 'INVENTARIO@ejemplo.test' });
  assert.equal(copiaDuplicada.enviados, 2);
});

test('no envía si está deshabilitado o sin destinatarios y propaga fallos de SMTP', async () => {
  preparar();
  configRows = [fila(habilitar, '0'), fila(para, 'Coordinador')];
  assert.equal((await servicio.enviarRecordatorioInventario()).codigo, 'DESHABILITADO');
  configRows = [fila(habilitar, '1'), fila(para, ''), fila(copia, 'Inventario')];
  const sinPara = await servicio.enviarRecordatorioInventario();
  assert.equal(sinPara.codigo, 'SIN_DESTINATARIOS');
  assert.deepEqual(sinPara.copia, ['inventario@ejemplo.test']);
  assert.equal(correos.length, 0);
  configRows = [fila(para, 'Coordinador')];
  falloCorreo = true;
  await assert.rejects(servicio.enviarRecordatorioInventario(), /SMTP/);
});

const handler = router.stack.find((layer) => layer.route && layer.route.path === '/api/confirmaciones/recordatorio').route.stack[0].handle;
async function solicitar() {
  const res = { statusCode: 200, status(codigo) { this.statusCode = codigo; return this; }, json(datos) { this.body = datos; return this; } };
  await handler({ sesion: { id: 'sesion-id', email: 'sistema@ejemplo.test' }, query: { usuario: 'otro' }, body: { usuario: 'otro' } }, res);
  return res;
}

test('la API usa la sesión y el permiso del rol, y no expone los correos al navegador', async () => {
  preparar();
  const r = await solicitar();
  assert.equal(r.statusCode, 200);
  assert.deepEqual(r.body, { ok: true, enviados: 3 });
  assert.deepEqual(llamadas, [{ usuario: 'sesion-id', seccion: 'Inventario' }, { rol: 'Inventario' }, { copiaUsuario: 'sistema@ejemplo.test' }]);
  preparar(); permiso = false;
  assert.equal((await solicitar()).statusCode, 403);
  assert.equal(llamadas.length, 2);
  preparar(); acceso = null;
  assert.equal((await solicitar()).statusCode, 403);
  assert.equal(llamadas.length, 1);
});

test('la API informa interruptor, destinatarios y fallo SMTP sin revelar detalles', async () => {
  preparar(); resultado = { codigo: 'DESHABILITADO' };
  assert.equal((await solicitar()).statusCode, 409);
  resultado = { codigo: 'SIN_DESTINATARIOS' };
  const sinPara = await solicitar();
  assert.equal(sinPara.statusCode, 422);
  assert.match(sinPara.body.error, /destinatarios/);
  falloRuta = true;
  const fallo = await solicitar();
  assert.equal(fallo.statusCode, 502);
  assert.doesNotMatch(fallo.body.error, /SMTP privado/);
});

const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'views', 'inventario', 'index.html'), 'utf8');
const funcion = html.slice(html.indexOf('    async function reenviarRecordatorioInventario()'), html.indexOf('    function updateHistoryOperacionesDropdown()'));

test('el botón queda dentro del historial, oculto por defecto y ligado al permiso', () => {
  const historial = html.slice(html.indexOf('id="tab-content-historial"'), html.indexOf('id="content-tab-pendiente-recibir"'));
  assert.match(historial, /id="btn-reenviar-recordatorio-inventario" style="display: none;"/);
  assert.match(html, /CONFIG\.inventario\.puedeReenviarRecordatorio/);
  assert.match(html, /btnRecordatorio\.addEventListener\('click', reenviarRecordatorioInventario\)/);
  assert.match(html, /role="status" aria-live="polite"/);
});

test('la pantalla confirma, evita clics dobles y muestra éxito o error sin ocultar el botón', async () => {
  const btn = { disabled: false, innerHTML: 'original', textContent: '' };
  const estado = { hidden: true, className: '', textContent: '' };
  let confirmar = false, respuesta = { ok: true, enviados: 3 }, peticiones = 0;
  const ctx = { document: { getElementById: (id) => id.includes('estado') ? estado : btn },
    confirm: () => confirmar, fetch: async (url, opciones) => {
      peticiones++; assert.equal(url, '/inventario/api/confirmaciones/recordatorio'); assert.equal(opciones.method, 'POST');
      assert.equal(btn.disabled, true); return { ok: !respuesta.error, json: async () => respuesta };
    } };
  vm.createContext(ctx);
  vm.runInContext(`${funcion}\nthis.reenviar = reenviarRecordatorioInventario;`, ctx);
  await ctx.reenviar();
  assert.equal(peticiones, 0);
  confirmar = true; await ctx.reenviar();
  assert.match(estado.textContent, /3 destinatario/);
  assert.match(estado.className, /exito/);
  assert.equal(btn.disabled, false);
  respuesta = { error: 'El recordatorio está deshabilitado.' };
  await ctx.reenviar();
  assert.match(estado.textContent, /deshabilitado/);
  assert.match(estado.className, /error/);
  assert.equal(btn.disabled, false);
});
