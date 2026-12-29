'use strict';

const pool = require('../iaDbLectura');
const { computarAccesoInventario } = require('../accesoInventario');

function aplicarFiltrosInventario(acceso, colOp, colCat, where, params) {
  if (!acceso.sinFiltro) {
    const ops = acceso.operacionesFiltro || [];
    if (!ops.length) return false;
    where.push(`${colOp} IN (${ops.map(() => '?').join(',')})`);
    params.push(...ops);
  }
  if (colCat && Array.isArray(acceso.filtroCategorias) && acceso.filtroCategorias.length) {
    where.push(`${colCat} IN (${acceso.filtroCategorias.map(() => '?').join(',')})`);
    params.push(...acceso.filtroCategorias);
  }
  return true;
}

function crearHerramientasInventario({ usuarioId, accesoInventario, limiteFilas = 50 }) {
  if (!accesoInventario) return [];
  const seccionesNorm = new Set((accesoInventario.secciones || []).map((s) => s.toLowerCase()));
  const tools = [];

  if (seccionesNorm.has('inventario')) {
    tools.push({
      modulo: 'inventario',
      declaration: {
        name: 'inventario_resumen_stock',
        description:
          'Obtiene resumen agregado de existencias y valor de inventario por regional, operación y categoría (Vista_Inventario), respetando automáticamente el alcance y categorías permitidas al usuario.',
        parameters: {
          type: 'OBJECT',
          properties: {
            regional: { type: 'STRING', description: 'Opcional: filtrar por regional.' },
            operacion: { type: 'STRING', description: 'Opcional: filtrar por operación.' },
            categoria: { type: 'STRING', description: 'Opcional: filtrar por categoría de inventario.' },
          },
        },
      },
      async execute(args = {}) {
        const acceso = await computarAccesoInventario(usuarioId, 'Inventario');
        if (!acceso) return { error: 'Sin permiso para consultar Inventario.' };

        const where = ['COALESCE(`Stock Disponible`, 0) > 0'];
        const params = [];
        if (!aplicarFiltrosInventario(acceso, 'Operacion', 'Categoria', where, params)) {
          return { totalUnidades: 0, valorTotal: 0, detalle: [] };
        }
        if (args.regional && String(args.regional).trim()) {
          where.push('Regional = ?');
          params.push(String(args.regional).trim());
        }
        if (args.operacion && String(args.operacion).trim()) {
          where.push('Operacion = ?');
          params.push(String(args.operacion).trim());
        }
        if (args.categoria && String(args.categoria).trim()) {
          where.push('Categoria = ?');
          params.push(String(args.categoria).trim());
        }

        const [rows] = await pool.execute(
          `SELECT Regional AS regional,
                  Operacion AS operacion,
                  COALESCE(Categoria, 'Sin categoría') AS categoria,
                  COUNT(DISTINCT IdArticulo) AS articulosDistintos,
                  ROUND(SUM(COALESCE(\`Stock Disponible\`, 0)), 2) AS unidadesDisponibles,
                  ROUND(SUM(COALESCE(\`Valor Stock\`, 0)), 2) AS valorStock
           FROM Vista_Inventario
           WHERE ${where.join(' AND ')}
           GROUP BY Regional, Operacion, Categoria
           ORDER BY valorStock DESC
           LIMIT ${Math.min(limiteFilas, 100)}`,
          params
        );

        const totalUnidades = Number(rows.reduce((a, r) => a + Number(r.unidadesDisponibles || 0), 0).toFixed(2));
        const valorTotal = Number(rows.reduce((a, r) => a + Number(r.valorStock || 0), 0).toFixed(2));

        return {
          alcance: acceso.sinFiltro ? 'Nacional' : `Restringido (${acceso.operacionesFiltro.length} operaciones)`,
          categoriasPermitidas: acceso.filtroCategorias || 'Todas',
          totalUnidades,
          valorTotal,
          filasMostradas: rows.length,
          detalle: rows,
        };
      },
    });

    tools.push({
      modulo: 'inventario',
      declaration: {
        name: 'inventario_buscar_articulos',
        description:
          'Busca existencias de artículos específicos en Vista_Inventario por nombre, referencia, talla o categoría dentro del alcance del usuario.',
        parameters: {
          type: 'OBJECT',
          properties: {
            busqueda: { type: 'STRING', description: 'Texto a buscar en nombre de artículo, referencia o talla.' },
            operacion: { type: 'STRING', description: 'Opcional: filtrar por operación.' },
            soloConStock: { type: 'BOOLEAN', description: 'Por defecto true; si es false incluye artículos con stock 0.' },
            limite: { type: 'INTEGER', description: 'Cantidad máxima de resultados.' },
          },
        },
      },
      async execute(args = {}) {
        const acceso = await computarAccesoInventario(usuarioId, 'Inventario');
        if (!acceso) return { error: 'Sin permiso para consultar Inventario.' };

        const lim = Math.min(limiteFilas, Math.max(1, Number(args.limite) || 25));
        const where = ['1=1'];
        const params = [];

        if (args.soloConStock !== false) {
          where.push('COALESCE(`Stock Disponible`, 0) > 0');
        }
        if (!aplicarFiltrosInventario(acceso, 'Operacion', 'Categoria', where, params)) {
          return { totalMostrados: 0, articulos: [] };
        }
        if (args.operacion && String(args.operacion).trim()) {
          where.push('LOWER(Operacion) LIKE LOWER(?)');
          params.push(`%${String(args.operacion).trim()}%`);
        }
        if (args.busqueda && String(args.busqueda).trim()) {
          const like = `%${String(args.busqueda).trim()}%`;
          where.push('(LOWER(Articulo) LIKE LOWER(?) OR LOWER(Referencia) LIKE LOWER(?) OR LOWER(Talla) LIKE LOWER(?) OR LOWER(Categoria) LIKE LOWER(?))');
          params.push(like, like, like, like);
        }

        const sqlWhere = where.join(' AND ');
        const [[totales]] = await pool.execute(
          `SELECT COUNT(*) AS totalRegistrosExactos,
                  ROUND(SUM(COALESCE(\`Stock Disponible\`, 0)), 2) AS totalUnidadesExactas,
                  ROUND(SUM(COALESCE(\`Valor Stock\`, 0)), 2) AS valorTotalExacto
           FROM Vista_Inventario
           WHERE ${sqlWhere}`,
          params
        );

        const [rows] = await pool.execute(
          `SELECT Regional AS regional,
                  Operacion AS operacion,
                  IdArticulo AS idArticulo,
                  Articulo AS articulo,
                  Categoria AS categoria,
                  Referencia AS referencia,
                  Talla AS talla,
                  \`Stock Disponible\` AS stockDisponible,
                  \`Valor Stock\` AS valorStock
           FROM Vista_Inventario
           WHERE ${sqlWhere}
           ORDER BY \`Stock Disponible\` DESC, Articulo ASC
           LIMIT ${lim}`,
          params
        );

        return {
          totalRegistrosExactos: Number(totales?.totalRegistrosExactos || 0),
          totalUnidadesExactas: Number(totales?.totalUnidadesExactas || 0),
          valorTotalExacto: Number(totales?.valorTotalExacto || 0),
          totalMostrados: rows.length,
          articulos: rows,
        };
      },
    });
  }

  if (seccionesNorm.has('pendienterecibir')) {
    tools.push({
      modulo: 'inventario',
      declaration: {
        name: 'inventario_pendientes_recibir',
        description:
          'Consulta las transferencias de inventario pendientes por recibir en las operaciones autorizadas al usuario (Kardex_Pendiente).',
        parameters: {
          type: 'OBJECT',
          properties: {
            operacionDestino: { type: 'STRING', description: 'Opcional: filtrar por operación destino.' },
          },
        },
      },
      async execute(args = {}) {
        const acceso = await computarAccesoInventario(usuarioId, 'pendienteRecibir');
        if (!acceso) return { error: 'Sin permiso para consultar transferencias pendientes.' };

        const where = ["COALESCE(Procesado, 0) = 0", "(Estado IS NULL OR LOWER(Estado) NOT IN ('recibido','cancelado','anulado'))"];
        const params = [];
        if (!acceso.sinFiltro) {
          const ops = acceso.operacionesFiltro || [];
          if (!ops.length) return { totalMostrados: 0, pendientes: [] };
          where.push(`OperacionDestino IN (${ops.map(() => '?').join(',')})`);
          params.push(...ops);
        }
        if (args.operacionDestino && String(args.operacionDestino).trim()) {
          where.push('OperacionDestino = ?');
          params.push(String(args.operacionDestino).trim());
        }

        const [rows] = await pool.execute(
          `SELECT Id AS id,
                  Regional AS regional,
                  OperacionOrigen AS operacionOrigen,
                  OperacionDestino AS operacionDestino,
                  DATE_FORMAT(FechaDespacho, '%Y-%m-%d') AS fechaDespacho,
                  UsuarioDespacha AS usuarioDespacha,
                  Estado AS estado,
                  Observaciones AS observaciones
           FROM Kardex_Pendiente
           WHERE ${where.join(' AND ')}
           ORDER BY FechaDespacho DESC, Id DESC
           LIMIT ${limiteFilas}`,
          params
        );

        return { totalMostrados: rows.length, pendientes: rows };
      },
    });
  }

  if (seccionesNorm.has('kardex')) {
    tools.push({
      modulo: 'inventario',
      declaration: {
        name: 'inventario_historial_kardex',
        description:
          'Consulta el historial de movimientos de inventario en Dynamic_Kardex (transferencias ya recibidas/realizadas, entradas, salidas, asignaciones) filtrables por operación origen, operación destino, tipo de movimiento, artículo o rango de fechas.',
        parameters: {
          type: 'OBJECT',
          properties: {
            operacionOrigen: { type: 'STRING', description: 'Opcional: operación origen (búsqueda parcial o exacta, ej. "Administracion").' },
            operacionDestino: { type: 'STRING', description: 'Opcional: operación destino (búsqueda parcial o exacta, ej. "Cedi Funza").' },
            tipoMovimiento: { type: 'STRING', description: 'Opcional: tipo de movimiento (ej. "TRANSFERENCIA", "ENTRADA", "SALIDA", "ASIGNACION").' },
            articulo: { type: 'STRING', description: 'Opcional: palabra clave del artículo.' },
            desde: { type: 'STRING', description: 'Opcional: fecha mínima YYYY-MM-DD.' },
            hasta: { type: 'STRING', description: 'Opcional: fecha máxima YYYY-MM-DD.' },
            limite: { type: 'INTEGER', description: 'Cantidad máxima de movimientos a devolver.' },
          },
        },
      },
      async execute(args = {}) {
        const acceso = await computarAccesoInventario(usuarioId, 'Kardex');
        if (!acceso) return { error: 'Sin permiso para consultar el Kardex de Inventario.' };

        const lim = Math.min(limiteFilas, Math.max(1, Number(args.limite) || 25));
        const where = ['1=1'];
        const params = [];

        if (!acceso.sinFiltro) {
          const ops = acceso.operacionesFiltro || [];
          if (!ops.length) return { totalMovimientosExactos: 0, movimientos: [] };
          const ph = ops.map(() => '?').join(',');
          where.push(`(k.\`Operación\` IN (${ph}) OR k.\`OperaciónDestino\` IN (${ph}))`);
          params.push(...ops, ...ops);
        }
        if (Array.isArray(acceso.filtroCategorias) && acceso.filtroCategorias.length) {
          where.push(`k.Categoria IN (${acceso.filtroCategorias.map(() => '?').join(',')})`);
          params.push(...acceso.filtroCategorias);
        }
        if (args.operacionOrigen && String(args.operacionOrigen).trim()) {
          where.push('LOWER(k.`Operación`) LIKE LOWER(?)');
          params.push(`%${String(args.operacionOrigen).trim()}%`);
        }
        if (args.operacionDestino && String(args.operacionDestino).trim()) {
          where.push('LOWER(COALESCE(k.`OperaciónDestino`, \'\')) LIKE LOWER(?)');
          params.push(`%${String(args.operacionDestino).trim()}%`);
        }
        if (args.tipoMovimiento && String(args.tipoMovimiento).trim()) {
          where.push('LOWER(k.TipoMovimiento) LIKE LOWER(?)');
          params.push(`%${String(args.tipoMovimiento).trim()}%`);
        }
        if (args.articulo && String(args.articulo).trim()) {
          where.push('LOWER(COALESCE(a.Articulo, \'\')) LIKE LOWER(?)');
          params.push(`%${String(args.articulo).trim()}%`);
        }
        if (args.desde && /^\d{4}-\d{2}-\d{2}$/.test(String(args.desde))) {
          where.push('DATE(k.FechaMovimiento) >= ?');
          params.push(String(args.desde));
        }
        if (args.hasta && /^\d{4}-\d{2}-\d{2}$/.test(String(args.hasta))) {
          where.push('DATE(k.FechaMovimiento) <= ?');
          params.push(String(args.hasta));
        }

        const sqlWhere = where.join(' AND ');
        const [[conteo]] = await pool.execute(
          `SELECT COUNT(*) AS totalMovimientosExactos
           FROM Dynamic_Kardex k
           LEFT JOIN Dynamic_Articulos a ON a.Id = k.IdArticulo
           WHERE ${sqlWhere}`,
          params
        );

        const [rows] = await pool.execute(
          `SELECT DATE_FORMAT(k.FechaMovimiento, '%Y-%m-%d') AS fechaMovimiento,
                  k.TipoMovimiento AS tipoMovimiento,
                  k.Regional AS regional,
                  k.\`Operación\` AS operacionOrigen,
                  k.\`OperaciónDestino\` AS operacionDestino,
                  k.Categoria AS categoria,
                  COALESCE(a.Articulo, CONCAT('ID ', k.IdArticulo)) AS articulo,
                  k.Cantidad AS cantidad,
                  k.UsuarioRegistro AS usuarioRegistro,
                  k.Observaciones AS observaciones
           FROM Dynamic_Kardex k
           LEFT JOIN Dynamic_Articulos a ON a.Id = k.IdArticulo
           WHERE ${sqlWhere}
           ORDER BY k.FechaMovimiento DESC, k.FechaRegistro DESC
           LIMIT ${lim}`,
          params
        );

        return {
          totalMovimientosExactos: Number(conteo?.totalMovimientosExactos || 0),
          totalMostrados: rows.length,
          movimientos: rows,
        };
      },
    });
  }

  return tools;
}

module.exports = { crearHerramientasInventario };
