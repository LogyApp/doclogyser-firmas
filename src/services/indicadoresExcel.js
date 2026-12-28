const ExcelJS = require('exceljs');

// Libro de Excel de Facturación › Resumen › Indicadores: lo mismo que se ve en pantalla, con todos los
// proveedores y la lista "Por revisar". Los auxiliares van solo como cantidades.
const AZUL = 'FF000B59';
const DIAS = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
const ENTERO = '#,##0';
const DECIMAL = '#,##0.00';
const PORCENTAJE = '0%';

// columnas: [título, clave, ancho, formato]
function hoja(wb, nombre, columnas, filas) {
  const ws = wb.addWorksheet(nombre, { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = columnas.map(([header, key, width, numFmt]) => ({ header, key, width, style: numFmt ? { numFmt } : {} }));
  filas.forEach((f) => ws.addRow(f));
  // Los enteros de una columna con decimales van sin ",00"
  columnas.forEach(([, key, , numFmt]) => {
    if (numFmt === DECIMAL) ws.getColumn(key).eachCell((c) => { if (Number.isInteger(c.value)) c.numFmt = ENTERO; });
  });
  const enc = ws.getRow(1);
  enc.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  enc.alignment = { vertical: 'middle', wrapText: true };
  enc.eachCell((c) => { c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: AZUL } }; });
  if (filas.length) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: columnas.length } };
  return ws;
}

const parte = (n, d) => (d ? n / d : null);
const textoUnidades = (us) => us.map((u) => `${u.cantidad} ${u.unidad}`).join(' · ');

