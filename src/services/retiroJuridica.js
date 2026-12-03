const pool = require('./db');
const auditoria = require('./auditoria');
const { programarRellenoVinculacion } = require('./rellenoAsistencia');
const { normalizarTexto } = require('./configRetiro');

// ── Retiro marcado por Jurídica desde LogySign ──────────────────────────────
// Cuando Jurídica envía un documento de terminación (TCR, TCRP, TCRPOL) confirma también la
// Fecha de Retiro y el motivo. Esa fecha es la que manda: se escribe en la vinculación más
// reciente del trabajador (Maestro_Vinculación) y sobrescribe lo que la operación hubiera puesto.
//  - Fecha de hoy o pasada: Estado = Retirado de inmediato.
//  - Fecha futura: queda programado (Fecha y Motivo guardados, Estado sigue Activo) y la tarea
//    aplicarRetirosProgramados lo pasa a Retirado el día del retiro.
// El motivo sale de Config_condicion_retiros (GestionaJuridica = 1, PrefijoJuridica = prefijo).
// Si el documento se elimina en LogySign, revertirRetiroJuridica deja la vinculación como estaba
// (Dynamic_Logysign.retiro_anterior) y se vuelve a acomodar la asistencia (relleno RET).

function hoyBogota() {
  return new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 10);
}

function fechaHoraBogota() {
  return new Date(Date.now() - 5 * 3600 * 1000).toISOString().slice(0, 19).replace('T', ' ');
}

function aIso(valor) {
  if (!valor) return null;
  if (valor instanceof Date) return valor.toISOString().slice(0, 10);
  return String(valor).slice(0, 10);
}

function diasEntre(desdeIso, hastaIso) {
  return Math.round((new Date(`${hastaIso}T12:00:00Z`) - new Date(`${desdeIso}T12:00:00Z`)) / 86400000);
}

// Motivos que Jurídica puede escoger para un prefijo (TCR tiene varias opciones; TCRP y TCRPOL una).
async function obtenerMotivosJuridica(prefijo) {
  const [rows] = await pool.execute(
    `SELECT id, Motivo, OpcionJuridica FROM Config_condicion_retiros
      WHERE GestionaJuridica = 1 AND UPPER(PrefijoJuridica) = ?
      ORDER BY id`,
    [String(prefijo || '').trim().toUpperCase()]
  );
  return rows.map(r => ({ id: r.id, motivo: r.Motivo, opcion: r.OpcionJuridica || r.Motivo }));
}

// Prefijos que llevan confirmación de retiro (los que tienen algún motivo de Jurídica).
async function prefijosConRetiro() {
  const [rows] = await pool.execute(
    'SELECT DISTINCT UPPER(PrefijoJuridica) AS p FROM Config_condicion_retiros WHERE GestionaJuridica = 1 AND PrefijoJuridica IS NOT NULL'
  );
  return rows.map(r => r.p);
}

// Vinculación más reciente del trabajador.
async function vinculacionReciente(identificacion) {
  const [rows] = await pool.execute(
    `SELECT \`Id Vinculación\` AS idVin, \`Identificación\` AS identificacion, Trabajador, Cargo,
            \`Operación\` AS operacion, Estado, \`Fecha de Ingreso\` AS fechaIngreso,
            \`Fecha de Retiro\` AS fechaRetiro, \`Motivo del Retiro\` AS motivo, \`Origen Retiro\` AS origen,
            \`Id Logysign Retiro\` AS idLogysign
       FROM \`Maestro_Vinculación\`
      WHERE \`Identificación\` = ?
      ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1`,
    [String(identificacion)]
  );
  return rows[0] || null;
}

// Valida lo que envía Jurídica antes de crear el registro de LogySign.
// Devuelve { error } o { motivo, vin, advertencias[] }.
async function validarRetiroJuridica({ prefijo, identificacion, idCondicion, fechaRetiro, diasPeriodoPrueba = 60 }) {
  const opciones = await obtenerMotivosJuridica(prefijo);
  if (!opciones.length) return { error: 'Este documento no tiene motivos de retiro configurados' };
  const elegido = opciones.length === 1 ? opciones[0] : opciones.find(o => String(o.id) === String(idCondicion));
  if (!elegido) return { error: 'Seleccione el tipo de terminación' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fechaRetiro || ''))) return { error: 'La Fecha de Retiro es obligatoria' };

  const vin = await vinculacionReciente(identificacion);
  if (!vin) return { error: 'El trabajador no tiene vinculación en Maestro_Vinculación' };
  const ingreso = aIso(vin.fechaIngreso);
  if (ingreso && fechaRetiro < ingreso) {
    return { error: `La Fecha de Retiro no puede ser anterior a la Fecha de Ingreso (${ingreso})` };
  }

  const advertencias = [];
  if (String(prefijo).toUpperCase() === 'TCRP' && ingreso) {
    const dias = diasEntre(ingreso, fechaRetiro);
    if (dias > diasPeriodoPrueba) {
      advertencias.push(`Entre la Fecha de Ingreso (${ingreso}) y la Fecha de Retiro hay ${dias} días: supera los ${diasPeriodoPrueba} días del periodo de prueba.`);
    }
  }
  if (vin.origen !== 'Juridica' && vin.motivo && !['si', ''].includes(normalizarTexto(vin.motivo))) {
    advertencias.push(`La operación ya había registrado el retiro (${aIso(vin.fechaRetiro) || 'sin fecha'}, ${vin.motivo}). Se reemplaza por lo que confirma Jurídica.`);
  }
  return { motivo: { id: elegido.id, nombre: elegido.motivo }, vin, advertencias };
}

