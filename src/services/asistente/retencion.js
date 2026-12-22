// Retención (Ley 1581: conservar solo lo necesario). Borra, por lotes:
//   - mensajes con más de N días (Config: "Días de conservación de conversaciones", 90),
//   - conversaciones que quedaron sin mensajes y llevan más de N días sin actividad,
//   - bitácora con más de M meses ("Meses de conservación de la bitácora", 12),
//   - enlaces y sesiones vencidos hace más de un día.
// Solo toca tablas IA_* del asistente (ia_registro no puede borrar nada más). Nunca borra fichas.
const { poolRegistro } = require('./db');
const config = require('./config');

const LOTE = 5000;

async function borrarPorLotes(sql, params) {
  let total = 0;
  for (;;) {
    const [res] = await poolRegistro().execute(`${sql} LIMIT ${LOTE}`, params);
    total += res.affectedRows;
    if (res.affectedRows < LOTE) return total;
  }
}

async function limpiar() {
  const dias = await config.numero('Retencion', 'Días de conservación de conversaciones');
  const meses = await config.numero('Retencion', 'Meses de conservación de la bitácora');
  const r = {};
  r.mensajes = await borrarPorLotes('DELETE FROM IA_Mensajes WHERE creado < NOW() - INTERVAL ? DAY', [dias]);
  r.conversaciones = await borrarPorLotes(
    `DELETE FROM IA_Conversaciones WHERE actualizado < NOW() - INTERVAL ? DAY
     AND NOT EXISTS (SELECT 1 FROM IA_Mensajes m WHERE m.conversacion_id = IA_Conversaciones.id)`, [dias]
  );
  r.bitacora = await borrarPorLotes('DELETE FROM IA_Bitacora WHERE creado < NOW() - INTERVAL ? MONTH', [meses]);
  r.enlaces = await borrarPorLotes('DELETE FROM IA_Enlaces WHERE expira < NOW() - INTERVAL 1 DAY', []);
  r.sesiones = await borrarPorLotes('DELETE FROM IA_Sesiones WHERE expira < NOW() - INTERVAL 1 DAY', []);
  // Consumo de perfiles: basta con el mes en curso para el tope; se guarda 13 meses como referencia.
  // Operaciones: son trazabilidad, se conservan como la bitácora. Las pendientes que vencieron se marcan.
  // Si las tablas aún no existen (migración sin ejecutar), se omiten.
  for (const [clave, sql, params] of [
    ['consumo', 'DELETE FROM IA_Consumo WHERE creado < NOW() - INTERVAL 13 MONTH', []],
    ['operaciones', 'DELETE FROM IA_Operaciones WHERE creado < NOW() - INTERVAL ? MONTH', [meses]],
  ]) {
    try { r[clave] = await borrarPorLotes(sql, params); } catch (e) { if (!['ER_NO_SUCH_TABLE', 'ER_TABLEACCESS_DENIED_ERROR'].includes(e.code)) throw e; }
  }
  try {
    const [v] = await poolRegistro().execute(
      "UPDATE IA_Operaciones SET estado = 'vencida' WHERE estado = 'pendiente' AND expira < NOW()");
    r.vencidas = v.affectedRows;
  } catch (e) { if (!['ER_NO_SUCH_TABLE', 'ER_TABLEACCESS_DENIED_ERROR'].includes(e.code)) throw e; }
  return r;
}

// Tarea diaria. Va dentro del bloque de app.js que respeta DISABLE_BACKGROUND_JOBS.
async function tareaRetencion() {
  try {
    const r = await limpiar();
    console.log(`[asistente] retención: ${JSON.stringify(r)}`);
  } catch (err) {
    console.error(`[asistente] retención: ${err.message}`);
  }
}

module.exports = { limpiar, tareaRetencion };
