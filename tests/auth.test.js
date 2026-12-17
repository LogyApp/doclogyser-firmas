'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'clave-de-prueba-super-larga-para-tests-12345';

const authService = require('../src/services/authService');
const { requerirSesion, requerirRol } = require('../src/middleware/sesion');

test('hashearClave y verificarClave usan salt único y validan correctamente', () => {
  const h1 = authService.hashearClave('Logyser2026!');
  const h2 = authService.hashearClave('Logyser2026!');
  assert.notEqual(h1, h2);
  assert.ok(h1.startsWith('scrypt$'));
  assert.equal(authService.verificarClave('Logyser2026!', h1), true);
  assert.equal(authService.verificarClave('OtraClave2026', h1), false);
  assert.equal(authService.verificarClave('Logyser2026!', 'formato-invalido'), false);
});

test('validarPoliticaClave exige longitud, letras, números y rechaza la identificación', () => {
  assert.ok(authService.validarPoliticaClave('abc123', '1117517812'));
  assert.ok(authService.validarPoliticaClave('sololetras', '1117517812'));
  assert.ok(authService.validarPoliticaClave('1234567890', '1117517812'));
  assert.ok(authService.validarPoliticaClave('1117517812', '1117517812'));
  assert.equal(authService.validarPoliticaClave('Logyser2026', '1117517812'), null);
});

test('sanitizarDestino permite rutas internas con query y bloquea open redirects', () => {
  assert.equal(authService.sanitizarDestino('/nomina?tab=retiros&id=42'), '/nomina?tab=retiros&id=42');
  assert.equal(authService.sanitizarDestino('//evil.com/phish'), '/home');
  assert.equal(authService.sanitizarDestino('https://evil.com'), '/home');
  assert.equal(authService.sanitizarDestino('/\\evil.com'), '/home');
  assert.equal(authService.sanitizarDestino('/login?next=/nomina'), '/home');
  assert.equal(authService.sanitizarDestino('/logout'), '/home');
  assert.equal(authService.sanitizarDestino('/nomina\r\nSet-Cookie: x=1'), '/home');
});

test('parsearCookies extrae la cookie de sesión correctamente', () => {
  const cookies = authService.parsearCookies({
    headers: { cookie: 'otra=1; logyser_session=abc.def.ghi; tema=oscuro' },
  });
  assert.equal(cookies.logyser_session, 'abc.def.ghi');
  assert.equal(cookies.tema, 'oscuro');
});

test('firmarTokenSesion y verificarTokenSesion firman y rechazan tokens alterados', () => {
  const token = authService.firmarTokenSesion(
    { usuarioId: 'Sistema', sessionVersion: 3, debeCambiarClave: true },
    12
  );
  const payload = authService.verificarTokenSesion(token);
  assert.equal(payload.uid, 'Sistema');
  assert.equal(payload.sv, 3);
  assert.equal(payload.dcc, 1);
  assert.equal(authService.verificarTokenSesion(token + 'x'), null);
});

test('extraerCedulaDeColaborador obtiene el número inicial antes de **', () => {
  assert.equal(authService.extraerCedulaDeColaborador('1117517812 ** WILLIAM PAREDES'), '1117517812');
  assert.equal(authService.extraerCedulaDeColaborador(''), null);
  assert.equal(authService.extraerCedulaDeColaborador('SIN FORMATO'), null);
});

test('requerirSesion redirige HTML a /login?next=... y responde 401 en API', () => {
  let redir = null;
  const mw = requerirSesion();
  mw(
    { sesion: null, originalUrl: '/nomina?tab=retiros', path: '/nomina', headers: { accept: 'text/html' } },
    { redirect: (code, url) => { redir = { code, url }; } },
    () => { assert.fail('No debía continuar sin sesión'); }
  );
  assert.deepEqual(redir, { code: 302, url: '/login?next=%2Fnomina%3Ftab%3Dretiros' });

  let apiResp = null;
  mw(
    { sesion: null, originalUrl: '/nomina/api/lista', path: '/api/lista', headers: { accept: 'application/json' } },
    { status: (code) => ({ json: (body) => { apiResp = { code, body }; } }) },
    () => { assert.fail('No debía continuar sin sesión en API'); }
  );
  assert.equal(apiResp.code, 401);
  assert.equal(apiResp.body.ok, false);
});

