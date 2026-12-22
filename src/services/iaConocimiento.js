'use strict';

// ── Base de conocimiento (IA_Fichas) y Navegación guiada validada ────────────
// - Solo expone fichas con estado='aprobada' de los módulos que el rol puede ver.
// - Navegación guiada: valida siempre la URL contra Maestro_Menu (menuDelRol).

const crypto = require('crypto');
const pool = require('./db');
const { normalizar } = require('./maestroMenu');

const MAX_FICHAS = 4;
const MAX_CARACTERES_FICHA = 5000;
const PALABRAS_VACIAS = new Set([
  'que', 'como', 'para', 'por', 'una', 'uno', 'los', 'las', 'del', 'con',
  'sin', 'mas', 'esta', 'este', 'cual', 'donde', 'cuando', 'hay', 'son',
  'sus', 'mis', 'puedo', 'hacer', 'tengo', 'quiero', 'necesito', 'sobre',
]);

function consultaBooleana(texto) {
  const palabras = normalizar(texto)
    .replace(/[^a-z0-9ñ\s]/g, ' ')
    .split(/\s+/)
    .filter((p) => p.length >= 3 && !PALABRAS_VACIAS.has(p))
    .slice(0, 12)
    .map((p) => {
      let raiz = p;
      if (raiz.length > 5 && raiz.endsWith('es')) raiz = raiz.slice(0, -2);
      else if (raiz.length > 4 && raiz.endsWith('s')) raiz = raiz.slice(0, -1);
      return `${raiz}*`;
    });
  return [...new Set(palabras)].join(' ');
}

function recortarFicha(f) {
  const contenido = String(f.contenido || '');
  return {
    id: f.id,
    clave: f.clave,
    modulo: f.modulo,
    seccion: f.seccion || null,
    ruta: f.ruta || null,
    tipo: f.tipo || 'proceso',
    titulo: f.titulo,
    contenido: contenido.length > MAX_CARACTERES_FICHA ? `${contenido.slice(0, MAX_CARACTERES_FICHA)}…` : contenido,
  };
}

function fichaVisibleParaModulos(ficha, modulosPermitidos) {
  const mod = normalizar(ficha.modulo);
  if (mod === 'general' || mod === 'home') return true;
  return (modulosPermitidos || []).some((m) => normalizar(m) === mod);
}

async function buscarFichas(texto, modulosPermitidos = ['general'], limite = MAX_FICHAS) {
  const consulta = consultaBooleana(texto);
  if (!consulta) return [];

  let rows = [];
  try {
    const [ftRows] = await pool.execute(
      `SELECT id, clave, modulo, seccion, ruta, tipo, titulo, contenido,
              MATCH(titulo, contenido) AGAINST (? IN BOOLEAN MODE) AS relevancia
       FROM IA_Fichas
       WHERE estado = 'aprobada' AND MATCH(titulo, contenido) AGAINST (? IN BOOLEAN MODE)
       ORDER BY relevancia DESC
       LIMIT 25`,
      [consulta, consulta]
    );
    rows = ftRows;
  } catch (err) {
    console.warn('[iaConocimiento] FULLTEXT fallback a LIKE:', err.message);
  }

  if (!rows.length) {
    const like = `%${String(texto || '').trim().slice(0, 80)}%`;
    const [likeRows] = await pool.execute(
      `SELECT id, clave, modulo, seccion, ruta, tipo, titulo, contenido
       FROM IA_Fichas
       WHERE estado = 'aprobada' AND (LOWER(titulo) LIKE LOWER(?) OR LOWER(contenido) LIKE LOWER(?))
       LIMIT 20`,
      [like, like]
    );
    rows = likeRows;
  }

  return rows
    .filter((f) => fichaVisibleParaModulos(f, modulosPermitidos))
    .slice(0, limite)
    .map(recortarFicha);
}

function clavePantalla(ruta) {
  try {
    const u = new URL(String(ruta || ''), 'http://plataforma.local');
    const modulo = (u.pathname.split('/').filter(Boolean)[0] || '').toLowerCase();
    const tab = (u.searchParams.get('tab') || '').toLowerCase();
    return { modulo, tab };
  } catch {
    return { modulo: '', tab: '' };
  }
}

async function fichasDePantalla(ruta, modulosPermitidos = ['general']) {
  const { modulo, tab } = clavePantalla(ruta);
  if (!modulo || modulo === 'ia') return [];
  const modNorm = modulo === 'cloud-docs' ? 'clouddocs' : modulo;
  const [rows] = await pool.execute(
    "SELECT id, clave, modulo, seccion, ruta, tipo, titulo, contenido FROM IA_Fichas WHERE estado = 'aprobada' AND LOWER(modulo) = ?",
    [modNorm]
  );
  const visibles = rows.filter((f) => fichaVisibleParaModulos(f, modulosPermitidos));
  if (!visibles.length) return [];
  const dePestana = tab ? visibles.filter((f) => clavePantalla(f.ruta).tab === tab) : [];
  const elegidas = dePestana.length ? dePestana : visibles.filter((f) => normalizar(f.tipo) === 'modulo');
  return (elegidas.length ? elegidas : visibles).slice(0, 2).map(recortarFicha);
}

// ── Navegación guiada validada contra Maestro_Menu ───────────────────────────
function normalizarUrlInterna(url) {
  const texto = String(url || '').trim();
  if (!texto.startsWith('/') || texto.startsWith('//') || texto.includes('\\')) return null;
  try {
    const u = new URL(texto, 'http://plataforma.local');
    if (u.origin !== 'http://plataforma.local') return null;
    u.searchParams.delete('usuario');
    return `${u.pathname}${u.search}`;
  } catch {
    return null;
  }
}

