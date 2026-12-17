'use strict';

// ── Auditoría de cambios: operación (fase 6) ───────────────────────────────
// 1. Retención mensual: los registros de Auditoria_Cambios con más de N meses (12 por defecto) se archivan
//    en Cloud Storage (un archivo .jsonl.gz por mes, una línea por registro) y solo después de comprobar el
//    archivo se borran de la tabla. Si el bucket no existe o la subida falla, NO se borra nada y se avisa.
//    Corre el día 1 de cada mes a las 03:00 (hora de Colombia), en un solo servidor.
// 2. Alerta: si guardar un registro de auditoría falla (auditoria.registrar), el cambio del usuario se
//    deshace (misma transacción) y se envía un correo a los roles configurados. Máximo un correo cada
//    30 minutos por servidor; los fallos de ese lapso se cuentan en el siguiente.
//
// Configuración: Config_Parametros configuracion / Auditoria (ver migraciones/2026-12-10_auditoria_operacion.sql).

const zlib = require('zlib');
const pool = require('./db');
const { reclamarTareaDiaria, terminarTareaDiaria } = require('./tareaProgramadaUnica');

const MODULO_CONFIG = 'configuracion';
const SECCION_CONFIG = 'Auditoria';
const TAREA = 'auditoria_retencion';
const HORA = 3;          // hora de Colombia
const LOTE_LECTURA = 2000;
const LOTE_BORRADO = 5000;
const MAX_MESES_POR_CORRIDA = 6;
const ESPERA_ALERTAS_MS = 30 * 60 * 1000;

const POR_DEFECTO = {
  meses: 12,
  bucket: 'logyser-auditoria-archivo',
  retencion: 'SI',
  notificaciones: 'SI',
  roles: 'Sistema',
};

const normalizar = (s) => String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const esSi = (v) => ['si', 's', 'true', '1', 'yes'].includes(normalizar(v));
const lista = (v) => String(v || '').split(',').map((x) => normalizar(x)).filter(Boolean);

async function leerConfig() {
  const cfg = { ...POR_DEFECTO };
  try {
    const [rows] = await pool.execute(
      'SELECT `Concepto`, `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ?',
      [MODULO_CONFIG, SECCION_CONFIG]
    );
    const valor = (c) => {
      const f = rows.find((r) => normalizar(r.Concepto) === normalizar(c));
      return f && String(f.Parametro || '').trim() !== '' ? String(f.Parametro).trim() : null;
    };
    const meses = parseInt(valor('Meses de auditoría en línea'), 10);
    if (meses >= 3) cfg.meses = meses; // nunca menos de 3 meses, por seguridad
    cfg.bucket = valor('Bucket de archivo de auditoría') || cfg.bucket;
    cfg.retencion = valor('Habilitar retención de auditoría') || cfg.retencion;
    cfg.notificaciones = valor('Habilitar notificaciones de correo en Auditoría') || cfg.notificaciones;
    cfg.roles = valor('Roles que reciben alertas de auditoría') || cfg.roles;
  } catch (err) {
    console.error('[auditoriaOperacion] No se pudo leer la configuración, se usan los valores por defecto:', err.message);
  }
  return cfg;
}

// ── Correo a los roles de alerta ────────────────────────────────────────────
async function correosDeRoles(roles) {
  const buscados = lista(roles);
  if (!buscados.length) return [];
  const [rows] = await pool.execute(
    "SELECT Email, Rol FROM Maestro_Usuarios WHERE Email IS NOT NULL AND TRIM(Email) <> ''"
  );
  return [...new Set(rows.filter((r) => buscados.includes(normalizar(r.Rol))).map((r) => String(r.Email).trim()))];
}

const escapar = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

