const pool = require('./db');

// ── Facturación › Resumen › Indicadores ──────────────────────────────────────
// Servicios y vehículos cargados o descargados, cantidades por unidad de medida, tiempos de atención,
// franjas horarias, proveedores atendidos y auxiliares por servicio.
// Quién lo ve y con qué alcance: Maestro_Menu facturacion / Indicadores.
// Reglas:
//  - La fecha es la Hora Inicio, igual que en Facturación Diaria.
//  - Los anulados (Forma De Pago 0) no cuentan; los pendientes (amarillos) sí.
//  - Vehículo = una placa (PL1) por operación y día.
//  - Las cantidades nunca se suman entre unidades distintas. Las que pasan del máximo de su unidad
//    (Config_Parametros) no se suman: se cuentan aparte como "por revisar".
//  - Franja horaria: solo servicios con hora real. Una Hora Inicio de 00:00:00 exactas es una hora por
//    defecto, y antes de la fecha configurada las horas no son reales (2024 tiene todo en 60 minutos).
//  - Tiempo de atención: Hora Final - Hora Inicio, con hora real y dentro del mínimo y el máximo.
//  - Comparación: el periodo anterior del mismo tipo; si el actual va en curso, solo sus mismos días.
//  - Auxiliares: se cuentan por cédula. Los nombres y las cédulas nunca salen de este archivo.
const MODULO = 'facturacion';
const SECCION = 'Resumen';
const PIND = {
  ACTIVIDADES: 'Actividades que abren por defecto en Indicadores',
  MAXIMOS: 'Cantidad máxima por unidad en Indicadores',
  MINUTOS_MIN: 'Minutos mínimos de un tiempo válido en Indicadores',
  MINUTOS_MAX: 'Minutos máximos de un tiempo válido en Indicadores',
  HORAS_DESDE: 'Fecha desde la que las horas son reales en Indicadores',
};
const DEFAULTS = {
  [PIND.ACTIVIDADES]: 'DESCARGUE, CARGUE',
  [PIND.MAXIMOS]: 'CUPO=100, TONELADA=100',
  [PIND.MINUTOS_MIN]: '6',
  [PIND.MINUTOS_MAX]: '720',
  [PIND.HORAS_DESDE]: '2025-01-01',
};
const SIN_ACTIVIDAD = 'SIN ACTIVIDAD';
const SIN_UNIDAD = 'SIN UNIDAD';

const TOP_PROVEEDORES = 10;
const MAX_OPCIONES_PROVEEDOR = 500;
// Rangos de duración, en minutos: hasta < 30, de 30 a 60, más de 60 a 120 y más de 120
const RANGOS_TIEMPO = [
  { rango: 'Menos de 30 min', cumple: (m) => m < 30 },
  { rango: '30 min a 1 h', cumple: (m) => m <= 60 },
  { rango: '1 a 2 h', cumple: (m) => m <= 120 },
  { rango: 'Más de 2 h', cumple: () => true },
];

// Los mismos textos se repiten en miles de servicios: se guarda el resultado
const normalizados = new Map();
function normalizar(valor) {
  const texto = String(valor == null ? '' : valor);
  let n = normalizados.get(texto);
  if (n === undefined) {
    n = texto.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
    if (normalizados.size >= 20000) normalizados.clear();
    normalizados.set(texto, n);
  }
  return n;
}

// 'CUPO=100, TONELADA=100' → Map { cupo → 100, tonelada → 100 }. Lo que no se entienda se ignora.
function leerMaximos(texto) {
  const maximos = new Map();
  String(texto || '').split(',').forEach((parte) => {
    const [unidad, valor] = parte.split('=');
    const n = Number(String(valor || '').trim());
    if (normalizar(unidad) && Number.isFinite(n) && n > 0) maximos.set(normalizar(unidad), n);
  });
  return maximos;
}

