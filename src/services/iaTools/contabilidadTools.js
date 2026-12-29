'use strict';

// ── Herramientas RBAC de solo lectura para Contabilidad y Caja Chica ────────
// Usa computarAccesoContabilidad (Maestro_Menu Modulo='contabilidad').

const pool = require('../iaDbLectura');
const { computarAccesoContabilidad } = require('../accesoContabilidad');

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;

function aplicarFiltroOperacion(acceso, colSql, where, params) {
  if (acceso.sinFiltro) return true;
  const ops = acceso.operacionesFiltro || [];
  if (!ops.length) return false;
  where.push(`${colSql} IN (${ops.map(() => '?').join(',')})`);
  params.push(...ops);
  return true;
}

function crearHerramientasContabilidad({ usuarioId, accesoContabilidad, limiteFilas = 50 }) {
  if (!accesoContabilidad) return [];
  const tools = [];

  tools.push({
    modulo: 'contabilidad',
    declaration: {
      name: 'contabilidad_resumen_gastos_caja',
      description:
        'Obtiene resumen agregado de gastos de Caja Chica / Caja Operativa (Dynamic_gastos) por regional, operación, tipo de gasto y estado de validación (operación y contable) en un rango de fechas.',
      parameters: {
        type: 'OBJECT',
        properties: {
          desde: { type: 'STRING', description: 'Fecha inicial YYYY-MM-DD (por defecto últimos 30 días).' },
          hasta: { type: 'STRING', description: 'Fecha final YYYY-MM-DD (por defecto hoy).' },
          regional: { type: 'STRING', description: 'Opcional: filtrar por regional.' },
          operacion: { type: 'STRING', description: 'Opcional: filtrar por operación.' },
          tipoGasto: { type: 'STRING', description: 'Opcional: filtrar por tipo de gasto.' },
          soloPendientesContable: { type: 'BOOLEAN', description: 'Si es true, filtra gastos sin validación contable.' },
        },
      },
    },
    async execute(args = {}) {
      const acceso = await computarAccesoContabilidad(usuarioId);
      if (!acceso) return { error: 'Sin permiso para consultar Contabilidad / Caja.' };

      const hoy = new Date();
      const hasta = FECHA_RE.test(String(args.hasta || '')) ? String(args.hasta) : hoy.toISOString().slice(0, 10);
      const desde = FECHA_RE.test(String(args.desde || ''))
        ? String(args.desde)
        : new Date(hoy.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

      const where = ['DATE(fechamovimiento) BETWEEN ? AND ?'];
      const params = [desde, hasta];

      if (!aplicarFiltroOperacion(acceso, 'operacion', where, params)) {
        return { desde, hasta, totalGastos: 0, valorTotal: 0, detalle: [] };
      }
      if (args.regional && String(args.regional).trim()) {
        where.push('LOWER(COALESCE(regional, \'\')) LIKE LOWER(?)');
        params.push(`%${String(args.regional).trim()}%`);
      }
      if (args.operacion && String(args.operacion).trim()) {
        where.push('LOWER(COALESCE(operacion, \'\')) LIKE LOWER(?)');
        params.push(`%${String(args.operacion).trim()}%`);
      }
      if (args.tipoGasto && String(args.tipoGasto).trim()) {
        where.push('LOWER(COALESCE(tipo_gasto, \'\')) LIKE LOWER(?)');
        params.push(`%${String(args.tipoGasto).trim()}%`);
      }
      if (args.soloPendientesContable === true) {
        where.push("(valida_contable IS NULL OR LOWER(TRIM(valida_contable)) IN ('', 'pendiente', 'no', '0'))");
      }

      const sqlWhere = where.join(' AND ');
      const [[tot]] = await pool.execute(
        `SELECT COUNT(*) AS totalGastos,
                ROUND(SUM(COALESCE(valor, 0)), 2) AS valorTotal
         FROM Dynamic_gastos
         WHERE ${sqlWhere}`,
        params
      );

      const [rows] = await pool.execute(
        `SELECT COALESCE(regional, 'Sin regional') AS regional,
                COALESCE(operacion, 'Sin operación') AS operacion,
                COALESCE(tipo_gasto, 'Sin tipo') AS tipoGasto,
                COUNT(*) AS cantidad,
                ROUND(SUM(COALESCE(valor, 0)), 2) AS valorTotal
         FROM Dynamic_gastos
         WHERE ${sqlWhere}
         GROUP BY regional, operacion, tipo_gasto
         ORDER BY valorTotal DESC
         LIMIT ${Math.min(limiteFilas, 100)}`,
        params
      );

      return {
        desde,
        hasta,
        alcance: acceso.sinFiltro ? 'Nacional' : `Restringido (${acceso.operacionesFiltro.length} operaciones)`,
        totalGastos: Number(tot?.totalGastos || 0),
        valorTotal: Number(tot?.valorTotal || 0),
        filasMostradas: rows.length,
        detalle: rows,
      };
    },
  });

  return tools;
}

module.exports = { crearHerramientasContabilidad };
