// SST › Casos Médicos: lo que antes se llevaba en la "Matriz de casos médicos" (Excel de noviembre 2026).
// - Campos del caso: estado laboral, origen, concepto, examen post-incapacidad, adaptación del puesto
//   (Res. 1843/2025, 20 días hábiles), proceso de calificación, APT y observación administrativa.
// - Registros por caso: restricciones, compromisos (con historial de reprogramaciones), trámites de
//   calificación y revisiones (quincenal / comité mensual). Rutas en src/routes/casosmedicos.js,
//   pantalla en public/js/sst-casos-matriz.js.
// - Listas desplegables y parámetros en Config_Parametros (sst / Casos Medicos).
const ExcelJS = require('exceljs');
const pool = require('./db');
const { urlFirmaRegistrada } = require('./firmaUsuario');

const SECCION = 'Casos Medicos';
const P_DIAS_ADAPTACION = 'Días hábiles para implementar la adaptación del puesto';
const P_ROL_SST = 'Rol que firma como Líder SST en las actas de casos médicos';
const PREFIJO_LISTA = 'Lista de opciones: ';

// Opciones por defecto (las de la matriz) si la fila de Config_Parametros no existe o está vacía
const LISTAS = {
  area: ['Área', 'Administrativo, Operativo'],
  tipo_pago_nomina: ['Tipo de pago de nómina', 'DESTAJO, HH - FACTURADO, ASUME LOGYSER'],
  clasificacion_cargo_funciones: ['Clasificación cargo y funciones', 'Mismo cargo y funciones, Con modificación o reubicación, No aplica (incapacitado/ausente)'],
  estado_caso: ['Estado del caso', 'Activo, En seguimiento, En proceso de calificación, Cerrado'],
  cumplido: ['Cumplido', 'Sí, No, Parcial'],
  tipo_evento: ['Tipo de evento', 'Accidente de trabajo, Enfermedad laboral, Enfermedad común, Accidente común, Accidente de tránsito laboral, Accidente de tránsito común, Otro'],
  tipo_gestion: ['Tipo de gestión', 'Llamada, Correo, Reunión trabajador, Reunión jefe, Cita medicina laboral, Inspección puesto, APT, Gestión EPS, Gestión ARL, Gestión AFP, Verificación restricciones, Otro'],
  origen: ['Origen', 'Laboral, Común, En estudio, No definido'],
  estado_laboral: ['Estado laboral', 'Incapacitado, Activo en cargo, Reintegro con modificaciones, Reubicado temporal, Reubicado definitivo, Reconversión laboral, Ausente'],
  tipo_concepto: ['Tipo de concepto', 'Post-incapacidad, Reintegro/reincorporación, Seguimiento/control, Tratante, Recomendación externa'],
  estado_adaptacion: ['Estado de adaptación', 'Implementada, En trámite, Pendiente, No aplica'],
  proceso_calificacion: ['Proceso de calificación', 'No iniciado, En proceso, Origen calificado, PCL en trámite, PCL calificada, Controversia, Cerrado'],
  temporalidad: ['Temporalidad', 'Temporal, Permanente'],
  clasificacion_restriccion: ['Clasificación restricción', 'Restricción, Recomendación'],
  entidad: ['Entidad', 'EPS, ARL, AFP, Junta Regional, Junta Nacional, Medicina laboral, IPS, Otra'],
  estado_tramite: ['Estado del trámite', 'Radicado, En trámite, Calificada, Controversia, Cerrado'],
  origen_compromiso: ['Origen del compromiso', 'Acta de inicio, Revisión quincenal, Mesa laboral mensual, Mesa laboral extraordinaria, Gestión con jefe, Gestión EPS/ARL/AFP, Otro'],
  contraparte: ['Contraparte', 'Jefe inmediato, EPS, ARL, Medicina laboral, Talento Humano, Trabajador, Otro'],
  responsable_compromiso: ['Responsable del compromiso', 'Jefe inmediato, SST, Talento Humano, Trabajador'],
  motivo_reprogramacion: ['Motivo de reprogramación', 'Pendiente de gestión, Ajuste operativo, Nueva recomendación, Solicitud de EPS/ARL/Medicina laboral, Ausencia o incapacidad del trabajador, Otro, Ajuste del periodo de seguimiento noviembre–diciembre 2026'],
  tipo_revision: ['Tipo de revisión', 'Quincenal, Mesa laboral mensual, Mesa laboral extraordinaria'],
  tema_comite: ['Tema de la mesa laboral', 'Seguimiento general, Cierre de caso, Reubicación, Proceso de calificación, Varios'],
  si_no: [null, 'Sí, No'],
  si_no_na: [null, 'Sí, No, N.A.'],
};

const lista = s => String(s || '').split(',').map(x => x.trim()).filter(Boolean);

async function parametros() {
  try {
    const [rows] = await pool.execute("SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = 'sst' AND Seccion = ?", [SECCION]);
    return Object.fromEntries(rows.map(r => [r.Concepto, r.Parametro == null ? '' : String(r.Parametro)]));
  } catch (err) {
    console.error('[casosMedicosMatriz] No se pudieron leer los parámetros, se usan los valores por defecto:', err.message);
    return {};
  }
}

async function listas() {
  const p = await parametros();
  const res = {};
  Object.entries(LISTAS).forEach(([clave, [nombre, defecto]]) => {
    const valores = nombre ? lista(p[PREFIJO_LISTA + nombre]) : [];
    res[clave] = valores.length ? valores : lista(defecto);
  });
  return res;
}

// ── Días hábiles en Colombia (sin sábados, domingos ni festivos, Ley 51 de 1983) ──
function pascua(anio) {
  const a = anio % 19, b = Math.floor(anio / 100), c = anio % 100, d = Math.floor(b / 4), e = b % 4;
  const f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(Date.UTC(anio, mes - 1, dia));
}
const iso = d => d.toISOString().slice(0, 10);
const sumar = (d, n) => new Date(d.getTime() + n * 864e5);
const alLunes = d => { const dow = d.getUTCDay(); return dow === 1 ? d : sumar(d, (8 - dow) % 7); };

const _festivos = {};
function festivosColombia(anio) {
  if (_festivos[anio]) return _festivos[anio];
  const f = (m, d) => new Date(Date.UTC(anio, m - 1, d));
  const p = pascua(anio);
  const dias = [
    f(1, 1), f(5, 1), f(7, 20), f(8, 7), f(12, 8), f(12, 25),
    sumar(p, -3), sumar(p, -2),
    ...[f(1, 6), f(3, 19), f(6, 29), f(8, 15), f(10, 12), f(11, 1), f(11, 11)].map(alLunes),
    alLunes(sumar(p, 39)), alLunes(sumar(p, 60)), alLunes(sumar(p, 68)),
  ];
  _festivos[anio] = new Set(dias.map(iso));
  return _festivos[anio];
}

function sumarDiasHabiles(fechaISO, dias) {
  if (!fechaISO || !/^\d{4}-\d{2}-\d{2}/.test(String(fechaISO))) return null;
  let d = new Date(`${String(fechaISO).slice(0, 10)}T00:00:00Z`);
  let n = 0;
  while (n < dias) {
    d = sumar(d, 1);
    const dow = d.getUTCDay();
    if (dow !== 0 && dow !== 6 && !festivosColombia(d.getUTCFullYear()).has(iso(d))) n++;
  }
  return iso(d);
}