async function enviarCorreo(asunto, titulo, filas, nota) {
  const cfg = await leerConfig();
  if (!esSi(cfg.notificaciones)) return false;
  const para = await correosDeRoles(cfg.roles);
  if (!para.length) {
    console.error('[auditoriaOperacion] No hay correos para los roles de alerta:', cfg.roles);
    return false;
  }
  const { transporter, EMAIL_FROM, encabezadoLogo, LOGO_HEADER_ATTACHMENT, COLOR_ENCABEZADO_AZUL } = require('./email');
  const tabla = filas.map(([k, v]) => `<tr><td style="padding:6px 10px;color:#555;white-space:nowrap;vertical-align:top"><b>${escapar(k)}</b></td>`
    + `<td style="padding:6px 10px">${escapar(v)}</td></tr>`).join('');
  const html = `<div style="font-family:Arial,sans-serif;max-width:640px;margin:auto;border:1px solid #e5e7eb">
    ${encabezadoLogo(COLOR_ENCABEZADO_AZUL)}
    <div style="padding:20px">
      <h2 style="color:#1B2A5E;margin:0 0 12px">${escapar(titulo)}</h2>
      <table style="border-collapse:collapse;font-size:14px">${tabla}</table>
      <p style="font-size:13px;color:#555;margin-top:16px">${escapar(nota)}</p>
    </div></div>`;
  await transporter.sendMail({
    from: `"LOG&SER Auditoría" <${EMAIL_FROM}>`, to: para.join(', '), subject: asunto, html,
    attachments: [LOGO_HEADER_ATTACHMENT],
  });
  return true;
}

// ── Alerta: falló guardar un registro de auditoría ─────────────────────────
let ultimoAviso = 0;
let fallosSinAvisar = 0;

// Nunca lanza error ni frena a quien la llama
function notificarFalloAuditoria(err, info = {}) {
  console.error('[auditoria] FALLÓ el registro de auditoría (el cambio se deshace):', info.modulo, info.tabla, info.registroId, err && err.message);
  fallosSinAvisar++;
  const ahora = Date.now();
  if (ahora - ultimoAviso < ESPERA_ALERTAS_MS) return;
  ultimoAviso = ahora;
  const acumulados = fallosSinAvisar;
  fallosSinAvisar = 0;
  enviarCorreo(
    '⚠ Falló un registro de la Auditoría de cambios',
    'Falló un registro de la Auditoría de cambios',
    [
      ['Error', `${(err && err.code) || ''} ${(err && err.message) || err}`.trim()],
      ['Módulo', info.modulo || '-'], ['Tabla', info.tabla || '-'], ['Registro', info.registroId || '-'],
      ['Usuario', info.usuario || '-'], ['Fallos en este servidor', `${acumulados} desde el último aviso`],
    ],
    'El cambio que intentó el usuario NO se guardó (la auditoría va en la misma transacción), así que no hay cambios sin rastro. '
    + 'Si el error se repite, revise la tabla Auditoria_Cambios y los logs de Cloud Run. Se envía como máximo un aviso cada 30 minutos.'
  ).catch((e) => console.error('[auditoriaOperacion] No se pudo enviar la alerta de auditoría:', e.message));
}

// ── Retención mensual ───────────────────────────────────────────────────────
const dos = (n) => String(n).padStart(2, '0');
const fechaSql = (d) => `${d.getUTCFullYear()}-${dos(d.getUTCMonth() + 1)}-${dos(d.getUTCDate())} 00:00:00`;

// Primer día del mes de "hoy" (Colombia) menos N meses: todo lo anterior se archiva
function fechaCorte(meses, hoy = new Date(Date.now() - 5 * 3600000)) {
  return new Date(Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth() - meses, 1));
}

function rangoMes(fecha) {
  const ini = new Date(Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth(), 1));
  const fin = new Date(Date.UTC(fecha.getUTCFullYear(), fecha.getUTCMonth() + 1, 1));
  return { ini, fin, etiqueta: `${ini.getUTCFullYear()}-${dos(ini.getUTCMonth() + 1)}` };
}

function bucketDe(nombre) {
  const { Storage } = require('@google-cloud/storage');
  const path = require('path');
  const storage = process.env.GCS_KEYFILE ? new Storage({ keyFilename: path.resolve(process.env.GCS_KEYFILE) }) : new Storage();
  return storage.bucket(nombre);
}

