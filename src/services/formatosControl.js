const pool = require('./db');
const fmt = require('./formatosPlantillas');

// ── Cloud Docs › Formatos: control documental ───────────────────────────────
// Flujo de un cambio (Formatos_Versiones, migraciones/2026-12-17_formatos_control_documental.sql):
//   elabora (Roles que pueden editar formatos) → En revisión
//   revisa  (Roles que revisan formatos)      → En aprobación | Rechazada
//   aprueba (Roles que aprueban formatos)     → Aprobada (se aplica en Maestro_Plantillas) | Rechazada
// Quien elaboró puede anular su cambio mientras esté pendiente. Las versiones anteriores al sistema
// se registran a mano (estado Registrada) con sus responsables.
// Responsables siempre son usuarios del sistema (Maestro_Usuarios.ID); se guarda también el nombre.

const { ESTADO, ESTADOS_PENDIENTES, errorValidacion } = fmt;

function error(status, msg) {
  const e = new Error(msg);
  e.status = status;
  return e;
}

function mismoUsuario(a, b) {
  return a != null && b != null && String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

// Qué puede hacer este usuario con un cambio
function accionesDe(acceso, c) {
  const propio = mismoUsuario(c.elaboro_usuario, acceso.usuarioId);
  const separado = acceso.mismaPersona || !propio;
  return {
    revisar: c.estado === ESTADO.REVISION && acceso.puedeRevisar && separado,
    aprobar: c.estado === ESTADO.APROBACION && acceso.puedeAprobar && separado
      && (acceso.mismaPersona || !mismoUsuario(c.reviso_usuario, acceso.usuarioId)),
    anular: (ESTADOS_PENDIENTES.includes(c.estado) && (propio || acceso.puedeAprobar))
      || (c.estado === ESTADO.REGISTRADA && acceso.puedeEditar),
  };
}

const COLUMNAS_LISTA = `id, id_plantilla, nombre_proceso, origen, estado, version_formato, fecha_version, descripcion_cambio,
  detalle_cambios, version_base, valores_propuestos, elaboro_usuario, elaboro_nombre, elaboro_fecha,
  reviso_usuario, reviso_nombre, reviso_fecha, reviso_observacion, aprobo_usuario, aprobo_nombre, aprobo_fecha,
  aprobo_observacion, rechazo_usuario, rechazo_nombre, rechazo_fecha, rechazo_motivo, rechazo_etapa, fecha_registro,
  contenido_html IS NOT NULL AS tiene_documento, contenido_html_anterior IS NOT NULL AS tiene_documento_anterior`;

function numeroVersion(v) {
  const n = parseFloat(String(v || '').replace(/[^\d.]/g, ''));
  return Number.isFinite(n) ? n : -1;
}

// Control de cambios de un formato: pendientes primero, luego por versión (mayor primero)
async function listarVersiones(acceso, idPlantilla) {
  let rows;
  try {
    [rows] = await pool.execute(`SELECT ${COLUMNAS_LISTA} FROM Formatos_Versiones WHERE id_plantilla = ?`, [idPlantilla]);
  } catch (err) {
    if (err && err.code === 'ER_NO_SUCH_TABLE') return [];
    throw err;
  }
  const peso = (r) => (ESTADOS_PENDIENTES.includes(r.estado) ? 0 : 1);
  rows.sort((a, b) => peso(a) - peso(b)
    || numeroVersion(b.version_formato) - numeroVersion(a.version_formato)
    || b.id - a.id);
  return rows.map((r) => ({
    ...r,
    fecha_version: fmt.fechaIso(r.fecha_version),
    tiene_documento: !!Number(r.tiene_documento),
    tiene_documento_anterior: !!Number(r.tiene_documento_anterior),
    acciones: accionesDe(acceso, r),
  }));
}

async function leerCambio(conn, idCambio, bloquear = false) {
  const [rows] = await conn.execute(
    `SELECT * FROM Formatos_Versiones WHERE id = ?${bloquear ? ' FOR UPDATE' : ''}`,
    [idCambio]
  );
  if (!rows.length) throw error(404, 'Cambio no encontrado.');
  return rows[0];
}

function verificarVisible(acceso, nombreProceso) {
  if (fmt.contiene(acceso.ocultos.join(','), nombreProceso)) throw error(404, 'Cambio no encontrado.');
}

// ── Revisión ────────────────────────────────────────────────────────────────
// decision: 'aprobar' (pasa a aprobación) | 'devolver' (rechazada, con motivo)
async function revisarCambio(acceso, idCambio, { decision, observacion } = {}) {
  const obs = String(observacion || '').trim().slice(0, 500);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const c = await leerCambio(conn, idCambio, true);
    verificarVisible(acceso, c.nombre_proceso);
    if (c.estado !== ESTADO.REVISION) throw error(409, `Este cambio ya no está en revisión (estado: ${c.estado}).`);
    if (!acceso.puedeRevisar) throw error(403, 'Tu rol no revisa cambios de formatos.');
    if (!accionesDe(acceso, c).revisar) throw error(403, 'Quien elaboró el cambio no puede revisarlo.');

    if (decision === 'aprobar') {
      await conn.execute(
        `UPDATE Formatos_Versiones SET estado = ?, reviso_usuario = ?, reviso_nombre = ?, reviso_fecha = NOW(), reviso_observacion = ?
          WHERE id = ?`,
        [ESTADO.APROBACION, String(acceso.usuarioId), acceso.usuarioNombre, obs || null, c.id]
      );
      await conn.commit();
      return { ok: true, estado: ESTADO.APROBACION, notificar: { evento: 'revisado', idCambio: c.id } };
    }
    if (decision === 'devolver') {
      if (!obs) throw errorValidacion('Escribe el motivo por el que se devuelve el cambio.');
      await conn.execute(
        `UPDATE Formatos_Versiones SET estado = ?, rechazo_usuario = ?, rechazo_nombre = ?, rechazo_fecha = NOW(),
                rechazo_motivo = ?, rechazo_etapa = 'Revisión'
          WHERE id = ?`,
        [ESTADO.RECHAZADA, String(acceso.usuarioId), acceso.usuarioNombre, obs, c.id]
      );
      await conn.commit();
      return { ok: true, estado: ESTADO.RECHAZADA, notificar: { evento: 'devuelto', idCambio: c.id } };
    }
    throw errorValidacion('Decisión no válida.');
  } catch (err) {
    try { await conn.rollback(); } catch (_) { /* sin transacción abierta */ }
    throw fmt.errorTablaFaltante(err);
  } finally {
    conn.release();
  }
}