// Sin la fila se usa el valor por defecto; con la fila vacía: todas las actividades / sin máximos.
async function obtenerConfigIndicadores() {
  const valores = { ...DEFAULTS };
  try {
    const [rows] = await pool.query(
      'SELECT `Concepto`, `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ? AND `Concepto` IN (?)',
      [MODULO, SECCION, Object.values(PIND)]
    );
    rows.forEach((r) => { valores[r.Concepto] = r.Parametro == null ? '' : String(r.Parametro); });
  } catch (err) {
    console.error('[indicadoresServicios] No se pudo leer Config_Parametros:', err.message);
  }
  const minutos = (clave) => {
    const n = Number(String(valores[clave]).trim() || NaN);
    return Number.isFinite(n) && n >= 0 ? n : Number(DEFAULTS[clave]);
  };
  const desde = valores[PIND.HORAS_DESDE].trim();
  return {
    minutosMin: minutos(PIND.MINUTOS_MIN),
    minutosMax: minutos(PIND.MINUTOS_MAX),
    // Vacía: se toman como reales las horas de cualquier fecha
    horasDesde: !desde || /^\d{4}-\d{2}-\d{2}$/.test(desde) ? desde : DEFAULTS[PIND.HORAS_DESDE],
    actividades: valores[PIND.ACTIVIDADES].split(',').map((s) => s.trim().toUpperCase()).filter(Boolean),
    maximos: leerMaximos(valores[PIND.MAXIMOS]),
  };
}

// Rango [inicio, fin) de un mes (1-12) o trimestre (1-4); null si el número no es válido.
function rangoMeses(periodo, anio, numero) {
  const n = Number(numero);
  const meses = periodo === 'mes' ? 1 : 3;
  if (!Number.isInteger(n) || n < 1 || n > 12 / meses) return null;
  const desde = (n - 1) * meses;
  const dia = (m) => new Date(Date.UTC(anio, m, 1)).toISOString().slice(0, 10);
  return { inicio: dia(desde), fin: dia(desde + meses) };
}

// Cédulas del campo Auxiliares: '1020304050 ** NOMBRE, 98765432 ** NOMBRE' → ['1020304050', '98765432']
function cedulasDe(texto) {
  return texto ? [...new Set(String(texto).match(/\d{5,}/g) || [])] : [];
}

// Quincena, mes o trimestre anterior: { anio, valor } en el mismo formato que recibe la API
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
function periodoAnterior(periodo, anio, valor) {
  if (periodo === 'mes' || periodo === 'trimestre') {
    const n = Number(valor);
    return n > 1 ? { anio, valor: n - 1 } : { anio: anio - 1, valor: periodo === 'mes' ? 12 : 4 };
  }
  const m = /^(\d{1,2})\.\s.*Q([12])$/.exec(String(valor || '').trim());
  if (!m || Number(m[1]) < 1 || Number(m[1]) > 12) return null;
  const mes = Number(m[1]);
  if (m[2] === '2') return { anio, valor: `${mes}. ${MESES[mes - 1]} Q1` };
  return mes > 1 ? { anio, valor: `${mes - 1}. ${MESES[mes - 2]} Q2` } : { anio: anio - 1, valor: '12. Diciembre Q2' };
}

