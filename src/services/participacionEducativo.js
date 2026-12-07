const crypto = require('crypto');
const pool = require('./db');
const { normalizarTexto } = require('./configEducativo');

function fechaHoyBogotaISO() {
  const ahora = new Date();
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(ahora);
  const y = partes.find((p) => p.type === 'year')?.value;
  const m = partes.find((p) => p.type === 'month')?.value;
  const d = partes.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

function formatearFechaISO(valor) {
  if (!valor) return null;
  if (valor instanceof Date && !Number.isNaN(valor.getTime())) {
    const y = valor.getFullYear();
    const m = String(valor.getMonth() + 1).padStart(2, '0');
    const d = String(valor.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const m = String(valor).trim().match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}

function fechaCortaDMY(iso) {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

function parseJsonSeguro(valor, fallback) {
  if (valor === null || valor === undefined) return fallback;
  if (typeof valor === 'object') return valor;
  try { return JSON.parse(valor); } catch { return fallback; }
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

/**
 * Determina el módulo destino del registro de participación según el Área Propietaria del curso.
 * - Área "SST" → 'sst' (SST > Participación)
 * - Cualquier otra área → 'talenthub' (TalentHub > Registro de participación)
 */
function moduloDestinoParticipacion(areaPropietaria) {
  return normalizarTexto(areaPropietaria) === 'sst' ? 'sst' : 'talenthub';
}

/**
 * Construye Tema y Objetivo usando las plantillas configuradas en Config_Parametros.
 */
function construirTextosParticipacion(curso, cfg = {}) {
  const titulo = String(curso.titulo || '').trim();
  const url = String(cfg.urlPortalEmpleado || 'https://digital.logyser.com/empleado').trim();
  const tplTema = String(cfg.plantillaTemaParticipacion || 'Socialización capacitación virtual: {titulo}').trim();
  const tplObj = String(
    cfg.plantillaObjetivoParticipacion
    || 'Informar y retroalimentar a los colaboradores asignados sobre la habilitación de la capacitación "{titulo}" en el Portal del Empleado (digital.logyser.com/empleado, pestaña Capacitaciones), indicando los pasos de ingreso para su realización oportuna.'
  ).trim();

  const tema = (tplTema ? tplTema.replace(/\{titulo\}/gi, titulo) : titulo).slice(0, 250);
  let objetivo = tplObj
    .replace(/\{titulo\}/gi, titulo)
    .replace(/\{url\}/gi, url.replace(/^https?:\/\//, ''));

  const fechaProg = formatearFechaISO(curso.fecha_programacion);
  if (fechaProg && fechaProg > fechaHoyBogotaISO()) {
    objetivo += ` La capacitación quedará habilitada para su realización a partir del ${fechaCortaDMY(fechaProg)}.`;
  }

  return { tema, objetivo };
}

/**
 * Agrupa trabajadores por Operación (1 grupo independiente por cada Operación,
 * aunque tenga 1 solo colaborador).
 */
function agruparColaboradoresPorOperacion(colaboradores) {
  const mapa = new Map();
  for (const col of colaboradores || []) {
    const op = String(col.operacion || '').trim() || 'Sin Operación';
    const reg = String(col.regional || '').trim() || '';
    const clave = normalizarTexto(op);
    if (!mapa.has(clave)) {
      mapa.set(clave, {
        operacion: op,
        regional: reg,
        colaboradores: [],
      });
    }
    const grupo = mapa.get(clave);
    if (!grupo.regional && reg) grupo.regional = reg;
    grupo.colaboradores.push(col);
  }
  return [...mapa.values()].sort((a, b) => a.operacion.localeCompare(b.operacion, 'es'));
}

/**
 * Resuelve los trabajadores activos (con Id Vinculación) que coinciden con el curso
 * para SEGMENTADO o MANUAL.
 */
async function resolverTrabajadoresParaParticipacion(curso, manualIdentificaciones = null) {
  const tipo = String(curso.alcance_tipo || 'SEGMENTADO');
  if (!['SEGMENTADO', 'MANUAL'].includes(tipo)) return [];

  if (tipo === 'MANUAL') {
    let ceds = Array.isArray(manualIdentificaciones) ? manualIdentificaciones : null;
    if (!ceds) {
      const [manRows] = await pool.execute(
        'SELECT DISTINCT identificacion FROM Edu_Inscripciones WHERE curso_id = ? AND asignacion_manual = 1',
        [curso.id]
      );
      ceds = manRows.map((r) => String(r.identificacion));
    }
    ceds = [...new Set((ceds || []).map((c) => String(c || '').replace(/[^0-9A-Za-z-]/g, '').trim()).filter(Boolean))];
    if (!ceds.length) return [];

    const [rows] = await pool.query(
      `SELECT v.\`Id Vinculación\` AS id_vinculacion,
              v.Trabajador AS trabajador,
              v.\`Identificación\` AS identificacion,
              v.Cargo AS cargo,
              v.\`Operación\` AS operacion,
              v.Regional AS regional
         FROM \`Maestro_Vinculación\` v
        WHERE v.\`Identificación\` IN (${ceds.map(() => '?').join(',')})
          AND v.Estado = 'Activo'
        ORDER BY v.\`Fecha de Ingreso\` DESC, v.\`Id Vinculación\` DESC`,
      ceds
    );
    const unicos = new Map();
    for (const r of rows) {
      const ced = String(r.identificacion);
      if (!unicos.has(ced)) {
        unicos.set(ced, {
          id_vinculacion: String(r.id_vinculacion),
          trabajador: r.trabajador,
          identificacion: ced,
          cargo: r.cargo || '',
          operacion: r.operacion || '',
          regional: r.regional || '',
        });
      }
    }
    return [...unicos.values()];
  }

  // SEGMENTADO
  const filtro = normalizarFiltroAlcance(curso.alcance_filtro);
  const enLista = (arr, val) => arr.some((x) => normalizarTexto(x) === normalizarTexto(val));

  const [rows] = await pool.query(
    `SELECT v.\`Id Vinculación\` AS id_vinculacion,
            v.Trabajador AS trabajador,
            v.\`Identificación\` AS identificacion,
            v.Cargo AS cargo,
            v.\`Operación\` AS operacion,
            v.Regional AS regional,
            COALESCE(c.\`Grupo Nomina\`, '') AS grupoNomina
       FROM \`Maestro_Vinculación\` v
       LEFT JOIN Config_Cargo_Laboral c
         ON LOWER(TRIM(v.Cargo)) COLLATE utf8mb4_unicode_ci = LOWER(TRIM(c.Cargo)) COLLATE utf8mb4_unicode_ci
      WHERE v.Estado = 'Activo'
      ORDER BY v.\`Fecha de Ingreso\` DESC, v.\`Id Vinculación\` DESC`
  );

  const unicos = new Map();
  for (const r of rows) {
    const ced = String(r.identificacion);
    if (unicos.has(ced)) continue;
    if (filtro.cargos.length && !enLista(filtro.cargos, r.cargo)) continue;
    if (filtro.operaciones.length && !enLista(filtro.operaciones, r.operacion)) continue;
    if (filtro.regionales.length && !enLista(filtro.regionales, r.regional)) continue;
    if (filtro.gruposNomina.length && !enLista(filtro.gruposNomina, r.grupoNomina)) continue;
    unicos.set(ced, {
      id_vinculacion: String(r.id_vinculacion),
      trabajador: r.trabajador,
      identificacion: ced,
      cargo: r.cargo || '',
      operacion: r.operacion || '',
      regional: r.regional || '',
    });
  }
  return [...unicos.values()];
}

/**
 * Genera registros de participación (en estado BORRADOR) agrupados por Operación
 * para un curso PUBLICADO con generar_registro_participacion = 1.
 * Nunca duplica una Operación que ya tenga registro creado para este curso.
 */
async function generarRegistrosParticipacionParaCurso({ curso, usuario, cfg, manualIdentificaciones = null }) {
  const moduloDestino = moduloDestinoParticipacion(curso.area_propietaria);
  if (!curso || curso.estado !== 'PUBLICADO' || !curso.generar_registro_participacion) {
    return { moduloDestino, creados: [], omitidosExistentes: 0, totalAsistentesCreados: 0 };
  }
  if (!['SEGMENTADO', 'MANUAL'].includes(curso.alcance_tipo)) {
    return { moduloDestino, creados: [], omitidosExistentes: 0, totalAsistentesCreados: 0 };
  }

  const trabajadores = await resolverTrabajadoresParaParticipacion(curso, manualIdentificaciones);
  const grupos = agruparColaboradoresPorOperacion(trabajadores);
  if (!grupos.length) {
    return { moduloDestino, creados: [], omitidosExistentes: 0, totalAsistentesCreados: 0 };
  }

  // Revisar qué operaciones ya tienen registro creado para este curso (evita duplicados)
  const [existentes] = await pool.execute(
    `SELECT a.id_asistencia, a.modulo, a.lugar,
            MAX(i.operacion) AS operacion_items
       FROM Dynamic_formato_asistencia a
       LEFT JOIN Dynamic_formato_itemsAsistencia i ON i.id_asistencia = a.id_asistencia
      WHERE a.edu_curso_id = ?
      GROUP BY a.id_asistencia, a.modulo, a.lugar`,
    [curso.id]
  );
  const opsExistentes = new Set(
    existentes
      .filter((r) => (r.modulo || 'sst') === moduloDestino)
      .map((r) => normalizarTexto(r.operacion_items || r.lugar))
      .filter(Boolean)
  );

  const { tema, objetivo } = construirTextosParticipacion(curso, cfg);
  const fechaHoy = fechaHoyBogotaISO();
  const usuarioCreador = usuario.usuarioId;

  const creados = [];
  let omitidosExistentes = 0;
  let totalAsistentesCreados = 0;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    for (const grupo of grupos) {
      if (opsExistentes.has(normalizarTexto(grupo.operacion))) {
        omitidosExistentes++;
        continue;
      }

      const [ins] = await conn.execute(
        `INSERT INTO Dynamic_formato_asistencia
           (tema, fecha, hora_inicial, hora_final, lugar, objetivo, responsable, usuario, modulo, es_borrador, edu_curso_id)
         VALUES (?, ?, '00:00', '00:00', ?, ?, ?, ?, ?, 1, ?)`,
        [tema, fechaHoy, grupo.operacion, objetivo, usuarioCreador, usuarioCreador, moduloDestino, curso.id]
      );
      const idAsistencia = ins.insertId;

      for (const col of grupo.colaboradores) {
        const token = crypto.randomBytes(24).toString('hex');
        await conn.execute(
          `INSERT INTO Dynamic_formato_itemsAsistencia
             (id_asistencia, id_vinculacion, nombre_trabajador, identificacion, cargo, operacion, regional, token_firma)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            idAsistencia,
            col.id_vinculacion,
            col.trabajador,
            col.identificacion,
            col.cargo || '',
            col.operacion || grupo.operacion,
            col.regional || grupo.regional || '',
            token,
          ]
        );
        totalAsistentesCreados++;
      }

      creados.push({
        id_asistencia: idAsistencia,
        modulo: moduloDestino,
        operacion: grupo.operacion,
        regional: grupo.regional,
        total_asistentes: grupo.colaboradores.length,
      });
    }
    await conn.commit();
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }

  return { moduloDestino, creados, omitidosExistentes, totalAsistentesCreados };
}

/**
 * Lista los registros de participación asociados a un curso para seguimiento en Logyser Educativo.
 */
async function listarRegistrosParticipacionDeCurso(cursoId) {
  if (!cursoId) return [];
  const [rows] = await pool.execute(
    `SELECT a.id_asistencia, a.modulo, a.tema, a.lugar, a.es_borrador, a.url_doc, a.usuario,
            DATE_FORMAT(a.fecha, '%Y-%m-%d') AS fecha,
            u.Nombre AS nombre_responsable,
            COALESCE(MAX(i.operacion), a.lugar) AS operacion,
            COALESCE(MAX(i.regional), '') AS regional,
            COUNT(i.id_item_asistencia) AS total_asistentes,
            SUM(CASE WHEN i.firma_asistente IS NOT NULL AND i.firma_asistente != '' THEN 1 ELSE 0 END) AS total_firmados
       FROM Dynamic_formato_asistencia a
       LEFT JOIN Maestro_Usuarios u ON a.usuario = u.ID
       LEFT JOIN Dynamic_formato_itemsAsistencia i ON i.id_asistencia = a.id_asistencia
      WHERE a.edu_curso_id = ?
      GROUP BY a.id_asistencia, a.modulo, a.tema, a.lugar, a.es_borrador, a.url_doc, a.usuario, a.fecha, u.Nombre
      ORDER BY operacion ASC, a.id_asistencia DESC`,
    [Number(cursoId)]
  );

  return rows.map((r) => ({
    id_asistencia: r.id_asistencia,
    modulo: r.modulo || 'sst',
    moduloLabel: (r.modulo || 'sst') === 'sst' ? 'SST › Participación' : 'TalentHub › Registro de participación',
    tema: r.tema,
    operacion: r.operacion || r.lugar || '—',
    regional: r.regional || '',
    fecha: r.fecha,
    es_borrador: Number(r.es_borrador) === 1,
    estado: Number(r.es_borrador) === 1
      ? 'BORRADOR'
      : (r.url_doc ? 'COMPLETADO' : 'PENDIENTE'),
    url_doc: r.url_doc || null,
    responsable: r.nombre_responsable || r.usuario || '—',
    total_asistentes: Number(r.total_asistentes) || 0,
    total_firmados: Number(r.total_firmados) || 0,
  }));
}

module.exports = {
  moduloDestinoParticipacion,
  construirTextosParticipacion,
  agruparColaboradoresPorOperacion,
  generarRegistrosParticipacionParaCurso,
  listarRegistrosParticipacionDeCurso,
};
