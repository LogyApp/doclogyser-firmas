const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

// Base de datos, correo y tareas simulados: estas pruebas no tocan la base ni envían correos.
const rutaDb = path.resolve(__dirname, '../src/services/db.js');
const rutaEmail = path.resolve(__dirname, '../src/services/email.js');
const rutaTarea = path.resolve(__dirname, '../src/services/tareaProgramadaUnica.js');

let responder = () => [[]];
const consultas = [];
const fakePool = {
  query: async (sql, p) => { consultas.push({ sql, p }); return responder(sql, p); },
  execute: async (sql, p) => { consultas.push({ sql, p }); return responder(sql, p); },
};
const correos = [];
const fakeEmail = {
  transporter: { sendMail: async (m) => { correos.push(m); } },
  EMAIL_FROM: 'noreply@test', encabezadoLogo: () => '<div></div>', LOGO_HEADER_ATTACHMENT: {}, COLOR_ENCABEZADO_AZUL: '#000b59',
};
const cachear = (ruta, exports) => { require.cache[ruta] = { id: ruta, filename: ruta, loaded: true, exports }; };
cachear(rutaDb, fakePool);
cachear(rutaEmail, fakeEmail);
cachear(rutaTarea, { reclamarTareaDiaria: async () => true, terminarTareaDiaria: async () => {} });

const op = require('../src/services/auditoriaOperacion');
const auditoria = require('../src/services/auditoria');

function reiniciar(fn) { consultas.length = 0; correos.length = 0; responder = fn; op._reiniciarAlertas(); }
const esperar = () => new Promise((r) => setTimeout(r, 20));

test('fechaCorte: primer día del mes actual menos N meses', () => {
  assert.equal(op.fechaCorte(12, new Date(Date.UTC(2027, 11, 15))).toISOString().slice(0, 10), '2026-12-01');
  assert.equal(op.fechaCorte(12, new Date(Date.UTC(2027, 0, 1))).toISOString().slice(0, 10), '2026-01-01');
  const r = op.rangoMes(new Date(Date.UTC(2026, 11, 20)));
  assert.equal(r.etiqueta, '2026-12');
  assert.equal(r.fin.toISOString().slice(0, 10), '2027-01-01');
});

test('la configuración usa valores por defecto y nunca baja de 3 meses', async () => {
  reiniciar((sql) => (/Config_Parametros/.test(sql) ? [[{ Concepto: 'Meses de auditoría en línea', Parametro: '1' }]] : [[]]));
  const cfg = await op.leerConfig();
  assert.equal(cfg.meses, 12);
  assert.equal(cfg.bucket, 'logyser-auditoria-archivo');
  reiniciar((sql) => (/Config_Parametros/.test(sql) ? [[{ Concepto: 'Meses de auditoría en línea', Parametro: '18' }]] : [[]]));
  assert.equal((await op.leerConfig()).meses, 18);
});

test('simulación de retención: cuenta lo que archivaría sin borrar nada', async () => {
  reiniciar((sql) => {
    if (/Config_Parametros/.test(sql)) return [[]];
    if (/GROUP BY mes/.test(sql)) return [[{ mes: '2025-11-01', filas: 40, maxId: 900 }, { mes: '2025-12-01', filas: 60, maxId: 1500 }]];
    return [[]];
  });
  const r = await op.ejecutarRetencion({ seco: true });
  assert.equal(r.filasArchivadas, 100);
  assert.equal(r.meses.length, 2);
  assert.ok(!consultas.some((c) => /DELETE/i.test(c.sql)));
});

test('retención deshabilitada: no hace nada', async () => {
  reiniciar((sql) => (/Config_Parametros/.test(sql) ? [[{ Concepto: 'Habilitar retención de auditoría', Parametro: '0' }]] : [[]]));
  const r = await op.ejecutarRetencion();
  assert.match(r.omitido, /deshabilitada/);
  assert.ok(!consultas.some((c) => /Auditoria_Cambios/.test(c.sql)));
});

test('si falla guardar la auditoría: el error sigue (se deshace el cambio) y llega UN correo a los roles', async () => {
  reiniciar((sql) => {
    if (/INSERT INTO Auditoria_Cambios/.test(sql)) { const e = new Error('tabla llena'); e.code = 'ER_RECORD_FILE_FULL'; throw e; }
    if (/Config_Parametros/.test(sql)) return [[]];
    if (/FROM Maestro_Usuarios/.test(sql)) return [[{ Email: 'sistemas@logyser.com', Rol: 'Sistema' }, { Email: 'otro@logyser.com', Rol: 'Nomina' }]];
    return [[]];
  });
  const ctx = auditoria.contextoProceso('prueba');
  const ev = { modulo: 'facturacion', tabla: 'Dynamic_Recibos', registroId: 'R1', accion: 'EDITAR', cambios: { Valor: { antes: 1, despues: 2 } } };
  await assert.rejects(() => auditoria.registrar(fakePool, ctx, ev), /tabla llena/);
  await assert.rejects(() => auditoria.registrar(fakePool, ctx, ev), /tabla llena/); // segundo fallo: no repite correo
  await esperar();
  assert.equal(correos.length, 1);
  assert.equal(correos[0].to, 'sistemas@logyser.com');
  assert.match(correos[0].html, /ER_RECORD_FILE_FULL/);
});

