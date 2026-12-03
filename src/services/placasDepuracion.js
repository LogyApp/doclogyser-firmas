'use strict';

// ── Depuración nocturna del maestro de placas (Maestro_Placas) ──────────────
// Reemplaza el evento de MySQL evt_depurar_pl1_servicios / procedimiento DepurarPL1Servicios, que fallaba
// todas las noches desde abril de 2026: al llenar el NIT de una placa chocaba con el índice único
// uq_placa_nit (misma placa y mismo NIT) y se detenía sin que nadie se enterara.
//
// Cada noche (21:00, hora de Colombia), en un solo servidor (reclamarTareaDiaria):
//   1. Quita el NIT de consumidor final (222222222222) de las placas.
//   2. Completa el NIT de las placas de CONTADO que no lo tienen, con el NIT del recibo más reciente que
//      tenga un servicio con esa placa (PL1). Respaldo: el texto de placa del recibo (datos de AppSheet).
//      Las placas de CRÉDITO no se tocan: su NIT es el del cliente crédito y se asigna al crearlas.
//   3. Si ya existe otra fila de la misma placa con ese NIT, la fila sin NIT sobra: se UNIFICA (sus
//      servicios pasan a la otra fila, que hereda los datos que le falten, y la fila sin NIT se borra).
//   4. Control: servicios cuya placa (PL1) ya no existe. Hoy la app actualiza esas referencias al unificar o
//      borrar placas, así que no debería haber; si aparecen, se corrigen y se reportan.
// Todo queda en la Auditoría de cambios (proceso "Depuración nocturna de placas") y en los logs.
// Con { seco: true } solo cuenta lo que haría, sin cambiar nada.

const pool = require('./db');
const auditoria = require('./auditoria');
const { reclamarTareaDiaria, terminarTareaDiaria } = require('./tareaProgramadaUnica');

const NIT_CONSUMIDOR_FINAL = 222222222222;
const TAREA = 'depuracion_placas';
const HORA = 21;   // hora de Colombia
const MINUTO = 0;
const MAX_FILAS_POR_NOCHE = 20000;
const PROCESO = 'Depuración nocturna de placas';

// NIT que se puede guardar en una placa (consumidor final y 0 no identifican a nadie)
function nitParaPlaca(nit) {
  if (nit === undefined || nit === null || nit === '') return null;
  const n = Number(String(nit).replace(/[^0-9]/g, ''));
  if (!n || n === NIT_CONSUMIDOR_FINAL) return null;
  return n;
}

const metaPlaca = (id, motivo) => ({
  modulo: 'facturacion', seccion: 'Maestro placas', tabla: 'Maestro_Placas', llave: 'ID', registroId: id,
  referencia: (f) => f && f.Placa, motivo,
});

function vacio(v) {
  return v === undefined || v === null || String(v).trim() === '';
}

// Placas de contado sin NIT y el NIT que les corresponde (recibo más reciente)
async function candidatasSinNit(ejecutor = pool) {
  const [rows] = await ejecutor.query(
    `WITH por_servicio AS (
       SELECT s.PL1 AS id, r.Nit,
              ROW_NUMBER() OVER (PARTITION BY s.PL1 ORDER BY r.Fecha DESC, r.IdRecibo DESC) AS rn
         FROM Dynamic_Servicios s
         JOIN Dynamic_Recibos r ON r.IdRecibo = s.IdRecibo
         JOIN Maestro_Placas mp ON mp.ID = s.PL1 AND (mp.Nit IS NULL OR mp.Nit = 0)
        WHERE r.Nit IS NOT NULL AND r.Nit NOT IN (0, ?)
     ),
     por_texto AS (
       SELECT UPPER(TRIM(Placa)) AS placa, Nit,
              ROW_NUMBER() OVER (PARTITION BY UPPER(TRIM(Placa)) ORDER BY Fecha DESC, IdRecibo DESC) AS rn
         FROM Dynamic_Recibos
        WHERE Placa IS NOT NULL AND TRIM(Placa) <> '' AND Nit IS NOT NULL AND Nit NOT IN (0, ?)
     )
     SELECT mp.ID AS id, UPPER(TRIM(mp.Placa)) AS placa,
            COALESCE(ps.Nit, pt.Nit) AS nit,
            IF(ps.Nit IS NOT NULL, 'servicio', 'placa del recibo') AS fuente
       FROM Maestro_Placas mp
       LEFT JOIN por_servicio ps ON ps.id = mp.ID AND ps.rn = 1
       LEFT JOIN por_texto pt ON pt.placa = UPPER(TRIM(mp.Placa)) AND pt.rn = 1
      WHERE (mp.Nit IS NULL OR mp.Nit = 0)
        AND COALESCE(mp.\`Cliente Credito\`, '') = ''
        AND COALESCE(mp.\`Tipo Cliente\`, '') <> 'CREDITO'
        AND TRIM(COALESCE(mp.Placa, '')) <> ''
        AND COALESCE(ps.Nit, pt.Nit) IS NOT NULL
      ORDER BY placa, mp.\`Fecha Registro\`, mp.ID
      LIMIT ?`,
    [NIT_CONSUMIDOR_FINAL, NIT_CONSUMIDOR_FINAL, MAX_FILAS_POR_NOCHE]
  );
  return rows;
}

