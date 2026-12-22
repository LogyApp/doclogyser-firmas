// Operaciones de asistencia y recibos que Logy puede PROPONER y el usuario CONFIRMA.
//
// Cómo se protege:
// - Logy no tiene privilegios propios. Consultas y operaciones se envían a las MISMAS rutas de la
//   plataforma que usa la pantalla (/nomina/api/asistencia/..., /facturacion/api/recibos...), por
//   dentro del servidor (127.0.0.1), con el usuario que identificó el servidor. Esas rutas recalculan
//   permisos, validan y auditan igual que si el usuario usara la pantalla.
// - El usuario nunca sale de lo que diga el modelo: lo pone el servidor desde la sesión de Logy.
// - proponer_* no ejecuta: guarda la operación 'pendiente' en IA_Operaciones y el panel muestra una
//   tarjeta con Confirmar / Cancelar. Solo un clic del usuario (con CSRF) la ejecuta, una sola vez y
//   antes de vencer ("Minutos para confirmar").
// - Lista cerrada. Asistencia: registrar asistencia, registrar novedades que no exigen adjunto,
//   editar, eliminar (solo con "Permitir eliminar asistencia" = SI), acomodar Nuevo/Retirado/Traslado
//   de la quincena y cerrar solicitudes administrativas. Recibos: crear o editar. Nada de cargar
//   soportes, anular recibos ni tocar permisos.
// - Trazabilidad: IA_Operaciones (qué, quién, cuándo, resultado), IA_Bitacora y la auditoría propia
//   de la plataforma en cada ruta.
const { poolRegistro } = require('./db');
const config = require('./config');
const { ErrorConsulta } = require('./datos/errores');
const { computarAccesoNomina } = require('../accesoNomina');
const { computarAccesoFacturacion } = require('../accesoFacturacion');

const TIEMPO_PLATAFORMA_MS = 30 * 1000;
const PATRON_ALIAS = /^PERSONA_[0-9A-F]{6}$/;
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

async function habilitadas() {
  return config.esSi(await config.parametro('Operaciones', 'Operaciones habilitadas'));
}

// ── Llamada interna a la plataforma ──────────────────────────────────────────────────────
// Va al mismo proceso por 127.0.0.1. `usuario` siempre es el de la sesión (ctx.usuarioId).
async function plataforma(ctx, metodo, ruta, { query = {}, body } = {}) {
  const puerto = process.env.PORT || 3000;
  const url = new URL(`http://127.0.0.1:${puerto}${ruta}`);
  Object.entries(query).forEach(([k, v]) => { if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v)); });
  url.searchParams.set('usuario', ctx.usuarioId);
  const r = await fetch(url, {
    method: metodo,
    headers: {
      'Content-Type': 'application/json',
      // La auditoría de la plataforma toma la IP de esta cabecera: queda la del usuario real.
      ...(ctx.ip ? { 'X-Forwarded-For': ctx.ip } : {}),
      'X-Origen-Asistente': 'Logy',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIEMPO_PLATAFORMA_MS),
  });
  let json = null;
  try { json = await r.json(); } catch (e) { json = null; }
  return { status: r.status, ok: r.ok && !(json && json.ok === false), json: json || {} };
}

function errorDe(r, defecto) {
  const m = r.json && (r.json.error || r.json.mensaje);
  return String(m || defecto).slice(0, 300);
}

// ── Permisos (preliminares: la ruta de la plataforma los vuelve a validar al ejecutar) ──────
async function accesoAsistencia(ctx) {
  const a = await computarAccesoNomina(ctx.usuarioId, 'Asistencia');
  if (!a) throw new ErrorConsulta('Su usuario no tiene acceso a Asistencia y Novedades.');
  return a;
}

async function accesoRecibos(ctx) {
  const a = await computarAccesoFacturacion(ctx.usuarioId, 'Recibos') || await computarAccesoFacturacion(ctx.usuarioId, 'Servicios');
  if (!a) throw new ErrorConsulta('Su usuario no tiene acceso a Recibos.');
  return a;
}

function exigirOperacion(acceso, operacion) {
  if (!operacion) throw new ErrorConsulta('Falta la operación.');
  if (!acceso.sinFiltro && !(acceso.operacionesFiltro || []).includes(operacion)) {
    throw new ErrorConsulta(`Su usuario no tiene permiso en la operación ${operacion}.`);
  }
}

const texto = (v, max = 300) => (v === undefined || v === null ? undefined : String(v).trim().slice(0, max));

// Persona: en modo global (Sistema) nombres reales; en los demás roles, alias.
function persona(ctx, identificacion, nombre) {
  if (ctx.global || !ctx.seudonimos) return { trabajador: nombre || '', identificacion: String(identificacion || '') };
  return { trabajador: ctx.seudonimos.alias(identificacion, nombre) };
}

const esIncapacidad = (novedad) => /incapacidad/i.test(String(novedad || ''));

const normal = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
const NOVEDADES_RELLENO = ['nuevo', 'retirado', 'traslado'];
const diasEntre = (desde, hasta) => Math.round((new Date(`${hasta}T12:00:00Z`) - new Date(`${desde}T12:00:00Z`)) / 86400000) + 1;
const hoyColombia = () => new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);

// Catálogo de novedades tal como lo ve la pantalla para el rol del usuario.
async function catalogoNovedades(ctx) {
  const r = await plataforma(ctx, 'GET', '/nomina/api/asistencia/novedades');
  if (!r.ok) throw new ErrorConsulta(errorDe(r, 'No se pudo leer el catálogo de novedades.'));
  return { novedades: r.json.novedades || [], incapacidades: r.json.incapacidades || [] };
}

// Mismas reglas de adjuntos que la pantalla (validarAdjuntosNovedad). Logy no carga archivos: solo
// propone lo que no exige adjunto; lo demás se registra en la pantalla.
function exigirSinAdjuntos(item, tipo) {
  if (item.sinAdjunto) return;
  if (item.esIncapacidad) {
    if (!tipo) throw new ErrorConsulta(`Para "${item.novedad}" indique el tipo de incapacidad (tipos_incapacidad en asistencia_catalogo).`);
    if (!tipo.sinAdjunto) {
      throw new ErrorConsulta(`La incapacidad "${tipo.novedad}" exige adjuntar el documento de incapacidad (y la historia clínica desde 3 días): regístrela en la pantalla de Asistencia, que permite cargar archivos.`);
    }
    return;
  }
  if (item.requiereSoporte) {
    throw new ErrorConsulta(`"${item.novedad}" exige adjuntar el soporte${item.descripcionSoporte ? ` (${item.descripcionSoporte})` : ''}: regístrela en la pantalla de Asistencia, que permite cargar archivos.`);
  }
}

async function areaDeOperacion(ctx, operacion, area) {
  const a = texto(area, 60);
  if (!a) throw new ErrorConsulta('Falta el área. Consulte las áreas con asistencia_catalogo.');
  const ar = await plataforma(ctx, 'GET', '/nomina/api/asistencia/areas', { query: { operacion } });
  const info = (ar.json.areas || []).find((x) => String(x.id) === a || normal(x.area) === normal(a));
  if (!info) throw new ErrorConsulta(`El área ${a} no pertenece a la operación ${operacion}.`);
  return info;
}

// ── Consultas (solo lectura, por las rutas de la plataforma) ───────────────────────────────
const ASISTENCIA_CATALOGO = {
  modulo: 'nomina',
  seccion: 'Asistencia',
  declaracion: {
    name: 'asistencia_catalogo',
    description: 'Operaciones en las que el usuario puede registrar, novedades disponibles para su rol (si son por rango de fechas, si son incapacidad, si exigen adjunto), tipos de incapacidad y, si se indica una operación, sus áreas (con id). Úsela antes de proponer un registro.',
    parameters: { type: 'OBJECT', properties: { operacion: { type: 'STRING', description: 'Código de la operación (opcional) para traer sus áreas.' } } },
  },
  async ejecutar(args, ctx) {
    const acceso = await accesoAsistencia(ctx);
    const cat = await catalogoNovedades(ctx);
    const salida = {
      operaciones_permitidas: acceso.sinFiltro ? 'todas' : (acceso.operacionesFiltro || []),
      asistencia: 'La asistencia normal (con hora de entrada) se registra con proponer_registrar_asistencia; todo lo demás con proponer_registrar_novedad.',
      novedades: cat.novedades.map((n) => ({
        novedad: n.novedad, prefijo: n.prefijoNovedad, por_rango_de_fechas: !!n.esRangoFechas,
        es_incapacidad: !!n.esIncapacidad, requiere_adjunto: !n.sinAdjunto && !n.esIncapacidad && !!n.requiereSoporte,
      })),
      tipos_incapacidad: cat.incapacidades.map((n) => ({ tipo: n.novedad, requiere_adjunto: !n.sinAdjunto })),
    };
    const operacion = texto(args.operacion, 60);
    if (operacion) {
      exigirOperacion(acceso, operacion);
      const ar = await plataforma(ctx, 'GET', '/nomina/api/asistencia/areas', { query: { operacion } });
      salida.areas = ar.ok ? (ar.json.areas || []) : [];
    }
    return salida;
  },
};