function pantallasDesdeMenu(menuUsuario = []) {
  const vistas = new Set();
  const pantallas = [];
  (menuUsuario || []).forEach((g) => {
    (g.items || []).forEach((item) => {
      const url = normalizarUrlInterna(item.url);
      if (!url || vistas.has(url)) return;
      vistas.add(url);
      pantallas.push({
        modulo: g.nombre || g.modulo,
        etiqueta: item.etiqueta,
        url,
      });
    });
  });
  return pantallas;
}

function validarDestinoNavegacion(url, pantallas = []) {
  const buscada = normalizarUrlInterna(url);
  if (!buscada) return null;
  return pantallas.find((p) => p.url === buscada) || null;
}

// ── Administración de fichas (pestaña Fichas en /ia) ─────────────────────────
async function listarFichasAdmin({ modulo = '', estado = '' } = {}) {
  const where = ['1=1'];
  const params = [];
  if (modulo && String(modulo).trim()) {
    where.push('LOWER(modulo) = LOWER(?)');
    params.push(String(modulo).trim());
  }
  if (estado && ['borrador', 'aprobada', 'retirada'].includes(String(estado).toLowerCase())) {
    where.push('estado = ?');
    params.push(String(estado).toLowerCase());
  }
  const [rows] = await pool.execute(
    `SELECT id, clave, modulo, seccion, ruta, tipo, titulo, contenido, fuente,
            estado, version, revisor_area AS revisorArea, aprobada_por AS aprobadaPor,
            DATE_FORMAT(fecha_aprobacion, '%Y-%m-%d %H:%i') AS fechaAprobacion,
            DATE_FORMAT(actualizado, '%Y-%m-%d %H:%i') AS actualizado
     FROM IA_Fichas
     WHERE ${where.join(' AND ')}
     ORDER BY modulo ASC, titulo ASC
     LIMIT 200`,
    params
  );
  return rows;
}

async function crearOActualizarFicha({ id = null, clave, modulo, seccion = null, ruta = null, tipo = 'proceso', titulo, contenido, revisorArea = 'sistema', aprobadaPor = null, aprobar = false }) {
  const claveLimpia = String(clave || '').trim().slice(0, 120);
  const moduloLimpio = String(modulo || '').trim().toLowerCase().slice(0, 50);
  const tituloLimpio = String(titulo || '').trim().slice(0, 200);
  const contenidoLimpio = String(contenido || '').trim();
  if (!claveLimpia || !moduloLimpio || !tituloLimpio || !contenidoLimpio) {
    return { ok: false, error: 'Clave, módulo, título y contenido son obligatorios.' };
  }

  const hash = crypto
    .createHash('sha256')
    .update(JSON.stringify([tituloLimpio, seccion || null, ruta || null, tipo || 'proceso', contenidoLimpio]))
    .digest('hex');

  const estadoFinal = aprobar ? 'aprobada' : 'borrador';
  if (id) {
    const [res] = await pool.execute(
      `UPDATE IA_Fichas
       SET clave = ?, modulo = ?, seccion = ?, ruta = ?, tipo = ?, titulo = ?, contenido = ?,
           revisor_area = ?, hash_contenido = ?, version = version + 1,
           estado = ?, aprobada_por = ?, fecha_aprobacion = ?
       WHERE id = ?`,
      [
        claveLimpia, moduloLimpio, seccion || null, ruta || null, tipo || 'proceso',
        tituloLimpio, contenidoLimpio, revisorArea || 'sistema', hash,
        estadoFinal, aprobar ? aprobadaPor : null, aprobar ? new Date() : null,
        Number(id),
      ]
    );
    if (!res.affectedRows) return { ok: false, error: 'Ficha no encontrada.' };
    return { ok: true, id: Number(id) };
  }

  const [ins] = await pool.execute(
    `INSERT INTO IA_Fichas
       (clave, modulo, seccion, ruta, tipo, titulo, contenido, revisor_area, hash_contenido, estado, aprobada_por, fecha_aprobacion)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      claveLimpia, moduloLimpio, seccion || null, ruta || null, tipo || 'proceso',
      tituloLimpio, contenidoLimpio, revisorArea || 'sistema', hash,
      estadoFinal, aprobar ? aprobadaPor : null, aprobar ? new Date() : null,
    ]
  );
  return { ok: true, id: ins.insertId };
}

async function cambiarEstadoFicha(id, estado, usuarioNombre) {
  if (!['borrador', 'aprobada', 'retirada'].includes(estado)) {
    return { ok: false, error: 'Estado inválido.' };
  }
  const [res] = await pool.execute(
    `UPDATE IA_Fichas
     SET estado = ?, aprobada_por = ?, fecha_aprobacion = ?
     WHERE id = ?`,
    [
      estado,
      estado === 'aprobada' ? usuarioNombre : null,
      estado === 'aprobada' ? new Date() : null,
      Number(id),
    ]
  );
  return res.affectedRows > 0 ? { ok: true } : { ok: false, error: 'Ficha no encontrada.' };
}

module.exports = {
  buscarFichas,
  fichasDePantalla,
  pantallasDesdeMenu,
  validarDestinoNavegacion,
  listarFichasAdmin,
  crearOActualizarFicha,
  cambiarEstadoFicha,
};
