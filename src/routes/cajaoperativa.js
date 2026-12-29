const express = require('express');
const path = require('path');
const crypto = require('crypto');
const { v4: uuidv4 } = require('uuid');
const pool = require('../services/db');
const auditoria = require('../services/auditoria');

// Metadatos de auditoría (Contabilidad › Caja operativa). Se audita lo que se edita o borra.
const metaCaja = (seccion, tabla, llave, id, referencia, motivo) => ({
  modulo: 'contabilidad', seccion: `Caja operativa: ${seccion}`, tabla, llave, registroId: id, referencia, motivo,
});
const metaGasto = (id, motivo) => metaCaja('Gastos', 'Dynamic_gastos', 'idgasto', id,
  (f) => f && [f.tipo_gasto, f.operacion, f.numero_identificacion].filter(Boolean).join(' · '), motivo);
const metaGastoTrabajador = (id, motivo) => metaCaja('Reembolsos', 'Dynamic_gasto_trabajador', 'idgasto_trabajador', id,
  (f) => f && [f.tipo_gasto, f.identificacion].filter(Boolean).join(' · '), motivo);
const metaResponsable = (id, motivo) => metaCaja('Responsables', 'Maestro_responsablegastos', 'idresponsable', id,
  (f) => f && [f.identificacion, f.operacionprincipal].filter(Boolean).join(' · '), motivo);
const { subirSoporteGasto, storage } = require('../services/storage');
const { computarAccesoContabilidad } = require('../services/accesoContabilidad');
const { requerirSesion } = require('../middleware/sesion');
const cajaReintegroDocs = require('../services/cajaReintegroDocs');

function obtenerBaseUrlCaja(req) {
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'https').split(',')[0].trim();
  return `${proto}://${req.get('host')}`;
}

const router = express.Router();

// Rutas públicas de reembolso de trabajadores (/reembolso y sus endpoints sin login de ERP)
// y enlaces firmados con token HMAC de soportes/documentos de reintegro
function esRutaPublicaReembolso(req) {
  const p = req.path || '';
  if (req.baseUrl === '/reembolso' && p === '/') return true;
  if (p === '/reembolso') return true;
  if (p === '/api/soportes/ver') return true;
  if (/^\/reintegro\/[^/]+\/documentos\/?$/.test(p)) return true;
  if (p.startsWith('/api/reembolsos/gasto-trabajador/')) return true;
  if (p.startsWith('/api/reembolsos/firmar-gasto-trabajador/')) return true;
  return false;
}

const exigirSesionCaja = requerirSesion();
router.use((req, res, next) => {
  if (esRutaPublicaReembolso(req)) return next();
  return exigirSesionCaja(req, res, next);
});

// Las rutas internas usan siempre el usuario de la sesión iniciada, no el que llegue en la dirección
// o en el cuerpo (?usuario= / body.usuario), para que nadie actúe en nombre de otro.
router.use((req, res, next) => {
  if (req.sesion && req.sesion.id) {
    if (req.query && typeof req.query === 'object') req.query.usuario = req.sesion.id;
    if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) req.body.usuario = req.sesion.id;
  }
  next();
});

const HTML_REEMBOLSO_PATH = path.join(__dirname, '../views/reembolso/index.html');

// Helper to format date in Colombia time
function getBogotaDateString() {
  const date = new Date(new Date().toLocaleString('en-US', { timeZone: 'America/Bogota' }));
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

// ═════ ACCESO Y ROLES ═════
// Caja Operativa vive en Contabilidad como grupo de subpestañas. Quién ve cada una y con qué alcance
// lo decide Maestro_Menu (contabilidad / Caja_Flujo, Caja_Responsables, Caja_Reintegros,
// Caja_Reembolsos, Caja_Proveedores): 1 = todas las operaciones, 2 = su regional, 3 = su operación.
// Mientras no existan esas filas (migración 2026-11-12_contabilidad_caja_operativa.sql) se usa la
// lista de roles anterior (computarAccesoCajaOperativaFijo).
const SECCIONES_CAJA = ['Caja_Flujo', 'Caja_Responsables', 'Caja_Reintegros', 'Caja_Reembolsos', 'Caja_Proveedores'];
let cacheHayMenuCaja = { valor: null, t: 0 };
async function hayMenuCaja() {
  if (cacheHayMenuCaja.valor !== null && Date.now() - cacheHayMenuCaja.t < 60 * 1000) return cacheHayMenuCaja.valor;
  const [r] = await pool.query("SELECT COUNT(*) AS n FROM Maestro_Menu WHERE Modulo = 'contabilidad' AND Seccion LIKE 'Caja\\_%'");
  cacheHayMenuCaja = { valor: Number(r[0].n) > 0, t: Date.now() };
  return cacheHayMenuCaja.valor;
}

async function computarAccesoCajaOperativa(usuarioId, seccion) {
  if (!usuarioId) return null;
  if (!(await hayMenuCaja())) return computarAccesoCajaOperativaFijo(usuarioId);
  const general = await computarAccesoContabilidad(usuarioId);
  if (!general) return null;
  const propias = SECCIONES_CAJA.filter(sec => general.seccionAcceso[sec] != null);
  if (!propias.length) return null;
  let elegida = seccion && propias.includes(seccion) ? seccion : null;
  if (seccion && !elegida) return null;
  // Sin sección pedida: la de alcance más amplio (1 > 2 > 3)
  if (!elegida) elegida = propias.slice().sort((a, b) => general.seccionAcceso[a] - general.seccionAcceso[b])[0];
  const acceso = await computarAccesoContabilidad(usuarioId, elegida);
  if (acceso) acceso.seccionesCaja = propias;
  return acceso;
}

// Roles con validación contable de gastos (Config_Parametros contabilidad / Caja Operativa)
async function puedeValidarContable(rol) {
  let lista = 'Contabilidad, Sistema';
  try {
    const [r] = await pool.execute(
      'SELECT Parametro FROM Config_Parametros WHERE Modulo = ? AND Seccion = ? AND Concepto = ? LIMIT 1',
      ['contabilidad', 'Caja Operativa', 'Roles que pueden validar gastos']
    );
    if (r.length) lista = r[0].Parametro == null ? '' : String(r[0].Parametro);
  } catch (e) {
    console.error('[CajaOperativa] No se pudo leer Config_Parametros:', e.message);
  }
  const n = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  return lista.split(',').some(x => n(x) === n(rol));
}

// Umbral en pesos para resaltar y filtrar gastos que superan el tope (Config_Parametros contabilidad / Caja Operativa).
// No bloquea el registro; 0 = desactiva el filtro; vacío o ausente = 100000.
async function valorMaximoGasto() {
  let max = 100000;
  try {
    const [r] = await pool.execute(
      'SELECT Parametro FROM Config_Parametros WHERE Modulo = ? AND Seccion = ? AND Concepto = ? LIMIT 1',
      ['contabilidad', 'Caja Operativa', 'Valor máximo permitido por gasto']
    );
    if (r.length && r[0].Parametro != null && String(r[0].Parametro).trim() !== '') {
      const n = Number(String(r[0].Parametro).replace(/[^\d.]/g, ''));
      if (Number.isFinite(n) && n >= 0) max = n;
    }
  } catch (e) {
    console.error('[CajaOperativa] No se pudo leer Valor máximo permitido por gasto:', e.message);
  }
  return max;
}

// Roles que ven en Flujo de Caja el filtro de gastos que superan el tope (default: Contabilidad, Subgerente, Sistema)
async function puedeVerFiltroTope(rol) {
  let lista = 'Contabilidad, Subgerente, Sistema';
  try {
    const [r] = await pool.execute(
      'SELECT Parametro FROM Config_Parametros WHERE Modulo = ? AND Seccion = ? AND Concepto = ? LIMIT 1',
      ['contabilidad', 'Caja Operativa', 'Roles que ven filtro de gastos superiores al tope']
    );
    if (r.length && r[0].Parametro != null && String(r[0].Parametro).trim() !== '') {
      lista = String(r[0].Parametro);
    }
  } catch (e) {
    console.error('[CajaOperativa] No se pudo leer Roles filtro tope:', e.message);
  }
  const n = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  return lista.split(',').some(x => n(x) === n(rol));
}

// Roles que crean, editan y eliminan responsables de caja (Config_Parametros contabilidad / Caja Operativa).
async function puedeEditarResponsables(rol) {
  let lista = 'Sistema, Contabilidad';
  try {
    const [r] = await pool.execute(
      'SELECT Parametro FROM Config_Parametros WHERE Modulo = ? AND Seccion = ? AND Concepto = ? LIMIT 1',
      ['contabilidad', 'Caja Operativa', 'Roles que pueden crear y editar responsables de caja']
    );
    if (r.length) lista = r[0].Parametro == null ? '' : String(r[0].Parametro);
  } catch (e) {
    console.error('[CajaOperativa] No se pudo leer Config_Parametros:', e.message);
  }
  const n = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  return lista.split(',').some(x => n(x) === n(rol));
}

// Roles que editan y eliminan proveedores en Caja Chica (Config_Parametros contabilidad / Caja Operativa).
async function puedeGestionarProveedores(rol) {
  let lista = 'Sistema, Contabilidad';
  try {
    const [r] = await pool.execute(
      'SELECT Parametro FROM Config_Parametros WHERE Modulo = ? AND Seccion = ? AND Concepto = ? LIMIT 1',
      ['contabilidad', 'Caja Operativa', 'Roles que pueden editar y eliminar proveedores']
    );
    if (r.length) lista = r[0].Parametro == null ? '' : String(r[0].Parametro);
  } catch (e) {
    console.error('[CajaOperativa] No se pudo leer Config_Parametros (proveedores):', e.message);
  }
  const n = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  return lista.split(',').some(x => n(x) === n(rol));
}

// Tipos de gasto en los que el tercero es un trabajador que recibe el dinero y debe firmar.
const TIPOS_GASTO_TRABAJADOR = ['Transporte', 'Alimentación'];
const esTipoTrabajador = t => TIPOS_GASTO_TRABAJADOR.includes(String(t || ''));

async function computarAccesoCajaOperativaFijo(usuarioId) {
  if (!usuarioId) return null;
  const [uRows] = await pool.execute(
    'SELECT ID, Nombre, Rol, Regional, Dispositivo, `Operación` FROM Maestro_Usuarios WHERE ID = ?',
    [usuarioId]
  );
  if (!uRows.length) return null;
  const usuario = uRows[0];
  const rol = usuario.Rol || '';

  const ALLOWED_ROLES = [
    'Contabilidad', 'Control', 'Sistema', 
    'Auxiliar', 'AuxInv', 'AuxiliarR', 'AuxiliarRSst', 'Coordinador', 'CoordinadorR'
  ];
  if (!ALLOWED_ROLES.includes(rol)) return null;

  const acceso = {
    usuarioId: usuario.ID,
    usuarioNombre: usuario.Nombre || usuario.ID,
    rol,
    regional: usuario.Regional || '',
    dispositivo: usuario.Dispositivo || '',
    operacion: usuario['Operación'] || '',
    sinFiltro: ['Contabilidad', 'Control', 'Sistema'].includes(rol),
    operacionesFiltro: [],
    opsPorRegional: {},
  };

  let opRows = [];
  if (acceso.sinFiltro) {
    const [rows] = await pool.execute(
      "SELECT OPERACIÓN, REGIONAL FROM Maestro_Operaciones WHERE REGIONAL != 'INACTIVO' ORDER BY REGIONAL, OPERACIÓN"
    );
    opRows = rows;
  } else if (['AuxiliarR', 'AuxiliarRSst', 'CoordinadorR'].includes(rol)) {
    const [rows] = await pool.execute(
      "SELECT DISTINCT OPERACIÓN, REGIONAL FROM Maestro_Operaciones WHERE REGIONAL = ? AND REGIONAL != 'INACTIVO' ORDER BY OPERACIÓN",
      [acceso.regional]
    );
    opRows = rows;
  } else if (acceso.operacion) {
    const [rows] = await pool.execute(
      "SELECT DISTINCT OPERACIÓN, REGIONAL FROM Maestro_Operaciones WHERE OPERACIÓN = ? AND REGIONAL != 'INACTIVO' ORDER BY OPERACIÓN",
      [acceso.operacion]
    );
    opRows = rows;
  }

  acceso.opsPorRegional = {};
  opRows.forEach((row) => {
    const reg = row.REGIONAL || row.Regional;
    const op = row.OPERACIÓN || row.Operación;
    if (reg && op) {
      if (!acceso.opsPorRegional[reg]) acceso.opsPorRegional[reg] = [];
      acceso.opsPorRegional[reg].push(op);
    }
  });
  acceso.operacionesFiltro = opRows.map((row) => row['OPERACIÓN'] || row['Operación']).filter(Boolean);

  return acceso;
}

let lastPeriodVerificationDate = null;

// ═════ AUTOMATED PERIOD GENERATOR ═════
async function verificarYGenerarPeriodos() {
  try {
    const dateStr = getBogotaDateString();
    if (lastPeriodVerificationDate === dateStr) {
      return; // Already checked/generated for today
    }
    
    // 1. Query Maestro_Fechas for current quincena/year mapped to today's date
    const [mfRows] = await pool.execute(
      'SELECT Quincena, Año FROM Maestro_Fechas WHERE Fecha = ? LIMIT 1',
      [dateStr]
    );
    if (!mfRows.length) {
      console.log(`[CajaOperativa] No dates mapping for ${dateStr} in Maestro_Fechas.`);
      return;
    }
    const { Quincena, Año } = mfRows[0];

    // 2. Fetch all responsibles
    const [respRows] = await pool.execute('SELECT * FROM Maestro_responsablegastos');
    if (!respRows.length) return;

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      for (const resp of respRows) {
        // Check if period already exists
        const [existing] = await conn.execute(
          'SELECT idperiodo FROM Dynamic_gastos_periodo WHERE idresponsable = ? AND quincena = ? AND año = ? LIMIT 1',
          [resp.idresponsable, Quincena, Año]
        );
        if (existing.length) continue;

        // Fetch previous period to carry over saldo_final as new saldo_inicial
        const [prevPeriod] = await conn.execute(
          'SELECT saldo_final FROM Dynamic_gastos_periodo WHERE idresponsable = ? ORDER BY fecha_registro DESC LIMIT 1',
          [resp.idresponsable]
        );

        let saldoInicial = resp.base_autorizada;
        if (prevPeriod.length) {
          saldoInicial = prevPeriod[0].saldo_final;
        }

        const idperiodo = uuidv4();
        await conn.execute(
          `INSERT INTO Dynamic_gastos_periodo 
           (idperiodo, quincena, año, saldo_inicial, saldo_final, idresponsable, observaciones, usuario)
           VALUES (?, ?, ?, ?, ?, ?, 'Generación automática', 'Sistema')`,
          [idperiodo, Quincena, Año, saldoInicial, saldoInicial, resp.idresponsable]
        );
        console.log(`[CajaOperativa] Auto-generated period for responsible ${resp.idresponsable} (${Quincena} - ${Año})`);
      }

      await conn.commit();
      lastPeriodVerificationDate = dateStr;
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }
  } catch (err) {
    console.error('[CajaOperativa] Error generating automatic periods:', err);
  }
}

