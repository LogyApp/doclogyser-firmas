const express = require('express');
const pool = require('../services/db');
const { computarAccesoNomina } = require('../services/accesoNomina');
const auditoria = require('../services/auditoria');

// Nómina · Quincena Excel (Maestro_Visual_Excel)
// Cada operación tiene una fila con la Quincena que trae el Excel de nómina (Power Query) desde
// las vistas vista_datanomina / vista_horahombre; el Excel filtra el año. Usuario y Fecha Registro
// se guardan solos.
// Acceso a la pestaña: Maestro_Menu (nomina / Quincena_Excel). 1 = todas, 2 = regional, 3 = operación.
//   - Cambiar la Quincena de una operación: todos los que ven la pestaña (en sus operaciones).
//   - Agregar, editar (operación y quincena) y eliminar operaciones: Config_Parametros nomina /
//     Quincena_Excel (migraciones/2026-12-03_nomina_quincena_excel_administrar.sql). Sin la fila: Sistema, Nomina.
// Cada cambio queda en la Auditoría de cambios (Auditoria_Cambios, módulo Nómina).
const router = express.Router();
const { requerirSesion } = require('../middleware/sesion');
router.use(requerirSesion());
const SECCION = 'Quincena_Excel';
const P_ADMINISTRAR = 'Roles que pueden agregar, editar y eliminar operaciones en Quincena Excel';
const ROLES_DEFECTO = 'Sistema, Nomina';

const normalizar = (v) => String(v == null ? '' : v).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

function ahoraBogota() {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  });
  const p = Object.fromEntries(fmt.formatToParts(new Date()).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour === '24' ? '00' : p.hour}:${p.minute}:${p.second}`;
}

async function exigirAcceso(req, res) {
  const usuario = req.query.usuario || (req.body && req.body.usuario);
  if (!usuario) { res.status(400).json({ error: 'usuario requerido' }); return null; }
  const acceso = await computarAccesoNomina(usuario, SECCION);
  if (!acceso) { res.status(403).json({ error: 'No autorizado para Quincena Excel' }); return null; }
  return acceso;
}

function operacionPermitida(acceso, operacion) {
  return acceso.sinFiltro || (acceso.operacionesFiltro || []).includes(operacion);
}

async function puedeAdministrar(rol) {
  let lista = ROLES_DEFECTO;
  try {
    const [rows] = await pool.execute(
      'SELECT Parametro FROM Config_Parametros WHERE Modulo = ? AND Seccion = ? AND Concepto = ? LIMIT 1',
      ['nomina', SECCION, P_ADMINISTRAR]
    );
    if (rows.length) lista = rows[0].Parametro == null ? '' : String(rows[0].Parametro);
  } catch (err) {
    console.error('[quincenaExcel] No se pudo leer el permiso de administrar:', err.message);
  }
  return !!normalizar(rol) && lista.split(',').some(r => normalizar(r) === normalizar(rol));
}

async function exigirAdministrar(req, res) {
  const acceso = await exigirAcceso(req, res);
  if (!acceso) return null;
  if (!(await puedeAdministrar(acceso.rol))) {
    res.status(403).json({ error: 'Tu rol no puede agregar, editar ni eliminar operaciones en Quincena Excel.' });
    return null;
  }
  return acceso;
}

// Quincenas únicas de Maestro_Fechas, en orden del año (1. Enero Q1 … 12. Diciembre Q2)
async function listarQuincenas() {
  const [rows] = await pool.execute(
    'SELECT `Quincena` AS quincena FROM `Maestro_Fechas` WHERE `Quincena` IS NOT NULL AND `Quincena` <> \'\' ' +
    'GROUP BY `Quincena` ORDER BY MIN(`Mes`), MIN(`Día`)'
  );
  return rows.map(r => r.quincena);
}

async function filaDe(operacion) {
  const [rows] = await pool.execute('SELECT `Operación` AS operacion FROM `Maestro_Visual_Excel` WHERE `Operación` = ? LIMIT 1', [operacion]);
  return rows[0] || null;
}

// Valida operación y quincena del formulario (agregar / editar)
async function leerFormulario(body, acceso) {
  const operacion = String(body.operacion || '').trim();
  const quincena = String(body.quincena || '').trim();
  if (!operacion || !quincena) return { error: 'Operación y Quincena son obligatorias.' };
  if (!operacionPermitida(acceso, operacion)) return { error: 'No tienes acceso a esa operación.' };
  const [op] = await pool.execute('SELECT `REGIONAL` AS regional FROM `Maestro_Operaciones` WHERE `OPERACIÓN` = ? LIMIT 1', [operacion]);
  if (!op.length) return { error: 'La operación no existe en Maestro_Operaciones.' };
  if (!(await listarQuincenas()).includes(quincena)) return { error: `La quincena "${quincena}" no existe en Maestro_Fechas.` };
  return { operacion, quincena };
}

const META = (operacion) => ({
  modulo: 'nomina', seccion: SECCION, tabla: 'Maestro_Visual_Excel', llave: 'Operación', registroId: operacion,
  referencia: (r) => r && r['Operación'],
});

router.get('/api/registros', async (req, res) => {
  try {
    const acceso = await exigirAcceso(req, res);
    if (!acceso) return;

    const [rows] = await pool.execute(
      `SELECT v.\`Operación\` AS operacion, v.\`Quincena\` AS quincena, v.\`Usuario\` AS usuario,
              DATE_FORMAT(v.\`Fecha Registro\`, '%Y-%m-%d %H:%i') AS fechaRegistro,
              o.\`REGIONAL\` AS regional
       FROM \`Maestro_Visual_Excel\` v
       LEFT JOIN (SELECT \`OPERACIÓN\`, MAX(\`REGIONAL\`) AS REGIONAL FROM \`Maestro_Operaciones\` GROUP BY \`OPERACIÓN\`) o
         ON o.\`OPERACIÓN\` = v.\`Operación\`
       ORDER BY v.\`Operación\``
    );
    const registros = rows.filter(r => operacionPermitida(acceso, r.operacion));
    const administrar = await puedeAdministrar(acceso.rol);

    // Operaciones activas (del alcance) que todavía no tienen fila: las que se pueden agregar
    let disponibles = [];
    if (administrar) {
      const conFila = new Set(rows.map(r => r.operacion));
      const [ops] = await pool.execute(
        "SELECT `OPERACIÓN` AS operacion, MAX(`REGIONAL`) AS regional FROM `Maestro_Operaciones` WHERE `REGIONAL` <> 'INACTIVO' GROUP BY `OPERACIÓN` ORDER BY `OPERACIÓN`"
      );
      disponibles = ops.filter(o => !conFila.has(o.operacion) && operacionPermitida(acceso, o.operacion));
    }

    const [hoy] = await pool.execute(
      'SELECT `Quincena` AS quincena FROM `Maestro_Fechas` WHERE `Fecha` = ? LIMIT 1',
      [ahoraBogota().slice(0, 10)]
    );

    res.json({
      ok: true,
      registros,
      quincenas: await listarQuincenas(),
      quincenaActual: hoy.length ? hoy[0].quincena : null,
      puedeAdministrar: administrar,
      operacionesDisponibles: disponibles,
    });
  } catch (err) {
    console.error('[quincenaExcel] GET /api/registros:', err);
    res.status(500).json({ error: 'No se pudieron cargar las quincenas por operación.' });
  }
});