async function fechaLimiteAdaptacion(fechaEvaluacion) {
  if (!fechaEvaluacion) return null;
  const dias = parseInt((await parametros())[P_DIAS_ADAPTACION], 10);
  return sumarDiasHabiles(fechaEvaluacion, Number.isFinite(dias) && dias > 0 ? dias : 20);
}

// ── Campos nuevos del caso (Maestro_casosmedicos) ──
// tipo: texto | fecha | sino | lista:<clave> | textoLargo. Los recibe /api/crear y PUT /api/caso/:id.
const CAMPOS_CASO = {
  area: 'lista:area', cargo: 'texto',
  tipo_pago_nomina: 'lista:tipo_pago_nomina',
  clasificacion_cargo_funciones: 'lista:clasificacion_cargo_funciones',
  estado_caso: 'lista:estado_caso',
  origen: 'lista:origen', estado_laboral: 'lista:estado_laboral',
  fecha_inicio_incap: 'fecha', fecha_fin_incap: 'fecha',
  fecha_ultimo_concepto: 'fecha', tipo_concepto: 'lista:tipo_concepto',
  requiere_examen_postincap: 'sino', fecha_examen_postincap: 'fecha',
  adaptacion_implementada: 'sino', fecha_evaluacion_ocupacional: 'fecha', estado_adaptacion: 'lista:estado_adaptacion',
  proceso_calificacion: 'lista:proceso_calificacion',
  requiere_apt: 'sino', fecha_apt: 'fecha', apt_ubicacion: 'texto',
  observacion_administrativa: 'textoLargo',
};
const LARGO = {
  area: 30, cargo: 150, tipo_pago_nomina: 40, clasificacion_cargo_funciones: 60, estado_caso: 40,
  origen: 30, estado_laboral: 40, tipo_concepto: 40, estado_adaptacion: 40, proceso_calificacion: 30, apt_ubicacion: 500,
};

function limpiarValor(tipo, valor, largo) {
  if (valor === undefined) return undefined;
  const s = valor == null ? '' : String(valor).trim();
  if (!s) return null;
  if (tipo === 'fecha') return /^\d{4}-\d{2}-\d{2}$/.test(s.slice(0, 10)) ? s.slice(0, 10) : null;
  if (tipo === 'numero') { const n = Number(s.replace(',', '.')); return Number.isFinite(n) ? n : null; }
  if (tipo === 'sino' || tipo === 'sinona') return ['Sí', 'No', 'N.A.'].includes(s) ? s : (/^s[ií]$/i.test(s) ? 'Sí' : /^no$/i.test(s) ? 'No' : null);
  return largo ? s.slice(0, largo) : s;
}

// Valores de los campos de la matriz que vienen en el cuerpo (solo los presentes) + la fecha límite
async function camposCasoDesde(body) {
  const res = {};
  Object.entries(CAMPOS_CASO).forEach(([campo, tipo]) => {
    const v = limpiarValor(tipo.startsWith('lista') ? 'texto' : tipo, body[campo], LARGO[campo]);
    if (v !== undefined) res[campo] = v;
  });
  if (res.fecha_evaluacion_ocupacional !== undefined) res.fecha_limite_adaptacion = await fechaLimiteAdaptacion(res.fecha_evaluacion_ocupacional);
  return res;
}

// ── Registros por caso ──
// Cada campo: [etiqueta, tipo, lista?, largo?]. La pantalla arma los formularios y tablas con esta definición.
const ENTIDADES = {
  restricciones: {
    tabla: 'Maestro_cm_restricciones', titulo: 'Restricciones y recomendaciones', icono: '⛔',
    nota: 'Una fila por concepto o actualización. Registre solo la restricción funcional, nunca diagnósticos.',
    orden: 'COALESCE(fecha_inicio, fecha_concepto) DESC, id DESC',
    campos: {
      fecha_concepto: ['Fecha del concepto', 'fecha'],
      tipo_concepto: ['Tipo de concepto', 'lista', 'tipo_concepto', 40],
      clasificacion: ['Clasificación (Restricción / Recomendación)', 'lista', 'clasificacion_restriccion', 20],
      descripcion: ['Restricción / recomendación funcional (sin diagnóstico)', 'textoLargo'],
      temporalidad: ['Temporalidad (solo para restricciones)', 'lista', 'temporalidad', 20],
      fecha_inicio: ['Inicio', 'fecha'],
      fecha_fin: ['Fin (vacío si es indefinida)', 'fecha'],
      seguimiento_medico: ['¿Requiere control médico?', 'sino'],
      fecha_control_medico: ['Fecha control médico', 'fecha'],
      comunicada_jefe: ['¿Comunicada al jefe?', 'sino'],
      fecha_comunicacion: ['Fecha de comunicación', 'fecha'],
      implementada: ['¿Implementada?', 'sino'],
      fecha_implementacion: ['Fecha de implementación', 'fecha'],
      verificada_sst: ['¿Verificada por SST?', 'sino'],
      fecha_verificacion: ['Fecha de verificación', 'fecha'],
    },
    columnas: ['fecha_inicio', 'fecha_fin', 'clasificacion', 'temporalidad', 'descripcion', 'estado_vigencia', 'implementada'],
  },
  compromisos: {
    tabla: 'Maestro_cm_compromisos', titulo: 'Compromisos', icono: '🤝',
    nota: 'La fecha de registro es automática (hora Bogotá, no editable). Al reprogramar se conserva la fecha inicial.',
    orden: '(fecha_cumplimiento IS NOT NULL), COALESCE(fecha_vigente, fecha_inicial) DESC, id DESC',
    campos: {
      fecha_compromiso_registro: ['Fecha y hora de registro (Bogotá)', 'fechaHoraSoloLectura'],
      origen: ['Origen del compromiso', 'lista', 'origen_compromiso', 60],
      contraparte: ['Contraparte', 'lista', 'contraparte', 60],
      compromiso: ['Compromiso', 'textoLargo'],
      responsable: ['Responsable', 'lista', 'responsable_compromiso', 60],
      fecha_inicial: ['Fecha compromiso inicial', 'fecha'],
      fecha_cumplimiento: ['Fecha real de cumplimiento', 'fecha'],
      observaciones: ['Observaciones', 'textoLargo'],
    },
    columnas: ['compromiso', 'responsable', 'fecha_inicial', 'fecha_vigente', 'estado', 'n_reprogramaciones'],
  },
  calificacion: {
    tabla: 'Maestro_cm_calificacion', titulo: 'Calificación (origen / PCL)', icono: '⚖️',
    nota: 'Trámites de origen, PCL o controversias ante EPS, ARL, AFP o Juntas.',
    orden: 'COALESCE(fecha_radicacion, fecha_dictamen) DESC, id DESC',
    campos: {
      entidad: ['Entidad gestora', 'lista', 'entidad', 40],
      tipo_tramite: ['Tipo de trámite', 'texto', null, 200],
      fecha_radicacion: ['Fecha de radicación', 'fecha'],
      radicado: ['Radicado', 'texto', null, 60],
      estado_tramite: ['Estado del trámite', 'lista', 'estado_tramite', 40],
      fecha_ultima_respuesta: ['Fecha última respuesta', 'fecha'],
      pendiente: ['Pendiente / requerimiento', 'texto', null, 500],
      responsable: ['Responsable', 'texto', null, 200],
      fecha_proxima_gestion: ['Próxima gestión', 'fecha'],
      calificacion_origen: ['Calificación de origen', 'lista', 'origen', 30],
      fecha_origen: ['Fecha calificación de origen', 'fecha'],
      pcl_porcentaje: ['% PCL', 'numero'],
      fecha_dictamen: ['Fecha del dictamen', 'fecha'],
      instancia: ['Instancia / controversia', 'texto', null, 100],
      estado_final: ['Estado final', 'lista', 'estado_tramite', 40],
      observacion: ['Observación administrativa', 'textoLargo'],
    },
    columnas: ['entidad', 'tipo_tramite', 'estado_tramite', 'pcl_porcentaje', 'fecha_dictamen', 'fecha_proxima_gestion'],
  },
  revisiones: {
    tabla: 'Maestro_cm_revisiones', titulo: 'Revisiones y mesas laborales', icono: '🗓️',
    nota: 'Revisión quincenal (llamada a la operación), mesa laboral mensual o mesa laboral extraordinaria.',
    orden: 'fecha_revision DESC, id DESC',
    campos: {
      fecha_revision: ['Fecha', 'fecha'],
      tipo_revision: ['Tipo de revisión / mesa laboral', 'lista', 'tipo_revision', 30],
      jefe_revisado: ['Jefe inmediato revisado', 'sinona'],
      eps_revisada: ['EPS revisada', 'sinona'],
      arl_revisada: ['ARL revisada', 'sinona'],
      medicina_laboral_revisada: ['Medicina laboral revisada', 'sinona'],
      tema_comite: ['Tema de la mesa laboral', 'lista', 'tema_comite', 60],
      acuerdos: ['Acuerdos y compromisos', 'textoLargo'],
      responsable: ['Responsable', 'texto', null, 200],
      evidencia: ['Evidencia / acta', 'texto', null, 500],
      observaciones: ['Observaciones', 'textoLargo'],
    },
    columnas: ['fecha_revision', 'tipo_revision', 'tema_comite', 'acuerdos', 'responsable'],
  },
};