// Sube un mes completo (filas con id <= maxId) a Cloud Storage. Devuelve cuántas filas quedaron en el archivo.
async function archivarMes(bucket, { ini, fin, etiqueta }, maxId) {
  const nombre = `auditoria_cambios/${etiqueta.slice(0, 4)}/${etiqueta}_${Date.now()}.jsonl.gz`;
  const archivo = bucket.file(nombre);
  const gzip = zlib.createGzip();
  const subida = archivo.createWriteStream({ contentType: 'application/gzip', resumable: false });
  const terminado = new Promise((resolve, reject) => { subida.on('finish', resolve); subida.on('error', reject); gzip.on('error', reject); });
  gzip.pipe(subida);

  let filas = 0;
  let desdeId = 0;
  for (;;) {
    const [rows] = await pool.query(
      `SELECT * FROM Auditoria_Cambios WHERE fecha >= ? AND fecha < ? AND id > ? AND id <= ? ORDER BY id LIMIT ?`,
      [fechaSql(ini), fechaSql(fin), desdeId, maxId, LOTE_LECTURA]
    );
    if (!rows.length) break;
    for (const r of rows) {
      if (!gzip.write(JSON.stringify(r) + '\n')) await new Promise((res) => gzip.once('drain', res));
    }
    filas += rows.length;
    desdeId = rows[rows.length - 1].id;
  }
  gzip.end();
  await terminado;

  // Comprobación: el archivo existe y tiene contenido antes de borrar algo
  const [existe] = await archivo.exists();
  if (!existe) throw new Error(`El archivo ${nombre} no quedó en el bucket`);
  await archivo.setMetadata({ metadata: { filas: String(filas), mes: etiqueta, hastaId: String(maxId) } });
  return { nombre, filas };
}

// Conexión opcional con usuario de retención (retencion_auditoria): app_logyser no puede
// borrar filas de Auditoria_Cambios por el trigger trg_auditoria_cambios_no_delete.
async function abrirConexionRetencion() {
  if (!process.env.DB_RETENCION_USER || !process.env.DB_RETENCION_PASSWORD) return null;
  const mysql = require('mysql2/promise');
  const socketPath = process.env.INSTANCE_UNIX_SOCKET ||
    (process.env.INSTANCE_CONNECTION_NAME ? `/cloudsql/${process.env.INSTANCE_CONNECTION_NAME}` : null);
  const cfg = {
    user: process.env.DB_RETENCION_USER,
    password: process.env.DB_RETENCION_PASSWORD,
    database: process.env.DB_NAME,
    charset: 'utf8mb4',
    timezone: '-05:00',
  };
  if (socketPath) cfg.socketPath = socketPath;
  else { cfg.host = process.env.DB_HOST || '127.0.0.1'; cfg.port = parseInt(process.env.DB_PORT, 10) || 3306; }
  return mysql.createConnection(cfg);
}

async function borrarMes({ ini, fin }, maxId) {
  const conn = await abrirConexionRetencion();
  const ejecutor = conn || pool;
  let borradas = 0;
  try {
    for (;;) {
      const [r] = await ejecutor.query(
        'DELETE FROM Auditoria_Cambios WHERE fecha >= ? AND fecha < ? AND id <= ? ORDER BY id LIMIT ?',
        [fechaSql(ini), fechaSql(fin), maxId, LOTE_BORRADO]
      );
      borradas += r.affectedRows || 0;
      if (!r.affectedRows) break;
    }
  } finally {
    if (conn) await conn.end().catch(() => {});
  }
  return borradas;
}

