'use strict';

// ── Servicio del Home Corporativo (/home) ───────────────────────────────────
// Gestiona novedades/noticias corporativas (Home_Novedades), permisos por rol
// (Config_Parametros configuracion / Home) y auditoría en Auditoria_Cambios.

const crypto = require('crypto');
const pool = require('./db');
const auditoria = require('./auditoria');
const { IDENTIDAD, POLITICAS, MAPA_PROCESOS } = require('../data/identidadCorporativa');

const MODULO_CONFIG = 'configuracion';
const SECCION_CONFIG = 'Home';
const ROLES_DEFECTO_PUBLICAR = 'Sistema, Directorth';
const CATEGORIAS_VALIDAS = ['Comunicado', 'Novedad', 'Evento', 'Importante'];

const normalizar = (s) =>
  String(s == null ? '' : s)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();

async function puedePublicarNovedades(rol) {
  if (!rol) return false;
  const buscado = normalizar(rol);
  if (buscado === 'sistema') return true;
  let valor = ROLES_DEFECTO_PUBLICAR;
  try {
    const [rows] = await pool.execute(
      'SELECT `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ? AND `Concepto` = ? LIMIT 1',
      [MODULO_CONFIG, SECCION_CONFIG, 'Roles que publican novedades en Home']
    );
    if (rows.length && String(rows[0].Parametro || '').trim() !== '') {
      valor = String(rows[0].Parametro).trim();
    }
  } catch (err) {
    console.error('[homeService] Error leyendo roles de publicación:', err.message);
  }
  return valor
    .split(',')
    .map(normalizar)
    .filter(Boolean)
    .includes(buscado);
}

async function listarNovedades({ incluirInactivas = false } = {}) {
  const where = incluirInactivas ? '' : 'WHERE activo = 1';
  const [rows] = await pool.query(
    `SELECT id, titulo, categoria, resumen, contenido, enlace_url, enlace_texto,
            fijada, activo, autor_id, autor_nombre, creado_en, actualizado_en
     FROM Home_Novedades
     ${where}
     ORDER BY fijada DESC, creado_en DESC, id DESC
     LIMIT 40`
  );
  return rows.map((r) => ({
    id: Number(r.id),
    titulo: r.titulo,
    categoria: r.categoria,
    resumen: r.resumen,
    contenido: r.contenido || '',
    enlaceUrl: r.enlace_url || '',
    enlaceTexto: r.enlace_texto || '',
    fijada: Boolean(r.fijada),
    activo: Boolean(r.activo),
    autorId: r.autor_id,
    autorNombre: r.autor_nombre,
    creadoEn: r.creado_en,
    actualizadoEn: r.actualizado_en,
  }));
}

