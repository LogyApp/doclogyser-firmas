'use strict';

const pool = require('../iaDbLectura');
const { computarAccesoTalenthub } = require('../accesoTalenthub');

function aplicarFiltroOperacion(acceso, colSql, where, params) {
  if (acceso.sinFiltro) return true;
  const ops = acceso.operacionesFiltro || [];
  if (!ops.length) return false;
  where.push(`${colSql} IN (${ops.map(() => '?').join(',')})`);
  params.push(...ops);
  return true;
}

function crearHerramientasTalenthub({ usuarioId, accesoTalenthub, limiteFilas = 50, seudonimizador = null }) {
  if (!accesoTalenthub) return [];
  const seccionesNorm = new Set((accesoTalenthub.secciones || []).map((s) => s.toLowerCase()));
  const tools = [];

  if (seccionesNorm.has('sociodemografica')) {
    tools.push({
      modulo: 'talenthub',
      declaration: {
        name: 'talenthub_resumen_vinculaciones',
        description:
          'Obtiene conteos agregados de personal vinculado (Maestro_Vinculación) por estado (Activo, Retirado, Todos), regional, operación, cargo o motivo de retiro, con filtros opcionales de rango de fechas de ingreso o retiro. No expone datos salariales ni tokens sensibles.',
        parameters: {
          type: 'OBJECT',
          properties: {
            estado: { type: 'STRING', description: 'Opcional: Activo, Retirado o Todos. Si se filtra por fechaRetiroDesde/Hasta y no se especifica, consulta todos los retiros en ese rango.' },
            regional: { type: 'STRING', description: 'Opcional: filtrar por regional.' },
            operacion: { type: 'STRING', description: 'Opcional: filtrar por operación.' },
            fechaIngresoDesde: { type: 'STRING', description: 'Opcional: fecha mínima de ingreso YYYY-MM-DD.' },
            fechaIngresoHasta: { type: 'STRING', description: 'Opcional: fecha máxima de ingreso YYYY-MM-DD.' },
            fechaRetiroDesde: { type: 'STRING', description: 'Opcional: fecha mínima de retiro YYYY-MM-DD (ideal para contar retiros del mes o periodo).' },
            fechaRetiroHasta: { type: 'STRING', description: 'Opcional: fecha máxima de retiro YYYY-MM-DD.' },
            agruparPor: { type: 'STRING', description: 'Opcional: "operacion" (defecto), "regional", "cargo", "estado" o "motivo_retiro".' },
          },
        },
      },
      async execute(args = {}) {
        const acceso = await computarAccesoTalenthub(usuarioId, 'Sociodemografica');
        if (!acceso) return { error: 'Sin permiso para consultar Vinculaciones en TalentHub.' };

        const where = ['1=1'];
        const params = [];
        if (!aplicarFiltroOperacion(acceso, '`Operación`', where, params)) {
          return { totalTrabajadores: 0, detalle: [] };
        }

        const filtraRetiro = Boolean(
          (args.fechaRetiroDesde && /^\d{4}-\d{2}-\d{2}$/.test(String(args.fechaRetiroDesde))) ||
          (args.fechaRetiroHasta && /^\d{4}-\d{2}-\d{2}$/.test(String(args.fechaRetiroHasta)))
        );
        const estado = args.estado !== undefined
          ? String(args.estado || '').trim()
          : (filtraRetiro ? 'Todos' : 'Activo');

        if (estado && estado.toLowerCase() !== 'todos') {
          where.push('LOWER(Estado) = LOWER(?)');
          params.push(estado);
        }
        if (args.regional && String(args.regional).trim()) {
          where.push('LOWER(Regional) LIKE LOWER(?)');
          params.push(`%${String(args.regional).trim()}%`);
        }
        if (args.operacion && String(args.operacion).trim()) {
          where.push('LOWER(`Operación`) LIKE LOWER(?)');
          params.push(`%${String(args.operacion).trim()}%`);
        }
        if (args.fechaIngresoDesde && /^\d{4}-\d{2}-\d{2}$/.test(String(args.fechaIngresoDesde))) {
          where.push('DATE(`Fecha de Ingreso`) >= ?');
          params.push(String(args.fechaIngresoDesde));
        }
        if (args.fechaIngresoHasta && /^\d{4}-\d{2}-\d{2}$/.test(String(args.fechaIngresoHasta))) {
          where.push('DATE(`Fecha de Ingreso`) <= ?');
          params.push(String(args.fechaIngresoHasta));
        }
        if (args.fechaRetiroDesde && /^\d{4}-\d{2}-\d{2}$/.test(String(args.fechaRetiroDesde))) {
          where.push('DATE(`Fecha de Retiro`) >= ?');
          params.push(String(args.fechaRetiroDesde));
        }
        if (args.fechaRetiroHasta && /^\d{4}-\d{2}-\d{2}$/.test(String(args.fechaRetiroHasta))) {
          where.push('DATE(`Fecha de Retiro`) <= ?');
          params.push(String(args.fechaRetiroHasta));
        }

        const mapaGrupo = {
          operacion: 'Regional, `Operación`',
          regional: 'Regional',
          cargo: 'Cargo',
          estado: 'Estado',
          motivo_retiro: 'COALESCE(`Motivo del Retiro`, \'Sin motivo\') AS motivoRetiro',
        };
        const grpKey = String(args.agruparPor || 'operacion').toLowerCase();
        const selectGrupo = mapaGrupo[grpKey] || 'Regional, `Operación`';
        const groupBySql = grpKey === 'motivo_retiro' ? '`Motivo del Retiro`' : selectGrupo;

        const [rows] = await pool.execute(
          `SELECT ${selectGrupo}, COUNT(*) AS total
           FROM Maestro_Vinculación
           WHERE ${where.join(' AND ')}
           GROUP BY ${groupBySql}
           ORDER BY total DESC
           LIMIT ${Math.min(limiteFilas, 100)}`,
          params
        );

        const totalTrabajadores = rows.reduce((a, r) => a + Number(r.total || 0), 0);
        return {
          estadoFiltrado: estado || 'Todos',
          alcance: acceso.sinFiltro ? 'Nacional' : `Restringido (${acceso.operacionesFiltro.length} operaciones)`,
          totalTrabajadores,
          filasMostradas: rows.length,
          detalle: rows,
        };
      },
    });

    tools.push({
      modulo: 'talenthub',
      declaration: {
        name: 'talenthub_buscar_trabajadores',
        description:
          'Busca trabajadores individuales en Maestro_Vinculación por nombre, identificación, cargo, operación, regional o estado (Activo/Retirado/Todos), respetando el alcance territorial del usuario. Devuelve datos laborales básicos sin salarios ni tokens.',
        parameters: {
          type: 'OBJECT',
          properties: {
            nombre: { type: 'STRING', description: 'Opcional: nombre o apellido parcial del trabajador (ej. "Esteban").' },
            identificacion: { type: 'STRING', description: 'Opcional: número de cédula o identificación.' },
            operacion: { type: 'STRING', description: 'Opcional: nombre de operación (búsqueda parcial o exacta).' },
            regional: { type: 'STRING', description: 'Opcional: nombre de regional.' },
            cargo: { type: 'STRING', description: 'Opcional: palabra clave del cargo.' },
            estado: { type: 'STRING', description: 'Opcional: "Activo" (por defecto), "Retirado" o "Todos".' },
            fechaIngresoDesde: { type: 'STRING', description: 'Opcional: fecha mínima de ingreso YYYY-MM-DD.' },
            fechaIngresoHasta: { type: 'STRING', description: 'Opcional: fecha máxima de ingreso YYYY-MM-DD.' },
            fechaRetiroDesde: { type: 'STRING', description: 'Opcional: fecha mínima de retiro YYYY-MM-DD.' },
            fechaRetiroHasta: { type: 'STRING', description: 'Opcional: fecha máxima de retiro YYYY-MM-DD.' },
            limite: { type: 'INTEGER', description: 'Cantidad máxima de trabajadores a devolver.' },
          },
        },
      },
      async execute(args = {}) {
        const acceso = await computarAccesoTalenthub(usuarioId, 'Sociodemografica');
        if (!acceso) return { error: 'Sin permiso para consultar trabajadores en TalentHub.' };

        const lim = Math.min(limiteFilas, Math.max(1, Number(args.limite) || 25));
        const where = ['1=1'];
        const params = [];

        if (!aplicarFiltroOperacion(acceso, '`Operación`', where, params)) {
          return { totalEncontrados: 0, trabajadores: [] };
        }

        const filtraRetiro = Boolean(
          (args.fechaRetiroDesde && /^\d{4}-\d{2}-\d{2}$/.test(String(args.fechaRetiroDesde))) ||
          (args.fechaRetiroHasta && /^\d{4}-\d{2}-\d{2}$/.test(String(args.fechaRetiroHasta)))
        );
        const estado = args.estado !== undefined
          ? String(args.estado || '').trim()
          : (filtraRetiro ? 'Todos' : 'Activo');
        if (estado && estado.toLowerCase() !== 'todos') {
          where.push('LOWER(Estado) = LOWER(?)');
          params.push(estado);
        }
        if (args.fechaIngresoDesde && /^\d{4}-\d{2}-\d{2}$/.test(String(args.fechaIngresoDesde))) {
          where.push('DATE(`Fecha de Ingreso`) >= ?');
          params.push(String(args.fechaIngresoDesde));
        }
        if (args.fechaIngresoHasta && /^\d{4}-\d{2}-\d{2}$/.test(String(args.fechaIngresoHasta))) {
          where.push('DATE(`Fecha de Ingreso`) <= ?');
          params.push(String(args.fechaIngresoHasta));
        }
        if (args.fechaRetiroDesde && /^\d{4}-\d{2}-\d{2}$/.test(String(args.fechaRetiroDesde))) {
          where.push('DATE(`Fecha de Retiro`) >= ?');
          params.push(String(args.fechaRetiroDesde));
        }
        if (args.fechaRetiroHasta && /^\d{4}-\d{2}-\d{2}$/.test(String(args.fechaRetiroHasta))) {
          where.push('DATE(`Fecha de Retiro`) <= ?');
          params.push(String(args.fechaRetiroHasta));
        }
        if (args.nombre && String(args.nombre).trim()) {
          where.push('LOWER(Trabajador) LIKE LOWER(?)');
          params.push(`%${String(args.nombre).trim()}%`);
        }
        if (args.identificacion && String(args.identificacion).trim()) {
          where.push('CAST(`Identificación` AS CHAR) LIKE ?');
          params.push(`%${String(args.identificacion).trim()}%`);
        }
        if (args.operacion && String(args.operacion).trim()) {
          where.push('LOWER(`Operación`) LIKE LOWER(?)');
          params.push(`%${String(args.operacion).trim()}%`);
        }
        if (args.regional && String(args.regional).trim()) {
          where.push('LOWER(Regional) LIKE LOWER(?)');
          params.push(`%${String(args.regional).trim()}%`);
        }
        if (args.cargo && String(args.cargo).trim()) {
          where.push('LOWER(Cargo) LIKE LOWER(?)');
          params.push(`%${String(args.cargo).trim()}%`);
        }

        const sqlWhere = where.join(' AND ');
        const [[conteo]] = await pool.execute(
          `SELECT COUNT(*) AS totalCoincidencias FROM Maestro_Vinculación WHERE ${sqlWhere}`,
          params
        );

        const [rows] = await pool.execute(
          `SELECT \`Identificación\` AS identificacion,
                  Trabajador AS nombre,
                  Estado AS estado,
                  Cargo AS cargo,
                  Regional AS regional,
                  \`Operación\` AS operacion,
                  Area AS area,
                  \`Tipo de Contrato\` AS tipoContrato,
                  DATE_FORMAT(\`Fecha de Ingreso\`, '%Y-%m-%d') AS fechaIngreso,
                  DATE_FORMAT(\`Fecha de Retiro\`, '%Y-%m-%d') AS fechaRetiro
           FROM Maestro_Vinculación
           WHERE ${sqlWhere}
           ORDER BY Trabajador ASC
           LIMIT ${lim}`,
          params
        );

        return {
          estadoFiltrado: estado || 'Todos',
          alcance: acceso.sinFiltro ? 'Nacional' : `Restringido (${acceso.operacionesFiltro.length} operaciones)`,
          totalCoincidenciasExactas: Number(conteo?.totalCoincidencias || 0),
          totalMostrados: rows.length,
          trabajadores: rows.map((r) => ({
            persona: seudonimizador ? seudonimizador.alias(r.identificacion, r.nombre) : r.nombre,
            identificacion: seudonimizador && seudonimizador.activo ? undefined : r.identificacion,
            estado: r.estado,
            cargo: r.cargo,
            regional: r.regional,
            operacion: r.operacion,
            area: r.area,
            tipoContrato: r.tipoContrato,
            fechaIngreso: r.fechaIngreso,
            fechaRetiro: r.fechaRetiro,
          })),
        };
      },
    });
  }

  if (seccionesNorm.has('requisiciones')) {
    tools.push({
      modulo: 'talenthub',
      declaration: {
        name: 'talenthub_consultar_requisiciones',
        description:
          'Consulta requisiciones de personal en TalentHub (Dynamic_Requisiciones) filtrables por estado, cargo, regional u operación, dentro del alcance del usuario.',
        parameters: {
          type: 'OBJECT',
          properties: {
            estado: { type: 'STRING', description: 'Opcional: estado de la requisición (ej. Abierta, En Proceso, Cerrada).' },
            cargo: { type: 'STRING', description: 'Opcional: palabra clave del cargo requerido.' },
            operacion: { type: 'STRING', description: 'Opcional: operación específica.' },
            limite: { type: 'INTEGER', description: 'Cantidad máxima de registros.' },
          },
        },
      },
      async execute(args = {}) {
        const acceso = await computarAccesoTalenthub(usuarioId, 'Requisiciones');
        if (!acceso) return { error: 'Sin permiso para consultar Requisiciones.' };

        const lim = Math.min(limiteFilas, Math.max(1, Number(args.limite) || 25));
        const where = ['1=1'];
        const params = [];
        if (!aplicarFiltroOperacion(acceso, '`Operación`', where, params)) {
          return { totalMostradas: 0, requisiciones: [] };
        }
        if (args.estado && String(args.estado).trim()) {
          where.push('LOWER(Estado) = LOWER(?)');
          params.push(String(args.estado).trim());
        }
        if (args.cargo && String(args.cargo).trim()) {
          where.push('LOWER(`Cargo Requerido`) LIKE LOWER(?)');
          params.push(`%${String(args.cargo).trim()}%`);
        }
        if (args.operacion && String(args.operacion).trim()) {
          where.push('LOWER(`Operación`) LIKE LOWER(?)');
          params.push(`%${String(args.operacion).trim()}%`);
        }

        const [rows] = await pool.execute(
          `SELECT IdRequisicion AS idRequisicion,
                  \`Requisición\` AS codigo,
                  DATE_FORMAT(\`Fecha Requisición\`, '%Y-%m-%d') AS fecha,
                  Estado AS estado,
                  Regional AS regional,
                  \`Operación\` AS operacion,
                  Ciudad AS ciudad,
                  \`Cargo Requerido\` AS cargoRequerido,
                  \`N° Personas Requeridas\` AS vacantes,
                  Solicitante AS solicitante,
                  \`Responsable de Selección\` AS responsableSeleccion
           FROM Dynamic_Requisiciones
           WHERE ${where.join(' AND ')}
           ORDER BY \`Fecha Requisición\` DESC, IdRequisicion DESC
           LIMIT ${lim}`,
          params
        );

        return { totalMostradas: rows.length, requisiciones: rows };
      },
    });
  }

  if (seccionesNorm.has('aspirantes')) {
    tools.push({
      modulo: 'talenthub',
      declaration: {
        name: 'talenthub_resumen_aspirantes',
        description:
          'Obtiene un resumen de aspirantes (Dynamic_hv_aspirante) por estado del proceso de selección, filtrable por rango de fechas de registro, IdRequisicion, ciudad o estado del proceso (sin exponer datos sensibles).',
        parameters: {
          type: 'OBJECT',
          properties: {
            idRequisicion: { type: 'STRING', description: 'Opcional: ID de la requisición.' },
            estadoProceso: { type: 'STRING', description: 'Opcional: filtrar por estado del proceso.' },
            ciudad: { type: 'STRING', description: 'Opcional: filtrar por ciudad del aspirante.' },
            fechaRegistroDesde: { type: 'STRING', description: 'Opcional: fecha mínima de registro YYYY-MM-DD (ideal para consultas como "ayer" o "esta semana").' },
            fechaRegistroHasta: { type: 'STRING', description: 'Opcional: fecha máxima de registro YYYY-MM-DD.' },
          },
        },
      },
      async execute(args = {}) {
        const acceso = await computarAccesoTalenthub(usuarioId, 'Aspirantes');
        if (!acceso) return { error: 'Sin permiso para consultar Aspirantes.' };

        const where = ['1=1'];
        const params = [];
        if (!acceso.sinFiltro) {
          const ops = acceso.operacionesFiltro || [];
          if (!ops.length) return { totalAspirantes: 0, detalle: [] };
          where.push(`r.\`Operación\` IN (${ops.map(() => '?').join(',')})`);
          params.push(...ops);
        }
        if (args.idRequisicion && String(args.idRequisicion).trim()) {
          where.push('a.IdRequisicion = ?');
          params.push(String(args.idRequisicion).trim());
        }
        if (args.estadoProceso && String(args.estadoProceso).trim()) {
          where.push('LOWER(a.estado_proceso) LIKE LOWER(?)');
          params.push(`%${String(args.estadoProceso).trim()}%`);
        }
        if (args.ciudad && String(args.ciudad).trim()) {
          where.push('LOWER(COALESCE(a.ciudad, \'\')) LIKE LOWER(?)');
          params.push(`%${String(args.ciudad).trim()}%`);
        }
        if (args.fechaRegistroDesde && /^\d{4}-\d{2}-\d{2}$/.test(String(args.fechaRegistroDesde))) {
          where.push('DATE(a.fecha_registro) >= ?');
          params.push(String(args.fechaRegistroDesde));
        }
        if (args.fechaRegistroHasta && /^\d{4}-\d{2}-\d{2}$/.test(String(args.fechaRegistroHasta))) {
          where.push('DATE(a.fecha_registro) <= ?');
          params.push(String(args.fechaRegistroHasta));
        }

        const sqlWhere = where.join(' AND ');
        const [[conteo]] = await pool.execute(
          `SELECT COUNT(*) AS totalExacto
           FROM Dynamic_hv_aspirante a
           LEFT JOIN Dynamic_Requisiciones r ON r.IdRequisicion = a.IdRequisicion
           WHERE ${sqlWhere}`,
          params
        );

        const [rows] = await pool.execute(
          `SELECT COALESCE(a.estado_proceso, 'Sin estado') AS estadoProceso,
                  COALESCE(r.Regional, 'Sin regional') AS regional,
                  COALESCE(r.\`Operación\`, 'Sin operación') AS operacion,
                  COUNT(*) AS total
           FROM Dynamic_hv_aspirante a
           LEFT JOIN Dynamic_Requisiciones r ON r.IdRequisicion = a.IdRequisicion
           WHERE ${sqlWhere}
           GROUP BY a.estado_proceso, r.Regional, r.\`Operación\`
           ORDER BY total DESC
           LIMIT ${Math.min(limiteFilas, 100)}`,
          params
        );

        return {
          totalAspirantes: Number(conteo?.totalExacto || 0),
          filasMostradas: rows.length,
          detalle: rows,
        };
      },
    });
  }

  return tools;
}

module.exports = { crearHerramientasTalenthub };
