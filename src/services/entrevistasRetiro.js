// Parámetros y campana de Talent Hub › Entrevistas de Retiro.
// Config_Parametros Modulo 'talenthub', Seccion 'Entrevistas de Retiro'
// (migraciones/2026-11-19_talenthub_entrevistas_retiro.sql y 2026-12-03_talenthub_entrevistas_retiro_reporte.sql).
// Sin la fila se usan los roles y límites por defecto.
const pool = require('./db');

const SECCION = 'Entrevistas de Retiro';
const P_REGENERAR = 'Roles que pueden regenerar entrevistas de retiro';
const P_NOTIFICAR = 'Roles notificados de nuevas entrevistas de retiro';
const P_DESCARGAR = 'Roles que pueden descargar reporte de entrevistas de retiro';
const P_LIMITE_EXCEL = 'Límite de filas reporte Excel - Entrevistas de Retiro';
const P_LIMITE_CSV = 'Límite de filas reporte CSV - Entrevistas de Retiro';
const LIMITES_DEFECTO = { excel: 10000, csv: 100000 };
const ROLES_DEFECTO = 'Sistema, CoorSelección, Directorth, Juridica, Nomina';

const normalizar = (v) => String(v || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

async function listaRoles(concepto) {
  try {
    const [rows] = await pool.execute(
      "SELECT Parametro FROM Config_Parametros WHERE Modulo = 'talenthub' AND Seccion = ? AND Concepto = ? LIMIT 1",
      [SECCION, concepto]
    );
    const valor = rows.length ? String(rows[0].Parametro || '') : ROLES_DEFECTO;
    return valor.split(',').map((r) => r.trim()).filter(Boolean);
  } catch (_) {
    return ROLES_DEFECTO.split(',').map((r) => r.trim());
  }
}

async function puedeRegenerarEntrevistas(rol) {
  const r = normalizar(rol);
  return !!r && (await listaRoles(P_REGENERAR)).some((x) => normalizar(x) === r);
}

async function puedeDescargarEntrevistas(rol) {
  const r = normalizar(rol);
  return !!r && (await listaRoles(P_DESCARGAR)).some((x) => normalizar(x) === r);
}

// Límites de filas del reporte (Condición 'Filas'). Sin la fila o con un valor inválido → por defecto.
async function limitesReporteEntrevistas() {
  const limites = { ...LIMITES_DEFECTO };
  try {
    const [rows] = await pool.execute(
      "SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = 'talenthub' AND Seccion = ? AND Concepto IN (?, ?)",
      [SECCION, P_LIMITE_EXCEL, P_LIMITE_CSV]
    );
    rows.forEach((r) => {
      const n = parseInt(r.Parametro, 10);
      if (!(n > 0)) return;
      if (r.Concepto === P_LIMITE_EXCEL) limites.excel = n;
      if (r.Concepto === P_LIMITE_CSV) limites.csv = n;
    });
  } catch (err) {
    console.error('[entrevistasRetiro] No se pudieron leer los límites del reporte:', err.message);
  }
  return limites;
}

// Preguntas cerradas con sus opciones de mejor a peor (las mismas de la pantalla, el formulario y el PDF)
const PREGUNTAS = [
  { k: 'relacion_jefe', l: 'Relación con jefe inmediato', ops: ['Excelente', 'Buena', 'Regular', 'Deficiente'] },
  { k: 'relacion_companeros', l: 'Relación con compañeros', ops: ['Excelente', 'Buena', 'Regular', 'Deficiente'] },
  { k: 'claridad_funciones', l: 'Claridad en funciones', ops: ['Muy claras', 'Claras', 'Poco claras', 'Nada claras'] },
  { k: 'condiciones_trabajo', l: 'Condiciones de trabajo', ops: ['Muy adecuadas', 'Adecuadas', 'Poco adecuadas', 'Inadecuadas'] },
  { k: 'satisfaccion_sueldo', l: 'Sueldo percibido', ops: ['Muy satisfactorio', 'Satisfactorio', 'Poco satisfactorio', 'Insatisfactorio'] },
  { k: 'satisfaccion_beneficios', l: 'Beneficios adicionales', ops: ['Muy satisfactorios', 'Satisfactorios', 'Poco satisfactorios', 'Insatisfactorios'] },
  { k: 'oportunidad_formacion', l: 'Formación y capacitación', ops: ['Excelentes', 'Buenas', 'Regulares', 'Escasas'] },
  { k: 'oportunidad_crecimiento', l: 'Crecimiento y ascenso', ops: ['Excelentes', 'Buenas', 'Regulares', 'Escasas'] },
];

// Índice de satisfacción de una entrevista: 100 = todo en la mejor opción, 0 = todo en la peor (igual que la pantalla)
function indiceSatisfaccion(r) {
  const niveles = PREGUNTAS.map((p) => p.ops.indexOf(r[p.k])).filter((n) => n >= 0);
  if (!niveles.length) return null;
  return Math.round(niveles.reduce((s, n) => s + (3 - n) / 3, 0) / niveles.length * 100);
}

// Campana: una notificación por usuario de los roles configurados cuando un trabajador diligencia
// su entrevista. No falla el envío del formulario si algo sale mal.
async function notificarNuevaEntrevista({ idEvaluacion, vin, urlPdf, motivoPrincipal }) {
  try {
    const roles = await listaRoles(P_NOTIFICAR);
    if (!roles.length) return;
    const [usuarios] = await pool.execute(
      `SELECT ID FROM Maestro_Usuarios WHERE Rol IN (${roles.map(() => '?').join(',')})`, roles
    );
    const partes = String(vin.Trabajador || '').split(' ** ');
    const nombre = (partes.length > 1 ? partes[1] : vin.Trabajador || '').trim();
    const motivo = String(motivoPrincipal || '').trim();
    for (const u of usuarios) {
      await pool.execute(
        `INSERT INTO Maestro_notificaciones
           (usuario_id, modulo, subtipo, referencia_id, identificacion_trabajador, nombre_trabajador,
            operacion, regional, titulo, mensaje, url_doc, leido, fecha_creacion)
         SELECT ?, 'entrevistasretiro', 'entrevista', ?, ?, ?, ?, ?, 'Nueva entrevista de retiro', ?, ?, 0, NOW()
          WHERE NOT EXISTS (SELECT 1 FROM Maestro_notificaciones WHERE usuario_id = ? AND modulo = 'entrevistasretiro' AND referencia_id = ?)`,
        [u.ID, idEvaluacion, String(vin['Identificación'] || ''), nombre, vin['Operación'] || null, vin.Regional || null,
          `${nombre} diligenció su entrevista de retiro${motivo ? ` (motivo: ${motivo})` : ''}.`, urlPdf || null,
          u.ID, idEvaluacion]
      );
    }
  } catch (err) {
    console.error('[entrevistasRetiro] No se pudo crear la notificación:', err.message);
  }
}

module.exports = {
  puedeRegenerarEntrevistas, puedeDescargarEntrevistas, limitesReporteEntrevistas, notificarNuevaEntrevista,
  indiceSatisfaccion, PREGUNTAS, ROLES_DEFECTO, LIMITES_DEFECTO, P_REGENERAR, P_NOTIFICAR, P_DESCARGAR, P_LIMITE_EXCEL, P_LIMITE_CSV, SECCION,
};