// Cambiar la Quincena de una operación (todos los que ven la pestaña, en sus operaciones)
router.put('/api/registros', async (req, res) => {
  try {
    const acceso = await exigirAcceso(req, res);
    if (!acceso) return;

    const operacion = String(req.body.operacion || '').trim();
    const quincena = String(req.body.quincena || '').trim();
    if (!operacion || !quincena) return res.status(400).json({ error: 'Operación y Quincena son obligatorias.' });
    if (!operacionPermitida(acceso, operacion)) {
      return res.status(403).json({ error: 'No tienes acceso a esa operación.' });
    }
    if (!(await listarQuincenas()).includes(quincena)) {
      return res.status(400).json({ error: `La quincena "${quincena}" no existe en Maestro_Fechas.` });
    }
    if (!(await filaDe(operacion))) return res.status(404).json({ error: 'La operación no está en Maestro_Visual_Excel.' });

    const fecha = ahoraBogota();
    await auditoria.editarFila(auditoria.contexto(req, acceso), { ...META(operacion), ignorar: ['Usuario', 'Fecha Registro'] }, (conn) => conn.execute(
      'UPDATE `Maestro_Visual_Excel` SET `Quincena` = ?, `Usuario` = ?, `Fecha Registro` = ? WHERE `Operación` = ?',
      [quincena, acceso.usuarioId, fecha, operacion]
    ));

    res.json({ ok: true, registro: { operacion, quincena, usuario: acceso.usuarioId, fechaRegistro: fecha.slice(0, 16) } });
  } catch (err) {
    console.error('[quincenaExcel] PUT /api/registros:', err);
    res.status(500).json({ error: 'No se pudo guardar la quincena.' });
  }
});

