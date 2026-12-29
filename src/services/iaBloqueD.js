'use strict';

// ── Bloque D: Preferencias por usuario, Apariencia del panel y Propuestas con Confirmación ──
// Ninguna herramienta de Gemini escribe directamente en tablas de negocio:
// solo crea una propuesta PENDIENTE en IA_Gemini_Propuestas. La ejecución real ocurre
// únicamente cuando el usuario pulsa "Confirmar" en la UI, con doble validación RBAC y
// registro obligatorio en Auditoria_Cambios.

const crypto = require('crypto');
const pool = require('./db');
const auditoria = require('./auditoria');
const { computarAccesoNomina } = require('./accesoNomina');
const { computarAccesoFacturacion } = require('./accesoFacturacion');
const { obtenerPermisosRecibos } = require('./configFacturacion');

const COLOR_HEX_RE = /^#[0-9A-Fa-f]{6}$/;
const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/;
const HORA_RE = /^\d{2}:\d{2}(:\d{2})?$/;

// Novedades que exigen soporte adjunto en pantalla: no se registran desde el chat
const NOVEDADES_CON_SOPORTE = ['incapacidad', 'vacaciones', 'licencia', 'permiso', 'calamidad'];

// ── 1. Perfil y Apariencia por usuario (IA_Gemini_Perfiles) ──────────────────
async function obtenerPerfilUsuario(usuarioId) {
  if (!usuarioId) return null;
  try {
    const [rows] = await pool.execute(
      `SELECT usuario_id AS usuarioId, trato, nivel_detalle AS nivelDetalle,
              operaciones_frecuentes AS operacionesFrecuentes,
              notas_preferencia AS notasPreferencia,
              color_panel AS colorPanel,
              DATE_FORMAT(actualizado_en, '%Y-%m-%d %H:%i') AS actualizadoEn
       FROM IA_Gemini_Perfiles
       WHERE usuario_id = ?
       LIMIT 1`,
      [String(usuarioId)]
    );
    return rows[0] || {
      usuarioId: String(usuarioId),
      trato: 'usted',
      nivelDetalle: 'equilibrado',
      operacionesFrecuentes: '',
      notasPreferencia: '',
      colorPanel: null,
      actualizadoEn: null,
    };
  } catch (err) {
    console.warn('[iaBloqueD] Error leyendo IA_Gemini_Perfiles:', err.message);
    return null;
  }
}

async function guardarPerfilUsuario(usuarioId, datos = {}) {
  const actual = (await obtenerPerfilUsuario(usuarioId)) || {};
  const trato = ['usted', 'tu'].includes(String(datos.trato || '').toLowerCase())
    ? String(datos.trato).toLowerCase()
    : (actual.trato || 'usted');
  const nivelDetalle = ['breve', 'equilibrado', 'detallado'].includes(String(datos.nivelDetalle || '').toLowerCase())
    ? String(datos.nivelDetalle).toLowerCase()
    : (actual.nivelDetalle || 'equilibrado');
  const operacionesFrecuentes =
    datos.operacionesFrecuentes !== undefined
      ? String(datos.operacionesFrecuentes || '').trim().slice(0, 300)
      : (actual.operacionesFrecuentes || '');
  const notasPreferencia =
    datos.notasPreferencia !== undefined
      ? String(datos.notasPreferencia || '').trim().slice(0, 500)
      : (actual.notasPreferencia || '');

  let colorPanel = actual.colorPanel || null;
  if (datos.colorPanel !== undefined) {
    const c = String(datos.colorPanel || '').trim();
    if (!c || c.toLowerCase() === 'default' || c.toLowerCase() === 'corporativo') {
      colorPanel = null;
    } else if (COLOR_HEX_RE.test(c)) {
      colorPanel = c.toUpperCase();
    } else {
      return { ok: false, error: 'El color debe tener formato hexadecimal #RRGGBB (o vacío para restaurar).' };
    }
  }

  await pool.execute(
    `INSERT INTO IA_Gemini_Perfiles
       (usuario_id, trato, nivel_detalle, operaciones_frecuentes, notas_preferencia, color_panel)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE
       trato = VALUES(trato),
       nivel_detalle = VALUES(nivel_detalle),
       operaciones_frecuentes = VALUES(operaciones_frecuentes),
       notas_preferencia = VALUES(notas_preferencia),
       color_panel = VALUES(color_panel)`,
    [String(usuarioId), trato, nivelDetalle, operacionesFrecuentes || null, notasPreferencia || null, colorPanel]
  );

  return { ok: true, perfil: await obtenerPerfilUsuario(usuarioId) };
}

