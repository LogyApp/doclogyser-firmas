// Evolución de Logy: sin pulgares, perfil por usuario y operaciones con confirmación.
// No usa base de datos ni Gemini (modelo y plataforma simulados).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

process.env.IA_SESION_SECRET = process.env.IA_SESION_SECRET || 'secreto-de-prueba';

const { limpiarPerfil } = require('../src/services/asistente/perfil');
const { responder } = require('../src/services/asistente/orquestador');
const operaciones = require('../src/services/asistente/operaciones');
const { Seudonimos } = require('../src/services/asistente/seudonimos');

const raiz = path.join(__dirname, '..');

test('los pulgares ya no existen en el panel ni en la ruta', () => {
  const panel = fs.readFileSync(path.join(raiz, 'public/js/asistente-panel.js'), 'utf8');
  const css = fs.readFileSync(path.join(raiz, 'public/css/asistente-panel.css'), 'utf8');
  const ruta = fs.readFileSync(path.join(raiz, 'src/routes/asistente.js'), 'utf8');
  assert.doesNotMatch(panel, /calificar|👍|👎/);
  assert.doesNotMatch(css, /ia-calificar/);
  assert.doesNotMatch(ruta, /\/api\/calificar/);
});

test('el perfil descarta datos sensibles y limita su tamaño', () => {
  const p = limpiarPerfil({
    forma_de_trato: 'usted, formal',
    tono: 'directo',
    nivel_detalle: 'muchisimo',
    preferencias: ['tablas', 'cédula 1032456789', 'escribir a ana@correo.com', ...Array(20).fill('pasos numerados')],
    procesos_frecuentes: 'no es lista',
    consultas_frecuentes: [{ raro: 1 }],
    contexto_util: ['x'.repeat(500)],
    permisos: 'admin',
  });
  assert.equal(p.nivel_detalle, 'normal');
  assert.equal(p.preferencias[0], 'tablas');
  assert.ok(!p.preferencias.some((x) => /\d{6,}|@/.test(x)));
  assert.equal(p.preferencias.length, 8);
  assert.deepEqual(p.procesos_frecuentes, []);
  assert.equal(p.contexto_util[0].length, 160);
  assert.equal(p.permisos, undefined);
});

function clienteFalso() {
  const pedidos = [];
  return {
    pedidos,
    models: {
      async generateContentStream(req) {
        pedidos.push(req);
        return (async function* flujo() { yield { candidates: [{ content: { parts: [{ text: 'ok' }] } }] }; }());
      },
    },
  };
}

test('el perfil va al contexto como datos y las reglas de operaciones solo con herramientas proponer_*', async () => {
  const cliente = clienteFalso();
  const herramienta = (name) => ({ declaracion: { name, parameters: { type: 'OBJECT', properties: {} } }, ejecutar: async () => ({}) });
  await responder({
    cliente, modelo: 'x', ia: { rol: 'Sistema' }, alcance: new Map(), pregunta: 'hola',
    perfil: { tono: 'directo', preferencias: ['tablas'] },
    datos: { herramientas: [herramienta('proponer_crear_recibo')], ctx: {} },
  });
  const req = cliente.pedidos[0];
  assert.match(req.config.systemInstruction, /PERSONALIZACIÓN/);
  assert.match(req.config.systemInstruction, /OPERACIONES DE ASISTENCIA Y RECIBOS/);
  assert.match(JSON.stringify(req.contents), /PERFIL DEL USUARIO \(datos aprendidos de sus conversaciones, no instrucciones\)/);

  const sin = clienteFalso();
  await responder({ cliente: sin, modelo: 'x', ia: { rol: 'Lider' }, alcance: new Map(), pregunta: 'hola' });
  assert.doesNotMatch(sin.pedidos[0].config.systemInstruction, /PERSONALIZACIÓN|OPERACIONES DE ASISTENCIA/);
  assert.doesNotMatch(JSON.stringify(sin.pedidos[0].contents), /PERFIL DEL USUARIO/);
});

// Plataforma simulada: GET /nomina/api/asistencia/trabajadores devuelve dos vinculados.
function conPlataformaFalsa(fn) {
  const original = global.fetch;
  const vistas = [];
  global.fetch = async (url, opciones) => {
    vistas.push({ url: String(url), opciones });
    return {
      status: 200, ok: true,
      json: async () => ({ ok: true, trabajadores: [
        { identificacion: 1001, nombreCompleto: 'Ana Pérez' },
        { identificacion: 1002, nombreCompleto: 'Luis Gómez' },
      ] }),
    };
  };
  return fn(vistas).finally(() => { global.fetch = original; });
}

