const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

// El pool de mysql2 no se conecta hasta la primera consulta: estas pruebas no tocan la base.
const auditoria = require('../src/services/auditoria');

test('calcularCambios devuelve solo las columnas que cambiaron, con antes y después', () => {
  const antes = { IdServicio: 'A1', Estado: 'Yellow', 'Valor Unitario': 85000, Notas: null };
  const despues = { IdServicio: 'A1', Estado: 'Green', 'Valor Unitario': 92000, Notas: '' };
  assert.deepEqual(auditoria.calcularCambios(antes, despues), {
    Estado: { antes: 'Yellow', despues: 'Green' },
    'Valor Unitario': { antes: 85000, despues: 92000 },
  });
});

test('calcularCambios devuelve null si nada cambió (null, vacío y mismo valor en texto o número)', () => {
  assert.equal(auditoria.calcularCambios({ a: 1, b: null, c: 'x' }, { a: '1', b: '', c: 'x' }), null);
});

test('calcularCambios compara fechas por su valor en hora de Colombia', () => {
  const d1 = new Date('2026-12-02T13:00:00Z');
  const d2 = new Date('2026-12-02T13:00:00Z');
  assert.equal(auditoria.calcularCambios({ f: d1 }, { f: d2 }), null);
  const c = auditoria.calcularCambios({ f: d1 }, { f: new Date('2026-12-02T14:30:00Z') });
  assert.deepEqual(c, { f: { antes: '2026-12-02 08:00:00', despues: '2026-12-02 09:30:00' } });
});

test('las contraseñas y tokens nunca se guardan con su valor', () => {
  const c = auditoria.calcularCambios({ Contraseña: 'vieja', Token: 'a' }, { Contraseña: 'nueva', Token: 'a' });
  assert.deepEqual(c, { Contraseña: { antes: '(modificado)', despues: '(modificado)' } });
});

test('los textos largos (base64, firmas) se resumen', () => {
  const firma = 'data:image/png;base64,' + 'A'.repeat(2000);
  assert.match(auditoria.valorAuditable('Firma_Recibido', firma), /^\(texto largo, \d+ caracteres\)$/);
});

test('filaComoCambios deja la fila completa como "antes" (eliminar) sin columnas vacías', () => {
  assert.deepEqual(auditoria.filaComoCambios({ Id: 'R1', Nit: 900, Email: null }, 'antes'), {
    Id: { antes: 'R1', despues: null },
    Nit: { antes: 900, despues: null },
  });
});

test('construirFiltro siempre limita a los módulos permitidos', () => {
  const f = auditoria.construirFiltro(['facturacion', 'nomina'], { desde: '2026-12-01', accion: 'EDITAR' });
  assert.match(f.where, /^modulo IN \(\?,\?\)/);
  assert.deepEqual(f.params.slice(0, 2), ['facturacion', 'nomina']);
  // Pedir un módulo no permitido no devuelve nada (la ruta responde 403)
  assert.equal(auditoria.construirFiltro(['facturacion'], { modulo: 'nomina' }), null);
  assert.equal(auditoria.construirFiltro([], {}), null);
});

test('construirFiltro ignora fechas y acciones mal formadas', () => {
  const f = auditoria.construirFiltro(['facturacion'], { desde: "2026-12-01' OR 1=1", accion: 'BORRAR' });
  assert.equal(f.where, 'modulo IN (?)');
});

test('registrar rechaza módulos y acciones desconocidas y no escribe si no hay cambios', async () => {
  const ctx = auditoria.contextoProceso('prueba');
  const falso = { execute: async () => { throw new Error('no debería escribir'); } };
  await assert.rejects(auditoria.registrar(falso, ctx, { modulo: 'otro', tabla: 't', registroId: '1', accion: 'EDITAR', cambios: { a: {} } }));
  await assert.rejects(auditoria.registrar(falso, ctx, { modulo: 'facturacion', tabla: 't', registroId: '1', accion: 'BORRAR', cambios: { a: {} } }));
  assert.equal(await auditoria.registrar(falso, ctx, { modulo: 'facturacion', tabla: 't', registroId: '1', accion: 'EDITAR', cambios: null }), false);
});

