'use strict';

// ── Herramientas RBAC de solo lectura para SST / Casos Médicos ──────────────
// Usa computarAccesoSst (Maestro_Menu Modulo='sst').
// Privacidad clínica: nunca expone diagnósticos, recomendaciones ni tokens de firma.

const pool = require('../iaDbLectura');
const { computarAccesoSst } = require('../accesoSst');

function aplicarFiltroOperacion(acceso, colSql, where, params) {
  if (acceso.sinFiltro) return true;
  const ops = acceso.operacionesFiltro || [];
  if (!ops.length) return false;
  where.push(`${colSql} IN (${ops.map(() => '?').join(',')})`);
  params.push(...ops);
  return true;
}

function crearHerramientasSst({ usuarioId, accesoSst, limiteFilas = 50 }) {
  if (!accesoSst) return [];
  const seccionesNorm = new Set(
    (accesoSst.secciones || []).map((s) =>
      String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    )
  );
  const tools = [];

  if (seccionesNorm.has('casos medicos')) {
    tools.push({
      modulo: 'sst',
      declaration: {
        name: 'sst_resumen_casos_medicos',
        description:
          'Obtiene conteos agregados de casos médicos en SST (Maestro_casosmedicos) por estado del caso, estado de gestión, operación o alertas de seguimiento/vencimiento. Nunca expone diagnósticos clínicos ni datos médicos sensibles.',
        parameters: {
          type: 'OBJECT',
          properties: {
            operacion: { type: 'STRING', description: 'Opcional: filtrar por operación.' },
            estadoCaso: { type: 'STRING', description: 'Opcional: filtrar por estado_caso (ej. Abierto, Cerrado).' },
            soloConAlerta: { type: 'BOOLEAN', description: 'Si es true, filtra casos con alerta_vencimiento o alerta_seguimiento activa.' },
            agruparPor: { type: 'STRING', description: 'Opcional: "operacion" (defecto), "estado_caso" o "estado_gestion".' },
          },
        },
      },
      async execute(args = {}) {
        const acceso = await computarAccesoSst(usuarioId, 'Casos Medicos');
        if (!acceso) return { error: 'Sin permiso para consultar Casos Médicos en SST.' };

        const where = ['deleted_at IS NULL'];
        const params = [];
        if (!aplicarFiltroOperacion(acceso, 'operacion', where, params)) {
          return { totalCasos: 0, detalle: [] };
        }
        if (args.operacion && String(args.operacion).trim()) {
          where.push('LOWER(operacion) LIKE LOWER(?)');
          params.push(`%${String(args.operacion).trim()}%`);
        }
        if (args.estadoCaso && String(args.estadoCaso).trim()) {
          where.push('LOWER(COALESCE(estado_caso, \'\')) LIKE LOWER(?)');
          params.push(`%${String(args.estadoCaso).trim()}%`);
        }
        if (args.soloConAlerta === true) {
          where.push("(COALESCE(alerta_vencimiento, 0) <> 0 OR COALESCE(alerta_seguimiento, 0) <> 0)");
        }

        const sqlWhere = where.join(' AND ');
        const [[tot]] = await pool.execute(
          `SELECT COUNT(*) AS totalCasos,
                  SUM(CASE WHEN COALESCE(alerta_vencimiento, 0) <> 0 THEN 1 ELSE 0 END) AS conAlertaVencimiento,
                  SUM(CASE WHEN COALESCE(alerta_seguimiento, 0) <> 0 THEN 1 ELSE 0 END) AS conAlertaSeguimiento
           FROM Maestro_casosmedicos
           WHERE ${sqlWhere}`,
          params
        );

        const mapa = {
          operacion: "COALESCE(operacion, 'Sin operación') AS operacion, COALESCE(estado_caso, 'Sin estado') AS estadoCaso",
          estado_caso: "COALESCE(estado_caso, 'Sin estado') AS estadoCaso",
          estado_gestion: "COALESCE(estado_gestion, 'Sin gestión') AS estadoGestion",
        };
        const grpKey = String(args.agruparPor || 'operacion').toLowerCase();
        const selectCol = mapa[grpKey] || mapa.operacion;
        const groupBy =
          grpKey === 'estado_caso'
            ? 'estado_caso'
            : grpKey === 'estado_gestion'
              ? 'estado_gestion'
              : 'operacion, estado_caso';

        const [rows] = await pool.execute(
          `SELECT ${selectCol}, COUNT(*) AS total
           FROM Maestro_casosmedicos
           WHERE ${sqlWhere}
           GROUP BY ${groupBy}
           ORDER BY total DESC
           LIMIT ${Math.min(limiteFilas, 100)}`,
          params
        );

        return {
          alcance: acceso.sinFiltro ? 'Nacional' : `Restringido (${acceso.operacionesFiltro.length} operaciones)`,
          totalCasos: Number(tot?.totalCasos || 0),
          conAlertaVencimiento: Number(tot?.conAlertaVencimiento || 0),
          conAlertaSeguimiento: Number(tot?.conAlertaSeguimiento || 0),
          filasMostradas: rows.length,
          detalle: rows,
        };
      },
    });
  }

  // ATS (Análisis de Trabajo Seguro — Dynamic_ats)
  tools.push({
    modulo: 'sst',
    declaration: {
      name: 'sst_consultar_ats',
      description:
        'Consulta los registros de ATS (Análisis de Trabajo Seguro, formato SST-F-036) en la pestaña ATS de SST (Dynamic_ats): total de registros, cuántas regionales y operaciones los han generado, desglose por estado y listado reciente. Nunca expone tokens ni datos de contacto.',
      parameters: {
        type: 'OBJECT',
        properties: {
          regional: { type: 'STRING', description: 'Opcional: filtrar por regional.' },
          operacion: { type: 'STRING', description: 'Opcional: filtrar por operación.' },
          estado: { type: 'STRING', description: 'Opcional: filtrar por estado del ATS.' },
          desde: { type: 'STRING', description: 'Opcional: fecha mínima de creación YYYY-MM-DD.' },
          hasta: { type: 'STRING', description: 'Opcional: fecha máxima de creación YYYY-MM-DD.' },
          limite: { type: 'INTEGER', description: 'Cantidad máxima de registros recientes a listar.' },
        },
      },
    },
    async execute(args = {}) {
      const acceso = await computarAccesoSst(usuarioId);
      if (!acceso) return { error: 'Sin permiso para consultar ATS en SST.' };

      const lim = Math.min(limiteFilas, Math.max(1, Number(args.limite) || 25));
      const where = ['1=1'];
      const params = [];
      if (!aplicarFiltroOperacion(acceso, 'operacion', where, params)) {
        return { totalRegistrosExactos: 0, totalRegionalesDistintas: 0, porRegional: [], recientes: [] };
      }
      if (args.regional && String(args.regional).trim()) {
        where.push('LOWER(COALESCE(regional, \'\')) LIKE LOWER(?)');
        params.push(`%${String(args.regional).trim()}%`);
      }
      if (args.operacion && String(args.operacion).trim()) {
        where.push('LOWER(COALESCE(operacion, \'\')) LIKE LOWER(?)');
        params.push(`%${String(args.operacion).trim()}%`);
      }
      if (args.estado && String(args.estado).trim()) {
        where.push('LOWER(COALESCE(estado, \'\')) LIKE LOWER(?)');
        params.push(`%${String(args.estado).trim()}%`);
      }
      if (args.desde && /^\d{4}-\d{2}-\d{2}$/.test(String(args.desde))) {
        where.push('DATE(fecha_creacion) >= ?');
        params.push(String(args.desde));
      }
      if (args.hasta && /^\d{4}-\d{2}-\d{2}$/.test(String(args.hasta))) {
        where.push('DATE(fecha_creacion) <= ?');
        params.push(String(args.hasta));
      }

      const sqlWhere = where.join(' AND ');
      const [[tot]] = await pool.execute(
        `SELECT COUNT(*) AS totalRegistros,
                COUNT(DISTINCT NULLIF(TRIM(regional), '')) AS totalRegionales,
                COUNT(DISTINCT NULLIF(TRIM(operacion), '')) AS totalOperaciones
         FROM Dynamic_ats
         WHERE ${sqlWhere}`,
        params
      );

      const [porRegional] = await pool.execute(
        `SELECT COALESCE(NULLIF(TRIM(regional), ''), 'Sin regional') AS regional,
                COALESCE(NULLIF(TRIM(operacion), ''), 'Sin operación') AS operacion,
                COALESCE(estado, 'Sin estado') AS estado,
                COUNT(*) AS total
         FROM Dynamic_ats
         WHERE ${sqlWhere}
         GROUP BY regional, operacion, estado
         ORDER BY total DESC
         LIMIT ${Math.min(limiteFilas, 100)}`,
        params
      );

      const [recientes] = await pool.execute(
        `SELECT id_ats AS idAts,
                regional,
                operacion,
                muelle_ubicacion AS muelle,
                DATE_FORMAT(vigencia_desde, '%Y-%m-%d') AS vigenciaDesde,
                DATE_FORMAT(vigencia_hasta, '%Y-%m-%d') AS vigenciaHasta,
                estado,
                CASE WHEN url_pdf IS NOT NULL AND TRIM(url_pdf) <> '' THEN 'Sí' ELSE 'No' END AS tienePdf,
                DATE_FORMAT(fecha_creacion, '%Y-%m-%d') AS fechaCreacion
         FROM Dynamic_ats
         WHERE ${sqlWhere}
         ORDER BY fecha_creacion DESC, id_ats DESC
         LIMIT ${lim}`,
        params
      );

      return {
        alcance: acceso.sinFiltro ? 'Nacional' : `Restringido (${acceso.operacionesFiltro.length} operaciones)`,
        totalRegistrosExactos: Number(tot?.totalRegistros || 0),
        totalRegionalesDistintas: Number(tot?.totalRegionales || 0),
        totalOperacionesDistintas: Number(tot?.totalOperaciones || 0),
        porRegional,
        recientes,
      };
    },
  });

  if (seccionesNorm.has('inspecciones_vehiculos')) {
    tools.push({
      modulo: 'sst',
      declaration: {
        name: 'sst_resumen_inspecciones_vehiculos',
        description:
          'Obtiene resumen de inspecciones preoperacionales de vehículos/equipos en SST (Dynamic_Inspecciones_Vehiculo) por regional, operación, tipo y resultado en un rango de fechas.',
        parameters: {
          type: 'OBJECT',
          properties: {
            desde: { type: 'STRING', description: 'Fecha inicial YYYY-MM-DD (por defecto últimos 30 días).' },
            hasta: { type: 'STRING', description: 'Fecha final YYYY-MM-DD (por defecto hoy).' },
            operacion: { type: 'STRING', description: 'Opcional: filtrar por operación.' },
            resultado: { type: 'STRING', description: 'Opcional: filtrar por resultado.' },
          },
        },
      },
      async execute(args = {}) {
        const acceso = await computarAccesoSst(usuarioId, 'Inspecciones_vehiculos');
        if (!acceso) return { error: 'Sin permiso para consultar Inspecciones de Vehículos en SST.' };

        const hoy = new Date();
        const hasta = /^\d{4}-\d{2}-\d{2}$/.test(String(args.hasta || '')) ? String(args.hasta) : hoy.toISOString().slice(0, 10);
        const desde = /^\d{4}-\d{2}-\d{2}$/.test(String(args.desde || ''))
          ? String(args.desde)
          : new Date(hoy.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

        const where = ['DATE(fecha_registro) BETWEEN ? AND ?'];
        const params = [desde, hasta];
        if (!aplicarFiltroOperacion(acceso, 'operacion', where, params)) {
          return { desde, hasta, totalInspecciones: 0, detalle: [] };
        }
        if (args.operacion && String(args.operacion).trim()) {
          where.push('LOWER(COALESCE(operacion, \'\')) LIKE LOWER(?)');
          params.push(`%${String(args.operacion).trim()}%`);
        }
        if (args.resultado && String(args.resultado).trim()) {
          where.push('LOWER(COALESCE(resultado, \'\')) LIKE LOWER(?)');
          params.push(`%${String(args.resultado).trim()}%`);
        }

        const sqlWhere = where.join(' AND ');
        const [[tot]] = await pool.execute(
          `SELECT COUNT(*) AS totalInspecciones FROM Dynamic_Inspecciones_Vehiculo WHERE ${sqlWhere}`,
          params
        );
        const [rows] = await pool.execute(
          `SELECT COALESCE(regional, 'Sin regional') AS regional,
                  COALESCE(operacion, 'Sin operación') AS operacion,
                  COALESCE(tipo_label, tipo, 'Sin tipo') AS tipo,
                  COALESCE(resultado, 'Sin resultado') AS resultado,
                  COUNT(*) AS total
           FROM Dynamic_Inspecciones_Vehiculo
           WHERE ${sqlWhere}
           GROUP BY regional, operacion, COALESCE(tipo_label, tipo, 'Sin tipo'), resultado
           ORDER BY total DESC
           LIMIT ${Math.min(limiteFilas, 100)}`,
          params
        );

        return {
          desde,
          hasta,
          alcance: acceso.sinFiltro ? 'Nacional' : `Restringido (${acceso.operacionesFiltro.length} operaciones)`,
          totalInspecciones: Number(tot?.totalInspecciones || 0),
          filasMostradas: rows.length,
          detalle: rows,
        };
      },
    });
  }

  return tools;
}

module.exports = { crearHerramientasSst };
