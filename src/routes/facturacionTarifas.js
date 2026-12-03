/**
 * Facturación › Tarifas: administración de Maestro_Tarifas (Valor Unitario que se propone al
 * registrar un servicio; ver services/tarifasServicio.js → buscarTarifa).
 * Se monta dentro del router de Facturación (/facturacion/api/tarifas...).
 *
 * Cómo se usa una tarifa (buscarTarifa):
 *   - Se busca por Actividad (ID de Config_Actividad, que ya es de una operación) y por Unidad
 *     (Config_Unidad); si la Unidad es CUPO, por Vehículo (Config_Vehiculo).
 *   - Primero la del Proveedor del servicio, luego la de la Transportadora y por último la general.
 *     Proveedor y Transportadora guardan el ID de Maestro_Proveedor / Maestro_Transportadora.
 *   - valor_nomina lo administra Nómina (Producción · Valor fijo Nómina); aquí solo se muestra.
 *
 * Quién ve la pestaña: Maestro_Menu facturacion / Tarifas (alcance de operaciones por Acceso).
 * Quién agrega, edita y elimina: Config_Parametros facturacion / Tarifas
 * (migraciones/2026-12-03_facturacion_tarifas.sql). Sin la fila: Facturación y Sistema.
 * Cada cambio queda en la Auditoría de cambios (Auditoria_Cambios).
 */
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const pool = require('../services/db');
const { computarAccesoFacturacion } = require('../services/accesoFacturacion');
const { opcionesCatalogo } = require('../services/configServicios');
const auditoria = require('../services/auditoria');

const SECCION = 'Tarifas';
const P_EDITAR = 'Roles que pueden agregar y editar tarifas';
const P_ELIMINAR = 'Roles que pueden eliminar tarifas';
const ROLES_DEFECTO = 'Facturación, Sistema';
const TIPOS_COBRO = ['GENERAL', 'TRANSPORTADORA', 'PROVEEDOR'];

const normalizar = (v) => String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
const texto = (v) => String(v == null ? '' : v).trim();
const rolEnLista = (lista, rol) => !!normalizar(rol) && String(lista || '').split(',').some((r) => normalizar(r) === normalizar(rol));

function ahoraBogota() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

async function permisosTarifas(rol) {
  const mapa = { [P_EDITAR]: ROLES_DEFECTO, [P_ELIMINAR]: ROLES_DEFECTO };
  try {
    const [rows] = await pool.execute(
      'SELECT Concepto, Parametro FROM Config_Parametros WHERE Modulo = ? AND Seccion = ? AND Concepto IN (?, ?)',
      ['facturacion', SECCION, P_EDITAR, P_ELIMINAR]
    );
    rows.forEach((r) => { mapa[r.Concepto] = r.Parametro == null ? '' : String(r.Parametro); });
  } catch (err) {
    console.error('[tarifas] No se pudieron leer los permisos:', err.message);
  }
  return { editar: rolEnLista(mapa[P_EDITAR], rol), eliminar: rolEnLista(mapa[P_ELIMINAR], rol) };
}

async function acceso(req, res) {
  const usuario = req.query.usuario || (req.body && req.body.usuario);
  if (!usuario) { res.status(400).json({ error: 'usuario requerido' }); return null; }
  const a = await computarAccesoFacturacion(usuario, SECCION);
  if (!a) { res.status(403).json({ error: 'No tienes acceso a Tarifas.' }); return null; }
  return a;
}

const operacionPermitida = (a, operacion) => a.sinFiltro || a.operacionesFiltro.includes(operacion);

