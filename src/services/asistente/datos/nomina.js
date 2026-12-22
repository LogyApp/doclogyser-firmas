// Consultas de SOLO LECTURA de Nómina para el asistente.
// - Permisos: los mismos de la plataforma (computarAccesoNomina sobre Maestro_Menu). Si el rol no
//   tiene la sección, la herramienta ni siquiera se le ofrece al modelo.
// - Alcance: siempre se filtra por las operaciones permitidas; sin operaciones, no hay datos.
// - Lectura con el usuario ia_lectura, que en MySQL no puede leer salarios ni diagnósticos.
// - Personas: se envían al modelo como alias (seudonimos.js), nunca con nombre ni cédula.
const { poolLectura, poolSalud } = require('../db');
const { computarAccesoNomina } = require('../../accesoNomina');
const { ErrorConsulta } = require('./errores');

const MAX_DIAS_RANGO = 31;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;

function hoyBogota() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
}

function fechaValida(valor, porDefecto) {
  const v = String(valor || '').trim();
  if (!v) return porDefecto;
  if (!FECHA.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) throw new ErrorConsulta('La fecha debe tener el formato AAAA-MM-DD.');
  return v;
}

// Operaciones sobre las que se consulta: todas las permitidas o la pedida, si está permitida.
async function operacionesDe(ctx, seccion, operacionPedida) {
  const acceso = await computarAccesoNomina(ctx.usuarioId, seccion);
  if (!acceso) throw new ErrorConsulta('Su rol no tiene acceso a esta información.');
  let ops = acceso.operacionesFiltro;
  if (operacionPedida) {
    const buscada = String(operacionPedida).trim().toLowerCase();
    ops = ops.filter((o) => o.toLowerCase() === buscada);
    if (!ops.length) throw new ErrorConsulta('Esa operación no está entre las que usted puede consultar.');
  }
  if (!ops.length) throw new ErrorConsulta('Su usuario no tiene operaciones asignadas para consultar.');
  return ops;
}

const ph = (lista) => lista.map(() => '?').join(',');

// Las incapacidades son datos de salud: mientras "Habilitar salud" esté en NO se informan
// como una novedad reservada, sin decir de qué tipo es.
function nombreNovedad(novedad, evento, saludHabilitada) {
  if (!saludHabilitada && esIncapacidad(evento, novedad)) return 'Novedad reservada (detalle no disponible en el asistente)';
  return novedad || 'Sin novedad';
}

// Dos formas de guardar una incapacidad: en producción la Novedad es 'Incapacidad' (el tipo va en
// `Tipo Incapacidad`); en Config_Asistencia los tipos tienen Evento = 'Incapacidad'.
const esIncapacidad = (evento, novedad) => String(evento || '').trim().toLowerCase() === 'incapacidad'
  || String(novedad || '').trim().toLowerCase() === 'incapacidad';

// Detalle médico (fase 5). Solo se llama con salud habilitada y SOLO con el usuario ia_salud, que
// puede leer el diagnóstico pero no nombres, cédulas ni soportes. Se vuelve a filtrar por las
// operaciones permitidas. Devuelve Map IdAsistencia → { fecha_final, diagnostico }.
async function detalleSalud(idsAsistencia, ops) {
  const pool = poolSalud();
  if (!pool || !idsAsistencia.length) return new Map();
  const [rows] = await pool.execute(
    // En producción Dynamic_Asistencia no tiene `Fecha Final`: cada día de la novedad es una fila.
    `SELECT IdAsistencia AS id, NULL AS fechaFinal,
            \`Cod Diagnostico\` AS codigo, Diagnostico AS descripcion
     FROM Dynamic_Asistencia WHERE IdAsistencia IN (${ph(idsAsistencia)}) AND Origen IN (${ph(ops)})`,
    [...idsAsistencia, ...ops]
  );
  return new Map(rows.map((r) => [r.id, {
    fecha_final: r.fechaFinal || null,
    diagnostico: (r.codigo || r.descripcion)
      ? { codigo: r.codigo || null, descripcion: r.descripcion || null }
      : 'Sin diagnóstico registrado',
  }]));
}

