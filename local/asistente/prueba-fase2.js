// Prueba de punta a punta de la fase 2 contra el servidor LOCAL (scripts/dev-asistente.js) y MailHog.
// Uso: node local/asistente/prueba-fase2.js
// Nota: hay un límite de 3 enlaces por usuario cada 15 minutos; si se corre más de 3 veces seguidas,
// espere 15 minutos.
const assert = require('node:assert/strict');
const path = require('path');

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env.asistente.local') });
if (!['127.0.0.1', 'localhost'].includes(process.env.DB_HOST)) {
  console.error('Esta prueba solo corre contra la base LOCAL.');
  process.exit(1);
}
const db = require('../../src/services/asistente/db');

const BASE = 'http://127.0.0.1:3000';
const MAILHOG = 'http://127.0.0.1:8025';
const resultados = [];

async function paso(nombre, fn) {
  try { await fn(); resultados.push(['✔', nombre]); } catch (err) { resultados.push(['✖', `${nombre} → ${err.message}`]); }
}

function decodificarQP(texto) {
  return texto.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
}

async function correosPara(email) {
  const d = await (await fetch(`${MAILHOG}/api/v2/search?kind=to&query=${encodeURIComponent(email)}`)).json();
  return d.items || [];
}

// El correo se envía después de responder: se espera hasta 5 s a que llegue la cantidad esperada.
async function esperarCorreos(email, cantidad) {
  for (let i = 0; i < 25; i++) {
    if ((await correosPara(email)).length >= cantidad) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  await new Promise((r) => setTimeout(r, 500)); // margen por si llegan más de los esperados
  return correosPara(email);
}

async function tokenDelCorreo(email) {
  const items = await esperarCorreos(email, 1);
  assert.ok(items.length, `no llegó correo a ${email} (¿límite de 3 enlaces en 15 min?)`);
  const m = decodificarQP(items[0].Content.Body).match(/\/asistente\/entrar\?t=([A-Za-z0-9_-]+)/);
  assert.ok(m, 'el correo no trae el enlace');
  return m[1];
}

async function activar(usuario) {
  const r = await fetch(`${BASE}/asistente/api/activar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario }) });
  return r.json();
}

async function disponible(usuario) {
  return (await (await fetch(`${BASE}/asistente/api/disponible?usuario=${encodeURIComponent(usuario)}`)).json()).disponible;
}

async function entrar(token) {
  const r = await fetch(`${BASE}/asistente/entrar`, {
    method: 'POST', redirect: 'manual',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: `t=${encodeURIComponent(token)}`,
  });
  const set = r.headers.get('set-cookie') || '';
  const m = set.match(/ia_sid=([^;]+)/);
  return { status: r.status, cookie: m ? `ia_sid=${m[1]}` : null, setCookie: set };
}

// Pide el enlace, lo abre y devuelve { cookie, csrf, estado }.
async function iniciarSesion(usuario, email) {
  await activar(usuario);
  const s = await entrar(await tokenDelCorreo(email));
  assert.equal(s.status, 200, `no pudo entrar ${usuario}`);
  const estado = await (await fetch(`${BASE}/asistente/api/estado`, { headers: { cookie: s.cookie } })).json();
  return { cookie: s.cookie, csrf: estado.csrf, estado };
}

function preguntar(cookie, csrf) {
  return fetch(`${BASE}/asistente/api/mensaje`, {
    method: 'POST', headers: { cookie, 'Content-Type': 'application/json', ...(csrf ? { 'X-CSRF-Token': csrf } : {}) },
    body: JSON.stringify({ texto: '¿Qué significa que un retiro esté En proceso?', ruta: '/nomina?tab=retiro' }),
  });
}

// root SOLO de la base LOCAL de Docker: para cambiar el modo de entrada y simular cambios de rol.
const raiz = require('mysql2/promise').createPool({
  host: process.env.DB_HOST, port: Number(process.env.DB_PORT), database: process.env.DB_NAME,
  user: 'root', password: process.env.LOCAL_MYSQL_ROOT_PASSWORD,
});
const CONCEPTO_CORREO = 'Verificación por correo';

// Cambia el modo de entrada. El servidor guarda la configuración 60 s en memoria: se espera a que la tome.
async function fijarVerificacionCorreo(valor) {
  const [[fila]] = await raiz.query("SELECT Parametro FROM Config_Parametros WHERE Modulo = 'asistente' AND Seccion = 'Acceso' AND Concepto = ?", [CONCEPTO_CORREO]);
  if (fila && fila.Parametro === valor) return;
  await raiz.query("UPDATE Config_Parametros SET Parametro = ? WHERE Modulo = 'asistente' AND Seccion = 'Acceso' AND Concepto = ?", [valor, CONCEPTO_CORREO]);
  console.log(`(cambiando "${CONCEPTO_CORREO}" a ${valor}; esperando 61 s a que el servidor lo tome)`);
  await new Promise((r) => setTimeout(r, 61000));
}

function entrarDirecto(usuario, extra = {}) {
  return fetch(`${BASE}/asistente/api/entrar-directo`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(extra.headers || {}) },
    body: extra.body !== undefined ? extra.body : JSON.stringify({ usuario }),
  });
}
const cookieDe = (r) => { const m = (r.headers.get('set-cookie') || '').match(/ia_sid=([^;]+)/); return m ? `ia_sid=${m[1]}` : null; };

async function main() {
  const [[original]] = await raiz.query("SELECT Parametro FROM Config_Parametros WHERE Modulo = 'asistente' AND Seccion = 'Acceso' AND Concepto = ?", [CONCEPTO_CORREO]);
  try {
    await probarEntradaDirecta();
    await probarEntradaPorCorreo();
  } finally {
    if (original) await raiz.query("UPDATE Config_Parametros SET Parametro = ? WHERE Modulo = 'asistente' AND Seccion = 'Acceso' AND Concepto = ?", [original.Parametro, CONCEPTO_CORREO]);
    await raiz.end();
  }
  await db.cerrar();
  resultados.forEach(([marca, texto]) => console.log(`${marca} ${texto}`));
  const fallos = resultados.filter(([m]) => m === '✖').length;
  console.log(`\n${resultados.length - fallos} de ${resultados.length} pruebas pasaron.`);
  console.log('(Si cambió el modo de entrada, el servidor vuelve al valor original en máximo 60 s.)');
  process.exit(fallos ? 1 : 0);
}

// ── Modo "Verificación por correo" = NO: el líder entra directo, nadie más ────────────────
async function probarEntradaDirecta() {
  await fijarVerificacionCorreo('NO');

  await paso('[Directo] Un líder entra sin correo y queda con su propia sesión', async () => {
    const r = await entrarDirecto('prueba.lider');
    assert.equal(r.status, 200);
    const cookie = cookieDe(r);
    assert.ok(cookie, 'no recibió cookie');
    const est = await (await fetch(`${BASE}/asistente/api/estado`, { headers: { cookie } })).json();
    assert.equal(est.usuarioId, 'prueba.lider');
    assert.equal(est.usaChat, true);
    await fetch(`${BASE}/asistente/api/salir`, { method: 'POST', headers: { cookie, 'X-CSRF-Token': est.csrf } });
  });

  await paso('[Directo] Auxiliar, CoordinadorR, Sistema, sin rol e inexistente NO entran', async () => {
    for (const u of ['prueba.auxiliar', 'prueba.coordR', 'prueba.sistema', 'prueba.sinrol', 'usuario.que.no.existe', '']) {
      const r = await entrarDirecto(u);
      assert.equal(r.status, 403, `${u || '(vacío)'} entró`);
      assert.equal(cookieDe(r), null);
    }
  });

  await paso('[Directo] Solo acepta JSON (un formulario de otro sitio no abre sesión)', async () => {
    const r = await entrarDirecto(null, { headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'usuario=prueba.lider' });
    assert.equal(r.status, 415);
  });

  await paso('[Directo] Si el líder deja de serlo, ya no entra ni le sirve la sesión', async () => {
    const r = await entrarDirecto('prueba.lider');
    const cookie = cookieDe(r);
    try {
      await raiz.query("UPDATE Maestro_Usuarios SET Rol = 'Auxiliar' WHERE ID = 'prueba.lider'");
      assert.equal((await fetch(`${BASE}/asistente/api/estado`, { headers: { cookie } })).status, 401);
      assert.equal((await entrarDirecto('prueba.lider')).status, 403);
    } finally {
      await raiz.query("UPDATE Maestro_Usuarios SET Rol = 'Lider' WHERE ID = 'prueba.lider'");
    }
  });
}

async function probarEntradaPorCorreo() {
  await fijarVerificacionCorreo('SI');

  await paso('[Correo] Con verificación por correo encendida, no se puede entrar directo', async () => {
    const r = await entrarDirecto('prueba.lider');
    assert.equal(r.status, 403);
    assert.equal((await r.json()).codigo, 'requiere_correo');
  });

  await fetch(`${MAILHOG}/api/v1/messages`, { method: 'DELETE' });
  let cookie; let csrf;

  // ── Quién puede usar el asistente ────────────────────────────────────────────────────
  await paso('Los líderes (Lider, Lider 2) ven el asistente', async () => {
    assert.equal(await disponible('prueba.lider'), true);
    assert.equal(await disponible('prueba.lider2'), true);
  });

  await paso('Auxiliar, CoordinadorR, sin rol e inexistente NO ven el asistente', async () => {
    for (const u of ['prueba.auxiliar', 'prueba.coordR', 'prueba.sinrol', 'usuario.que.no.existe']) {
      assert.equal(await disponible(u), false, `${u} lo ve`);
    }
  });

  await paso('Respuesta de activación idéntica para líder, no líder e inexistente', async () => {
    const a = await activar('prueba.lider');
    const b = await activar('prueba.auxiliar');
    const c = await activar('usuario.que.no.existe');
    assert.equal(a.mensaje, b.mensaje);
    assert.equal(a.mensaje, c.mensaje);
  });

  await paso('Solo el líder recibe correo, y en su correo registrado', async () => {
    assert.equal((await esperarCorreos('fabio.lider@ejemplo.local', 1)).length, 1);
    assert.equal((await correosPara('dario.aux@ejemplo.local')).length, 0);
  });

  // ── Enlace y sesión ──────────────────────────────────────────────────────────────────
  let token;
  await paso('Abrir el enlace (GET) NO lo consume: solo muestra el botón', async () => {
    token = await tokenDelCorreo('fabio.lider@ejemplo.local');
    const r = await fetch(`${BASE}/asistente/entrar?t=${token}`);
    assert.equal(r.status, 200);
    assert.match(await r.text(), /Activar el asistente/);
  });

  await paso('Pulsar el botón crea la sesión con cookie HttpOnly, Secure, SameSite=Strict', async () => {
    const r = await entrar(token);
    assert.equal(r.status, 200);
    assert.ok(r.cookie, 'no hubo cookie');
    assert.match(r.setCookie, /HttpOnly/i);
    assert.match(r.setCookie, /Secure/i);
    assert.match(r.setCookie, /SameSite=Strict/i);
    cookie = r.cookie;
  });

  await paso('El mismo enlace no sirve dos veces', async () => {
    const r = await entrar(token);
    assert.equal(r.status, 400);
    assert.equal(r.cookie, null);
  });

  await paso('Un token inventado no abre sesión', async () => {
    assert.equal((await entrar('tokenInventado123')).status, 400);
  });

  await paso('Con sesión: estado devuelve el líder y que usa el chat', async () => {
    const r = await fetch(`${BASE}/asistente/api/estado`, { headers: { cookie } });
    const d = await r.json();
    assert.equal(r.status, 200);
    assert.equal(d.rol, 'Lider');
    assert.equal(d.usaChat, true);
    csrf = d.csrf;
  });

  await paso('Suplantación: ?usuario= y X-Usuario de Sistema NO cambian la identidad', async () => {
    const r = await fetch(`${BASE}/asistente/api/estado?usuario=prueba.sistema`, { headers: { cookie, 'x-usuario': 'prueba.sistema' } });
    assert.equal((await r.json()).rol, 'Lider');
  });

  await paso('Sin cookie: 401', async () => {
    assert.equal((await fetch(`${BASE}/asistente/api/estado?usuario=prueba.sistema`)).status, 401);
  });

  await paso('Cookie alterada: 401', async () => {
    assert.equal((await fetch(`${BASE}/asistente/api/estado`, { headers: { cookie: `${cookie}x` } })).status, 401);
  });

  // ── Chat ─────────────────────────────────────────────────────────────────────────────
  await paso('Mensaje sin token CSRF: 403', async () => {
    assert.equal((await preguntar(cookie)).status, 403);
  });

  await paso('Líder con CSRF: responde (o avisa que falta el modelo si no hay llave)', async () => {
    const r = await preguntar(cookie, csrf);
    if (r.status === 503) assert.equal((await r.json()).codigo, 'sin_modelo');
    else assert.match(r.headers.get('content-type'), /text\/event-stream/);
  });

  await paso('Un líder no puede revisar fichas', async () => {
    assert.equal((await fetch(`${BASE}/asistente/api/admin/fichas`, { headers: { cookie } })).status, 403);
  });

  // ── Revisores: entran solo a aprobar fichas, sin chat ────────────────────────────────
  let nomina;
  await paso('Revisor de Nómina (no líder) entra, pero NO puede usar el chat', async () => {
    nomina = await iniciarSesion('prueba.nomina', 'beto.nomina@ejemplo.local');
    assert.equal(nomina.estado.usaChat, false);
    assert.equal(nomina.estado.revisaFichas, true);
    const r = await preguntar(nomina.cookie, nomina.csrf);
    assert.equal(r.status, 403);
    assert.equal((await r.json()).codigo, 'sin_chat');
    assert.equal((await fetch(`${BASE}/asistente/api/conversaciones`, { headers: { cookie: nomina.cookie } })).status, 403);
  });

  await paso('Revisor de Nómina ve solo fichas de su área', async () => {
    const d = await (await fetch(`${BASE}/asistente/api/admin/fichas`, { headers: { cookie: nomina.cookie } })).json();
    assert.deepEqual(d.areas, ['nomina']);
    assert.ok(d.fichas.length > 0 && d.fichas.every((f) => f.revisor_area === 'nomina'));
  });

  await paso('Aprobar ficha sin CSRF: 403', async () => {
    const d = await (await fetch(`${BASE}/asistente/api/admin/fichas`, { headers: { cookie: nomina.cookie } })).json();
    const r = await fetch(`${BASE}/asistente/api/admin/fichas/${d.fichas[0].id}/aprobar`, { method: 'POST', headers: { cookie: nomina.cookie } });
    assert.equal(r.status, 403);
  });

  await paso('Sistema aprueba fichas de cualquier área; Nómina no puede aprobar la de SST', async () => {
    const s = await iniciarSesion('prueba.sistema', 'ana.sistema@ejemplo.local');
    assert.equal(s.estado.usaChat, false, 'Sistema no es líder: no debe usar el chat');
    const d = await (await fetch(`${BASE}/asistente/api/admin/fichas`, { headers: { cookie: s.cookie } })).json();
    const sst = d.fichas.find((f) => f.revisor_area === 'sst');
    // Se parte de borrador (la ficha pudo quedar aprobada en una demo local).
    await raiz.query("UPDATE IA_Fichas SET estado = 'borrador', aprobada_por = NULL, fecha_aprobacion = NULL WHERE id = ?", [sst.id]);
    const porNomina = await fetch(`${BASE}/asistente/api/admin/fichas/${sst.id}/aprobar`, { method: 'POST', headers: { cookie: nomina.cookie, 'X-CSRF-Token': nomina.csrf } });
    assert.equal(porNomina.status, 409, 'Nómina pudo aprobar una ficha de SST');
    const porSistema = await fetch(`${BASE}/asistente/api/admin/fichas/${sst.id}/aprobar`, { method: 'POST', headers: { cookie: s.cookie, 'X-CSRF-Token': s.csrf } });
    assert.equal(porSistema.status, 200);
    const devolver = await fetch(`${BASE}/asistente/api/admin/fichas/${sst.id}/devolver`, { method: 'POST', headers: { cookie: s.cookie, 'X-CSRF-Token': s.csrf } });
    assert.equal(devolver.status, 200);
  });

  // ── Límite de enlaces ────────────────────────────────────────────────────────────────
  await paso('Límite: máximo 3 enlaces por usuario cada 15 minutos', async () => {
    const [[{ previos }]] = await db.poolRegistro().query(
      "SELECT COUNT(*) AS previos FROM IA_Enlaces WHERE usuario_id = 'prueba.lider2' AND creado > NOW() - INTERVAL 15 MINUTE",
    );
    const esperados = Math.max(0, 3 - Number(previos));
    for (let i = 0; i < 5; i++) await activar('prueba.lider2');
    const recibidos = (await esperarCorreos('gina.lider2@ejemplo.local', esperados)).length;
    assert.equal(recibidos, esperados, `ya tenía ${previos}; debían llegar ${esperados}`);
  });

  // ── Si a un líder le quitan el rol, pierde el acceso de inmediato ────────────────────
  await paso('Si el líder deja de serlo, su sesión deja de servir al instante', async () => {
    // Se usa root solo en la base LOCAL de Docker para simular el cambio de rol y se revierte.
    try {
      await raiz.query("UPDATE Maestro_Usuarios SET Rol = 'Auxiliar' WHERE ID = 'prueba.lider'");
      assert.equal((await fetch(`${BASE}/asistente/api/estado`, { headers: { cookie } })).status, 401);
    } finally {
      await raiz.query("UPDATE Maestro_Usuarios SET Rol = 'Lider' WHERE ID = 'prueba.lider'");
    }
    assert.equal((await fetch(`${BASE}/asistente/api/estado`, { headers: { cookie } })).status, 200);
  });

  await paso('Cerrar sesión invalida la cookie', async () => {
    const r = await fetch(`${BASE}/asistente/api/salir`, { method: 'POST', headers: { cookie, 'X-CSRF-Token': csrf } });
    assert.equal(r.status, 200);
    assert.equal((await fetch(`${BASE}/asistente/api/estado`, { headers: { cookie } })).status, 401);
  });
}

main().catch((err) => { console.error(err); process.exit(1); });