// Definición que usa la pantalla (sin nombres de tabla)
function definicionPantalla() {
  return Object.fromEntries(Object.entries(ENTIDADES).map(([k, e]) => [k, {
    titulo: e.titulo, icono: e.icono, nota: e.nota, columnas: e.columnas,
    campos: Object.entries(e.campos).map(([nombre, [etiqueta, tipo, listaClave]]) => ({ nombre, etiqueta, tipo, lista: listaClave || null })),
  }]));
}

function datosEntidad(entidad, body) {
  const e = ENTIDADES[entidad];
  const res = {};
  Object.entries(e.campos).forEach(([campo, [, tipo, , largo]]) => {
    const v = limpiarValor(tipo === 'lista' || tipo === 'textoLargo' ? 'texto' : tipo, body[campo], largo);
    if (v !== undefined) res[campo] = v;
  });
  return res;
}

function hoyBogota() {
  return new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 10);
}
function ahoraBogotaSQL() {
  return new Date(Date.now() - 5 * 3600e3).toISOString().slice(0, 19).replace('T', ' ');
}
// AAAA-MM-DD de una fecha de MySQL (objeto Date a medianoche de Bogotá) o de un texto
const f10 = v => {
  if (!v) return null;
  if (v instanceof Date) return isNaN(v) ? null : new Date(v.getTime() - 5 * 3600e3).toISOString().slice(0, 10);
  return String(v).slice(0, 10);
};

// Estados calculados (como las fórmulas de la matriz)
function estadoRestriccion(r, hoy = hoyBogota()) {
  const fin = f10(r.fecha_fin);
  if (!fin) return 'SIN FECHA FIN';
  if (fin < hoy) return 'VENCIDA';
  const dias = (new Date(fin) - new Date(hoy)) / 864e5;
  return dias <= 15 ? 'POR VENCER' : 'VIGENTE';
}
function estadoCompromiso(c, hoy = hoyBogota()) {
  if (c.fecha_cumplimiento) {
    const ini = f10(c.fecha_inicial);
    return !ini || f10(c.fecha_cumplimiento) <= ini ? 'Cumplido' : 'Cumplido (extemporáneo)';
  }
  const vig = f10(c.fecha_vigente || c.fecha_inicial);
  if (!vig) return 'Sin fecha';
  return vig < hoy ? 'Vencido' : 'Pendiente';
}

// Todos los registros de un caso, con sus estados calculados
async function registrosCaso(idcaso) {
  const res = {};
  for (const [k, e] of Object.entries(ENTIDADES)) {
    const [rows] = await pool.query(
      `SELECT x.*, u.Nombre AS usuario_nombre FROM ${e.tabla} x LEFT JOIN Maestro_Usuarios u ON u.ID = x.usuario
       WHERE x.idcaso = ? AND x.deleted_at IS NULL ORDER BY ${e.orden}`, [idcaso]);
    res[k] = rows;
  }
  const hoy = hoyBogota();
  res.restricciones.forEach(r => { r.estado_vigencia = estadoRestriccion(r, hoy); });
  if (res.compromisos.length) {
    const [rep] = await pool.query(
      `SELECT r.*, u.Nombre AS usuario_nombre FROM Maestro_cm_reprogramaciones r LEFT JOIN Maestro_Usuarios u ON u.ID = r.usuario
       WHERE r.idcompromiso IN (?) ORDER BY r.id`, [res.compromisos.map(c => c.id)]);
    res.compromisos.forEach(c => {
      c.reprogramaciones = rep.filter(r => r.idcompromiso === c.id);
      c.n_reprogramaciones = c.reprogramaciones.length;
      c.estado = estadoCompromiso(c, hoy);
    });
  }
  return res;
}

async function guardarRegistro(entidad, idcaso, idRegistro, body, usuario) {
  const e = ENTIDADES[entidad];
  const datos = datosEntidad(entidad, body);
  if (entidad === 'compromisos') {
    if (!idRegistro) {
      datos.fecha_compromiso_registro = ahoraBogotaSQL();
      datos.fecha_vigente = datos.fecha_inicial || null;
    } else {
      // Fecha de registro nunca se edita; con reprogramaciones la fecha inicial tampoco cambia
      delete datos.fecha_compromiso_registro;
      const [[n]] = await pool.query('SELECT COUNT(*) n FROM Maestro_cm_reprogramaciones WHERE idcompromiso = ?', [idRegistro]);
      if (n.n) delete datos.fecha_inicial;
      else if (datos.fecha_inicial !== undefined) datos.fecha_vigente = datos.fecha_inicial;
    }
  }
  if (entidad === 'restricciones') {
    if (normTxt(datos.clasificacion).startsWith('recomend')) {
      datos.temporalidad = null;
    }
    if (datos.fecha_inicio && datos.fecha_fin && datos.fecha_fin < datos.fecha_inicio) {
      throw Object.assign(new Error('La fecha fin de la restricción no puede ser anterior a la de inicio'), { status: 400 });
    }
  }
  if (idRegistro) {
    datos.fecha_actualizacion = new Date();
    const [r] = await pool.query(`UPDATE ${e.tabla} SET ? WHERE id = ? AND idcaso = ? AND deleted_at IS NULL`, [datos, idRegistro, idcaso]);
    if (!r.affectedRows) throw Object.assign(new Error('Registro no encontrado'), { status: 404 });
    return Number(idRegistro);
  }
  const [r] = await pool.query(`INSERT INTO ${e.tabla} SET ?`, [{ ...datos, idcaso, usuario: usuario || null }]);
  return r.insertId;
}