async function activosPorOperacion(ops) {
  const [rows] = await poolLectura().execute(
    `SELECT \`Identificación\` AS id, Trabajador AS nombre, Cargo AS cargo, \`Operación\` AS operacion, Area AS area
     FROM \`Maestro_Vinculación\` WHERE Estado = 'Activo' AND \`Operación\` IN (${ph(ops)})`,
    ops
  );
  return rows;
}

async function registrosDelDia(ops, fecha) {
  const [rows] = await poolLectura().execute(
    `SELECT da.\`Cédula\` AS id, da.Origen AS operacion, da.Novedad AS novedad, ca.Evento AS evento
     FROM Dynamic_Asistencia da LEFT JOIN Config_Asistencia ca ON ca.Novedad = da.Novedad
     WHERE da.Origen IN (${ph(ops)}) AND da.\`Día\` = ?`,
    [...ops, fecha]
  );
  return rows;
}

async function nombresAreas(ops) {
  const [rows] = await poolLectura().execute(
    `SELECT ID AS id, AREA AS area FROM Config_Area WHERE \`OPERACIÓN\` IN (${ph(ops)})`, ops
  );
  return new Map(rows.map((r) => [String(r.id), r.area]));
}

// ── Herramientas ──────────────────────────────────────────────────────────────────────

const asistenciaResumen = {
  seccion: 'Asistencia',
  declaracion: {
    name: 'asistencia_resumen',
    description: 'Resumen de asistencia de un día en las operaciones del usuario: trabajadores activos, cuántos tienen registro, por tipo de novedad, y cuántos no tienen registro. No incluye nombres.',
    parameters: {
      type: 'OBJECT',
      properties: {
        fecha: { type: 'STRING', description: 'Día a consultar, AAAA-MM-DD. Si se omite, hoy (hora de Colombia).' },
        operacion: { type: 'STRING', description: 'Nombre exacto de una operación. Si se omite, todas las del usuario.' },
      },
    },
  },
  async ejecutar(args, ctx) {
    const fecha = fechaValida(args.fecha, hoyBogota());
    const ops = await operacionesDe(ctx, this.seccion, args.operacion);
    const [activos, registros] = await Promise.all([activosPorOperacion(ops), registrosDelDia(ops, fecha)]);
    const porOperacion = ops.map((op) => {
      const act = activos.filter((a) => a.operacion === op);
      const reg = registros.filter((r) => r.operacion === op);
      const conRegistro = new Set(reg.map((r) => String(r.id)));
      const novedades = {};
      reg.forEach((r) => {
        const n = nombreNovedad(r.novedad, r.evento, ctx.saludHabilitada);
        novedades[n] = (novedades[n] || 0) + 1;
      });
      return {
        operacion: op,
        trabajadores_activos: act.length,
        con_registro: act.filter((a) => conRegistro.has(String(a.id))).length,
        sin_registro: act.filter((a) => !conRegistro.has(String(a.id))).length,
        registros_por_novedad: novedades,
      };
    });
    return { fecha, operaciones: porOperacion, nota: 'Activos según Maestro_Vinculación (Estado Activo) de la operación.' };
  },
};

const asistenciaSinRegistro = {
  seccion: 'Asistencia',
  declaracion: {
    name: 'asistencia_sin_registro',
    description: 'Lista los trabajadores activos de las operaciones del usuario que no tienen ningún registro de asistencia o novedad en un día. Las personas llegan con alias PERSONA_XXXXXX.',
    parameters: {
      type: 'OBJECT',
      properties: {
        fecha: { type: 'STRING', description: 'Día a consultar, AAAA-MM-DD. Si se omite, hoy (hora de Colombia).' },
        operacion: { type: 'STRING', description: 'Nombre exacto de una operación. Si se omite, todas las del usuario.' },
      },
    },
  },
  async ejecutar(args, ctx) {
    const fecha = fechaValida(args.fecha, hoyBogota());
    const ops = await operacionesDe(ctx, this.seccion, args.operacion);
    const [activos, registros, areas] = await Promise.all([activosPorOperacion(ops), registrosDelDia(ops, fecha), nombresAreas(ops)]);
    const conRegistro = new Set(registros.map((r) => String(r.id)));
    const faltan = activos.filter((a) => !conRegistro.has(String(a.id)));
    return {
      fecha,
      total_sin_registro: faltan.length,
      mostrados: Math.min(faltan.length, ctx.maxFilas),
      trabajadores: faltan.slice(0, ctx.maxFilas).map((a) => ({
        persona: ctx.seudonimos.alias(a.id, a.nombre),
        cargo: a.cargo,
        area: areas.get(String(a.area)) || 'Sin área',
        operacion: a.operacion,
      })),
    };
  },
};