async function ejecutarRetencion({ seco = false } = {}) {
  const cfg = await leerConfig();
  const corte = fechaCorte(cfg.meses);
  const r = { seco, corte: fechaSql(corte).slice(0, 10), meses: [], filasArchivadas: 0, filasBorradas: 0, omitido: null };
  if (!esSi(cfg.retencion) && !seco) { r.omitido = 'Retención deshabilitada en Config_Parametros'; return r; }

  // Meses con registros anteriores al corte
  const [meses] = await pool.query(
    `SELECT DATE_FORMAT(fecha, '%Y-%m-01') AS mes, COUNT(*) AS filas, MAX(id) AS maxId
       FROM Auditoria_Cambios WHERE fecha < ? GROUP BY mes ORDER BY mes LIMIT ?`,
    [fechaSql(corte), MAX_MESES_POR_CORRIDA]
  );
  if (!meses.length) return r;
  if (seco) {
    r.meses = meses.map((m) => ({ mes: String(m.mes).slice(0, 7), filas: Number(m.filas) }));
    r.filasArchivadas = r.meses.reduce((a, m) => a + m.filas, 0);
    return r;
  }

  const bucket = bucketDe(cfg.bucket);
  const [existe] = await bucket.exists();
  if (!existe) throw new Error(`El bucket de archivo "${cfg.bucket}" no existe: no se archivó ni se borró nada`);

  for (const m of meses) {
    const rango = rangoMes(new Date(`${String(m.mes).slice(0, 10)}T00:00:00Z`));
    const maxId = Number(m.maxId);
    const { nombre, filas } = await archivarMes(bucket, rango, maxId);
    if (filas !== Number(m.filas)) {
      throw new Error(`Mes ${rango.etiqueta}: el archivo tiene ${filas} filas y la tabla ${m.filas}; no se borró ese mes`);
    }
    const borradas = await borrarMes(rango, maxId);
    r.meses.push({ mes: rango.etiqueta, filas, borradas, archivo: `gs://${cfg.bucket}/${nombre}` });
    r.filasArchivadas += filas;
    r.filasBorradas += borradas;
  }
  return r;
}

// ── Archivo único de las bitácoras viejas (antes de la Auditoría de cambios) ──
// Sube cada tabla completa a gs://<bucket>/logueo_legado/<tabla>_<marca>.jsonl.gz, comprueba que el archivo
// tenga las mismas filas que la tabla y anota el resultado en Sistema_Tareas_Programadas. NO borra las tablas:
// el borrado se hace aparte, después de revisar ese resultado (migraciones/2026-12-16_borrar_logueos_legado.sql).
const TABLAS_LEGADO = [
  { tabla: 'Dynamic_Logueo_Servicios_Hist', llave: 'IdLogueo' },
  { tabla: 'Dynamic_Logueo_Trabajadores_Hist', llave: 'IdLogueo' },
];
const TAREA_LEGADO = 'archivo_logueos_legado';

async function archivarTablaCompleta(bucket, tabla, llave) {
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM \`${tabla}\``);
  const nombre = `logueo_legado/${tabla}_${Date.now()}.jsonl.gz`;
  const archivo = bucket.file(nombre);
  const gzip = zlib.createGzip();
  const subida = archivo.createWriteStream({ contentType: 'application/gzip', resumable: false });
  const terminado = new Promise((resolve, reject) => { subida.on('finish', resolve); subida.on('error', reject); gzip.on('error', reject); });
  gzip.pipe(subida);
  let filas = 0;
  let ultima = null;
  for (;;) {
    const [rows] = ultima === null
      ? await pool.query(`SELECT * FROM \`${tabla}\` ORDER BY \`${llave}\` LIMIT ?`, [LOTE_LECTURA])
      : await pool.query(`SELECT * FROM \`${tabla}\` WHERE \`${llave}\` > ? ORDER BY \`${llave}\` LIMIT ?`, [ultima, LOTE_LECTURA]);
    if (!rows.length) break;
    for (const r of rows) {
      if (!gzip.write(JSON.stringify(r) + '\n')) await new Promise((res) => gzip.once('drain', res));
    }
    filas += rows.length;
    ultima = rows[rows.length - 1][llave];
  }
  gzip.end();
  await terminado;
  const [existe] = await archivo.exists();
  if (!existe) throw new Error(`El archivo ${nombre} no quedó en el bucket`);
  if (filas !== Number(total)) throw new Error(`${tabla}: el archivo tiene ${filas} filas y la tabla ${total}`);
  await archivo.setMetadata({ metadata: { filas: String(filas), tabla } });
  return { tabla, filas, archivo: `gs://${bucket.name}/${nombre}` };
}

async function archivarLogueosLegado() {
  const cfg = await leerConfig();
  const bucket = bucketDe(cfg.bucket);
  const [existe] = await bucket.exists();
  if (!existe) throw new Error(`El bucket "${cfg.bucket}" no existe todavía`);
  const res = [];
  for (const t of TABLAS_LEGADO) res.push(await archivarTablaCompleta(bucket, t.tabla, t.llave));
  return res;
}