// Resolves responsible names from Maestro_Vinculación
// CO de cada operación (Maestro_Operaciones.`CODIGO CO SIESA`), para mostrarlo junto al número de caja.
async function mapaCoSiesa() {
  const [rows] = await pool.query('SELECT `OPERACIÓN` AS op, `CODIGO CO SIESA` AS co FROM Maestro_Operaciones');
  const m = {};
  rows.forEach(r => { if (r.op != null) m[String(r.op).trim().toLowerCase()] = r.co == null ? '' : String(r.co); });
  return m;
}
const coDe = (mapa, op) => mapa[String(op || '').trim().toLowerCase()] || '';
// CO de la caja: el propio del responsable (co_caja) si lo tiene; si no, el de su operación.
const coCaja = (mapa, coPropio, op) => (coPropio != null && String(coPropio).trim() !== '') ? String(coPropio).trim() : coDe(mapa, op);
// CO propio de la caja: opcional, solo dígitos (máx. 10).
function validarCoCaja(valor) {
  if (valor === undefined || valor === null || String(valor).trim() === '') return { co: null };
  const v = String(valor).trim();
  if (!/^\d{1,10}$/.test(v)) return { error: 'El CO de la caja debe tener solo números.' };
  return { co: v };
}

// Número de caja: entero positivo opcional y sin repetir entre responsables.
async function validarNumeroCaja(valor, idExcluir) {
  if (valor === undefined || valor === null || String(valor).trim() === '') return { numero: null };
  const n = Number(valor);
  if (!Number.isInteger(n) || n <= 0) return { error: 'El número de caja debe ser un número entero mayor que cero.' };
  const [r] = await pool.execute(
    'SELECT idresponsable FROM Maestro_responsablegastos WHERE numero_caja = ? AND idresponsable <> ? LIMIT 1',
    [n, idExcluir || '']
  );
  if (r.length) return { error: `La caja número ${n} ya está asignada a otro responsable.` };
  return { numero: n };
}

async function obtenerNombresResponsables(identificaciones) {
  if (!identificaciones || identificaciones.length === 0) return {};
  try {
    const placeholders = identificaciones.map(() => '?').join(',');
    const [rows] = await pool.execute(
      `SELECT Identificación, Trabajador 
       FROM Maestro_Vinculación 
       WHERE Identificación IN (${placeholders})`,
      identificaciones
    );
    const map = {};
    for (const r of rows) {
      const ident = r.Identificación;
      const trab = r.Trabajador;
      if (!ident || !trab) continue;
      const parts = trab.split(' ** ');
      map[ident] = parts.length > 1 ? parts[1].trim() : trab.trim();
    }
    return map;
  } catch (err) {
    console.error('[CajaOperativa] Error looking up names in Maestro_Vinculación:', err);
    return {};
  }
}

// Recalculates and updates saldo_inicial and saldo_final for ALL periods of a responsible chronologically
async function recalcularTodosLosSaldosResponsable(idresponsable, conn = pool) {
  try {
    // 1. Get base authorized
    const [respRows] = await conn.execute(
      'SELECT base_autorizada FROM Maestro_responsablegastos WHERE idresponsable = ? LIMIT 1',
      [idresponsable]
    );
    if (!respRows.length) return;
    const baseAutorizada = Number(respRows[0].base_autorizada);

    // 2. Get all periods of this responsible, sorted chronologically using Maestro_Fechas
    const [periods] = await conn.execute(
      `SELECT p.idperiodo, p.quincena, p.año,
              (SELECT MIN(Fecha) FROM Maestro_Fechas WHERE Quincena = p.quincena AND Año = p.año) AS min_fecha
       FROM Dynamic_gastos_periodo p
       WHERE p.idresponsable = ?
       ORDER BY min_fecha ASC, p.fecha_registro ASC`,
      [idresponsable]
    );

    let currentSaldoInicial = baseAutorizada;

    for (const p of periods) {
      const idperiodo = p.idperiodo;

      // 3. Compute dynamic reintegros for this period
      const [reintRows] = await conn.execute(
        `SELECT COALESCE(SUM(r.valor), 0) AS total_reintegros
         FROM Dynamic_gastos_reintegro r
         JOIN Dynamic_gastos_periodo gp ON gp.idresponsable = r.idresponsable
         JOIN Maestro_Fechas mf ON mf.Fecha = DATE(r.fecha_reintegro)
         WHERE gp.idperiodo = ?
           AND r.estado IN ('DEPOSITADO', 'APROBADO')
           AND mf.Quincena = gp.quincena
           AND mf.Año = gp.año`,
        [idperiodo]
      );
      const reintegros = reintRows.length ? Number(reintRows[0].total_reintegros) : 0;

      // 4. Compute dynamic expenses for this period
      const [gRows] = await conn.execute(
        'SELECT valor, valida_operacion, valida_contable FROM Dynamic_gastos WHERE idperiodo = ?',
        [idperiodo]
      );

      const hasPendingContable = gRows.some(g => g.valida_contable === 'PENDIENTE');
      let totalGastos = 0;
      if (hasPendingContable) {
        // Prioritize valida_operacion (Validado por Responsable)
        totalGastos = gRows
          .filter(g => g.valida_operacion === 'Confirmado')
          .reduce((sum, g) => sum + Number(g.valor), 0);
      } else {
        // Prioritize valida_contable (Aprobado por Contabilidad)
        totalGastos = gRows
          .filter(g => g.valida_contable === 'Confirmado')
          .reduce((sum, g) => sum + Number(g.valor), 0);
      }

      const saldoFinal = currentSaldoInicial + reintegros - totalGastos;

      // 5. Update period in database
      await conn.execute(
        'UPDATE Dynamic_gastos_periodo SET saldo_inicial = ?, saldo_final = ? WHERE idperiodo = ?',
        [currentSaldoInicial, saldoFinal, idperiodo]
      );

      // Carry over to next period
      currentSaldoInicial = saldoFinal;
    }
  } catch (err) {
    console.error('[CajaOperativa] Error recalculating all periods for responsible:', err);
  }
}

// ═════ SALDO DE CADA CAJA Y VALOR DEL REINTEGRO ═════
// El flujo de caja se agrupa por reintegros (Dynamic_gastos.idreintegro):
//   - ABIERTO: reintegro actual de la caja; recibe gastos nuevos.
//   - CERRADO (o PENDIENTE legado): cerrado por el responsable para revisión de Contabilidad.
//   - VALIDADO: revisado/aprobado por Contabilidad, pendiente de presionar "Depositar".
//   - DEPOSITADO (o APROBADO legado): dinero depositado; recién aquí se suma al saldo de la caja.
// Reglas:
//   - Solo suman al reintegro los gastos VALIDADOS por el responsable (valida_operacion = 'Confirmado')
//     y que Contabilidad no haya marcado como 'No aplica'.
//   - El saldo puede quedar en negativo si los gastos superan la base de caja.
const SQL_GASTO_CUENTA = "g.valida_operacion = 'Confirmado' AND g.valida_contable <> 'No aplica'";

async function verificarRequisitosCierreReintegro(conn, idreintegro) {
  const [[pendVal]] = await conn.execute(
    `SELECT COUNT(*) AS n FROM Dynamic_gastos g
      WHERE g.idreintegro = ? AND COALESCE(g.valida_operacion, 'PENDIENTE') = 'PENDIENTE'`,
    [idreintegro]
  );
  const [[pendFir]] = await conn.execute(
    `SELECT COUNT(*) AS n
       FROM Dynamic_gasto_trabajador gt
       JOIN Dynamic_gastos g ON g.idgasto = gt.idgasto
      WHERE g.idreintegro = ?
        AND g.tipo_gasto IN ('Transporte', 'Alimentación')
        AND g.valida_operacion <> 'No aplica'
        AND g.valida_contable <> 'No aplica'
        AND (gt.firma IS NULL OR TRIM(gt.firma) = '')`,
    [idreintegro]
  );
  const pendientesValidar = Number(pendVal.n || 0);
  const pendientesFirmar = Number(pendFir.n || 0);
  return {
    ok: pendientesValidar === 0 && pendientesFirmar === 0,
    pendientesValidar,
    pendientesFirmar,
  };
}

async function sincronizarValorReintegro(idreintegro, conn = pool) {
  if (!idreintegro) return;
  try {
    await conn.execute(
      `UPDATE Dynamic_gastos_reintegro r
          SET r.valor = (SELECT COALESCE(SUM(g.valor), 0) FROM Dynamic_gastos g
                          WHERE g.idreintegro = r.idreintegro AND ${SQL_GASTO_CUENTA})
        WHERE r.idreintegro = ? AND r.estado IN ('ABIERTO', 'CERRADO', 'PENDIENTE')`,
      [idreintegro]
    );
  } catch (err) {
    console.error('[CajaOperativa] Error sincronizando valor del reintegro:', err.message);
  }
}

