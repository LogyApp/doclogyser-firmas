// Fase 3: consultas de datos del asistente contra la base LOCAL de Docker (datos ficticios).
// Si la base local no está encendida, las pruebas que la necesitan se omiten.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '.env.asistente.local') });
const local = ['127.0.0.1', 'localhost'].includes(process.env.DB_HOST) && process.env.IA_LECTURA_PASSWORD;

const db = require('../src/services/asistente/db');
const { Seudonimos, crearRestaurador } = require('../src/services/asistente/seudonimos');
const { HERRAMIENTAS_NOMINA } = require('../src/services/asistente/datos/nomina');
const { herramientasDisponibles, contextoDatos } = require('../src/services/asistente/datos');
const { responder } = require('../src/services/asistente/orquestador');

const herramienta = (n) => HERRAMIENTAS_NOMINA.find((h) => h.declaracion.name === n);
const NOMBRES_FICTICIOS = ['Andrés', 'Beatriz', 'Carlos', 'Diana', 'Esteban', 'Fernanda', 'Helena'];

async function ctxDe(usuarioId, rol) {
  return contextoDatos({ usuarioId, rol }, new Seudonimos(`prueba-${usuarioId}`));
}

let disponible = false;
let DIA = null; // "hoy" de los datos ficticios (se cargaron con la fecha en que se creó la base local)
const diasAntes = (fecha, n) => new Date(Date.parse(`${fecha}T12:00:00Z`) - n * 86400000).toISOString().slice(0, 10);
test.before(async () => {
  if (!local) return;
  try {
    const [[fila]] = await db.poolLectura().query("SELECT DATE_FORMAT(`Día`, '%Y-%m-%d') AS dia FROM Dynamic_Asistencia WHERE IdAsistencia = 'AS-L-1'");
    DIA = fila.dia;
    disponible = true;
  } catch { disponible = false; }
});
test.after(async () => {
  await db.cerrar();
  try { await require('../src/services/db').end(); } catch { /* pool de la plataforma */ }
});

// ── Seudónimos (no necesitan base) ──────────────────────────────────────────────────────
test('el alias es estable en la conversación y distinto entre conversaciones', () => {
  process.env.IA_SESION_SECRET = process.env.IA_SESION_SECRET || 'secreto-de-prueba';
  const a = new Seudonimos(1);
  const b = new Seudonimos(2);
  assert.equal(a.alias('123', 'Ana'), a.alias('123', 'Ana'));
  assert.notEqual(a.alias('123', 'Ana'), b.alias('123', 'Ana'));
  assert.match(a.alias('123', 'Ana'), /^PERSONA_[0-9A-F]{6}$/);
});

test('el restaurador pone el nombre aunque el alias llegue partido en fragmentos', () => {
  process.env.IA_SESION_SECRET = process.env.IA_SESION_SECRET || 'secreto-de-prueba';
  const s = new Seudonimos(7);
  const al = s.alias('999', 'Ana Ficticia');
  let salida = '';
  const r = crearRestaurador(s, (t) => { salida += t; });
  const texto = `Falta ${al} hoy. PEPE no es alias.`;
  for (let i = 0; i < texto.length; i += 3) r.agregar(texto.slice(i, i + 3));
  r.terminar();
  assert.equal(salida, 'Falta Ana Ficticia hoy. PEPE no es alias.');
  assert.equal(s.restaurar('PERSONA_000000'), 'un trabajador');
});

// ── Permisos y alcance ──────────────────────────────────────────────────────────────────
test('el líder recibe solo las herramientas de las secciones que tiene en Maestro_Menu', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const nombres = (await herramientasDisponibles('prueba.lider')).map((h) => h.declaracion.name).sort();
  assert.deepEqual(nombres, ['asistencia_novedades', 'asistencia_resumen', 'asistencia_sin_registro', 'facturacion_resumen', 'personal_activo']);
  assert.deepEqual(await herramientasDisponibles('prueba.sinrol'), []);
});

