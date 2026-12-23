// Confirmación de datos del cliente en el recibo provisional RECAUDO (enlace público /recibo/:id).
// Antes de ver el recibo, el cliente confirma sus datos de facturación o los corrige. Cada confirmación
// o corrección queda en Dynamic_Recibos_Confirmacion como evidencia (datos mostrados, texto aceptado,
// fecha, IP, navegador y una huella SHA-256). Las correcciones quedan Pendientes hasta que Facturación
// las aplica o rechaza desde la pestaña Recibos.
// Configuración: Config_Parametros facturacion / Confirmación de datos. Si las filas no existen, la
// confirmación queda apagada (el recibo se ve como siempre).
const crypto = require('crypto');
const pool = require('./db');
const { normalizarTexto } = require('./configFacturacion');

const MODULO = 'facturacion';
const SECCION = 'Confirmación de datos';
const P = {
  HABILITAR:    'Habilitar confirmación de datos en el recibo RECAUDO',
  OPERACIONES:  'Operaciones con confirmación de datos del recibo',
  ROLES:        'Roles que validan correcciones de datos del recibo',
  TEXTO:        'Texto de la declaración de confirmación de datos',
  VERSION:      'Versión del texto de confirmación de datos',
  TEXTO_DATOS:  'Texto de autorización de tratamiento de datos personales',
  URL_POLITICA: 'Enlace de la política de tratamiento de datos personales',
};
const DEFAULTS = {
  [P.HABILITAR]: '0',
  [P.OPERACIONES]: '',
  [P.ROLES]: 'Facturación, Sistema',
  [P.TEXTO]: 'Confirmo que los datos de facturación que aparecen arriba son correctos y autorizo a LOG&SER S.A.S. a expedir la factura electrónica con ellos. Entiendo que, si los datos no son correctos y no los corrijo en este momento, cualquier corrección posterior de la factura estará sujeta a las políticas y condiciones definidas por LOG&SER.',
  [P.VERSION]: '2',
  [P.TEXTO_DATOS]: 'Autorizo a LOG&SER S.A.S. a tratar mis datos personales para la facturación y la atención de este servicio, de acuerdo con la Ley 1581 de 2012 y su política de tratamiento de datos.',
  [P.URL_POLITICA]: '',
};

let cache = null;
let cacheTs = 0;
async function parametros() {
  if (cache && Date.now() - cacheTs < 60000) return cache;
  const mapa = { ...DEFAULTS };
  try {
    const [rows] = await pool.execute('SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = ? AND Seccion = ?', [MODULO, SECCION]);
    rows.forEach((r) => { mapa[r.Concepto] = r.Parametro == null ? '' : String(r.Parametro); });
  } catch (err) {
    console.error('[confirmacionRecibo] No se pudieron leer los parámetros:', err.message);
  }
  cache = mapa;
  cacheTs = Date.now();
  return mapa;
}

const lista = (t) => String(t || '').split(',').map((s) => s.trim()).filter(Boolean);
const enLista = (t, v) => !!String(v || '').trim() && lista(t).some((x) => normalizarTexto(x) === normalizarTexto(v));

async function configuracion() {
  const p = await parametros();
  return {
    habilitado: ['1', 'true', 'si', 'sí', 'habilitado'].includes(normalizarTexto(p[P.HABILITAR])),
    operaciones: lista(p[P.OPERACIONES]),
    roles: p[P.ROLES],
    texto: String(p[P.TEXTO] || DEFAULTS[P.TEXTO]).trim(),
    version: String(p[P.VERSION] || '1').trim(),
    textoDatos: String(p[P.TEXTO_DATOS] || DEFAULTS[P.TEXTO_DATOS]).trim(),
    urlPolitica: String(p[P.URL_POLITICA] || '').trim(),
  };
}

// ¿Este recibo pide confirmación? Solo RECAUDO, con la función habilitada y en las operaciones escogidas.
async function aplicaRecibo(r) {
  if (!r || String(r.Modalidad || '').toUpperCase() !== 'RECAUDO') return false;
  const c = await configuracion();
  if (!c.habilitado) return false;
  return !c.operaciones.length || c.operaciones.some((o) => normalizarTexto(o) === normalizarTexto(r['Operación']));
}

async function puedeValidar(rol) {
  return enLista((await configuracion()).roles, rol);
}

// Fecha y hora de Bogotá 'AAAA-MM-DD HH:MM:SS'
function ahoraBogota() {
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).forEach((x) => { p[x.type] = x.value; });
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

function fechaTexto(v) {
  if (!v) return '';
  const d = v instanceof Date ? v : new Date(String(v).replace(' ', 'T'));
  if (Number.isNaN(d.getTime())) return String(v);
  const dos = (n) => String(n).padStart(2, '0');
  const h = d.getHours();
  return `${dos(d.getDate())}/${dos(d.getMonth() + 1)}/${d.getFullYear()} a las ${dos(h % 12 || 12)}:${dos(d.getMinutes())} ${h < 12 ? 'a. m.' : 'p. m.'}`;
}

function parseJson(v) {
  if (v == null) return null;
  if (typeof v === 'object') return v;
  try { return JSON.parse(v); } catch (_) { return null; }
}