// ── Listado con los nombres de cada referencia y sus alertas ─────────────────
router.get('/api/tarifas', async (req, res) => {
  try {
    const a = await acceso(req, res);
    if (!a) return;
    const [rows] = await pool.query(`
      SELECT t.IdTarifa AS id, t.\`Operación\` AS operacion, o.REGIONAL AS regional,
             t.Actividad AS actividadId, ca.Actividad AS actividad, ca.\`Operación\` AS actividadOperacion,
             t.Unidad AS unidad, (cu.Unidad IS NOT NULL) AS unidadExiste,
             NULLIF(TRIM(t.Vehiculo), '') AS vehiculo, (cv.Vehiculo IS NOT NULL) AS vehiculoExiste,
             UPPER(TRIM(COALESCE(t.\`Tipo de Cobro\`, ''))) AS tipoCobro,
             NULLIF(TRIM(t.Transportadora), '') AS transportadoraId, mt.Transportadora AS transportadora,
             NULLIF(TRIM(t.Proveedor), '') AS proveedorId, mp.Proveedor AS proveedor,
             t.Valor AS valor, t.valor_nomina AS valorNomina, t.Observaciones AS observaciones,
             DATE_FORMAT(t.\`Fecha de Registro\`, '%Y-%m-%d %H:%i') AS fechaRegistro, t.Usuario AS usuario
        FROM Maestro_Tarifas t
        LEFT JOIN Maestro_Operaciones o ON o.\`OPERACIÓN\` = t.\`Operación\`
        LEFT JOIN Config_Actividad ca ON CAST(ca.ID AS CHAR) = t.Actividad
        LEFT JOIN Config_Unidad cu ON cu.Unidad = t.Unidad
        LEFT JOIN Config_Vehiculo cv ON cv.Vehiculo = t.Vehiculo
        LEFT JOIN Maestro_Transportadora mt ON CAST(mt.ID AS CHAR) = t.Transportadora
        LEFT JOIN Maestro_Proveedor mp ON CAST(mp.ID AS CHAR) = t.Proveedor
       ORDER BY t.\`Operación\`, ca.Actividad, t.Unidad, t.Vehiculo`);

    const visibles = rows.filter((r) => operacionPermitida(a, r.operacion));
    // Tarifas repetidas: misma Actividad, Unidad, Vehículo, Transportadora y Proveedor
    const clave = (r) => [r.actividadId, r.unidad, r.vehiculo, r.transportadoraId, r.proveedorId].map(normalizar).join('|');
    const repetidas = new Map();
    visibles.forEach((r) => repetidas.set(clave(r), (repetidas.get(clave(r)) || 0) + 1));

    const tarifas = visibles.map((r) => {
      const alertas = [];
      if (!r.actividadId) alertas.push('Sin actividad: nunca se aplica.');
      else if (!r.actividad) alertas.push('La actividad ya no existe en Config_Actividad: nunca se aplica.');
      else if (normalizar(r.actividadOperacion) !== normalizar(r.operacion)) alertas.push(`La actividad es de ${r.actividadOperacion}: se aplica a los servicios de esa operación.`);
      if (!Number(r.unidadExiste)) alertas.push('La unidad no existe en Config_Unidad.');
      if (normalizar(r.unidad) === 'cupo' && !r.vehiculo) alertas.push('Unidad CUPO sin vehículo: nunca se aplica.');
      if (r.vehiculo && !Number(r.vehiculoExiste)) alertas.push('El vehículo no existe en Config_Vehiculo.');
      if (r.transportadoraId && !r.transportadora) alertas.push('La transportadora ya no existe en Maestro_Transportadora.');
      if (r.proveedorId && !r.proveedor) alertas.push('El proveedor ya no existe en Maestro_Proveedor.');
      const tipoReal = r.proveedorId ? 'PROVEEDOR' : r.transportadoraId ? 'TRANSPORTADORA' : 'GENERAL';
      if (r.tipoCobro !== tipoReal) alertas.push(`Tipo de cobro "${r.tipoCobro || 'vacío'}", pero se aplica como ${tipoReal}.`);
      if (repetidas.get(clave(r)) > 1) alertas.push('Repetida: hay otra tarifa con la misma actividad, unidad, vehículo, transportadora y proveedor (se usa la más reciente).');
      return {
        id: r.id, operacion: r.operacion || '', regional: r.regional || '',
        actividadId: r.actividadId || '', actividad: r.actividad || '', unidad: r.unidad || '', vehiculo: r.vehiculo || '',
        tipoCobro: r.tipoCobro || '', tipoAplicado: tipoReal,
        transportadoraId: r.transportadoraId || '', transportadora: r.transportadora || '',
        proveedorId: r.proveedorId || '', proveedor: r.proveedor || '',
        valor: r.valor == null ? null : Number(r.valor), valorNomina: Number(r.valorNomina || 0),
        observaciones: r.observaciones || '', fechaRegistro: r.fechaRegistro || '', usuario: r.usuario || '', alertas,
      };
    });
    res.json({ ok: true, permisos: await permisosTarifas(a.rol), tarifas });
  } catch (err) {
    console.error('[tarifas] GET /api/tarifas:', err);
    res.status(500).json({ error: 'No se pudieron cargar las tarifas.' });
  }
});

