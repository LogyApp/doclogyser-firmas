'use strict';

// ── Servicio del Home Corporativo (/home) ───────────────────────────────────
// Gestiona novedades/noticias corporativas (Home_Novedades) con adjuntos GCS,
// visibilidad por roles, permisos (Config_Parametros configuracion / Home)
// y auditoría en Auditoria_Cambios.

const crypto = require('crypto');
const pool = require('./db');
const auditoria = require('./auditoria');
const { subirAdjuntoNovedadHome } = require('./storage');
const { IDENTIDAD, POLITICAS, MAPA_PROCESOS, DOCUMENTOS_NORMATIVOS } = require('../data/identidadCorporativa');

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

async function listarRolesDisponibles() {
  const [rows] = await pool.query(
    "SELECT DISTINCT TRIM(Rol) AS rol FROM Maestro_Usuarios WHERE Rol IS NOT NULL AND TRIM(Rol) <> '' AND LOWER(TRIM(Rol)) <> 'sistema' ORDER BY rol ASC"
  );
  return rows.map((r) => r.rol);
}

function normalizarRolesVisibles(raw) {
  if (!raw) return 'Todos';
  const arr = Array.isArray(raw) ? raw : String(raw).split(',');
  const limpios = [...new Set(arr.map((r) => String(r || '').trim()).filter(Boolean))]
    .filter((r) => normalizar(r) !== 'sistema');
  if (!limpios.length || limpios.some((r) => normalizar(r) === 'todos')) return 'Todos';
  return limpios.join(', ').slice(0, 500);
}

function novedadVisibleParaRol(rolesVisibles, rolUsuario) {
  const rolNorm = normalizar(rolUsuario);
  if (rolNorm === 'sistema') return true;
  const lista = String(rolesVisibles || 'Todos')
    .split(',')
    .map(normalizar)
    .filter(Boolean);
  if (!lista.length || lista.includes('todos')) return true;
  return lista.includes(rolNorm);
}