// Última confirmación o corrección del recibo (la que vale)
async function ultima(idRecibo) {
  const [rows] = await pool.execute(
    'SELECT * FROM Dynamic_Recibos_Confirmacion WHERE IdRecibo = ? ORDER BY fecha DESC, id DESC LIMIT 1', [idRecibo]
  );
  if (!rows.length) return null;
  const c = rows[0];
  return {
    id: c.id, tipo: c.tipo, fecha: c.fecha, fechaTexto: fechaTexto(c.fecha),
    datosMostrados: parseJson(c.datos_mostrados), datosCorregidos: parseJson(c.datos_corregidos),
    textoAceptado: c.texto_aceptado, versionTexto: c.version_texto, autorizaDatos: !!Number(c.autoriza_datos),
    ip: c.ip, userAgent: c.user_agent, huella: c.huella,
    estadoCorreccion: c.estado_correccion, revisadoPor: c.revisado_por, fechaRevision: c.fecha_revision,
    fechaRevisionTexto: fechaTexto(c.fecha_revision), notaRevision: c.nota_revision,
  };
}

// Estado corto para la tabla y el recibo: Sin confirmar / Confirmado / Corrección pendiente / Corrección aplicada / Corrección rechazada
function estadoCorto(c) {
  if (!c) return 'Sin confirmar';
  if (c.tipo === 'Confirmado') return 'Confirmado';
  return `Corrección ${String(c.estadoCorreccion || 'Pendiente').toLowerCase()}`;
}

// Datos de facturación tal como los ve el cliente
function datosDeRecibo(data) {
  const { r, serviciosRows } = data;
  const placa = (serviciosRows || []).map((s) => s.PlacaReal).find(Boolean) || '';
  return {
    nit: r.Nit != null ? String(r.Nit) : '',
    nombre: r.Nombres || '',
    correo: String(r.Email || '').trim(),
    telefono: String(r.Telefono || '').trim(),
    placa,
    total: Number(r.TotalVista) || 0,
    consecutivo: String(data.consecutivoFinal || ''),
  };
}

// Validación de lo que escribe el cliente al corregir
const REGEX_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function validarCorreccion(body) {
  const nit = String(body.nit || '').replace(/[\s.]/g, '').trim();
  const nombre = String(body.nombre || '').replace(/\s+/g, ' ').trim().toUpperCase();
  const correo = String(body.correo || '').trim().toLowerCase();
  const telefono = String(body.telefono || '').replace(/\D/g, '');
  if (!/^[0-9]{5,11}$/.test(nit)) return { error: 'Escribe el Nit o la cédula solo con números, sin dígito de verificación (de 5 a 11 dígitos).' };
  if (/^[89]/.test(nit) && nit.length > 9) return { error: 'Un Nit de empresa (empieza por 8 o 9) tiene máximo 9 dígitos. No escribas el dígito de verificación.' };
  if (nombre.length < 3 || nombre.length > 255) return { error: 'Escribe el nombre o la razón social completa.' };
  if (!REGEX_CORREO.test(correo) || correo.length > 255) return { error: 'Escribe un correo electrónico válido para recibir la factura.' };
  if (telefono.length < 7 || telefono.length > 15) return { error: 'Escribe un teléfono válido (solo números).' };
  return { datos: { nit, nombre, correo, telefono } };
}

function huella(obj) {
  return crypto.createHash('sha256').update(JSON.stringify(obj)).digest('hex');
}

// Guarda la confirmación (tipo Confirmado) o la corrección (tipo Corregido, queda Pendiente)
async function registrar({ idRecibo, consecutivo, tipo, datosMostrados, datosCorregidos, autorizaDatos, ip, userAgent }) {
  const c = await configuracion();
  const fecha = ahoraBogota();
  const registro = {
    IdRecibo: idRecibo, tipo, datos_mostrados: datosMostrados, datos_corregidos: datosCorregidos || null,
    texto_aceptado: c.texto, texto_datos: c.textoDatos, version_texto: c.version, autoriza_datos: !!autorizaDatos,
    fecha, ip: ip || null, user_agent: userAgent || null,
  };
  const h = huella(registro);
  const [ins] = await pool.execute(
    `INSERT INTO Dynamic_Recibos_Confirmacion
       (IdRecibo, consecutivo, tipo, datos_mostrados, datos_corregidos, texto_aceptado, version_texto, autoriza_datos,
        ip, user_agent, huella, fecha, estado_correccion)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [idRecibo, consecutivo || null, tipo, JSON.stringify(datosMostrados), datosCorregidos ? JSON.stringify(datosCorregidos) : null,
      `${c.texto}\n\n${c.textoDatos}`, c.version, autorizaDatos ? 1 : 0, (ip || '').slice(0, 64) || null,
      (userAgent || '').slice(0, 500) || null, h, fecha, tipo === 'Corregido' ? 'Pendiente' : null]
  );
  return { id: ins.insertId, fecha, huella: h };
}

module.exports = {
  P, configuracion, aplicaRecibo, puedeValidar, ultima, estadoCorto, datosDeRecibo, validarCorreccion, registrar,
  ahoraBogota, fechaTexto,
};