// ── Listas del formulario ────────────────────────────────────────────────────
router.get('/api/tarifas/opciones', async (req, res) => {
  try {
    const a = await acceso(req, res);
    if (!a) return;
    const [[actividades], [unidades], [vehiculos]] = await Promise.all([
      pool.query('SELECT ID AS id, Actividad AS actividad, `Operación` AS operacion FROM Config_Actividad ORDER BY Actividad'),
      pool.query('SELECT Unidad AS unidad FROM Config_Unidad ORDER BY Unidad'),
      pool.query('SELECT Vehiculo AS vehiculo FROM Config_Vehiculo ORDER BY Vehiculo'),
    ]);
    res.json({
      ok: true,
      opsPorRegional: a.opsPorRegional,
      actividades: actividades.filter((x) => operacionPermitida(a, x.operacion)).map((x) => ({ ...x, id: String(x.id) })),
      unidades: unidades.map((u) => u.unidad),
      vehiculos: vehiculos.map((v) => v.vehiculo),
    });
  } catch (err) {
    console.error('[tarifas] GET /api/tarifas/opciones:', err);
    res.status(500).json({ error: 'No se pudieron cargar las opciones.' });
  }
});

// Buscador de Transportadora / Proveedor (ID del maestro y su nombre)
router.get('/api/tarifas/buscar', async (req, res) => {
  try {
    const a = await acceso(req, res);
    if (!a) return;
    const catalogo = req.query.catalogo === 'proveedor' ? 'proveedor' : 'transportadora';
    res.json({ ok: true, opciones: await opcionesCatalogo(catalogo, '', { q: req.query.q || '' }) });
  } catch (err) {
    console.error('[tarifas] GET /api/tarifas/buscar:', err);
    res.status(500).json({ error: 'No se pudo buscar.' });
  }
});

// ── Validación del formulario ────────────────────────────────────────────────
async function leerTarifa(body, a) {
  const operacion = texto(body.operacion);
  const actividad = texto(body.actividadId);
  const unidad = texto(body.unidad).toUpperCase();
  const tipoCobro = texto(body.tipoCobro).toUpperCase() || 'GENERAL';
  if (!operacion || !actividad || !unidad) return { error: 'Operación, Actividad y Unidad son obligatorias.' };
  if (!operacionPermitida(a, operacion)) return { error: 'No tienes acceso a esa operación.' };
  if (!TIPOS_COBRO.includes(tipoCobro)) return { error: 'El Tipo de Cobro debe ser GENERAL, TRANSPORTADORA o PROVEEDOR.' };

  const [[op], [act], [uni]] = await Promise.all([
    pool.query('SELECT 1 FROM Maestro_Operaciones WHERE `OPERACIÓN` = ? LIMIT 1', [operacion]),
    pool.query('SELECT 1 FROM Config_Actividad WHERE ID = ? AND `Operación` = ? LIMIT 1', [actividad, operacion]),
    pool.query('SELECT Unidad FROM Config_Unidad WHERE Unidad = ? LIMIT 1', [unidad]),
  ]);
  if (!op.length) return { error: 'La operación no existe.' };
  if (!act.length) return { error: 'La actividad no pertenece a esa operación.' };
  if (!uni.length) return { error: 'La unidad no existe en Config_Unidad.' };

  let vehiculo = null;
  if (unidad === 'CUPO') {
    vehiculo = texto(body.vehiculo).toUpperCase();
    if (!vehiculo) return { error: 'Con la unidad CUPO el Vehículo es obligatorio.' };
    const [veh] = await pool.query('SELECT Vehiculo FROM Config_Vehiculo WHERE Vehiculo = ? LIMIT 1', [vehiculo]);
    if (!veh.length) return { error: 'El vehículo no existe en Config_Vehiculo.' };
    vehiculo = veh[0].Vehiculo;
  }

  let transportadora = null;
  let proveedor = null;
  if (tipoCobro === 'TRANSPORTADORA') {
    transportadora = texto(body.transportadoraId);
    if (!transportadora) return { error: 'Escoja la Transportadora.' };
    const [t] = await pool.query('SELECT 1 FROM Maestro_Transportadora WHERE ID = ? LIMIT 1', [transportadora]);
    if (!t.length) return { error: 'La transportadora no existe.' };
  } else if (tipoCobro === 'PROVEEDOR') {
    proveedor = texto(body.proveedorId);
    if (!proveedor) return { error: 'Escoja el Proveedor.' };
    const [p] = await pool.query('SELECT 1 FROM Maestro_Proveedor WHERE ID = ? LIMIT 1', [proveedor]);
    if (!p.length) return { error: 'El proveedor no existe.' };
  }

  const valor = Number(String(body.valor == null ? '' : body.valor).replace(',', '.'));
  if (!Number.isFinite(valor) || valor <= 0) return { error: 'El Valor debe ser un número mayor a 0.' };
  if (valor >= 1e12) return { error: 'El Valor es demasiado grande.' };
  return {
    operacion, actividad, unidad: uni[0].Unidad, vehiculo, tipoCobro, transportadora, proveedor,
    valor: Math.round(valor * 1000) / 1000, observaciones: texto(body.observaciones).slice(0, 50) || null,
  };
}

