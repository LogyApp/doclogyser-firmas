const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { calcularIndicadores, leerMaximos, rangoMeses, cedulasDe, periodoAnterior, recortarAnterior } = require('../src/services/indicadoresServicios');

const { armarLibro } = require('../src/services/indicadoresExcel');

const leer = (...p) => fs.readFileSync(path.join(__dirname, '..', ...p), 'utf8');
const CONFIG = { actividades: ['DESCARGUE', 'CARGUE'], maximos: leerMaximos('CUPO=100, TONELADA=100'), minutosMin: 6, minutosMax: 720, horasDesde: '2025-01-01' };
const TODO = { sinFiltro: true, operacionesFiltro: [] };
const fila = (x) => ({ dia: '2026-11-03', operacion: 'Cedi Vegas', regional: 'ANTIOQUIA', actividad: 'DESCARGUE', unidad: 'CAJA', cantidad: 10, placa: 'p1', ...x });

test('cuenta servicios, y una placa por operación y día como un vehículo', () => {
  const r = calcularIndicadores([
    fila(), fila({ actividad: 'CARGUE' }), fila({ dia: '2026-11-04' }), fila({ operacion: 'Cedi Funza', regional: 'CENTRO' }), fila({ placa: null }),
  ], TODO, {}, CONFIG);
  assert.equal(r.total.servicios, 5);
  assert.equal(r.total.descargue, 4);
  assert.equal(r.total.cargue, 1);
  assert.equal(r.total.vehiculos, 3);
  assert.equal(r.total.sinPlaca, 1);
  assert.deepEqual(r.periodos.map((p) => [p.dia, p.servicios, p.vehiculos]), [['2026-11-03', 4, 2], ['2026-11-04', 1, 1]]);
});

test('no mezcla unidades y deja por fuera las cantidades sobre el tope', () => {
  const r = calcularIndicadores([
    fila({ cantidad: 5000 }), fila({ unidad: 'CUPO', cantidad: 1 }), fila({ unidad: 'CUPO', cantidad: 100 }), fila({ unidad: 'CUPO', cantidad: 406848 }), fila({ unidad: 'CUPO', cantidad: 0 }),
  ], TODO, {}, CONFIG);
  const cupo = r.unidades.find((u) => u.unidad === 'CUPO');
  assert.deepEqual(cupo, { unidad: 'CUPO', servicios: 4, cantidad: 101, promedio: 50.5, porRevisar: 1 });
  assert.equal(r.unidades.find((u) => u.unidad === 'CAJA').cantidad, 5000);
  assert.equal(r.total.porRevisar, 1);
});

test('el alcance del rol manda sobre los filtros y sobre las opciones', () => {
  const filas = [fila(), fila({ operacion: 'Cedi Funza', regional: 'CENTRO' })];
  const acceso = { sinFiltro: false, operacionesFiltro: ['Cedi Vegas'] };
  const r = calcularIndicadores(filas, acceso, {}, CONFIG);
  assert.equal(r.total.servicios, 1);
  assert.deepEqual(r.opciones.operacion.map((o) => o.valor), ['Cedi Vegas']);
  assert.equal(calcularIndicadores(filas, acceso, { operacion: 'Cedi Funza' }, CONFIG).total.servicios, 0);
  assert.equal(calcularIndicadores(filas, { sinFiltro: false, operacionesFiltro: [] }, {}, CONFIG).total.servicios, 0);
});

test('actividad: por defecto, todas o una; sin lista por defecto cuenta todas', () => {
  const filas = [fila(), fila({ actividad: 'VINIPELADO' }), fila({ actividad: null })];
  assert.equal(calcularIndicadores(filas, TODO, {}, CONFIG).total.servicios, 1);
  assert.equal(calcularIndicadores(filas, TODO, { actividad: 'todas' }, CONFIG).total.otras, 2);
  assert.equal(calcularIndicadores(filas, TODO, { actividad: 'Vinipelado' }, CONFIG).total.servicios, 1);
  assert.equal(calcularIndicadores(filas, TODO, {}, { ...CONFIG, actividades: [] }).total.servicios, 3);
});