function armarLibro({ datos, filtros, rango, hastaDia, comparacion, revisar, limiteRevisar }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'LOG&SER';
  const t = datos.total;
  const ant = comparacion ? comparacion.valores : {};
  const fila = (indicador, valor, anterior, nota) => ({ indicador, valor, anterior: anterior == null ? null : anterior, nota: nota || '' });
  const filtro = (v, todos) => v || todos;

  const resumen = hoja(wb, 'Resumen', [['Indicador', 'indicador', 38], ['Valor', 'valor', 24, DECIMAL], ['Periodo anterior', 'anterior', 24, DECIMAL], ['Nota', 'nota', 70]], [
    fila('Periodo', `${rango.inicio} a ${hastaDia}`, comparacion ? `${comparacion.desde} a ${comparacion.hastaDia}` : null,
      comparacion && comparacion.parcial ? 'Periodo en curso: se compara con los mismos días del anterior' : ''),
    fila('Regional', filtro(filtros.regional, 'Todas')),
    fila('Operación', filtro(filtros.operacion, 'Todas')),
    fila('Actividad', filtros.actividad === 'todas' ? 'Todas' : filtro(filtros.actividad, datos.actividadesDefecto.join(', ') || 'Todas')),
    fila('Unidad', filtro(filtros.unidad, 'Todas')),
    fila('Proveedor', filtro(filtros.proveedor, 'Todos')),
    fila('Servicios', t.servicios, ant.servicios, 'Sin anulados'),
    fila('Vehículos', t.vehiculos, ant.vehiculos, `Una placa por operación y día. Servicios sin placa: ${t.sinPlaca}`),
    fila('Descargue', t.descargue, ant.descargue),
    fila('Cargue', t.cargue, ant.cargue),
    fila('Otras actividades', t.otras, ant.otras),
    fila('Tiempo típico (minutos)', datos.tiempos.mediana, ant.tiempoTipico, `Mediana. Servicios con tiempo válido: ${datos.tiempos.conTiempo}`),
    fila('Tiempo promedio (minutos)', datos.tiempos.promedio, ant.tiempoPromedio),
    fila('Proveedores distintos', datos.proveedores.distintos, ant.proveedores, `Servicios con proveedor: ${datos.proveedores.conProveedor}`),
    fila('Auxiliares por servicio', datos.auxiliares.porServicio, ant.auxiliaresPorServicio, `Servicios con auxiliares: ${datos.auxiliares.conAuxiliares}`),
    fila('Personas distintas (auxiliares)', datos.auxiliares.personas, ant.personas),
    fila('Participaciones de auxiliares', datos.auxiliares.participaciones, ant.participaciones),
    ...datos.tiempos.rangos.map((r) => fila(`Duración: ${r.rango}`, r.servicios)),
  ]);
  ['valor', 'anterior'].forEach((k) => { resumen.getColumn(k).alignment = { horizontal: 'right' }; });

  hoja(wb, datos.porSemana ? 'Por semana' : 'Por día', [
    [datos.porSemana ? 'Semana del' : 'Día', 'dia', 14], ['Servicios', 'servicios', 12, ENTERO], ['Vehículos', 'vehiculos', 12, ENTERO],
    ['Descargue', 'descargue', 12, ENTERO], ['Cargue', 'cargue', 12, ENTERO], ['Otras', 'otras', 12, ENTERO],
  ], datos.periodos);

  hoja(wb, 'Unidades', [
    ['Unidad', 'unidad', 22], ['Cantidad', 'cantidad', 16, DECIMAL], ['Promedio por servicio', 'promedio', 16, DECIMAL],
    ['Servicios', 'servicios', 12, ENTERO], ['Sobre el tope (no se suman)', 'porRevisar', 18, ENTERO],
  ], datos.unidades);

  hoja(wb, 'Operaciones', [
    ['Operación', 'operacion', 28], ['Regional', 'regional', 22], ['Servicios', 'servicios', 12, ENTERO], ['Vehículos', 'vehiculos', 12, ENTERO],
    ['Descargue', 'descargue', 12, ENTERO], ['Cargue', 'cargue', 12, ENTERO], ['Otras', 'otras', 12, ENTERO],
    ['Tiempo típico (min)', 'mediana', 14, ENTERO], ['Tiempo promedio (min)', 'promedio', 14, ENTERO], ['Con tiempo', 'pctTiempo', 12, PORCENTAJE],
    ['Auxiliares por servicio', 'porServicio', 14, DECIMAL], ['Personas', 'personas', 12, ENTERO], ['Con auxiliares', 'pctAuxiliares', 12, PORCENTAJE],
    ['Cantidades', 'cantidades', 60],
  ], datos.operaciones.map((o) => ({
    ...o, personas: o.conAuxiliares ? o.personas : null, pctTiempo: parte(o.conTiempo, o.servicios),
    pctAuxiliares: parte(o.conAuxiliares, o.servicios), cantidades: textoUnidades(o.unidades),
  })));

  hoja(wb, 'Proveedores', [
    ['Proveedor', 'proveedor', 46], ['Servicios', 'servicios', 12, ENTERO], ['Vehículos', 'vehiculos', 12, ENTERO],
    ['Tiempo típico (min)', 'mediana', 14, ENTERO], ['Tiempo promedio (min)', 'promedio', 14, ENTERO], ['Cantidades', 'cantidades', 60],
  ], datos.proveedores.lista.map((p) => ({ ...p, cantidades: textoUnidades(p.unidades) })));

  hoja(wb, 'Franjas horarias', [
    ['Día', 'dia', 14], ...Array.from({ length: 24 }, (_, h) => [`${h}:00`, `h${h}`, 8, ENTERO]),
  ], datos.franjas.dias.map((d, i) => ({ dia: DIAS[i], ...Object.fromEntries(d.map((n, h) => [`h${h}`, n])) })));

  const ws = hoja(wb, 'Por revisar', [
    ['Motivo', 'motivos', 44], ['Operación', 'operacion', 26], ['Recibo', 'recibo', 16], ['Hora Inicio', 'horaInicio', 18], ['Hora Final', 'horaFinal', 18],
    ['Actividad', 'actividad', 18], ['Unidad', 'unidad', 14], ['Cantidad', 'cantidad', 14, DECIMAL], ['Placa', 'placa', 12], ['Registró', 'usuario', 30], ['Servicio', 'id', 28],
  ], revisar.filas.map((f) => ({ ...f, motivos: f.motivos.join('; ') })));
  if (revisar.total > limiteRevisar) ws.addRow({ motivos: `Se muestran ${limiteRevisar} de ${revisar.total}. Filtra por operación para ver los demás.` });
  return wb;
}

module.exports = { armarLibro };