const BUSCAR_TRABAJADOR = {
  modulo: 'nomina',
  seccion: 'Asistencia',
  declaracion: {
    name: 'buscar_trabajador',
    description: 'Busca trabajadores vinculados a una operación (por nombre o cédula) para registrarles asistencia. Devuelve el identificador que se usa en proponer_registrar_asistencia.',
    parameters: {
      type: 'OBJECT',
      properties: {
        operacion: { type: 'STRING', description: 'Código de la operación.' },
        busqueda: { type: 'STRING', description: 'Nombre o cédula, o parte (opcional).' },
        area: { type: 'STRING', description: 'Id del área (opcional).' },
      },
      required: ['operacion'],
    },
  },
  async ejecutar(args, ctx) {
    const acceso = await accesoAsistencia(ctx);
    const operacion = texto(args.operacion, 60);
    exigirOperacion(acceso, operacion);
    const r = await plataforma(ctx, 'GET', '/nomina/api/asistencia/trabajadores',
      { query: { operacion, area: texto(args.area, 20), q: texto(args.busqueda, 80) } });
    if (!r.ok) throw new ErrorConsulta(errorDe(r, 'No se pudo buscar trabajadores.'));
    const lista = r.json.trabajadores || [];
    return {
      total: lista.length,
      hay_mas: lista.length > ctx.maxFilas,
      trabajadores: lista.slice(0, ctx.maxFilas).map((t) => ({
        ...persona(ctx, t.identificacion, t.nombreCompleto || t.trabajador),
        cargo: t.cargo || '', area: t.area || '', estado: t.estado || undefined,
      })),
    };
  },
};

const CONSULTAR_ASISTENCIA = {
  modulo: 'nomina',
  seccion: 'Asistencia',
  declaracion: {
    name: 'consultar_asistencia',
    description: 'Lista registros de asistencia y novedades (con su idAsistencia) de las operaciones del usuario. Sirve para consultar y para ubicar el registro que se quiere corregir.',
    parameters: {
      type: 'OBJECT',
      properties: {
        operacion: { type: 'STRING' },
        dia: { type: 'STRING', description: 'AAAA-MM-DD (opcional).' },
        fecha_inicio: { type: 'STRING', description: 'AAAA-MM-DD (opcional).' },
        fecha_fin: { type: 'STRING', description: 'AAAA-MM-DD (opcional).' },
        novedad: { type: 'STRING', description: 'Nombre de la novedad (opcional).' },
        busqueda: { type: 'STRING', description: 'Nombre o cédula del trabajador (opcional).' },
      },
    },
  },
  async ejecutar(args, ctx) {
    const acceso = await accesoAsistencia(ctx);
    const operacion = texto(args.operacion, 60);
    if (operacion) exigirOperacion(acceso, operacion);
    const fecha = (v) => (FECHA.test(String(v || '')) ? v : undefined);
    const dia = fecha(args.dia);
    const r = await plataforma(ctx, 'GET', '/nomina/api/asistencia/registros', {
      query: {
        operacion, dia, fechaInicio: fecha(args.fecha_inicio), fechaFin: fecha(args.fecha_fin),
        anio: dia ? dia.slice(0, 4) : undefined,
        novedad: texto(args.novedad, 60), busqueda: texto(args.busqueda, 80), limite: ctx.maxFilas,
      },
    });
    if (!r.ok) throw new ErrorConsulta(errorDe(r, 'No se pudo consultar la asistencia.'));
    const filas = r.json.registros || [];
    const total = Number(r.json.total || filas.length);
    return {
      total,
      hay_mas: total > filas.length,
      registros: filas.map((f) => {
        const reservada = !ctx.global && !ctx.saludHabilitada && esIncapacidad(f.novedad);
        return {
          idAsistencia: f.idAsistencia,
          dia: f.dia,
          operacion: f.operacion,
          area: f.areaNombre || f.area,
          ...persona(ctx, f.cedula, f.nombre || f.trabajador),
          novedad: reservada ? 'Novedad reservada' : f.novedad,
          hora_llegada: f.horaLlegada || null,
          hora_salida: f.horaSalida || null,
          estado: f.estado,
          ...(ctx.global ? { cod_diagnostico: f.codDiagnostico || null, observaciones: f.observaciones || null } : {}),
        };
      }),
    };
  },
};

const CONSULTAR_RECIBOS = {
  modulo: 'facturacion',
  seccion: 'Recibos',
  declaracion: {
    name: 'consultar_recibos',
    description: 'Lista recibos de las operaciones del usuario (con su idrecibo y consecutivo), con totales y estado. Sirve para consultar y para ubicar el recibo que se quiere editar.',
    parameters: {
      type: 'OBJECT',
      properties: {
        operacion: { type: 'STRING' },
        desde: { type: 'STRING', description: 'AAAA-MM-DD (opcional).' },
        hasta: { type: 'STRING', description: 'AAAA-MM-DD (opcional).' },
        modalidad: { type: 'STRING', enum: ['RECAUDO', 'CREDITO'] },
        busqueda: { type: 'STRING', description: 'Consecutivo, id, placa, cliente o nit (opcional).' },
      },
    },
  },
  async ejecutar(args, ctx) {
    const acceso = await accesoRecibos(ctx);
    const operacion = texto(args.operacion, 60);
    if (operacion) exigirOperacion(acceso, operacion);
    const fecha = (v) => (FECHA.test(String(v || '')) ? v : undefined);
    const r = await plataforma(ctx, 'GET', '/facturacion/api/recibos', {
      query: {
        operacion, desde: fecha(args.desde), hasta: fecha(args.hasta),
        modalidad: ['RECAUDO', 'CREDITO'].includes(args.modalidad) ? args.modalidad : undefined,
        q: texto(args.busqueda, 80), limit: ctx.maxFilas + 1,
      },
    });
    if (!r.ok) throw new ErrorConsulta(errorDe(r, 'No se pudieron consultar los recibos.'));
    const filas = r.json.rows || [];
    return {
      hay_mas: filas.length > ctx.maxFilas,
      recibos: filas.slice(0, ctx.maxFilas).map((f) => ({
        idrecibo: f.idrecibo,
        consecutivo: f.consecutivo_recibo,
        fecha: f.fecha_servicio,
        operacion: f.operacion,
        modalidad: f.modalidad,
        estado: f.estado,
        servicios: f.n_servicios,
        subtotal: f.subtotal,
        total: f.total,
        cliente: f.cliente_credito || f.nit || '',
        categoria: f.categoria || '',
        placa: f.placa || '',
        usuario: f.usuario || '',
        ...(ctx.global ? { telefono: f.telefono || '', email: f.email || '' } : {}),
      })),
    };
  },
};