async function reprogramarCompromiso(idCompromiso, { fecha_nueva, motivo, autorizado_por, observaciones }, usuario) {
  const nueva = limpiarValor('fecha', fecha_nueva);
  if (!nueva) throw Object.assign(new Error('La nueva fecha es obligatoria'), { status: 400 });
  const [[c]] = await pool.query('SELECT id, idcaso, fecha_vigente, fecha_inicial, fecha_cumplimiento FROM Maestro_cm_compromisos WHERE id = ? AND deleted_at IS NULL', [idCompromiso]);
  if (!c) throw Object.assign(new Error('Compromiso no encontrado'), { status: 404 });
  if (c.fecha_cumplimiento) throw Object.assign(new Error('El compromiso ya está cumplido'), { status: 400 });
  await pool.query('INSERT INTO Maestro_cm_reprogramaciones SET ?', [{
    idcompromiso: c.id, fecha_anterior: c.fecha_vigente || c.fecha_inicial || null, fecha_nueva: nueva,
    motivo: limpiarValor('texto', motivo, 100), autorizado_por: limpiarValor('texto', autorizado_por, 200),
    observaciones: limpiarValor('texto', observaciones), usuario: usuario || null,
  }]);
  await pool.query('UPDATE Maestro_cm_compromisos SET fecha_vigente = ?, fecha_actualizacion = NOW() WHERE id = ?', [nueva, c.id]);
  return c.idcaso;
}

// Quien firma como Líder SST en las actas: primer usuario del rol configurado, con su firma registrada
async function firmanteSstActas() {
  const rol = String((await parametros())[P_ROL_SST] ?? 'LiderSst').trim();
  if (!rol) return { nombre: '', cargo: '', urlFirma: null };
  const [[u]] = await pool.execute('SELECT ID, Nombre, Colaborador, Cargo FROM Maestro_Usuarios WHERE Rol = ? ORDER BY ID LIMIT 1', [rol]);
  if (!u) return { nombre: '', cargo: '', urlFirma: null };
  const nombreColaborador = String(u.Colaborador || '').split(' ** ')[1];
  return {
    nombre: (nombreColaborador || u.Nombre || '').trim(),
    cargo: u.Cargo || 'Líder SST',
    urlFirma: await urlFirmaRegistrada(u.ID),
  };
}

// ── Motor de alertas, tablero e exportación Excel (SST-F-054, versión 18/12/2026) ──
const ESTADOS_LABORALES_ACTIVOS = new Set([
  'activo en cargo', 'reintegro con modificaciones', 'reubicado temporal', 'reubicado definitivo', 'reconversión laboral', 'reconversion laboral',
]);

