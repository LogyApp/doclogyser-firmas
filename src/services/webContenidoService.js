'use strict';

// ── Información editable de la página web pública (logyser.com) ─────────────
// Los textos viven en Config_Parametros (Modulo = 'web', Seccion = pestaña de la web) y se editan
// en Configuración > Parámetros, con los mismos permisos y la misma auditoría de esa pantalla.
// Catálogo de datos: src/data/webContenidoCampos.js.
//
// - validarParametroWeb: la usa Configuración al crear o editar una fila del módulo web. Solo
//   acepta los datos que la web conoce y revisa cada valor según su tipo.
// - obtenerPublico: lo que lee la web (/web-logyser/publico.js). Solo información pública, la
//   misma que ya se ve en logyser.com. Si una fila no existe, está vacía o no pasa la
//   validación, no se envía y la web conserva su texto: nada se rompe.

const pool = require('./db');
const { MODULO, CAMPOS, POR_LLAVE, SECCIONES, normalizar, llave } = require('../data/webContenidoCampos');

const CACHE_MS = 60 * 1000;
let cache = null;

function maximo(c) {
  if (c.max) return c.max;
  return { parrafo: 1200, correo: 120, telefono: 30, numero: 7, enlace: 300 }[c.tipo] || 160;
}

const RE_CORREO = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[a-z]{2,}$/i;
const RE_TELEFONO = /^[0-9+()\-\s]{7,30}$/;

// Devuelve { valor } limpio o { error } con un mensaje para el usuario.
function validarValor(c, bruto) {
  let v = String(bruto == null ? '' : bruto).replace(/\r\n?/g, '\n');
  v = c.tipo === 'parrafo'
    ? v.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
    : v.replace(/\s+/g, ' ').trim();

  const nombre = `"${c.concepto}"`;
  if (!v) return { error: `${nombre} está vacío.` };
  if (v.length > maximo(c)) return { error: `${nombre} admite máximo ${maximo(c)} caracteres.` };
  if (/[<>]/.test(v)) return { error: `${nombre} no puede llevar los signos < o >.` };

  if (c.tipo === 'correo') {
    v = v.toLowerCase();
    if (!RE_CORREO.test(v)) return { error: `${nombre} debe ser un solo correo válido (ej. nombre@logyser.com).` };
  }
  if (c.tipo === 'telefono') {
    if (!RE_TELEFONO.test(v) || v.replace(/\D/g, '').length < 7) {
      return { error: `${nombre} debe tener al menos 7 números (puede usar espacios, guiones, + y paréntesis).` };
    }
  }
  if (c.tipo === 'numero') {
    v = v.replace(/[.\s]/g, '');
    if (!/^\d{1,7}$/.test(v) || Number(v) > 1000000) return { error: `${nombre} debe ser un número entre 0 y 1.000.000.` };
    v = String(Number(v));
  }
  if (c.tipo === 'enlace') {
    let url;
    try { url = new URL(v); } catch (e) { url = null; }
    if (!url || url.protocol !== 'https:' || /\s/.test(v)) {
      return { error: `${nombre} debe ser una dirección completa que empiece por https:// (ej. https://logyser.com).` };
    }
  }
  return { valor: v };
}

function esModuloWeb(modulo) {
  return normalizar(modulo) === MODULO;
}

// Para Configuración > Parámetros. Recibe la fila ya leída del formulario ({ modulo, seccion,
// concepto, condicion, parametro, descripcion }) y la devuelve corregida, o lanza un Error con el
// mensaje para el usuario. Solo actúa si el módulo es "web".
function validarParametroWeb(p) {
  if (!esModuloWeb(p.modulo)) return p;
  const c = POR_LLAVE.get(llave(p.seccion, p.concepto));
  if (!c) {
    const secciones = SECCIONES.map((s) => s.seccion).join(', ');
    throw new Error(
      `En el módulo web solo se pueden usar los datos que la página conoce (Secciones: ${secciones}). `
      + 'Revise que la Sección y el Concepto estén escritos igual que en la fila original; para agregar un dato nuevo a la web hay que hacerlo también en el código de la página.'
    );
  }
  // Vacío es válido: la web conserva el texto que trae (así lo dice la Descripción de cada fila).
  const vacio = String(p.parametro == null ? '' : p.parametro).trim() === '';
  const r = vacio ? { valor: '' } : validarValor(c, p.parametro);
  if (r.error) throw new Error(r.error);
  return {
    ...p,
    modulo: MODULO,
    seccion: c.seccion,
    concepto: c.concepto,
    condicion: c.condicion,
    parametro: r.valor,
    descripcion: p.descripcion || c.descripcion,
  };
}

// Convierte filas de Config_Parametros en { clave: valor } para la web. Ignora filas que no
// pertenecen al catálogo o que no pasan la validación.
function armarPublico(filas) {
  const datos = {};
  for (const f of filas || []) {
    const c = POR_LLAVE.get(llave(f.Seccion, f.Concepto));
    if (!c) continue;
    const r = validarValor(c, f.Parametro);
    if (r.valor !== undefined) datos[c.clave] = r.valor;
  }
  return datos;
}

async function obtenerPublico() {
  if (cache && Date.now() - cache.en < CACHE_MS) return cache.datos;
  const [filas] = await pool.query(
    'SELECT Seccion, Concepto, Parametro FROM Config_Parametros WHERE Modulo = ?',
    [MODULO]
  );
  const datos = armarPublico(filas);
  cache = { en: Date.now(), datos };
  return datos;
}

// Configuración llama esto después de guardar o eliminar un parámetro, para que la web vea el
// cambio en su siguiente carga y no espere el minuto de caché.
function invalidarCache() {
  cache = null;
}

module.exports = {
  CAMPOS,
  esModuloWeb,
  validarValor,
  validarParametroWeb,
  armarPublico,
  obtenerPublico,
  invalidarCache,
};
