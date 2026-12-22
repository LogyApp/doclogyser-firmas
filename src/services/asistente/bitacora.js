// Bitácora de consultas de datos: quién consultó qué herramienta, con qué filtros y cuántas personas
// devolvió. NUNCA guarda el resultado ni nombres. Si falla, no interrumpe la respuesta al usuario.
const { poolRegistro } = require('./db');

// Solo se guardan filtros conocidos y cortos (fechas, operación, novedad, agrupación).
const ARGUMENTOS_PERMITIDOS = ['fecha', 'desde', 'hasta', 'operacion', 'novedad', 'agrupar_por', 'consulta'];

function limpiarArgumentos(args) {
  const out = {};
  ARGUMENTOS_PERMITIDOS.forEach((k) => {
    if (args && args[k] != null) out[k] = String(args[k]).slice(0, 120);
  });
  return out;
}

function contarPersonas(resultado) {
  if (!resultado || typeof resultado !== 'object') return null;
  if (Array.isArray(resultado.trabajadores)) return resultado.trabajadores.length;
  if (Array.isArray(resultado.novedades)) return resultado.novedades.length;
  if (Array.isArray(resultado.incapacidades)) return resultado.incapacidades.length;
  return 0;
}

// Ley 1581: las consultas que devolvieron datos de salud quedan marcadas para poder auditarlas aparte.
const devolvioSalud = (estado, resultado) => (estado === 'ok' && resultado && resultado.datos_salud === true ? 1 : 0);

async function registrar({ usuarioId, rol, conversacionId, herramienta, argumentos, resultado, estado }) {
  try {
    await poolRegistro().execute(
      `INSERT INTO IA_Bitacora (usuario_id, rol, conversacion_id, herramienta, argumentos, resultado, personas, salud)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [usuarioId, rol || null, conversacionId || null, String(herramienta).slice(0, 80),
        JSON.stringify(limpiarArgumentos(argumentos)), estado, estado === 'ok' ? contarPersonas(resultado) : null,
        devolvioSalud(estado, resultado)]
    );
  } catch (err) {
    console.error(`[asistente] bitácora: ${err.message}`);
  }
}

module.exports = { registrar, limpiarArgumentos };