test('resumen de asistencia de hoy: solo la operación del líder y sin nombres', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const r = await herramienta('asistencia_resumen').ejecutar({ fecha: DIA }, await ctxDe('prueba.lider', 'Lider'));
  assert.deepEqual(r.operaciones.map((o) => o.operacion), ['OPERACION NORTE 1']);
  const [op] = r.operaciones;
  assert.equal(op.trabajadores_activos, 5);
  assert.equal(op.con_registro, 3);
  assert.equal(op.sin_registro, 2);
  // La incapacidad (salud) no se revela mientras "Habilitar salud" esté en NO.
  assert.ok(!JSON.stringify(r).toLowerCase().includes('incapacidad'));
  assert.equal(op.registros_por_novedad.Asistencia, 2);
  NOMBRES_FICTICIOS.forEach((n) => assert.ok(!JSON.stringify(r).includes(n)));
});

test('sin registro hoy: devuelve alias, nunca nombre ni cédula', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const ctx = await ctxDe('prueba.lider', 'Lider');
  const r = await herramienta('asistencia_sin_registro').ejecutar({ fecha: DIA }, ctx);
  assert.equal(r.total_sin_registro, 2);
  const json = JSON.stringify(r);
  NOMBRES_FICTICIOS.forEach((n) => assert.ok(!json.includes(n), `se filtró ${n}`));
  assert.ok(!/9000000\d\d/.test(json), 'se filtró una cédula');
  assert.ok(r.trabajadores.every((x) => /^PERSONA_[0-9A-F]{6}$/.test(x.persona)));
  const nombres = r.trabajadores.map((x) => ctx.seudonimos.restaurar(x.persona)).sort();
  assert.deepEqual(nombres, ['Diana Ficticia Cuatro', 'Esteban Ficticio Cinco']);
});

test('pedir una operación ajena se rechaza (acceso horizontal)', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const ctx = await ctxDe('prueba.lider', 'Lider');
  await assert.rejects(herramienta('asistencia_resumen').ejecutar({ operacion: 'OPERACION SUR 1' }, ctx), /no está entre las que usted puede consultar/);
  await assert.rejects(herramienta('personal_activo').ejecutar({ operacion: 'OPERACION NORTE 2' }, ctx), /no está entre/);
});

test('el líder de SUR solo ve SUR', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const r = await herramienta('personal_activo').ejecutar({}, await ctxDe('prueba.lider2', 'Lider 2'));
  assert.deepEqual(r.operaciones.map((o) => o.operacion), ['OPERACION SUR 1']);
  assert.equal(r.operaciones[0].total, 2);
});

test('novedades: excluye la asistencia normal, oculta la incapacidad y valida el rango', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const ctx = await ctxDe('prueba.lider', 'Lider');
  const r = await herramienta('asistencia_novedades').ejecutar({ desde: diasAntes(DIA, 2), hasta: DIA }, ctx);
  const tipos = r.novedades.map((n) => n.novedad).sort();
  assert.deepEqual(tipos, ['Falta injustificada', 'Novedad reservada (detalle no disponible en el asistente)', 'Permiso remunerado']);
  await assert.rejects(herramienta('asistencia_novedades').ejecutar({ desde: '2026-01-01', hasta: '2026-03-01' }, ctx), /rango máximo/);
  await assert.rejects(herramienta('asistencia_novedades').ejecutar({ desde: "2026-01-01' OR 1=1 --" }, ctx), /AAAA-MM-DD/);
});

test('personal activo por cargo, sin salarios', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const r = await herramienta('personal_activo').ejecutar({ agrupar_por: 'cargo' }, await ctxDe('prueba.lider', 'Lider'));
  assert.deepEqual(r.operaciones[0].por_cargo, {
    'Auxiliar de bodega': 2, Conductor: 1, Montacarguista: 1, 'Auxiliar de despachos': 1,
  });
  assert.ok(!/salari|1750905|2100000/i.test(JSON.stringify(r)));
});