async function estadoCajas(conn = pool, idresponsable = null) {
  const gastosDe = (extra) => `(SELECT COALESCE(SUM(g.valor), 0) FROM Dynamic_gastos g
       JOIN Dynamic_gastos_periodo p ON p.idperiodo = g.idperiodo
       LEFT JOIN Dynamic_gastos_reintegro ri ON ri.idreintegro = g.idreintegro
      WHERE p.idresponsable = resp.idresponsable AND ${SQL_GASTO_CUENTA}${extra})`;
  const [rows] = await conn.query(
    `SELECT resp.idresponsable, resp.base_autorizada,
            ${gastosDe('')} AS gastado,
            ${gastosDe(" AND (g.idreintegro IS NULL OR ri.estado = 'ABIERTO')")} AS en_curso,
            (SELECT COUNT(*) FROM Dynamic_gastos g
               JOIN Dynamic_gastos_periodo p ON p.idperiodo = g.idperiodo
               LEFT JOIN Dynamic_gastos_reintegro ri ON ri.idreintegro = g.idreintegro
              WHERE p.idresponsable = resp.idresponsable AND (g.idreintegro IS NULL OR ri.estado = 'ABIERTO')) AS en_curso_n,
            (SELECT COALESCE(SUM(r.valor), 0) FROM Dynamic_gastos_reintegro r
              WHERE r.idresponsable = resp.idresponsable AND r.estado IN ('DEPOSITADO', 'APROBADO')) AS reintegrado,
            (SELECT r.idreintegro FROM Dynamic_gastos_reintegro r
              WHERE r.idresponsable = resp.idresponsable AND r.estado = 'ABIERTO'
              ORDER BY r.fecha_solicitud DESC LIMIT 1) AS reintegro_abierto,
            (SELECT r.idreintegro FROM Dynamic_gastos_reintegro r
              WHERE r.idresponsable = resp.idresponsable AND r.estado IN ('CERRADO', 'PENDIENTE')
              ORDER BY r.fecha_solicitud DESC LIMIT 1) AS reintegro_pendiente,
            (SELECT r.idreintegro FROM Dynamic_gastos_reintegro r
              WHERE r.idresponsable = resp.idresponsable AND r.estado = 'VALIDADO'
              ORDER BY r.fecha_solicitud DESC LIMIT 1) AS reintegro_validado,
            (SELECT COUNT(*) FROM Dynamic_gastos g
               JOIN Dynamic_gastos_reintegro r ON r.idreintegro = g.idreintegro
              WHERE r.idresponsable = resp.idresponsable AND r.estado = 'ABIERTO'
                AND COALESCE(g.valida_operacion, 'PENDIENTE') = 'PENDIENTE') AS abierto_pend_validar,
            (SELECT COUNT(*) FROM Dynamic_gasto_trabajador gt
               JOIN Dynamic_gastos g ON g.idgasto = gt.idgasto
               JOIN Dynamic_gastos_reintegro r ON r.idreintegro = g.idreintegro
              WHERE r.idresponsable = resp.idresponsable AND r.estado = 'ABIERTO'
                AND g.tipo_gasto IN ('Transporte', 'Alimentación')
                AND g.valida_operacion <> 'No aplica' AND g.valida_contable <> 'No aplica'
                AND (gt.firma IS NULL OR TRIM(gt.firma) = '')) AS abierto_pend_firmar
       FROM Maestro_responsablegastos resp
      ${idresponsable ? 'WHERE resp.idresponsable = ?' : ''}`,
    idresponsable ? [idresponsable] : []
  );
  const mapa = {};
  rows.forEach(r => {
    const base = Number(r.base_autorizada) || 0;
    const gastado = Number(r.gastado) || 0;
    const reintegrado = Number(r.reintegrado) || 0;
    const saldo = base - gastado + reintegrado;
    mapa[r.idresponsable] = {
      base, gastado, reintegrado, saldo,
      en_curso: Number(r.en_curso) || 0,
      en_curso_n: Number(r.en_curso_n) || 0,
      por_reintegrar: gastado - reintegrado,
      reintegro_abierto: r.reintegro_abierto || null,
      reintegro_pendiente: r.reintegro_pendiente || null,
      reintegro_validado: r.reintegro_validado || null,
      abierto_pend_validar: Number(r.abierto_pend_validar || 0),
      abierto_pend_firmar: Number(r.abierto_pend_firmar || 0),
      porcentaje_uso: base > 0 ? ((base - saldo) / base) * 100 : 0,
    };
  });
  return mapa;
}

// ¿La caja está dentro del alcance del usuario? (mismo criterio de la lista de responsables)
function cajaEnAlcance(acceso, resp) {
  if (!acceso || !resp) return false;
  if (acceso.sinFiltro) return true;
  return Boolean(acceso.opsPorRegional[resp.regional] && acceso.opsPorRegional[resp.regional].includes(resp.operacionprincipal));
}

async function recargarSaldosPeriodo(idperiodo, conn = pool) {
  try {
    const [pRows] = await conn.execute(
      'SELECT idresponsable FROM Dynamic_gastos_periodo WHERE idperiodo = ? LIMIT 1',
      [idperiodo]
    );
    if (!pRows.length) return;
    await recalcularTodosLosSaldosResponsable(pRows[0].idresponsable, conn);
  } catch (err) {
    console.error('[CajaOperativa] Error wrapping balance recalculation:', err);
  }
}

// ═════ ROUTES ═════

// Serve Admin UI / Reembolso UI
// El módulo de Caja Operativa ahora vive en Contabilidad (grupo de subpestañas en la barra
// lateral). La dirección anterior lleva a Contabilidad › Caja Operativa › Flujo de Caja.
router.get('/', (req, res) => {
  if (req.baseUrl === '/reembolso') {
    res.sendFile(HTML_REEMBOLSO_PATH);
  } else {
    res.redirect(302, '/contabilidad?tab=caja-flujo');
  }
});

// Serve Public Reembolso UI
router.get('/reembolso', (req, res) => {
  res.sendFile(HTML_REEMBOLSO_PATH);
});

