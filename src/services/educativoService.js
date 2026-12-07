const crypto = require('crypto');
const pool = require('./db');
const { normalizarTexto } = require('./configEducativo');
const { emitirYRegistrarCertificado } = require('./certificadoEducativo');
const {
  obtenerFirmaBase64Reciente,
  obtenerUrlFirmaReciente,
  subirFirma,
} = require('./storage');
const {
  generarRegistrosParticipacionParaCurso,
  listarRegistrosParticipacionDeCurso,
} = require('./participacionEducativo');

function normalizarFormatoDocumento(val) {
  return String(val || '').trim().toUpperCase() === 'EVALUACION' ? 'EVALUACION' : 'CERTIFICADO';
}

const limpiarNombre = (v) => {
  const s = String(v || '').trim();
  const partes = s.split(' ** ');
  return (partes.length > 1 ? partes[1] : s).trim();
};

function fechaHoyBogotaISO() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Bogota',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date()).map((x) => [x.type, x.value])
  );
  return `${parts.year}-${parts.month}-${parts.day}`;
}

function sumarDiasISO(isoDate, dias) {
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (isNaN(d)) return isoDate;
  d.setUTCDate(d.getUTCDate() + Number(dias || 0));
  return d.toISOString().slice(0, 10);
}

function formatearFechaISO(val) {
  if (!val) return null;
  if (val instanceof Date) {
    if (isNaN(val)) return null;
    const y = val.getFullYear();
    const m = String(val.getMonth() + 1).padStart(2, '0');
    const d = String(val.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const m = String(val).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function parseJsonSeguro(val, fallback) {
  if (val === null || val === undefined) return fallback;
  if (typeof val === 'object') return val;
  try {
    return JSON.parse(String(val));
  } catch {
    return fallback;
  }
}

function generarCodigoCurso(area) {
  const pref = normalizarTexto(area || 'EDU').replace(/[^a-z0-9]/g, '').slice(0, 4).toUpperCase() || 'EDU';
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `${pref}-${new Date().getFullYear().toString().slice(-2)}${rand}`;
}

function normalizarFiltroAlcance(filtro) {
  const f = parseJsonSeguro(filtro, {});
  const limpiarArr = (arr) => Array.isArray(arr)
    ? [...new Set(arr.map((x) => String(x || '').trim()).filter(Boolean))]
    : [];
  return {
    cargos: limpiarArr(f.cargos),
    operaciones: limpiarArr(f.operaciones),
    regionales: limpiarArr(f.regionales),
    gruposNomina: limpiarArr(f.gruposNomina),
  };
}

function usuarioPuedeGestionarCurso(curso, cfg) {
  if (!curso) return false;
  if (cfg.esSuperAdmin) return true;
  return normalizarTexto(curso.area_propietaria) === normalizarTexto(cfg.areaAsignada);
}

// ── Catálogos para el panel administrador ───────────────────────────────────
async function obtenerCatalogosAdmin(cfg) {
  const [cargosRows, opsRows, regsRows, gruposRows, matrizRows] = await Promise.all([
    pool.query("SELECT DISTINCT Cargo FROM Config_Cargo_Laboral WHERE Cargo IS NOT NULL AND TRIM(Cargo) != '' ORDER BY Cargo").then(([r]) => r).catch(() => []),
    pool.query("SELECT DISTINCT `OPERACIÓN` AS operacion, REGIONAL AS regional FROM Maestro_Operaciones WHERE REGIONAL IS NOT NULL AND REGIONAL != 'INACTIVO' ORDER BY `OPERACIÓN`").then(([r]) => r).catch(() => []),
    pool.query("SELECT DISTINCT REGIONAL AS regional FROM Maestro_Operaciones WHERE REGIONAL IS NOT NULL AND REGIONAL != 'INACTIVO' ORDER BY REGIONAL").then(([r]) => r).catch(() => []),
    pool.query("SELECT DISTINCT `Grupo Nomina` AS grupo FROM Config_Cargo_Laboral WHERE `Grupo Nomina` IS NOT NULL AND TRIM(`Grupo Nomina`) != '' ORDER BY `Grupo Nomina`").then(([r]) => r).catch(() => []),
    pool.query(`
      SELECT COALESCE(TRIM(c.\`Grupo Nomina\`), '') AS grupoNomina,
             COALESCE(TRIM(v.Regional), '') AS regional,
             COALESCE(TRIM(v.\`Operación\`), '') AS operacion,
             COALESCE(TRIM(v.Cargo), '') AS cargo,
             COUNT(DISTINCT v.\`Identificación\`) AS total
        FROM \`Maestro_Vinculación\` v
        LEFT JOIN Config_Cargo_Laboral c
          ON LOWER(TRIM(v.Cargo)) COLLATE utf8mb4_unicode_ci = LOWER(TRIM(c.Cargo)) COLLATE utf8mb4_unicode_ci
       WHERE v.Estado = 'Activo'
       GROUP BY grupoNomina, regional, operacion, cargo
    `).then(([r]) => r).catch((e) => {
      console.error('[educativo] Error consultando audienciaMatriz:', e.message);
      return [];
    }),
  ]);

  const diasMaxProg = cfg.diasMaxProgramacion || 15;
  const fechaHoy = fechaHoyBogotaISO();
  const fechaMaxProgramacion = sumarDiasISO(fechaHoy, diasMaxProg);

  return {
    esSuperAdmin: cfg.esSuperAdmin,
    areaAsignada: cfg.areaAsignada,
    areasDisponibles: cfg.esSuperAdmin ? cfg.areasDisponibles : [cfg.areaAsignada],
    tamanoMaxArchivoMB: cfg.tamanoMaxArchivoMB,
    diasMaxProgramacion: diasMaxProg,
    notificacionesHabilitadas: !!cfg.notificacionesHabilitadas,
    fechaHoy,
    fechaMaxProgramacion,
    categorias: ['Inducción', 'Reinducción', 'Capacitación', 'Curso', 'Taller'],
    cargos: cargosRows.map((r) => r.Cargo),
    operaciones: opsRows.map((r) => ({ operacion: r.operacion, regional: r.regional })),
    regionales: regsRows.map((r) => r.regional),
    gruposNomina: gruposRows.map((r) => r.grupo),
    audienciaMatriz: matrizRows.map((r) => ({
      grupoNomina: r.grupoNomina || '',
      regional: r.regional || '',
      operacion: r.operacion || '',
      cargo: r.cargo || '',
      total: Number(r.total) || 0,
    })),
  };
}

// ── Listar cursos (Panel Administrador) ─────────────────────────────────────
async function listarCursosAdmin(cfg, filtros = {}) {
  const where = [];
  const params = [];

  if (!cfg.esSuperAdmin) {
    where.push('LOWER(TRIM(c.area_propietaria)) = LOWER(TRIM(?))');
    params.push(cfg.areaAsignada);
  } else if (filtros.area && filtros.area !== 'todas') {
    where.push('LOWER(TRIM(c.area_propietaria)) = LOWER(TRIM(?))');
    params.push(filtros.area);
  }

  if (filtros.estado && filtros.estado !== 'todos') {
    where.push('c.estado = ?');
    params.push(filtros.estado);
  }
  if (filtros.categoria && filtros.categoria !== 'todas') {
    where.push('c.categoria = ?');
    params.push(filtros.categoria);
  }
  if (filtros.q && String(filtros.q).trim()) {
    where.push('(c.titulo LIKE ? OR c.descripcion LIKE ? OR c.codigo LIKE ?)');
    const like = `%${String(filtros.q).trim()}%`;
    params.push(like, like, like);
  }

  const sql = `
    SELECT c.*,
           (SELECT COUNT(*) FROM Edu_Modulos m WHERE m.curso_id = c.id) AS total_modulos,
           (SELECT COUNT(*) FROM Edu_Lecciones l INNER JOIN Edu_Modulos m ON l.modulo_id = m.id WHERE m.curso_id = c.id) AS total_lecciones,
           (SELECT COUNT(*) FROM Edu_Preguntas p WHERE p.curso_id = c.id) AS total_preguntas,
           (SELECT COUNT(*) FROM Edu_Inscripciones i WHERE i.curso_id = c.id) AS total_inscritos,
           (SELECT COUNT(*) FROM Edu_Inscripciones i WHERE i.curso_id = c.id AND i.estado = 'COMPLETADO') AS total_completados,
           (SELECT COUNT(*) FROM Edu_Inscripciones i WHERE i.curso_id = c.id AND i.certificado_url IS NOT NULL) AS total_certificados
      FROM Edu_Cursos c
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
     ORDER BY FIELD(c.estado, 'PUBLICADO', 'BORRADOR', 'ARCHIVADO'), c.fecha_actualizacion DESC
  `;

  const [rows] = await pool.query(sql, params);
  return rows.map((r) => ({
    ...r,
    duracion_minutos: Number(r.duracion_minutos) || Math.max(1, Math.round((Number(r.duracion_horas) || 1) * 60)),
    fecha_programacion: formatearFechaISO(r.fecha_programacion),
    responsable_nombre: limpiarNombre(r.responsable_nombre || ''),
    alcance_filtro: normalizarFiltroAlcance(r.alcance_filtro),
    obligatorio: !!r.obligatorio,
    requiere_evaluacion: !!r.requiere_evaluacion,
    emite_certificado: !!r.emite_certificado,
    formato_documento: normalizarFormatoDocumento(r.formato_documento),
  }));
}

// ── Obtener detalle completo de un curso (Admin) ────────────────────────────
async function obtenerCursoCompletoAdmin(cursoId, cfg) {
  const [[curso]] = await pool.execute('SELECT * FROM Edu_Cursos WHERE id = ?', [cursoId]);
  if (!curso) return null;
  if (cfg && !usuarioPuedeGestionarCurso(curso, cfg)) {
    const err = new Error('No tienes permiso para acceder a cursos de otra área.');
    err.status = 403;
    throw err;
  }

  const [modulos, lecciones, preguntas, manuales] = await Promise.all([
    pool.execute('SELECT * FROM Edu_Modulos WHERE curso_id = ? ORDER BY orden ASC, id ASC', [cursoId]).then(([r]) => r),
    pool.execute(
      `SELECT l.* FROM Edu_Lecciones l
         INNER JOIN Edu_Modulos m ON l.modulo_id = m.id
        WHERE m.curso_id = ?
        ORDER BY m.orden ASC, l.orden ASC, l.id ASC`,
      [cursoId]
    ).then(([r]) => r),
    pool.execute('SELECT * FROM Edu_Preguntas WHERE curso_id = ? ORDER BY orden ASC, id ASC', [cursoId]).then(([r]) => r),
    pool.execute(
      'SELECT identificacion, trabajador_nombre, cargo, operacion, estado, progreso_pct FROM Edu_Inscripciones WHERE curso_id = ? AND asignacion_manual = 1 ORDER BY trabajador_nombre',
      [cursoId]
    ).then(([r]) => r),
  ]);

  const leccionesPorModulo = new Map();
  lecciones.forEach((l) => {
    if (!leccionesPorModulo.has(l.modulo_id)) leccionesPorModulo.set(l.modulo_id, []);
    leccionesPorModulo.get(l.modulo_id).push({
      ...l,
      obligatoria: !!l.obligatoria,
    });
  });

  return {
    ...curso,
    duracion_minutos: Number(curso.duracion_minutos) || Math.max(1, Math.round((Number(curso.duracion_horas) || 1) * 60)),
    fecha_programacion: formatearFechaISO(curso.fecha_programacion),
    responsable_nombre: limpiarNombre(curso.responsable_nombre || ''),
    alcance_filtro: normalizarFiltroAlcance(curso.alcance_filtro),
    obligatorio: !!curso.obligatorio,
    requiere_evaluacion: !!curso.requiere_evaluacion,
    emite_certificado: !!curso.emite_certificado,
    formato_documento: normalizarFormatoDocumento(curso.formato_documento),
    modulos: modulos.map((m) => ({
      ...m,
      lecciones: leccionesPorModulo.get(m.id) || [],
    })),
    preguntas: preguntas.map((p) => ({
      ...p,
      opciones: parseJsonSeguro(p.opciones, []),
    })),
    asignadosManuales: manuales,
    generar_registro_participacion: !!curso.generar_registro_participacion,
    registrosParticipacion: await listarRegistrosParticipacionDeCurso(curso.id).catch(() => []),
  };
}

// ── Crear o actualizar un curso completo (con módulos, lecciones y quiz) ────
async function guardarCursoCompleto(payload, usuario, cfg) {
  const esEdicion = !!payload.id;
  const titulo = String(payload.titulo || '').trim();
  if (!titulo) {
    const err = new Error('El título del curso es obligatorio.');
    err.status = 400;
    throw err;
  }

  const areaPropietaria = cfg.esSuperAdmin
    ? (String(payload.area_propietaria || cfg.areaAsignada || 'Talento Humano').trim())
    : cfg.areaAsignada;

  const categoria = String(payload.categoria || 'Capacitación').trim();
  const descripcion = String(payload.descripcion || '').trim() || null;
  const portadaUrl = String(payload.portada_url || '').trim() || null;
  const duracionMinutos = payload.duracion_minutos !== undefined && payload.duracion_minutos !== null && payload.duracion_minutos !== ''
    ? Math.max(1, Math.min(30000, Math.round(Number(payload.duracion_minutos) || 60)))
    : Math.max(1, Math.min(30000, Math.round((Number(payload.duracion_horas) || 1) * 60)));
  const duracionHoras = Math.max(0.02, Math.min(500, Number((duracionMinutos / 60).toFixed(2))));
  const obligatorio = payload.obligatorio ? 1 : 0;
  const emiteCertificado = payload.emite_certificado === false ? 0 : 1;
  const formatoDocumento = normalizarFormatoDocumento(payload.formato_documento);
  const requiereEvaluacion = (emiteCertificado === 1 && formatoDocumento === 'EVALUACION')
    ? 1
    : (payload.requiere_evaluacion ? 1 : 0);
  const notaMinima = Math.max(10, Math.min(100, parseInt(payload.nota_minima, 10) || 80));
  const intentosMaximos = Math.max(0, Math.min(20, parseInt(payload.intentos_maximos, 10) ?? 3));
  const alcanceTipo = ['TODOS', 'SEGMENTADO', 'MANUAL'].includes(payload.alcance_tipo) ? payload.alcance_tipo : 'SEGMENTADO';
  const alcanceFiltro = normalizarFiltroAlcance(payload.alcance_filtro);
  const vigenciaDias = payload.vigencia_dias ? Math.max(1, parseInt(payload.vigencia_dias, 10) || 0) : null;
  const fechaProgramacion = formatearFechaISO(payload.fecha_programacion);
  const generarRegistroParticipacion = (['SEGMENTADO', 'MANUAL'].includes(alcanceTipo) && payload.generar_registro_participacion) ? 1 : 0;
  const estado = ['BORRADOR', 'PUBLICADO', 'ARCHIVADO'].includes(payload.estado) ? payload.estado : 'BORRADOR';
  const responsableUsuarioId = String(payload.responsable_usuario_id || usuario.usuarioId || '').trim() || null;
  const responsableNombre = limpiarNombre(usuario.colaborador || usuario.usuarioNombre || payload.responsable_nombre || '') || null;
  const responsableCargo = String(payload.responsable_cargo || usuario.cargo || '').trim() || null;

  // Validar fecha de programación (máximo N días a futuro, por defecto 15)
  const diasMaxProg = cfg.diasMaxProgramacion || 15;
  const hoyISO = fechaHoyBogotaISO();
  const maxISO = sumarDiasISO(hoyISO, diasMaxProg);
  if (fechaProgramacion && fechaProgramacion > maxISO) {
    const err = new Error(`La fecha de programación no puede superar ${diasMaxProg} días a partir de hoy (máximo ${maxISO}).`);
    err.status = 400;
    throw err;
  }

  // Validar asignación manual obligatoria
  const cedulasManuales = Array.isArray(payload.manualIdentificaciones)
    ? [...new Set(payload.manualIdentificaciones.map((c) => String(c || '').replace(/[^0-9A-Za-z-]/g, '').trim()).filter(Boolean))]
    : null;
  if (alcanceTipo === 'MANUAL' && (!cedulasManuales || cedulasManuales.length === 0)) {
    const err = new Error('Debes seleccionar al menos un colaborador cuando el público objetivo es "Solo colaboradores asignados manualmente".');
    err.status = 400;
    throw err;
  }

  const modulos = Array.isArray(payload.modulos) ? payload.modulos : [];
  const preguntas = Array.isArray(payload.preguntas) ? payload.preguntas : [];
  const preguntasValidas = preguntas.filter((p) => {
    const enun = String(p.enunciado || '').trim();
    const ops = Array.isArray(p.opciones) ? p.opciones.map((o) => String(o || '').trim()).filter(Boolean) : [];
    return enun && ops.length >= 2;
  });
  if (estado === 'PUBLICADO' && emiteCertificado === 1 && formatoDocumento === 'EVALUACION' && preguntasValidas.length === 0) {
    const err = new Error('El formato "Documento de Evaluación de Capacitación" requiere al menos una pregunta configurada en la evaluación antes de publicar.');
    err.status = 400;
    throw err;
  }

  const conn = await pool.getConnection();
  let cursoId = esEdicion ? Number(payload.id) : null;
  try {
    await conn.beginTransaction();

    if (esEdicion) {
      const [[existente]] = await conn.execute('SELECT * FROM Edu_Cursos WHERE id = ?', [cursoId]);
      if (!existente) {
        const err = new Error('Curso no encontrado.');
        err.status = 404;
        throw err;
      }
      if (!usuarioPuedeGestionarCurso(existente, cfg)) {
        const err = new Error('No tienes permiso para editar cursos de otra área.');
        err.status = 403;
        throw err;
      }
      const fechaExistente = formatearFechaISO(existente.fecha_programacion);
      if (fechaProgramacion && fechaProgramacion < hoyISO && fechaProgramacion !== fechaExistente) {
        const err = new Error('La fecha de programación no puede ser anterior a hoy.');
        err.status = 400;
        throw err;
      }
      const respNombreFinal = limpiarNombre(existente.responsable_nombre || responsableNombre || '') || responsableNombre;
      const respUidFinal = existente.responsable_usuario_id || responsableUsuarioId;
      await conn.execute(
        `UPDATE Edu_Cursos
            SET titulo = ?, descripcion = ?, categoria = ?, area_propietaria = ?, portada_url = ?,
                duracion_horas = ?, duracion_minutos = ?, obligatorio = ?, requiere_evaluacion = ?, nota_minima = ?,
                intentos_maximos = ?, emite_certificado = ?, formato_documento = ?, alcance_tipo = ?, alcance_filtro = ?,
                vigencia_dias = ?, fecha_programacion = ?, generar_registro_participacion = ?, responsable_usuario_id = ?, responsable_nombre = ?, responsable_cargo = ?,
                estado = ?, actualizado_por = ?
          WHERE id = ?`,
        [
          titulo, descripcion, categoria, areaPropietaria, portadaUrl,
          duracionHoras, duracionMinutos, obligatorio, requiereEvaluacion, notaMinima,
          intentosMaximos, emiteCertificado, formatoDocumento, alcanceTipo, JSON.stringify(alcanceFiltro),
          vigenciaDias, fechaProgramacion, generarRegistroParticipacion, respUidFinal, respNombreFinal, responsableCargo,
          estado, usuario.usuarioId, cursoId,
        ]
      );
    } else {
      if (fechaProgramacion && fechaProgramacion < hoyISO) {
        const err = new Error('La fecha de programación no puede ser anterior a hoy.');
        err.status = 400;
        throw err;
      }
      const codigo = String(payload.codigo || '').trim() || generarCodigoCurso(areaPropietaria);
      const [ins] = await conn.execute(
        `INSERT INTO Edu_Cursos
          (codigo, titulo, descripcion, categoria, area_propietaria, portada_url, duracion_horas, duracion_minutos,
           obligatorio, requiere_evaluacion, nota_minima, intentos_maximos, emite_certificado, formato_documento,
           alcance_tipo, alcance_filtro, vigencia_dias, fecha_programacion, generar_registro_participacion, responsable_usuario_id, responsable_nombre,
           responsable_cargo, estado, creado_por, actualizado_por)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          codigo, titulo, descripcion, categoria, areaPropietaria, portadaUrl, duracionHoras, duracionMinutos,
          obligatorio, requiereEvaluacion, notaMinima, intentosMaximos, emiteCertificado, formatoDocumento,
          alcanceTipo, JSON.stringify(alcanceFiltro), vigenciaDias, fechaProgramacion, generarRegistroParticipacion, responsableUsuarioId,
          responsableNombre, responsableCargo, estado, usuario.usuarioId, usuario.usuarioId,
        ]
      );
      cursoId = ins.insertId;
    }

    // Sincronizar módulos y lecciones preservando IDs existentes para no perder progreso de trabajadores
    const [modExistentes] = await conn.execute('SELECT id FROM Edu_Modulos WHERE curso_id = ?', [cursoId]);
    const idsModExistentes = new Set(modExistentes.map((m) => m.id));
    const idsModConservados = new Set();

    for (let mi = 0; mi < modulos.length; mi++) {
      const m = modulos[mi];
      const modTitulo = String(m.titulo || `Módulo ${mi + 1}`).trim();
      const modDesc = String(m.descripcion || '').trim() || null;
      let moduloId = m.id && idsModExistentes.has(Number(m.id)) ? Number(m.id) : null;

      if (moduloId) {
        await conn.execute(
          'UPDATE Edu_Modulos SET titulo = ?, descripcion = ?, orden = ? WHERE id = ? AND curso_id = ?',
          [modTitulo, modDesc, mi + 1, moduloId, cursoId]
        );
      } else {
        const [insM] = await conn.execute(
          'INSERT INTO Edu_Modulos (curso_id, titulo, descripcion, orden) VALUES (?, ?, ?, ?)',
          [cursoId, modTitulo, modDesc, mi + 1]
        );
        moduloId = insM.insertId;
      }
      idsModConservados.add(moduloId);

      const [lecExistentes] = await conn.execute('SELECT id FROM Edu_Lecciones WHERE modulo_id = ?', [moduloId]);
      const idsLecExistentes = new Set(lecExistentes.map((l) => l.id));
      const idsLecConservadas = new Set();

      const lecciones = Array.isArray(m.lecciones) ? m.lecciones : [];
      for (let li = 0; li < lecciones.length; li++) {
        const l = lecciones[li];
        const lecTitulo = String(l.titulo || `Lección ${li + 1}`).trim();
        const lecTipo = ['VIDEO_URL', 'VIDEO_ARCHIVO', 'PRESENTACION', 'PDF', 'LECTURA', 'ENLACE'].includes(l.tipo)
          ? l.tipo
          : 'LECTURA';
        const lecUrl = String(l.contenido_url || '').trim() || null;
        const lecHtml = l.contenido_html ? String(l.contenido_html) : null;
        const lecArch = String(l.archivo_nombre || '').trim() || null;
        const lecDur = Math.max(1, parseInt(l.duracion_minutos, 10) || 5);
        const lecOblig = l.obligatoria === false ? 0 : 1;

        let leccionId = l.id && idsLecExistentes.has(Number(l.id)) ? Number(l.id) : null;
        if (leccionId) {
          await conn.execute(
            `UPDATE Edu_Lecciones
                SET titulo = ?, tipo = ?, contenido_url = ?, contenido_html = ?,
                    archivo_nombre = ?, duracion_minutos = ?, orden = ?, obligatoria = ?
              WHERE id = ? AND modulo_id = ?`,
            [lecTitulo, lecTipo, lecUrl, lecHtml, lecArch, lecDur, li + 1, lecOblig, leccionId, moduloId]
          );
        } else {
          const [insL] = await conn.execute(
            `INSERT INTO Edu_Lecciones
              (modulo_id, titulo, tipo, contenido_url, contenido_html, archivo_nombre, duracion_minutos, orden, obligatoria)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [moduloId, lecTitulo, lecTipo, lecUrl, lecHtml, lecArch, lecDur, li + 1, lecOblig]
          );
          leccionId = insL.insertId;
        }
        idsLecConservadas.add(leccionId);
      }

      const lecAEliminar = [...idsLecExistentes].filter((id) => !idsLecConservadas.has(id));
      if (lecAEliminar.length) {
        await conn.query(`DELETE FROM Edu_Lecciones WHERE id IN (${lecAEliminar.map(() => '?').join(',')})`, lecAEliminar);
      }
    }

    const modAEliminar = [...idsModExistentes].filter((id) => !idsModConservados.has(id));
    if (modAEliminar.length) {
      await conn.query(`DELETE FROM Edu_Modulos WHERE id IN (${modAEliminar.map(() => '?').join(',')})`, modAEliminar);
    }

    // Sincronizar preguntas del curso
    await conn.execute('DELETE FROM Edu_Preguntas WHERE curso_id = ?', [cursoId]);
    for (let pi = 0; pi < preguntas.length; pi++) {
      const p = preguntas[pi];
      const enunciado = String(p.enunciado || '').trim();
      const opciones = Array.isArray(p.opciones) ? p.opciones.map((o) => String(o || '').trim()).filter(Boolean) : [];
      if (!enunciado || opciones.length < 2) continue;
      const respIdx = Math.max(0, Math.min(opciones.length - 1, parseInt(p.respuesta_correcta, 10) || 0));
      const retro = String(p.retroalimentacion || '').trim() || null;
      await conn.execute(
        'INSERT INTO Edu_Preguntas (curso_id, enunciado, opciones, respuesta_correcta, retroalimentacion, orden) VALUES (?, ?, ?, ?, ?, ?)',
        [cursoId, enunciado, JSON.stringify(opciones), respIdx, retro, pi + 1]
      );
    }

    // Asignaciones manuales (sincronizar altas y bajas si alcance es MANUAL)
    if (cedulasManuales !== null) {
      if (cedulasManuales.length > 0) {
        await conn.query(
          `UPDATE Edu_Inscripciones SET asignacion_manual = 0 WHERE curso_id = ? AND asignacion_manual = 1 AND identificacion NOT IN (${cedulasManuales.map(() => '?').join(',')})`,
          [cursoId, ...cedulasManuales]
        );
      } else {
        await conn.execute('UPDATE Edu_Inscripciones SET asignacion_manual = 0 WHERE curso_id = ? AND asignacion_manual = 1', [cursoId]);
      }
      for (const ced of cedulasManuales) {
        const [[vinc]] = await conn.execute(
          `SELECT \`Id Vinculación\` AS idVinc, Trabajador, Cargo, \`Operación\` AS operacion, Regional
             FROM \`Maestro_Vinculación\`
            WHERE \`Identificación\` = ?
            ORDER BY (Estado = 'Activo') DESC, \`Fecha de Ingreso\` DESC
            LIMIT 1`,
          [ced]
        );
        await conn.execute(
          `INSERT INTO Edu_Inscripciones
            (curso_id, identificacion, id_vinculacion, trabajador_nombre, cargo, operacion, regional, asignacion_manual, estado)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1, 'PENDIENTE')
           ON DUPLICATE KEY UPDATE asignacion_manual = 1`,
          [
            cursoId, ced,
            vinc ? vinc.idVinc : null,
            vinc ? limpiarNombre(vinc.Trabajador) : ced,
            vinc ? vinc.Cargo : null,
            vinc ? vinc.operacion : null,
            vinc ? vinc.Regional : null,
          ]
        );
      }
    }

    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  let participacionGenerada = null;
  if (estado === 'PUBLICADO' && generarRegistroParticipacion === 1) {
    try {
      participacionGenerada = await generarRegistrosParticipacionParaCurso({
        curso: {
          id: cursoId,
          titulo,
          area_propietaria: areaPropietaria,
          estado,
          alcance_tipo: alcanceTipo,
          alcance_filtro: alcanceFiltro,
          fecha_programacion: fechaProgramacion,
          generar_registro_participacion: 1,
        },
        usuario,
        cfg,
        manualIdentificaciones: cedulasManuales,
      });
    } catch (err) {
      console.error('[educativo] Error generando registros de participación:', err.message);
      participacionGenerada = { error: err.message, creados: [] };
    }
  }

  const detalle = await obtenerCursoCompletoAdmin(cursoId, cfg);
  return { ...detalle, participacionGenerada };
}

async function cambiarEstadoCurso(cursoId, estado, usuario, cfg) {
  if (!['BORRADOR', 'PUBLICADO', 'ARCHIVADO'].includes(estado)) {
    const err = new Error('Estado inválido.');
    err.status = 400;
    throw err;
  }
  const [[curso]] = await pool.execute('SELECT * FROM Edu_Cursos WHERE id = ?', [cursoId]);
  if (!curso) {
    const err = new Error('Curso no encontrado.');
    err.status = 404;
    throw err;
  }
  if (!usuarioPuedeGestionarCurso(curso, cfg)) {
    const err = new Error('No tienes permiso para modificar cursos de otra área.');
    err.status = 403;
    throw err;
  }
  if (estado === 'PUBLICADO' && curso.emite_certificado && normalizarFormatoDocumento(curso.formato_documento) === 'EVALUACION') {
    const [[pregCount]] = await pool.execute('SELECT COUNT(*) AS total FROM Edu_Preguntas WHERE curso_id = ?', [cursoId]);
    if (!Number(pregCount?.total)) {
      const err = new Error('Este curso tiene formato "Documento de Evaluación de Capacitación". Debes agregar al menos una pregunta antes de publicarlo.');
      err.status = 400;
      throw err;
    }
  }
  await pool.execute('UPDATE Edu_Cursos SET estado = ?, actualizado_por = ? WHERE id = ?', [estado, usuario.usuarioId, cursoId]);

  let participacionGenerada = null;
  if (estado === 'PUBLICADO' && Number(curso.generar_registro_participacion) === 1) {
    try {
      participacionGenerada = await generarRegistrosParticipacionParaCurso({
        curso: { ...curso, estado: 'PUBLICADO', generar_registro_participacion: 1 },
        usuario,
        cfg,
      });
    } catch (err) {
      console.error('[educativo] Error generando registros de participación al publicar:', err.message);
      participacionGenerada = { error: err.message, creados: [] };
    }
  }
  return { id: cursoId, estado, participacionGenerada };
}

async function duplicarCurso(cursoId, usuario, cfg) {
  const orig = await obtenerCursoCompletoAdmin(cursoId, cfg);
  if (!orig) {
    const err = new Error('Curso no encontrado.');
    err.status = 404;
    throw err;
  }
  const copia = {
    titulo: `${orig.titulo} (Copia)`,
    descripcion: orig.descripcion,
    categoria: orig.categoria,
    area_propietaria: cfg.esSuperAdmin ? orig.area_propietaria : cfg.areaAsignada,
    portada_url: orig.portada_url,
    duracion_horas: orig.duracion_horas,
    duracion_minutos: orig.duracion_minutos,
    obligatorio: orig.obligatorio,
    requiere_evaluacion: orig.requiere_evaluacion,
    nota_minima: orig.nota_minima,
    intentos_maximos: orig.intentos_maximos,
    emite_certificado: orig.emite_certificado,
    formato_documento: normalizarFormatoDocumento(orig.formato_documento),
    generar_registro_participacion: orig.generar_registro_participacion,
    alcance_tipo: orig.alcance_tipo === 'MANUAL' && !(orig.asignadosManuales || []).length ? 'SEGMENTADO' : orig.alcance_tipo,
    alcance_filtro: orig.alcance_filtro,
    manualIdentificaciones: (orig.asignadosManuales || []).map((a) => a.identificacion),
    vigencia_dias: orig.vigencia_dias,
    fecha_programacion: null,
    responsable_usuario_id: usuario.usuarioId,
    responsable_nombre: limpiarNombre(usuario.colaborador || usuario.usuarioNombre),
    responsable_cargo: usuario.cargo,
    estado: 'BORRADOR',
    modulos: orig.modulos.map((m) => ({
      titulo: m.titulo,
      descripcion: m.descripcion,
      lecciones: m.lecciones.map((l) => ({
        titulo: l.titulo,
        tipo: l.tipo,
        contenido_url: l.contenido_url,
        contenido_html: l.contenido_html,
        archivo_nombre: l.archivo_nombre,
        duracion_minutos: l.duracion_minutos,
        obligatoria: l.obligatoria,
      })),
    })),
    preguntas: orig.preguntas.map((p) => ({
      enunciado: p.enunciado,
      opciones: p.opciones,
      respuesta_correcta: p.respuesta_correcta,
      retroalimentacion: p.retroalimentacion,
    })),
  };
  return guardarCursoCompleto(copia, usuario, cfg);
}

async function eliminarCurso(cursoId, cfg) {
  const [[curso]] = await pool.execute('SELECT * FROM Edu_Cursos WHERE id = ?', [cursoId]);
  if (!curso) {
    const err = new Error('Curso no encontrado.');
    err.status = 404;
    throw err;
  }
  if (!usuarioPuedeGestionarCurso(curso, cfg)) {
    const err = new Error('No tienes permiso para eliminar cursos de otra área.');
    err.status = 403;
    throw err;
  }
  await pool.execute('DELETE FROM Edu_Cursos WHERE id = ?', [cursoId]);
  return { ok: true };
}

// ── Seguimiento y cumplimiento (Admin) ──────────────────────────────────────
async function obtenerSeguimientoAdmin(cfg, filtros = {}) {
  const where = [];
  const params = [];

  if (!cfg.esSuperAdmin) {
    where.push('LOWER(TRIM(c.area_propietaria)) = LOWER(TRIM(?))');
    params.push(cfg.areaAsignada);
  } else if (filtros.area && filtros.area !== 'todas') {
    where.push('LOWER(TRIM(c.area_propietaria)) = LOWER(TRIM(?))');
    params.push(filtros.area);
  }

  if (filtros.cursoId) {
    where.push('i.curso_id = ?');
    params.push(Number(filtros.cursoId));
  }
  if (filtros.estado && filtros.estado !== 'todos') {
    where.push('i.estado = ?');
    params.push(filtros.estado);
  }
  if (filtros.regional && filtros.regional !== 'todas') {
    where.push('i.regional = ?');
    params.push(filtros.regional);
  }
  if (filtros.operacion && filtros.operacion !== 'todas') {
    where.push('i.operacion = ?');
    params.push(filtros.operacion);
  }
  if (filtros.q && String(filtros.q).trim()) {
    where.push('(i.identificacion LIKE ? OR i.trabajador_nombre LIKE ? OR c.titulo LIKE ?)');
    const like = `%${String(filtros.q).trim()}%`;
    params.push(like, like, like);
  }

  const [rows] = await pool.query(
    `SELECT i.*, c.titulo AS curso_titulo, c.codigo AS curso_codigo, c.categoria AS curso_categoria,
            c.area_propietaria, c.duracion_horas, c.requiere_evaluacion, c.obligatorio
       FROM Edu_Inscripciones i
       INNER JOIN Edu_Cursos c ON i.curso_id = c.id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY i.fecha_actualizacion DESC
      LIMIT 1000`,
    params
  );

  const total = rows.length;
  const completados = rows.filter((r) => r.estado === 'COMPLETADO').length;
  const enProgreso = rows.filter((r) => r.estado === 'EN_PROGRESO').length;
  const pendientes = rows.filter((r) => r.estado === 'PENDIENTE' || r.estado === 'REPROBADO').length;
  const certificados = rows.filter((r) => !!r.certificado_url).length;
  const cumplimientoPct = total ? Math.round((completados * 100) / total) : 0;

  return {
    kpis: { total, completados, enProgreso, pendientes, certificados, cumplimientoPct },
    filas: rows,
  };
}

// ── Búsqueda rápida de trabajadores activos (para asignación manual) ────────
async function buscarTrabajadoresActivos(q) {
  const term = String(q || '').trim();
  if (term.length < 2) return [];
  const like = `%${term}%`;
  const [rows] = await pool.query(
    `SELECT \`Id Vinculación\` AS idVinculacion, \`Identificación\` AS identificacion,
            Trabajador, Cargo, \`Operación\` AS operacion, Regional
       FROM \`Maestro_Vinculación\`
      WHERE Estado = 'Activo' AND (LOWER(\`Identificación\`) LIKE LOWER(?) OR LOWER(Trabajador) LIKE LOWER(?))
      ORDER BY Trabajador ASC
      LIMIT 25`,
    [like, like]
  );
  return rows.map((r) => ({
    idVinculacion: r.idVinculacion,
    identificacion: String(r.identificacion),
    nombre: limpiarNombre(r.Trabajador),
    cargo: r.Cargo || '',
    operacion: r.operacion || '',
    regional: r.Regional || '',
  }));
}

// ── Previsualizar listado de colaboradores activos que coinciden con el público objetivo ──
async function obtenerAudienciaPreview(alcanceTipo = 'SEGMENTADO', alcanceFiltro = {}, manualIdentificaciones = []) {
  const tipo = ['TODOS', 'SEGMENTADO', 'MANUAL'].includes(alcanceTipo) ? alcanceTipo : 'SEGMENTADO';

  if (tipo === 'MANUAL') {
    const ceds = [...new Set((manualIdentificaciones || []).map((c) => String(c || '').replace(/[^0-9A-Za-z-]/g, '').trim()).filter(Boolean))];
    if (!ceds.length) return { total: 0, colaboradores: [] };
    const [rows] = await pool.query(
      `SELECT v.\`Identificación\` AS identificacion, v.Trabajador, v.Cargo,
              v.\`Operación\` AS operacion, v.Regional AS regional,
              COALESCE(c.\`Grupo Nomina\`, '') AS grupoNomina
         FROM \`Maestro_Vinculación\` v
         LEFT JOIN Config_Cargo_Laboral c
           ON LOWER(TRIM(v.Cargo)) COLLATE utf8mb4_unicode_ci = LOWER(TRIM(c.Cargo)) COLLATE utf8mb4_unicode_ci
        WHERE v.\`Identificación\` IN (${ceds.map(() => '?').join(',')})
        ORDER BY (v.Estado = 'Activo') DESC, v.\`Fecha de Ingreso\` DESC`,
      ceds
    );
    const unicos = new Map();
    rows.forEach((r) => {
      const id = String(r.identificacion);
      if (!unicos.has(id)) {
        unicos.set(id, {
          identificacion: id,
          nombre: limpiarNombre(r.Trabajador),
          cargo: r.Cargo || '',
          operacion: r.operacion || '',
          regional: r.regional || '',
          grupoNomina: r.grupoNomina || '',
        });
      }
    });
    const lista = [...unicos.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
    return { total: lista.length, colaboradores: lista };
  }

  const [rows] = await pool.query(
    `SELECT v.\`Identificación\` AS identificacion, v.Trabajador, v.Cargo,
            v.\`Operación\` AS operacion, v.Regional AS regional,
            COALESCE(c.\`Grupo Nomina\`, '') AS grupoNomina
       FROM \`Maestro_Vinculación\` v
       LEFT JOIN Config_Cargo_Laboral c
         ON LOWER(TRIM(v.Cargo)) COLLATE utf8mb4_unicode_ci = LOWER(TRIM(c.Cargo)) COLLATE utf8mb4_unicode_ci
      WHERE v.Estado = 'Activo'
      ORDER BY v.\`Fecha de Ingreso\` DESC`
  );

  const filtro = normalizarFiltroAlcance(alcanceFiltro);
  const enLista = (arr, val) => arr.some((x) => normalizarTexto(x) === normalizarTexto(val));
  const unicos = new Map();

  for (const r of rows) {
    const id = String(r.identificacion);
    if (unicos.has(id)) continue;
    if (tipo === 'SEGMENTADO') {
      if (filtro.cargos.length && !enLista(filtro.cargos, r.Cargo)) continue;
      if (filtro.operaciones.length && !enLista(filtro.operaciones, r.operacion)) continue;
      if (filtro.regionales.length && !enLista(filtro.regionales, r.regional)) continue;
      if (filtro.gruposNomina.length && !enLista(filtro.gruposNomina, r.grupoNomina)) continue;
    }
    unicos.set(id, {
      identificacion: id,
      nombre: limpiarNombre(r.Trabajador),
      cargo: r.Cargo || '',
      operacion: r.operacion || '',
      regional: r.regional || '',
      grupoNomina: r.grupoNomina || '',
    });
  }

  const lista = [...unicos.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
  return { total: lista.length, colaboradores: lista };
}

// ════════════════════════════════════════════════════════════════════════════
// PORTAL EMPLEADO (/empleado › Capacitaciones)
// ════════════════════════════════════════════════════════════════════════════

async function obtenerTrabajadorPorVinculacion(idVinculacion) {
  const idVinc = String(idVinculacion || '').trim();
  if (!idVinc) return null;

  const [[vin]] = await pool.execute(
    `SELECT \`Id Vinculación\` AS idVinculacion,
            \`Identificación\` AS identificacion,
            Trabajador AS trabajador,
            Cargo AS cargo,
            \`Operación\` AS operacion,
            Regional AS regional,
            Estado AS estado,
            DATE_FORMAT(\`Fecha de Ingreso\`, '%Y-%m-%d') AS fechaIngreso
       FROM \`Maestro_Vinculación\`
      WHERE \`Id Vinculación\` = ?
      LIMIT 1`,
    [idVinc]
  );
  if (!vin) return null;

  let grupoNomina = '';
  if (vin.cargo) {
    const [[cRow]] = await pool.execute(
      'SELECT `Grupo Nomina` AS grupo FROM Config_Cargo_Laboral WHERE LOWER(TRIM(Cargo)) = LOWER(TRIM(?)) LIMIT 1',
      [vin.cargo]
    ).catch(() => [[null]]);
    if (cRow && cRow.grupo) grupoNomina = String(cRow.grupo).trim();
  }

  return {
    idVinculacion: vin.idVinculacion,
    identificacion: String(vin.identificacion),
    nombre: limpiarNombre(vin.trabajador),
    trabajador: vin.trabajador,
    cargo: vin.cargo || '',
    operacion: vin.operacion || '',
    regional: vin.regional || '',
    estado: vin.estado || 'Activo',
    fechaIngreso: vin.fechaIngreso || null,
    grupoNomina,
  };
}

function cursoAplicaATrabajador(curso, trabajador, inscripcion) {
  // Si el colaborador ya completó/aprobó/certificó el curso, siempre lo puede consultar
  if (inscripcion && (inscripcion.estado === 'COMPLETADO' || inscripcion.aprobado || inscripcion.certificado_url)) return true;
  if (curso.estado !== 'PUBLICADO') return false;
  // Si el curso tiene fecha de programación futura, todavía no se habilita para cursar
  const fechaProg = formatearFechaISO(curso.fecha_programacion);
  if (fechaProg && fechaProg > fechaHoyBogotaISO()) return false;
  if (inscripcion && inscripcion.asignacion_manual) return true;

  const tipo = curso.alcance_tipo || 'TODOS';
  if (tipo === 'TODOS') return true;
  if (tipo === 'MANUAL') return !!(inscripcion && inscripcion.asignacion_manual);

  // SEGMENTADO
  const filtro = normalizarFiltroAlcance(curso.alcance_filtro);
  const enLista = (arr, valor) => arr.some((x) => normalizarTexto(x) === normalizarTexto(valor));

  if (filtro.cargos.length && !enLista(filtro.cargos, trabajador.cargo)) return false;
  if (filtro.operaciones.length && !enLista(filtro.operaciones, trabajador.operacion)) return false;
  if (filtro.regionales.length && !enLista(filtro.regionales, trabajador.regional)) return false;
  if (filtro.gruposNomina.length && !enLista(filtro.gruposNomina, trabajador.grupoNomina)) return false;
  return true;
}

async function listarCursosParaEmpleado(idVinculacion) {
  const trabajador = await obtenerTrabajadorPorVinculacion(idVinculacion);
  if (!trabajador) return null;

  const [cursosRows, inscRows] = await Promise.all([
    pool.query(`
      SELECT c.*,
             (SELECT COUNT(*) FROM Edu_Modulos m WHERE m.curso_id = c.id) AS total_modulos,
             (SELECT COUNT(*) FROM Edu_Lecciones l INNER JOIN Edu_Modulos m ON l.modulo_id = m.id WHERE m.curso_id = c.id) AS total_lecciones,
             (SELECT COUNT(*) FROM Edu_Preguntas p WHERE p.curso_id = c.id) AS total_preguntas
        FROM Edu_Cursos c
       WHERE c.estado = 'PUBLICADO'
          OR EXISTS (SELECT 1 FROM Edu_Inscripciones i WHERE i.curso_id = c.id AND i.identificacion = ?)
       ORDER BY c.obligatorio DESC, c.fecha_creacion DESC
    `, [trabajador.identificacion]).then(([r]) => r),
    pool.execute('SELECT * FROM Edu_Inscripciones WHERE identificacion = ?', [trabajador.identificacion]).then(([r]) => r),
  ]);

  const inscPorCurso = new Map();
  inscRows.forEach((i) => inscPorCurso.set(i.curso_id, i));

  const cursos = [];
  for (const c of cursosRows) {
    const insc = inscPorCurso.get(c.id) || null;
    if (!cursoAplicaATrabajador(c, trabajador, insc)) continue;

    const totalLecciones = Number(c.total_lecciones) || 0;
    const completadas = insc ? Number(insc.lecciones_completadas) || 0 : 0;
    const progresoPct = insc
      ? Number(insc.progreso_pct) || 0
      : 0;

    cursos.push({
      id: c.id,
      codigo: c.codigo,
      titulo: c.titulo,
      descripcion: c.descripcion || '',
      categoria: c.categoria,
      area_propietaria: c.area_propietaria,
      portada_url: c.portada_url,
      duracion_horas: Number(c.duracion_horas) || 1,
      duracion_minutos: Number(c.duracion_minutos) || Math.max(1, Math.round((Number(c.duracion_horas) || 1) * 60)),
      obligatorio: !!c.obligatorio,
      requiere_evaluacion: !!c.requiere_evaluacion,
      nota_minima: Number(c.nota_minima) || 80,
      intentos_maximos: Number(c.intentos_maximos) || 0,
      emite_certificado: !!c.emite_certificado,
      formato_documento: normalizarFormatoDocumento(c.formato_documento),
      total_modulos: Number(c.total_modulos) || 0,
      total_lecciones: totalLecciones,
      total_preguntas: Number(c.total_preguntas) || 0,
      estado_curso: c.estado,
      inscripcion: insc ? {
        id: insc.id,
        estado: insc.estado,
        progreso_pct: progresoPct,
        lecciones_completadas: completadas,
        mejor_puntaje: insc.mejor_puntaje !== null ? Number(insc.mejor_puntaje) : null,
        intentos_usados: Number(insc.intentos_usados) || 0,
        aprobado: !!insc.aprobado,
        pendiente_firma_documento: !!(insc.aprobado && c.emite_certificado && normalizarFormatoDocumento(c.formato_documento) === 'EVALUACION' && !insc.certificado_url),
        fecha_inicio: insc.fecha_inicio,
        fecha_completado: insc.fecha_completado,
        codigo_certificado: insc.codigo_certificado,
        certificado_url: insc.certificado_url,
        fecha_certificado: insc.fecha_certificado,
      } : {
        id: null,
        estado: 'PENDIENTE',
        progreso_pct: 0,
        lecciones_completadas: 0,
        mejor_puntaje: null,
        intentos_usados: 0,
        aprobado: false,
        pendiente_firma_documento: false,
        fecha_inicio: null,
        fecha_completado: null,
        codigo_certificado: null,
        certificado_url: null,
        fecha_certificado: null,
      },
    });
  }

  const resumen = {
    total: cursos.length,
    pendientes: cursos.filter((x) => x.inscripcion.estado === 'PENDIENTE' || x.inscripcion.estado === 'REPROBADO').length,
    enProgreso: cursos.filter((x) => x.inscripcion.estado === 'EN_PROGRESO').length,
    completados: cursos.filter((x) => x.inscripcion.estado === 'COMPLETADO').length,
    certificados: cursos.filter((x) => !!x.inscripcion.certificado_url).length,
    obligatoriosPendientes: cursos.filter((x) => x.obligatorio && x.inscripcion.estado !== 'COMPLETADO').length,
  };

  return { trabajador, resumen, cursos };
}

async function asegurarInscripcion(cursoId, trabajador, totalLecciones) {
  await pool.execute(
    `INSERT INTO Edu_Inscripciones
      (curso_id, identificacion, id_vinculacion, trabajador_nombre, cargo, operacion, regional, estado, total_lecciones, fecha_inicio)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'EN_PROGRESO', ?, NOW())
     ON DUPLICATE KEY UPDATE
       id_vinculacion = VALUES(id_vinculacion),
       trabajador_nombre = VALUES(trabajador_nombre),
       cargo = VALUES(cargo),
       operacion = VALUES(operacion),
       regional = VALUES(regional),
       total_lecciones = VALUES(total_lecciones),
       fecha_inicio = COALESCE(fecha_inicio, NOW()),
       estado = IF(estado = 'PENDIENTE', 'EN_PROGRESO', estado)`,
    [
      cursoId, trabajador.identificacion, trabajador.idVinculacion,
      trabajador.nombre, trabajador.cargo, trabajador.operacion, trabajador.regional,
      totalLecciones,
    ]
  );
  const [[insc]] = await pool.execute(
    'SELECT * FROM Edu_Inscripciones WHERE curso_id = ? AND identificacion = ?',
    [cursoId, trabajador.identificacion]
  );
  return insc;
}

async function obtenerDetalleCursoEmpleado(idVinculacion, cursoId) {
  const trabajador = await obtenerTrabajadorPorVinculacion(idVinculacion);
  if (!trabajador) return null;

  const [[curso]] = await pool.execute('SELECT * FROM Edu_Cursos WHERE id = ?', [cursoId]);
  if (!curso) return null;

  const [[inscExistente]] = await pool.execute(
    'SELECT * FROM Edu_Inscripciones WHERE curso_id = ? AND identificacion = ?',
    [cursoId, trabajador.identificacion]
  );

  if (!cursoAplicaATrabajador(curso, trabajador, inscExistente)) {
    const err = new Error('Este curso no está disponible para tu perfil.');
    err.status = 403;
    throw err;
  }

  const [modulos, lecciones, preguntas] = await Promise.all([
    pool.execute('SELECT * FROM Edu_Modulos WHERE curso_id = ? ORDER BY orden ASC, id ASC', [cursoId]).then(([r]) => r),
    pool.execute(
      `SELECT l.* FROM Edu_Lecciones l
         INNER JOIN Edu_Modulos m ON l.modulo_id = m.id
        WHERE m.curso_id = ?
        ORDER BY m.orden ASC, l.orden ASC, l.id ASC`,
      [cursoId]
    ).then(([r]) => r),
    pool.execute('SELECT id, enunciado, opciones, orden FROM Edu_Preguntas WHERE curso_id = ? ORDER BY orden ASC, id ASC', [cursoId]).then(([r]) => r),
  ]);

  const insc = await asegurarInscripcion(cursoId, trabajador, lecciones.length);

  const [progRows] = await pool.execute(
    'SELECT leccion_id, completada, segundos_vistos, fecha_completada FROM Edu_Progreso_Lecciones WHERE inscripcion_id = ?',
    [insc.id]
  );
  const progMap = new Map();
  progRows.forEach((p) => progMap.set(p.leccion_id, p));

  const leccionesPorModulo = new Map();
  lecciones.forEach((l) => {
    const p = progMap.get(l.id);
    if (!leccionesPorModulo.has(l.modulo_id)) leccionesPorModulo.set(l.modulo_id, []);
    leccionesPorModulo.get(l.modulo_id).push({
      id: l.id,
      modulo_id: l.modulo_id,
      titulo: l.titulo,
      tipo: l.tipo,
      contenido_url: l.contenido_url,
      contenido_html: l.contenido_html,
      archivo_nombre: l.archivo_nombre,
      duracion_minutos: l.duracion_minutos,
      orden: l.orden,
      obligatoria: !!l.obligatoria,
      completada: !!(p && p.completada),
      segundos_vistos: p ? Number(p.segundos_vistos) || 0 : 0,
      fecha_completada: p ? p.fecha_completada : null,
    });
  });

  const obligatorias = lecciones.filter((l) => l.obligatoria !== 0);
  const obligatoriasCompletadas = obligatorias.every((l) => !!(progMap.get(l.id)?.completada));

  return {
    trabajador,
    curso: {
      id: curso.id,
      codigo: curso.codigo,
      titulo: curso.titulo,
      descripcion: curso.descripcion || '',
      categoria: curso.categoria,
      area_propietaria: curso.area_propietaria,
      portada_url: curso.portada_url,
      duracion_horas: Number(curso.duracion_horas) || 1,
      duracion_minutos: Number(curso.duracion_minutos) || Math.max(1, Math.round((Number(curso.duracion_horas) || 1) * 60)),
      obligatorio: !!curso.obligatorio,
      requiere_evaluacion: !!curso.requiere_evaluacion && preguntas.length > 0,
      nota_minima: Number(curso.nota_minima) || 80,
      intentos_maximos: Number(curso.intentos_maximos) || 0,
      emite_certificado: !!curso.emite_certificado,
      formato_documento: normalizarFormatoDocumento(curso.formato_documento),
      responsable_nombre: curso.responsable_nombre,
      responsable_cargo: curso.responsable_cargo,
    },
    inscripcion: {
      id: insc.id,
      estado: insc.estado,
      progreso_pct: Number(insc.progreso_pct) || 0,
      lecciones_completadas: Number(insc.lecciones_completadas) || 0,
      total_lecciones: lecciones.length,
      mejor_puntaje: insc.mejor_puntaje !== null ? Number(insc.mejor_puntaje) : null,
      intentos_usados: Number(insc.intentos_usados) || 0,
      aprobado: !!insc.aprobado,
      pendiente_firma_documento: !!(insc.aprobado && curso.emite_certificado && normalizarFormatoDocumento(curso.formato_documento) === 'EVALUACION' && !insc.certificado_url),
      fecha_firma_trabajador: insc.fecha_firma_trabajador || null,
      codigo_certificado: insc.codigo_certificado,
      certificado_url: insc.certificado_url,
      fecha_certificado: insc.fecha_certificado,
      puede_evaluar: obligatoriasCompletadas,
    },
    modulos: modulos.map((m) => ({
      id: m.id,
      titulo: m.titulo,
      descripcion: m.descripcion,
      orden: m.orden,
      lecciones: leccionesPorModulo.get(m.id) || [],
    })),
    evaluacion: preguntas.map((p) => ({
      id: p.id,
      enunciado: p.enunciado,
      opciones: parseJsonSeguro(p.opciones, []),
      orden: p.orden,
    })),
  };
}

async function marcarLeccionCompletadaEmpleado(idVinculacion, cursoId, leccionId, segundosVistos = 0) {
  const trabajador = await obtenerTrabajadorPorVinculacion(idVinculacion);
  if (!trabajador) {
    const err = new Error('Vinculación no encontrada.');
    err.status = 404;
    throw err;
  }

  const [[curso]] = await pool.execute('SELECT * FROM Edu_Cursos WHERE id = ?', [cursoId]);
  if (!curso) {
    const err = new Error('Curso no encontrado.');
    err.status = 404;
    throw err;
  }

  // Verificar que la lección pertenece al curso
  const [[leccion]] = await pool.execute(
    `SELECT l.id FROM Edu_Lecciones l
       INNER JOIN Edu_Modulos m ON l.modulo_id = m.id
      WHERE l.id = ? AND m.curso_id = ?`,
    [leccionId, cursoId]
  );
  if (!leccion) {
    const err = new Error('Lección no encontrada en este curso.');
    err.status = 404;
    throw err;
  }

  const [leccionesCurso] = await pool.execute(
    `SELECT l.id, l.obligatoria FROM Edu_Lecciones l
       INNER JOIN Edu_Modulos m ON l.modulo_id = m.id
      WHERE m.curso_id = ?`,
    [cursoId]
  );
  const [[pregCount]] = await pool.execute('SELECT COUNT(*) AS total FROM Edu_Preguntas WHERE curso_id = ?', [cursoId]);
  const requiereQuiz = !!curso.requiere_evaluacion && Number(pregCount.total) > 0;

  const insc = await asegurarInscripcion(cursoId, trabajador, leccionesCurso.length);

  await pool.execute(
    `INSERT INTO Edu_Progreso_Lecciones (inscripcion_id, leccion_id, completada, segundos_vistos, fecha_completada)
     VALUES (?, ?, 1, ?, NOW())
     ON DUPLICATE KEY UPDATE
       completada = 1,
       segundos_vistos = GREATEST(segundos_vistos, VALUES(segundos_vistos)),
       fecha_completada = COALESCE(fecha_completada, NOW())`,
    [insc.id, leccionId, Math.max(0, parseInt(segundosVistos, 10) || 0)]
  );

  const [progRows] = await pool.execute(
    'SELECT leccion_id FROM Edu_Progreso_Lecciones WHERE inscripcion_id = ? AND completada = 1',
    [insc.id]
  );
  const setComp = new Set(progRows.map((r) => r.leccion_id));
  const totalLecciones = leccionesCurso.length;
  const completadas = leccionesCurso.filter((l) => setComp.has(l.id)).length;
  const progresoPct = totalLecciones > 0 ? Math.round((completadas * 100) / totalLecciones) : 100;
  const obligatoriasListas = leccionesCurso.filter((l) => l.obligatoria !== 0).every((l) => setComp.has(l.id));

  let nuevoEstado = insc.estado === 'COMPLETADO' ? 'COMPLETADO' : 'EN_PROGRESO';
  let aprobado = insc.aprobado ? 1 : 0;
  let recienCompletado = false;

  if (obligatoriasListas && !requiereQuiz && nuevoEstado !== 'COMPLETADO') {
    nuevoEstado = 'COMPLETADO';
    aprobado = 1;
    recienCompletado = true;
  }

  await pool.execute(
    `UPDATE Edu_Inscripciones
        SET lecciones_completadas = ?, total_lecciones = ?, progreso_pct = ?,
            estado = ?, aprobado = ?,
            fecha_completado = IF(? = 'COMPLETADO', COALESCE(fecha_completado, NOW()), fecha_completado)
      WHERE id = ?`,
    [completadas, totalLecciones, progresoPct, nuevoEstado, aprobado, nuevoEstado, insc.id]
  );

  let certificado = null;
  const formatoDoc = normalizarFormatoDocumento(curso.formato_documento);
  if (nuevoEstado === 'COMPLETADO' && curso.emite_certificado && formatoDoc !== 'EVALUACION' && !insc.certificado_url) {
    const [[inscActual]] = await pool.execute('SELECT * FROM Edu_Inscripciones WHERE id = ?', [insc.id]);
    certificado = await emitirYRegistrarCertificado({ inscripcion: inscActual, curso, trabajador });
  } else if (insc.certificado_url) {
    certificado = {
      codigoCertificado: insc.codigo_certificado,
      certificadoUrl: insc.certificado_url,
      idDocTrabajador: insc.id_doc_trabajador,
      formatoDocumento: formatoDoc,
    };
  }

  return {
    leccionId: Number(leccionId),
    leccionesCompletadas: completadas,
    totalLecciones,
    progresoPct,
    estado: nuevoEstado,
    aprobado: !!aprobado,
    puedeEvaluar: obligatoriasListas,
    recienCompletado,
    certificado,
  };
}

async function calificarEvaluacionEmpleado(idVinculacion, cursoId, respuestas = {}) {
  const trabajador = await obtenerTrabajadorPorVinculacion(idVinculacion);
  if (!trabajador) {
    const err = new Error('Vinculación no encontrada.');
    err.status = 404;
    throw err;
  }

  const [[curso]] = await pool.execute('SELECT * FROM Edu_Cursos WHERE id = ?', [cursoId]);
  if (!curso) {
    const err = new Error('Curso no encontrado.');
    err.status = 404;
    throw err;
  }

  const [preguntas] = await pool.execute(
    'SELECT * FROM Edu_Preguntas WHERE curso_id = ? ORDER BY orden ASC, id ASC',
    [cursoId]
  );
  if (!preguntas.length) {
    const err = new Error('Este curso no tiene preguntas configuradas.');
    err.status = 400;
    throw err;
  }

  const [leccionesCurso] = await pool.execute(
    `SELECT l.id, l.obligatoria FROM Edu_Lecciones l
       INNER JOIN Edu_Modulos m ON l.modulo_id = m.id
      WHERE m.curso_id = ?`,
    [cursoId]
  );
  const insc = await asegurarInscripcion(cursoId, trabajador, leccionesCurso.length);

  // Validar intentos máximos (0 = ilimitados)
  const maxIntentos = Number(curso.intentos_maximos) || 0;
  if (maxIntentos > 0 && Number(insc.intentos_usados) >= maxIntentos && !insc.aprobado) {
    const err = new Error(`Ya alcanzaste el límite de ${maxIntentos} intento(s) para esta evaluación.`);
    err.status = 400;
    throw err;
  }

  let aciertos = 0;
  const respuestasSnapshot = [];
  const detalle = preguntas.map((p, idx) => {
    const sel = respuestas[String(p.id)] ?? respuestas[p.id];
    const selNum = sel !== undefined && sel !== null && sel !== '' ? Number(sel) : -1;
    const respCorrecta = Number(p.respuesta_correcta);
    const esCorrecta = selNum === respCorrecta;
    if (esCorrecta) aciertos += 1;
    respuestasSnapshot.push({
      preguntaId: p.id,
      orden: p.orden || idx + 1,
      enunciado: p.enunciado,
      opciones: parseJsonSeguro(p.opciones, []),
      respuesta_correcta: respCorrecta,
      seleccionada: selNum,
      correcta: esCorrecta,
    });
    return {
      preguntaId: p.id,
      seleccionada: selNum,
      correcta: esCorrecta,
      retroalimentacion: p.retroalimentacion || '',
    };
  });

  const puntaje = Math.round((aciertos * 100) / preguntas.length);
  const notaMinima = Number(curso.nota_minima) || 80;
  const aproboIntento = puntaje >= notaMinima;
  const nuevoAprobado = insc.aprobado || aproboIntento ? 1 : 0;
  const mejorPuntaje = Math.max(Number(insc.mejor_puntaje) || 0, puntaje);
  const intentosUsados = (Number(insc.intentos_usados) || 0) + 1;
  const formatoDoc = normalizarFormatoDocumento(curso.formato_documento);
  const requiereFirmaPendiente = !!(nuevoAprobado && curso.emite_certificado && formatoDoc === 'EVALUACION' && !insc.certificado_url);
  const nuevoEstado = nuevoAprobado
    ? (requiereFirmaPendiente ? 'EN_PROGRESO' : 'COMPLETADO')
    : 'REPROBADO';

  // Guardar snapshot de respuestas cuando aprueba (si aún no tiene documento emitido)
  const actualizarSnapshot = aproboIntento && !insc.certificado_url;
  if (actualizarSnapshot) {
    await pool.execute(
      `UPDATE Edu_Inscripciones
          SET intentos_usados = ?, mejor_puntaje = ?, aprobado = ?, estado = ?,
              respuestas_evaluacion = ?,
              fecha_completado = IF(? = 'COMPLETADO', COALESCE(fecha_completado, NOW()), fecha_completado)
        WHERE id = ?`,
      [intentosUsados, mejorPuntaje, nuevoAprobado, nuevoEstado, JSON.stringify(respuestasSnapshot), nuevoEstado, insc.id]
    );
  } else {
    await pool.execute(
      `UPDATE Edu_Inscripciones
          SET intentos_usados = ?, mejor_puntaje = ?, aprobado = ?, estado = ?,
              fecha_completado = IF(? = 'COMPLETADO', COALESCE(fecha_completado, NOW()), fecha_completado)
        WHERE id = ?`,
      [intentosUsados, mejorPuntaje, nuevoAprobado, nuevoEstado, nuevoEstado, insc.id]
    );
  }

  let certificado = null;
  let tieneFirmaRegistrada = false;
  let firmaRegistradaBase64 = null;

  if (requiereFirmaPendiente) {
    firmaRegistradaBase64 = await obtenerFirmaBase64Reciente(trabajador.identificacion).catch(() => null);
    tieneFirmaRegistrada = !!firmaRegistradaBase64;
  } else if (nuevoAprobado && curso.emite_certificado && !insc.certificado_url) {
    const [[inscActual]] = await pool.execute('SELECT * FROM Edu_Inscripciones WHERE id = ?', [insc.id]);
    certificado = await emitirYRegistrarCertificado({ inscripcion: inscActual, curso, trabajador });
  } else if (insc.certificado_url) {
    certificado = {
      codigoCertificado: insc.codigo_certificado,
      certificadoUrl: insc.certificado_url,
      idDocTrabajador: insc.id_doc_trabajador,
      formatoDocumento: formatoDoc,
    };
  }

  return {
    aciertos,
    totalPreguntas: preguntas.length,
    puntaje,
    notaMinima,
    aprobado: aproboIntento,
    estadoCurso: nuevoEstado,
    intentosUsados,
    intentosMaximos: maxIntentos,
    intentosRestantes: maxIntentos > 0 ? Math.max(0, maxIntentos - intentosUsados) : null,
    detalle,
    formatoDocumento: formatoDoc,
    requiereFirmaDocumento: requiereFirmaPendiente,
    tieneFirmaRegistrada,
    firmaRegistradaBase64,
    certificado,
  };
}

async function obtenerFirmaPreviaEmpleado(idVinculacion, cursoId) {
  const trabajador = await obtenerTrabajadorPorVinculacion(idVinculacion);
  if (!trabajador) {
    const err = new Error('Vinculación no encontrada.');
    err.status = 404;
    throw err;
  }
  const [[curso]] = await pool.execute('SELECT * FROM Edu_Cursos WHERE id = ?', [cursoId]);
  if (!curso) {
    const err = new Error('Curso no encontrado.');
    err.status = 404;
    throw err;
  }
  const [[insc]] = await pool.execute(
    'SELECT * FROM Edu_Inscripciones WHERE curso_id = ? AND identificacion = ?',
    [cursoId, trabajador.identificacion]
  );
  if (!insc || !insc.aprobado) {
    const err = new Error('Debes aprobar la evaluación antes de firmar el documento.');
    err.status = 400;
    throw err;
  }
  if (insc.certificado_url) {
    return {
      yaEmitido: true,
      tieneFirmaRegistrada: true,
      firmaRegistradaBase64: null,
      certificado: {
        codigoCertificado: insc.codigo_certificado,
        certificadoUrl: insc.certificado_url,
        idDocTrabajador: insc.id_doc_trabajador,
        formatoDocumento: normalizarFormatoDocumento(curso.formato_documento),
      },
    };
  }
  const firmaRegistradaBase64 = await obtenerFirmaBase64Reciente(trabajador.identificacion).catch(() => null);
  return {
    yaEmitido: false,
    tieneFirmaRegistrada: !!firmaRegistradaBase64,
    firmaRegistradaBase64: firmaRegistradaBase64 || null,
    certificado: null,
  };
}

async function firmarYEmitirDocumentoEvaluacion(idVinculacion, cursoId, { aceptarExistente = false, firmaBase64 = null } = {}) {
  const trabajador = await obtenerTrabajadorPorVinculacion(idVinculacion);
  if (!trabajador) {
    const err = new Error('Vinculación no encontrada.');
    err.status = 404;
    throw err;
  }
  const [[curso]] = await pool.execute('SELECT * FROM Edu_Cursos WHERE id = ?', [cursoId]);
  if (!curso) {
    const err = new Error('Curso no encontrado.');
    err.status = 404;
    throw err;
  }
  const [[insc]] = await pool.execute(
    'SELECT * FROM Edu_Inscripciones WHERE curso_id = ? AND identificacion = ?',
    [cursoId, trabajador.identificacion]
  );
  if (!insc || !insc.aprobado) {
    const err = new Error('Debes aprobar la evaluación antes de firmar y generar el documento.');
    err.status = 400;
    throw err;
  }

  const formatoDoc = normalizarFormatoDocumento(curso.formato_documento);
  if (insc.certificado_url) {
    return {
      yaExistia: true,
      estadoCurso: 'COMPLETADO',
      certificado: {
        codigoCertificado: insc.codigo_certificado,
        certificadoUrl: insc.certificado_url,
        idDocTrabajador: insc.id_doc_trabajador,
        formatoDocumento: formatoDoc,
      },
    };
  }

  let firmaUrl = null;
  let firmaB64Final = null;

  if (aceptarExistente) {
    const [urlReciente, b64Reciente] = await Promise.all([
      obtenerUrlFirmaReciente(trabajador.identificacion).catch(() => null),
      obtenerFirmaBase64Reciente(trabajador.identificacion).catch(() => null),
    ]);
    if (!urlReciente || !b64Reciente) {
      const err = new Error('No encontramos una firma registrada para tu identificación. Por favor dibuja tu firma.');
      err.status = 400;
      throw err;
    }
    firmaUrl = urlReciente;
    firmaB64Final = b64Reciente;
  } else {
    const raw = String(firmaBase64 || '').trim();
    const match = raw.match(/^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/);
    if (!match) {
      const err = new Error('Debes dibujar tu firma antes de confirmar y generar el documento.');
      err.status = 400;
      throw err;
    }
    const buf = Buffer.from(match[1].replace(/\s+/g, ''), 'base64');
    if (buf.length < 200 || buf.length > 2 * 1024 * 1024) {
      const err = new Error('La firma dibujada no es válida. Intenta trazarla nuevamente.');
      err.status = 400;
      throw err;
    }
    firmaUrl = await subirFirma(trabajador.identificacion, buf);
    firmaB64Final = `data:image/png;base64,${buf.toString('base64')}`;
  }

  const fechaFirma = new Date();
  await pool.execute(
    `UPDATE Edu_Inscripciones
        SET firma_trabajador_url = ?,
            fecha_firma_trabajador = NOW(),
            estado = 'COMPLETADO',
            fecha_completado = COALESCE(fecha_completado, NOW())
      WHERE id = ?`,
    [firmaUrl, insc.id]
  );

  const [[inscActual]] = await pool.execute('SELECT * FROM Edu_Inscripciones WHERE id = ?', [insc.id]);
  const certificado = await emitirYRegistrarCertificado({
    inscripcion: inscActual,
    curso,
    trabajador,
    firmaTrabajadorBase64: firmaB64Final,
    fechaFirmaTrabajador: fechaFirma,
  });

  return {
    yaExistia: false,
    estadoCurso: 'COMPLETADO',
    certificado,
  };
}

module.exports = {
  obtenerCatalogosAdmin,
  listarCursosAdmin,
  obtenerCursoCompletoAdmin,
  guardarCursoCompleto,
  cambiarEstadoCurso,
  duplicarCurso,
  eliminarCurso,
  obtenerSeguimientoAdmin,
  buscarTrabajadoresActivos,
  obtenerAudienciaPreview,
  listarCursosParaEmpleado,
  obtenerDetalleCursoEmpleado,
  marcarLeccionCompletadaEmpleado,
  calificarEvaluacionEmpleado,
  obtenerFirmaPreviaEmpleado,
  firmarYEmitirDocumentoEvaluacion,
  cursoAplicaATrabajador,
};