// Une la fila sin NIT (sobra) con la que ya tiene ese NIT. conn: en transacción.
async function unificar(conn, ctx, sobra, conservar) {
  // La fila que se conserva hereda los datos que le falten
  const heredar = {};
  ['Tipo Cliente', 'tipo_vehiculo', 'empleado'].forEach((col) => {
    if (vacio(conservar[col]) && !vacio(sobra[col])) heredar[col] = sobra[col];
  });
  const [mov] = await conn.query('UPDATE Dynamic_Servicios SET PL1 = ? WHERE PL1 = ?', [conservar.ID, sobra.ID]);
  const servicios = mov.affectedRows || 0;
  if (Object.keys(heredar).length) {
    const sets = Object.keys(heredar).map((c) => `\`${c}\` = ?`).join(', ');
    await auditoria.editarFilaEn(conn, ctx, metaPlaca(conservar.ID, `Hereda datos de la placa ${sobra.ID} al unificar`),
      (c) => c.query(`UPDATE Maestro_Placas SET ${sets} WHERE ID = ?`, [...Object.values(heredar), conservar.ID]));
  }
  await auditoria.eliminarFilaEn(conn, ctx,
    metaPlaca(sobra.ID, `Unificada con la placa ${conservar.ID} (mismo NIT ${conservar.Nit}); ${servicios} servicio(s) pasaron a esa placa`),
    (c) => c.query('DELETE FROM Maestro_Placas WHERE ID = ?', [sobra.ID]));
  return servicios;
}