test('tiempos y franjas: solo horas reales y duraciones válidas', () => {
  const r = calcularIndicadores([
    fila({ hora: '08:10:00', minutos: '20.0000' }), fila({ hora: '08:40:00', minutos: 60 }), fila({ hora: '14:00:00', minutos: 130, actividad: 'CARGUE' }),
    fila({ hora: '00:00:00', minutos: 60 }), fila({ hora: '09:00:00', minutos: 2 }), fila({ hora: '10:00:00', minutos: 721 }), fila({ hora: '11:00:00', minutos: null }),
    fila({ dia: '2024-11-05', hora: '08:00:00', minutos: 60 }),
  ], TODO, {}, CONFIG);
  assert.equal(r.total.servicios, 8);
  assert.deepEqual([r.tiempos.conTiempo, r.tiempos.promedio, r.tiempos.mediana], [3, 70, 60]);
  assert.deepEqual(r.tiempos.rangos.map((x) => x.servicios), [1, 1, 0, 1]);
  assert.equal(r.tiempos.cargue.mediana, 130);
  assert.equal(r.franjas.conHora, 6);
  assert.equal(r.franjas.dias[1][8], 2); // 2026-11-03 es martes
});

test('auxiliares: por cédula, sin publicar nombres ni cédulas', () => {
  const a = cedulasDe('1020304050 ** ANA P, 98765432 ** LUIS R, 1020304050 ** ANA P');
  assert.deepEqual(a, ['1020304050', '98765432']);
  assert.deepEqual(cedulasDe(null), []);
  const r = calcularIndicadores([fila({ auxiliares: a }), fila({ auxiliares: ['1020304050'] }), fila()], TODO, {}, CONFIG);
  assert.deepEqual(r.auxiliares, { conAuxiliares: 2, participaciones: 3, personas: 2, porServicio: 1.5 });
  assert.doesNotMatch(JSON.stringify(r), /1020304050|98765432/);
});

test('proveedores: distintos, filtro exacto primero y por parte del nombre si no hay exacto', () => {
  const filas = [fila({ proveedor: 'ITALCOL' }), fila({ proveedor: 'ITALCOL SUR' }), fila({ proveedor: 'ALAMO' }), fila({ proveedor: null })];
  const r = calcularIndicadores(filas, TODO, {}, CONFIG);
  assert.deepEqual([r.proveedores.distintos, r.proveedores.conProveedor], [3, 3]);
  assert.equal(calcularIndicadores(filas, TODO, { proveedor: 'italcol' }, CONFIG).total.servicios, 1);
  assert.equal(calcularIndicadores(filas, TODO, { proveedor: 'italc' }, CONFIG).total.servicios, 2);
});

test('periodo anterior: cruza el año y, si va en curso, compara los mismos días', () => {
  assert.deepEqual(periodoAnterior('quincena', 2026, '1. Enero Q1'), { anio: 2025, valor: '12. Diciembre Q2' });
  assert.deepEqual(periodoAnterior('quincena', 2026, '12. Diciembre Q2'), { anio: 2026, valor: '12. Diciembre Q1' });
  assert.deepEqual(periodoAnterior('quincena', 2026, '3. Marzo Q1'), { anio: 2026, valor: '2. Febrero Q2' });
  assert.deepEqual(periodoAnterior('mes', 2026, '1'), { anio: 2025, valor: 12 });
  assert.deepEqual(periodoAnterior('trimestre', 2026, '3'), { anio: 2026, valor: 2 });
  assert.equal(periodoAnterior('quincena', 2026, 'otra'), null);
  const dic = { inicio: '2026-12-01', fin: '2027-01-01' };
  const nov = { inicio: '2026-11-01', fin: '2026-12-01' };
  assert.deepEqual(recortarAnterior(dic, nov, '2026-12-27'), { inicio: '2026-11-01', fin: '2026-11-28', parcial: true });
  assert.deepEqual(recortarAnterior(dic, nov, '2026-12-31'), { ...nov, parcial: false });
  assert.deepEqual(recortarAnterior({ inicio: '2026-03-01', fin: '2026-04-01' }, { inicio: '2026-02-01', fin: '2026-03-01' }, '2026-03-30'),
    { inicio: '2026-02-01', fin: '2026-03-01', parcial: true });
});

const conHora = (x) => fila({ hora: '08:00:00', minutos: 30, ...x });
test('datos por revisar: motivos, sin repetir servicios y dentro del alcance del rol', () => {
  const filas = [
    conHora({ id: 'a' }), conHora({ id: 'b', unidad: 'CUPO', cantidad: 500, placa: '' }), conHora({ id: 'c', cantidad: 0 }),
    conHora({ id: 'd', minutos: -5 }), conHora({ id: 'e', minutos: 900 }), conHora({ id: 'f', hora: '00:00:00', minutos: 60 }),
    conHora({ id: 'g', operacion: 'Cedi Funza', cantidad: 0 }),
  ];
  const r = calcularIndicadores(filas, { sinFiltro: false, operacionesFiltro: ['Cedi Vegas'] }, {}, CONFIG, { conLista: true });
  assert.equal(r.revisar.servicios, 5);
  assert.deepEqual(Object.fromEntries(r.revisar.motivos.map((m) => [m.clave, m.servicios])),
    { tope: 1, sin_cantidad: 1, corto: 1, largo: 1, sin_hora: 1, sin_placa: 1 });
  assert.deepEqual(r.lista.map((x) => x.id), ['b', 'c', 'd', 'e', 'f']);
  assert.equal('lista' in calcularIndicadores(filas, TODO, {}, CONFIG), false);
});