// ── Aprobación ──────────────────────────────────────────────────────────────
// decision: 'aprobar' (se aplica en Maestro_Plantillas) | 'devolver' (rechazada, con motivo)
// requiere_version (opcional): quien aprueba confirma o corrige si el cambio pasa a la siguiente versión.
async function aprobarCambio(acceso, idCambio, { decision, observacion, requiere_version: requiereVersion } = {}) {
  const obs = String(observacion || '').trim().slice(0, 500);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const c = await leerCambio(conn, idCambio, true);
    verificarVisible(acceso, c.nombre_proceso);
    if (c.estado !== ESTADO.APROBACION) throw error(409, `Este cambio no está pendiente de aprobación (estado: ${c.estado}).`);
    if (!acceso.puedeAprobar) throw error(403, 'Tu rol no aprueba cambios de formatos.');
    if (!accionesDe(acceso, c).aprobar) throw error(403, 'Quien elaboró o revisó el cambio no puede aprobarlo.');

    if (decision === 'devolver') {
      if (!obs) throw errorValidacion('Escribe el motivo por el que se devuelve el cambio.');
      await conn.execute(
        `UPDATE Formatos_Versiones SET estado = ?, rechazo_usuario = ?, rechazo_nombre = ?, rechazo_fecha = NOW(),
                rechazo_motivo = ?, rechazo_etapa = 'Aprobación'
          WHERE id = ?`,
        [ESTADO.RECHAZADA, String(acceso.usuarioId), acceso.usuarioNombre, obs, c.id]
      );
      await conn.commit();
      return { ok: true, estado: ESTADO.RECHAZADA, notificar: { evento: 'devuelto', idCambio: c.id } };
    }
    if (decision !== 'aprobar') throw errorValidacion('Decisión no válida.');

    const [pRows] = await conn.execute('SELECT * FROM Maestro_Plantillas WHERE id_plantilla = ? FOR UPDATE', [c.id_plantilla]);
    if (!pRows.length) throw error(404, 'La plantilla de este cambio ya no existe.');
    const actual = pRows[0];
    if (c.version_base != null && Number(actual.version) !== Number(c.version_base)) {
      throw error(409, 'El formato se modificó después de elaborar este cambio. Devuélvelo para que se elabore de nuevo sobre el documento actual.');
    }

    let valores = {};
    try { valores = JSON.parse(c.valores_propuestos || '{}') || {}; } catch (_) { valores = {}; }
    const set = {};
    const anteriores = {};
    ['codigo_formato', 'activo', 'fecha_version'].forEach((campo) => {
      if (Object.prototype.hasOwnProperty.call(valores, campo)) {
        set[campo] = valores[campo];
        anteriores[campo] = campo === 'fecha_version' ? (fmt.fechaIso(actual.fecha_version) || null) : actual[campo];
      }
    });
    let versionFinal = c.version_formato == null ? actual.version_formato : c.version_formato;
    const propuestaSube = String(versionFinal || '') !== String(actual.version_formato || '');
    const requiere = requiereVersion === undefined || requiereVersion === null || requiereVersion === ''
      ? null : [true, 1, '1', 'true', 'si', 'sí'].includes(typeof requiereVersion === 'string' ? requiereVersion.toLowerCase() : requiereVersion);
    let notaVersion = '';
    if (requiere === false && propuestaSube) {
      versionFinal = actual.version_formato;
      notaVersion = `Al aprobar se decidió que no requiere nueva versión: se mantiene "${actual.version_formato || '—'}".`;
    } else if (requiere === true && !propuestaSube) {
      versionFinal = fmt.siguienteVersion(actual.version_formato);
      notaVersion = `Al aprobar se decidió que requiere nueva versión: "${actual.version_formato || '—'}" → "${versionFinal}".`;
    }
    if (String(versionFinal || '') !== String(actual.version_formato || '')) {
      set.version_formato = versionFinal;
      anteriores.version_formato = actual.version_formato;
      // Versión nueva sin fecha indicada: la de la aprobación
      if (!Object.prototype.hasOwnProperty.call(valores, 'fecha_version')) {
        set.fecha_version = fmt.hoyBogota();
        anteriores.fecha_version = fmt.fechaIso(actual.fecha_version) || null;
      }
    }
    const contenidoCambio = c.contenido_html != null && c.contenido_html !== actual.contenido_html;
    if (contenidoCambio) set.contenido_html = c.contenido_html;

    const fechaFinal = set.fecha_version !== undefined ? set.fecha_version : (fmt.fechaIso(actual.fecha_version) || null);
    const resumen = [`Cambio #${c.id} aprobado`, ...String(c.detalle_cambios || '').split('\n').filter(Boolean).slice(0, 8)];
    if (notaVersion) resumen.push(notaVersion);
    if (Object.keys(set).length) {
      await fmt.aplicarEnPlantilla(conn, acceso, actual, {
        set, anteriores, cambios: resumen, motivo: String(c.descripcion_cambio || '').slice(0, 500), contenidoCambio,
      });
    }
    await conn.execute(
      `UPDATE Formatos_Versiones
          SET estado = ?, aprobo_usuario = ?, aprobo_nombre = ?, aprobo_fecha = NOW(), aprobo_observacion = ?,
              version_formato = ?, fecha_version = ?, contenido_html = ?, contenido_html_anterior = ?,
              detalle_cambios = ?
        WHERE id = ?`,
      [
        ESTADO.APROBADA, String(acceso.usuarioId), acceso.usuarioNombre, obs || null,
        versionFinal || null, fechaFinal, contenidoCambio ? c.contenido_html : actual.contenido_html,
        contenidoCambio ? actual.contenido_html : null,
        notaVersion ? [c.detalle_cambios, notaVersion].filter(Boolean).join('\n').slice(0, 60000) : c.detalle_cambios,
        c.id,
      ]
    );
    await conn.commit();
    return { ok: true, estado: ESTADO.APROBADA, notificar: { evento: 'aprobado', idCambio: c.id } };
  } catch (err) {
    try { await conn.rollback(); } catch (_) { /* sin transacción abierta */ }
    throw fmt.errorTablaFaltante(err);
  } finally {
    conn.release();
  }
}