test('registrar guarda un evento con el JSON de cambios y el usuario del contexto', async () => {
  let sql; let params;
  const conn = { execute: async (s, p) => { sql = s; params = p; } };
  const ctx = auditoria.contexto({ headers: { 'x-forwarded-for': '1.2.3.4, 10.0.0.1' }, query: {} },
    { usuarioId: 'u1', usuarioNombre: 'Ana', rol: 'Facturación' });
  await auditoria.registrar(conn, ctx, {
    modulo: 'facturacion', seccion: 'Servicios', tabla: 'Dynamic_Servicios', registroId: 'S1', referencia: 'R-10',
    accion: 'EDITAR', cambios: { Estado: { antes: 'Yellow', despues: 'Green' } },
  });
  assert.match(sql, /INSERT INTO Auditoria_Cambios/);
  assert.equal(params[2], 'u1');
  assert.equal(params[3], 'Ana');
  assert.equal(params[5], 'facturacion');
  assert.equal(params[9], 'R-10');
  assert.equal(JSON.parse(params[11]).Estado.despues, 'Green');
  assert.equal(params[14], '1.2.3.4');
});

test('la migración crea la tabla, los permisos con Descripcion y el menú, y se puede repetir', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'migraciones', '2026-12-02_auditoria_cambios.sql'), 'utf8');
  assert.match(sql, /CREATE TABLE IF NOT EXISTS Auditoria_Cambios/);
  assert.match(sql, /INSERT INTO Config_Parametros \(Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion\)/);
  assert.match(sql, /WHERE NOT EXISTS/);
  assert.match(sql, /INSERT INTO Maestro_Menu/);
});

test('Facturación audita editar y eliminar recibos y servicios, y la anulación', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'facturacion.js'), 'utf8');
  assert.match(src, /auditoria\.editarFila\([^)]*\)?[\s\S]{0,200}tabla: 'Dynamic_Recibos'/);
  assert.match(src, /auditoria\.eliminarFila\([\s\S]{0,200}tabla: 'Dynamic_Recibos'[\s\S]{0,400}hijos:/);
  assert.equal((src.match(/tabla: 'Dynamic_Servicios', llave: 'IdServicio'/g) || []).length, 5); // editar, eliminar, anular, pasar varios a un recibo y los hijos del recibo
  assert.match(src, /motivo: `Anulación: \$\{nota\}`/);
});

test('Fase 2: transferencias, bloqueo masivo y firma del cliente quedan en la auditoría', () => {
  const leer = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
  const transf = leer('services/transferenciasService.js');
  assert.match(transf, /auditoria\.editarFilas\([\s\S]{0,200}modulo: 'contabilidad', seccion: 'Transferencias'/);
  assert.match(transf, /auditoria\.editarFila\([\s\S]{0,200}modulo: 'contabilidad', seccion: 'Transferencias'/);
  assert.match(leer('routes/bloqueodatos.js'), /auditoria\.registrar\(conn, auditoria\.contexto\(req, acceso\)[\s\S]{0,200}seccion: 'Bloqueo_datos'/);
  assert.match(leer('routes/reciboPublico.js'), /usuarioId: 'cliente-enlace-publico'/);
});

test('la pantalla de auditoría usa la barra lateral, el menú OTROS y el perfil como los demás módulos', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'views', 'auditoria', 'index.html'), 'utf8');
  assert.match(html, /class="sidebar" id="sidebar"/);
  assert.match(html, /class="brand-logo-app"/);
  assert.match(html, /app-launcher-profile\.js/);
  assert.match(html, /const CONFIG = __CONFIG__;/);
  const launcher = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'app-launcher-profile.js'), 'utf8');
  assert.match(launcher, /'configuracion', 'auditoria'\]/);
});

