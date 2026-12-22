const { poolRegistro } = require('./db');
const config = require('./config');

// Aprobación de fichas. El rol Sistema revisa todas; los demás solo las áreas donde están
// listados en Config_Parametros asistente / Gobierno / "Revisores fichas: <area>".
const AREAS = ['sistema', 'nomina', 'sst', 'talenthub', 'facturacion', 'inventario', 'contabilidad', 'juridica'];

async function areasQueRevisa(ia) {
  if (config.normalizar(ia.rol) === 'sistema') return [...AREAS];
  const areas = [];
  for (const area of AREAS) {
    const ids = await config.revisoresDeArea(area);
    if (ids.some((id) => config.normalizar(id) === config.normalizar(ia.usuarioId))) areas.push(area);
  }
  return areas;
}

async function listarFichas(areas) {
  if (!areas.length) return [];
  const ph = areas.map(() => '?').join(',');
  const [rows] = await poolRegistro().execute(
    `SELECT id, clave, modulo, seccion, tipo, titulo, contenido, estado, version, revisor_area, aprobada_por, fecha_aprobacion, actualizado
     FROM IA_Fichas WHERE revisor_area IN (${ph}) ORDER BY FIELD(estado, 'borrador', 'aprobada', 'retirada'), modulo, clave`,
    areas
  );
  return rows;
}

// Cambia el estado solo si la ficha es de un área que el usuario revisa.
async function cambiarEstado(ia, fichaId, accion) {
  const areas = await areasQueRevisa(ia);
  if (!areas.length) return { ok: false, status: 403, error: 'No tiene permiso para revisar fichas.' };
  const ph = areas.map(() => '?').join(',');
  let res;
  if (accion === 'aprobar') {
    [res] = await poolRegistro().execute(
      `UPDATE IA_Fichas SET estado = 'aprobada', aprobada_por = ?, fecha_aprobacion = NOW()
       WHERE id = ? AND estado = 'borrador' AND revisor_area IN (${ph})`,
      [ia.usuarioId, fichaId, ...areas]
    );
  } else if (accion === 'devolver') {
    [res] = await poolRegistro().execute(
      `UPDATE IA_Fichas SET estado = 'borrador', aprobada_por = NULL, fecha_aprobacion = NULL
       WHERE id = ? AND estado = 'aprobada' AND revisor_area IN (${ph})`,
      [fichaId, ...areas]
    );
  } else {
    return { ok: false, status: 400, error: 'Acción no válida.' };
  }
  if (res.affectedRows !== 1) return { ok: false, status: 409, error: 'La ficha no está en un estado que permita esa acción o no es de su área.' };
  return { ok: true };
}

module.exports = { AREAS, areasQueRevisa, listarFichas, cambiarEstado };
