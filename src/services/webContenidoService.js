'use strict';

// ── Información editable de la página web pública (/web-logyser) ────────────
// Guarda en Web_Contenido (clave → valor) los textos que la web logyser.com lee al cargar.
// Permisos: Config_Parametros configuracion / Web Logyser / "Roles que editan la página web".
// Si la fila no existe: solo Sistema. Cada guardado queda en Auditoria_Cambios.
// Si la tabla aún no existe (migración sin ejecutar), el panel muestra los valores por
// defecto y la web sigue igual: nada se rompe.

const crypto = require('crypto');
const pool = require('./db');
const auditoria = require('./auditoria');
const { SECCIONES, CAMPOS } = require('../data/webContenidoCampos');

const MODULO_CONFIG = 'configuracion';
const SECCION_CONFIG = 'Web Logyser';
const CONCEPTO_ROLES = 'Roles que editan la página web';
const ROLES_DEFECTO = 'Sistema';
const TABLA = 'Web_Contenido';

const normalizar = (s) =>
  String(s == null ? '' : s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();

function tablaNoExiste(err) {
  return err && (err.code === 'ER_NO_SUCH_TABLE' || err.errno === 1146);
}

// ── Permisos ────────────────────────────────────────────────────────────────
async function puedeEditar(rol) {
  if (!rol) return false;
  const buscado = normalizar(rol);
  if (buscado === 'sistema') return true;
  let valor = ROLES_DEFECTO;
  try {
    const [rows] = await pool.execute(
      'SELECT `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ? AND `Concepto` = ? LIMIT 1',
      [MODULO_CONFIG, SECCION_CONFIG, CONCEPTO_ROLES]
    );
    if (rows.length && String(rows[0].Parametro || '').trim() !== '') valor = String(rows[0].Parametro).trim();
  } catch (err) {
    console.error('[webContenido] Error leyendo roles:', err.message);
  }
  return valor.split(',').map(normalizar).filter(Boolean).includes(buscado);
}

// ── Lectura ─────────────────────────────────────────────────────────────────
async function leerFilas() {
  try {
    const [rows] = await pool.query(
      'SELECT clave, valor, actualizado_por_nombre, actualizado_en FROM Web_Contenido'
    );
    return { filas: rows, tablaLista: true };
  } catch (err) {
    if (tablaNoExiste(err)) return { filas: [], tablaLista: false };
    throw err;
  }
}

async function obtenerPanel(rol) {
  const [{ filas, tablaLista }, editable] = await Promise.all([leerFilas(), puedeEditar(rol)]);
  const guardados = new Map(filas.filter((f) => CAMPOS.has(f.clave)).map((f) => [f.clave, f]));

  let ultimo = null;
  for (const f of guardados.values()) {
    if (!ultimo || new Date(f.actualizado_en) > new Date(ultimo.actualizado_en)) ultimo = f;
  }

  return {
    editable,
    tablaLista,
    ultimoCambio: ultimo ? { por: ultimo.actualizado_por_nombre, en: ultimo.actualizado_en } : null,
    secciones: SECCIONES.map((s) => ({
      id: s.id,
      titulo: s.titulo,
      descripcion: s.descripcion,
      campos: s.campos.map((c) => {
        const g = guardados.get(c.clave);
        return {
          clave: c.clave,
          etiqueta: c.etiqueta,
          tipo: c.tipo,
          ayuda: c.ayuda || '',
          max: maximo(c),
          defecto: c.defecto,
          valor: g ? g.valor : c.defecto,
        };
      }),
    })),
  };
}

// Valores que lee la web (solo los editados; lo demás ya está escrito en la web)
let cachePublico = null;
const CACHE_MS = 60 * 1000;

async function obtenerPublico() {
  if (cachePublico && Date.now() - cachePublico.en < CACHE_MS) return cachePublico.datos;
  const { filas } = await leerFilas();
  const datos = {};
  for (const f of filas) {
    if (CAMPOS.has(f.clave) && f.valor != null && String(f.valor).trim() !== '') datos[f.clave] = String(f.valor);
  }
  cachePublico = { en: Date.now(), datos };
  return datos;
}

// ── Validación ──────────────────────────────────────────────────────────────
function maximo(c) {
  if (c.max) return c.max;
  return c.tipo === 'parrafo' ? 1200 : c.tipo === 'correo' ? 120 : c.tipo === 'telefono' ? 30 : c.tipo === 'numero' ? 7 : 160;
}

const RE_CORREO = /^[^\s@<>"']+@[^\s@<>"']+\.[a-z]{2,}$/i;
const RE_TELEFONO = /^[0-9+()\-\s]{7,30}$/;

function validarCampo(c, bruto) {
  let v = String(bruto == null ? '' : bruto).replace(/\r\n?/g, '\n');
  // Una sola línea salvo en párrafos; sin espacios de sobra
  v = c.tipo === 'parrafo'
    ? v.split('\n').map((l) => l.replace(/[ \t]+/g, ' ').trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
    : v.replace(/\s+/g, ' ').trim();

  if (!v) return { error: `"${c.etiqueta}" no puede quedar vacío.` };
  if (v.length > maximo(c)) return { error: `"${c.etiqueta}" admite máximo ${maximo(c)} caracteres.` };
  if (/[<>]/.test(v)) return { error: `"${c.etiqueta}" no puede llevar los signos < o >.` };

  if (c.tipo === 'correo') {
    v = v.toLowerCase();
    if (!RE_CORREO.test(v)) return { error: `"${c.etiqueta}" no es un correo válido.` };
  }
  if (c.tipo === 'telefono') {
    if (!RE_TELEFONO.test(v) || v.replace(/\D/g, '').length < 7) {
      return { error: `"${c.etiqueta}" debe tener al menos 7 números (puede usar espacios, guiones, + y paréntesis).` };
    }
  }
  if (c.tipo === 'numero') {
    v = v.replace(/[.\s]/g, '');
    if (!/^\d{1,7}$/.test(v) || Number(v) > 1000000) return { error: `"${c.etiqueta}" debe ser un número entre 0 y 1.000.000.` };
    v = String(Number(v));
  }
  return { valor: v };
}

// ── Escritura ───────────────────────────────────────────────────────────────
// cambios: { clave: valor } solo con los campos que el usuario tocó
async function guardar(sesion, cambios, { ip = null } = {}) {
  if (!(await puedeEditar(sesion.rol))) {
    return { ok: false, status: 403, error: 'No tienes permiso para editar la información de la página web.' };
  }
  if (!cambios || typeof cambios !== 'object' || Array.isArray(cambios)) {
    return { ok: false, status: 400, error: 'No llegaron cambios para guardar.' };
  }

  const limpios = {};
  for (const [clave, bruto] of Object.entries(cambios)) {
    const c = CAMPOS.get(clave);
    if (!c) return { ok: false, status: 400, error: `Campo desconocido: ${clave}` };
    const r = validarCampo(c, bruto);
    if (r.error) return { ok: false, status: 400, error: r.error, clave };
    limpios[clave] = r.valor;
  }
  if (!Object.keys(limpios).length) return { ok: false, status: 400, error: 'No hay cambios para guardar.' };

  const { tablaLista } = await leerFilas();
  if (!tablaLista) {
    return { ok: false, status: 503, error: 'Falta ejecutar la migración 2026-12-21_web_contenido.sql en la base de datos.' };
  }

  let guardados = 0;
  await pool.withTransaction(async (conn) => {
    const claves = Object.keys(limpios);
    const [actuales] = await conn.query(
      `SELECT clave, valor FROM ${TABLA} WHERE clave IN (${claves.map(() => '?').join(',')}) FOR UPDATE`,
      claves
    );
    const antes = new Map(actuales.map((f) => [f.clave, f.valor]));

    const diff = {};
    for (const clave of claves) {
      const previo = antes.has(clave) ? antes.get(clave) : CAMPOS.get(clave).defecto;
      if (previo === limpios[clave]) continue;
      diff[clave] = { antes: previo, despues: limpios[clave] };
      await conn.execute(
        `INSERT INTO ${TABLA} (clave, valor, actualizado_por_id, actualizado_por_nombre)
         VALUES (?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE valor = VALUES(valor),
           actualizado_por_id = VALUES(actualizado_por_id),
           actualizado_por_nombre = VALUES(actualizado_por_nombre)`,
        [clave, limpios[clave], String(sesion.id), String(sesion.nombre || sesion.id).slice(0, 120)]
      );
      guardados++;
    }

    if (guardados) {
      await auditoria.registrar(
        conn,
        { usuarioId: sesion.id, usuarioNombre: sesion.nombre, rol: sesion.rol, ip, requestId: crypto.randomUUID(), origen: 'APP' },
        {
          modulo: MODULO_CONFIG,
          seccion: SECCION_CONFIG,
          tabla: TABLA,
          registroId: 'pagina-web',
          referencia: `Página web: ${guardados} campo(s)`,
          accion: 'EDITAR',
          cambios: diff,
        }
      );
    }
  });

  cachePublico = null;
  return { ok: true, guardados };
}

module.exports = { puedeEditar, obtenerPanel, obtenerPublico, guardar };