// Agregar una operación (Sistema, Nomina)
router.post('/api/registros', async (req, res) => {
  try {
    const acceso = await exigirAdministrar(req, res);
    if (!acceso) return;
    const f = await leerFormulario(req.body || {}, acceso);
    if (f.error) return res.status(400).json({ error: f.error });
    if (await filaDe(f.operacion)) return res.status(409).json({ error: `La operación ${f.operacion} ya está en la tabla. Cambie su quincena en lugar de agregarla.` });

    const fecha = ahoraBogota();
    const ctx = auditoria.contexto(req, acceso);
    await auditoria.conTransaccion(async (conn) => {
      await conn.execute(
        'INSERT INTO `Maestro_Visual_Excel` (`Operación`, `Quincena`, `Usuario`, `Fecha Registro`) VALUES (?, ?, ?, ?)',
        [f.operacion, f.quincena, acceso.usuarioId, fecha]
      );
      await auditoria.registrarCreacionEn(conn, ctx, META(f.operacion));
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[quincenaExcel] POST /api/registros:', err);
    res.status(500).json({ error: 'No se pudo agregar la operación.' });
  }
});

// Editar una operación: cambiarla por otra y/o su quincena (Sistema, Nomina)
router.put('/api/registros/:operacion', async (req, res) => {
  try {
    const acceso = await exigirAdministrar(req, res);
    if (!acceso) return;
    const actual = String(req.params.operacion || '').trim();
    if (!(await filaDe(actual))) return res.status(404).json({ error: 'La operación no está en Maestro_Visual_Excel.' });
    if (!operacionPermitida(acceso, actual)) return res.status(403).json({ error: 'No tienes acceso a esa operación.' });
    const f = await leerFormulario(req.body || {}, acceso);
    if (f.error) return res.status(400).json({ error: f.error });
    if (f.operacion !== actual && await filaDe(f.operacion)) {
      return res.status(409).json({ error: `La operación ${f.operacion} ya está en la tabla.` });
    }

    // La llave (Operación) puede cambiar: se lee la fila antes por el nombre actual y después por el nuevo
    const fecha = ahoraBogota();
    const ctx = auditoria.contexto(req, acceso);
    await auditoria.conTransaccion(async (conn) => {
      const [[antes]] = await conn.query('SELECT * FROM `Maestro_Visual_Excel` WHERE `Operación` = ? LIMIT 1 FOR UPDATE', [actual]);
      await conn.execute(
        'UPDATE `Maestro_Visual_Excel` SET `Operación` = ?, `Quincena` = ?, `Usuario` = ?, `Fecha Registro` = ? WHERE `Operación` = ?',
        [f.operacion, f.quincena, acceso.usuarioId, fecha, actual]
      );
      const [[despues]] = await conn.query('SELECT * FROM `Maestro_Visual_Excel` WHERE `Operación` = ? LIMIT 1', [f.operacion]);
      const cambios = auditoria.calcularCambios(antes, despues, { ignorar: ['Usuario', 'Fecha Registro'] });
      if (cambios) {
        await auditoria.registrar(conn, ctx, {
          modulo: 'nomina', seccion: SECCION, tabla: 'Maestro_Visual_Excel', registroId: f.operacion,
          referencia: f.operacion === actual ? actual : `${actual} → ${f.operacion}`, accion: 'EDITAR', cambios,
        });
      }
    });
    res.json({ ok: true });
  } catch (err) {
    console.error('[quincenaExcel] PUT /api/registros/:operacion:', err);
    res.status(500).json({ error: 'No se pudo editar la operación.' });
  }
});

// Eliminar una operación (Sistema, Nomina)
router.delete('/api/registros/:operacion', async (req, res) => {
  try {
    const acceso = await exigirAdministrar(req, res);
    if (!acceso) return;
    const operacion = String(req.params.operacion || '').trim();
    if (!(await filaDe(operacion))) return res.status(404).json({ error: 'La operación no está en Maestro_Visual_Excel.' });
    if (!operacionPermitida(acceso, operacion)) return res.status(403).json({ error: 'No tienes acceso a esa operación.' });
    await auditoria.eliminarFila(auditoria.contexto(req, acceso), META(operacion),
      (conn) => conn.execute('DELETE FROM `Maestro_Visual_Excel` WHERE `Operación` = ?', [operacion]));
    res.json({ ok: true });
  } catch (err) {
    console.error('[quincenaExcel] DELETE /api/registros/:operacion:', err);
    res.status(500).json({ error: 'No se pudo eliminar la operación.' });
  }
});

module.exports = router;
