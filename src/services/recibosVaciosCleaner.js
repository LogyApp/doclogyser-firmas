const pool = require('./db');
const { reclamarTareaDiaria, terminarTareaDiaria } = require('./tareaProgramadaUnica');
const { normalizar } = require('./maestroMenu');

// ── Borrado diario de recibos sin servicios ──────────────────────────────────────
// Un recibo puede quedar vacío al pasar sus servicios (en amarillo) a otro recibo. Cada día
// a las 2:00 AM (Colombia) se borran los recibos sin servicios creados antes de hoy; el
// trigger ad_recibos_free_consec devuelve su consecutivo a Maestro_Consecutivos_Pendientes.
// Interruptor en Config_Parametros facturacion / Recibos; si la fila no existe no se borra nada.

const MODULO = 'facturacion';
const SECCION = 'Recibos';
const P_HABILITAR = 'Habilitar borrado automático de recibos sin servicios';
const TAREA = 'recibos_vacios';

// ── Borrado de servicios en Azul de días anteriores ──
// Un servicio Azul lo prellenó el cliente en /facturacion/cliente y el líder no lo completó.
// El enlace es solo para el mismo día: a las 2:00 AM, ANTES de borrar los recibos vacíos, se
// borran los Azules con Fecha anterior a hoy (copia en Historial_Servicios_Azules_Borrados);
// si su recibo queda sin servicios, el borrado de recibos vacíos lo elimina enseguida.
// Interruptor en Config_Parametros facturacion / Cliente; si la fila no existe no se borra nada.
const SECCION_AZULES = 'Cliente';
const P_HABILITAR_AZULES = 'Habilitar borrado automático de servicios azules de días anteriores';
const TAREA_AZULES = 'servicios_azules';

let lastRunDate = null;

async function parametroActivo(seccion, concepto) {
  const [rows] = await pool.execute(
    'SELECT `Concepto`, `Parametro` FROM `Config_Parametros` WHERE `Modulo` = ? AND `Seccion` = ?',
    [MODULO, seccion]
  ).catch(() => [[]]);
  const fila = rows.find((r) => normalizar(r.Concepto) === normalizar(concepto));
  return ['1', 'si', 'sí', 'true'].includes(String(fila?.Parametro || '').trim().toLowerCase());
}
const borradoHabilitado = () => parametroActivo(SECCION, P_HABILITAR);

// hoy: 'YYYY-MM-DD' en Colombia. Se borran los servicios Azules con Fecha anterior a ese día.
async function borrarServiciosAzulesAnteriores(hoy) {
  if (!(await parametroActivo(SECCION_AZULES, P_HABILITAR_AZULES))) return 0;
  const [azules] = await pool.query(
    "SELECT * FROM Dynamic_Servicios WHERE Estado = 'Blue' AND Fecha < ?",
    [hoy]
  );
  if (!azules.length) return 0;
  // Copia antes de borrar; si no se puede guardar, no se borra nada
  await pool.query(
    'INSERT INTO Historial_Servicios_Azules_Borrados (IdServicio, IdRecibo, FechaServicio, Datos) VALUES ?',
    [azules.map((a) => [a.IdServicio, a.IdRecibo, a.Fecha, JSON.stringify(a)])]
  );
  const ids = azules.map((a) => a.IdServicio);
  const [result] = await pool.query(
    "DELETE FROM Dynamic_Servicios WHERE Estado = 'Blue' AND Fecha < ? AND IdServicio IN (?)",
    [hoy, ids]
  );
  console.log(`[serviciosAzules] ${result.affectedRows} servicio(s) azul(es) sin completar borrados (copia en Historial_Servicios_Azules_Borrados).`);
  return result.affectedRows;
}

// hoy: 'YYYY-MM-DD' en Colombia. Se borran los recibos con Fecha anterior a ese día.
async function borrarRecibosVacios(hoy) {
  if (!(await borradoHabilitado())) return 0;
  // Recibos referenciados por tickets se conservan
  const condicion = `r.Fecha < ?
    AND NOT EXISTS (SELECT 1 FROM Dynamic_Servicios s WHERE s.IdRecibo = r.IdRecibo)
    AND NOT EXISTS (SELECT 1 FROM Dynamic_Tickets t WHERE t.idrecibo = r.IdRecibo)`;
  const [vacios] = await pool.execute(
    `SELECT r.IdRecibo, r.\`Consecutivo Recibo\` AS consecutivo, r.\`Operación\` AS operacion
       FROM Dynamic_Recibos r WHERE ${condicion}`,
    [hoy]
  );
  if (!vacios.length) return 0;
  const [result] = await pool.execute(`DELETE r FROM Dynamic_Recibos r WHERE ${condicion}`, [hoy]);
  console.log(`[recibosVacios] ${result.affectedRows} recibo(s) sin servicios borrados:`,
    vacios.map((v) => `${v.consecutivo || v.IdRecibo} (${v.operacion})`).join(', '));
  return result.affectedRows;
}

function iniciarProgramadorRecibosVacios() {
  setInterval(async () => {
    try {
      const nowColombia = new Date(Date.now() - 5 * 3600000);
      const todayStr = nowColombia.toISOString().slice(0, 10);
      if (nowColombia.getUTCHours() === 2 && nowColombia.getUTCMinutes() === 0 && lastRunDate !== todayStr) {
        lastRunDate = todayStr;
        // Solo un servidor la ejecuta (hay dos servicios de Cloud Run con las tareas activas).
        // Primero los servicios Azules de días anteriores, después los recibos que queden vacíos.
        if (await reclamarTareaDiaria(TAREA_AZULES, todayStr)) {
          try {
            const nAzules = await borrarServiciosAzulesAnteriores(todayStr);
            await terminarTareaDiaria(TAREA_AZULES, todayStr, `ok: ${nAzules}`);
          } catch (errAz) {
            console.error('[serviciosAzules] Error en el borrado diario:', errAz.message);
            await terminarTareaDiaria(TAREA_AZULES, todayStr, `error: ${errAz.message}`.slice(0, 200)).catch(() => {});
          }
        }
        if (!(await reclamarTareaDiaria(TAREA, todayStr))) return;
        const n = await borrarRecibosVacios(todayStr);
        await terminarTareaDiaria(TAREA, todayStr, `ok: ${n}`);
      }
    } catch (err) {
      console.error('[recibosVacios] Error en el borrado diario:', err.message);
    }
  }, 30000);
}

module.exports = { borrarRecibosVacios, borrarServiciosAzulesAnteriores, iniciarProgramadorRecibosVacios };