// ── Propuestas ────────────────────────────────────────────────────────────────────────────
// Resuelve trabajadores: identificación (modo global) o alias PERSONA_ (demás roles), contra la
// lista real de la operación. Nunca acepta a alguien que no esté vinculado a esa operación.
async function resolverTrabajadores(ctx, operacion, entradas, { tipoEvento = 'Asistencia' } = {}) {
  const lista = (Array.isArray(entradas) ? entradas : []).map((x) => String(x || '').trim()).filter(Boolean);
  if (!lista.length) throw new ErrorConsulta('Indique al menos un trabajador.');
  if (lista.length > 50) throw new ErrorConsulta('Máximo 50 trabajadores por registro.');
  const r = await plataforma(ctx, 'GET', '/nomina/api/asistencia/trabajadores', { query: { operacion, tipoEvento } });
  if (!r.ok) throw new ErrorConsulta(errorDe(r, 'No se pudieron validar los trabajadores.'));
  const candidatos = (r.json.trabajadores || []).map((t) => ({
    id: String(t.identificacion), nombre: t.nombreCompleto || t.trabajador || '',
    alias: ctx.seudonimos ? ctx.seudonimos.alias(t.identificacion, t.nombreCompleto || t.trabajador) : null,
  }));
  return lista.map((e) => {
    const c = PATRON_ALIAS.test(e)
      ? candidatos.find((x) => x.alias === e)
      : candidatos.find((x) => x.id === e.replace(/\D/g, ''));
    if (!c) throw new ErrorConsulta(`El trabajador ${e} no está vinculado a la operación ${operacion} o no existe. Búsquelo con buscar_trabajador.`);
    return c;
  });
}

// Busca un registro por id con la misma consulta de la pantalla (solo ve las operaciones del usuario).
// La plataforma no filtra por id: se acota por día (y operación) y se recorren hasta 10 páginas.
async function registroAsistencia(ctx, idAsistencia, { dia, operacion }) {
  for (let pagina = 1; pagina <= 10; pagina++) {
    const r = await plataforma(ctx, 'GET', '/nomina/api/asistencia/registros',
      { query: { dia, anio: dia.slice(0, 4), operacion, limite: 100, pagina } });
    if (!r.ok) throw new ErrorConsulta(errorDe(r, 'No se pudo leer el registro.'));
    const filas = r.json.registros || [];
    const f = filas.find((x) => String(x.idAsistencia) === String(idAsistencia));
    if (f) return f;
    if (filas.length < 100) return null;
  }
  return null;
}

function lineasCambio(campos) {
  return campos.filter(([, antes, despues]) => despues !== undefined && String(antes ?? '') !== String(despues ?? ''))
    .map(([nombre, antes, despues]) => `${nombre}: ${antes || '(vacío)'} → ${despues || '(vacío)'}`);
}

const PROPONER_REGISTRAR_ASISTENCIA = {
  modulo: 'nomina',
  seccion: 'Asistencia',
  declaracion: {
    name: 'proponer_registrar_asistencia',
    description: 'Prepara (NO ejecuta) el registro de ASISTENCIA normal (con hora de entrada) de UN día para uno o varios trabajadores de una operación, igual que el formulario de asistencia de la pantalla. Para cualquier otra novedad (ausentismo, descanso, incapacidad, vacaciones...) use proponer_registrar_novedad. El usuario debe confirmarlo en la tarjeta.',
    parameters: {
      type: 'OBJECT',
      properties: {
        operacion: { type: 'STRING' },
        area: { type: 'STRING', description: 'Id del área (de asistencia_catalogo).' },
        dia: { type: 'STRING', description: 'AAAA-MM-DD.' },
        hora_entrada: { type: 'STRING', description: 'HH:MM.' },
        hora_salida: { type: 'STRING', description: 'HH:MM (opcional).' },
        trabajadores: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Identificadores devueltos por buscar_trabajador.' },
        observaciones: { type: 'STRING' },
      },
      required: ['operacion', 'area', 'dia', 'hora_entrada', 'trabajadores'],
    },
  },
  async preparar(args, ctx) {
    const acceso = await accesoAsistencia(ctx);
    if (args.novedad && normal(args.novedad) !== 'asistencia') {
      throw new ErrorConsulta(`Para registrar "${args.novedad}" use proponer_registrar_novedad.`);
    }
    const operacion = texto(args.operacion, 60);
    exigirOperacion(acceso, operacion);
    const dia = String(args.dia || '');
    if (!FECHA.test(dia)) throw new ErrorConsulta('El día debe tener el formato AAAA-MM-DD.');
    const horaEntrada = args.hora_entrada ? String(args.hora_entrada) : null;
    const horaSalida = args.hora_salida ? String(args.hora_salida) : null;
    if (!horaEntrada || !HORA.test(horaEntrada)) throw new ErrorConsulta('Para Asistencia indique la hora de entrada (HH:MM).');
    if (horaSalida && !HORA.test(horaSalida)) throw new ErrorConsulta('La hora de salida debe tener el formato HH:MM.');
    const areaInfo = await areaDeOperacion(ctx, operacion, args.area);
    const personas = await resolverTrabajadores(ctx, operacion, args.trabajadores);
    const observaciones = texto(args.observaciones, 500) || null;
    return {
      // Mismo cuerpo que envía la pantalla a POST /nomina/api/asistencia/diaria.
      parametros: {
        operacion, area: String(areaInfo.id), novedad: 'Asistencia', prefijoNovedad: 'SI', dia,
        horaEntrada, horaSalida, trabajadoresIds: personas.map((p) => p.id), apoyoOtraOperacion: 'NO', observaciones,
      },
      titulo: 'Registrar Asistencia',
      detalles: [
        `Operación: ${operacion} · Área: ${areaInfo.area}`,
        `Día: ${dia} · Entrada ${horaEntrada}${horaSalida ? ` · Salida ${horaSalida}` : ''}`,
        `Trabajadores (${personas.length}): ${personas.map((p) => p.nombre).join(', ')}`,
        ...(observaciones ? [`Observaciones: ${observaciones}`] : []),
      ],
      paraModelo: `Registrar Asistencia el ${dia} en ${operacion} para ${personas.length} trabajador(es).`,
    };
  },
  ejecutarConfirmada: (ctx, p) => plataforma(ctx, 'POST', '/nomina/api/asistencia/diaria', { body: p }),
};