async function ejecutarDepuracionPlacas({ seco = false } = {}) {
  const inicio = Date.now();
  const ctx = auditoria.contextoProceso(PROCESO);
  const r = {
    seco, consumidorFinalQuitados: 0, nitCompletados: 0, filasUnificadas: 0, serviciosReasignados: 0,
    referenciasHuerfanas: 0, referenciasCorregidas: 0, referenciasVaciadas: 0, omitidas: 0, errores: 0,
  };

  // 1. NIT de consumidor final
  const [cf] = await pool.query('SELECT ID FROM Maestro_Placas WHERE Nit = ?', [NIT_CONSUMIDOR_FINAL]);
  for (const { ID } of cf) {
    if (seco) { r.consumidorFinalQuitados++; continue; }
    try {
      await auditoria.editarFila(ctx, metaPlaca(ID, 'Se quita el NIT de consumidor final'),
        (c) => c.query('UPDATE Maestro_Placas SET Nit = NULL WHERE ID = ? AND Nit = ?', [ID, NIT_CONSUMIDOR_FINAL]));
      r.consumidorFinalQuitados++;
    } catch (err) {
      r.errores++;
      console.error(`[placasDepuracion] No se pudo quitar el NIT de consumidor final a ${ID}:`, err.message);
    }
  }

  // 2 y 3. Completar NIT o unificar
  const candidatas = await candidatasSinNit();
  const yaConNit = new Set(); // simulación: placa|nit que quedarían con NIT
  for (const cand of candidatas) {
    const clave = `${cand.placa}|${cand.nit}`;
    if (seco) {
      const [[existe]] = await pool.query(
        'SELECT COUNT(*) AS n FROM Maestro_Placas WHERE UPPER(TRIM(Placa)) = ? AND Nit = ? AND ID <> ?',
        [cand.placa, cand.nit, cand.id]
      );
      if (Number(existe.n) > 0 || yaConNit.has(clave)) r.filasUnificadas++;
      else { r.nitCompletados++; yaConNit.add(clave); }
      continue;
    }
    try {
      await auditoria.conTransaccion(async (conn) => {
        const [[sobra]] = await conn.query('SELECT * FROM Maestro_Placas WHERE ID = ? FOR UPDATE', [cand.id]);
        if (!sobra || !(sobra.Nit == null || Number(sobra.Nit) === 0) || !vacio(sobra['Cliente Credito'])) { r.omitidas++; return; }
        const [[conservar]] = await conn.query(
          'SELECT * FROM Maestro_Placas WHERE UPPER(TRIM(Placa)) = ? AND Nit = ? AND ID <> ? ORDER BY `Fecha Registro` LIMIT 1 FOR UPDATE',
          [cand.placa, cand.nit, cand.id]
        );
        if (conservar) {
          r.serviciosReasignados += await unificar(conn, ctx, sobra, conservar);
          r.filasUnificadas++;
        } else {
          await auditoria.editarFilaEn(conn, ctx, metaPlaca(cand.id, `NIT completado desde el recibo más reciente (${cand.fuente})`),
            (c) => c.query('UPDATE Maestro_Placas SET Nit = ? WHERE ID = ?', [cand.nit, cand.id]));
          r.nitCompletados++;
        }
      });
    } catch (err) {
      // Ej.: la misma placa escrita distinto (espacios internos) choca con el índice único: se deja para revisar
      if (err.code === 'ER_DUP_ENTRY') r.omitidas++;
      else r.errores++;
      console.error(`[placasDepuracion] Placa ${cand.placa} (${cand.id}) con NIT ${cand.nit}:`, err.code || '', err.message);
    }
  }

  // 4. Control: servicios cuya placa ya no existe
  const [[h]] = await pool.query(
    `SELECT COUNT(*) AS n FROM Dynamic_Servicios s LEFT JOIN Maestro_Placas mp ON mp.ID = s.PL1
      WHERE s.PL1 IS NOT NULL AND s.PL1 <> '' AND mp.ID IS NULL`
  );
  r.referenciasHuerfanas = Number(h.n) || 0;
  if (r.referenciasHuerfanas > 0 && !seco) {
    // Se apunta a la placa del mismo texto y NIT del recibo; si no hay, a la más reciente con ese texto; si no, vacío
    const [corr] = await pool.query(
      `UPDATE Dynamic_Servicios s
         JOIN Dynamic_Recibos r ON r.IdRecibo = s.IdRecibo
         LEFT JOIN Maestro_Placas mp_check ON mp_check.ID = s.PL1
         JOIN (SELECT ID, UPPER(TRIM(Placa)) AS placa, Nit,
                      ROW_NUMBER() OVER (PARTITION BY UPPER(TRIM(Placa)) ORDER BY \`Fecha Registro\` DESC, ID) AS rn
                 FROM Maestro_Placas) mp ON mp.placa = UPPER(TRIM(r.Placa)) AND (mp.Nit <=> r.Nit OR mp.rn = 1)
          SET s.PL1 = mp.ID
        WHERE s.PL1 IS NOT NULL AND s.PL1 <> '' AND mp_check.ID IS NULL AND TRIM(COALESCE(r.Placa, '')) <> ''`
    );
    r.referenciasCorregidas = corr.affectedRows || 0;
    const [vac] = await pool.query(
      `UPDATE Dynamic_Servicios s LEFT JOIN Maestro_Placas mp ON mp.ID = s.PL1
          SET s.PL1 = NULL
        WHERE s.PL1 IS NOT NULL AND s.PL1 <> '' AND mp.ID IS NULL`
    );
    r.referenciasVaciadas = vac.affectedRows || 0;
  }

  r.segundos = Math.round((Date.now() - inicio) / 1000);

  // Resumen en la Auditoría de cambios
  if (!seco) {
    try {
      const cambios = {};
      [['NIT de consumidor final quitados', r.consumidorFinalQuitados], ['NIT completados', r.nitCompletados],
        ['Filas unificadas', r.filasUnificadas], ['Servicios reasignados', r.serviciosReasignados],
        ['Servicios con placa inexistente', r.referenciasHuerfanas], ['Omitidas', r.omitidas], ['Errores', r.errores]]
        .forEach(([k, v]) => { cambios[k] = { antes: null, despues: v }; });
      await auditoria.registrar(null, ctx, {
        modulo: 'facturacion', seccion: 'Maestro placas', tabla: 'Maestro_Placas', registroId: 'depuracion-nocturna',
        accion: 'EDITAR', cambios, motivo: `${PROCESO} (${r.segundos} s)`,
      });
    } catch (err) {
      console.error('[placasDepuracion] No se pudo registrar el resumen en la auditoría:', err.message);
    }
  }
  console.log(`[placasDepuracion] ${seco ? 'Simulación' : 'Terminada'}:`, JSON.stringify(r));
  return r;
}

