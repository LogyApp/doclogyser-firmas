const pool = require('./db');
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
            \`Fecha de Retiro\` AS fechaRetiro, \`Motivo del Retiro\` AS motivo, \`Origen Retiro\` AS origen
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

  const anterior = { fechaRetiro: aIso(vin.fechaRetiro), motivo: vin.motivo, origen: vin.origen };
  const programado = fechaRetiro > hoyBogota();
  const ahora = fechaHoraBogota();

  await pool.execute(
    `UPDATE \`Maestro_Vinculación\`
        SET \`Fecha de Retiro\` = ?, \`Motivo del Retiro\` = ?, \`Origen Retiro\` = 'Juridica',
            \`Id Logysign Retiro\` = ?, \`Fecha Actualización\` = ?, Usuario = ?
            ${programado ? '' : ", Estado = 'Retirado'"}
      WHERE \`Id Vinculación\` = ?`,
    [fechaRetiro, motivo.nombre, idLogysign, ahora, usuario, vin.idVin]
  );
  await pool.execute(
    `UPDATE Dynamic_Logysign
        SET id_condicion_retiro = ?, fecha_retiro = ?, retiro_confirmado_por = ?,
            retiro_confirmado_en = ?, retiro_aplicado_en = ?
      WHERE id = ?`,
    [motivo.id, fechaRetiro, usuario, ahora, programado ? null : ahora, idLogysign]
  );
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
      await pool.execute(
        "UPDATE `Maestro_Vinculación` SET Estado = 'Retirado', `Fecha Actualización` = ? WHERE `Id Vinculación` = ? AND Estado <> 'Retirado'",
        [ahora, v.idVin]
      );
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

module.exports = {
  obtenerMotivosJuridica,
  prefijosConRetiro,
  validarRetiroJuridica,
  confirmarRetiroJuridica,
  aplicarRetirosProgramados,
  hoyBogota,
};