const PROPONER_REGISTRAR_NOVEDAD = {
  modulo: 'nomina',
  seccion: 'Asistencia',
  declaracion: {
    name: 'proponer_registrar_novedad',
    description: 'Prepara (NO ejecuta) el registro de una NOVEDAD (todo lo que no es asistencia normal: ausentismo, descanso, suspendido, sin operación, ausentismo pendiente incapacidad, incapacidad, etc.), igual que el formulario de novedades de la pantalla. Si la novedad es por rango de fechas (por_rango_de_fechas en asistencia_catalogo) va UN trabajador de dia_inicio a dia_fin; si no, uno o varios trabajadores en dia_inicio. Logy no carga archivos: si la novedad exige soporte o documento de incapacidad se rechaza y debe hacerse en la pantalla. El usuario debe confirmarlo.',
    parameters: {
      type: 'OBJECT',
      properties: {
        operacion: { type: 'STRING' },
        area: { type: 'STRING', description: 'Id del área (de asistencia_catalogo).' },
        novedad: { type: 'STRING', description: 'Nombre exacto de la novedad (de asistencia_catalogo).' },
        trabajadores: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Identificadores devueltos por buscar_trabajador.' },
        dia_inicio: { type: 'STRING', description: 'AAAA-MM-DD.' },
        dia_fin: { type: 'STRING', description: 'AAAA-MM-DD, solo para novedades por rango (opcional; por defecto igual a dia_inicio).' },
        tipo_incapacidad: { type: 'STRING', description: 'Solo para la novedad Incapacidad: tipo (de tipos_incapacidad en asistencia_catalogo).' },
        cod_diagnostico: { type: 'STRING', description: 'Solo incapacidades: código CIE-10 (de buscar_diagnostico). Opcional.' },
        observaciones: { type: 'STRING' },
      },
      required: ['operacion', 'area', 'novedad', 'trabajadores', 'dia_inicio'],
    },
  },
  async preparar(args, ctx) {
    const acceso = await accesoAsistencia(ctx);
    const operacion = texto(args.operacion, 60);
    exigirOperacion(acceso, operacion);
    const nombre = texto(args.novedad, 80) || '';
    if (!nombre) throw new ErrorConsulta('Falta la novedad.');
    if (normal(nombre) === 'asistencia') throw new ErrorConsulta('La asistencia normal se registra con proponer_registrar_asistencia.');
    const cat = await catalogoNovedades(ctx);
    const item = cat.novedades.find((n) => normal(n.novedad) === normal(nombre));
    if (!item) throw new ErrorConsulta(`La novedad "${nombre}" no existe o su rol no puede registrarla. Consulte la lista con asistencia_catalogo.`);
    let tipo = null;
    if (item.esIncapacidad && args.tipo_incapacidad) {
      tipo = cat.incapacidades.find((n) => normal(n.novedad) === normal(args.tipo_incapacidad));
      if (!tipo) throw new ErrorConsulta(`El tipo de incapacidad "${args.tipo_incapacidad}" no existe. Consulte tipos_incapacidad con asistencia_catalogo.`);
    }
    exigirSinAdjuntos(item, tipo);

    const diaInicio = String(args.dia_inicio || '');
    if (!FECHA.test(diaInicio)) throw new ErrorConsulta('El día de inicio debe tener el formato AAAA-MM-DD.');
    let diaFin = diaInicio;
    if (item.esRangoFechas) {
      if (args.dia_fin) {
        if (!FECHA.test(String(args.dia_fin))) throw new ErrorConsulta('El día final debe tener el formato AAAA-MM-DD.');
        diaFin = String(args.dia_fin);
      }
      const n = diasEntre(diaInicio, diaFin);
      if (n < 1) throw new ErrorConsulta('La fecha final debe ser igual o posterior a la fecha de inicio.');
      if (n > 90) throw new ErrorConsulta('Máximo 90 días por novedad.');
    } else if (args.dia_fin && String(args.dia_fin) !== diaInicio) {
      throw new ErrorConsulta(`"${item.novedad}" se registra día por día: prepare una propuesta por cada día.`);
    }

    const areaInfo = await areaDeOperacion(ctx, operacion, args.area);
    // La pantalla busca a los trabajadores de novedades con tipoEvento=Novedad.
    const personas = await resolverTrabajadores(ctx, operacion, args.trabajadores, { tipoEvento: 'Novedad' });
    if (item.esRangoFechas && personas.length !== 1) {
      throw new ErrorConsulta(`"${item.novedad}" es por rango de fechas y se registra de a un trabajador: prepare una propuesta por trabajador.`);
    }

    let codDiagnostico = null;
    let diagnostico = null;
    if (args.cod_diagnostico) {
      if (!item.esIncapacidad) throw new ErrorConsulta('El diagnóstico solo aplica a incapacidades.');
      if (!ctx.global && !ctx.saludHabilitada) throw new ErrorConsulta('Su perfil en Logy no maneja datos de salud: registre el diagnóstico en la pantalla de Asistencia.');
      const cod = String(texto(args.cod_diagnostico, 20) || '').toUpperCase();
      const d = await plataforma(ctx, 'GET', '/nomina/api/asistencia/diagnosticos', { query: { q: cod } });
      const f = (d.json.diagnosticos || []).find((x) => String(x.cod).toUpperCase() === cod);
      if (!f) throw new ErrorConsulta(`El código ${cod} no está en el catálogo de diagnósticos. Búsquelo con buscar_diagnostico.`);
      codDiagnostico = f.cod;
      diagnostico = f.descripcion;
    }

    const observaciones = texto(args.observaciones, 500) || null;
    // Mismos campos que el formulario de novedades envía a POST /nomina/api/asistencia/novedad.
    const comunes = {
      operacion, area: String(areaInfo.id), novedad: item.novedad, prefijoNovedad: item.prefijoNovedad || '',
      diaInicio, diaFin, tipoIncapacidad: tipo ? tipo.novedad : null, codDiagnostico, diagnostico, observaciones,
    };
    const parametros = item.esRangoFechas
      ? { ...comunes, trabajadorIdentificacion: personas[0].id }
      : { ...comunes, trabajadoresIds: personas.map((p) => p.id), dia: diaInicio };
    const dias = diasEntre(diaInicio, diaFin);
    return {
      parametros,
      titulo: `Registrar novedad: ${item.novedad}`,
      detalles: [
        `Operación: ${operacion} · Área: ${areaInfo.area}`,
        dias > 1 ? `Del ${diaInicio} al ${diaFin} (${dias} días)` : `Día: ${diaInicio}`,
        ...(tipo ? [`Tipo de incapacidad: ${tipo.novedad}`] : []),
        ...(codDiagnostico ? [`Diagnóstico: ${codDiagnostico} ${diagnostico || ''}`.trim()] : []),
        `Trabajadores (${personas.length}): ${personas.map((p) => p.nombre).join(', ')}`,
        ...(observaciones ? [`Observaciones: ${observaciones}`] : []),
      ],
      paraModelo: `Registrar la novedad ${item.novedad} ${dias > 1 ? `del ${diaInicio} al ${diaFin}` : `el ${diaInicio}`} en ${operacion} para ${personas.length} trabajador(es).`,
    };
  },
  ejecutarConfirmada: (ctx, p) => plataforma(ctx, 'POST', '/nomina/api/asistencia/novedad', { body: p }),
};

const PROPONER_EDITAR_ASISTENCIA = {
  modulo: 'nomina',
  seccion: 'Asistencia',
  declaracion: {
    name: 'proponer_editar_asistencia',
    description: 'Prepara (NO ejecuta) la corrección de un registro de asistencia o novedad existente: horas de entrada o salida, novedad, área u observaciones. En registros automáticos de Nuevo, Retirado o Traslado solo se puede cambiar el área. Use consultar_asistencia para obtener el idAsistencia. El usuario debe confirmarlo.',
    parameters: {
      type: 'OBJECT',
      properties: {
        idAsistencia: { type: 'STRING' },
        dia: { type: 'STRING', description: 'AAAA-MM-DD del registro (de consultar_asistencia).' },
        operacion: { type: 'STRING', description: 'Operación del registro (opcional, acelera la búsqueda).' },
        hora_entrada: { type: 'STRING', description: 'HH:MM (opcional).' },
        hora_salida: { type: 'STRING', description: 'HH:MM (opcional).' },
        novedad: { type: 'STRING', description: 'Nueva novedad (opcional).' },
        tipo_incapacidad: { type: 'STRING', description: 'Si la nueva novedad es Incapacidad: su tipo (opcional).' },
        area: { type: 'STRING', description: 'Id del área (opcional).' },
        observaciones: { type: 'STRING', description: 'Opcional.' },
        ticket: { type: 'STRING', description: 'Número de ticket En Proceso de Solicitudes Administrativos, solo si el registro es de un cargo administrativo (opcional).' },
      },
      required: ['idAsistencia', 'dia'],
    },
  },
  async preparar(args, ctx) {
    await accesoAsistencia(ctx);
    const id = String(args.idAsistencia || '').trim().slice(0, 60);
    if (!id) throw new ErrorConsulta('Falta el idAsistencia.');
    const dia = String(args.dia || '');
    if (!FECHA.test(dia)) throw new ErrorConsulta('Indique el día del registro (AAAA-MM-DD).');
    const actual = await registroAsistencia(ctx, id, { dia, operacion: texto(args.operacion, 60) });
    if (!actual) throw new ErrorConsulta('No encontré ese registro en sus operaciones. Ubíquelo con consultar_asistencia.');
    if (esIncapacidad(actual.novedad) && !ctx.global) throw new ErrorConsulta('Los registros de incapacidad se corrigen en la pantalla de Asistencia.');
    const p = {};
    for (const [k, campo] of [['hora_entrada', 'horaEntrada'], ['hora_salida', 'horaSalida']]) {
      if (args[k] !== undefined && args[k] !== null && args[k] !== '') {
        if (!HORA.test(String(args[k]))) throw new ErrorConsulta('Las horas deben tener el formato HH:MM.');
        p[campo] = String(args[k]);
      }
    }
    if (args.novedad) {
      if (normal(args.novedad) === 'asistencia') {
        p.novedad = 'Asistencia';
        p.prefijoNovedad = 'SI';
      } else {
        const cat = await catalogoNovedades(ctx);
        const item = cat.novedades.find((n) => normal(n.novedad) === normal(args.novedad));
        if (!item) throw new ErrorConsulta(`La novedad "${args.novedad}" no existe o su rol no puede usarla.`);
        let tipo = null;
        if (item.esIncapacidad && args.tipo_incapacidad) {
          tipo = cat.incapacidades.find((n) => normal(n.novedad) === normal(args.tipo_incapacidad));
          if (!tipo) throw new ErrorConsulta(`El tipo de incapacidad "${args.tipo_incapacidad}" no existe.`);
        }
        exigirSinAdjuntos(item, tipo);
        p.novedad = item.novedad;
        p.prefijoNovedad = item.prefijoNovedad || undefined;
        if (tipo) p.tipoIncapacidad = tipo.novedad;
      }
    }
    let areaNombre;
    if (args.area) {
      const info = await areaDeOperacion(ctx, actual.operacion, args.area);
      p.area = String(info.id);
      areaNombre = info.area;
    }
    if (args.observaciones !== undefined && args.observaciones !== null) p.observaciones = texto(args.observaciones, 500);
    const ticket = texto(args.ticket, 20);
    const cambios = lineasCambio([
      ['Hora de entrada', actual.horaLlegada, p.horaEntrada],
      ['Hora de salida', actual.horaSalida, p.horaSalida],
      ['Novedad', actual.novedad, p.novedad],
      ['Área', actual.area, p.area],
      ['Observaciones', actual.observaciones, p.observaciones],
    ]).map((l) => (l.startsWith('Área:') && areaNombre ? `Área: ${actual.areaNombre || actual.area || '(vacío)'} → ${areaNombre}` : l));
    if (!cambios.length) throw new ErrorConsulta('No hay cambios frente a lo que ya tiene el registro.');

    // Nuevo / Retirado / Traslado los pone el sistema: la pantalla solo deja cambiarles el área, por su ruta propia.
    const esRelleno = NOVEDADES_RELLENO.includes(normal(actual.novedad));
    const soloArea = Object.keys(p).length === 1 && p.area !== undefined;
    if (esRelleno && !soloArea) throw new ErrorConsulta(`"${actual.novedad}" es un registro automático: solo se le puede cambiar el área.`);
    const parametros = esRelleno ? { idAsistencia: id, area: p.area, soloArea: true } : { idAsistencia: id, ...p, ...(ticket ? { ticketId: ticket } : {}) };
    return {
      parametros,
      titulo: 'Corregir registro de asistencia',
      detalles: [
        `${actual.nombre || actual.trabajador} · ${actual.dia} · ${actual.operacion} (estado ${actual.estado || '—'})`,
        ...cambios,
        ...(ticket ? [`Ticket: #${ticket}`] : []),
      ],
      paraModelo: `Corregir el registro ${id} del ${actual.dia}: ${cambios.length} cambio(s).`,
    };
  },
  ejecutarConfirmada: (ctx, p) => {
    const { idAsistencia, soloArea, ...body } = p;
    if (soloArea) return plataforma(ctx, 'PUT', `/nomina/api/asistencia/${encodeURIComponent(idAsistencia)}/area`, { body: { area: body.area } });
    return plataforma(ctx, 'PUT', `/nomina/api/asistencia/${encodeURIComponent(idAsistencia)}`, { body });
  },
};