// Al guardar un servicio: si su placa de contado no tiene NIT, se completa con el del recibo en ese momento.
// Si ya existe otra fila de la misma placa con ese NIT, se deja para la depuración nocturna (unificar).
// Nunca hace fallar el guardado del servicio.
async function completarNitPlacaDeServicio(idServicio, ctx = null) {
  try {
    const [[f]] = await pool.query(
      `SELECT s.PL1 AS idPlaca, r.Nit AS nit, mp.Nit AS nitPlaca, UPPER(TRIM(mp.Placa)) AS placa,
              mp.\`Cliente Credito\` AS clienteCredito, mp.\`Tipo Cliente\` AS tipoCliente
         FROM Dynamic_Servicios s
         JOIN Dynamic_Recibos r ON r.IdRecibo = s.IdRecibo
         JOIN Maestro_Placas mp ON mp.ID = s.PL1
        WHERE s.IdServicio = ? LIMIT 1`,
      [idServicio]
    );
    if (!f) return false;
    const nit = nitParaPlaca(f.nit);
    if (!nit || !(f.nitPlaca == null || Number(f.nitPlaca) === 0)) return false;
    if (!vacio(f.clienteCredito) || String(f.tipoCliente || '').toUpperCase() === 'CREDITO' || vacio(f.placa)) return false;
    const [[choque]] = await pool.query(
      'SELECT COUNT(*) AS n FROM Maestro_Placas WHERE UPPER(TRIM(Placa)) = ? AND Nit = ? AND ID <> ?',
      [f.placa, nit, f.idPlaca]
    );
    if (Number(choque.n) > 0) return false;
    await auditoria.editarFila(ctx || auditoria.contextoProceso('Facturación: NIT de la placa desde el recibo'),
      metaPlaca(f.idPlaca, 'NIT completado desde el recibo al guardar el servicio'),
      (c) => c.query('UPDATE Maestro_Placas SET Nit = ? WHERE ID = ? AND (Nit IS NULL OR Nit = 0)', [nit, f.idPlaca]));
    return true;
  } catch (err) {
    console.error(`[placasDepuracion] No se pudo completar el NIT de la placa del servicio ${idServicio}:`, err.code || '', err.message);
    return false;
  }
}

let ultimaFecha = null;
function iniciarProgramadorDepuracionPlacas() {
  console.log('[placasDepuracion] Programador diario iniciado (21:00 hora de Colombia).');
  setInterval(async () => {
    try {
      const ahora = new Date(Date.now() - 5 * 3600000); // Colombia = UTC-5
      const hoy = ahora.toISOString().slice(0, 10);
      if (ahora.getUTCHours() !== HORA || ahora.getUTCMinutes() !== MINUTO || ultimaFecha === hoy) return;
      ultimaFecha = hoy;
      if (!(await reclamarTareaDiaria(TAREA, hoy))) return;
      const r = await ejecutarDepuracionPlacas();
      await terminarTareaDiaria(TAREA, hoy,
        `NIT completados ${r.nitCompletados}, unificadas ${r.filasUnificadas}, consumidor final ${r.consumidorFinalQuitados}, ` +
        `placa inexistente ${r.referenciasHuerfanas}, omitidas ${r.omitidas}, errores ${r.errores}, ${r.segundos} s`);
    } catch (err) {
      console.error('[placasDepuracion] Error en la depuración nocturna:', err.message);
    }
  }, 30000);
}

module.exports = {
  NIT_CONSUMIDOR_FINAL, nitParaPlaca, ejecutarDepuracionPlacas, completarNitPlacaDeServicio,
  iniciarProgramadorDepuracionPlacas, candidatasSinNit,
};