// ── Anular ──────────────────────────────────────────────────────────────────
// Un cambio pendiente (quien lo elaboró o un aprobador) o una versión registrada a mano (quien edita).
async function anularCambio(acceso, idCambio, { motivo } = {}) {
  const m = String(motivo || '').trim().slice(0, 500);
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const c = await leerCambio(conn, idCambio, true);
    verificarVisible(acceso, c.nombre_proceso);
    if (!accionesDe(acceso, c).anular) throw error(403, 'No puedes anular este registro.');
    if (!m) throw errorValidacion('Escribe el motivo de la anulación.');
    await conn.execute(
      `UPDATE Formatos_Versiones SET estado = ?, rechazo_usuario = ?, rechazo_nombre = ?, rechazo_fecha = NOW(),
              rechazo_motivo = ?, rechazo_etapa = 'Anulación'
        WHERE id = ?`,
      [ESTADO.ANULADA, String(acceso.usuarioId), acceso.usuarioNombre, m, c.id]
    );
    await conn.commit();
    return { ok: true, estado: ESTADO.ANULADA };
  } catch (err) {
    try { await conn.rollback(); } catch (_) { /* sin transacción abierta */ }
    throw fmt.errorTablaFaltante(err);
  } finally {
    conn.release();
  }
}

// ── Registrar una versión anterior (o los responsables de la vigente) ────────
// datos: { version_formato, fecha_version, descripcion_cambio, elaboro, reviso, aprobo } (IDs de Maestro_Usuarios)
async function registrarVersion(acceso, idPlantilla, datos = {}) {
  if (!acceso.puedeEditar) throw error(403, 'Tu rol no puede registrar versiones de formatos.');
  const version = String(datos.version_formato || '').trim();
  const fecha = String(datos.fecha_version || '').trim();
  const descripcion = String(datos.descripcion_cambio || '').trim();
  if (!version) throw errorValidacion('Escribe la versión.');
  if (version.length > 10) throw errorValidacion('Versión: máximo 10 caracteres.');
  if (fecha && !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) throw errorValidacion('La fecha debe tener el formato AAAA-MM-DD.');
  if (!descripcion) throw errorValidacion('Escribe qué cambió en esa versión.');
  if (descripcion.length > 4000) throw errorValidacion('Descripción: máximo 4000 caracteres.');

  const [pRows] = await pool.execute('SELECT id_plantilla, nombre_proceso FROM Maestro_Plantillas WHERE id_plantilla = ?', [idPlantilla]);
  if (!pRows.length) throw error(404, 'Formato no encontrado.');
  verificarVisible(acceso, pRows[0].nombre_proceso);

  const ids = ['elaboro', 'reviso', 'aprobo'].map((k) => String(datos[k] || '').trim());
  if (ids.some((v) => !v)) throw errorValidacion('Elige quién elaboró, quién revisó y quién aprobó esa versión.');
  const nombres = {};
  for (const id of new Set(ids)) {
    const [u] = await pool.execute('SELECT ID, Nombre FROM Maestro_Usuarios WHERE ID = ?', [id]);
    if (!u.length) throw errorValidacion(`El usuario "${id}" no existe en el sistema.`);
    nombres[id] = u[0].Nombre || u[0].ID;
  }

  try {
    const [ins] = await pool.execute(
      `INSERT INTO Formatos_Versiones
         (id_plantilla, nombre_proceso, origen, estado, version_formato, fecha_version, descripcion_cambio,
          elaboro_usuario, elaboro_nombre, reviso_usuario, reviso_nombre, aprobo_usuario, aprobo_nombre,
          registrado_por, fecha_registro)
       VALUES (?, ?, 'Registro', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW())`,
      [
        pRows[0].id_plantilla, pRows[0].nombre_proceso, ESTADO.REGISTRADA, version, fecha || null, descripcion,
        ids[0], nombres[ids[0]], ids[1], nombres[ids[1]], ids[2], nombres[ids[2]], String(acceso.usuarioId),
      ]
    );
    return { ok: true, id: ins.insertId };
  } catch (err) {
    throw fmt.errorTablaFaltante(err);
  }
}

