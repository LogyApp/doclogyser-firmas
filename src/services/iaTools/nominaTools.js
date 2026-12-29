'use strict';

// ── Herramientas RBAC de solo lectura para Nómina y Asistencia ──────────────
// Reutiliza computarAccesoNomina (Maestro_Menu Modulo='nomina').
// Respeta el interruptor Config_Parametros "Habilitar salud en consultas IA" (0 por defecto)
// y la seudonimización de personas hacia Gemini.

const pool = require('../iaDbLectura');
const { computarAccesoNomina } = require('../accesoNomina');

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

function hoyBogota() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
}

function esIncapacidad(evento, novedad) {
  return (
    String(evento || '').trim().toLowerCase() === 'incapacidad' ||
    String(novedad || '').trim().toLowerCase() === 'incapacidad'
  );
}

function nombreNovedadSeguro(novedad, evento, habilitarSalud) {
  if (!habilitarSalud && esIncapacidad(evento, novedad)) {
    return 'Novedad reservada (detalle de salud restringido)';
  }
  return novedad || 'Sin novedad';
}

function aplicarFiltroOperacion(acceso, colSql, where, params) {
  if (acceso.sinFiltro) return true;
  const ops = acceso.operacionesFiltro || [];
  if (!ops.length) return false;
  where.push(`${colSql} IN (${ops.map(() => '?').join(',')})`);
  params.push(...ops);
  return true;
}

