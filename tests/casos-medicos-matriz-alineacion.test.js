const test = require('node:test');
const assert = require('node:assert/strict');
const matriz = require('../src/services/casosMedicosMatriz');

test('evaluarCasoMatriz prioriza alertas igual que BASE_CASOS!AF del Excel SST-F-054', () => {
  const hoy = '2026-12-21';

  // Caso cerrado siempre es CASO CERRADO
  const cerrado = matriz.evaluarCasoMatriz({ estado_caso: 'Cerrado', estado_general_id: 2, dias_incapacidad: 250 }, { hoy });
  assert.equal(cerrado.alerta_automatica, 'CASO CERRADO');
  assert.equal(cerrado.estado_actas, 'FALTA ACTA DE INICIO');

  // Incapacidad finalizada tiene prioridad sobre >=180 días
  const incapFin = matriz.evaluarCasoMatriz({ estado_caso: 'Activo', estado_general_id: 1, fecha_fin_incap: '2026-12-10', dias_incapacidad: 200 }, { hoy });
  assert.equal(incapFin.alerta_automatica, 'INCAPACIDAD FINALIZADA - VALIDAR RETORNO');

  // >=180 días
  const ruta180 = matriz.evaluarCasoMatriz({ estado_caso: 'Activo', estado_general_id: 1, dias_incapacidad: 185 }, { hoy });
  assert.equal(ruta180.alerta_automatica, 'REVISAR RUTA ≥180 DÍAS');

  // Restricción vencida vs por vencer (<=15 días)
  const restVenc = matriz.evaluarCasoMatriz({ estado_caso: 'Activo', estado_general_id: 1, fecha_fin: '2026-12-15' }, { hoy });
  assert.equal(restVenc.alerta_automatica, 'RESTRICCIÓN VENCIDA');

  const restProx = matriz.evaluarCasoMatriz({ estado_caso: 'Activo', estado_general_id: 1, fecha_fin: '2026-12-30' }, { hoy });
  assert.equal(restProx.alerta_automatica, 'RESTRICCIÓN POR VENCER');

  // Adaptación fuera de plazo (20 DH)
  const adapt = matriz.evaluarCasoMatriz({
    estado_caso: 'Activo', estado_general_id: 1,
    fecha_limite_adaptacion: '2026-12-01', adaptacion_implementada: 'No',
  }, { hoy });
  assert.equal(adapt.alerta_automatica, 'ADAPTACIÓN FUERA DE PLAZO');
});

test('evaluarCasoMatriz calcula seguimiento quincenal, comité mensual y compromisos vencidos', () => {
  const hoy = '2026-12-21';
  const ev = matriz.evaluarCasoMatriz({
    estado_caso: 'Activo',
    estado_general_id: 1,
    estado_laboral: 'Reintegro con modificaciones',
    fecha_inicio: '2026-11-01',
    fecha_fin: '2027-02-01',
    acta_inicio_ext_fecha: '2026-11-05',
    acta_inicio_ext_ubicacion: 'https://storage.googleapis.com/ejemplo.pdf',
  }, {
    ultRevQuincenal: '2026-12-01',
    ultComiteMensual: '2026-11-10',
    compromisos: [
      { fecha_inicial: '2026-11-30', fecha_vigente: '2026-12-10', fecha_cumplimiento: null, n_reprogramaciones: 1 },
      { fecha_inicial: '2026-11-30', fecha_vigente: '2026-11-30', fecha_cumplimiento: '2026-11-29', n_reprogramaciones: 0 },
    ],
    hoy,
  });

  assert.equal(ev.aplica_seguimiento_quincenal, 'Sí');
  assert.equal(ev.proxima_revision_quincenal, '2026-12-16');
  assert.equal(ev.alerta_revision, 'REVISIÓN QUINCENAL VENCIDA');
  assert.equal(ev.estado_actas, 'OK');
  assert.equal(ev.compromisos_total, 2);
  assert.equal(ev.compromisos_exigibles, 2);
  assert.equal(ev.compromisos_exigibles_cumplidos, 1);
  assert.equal(ev.compromisos_vencidos, 1);
  assert.equal(ev.compromisos_reprogramados, 1);
  assert.equal(ev.clasificacion_cargo_funciones, 'Con modificación o reubicación');

  // Sin mesa laboral mensual en >31 días genera alerta MESA LABORAL MENSUAL PENDIENTE
  const sinMesa = matriz.evaluarCasoMatriz({ estado_caso: 'Activo', estado_general_id: 1 }, { ultComiteMensual: '2026-11-01', hoy });
  assert.equal(sinMesa.alerta_revision, 'MESA LABORAL MENSUAL PENDIENTE');

  // Definición de pantalla incluye clasificacion en restricciones, fechaHoraSoloLectura en compromisos y Mesas laborales
  const def = matriz.definicionPantalla();
  assert.ok(def.restricciones.campos.some(c => c.nombre === 'clasificacion'));
  assert.equal(def.compromisos.campos.find(c => c.nombre === 'fecha_compromiso_registro').tipo, 'fechaHoraSoloLectura');
  assert.match(def.revisiones.titulo, /mesas laborales/i);
});