const asistenciaNovedades = {
  seccion: 'Asistencia',
  declaracion: {
    name: 'asistencia_novedades',
    description: 'Lista las novedades (todo lo que no es asistencia normal: faltas, permisos, vacaciones, etc.) registradas en un rango de fechas en las operaciones del usuario. Las personas llegan con alias PERSONA_XXXXXX.',
    parameters: {
      type: 'OBJECT',
      properties: {
        desde: { type: 'STRING', description: 'Fecha inicial AAAA-MM-DD. Si se omite, hoy.' },
        hasta: { type: 'STRING', description: 'Fecha final AAAA-MM-DD. Si se omite, igual a desde. Máximo 31 días de rango.' },
        operacion: { type: 'STRING', description: 'Nombre exacto de una operación. Si se omite, todas las del usuario.' },
        novedad: { type: 'STRING', description: 'Tipo de novedad exacto (por ejemplo "Falta injustificada"). Opcional.' },
      },
    },
  },
  async ejecutar(args, ctx) {
    const desde = fechaValida(args.desde, hoyBogota());
    const hasta = fechaValida(args.hasta, desde);
    const dias = (Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86400000;
    if (dias < 0) throw new ErrorConsulta('La fecha final no puede ser anterior a la inicial.');
    if (dias > MAX_DIAS_RANGO) throw new ErrorConsulta(`El rango máximo es de ${MAX_DIAS_RANGO} días.`);
    const ops = await operacionesDe(ctx, this.seccion, args.operacion);
    const params = [...ops, desde, hasta];
    let filtroNovedad = '';
    if (args.novedad) { filtroNovedad = ' AND da.Novedad = ?'; params.push(String(args.novedad).slice(0, 100)); }
    const [rows] = await poolLectura().execute(
      `SELECT da.IdAsistencia AS idAsistencia, da.\`Cédula\` AS id, COALESCE(da.Nombre, da.Trabajador) AS nombre,
              da.Origen AS operacion, DATE_FORMAT(da.\`Día\`, '%Y-%m-%d') AS dia, da.Novedad AS novedad, ca.Evento AS evento
       FROM Dynamic_Asistencia da LEFT JOIN Config_Asistencia ca ON ca.Novedad = da.Novedad
       WHERE da.Origen IN (${ph(ops)}) AND da.\`Día\` BETWEEN ? AND ?
         AND COALESCE(ca.Evento, '') <> 'Asistencia'${filtroNovedad}
       ORDER BY da.\`Día\` DESC LIMIT ${Number(ctx.maxFilas) + 1}`,
      params
    );
    // Con salud apagada, una incapacidad sale como "novedad reservada", sin tipo ni detalle.
    const filas = rows.slice(0, ctx.maxFilas);
    const medicos = ctx.saludHabilitada
      ? await detalleSalud(filas.filter((r) => esIncapacidad(r.evento, r.novedad)).map((r) => r.idAsistencia), ops)
      : new Map();
    return {
      desde, hasta,
      hay_mas: rows.length > ctx.maxFilas,
      ...(medicos.size ? { datos_salud: true } : {}),
      novedades: filas.map((r) => ({
        persona: ctx.seudonimos.alias(r.id, r.nombre),
        dia: r.dia,
        operacion: r.operacion,
        novedad: nombreNovedad(r.novedad, r.evento, ctx.saludHabilitada),
        ...(medicos.get(r.idAsistencia) || {}),
      })),
    };
  },
};

// Fase 5: solo se ofrece con salud habilitada (ver datos/index.js) y lo vuelve a exigir al ejecutar.
const incapacidadesVigentes = {
  seccion: 'Asistencia',
  requiereSalud: true,
  declaracion: {
    name: 'incapacidades_vigentes',
    description: 'Trabajadores de las operaciones del usuario que están incapacitados en un día: tipo de incapacidad, fecha de inicio, fecha final y diagnóstico (código CIE-10 y descripción). Dato de salud: úselo solo si el usuario pregunta por incapacidades. Las personas llegan con alias PERSONA_XXXXXX.',
    parameters: {
      type: 'OBJECT',
      properties: {
        fecha: { type: 'STRING', description: 'Día a consultar, AAAA-MM-DD. Si se omite, hoy (hora de Colombia).' },
        operacion: { type: 'STRING', description: 'Nombre exacto de una operación. Si se omite, todas las del usuario.' },
      },
    },
  },
  async ejecutar(args, ctx) {
    if (!ctx.saludHabilitada) throw new ErrorConsulta('La consulta de datos de salud no está habilitada en el asistente.');
    const fecha = fechaValida(args.fecha, hoyBogota());
    const ops = await operacionesDe(ctx, this.seccion, args.operacion);
    const [rows] = await poolLectura().execute(
      `SELECT da.IdAsistencia AS idAsistencia, da.\`Cédula\` AS id, COALESCE(da.Nombre, da.Trabajador) AS nombre,
              da.Origen AS operacion, DATE_FORMAT(da.\`Día\`, '%Y-%m-%d') AS desde, da.Novedad AS novedad
       FROM Dynamic_Asistencia da LEFT JOIN Config_Asistencia ca ON ca.Novedad = da.Novedad
       WHERE da.Origen IN (${ph(ops)}) AND (ca.Evento = 'Incapacidad' OR da.Novedad = 'Incapacidad')
         AND da.\`Día\` = ?
       ORDER BY da.\`Día\` LIMIT ${Number(ctx.maxFilas) + 1}`,
      [...ops, fecha]
    );
    const filas = rows.slice(0, ctx.maxFilas);
    const medicos = await detalleSalud(filas.map((r) => r.idAsistencia), ops);
    return {
      fecha,
      total: filas.length,
      hay_mas: rows.length > ctx.maxFilas,
      ...(filas.length ? { datos_salud: true } : {}),
      incapacidades: filas.map((r) => ({
        persona: ctx.seudonimos.alias(r.id, r.nombre),
        operacion: r.operacion,
        tipo: r.novedad,
        desde: r.desde,
        ...(medicos.get(r.idAsistencia) || { fecha_final: null, diagnostico: 'No disponible' }),
      })),
    };
  },
};

const personalActivo = {
  seccion: 'Activo',
  declaracion: {
    name: 'personal_activo',
    description: 'Cuántos trabajadores activos hay en las operaciones del usuario, agrupados por cargo o por área. No incluye nombres ni salarios.',
    parameters: {
      type: 'OBJECT',
      properties: {
        agrupar_por: { type: 'STRING', enum: ['cargo', 'area'], description: 'Agrupar por cargo o por área. Por defecto, cargo.' },
        operacion: { type: 'STRING', description: 'Nombre exacto de una operación. Si se omite, todas las del usuario.' },
      },
    },
  },
  async ejecutar(args, ctx) {
    const ops = await operacionesDe(ctx, this.seccion, args.operacion);
    const [activos, areas] = await Promise.all([activosPorOperacion(ops), nombresAreas(ops)]);
    const porArea = args.agrupar_por === 'area';
    const resultado = ops.map((op) => {
      const grupos = {};
      activos.filter((a) => a.operacion === op).forEach((a) => {
        const k = porArea ? (areas.get(String(a.area)) || 'Sin área') : (a.cargo || 'Sin cargo');
        grupos[k] = (grupos[k] || 0) + 1;
      });
      return { operacion: op, total: Object.values(grupos).reduce((s, n) => s + n, 0), [porArea ? 'por_area' : 'por_cargo']: grupos };
    });
    return { operaciones: resultado };
  },
};

const HERRAMIENTAS_NOMINA = [asistenciaResumen, asistenciaSinRegistro, asistenciaNovedades, incapacidadesVigentes, personalActivo];

module.exports = { HERRAMIENTAS_NOMINA, ErrorConsulta, hoyBogota, nombreNovedad };
