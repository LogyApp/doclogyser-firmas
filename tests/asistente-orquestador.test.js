// Pruebas del orquestador con un modelo SIMULADO (no llama a Gemini) contra la base LOCAL de Docker.
// Si la base local no está encendida, las pruebas se omiten.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env.asistente.local') });
const local = ['127.0.0.1', 'localhost'].includes(process.env.DB_HOST) && process.env.IA_LECTURA_PASSWORD;

const db = require('../src/services/asistente/db');
const { responder, ejecutarHerramienta } = require('../src/services/asistente/orquestador');
const { alcanceDelRol } = require('../src/services/asistente/permisos');

// Cliente falso: cada ronda devuelve las partes indicadas y registra lo que recibió.
function clienteFalso(rondas) {
  const llamadas = [];
  return {
    llamadas,
    models: {
      async generateContentStream(req) {
        llamadas.push(JSON.parse(JSON.stringify(req.contents)));
        const partes = rondas[llamadas.length - 1] || [{ text: 'fin' }];
        return (async function* flujo() {
          for (const p of partes) yield { candidates: [{ content: { parts: [p] } }] };
          yield { usageMetadata: { promptTokenCount: 100, candidatesTokenCount: 10, thoughtsTokenCount: 5 } };
        }());
      },
    },
  };
}

// Simula Maestro_Menu: el rol de Nómina ve Retiro y Activo de Nómina, y nada de SST.
const soloNomina = async (modulo) => (modulo === 'nomina' ? [{ seccion: 'Retiro' }, { seccion: 'Activo' }] : []);

let disponible = false;
test.before(async () => {
  if (!local) return;
  try {
    await db.poolLectura().query('SELECT 1');
    disponible = true;
    // Se aprueba temporalmente una ficha de Nómina y una de SST para la prueba (se devuelven al final).
    await db.poolRegistro().query(
      "UPDATE IA_Fichas SET estado='aprobada' WHERE clave IN ('nomina/estado-legalizacion','sst/modulo') AND estado='borrador'",
    );
  } catch { disponible = false; }
});

test.after(async () => {
  if (disponible) {
    await db.poolRegistro().query(
      "UPDATE IA_Fichas SET estado='borrador' WHERE clave IN ('nomina/estado-legalizacion','sst/modulo') AND aprobada_por IS NULL",
    );
  }
  await db.cerrar();
});

test('una herramienta que no está en la lista permitida se rechaza', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const r = await ejecutarHerramienta({ name: 'borrar_registro', args: { id: 1 } }, new Map(), new Set());
  assert.match(r.error, /no permitida/);
});

test('buscar_fichas solo devuelve fichas aprobadas y de módulos que el rol ve', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const alcance = await alcanceDelRol('Nomina', soloNomina);
  const usadas = new Set();
  const r = await ejecutarHerramienta({ name: 'buscar_fichas', args: { consulta: 'retiro legalizado documentos SST' } }, alcance, usadas);
  assert.ok(Array.isArray(r.resultado));
  assert.ok(usadas.has('nomina/estado-legalizacion'));
  assert.ok(!usadas.has('sst/modulo'), 'el rol de Nómina recibió una ficha de SST');
  assert.ok(![...usadas].includes('nomina/retiros'), 'se usó una ficha en borrador');
});

test('responder ejecuta la búsqueda, devuelve el texto final y suma tokens de todas las rondas', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const cliente = clienteFalso([
    [{ functionCall: { id: 'a1', name: 'buscar_fichas', args: { consulta: 'retiro legalizado' } } }],
    [{ text: 'Un retiro queda ' }, { text: 'legalizado cuando…' }],
  ]);
  const trozos = [];
  const r = await responder({
    cliente, modelo: 'falso', ia: { rol: 'Nomina', nombre: 'Beto Prueba Nomina' },
    alcance: await alcanceDelRol('Nomina', soloNomina),
    pregunta: '¿Cuándo queda legalizado un retiro?', ruta: '/demo', onTexto: (x) => trozos.push(x),
  });
  assert.equal(r.texto, 'Un retiro queda legalizado cuando…');
  assert.deepEqual(trozos, ['Un retiro queda ', 'legalizado cuando…']);
  assert.equal(r.tokensEntrada, 200);
  assert.equal(r.tokensSalida, 30);
  assert.ok(r.fichasUsadas.includes('nomina/estado-legalizacion'));
  // La segunda ronda le devolvió al modelo el resultado de la herramienta.
  const ultima = cliente.llamadas[1].at(-1).parts[0].functionResponse;
  assert.equal(ultima.name, 'buscar_fichas');
});

test('el nombre del usuario nunca se envía al modelo', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const cliente = clienteFalso([[{ text: 'ok' }]]);
  await responder({
    cliente, modelo: 'falso', ia: { rol: 'Nomina', nombre: 'Beto Prueba Nomina', usuarioId: 'prueba.nomina' },
    alcance: await alcanceDelRol('Nomina', soloNomina), pregunta: 'hola', ruta: '/demo',
  });
  const enviado = JSON.stringify(cliente.llamadas);
  assert.ok(!enviado.includes('Beto'));
  assert.ok(!enviado.includes('prueba.nomina'));
});

test('si el modelo pide herramientas sin parar, se corta tras 3 rondas', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const pedir = [{ functionCall: { name: 'buscar_fichas', args: { consulta: 'x' } } }];
  const cliente = clienteFalso([pedir, pedir, pedir, pedir, pedir, pedir]);
  const r = await responder({
    cliente, modelo: 'falso', ia: { rol: 'Nomina' }, alcance: await alcanceDelRol('Nomina', soloNomina), pregunta: 'x', ruta: '/demo',
  });
  assert.equal(cliente.llamadas.length, 4);
  assert.match(r.texto, /No pude generar una respuesta/);
});