// ── Documento de una versión (para verlo) ───────────────────────────────────
// cual: 'documento' (propuesto si está pendiente, el que quedó si se aprobó) | 'anterior'
async function documentoDeCambio(acceso, idCambio, cual) {
  const [rows] = await pool.execute(
    `SELECT v.id, v.nombre_proceso, v.estado, v.version_formato, v.fecha_version, v.contenido_html, v.contenido_html_anterior,
            v.valores_propuestos, p.contenido_html AS html_actual, p.codigo_formato
       FROM Formatos_Versiones v JOIN Maestro_Plantillas p ON p.id_plantilla = v.id_plantilla
      WHERE v.id = ?`,
    [idCambio]
  );
  if (!rows.length) throw error(404, 'Cambio no encontrado.');
  const r = rows[0];
  verificarVisible(acceso, r.nombre_proceso);
  let html;
  if (cual === 'anterior') html = r.contenido_html_anterior;
  // Pendiente que no cambia el texto: el documento es el actual
  else html = r.contenido_html != null ? r.contenido_html : (ESTADOS_PENDIENTES.includes(r.estado) ? r.html_actual : null);
  if (html == null) throw error(404, 'No hay copia del documento de esta versión.');
  let valores = {};
  try { valores = JSON.parse(r.valores_propuestos || '{}') || {}; } catch (_) { valores = {}; }
  return {
    html,
    codigo_formato: Object.prototype.hasOwnProperty.call(valores, 'codigo_formato') ? valores.codigo_formato : r.codigo_formato,
    version_formato: r.version_formato,
    fecha_version: fmt.fechaIso(r.fecha_version),
  };
}

// Usuarios del sistema para elegir responsables
async function usuariosSeleccionables() {
  const [rows] = await pool.execute(
    "SELECT ID, Nombre, Rol, Cargo FROM Maestro_Usuarios WHERE ID IS NOT NULL AND ID <> '' ORDER BY Nombre"
  );
  return rows.map((r) => ({ id: r.ID, nombre: r.Nombre || r.ID, rol: r.Rol || '', cargo: r.Cargo || '' }));
}

module.exports = {
  listarVersiones,
  revisarCambio,
  aprobarCambio,
  anularCambio,
  registrarVersion,
  documentoDeCambio,
  usuariosSeleccionables,
  accionesDe,
};