// Access Info API
router.get('/api/acceso', async (req, res) => {
  try {
    const { usuario, seccion } = req.query;
    const acceso = await computarAccesoCajaOperativa(usuario, seccion);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    
    // Auto-generate missing periods on panel load
    await verificarYGenerarPeriodos();

    res.json({
      ...acceso,
      puedeValidarContable: await puedeValidarContable(acceso.rol),
      puedeEditarResponsables: await puedeEditarResponsables(acceso.rol),
      puedeGestionarProveedores: await puedeGestionarProveedores(acceso.rol),
      valorMaximoGasto: await valorMaximoGasto(),
      puedeVerFiltroTope: await puedeVerFiltroTope(acceso.rol),
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Buscador de trabajadores activos (nombre o cédula) para los formularios de Caja Operativa.
// Usa el usuario de la sesión y se limita a las operaciones que su acceso le permite ver.
router.get('/api/trabajadores/buscar', async (req, res) => {
  try {
    const usuarioId = (req.sesion && req.sesion.id) || req.query.usuario;
    const seccion = SECCIONES_CAJA.includes(req.query.seccion) ? req.query.seccion : 'Caja_Flujo';
    const acceso = await computarAccesoCajaOperativa(usuarioId, seccion);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const q = String(req.query.q || '').trim();
    if (q.length < 2) return res.json([]);
    const regional = String(req.query.regional || '').trim();

    const where = ["v.Estado = 'Activo'"];
    const params = [];
    const palabras = q.split(/\s+/).filter(Boolean).slice(0, 5);
    palabras.forEach(p => {
      // Trabajador está en utf8mb4_bin: se compara sin distinguir mayúsculas ni tildes
      where.push('(v.Trabajador COLLATE utf8mb4_0900_ai_ci LIKE ? OR CAST(v.`Identificación` AS CHAR) LIKE ?)');
      params.push(`%${p}%`, `${p}%`);
    });
    if (regional) { where.push('v.Regional = ?'); params.push(regional); }
    if (!acceso.sinFiltro) {
      const ops = [...new Set(Object.values(acceso.opsPorRegional || {}).flat())];
      if (!ops.length) return res.json([]);
      where.push(`v.\`Operación\` IN (${ops.map(() => '?').join(',')})`);
      params.push(...ops);
    }
    const [rows] = await pool.query(
      `SELECT v.\`Identificación\` AS identificacion, v.Trabajador AS trabajador, v.Regional AS regional,
              v.\`Operación\` AS operacion, v.Cargo AS cargo
         FROM \`Maestro_Vinculación\` v
        WHERE ${where.join(' AND ')}
        ORDER BY v.Trabajador
        LIMIT 20`,
      params
    );
    const vistos = new Set();
    res.json(rows.filter(r => !vistos.has(String(r.identificacion)) && vistos.add(String(r.identificacion)))
      .map(r => ({ ...r, trabajador: String(r.trabajador || '').split(' ** ').pop().trim() })));
  } catch (err) {
    console.error('[CajaOperativa] buscar trabajadores:', err);
    res.status(500).json({ error: err.message });
  }
});

// CO SIESA por operación (para mostrarlo en el formulario de responsable)
router.get('/api/operaciones-co', async (req, res) => {
  try {
    const usuarioId = (req.sesion && req.sesion.id) || req.query.usuario;
    const acceso = await computarAccesoCajaOperativa(usuarioId, 'Caja_Responsables');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    res.json(await mapaCoSiesa());
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/quincenas-maestro', async (req, res) => {
  try {
    const { usuario } = req.query;
    const acceso = await computarAccesoCajaOperativa(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [rows] = await pool.execute(
      'SELECT Quincena, MIN(Fecha) as MinFecha FROM Maestro_Fechas GROUP BY Quincena ORDER BY MinFecha DESC'
    );
    const quincenas = rows.map(r => r.Quincena).filter(Boolean);
    res.json(quincenas);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── 1. RESPONSABLES ENDPOINTS ──

router.get('/api/responsables', async (req, res) => {
  try {
    const { usuario } = req.query;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Responsables');
    if (!acceso) {
      return res.status(403).json({ error: 'No autorizado.' });
    }

    const [rows] = await pool.execute('SELECT * FROM Maestro_responsablegastos ORDER BY numero_caja IS NULL, numero_caja, fecha_registro DESC');
    const coMapa = await mapaCoSiesa();
    
    // Filter rows based on user permissions
    const filteredRows = rows.filter(r => {
      if (acceso.sinFiltro) return true;
      return acceso.opsPorRegional[r.regional] && acceso.opsPorRegional[r.regional].includes(r.operacionprincipal);
    });

    // Resolve full names from Maestro_Vinculación
    const idents = [...new Set(filteredRows.map(r => r.identificacion).filter(Boolean))];
    const namesMap = await obtenerNombresResponsables(idents);

    // Saldo de la caja y valor por reintegrar (gastado - reintegrado); ya no depende de la quincena
    const estados = await estadoCajas();
    const processed = filteredRows.map(r => ({
      ...r,
      ...(estados[r.idresponsable] || { saldo: Number(r.base_autorizada), porcentaje_uso: 0, por_reintegrar: 0, en_curso: 0, en_curso_n: 0, reintegro_pendiente: null }),
      usuario: namesMap[r.identificacion] || r.usuario,
      co_siesa: coCaja(coMapa, r.co_caja, r.operacionprincipal),
    }));

    res.json(processed);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/responsables/crear', async (req, res) => {
  try {
    const { usuario, identificacion, regional, operacionprincipal, banco, numerocuenta, base_autorizada, observaciones, numero_caja, co_caja } = req.body;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Responsables');
    if (!acceso || !(await puedeEditarResponsables(acceso.rol))) {
      return res.status(403).json({ error: 'No autorizado para crear responsables.' });
    }

    if (!identificacion || !regional || !operacionprincipal || !base_autorizada) {
      return res.status(400).json({ error: 'identificacion, regional, operacionprincipal y base_autorizada requeridos.' });
    }
    const caja = await validarNumeroCaja(numero_caja, null);
    if (caja.error) return res.status(400).json({ error: caja.error });
    const coC = validarCoCaja(co_caja);
    if (coC.error) return res.status(400).json({ error: coC.error });

    const idresponsable = uuidv4();
    await pool.execute(
      `INSERT INTO Maestro_responsablegastos 
       (idresponsable, numero_caja, co_caja, identificacion, regional, operacionprincipal, banco, numerocuenta, base_autorizada, observaciones, usuario)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [idresponsable, caja.numero, coC.co, identificacion, regional, operacionprincipal, banco || null, numerocuenta || null, base_autorizada, observaciones || null, acceso.usuarioNombre]
    );

    // Auto-generate quincena period for this new responsible.
    // La revisión diaria ya pudo correr hoy: se fuerza para que el nuevo responsable tenga su periodo.
    lastPeriodVerificationDate = null;
    await verificarYGenerarPeriodos();

    res.json({ ok: true, idresponsable });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/api/responsables/:idresponsable', async (req, res) => {
  try {
    const { idresponsable } = req.params;
    const { usuario, identificacion, regional, operacionprincipal, banco, numerocuenta, base_autorizada, observaciones, numero_caja, co_caja } = req.body;

    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Responsables');
    if (!acceso || !(await puedeEditarResponsables(acceso.rol))) {
      return res.status(403).json({ error: 'No autorizado para editar responsables.' });
    }

    if (!identificacion || !regional || !operacionprincipal || !base_autorizada) {
      return res.status(400).json({ error: 'Cédula, regional, operación y base autorizada son obligatorios.' });
    }
    // Si la pantalla no envía el número (versión anterior), se conserva el que tenga.
    let numeroCaja;
    if (numero_caja !== undefined) {
      const caja = await validarNumeroCaja(numero_caja, idresponsable);
      if (caja.error) return res.status(400).json({ error: caja.error });
      numeroCaja = caja.numero;
    }
    // Igual con el CO propio de la caja.
    let coPropio;
    if (co_caja !== undefined) {
      const coC = validarCoCaja(co_caja);
      if (coC.error) return res.status(400).json({ error: coC.error });
      coPropio = coC.co;
    }

    await auditoria.editarFila(auditoria.contexto(req, acceso), metaResponsable(idresponsable), (conn) => conn.execute(
      `UPDATE Maestro_responsablegastos 
       SET identificacion = ?, regional = ?, operacionprincipal = ?, banco = ?, 
           numerocuenta = ?, base_autorizada = ?, observaciones = ?${numeroCaja !== undefined ? ', numero_caja = ?' : ''}${coPropio !== undefined ? ', co_caja = ?' : ''}
       WHERE idresponsable = ?`,
      [
        identificacion.trim(), regional, operacionprincipal, banco ? banco.trim() : null,
        numerocuenta ? numerocuenta.trim() : null, base_autorizada, observaciones ? observaciones.trim() : null,
        ...(numeroCaja !== undefined ? [numeroCaja] : []),
        ...(coPropio !== undefined ? [coPropio] : []),
        idresponsable
      ]
    ));

    // Recalculate balances for the active/latest period of this responsible if exists!
    const [pRows] = await pool.execute(
      'SELECT idperiodo FROM Dynamic_gastos_periodo WHERE idresponsable = ? ORDER BY fecha_registro DESC LIMIT 1',
      [idresponsable]
    );
    if (pRows.length) {
      await recargarSaldosPeriodo(pRows[0].idperiodo);
    }

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/api/responsables/:id', async (req, res) => {
  try {
    const { usuario } = req.query;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Responsables');
    if (!acceso || !(await puedeEditarResponsables(acceso.rol))) {
      return res.status(403).json({ error: 'No autorizado.' });
    }

    await auditoria.eliminarFila(auditoria.contexto(req, acceso), metaResponsable(req.params.id),
      (conn) => conn.execute('DELETE FROM Maestro_responsablegastos WHERE idresponsable = ?', [req.params.id]));
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── 2. REINTEGROS ENDPOINTS ──
// Cada reintegro agrupa los gastos de una caja que estaban "En curso" cuando se solicitó.
// Su valor es lo gastado por la caja que aún no se ha reintegrado (base autorizada - saldo).

router.get('/api/reintegros', async (req, res) => {
  try {
    const { usuario } = req.query;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Reintegros');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    let query = `
      SELECT r.*, resp.regional, resp.operacionprincipal AS operacion, resp.identificacion AS resp_identificacion,
             resp.base_autorizada, resp.numero_caja, resp.co_caja,
             (SELECT COUNT(*) FROM Dynamic_gastos g WHERE g.idreintegro = r.idreintegro) AS num_gastos,
             (SELECT COALESCE(SUM(g.valor), 0) FROM Dynamic_gastos g WHERE g.idreintegro = r.idreintegro AND ${SQL_GASTO_CUENTA}) AS total_gastos,
             (SELECT COUNT(*) FROM Dynamic_gastos g WHERE g.idreintegro = r.idreintegro AND NOT (${SQL_GASTO_CUENTA})) AS num_no_aplica
      FROM Dynamic_gastos_reintegro r
      JOIN Maestro_responsablegastos resp ON r.idresponsable = resp.idresponsable
    `;
    const params = [];

    // Filter by role view
    if (!acceso.sinFiltro) {
      if (acceso.operacionesFiltro.length > 0) {
        const placeholders = acceso.operacionesFiltro.map(() => '?').join(',');
        query += ` WHERE resp.operacionprincipal IN (${placeholders})`;
        params.push(...acceso.operacionesFiltro);
      } else {
        query += ` WHERE resp.regional = ?`;
        params.push(acceso.regional);
      }
    }

    query += ' ORDER BY r.fecha_solicitud DESC';

    const [rows] = await pool.execute(query, params);

    // Resolve full names from Maestro_Vinculación
    const idents = [...new Set(rows.map(r => r.resp_identificacion).filter(Boolean))];
    const namesMap = await obtenerNombresResponsables(idents);
    const coMapa = await mapaCoSiesa();
    const estados = await estadoCajas();

    const processed = rows.map(r => {
      const esFijo = ['VALIDADO', 'DEPOSITADO', 'APROBADO'].includes(r.estado);
      return {
        ...r,
        // El responsable de la caja (dato para Contabilidad); quien solicitó queda en usuariosolicita
        responsable: namesMap[r.resp_identificacion] || r.resp_identificacion,
        co_siesa: coCaja(coMapa, r.co_caja, r.operacion),
        // En ABIERTO y CERRADO el valor sugerido es la suma actual de sus gastos validados por el responsable
        valor_sugerido: esFijo ? Number(r.valor) : Number(r.total_gastos || 0),
      };
    });

    res.json(processed);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Gastos pertenecientes a un reintegro específico (modal de detalle del reintegro)
router.get('/api/reintegros/:idreintegro/gastos', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { idreintegro } = req.params;
    const acceso = (await computarAccesoCajaOperativa(usuario, 'Caja_Reintegros'))
      || (await computarAccesoCajaOperativa(usuario, 'Caja_Flujo'));
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [rRows] = await pool.execute(
      `SELECT r.idreintegro, r.idresponsable, resp.regional, resp.operacionprincipal
         FROM Dynamic_gastos_reintegro r
         JOIN Maestro_responsablegastos resp ON resp.idresponsable = r.idresponsable
        WHERE r.idreintegro = ? LIMIT 1`,
      [idreintegro]
    );
    if (!rRows.length) return res.status(404).json({ error: 'Reintegro no encontrado.' });
    if (!cajaEnAlcance(acceso, rRows[0])) return res.status(403).json({ error: 'Esta caja no está en su alcance.' });

    const [rows] = await pool.execute(
      `SELECT g.*, p.quincena, p.año,
              COALESCE(
                (SELECT razon_social FROM Maestro_proveedorcompra WHERE nit = g.numero_identificacion LIMIT 1),
                (SELECT CASE WHEN Trabajador LIKE '% ** %' THEN SUBSTRING_INDEX(Trabajador, ' ** ', -1) ELSE Trabajador END
                   FROM Maestro_Vinculación WHERE Identificación = g.numero_identificacion
                  ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1)
              ) AS tercero,
              (SELECT COUNT(*) FROM Dynamic_gasto_trabajador gt WHERE gt.idgasto = g.idgasto) AS firmas_total,
              (SELECT COUNT(*) FROM Dynamic_gasto_trabajador gt WHERE gt.idgasto = g.idgasto AND gt.firma IS NOT NULL) AS firmas_hechas,
              ri.estado AS reintegro_estado, ri.fecha_solicitud AS reintegro_solicitud
         FROM Dynamic_gastos g
         JOIN Dynamic_gastos_periodo p ON p.idperiodo = g.idperiodo
         LEFT JOIN Dynamic_gastos_reintegro ri ON ri.idreintegro = g.idreintegro
        WHERE g.idreintegro = ?
        ORDER BY g.fechamovimiento DESC`,
      [idreintegro]
    );
    res.json(rows.map(r => ({
      ...r,
      url_soporte: transformUrlSoporte(r.url_soporte, usuario),
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Crea un nuevo reintegro ABIERTO para la caja. Si la caja ya tenía un reintegro ABIERTO,
// ese anterior se cierra automáticamente (estado = 'CERRADO') para revisión de Contabilidad.
router.post('/api/reintegros/solicitar', async (req, res) => {
  try {
    const { usuario, idresponsable, observaciones_solicitante } = req.body;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Reintegros');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!idresponsable) return res.status(400).json({ error: 'Seleccione la caja (responsable).' });

    const conn = await pool.getConnection();
    let idreintegro, cerroAnterior = false, anteriorId = null, anteriorValor = 0;
    try {
      await conn.beginTransaction();
      const [respRows] = await conn.execute(
        'SELECT idresponsable, regional, operacionprincipal FROM Maestro_responsablegastos WHERE idresponsable = ? FOR UPDATE',
        [idresponsable]
      );
      if (!respRows.length) { await conn.rollback(); return res.status(400).json({ error: 'Responsable no encontrado.' }); }
      if (!cajaEnAlcance(acceso, respRows[0])) { await conn.rollback(); return res.status(403).json({ error: 'Esta caja no está en su alcance.' }); }

      // Si hay un reintegro ABIERTO previo de esta caja, validar firmas y validación del responsable antes de cerrarlo
      const [abiertos] = await conn.execute(
        `SELECT idreintegro FROM Dynamic_gastos_reintegro
          WHERE idresponsable = ? AND estado = 'ABIERTO'
          ORDER BY fecha_solicitud DESC`,
        [idresponsable]
      );
      if (abiertos.length) {
        const reqCierre = await verificarRequisitosCierreReintegro(conn, abiertos[0].idreintegro);
        if (!reqCierre.ok) {
          await conn.rollback();
          const partes = [];
          if (reqCierre.pendientesValidar > 0) partes.push(`${reqCierre.pendientesValidar} gasto(s) sin validar por el responsable`);
          if (reqCierre.pendientesFirmar > 0) partes.push(`${reqCierre.pendientesFirmar} firma(s) pendiente(s) en Transporte/Alimentación`);
          return res.status(400).json({
            error: `No puedes abrir un nuevo reintegro todavía: el reintegro actual tiene ${partes.join(' y ')}.`,
          });
        }
        cerroAnterior = true;
        anteriorId = abiertos[0].idreintegro;
        for (const ab of abiertos) {
          const [sumRows] = await conn.execute(
            `SELECT COALESCE(SUM(g.valor), 0) AS total FROM Dynamic_gastos g
              WHERE g.idreintegro = ? AND ${SQL_GASTO_CUENTA}`,
            [ab.idreintegro]
          );
          const totalAb = Math.round((Number(sumRows[0].total) || 0) * 100) / 100;
          if (ab.idreintegro === anteriorId) anteriorValor = totalAb;
          await conn.execute(
            `UPDATE Dynamic_gastos_reintegro SET estado = 'CERRADO', valor = ? WHERE idreintegro = ?`,
            [totalAb, ab.idreintegro]
          );
        }
      }

      // Crea el nuevo reintegro en estado ABIERTO con consecutivo por caja
      const [[mx]] = await conn.execute(
        'SELECT COALESCE(MAX(consecutivo), 0) AS m FROM Dynamic_gastos_reintegro WHERE idresponsable = ?',
        [idresponsable]
      );
      const consecutivo = Number(mx.m || 0) + 1;
      idreintegro = uuidv4();
      await conn.execute(
        `INSERT INTO Dynamic_gastos_reintegro 
         (idreintegro, consecutivo, fecha_solicitud, valor, idresponsable, observaciones_solicitante, usuariosolicita, estado)
         VALUES (?, ?, NOW(), 0, ?, ?, ?, 'ABIERTO')`,
        [idreintegro, consecutivo, idresponsable, observaciones_solicitante || null, acceso.usuarioNombre]
      );
      // Si había gastos trasladados previamente sin reintegro abierto (idreintegro IS NULL), se amarran al nuevo
      await conn.execute(
        `UPDATE Dynamic_gastos g JOIN Dynamic_gastos_periodo p ON p.idperiodo = g.idperiodo
            SET g.idreintegro = ?
          WHERE p.idresponsable = ? AND g.idreintegro IS NULL`,
        [idreintegro, idresponsable]
      );
      await sincronizarValorReintegro(idreintegro, conn);
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    let docsAnterior = null;
    if (cerroAnterior && anteriorId) {
      try {
        const d = await cajaReintegroDocs.generarYNotificarReintegro(anteriorId, {
          baseUrl: obtenerBaseUrlCaja(req),
          acceso,
        });
        docsAnterior = {
          formatoUsado: d.formatoUsado,
          urlRein: d.urlRein,
          urlPlanilla: d.urlPlanilla,
          correoEnviado: d.correoEnviado,
        };
      } catch (docErr) {
        console.error('[CajaOperativa] Error generando PDFs/correo del reintegro cerrado:', docErr.message);
      }
    }

    res.json({ ok: true, idreintegro, cerroAnterior, anteriorId, anteriorValor, docsAnterior });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Cierra manualmente un reintegro ABIERTO (pasa a CERRADO para revisión de Contabilidad)
router.post('/api/reintegros/:id/cerrar', async (req, res) => {
  try {
    const { usuario } = req.body;
    const { id } = req.params;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Reintegros');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [rRows] = await pool.execute(
      `SELECT r.idreintegro, r.estado, r.idresponsable, resp.regional, resp.operacionprincipal
         FROM Dynamic_gastos_reintegro r
         JOIN Maestro_responsablegastos resp ON resp.idresponsable = r.idresponsable
        WHERE r.idreintegro = ? LIMIT 1`,
      [id]
    );
    if (!rRows.length) return res.status(404).json({ error: 'Reintegro no encontrado.' });
    if (!cajaEnAlcance(acceso, rRows[0])) return res.status(403).json({ error: 'Esta caja no está en su alcance.' });
    if (rRows[0].estado !== 'ABIERTO') return res.status(400).json({ error: 'Solo se puede cerrar un reintegro que esté ABIERTO.' });

    const reqCierre = await verificarRequisitosCierreReintegro(pool, id);
    if (!reqCierre.ok) {
      const partes = [];
      if (reqCierre.pendientesValidar > 0) partes.push(`${reqCierre.pendientesValidar} gasto(s) sin validar por el responsable`);
      if (reqCierre.pendientesFirmar > 0) partes.push(`${reqCierre.pendientesFirmar} firma(s) pendiente(s) en Transporte/Alimentación`);
      return res.status(400).json({
        error: `No puedes cerrar este reintegro todavía: tiene ${partes.join(' y ')}.`,
      });
    }

    const [sumRows] = await pool.execute(
      `SELECT COALESCE(SUM(g.valor), 0) AS total FROM Dynamic_gastos g WHERE g.idreintegro = ? AND ${SQL_GASTO_CUENTA}`,
      [id]
    );
    const total = Math.round((Number(sumRows[0].total) || 0) * 100) / 100;

    await auditoria.editarFila(auditoria.contexto(req, acceso),
      metaCaja('Reintegros', 'Dynamic_gastos_reintegro', 'idreintegro', id, (f) => f && f.idresponsable, 'Reintegro cerrado para revisión contable'),
      (conn) => conn.execute(
        `UPDATE Dynamic_gastos_reintegro SET estado = 'CERRADO', valor = ? WHERE idreintegro = ? AND estado = 'ABIERTO'`,
        [total, id]
      ));

    let docs = null;
    try {
      const d = await cajaReintegroDocs.generarYNotificarReintegro(id, {
        baseUrl: obtenerBaseUrlCaja(req),
        acceso,
      });
      docs = {
        formatoUsado: d.formatoUsado,
        url_formato_reintegro: d.urlRein,
        url_planilla_transporte: d.urlPlanilla,
        correoEnviado: d.correoEnviado,
      };
    } catch (docErr) {
      console.error('[CajaOperativa] Error generando PDFs/correo al cerrar reintegro:', docErr.message);
    }

    res.json({ ok: true, valor: total, docs });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Regenerar PDFs de un reintegro (y opcionalmente reenviar correo)
router.post('/api/reintegros/:id/generar-documentos', async (req, res) => {
  try {
    const { usuario, enviarCorreo } = req.body || {};
    const { id } = req.params;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Reintegros');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const d = enviarCorreo
      ? await cajaReintegroDocs.generarYNotificarReintegro(id, { baseUrl: obtenerBaseUrlCaja(req), acceso })
      : await cajaReintegroDocs.generarDocumentosReintegro(id, { baseUrl: obtenerBaseUrlCaja(req), usuarioNombre: acceso.usuarioNombre });

    res.json({
      ok: true,
      formatoUsado: d.formatoUsado,
      url_formato_reintegro: d.urlRein,
      url_planilla_transporte: d.urlPlanilla,
      urlPortal: d.urlPortal,
      correoEnviado: Boolean(d.correoEnviado),
    });
  } catch (err) {
    console.error('[CajaOperativa] Error regenerando documentos:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// Vista pública (con token HMAC ?rt=) con los PDFs y todas las facturas/soportes del reintegro
router.get('/reintegro/:idreintegro/documentos', async (req, res) => {
  try {
    const { idreintegro } = req.params;
    const { rt } = req.query;
    const validoToken = cajaReintegroDocs.validarTokenReintegro(`docs:${idreintegro}`, rt);
    if (!validoToken) {
      return res.status(403).send('Enlace no válido o sin autorización.');
    }
    const datos = await cajaReintegroDocs.cargarDatosReintegro(idreintegro);
    if (!datos) return res.status(404).send('Reintegro no encontrado.');
    res.send(cajaReintegroDocs.renderVistaDocumentosReintegro(datos, obtenerBaseUrlCaja(req)));
  } catch (err) {
    res.status(500).send('Error cargando los documentos del reintegro.');
  }
});

router.post('/api/reintegros/:id/aprobar', async (req, res) => {
  try {
    const { usuario, valor, observaciones_aprobador, trasladar_ids } = req.body;
    const { id } = req.params;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Reintegros');
    if (!acceso || !acceso.sinFiltro) {
      return res.status(403).json({ error: 'No autorizado para validar reintegros.' });
    }

    const [rRows] = await pool.execute(
      'SELECT idresponsable, estado FROM Dynamic_gastos_reintegro WHERE idreintegro = ? LIMIT 1',
      [id]
    );
    if (!rRows.length) return res.status(404).json({ error: 'Reintegro no encontrado.' });
    if (!['CERRADO', 'PENDIENTE'].includes(rRows[0].estado)) {
      return res.status(400).json({ error: `Solo se pueden validar reintegros cerrados (estado actual: ${rRows[0].estado}).` });
    }
    const idresponsable = rRows[0].idresponsable;
    const idsTrasladar = [...new Set((Array.isArray(trasladar_ids) ? trasladar_ids : []).map(x => String(x || '').trim()).filter(Boolean))];

    const conn = await pool.getConnection();
    let trasladados = 0;
    try {
      await conn.beginTransaction();

      // 1. Si Contabilidad marcó gastos anulados/rechazados para trasladar al siguiente reintegro
      let idDestino = null;
      if (idsTrasladar.length) {
        const [abRows] = await conn.execute(
          `SELECT idreintegro FROM Dynamic_gastos_reintegro
            WHERE idresponsable = ? AND estado = 'ABIERTO' AND idreintegro <> ?
            ORDER BY fecha_solicitud DESC LIMIT 1`,
          [idresponsable, id]
        );
        idDestino = abRows.length ? abRows[0].idreintegro : null;
        const ph = idsTrasladar.map(() => '?').join(',');
        const [updT] = await conn.query(
          `UPDATE Dynamic_gastos
              SET idreintegro = ?, valida_operacion = 'PENDIENTE', valida_contable = 'PENDIENTE'
            WHERE idreintegro = ? AND idgasto IN (${ph})`,
          [idDestino, id, ...idsTrasladar]
        );
        trasladados = updT.affectedRows || 0;
        if (idDestino) await sincronizarValorReintegro(idDestino, conn);
      }

      // 2. Valor a validar: si no se envió explícito, suma de los gastos validados que quedan en este reintegro
      let approvedVal = Number(valor);
      if (valor === undefined || valor === null || String(valor).trim() === '') {
        const [sumRows] = await conn.execute(
          `SELECT COALESCE(SUM(g.valor), 0) AS total FROM Dynamic_gastos g WHERE g.idreintegro = ? AND ${SQL_GASTO_CUENTA}`,
          [id]
        );
        approvedVal = Number(sumRows[0].total || 0);
      }
      if (!Number.isFinite(approvedVal) || approvedVal < 0) {
        await conn.rollback();
        return res.status(400).json({ error: 'Ingrese un valor válido para el reintegro.' });
      }

      // 3. Pasa a VALIDADO (aún NO se suma al saldo de la caja hasta presionar "Depositar")
      await auditoria.editarFilaEn(conn, auditoria.contexto(req, acceso),
        metaCaja('Reintegros', 'Dynamic_gastos_reintegro', 'idreintegro', id, (f) => f && f.idresponsable,
          `Reintegro validado por contabilidad${trasladados ? ` (${trasladados} gasto(s) trasladados al siguiente reintegro)` : ''}`),
        (c) => c.execute(
          `UPDATE Dynamic_gastos_reintegro 
           SET estado = 'VALIDADO', valor = ?, observaciones_aprobador = ?, usuarioaprueba = ?
           WHERE idreintegro = ? AND estado IN ('CERRADO', 'PENDIENTE')`,
          [approvedVal, observaciones_aprobador || null, acceso.usuarioNombre, id]
        ));
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    res.json({ ok: true, trasladados });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Confirma el depósito del dinero del reintegro: pasa de VALIDADO → DEPOSITADO y recién aquí suma al saldo de caja
router.post('/api/reintegros/:id/depositar', async (req, res) => {
  try {
    const { usuario, observaciones_deposito } = req.body || {};
    const { id } = req.params;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Reintegros');
    if (!acceso || !acceso.sinFiltro) {
      return res.status(403).json({ error: 'No autorizado para registrar depósitos de reintegro.' });
    }

    const [rRows] = await pool.execute(
      'SELECT idresponsable, estado, valor, observaciones_aprobador FROM Dynamic_gastos_reintegro WHERE idreintegro = ? LIMIT 1',
      [id]
    );
    if (!rRows.length) return res.status(404).json({ error: 'Reintegro no encontrado.' });
    if (rRows[0].estado !== 'VALIDADO') {
      return res.status(400).json({ error: `Solo se puede depositar un reintegro en estado VALIDADO (estado actual: ${rRows[0].estado}).` });
    }
    const idresponsable = rRows[0].idresponsable;
    const obsFinal = observaciones_deposito && String(observaciones_deposito).trim()
      ? [rRows[0].observaciones_aprobador, `Depósito: ${String(observaciones_deposito).trim()}`].filter(Boolean).join(' | ')
      : rRows[0].observaciones_aprobador;

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await auditoria.editarFilaEn(conn, auditoria.contexto(req, acceso),
        metaCaja('Reintegros', 'Dynamic_gastos_reintegro', 'idreintegro', id, (f) => f && f.idresponsable, 'Depósito de reintegro confirmado'),
        (c) => c.execute(
          `UPDATE Dynamic_gastos_reintegro
              SET estado = 'DEPOSITADO', fecha_reintegro = NOW(), observaciones_aprobador = ?, usuarioaprueba = COALESCE(usuarioaprueba, ?)
            WHERE idreintegro = ? AND estado = 'VALIDADO'`,
          [obsFinal || null, acceso.usuarioNombre, id]
        ));
      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    // Recién al depositar se suma al saldo de la caja
    await recalcularTodosLosSaldosResponsable(idresponsable);
    res.json({ ok: true, valor: Number(rRows[0].valor || 0) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── 3. FLUJO DE CAJA / PERIODOS ENDPOINTS ──

router.get('/api/periodos', async (req, res) => {
  try {
    const { usuario } = req.query;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Flujo');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    // Crea el periodo de la quincena actual a quien le falte (por si nadie ha entrado desde que empezó).
    await verificarYGenerarPeriodos();

    let query = `
      SELECT p.*, resp.identificacion AS resp_identificacion, resp.regional, resp.operacionprincipal, resp.numero_caja, resp.co_caja,
             resp.banco, resp.numerocuenta, resp.base_autorizada,
             (SELECT COUNT(*) FROM Dynamic_gastos WHERE idperiodo = p.idperiodo) AS num_gastos,
             (SELECT COALESCE(SUM(valor), 0) FROM Dynamic_gastos WHERE idperiodo = p.idperiodo) AS total_gastos,
             (SELECT COALESCE(SUM(valor), 0) FROM Dynamic_gastos WHERE idperiodo = p.idperiodo AND valida_operacion = 'Confirmado') AS total_confirmado_operacion,
             (SELECT COALESCE(SUM(valor), 0) FROM Dynamic_gastos WHERE idperiodo = p.idperiodo AND valida_contable = 'Confirmado') AS total_confirmado_contable,
             (SELECT COALESCE(SUM(r.valor), 0)
              FROM Dynamic_gastos_reintegro r
              JOIN Maestro_Fechas mf ON mf.Fecha = DATE(r.fecha_reintegro)
              WHERE r.idresponsable = p.idresponsable
                AND r.estado IN ('DEPOSITADO', 'APROBADO')
                AND mf.Quincena = p.quincena
                AND mf.Año = p.año) AS reintegros
      FROM Dynamic_gastos_periodo p
      JOIN Maestro_responsablegastos resp ON p.idresponsable = resp.idresponsable
    `;
    const params = [];

    // Filter by role view
    if (!acceso.sinFiltro) {
      if (acceso.operacionesFiltro.length > 0) {
        const placeholders = acceso.operacionesFiltro.map(() => '?').join(',');
        query += ` WHERE resp.operacionprincipal IN (${placeholders})`;
        params.push(...acceso.operacionesFiltro);
      } else {
        query += ` WHERE resp.regional = ?`;
        params.push(acceso.regional);
      }
    }

    query += ' ORDER BY p.fecha_registro DESC';

    const [rows] = await pool.execute(query, params);

    // Resolve full names from Maestro_Vinculación
    const idents = [...new Set(rows.map(r => r.resp_identificacion).filter(Boolean))];
    const namesMap = await obtenerNombresResponsables(idents);
    const coMapa = await mapaCoSiesa();

    const processed = rows.map(r => {
      const resolvedName = namesMap[r.resp_identificacion] || r.usuario;
      return {
        ...r,
        co_siesa: coCaja(coMapa, r.co_caja, r.operacionprincipal),
        usuario: resolvedName
      };
    });

    res.json(processed);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── 4. GASTOS ENDPOINTS ──

// Todos los gastos de las cajas que el usuario puede ver (pestaña Flujo de Caja). ?anio= limita el año.
router.get('/api/gastos', async (req, res) => {
  try {
    const { usuario } = req.query;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Flujo');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const where = [];
    const params = [];
    if (!acceso.sinFiltro) {
      if (acceso.operacionesFiltro.length > 0) {
        where.push(`resp.operacionprincipal IN (${acceso.operacionesFiltro.map(() => '?').join(',')})`);
        params.push(...acceso.operacionesFiltro);
      } else {
        where.push('resp.regional = ?');
        params.push(acceso.regional);
      }
    }
    if (req.query.anio && /^\d{4}$/.test(String(req.query.anio))) { where.push('p.año = ?'); params.push(Number(req.query.anio)); }

    const [rows] = await pool.execute(
      `SELECT g.*, p.quincena, p.año, p.idresponsable,
              resp.identificacion AS resp_identificacion, resp.numero_caja, resp.co_caja, resp.regional AS resp_regional,
              resp.operacionprincipal,
              COALESCE(
                (SELECT razon_social FROM Maestro_proveedorcompra WHERE nit = g.numero_identificacion LIMIT 1),
                (SELECT CASE WHEN Trabajador LIKE '% ** %' THEN SUBSTRING_INDEX(Trabajador, ' ** ', -1) ELSE Trabajador END
                   FROM Maestro_Vinculación WHERE Identificación = g.numero_identificacion
                  ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1)
              ) AS tercero,
              (SELECT COUNT(*) FROM Dynamic_gasto_trabajador gt WHERE gt.idgasto = g.idgasto) AS firmas_total,
              (SELECT COUNT(*) FROM Dynamic_gasto_trabajador gt WHERE gt.idgasto = g.idgasto AND gt.firma IS NOT NULL) AS firmas_hechas,
              ri.estado AS reintegro_estado, ri.fecha_solicitud AS reintegro_solicitud, ri.fecha_reintegro AS reintegro_aprobacion,
              ri.valor AS reintegro_valor, ri.usuariosolicita AS reintegro_solicita, ri.usuarioaprueba AS reintegro_aprueba
         FROM Dynamic_gastos g
         JOIN Dynamic_gastos_periodo p ON p.idperiodo = g.idperiodo
         JOIN Maestro_responsablegastos resp ON resp.idresponsable = p.idresponsable
         LEFT JOIN Dynamic_gastos_reintegro ri ON ri.idreintegro = g.idreintegro
        ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
        ORDER BY g.fechamovimiento DESC`,
      params
    );
    const nombres = await obtenerNombresResponsables([...new Set(rows.map(r => r.resp_identificacion).filter(Boolean))]);
    const coMapa = await mapaCoSiesa();
    res.json(rows.map(r => ({
      ...r,
      responsable: nombres[r.resp_identificacion] || r.resp_identificacion,
      co_siesa: coCaja(coMapa, r.co_caja, r.operacionprincipal),
      url_soporte: transformUrlSoporte(r.url_soporte, usuario),
    })));
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function transformUrlSoporte(url, usuarioId) {
  if (!url) return null;
  if (url.startsWith('https://storage.googleapis.com/logyser-cloud/')) {
    const relativePath = url.replace('https://storage.googleapis.com/logyser-cloud/', '');
    return `/cajaoperativa/api/soportes/ver?path=${encodeURIComponent(relativePath)}&usuario=${usuarioId}`;
  }
  return url;
}

router.get('/api/soportes/ver', async (req, res) => {
  try {
    const { usuario, path: filePath, rt } = req.query;
    if (!filePath) {
      return res.status(400).json({ error: 'Falta el parámetro path.' });
    }
    const autorizadoPorToken = cajaReintegroDocs.validarTokenReintegro(`sop:${filePath}`, rt);
    if (!autorizadoPorToken) {
      const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Flujo');
      if (!acceso) {
        return res.status(403).json({ error: 'No autorizado' });
      }
    }

    const bucketName = 'logyser-cloud';
    const bucket = storage.bucket(bucketName);
    const file = bucket.file(filePath);

    const [exists] = await file.exists();
    if (!exists) {
      return res.status(404).json({ error: 'El archivo no existe.' });
    }

    const [metadata] = await file.getMetadata();
    res.setHeader('Content-Type', metadata.contentType || 'application/octet-stream');
    
    file.createReadStream()
      .on('error', (err) => {
        console.error('Error streaming file from GCS:', err);
        if (!res.headersSent) {
          res.status(500).json({ error: 'Error al obtener el archivo.' });
        }
      })
      .pipe(res);

  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/periodos/:idperiodo/gastos', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { idperiodo } = req.params;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Flujo');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    // Recalculate first to ensure accuracy
    await recargarSaldosPeriodo(idperiodo);

    const query = `
      SELECT g.*,
             COALESCE(
               (SELECT razon_social FROM Maestro_proveedorcompra WHERE nit = g.numero_identificacion LIMIT 1),
               (SELECT 
                  CASE 
                    WHEN Trabajador LIKE '% ** %' THEN SUBSTRING_INDEX(Trabajador, ' ** ', -1) 
                    ELSE Trabajador 
                  END 
                FROM Maestro_Vinculación 
                WHERE Identificación = g.numero_identificacion 
                ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1)
             ) AS tercero,
             ri.estado AS reintegro_estado, ri.fecha_solicitud AS reintegro_solicitud
      FROM Dynamic_gastos g
      LEFT JOIN Dynamic_gastos_reintegro ri ON ri.idreintegro = g.idreintegro
      WHERE g.idperiodo = ?
      ORDER BY g.fechamovimiento DESC
    `;
    const [rows] = await pool.execute(query, [idperiodo]);
    const processed = rows.map(r => ({
      ...r,
      url_soporte: transformUrlSoporte(r.url_soporte, usuario)
    }));
    res.json(processed);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/periodos/:idperiodo/soportes', async (req, res) => {
  try {
    const { usuario } = req.query;
    const { idperiodo } = req.params;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Flujo');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const bucketName = 'logyser-cloud';
    const bucket = storage.bucket(bucketName);
    const [files] = await bucket.getFiles({ prefix: `Caja_Operativa/${idperiodo}/` });

    const fileList = files
      .filter(f => !f.name.endsWith('/'))
      .map(file => {
        return {
          name: path.basename(file.name),
          fullPath: file.name,
          size: Number(file.metadata.size),
          updated: file.metadata.updated,
          url: `/cajaoperativa/api/soportes/ver?path=${encodeURIComponent(file.name)}&usuario=${usuario}`
        };
      });

    res.json(fileList);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/gastos/registrar', async (req, res) => {
  try {
    const {
      usuario, idperiodo: idperiodoBody, idreintegro, regional: regionalBody, operacion, fechamovimiento, tipo_gasto,
      tipo_identificacion, numero_identificacion, descripcion, valor,
      observaciones, url_soporte, tipo_transporte, placa, origen, destino,
      idreembolso_pendiente, firma_trabajador
    } = req.body;

    const acceso = (await computarAccesoCajaOperativa(usuario, 'Caja_Flujo'))
      || (await computarAccesoCajaOperativa(usuario, 'Caja_Reintegros'));
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!idreintegro) {
      return res.status(400).json({ error: 'Debe seleccionar un reintegro abierto para registrar el gasto.' });
    }

    // Validar que el reintegro exista, esté ABIERTO y dentro del alcance del usuario
    const [reinRows] = await pool.execute(
      `SELECT r.idreintegro, r.estado, r.idresponsable, resp.regional, resp.operacionprincipal
         FROM Dynamic_gastos_reintegro r
         JOIN Maestro_responsablegastos resp ON resp.idresponsable = r.idresponsable
        WHERE r.idreintegro = ? LIMIT 1`,
      [idreintegro]
    );
    if (!reinRows.length) {
      return res.status(404).json({ error: 'Reintegro no encontrado.' });
    }
    const rein = reinRows[0];
    if (!cajaEnAlcance(acceso, rein)) {
      return res.status(403).json({ error: 'Esta caja no está en su alcance.' });
    }
    if (rein.estado !== 'ABIERTO') {
      return res.status(400).json({ error: 'Este reintegro está cerrado. Solo se pueden agregar gastos a un reintegro ABIERTO.' });
    }

    // Resolver el periodo actual de la caja si no se envió explícitamente
    let idperiodo = idperiodoBody;
    if (!idperiodo) {
      await verificarYGenerarPeriodos();
      let [pUlt] = await pool.execute(
        'SELECT idperiodo FROM Dynamic_gastos_periodo WHERE idresponsable = ? ORDER BY fecha_registro DESC LIMIT 1',
        [rein.idresponsable]
      );
      if (!pUlt.length) {
        lastPeriodVerificationDate = null;
        await verificarYGenerarPeriodos();
        [pUlt] = await pool.execute(
          'SELECT idperiodo FROM Dynamic_gastos_periodo WHERE idresponsable = ? ORDER BY fecha_registro DESC LIMIT 1',
          [rein.idresponsable]
        );
      }
      if (pUlt.length) idperiodo = pUlt[0].idperiodo;
    }

    const regional = regionalBody || rein.regional;

    if (!idperiodo || !regional || !operacion || !fechamovimiento || !tipo_gasto || !tipo_identificacion || !numero_identificacion || !valor) {
      return res.status(400).json({ error: 'Faltan campos obligatorios para registrar el gasto.' });
    }

    // Query quincena and año of this period to use in filename
    const [periodRows] = await pool.execute(
      'SELECT quincena, año FROM Dynamic_gastos_periodo WHERE idperiodo = ? LIMIT 1',
      [idperiodo]
    );
    if (!periodRows.length) {
      return res.status(400).json({ error: 'Período no encontrado.' });
    }
    const { quincena, año } = periodRows[0];

    // Upload base64 support to GCS if present
    let uploadUrl = null;
    if (url_soporte && url_soporte.startsWith('data:')) {
      try {
        uploadUrl = await subirSoporteGasto(
          idperiodo,
          quincena,
          año,
          tipo_gasto,
          tipo_identificacion,
          numero_identificacion,
          url_soporte
        );
      } catch (uploadErr) {
        console.error('Error al subir soporte a GCS:', uploadErr);
        return res.status(500).json({ error: 'Error al subir el archivo de soporte.' });
      }
    } else {
      uploadUrl = url_soporte || null;
    }

    // Resolve name of Tercero (worker or provider) to use for worker link if needed
    let resolvedTercero = '';
    if (tipo_identificacion === 'CC') {
      const [vRows] = await pool.execute(
        "SELECT Trabajador FROM Maestro_Vinculación WHERE Identificación = ? ORDER BY `Fecha de Ingreso` DESC LIMIT 1",
        [numero_identificacion]
      );
      if (vRows.length) {
        const parts = vRows[0].Trabajador.split(' ** ');
        resolvedTercero = parts.length > 1 ? parts[1].trim() : vRows[0].Trabajador.trim();
      } else {
        resolvedTercero = `CC ${numero_identificacion}`;
      }
    } else if (tipo_identificacion === 'NIT') {
      const [pRows] = await pool.execute(
        "SELECT razon_social FROM Maestro_proveedorcompra WHERE nit = ? LIMIT 1",
        [numero_identificacion]
      );
      if (pRows.length) {
        resolvedTercero = pRows[0].razon_social;
      } else {
        resolvedTercero = `NIT ${numero_identificacion}`;
      }
    }

    const idgasto = uuidv4();
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      // 1. Insert gasto record amarrado directamente al reintegro ABIERTO
      await conn.execute(
        `INSERT INTO Dynamic_gastos 
         (idgasto, idperiodo, idreintegro, regional, operacion, fechamovimiento, tipo_identificacion,
          numero_identificacion, tipo_gasto, descripcion, valor, url_soporte,
          observaciones, valida_operacion, valida_contable, usuario)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDIENTE', 'PENDIENTE', ?)`,
        [
          idgasto, idperiodo, idreintegro, regional, operacion, fechamovimiento, tipo_identificacion,
          numero_identificacion, tipo_gasto, descripcion || '', valor, uploadUrl,
          observaciones || null, acceso.usuarioNombre
        ]
      );

      // 2. El trabajador que recibe el dinero (Transporte, Alimentación) queda pendiente de firmar
      if (esTipoTrabajador(tipo_gasto)) {
        const idgt = uuidv4();
        const tieneFirma = !!firma_trabajador;
        const estadoFinal = tieneFirma ? 'VINCULADO' : 'PENDIENTE';
        await conn.execute(
          `INSERT INTO Dynamic_gasto_trabajador
           (idgasto_trabajador, idgasto, tipo_gasto, regional, operacion, identificacion,
            descripcion_gasto, valor, firma, observaciones, usuario, estado)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            idgt, idgasto, tipo_gasto, regional, operacion, numero_identificacion,
            descripcion || '', valor, firma_trabajador || null,
            observaciones || null, acceso.usuarioNombre, estadoFinal
          ]
        );
      }

      // If linking an existing pending reimbursement (Anticipado)
      if (idreembolso_pendiente) {
        await auditoria.editarFilaEn(conn, auditoria.contexto(req, acceso), metaGastoTrabajador(idreembolso_pendiente, 'Vinculado a un gasto nuevo'),
          (c) => c.execute(
            `UPDATE Dynamic_gasto_trabajador 
             SET idgasto = ?, estado = 'VINCULADO' 
             WHERE idgasto_trabajador = ?`,
            [idgasto, idreembolso_pendiente]
          ));
      }

      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    // Refresh balances y valor del reintegro
    await sincronizarValorReintegro(idreintegro);
    await recargarSaldosPeriodo(idperiodo);

    res.json({ ok: true, idgasto, idreintegro });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/gastos/:idgasto/colaboradores', async (req, res) => {
  try {
    const { idgasto } = req.params;
    const { usuario } = req.query;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Flujo');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [rows] = await pool.execute(
      `SELECT t.*,
              COALESCE(
                (SELECT 
                   CASE 
                     WHEN Trabajador LIKE '% ** %' THEN SUBSTRING_INDEX(Trabajador, ' ** ', -1) 
                     ELSE Trabajador 
                   END 
                 FROM Maestro_Vinculación 
                 WHERE Identificación = t.identificacion 
                 ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1),
                'Colaborador no encontrado'
              ) AS trabajador_nombre,
              seg.Celular AS telefono, seg.Email AS email
       FROM Dynamic_gasto_trabajador t
       LEFT JOIN Maestro_Segmentación seg ON seg.Identificación = t.identificacion
       WHERE t.idgasto = ?
       ORDER BY t.fecha_registro ASC`,
      [idgasto]
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/gastos/:idgasto/colaboradores', async (req, res) => {
  try {
    const { idgasto } = req.params;
    const { usuario, identificacion, valor, observaciones } = req.body;

    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Flujo');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!identificacion || !valor) {
      return res.status(400).json({ error: 'Identificación y valor son obligatorios.' });
    }

    const [gRows] = await pool.execute(
      'SELECT regional, operacion, tipo_gasto, descripcion FROM Dynamic_gastos WHERE idgasto = ? LIMIT 1',
      [idgasto]
    );
    if (!gRows.length) {
      return res.status(404).json({ error: 'Gasto padre no encontrado' });
    }
    const { regional, operacion, tipo_gasto, descripcion } = gRows[0];

    const idgt = uuidv4();
    await pool.execute(
      `INSERT INTO Dynamic_gasto_trabajador
       (idgasto_trabajador, idgasto, tipo_gasto, regional, operacion, identificacion,
        descripcion_gasto, valor, observaciones, estado, firma)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'PENDIENTE', NULL)`,
      [
        idgt, idgasto, tipo_gasto, regional, operacion, identificacion.trim(),
        descripcion || '', valor, observaciones || null
      ]
    );

    res.json({ ok: true, idgasto_trabajador: idgt });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/api/gastos/:idgasto/colaboradores/:idgasto_trabajador', async (req, res) => {
  try {
    const { idgasto, idgasto_trabajador } = req.params;
    const { usuario } = req.query;

    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Flujo');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [rows] = await pool.execute(
      `SELECT gt.idgasto_trabajador, gt.tipo_gasto, gt.identificacion, g.numero_identificacion AS tercero_id, g.tipo_gasto AS tipo_gasto_padre
         FROM Dynamic_gasto_trabajador gt LEFT JOIN Dynamic_gastos g ON g.idgasto = gt.idgasto
        WHERE gt.idgasto_trabajador = ? AND gt.idgasto = ? LIMIT 1`,
      [idgasto_trabajador, idgasto]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Relación no encontrada' });
    }
    if (esTipoTrabajador(rows[0].tipo_gasto_padre) && String(rows[0].identificacion) === String(rows[0].tercero_id)) {
      return res.status(400).json({ error: 'No se puede quitar al trabajador que recibió el dinero; cambie el trabajador desde los datos del gasto.' });
    }

    if (rows[0].tipo_gasto === 'Transporte') {
      return res.status(400).json({ error: 'No se puede quitar el colaborador automático de un gasto de transporte.' });
    }

    await auditoria.eliminarFila(auditoria.contexto(req, acceso), metaGastoTrabajador(idgasto_trabajador, 'Colaborador quitado del gasto'),
      (conn) => conn.execute('DELETE FROM Dynamic_gasto_trabajador WHERE idgasto_trabajador = ?', [idgasto_trabajador]));

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/api/gastos/:idgasto', async (req, res) => {
  try {
    const { idgasto } = req.params;
    const {
      usuario, fechamovimiento, tipo_gasto, tipo_identificacion,
      numero_identificacion, descripcion, valor, observaciones,
      url_soporte, placa, origen, destino, eliminar_soporte
    } = req.body;

    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Flujo');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    // Fetch the existing record
    const [gRows] = await pool.execute('SELECT * FROM Dynamic_gastos WHERE idgasto = ? LIMIT 1', [idgasto]);
    if (!gRows.length) return res.status(404).json({ error: 'Gasto no encontrado' });
    const existing = gRows[0];

    // Perform backend security checks on editability
    // Confirmado por contabilidad: solo Sistema. Confirmado por operación: los roles de validación
    // contable (Config_Parametros contabilidad / Caja Operativa) pueden editar todo; los demás, solo el soporte.
    const isSistema = acceso.rol === 'Sistema';
    const isContabilidadOrSistema = isSistema || (await puedeValidarContable(acceso.rol));

    let allowedMode = 'ALL';
    if (existing.valida_contable === 'Confirmado') {
      if (isSistema) {
        allowedMode = 'ALL';
      } else {
        return res.status(403).json({ error: 'Este gasto está confirmado por contabilidad y solo el rol Sistema puede editarlo.' });
      }
    } else if (existing.valida_contable === 'No aplica') {
      // Si Contabilidad lo rechazó / marcó "No aplica", el responsable puede corregirlo completo
      allowedMode = 'ALL';
    } else if (existing.valida_operacion === 'Confirmado') {
      if (isContabilidadOrSistema) {
        allowedMode = 'ALL';
      } else {
        return res.status(403).json({ error: 'Este gasto ya fue validado por el responsable. Solo puedes editarlo si Contabilidad lo marca como "No aplica".' });
      }
    }

    if (allowedMode === 'SUPPORT_ONLY') {
      let finalSoporte = existing.url_soporte;
      if (eliminar_soporte) {
        finalSoporte = null;
      } else if (url_soporte && url_soporte.startsWith('data:')) {
        // Query quincena and año of this period
        const [periodRows] = await pool.execute(
          'SELECT quincena, año FROM Dynamic_gastos_periodo WHERE idperiodo = ? LIMIT 1',
          [existing.idperiodo]
        );
        const { quincena, año } = periodRows[0];
        finalSoporte = await subirSoporteGasto(
          existing.idperiodo,
          quincena,
          año,
          existing.tipo_gasto,
          existing.tipo_identificacion,
          existing.numero_identificacion,
          url_soporte
        );
      }

      await auditoria.editarFila(auditoria.contexto(req, acceso), metaGasto(idgasto, 'Cambio de soporte'),
        (conn) => conn.execute('UPDATE Dynamic_gastos SET url_soporte = ? WHERE idgasto = ?', [finalSoporte, idgasto]));
    } else {
      // mode is ALL
      const reenviarValidacion = existing.valida_contable === 'No aplica' && !isContabilidadOrSistema;
      let finalSoporte = eliminar_soporte ? null : (url_soporte || existing.url_soporte);
      if (url_soporte && url_soporte.startsWith('data:')) {
        const [periodRows] = await pool.execute(
          'SELECT quincena, año FROM Dynamic_gastos_periodo WHERE idperiodo = ? LIMIT 1',
          [existing.idperiodo]
        );
        const { quincena, año } = periodRows[0];
        finalSoporte = await subirSoporteGasto(
          existing.idperiodo,
          quincena,
          año,
          tipo_gasto,
          tipo_identificacion,
          numero_identificacion,
          url_soporte
        );
      }

      // Resolve name of Tercero (worker or provider) to use for worker link if needed
      let resolvedTercero = '';
      if (tipo_identificacion === 'CC') {
        const [vRows] = await pool.execute(
          "SELECT Trabajador FROM Maestro_Vinculación WHERE Identificación = ? ORDER BY `Fecha de Ingreso` DESC LIMIT 1",
          [numero_identificacion]
        );
        if (vRows.length) {
          const parts = vRows[0].Trabajador.split(' ** ');
          resolvedTercero = parts.length > 1 ? parts[1].trim() : vRows[0].Trabajador.trim();
        } else {
          resolvedTercero = `CC ${numero_identificacion}`;
        }
      } else if (tipo_identificacion === 'NIT') {
        const [pRows] = await pool.execute(
          "SELECT razon_social FROM Maestro_proveedorcompra WHERE nit = ? LIMIT 1",
          [numero_identificacion]
        );
        if (pRows.length) {
          resolvedTercero = pRows[0].razon_social;
        } else {
          resolvedTercero = `NIT ${numero_identificacion}`;
        }
      }

      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();

        await auditoria.editarFilaEn(conn, auditoria.contexto(req, acceso),
          metaGasto(idgasto, reenviarValidacion ? 'Corrección del responsable tras rechazo de Contabilidad' : undefined), (c) => c.execute(
          `UPDATE Dynamic_gastos 
           SET fechamovimiento = ?, tipo_identificacion = ?, numero_identificacion = ?,
               tipo_gasto = ?, descripcion = ?, valor = ?, url_soporte = ?, observaciones = ?${reenviarValidacion ? ", valida_operacion = 'PENDIENTE', valida_contable = 'PENDIENTE'" : ''}
           WHERE idgasto = ?`,
          [
            fechamovimiento, tipo_identificacion, numero_identificacion,
            tipo_gasto, descripcion || '', valor, finalSoporte, observaciones || null,
            idgasto
          ]
        ));

        // Colaboradores del gasto: solo se ajusta el del tercero (el trabajador que recibió el dinero en
        // Transporte o Alimentación). Los demás colaboradores agregados a mano no se tocan.
        // Si cambia la persona o el valor, su firma deja de valer y debe firmar de nuevo.
        await conn.execute(
          'UPDATE Dynamic_gasto_trabajador SET descripcion_gasto = ?, tipo_gasto = ? WHERE idgasto = ?',
          [descripcion || '', tipo_gasto, idgasto]
        );
        if (esTipoTrabajador(tipo_gasto)) {
          const [gtRows] = await conn.execute(
            'SELECT idgasto_trabajador, identificacion, valor, firma FROM Dynamic_gasto_trabajador WHERE idgasto = ? AND identificacion = ? LIMIT 1',
            [idgasto, existing.numero_identificacion]
          );
          if (gtRows.length) {
            const gt = gtRows[0];
            const cambio = String(gt.identificacion) !== String(numero_identificacion) || Number(gt.valor) !== Number(valor);
            await conn.execute(
              `UPDATE Dynamic_gasto_trabajador
                  SET identificacion = ?, valor = ?, observaciones = ?${cambio ? ", firma = NULL, estado = 'PENDIENTE'" : ''}
                WHERE idgasto_trabajador = ?`,
              [numero_identificacion, valor, observaciones || null, gt.idgasto_trabajador]
            );
          } else {
            await conn.execute(
              `INSERT INTO Dynamic_gasto_trabajador
               (idgasto_trabajador, idgasto, tipo_gasto, regional, operacion, identificacion,
                descripcion_gasto, valor, firma, observaciones, usuario, estado)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'PENDIENTE')`,
              [uuidv4(), idgasto, tipo_gasto, existing.regional, existing.operacion, numero_identificacion,
                descripcion || '', valor, observaciones || null, acceso.usuarioNombre]
            );
          }
        }

        await conn.commit();
      } catch (err) {
        await conn.rollback();
        throw err;
      } finally {
        conn.release();
      }
    }

    if (existing.idreintegro) await sincronizarValorReintegro(existing.idreintegro);
    await recargarSaldosPeriodo(existing.idperiodo);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/gastos/:idgasto/validar-operacion', async (req, res) => {
  try {
    const { usuario, estado } = req.body;
    const { idgasto } = req.params;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Flujo');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [gRows] = await pool.execute('SELECT idperiodo FROM Dynamic_gastos WHERE idgasto = ? LIMIT 1', [idgasto]);
    if (!gRows.length) return res.status(404).json({ error: 'Gasto no encontrado' });
    const idperiodo = gRows[0].idperiodo;

    await auditoria.editarFila(auditoria.contexto(req, acceso), metaGasto(idgasto, 'Validación de operación'),
      (conn) => conn.execute('UPDATE Dynamic_gastos SET valida_operacion = ? WHERE idgasto = ?', [estado, idgasto]));
    
    await recargarSaldosPeriodo(idperiodo);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/gastos/:idgasto/validar-contable', async (req, res) => {
  try {
    const { usuario, estado } = req.body;
    const { idgasto } = req.params;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Flujo');
    if (!acceso || !(await puedeValidarContable(acceso.rol))) {
      return res.status(403).json({ error: 'No autorizado para validación contable.' });
    }

    const [gRows] = await pool.execute('SELECT idperiodo FROM Dynamic_gastos WHERE idgasto = ? LIMIT 1', [idgasto]);
    if (!gRows.length) return res.status(404).json({ error: 'Gasto no encontrado' });
    const idperiodo = gRows[0].idperiodo;

    await auditoria.editarFila(auditoria.contexto(req, acceso), metaGasto(idgasto, 'Validación contable'),
      (conn) => conn.execute('UPDATE Dynamic_gastos SET valida_contable = ? WHERE idgasto = ?', [estado, idgasto]));
    
    await recargarSaldosPeriodo(idperiodo);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Validación masiva de gastos (Contabilidad › Caja Operativa › Flujo de Caja).
// area: 'operacion' (cualquier usuario con acceso a la operación del gasto) o 'contable'
// (roles de Config_Parametros). estado: 'Confirmado', 'No aplica' o 'PENDIENTE'.
router.post('/api/gastos/validar-masivo', async (req, res) => {
  try {
    const { usuario, ids, area, estado } = req.body;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Flujo');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!['operacion', 'contable'].includes(area)) return res.status(400).json({ error: 'Área de validación no válida.' });
    if (!['Confirmado', 'No aplica', 'PENDIENTE'].includes(estado)) return res.status(400).json({ error: 'Estado no válido.' });
    if (area === 'contable' && !(await puedeValidarContable(acceso.rol))) {
      return res.status(403).json({ error: 'No autorizado para validación contable.' });
    }
    const lista = [...new Set((Array.isArray(ids) ? ids : []).map(x => String(x || '').trim()).filter(Boolean))];
    if (!lista.length) return res.status(400).json({ error: 'No se seleccionó ningún gasto.' });
    if (lista.length > 500) return res.status(400).json({ error: 'Máximo 500 gastos por vez.' });

    const ph = lista.map(() => '?').join(',');
    const [rows] = await pool.query(
      `SELECT g.idgasto, g.idperiodo, g.idreintegro, g.operacion, g.valida_contable, resp.operacionprincipal
       FROM Dynamic_gastos g
       LEFT JOIN Dynamic_gastos_periodo p ON p.idperiodo = g.idperiodo
       LEFT JOIN Maestro_responsablegastos resp ON resp.idresponsable = p.idresponsable
       WHERE g.idgasto IN (${ph})`,
      lista
    );
    const permitidas = new Set((acceso.operacionesFiltro || []).map(o => String(o).trim().toLowerCase()));
    const enAlcance = r => acceso.sinFiltro ||
      permitidas.has(String(r.operacion || '').trim().toLowerCase()) ||
      permitidas.has(String(r.operacionprincipal || '').trim().toLowerCase());
    // La validación de operación no se cambia en gastos ya confirmados por contabilidad (salvo Sistema)
    const aplicables = rows.filter(r => enAlcance(r) &&
      !(area === 'operacion' && r.valida_contable === 'Confirmado' && acceso.rol !== 'Sistema'));
    if (aplicables.length) {
      const columna = area === 'operacion' ? 'valida_operacion' : 'valida_contable';
      const ph2 = aplicables.map(() => '?').join(',');
      const idsAplicables = aplicables.map(r => r.idgasto);
      await auditoria.editarFilas(auditoria.contexto(req, acceso), {
        ...metaGasto(null, area === 'operacion' ? 'Validación de operación (masiva)' : 'Validación contable (masiva)'), ids: idsAplicables,
      }, (conn) => conn.query(`UPDATE Dynamic_gastos SET ${columna} = ? WHERE idgasto IN (${ph2})`, [estado, ...idsAplicables]));
      for (const idr of new Set(aplicables.map(r => r.idreintegro).filter(Boolean))) await sincronizarValorReintegro(idr);
      for (const idp of new Set(aplicables.map(r => r.idperiodo))) await recargarSaldosPeriodo(idp);
    }
    res.json({ ok: true, actualizados: aplicables.map(r => r.idgasto), omitidos: lista.length - aplicables.length });
  } catch (err) {
    console.error('[CajaOperativa] validar-masivo:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── 5. REEMBOLSOS (PUBLIC & PENDING) ENDPOINTS ──

router.get('/api/reembolsos/gasto-trabajador/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const [rows] = await pool.execute(
      `SELECT t.*,
              COALESCE(
                (SELECT 
                   CASE 
                     WHEN Trabajador LIKE '% ** %' THEN SUBSTRING_INDEX(Trabajador, ' ** ', -1) 
                     ELSE Trabajador 
                   END 
                 FROM Maestro_Vinculación 
                 WHERE Identificación = t.identificacion 
                 ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1),
                'Colaborador no encontrado'
              ) AS trabajador_nombre,
              seg.Celular AS telefono, seg.Email AS email
       FROM Dynamic_gasto_trabajador t
       LEFT JOIN Maestro_Segmentación seg ON seg.Identificación = t.identificacion
       WHERE t.idgasto_trabajador = ? LIMIT 1`,
      [id]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Registro no encontrado' });
    }
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/api/reembolsos/firmar-gasto-trabajador/:id', async (req, res) => {
  try {
    const { id } = req.params;
    const { firma } = req.body;
    if (!firma) {
      return res.status(400).json({ error: 'La firma es obligatoria.' });
    }

    const [rows] = await pool.execute(
      'SELECT idgasto, identificacion, firma FROM Dynamic_gasto_trabajador WHERE idgasto_trabajador = ? LIMIT 1',
      [id]
    );
    if (!rows.length) {
      return res.status(404).json({ error: 'Registro no encontrado' });
    }
    if (rows[0].firma) {
      return res.status(409).json({ error: 'Este egreso ya fue firmado.' });
    }

    const idgasto = rows[0].idgasto;
    const estado = idgasto ? 'VINCULADO' : 'PENDIENTE';

    await auditoria.editarFila(auditoria.contextoTrabajador(req, rows[0].identificacion, 'Caja operativa'), metaGastoTrabajador(id, 'Firma del colaborador'),
      (conn) => conn.execute('UPDATE Dynamic_gasto_trabajador SET firma = ?, estado = ? WHERE idgasto_trabajador = ?', [firma, estado, id]));

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get('/api/trabajador/:identificacion', async (req, res) => {
  try {
    const { identificacion } = req.params;

    // Query worker info
    const [vinRows] = await pool.execute(
      `SELECT Trabajador, Regional, \`Operación\` AS operacion 
       FROM Maestro_Vinculación 
       WHERE Identificación = ? AND Estado = 'Activo' 
       ORDER BY \`Fecha de Ingreso\` DESC LIMIT 1`,
      [identificacion]
    );

    if (!vinRows.length) {
      return res.status(404).json({ error: 'Trabajador activo no encontrado.' });
    }

    const worker = vinRows[0];

    // Query contact info
    const [segRows] = await pool.execute(
      'SELECT Celular, Email FROM Maestro_Segmentación WHERE Identificación = ? LIMIT 1',
      [identificacion]
    );

    const telefono = segRows.length ? segRows[0].Celular : '';
    const email = segRows.length ? segRows[0].Email : '';

    res.json({
      trabajador: worker.Trabajador,
      regional: worker.Regional,
      operacion: worker.operacion,
      telefono,
      email
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Register public refund request
// ── 6. PROVEEDORES ENDPOINTS ──

router.get('/api/proveedores', async (req, res) => {
  try {
    const { usuario } = req.query;
    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Proveedores');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const [rows] = await pool.execute('SELECT * FROM Maestro_proveedorcompra ORDER BY razon_social ASC');
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/api/proveedores/crear', async (req, res) => {
  try {
    const { usuario, nit, razon_social } = req.body;
    const acceso = (await computarAccesoCajaOperativa(usuario, 'Caja_Proveedores')) || (await computarAccesoCajaOperativa(usuario));
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    const trimmedNit = String(nit || '').trim().toUpperCase();
    const trimmedRazon = String(razon_social || '').trim().toUpperCase();

    if (!trimmedNit || !trimmedRazon) {
      return res.status(400).json({ error: 'NIT y Razón Social son campos obligatorios.' });
    }

    const [existing] = await pool.execute(
      'SELECT nit FROM Maestro_proveedorcompra WHERE nit = ? LIMIT 1',
      [trimmedNit]
    );
    if (existing.length) {
      return res.status(400).json({ error: 'Ya existe un proveedor registrado con este NIT.' });
    }

    await pool.execute(
      'INSERT INTO Maestro_proveedorcompra (nit, razon_social, usuario) VALUES (?, ?, ?)',
      [trimmedNit, trimmedRazon, acceso.usuarioNombre]
    );

    res.json({ ok: true, nit: trimmedNit, razon_social: trimmedRazon });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put('/api/proveedores/:originalNit', async (req, res) => {
  try {
    const { originalNit } = req.params;
    const { usuario, nit, razon_social } = req.body;

    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Proveedores');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!(await puedeGestionarProveedores(acceso.rol))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para editar proveedores.' });
    }

    const trimmedNit = String(nit || '').trim().toUpperCase();
    const trimmedRazon = String(razon_social || '').trim().toUpperCase();

    if (!trimmedNit || !trimmedRazon) {
      return res.status(400).json({ error: 'NIT y Razón Social son obligatorios.' });
    }

    if (trimmedNit !== originalNit) {
      const [exists] = await pool.execute('SELECT nit FROM Maestro_proveedorcompra WHERE nit = ? LIMIT 1', [trimmedNit]);
      if (exists.length) {
        return res.status(400).json({ error: 'Ya existe otro proveedor con el nuevo NIT ingresado.' });
      }
    }

    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();

      const [[antes]] = await conn.execute('SELECT * FROM Maestro_proveedorcompra WHERE nit = ? FOR UPDATE', [originalNit]);
      if (!antes) {
        await conn.rollback();
        return res.status(404).json({ error: 'Proveedor no encontrado.' });
      }
      await conn.execute(
        'UPDATE Maestro_proveedorcompra SET nit = ?, razon_social = ? WHERE nit = ?',
        [trimmedNit, trimmedRazon, originalNit]
      );

      const [movGastos] = await conn.execute(
        "UPDATE Dynamic_gastos SET numero_identificacion = ? WHERE tipo_identificacion = 'NIT' AND numero_identificacion = ?",
        [trimmedNit, originalNit]
      );

      // El NIT es la llave: se registra el cambio con el NIT nuevo y el número de gastos que lo heredaron
      const cambios = auditoria.calcularCambios(antes, { ...antes, nit: trimmedNit, razon_social: trimmedRazon });
      if (cambios) {
        await auditoria.registrar(conn, auditoria.contexto(req, acceso), {
          ...metaCaja('Proveedores', 'Maestro_proveedorcompra', 'nit', trimmedNit, trimmedRazon,
            cambios.nit ? `NIT corregido; ${movGastos.affectedRows || 0} gasto(s) pasaron al NIT nuevo` : null),
          accion: 'EDITAR', cambios,
        });
      }

      await conn.commit();
    } catch (err) {
      await conn.rollback();
      throw err;
    } finally {
      conn.release();
    }

    res.json({ ok: true, nit: trimmedNit, razon_social: trimmedRazon });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.delete('/api/proveedores/:nit', async (req, res) => {
  try {
    const nit = String(req.params.nit || '').trim();
    const usuario = req.query.usuario || (req.body && req.body.usuario);

    const acceso = await computarAccesoCajaOperativa(usuario, 'Caja_Proveedores');
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });
    if (!(await puedeGestionarProveedores(acceso.rol))) {
      return res.status(403).json({ error: 'Tu rol no tiene permiso para eliminar proveedores.' });
    }

    const [[prov]] = await pool.execute(
      'SELECT nit, razon_social FROM Maestro_proveedorcompra WHERE nit = ? LIMIT 1',
      [nit]
    );
    if (!prov) {
      return res.status(404).json({ error: 'Proveedor no encontrado.' });
    }

    const [[uso]] = await pool.execute(
      "SELECT COUNT(*) AS total FROM Dynamic_gastos WHERE tipo_identificacion = 'NIT' AND numero_identificacion = ?",
      [nit]
    );
    if (Number(uso && uso.total) > 0) {
      return res.status(400).json({
        error: `No se puede eliminar este proveedor porque tiene ${uso.total} gasto(s) registrado(s) en Caja Chica.`,
      });
    }

    await auditoria.eliminarFila(
      auditoria.contexto(req, acceso),
      metaCaja('Proveedores', 'Maestro_proveedorcompra', 'nit', prov.nit, prov.razon_social),
      (conn) => conn.execute('DELETE FROM Maestro_proveedorcompra WHERE nit = ?', [nit])
    );

    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