test('la migración de la fase 2 conserva los últimos 4 meses antes de borrar la tabla vieja', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'migraciones', '2026-12-02_retirar_logueo_servicios.sql'), 'utf8');
  const copia = sql.indexOf('INSERT IGNORE INTO Dynamic_Logueo_Servicios_Hist');
  const borrado = sql.indexOf('DROP TABLE IF EXISTS Dynamic_Logueo_Servicios;');
  assert.ok(copia > 0 && borrado > copia, 'la copia debe ir antes del DROP TABLE');
  assert.match(sql, /INTERVAL 4 MONTH/);
});

test('editarFilas deja un evento por cada fila que cambió, con el mismo request_id', async () => {
  // Se simula la conexión: antes, UPDATE, después e inserciones
  const insertados = [];
  const filasAntes = [{ IdServicio: 'S1', V: 'NO' }, { IdServicio: 'S2', V: 'SI' }];
  const filasDespues = [{ IdServicio: 'S1', V: 'SI' }, { IdServicio: 'S2', V: 'SI' }];
  let lecturas = 0;
  const conn = {
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {},
    query: async () => [lecturas++ === 0 ? filasAntes : filasDespues],
    execute: async (sql, p) => { insertados.push(p); },
  };
  const pool = require('../src/services/db');
  const original = pool.getConnection;
  pool.getConnection = async () => conn;
  try {
    const ctx = auditoria.contextoProceso('prueba');
    await auditoria.editarFilas(ctx, { modulo: 'contabilidad', seccion: 'Transferencias', tabla: 'Dynamic_Servicios', llave: 'IdServicio', ids: ['S1', 'S2'] },
      async () => {});
    assert.equal(insertados.length, 1); // S2 no cambió
    assert.equal(insertados[0][8], 'S1');
    assert.equal(insertados[0][15], ctx.requestId);
  } finally {
    pool.getConnection = original;
  }
});

test('el filtro "bajadas de valor" busca Cantidad o Valor Unitario que bajaron y excluye las formas de pago configuradas', () => {
  const f = auditoria.construirFiltro(['facturacion'], { bajadas: true, formasExcluidas: '3,7' });
  assert.match(f.where, /tabla = 'Dynamic_Servicios' AND accion = 'EDITAR'/);
  assert.match(f.where, /\$\."Valor Unitario"\.despues/);
  assert.match(f.where, /\$\."Cantidad"\.antes/);
  assert.match(f.where, /FIND_IN_SET/);
  assert.equal(f.params[f.params.length - 1], '3,7');
});

test('la migración de bajadas de valor deja el parámetro de formas de pago y no crea la vista vieja', () => {
  const sql = fs.readFileSync(path.join(__dirname, '..', 'migraciones', '2026-12-03_auditoria_bajadas_valor.sql'), 'utf8');
  assert.match(sql, /INSERT INTO Config_Parametros \(Modulo, Seccion, Concepto, Condicion, Parametro, Descripcion\)/);
  assert.doesNotMatch(sql, /CREATE OR REPLACE VIEW/);
  assert.match(sql, /DROP VIEW IF EXISTS Auditoria_Servicios;/);
});

test('Fase 3: la ficha del trabajador en Talent Hub audita sus 7 secciones y la condición, sin columnas de ruido', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'talenthub.js'), 'utf8');
  ['Colaboradores', 'Exámenes', 'Datos generales', 'Información personal', 'Dotación', 'Información bancaria', 'Seguridad social']
    .forEach((sec) => assert.ok(src.includes(`'${sec}', (conn) => conn.execute(`), `falta auditar ${sec}`));
  assert.match(src, /seccion: 'Sociodemográfica - Condición'/);
  assert.match(src, /AUDIT_IGNORAR_TRABAJADOR = \['usuarioactualiza', 'Fecha Actualización', 'Fecha de Actualización'\]/);
});

test('Fase 3: borrar un trabajador y cambiar su cédula quedan en la auditoría (Integridad y Talent Hub)', () => {
  ['integridad.js', 'talenthub.js'].forEach((f) => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', f), 'utf8');
    assert.match(src, /accion: 'ELIMINAR', cambios: cambiosAuditoria/, `${f}: falta auditar la eliminación`);
    assert.match(src, /Cambio de identificación en todas las tablas \(Integridad\)/, `${f}: falta auditar el cambio de cédula`);
    assert.match(src, /resumenTrabajadorParaAuditoria/, `${f}: la eliminación debe guardar solo un resumen`);
  });
});

