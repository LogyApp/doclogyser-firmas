'use strict';

// ── Herramientas RBAC de solo lectura para Cloud Docs y LogySign ────────────
// Usa computarAccesoCloudDocs (Maestro_Menu Modulo='clouddocs').
// Nunca expone tokens de firma, URLs firmadas privadas ni datos sensibles.

const pool = require('../iaDbLectura');
const { computarAccesoCloudDocs } = require('../clouddocsAccess');

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

function aplicarFiltroOperacion(acceso, colSql, where, params) {
  if (acceso.sinFiltro) return true;
  const ops = acceso.operacionesFiltro || [];
  if (!ops.length) return false;
  where.push(`${colSql} IN (${ops.map(() => '?').join(',')})`);
  params.push(...ops);
  return true;
}

function crearHerramientasClouddocs({ usuarioId, accesoClouddocs, limiteFilas = 50 }) {
  if (!accesoClouddocs) return [];
  const tools = [];

  tools.push({
    modulo: 'clouddocs',
    declaration: {
      name: 'clouddocs_resumen_documentos',
      description:
        'Obtiene conteos agregados de documentos en Cloud Docs (Maestro_docTrabajador) por estado, validación, prefijo de documento, solicitudes pendientes u operación, dentro del alcance del usuario.',
      parameters: {
        type: 'OBJECT',
        properties: {
          operacion: { type: 'STRING', description: 'Opcional: filtrar por operación.' },
          prefijo: { type: 'STRING', description: 'Opcional: prefijo del tipo de documento (ej. CT, AR, EMOE, PZ).' },
          soloSolicitudesPendientes: { type: 'BOOLEAN', description: 'Si es true, filtra documentos con solicitud pendiente.' },
          desde: { type: 'STRING', description: 'Opcional: fecha mínima de registro YYYY-MM-DD.' },
          hasta: { type: 'STRING', description: 'Opcional: fecha máxima de registro YYYY-MM-DD.' },
        },
      },
    },
    async execute(args = {}) {
      const acceso = await computarAccesoCloudDocs(pool, usuarioId);
      if (!acceso) return { error: 'Sin permiso para consultar Cloud Docs.' };

      const where = ['1=1'];
      const params = [];
      if (!aplicarFiltroOperacion(acceso, '`Operación`', where, params)) {
        return { totalDocumentos: 0, detalle: [] };
      }
      if (args.operacion && String(args.operacion).trim()) {
        where.push('LOWER(`Operación`) LIKE LOWER(?)');
        params.push(`%${String(args.operacion).trim()}%`);
      }
      if (args.prefijo && String(args.prefijo).trim()) {
        where.push('LOWER(COALESCE(Prefijo, \'\')) = LOWER(?)');
        params.push(String(args.prefijo).trim());
      }
      if (args.soloSolicitudesPendientes === true) {
        where.push("LOWER(COALESCE(Estado_Solicitud, '')) LIKE '%pendiente%'");
      }
      if (args.desde && FECHA_RE.test(String(args.desde))) {
        where.push('DATE(FechaRegistro) >= ?');
        params.push(String(args.desde));
      }
      if (args.hasta && FECHA_RE.test(String(args.hasta))) {
        where.push('DATE(FechaRegistro) <= ?');
        params.push(String(args.hasta));
      }

      const sqlWhere = where.join(' AND ');
      const [[tot]] = await pool.execute(
        `SELECT COUNT(*) AS totalDocumentos FROM Maestro_docTrabajador WHERE ${sqlWhere}`,
        params
      );

      const [rows] = await pool.execute(
        `SELECT COALESCE(Prefijo, 'Sin prefijo') AS prefijo,
                COALESCE(\`Validación\`, 'Sin validar') AS validacion,
                COALESCE(Estado, 'Sin estado') AS estado,
                COUNT(*) AS total
         FROM Maestro_docTrabajador
         WHERE ${sqlWhere}
         GROUP BY Prefijo, \`Validación\`, Estado
         ORDER BY total DESC
         LIMIT ${Math.min(limiteFilas, 100)}`,
        params
      );

      return {
        alcance: acceso.sinFiltro ? 'Nacional' : `Restringido (${acceso.operacionesFiltro.length} operaciones)`,
        totalDocumentos: Number(tot?.totalDocumentos || 0),
        filasMostradas: rows.length,
        detalle: rows,
      };
    },
  });

  tools.push({
    modulo: 'clouddocs',
    declaration: {
      name: 'clouddocs_estado_logysign',
      description:
        'Consulta resumen de solicitudes de firma electrónica en LogySign (Dynamic_Logysign) por estado (PENDIENTE, FIRMADO, etc.), prefijo y operación en un rango de fechas. Nunca expone tokens ni enlaces privados.',
      parameters: {
        type: 'OBJECT',
        properties: {
          desde: { type: 'STRING', description: 'Opcional: fecha mínima YYYY-MM-DD (por defecto últimos 30 días).' },
          hasta: { type: 'STRING', description: 'Opcional: fecha máxima YYYY-MM-DD.' },
          estado: { type: 'STRING', description: 'Opcional: PENDIENTE, FIRMADO, etc.' },
          operacion: { type: 'STRING', description: 'Opcional: filtrar por operación.' },
          prefijo: { type: 'STRING', description: 'Opcional: prefijo del documento.' },
        },
      },
    },
    async execute(args = {}) {
      const acceso = await computarAccesoCloudDocs(pool, usuarioId);
      if (!acceso) return { error: 'Sin permiso para consultar LogySign en Cloud Docs.' };

      const hoy = new Date();
      const hasta = FECHA_RE.test(String(args.hasta || '')) ? String(args.hasta) : hoy.toISOString().slice(0, 10);
      const desde = FECHA_RE.test(String(args.desde || ''))
        ? String(args.desde)
        : new Date(hoy.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

      const where = ['DATE(fecha_registro) BETWEEN ? AND ?'];
      const params = [desde, hasta];
      if (!aplicarFiltroOperacion(acceso, 'operacion', where, params)) {
        return { desde, hasta, totalSolicitudes: 0, detalle: [] };
      }
      if (args.estado && String(args.estado).trim()) {
        where.push('LOWER(COALESCE(estado, \'\')) = LOWER(?)');
        params.push(String(args.estado).trim());
      }
      if (args.operacion && String(args.operacion).trim()) {
        where.push('LOWER(COALESCE(operacion, \'\')) LIKE LOWER(?)');
        params.push(`%${String(args.operacion).trim()}%`);
      }
      if (args.prefijo && String(args.prefijo).trim()) {
        where.push('LOWER(COALESCE(prefijo, \'\')) = LOWER(?)');
        params.push(String(args.prefijo).trim());
      }

      const sqlWhere = where.join(' AND ');
      const [[tot]] = await pool.execute(
        `SELECT COUNT(*) AS totalSolicitudes FROM Dynamic_Logysign WHERE ${sqlWhere}`,
        params
      );

      const [rows] = await pool.execute(
        `SELECT COALESCE(estado, 'Sin estado') AS estado,
                COALESCE(prefijo, 'Sin prefijo') AS prefijo,
                COALESCE(operacion, 'Sin operación') AS operacion,
                COUNT(*) AS total
         FROM Dynamic_Logysign
         WHERE ${sqlWhere}
         GROUP BY estado, prefijo, operacion
         ORDER BY total DESC
         LIMIT ${Math.min(limiteFilas, 100)}`,
        params
      );

      return {
        desde,
        hasta,
        alcance: acceso.sinFiltro ? 'Nacional' : `Restringido (${acceso.operacionesFiltro.length} operaciones)`,
        totalSolicitudes: Number(tot?.totalSolicitudes || 0),
        filasMostradas: rows.length,
        detalle: rows,
      };
    },
  });

  return tools;
}

module.exports = { crearHerramientasClouddocs };