test('requerirSesion fuerza /cambiar-clave cuando debeCambiarClave = true y sobrescribe ?usuario= manipulado', () => {
  let redir = null;
  const mw = requerirSesion();
  mw(
    {
      sesion: { id: 'Juan - 101', rol: 'Lider', debeCambiarClave: true },
      originalUrl: '/facturacion',
      path: '/facturacion',
      query: { usuario: 'Sistema' },
      headers: { accept: 'text/html' },
    },
    { redirect: (code, url) => { redir = { code, url }; } },
    () => { assert.fail('Debía forzar cambio de clave'); }
  );
  assert.deepEqual(redir, { code: 302, url: '/cambiar-clave?next=%2Ffacturacion' });

  let paso = false;
  const req = {
    sesion: { id: 'Juan - 101', rol: 'Lider', debeCambiarClave: false },
    originalUrl: '/facturacion?usuario=Sistema',
    path: '/facturacion',
    query: { usuario: 'Sistema' },
    headers: { accept: 'text/html' },
  };
  mw(req, {}, () => { paso = true; });
  assert.equal(paso, true);
  assert.equal(req.query.usuario, 'Juan - 101');
});

test('requerirRol valida roles sin distinguir mayúsculas ni tildes', () => {
  let ok = false;
  requerirRol('Sistema')(
    { sesion: { id: 'Sistema', rol: 'sistema' } },
    {},
    () => { ok = true; }
  );
  assert.equal(ok, true);

  let status = null;
  requerirRol('Sistema')(
    { sesion: { id: 'Otro', rol: 'Lider' } },
    { status: (c) => ({ json: () => { status = c; } }) },
    () => { assert.fail('No debía permitir rol Lider'); }
  );
  assert.equal(status, 403);
});

test('la migración de Fase 1 es idempotente, incluye Descripcion y no altera Maestro_Usuarios', () => {
  const sql = fs.readFileSync(
    path.join(__dirname, '..', 'migraciones', '2026-12-15_autenticacion_sesion.sql'),
    'utf8'
  );
  assert.match(sql, /CREATE TABLE IF NOT EXISTS Auth_Usuarios/i);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS Auth_Tokens_Recuperacion/i);
  assert.match(sql, /INSERT IGNORE INTO Auth_Usuarios/i);
  assert.match(sql, /900318733/);
  assert.match(sql, /Descripcion/i);
  assert.doesNotMatch(sql, /ALTER TABLE\s+`?Maestro_Usuarios`?/i);
});

test('authService llama a auditoria.registrar con 3 argumentos (conn, ctx, evento)', () => {
  const src = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'services', 'authService.js'),
    'utf8'
  );
  const llamadas = src.match(/auditoria\.registrar\([\s\S]*?\);/g) || [];
  assert.equal(llamadas.length, 3);
  for (const l of llamadas) {
    assert.match(l, /usuarioId:/);
    assert.match(l, /modulo:\s*'configuracion'/);
  }
});

test('atajos legados de PWA con ?usuario= redirigen a /login o /home y manifest fija start_url /home', async () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(__dirname, '..', 'public', 'manifest.webmanifest'), 'utf8')
  );
  assert.equal(manifest.start_url, '/home');

  const mw = requerirSesion();

  // Sin sesión + atajo legado /facturacion?usuario=Juan -> /login (sin next)
  let redir1 = null;
  await mw(
    {
      method: 'GET',
      path: '/facturacion',
      originalUrl: '/facturacion?usuario=Juan',
      headers: { accept: 'text/html' },
      query: { usuario: 'Juan' },
      sesion: null,
    },
    { redirect: (_c, url) => { redir1 = url; } },
    () => {}
  );
  assert.equal(redir1, '/login');

  // Con sesión + atajo legado /facturacion?usuario=Juan -> /home
  let redir2 = null;
  await mw(
    {
      method: 'GET',
      path: '/facturacion',
      originalUrl: '/facturacion?usuario=Juan',
      headers: { accept: 'text/html' },
      query: { usuario: 'Juan' },
      sesion: { id: 'Real - 1', debeCambiarClave: false },
    },
    { redirect: (_c, url) => { redir2 = url; } },
    () => {}
  );
  assert.equal(redir2, '/home');

  // Enlace profundo con otros parámetros (/facturacion?usuario=Juan&tab=recibos&idrecibo=123) NO redirige al Home
  let nextLlamado = false;
  const reqDeep = {
    method: 'GET',
    path: '/facturacion',
    originalUrl: '/facturacion?usuario=Juan&tab=recibos&idrecibo=123',
    headers: { accept: 'text/html' },
    query: { usuario: 'Juan', tab: 'recibos', idrecibo: '123' },
    sesion: { id: 'Real - 1', debeCambiarClave: false },
  };
  await mw(reqDeep, { redirect: () => { throw new Error('No debía redirigir'); } }, () => { nextLlamado = true; });
  assert.equal(nextLlamado, true);
  assert.equal(reqDeep.query.usuario, 'Real - 1');
});