// Otra tarifa con la misma Actividad, Unidad, Vehículo, Transportadora y Proveedor (la que buscarTarifa escogería)
async function tarifaRepetida(t, excluirId = null) {
  const [rows] = await pool.query(
    `SELECT IdTarifa FROM Maestro_Tarifas
      WHERE Actividad = ? AND UPPER(TRIM(Unidad)) = ? AND UPPER(TRIM(COALESCE(Vehiculo, ''))) = ?
        AND TRIM(COALESCE(Transportadora, '')) = ? AND TRIM(COALESCE(Proveedor, '')) = ?
        AND (? IS NULL OR IdTarifa <> ?) LIMIT 1`,
    [t.actividad, t.unidad, (t.vehiculo || '').toUpperCase(), t.transportadora || '', t.proveedor || '', excluirId, excluirId]
  );
  return rows.length > 0;
}

const META = (id) => ({
  modulo: 'facturacion', seccion: SECCION, tabla: 'Maestro_Tarifas', llave: 'IdTarifa', registroId: id,
  referencia: (r) => r && [r['Operación'], r.Unidad, r.Vehiculo, r.Valor != null ? `$${Number(r.Valor)}` : null].filter(Boolean).join(' · '),
});

router.post('/api/tarifas', async (req, res) => {
  try {
    const a = await acceso(req, res);
    if (!a) return;
    if (!(await permisosTarifas(a.rol)).editar) return res.status(403).json({ error: 'Tu rol no puede agregar tarifas.' });
    const t = await leerTarifa(req.body || {}, a);
    if (t.error) return res.status(400).json({ error: t.error });
    if (await tarifaRepetida(t)) return res.status(409).json({ error: 'Ya existe una tarifa con esa Actividad, Unidad, Vehículo y Transportadora / Proveedor. Edítela en lugar de agregar otra.' });

    const id = crypto.randomUUID();
    const ctx = auditoria.contexto(req, a);
    await auditoria.conTransaccion(async (conn) => {
      await conn.execute(
        `INSERT INTO Maestro_Tarifas (IdTarifa, \`Operación\`, Actividad, Unidad, Vehiculo, \`Tipo de Cobro\`, Proveedor, Transportadora,
           Valor, valor_nomina, Observaciones, \`Fecha de Registro\`, Usuario)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
        [id, t.operacion, t.actividad, t.unidad, t.vehiculo, t.tipoCobro, t.proveedor, t.transportadora,
          t.valor, t.observaciones, ahoraBogota(), a.usuarioId]
      );
      await auditoria.registrarCreacionEn(conn, ctx, META(id));
    });
    res.json({ ok: true, id });
  } catch (err) {
    console.error('[tarifas] POST /api/tarifas:', err);
    res.status(500).json({ error: err.message });
  }
});

router.put('/api/tarifas/:id', async (req, res) => {
  try {
    const a = await acceso(req, res);
    if (!a) return;
    if (!(await permisosTarifas(a.rol)).editar) return res.status(403).json({ error: 'Tu rol no puede editar tarifas.' });
    const [actual] = await pool.query('SELECT `Operación` AS operacion FROM Maestro_Tarifas WHERE IdTarifa = ? LIMIT 1', [req.params.id]);
    if (!actual.length) return res.status(404).json({ error: 'Tarifa no encontrada.' });
    if (!operacionPermitida(a, actual[0].operacion)) return res.status(403).json({ error: 'No tienes acceso a la operación de esta tarifa.' });
    const t = await leerTarifa(req.body || {}, a);
    if (t.error) return res.status(400).json({ error: t.error });
    if (await tarifaRepetida(t, req.params.id)) return res.status(409).json({ error: 'Ya existe otra tarifa con esa Actividad, Unidad, Vehículo y Transportadora / Proveedor.' });

    // valor_nomina y Fecha de Registro no se tocan (el primero es de Nómina; la fecha decide cuál se usa si hay repetidas)
    await auditoria.editarFila(auditoria.contexto(req, a), META(req.params.id), (conn) => conn.execute(
      `UPDATE Maestro_Tarifas SET \`Operación\` = ?, Actividad = ?, Unidad = ?, Vehiculo = ?, \`Tipo de Cobro\` = ?,
         Proveedor = ?, Transportadora = ?, Valor = ?, Observaciones = ?, Usuario = ?
       WHERE IdTarifa = ?`,
      [t.operacion, t.actividad, t.unidad, t.vehiculo, t.tipoCobro, t.proveedor, t.transportadora,
        t.valor, t.observaciones, a.usuarioId, req.params.id]
    ));
    res.json({ ok: true });
  } catch (err) {
    console.error('[tarifas] PUT /api/tarifas/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── Eliminar varias (casillas de la tabla) ───────────────────────────────────
// Todo o nada: si una tarifa no se puede eliminar, no se elimina ninguna. Cada una queda en la auditoría.
const MAX_MASIVO = 500;
router.post('/api/tarifas/eliminar-masivo', async (req, res) => {
  try {
    const a = await acceso(req, res);
    if (!a) return;
    if (!(await permisosTarifas(a.rol)).eliminar) return res.status(403).json({ error: 'Tu rol no puede eliminar tarifas.' });
    const ids = [...new Set((Array.isArray(req.body && req.body.ids) ? req.body.ids : []).map(texto).filter(Boolean))];
    if (!ids.length) return res.status(400).json({ error: 'Seleccione al menos una tarifa.' });
    if (ids.length > MAX_MASIVO) return res.status(400).json({ error: `Máximo ${MAX_MASIVO} tarifas por vez.` });

    const [filas] = await pool.query('SELECT IdTarifa AS id, `Operación` AS operacion FROM Maestro_Tarifas WHERE IdTarifa IN (?)', [ids]);
    if (filas.length !== ids.length) return res.status(404).json({ error: 'Algunas tarifas ya no existen. Actualice la tabla e intente de nuevo.' });
    const sinAcceso = filas.filter((f) => !operacionPermitida(a, f.operacion));
    if (sinAcceso.length) return res.status(403).json({ error: `No tienes acceso a la operación de ${sinAcceso.length} de las tarifas seleccionadas.` });

    const ctx = auditoria.contexto(req, a);
    await auditoria.conTransaccion(async (conn) => {
      for (const id of ids) {
        await auditoria.eliminarFilaEn(conn, ctx, { ...META(id), motivo: `Eliminación masiva (${ids.length} tarifas)` },
          (c) => c.execute('DELETE FROM Maestro_Tarifas WHERE IdTarifa = ?', [id]));
      }
    });
    res.json({ ok: true, eliminadas: ids.length });
  } catch (err) {
    console.error('[tarifas] POST /api/tarifas/eliminar-masivo:', err);
    res.status(500).json({ error: err.message });
  }
});

router.delete('/api/tarifas/:id', async (req, res) => {
  try {
    const a = await acceso(req, res);
    if (!a) return;
    if (!(await permisosTarifas(a.rol)).eliminar) return res.status(403).json({ error: 'Tu rol no puede eliminar tarifas.' });
    const [actual] = await pool.query('SELECT `Operación` AS operacion FROM Maestro_Tarifas WHERE IdTarifa = ? LIMIT 1', [req.params.id]);
    if (!actual.length) return res.status(404).json({ error: 'Tarifa no encontrada.' });
    if (!operacionPermitida(a, actual[0].operacion)) return res.status(403).json({ error: 'No tienes acceso a la operación de esta tarifa.' });
    // Los servicios guardan su Valor Unitario: eliminar la tarifa no cambia los servicios ya registrados
    await auditoria.eliminarFila(auditoria.contexto(req, a), META(req.params.id),
      (conn) => conn.execute('DELETE FROM Maestro_Tarifas WHERE IdTarifa = ?', [req.params.id]));
    res.json({ ok: true });
  } catch (err) {
    console.error('[tarifas] DELETE /api/tarifas/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
module.exports.permisosTarifas = permisosTarifas;