async function olvidarPerfilUsuario(usuarioId) {
  await pool.execute('DELETE FROM IA_Gemini_Perfiles WHERE usuario_id = ?', [String(usuarioId)]);
  return { ok: true, perfil: await obtenerPerfilUsuario(usuarioId) };
}

// ── 2. Propuestas con Tarjeta de Confirmación (IA_Gemini_Propuestas) ─────────
async function crearPropuesta({ usuarioId, rol, conversacionId = null, tipo, titulo, resumen, payload }) {
  const requestId = crypto.randomUUID();
  const [ins] = await pool.execute(
    `INSERT INTO IA_Gemini_Propuestas
       (usuario_id, rol, conversacion_id, tipo, titulo, resumen, payload, estado, request_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDIENTE', ?)`,
    [
      String(usuarioId),
      String(rol || ''),
      conversacionId ? Number(conversacionId) : null,
      String(tipo).slice(0, 60),
      String(titulo).slice(0, 200),
      String(resumen),
      JSON.stringify(payload || {}),
      requestId,
    ]
  );
  return {
    id: ins.insertId,
    tipo,
    titulo,
    resumen,
    estado: 'PENDIENTE',
  };
}

async function cancelarPropuesta(usuarioId, propuestaId) {
  const [res] = await pool.execute(
    "UPDATE IA_Gemini_Propuestas SET estado = 'CANCELADA', ejecutado_en = NOW(3), resultado_msg = 'Cancelada por el usuario' WHERE id = ? AND usuario_id = ? AND estado = 'PENDIENTE'",
    [Number(propuestaId), String(usuarioId)]
  );
  if (!res.affectedRows) return { ok: false, error: 'Propuesta no encontrada o ya fue procesada.' };
  return { ok: true, estado: 'CANCELADA' };
}