// Escribe el retiro en la vinculación. Devuelve { aplicado, programado, anterior, vin }.
async function confirmarRetiroJuridica({ idLogysign, identificacion, motivo, fechaRetiro, usuario }) {
  const vin = await vinculacionReciente(identificacion);
  if (!vin) throw new Error('El trabajador no tiene vinculación en Maestro_Vinculación');

  const anterior = {
    estado: vin.Estado, fechaRetiro: aIso(vin.fechaRetiro), motivo: vin.motivo,
    origen: vin.origen, idLogysign: vin.idLogysign,
  };
  const programado = fechaRetiro > hoyBogota();
  const ahora = fechaHoraBogota();

  await auditoria.editarFila(await auditoria.contextoDeUsuario(null, usuario), auditoria.metaVinculacion(vin.idVin, 'Retiros (Jurídica)', `Retiro por Jurídica: ${motivo.nombre}`), (conn) => conn.execute(
    `UPDATE \`Maestro_Vinculación\`
        SET \`Fecha de Retiro\` = ?, \`Motivo del Retiro\` = ?, \`Origen Retiro\` = 'Juridica',
            \`Id Logysign Retiro\` = ?, \`Fecha Actualización\` = ?, Usuario = ?
            ${programado ? '' : ", Estado = 'Retirado'"}
      WHERE \`Id Vinculación\` = ?`,
    [fechaRetiro, motivo.nombre, idLogysign, ahora, usuario, vin.idVin]
  ));
  await pool.execute(
    `UPDATE Dynamic_Logysign
        SET id_condicion_retiro = ?, fecha_retiro = ?, retiro_confirmado_por = ?,
            retiro_confirmado_en = ?, retiro_aplicado_en = ?
      WHERE id = ?`,
    [motivo.id, fechaRetiro, usuario, ahora, programado ? null : ahora, idLogysign]
  );
  // Cómo estaba la vinculación antes: si se elimina el documento en LogySign, se vuelve a esto.
  try {
    await pool.execute('UPDATE Dynamic_Logysign SET retiro_anterior = ? WHERE id = ?', [JSON.stringify(anterior), idLogysign]);
  } catch (err) {
    console.warn('[retiroJuridica] No se guardó el estado anterior de la vinculación:', err.message);
  }
  if (!programado) programarRellenoVinculacion(vin.idVin, [anterior.fechaRetiro].filter(Boolean));
  return { aplicado: !programado, programado, anterior, vin };
}