async function listarNovedades({ rol = 'Sistema', incluirInactivas = false } = {}) {
  const where = incluirInactivas ? '' : 'WHERE activo = 1';
  const [rows] = await pool.query(
    `SELECT id, titulo, categoria, resumen, contenido, enlace_url, enlace_texto,
            adjunto_url, adjunto_nombre, adjunto_tipo, roles_visibles,
            fijada, activo, autor_id, autor_nombre, creado_en, actualizado_en
     FROM Home_Novedades
     ${where}
     ORDER BY fijada DESC, creado_en DESC, id DESC
     LIMIT 50`
  );
  return rows
    .filter((r) => novedadVisibleParaRol(r.roles_visibles, rol))
    .map((r) => ({
      id: Number(r.id),
      titulo: r.titulo,
      categoria: r.categoria,
      resumen: r.resumen || '',
      contenido: r.contenido || '',
      enlaceUrl: r.enlace_url || '',
      enlaceTexto: r.enlace_texto || '',
      adjuntoUrl: r.adjunto_url || '',
      adjuntoNombre: r.adjunto_nombre || '',
      adjuntoTipo: r.adjunto_tipo || '',
      esImagen: Boolean(r.adjunto_tipo && String(r.adjunto_tipo).toLowerCase().startsWith('image/')),
      rolesVisibles: r.roles_visibles || 'Todos',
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

function validarDatosNovedad(datos = {}, { tieneArchivo = false, tieneAdjuntoExistente = false } = {}) {
  const titulo = String(datos.titulo || '').trim();
  const resumen = String(datos.resumen || '').trim();
  const contenido = String(datos.contenido || '').trim();
  const categoria = CATEGORIAS_VALIDAS.includes(datos.categoria) ? datos.categoria : 'Novedad';
  const enlaceUrl = sanitizarEnlace(datos.enlaceUrl);
  const enlaceTexto = String(datos.enlaceTexto || '').trim().slice(0, 80) || null;
  const fijada = datos.fijada === true || datos.fijada === 'true' || datos.fijada === '1' || datos.fijada === 1 ? 1 : 0;
  const rolesVisibles = normalizarRolesVisibles(datos.rolesVisibles);

  if (titulo.length < 3 || titulo.length > 160) {
    return { error: 'El título es obligatorio (entre 3 y 160 caracteres).' };
  }
  if (resumen.length > 320) {
    return { error: 'El resumen no puede superar 320 caracteres.' };
  }
  if (datos.enlaceUrl && String(datos.enlaceUrl).trim() && !enlaceUrl) {
    return { error: 'El enlace debe empezar por https://, http:// o una ruta interna (/).' };
  }
  if (!resumen && !contenido && !enlaceUrl && !tieneArchivo && !tieneAdjuntoExistente) {
    return { error: 'Agrega al menos un resumen, detalle, imagen, archivo adjunto o enlace.' };
  }

  return {
    titulo,
    resumen: resumen || null,
    contenido: contenido || null,
    categoria,
    enlaceUrl,
    enlaceTexto,
    fijada,
    rolesVisibles,
  };
}

async function crearNovedad(sesion, datos, { file = null, ip = null } = {}) {
  if (!(await puedePublicarNovedades(sesion.rol))) {
    return { ok: false, status: 403, error: 'No tienes permiso para publicar novedades.' };
  }
  const v = validarDatosNovedad(datos, { tieneArchivo: Boolean(file) });
  if (v.error) return { ok: false, status: 400, error: v.error };

  let adjunto = { url: null, nombre: null, tipo: null };
  if (file && file.buffer) {
    adjunto = await subirAdjuntoNovedadHome(file.buffer, file.originalname, file.mimetype);
  }

  let id = null;
  await pool.withTransaction(async (conn) => {
    const [res] = await conn.execute(
      `INSERT INTO Home_Novedades
         (titulo, categoria, resumen, contenido, enlace_url, enlace_texto,
          adjunto_url, adjunto_nombre, adjunto_tipo, roles_visibles,
          fijada, activo, autor_id, autor_nombre)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`,
      [
        v.titulo, v.categoria, v.resumen, v.contenido, v.enlaceUrl, v.enlaceTexto,
        adjunto.url, adjunto.nombre, adjunto.tipo, v.rolesVisibles,
        v.fijada, sesion.id, sesion.nombre,
      ]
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
        cambios: {
          titulo: { antes: null, despues: v.titulo },
          categoria: { antes: null, despues: v.categoria },
          roles_visibles: { antes: null, despues: v.rolesVisibles },
        },
        motivo: 'Publicación de novedad corporativa en Home',
      }
    );
  });

  return { ok: true, id };
}

async function editarNovedad(sesion, id, datos, { file = null, ip = null } = {}) {
  if (!(await puedePublicarNovedades(sesion.rol))) {
    return { ok: false, status: 403, error: 'No tienes permiso para editar novedades.' };
  }
  const numId = parseInt(id, 10);
  if (!numId) return { ok: false, status: 400, error: 'ID inválido.' };

  const [actuales] = await pool.execute('SELECT * FROM Home_Novedades WHERE id = ? LIMIT 1', [numId]);
  if (!actuales.length) return { ok: false, status: 404, error: 'Novedad no encontrada.' };
  const antes = actuales[0];

  const quitarAdjunto = datos.quitarAdjunto === true || datos.quitarAdjunto === 'true' || datos.quitarAdjunto === '1';
  const tieneAdjuntoExistente = Boolean(antes.adjunto_url && !quitarAdjunto);

  const v = validarDatosNovedad(datos, { tieneArchivo: Boolean(file), tieneAdjuntoExistente });
  if (v.error) return { ok: false, status: 400, error: v.error };

  let adjuntoUrl = quitarAdjunto ? null : antes.adjunto_url;
  let adjuntoNombre = quitarAdjunto ? null : antes.adjunto_nombre;
  let adjuntoTipo = quitarAdjunto ? null : antes.adjunto_tipo;

  if (file && file.buffer) {
    const subido = await subirAdjuntoNovedadHome(file.buffer, file.originalname, file.mimetype);
    adjuntoUrl = subido.url;
    adjuntoNombre = subido.nombre;
    adjuntoTipo = subido.tipo;
  }

  await pool.withTransaction(async (conn) => {
    await conn.execute(
      `UPDATE Home_Novedades
       SET titulo = ?, categoria = ?, resumen = ?, contenido = ?,
           enlace_url = ?, enlace_texto = ?,
           adjunto_url = ?, adjunto_nombre = ?, adjunto_tipo = ?,
           roles_visibles = ?, fijada = ?
       WHERE id = ?`,
      [
        v.titulo, v.categoria, v.resumen, v.contenido,
        v.enlaceUrl, v.enlaceTexto,
        adjuntoUrl, adjuntoNombre, adjuntoTipo,
        v.rolesVisibles, v.fijada, numId,
      ]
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
          roles_visibles: { antes: antes.roles_visibles, despues: v.rolesVisibles },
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
    documentosNormativos: DOCUMENTOS_NORMATIVOS,
  };
}

module.exports = {
  puedePublicarNovedades,
  listarRolesDisponibles,
  normalizarRolesVisibles,
  novedadVisibleParaRol,
  listarNovedades,
  crearNovedad,
  editarNovedad,
  archivarNovedad,
  obtenerContenidoCorporativo,
  validarDatosNovedad,
};