test('con las notificaciones apagadas no se envía correo, pero el error sigue', async () => {
  reiniciar((sql) => {
    if (/INSERT INTO Auditoria_Cambios/.test(sql)) throw new Error('caída');
    if (/Config_Parametros/.test(sql)) return [[{ Concepto: 'Habilitar notificaciones de correo en Auditoría', Parametro: '0' }]];
    return [[]];
  });
  await assert.rejects(() => auditoria.registrar(fakePool, auditoria.contextoProceso('p'),
    { modulo: 'nomina', tabla: 'X', registroId: '1', accion: 'EDITAR', cambios: { a: { antes: 1, despues: 2 } } }), /caída/);
  await esperar();
  assert.equal(correos.length, 0);
});

test('retención real: sube el mes comprimido, lo comprueba y SOLO después borra; sin bucket no borra nada', async () => {
  const { Writable } = require('node:stream');
  const zlib = require('node:zlib');
  const subidos = {};
  let bucketExiste = true;
  const rutaStorage = require.resolve('@google-cloud/storage');
  const original = require.cache[rutaStorage];
  require.cache[rutaStorage] = { id: rutaStorage, filename: rutaStorage, loaded: true, exports: { Storage: class {
    bucket() {
      return {
        exists: async () => [bucketExiste],
        file: (nombre) => ({
          createWriteStream: () => {
            const partes = [];
            return new Writable({ write(c, e, cb) { partes.push(c); cb(); }, final(cb) { subidos[nombre] = Buffer.concat(partes); cb(); } });
          },
          exists: async () => [nombre in subidos],
          setMetadata: async () => {},
        }),
      };
    }
  } } };
  try {
    const filasMes = Array.from({ length: 3 }, (_, i) => ({ id: i + 1, modulo: 'facturacion', cambios: '{}' }));
    let borrado = false;
    reiniciar((sql, p) => {
      if (/Config_Parametros/.test(sql)) return [[]];
      if (/GROUP BY mes/.test(sql)) return [[{ mes: '2025-11-01', filas: 3, maxId: 3 }]];
      if (/SELECT \* FROM Auditoria_Cambios/.test(sql)) return [p[2] === 0 ? filasMes : []];
      if (/DELETE FROM Auditoria_Cambios/.test(sql)) {
        assert.equal(Object.keys(subidos).length, 1, 'debe subir el archivo antes de borrar');
        if (borrado) return [{ affectedRows: 0 }];
        borrado = true; return [{ affectedRows: 3 }];
      }
      return [[]];
    });
    const r = await op.ejecutarRetencion();
    assert.equal(r.filasArchivadas, 3);
    assert.equal(r.filasBorradas, 3);
    const [nombre] = Object.keys(subidos);
    assert.match(nombre, /^auditoria_cambios\/2025\/2025-11_\d+\.jsonl\.gz$/);
    const lineas = zlib.gunzipSync(subidos[nombre]).toString().trim().split('\n');
    assert.equal(lineas.length, 3);
    assert.equal(JSON.parse(lineas[0]).id, 1);

    // Sin bucket: error y ningún borrado
    bucketExiste = false;
    reiniciar((sql) => {
      if (/GROUP BY mes/.test(sql)) return [[{ mes: '2025-11-01', filas: 3, maxId: 3 }]];
      return [[]];
    });
    await assert.rejects(() => op.ejecutarRetencion(), /no existe/);
    assert.ok(!consultas.some((c) => /DELETE/.test(c.sql)));
  } finally {
    if (original) require.cache[rutaStorage] = original; else delete require.cache[rutaStorage];
  }
});

test('bitácoras viejas: sube cada tabla completa y comprueba que el archivo tenga todas sus filas', async () => {
  const { Writable } = require('node:stream');
  const zlib = require('node:zlib');
  const subidos = {};
  const rutaStorage = require.resolve('@google-cloud/storage');
  const original = require.cache[rutaStorage];
  require.cache[rutaStorage] = { id: rutaStorage, filename: rutaStorage, loaded: true, exports: { Storage: class {
    bucket(nombre) {
      return {
        name: nombre,
        exists: async () => [true],
        file: (n) => ({
          createWriteStream: () => { const p = []; return new Writable({ write(c, e, cb) { p.push(c); cb(); }, final(cb) { subidos[n] = Buffer.concat(p); cb(); } }); },
          exists: async () => [n in subidos],
          setMetadata: async () => {},
        }),
      };
    }
  } } };
  try {
    const datos = { Dynamic_Logueo_Servicios_Hist: [{ IdLogueo: 1 }, { IdLogueo: 2 }], Dynamic_Logueo_Trabajadores_Hist: [{ IdLogueo: 'a' }] };
    reiniciar((sql, p) => {
      if (/Config_Parametros/.test(sql)) return [[]];
      const t = Object.keys(datos).find((k) => sql.includes(k));
      if (/COUNT\(\*\)/.test(sql)) return [[{ total: datos[t].length }]];
      if (/SELECT \*/.test(sql)) return [/WHERE/.test(sql) ? [] : datos[t]];
      return [[]];
    });
    const res = await op.archivarLogueosLegado();
    assert.deepEqual(res.map((r) => r.filas), [2, 1]);
    assert.match(res[0].archivo, /^gs:\/\/logyser-auditoria-archivo\/logueo_legado\/Dynamic_Logueo_Servicios_Hist_\d+\.jsonl\.gz$/);
    const n = Object.keys(subidos).find((k) => k.includes('Trabajadores'));
    assert.equal(JSON.parse(zlib.gunzipSync(subidos[n]).toString().trim()).IdLogueo, 'a');
    assert.ok(!consultas.some((c) => /DROP|DELETE/i.test(c.sql)), 'no debe borrar nada');
  } finally {
    if (original) require.cache[rutaStorage] = original; else delete require.cache[rutaStorage];
  }
});