// Tarea programada: pasa a Retirado los retiros de Jurídica cuya fecha ya llegó.
// Devuelve la lista de retiros aplicados (para notificar).
async function aplicarRetirosProgramados() {
  const aplicados = [];
  try {
    // Se toma la Fecha de Retiro de la vinculación (Nómina pudo ajustarla después de Jurídica)
    const [rows] = await pool.execute(
      `SELECT \`Id Vinculación\` AS idVin, \`Identificación\` AS identificacion, Trabajador, Cargo,
              \`Operación\` AS operacion, \`Fecha de Ingreso\` AS fechaIngreso, \`Fecha de Retiro\` AS fechaRetiro,
              \`Motivo del Retiro\` AS motivo, \`Id Logysign Retiro\` AS idLogysign
         FROM \`Maestro_Vinculación\`
        WHERE \`Origen Retiro\` = 'Juridica' AND Estado <> 'Retirado'
          AND \`Fecha de Retiro\` IS NOT NULL AND \`Fecha de Retiro\` <= ?`,
      [hoyBogota()]
    );
    for (const v of rows) {
      const ahora = fechaHoraBogota();
      const [upd] = await auditoria.editarFila(auditoria.contextoProceso('Retiro programado (Jurídica)'), auditoria.metaVinculacion(v.idVin, 'Retiros (Jurídica)', 'Se cumplió la fecha de retiro programada'), (conn) => conn.execute(
        "UPDATE `Maestro_Vinculación` SET Estado = 'Retirado', `Fecha Actualización` = ? WHERE `Id Vinculación` = ? AND Estado <> 'Retirado'",
        [ahora, v.idVin]
      ));
      // La tarea corre en los dos servicios de producción (y puede haber varias instancias): solo
      // notifica la que de verdad cambió el Estado, para que el correo no salga repetido.
      if (!upd.affectedRows) continue;
      let confirmadoPor = null;
      if (v.idLogysign) {
        await pool.execute('UPDATE Dynamic_Logysign SET retiro_aplicado_en = ? WHERE id = ?', [ahora, v.idLogysign]);
        const [l] = await pool.execute('SELECT retiro_confirmado_por FROM Dynamic_Logysign WHERE id = ?', [v.idLogysign]);
        confirmadoPor = l.length ? l[0].retiro_confirmado_por : null;
      }
      programarRellenoVinculacion(v.idVin);
      aplicados.push({ ...v, fechaRetiro: aIso(v.fechaRetiro), confirmadoPor });
      console.log(`[retiroJuridica] Retiro programado aplicado: ${v.identificacion} (${aIso(v.fechaRetiro)})`);
    }
  } catch (err) {
    console.error('[retiroJuridica] Error aplicando retiros programados:', err.message);
  }
  return aplicados;
}

// Deshace el retiro que marcó un documento de LogySign cuando ese documento se elimina.
// Recibe la conexión de la transacción que borra el registro, para que las dos cosas queden juntas.
// Solo revierte si la vinculación todavía apunta a ese documento (Id Logysign Retiro): si después
// Jurídica envió otro documento o Nómina cambió el retiro, no se toca.
// Devuelve null si no había nada que revertir, o { idVin, vin, anuladoFecha, anuladoMotivo, restaurado }.
async function revertirRetiroJuridica(conn, idLogysign, usuario) {
  const [lRows] = await conn.execute('SELECT * FROM Dynamic_Logysign WHERE id = ? LIMIT 1', [idLogysign]);
  if (!lRows.length || !lRows[0].retiro_confirmado_en) return null;
  const [vRows] = await conn.execute(
    `SELECT \`Id Vinculación\` AS idVin, \`Identificación\` AS identificacion, Trabajador, Cargo,
            \`Operación\` AS operacion, Estado, \`Fecha de Ingreso\` AS fechaIngreso,
            \`Fecha de Retiro\` AS fechaRetiro, \`Motivo del Retiro\` AS motivo
       FROM \`Maestro_Vinculación\`
      WHERE \`Id Logysign Retiro\` = ? AND \`Origen Retiro\` = 'Juridica'
      LIMIT 1 FOR UPDATE`,
    [idLogysign]
  );
  if (!vRows.length) return null;
  const vin = vRows[0];

  // Estado anterior guardado al confirmar. Sin él (registros de antes de este cambio): Activo y sin retiro.
  let ant = null;
  try { ant = lRows[0].retiro_anterior ? JSON.parse(lRows[0].retiro_anterior) : null; } catch (_) { ant = null; }
  const restaurado = {
    estado: (ant && ant.estado) || 'Activo',
    fechaRetiro: (ant && ant.fechaRetiro) || null,
    motivo: ant && ant.motivo != null ? ant.motivo : null,
    origen: (ant && ant.origen) || null,
    idLogysign: (ant && ant.idLogysign) || null,
  };

  await auditoria.editarFilaEn(conn, await auditoria.contextoDeUsuario(null, usuario),
    auditoria.metaVinculacion(vin.idVin, 'Retiros (Jurídica)', 'Se anuló el retiro por Jurídica'),
    (c) => c.execute(
    `UPDATE \`Maestro_Vinculación\`
        SET Estado = ?, \`Fecha de Retiro\` = ?, \`Motivo del Retiro\` = ?, \`Origen Retiro\` = ?,
            \`Id Logysign Retiro\` = ?, \`Fecha Actualización\` = ?, Usuario = ?
      WHERE \`Id Vinculación\` = ?`,
    [restaurado.estado, restaurado.fechaRetiro, restaurado.motivo, restaurado.origen,
     restaurado.idLogysign, fechaHoraBogota(), usuario, vin.idVin]
  ));
  return { idVin: vin.idVin, vin, anuladoFecha: aIso(vin.fechaRetiro), anuladoMotivo: vin.motivo, restaurado };
}

module.exports = {
  obtenerMotivosJuridica,
  prefijosConRetiro,
  validarRetiroJuridica,
  confirmarRetiroJuridica,
  aplicarRetirosProgramados,
  revertirRetiroJuridica,
  hoyBogota,
};