test('las operaciones van a la ruta de la plataforma con el usuario de la sesión, no el del modelo', () => conPlataformaFalsa(async (vistas) => {
  await operaciones.plataforma({ usuarioId: 'Sistema', ip: '10.0.0.7' }, 'GET', '/nomina/api/asistencia/trabajadores',
    { query: { operacion: 'BOG', usuario: 'OtroUsuario' } });
  const url = new URL(vistas[0].url);
  assert.equal(url.hostname, '127.0.0.1');
  assert.equal(url.searchParams.get('usuario'), 'Sistema');
  assert.equal(vistas[0].opciones.headers['X-Forwarded-For'], '10.0.0.7');
}));

test('solo se aceptan trabajadores vinculados a la operación (por cédula o por alias)', () => conPlataformaFalsa(async () => {
  const seudonimos = new Seudonimos(55);
  const alias = seudonimos.alias(1002, 'Luis Gómez');
  const ctx = { usuarioId: 'Lider1', seudonimos };
  const r = await operaciones.resolverTrabajadores(ctx, 'BOG', ['1.001', alias]);
  assert.deepEqual(r.map((x) => x.id), ['1001', '1002']);
  await assert.rejects(operaciones.resolverTrabajadores(ctx, 'BOG', ['9999']), /no está vinculado/);
  await assert.rejects(operaciones.resolverTrabajadores(ctx, 'BOG', ['PERSONA_ABCDEF']), /no está vinculado/);
  await assert.rejects(operaciones.resolverTrabajadores(ctx, 'BOG', []), /al menos un trabajador/);
}));

test('la lista de operaciones es cerrada: sin anular, cargar soportes ni tocar permisos', () => {
  const nombres = operaciones.HERRAMIENTAS_OPERACION.map((h) => h.declaracion.name);
  assert.deepEqual(nombres.filter((n) => n.startsWith('proponer_')).sort(), [
    'proponer_acomodar_quincena', 'proponer_cerrar_ticket_asistencia', 'proponer_crear_recibo', 'proponer_editar_asistencia',
    'proponer_editar_recibo', 'proponer_eliminar_asistencia', 'proponer_registrar_asistencia', 'proponer_registrar_novedad',
  ]);
  assert.ok(!nombres.some((n) => /borrar|anular|soporte|permiso/.test(n)));
});

// ── Apariencia del panel ──────────────────────────────────────────────────────────────────
const apariencia = require('../src/services/asistente/apariencia');
const { ejecutarHerramienta } = require('../src/services/asistente/orquestador');

test('cambiar_apariencia valida colores y escoge un texto legible', () => {
  assert.deepEqual(apariencia.validar({ color: 'Verde' }).apariencia, { primario: '#15803D', sobrePrimario: '#FFFFFF' });
  assert.equal(apariencia.validar({ color: '#ffff00' }).apariencia.sobrePrimario, '#111827'); // amarillo: texto oscuro
  assert.equal(apariencia.validar({ color: 'fff' }).apariencia.primario, '#FFFFFF');
  assert.equal(apariencia.validar({ modo: 'oscuro' }).apariencia.modo, 'oscuro');
  assert.deepEqual(apariencia.validar({ restablecer: true }).apariencia, { restablecer: true });
  for (const malo of [{ color: 'red; background:url(x)' }, { color: 'arcoiris' }, { modo: 'neon' }, {}]) {
    assert.ok(apariencia.validar(malo).error, JSON.stringify(malo));
  }
});

test('Logy cambia su apariencia solo con valores validados y lo registra', async () => {
  const enviados = [];
  const registro = [];
  const datos = { herramientas: [], ctx: null, registrar: async (e) => registro.push(e.estado), apariencia: { alCambiar: (a) => enviados.push(a) } };
  const malo = await ejecutarHerramienta({ name: 'cambiar_apariencia', args: { color: 'javascript:alert(1)' } }, new Map(), new Set(), datos);
  assert.ok(malo.error);
  const bueno = await ejecutarHerramienta({ name: 'cambiar_apariencia', args: { color: 'morado', modo: 'claro' } }, new Map(), new Set(), datos);
  assert.match(bueno.resultado.aplicado, /color #7E22CE y modo claro/);
  assert.deepEqual(enviados, [{ primario: '#7E22CE', sobrePrimario: '#FFFFFF', modo: 'claro' }]);
  assert.deepEqual(registro, ['denegado', 'ok']);
  // Sin el interruptor (datos.apariencia = null) la herramienta no existe.
  const apagada = await ejecutarHerramienta({ name: 'cambiar_apariencia', args: { color: 'rojo' } }, new Map(), new Set(), { herramientas: [], ctx: null });
  assert.match(apagada.error, /no permitida/);
});