function crearHerramientasNomina({
  usuarioId,
  accesoNomina,
  limiteFilas = 50,
  habilitarSalud = false,
  seudonimizador = null,
}) {
  if (!accesoNomina) return [];
  const seccionesNorm = new Set((accesoNomina.secciones || []).map((s) => s.toLowerCase()));
  const tools = [];

  if (seccionesNorm.has('activo') || seccionesNorm.has('asistencia') || seccionesNorm.has('biometrico')) {
    tools.push({
      modulo: 'nomina',
      declaration: {
        name: 'nomina_consultar_asistencia',
        description:
          'Consulta resumen y novedades de asistencia (Dynamic_Asistencia) para una fecha o rango corto (máx. 31 días), por operación o trabajador, respetando el alcance de Nómina y privacidad de salud.',
        parameters: {
          type: 'OBJECT',
          properties: {
            desde: { type: 'STRING', description: 'Fecha inicial YYYY-MM-DD (por defecto hoy).' },
            hasta: { type: 'STRING', description: 'Fecha final YYYY-MM-DD (por defecto igual a desde).' },
            operacion: { type: 'STRING', description: 'Opcional: filtrar por operación.' },
            novedad: { type: 'STRING', description: 'Opcional: filtrar por tipo de novedad (ej. Ausentismo, Descanso).' },
            incluirDetallePersonas: { type: 'BOOLEAN', description: 'Si es true, incluye lista de personas (seudonimizadas) con su novedad.' },
          },
        },
      },
      async execute(args = {}) {
        const acceso =
          (await computarAccesoNomina(usuarioId, 'Activo')) ||
          (await computarAccesoNomina(usuarioId, 'Asistencia')) ||
          (await computarAccesoNomina(usuarioId));
        if (!acceso) return { error: 'Sin permiso para consultar Asistencia en Nómina.' };

        const hoy = hoyBogota();
        const desde = FECHA_RE.test(String(args.desde || '')) ? String(args.desde) : hoy;
        const hasta = FECHA_RE.test(String(args.hasta || '')) ? String(args.hasta) : desde;

        const diffDias = Math.round((Date.parse(hasta) - Date.parse(desde)) / (24 * 60 * 60 * 1000));
        if (diffDias < 0 || diffDias > 31) {
          return { error: 'El rango de fechas de asistencia debe ser válido y de máximo 31 días.' };
        }

        const where = ['DATE(da.`Día`) BETWEEN ? AND ?'];
        const params = [desde, hasta];
        if (!aplicarFiltroOperacion(acceso, 'da.Origen', where, params)) {
          return { desde, hasta, totalRegistros: 0, resumen: [] };
        }
        if (args.operacion && String(args.operacion).trim()) {
          where.push('LOWER(da.Origen) LIKE LOWER(?)');
          params.push(`%${String(args.operacion).trim()}%`);
        }
        if (args.novedad && String(args.novedad).trim()) {
          where.push('LOWER(COALESCE(da.Novedad, \'\')) LIKE LOWER(?)');
          params.push(`%${String(args.novedad).trim()}%`);
        }

        const sqlWhere = where.join(' AND ');
        const [resumenRaw] = await pool.execute(
          `SELECT da.Origen AS operacion,
                  COALESCE(da.Novedad, 'Sin novedad') AS novedad,
                  COALESCE(ca.Evento, '') AS evento,
                  COUNT(*) AS total
           FROM Dynamic_Asistencia da
           LEFT JOIN Config_Asistencia ca ON ca.Novedad = da.Novedad
           WHERE ${sqlWhere}
           GROUP BY da.Origen, da.Novedad, ca.Evento
           ORDER BY total DESC
           LIMIT ${Math.min(limiteFilas, 100)}`,
          params
        );

        const resumen = resumenRaw.map((r) => ({
          operacion: r.operacion,
          novedad: nombreNovedadSeguro(r.novedad, r.evento, habilitarSalud),
          total: Number(r.total || 0),
        }));

        const totalRegistros = resumen.reduce((a, r) => a + r.total, 0);
        const salida = {
          desde,
          hasta,
          alcance: acceso.sinFiltro ? 'Nacional' : `Restringido (${acceso.operacionesFiltro.length} operaciones)`,
          totalRegistros,
          resumen,
        };

        if (args.incluirDetallePersonas === true) {
          const [det] = await pool.execute(
            `SELECT DATE_FORMAT(da.\`Día\`, '%Y-%m-%d') AS dia,
                    da.\`Cédula\` AS cedula,
                    COALESCE(mv.Trabajador, CAST(da.\`Cédula\` AS CHAR)) AS trabajador,
                    da.Origen AS operacion,
                    da.Novedad AS novedad,
                    ca.Evento AS evento
             FROM Dynamic_Asistencia da
             LEFT JOIN Config_Asistencia ca ON ca.Novedad = da.Novedad
             LEFT JOIN Maestro_Vinculación mv ON mv.\`Identificación\` = da.\`Cédula\` AND mv.Estado = 'Activo'
             WHERE ${sqlWhere}
             ORDER BY da.\`Día\` DESC
             LIMIT ${Math.min(limiteFilas, 40)}`,
            params
          );
          salida.detallePersonas = det.map((d) => ({
            dia: d.dia,
            persona: seudonimizador ? seudonimizador.alias(d.cedula, d.trabajador) : d.trabajador,
            operacion: d.operacion,
            novedad: nombreNovedadSeguro(d.novedad, d.evento, habilitarSalud),
          }));
        }

        return salida;
      },
    });
  }

  if (seccionesNorm.has('retiro')) {
    tools.push({
      modulo: 'nomina',
      declaration: {
        name: 'nomina_consultar_retiros',
        description:
          'Consulta procesos de retiro en Nómina (Maestro_Vinculación), estado de legalización (Legalizado vs Pendiente), motivo y fechas dentro del alcance del usuario.',
        parameters: {
          type: 'OBJECT',
          properties: {
            desde: { type: 'STRING', description: 'Opcional: fecha mínima de retiro YYYY-MM-DD.' },
            hasta: { type: 'STRING', description: 'Opcional: fecha máxima de retiro YYYY-MM-DD.' },
            operacion: { type: 'STRING', description: 'Opcional: filtrar por operación.' },
            soloPendientesLegalizar: { type: 'BOOLEAN', description: 'Si es true, filtra retiros sin Fecha Legalización Retiro.' },
            limite: { type: 'INTEGER', description: 'Cantidad máxima de registros a listar.' },
          },
        },
      },
      async execute(args = {}) {
        const acceso = await computarAccesoNomina(usuarioId, 'Retiro');
        if (!acceso) return { error: 'Sin permiso para consultar Retiros en Nómina.' };

        const lim = Math.min(limiteFilas, Math.max(1, Number(args.limite) || 25));
        const where = ['`Fecha de Retiro` IS NOT NULL'];
        const params = [];

        if (!aplicarFiltroOperacion(acceso, '`Operación`', where, params)) {
          return { totalExacto: 0, legalizados: 0, pendientesLegalizar: 0, retiros: [] };
        }
        if (args.desde && FECHA_RE.test(String(args.desde))) {
          where.push('DATE(`Fecha de Retiro`) >= ?');
          params.push(String(args.desde));
        }
        if (args.hasta && FECHA_RE.test(String(args.hasta))) {
          where.push('DATE(`Fecha de Retiro`) <= ?');
          params.push(String(args.hasta));
        }
        if (args.operacion && String(args.operacion).trim()) {
          where.push('LOWER(`Operación`) LIKE LOWER(?)');
          params.push(`%${String(args.operacion).trim()}%`);
        }
        if (args.soloPendientesLegalizar === true) {
          where.push('`Fecha Legalización Retiro` IS NULL');
        }

        const sqlWhere = where.join(' AND ');
        const [[tot]] = await pool.execute(
          `SELECT COUNT(*) AS totalExacto,
                  SUM(CASE WHEN \`Fecha Legalización Retiro\` IS NOT NULL THEN 1 ELSE 0 END) AS legalizados,
                  SUM(CASE WHEN \`Fecha Legalización Retiro\` IS NULL THEN 1 ELSE 0 END) AS pendientesLegalizar
           FROM Maestro_Vinculación
           WHERE ${sqlWhere}`,
          params
        );

        const [rows] = await pool.execute(
          `SELECT \`Identificación\` AS identificacion,
                  Trabajador AS trabajador,
                  Cargo AS cargo,
                  Regional AS regional,
                  \`Operación\` AS operacion,
                  DATE_FORMAT(\`Fecha de Retiro\`, '%Y-%m-%d') AS fechaRetiro,
                  \`Motivo del Retiro\` AS motivoRetiro,
                  CASE WHEN \`Fecha Legalización Retiro\` IS NOT NULL THEN 'Legalizado' ELSE 'Pendiente' END AS legalizacion,
                  DATE_FORMAT(\`Fecha Legalización Retiro\`, '%Y-%m-%d') AS fechaLegalizacion
           FROM Maestro_Vinculación
           WHERE ${sqlWhere}
           ORDER BY \`Fecha de Retiro\` DESC
           LIMIT ${lim}`,
          params
        );

        return {
          alcance: acceso.sinFiltro ? 'Nacional' : `Restringido (${acceso.operacionesFiltro.length} operaciones)`,
          totalExacto: Number(tot?.totalExacto || 0),
          legalizados: Number(tot?.legalizados || 0),
          pendientesLegalizar: Number(tot?.pendientesLegalizar || 0),
          totalMostrados: rows.length,
          retiros: rows.map((r) => ({
            persona: seudonimizador ? seudonimizador.alias(r.identificacion, r.trabajador) : r.trabajador,
            cargo: r.cargo,
            regional: r.regional,
            operacion: r.operacion,
            fechaRetiro: r.fechaRetiro,
            motivoRetiro: r.motivoRetiro,
            legalizacion: r.legalizacion,
            fechaLegalizacion: r.fechaLegalizacion,
          })),
        };
      },
    });
  }

  return tools;
}

module.exports = { crearHerramientasNomina };