const sumarDias = (dia, n) => new Date(Date.parse(`${dia}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

// Si el periodo va en curso, el anterior se corta en los mismos días transcurridos (contando hoy)
function recortarAnterior(actual, anterior, hoy) {
  const manana = sumarDias(hoy, 1);
  if (actual.fin <= manana || actual.inicio > hoy) return { ...anterior, parcial: false };
  const fin = sumarDias(anterior.inicio, Math.round((Date.parse(manana) - Date.parse(actual.inicio)) / 86400000));
  return { inicio: anterior.inicio, fin: fin < anterior.fin ? fin : anterior.fin, parcial: true };
}

// Cifras del periodo anterior que se comparan en las tarjetas
function valoresComparables(d) {
  return {
    servicios: d.total.servicios, vehiculos: d.total.vehiculos, descargue: d.total.descargue, cargue: d.total.cargue, otras: d.total.otras,
    tiempoTipico: d.tiempos.mediana, tiempoPromedio: d.tiempos.promedio, proveedores: d.proveedores.distintos,
    auxiliaresPorServicio: d.auxiliares.porServicio, personas: d.auxiliares.personas, participaciones: d.auxiliares.participaciones,
  };
}

// Motivos de "Datos por revisar". Un servicio puede tener varios.
function motivosRevision(config) {
  return [
    { clave: 'tope', etiqueta: 'Cantidad sobre el tope' },
    { clave: 'sin_cantidad', etiqueta: 'Sin cantidad' },
    { clave: 'corto', etiqueta: `Dura menos de ${config.minutosMin} minutos o termina antes de empezar` },
    { clave: 'largo', etiqueta: `Dura más de ${redondear(config.minutosMax / 60)} horas` },
    { clave: 'sin_hora', etiqueta: 'Empieza a las 00:00 exactas' },
    { clave: 'sin_placa', etiqueta: 'Sin placa' },
  ];
}

// ── Lectura ──────────────────────────────────────────────────────────────────
// Servicios del periodo, sin alcance de rol: el alcance se aplica siempre en calcularIndicadores().
// Se guardan un minuto para que cambiar un filtro no repita la consulta.
const cache = new Map();
const TTL_CACHE = 60 * 1000;
const MAX_CACHE = 4;

function leerServicios({ inicio, fin }) {
  const clave = `${inicio}|${fin}`;
  const guardado = cache.get(clave);
  if (guardado && Date.now() - guardado.t < TTL_CACHE) return guardado.promesa;
  const promesa = pool.query(`
    SELECT s.IdServicio AS id, DATE_FORMAT(s.\`Hora Inicio\`, '%Y-%m-%d') AS dia, r.\`Operación\` AS operacion, mo.REGIONAL AS regional,
           UPPER(TRIM(a.Actividad)) AS actividad, UPPER(TRIM(s.Unidad)) AS unidad, s.Cantidad AS cantidad,
           TRIM(s.PL1) AS placa, TIME_FORMAT(s.\`Hora Inicio\`, '%H:%i:%s') AS hora,
           TIMESTAMPDIFF(SECOND, s.\`Hora Inicio\`, s.\`Hora Final\`) / 60 AS minutos, s.Auxiliares AS auxiliares,
           -- Nombre del maestro; si el servicio guardó el nombre en vez del ID (8 caracteres), ese nombre
           UPPER(TRIM(COALESCE(NULLIF(TRIM(mp.Proveedor), ''),
             CASE WHEN TRIM(s.Proveedor) REGEXP '^[0-9a-fA-F]{8}$' THEN NULL ELSE NULLIF(TRIM(s.Proveedor), '') END,
             NULLIF(TRIM(s.\`Proveedor Texto\`), '')))) AS proveedor
      FROM Dynamic_Servicios s
      JOIN Dynamic_Recibos r ON s.IdRecibo = r.IdRecibo
      LEFT JOIN Maestro_Operaciones mo ON r.\`Operación\` = mo.OPERACIÓN
      LEFT JOIN Config_Actividad a ON a.ID = s.Actividad
      LEFT JOIN Maestro_Proveedor mp ON mp.ID = s.Proveedor
     WHERE s.\`Hora Inicio\` >= ? AND s.\`Hora Inicio\` < ?
       AND COALESCE(s.\`Forma De Pago\`, -1) <> 0
  `, [`${inicio} 00:00:00`, `${fin} 00:00:00`]).then(([rows]) => {
    rows.forEach((r) => { r.auxiliares = cedulasDe(r.auxiliares); });
    return rows;
  });
  cache.delete(clave);
  cache.set(clave, { t: Date.now(), promesa });
  while (cache.size > MAX_CACHE) cache.delete(cache.keys().next().value);
  promesa.catch(() => { if (cache.get(clave)?.promesa === promesa) cache.delete(clave); });
  return promesa;
}

// Datos para reconocer y corregir los servicios de la lista "Por revisar" (solo los ids ya filtrados por rol)
async function detalleRevisar(lista, etiquetas) {
  if (!lista.length) return [];
  const [rows] = await pool.query(`
    SELECT s.IdServicio AS id, r.\`Consecutivo Recibo\` AS recibo, DATE_FORMAT(s.\`Hora Inicio\`, '%Y-%m-%d %H:%i') AS horaInicio,
           DATE_FORMAT(s.\`Hora Final\`, '%Y-%m-%d %H:%i') AS horaFinal, p.Placa AS placa, COALESCE(u.Nombre, s.Usuario) AS usuario
      FROM Dynamic_Servicios s
      JOIN Dynamic_Recibos r ON s.IdRecibo = r.IdRecibo
      LEFT JOIN Maestro_Placas p ON p.ID = s.PL1
      LEFT JOIN Maestro_Usuarios u ON u.ID = s.Usuario
     WHERE s.IdServicio IN (?)`, [lista.map((f) => f.id)]);
  const porId = new Map(rows.map((r) => [r.id, r]));
  return lista.filter((f) => porId.has(f.id)).map((f) => ({ ...f, ...porId.get(f.id), motivos: f.motivos.map((m) => etiquetas[m]) }));
}

// ── Cálculo (sin base de datos) ──────────────────────────────────────────────
function lunesDe(dia) {
  const f = new Date(`${dia}T00:00:00Z`);
  f.setUTCDate(f.getUTCDate() - ((f.getUTCDay() + 6) % 7));
  return f.toISOString().slice(0, 10);
}

function grupoActividad(actividad) {
  const a = normalizar(actividad);
  if (a === 'descargue') return 'descargue';
  return a === 'cargue' ? 'cargue' : 'otras';
}

const nuevoGrupo = () => ({ servicios: 0, descargue: 0, cargue: 0, otras: 0, placas: new Set(), porRevisar: 0, tiempos: [], conAuxiliares: 0, participaciones: 0, personas: new Set(), conProveedor: 0 });

function sumarA(grupo, f) {
  grupo.servicios += 1;
  grupo[f.grupo] += 1;
  if (f.vehiculo) grupo.placas.add(f.vehiculo);
  if (f.revisar) grupo.porRevisar += 1;
  if (f.minutos !== null) grupo.tiempos.push(f.minutos);
  if (f.proveedor) grupo.conProveedor += 1;
  if (f.auxiliares.length) {
    grupo.conAuxiliares += 1;
    grupo.participaciones += f.auxiliares.length;
    f.auxiliares.forEach((c) => grupo.personas.add(c));
  }
}

const redondear = (n) => Math.round(n * 100) / 100;

function resumenTiempos(tiempos) {
  if (!tiempos.length) return { conTiempo: 0, promedio: null, mediana: null };
  const orden = tiempos.slice().sort((a, b) => a - b);
  const mitad = orden.length >> 1;
  return {
    conTiempo: orden.length,
    promedio: Math.round(orden.reduce((s, m) => s + m, 0) / orden.length),
    mediana: Math.round(orden.length % 2 ? orden[mitad] : (orden[mitad - 1] + orden[mitad]) / 2),
  };
}

const resumenAuxiliares = (g) => ({
  conAuxiliares: g.conAuxiliares, participaciones: g.participaciones, personas: g.personas.size,
  porServicio: g.conAuxiliares ? redondear(g.participaciones / g.conAuxiliares) : null,
});

function sumarUnidad(mapa, f) {
  if (!mapa.has(f.unidad)) mapa.set(f.unidad, { unidad: f.unidad, servicios: 0, cantidad: 0, conCantidad: 0, porRevisar: 0 });
  const u = mapa.get(f.unidad);
  u.servicios += 1;
  if (f.revisar) u.porRevisar += 1;
  else if (f.cantidad > 0) { u.cantidad += f.cantidad; u.conCantidad += 1; }
}

const listaUnidades = (mapa) => [...mapa.values()]
  .map((u) => ({
    unidad: u.unidad, servicios: u.servicios, cantidad: redondear(u.cantidad),
    promedio: u.conCantidad ? redondear(u.cantidad / u.conCantidad) : null, porRevisar: u.porRevisar,
  }))
  .sort((a, b) => b.servicios - a.servicios || a.unidad.localeCompare(b.unidad, 'es'));

/**
 * filas:   servicios de leerServicios()
 * acceso:  computarAccesoFacturacion() → { sinFiltro, operacionesFiltro }
 * filtros: { regional, operacion, actividad, unidad, proveedor }. actividad '' = las de por defecto;
 *          'todas' = todas. proveedor = nombre exacto o, si nadie se llama así, parte del nombre.
 * config:  obtenerConfigIndicadores()
 */
function calcularIndicadores(filas, acceso, filtros, config, { porSemana = false, todosProveedores = false, conLista = false } = {}) {
  const permitidas = acceso.sinFiltro ? null : new Set((acceso.operacionesFiltro || []).map(normalizar));
  const porDefecto = new Set(config.actividades.map(normalizar));
  const fActividad = normalizar(filtros.actividad);
  const fProveedor = normalizar(filtros.proveedor);
  const proveedorExacto = !!fProveedor && filas.some((r) => normalizar(r.proveedor) === fProveedor);
  const cumple = {
    regional: (f) => !filtros.regional || normalizar(f.regional) === normalizar(filtros.regional),
    operacion: (f) => !filtros.operacion || normalizar(f.operacion) === normalizar(filtros.operacion),
    actividad: (f) => {
      if (fActividad === 'todas') return true;
      if (fActividad) return normalizar(f.actividad) === fActividad;
      return !porDefecto.size || porDefecto.has(normalizar(f.actividad));
    },
    unidad: (f) => !filtros.unidad || normalizar(f.unidad) === normalizar(filtros.unidad),
    proveedor: (f) => !fProveedor || (proveedorExacto
      ? normalizar(f.proveedor) === fProveedor : normalizar(f.proveedor).includes(fProveedor)),
  };
  const claves = Object.keys(cumple);

  const total = nuevoGrupo();
  const periodos = new Map();
  const operaciones = new Map();
  const unidades = new Map();
  const opciones = { regional: new Map(), operacion: new Map(), actividad: new Map(), unidad: new Map(), proveedor: new Map() };
  const proveedores = new Map();
  const franjas = Array.from({ length: 7 }, () => new Array(24).fill(0)); // [lunes … domingo][hora]
  const tiemposGrupo = { descargue: [], cargue: [], otras: [] };
  let sinPlaca = 0;
  let conHora = 0;
  const porMotivo = Object.fromEntries(motivosRevision(config).map((m) => [m.clave, 0]));
  let serviciosRevisar = 0;
  const lista = [];
  const semanas = new Map(); // día → { lunes, posición en la semana }
  const calendario = (dia) => {
    if (!semanas.has(dia)) semanas.set(dia, { lunes: lunesDe(dia), n: (new Date(`${dia}T00:00:00Z`).getUTCDay() + 6) % 7 });
    return semanas.get(dia);
  };

  filas.forEach((r) => {
    if (permitidas && !permitidas.has(normalizar(r.operacion))) return;
    const f = {
      dia: r.dia,
      operacion: r.operacion || 'SIN OPERACIÓN',
      regional: String(r.regional || '').trim() || 'SIN REGIONAL',
      actividad: r.actividad || SIN_ACTIVIDAD,
      unidad: r.unidad || SIN_UNIDAD,
      cantidad: Number(r.cantidad) || 0,
      proveedor: r.proveedor || '',
      auxiliares: r.auxiliares || [],
    };
    const falla = claves.filter((k) => !cumple[k](f));
    // Cada lista cuenta lo que quedaría al cambiar solo ese filtro
    claves.forEach((k) => {
      if (!falla.length || (falla.length === 1 && falla[0] === k)) opciones[k].set(f[k], (opciones[k].get(f[k]) || 0) + 1);
    });
    if (falla.length) return;

    f.grupo = grupoActividad(f.actividad);
    f.vehiculo = r.placa ? `${f.operacion}|${f.dia}|${r.placa}` : null;
    const maximo = config.maximos.get(normalizar(f.unidad));
    f.revisar = maximo !== undefined && f.cantidad > maximo;
    if (!f.vehiculo) sinPlaca += 1;
    const horaReal = !!r.hora && r.hora !== '00:00:00' && f.dia >= config.horasDesde;
    const minutos = r.minutos == null ? NaN : Number(r.minutos);
    f.minutos = horaReal && minutos >= config.minutosMin && minutos <= config.minutosMax ? minutos : null;
    if (horaReal) {
      conHora += 1;
      franjas[calendario(f.dia).n][Number(r.hora.slice(0, 2))] += 1;
    }
    if (f.minutos !== null) tiemposGrupo[f.grupo].push(f.minutos);

    const motivos = [];
    if (f.revisar) motivos.push('tope');
    if (f.cantidad <= 0) motivos.push('sin_cantidad');
    if (horaReal && !(minutos >= config.minutosMin)) motivos.push('corto');
    if (horaReal && minutos > config.minutosMax) motivos.push('largo');
    if (r.hora === '00:00:00' && f.dia >= config.horasDesde) motivos.push('sin_hora');
    if (!f.vehiculo) motivos.push('sin_placa');
    if (motivos.length) {
      serviciosRevisar += 1;
      motivos.forEach((m) => { porMotivo[m] += 1; });
      if (conLista) lista.push({ id: r.id, dia: f.dia, operacion: f.operacion, actividad: f.actividad, unidad: f.unidad, cantidad: f.cantidad, motivos });
    }

    sumarA(total, f);
    sumarUnidad(unidades, f);
    const periodo = porSemana ? calendario(f.dia).lunes : f.dia;
    if (!periodos.has(periodo)) periodos.set(periodo, nuevoGrupo());
    sumarA(periodos.get(periodo), f);
    if (!operaciones.has(f.operacion)) operaciones.set(f.operacion, { ...nuevoGrupo(), regional: f.regional, unidades: new Map() });
    const op = operaciones.get(f.operacion);
    sumarA(op, f);
    sumarUnidad(op.unidades, f);
    if (f.proveedor) {
      if (!proveedores.has(f.proveedor)) proveedores.set(f.proveedor, { ...nuevoGrupo(), unidades: new Map() });
      const prov = proveedores.get(f.proveedor);
      sumarA(prov, f);
      sumarUnidad(prov.unidades, f);
    }
  });

  const rangos = RANGOS_TIEMPO.map(({ rango }) => ({ rango, servicios: 0 }));
  total.tiempos.forEach((m) => { rangos[RANGOS_TIEMPO.findIndex((x) => x.cumple(m))].servicios += 1; });
  const opcionesProveedor = [...opciones.proveedor].filter(([p]) => p)
    .sort((a, b) => b[1] - a[1]).slice(0, MAX_OPCIONES_PROVEEDOR);
  opciones.proveedor = new Map(opcionesProveedor);

  const cifras = (g) => ({
    servicios: g.servicios, descargue: g.descargue, cargue: g.cargue, otras: g.otras,
    vehiculos: g.placas.size, porRevisar: g.porRevisar,
  });
  return {
    total: { ...cifras(total), sinPlaca, operaciones: operaciones.size },
    porSemana,
    periodos: [...periodos].sort(([a], [b]) => a.localeCompare(b)).map(([dia, g]) => ({ dia, ...cifras(g) })),
    unidades: listaUnidades(unidades),
    tiempos: {
      ...resumenTiempos(total.tiempos), rangos,
      descargue: resumenTiempos(tiemposGrupo.descargue), cargue: resumenTiempos(tiemposGrupo.cargue),
      minutosMin: config.minutosMin, minutosMax: config.minutosMax,
    },
    franjas: { conHora, dias: franjas },
    auxiliares: resumenAuxiliares(total),
    proveedores: {
      distintos: proveedores.size, conProveedor: total.conProveedor,
      lista: [...proveedores]
        .sort(([a, x], [b, y]) => y.servicios - x.servicios || a.localeCompare(b, 'es'))
        .slice(0, todosProveedores ? undefined : TOP_PROVEEDORES)
        .map(([proveedor, g]) => ({
          proveedor, servicios: g.servicios, vehiculos: g.placas.size, ...resumenTiempos(g.tiempos),
          unidades: listaUnidades(g.unidades).map(({ unidad, cantidad }) => ({ unidad, cantidad })),
        })),
    },
    operaciones: [...operaciones]
      .map(([operacion, g]) => ({
        operacion, regional: g.regional, ...cifras(g), ...resumenTiempos(g.tiempos), ...resumenAuxiliares(g),
        unidades: listaUnidades(g.unidades).map(({ unidad, cantidad }) => ({ unidad, cantidad })),
      }))
      .sort((a, b) => b.servicios - a.servicios),
    revisar: {
      servicios: serviciosRevisar,
      motivos: motivosRevision(config).map((m) => ({ ...m, servicios: porMotivo[m.clave] })),
    },
    ...(conLista ? { lista } : {}),
    opciones: Object.fromEntries(Object.entries(opciones).map(([k, m]) => [k,
      [...m].map(([valor, n]) => ({ valor, n })).sort((a, b) => a.valor.localeCompare(b.valor, 'es'))])),
    actividadesDefecto: config.actividades,
    maximos: Object.fromEntries([...config.maximos].map(([u, n]) => [u.toUpperCase(), n])),
  };
}

module.exports = {
  PARAMETROS_INDICADORES: PIND, leerMaximos, obtenerConfigIndicadores, rangoMeses, cedulasDe, leerServicios, calcularIndicadores,
  periodoAnterior, recortarAnterior, valoresComparables, detalleRevisar, sumarDias,
};