// ── De punta a punta con modelo simulado ────────────────────────────────────────────────
test('el modelo recibe solo alias y el usuario ve los nombres reales', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const enviado = [];
  let ronda = 0;
  const cliente = {
    models: {
      async generateContentStream(req) {
        enviado.push(JSON.stringify(req.contents));
        ronda += 1;
        if (ronda === 1) {
          return (async function* f() { yield { candidates: [{ content: { parts: [{ functionCall: { name: 'asistencia_sin_registro', args: { fecha: DIA } } }] } }] }; }());
        }
        const resp = JSON.parse(enviado.at(-1)).at(-1).parts[0].functionResponse.response.resultado;
        const alias = resp.trabajadores.map((x) => x.persona);
        return (async function* f() {
          yield { candidates: [{ content: { parts: [{ text: `Hoy no han registrado: ${alias[0].slice(0, 9)}` }] } }] };
          yield { candidates: [{ content: { parts: [{ text: `${alias[0].slice(9)} y ${alias[1]}.` }] } }] };
        }());
      },
    },
  };
  const seudonimos = new Seudonimos('conv-prueba');
  const ia = { usuarioId: 'prueba.lider', rol: 'Lider', nombre: 'Fabio Prueba Lider' };
  const datos = { herramientas: await herramientasDisponibles('prueba.lider'), ctx: await contextoDatos(ia, seudonimos) };
  let visto = '';
  const r = await responder({
    cliente, modelo: 'falso', ia, alcance: new Map([['general', '*']]), pregunta: '¿Quién no ha marcado hoy?',
    ruta: '/nomina?tab=asistenciaynovedades', onTexto: (x) => { visto += x; }, datos, seudonimos,
  });
  const alModelo = enviado.join('\n');
  NOMBRES_FICTICIOS.forEach((n) => assert.ok(!alModelo.includes(n), `el modelo recibió ${n}`));
  assert.ok(!alModelo.includes('Fabio'), 'el modelo recibió el nombre del líder');
  assert.match(visto, /Diana Ficticia Cuatro|Esteban Ficticio Cinco/);
  assert.ok(!/PERSONA_/.test(visto), 'el usuario vio un alias');
  assert.equal(r.texto, visto);
  assert.match(r.textoModelo, /PERSONA_[0-9A-F]{6}/);
  assert.equal(Object.keys(r.alias).length, 2);
});

// ── Facturación ─────────────────────────────────────────────────────────────────────────
test('resumen de facturación: solo las operaciones del líder, subtotal por forma de pago', async (t) => {
  if (!disponible) return t.skip('base local apagada');
  const { HERRAMIENTAS_FACTURACION } = require('../src/services/asistente/datos/facturacion');
  const [[fila]] = await db.poolLectura().query("SELECT DATE_FORMAT(`Hora Inicio`, '%Y-%m-%d') AS dia FROM Dynamic_Servicios WHERE IdServicio = 'S-L-1'");
  const h = HERRAMIENTAS_FACTURACION[0];
  const ctx = await ctxDe('prueba.lider', 'Lider');
  const r = await h.ejecutar({ desde: diasAntes(fila.dia, 1), hasta: fila.dia }, ctx);
  assert.deepEqual(r.operaciones.map((o) => o.operacion), ['OPERACION NORTE 1']);
  const [op] = r.operaciones;
  assert.equal(op.servicios, 3);
  assert.equal(op.subtotal, 520000); // 2×50.000 + 120.000 + 3×100.000; el de hace 40 días queda fuera
  assert.deepEqual(op.por_forma_de_pago, {
    efectivo: { servicios: 1, subtotal: 100000 },
    transferencia: { servicios: 1, subtotal: 120000 },
    credito: { servicios: 1, subtotal: 300000 },
  });
  assert.ok(!/Cliente Ficticio|80000000/.test(JSON.stringify(r)), 'se filtró el cliente o su NIT');
  await assert.rejects(h.ejecutar({ operacion: 'OPERACION SUR 1' }, ctx), /no está entre/);
  await assert.rejects(h.ejecutar({ desde: '2026-01-01', hasta: '2026-12-01' }, ctx), /rango máximo/);
});
