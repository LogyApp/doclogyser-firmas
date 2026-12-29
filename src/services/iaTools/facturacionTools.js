'use strict';

const pool = require('../iaDbLectura');
const { computarAccesoFacturacion } = require('../accesoFacturacion');

function rangoFechasDefecto(desde, hasta) {
  const hoy = new Date();
  const h = /^\d{4}-\d{2}-\d{2}$/.test(String(hasta || ''))
    ? String(hasta)
    : hoy.toISOString().slice(0, 10);
  const dObj = new Date(hoy.getTime() - 30 * 24 * 60 * 60 * 1000);
  const d = /^\d{4}-\d{2}-\d{2}$/.test(String(desde || ''))
    ? String(desde)
    : dObj.toISOString().slice(0, 10);
  return { desde: d, hasta: h };
}

function aplicarFiltroOperacion(acceso, colSql, where, params) {
  if (acceso.sinFiltro) return true;
  const ops = acceso.operacionesFiltro || [];
  if (!ops.length) return false;
  where.push(`${colSql} IN (${ops.map(() => '?').join(',')})`);
  params.push(...ops);
  return true;
}

const NOMBRES_FORMA_PAGO = {
  '1': 'Efectivo',
  '2': 'Transferencia',
  '3': 'Crédito',
};

function resolverCodigoFormaPago(valor) {
  const v = String(valor || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  if (v === '1' || v === 'efectivo') return '1';
  if (v === '2' || v === 'transferencia') return '2';
  if (v === '3' || v === 'credito') return '3';
  return null;
}

function crearHerramientasFacturacion({ usuarioId, accesoFacturacion, limiteFilas = 50 }) {
  if (!accesoFacturacion) return [];
  const seccionesNorm = new Set((accesoFacturacion.secciones || []).map((s) => s.toLowerCase()));
  const tools = [];

  if (seccionesNorm.has('servicios') || seccionesNorm.has('recibos')) {
    tools.push({
      modulo: 'facturacion',
      declaration: {
        name: 'facturacion_resumen_servicios',
        description:
          'Obtiene resumen agregado de servicios facturados (cantidad, subtotal = Cantidad × Valor Unitario, agrupación por operación, estado y forma de pago: Efectivo, Transferencia, Crédito) en un rango de fechas, restringido automáticamente al alcance del usuario.',
        parameters: {
          type: 'OBJECT',
          properties: {
            desde: { type: 'STRING', description: 'Fecha inicial YYYY-MM-DD (por defecto últimos 30 días).' },
            hasta: { type: 'STRING', description: 'Fecha final YYYY-MM-DD (por defecto hoy).' },
            operacion: { type: 'STRING', description: 'Opcional: filtrar por una operación específica (debe estar dentro del alcance del usuario).' },
            estado: { type: 'STRING', description: 'Opcional: filtrar por estado del servicio.' },
            formaPago: { type: 'STRING', description: 'Opcional: filtrar por forma de pago ("Efectivo", "Transferencia" o "Crédito").' },
          },
        },
      },
      async execute(args = {}) {
        // Doble candado RBAC en servidor al ejecutar
        const acceso = await computarAccesoFacturacion(usuarioId, 'Servicios')
          || await computarAccesoFacturacion(usuarioId, 'Recibos');
        if (!acceso) return { error: 'Sin permiso para consultar Facturación.' };

        const { desde, hasta } = rangoFechasDefecto(args.desde, args.hasta);
        const where = ['DATE(s.Fecha) BETWEEN ? AND ?'];
        const params = [desde, hasta];

        if (!aplicarFiltroOperacion(acceso, 'r.`Operación`', where, params)) {
          return { desde, hasta, totalServicios: 0, totalValor: 0, detalle: [] };
        }
        if (args.operacion && String(args.operacion).trim()) {
          where.push('r.`Operación` = ?');
          params.push(String(args.operacion).trim());
        }
        if (args.estado && String(args.estado).trim()) {
          where.push('s.Estado = ?');
          params.push(String(args.estado).trim());
        }
        if (args.formaPago && String(args.formaPago).trim()) {
          const codFp = resolverCodigoFormaPago(args.formaPago);
          if (codFp) {
            where.push('s.`Forma De Pago` = ?');
            params.push(codFp);
          }
        }

        const sqlWhere = where.join(' AND ');
        const [resumenRaw] = await pool.execute(
          `SELECT r.\`Operación\` AS operacion,
                  COALESCE(s.Estado, 'Sin estado') AS estado,
                  COALESCE(CAST(s.\`Forma De Pago\` AS CHAR), 'Sin especificar') AS formaPagoCodigo,
                  COUNT(*) AS totalServicios,
                  ROUND(SUM(COALESCE(s.Cantidad, 0) * COALESCE(s.\`Valor Unitario\`, 0)), 2) AS valorTotal
           FROM Dynamic_Servicios s
           INNER JOIN Dynamic_Recibos r ON r.IdRecibo = s.IdRecibo
           WHERE ${sqlWhere}
           GROUP BY r.\`Operación\`, s.Estado, s.\`Forma De Pago\`
           ORDER BY valorTotal DESC
           LIMIT ${Math.min(limiteFilas, 100)}`,
          params
        );

        const resumen = resumenRaw.map((r) => ({
          operacion: r.operacion,
          estado: r.estado,
          formaPago: NOMBRES_FORMA_PAGO[String(r.formaPagoCodigo || '').trim()] || r.formaPagoCodigo,
          totalServicios: Number(r.totalServicios || 0),
          valorTotal: Number(r.valorTotal || 0),
        }));

        const totalServicios = resumen.reduce((acc, r) => acc + r.totalServicios, 0);
        const totalValor = Number(resumen.reduce((acc, r) => acc + r.valorTotal, 0).toFixed(2));

        return {
          desde,
          hasta,
          alcance: acceso.sinFiltro ? 'Nacional' : `Restringido (${acceso.operacionesFiltro.length} operaciones)`,
          totalServicios,
          totalValor,
          filasMostradas: resumen.length,
          detalle: resumen,
        };
      },
    });

    tools.push({
      modulo: 'facturacion',
      declaration: {
        name: 'facturacion_consultar_recibos',
        description:
          'Busca recibos recientes en Facturación por consecutivo, cliente a facturar, placa u operación, dentro del alcance permitido al usuario.',
        parameters: {
          type: 'OBJECT',
          properties: {
            busqueda: { type: 'STRING', description: 'Opcional: consecutivo, nombre de cliente o placa.' },
            operacion: { type: 'STRING', description: 'Opcional: nombre exacto de operación.' },
            desde: { type: 'STRING', description: 'Fecha inicial YYYY-MM-DD (opcional).' },
            hasta: { type: 'STRING', description: 'Fecha final YYYY-MM-DD (opcional).' },
            limite: { type: 'INTEGER', description: 'Cantidad máxima de recibos (máx según parámetro del sistema).' },
          },
        },
      },
      async execute(args = {}) {
        const acceso = await computarAccesoFacturacion(usuarioId, 'Recibos')
          || await computarAccesoFacturacion(usuarioId, 'Servicios');
        if (!acceso) return { error: 'Sin permiso para consultar Recibos.' };

        const lim = Math.min(limiteFilas, Math.max(1, Number(args.limite) || 20));
        const where = ['1=1'];
        const params = [];

        if (!aplicarFiltroOperacion(acceso, 'r.`Operación`', where, params)) {
          return { total: 0, recibos: [] };
        }
        if (args.operacion && String(args.operacion).trim()) {
          where.push('r.`Operación` = ?');
          params.push(String(args.operacion).trim());
        }
        if (args.desde && /^\d{4}-\d{2}-\d{2}$/.test(String(args.desde))) {
          where.push('DATE(r.Fecha) >= ?');
          params.push(String(args.desde));
        }
        if (args.hasta && /^\d{4}-\d{2}-\d{2}$/.test(String(args.hasta))) {
          where.push('DATE(r.Fecha) <= ?');
          params.push(String(args.hasta));
        }
        if (args.busqueda && String(args.busqueda).trim()) {
          const like = `%${String(args.busqueda).trim()}%`;
          where.push('(LOWER(r.`Consecutivo Recibo`) LIKE LOWER(?) OR LOWER(r.`Cliente a Facturar`) LIKE LOWER(?) OR LOWER(r.Placa) LIKE LOWER(?) OR LOWER(r.Nit) LIKE LOWER(?))');
          params.push(like, like, like, like);
        }

        const [rows] = await pool.execute(
          `SELECT r.IdRecibo AS idRecibo,
                  r.\`Consecutivo Recibo\` AS consecutivo,
                  r.\`Operación\` AS operacion,
                  DATE_FORMAT(r.Fecha, '%Y-%m-%d') AS fecha,
                  r.\`Cliente a Facturar\` AS cliente,
                  r.Nit AS nit,
                  r.Placa AS placa,
                  r.Modalidad AS modalidad,
                  COUNT(s.IdServicio) AS cantidadServicios,
                  ROUND(SUM(COALESCE(s.Cantidad, 0) * COALESCE(s.\`Valor Unitario\`, 0)), 2) AS valorTotal
           FROM Dynamic_Recibos r
           LEFT JOIN Dynamic_Servicios s ON s.IdRecibo = r.IdRecibo
           WHERE ${where.join(' AND ')}
           GROUP BY r.IdRecibo, r.\`Consecutivo Recibo\`, r.\`Operación\`, r.Fecha, r.\`Cliente a Facturar\`, r.Nit, r.Placa, r.Modalidad
           ORDER BY r.Fecha DESC, r.IdRecibo DESC
           LIMIT ${lim}`,
          params
        );

        return {
          totalMostrados: rows.length,
          recibos: rows,
        };
      },
    });
  }

  if (seccionesNorm.has('clientes_credito')) {
    tools.push({
      modulo: 'facturacion',
      declaration: {
        name: 'facturacion_clientes_credito',
        description:
          'Consulta los clientes con crédito en Facturación y su estado de bloqueo (solo para roles con acceso a Clientes Crédito).',
        parameters: {
          type: 'OBJECT',
          properties: {
            busqueda: { type: 'STRING', description: 'Opcional: nombre del cliente o NIT.' },
            soloBloqueados: { type: 'BOOLEAN', description: 'Si es true, devuelve solo clientes bloqueados.' },
          },
        },
      },
      async execute(args = {}) {
        const acceso = await computarAccesoFacturacion(usuarioId, 'Clientes_credito');
        if (!acceso) return { error: 'Tu rol no tiene permiso para consultar Clientes Crédito.' };

        const where = ['1=1'];
        const params = [];
        if (args.busqueda && String(args.busqueda).trim()) {
          const like = `%${String(args.busqueda).trim()}%`;
          where.push('(LOWER(`Cliente a Facturar`) LIKE LOWER(?) OR LOWER(Nombre) LIKE LOWER(?) OR LOWER(Nit) LIKE LOWER(?))');
          params.push(like, like, like);
        }
        if (args.soloBloqueados === true) {
          where.push("(UPPER(COALESCE(Bloqueo,'')) IN ('SI','SÍ','1','TRUE','BLOQUEADO'))");
        }

        const [rows] = await pool.execute(
          `SELECT ID AS id,
                  \`Cliente a Facturar\` AS clienteAFacturar,
                  Nit AS nit,
                  Nombre AS nombre,
                  Bloqueo AS bloqueo,
                  DATE_FORMAT(Fecha_Registro, '%Y-%m-%d') AS fechaRegistro
           FROM Maestro_Clientes_Credito
           WHERE ${where.join(' AND ')}
           ORDER BY \`Cliente a Facturar\` ASC
           LIMIT ${limiteFilas}`,
          params
        );

        return { totalMostrados: rows.length, clientes: rows };
      },
    });
  }

  return tools;
}

module.exports = { crearHerramientasFacturacion };
