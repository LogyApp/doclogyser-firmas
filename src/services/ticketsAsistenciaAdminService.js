const pool = require('./db');
const calificacion = require('./calificacionTickets');

const DEFAULT_ROLES_TICKETS_ADMIN = ['subgerente', 'Sistema', 'Nomina'];
const DEFAULT_MODULOS_TICKETS_ADMIN = ['Asistencia', 'Biometrico'];
const DEFAULT_CARGOS_EXCLUIDOS = [
  'APRENDIZ',
  'AUXILIAR ADMINISTRATIVO DE OPERACIÓN',
  'AUXILIAR ADMINISTRATIVO REGIONAL',
  'COORDINADOR LOGISTICO',
  'COORDINADOR REGIONAL',
  'AUXILIAR SST',
  'ANALISTA DE SST'
];

function normalizar(valor) {
  return String(valor || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function parsearCedulas(texto) {
  return [...new Set(String(texto || '').split(/[^\d]+/).filter(c => /^\d{3,12}$/.test(c)))];
}

function obtenerHoyColombia() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
}

function restarDias(isoFecha, dias) {
  const d = new Date(`${isoFecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - dias);
  return d.toISOString().slice(0, 10);
}

function limpiarNombreTrabajador(nombre) {
  if (!nombre) return '';
  const partes = String(nombre).split(' ** ');
  return (partes.length > 1 ? partes[1] : nombre).trim();
}

function puedeGestionarTicketsAdmin(rol, paramsCfg = {}) {
  const rolNorm = normalizar(rol);
  if (!rolNorm) return false;
  const lista = Array.isArray(paramsCfg.rolesGestionarTicketsAdministrativos)
    ? paramsCfg.rolesGestionarTicketsAdministrativos
    : DEFAULT_ROLES_TICKETS_ADMIN;
  return lista.map(normalizar).includes(rolNorm);
}

function modulosPermitidosNorm(paramsCfg = {}) {
  const lista = Array.isArray(paramsCfg.modulosTicketAsistenciaAdmin) && paramsCfg.modulosTicketAsistenciaAdmin.length
    ? paramsCfg.modulosTicketAsistenciaAdmin
    : DEFAULT_MODULOS_TICKETS_ADMIN;
  return lista.map(normalizar).filter(Boolean);
}

function cargosAdminNormSet(paramsCfg = {}) {
  const lista = Array.isArray(paramsCfg.cargosExcluidosAsistencia) && paramsCfg.cargosExcluidosAsistencia.length
    ? paramsCfg.cargosExcluidosAsistencia
    : DEFAULT_CARGOS_EXCLUIDOS;
  return new Set(lista.map(normalizar).filter(Boolean));
}

/**
 * Resuelve la vinculación más reciente (priorizando Activo) para un conjunto de cédulas.
 */
async function obtenerCargosVinculacion(cedulas, paramsCfg = {}) {
  const ids = [...new Set((cedulas || []).map(c => String(c).trim()).filter(c => /^\d+$/.test(c)))];
  const mapa = new Map();
  if (!ids.length) return mapa;

  const cargosSet = cargosAdminNormSet(paramsCfg);
  const placeholders = ids.map(() => '?').join(',');
  const [rows] = await pool.query(`
    SELECT
      CAST(v.\`Identificación\` AS CHAR) AS identificacion,
      v.Trabajador AS trabajador,
      v.Cargo AS cargo,
      v.\`Operación\` AS operacion,
      v.Regional AS regional,
      v.Estado AS estado,
      v.\`Fecha de Ingreso\` AS fechaIngreso
    FROM \`Maestro_Vinculación\` v
    WHERE v.\`Identificación\` IN (${placeholders})
    ORDER BY (v.Estado = 'Activo') DESC, v.\`Fecha de Ingreso\` DESC, v.\`Id Vinculación\` DESC
  `, ids);

  for (const r of rows) {
    if (mapa.has(r.identificacion)) continue;
    const cargo = (r.cargo || '').trim();
    mapa.set(r.identificacion, {
      identificacion: r.identificacion,
      nombre: limpiarNombreTrabajador(r.trabajador) || r.identificacion,
      cargo,
      operacion: r.operacion || '',
      regional: r.regional || '',
      estado: r.estado || '',
      esCargoAdmin: !!(cargo && cargosSet.has(normalizar(cargo)))
    });
  }
  return mapa;
}

/**
 * Validación estricta en backend para permitir a Roles_Gestionar_Tickets_Administrativos
 * (p. ej. subgerente) crear, editar o eliminar registros de personal administrativo
 * únicamente cuando exista un ticket En Proceso que relacione a esa cédula.
 */
async function validarTicketParaAccionAdmin({ ticketId, cedula, rol, paramsCfg = {} }) {
  const tid = String(ticketId || '').trim();
  if (!tid) {
    throw new Error('Para modificar o registrar asistencia de personal administrativo debes hacerlo desde un ticket En Proceso en la subpestaña "Solicitudes Administrativos".');
  }
  if (!puedeGestionarTicketsAdmin(rol, paramsCfg)) {
    throw new Error('Tu rol no tiene permiso para gestionar solicitudes de asistencia de personal administrativo.');
  }

  const [tRows] = await pool.query(
    `SELECT Ticket AS ticket, \`Operación\` AS operacion, solicitante, modulo, motivo, Estado AS estado, identificaciones
       FROM Dynamic_Tickets
      WHERE Ticket = ?
      LIMIT 1`,
    [tid]
  );
  if (!tRows.length) {
    throw new Error(`El ticket #${tid} no existe.`);
  }
  const ticket = tRows[0];

  const modsOk = modulosPermitidosNorm(paramsCfg);
  if (!modsOk.includes(normalizar(ticket.modulo))) {
    throw new Error(`El ticket #${tid} pertenece al módulo "${ticket.modulo || 'sin módulo'}" y no está habilitado para gestión de asistencia administrativa.`);
  }

  if (normalizar(ticket.estado) !== 'en proceso') {
    throw new Error(`El ticket #${tid} está en estado "${ticket.estado || 'desconocido'}". Solo se permiten cambios mientras el ticket esté "En Proceso".`);
  }

  const cedulaStr = String(cedula || '').trim();
  const cedulasTicket = parsearCedulas(ticket.identificaciones);
  if (!cedulasTicket.includes(cedulaStr)) {
    throw new Error(`La cédula ${cedulaStr} no está relacionada en el ticket #${tid}.`);
  }

  const mapaCargos = await obtenerCargosVinculacion([cedulaStr], paramsCfg);
  const infoTrab = mapaCargos.get(cedulaStr);
  if (!infoTrab || !infoTrab.esCargoAdmin) {
    throw new Error(`El colaborador ${cedulaStr} no tiene un cargo administrativo de biométrico.`);
  }

  return { ticket, cedula: cedulaStr, trabajador: infoTrab };
}

/**
 * Anexa etiqueta [Ticket #XXXX] a las observaciones si no está ya presente.
 */
function anexarEtiquetaTicket(observaciones, ticketId) {
  const tid = String(ticketId || '').trim();
  const obs = String(observaciones || '').trim();
  if (!tid) return obs || null;
  const tag = `[Ticket #${tid}]`;
  if (obs.toLowerCase().includes(tag.toLowerCase())) return obs;
  return obs ? `${tag} ${obs}` : tag;
}

/**
 * Lista los tickets de módulos permitidos (Asistencia / Biometrico) que relacionan
 * al menos un trabajador con cargo en Cargos_Excluidos_Asistencia.
 */
async function listarTicketsAdmin({
  estado = 'En Proceso',
  modulo = '',
  buscar = '',
  rol,
  operacionesPermitidas = [],
  sinFiltro = false,
  paramsCfg = {}
}) {
  if (!puedeGestionarTicketsAdmin(rol, paramsCfg)) {
    throw new Error('Tu rol no tiene permiso para ver las solicitudes de personal administrativo.');
  }

  const modsOk = modulosPermitidosNorm(paramsCfg);
  const [rows] = await pool.query(`
    SELECT
      Ticket AS ticket,
      DATE_FORMAT(fecha_registro, '%Y-%m-%d %H:%i') AS fechaRegistro,
      DATE_FORMAT(fecha_finalizacion, '%Y-%m-%d %H:%i') AS fechaFinalizacion,
      \`Operación\` AS operacion,
      solicitante,
      modulo,
      motivo,
      descripcion,
      Evidencia AS evidencia,
      Estado AS estado,
      Observaciones AS observaciones,
      identificaciones
    FROM Dynamic_Tickets
    WHERE identificaciones IS NOT NULL AND TRIM(identificaciones) != ''
      AND modulo IS NOT NULL AND TRIM(modulo) != ''
    ORDER BY FIELD(Estado, 'En Proceso', 'Pendiente', 'Resuelto', 'Rechazado'), fecha_registro DESC
    LIMIT 600
  `);

  const candidatos = rows.filter(r => modsOk.includes(normalizar(r.modulo)));

  const todasCedulas = [];
  for (const t of candidatos) {
    t._cedulas = parsearCedulas(t.identificaciones);
    for (const c of t._cedulas) todasCedulas.push(c);
  }
  const mapaCargos = await obtenerCargosVinculacion(todasCedulas, paramsCfg);

  const opsPermitidasSet = new Set((operacionesPermitidas || []).map(normalizar));
  const soloAdmin = [];
  const conteos = { enProceso: 0, resuelto: 0, rechazado: 0, total: 0 };

  for (const t of candidatos) {
    const trabajadores = t._cedulas.map(c => mapaCargos.get(c) || {
      identificacion: c,
      nombre: c,
      cargo: '',
      operacion: '',
      estado: '',
      esCargoAdmin: false
    });
    const trabajadoresAdmin = trabajadores.filter(w => w.esCargoAdmin);
    if (!trabajadoresAdmin.length) continue;

    if (!sinFiltro && opsPermitidasSet.size > 0) {
      const opTicketOk = opsPermitidasSet.has(normalizar(t.operacion));
      const opTrabOk = trabajadoresAdmin.some(w => opsPermitidasSet.has(normalizar(w.operacion)));
      if (!opTicketOk && !opTrabOk) continue;
    }

    conteos.total++;
    const estNorm = normalizar(t.estado);
    if (estNorm === 'en proceso' || estNorm === 'pendiente') conteos.enProceso++;
    else if (estNorm === 'resuelto') conteos.resuelto++;
    else if (estNorm === 'rechazado') conteos.rechazado++;

    soloAdmin.push({
      ticket: t.ticket,
      fechaRegistro: t.fechaRegistro,
      fechaFinalizacion: t.fechaFinalizacion,
      operacion: t.operacion || '',
      solicitante: t.solicitante || '',
      modulo: t.modulo || '',
      motivo: t.motivo || '',
      descripcion: t.descripcion || '',
      evidencia: t.evidencia || '',
      estado: t.estado || '',
      observaciones: t.observaciones || '',
      identificaciones: t.identificaciones || '',
      trabajadoresAdmin
    });
  }

  const estadoFiltro = normalizar(estado);
  const moduloFiltro = normalizar(modulo);
  const qFiltro = normalizar(buscar);

  const filtrados = soloAdmin.filter(t => {
    if (estadoFiltro && estadoFiltro !== 'todos') {
      if (estadoFiltro === 'en proceso') {
        const en = normalizar(t.estado);
        if (en !== 'en proceso' && en !== 'pendiente') return false;
      } else if (normalizar(t.estado) !== estadoFiltro) {
        return false;
      }
    }
    if (moduloFiltro && moduloFiltro !== 'todos' && normalizar(t.modulo) !== moduloFiltro) {
      return false;
    }
    if (qFiltro) {
      const hay = [
        t.ticket, t.operacion, t.solicitante, t.motivo, t.descripcion,
        ...t.trabajadoresAdmin.map(w => `${w.identificacion} ${w.nombre} ${w.cargo}`)
      ].map(normalizar).join(' ');
      if (!hay.includes(qFiltro)) return false;
    }
    return true;
  });

  return { ok: true, conteos, tickets: filtrados };
}

/**
 * Obtiene el detalle de un ticket administrativo + los registros de asistencia
 * de los trabajadores administrativos relacionados en el rango de fechas.
 */
async function obtenerDetalleTicketAdmin({
  ticketId,
  desde,
  hasta,
  rol,
  operacionesPermitidas = [],
  sinFiltro = false,
  paramsCfg = {}
}) {
  if (!puedeGestionarTicketsAdmin(rol, paramsCfg)) {
    throw new Error('Tu rol no tiene permiso para consultar solicitudes de personal administrativo.');
  }

  const tid = String(ticketId || '').trim();
  const [rows] = await pool.query(`
    SELECT
      Ticket AS ticket,
      DATE_FORMAT(fecha_registro, '%Y-%m-%d %H:%i') AS fechaRegistro,
      DATE_FORMAT(fecha_finalizacion, '%Y-%m-%d %H:%i') AS fechaFinalizacion,
      \`Operación\` AS operacion,
      solicitante,
      modulo,
      motivo,
      descripcion,
      Evidencia AS evidencia,
      Estado AS estado,
      Observaciones AS observaciones,
      identificaciones
    FROM Dynamic_Tickets
    WHERE Ticket = ?
    LIMIT 1
  `, [tid]);

  if (!rows.length) throw new Error(`Ticket #${tid} no encontrado.`);
  const t = rows[0];

  const modsOk = modulosPermitidosNorm(paramsCfg);
  if (!modsOk.includes(normalizar(t.modulo))) {
    throw new Error(`El ticket #${tid} no corresponde a los módulos habilitados (${modsOk.join(', ')}).`);
  }

  const cedulas = parsearCedulas(t.identificaciones);
  const mapaCargos = await obtenerCargosVinculacion(cedulas, paramsCfg);
  const trabajadoresAdmin = cedulas
    .map(c => mapaCargos.get(c))
    .filter(w => w && w.esCargoAdmin);

  if (!trabajadoresAdmin.length) {
    throw new Error(`El ticket #${tid} no tiene colaboradores con cargo administrativo.`);
  }

  const opsPermitidasSet = new Set((operacionesPermitidas || []).map(normalizar));
  if (!sinFiltro && opsPermitidasSet.size > 0) {
    const okOp = opsPermitidasSet.has(normalizar(t.operacion)) ||
      trabajadoresAdmin.some(w => opsPermitidasSet.has(normalizar(w.operacion)));
    if (!okOp) throw new Error('No tienes permiso sobre la operación de este ticket.');
  }

  const hoy = obtenerHoyColombia();
  const hastaFinal = /^\d{4}-\d{2}-\d{2}$/.test(hasta || '') ? hasta : hoy;
  const desdeFinal = /^\d{4}-\d{2}-\d{2}$/.test(desde || '') ? desde : restarDias(hastaFinal, 15);

  const idsAdmin = trabajadoresAdmin.map(w => w.identificacion);
  const ph = idsAdmin.map(() => '?').join(',');
  const [regRows] = await pool.query(`
    SELECT
      da.IdAsistencia AS idAsistencia,
      DATE_FORMAT(da.\`Día\`, '%Y-%m-%d') AS dia,
      CAST(da.\`Cédula\` AS CHAR) AS cedula,
      da.Trabajador AS trabajador,
      da.Origen AS operacion,
      da.\`Operación\` AS operacionDestino,
      da.Novedad AS novedad,
      da.\`Prefijo Novedad\` AS prefijo,
      TIME_FORMAT(da.\`Hora Llegada\`, '%H:%i') AS horaEntrada,
      TIME_FORMAT(da.\`Hora Salida\`, '%H:%i') AS horaSalida,
      da.\`Tiempo Laborado\` AS tiempoLaborado,
      da.Estado AS estado,
      da.Observaciones AS observaciones,
      da.Area AS area,
      ca.AREA AS areaNombre,
      da.Usuario AS usuario
    FROM Dynamic_Asistencia da
    LEFT JOIN Config_Area ca ON ca.ID = da.Area
    WHERE da.\`Cédula\` IN (${ph})
      AND da.\`Día\` BETWEEN ? AND ?
    ORDER BY da.\`Día\` DESC, da.\`Cédula\` ASC, da.IdAsistencia DESC
  `, [...idsAdmin, desdeFinal, hastaFinal]);

  const veSistema = (paramsCfg.rolesVerNovedadesSistema || ['Sistema']).map(normalizar).includes(normalizar(rol));
  const [catRows] = await pool.query(`
    SELECT Novedad AS novedad, \`Prefijo Novedad\` AS prefijo, Evento AS evento, Color AS color
      FROM Config_Asistencia
     ORDER BY FIELD(Evento, 'Asistencia', 'Novedad', 'Incapacidad', 'Sistema'), Novedad ASC
  `);
  const catalogoNovedades = catRows.filter(c => veSistema || c.evento !== 'Sistema');

  // Áreas disponibles por operación de los trabajadores administrativos
  const opsUnicas = [...new Set(trabajadoresAdmin.map(w => w.operacion).filter(Boolean))];
  const areasPorOperacion = {};
  if (opsUnicas.length) {
    const phOp = opsUnicas.map(() => '?').join(',');
    const [aRows] = await pool.query(
      `SELECT ID AS id, AREA AS area, \`OPERACIÓN\` AS operacion
         FROM Config_Area
        WHERE \`OPERACIÓN\` IN (${phOp}) AND ADMINISTRATIVO = 'V'
        ORDER BY AREA ASC`,
      opsUnicas
    );
    for (const a of aRows) {
      if (!areasPorOperacion[a.operacion]) areasPorOperacion[a.operacion] = [];
      areasPorOperacion[a.operacion].push({ id: a.id, area: a.area });
    }
  }

  const puedeTodosEstados = (paramsCfg.rolesEditarEliminarTodosEstados || ['Sistema', 'Nomina'])
    .map(normalizar)
    .includes(normalizar(rol));

  return {
    ok: true,
    ticket: {
      ticket: t.ticket,
      fechaRegistro: t.fechaRegistro,
      fechaFinalizacion: t.fechaFinalizacion,
      operacion: t.operacion || '',
      solicitante: t.solicitante || '',
      modulo: t.modulo || '',
      motivo: t.motivo || '',
      descripcion: t.descripcion || '',
      evidencia: t.evidencia || '',
      estado: t.estado || '',
      observaciones: t.observaciones || '',
      identificaciones: t.identificaciones || ''
    },
    trabajadoresAdmin,
    registros: regRows,
    desde: desdeFinal,
    hasta: hastaFinal,
    catalogoNovedades,
    areasPorOperacion,
    puedeEditarTodosEstados: puedeTodosEstados,
    ticketAbierto: normalizar(t.estado) === 'en proceso'
  };
}

/**
 * Cierra (Resuelto o Rechazado) un ticket administrativo y dispara el aviso / encuesta
 * de calificación estándar de Tickets (calificacionTickets.prepararCalificacionTicket).
 */
async function cerrarTicketAdmin({
  ticketId,
  estado,
  observaciones,
  usuario,
  rol,
  baseUrl,
  paramsCfg = {}
}) {
  if (!puedeGestionarTicketsAdmin(rol, paramsCfg)) {
    throw new Error('Tu rol no tiene permiso para cerrar solicitudes de personal administrativo.');
  }
  const est = String(estado || '').trim();
  if (est !== 'Resuelto' && est !== 'Rechazado') {
    throw new Error('El estado de cierre debe ser "Resuelto" o "Rechazado".');
  }
  const obs = String(observaciones || '').trim();
  if (!obs) {
    throw new Error('Escribe una respuesta / observación de cierre para quien puso el ticket.');
  }

  const tid = String(ticketId || '').trim();
  const [rows] = await pool.query(
    'SELECT Ticket AS ticket, modulo, Estado AS estado, identificaciones FROM Dynamic_Tickets WHERE Ticket = ? LIMIT 1',
    [tid]
  );
  if (!rows.length) throw new Error(`Ticket #${tid} no encontrado.`);
  const t = rows[0];

  const modsOk = modulosPermitidosNorm(paramsCfg);
  if (!modsOk.includes(normalizar(t.modulo))) {
    throw new Error(`El ticket #${tid} no corresponde a los módulos habilitados.`);
  }
  if (normalizar(t.estado) !== 'en proceso' && normalizar(t.estado) !== 'pendiente') {
    throw new Error(`El ticket #${tid} ya fue cerrado (${t.estado}).`);
  }

  const cedulas = parsearCedulas(t.identificaciones);
  const mapaCargos = await obtenerCargosVinculacion(cedulas, paramsCfg);
  const tieneAdmin = cedulas.some(c => mapaCargos.get(c)?.esCargoAdmin);
  if (!tieneAdmin) {
    throw new Error(`El ticket #${tid} no tiene trabajadores administrativos relacionados.`);
  }

  await pool.execute(
    'UPDATE Dynamic_Tickets SET Estado = ?, Observaciones = ?, fecha_finalizacion = NOW() WHERE Ticket = ?',
    [est, obs, tid]
  );

  // Dispara el mismo flujo de correo + encuesta de satisfacción que usa el módulo de Tickets
  try {
    await calificacion.prepararCalificacionTicket(tid, baseUrl);
  } catch (err) {
    console.error(`[ticketsAsistenciaAdmin] Error en prepararCalificacionTicket(${tid}):`, err.message);
  }

  return { ok: true, ticket: tid, estado: est, observaciones: obs };
}

module.exports = {
  puedeGestionarTicketsAdmin,
  validarTicketParaAccionAdmin,
  anexarEtiquetaTicket,
  listarTicketsAdmin,
  obtenerDetalleTicketAdmin,
  cerrarTicketAdmin
};