async function confirmarPropuesta(req, accesoIA, propuestaId) {
  const [rows] = await pool.execute(
    'SELECT * FROM IA_Gemini_Propuestas WHERE id = ? AND usuario_id = ? LIMIT 1',
    [Number(propuestaId), String(accesoIA.usuarioId)]
  );
  if (!rows.length) return { ok: false, status: 404, error: 'Propuesta no encontrada.' };

  const prop = rows[0];
  if (prop.estado !== 'PENDIENTE') {
    return { ok: false, status: 400, error: `Esta propuesta ya está en estado ${prop.estado}.` };
  }

  const payload = typeof prop.payload === 'string' ? JSON.parse(prop.payload) : (prop.payload || {});

  if (prop.tipo === 'crear_ticket') {
    const { modulo, motivo, operacion, descripcion } = payload;
    if (!modulo || !descripcion) {
      return { ok: false, status: 400, error: 'La propuesta de ticket no tiene módulo y descripción válidos.' };
    }
    const ticketId = `TK-IA-${Date.now().toString(36).toUpperCase()}`;
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute(
        `INSERT INTO Dynamic_Tickets
           (Ticket, fecha_registro, \`Operación\`, solicitante, modulo, motivo, descripcion, Estado)
         VALUES (?, NOW(), ?, ?, ?, ?, ?, 'Pendiente')`,
        [
          ticketId,
          String(operacion || accesoIA.operacion || 'General').slice(0, 120),
          String(accesoIA.usuarioNombre || accesoIA.usuarioId).slice(0, 120),
          String(modulo).slice(0, 80),
          String(motivo || 'Soporte general').slice(0, 150),
          String(descripcion).slice(0, 1000),
        ]
      );
      const ctxAud = auditoria.contexto(req, {
        usuarioId: accesoIA.usuarioId,
        usuarioNombre: accesoIA.usuarioNombre,
        rol: accesoIA.rol,
      });
      await auditoria.registrar(conn, ctxAud, {
        modulo: 'configuracion',
        seccion: 'Tickets',
        tabla: 'Dynamic_Tickets',
        registroId: ticketId,
        referencia: ticketId,
        accion: 'CREAR',
        cambios: {
          Modulo: { antes: null, despues: modulo },
          Motivo: { antes: null, despues: motivo || 'Soporte general' },
          Operacion: { antes: null, despues: operacion || accesoIA.operacion || 'General' },
          Descripcion: { antes: null, despues: String(descripcion).slice(0, 300) },
        },
        motivo: `Confirmado por usuario vía Asistente IA (propuesta #${prop.id})`,
      });
      const msgOk = `Ticket ${ticketId} creado en estado Pendiente (${modulo}).`;
      await conn.execute(
        "UPDATE IA_Gemini_Propuestas SET estado = 'CONFIRMADA', ejecutado_en = NOW(3), resultado_msg = ? WHERE id = ?",
        [msgOk, prop.id]
      );
      await conn.commit();
      return { ok: true, estado: 'CONFIRMADA', mensaje: msgOk, ticketId };
    } catch (err) {
      try { await conn.rollback(); } catch (_) {}
      await pool.execute(
        "UPDATE IA_Gemini_Propuestas SET estado = 'ERROR', ejecutado_en = NOW(3), resultado_msg = ? WHERE id = ?",
        [String(err.message || 'Error creando ticket').slice(0, 450), prop.id]
      ).catch(() => {});
      return { ok: false, status: 500, error: `No se pudo crear el ticket: ${err.message}` };
    } finally {
      conn.release();
    }
  }

  if (prop.tipo === 'crear_recibo') {
    const accesoFact =
      (await computarAccesoFacturacion(accesoIA.usuarioId, 'Recibos')) ||
      (await computarAccesoFacturacion(accesoIA.usuarioId, 'Servicios'));
    if (!accesoFact) {
      return { ok: false, status: 403, error: 'Tu rol no tiene acceso a Facturación para crear recibos.' };
    }
    const permRec = await obtenerPermisosRecibos(accesoFact.rol);
    if (!permRec.crear) {
      return { ok: false, status: 403, error: 'Tu rol no tiene permiso para crear recibos en Facturación.' };
    }

    const { operacion, modalidad, clienteAFacturar = null, nit = null, telefono = null, email = null, observaciones = '' } = payload;
    const mod = String(modalidad || '').toUpperCase();
    if (!operacion || !['RECAUDO', 'CREDITO'].includes(mod)) {
      return { ok: false, status: 400, error: 'La propuesta de recibo no tiene Operación y Modalidad (RECAUDO/CREDITO) válidas.' };
    }
    if (!accesoFact.sinFiltro && !(accesoFact.operacionesFiltro || []).includes(operacion)) {
      return { ok: false, status: 403, error: `No tienes permiso para crear recibos en la operación ${operacion}.` };
    }

    let nitNum = null;
    let clienteFinal = null;
    if (mod === 'CREDITO') {
      if (!clienteAFacturar) return { ok: false, status: 400, error: 'Cliente a Facturar obligatorio para CREDITO.' };
      const [cc] = await pool.execute(
        'SELECT `Cliente a Facturar` AS cli, Bloqueo FROM Maestro_Clientes_Credito WHERE LOWER(`Cliente a Facturar`) = LOWER(?) LIMIT 1',
        [String(clienteAFacturar).trim()]
      );
      if (!cc.length) return { ok: false, status: 400, error: `El cliente crédito "${clienteAFacturar}" no existe.` };
      if (/^(si|sí|1|true|bloqueado)$/i.test(String(cc[0].Bloqueo || '').trim())) {
        return { ok: false, status: 400, error: `El cliente crédito "${cc[0].cli}" se encuentra bloqueado.` };
      }
      clienteFinal = cc[0].cli;
    } else {
      nitNum = parseInt(String(nit || '').replace(/[^0-9]/g, ''), 10) || null;
      if (!nitNum) return { ok: false, status: 400, error: 'El NIT es obligatorio para recibos RECAUDO.' };
      const [mc] = await pool.execute('SELECT `Código` FROM Maestro_Clientes WHERE `Código` = ? LIMIT 1', [nitNum]);
      if (!mc.length) return { ok: false, status: 400, error: `El Nit ${nitNum} no existe en Maestro_Clientes.` };
    }

    const idRecibo = crypto.randomBytes(4).toString('hex');
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.execute(
        `INSERT INTO Dynamic_Recibos
           (IdRecibo, \`Operación\`, Usuario, Fecha, \`Cliente a Facturar\`, Categoria, Nit, Telefono, Email,
            Retefuente, ReteIVA, ReteICA, Modalidad, Observaciones)
         VALUES (?, ?, ?, NOW(), ?, NULL, ?, ?, ?, 'F', 'F', 'F', ?, ?)`,
        [
          idRecibo,
          operacion,
          accesoIA.usuarioId,
          clienteFinal,
          nitNum,
          mod === 'RECAUDO' ? ((telefono || '').trim() || null) : null,
          mod === 'RECAUDO' ? ((email || '').trim() || null) : null,
          mod,
          (observaciones || '').trim().slice(0, 500) || null,
        ]
      );

      const ctxAud = auditoria.contexto(req, {
        usuarioId: accesoIA.usuarioId,
        usuarioNombre: accesoIA.usuarioNombre,
        rol: accesoIA.rol,
      });
      await auditoria.registrar(conn, ctxAud, {
        modulo: 'facturacion',
        seccion: 'Recibos',
        tabla: 'Dynamic_Recibos',
        registroId: idRecibo,
        referencia: idRecibo,
        accion: 'CREAR',
        cambios: {
          Operacion: { antes: null, despues: operacion },
          Modalidad: { antes: null, despues: mod },
          ClienteAFacturar: { antes: null, despues: clienteFinal },
          Nit: { antes: null, despues: nitNum },
        },
        motivo: `Confirmado por usuario vía LIA (propuesta #${prop.id})`,
      });

      const msgOk = `Recibo ${idRecibo} creado en Facturación (${operacion} · ${mod}).`;
      await conn.execute(
        "UPDATE IA_Gemini_Propuestas SET estado = 'CONFIRMADA', ejecutado_en = NOW(3), resultado_msg = ? WHERE id = ?",
        [msgOk, prop.id]
      );
      await conn.commit();
      return { ok: true, estado: 'CONFIRMADA', mensaje: msgOk, idRecibo };
    } catch (err) {
      try { await conn.rollback(); } catch (_) {}
      await pool.execute(
        "UPDATE IA_Gemini_Propuestas SET estado = 'ERROR', ejecutado_en = NOW(3), resultado_msg = ? WHERE id = ?",
        [String(err.message || 'Error creando recibo').slice(0, 450), prop.id]
      ).catch(() => {});
      return { ok: false, status: 500, error: `No se pudo crear el recibo: ${err.message}` };
    } finally {
      conn.release();
    }
  }

  if (prop.tipo !== 'registrar_asistencia') {
    return { ok: false, status: 400, error: `Tipo de propuesta no soportado: ${prop.tipo}` };
  }

  // Doble validación RBAC de Nómina al confirmar
  const accesoNomina =
    (await computarAccesoNomina(accesoIA.usuarioId, 'Activo')) ||
    (await computarAccesoNomina(accesoIA.usuarioId));
  if (!accesoNomina) {
    return { ok: false, status: 403, error: 'Tu rol no tiene permiso en Nómina para registrar asistencia.' };
  }

  const { identificacion, fecha, novedad, horaLlegada = null, observaciones = '' } = payload;
  if (!identificacion || !FECHA_RE.test(String(fecha || '')) || !novedad) {
    return { ok: false, status: 400, error: 'La propuesta no tiene datos completos válidos.' };
  }

  const novLower = String(novedad).trim().toLowerCase();
  if (NOVEDADES_CON_SOPORTE.some((p) => novLower.includes(p))) {
    return {
      ok: false,
      status: 400,
      error: `La novedad "${novedad}" requiere soporte documental y debe registrarse desde la pantalla de Asistencia.`,
    };
  }

  // Verificar trabajador activo y su operación permitida
  const [trabRows] = await pool.execute(
    `SELECT \`Identificación\` AS cedula, Trabajador, \`Operación\` AS operacion, Area
     FROM Maestro_Vinculación
     WHERE \`Identificación\` = ? AND Estado = 'Activo'
     LIMIT 1`,
    [String(identificacion)]
  );
  if (!trabRows.length) {
    return { ok: false, status: 404, error: 'El trabajador no se encuentra Activo en Maestro_Vinculación.' };
  }
  const trab = trabRows[0];

  if (!accesoNomina.sinFiltro && !(accesoNomina.operacionesFiltro || []).includes(trab.operacion)) {
    return { ok: false, status: 403, error: `No tienes permiso sobre la operación ${trab.operacion}.` };
  }

  // Verificar novedad en Config_Asistencia
  const [novRows] = await pool.execute(
    'SELECT Novedad, `Prefijo Novedad` AS prefijo FROM Config_Asistencia WHERE LOWER(Novedad) = LOWER(?) LIMIT 1',
    [String(novedad).trim()]
  );
  if (!novRows.length) {
    return { ok: false, status: 400, error: `La novedad "${novedad}" no existe en Config_Asistencia.` };
  }
  const novReal = novRows[0];

  // Verificar duplicado en Dynamic_Asistencia para ese día y cédula
  const [dupRows] = await pool.execute(
    'SELECT IdAsistencia FROM Dynamic_Asistencia WHERE `Cédula` = ? AND DATE(`Día`) = ? LIMIT 1',
    [String(trab.cedula), fecha]
  );
  if (dupRows.length) {
    await pool.execute(
      "UPDATE IA_Gemini_Propuestas SET estado = 'ERROR', ejecutado_en = NOW(3), resultado_msg = 'Ya existía un registro para ese día' WHERE id = ?",
      [prop.id]
    );
    return { ok: false, status: 409, error: `Ya existe un registro de asistencia para ese trabajador el ${fecha}.` };
  }

  const idAsistencia = crypto.randomUUID().replace(/-/g, '');
  const nombreLimpio = String(trab.Trabajador || '').replace(/^\s*\d{5,15}\s*\*\*\s*/, '').trim();
  const horaValida = horaLlegada && HORA_RE.test(String(horaLlegada).trim()) ? String(horaLlegada).trim() : null;

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    await conn.execute(
      `INSERT INTO Dynamic_Asistencia
         (IdAsistencia, \`Operación\`, Novedad, \`Prefijo Novedad\`, \`Día\`, Area, Trabajador,
          \`Cédula\`, Nombre, \`Hora Llegada\`, Observaciones, Origen, \`Fecha Registro\`, Usuario, Estado)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NOW(), ?, 'Registrado')`,
      [
        idAsistencia,
        trab.operacion,
        novReal.Novedad,
        novReal.prefijo || null,
        fecha,
        trab.Area || null,
        trab.Trabajador,
        String(trab.cedula),
        nombreLimpio,
        horaValida,
        String(observaciones || 'Registrado vía Asistente IA (confirmado por usuario)').slice(0, 400),
        trab.operacion,
        accesoIA.usuarioNombre,
      ]
    );

    const ctxAud = auditoria.contexto(req, {
      usuarioId: accesoIA.usuarioId,
      usuarioNombre: accesoIA.usuarioNombre,
      rol: accesoIA.rol,
    });
    await auditoria.registrar(conn, ctxAud, {
      modulo: 'nomina',
      seccion: 'Asistencia',
      tabla: 'Dynamic_Asistencia',
      registroId: idAsistencia,
      referencia: String(trab.cedula),
      accion: 'CREAR',
      cambios: {
        Trabajador: { antes: null, despues: nombreLimpio },
        Operacion: { antes: null, despues: trab.operacion },
        Dia: { antes: null, despues: fecha },
        Novedad: { antes: null, despues: novReal.Novedad },
        HoraLlegada: { antes: null, despues: horaValida },
      },
      motivo: `Confirmado por usuario vía Asistente IA (propuesta #${prop.id})`,
    });

    const msgOk = `Registrado en Dynamic_Asistencia (${novReal.Novedad} · ${fecha} · ${trab.operacion}).`;
    await conn.execute(
      "UPDATE IA_Gemini_Propuestas SET estado = 'CONFIRMADA', ejecutado_en = NOW(3), resultado_msg = ? WHERE id = ?",
      [msgOk, prop.id]
    );

    await conn.commit();
    return { ok: true, estado: 'CONFIRMADA', mensaje: msgOk, idAsistencia };
  } catch (err) {
    try { await conn.rollback(); } catch (_) {}
    await pool.execute(
      "UPDATE IA_Gemini_Propuestas SET estado = 'ERROR', ejecutado_en = NOW(3), resultado_msg = ? WHERE id = ?",
      [String(err.message || 'Error ejecutando').slice(0, 450), prop.id]
    ).catch(() => {});
    return { ok: false, status: 500, error: `No se pudo ejecutar la propuesta: ${err.message}` };
  } finally {
    conn.release();
  }
}

module.exports = {
  obtenerPerfilUsuario,
  guardarPerfilUsuario,
  olvidarPerfilUsuario,
  crearPropuesta,
  cancelarPropuesta,
  confirmarPropuesta,
  NOVEDADES_CON_SOPORTE,
};
