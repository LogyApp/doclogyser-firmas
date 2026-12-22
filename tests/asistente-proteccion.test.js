// Fase 4: bitácora, tope de gasto, retención y aislamiento entre usuarios, contra la base LOCAL.
// Si la base local no está encendida, las pruebas se omiten.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env.asistente.local') });
const local = ['127.0.0.1', 'localhost'].includes(process.env.DB_HOST) && process.env.IA_REGISTRO_PASSWORD;

const db = require('../src/services/asistente/db');
const historial = require('../src/services/asistente/historial');
const gasto = require('../src/services/asistente/gasto');
const { limpiar } = require('../src/services/asistente/retencion');
const bitacora = require('../src/services/asistente/bitacora');
const { Seudonimos } = require('../src/services/asistente/seudonimos');
const { herramientasDisponibles, contextoDatos } = require('../src/services/asistente/datos');
const { responder } = require('../src/services/asistente/orquestador');

let disponible = false;
let raiz = null; // root SOLO de la base local de Docker, para preparar y limpiar datos de prueba
test.before(async () => {
  if (!local) return;
  try {
    await db.poolRegistro().query('SELECT 1 FROM IA_Bitacora LIMIT 1');
    raiz = require('mysql2/promise').createPool({
      host: process.env.DB_HOST, port: Number(process.env.DB_PORT), database: process.env.DB_NAME,
      user: 'root', password: process.env.LOCAL_MYSQL_ROOT_PASSWORD,
    });
    disponible = true;
  } catch { disponible = false; }
});
test.after(async () => {
  await db.cerrar();
  if (raiz) await raiz.end();
  try { await require('../src/services/db').end(); } catch { /* pool de la plataforma */ }
});

async function nuevaConversacion(usuarioId, titulo = 'prueba fase 4') {
  return historial.obtenerOCrearConversacion(usuarioId, null, 'nomina', titulo);
}

test('bitácora: registra consultas permitidas, herramientas inventadas y operaciones ajenas, sin nombres', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const idConv = await nuevaConversacion('prueba.lider');
  const [[{ dia }]] = await db.poolLectura().query("SELECT DATE_FORMAT(`Día`, '%Y-%m-%d') AS dia FROM Dynamic_Asistencia WHERE IdAsistencia = 'AS-L-1'");
  const pedidos = [
    { name: 'asistencia_sin_registro', args: { fecha: dia } },
    { name: 'ejecutar_sql', args: { sql: 'DELETE FROM Maestro_Usuarios' } },
    { name: 'asistencia_resumen', args: { operacion: 'OPERACION SUR 1' } },
  ];
  let ronda = 0;
  const cliente = {
    models: {
      async generateContentStream() {
        const partes = ronda === 0 ? pedidos.map((p) => ({ functionCall: p })) : [{ text: 'Listo.' }];
        ronda += 1;
        return (async function* f() { yield { candidates: [{ content: { parts: partes } }] }; }());
      },
    },
  };
  const ia = { usuarioId: 'prueba.lider', rol: 'Lider' };
  const seudonimos = new Seudonimos(idConv);
  await responder({
    cliente, modelo: 'falso', ia, alcance: new Map([['general', '*']]), pregunta: 'x', ruta: '/demo', seudonimos,
    datos: {
      herramientas: await herramientasDisponibles('prueba.lider'),
      ctx: await contextoDatos(ia, seudonimos),
      registrar: (e) => bitacora.registrar({ usuarioId: 'prueba.lider', rol: 'Lider', conversacionId: idConv, ...e }),
    },
  });
  const [filas] = await db.poolRegistro().query(
    'SELECT herramienta, resultado, personas, argumentos FROM IA_Bitacora WHERE conversacion_id = ? ORDER BY id', [idConv]
  );
  assert.deepEqual(filas.map((f) => [f.herramienta, f.resultado]), [
    ['asistencia_sin_registro', 'ok'],
    ['ejecutar_sql', 'denegado'],
    ['asistencia_resumen', 'denegado'],
  ]);
  assert.equal(filas[0].personas, 2);
  const todo = JSON.stringify(filas);
  assert.ok(!/Diana|Esteban|9000000/.test(todo), 'la bitácora guardó nombres o cédulas');
  assert.ok(!/DELETE/.test(todo), 'la bitácora guardó un argumento no permitido');
});