const PROPONER_ELIMINAR_ASISTENCIA = {
  modulo: 'nomina',
  seccion: 'Asistencia',
  interruptor: 'Permitir eliminar asistencia',
  declaracion: {
    name: 'proponer_eliminar_asistencia',
    description: 'Prepara (NO ejecuta) la ELIMINACIÓN de uno o varios registros de asistencia o novedades (máximo 20), igual que Eliminar en la pantalla. Use consultar_asistencia para obtener el idAsistencia y el día de cada uno. La plataforma aplica las mismas reglas de la pantalla (estado del registro, bloqueo de nómina, cargos administrativos con ticket). Úsela solo si el usuario pide eliminar. El usuario debe confirmarlo.',
    parameters: {
      type: 'OBJECT',
      properties: {
        registros: {
          type: 'ARRAY',
          description: 'Registros a eliminar.',
          items: {
            type: 'OBJECT',
            properties: {
              idAsistencia: { type: 'STRING' },
              dia: { type: 'STRING', description: 'AAAA-MM-DD del registro.' },
            },
            required: ['idAsistencia', 'dia'],
          },
        },
        ticket: { type: 'STRING', description: 'Ticket En Proceso de Solicitudes Administrativos, solo para asistencia de cargos administrativos (opcional; un registro a la vez).' },
      },
      required: ['registros'],
    },
  },
  async preparar(args, ctx) {
    await accesoAsistencia(ctx);
    const lista = Array.isArray(args.registros) ? args.registros : [];
    if (!lista.length) throw new ErrorConsulta('Indique los registros a eliminar (idAsistencia y día).');
    if (lista.length > 20) throw new ErrorConsulta('Máximo 20 registros por propuesta.');
    const ticket = texto(args.ticket, 20) || null;
    if (ticket && lista.length > 1) throw new ErrorConsulta('Con ticket se elimina un registro a la vez.');
    const vistos = new Set();
    const filas = [];
    for (const x of lista) {
      const id = String((x && x.idAsistencia) || '').trim().slice(0, 60);
      const dia = String((x && x.dia) || '');
      if (!id || !FECHA.test(dia)) throw new ErrorConsulta('Cada registro necesita idAsistencia y día (AAAA-MM-DD).');
      if (vistos.has(id)) continue;
      vistos.add(id);
      const f = await registroAsistencia(ctx, id, { dia });
      if (!f) throw new ErrorConsulta(`No encontré el registro ${id} del ${dia} en sus operaciones. Ubíquelo con consultar_asistencia.`);
      if (esIncapacidad(f.novedad) && !ctx.global) throw new ErrorConsulta('Los registros de incapacidad se eliminan en la pantalla de Asistencia.');
      filas.push(f);
    }
    return {
      parametros: { ids: filas.map((f) => String(f.idAsistencia)), ticketId: ticket },
      titulo: filas.length === 1 ? 'Eliminar registro de asistencia' : `Eliminar ${filas.length} registros de asistencia`,
      peligro: true,
      detalles: [
        ...filas.map((f) => `${f.nombre || f.trabajador} · ${f.dia} · ${f.novedad} · ${f.operacion} (estado ${f.estado || '—'})`),
        ...(ticket ? [`Ticket: #${ticket}`] : []),
        'Se borra de la asistencia. Queda constancia en la auditoría de la plataforma.',
      ],
      paraModelo: `Eliminar ${filas.length} registro(s) de asistencia.`,
    };
  },
  ejecutarConfirmada: (ctx, p) => (p.ids.length === 1
    ? plataforma(ctx, 'DELETE', `/nomina/api/asistencia/${encodeURIComponent(p.ids[0])}`, { body: p.ticketId ? { ticketId: p.ticketId } : {} })
    : plataforma(ctx, 'POST', '/nomina/api/asistencia/eliminar-lote', { body: { ids: p.ids } })),
};

const CONSULTAR_CONTROL_QUINCENA = {
  modulo: 'nomina',
  seccion: 'Asistencia',
  declaracion: {
    name: 'consultar_control_quincena',
    description: 'Control de la quincena, igual que la pestaña de control de Asistencia: por operación, personas-día esperadas, pendientes por registrar, duplicados, conflictos y avance. Úsela para saber qué falta registrar.',
    parameters: {
      type: 'OBJECT',
      properties: {
        fecha: { type: 'STRING', description: 'Cualquier día de la quincena, AAAA-MM-DD (opcional; por defecto hoy).' },
        operacion: { type: 'STRING', description: 'Opcional.' },
        regional: { type: 'STRING', description: 'Opcional.' },
      },
    },
  },
  async ejecutar(args, ctx) {
    const acceso = await accesoAsistencia(ctx);
    const operacion = texto(args.operacion, 60);
    if (operacion) exigirOperacion(acceso, operacion);
    const r = await plataforma(ctx, 'GET', '/nomina/api/asistencia/control', {
      query: { fecha: FECHA.test(String(args.fecha || '')) ? args.fecha : undefined, operacion, regional: texto(args.regional, 60) },
    });
    if (!r.ok) throw new ErrorConsulta(errorDe(r, 'No se pudo leer el control de la quincena.'));
    const ops = r.json.operaciones || [];
    return {
      quincena: r.json.quincena, hoy: r.json.hoy, resumen: r.json.resumen,
      hay_mas: ops.length > ctx.maxFilas,
      operaciones: ops.slice(0, ctx.maxFilas).map((o) => ({ operacion: o.operacion, regional: o.regional, plantilla: o.plantilla, ...o.resumen })),
    };
  },
};

