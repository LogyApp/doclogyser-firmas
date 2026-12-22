// Consulta de SOLO LECTURA del resumen de Facturación para el asistente.
// Misma autoridad y alcance que la pestaña Resumen: computarAccesoFacturacion(usuario, 'Resumen').
// Informa el SUBTOTAL (Cantidad × Valor Unitario) y el número de servicios por operación y forma
// de pago. El total con IVA y retenciones se calcula con reglas que viven en la ruta de Facturación:
// para no duplicarlas, el asistente remite a la pantalla para el total exacto.
const { poolLectura } = require('../db');
const { computarAccesoFacturacion } = require('../../accesoFacturacion');
const { ErrorConsulta } = require('./errores');
const { hoyBogota } = require('./nomina');

const MAX_DIAS_RANGO = 62;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const FORMAS_PAGO = { 1: 'efectivo', 2: 'transferencia', 3: 'credito' };

function fecha(valor, porDefecto) {
  const v = String(valor || '').trim();
  if (!v) return porDefecto;
  if (!FECHA.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`))) throw new ErrorConsulta('La fecha debe tener el formato AAAA-MM-DD.');
  return v;
}

const facturacionResumen = {
  seccion: 'Resumen',
  declaracion: {
    name: 'facturacion_resumen',
    description: 'Resumen de facturación de las operaciones del usuario en un rango de fechas: número de servicios y subtotal (antes de IVA y retenciones) por operación y forma de pago (efectivo, transferencia, crédito).',
    parameters: {
      type: 'OBJECT',
      properties: {
        desde: { type: 'STRING', description: 'Fecha inicial AAAA-MM-DD. Si se omite, el primer día del mes actual.' },
        hasta: { type: 'STRING', description: 'Fecha final AAAA-MM-DD (incluida). Si se omite, hoy. Máximo 62 días de rango.' },
        operacion: { type: 'STRING', description: 'Nombre exacto de una operación. Si se omite, todas las del usuario.' },
      },
    },
  },
  async ejecutar(args, ctx) {
    const hoy = hoyBogota();
    const desde = fecha(args.desde, `${hoy.slice(0, 8)}01`);
    const hasta = fecha(args.hasta, hoy);
    const dias = (Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86400000;
    if (dias < 0) throw new ErrorConsulta('La fecha final no puede ser anterior a la inicial.');
    if (dias > MAX_DIAS_RANGO) throw new ErrorConsulta(`El rango máximo es de ${MAX_DIAS_RANGO} días.`);

    const acceso = await computarAccesoFacturacion(ctx.usuarioId, this.seccion);
    if (!acceso) throw new ErrorConsulta('Su rol no tiene acceso al resumen de facturación.');
    let ops = acceso.operacionesFiltro;
    if (args.operacion) {
      const buscada = String(args.operacion).trim().toLowerCase();
      ops = ops.filter((o) => o.toLowerCase() === buscada);
      if (!ops.length) throw new ErrorConsulta('Esa operación no está entre las que usted puede consultar.');
    }
    if (!ops.length) throw new ErrorConsulta('Su usuario no tiene operaciones asignadas para consultar.');

    const [rows] = await poolLectura().execute(
      `SELECT r.\`Operación\` AS operacion, s.\`Forma De Pago\` AS forma, COUNT(*) AS servicios,
              ROUND(SUM(COALESCE(s.Cantidad, 0) * COALESCE(s.\`Valor Unitario\`, 0))) AS subtotal
       FROM Dynamic_Servicios s JOIN Dynamic_Recibos r ON s.IdRecibo = r.IdRecibo
       WHERE s.\`Forma De Pago\` IN (1, 2, 3) AND r.\`Operación\` IN (${ops.map(() => '?').join(',')})
         AND s.\`Hora Inicio\` >= ? AND s.\`Hora Inicio\` < DATE_ADD(?, INTERVAL 1 DAY)
       GROUP BY r.\`Operación\`, s.\`Forma De Pago\``,
      [...ops, `${desde} 00:00:00`, hasta]
    );
    const porOperacion = ops.map((op) => {
      const filas = rows.filter((r) => r.operacion === op);
      const formas = {};
      filas.forEach((r) => { formas[FORMAS_PAGO[r.forma]] = { servicios: Number(r.servicios), subtotal: Number(r.subtotal) }; });
      return {
        operacion: op,
        servicios: filas.reduce((s, r) => s + Number(r.servicios), 0),
        subtotal: filas.reduce((s, r) => s + Number(r.subtotal), 0),
        por_forma_de_pago: formas,
      };
    });
    return {
      desde, hasta, moneda: 'COP',
      operaciones: porOperacion,
      nota: 'Subtotal antes de IVA y retenciones. El total exacto con impuestos está en Facturación > Resumen.',
    };
  },
};

module.exports = { HERRAMIENTAS_FACTURACION: [facturacionResumen] };