test('Fase 3: Configuración audita parámetros y menú (crear, editar y eliminar) dentro de su transacción', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', 'configuracion.js'), 'utf8');
  assert.equal((src.match(/auditoria\.registrarCreacionEn\(conn/g) || []).length, 2);
  assert.equal((src.match(/auditoria\.editarFilaEn\(conn/g) || []).length, 2);
  assert.match(src, /auditoria\.eliminarFila\(auditoria\.contexto\(req, acceso\), metaParametro/);
  assert.match(src, /auditoria\.eliminarFilaEn\(conn, auditoria\.contexto\(req, acceso\), metaMenu/);
  ['talenthub.js', 'inventario.js'].forEach((f) => {
    const s2 = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', f), 'utf8');
    assert.match(s2, /tabla: 'Config_Parametros', llave: 'id'/, `${f}: faltan los parámetros del módulo`);
  });
});

test('editarFilaEn registra con la conexión recibida, sin abrir otra transacción', async () => {
  const insertados = [];
  let lecturas = 0;
  const conn = {
    query: async () => [[lecturas++ === 0 ? { id: 7, Parametro: 'Sistema' } : { id: 7, Parametro: 'Sistema, Nomina' }]],
    execute: async (sql, p) => { if (/INSERT INTO Auditoria_Cambios/.test(sql)) insertados.push(p); return [{ affectedRows: 1 }]; },
    beginTransaction: async () => { throw new Error('no debe abrir transacción'); },
  };
  const r = await auditoria.editarFilaEn(conn, auditoria.contextoProceso('prueba'),
    { modulo: 'configuracion', seccion: 'Parámetros', tabla: 'Config_Parametros', llave: 'id', registroId: 7 },
    (c) => c.execute('UPDATE Config_Parametros SET Parametro = ? WHERE id = ?', ['Sistema, Nomina', 7]));
  assert.equal(r[0].affectedRows, 1);
  assert.equal(insertados.length, 1);
  assert.deepEqual(JSON.parse(insertados[0][11]), { Parametro: { antes: 'Sistema', despues: 'Sistema, Nomina' } });
});

test('Talent Hub tiene el botón Historial por cédula en la ficha del trabajador', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'views', 'talenthub', 'index.html'), 'utf8');
  assert.match(html, /id="btnHistorialSocio"/);
  assert.match(html, /referencia: String\(t\.identificacion\), modulo: 'talenthub'/);
});