function sanitizarEnlace(url) {
  const s = String(url || '').trim();
  if (!s) return null;
  if (s.startsWith('/') && !s.startsWith('//')) return s.slice(0, 500);
  if (/^https?:\/\//i.test(s)) return s.slice(0, 500);
  return null;
}

function validarDatosNovedad(datos = {}) {
  const titulo = String(datos.titulo || '').trim();
  const resumen = String(datos.resumen || '').trim();
  const contenido = String(datos.contenido || '').trim();
  const categoria = CATEGORIAS_VALIDAS.includes(datos.categoria) ? datos.categoria : 'Novedad';
  const enlaceUrl = sanitizarEnlace(datos.enlaceUrl);
  const enlaceTexto = String(datos.enlaceTexto || '').trim().slice(0, 80) || null;
  const fijada = datos.fijada ? 1 : 0;

  if (titulo.length < 4 || titulo.length > 160) {
    return { error: 'El título debe tener entre 4 y 160 caracteres.' };
  }
  if (resumen.length < 10 || resumen.length > 320) {
    return { error: 'El resumen debe tener entre 10 y 320 caracteres.' };
  }
  if (datos.enlaceUrl && !enlaceUrl) {
    return { error: 'El enlace debe empezar por https://, http:// o una ruta interna (/).' };
  }
  return { titulo, resumen, contenido: contenido || null, categoria, enlaceUrl, enlaceTexto, fijada };
}

async function crearNovedad(sesion, datos, { ip = null } = {}) {
  if (!(await puedePublicarNovedades(sesion.rol))) {
    return { ok: false, status: 403, error: 'No tienes permiso para publicar novedades.' };
  }
  const v = validarDatosNovedad(datos);
  if (v.error) return { ok: false, status: 400, error: v.error };

  let id = null;
  await pool.withTransaction(async (conn) => {
    const [res] = await conn.execute(
      `INSERT INTO Home_Novedades
         (titulo, categoria, resumen, contenido, enlace_url, enlace_texto, fijada, activo, autor_id, autor_nombre)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [v.titulo, v.categoria, v.resumen, v.contenido, v.enlaceUrl, v.enlaceTexto, v.fijada, sesion.id, sesion.nombre]
    );
    id = res.insertId;
    await auditoria.registrar(
      conn,
      { usuarioId: sesion.id, usuarioNombre: sesion.nombre, rol: sesion.rol, ip, requestId: crypto.randomUUID(), origen: 'APP' },
      {
        modulo: 'configuracion',
        seccion: 'Home',
        tabla: 'Home_Novedades',
        registroId: String(id),
        referencia: v.titulo.slice(0, 120),
        accion: 'CREAR',
        cambios: { titulo: { antes: null, despues: v.titulo }, categoria: { antes: null, despues: v.categoria } },
        motivo: 'Publicación de novedad corporativa en Home',
      }
    );
  });

  return { ok: true, id };
}

async function editarNovedad(sesion, id, datos, { ip = null } = {}) {
  if (!(await puedePublicarNovedades(sesion.rol))) {
    return { ok: false, status: 403, error: 'No tienes permiso para editar novedades.' };
  }
  const numId = parseInt(id, 10);
  if (!numId) return { ok: false, status: 400, error: 'ID inválido.' };

  const v = validarDatosNovedad(datos);
  if (v.error) return { ok: false, status: 400, error: v.error };

  const [actuales] = await pool.execute('SELECT * FROM Home_Novedades WHERE id = ? LIMIT 1', [numId]);
  if (!actuales.length) return { ok: false, status: 404, error: 'Novedad no encontrada.' };
  const antes = actuales[0];

  await pool.withTransaction(async (conn) => {
    await conn.execute(
      `UPDATE Home_Novedades
       SET titulo = ?, categoria = ?, resumen = ?, contenido = ?, enlace_url = ?, enlace_texto = ?, fijada = ?
       WHERE id = ?`,
      [v.titulo, v.categoria, v.resumen, v.contenido, v.enlaceUrl, v.enlaceTexto, v.fijada, numId]
    );
    await auditoria.registrar(
      conn,
      { usuarioId: sesion.id, usuarioNombre: sesion.nombre, rol: sesion.rol, ip, requestId: crypto.randomUUID(), origen: 'APP' },
      {
        modulo: 'configuracion',
        seccion: 'Home',
        tabla: 'Home_Novedades',
        registroId: String(numId),
        referencia: v.titulo.slice(0, 120),
        accion: 'EDITAR',
        cambios: {
          titulo: { antes: antes.titulo, despues: v.titulo },
          categoria: { antes: antes.categoria, despues: v.categoria },
          fijada: { antes: Number(antes.fijada), despues: v.fijada },
        },
        motivo: 'Edición de novedad corporativa en Home',
      }
    );
  });

  return { ok: true, id: numId };
}

async function archivarNovedad(sesion, id, { ip = null } = {}) {
  if (!(await puedePublicarNovedades(sesion.rol))) {
    return { ok: false, status: 403, error: 'No tienes permiso para archivar novedades.' };
  }
  const numId = parseInt(id, 10);
  if (!numId) return { ok: false, status: 400, error: 'ID inválido.' };

  const [actuales] = await pool.execute('SELECT id, titulo, activo FROM Home_Novedades WHERE id = ? LIMIT 1', [numId]);
  if (!actuales.length) return { ok: false, status: 404, error: 'Novedad no encontrada.' };

  await pool.withTransaction(async (conn) => {
    await conn.execute('UPDATE Home_Novedades SET activo = 0, fijada = 0 WHERE id = ?', [numId]);
    await auditoria.registrar(
      conn,
      { usuarioId: sesion.id, usuarioNombre: sesion.nombre, rol: sesion.rol, ip, requestId: crypto.randomUUID(), origen: 'APP' },
      {
        modulo: 'configuracion',
        seccion: 'Home',
        tabla: 'Home_Novedades',
        registroId: String(numId),
        referencia: String(actuales[0].titulo || '').slice(0, 120),
        accion: 'EDITAR',
        cambios: { activo: { antes: Number(actuales[0].activo), despues: 0 } },
        motivo: 'Novedad archivada desde Home',
      }
    );
  });

  return { ok: true, id: numId };
}

function obtenerContenidoCorporativo() {
  return {
    identidad: IDENTIDAD,
    politicas: POLITICAS,
    mapaProcesos: MAPA_PROCESOS,
  };
}

module.exports = {
  puedePublicarNovedades,
  listarNovedades,
  crearNovedad,
  editarNovedad,
  archivarNovedad,
  obtenerContenidoCorporativo,
  validarDatosNovedad,
};