const BUSCAR_DIAGNOSTICO = {
  modulo: 'nomina',
  seccion: 'Asistencia',
  declaracion: {
    name: 'buscar_diagnostico',
    description: 'Busca diagnósticos CIE-10 del catálogo de la plataforma por código o descripción, para registrar una incapacidad.',
    parameters: { type: 'OBJECT', properties: { busqueda: { type: 'STRING', description: 'Código o parte de la descripción (mínimo 2 letras).' } }, required: ['busqueda'] },
  },
  async ejecutar(args, ctx) {
    await accesoAsistencia(ctx);
    if (!ctx.global && !ctx.saludHabilitada) throw new ErrorConsulta('Su perfil en Logy no maneja datos de salud.');
    const q = texto(args.busqueda, 60) || '';
    if (q.length < 2) throw new ErrorConsulta('Escriba al menos 2 letras.');
    const r = await plataforma(ctx, 'GET', '/nomina/api/asistencia/diagnosticos', { query: { q } });
    if (!r.ok) throw new ErrorConsulta(errorDe(r, 'No se pudo buscar el diagnóstico.'));
    return { diagnosticos: (r.json.diagnosticos || []).slice(0, 20) };
  },
};

const CONSULTAR_TICKETS_ASISTENCIA = {
  modulo: 'nomina',
  seccion: 'Asistencia',
  declaracion: {
    name: 'consultar_tickets_asistencia',
    description: 'Solicitudes de personal administrativo (subpestaña Solicitudes Administrativos de Asistencia). Sin ticket lista las solicitudes; con ticket trae su detalle y los registros de asistencia relacionados.',
    parameters: {
      type: 'OBJECT',
      properties: {
        ticket: { type: 'STRING', description: 'Número de ticket para ver el detalle (opcional).' },
        estado: { type: 'STRING', description: 'En Proceso (por defecto), Resuelto, Rechazado o vacío para todos.' },
        busqueda: { type: 'STRING', description: 'Texto a buscar (opcional).' },
      },
    },
  },
  async ejecutar(args, ctx) {
    await accesoAsistencia(ctx);
    const ticket = String(texto(args.ticket, 20) || '').replace(/^#/, '');
    const gente = (lista) => (lista || []).map((w) => ({ ...persona(ctx, w.identificacion, w.nombre), cargo: w.cargo || '' }));
    if (ticket) {
      const r = await plataforma(ctx, 'GET', `/nomina/api/asistencia/tickets-admin/${encodeURIComponent(ticket)}`);
      if (!r.ok) throw new ErrorConsulta(errorDe(r, 'No se pudo leer el ticket.'));
      const t = r.json.ticket || {};
      return {
        ticket: t.ticket, estado: t.estado, operacion: t.operacion, modulo: t.modulo, motivo: t.motivo,
        descripcion: String(t.descripcion || '').slice(0, 1000), fecha_registro: t.fechaRegistro,
        ...(ctx.global ? { solicitante: t.solicitante } : {}),
        trabajadores: gente(r.json.trabajadoresAdmin),
        registros: (r.json.registros || []).slice(0, ctx.maxFilas).map((f) => ({
          idAsistencia: f.idAsistencia || f.IdAsistencia, dia: f.dia, novedad: f.novedad,
          ...persona(ctx, f.cedula, f.nombre || f.trabajador), hora_llegada: f.horaLlegada || null, hora_salida: f.horaSalida || null, estado: f.estado,
        })),
      };
    }
    const r = await plataforma(ctx, 'GET', '/nomina/api/asistencia/tickets-admin', {
      query: { estado: args.estado === undefined ? undefined : texto(args.estado, 30), buscar: texto(args.busqueda, 80) },
    });
    if (!r.ok) throw new ErrorConsulta(errorDe(r, 'No se pudieron leer las solicitudes.'));
    const lista = r.json.tickets || [];
    return {
      conteos: r.json.conteos,
      hay_mas: lista.length > ctx.maxFilas,
      tickets: lista.slice(0, ctx.maxFilas).map((t) => ({
        ticket: t.ticket, estado: t.estado, operacion: t.operacion, modulo: t.modulo, motivo: t.motivo,
        fecha_registro: t.fechaRegistro, ...(ctx.global ? { solicitante: t.solicitante } : {}),
        trabajadores: gente(t.trabajadoresAdmin),
      })),
    };
  },
};

const PROPONER_CERRAR_TICKET_ASISTENCIA = {
  modulo: 'nomina',
  seccion: 'Asistencia',
  declaracion: {
    name: 'proponer_cerrar_ticket_asistencia',
    description: 'Prepara (NO ejecuta) el cierre de una solicitud de personal administrativo (Solicitudes Administrativos) como Resuelto o Rechazado, con la respuesta para quien la puso, igual que Cerrar en la pantalla. Al confirmar, la plataforma envía el aviso y la encuesta al solicitante. El usuario debe confirmarlo.',
    parameters: {
      type: 'OBJECT',
      properties: {
        ticket: { type: 'STRING' },
        estado: { type: 'STRING', enum: ['Resuelto', 'Rechazado'] },
        observaciones: { type: 'STRING', description: 'Respuesta para quien puso el ticket.' },
      },
      required: ['ticket', 'estado', 'observaciones'],
    },
  },
  async preparar(args, ctx) {
    await accesoAsistencia(ctx);
    const ticket = String(texto(args.ticket, 20) || '').replace(/^#/, '');
    if (!ticket) throw new ErrorConsulta('Falta el número de ticket.');
    const estado = ['Resuelto', 'Rechazado'].find((e) => normal(e) === normal(args.estado));
    if (!estado) throw new ErrorConsulta('El estado de cierre debe ser Resuelto o Rechazado.');
    const observaciones = texto(args.observaciones, 1000);
    if (!observaciones) throw new ErrorConsulta('Escriba la respuesta para quien puso el ticket.');
    const d = await plataforma(ctx, 'GET', `/nomina/api/asistencia/tickets-admin/${encodeURIComponent(ticket)}`);
    if (!d.ok) throw new ErrorConsulta(errorDe(d, `No pude leer el ticket #${ticket}.`));
    const t = d.json.ticket || {};
    if (!['en proceso', 'pendiente'].includes(normal(t.estado))) throw new ErrorConsulta(`El ticket #${ticket} ya está ${t.estado || 'cerrado'}.`);
    return {
      parametros: { ticket, estado, observaciones },
      titulo: `Cerrar ticket #${ticket} como ${estado}`,
      detalles: [
        `Operación: ${t.operacion || '—'} · Módulo: ${t.modulo || '—'}`,
        `Motivo: ${t.motivo || '—'}`,
        `Respuesta: ${observaciones}`,
        'Al confirmar se envía el aviso y la encuesta a quien puso el ticket.',
      ],
      paraModelo: `Cerrar el ticket #${ticket} como ${estado}.`,
    };
  },
  ejecutarConfirmada: (ctx, p) => plataforma(ctx, 'POST', `/nomina/api/asistencia/tickets-admin/${encodeURIComponent(p.ticket)}/cerrar`,
    { body: { estado: p.estado, observaciones: p.observaciones } }),
};

const PROPONER_ACOMODAR_QUINCENA = {
  modulo: 'nomina',
  seccion: 'Asistencia',
  declaracion: {
    name: 'proponer_acomodar_quincena',
    description: 'Prepara (NO ejecuta) el "Acomodar" del control de la quincena: ajusta los registros automáticos de Nuevo, Retirado y Traslado de UN trabajador o de toda una operación para que cuadren con sus fechas de ingreso, retiro y traslados. Solo toca esos registros automáticos, igual que el botón de la pantalla. El usuario debe confirmarlo.',
    parameters: {
      type: 'OBJECT',
      properties: {
        operacion: { type: 'STRING' },
        trabajador: { type: 'STRING', description: 'Cédula o identificador de buscar_trabajador (opcional; sin él se acomoda toda la operación).' },
        fecha: { type: 'STRING', description: 'Cualquier día de la quincena, AAAA-MM-DD (opcional; por defecto hoy).' },
      },
      required: ['operacion'],
    },
  },
  async preparar(args, ctx) {
    const acceso = await accesoAsistencia(ctx);
    const operacion = texto(args.operacion, 60);
    exigirOperacion(acceso, operacion);
    const fecha = FECHA.test(String(args.fecha || '')) ? String(args.fecha) : hoyColombia();
    let identificacion = null;
    let nombre = '';
    if (args.trabajador) {
      const e = String(args.trabajador).trim();
      if (PATRON_ALIAS.test(e)) {
        const [p] = await resolverTrabajadores(ctx, operacion, [e], { tipoEvento: 'Novedad' });
        identificacion = p.id;
        nombre = p.nombre;
      } else {
        identificacion = e.replace(/\D/g, '');
        if (!identificacion) throw new ErrorConsulta('Indique la cédula o el identificador del trabajador.');
      }
    }
    const c = await plataforma(ctx, 'GET', '/nomina/api/asistencia/control', { query: { fecha, operacion } });
    if (!c.ok) throw new ErrorConsulta(errorDe(c, 'No se pudo leer el control de la quincena.'));
    const q = c.json.quincena || {};
    return {
      parametros: identificacion ? { identificacion, fecha } : { operacion, fecha },
      titulo: 'Acomodar Nuevo / Retirado / Traslado',
      detalles: [
        `Quincena: ${q.nombre || fecha}${q.desde ? ` (${q.desde} a ${q.hasta})` : ''}`,
        identificacion ? `Trabajador: ${nombre || identificacion}` : `Toda la plantilla de ${operacion}`,
        'Solo se agregan o quitan registros automáticos que no cuadren con las fechas de vinculación y traslados.',
      ],
      paraModelo: `Acomodar Nuevo/Retirado/Traslado ${identificacion ? 'de un trabajador' : `de ${operacion}`} en la quincena ${q.nombre || fecha}.`,
    };
  },
  ejecutarConfirmada: (ctx, p) => plataforma(ctx, 'POST', '/nomina/api/asistencia/control/acomodar', { body: p }),
};

const PROPONER_CREAR_RECIBO = {
  modulo: 'facturacion',
  seccion: 'Recibos',
  declaracion: {
    name: 'proponer_crear_recibo',
    description: 'Prepara (NO ejecuta) la creación de un recibo nuevo (sin servicios; los servicios se agregan en la pantalla). RECAUDO exige el Nit del cliente; CREDITO exige el cliente a facturar. El usuario debe confirmarlo.',
    parameters: {
      type: 'OBJECT',
      properties: {
        operacion: { type: 'STRING' },
        modalidad: { type: 'STRING', enum: ['RECAUDO', 'CREDITO'] },
        nit: { type: 'STRING', description: 'Para RECAUDO.' },
        cliente_a_facturar: { type: 'STRING', description: 'Para CREDITO.' },
        categoria: { type: 'STRING', description: 'Para CREDITO (opcional).' },
        telefono: { type: 'STRING', description: 'Para RECAUDO (opcional).' },
        email: { type: 'STRING', description: 'Para RECAUDO (opcional).' },
        observaciones: { type: 'STRING' },
      },
      required: ['operacion', 'modalidad'],
    },
  },
  async preparar(args, ctx) {
    const acceso = await accesoRecibos(ctx);
    const operacion = texto(args.operacion, 60);
    exigirOperacion(acceso, operacion);
    const modalidad = String(args.modalidad || '').toUpperCase();
    if (!['RECAUDO', 'CREDITO'].includes(modalidad)) throw new ErrorConsulta('La modalidad debe ser RECAUDO o CREDITO.');
    const p = { operacion, modalidad, observaciones: texto(args.observaciones, 500) || undefined };
    if (modalidad === 'RECAUDO') {
      p.nit = String(args.nit || '').replace(/\D/g, '');
      if (!p.nit) throw new ErrorConsulta('Para RECAUDO falta el Nit del cliente.');
      p.telefono = texto(args.telefono, 40);
      p.email = texto(args.email, 120);
    } else {
      p.clienteAFacturar = texto(args.cliente_a_facturar, 120);
      if (!p.clienteAFacturar) throw new ErrorConsulta('Para CREDITO falta el cliente a facturar.');
      p.categoria = texto(args.categoria, 80);
    }
    return {
      parametros: p,
      titulo: `Crear recibo ${modalidad}`,
      detalles: [
        `Operación: ${operacion}`,
        modalidad === 'RECAUDO' ? `Nit cliente: ${p.nit}` : `Cliente a facturar: ${p.clienteAFacturar}${p.categoria ? ` · ${p.categoria}` : ''}`,
        ...(p.observaciones ? [`Observaciones: ${p.observaciones}`] : []),
        'El recibo se crea sin servicios; los servicios se agregan en la pantalla de Recibos.',
      ],
      paraModelo: `Crear un recibo ${modalidad} en ${operacion}.`,
    };
  },
  ejecutarConfirmada: (ctx, p) => plataforma(ctx, 'POST', '/facturacion/api/recibos', { body: p }),
};

const PROPONER_EDITAR_RECIBO = {
  modulo: 'facturacion',
  seccion: 'Recibos',
  declaracion: {
    name: 'proponer_editar_recibo',
    description: 'Prepara (NO ejecuta) la edición de un recibo existente: observaciones, teléfono, email (RECAUDO), cliente a facturar o categoría (CREDITO). Use consultar_recibos para obtener el idrecibo. El usuario debe confirmarlo.',
    parameters: {
      type: 'OBJECT',
      properties: {
        idrecibo: { type: 'STRING' },
        observaciones: { type: 'STRING' },
        telefono: { type: 'STRING' },
        email: { type: 'STRING' },
        cliente_a_facturar: { type: 'STRING' },
        categoria: { type: 'STRING' },
      },
      required: ['idrecibo'],
    },
  },
  async preparar(args, ctx) {
    await accesoRecibos(ctx);
    const id = String(args.idrecibo || '').trim().slice(0, 64);
    if (!id) throw new ErrorConsulta('Falta el idrecibo.');
    const r = await plataforma(ctx, 'GET', '/facturacion/api/recibos', { query: { q: id, anio: 'todos', limit: 5 } });
    const actual = (r.ok ? r.json.rows || [] : []).find((f) => String(f.idrecibo) === id || String(f.consecutivo_recibo) === id);
    if (!actual) throw new ErrorConsulta('No encontré ese recibo en sus operaciones. Ubíquelo con consultar_recibos.');
    const p = {};
    if (args.observaciones !== undefined && args.observaciones !== null) p.observaciones = texto(args.observaciones, 500);
    if (actual.modalidad === 'RECAUDO') {
      if (args.telefono) p.telefono = texto(args.telefono, 40);
      if (args.email) p.email = texto(args.email, 120);
    } else {
      if (args.cliente_a_facturar) p.clienteAFacturar = texto(args.cliente_a_facturar, 120);
      if (args.categoria) p.categoria = texto(args.categoria, 80);
    }
    const cambios = lineasCambio([
      ['Observaciones', '', p.observaciones],
      ['Teléfono', actual.telefono, p.telefono],
      ['Email', actual.email, p.email],
      ['Cliente a facturar', actual.cliente_credito, p.clienteAFacturar],
      ['Categoría', actual.categoria, p.categoria],
    ]);
    if (!cambios.length) throw new ErrorConsulta('No hay cambios para aplicar a ese recibo (o el campo no aplica a su modalidad).');
    return {
      parametros: { idRecibo: actual.idrecibo, ...p },
      titulo: `Editar recibo ${actual.consecutivo_recibo || actual.idrecibo}`,
      detalles: [`${actual.operacion} · ${actual.modalidad} · estado ${actual.estado || '—'}`, ...cambios],
      paraModelo: `Editar el recibo ${actual.consecutivo_recibo || actual.idrecibo}: ${cambios.length} cambio(s).`,
    };
  },
  ejecutarConfirmada: (ctx, p) => {
    const { idRecibo, ...body } = p;
    return plataforma(ctx, 'PUT', `/facturacion/api/recibos/${encodeURIComponent(idRecibo)}`, { body });
  },
};

const PROPUESTAS = [
  PROPONER_REGISTRAR_ASISTENCIA, PROPONER_REGISTRAR_NOVEDAD, PROPONER_EDITAR_ASISTENCIA, PROPONER_ELIMINAR_ASISTENCIA,
  PROPONER_ACOMODAR_QUINCENA, PROPONER_CERRAR_TICKET_ASISTENCIA, PROPONER_CREAR_RECIBO, PROPONER_EDITAR_RECIBO,
];
// Tarjetas que Logy puede dejar preparadas en una sola respuesta (cada una se confirma aparte).
const MAX_PROPUESTAS_POR_RESPUESTA = 10;

// Interruptor propio de una propuesta (Config_Parametros asistente/Operaciones). Sin la fila: NO.
async function interruptorActivo(h) {
  return !h.interruptor || config.esSi(await config.parametro('Operaciones', h.interruptor));
}
const POR_TIPO = Object.fromEntries(PROPUESTAS.map((h) => [h.declaracion.name, h]));

// Convierte una propuesta en herramienta: valida, guarda 'pendiente' y muestra la tarjeta.
function comoHerramienta(h) {
  return {
    modulo: h.modulo,
    seccion: h.seccion,
    declaracion: h.declaracion,
    async ejecutar(args, ctx) {
      if (!(await habilitadas())) throw new ErrorConsulta('Las operaciones desde Logy están desactivadas.');
      if (!(await interruptorActivo(h))) throw new ErrorConsulta('Esta operación está desactivada para Logy: hágala en la pantalla.');
      if ((ctx.operacionesPropuestas || 0) >= MAX_PROPUESTAS_POR_RESPUESTA) {
        throw new ErrorConsulta(`Ya hay ${MAX_PROPUESTAS_POR_RESPUESTA} operaciones preparadas en esta respuesta: pida al usuario que las confirme y continúe después.`);
      }
      const prep = await h.preparar(args || {}, ctx);
      const minutos = Math.max(1, await config.numero('Operaciones', 'Minutos para confirmar'));
      const resumen = `${prep.titulo}\n${prep.detalles.join('\n')}`.slice(0, 2000);
      const [res] = await poolRegistro().execute(
        `INSERT INTO IA_Operaciones (usuario_id, rol, conversacion_id, tipo, parametros, resumen, ip, expira)
         VALUES (?, ?, ?, ?, ?, ?, ?, NOW() + INTERVAL ? MINUTE)`,
        [ctx.usuarioId, ctx.rol || null, ctx.conversacionId || null, h.declaracion.name,
          JSON.stringify(prep.parametros), resumen, ctx.ip || null, minutos]);
      ctx.operacionesPropuestas = (ctx.operacionesPropuestas || 0) + 1;
      if (ctx.alProponer) ctx.alProponer({ id: res.insertId, titulo: prep.titulo, detalles: prep.detalles, minutos, peligro: !!prep.peligro });
      return { preparada: true, id: res.insertId, resumen: prep.paraModelo, nota: `El usuario debe pulsar Confirmar en la tarjeta (vence en ${minutos} minutos). Aún NO se ha hecho nada.` };
    },
  };
}

const CONSULTAS = [
  ASISTENCIA_CATALOGO, BUSCAR_TRABAJADOR, CONSULTAR_ASISTENCIA, CONSULTAR_CONTROL_QUINCENA, BUSCAR_DIAGNOSTICO,
  CONSULTAR_TICKETS_ASISTENCIA, CONSULTAR_RECIBOS,
];
const HERRAMIENTAS_OPERACION = [...CONSULTAS, ...PROPUESTAS.map(comoHerramienta)];

// Herramientas de operación para este usuario: interruptor + acceso real a cada sección.
async function herramientasOperacion(usuarioId) {
  if (!usuarioId || !(await habilitadas())) return [];
  const ctx = { usuarioId };
  const permitido = {
    Asistencia: await accesoAsistencia(ctx).then(() => true, () => false),
    Recibos: await accesoRecibos(ctx).then(() => true, () => false),
  };
  const apagadas = new Set();
  for (const h of PROPUESTAS) if (!(await interruptorActivo(h))) apagadas.add(h.declaracion.name);
  return HERRAMIENTAS_OPERACION.filter((h) => permitido[h.seccion] && !apagadas.has(h.declaracion.name));
}

// ── Confirmar / cancelar (los llama la ruta, con sesión y CSRF) ───────────────────────────
function resumirRespuesta(r) {
  const j = r.json || {};
  const util = {};
  ['ok', 'success', 'error', 'mensaje', 'idRecibo', 'idRegistro', 'registrosInsertados', 'avisos',
    'eliminados', 'noEliminados', 'detallesNoEliminados', 'insertados', 'conflictos', 'estado'].forEach((k) => {
    if (j[k] !== undefined) util[k] = typeof j[k] === 'object' ? JSON.stringify(j[k]).slice(0, 500) : j[k];
  });
  return util;
}

async function confirmar({ id, ia, ip }) {
  if (!(await habilitadas())) return { ok: false, error: 'Las operaciones desde Logy están desactivadas.' };
  // Paso atómico: solo una confirmación gana, solo del dueño y solo si no venció.
  const [u] = await poolRegistro().execute(
    `UPDATE IA_Operaciones SET estado = 'ejecutando', confirmada_en = NOW()
     WHERE id = ? AND usuario_id = ? AND estado = 'pendiente' AND expira > NOW()`, [id, ia.usuarioId]);
  const [[op]] = await poolRegistro().execute(
    'SELECT id, tipo, parametros, resumen, estado, conversacion_id FROM IA_Operaciones WHERE id = ? AND usuario_id = ?', [id, ia.usuarioId]);
  if (!op) return { ok: false, error: 'Operación no encontrada.' };
  if (!u.affectedRows) {
    if (op.estado === 'pendiente') {
      await poolRegistro().execute("UPDATE IA_Operaciones SET estado = 'vencida' WHERE id = ? AND estado = 'pendiente'", [id]);
      return { ok: false, estado: 'vencida', error: 'La operación venció. Pídale a Logy que la prepare de nuevo.' };
    }
    return { ok: false, estado: op.estado, error: `Esta operación ya está ${op.estado}.` };
  }
  const h = POR_TIPO[op.tipo];
  const parametros = typeof op.parametros === 'string' ? JSON.parse(op.parametros) : op.parametros;
  let r;
  try {
    r = await h.ejecutarConfirmada({ usuarioId: ia.usuarioId, ip }, parametros);
  } catch (err) {
    r = { status: 0, ok: false, json: { error: 'La plataforma no respondió a tiempo. Revise en la pantalla si el cambio quedó hecho antes de repetirlo.' } };
    console.error(`[asistente] operación ${id}: ${err.message}`);
  }
  const estado = r.ok ? 'ejecutada' : 'fallida';
  const detalle = resumirRespuesta(r);
  await poolRegistro().execute(
    'UPDATE IA_Operaciones SET estado = ?, http_estado = ?, respuesta = ? WHERE id = ?',
    [estado, r.status || null, JSON.stringify(detalle), id]);
  const titulo = String(op.resumen).split('\n')[0];
  const j = r.json || {};
  const extra = [
    Number(j.noEliminados) > 0 ? ` ${j.noEliminados} registro(s) no se pudieron eliminar: ${(j.detallesNoEliminados || []).slice(0, 5).join('; ')}.` : '',
    j.insertados !== undefined ? ` Se agregaron ${j.insertados} y se quitaron ${j.eliminados || 0} registros automáticos.` : '',
  ].join('');
  const mensaje = r.ok
    ? `Listo: ${titulo}. La operación quedó registrada en la plataforma a su nombre.${extra}`
    : `No se pudo completar: ${titulo}. La plataforma respondió: ${errorDe(r, 'error desconocido')}`;
  return { ok: r.ok, estado, mensaje, conversacionId: op.conversacion_id, tipo: op.tipo };
}

async function cancelar({ id, ia }) {
  const [u] = await poolRegistro().execute(
    "UPDATE IA_Operaciones SET estado = 'cancelada' WHERE id = ? AND usuario_id = ? AND estado = 'pendiente'", [id, ia.usuarioId]);
  return { ok: u.affectedRows === 1 };
}

module.exports = {
  HERRAMIENTAS_OPERACION, herramientasOperacion, confirmar, cancelar, habilitadas, resolverTrabajadores, plataforma,
};