test('Excel: hojas, cifras y ninguna cédula', async () => {
  const datos = calcularIndicadores([conHora({ id: 'a', auxiliares: ['1020304050'], proveedor: 'ALAMO' }), conHora({ id: 'b', cantidad: 0 })], TODO, {}, CONFIG, { conLista: true, todosProveedores: true });
  const libro = armarLibro({
    datos, filtros: {}, rango: { inicio: '2026-11-01' }, hastaDia: '2026-11-30', comparacion: null, limiteRevisar: 5000,
    revisar: { total: 1, filas: [{ ...datos.lista[0], motivos: ['Sin cantidad'], recibo: 'R1' }] },
  });
  const copia = new (require('exceljs').Workbook)();
  await copia.xlsx.load(await libro.xlsx.writeBuffer());
  assert.deepEqual(copia.worksheets.map((w) => w.name), ['Resumen', 'Por día', 'Unidades', 'Operaciones', 'Proveedores', 'Franjas horarias', 'Por revisar']);
  assert.equal(copia.getWorksheet('Operaciones').getCell('C2').value, 2);
  assert.equal(copia.getWorksheet('Por revisar').getCell('A2').value, 'Sin cantidad');
  copia.eachSheet((w) => w.eachRow((row) => assert.doesNotMatch(JSON.stringify(row.values), /1020304050/)));
});

test('la subpestaña Indicadores va de segunda, antes de Reportes Looker', () => {
  const js = leer('public', 'js', 'facturacion-resumen.js');
  const pos = ['diario', 'indicadores', 'reportes'].map((k) => js.indexOf(`id="subtab-btn-res-${k}"`));
  assert.ok(pos[0] > 0 && pos[0] < pos[1] && pos[1] < pos[2]);
});

test('por semana agrupa desde el lunes', () => {
  const r = calcularIndicadores([fila({ dia: '2026-11-02' }), fila({ dia: '2026-11-08' }), fila({ dia: '2026-11-09' })], TODO, {}, CONFIG, { porSemana: true });
  assert.deepEqual(r.periodos.map((p) => [p.dia, p.servicios]), [['2026-11-02', 2], ['2026-11-09', 1]]);
});

test('rangos de mes y trimestre, y topes mal escritos', () => {
  assert.deepEqual(rangoMeses('mes', 2026, '12'), { inicio: '2026-12-01', fin: '2027-01-01' });
  assert.deepEqual(rangoMeses('trimestre', 2026, 4), { inicio: '2026-10-01', fin: '2027-01-01' });
  assert.equal(rangoMeses('mes', 2026, 13), null);
  assert.equal(rangoMeses('trimestre', 2026, 5), null);
  assert.deepEqual([...leerMaximos('CUPO=100, malo, X=abc, M3 = 50')], [['cupo', 100], ['m3', 50]]);
});

test('la API exige sesión y el acceso Indicadores; la migración se puede repetir', () => {
  const ruta = leer('src', 'routes', 'facturacion.js');
  assert.match(ruta, /router\.use\(requerirSesion\(\)\)/);
  assert.match(ruta, /async function contextoIndicadores[\s\S]{0,300}computarAccesoFacturacion\(usuario, 'Indicadores'\)/);
  assert.equal((ruta.match(/const ctx = await contextoIndicadores\(req, res\);\n\s+if \(!ctx\) return;/g) || []).length, 3);
  assert.match(ruta, /resumen_indicadores: resumenAcceso\(accesoIndicadores\)/);
  ['2026-12-26_facturacion_resumen_indicadores.sql', '2026-12-27_facturacion_indicadores_tiempos.sql'].forEach((archivo) => {
    const sql = leer('migraciones', archivo);
    assert.equal((sql.match(/^INSERT INTO/gm) || []).length, (sql.match(/WHERE NOT EXISTS/g) || []).length);
    assert.doesNotMatch(sql, /\b(DELETE|DROP|TRUNCATE|UPDATE)\b/);
  });
});