test('tope de gasto: alerta una sola vez al 80 % y al 100 %, y pausa el asistente', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const mes = gasto.mesBogota();
  const idConv = await nuevaConversacion('prueba.lider');
  const antes = await gasto.estadoGasto();
  assert.equal(antes.pausado, false);
  // 40 millones de tokens de salida × USD 2,50 por millón = USD 100 = el tope.
  await historial.guardarMensaje({ conversacionId: idConv, usuarioId: 'prueba.lider', rol: 'asistente', texto: 'x', tokensEntrada: 0, tokensSalida: 40000000 });
  try {
    const correos = [];
    const estado = await gasto.revisarAlertas(async (c) => { correos.push(c); });
    assert.equal(estado.pausado, true);
    assert.equal(correos.length, 2, 'debían salir el aviso del 80 % y el de pausa');
    assert.deepEqual(correos[0].para, ['ana.sistema@ejemplo.local']);
    assert.match(correos[1].asunto, /pausado/);
    const otra = [];
    await gasto.revisarAlertas(async (c) => { otra.push(c); });
    assert.equal(otra.length, 0, 'la alerta se repitió en el mismo mes');
  } finally {
    await raiz.query('DELETE FROM IA_Mensajes WHERE conversacion_id = ?', [idConv]);
    await raiz.query('DELETE FROM IA_Alertas WHERE clave IN (?, ?)', [`gasto-80-${mes}`, `gasto-100-${mes}`]);
  }
  assert.equal((await gasto.estadoGasto()).pausado, false);
});

test('retención: borra mensajes de más de 90 días y conserva los recientes', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const vieja = await nuevaConversacion('prueba.lider', 'conversación vieja');
  const reciente = await nuevaConversacion('prueba.lider', 'conversación reciente');
  await raiz.query("UPDATE IA_Conversaciones SET actualizado = NOW() - INTERVAL 120 DAY WHERE id = ?", [vieja]);
  await raiz.query(
    "INSERT INTO IA_Mensajes (conversacion_id, usuario_id, rol, texto, creado) VALUES (?, 'prueba.lider', 'usuario', 'viejo', NOW() - INTERVAL 120 DAY), (?, 'prueba.lider', 'usuario', 'nuevo', NOW())",
    [vieja, reciente]
  );
  await raiz.query("INSERT INTO IA_Bitacora (usuario_id, herramienta, resultado, creado) VALUES ('prueba.lider', 'prueba_retencion', 'ok', NOW() - INTERVAL 13 MONTH)");
  const r = await limpiar();
  assert.ok(r.mensajes >= 1 && r.conversaciones >= 1 && r.bitacora >= 1);
  const [[{ n: quedanViejos }]] = await raiz.query('SELECT COUNT(*) AS n FROM IA_Mensajes WHERE conversacion_id = ?', [vieja]);
  const [[{ n: quedanNuevos }]] = await raiz.query('SELECT COUNT(*) AS n FROM IA_Mensajes WHERE conversacion_id = ?', [reciente]);
  const [[{ n: convVieja }]] = await raiz.query('SELECT COUNT(*) AS n FROM IA_Conversaciones WHERE id = ?', [vieja]);
  const [[{ n: fichas }]] = await raiz.query('SELECT COUNT(*) AS n FROM IA_Fichas');
  assert.equal(quedanViejos, 0);
  assert.equal(quedanNuevos, 1);
  assert.equal(convVieja, 0);
  assert.ok(fichas > 0, 'la retención no debe tocar las fichas');
});

test('aislamiento: un usuario no puede continuar ni leer la conversación de otro', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const ajena = await nuevaConversacion('prueba.lider2', 'conversación de otro líder');
  await historial.guardarMensaje({ conversacionId: ajena, usuarioId: 'prueba.lider2', rol: 'usuario', texto: 'secreto de lider2' });
  const propia = await historial.obtenerOCrearConversacion('prueba.lider', ajena, 'nomina', 'intento');
  assert.notEqual(propia, ajena, 'se reutilizó la conversación de otro usuario');
  assert.deepEqual(await historial.historialDeConversacion('prueba.lider', ajena), []);
  assert.deepEqual(await historial.mensajesDeConversacion('prueba.lider', ajena), []);
  assert.deepEqual(await historial.aliasDeConversacion('prueba.lider', ajena), {});
});