async function tablasLegadoPendientes() {
  const [rows] = await pool.query(
    'SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?)',
    [TABLAS_LEGADO.map((t) => t.tabla)]
  );
  if (!rows.length) return false;
  // Ya archivadas con éxito (falta solo el borrado): no se repite
  const [ok] = await pool.query(
    "SELECT 1 FROM Sistema_Tareas_Programadas WHERE Tarea = ? AND Resumen LIKE 'OK%' LIMIT 1", [TAREA_LEGADO]
  ).catch(() => [[]]);
  return !ok.length;
}

// Se intenta una vez al día (desde las 08:00 de Colombia) hasta que salga bien; si falla, avisa por correo
let ultimoIntentoLegado = null;
function iniciarArchivoLogueosLegado() {
  setInterval(async () => {
    const ahora = new Date(Date.now() - 5 * 3600000);
    const hoy = ahora.toISOString().slice(0, 10);
    if (ahora.getUTCHours() < 8 || ultimoIntentoLegado === hoy) return;
    ultimoIntentoLegado = hoy;
    try {
      if (!(await tablasLegadoPendientes())) return;
      if (!(await reclamarTareaDiaria(TAREA_LEGADO, hoy))) return;
      try {
        const res = await archivarLogueosLegado();
        const resumen = 'OK ' + res.map((r) => `${r.tabla}: ${r.filas} filas en ${r.archivo}`).join(' | ');
        console.log('[auditoriaOperacion] Bitácoras viejas archivadas:', resumen);
        await terminarTareaDiaria(TAREA_LEGADO, hoy, resumen);
      } catch (err) {
        console.error('[auditoriaOperacion] No se pudieron archivar las bitácoras viejas:', err.message);
        await terminarTareaDiaria(TAREA_LEGADO, hoy, `ERROR: ${err.message}`.slice(0, 250));
      }
    } catch (err) {
      console.error('[auditoriaOperacion] Error revisando las bitácoras viejas:', err.message);
    }
  }, 5 * 60000);
}

let ultimoMes = null;
function iniciarProgramadorRetencionAuditoria() {
  console.log('[auditoriaOperacion] Retención mensual programada (día 1, 03:00 hora de Colombia).');
  setInterval(async () => {
    const ahora = new Date(Date.now() - 5 * 3600000);
    const mes = ahora.toISOString().slice(0, 7);
    if (ahora.getUTCDate() !== 1 || ahora.getUTCHours() !== HORA || ultimoMes === mes) return;
    ultimoMes = mes;
    const fecha = `${mes}-01`;
    try {
      if (!(await reclamarTareaDiaria(TAREA, fecha))) return;
      const r = await ejecutarRetencion();
      const resumen = r.omitido || `${r.filasArchivadas} archivadas, ${r.filasBorradas} borradas (antes de ${r.corte})`;
      console.log('[auditoriaOperacion] Retención terminada:', JSON.stringify(r));
      await terminarTareaDiaria(TAREA, fecha, resumen);
    } catch (err) {
      console.error('[auditoriaOperacion] Error en la retención mensual:', err.message);
      try { await terminarTareaDiaria(TAREA, fecha, `ERROR: ${err.message}`.slice(0, 250)); } catch (_) { /* nada */ }
      enviarCorreo('⚠ Falló la retención mensual de la Auditoría de cambios', 'Falló la retención mensual de la Auditoría de cambios',
        [['Error', err.message], ['Mes', mes]],
        'Los registros que no se pudieron archivar siguen en la tabla Auditoria_Cambios: no se perdió nada. Revise el bucket de archivo y vuelva a intentar el próximo mes (o corra la retención a mano).')
        .catch((e) => console.error('[auditoriaOperacion] No se pudo enviar la alerta de retención:', e.message));
    }
  }, 60000);
}

module.exports = {
  leerConfig, notificarFalloAuditoria, ejecutarRetencion, iniciarProgramadorRetencionAuditoria,
  archivarLogueosLegado, iniciarArchivoLogueosLegado, tablasLegadoPendientes,
  fechaCorte, rangoMes, correosDeRoles,
  _reiniciarAlertas: () => { ultimoAviso = 0; fallosSinAvisar = 0; },
};