function sumarDiasCal(fechaISO, dias) {
  if (!fechaISO) return null;
  const d = new Date(`${fechaISO}T00:00:00Z`);
  if (isNaN(d)) return null;
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

function diffDias(aISO, bISO) {
  if (!aISO || !bISO) return null;
  return Math.round((new Date(`${aISO}T00:00:00Z`) - new Date(`${bISO}T00:00:00Z`)) / 864e5);
}

function normTxt(v) {
  return String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

function evaluarCasoMatriz(c, { ultRevQuincenal = null, ultComiteMensual = null, compromisos = [], hoy = hoyBogota() } = {}) {
  const estadoCaso = c.estado_caso || (Number(c.estado_general_id) === 2 ? 'Cerrado' : 'Activo');
  const esCerrado = normTxt(estadoCaso) === 'cerrado' || Number(c.estado_general_id) === 2;
  const fFinIncap = f10(c.fecha_fin_incap);
  const fIniRest = f10(c.fecha_inicio);
  const fFinRest = f10(c.fecha_fin);
  const fProxGest = f10(c.fecha_compromiso);
  const fLimAdapt = f10(c.fecha_limite_adaptacion);
  const diasIncap = Number(c.dias_incapacidad || 0);
  const adaptOk = normTxt(c.adaptacion_implementada) === 'si';

  // Prioridad idéntica a BASE_CASOS!AF del Excel SST-F-054
  let alertaAutomatica = 'AL DÍA';
  if (esCerrado) alertaAutomatica = 'CASO CERRADO';
  else if (fFinIncap && fFinIncap < hoy) alertaAutomatica = 'INCAPACIDAD FINALIZADA - VALIDAR RETORNO';
  else if (diasIncap >= 180) alertaAutomatica = 'REVISAR RUTA ≥180 DÍAS';
  else if (fFinRest && fFinRest < hoy) alertaAutomatica = 'RESTRICCIÓN VENCIDA';
  else if (fFinRest && diffDias(fFinRest, hoy) <= 15) alertaAutomatica = 'RESTRICCIÓN POR VENCER';
  else if (fProxGest && fProxGest < hoy) alertaAutomatica = 'SEGUIMIENTO VENCIDO';
  else if (fProxGest && diffDias(fProxGest, hoy) <= 7) alertaAutomatica = 'SEGUIMIENTO PRÓXIMO';
  else if (fLimAdapt && fLimAdapt < hoy && !adaptOk) alertaAutomatica = 'ADAPTACIÓN FUERA DE PLAZO';

  // Seguimiento quincenal y comité mensual (BASE_CASOS!AL..AO, AR)
  const estLabNorm = normTxt(c.estado_laboral);
  const aplicaQuincenal = !esCerrado && ESTADOS_LABORALES_ACTIVOS.has(estLabNorm) && !!fIniRest && (!fFinRest || fFinRest >= hoy);
  const actaIniFecha = f10(c.fecha_firma_apertura) || f10(c.acta_inicio_ext_fecha);
  const actaIniUrl = c.url_acta_apertura || c.acta_inicio_ext_ubicacion || null;
  const actaCierreFecha = f10(c.fecha_firma_cierre) || f10(c.acta_cierre_ext_fecha);
  const actaCierreUrl = c.url_acta_cierre || c.acta_cierre_ext_ubicacion || null;

  const proxQuincenal = aplicaQuincenal
    ? (ultRevQuincenal ? sumarDiasCal(ultRevQuincenal, 15) : (actaIniFecha ? sumarDiasCal(actaIniFecha, 15) : null))
    : null;

  let alertaRevision = 'AL DÍA';
  if (esCerrado) alertaRevision = 'AL DÍA';
  else if (aplicaQuincenal && !proxQuincenal) alertaRevision = 'SIN REVISIÓN QUINCENAL REGISTRADA';
  else if (aplicaQuincenal && proxQuincenal < hoy) alertaRevision = 'REVISIÓN QUINCENAL VENCIDA';
  else if (!ultComiteMensual || diffDias(hoy, ultComiteMensual) > 31) alertaRevision = 'MESA LABORAL MENSUAL PENDIENTE';
  else if (aplicaQuincenal && diffDias(proxQuincenal, hoy) <= 3) alertaRevision = 'REVISIÓN QUINCENAL PRÓXIMA';

  // Estado de actas (BASE_CASOS!AQ)
  let estadoActas = 'OK';
  if (!actaIniFecha && !actaIniUrl) estadoActas = 'FALTA ACTA DE INICIO';
  else if (!actaIniUrl) estadoActas = 'ACTA DE INICIO SIN ENLACE';
  else if (esCerrado && !actaCierreFecha && !actaCierreUrl) estadoActas = 'FALTA ACTA DE CIERRE';
  else if (esCerrado && !actaCierreUrl) estadoActas = 'ACTA DE CIERRE SIN ENLACE';

  // Compromisos del caso
  let compTotal = compromisos.length, compCumplidos = 0, compExigibles = 0, compExigCumplidos = 0, compVencidos = 0, compOportunos = 0, compReprog = 0;
  compromisos.forEach(x => {
    const fIni = f10(x.fecha_inicial);
    const fVig = f10(x.fecha_vigente || x.fecha_inicial);
    const fCump = f10(x.fecha_cumplimiento);
    const exigible = !!fVig && fVig < hoy;
    if (exigible) compExigibles++;
    if (fCump) {
      compCumplidos++;
      if (exigible) compExigCumplidos++;
      if (!fIni || fCump <= fIni) compOportunos++;
    } else if (exigible) {
      compVencidos++;
    }
    if (Number(x.n_reprogramaciones || 0) > 0) compReprog++;
  });

  // Clasificación cargo y funciones (con fallback desde estado_laboral si está vacía)
  let clasifCargo = c.clasificacion_cargo_funciones || '';
  if (!clasifCargo && c.estado_laboral) {
    if (estLabNorm === 'activo en cargo') clasifCargo = 'Mismo cargo y funciones';
    else if (['reintegro con modificaciones', 'reubicado temporal', 'reubicado definitivo', 'reconversión laboral', 'reconversion laboral'].includes(estLabNorm)) {
      clasifCargo = 'Con modificación o reubicación';
    } else if (['incapacitado', 'ausente'].includes(estLabNorm)) {
      clasifCargo = 'No aplica (incapacitado/ausente)';
    }
  }

  return {
    estado_caso: estadoCaso,
    es_cerrado: esCerrado,
    alerta_automatica: alertaAutomatica,
    aplica_seguimiento_quincenal: aplicaQuincenal ? 'Sí' : 'No',
    ultima_revision_quincenal: ultRevQuincenal,
    proxima_revision_quincenal: proxQuincenal,
    ultimo_comite_mensual: ultComiteMensual,
    alerta_revision: alertaRevision,
    acta_inicio_fecha: actaIniFecha,
    acta_inicio_url: actaIniUrl,
    acta_cierre_fecha: actaCierreFecha,
    acta_cierre_url: actaCierreUrl,
    estado_actas: estadoActas,
    clasificacion_cargo_funciones: clasifCargo || null,
    compromisos_total: compTotal,
    compromisos_cumplidos: compCumplidos,
    compromisos_exigibles: compExigibles,
    compromisos_exigibles_cumplidos: compExigCumplidos,
    compromisos_vencidos: compVencidos,
    compromisos_oportunos: compOportunos,
    compromisos_reprogramados: compReprog,
  };
}

async function cargarCasosConMetricas(acceso, filtros = {}) {
  const conds = ['cm.deleted_at IS NULL'];
  const params = [];
  if (acceso && !acceso.sinFiltro) {
    if (!acceso.operacionesFiltro || !acceso.operacionesFiltro.length) return [];
    const ph = acceso.operacionesFiltro.map(() => '?').join(',');
    conds.push(`COALESCE(cm.operacion, v.Operación, s.Operación) IN (${ph})`);
    params.push(...acceso.operacionesFiltro);
  }
  if (filtros.regional) {
    conds.push('COALESCE(v.Regional, cm.regional_id) = ?');
    params.push(filtros.regional);
  }
  if (filtros.operacion) {
    conds.push('COALESCE(cm.operacion, v.Operación, s.Operación) = ?');
    params.push(filtros.operacion);
  }

  const [casos] = await pool.execute(`
    SELECT cm.*,
      COALESCE(v.Trabajador, s.Trabajador, cm.identificacion) AS nombre_trabajador,
      COALESCE(cm.cargo, v.Cargo, '—') AS cargo_mostrar,
      COALESCE(v.Regional, cm.regional_id, 'Sin regional') AS regional_mostrar,
      COALESCE(cm.operacion, v.Operación, s.Operación, 'Sin operación') AS operacion_mostrar,
      te.nombre AS tipo_evento_nombre,
      diag.Descripción AS diagnostico_desc
    FROM Maestro_casosmedicos cm
    LEFT JOIN (
      SELECT Identificación, Trabajador, Cargo, Regional, \`Operación\`,
             ROW_NUMBER() OVER(PARTITION BY Identificación ORDER BY \`Fecha de Ingreso\` DESC) rn
      FROM \`Maestro_Vinculación\`
    ) v ON cm.identificacion = v.Identificación AND v.rn = 1
    LEFT JOIN \`Maestro_Segmentación\` s ON cm.identificacion = s.Identificación
    LEFT JOIN Config_Tipo_Evento te ON cm.tipo_evento_id = te.id
    LEFT JOIN Config_Diagnostico diag ON cm.diagnostico = diag.Cod
    WHERE ${conds.join(' AND ')}
    ORDER BY cm.codigo_caso ASC, cm.id ASC
  `, params);

  if (!casos.length) return [];
  const ids = casos.map(c => c.id);
  const [revs] = await pool.query(
    `SELECT idcaso, tipo_revision, MAX(fecha_revision) AS ultima
     FROM Maestro_cm_revisiones WHERE idcaso IN (?) AND deleted_at IS NULL
     GROUP BY idcaso, tipo_revision`, [ids]);
  const [comps] = await pool.query(
    `SELECT c.id, c.idcaso, c.fecha_inicial, c.fecha_vigente, c.fecha_cumplimiento,
            (SELECT COUNT(*) FROM Maestro_cm_reprogramaciones r WHERE r.idcompromiso = c.id) AS n_reprogramaciones
     FROM Maestro_cm_compromisos c WHERE c.idcaso IN (?) AND c.deleted_at IS NULL`, [ids]);

  const revMap = {};
  revs.forEach(r => {
    if (!revMap[r.idcaso]) revMap[r.idcaso] = {};
    const t = normTxt(r.tipo_revision);
    if (t.includes('quincenal')) revMap[r.idcaso].quincenal = f10(r.ultima);
    else if (t.includes('mensual') || t.includes('comite')) revMap[r.idcaso].mensual = f10(r.ultima);
  });
  const compMap = {};
  comps.forEach(x => {
    if (!compMap[x.idcaso]) compMap[x.idcaso] = [];
    compMap[x.idcaso].push(x);
  });

  const hoy = hoyBogota();
  return casos.map(c => ({
    ...c,
    _eval: evaluarCasoMatriz(c, {
      ultRevQuincenal: (revMap[c.id] || {}).quincenal || null,
      ultComiteMensual: (revMap[c.id] || {}).mensual || null,
      compromisos: compMap[c.id] || [],
      hoy,
    }),
  }));
}

async function resumenTablero(acceso, filtros = {}) {
  const casos = await cargarCasosConMetricas(acceso, filtros);
  const activos = casos.filter(c => !c._eval.es_cerrado);
  const cerrados = casos.filter(c => c._eval.es_cerrado);

  const kpis = {
    total_casos: casos.length,
    casos_activos: activos.length,
    casos_cerrados: cerrados.length,
    seguimiento_quincenal: activos.filter(c => c._eval.aplica_seguimiento_quincenal === 'Sí').length,
    en_proceso_calificacion: activos.filter(c => normTxt(c._eval.estado_caso).includes('calificacion') || normTxt(c.proceso_calificacion).includes('proceso') || normTxt(c.proceso_calificacion).includes('tramite')).length,
    calificados: casos.filter(c => ['origen calificado', 'pcl calificada'].includes(normTxt(c.proceso_calificacion))).length,
    reubicados: activos.filter(c => normTxt(c.estado_laboral).includes('reubicado')).length,
    incap_180: activos.filter(c => Number(c.dias_incapacidad || 0) >= 180).length,
    restricciones_vencidas: activos.filter(c => c._eval.alerta_automatica === 'RESTRICCIÓN VENCIDA').length,
    restricciones_por_vencer: activos.filter(c => c._eval.alerta_automatica === 'RESTRICCIÓN POR VENCER').length,
    seguimientos_vencidos: activos.filter(c => c._eval.alerta_automatica === 'SEGUIMIENTO VENCIDO').length,
    adaptaciones_fuera_plazo: activos.filter(c => c._eval.alerta_automatica === 'ADAPTACIÓN FUERA DE PLAZO').length,
    revisiones_pendientes: activos.filter(c => c._eval.alerta_revision !== 'AL DÍA').length,
    sin_acta_inicio: activos.filter(c => c._eval.estado_actas.includes('INICIO')).length,
    cerrados_sin_acta_cierre: cerrados.filter(c => c._eval.estado_actas.includes('CIERRE')).length,
    mismo_cargo: activos.filter(c => normTxt(c._eval.clasificacion_cargo_funciones).includes('mismo cargo')).length,
    modif_reubic: activos.filter(c => normTxt(c._eval.clasificacion_cargo_funciones).includes('modificacion')).length,
    comp_total: 0, comp_cumplidos: 0, comp_exigibles: 0, comp_exig_cumplidos: 0,
    comp_vencidos: 0, comp_oportunos: 0, comp_reprogramados: 0,
  };

  activos.forEach(c => {
    const e = c._eval;
    kpis.comp_total += e.compromisos_total;
    kpis.comp_cumplidos += e.compromisos_cumplidos;
    kpis.comp_exigibles += e.compromisos_exigibles;
    kpis.comp_exig_cumplidos += e.compromisos_exigibles_cumplidos;
    kpis.comp_vencidos += e.compromisos_vencidos;
    kpis.comp_oportunos += e.compromisos_oportunos;
    kpis.comp_reprogramados += e.compromisos_reprogramados;
  });

  const baseContinuidad = kpis.mismo_cargo + kpis.modif_reubic;
  kpis.pct_mismo_cargo = baseContinuidad ? Math.round((kpis.mismo_cargo / baseContinuidad) * 1000) / 10 : null;
  kpis.pct_modif_reubic = baseContinuidad ? Math.round((kpis.modif_reubic / baseContinuidad) * 1000) / 10 : null;
  kpis.pct_cumplimiento_compromisos = kpis.comp_exigibles ? Math.round((kpis.comp_exig_cumplidos / kpis.comp_exigibles) * 1000) / 10 : null;
  kpis.pct_cumplimiento_oportuno = kpis.comp_cumplidos ? Math.round((kpis.comp_oportunos / kpis.comp_cumplidos) * 1000) / 10 : null;

  // Agrupación por Regional y por Operación
  const agrupar = (claveFn, extraFn) => {
    const map = {};
    casos.forEach(c => {
      const k = claveFn(c) || 'Sin asignar';
      if (!map[k]) {
        map[k] = {
          nombre: k, ...(extraFn ? extraFn(c) : {}),
          total: 0, activos: 0, cerrados: 0, seg_quincenal: 0,
          mismo_cargo: 0, modif_reubic: 0, comp_exigibles: 0, comp_exig_cumplidos: 0, comp_vencidos: 0,
        };
      }
      const g = map[k];
      const e = c._eval;
      g.total++;
      if (e.es_cerrado) g.cerrados++;
      else {
        g.activos++;
        if (e.aplica_seguimiento_quincenal === 'Sí') g.seg_quincenal++;
        if (normTxt(e.clasificacion_cargo_funciones).includes('mismo cargo')) g.mismo_cargo++;
        if (normTxt(e.clasificacion_cargo_funciones).includes('modificacion')) g.modif_reubic++;
        g.comp_exigibles += e.compromisos_exigibles;
        g.comp_exig_cumplidos += e.compromisos_exigibles_cumplidos;
        g.comp_vencidos += e.compromisos_vencidos;
      }
    });
    return Object.values(map).map(g => {
      const bc = g.mismo_cargo + g.modif_reubic;
      return {
        ...g,
        pct_activos: kpis.casos_activos ? Math.round((g.activos / kpis.casos_activos) * 1000) / 10 : 0,
        pct_mismo_cargo: bc ? Math.round((g.mismo_cargo / bc) * 1000) / 10 : null,
        pct_cumplimiento: g.comp_exigibles ? Math.round((g.comp_exig_cumplidos / g.comp_exigibles) * 1000) / 10 : null,
      };
    }).sort((a, b) => b.activos - a.activos || b.total - a.total);
  };

  const por_regional = agrupar(c => c.regional_mostrar);
  const por_operacion = agrupar(c => c.operacion_mostrar, c => ({ regional: c.regional_mostrar }));

  const alertas = casos.map(c => ({
    id: c.id,
    codigo_caso: c.codigo_caso || `CM-${String(c.id).padStart(4, '0')}`,
    identificacion: c.identificacion,
    trabajador: String(c.nombre_trabajador || c.identificacion).split(' ** ').pop(),
    regional: c.regional_mostrar,
    operacion: c.operacion_mostrar,
    responsable_sst: c.responsable_sst || '—',
    estado_caso: c._eval.estado_caso,
    estado_laboral: c.estado_laboral || '—',
    dias_incapacidad: Number(c.dias_incapacidad || 0),
    fecha_fin_restriccion: f10(c.fecha_fin),
    fecha_proxima_gestion: f10(c.fecha_compromiso),
    alerta_automatica: c._eval.alerta_automatica,
    aplica_seguimiento_quincenal: c._eval.aplica_seguimiento_quincenal,
    proxima_revision_quincenal: c._eval.proxima_revision_quincenal,
    alerta_revision: c._eval.alerta_revision,
    estado_actas: c._eval.estado_actas,
    acta_inicio_fecha: c._eval.acta_inicio_fecha,
    acta_inicio_url: c._eval.acta_inicio_url,
    acta_cierre_fecha: c._eval.acta_cierre_fecha,
    acta_cierre_url: c._eval.acta_cierre_url,
    compromisos_total: c._eval.compromisos_total,
    compromisos_vencidos: c._eval.compromisos_vencidos,
    compromisos_cumplidos: c._eval.compromisos_cumplidos,
  }));

  return { kpis, por_regional, por_operacion, alertas };
}

async function generarExcelMatriz(acceso, filtros = {}) {
  const { kpis, por_regional, por_operacion, alertas } = await resumenTablero(acceso, filtros);
  const casos = await cargarCasosConMetricas(acceso, filtros);
  const ids = casos.map(c => c.id);
  const wb = new ExcelJS.Workbook();
  wb.creator = 'LogyApp - SST';
  wb.created = new Date();

  const estilizarEncabezado = (ws, rowNum = 1) => {
    const r = ws.getRow(rowNum);
    r.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1B2A5E' } };
    r.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    r.height = 24;
    ws.views = [{ state: 'frozen', ySplit: rowNum }];
  };

  // 1. DASHBOARD
  const wsDash = wb.addWorksheet('DASHBOARD');
  wsDash.addRow(['MATRIZ DE SEGUIMIENTO A CASOS MÉDICOS (SST-F-054) — RESUMEN']);
  wsDash.getRow(1).font = { bold: true, size: 13, color: { argb: 'FF1B2A5E' } };
  wsDash.addRow(['Generado:', hoyBogota(), 'Total histórico:', kpis.total_casos, 'Activos:', kpis.casos_activos, 'Cerrados:', kpis.casos_cerrados]);
  wsDash.addRow([]);
  wsDash.addRow(['INDICADOR', 'VALOR']);
  estilizarEncabezado(wsDash, 4);
  [
    ['Casos activos', kpis.casos_activos],
    ['Casos cerrados', kpis.casos_cerrados],
    ['Seguimiento quincenal activo', kpis.seguimiento_quincenal],
    ['Incapacidades ≥180 días', kpis.incap_180],
    ['Restricciones vencidas', kpis.restricciones_vencidas],
    ['Restricciones por vencer (≤15 días)', kpis.restricciones_por_vencer],
    ['Seguimientos vencidos', kpis.seguimientos_vencidos],
    ['Adaptaciones fuera de plazo (20 DH)', kpis.adaptaciones_fuera_plazo],
    ['Revisiones / mesas laborales pendientes', kpis.revisiones_pendientes],
    ['Casos activos sin acta de inicio', kpis.sin_acta_inicio],
    ['Casos cerrados sin acta de cierre', kpis.cerrados_sin_acta_cierre],
    ['Compromisos vencidos', kpis.comp_vencidos],
    ['% Cumplimiento compromisos exigibles', kpis.pct_cumplimiento_compromisos != null ? `${kpis.pct_cumplimiento_compromisos}%` : 'N/A'],
    ['% Mismo cargo y funciones', kpis.pct_mismo_cargo != null ? `${kpis.pct_mismo_cargo}%` : 'N/A'],
  ].forEach(r => wsDash.addRow(r));
  wsDash.addRow([]);
  const regStart = wsDash.rowCount + 1;
  wsDash.addRow(['REGIONAL', 'TOTAL', 'ACTIVOS', 'CERRADOS', 'SEG. QUINCENAL', 'MISMO CARGO', 'MODIF./REUBIC.', '% MISMO CARGO', 'COMP. VENCIDOS']);
  estilizarEncabezado(wsDash, regStart);
  por_regional.forEach(r => wsDash.addRow([r.nombre, r.total, r.activos, r.cerrados, r.seg_quincenal, r.mismo_cargo, r.modif_reubic, r.pct_mismo_cargo != null ? `${r.pct_mismo_cargo}%` : 'N/A', r.comp_vencidos]));
  wsDash.addRow([]);
  const opStart = wsDash.rowCount + 1;
  wsDash.addRow(['OPERACIÓN', 'REGIONAL', 'TOTAL', 'ACTIVOS', 'CERRADOS', 'SEG. QUINCENAL', 'MISMO CARGO', 'MODIF./REUBIC.']);
  estilizarEncabezado(wsDash, opStart);
  por_operacion.forEach(o => wsDash.addRow([o.nombre, o.regional, o.total, o.activos, o.cerrados, o.seg_quincenal, o.mismo_cargo, o.modif_reubic]));
  wsDash.columns.forEach(col => { col.width = 24; });

  // 2. BASE_CASOS
  const wsBase = wb.addWorksheet('BASE_CASOS');
  wsBase.addRow([
    'ID_CASO', 'CEDULA', 'TRABAJADOR', 'REGIONAL', 'OPERACION', 'AREA', 'TIPO_PAGO_NOMINA', 'CARGO',
    'JEFE_INMEDIATO', 'RESPONSABLE_SST', 'TIPO_EVENTO', 'ORIGEN', 'FECHA_INICIO_INCAP', 'FECHA_FIN_INCAP',
    'DIAS_INCAP', 'FECHA_ULTIMO_CONCEPTO', 'TIPO_CONCEPTO', 'FECHA_INICIO_RESTRICCION', 'FECHA_FIN_RESTRICCION',
    'ESTADO_CASO', 'ESTADO_LABORAL', 'CLASIFICACION_CARGO_FUNCIONES', 'REQ_EXAMEN_POSTINCAP', 'FECHA_EXAMEN_POSTINCAP',
    'ADAPTACION_IMPLEMENTADA', 'FECHA_EVAL_OCUPACIONAL', 'FECHA_LIMITE_20DH', 'ESTADO_ADAPTACION',
    'PROCESO_CALIFICACION', 'PROXIMA_GESTION', 'ULTIMA_GESTION', 'ALERTA_AUTOMATICA', 'OBSERVACION_ADMIN',
    'ACTA_INICIO_FECHA', 'ACTA_CIERRE_FECHA', 'ESTADO_ACTAS', 'APLICA_SEG_QUINCENAL', 'ULT_REV_QUINCENAL',
    'PROX_REV_QUINCENAL', 'ULT_MESA_LABORAL_MENSUAL', 'ALERTA_REVISION', 'COMPROMISOS_VENCIDOS',
    'REQUIERE_APT', 'FECHA_APT', 'APT_UBICACION',
  ]);
  estilizarEncabezado(wsBase, 1);
  casos.forEach(c => {
    const e = c._eval;
    wsBase.addRow([
      c.codigo_caso || `CM-${String(c.id).padStart(4, '0')}`, c.identificacion,
      String(c.nombre_trabajador || '').split(' ** ').pop(), c.regional_mostrar, c.operacion_mostrar,
      c.area || '', c.tipo_pago_nomina || '', c.cargo_mostrar || '', c.responsable_operacion || '',
      c.responsable_sst || '', c.tipo_evento_nombre || '', c.origen || '', f10(c.fecha_inicio_incap) || '',
      f10(c.fecha_fin_incap) || '', Number(c.dias_incapacidad || 0), f10(c.fecha_ultimo_concepto) || '',
      c.tipo_concepto || '', f10(c.fecha_inicio) || '', f10(c.fecha_fin) || '', e.estado_caso,
      c.estado_laboral || '', e.clasificacion_cargo_funciones || '', c.requiere_examen_postincap || '',
      f10(c.fecha_examen_postincap) || '', c.adaptacion_implementada || '', f10(c.fecha_evaluacion_ocupacional) || '',
      f10(c.fecha_limite_adaptacion) || '', c.estado_adaptacion || '', c.proceso_calificacion || '',
      f10(c.fecha_compromiso) || '', f10(c.ultimo_seguimiento) || '', e.alerta_automatica,
      c.observacion_administrativa || '', e.acta_inicio_fecha || '', e.acta_cierre_fecha || '',
      e.estado_actas, e.aplica_seguimiento_quincenal, e.ultima_revision_quincenal || '',
      e.proxima_revision_quincenal || '', e.ultimo_comite_mensual || '', e.alerta_revision,
      e.compromisos_vencidos, c.requiere_apt || '', f10(c.fecha_apt) || '', c.apt_ubicacion || '',
    ]);
  });
  wsBase.columns.forEach(col => { col.width = 20; });

  // 3. ALERTAS y 4. ACTAS_SST
  const wsAl = wb.addWorksheet('ALERTAS');
  wsAl.addRow(['ID_CASO', 'TRABAJADOR', 'REGIONAL', 'OPERACION', 'RESPONSABLE_SST', 'ESTADO_CASO', 'ALERTA_AUTOMATICA', 'ALERTA_REVISION', 'ESTADO_ACTAS', 'DIAS_INCAP', 'COMPROMISOS_VENCIDOS']);
  estilizarEncabezado(wsAl, 1);
  alertas.filter(a => a.estado_caso !== 'Cerrado').forEach(a => {
    wsAl.addRow([a.codigo_caso, a.trabajador, a.regional, a.operacion, a.responsable_sst, a.estado_caso, a.alerta_automatica, a.alerta_revision, a.estado_actas, a.dias_incapacidad, a.compromisos_vencidos]);
  });
  wsAl.columns.forEach(col => { col.width = 22; });

  if (ids.length) {
    const codeById = Object.fromEntries(casos.map(c => [c.id, { cod: c.codigo_caso || `CM-${String(c.id).padStart(4, '0')}`, nom: String(c.nombre_trabajador || '').split(' ** ').pop() }]));
    const [segs] = await pool.query(`SELECT b.*, COALESCE(tc.tipo, b.tipo_contacto) AS tipo_nom FROM Maestro_bitacora_cmedicos b LEFT JOIN Config_Tipo_Contacto tc ON tc.id = CAST(b.tipo_contacto AS UNSIGNED) WHERE b.idcaso IN (?) ORDER BY b.idcaso, b.fecha_seguimiento`, [ids]);
    const wsSeg = wb.addWorksheet('SEGUIMIENTOS');
    wsSeg.addRow(['ID_CASO', 'TRABAJADOR', 'FECHA_GESTION', 'TIPO_GESTION', 'GESTION_REALIZADA', 'RESPONSABLE', 'COMPROMISO', 'RESPONSABLE_COMPROMISO', 'FECHA_COMPROMISO', 'CUMPLIDO', 'FECHA_CUMPLIMIENTO', 'PROXIMA_GESTION']);
    estilizarEncabezado(wsSeg, 1);
    segs.forEach(s => { const m = codeById[s.idcaso] || {}; wsSeg.addRow([m.cod, m.nom, f10(s.fecha_seguimiento) || '', s.tipo_nom || '', s.seguimiento_objetivo || '', s.responsable || '', s.compromiso_accion || '', s.responsable_compromiso || '', f10(s.fecha_compromiso) || '', s.cumplido || '', f10(s.fecha_cumplimiento) || '', f10(s.proxima_gestion) || '']); });
    wsSeg.columns.forEach(col => { col.width = 22; });

    const [rests] = await pool.query('SELECT * FROM Maestro_cm_restricciones WHERE idcaso IN (?) AND deleted_at IS NULL ORDER BY idcaso, fecha_inicio', [ids]);
    const wsRes = wb.addWorksheet('RESTRICCIONES');
    wsRes.addRow(['ID_CASO', 'TRABAJADOR', 'FECHA_CONCEPTO', 'TIPO_CONCEPTO', 'CLASIFICACION', 'RESTRICCION_FUNCIONAL', 'TEMPORALIDAD', 'FECHA_INICIO', 'FECHA_FIN', 'ESTADO_VIGENCIA', 'COMUNICADA_JEFE', 'IMPLEMENTADA', 'VERIFICADA_SST']);
    estilizarEncabezado(wsRes, 1);
    rests.forEach(r => { const m = codeById[r.idcaso] || {}; wsRes.addRow([m.cod, m.nom, f10(r.fecha_concepto) || '', r.tipo_concepto || '', r.clasificacion || '', r.descripcion || '', r.temporalidad || '', f10(r.fecha_inicio) || '', f10(r.fecha_fin) || '', estadoRestriccion(r), r.comunicada_jefe || '', r.implementada || '', r.verificada_sst || '']); });
    wsRes.columns.forEach(col => { col.width = 22; });

    const [comps] = await pool.query('SELECT * FROM Maestro_cm_compromisos WHERE idcaso IN (?) AND deleted_at IS NULL ORDER BY idcaso, fecha_inicial', [ids]);
    const wsComp = wb.addWorksheet('COMPROMISOS');
    wsComp.addRow(['ID_CASO', 'TRABAJADOR', 'FECHA_REGISTRO', 'ORIGEN', 'CONTRAPARTE', 'COMPROMISO', 'RESPONSABLE', 'FECHA_INICIAL', 'FECHA_VIGENTE', 'FECHA_CUMPLIMIENTO', 'ESTADO', 'OBSERVACIONES']);
    estilizarEncabezado(wsComp, 1);
    comps.forEach(x => { const m = codeById[x.idcaso] || {}; wsComp.addRow([m.cod, m.nom, f10(x.fecha_compromiso_registro) || '', x.origen || '', x.contraparte || '', x.compromiso || '', x.responsable || '', f10(x.fecha_inicial) || '', f10(x.fecha_vigente) || '', f10(x.fecha_cumplimiento) || '', estadoCompromiso(x), x.observaciones || '']); });
    wsComp.columns.forEach(col => { col.width = 22; });

    const [cals] = await pool.query('SELECT * FROM Maestro_cm_calificacion WHERE idcaso IN (?) AND deleted_at IS NULL ORDER BY idcaso, id', [ids]);
    const wsCal = wb.addWorksheet('CALIFICACION');
    wsCal.addRow(['ID_CASO', 'TRABAJADOR', 'ENTIDAD', 'TIPO_TRAMITE', 'FECHA_RADICACION', 'RADICADO', 'ESTADO_TRAMITE', 'CALIFICACION_ORIGEN', 'PCL_%', 'FECHA_DICTAMEN', 'ESTADO_FINAL', 'OBSERVACION']);
    estilizarEncabezado(wsCal, 1);
    cals.forEach(x => { const m = codeById[x.idcaso] || {}; wsCal.addRow([m.cod, m.nom, x.entidad || '', x.tipo_tramite || '', f10(x.fecha_radicacion) || '', x.radicado || '', x.estado_tramite || '', x.calificacion_origen || '', x.pcl_porcentaje != null ? Number(x.pcl_porcentaje) : '', f10(x.fecha_dictamen) || '', x.estado_final || '', x.observacion || '']); });
    wsCal.columns.forEach(col => { col.width = 22; });

    const [revs] = await pool.query('SELECT * FROM Maestro_cm_revisiones WHERE idcaso IN (?) AND deleted_at IS NULL ORDER BY idcaso, fecha_revision', [ids]);
    const wsRev = wb.addWorksheet('REVISIONES');
    wsRev.addRow(['ID_CASO', 'TRABAJADOR', 'FECHA_REVISION', 'TIPO_REVISION', 'JEFE_REVISADO', 'EPS_REVISADA', 'ARL_REVISADA', 'MED_LAB_REVISADA', 'TEMA_MESA_LABORAL', 'ACUERDOS', 'RESPONSABLE', 'EVIDENCIA', 'OBSERVACIONES']);
    estilizarEncabezado(wsRev, 1);
    revs.forEach(x => { const m = codeById[x.idcaso] || {}; wsRev.addRow([m.cod, m.nom, f10(x.fecha_revision) || '', x.tipo_revision || '', x.jefe_revisado || '', x.eps_revisada || '', x.arl_revisada || '', x.medicina_laboral_revisada || '', x.tema_comite || '', x.acuerdos || '', x.responsable || '', x.evidencia || '', x.observaciones || '']); });
    wsRev.columns.forEach(col => { col.width = 22; });
  }

  return wb;
}

module.exports = {
  ENTIDADES,
  CAMPOS_CASO,
  listas,
  definicionPantalla,
  camposCasoDesde,
  sumarDiasHabiles,
  festivosColombia,
  registrosCaso,
  guardarRegistro,
  reprogramarCompromiso,
  estadoRestriccion,
  estadoCompromiso,
  firmanteSstActas,
  evaluarCasoMatriz,
  resumenTablero,
  generarExcelMatriz,
};