test('Fase 4: retiros y traslados quedan en la auditoría como datos del trabajador (Talent Hub)', () => {
  const leer = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
  assert.equal((leer('routes/nomina.js').match(/auditoria\.metaVinculacion\(idVinculacion/g) || []).length, 4);
  assert.equal((leer('routes/formretiro.js').match(/auditoria\.metaVinculacion\(/g) || []).length, 3);
  assert.match(leer('routes/gestionarretiro.js'), /Cambio de fecha de retiro/);
  assert.equal((leer('services/retiroJuridica.js').match(/auditoria\.metaVinculacion\(/g) || []).length, 3);
  assert.match(leer('services/trasladoVinculacion.js'), /Traslados \(Nómina\)/);
  const meta = auditoria.metaVinculacion('V1', 'Retiros');
  assert.equal(meta.modulo, 'talenthub');
  assert.ok(meta.ignorar.includes('usuarioactualiza'));
});

test('Fase 4: celular y correo cambiados desde portales y otros módulos quedan en la auditoría', () => {
  // Caja Operativa ya no cambia contactos: la solicitud pública de reembolsos se retiró (diciembre 2026).
  const archivos = ['services/cesantiasService.js', 'services/clouddocsFirmas.js', 'routes/logysign.js', 'routes/descuentonomina.js',
    'routes/actualizardatos.js', 'routes/registrologysign.js', 'routes/dotacionley.js', 'routes/actas.js',
    'routes/formretiro.js'];
  archivos.forEach((f) => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
    assert.match(src, /auditoria\.metaSegmentacion\(/, `${f}: falta auditar el cambio de contacto`);
  });
  const ctx = auditoria.contextoTrabajador({ headers: {} }, '123', 'Actualizar datos');
  assert.equal(ctx.usuarioId, 'trabajador-123');
});

test('Fase 4: asistencia, cesantías y CloudDocs quedan en la auditoría', () => {
  const leer = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
  const asis = leer('services/asistenciaService.js');
  assert.match(asis, /META_AUDITORIA_ASISTENCIA = \{\s*modulo: 'nomina', seccion: 'Asistencia'/);
  assert.match(asis, /motivo: 'Eliminación en lote'/);
  assert.equal((leer('services/cesantiasService.js').match(/metaAuditoriaCesantia\(idCesantia/g) || []).length, 5);
  assert.match(leer('routes/clouddocs.js'), /modulo: 'CloudDocs', seccion: 'Validación'/);
  assert.match(leer('routes/formvalidarcap.js'), /seccion: 'Validar carpeta'/);
  assert.equal((leer('services/clouddocsRequests.js').match(/metaDocTrabajador\(id_documento/g) || []).length, 2);
});

test('los tokens de firma y su vencimiento nunca se auditan', () => {
  const c = auditoria.calcularCambios(
    { Estado: 'Activo', token_firma_ar: 'abc', token_firma_ar_expira: '2026-12-01' },
    { Estado: 'Retirado', token_firma_ar: null, token_firma_ar_expira: null });
  assert.deepEqual(c, { Estado: { antes: 'Activo', despues: 'Retirado' } });
});

test('Fase 4: la bitácora vieja de trabajadores ya no está en las listas de tablas con cédula y su retiro conserva 4 meses', () => {
  ['integridad.js', 'talenthub.js'].forEach((f) => {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', f), 'utf8');
    assert.doesNotMatch(src, /\{ table: 'Dynamic_Logueo_Trabajadores'/, `${f} todavía la tiene en la lista`);
  });
  const sql = fs.readFileSync(path.join(__dirname, '..', 'migraciones', '2026-12-03_retirar_logueo_trabajadores.sql'), 'utf8');
  assert.ok(sql.indexOf('INSERT IGNORE INTO Dynamic_Logueo_Trabajadores_Hist') < sql.indexOf('DROP TABLE IF EXISTS Dynamic_Logueo_Trabajadores;'));
  assert.equal((sql.match(/DROP TRIGGER IF EXISTS trg_/g) || []).length, 6);
  const respaldo = fs.readFileSync(path.join(__dirname, '..', 'migraciones', 'respaldos', '2026-12-03_respaldo_logueo_trabajadores.sql'), 'utf8');
  assert.equal((respaldo.match(/CREATE TRIGGER/g) || []).length, 6);
});

test('eliminarFilas guarda el contenido completo de cada fila borrada, con el mismo request_id', async () => {
  const insertados = [];
  const filas = [{ IdKardex: 7, Cantidad: 3 }, { IdKardex: 8, Cantidad: 1 }];
  let borro = false;
  const conn = {
    beginTransaction: async () => {}, commit: async () => {}, rollback: async () => {}, release: () => {},
    query: async (sql) => { assert.match(sql, /FOR UPDATE/); return [filas]; },
    execute: async (sql, p) => { insertados.push(p); },
  };
  const pool = require('../src/services/db');
  const original = pool.getConnection;
  pool.getConnection = async () => conn;
  try {
    const ctx = auditoria.contextoProceso('prueba');
    await auditoria.eliminarFilas(ctx, { modulo: 'inventario', seccion: 'Kardex', tabla: 'Dynamic_Kardex', llave: 'IdKardex', ids: [7, 8] },
      async () => { borro = true; });
    assert.ok(borro);
    assert.equal(insertados.length, 2);
    assert.deepEqual(insertados.map((p) => p[8]), ['7', '8']);
    assert.ok(insertados.every((p) => p[15] === ctx.requestId));
  } finally {
    pool.getConnection = original;
  }
});

test('Fase 5: Contabilidad (consignaciones y caja operativa), Inventario y SST auditan lo que se edita o borra', () => {
  const leer = (f) => fs.readFileSync(path.join(__dirname, '..', 'src', f), 'utf8');
  // Ningún UPDATE/DELETE de estas tablas queda sin pasar por la auditoría (salvo los recálculos indicados)
  // [archivo, sentencia]: ninguna de estas escrituras queda sin pasar por la auditoría
  // (las firmas, PDF regenerados y recálculos de saldos son pasos del proceso y no se auditan)
  const revisar = [
    ['services/consignacionesService.js', 'UPDATE Maestro_Consignaciones'],
    ['routes/cajaoperativa.js', 'UPDATE Maestro_responsablegastos'], ['routes/cajaoperativa.js', 'DELETE FROM Maestro_responsablegastos'],
    ['routes/cajaoperativa.js', 'UPDATE Dynamic_gastos_reintegro'], ['routes/cajaoperativa.js', 'DELETE FROM Dynamic_gasto_trabajador'],
    ['routes/aro.js', 'DELETE FROM Dynamic_aro'], ['routes/evin.js', 'DELETE FROM Dynamic_evin'],
    ['routes/inge.js', 'DELETE FROM Dynamic_inge'], ['routes/pesv.js', 'DELETE FROM Dynamic_pesv'],
    ['routes/movilidadyriesgo.js', 'DELETE FROM Maestro_movilidadyriesgosst'],
    ['routes/inventario.js', 'DELETE FROM Dynamic_Articulos'],
    ['routes/casosmedicos.js', 'DELETE FROM Maestro_bitacora_cmedicos'],
  ];
  for (const [f, sentencia] of revisar) {
    const re = new RegExp(`await (pool|conn)\\.(execute|query)\\(\\s*[\`'"]\\s*${sentencia}\\b`, 'g');
    assert.equal((leer(f).match(re) || []).length, 0, `${f}: "${sentencia}" sin auditar`);
  }
  const inv = leer('routes/inventario.js');
  assert.match(inv, /eliminarFilas\(auditoria\.contexto\(req, acceso\), \{ \.\.\.metaKardex/);
  assert.match(inv, /editarArticulosDeElemento\(/);
  assert.match(inv, /metaKardex\(IdKardex\), \(conn\) => conn\.execute\(query, params\)/);
  assert.match(leer('routes/casosmedicos.js'), /Caso médico eliminado/);
  assert.match(leer('routes/participacion.js'), /Participación: asistentes/);
  for (const f of ['capacitacionsst', 'compromisosst', 'evaluacionsst', 'pruebaconsumo', 'movilidadyriesgo', 'participacion']) {
    assert.match(leer(`routes/${f}.js`), /metaSegmentacion\(/, `${f}: el contacto del trabajador debe quedar auditado`);
  }
});

test('cada ruta que audita con auditoria.contexto(req, acceso) tiene la variable acceso definida', () => {
  const dir = path.join(__dirname, '..', 'src', 'routes');
  const faltan = [];
  for (const archivo of fs.readdirSync(dir).filter((f) => f.endsWith('.js'))) {
    const lineas = fs.readFileSync(path.join(dir, archivo), 'utf8').split('\n');
    let inicioRuta = 0;
    lineas.forEach((l, i) => {
      if (/router\.(get|post|put|delete|patch)\(/.test(l)) inicioRuta = i;
      if (!/auditoria\.contexto\(req, acceso[),]/.test(l)) return;
      const cuerpo = lineas.slice(inicioRuta, i).join('\n');
      if (!/\bacceso\s*=|\{[^}]*\bacceso\b[^}]*\}\s*=|\(acceso\b|,\s*acceso\s*[,)]/.test(cuerpo)) faltan.push(`${archivo}:${i + 1}`);
    });
  }
  assert.deepEqual(faltan, [], `rutas que usan "acceso" sin definirlo: ${faltan.join(', ')}`);
});
