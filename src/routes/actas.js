const express = require('express');
const multer = require('multer');
const pool = require('../services/db');
const auditoria = require('../services/auditoria');
const { generarToken } = require('../services/token');
const { subirEvidenciaActa } = require('../services/storage');
const {
  calcularStockActa,
  calcularStockCategoria,
  resolverCondicionCategoria,
  registrarKardexActa,
  revertirKardexActa,
  construirDatosPlantilla,
  regenerarPDFActa,
  generarPDFDirectoActa,
  esActaSinFirma,
  actaAdmiteFirma,
} = require('../services/actas');
const { notificarActaFirma } = require('../services/email');
const {
  obtenerConfigActas,
  obtenerConfigControlEntregasActas,
  horasVigenciaEnlaceActas,
  correoActasHabilitado,
  obtenerCategoriasRestringidas,
  normalizarTexto,
  obtenerLimitesReporte,
} = require('../services/configInventario');
const { generarXlsx, encabezadoCsv, filaCsv, nombreArchivo } = require('../services/exportarReporte');

const { accesoSeccion } = require('../services/maestroMenu');

const { requerirSesionApiSalvo, usuarioDeSesionEnCuerpo } = require('../middleware/sesion');
const router = express.Router();
// Seguridad: toda la API exige la sesión del ERP.
router.use('/api', requerirSesionApiSalvo([]));
const { opcionesSubida } = require('../middleware/seguridad');
const upload = multer({ storage: multer.memoryStorage(), ...opcionesSubida() }); // 30 MB, 30 archivos, sin programas ni scripts

// Reglas de Actas en Config_Parametros (inventario / Actas): interruptor del correo de firma,
// vigencia del enlace, editar actas firmadas, regenerar PDF y lógica de abastecimiento.
// Categorías del acceso restringido: inventario / General. Ver services/configInventario.js.
const SECCION = 'Actas';

function agruparOperacionesPorRegional(rows) {
  const opsPorRegional = {};
  rows.forEach((row) => {
    const regional = row.REGIONAL || row.Regional || '';
    const operacion = row['OPERACIÓN'] || row['Operación'] || row.OPERACIÓN || row.Operacion;
    if (!regional || !operacion) return;
    if (!opsPorRegional[regional]) opsPorRegional[regional] = [];
    opsPorRegional[regional].push(operacion);
  });
  return opsPorRegional;
}

async function obtenerContactoTrabajador(identificacion) {
  const [[row]] = await pool.execute(
    'SELECT Email, Celular, Camiseta, Pantalon, Botas, Numero FROM `Maestro_Segmentación` WHERE Identificación = ? LIMIT 1',
    [identificacion]
  );
  return {
    email: (row && row.Email) || '',
    celular: (row && row.Celular) || '',
    camisa: (row && row.Camiseta) || '',
    pantalon: (row && row.Pantalon) || '',
    botas: (row && row.Botas) || '',
    numero: (row && row.Numero) || ''
  };
}

// Estado del trabajador según su vinculación más reciente: a un Retirado no se le envía el correo del acta.
async function trabajadorRetirado(identificacion) {
  const [[row]] = await pool.execute(
    'SELECT Estado FROM `Maestro_Vinculación` WHERE Identificación = ? ORDER BY `Fecha de Ingreso` DESC LIMIT 1',
    [identificacion]
  );
  return !!row && String(row.Estado || '').trim().toLowerCase() === 'retirado';
}

// Actualiza Email/Celular en Maestro_Segmentación (tabla maestra compartida del trabajador).
async function actualizarContactoTrabajador(identificacion, email, celular, req = null) {
  if (!identificacion) return;
  const sets = [];
  const params = [];
  if (email !== undefined && email !== null && email !== '') { sets.push('Email = ?'); params.push(email); }
  if (celular !== undefined && celular !== null && celular !== '') { sets.push('Celular = ?'); params.push(celular); }
  if (!sets.length) return;
  params.push(identificacion);
  // Auditoría de cambios: quien registra o envía el acta (si viene el usuario), o el proceso de Actas
  const usuario = req && ((req.body && req.body.usuario) || (req.query && req.query.usuario));
  const ctx = usuario ? await auditoria.contextoDeUsuario(req, usuario) : auditoria.contextoProceso('Actas');
  await auditoria.editarFila(ctx, auditoria.metaSegmentacion(identificacion, 'Contacto (Actas)'),
    (conn) => conn.execute(`UPDATE \`Maestro_Segmentación\` SET ${sets.join(', ')} WHERE Identificación = ?`, params));
}

async function computarAccesoActas(usuarioId) {
  if (!usuarioId) return null;

  const [uRows] = await pool.execute(
    'SELECT ID, Nombre, Rol, Regional, Dispositivo, `Operación` FROM Maestro_Usuarios WHERE ID = ?',
    [usuarioId]
  );
  if (!uRows.length) return null;

  const usuario = uRows[0];
  const rol = usuario.Rol || '';
  const regional = usuario.Regional || '';
  const dispositivo = usuario.Dispositivo || '';
  const operacion = usuario['Operación'] || '';

  const accesoCode = await accesoSeccion('inventario', rol, SECCION); // Maestro_Menu
  if (accesoCode === null) return null; // Sin acceso a la pestaña de Actas

  const acceso = {
    usuarioId: usuario.ID,
    usuarioNombre: usuario.Nombre || usuario.ID,
    rol,
    regional,
    dispositivo,
    operacion,
    accesoCode,
    operacionesFiltro: [],
  };

  if (accesoCode === 3 || accesoCode === 6) {
    const tieneDispositivo = dispositivo && dispositivo.trim() !== '';
    if (tieneDispositivo) {
      const dispositivos = dispositivo.split(',').map(d => d.trim()).filter(Boolean);
      if (dispositivos.length) {
        const ph = dispositivos.map(() => '?').join(',');
        const [rows] = await pool.execute(
          `SELECT DISTINCT OPERACIÓN FROM Maestro_Operaciones WHERE (SOCIODEMOGRAFICA IN (${ph}) OR MODALIDAD IN (${ph})) AND REGIONAL != 'INACTIVO'`,
          [...dispositivos, ...dispositivos]
        );
        acceso.operacionesFiltro = rows.map(r => r.OPERACIÓN).filter(Boolean);
      }
    } else if (operacion) {
      acceso.operacionesFiltro = [operacion];
    }
  }

  return acceso;
}

async function computarConfigCreacionActa(usuarioId) {
  if (!usuarioId) return null;

  const [uRows] = await pool.execute(
    'SELECT ID, Nombre, Rol, Regional, Dispositivo, `Operación` FROM Maestro_Usuarios WHERE ID = ?',
    [usuarioId]
  );
  if (!uRows.length) return null;

  const usuario = uRows[0];
  const rol = usuario.Rol || '';
  const regional = usuario.Regional || '';
  const dispositivo = usuario.Dispositivo || '';
  const operacion = usuario['Operación'] || '';

  const accesoCode = await accesoSeccion('inventario', rol, SECCION); // Maestro_Menu

  let opRows = [];
  if (accesoCode === 1 || accesoCode === 4) {
    const [rows] = await pool.execute(
      "SELECT OPERACIÓN, REGIONAL FROM Maestro_Operaciones WHERE REGIONAL != 'INACTIVO' ORDER BY REGIONAL, OPERACIÓN"
    );
    opRows = rows;
  } else if (accesoCode === 2 || accesoCode === 5) {
    const [rows] = await pool.execute(
      "SELECT DISTINCT OPERACIÓN, REGIONAL FROM Maestro_Operaciones WHERE REGIONAL = ? AND REGIONAL != 'INACTIVO' ORDER BY OPERACIÓN",
      [regional]
    );
    opRows = rows;
  } else if (accesoCode === 3 || accesoCode === 6) {
    const tieneDispositivo = dispositivo && dispositivo.trim() !== '';
    if (tieneDispositivo) {
      const dispositivos = dispositivo.split(',').map(d => d.trim()).filter(Boolean);
      if (dispositivos.length) {
        const ph = dispositivos.map(() => '?').join(',');
        const [rows] = await pool.execute(
          `SELECT DISTINCT OPERACIÓN, REGIONAL FROM Maestro_Operaciones WHERE (SOCIODEMOGRAFICA IN (${ph}) OR MODALIDAD IN (${ph})) AND REGIONAL != 'INACTIVO' ORDER BY OPERACIÓN`,
          [...dispositivos, ...dispositivos]
        );
        opRows = rows;
      }
    } else if (operacion) {
      const [rows] = await pool.execute(
        "SELECT DISTINCT OPERACIÓN, REGIONAL FROM Maestro_Operaciones WHERE OPERACIÓN = ? AND REGIONAL != 'INACTIVO' ORDER BY OPERACIÓN",
        [operacion]
      );
      opRows = rows;
    }
  } else if (operacion) {
    const [rows] = await pool.execute(
      "SELECT DISTINCT OPERACIÓN, REGIONAL FROM Maestro_Operaciones WHERE OPERACIÓN = ? AND REGIONAL != 'INACTIVO' ORDER BY OPERACIÓN",
      [operacion]
    );
    opRows = rows;
  }

  const opsPorRegional = agruparOperacionesPorRegional(opRows);
  const categoriasConds = [4, 5, 6].includes(accesoCode) ? await obtenerCategoriasRestringidas() : null;
  const cfgActas = await obtenerConfigActas(rol);

  return {
    rol,
    regional,
    operacion,
    opsPorRegional,
    categoriasRestringidas: categoriasConds,
    puedePersonalRetirado: !!cfgActas.puedePersonalRetirado,
    puedeCargaMasiva: !!cfgActas.puedeCargaMasiva,
  };
}

// ═════ Redirección a la interfaz (pestaña Actas dentro del módulo de Inventario) ═════
// ── Visibilidad de actas según el acceso del rol (Maestro_Menu, inventario / Actas) ──
// 1 todo · 2 su regional · 3 sus operaciones/dispositivo · 4/5/6 igual que 1/2/3 pero solo las
// categorías del acceso restringido (Config_Parametros inventario / General), más lo que el
// propio usuario registró. Sin acceso configurado: solo lo propio.
async function condicionesVisibilidadActas(acceso) {
  const code = acceso.accesoCode;
  const conds = [];
  const params = [];
  const restringidas = [4, 5, 6].includes(code) ? await obtenerCategoriasRestringidas() : [];
  const phCat = restringidas.map(() => '?').join(',');
  const ops = acceso.operacionesFiltro || [];
  const phOps = ops.map(() => '?').join(',');
  const regionalDe = '(SELECT REGIONAL FROM Maestro_Operaciones o WHERE o.OPERACIÓN = da.operacion LIMIT 1)';

  if (code === null || code === undefined) {
    conds.push('da.Usuario = ?'); params.push(acceso.usuarioId);
  } else if (code === 2) {
    conds.push(`${regionalDe} = ?`); params.push(acceso.regional);
  } else if (code === 3) {
    if (ops.length) { conds.push(`da.operacion IN (${phOps})`); params.push(...ops); } else conds.push('1 = 0');
  } else if (code === 4) {
    conds.push(`(da.Categoria IN (${phCat}) OR da.Usuario = ?)`); params.push(...restringidas, acceso.usuarioId);
  } else if (code === 5) {
    conds.push(`( (${regionalDe} = ? AND da.Categoria IN (${phCat})) OR da.Usuario = ? )`); params.push(acceso.regional, ...restringidas, acceso.usuarioId);
  } else if (code === 6) {
    if (ops.length) {
      conds.push(`( (da.operacion IN (${phOps}) AND da.Categoria IN (${phCat})) OR da.Usuario = ? )`);
      params.push(...ops, ...restringidas, acceso.usuarioId);
    } else {
      conds.push('da.Usuario = ?'); params.push(acceso.usuarioId);
    }
  }
  // code === 1: sin condición (ve todo)
  return { conds, params };
}

// La misma regla para una sola acta.
async function puedeVerActa(acceso, acta) {
  if (!acceso || !acta) return false;
  const propia = String(acta.Usuario || '') === String(acceso.usuarioId || '');
  const code = acceso.accesoCode;
  if (code === null || code === undefined) return propia;
  if (code === 1) return true;
  const enOps = (acceso.operacionesFiltro || []).some((o) => normalizarTexto(o) === normalizarTexto(acta.operacion));
  let mismaRegional = false;
  if (code === 2 || code === 5) {
    const [[op]] = await pool.execute('SELECT REGIONAL FROM Maestro_Operaciones WHERE `OPERACIÓN` = ? LIMIT 1', [acta.operacion]);
    mismaRegional = Boolean(op) && normalizarTexto(op.REGIONAL) === normalizarTexto(acceso.regional);
  }
  let catRestringida = false;
  if ([4, 5, 6].includes(code)) {
    const restringidas = await obtenerCategoriasRestringidas();
    catRestringida = restringidas.some((c) => normalizarTexto(c) === normalizarTexto(acta.Categoria));
  }
  if (code === 2) return mismaRegional;
  if (code === 3) return enOps;
  if (code === 4) return catRestringida || propia;
  if (code === 5) return (mismaRegional && catRestringida) || propia;
  if (code === 6) return (enOps && catRestringida) || propia;
  return propia;
}

// Carga un acta y verifica que el usuario la pueda ver. Devuelve { acceso, acta } o { status, error }.
async function cargarActaVisible(usuario, id) {
  if (!usuario) return { status: 400, error: 'usuario requerido' };
  const acceso = await computarAccesoActas(usuario);
  if (!acceso) return { status: 403, error: 'Usuario no autorizado' };
  const [[acta]] = await pool.execute('SELECT * FROM Dynamic_Actas WHERE IdActa = ?', [id]);
  if (!acta) return { status: 404, error: 'Acta no encontrada' };
  if (!(await puedeVerActa(acceso, acta))) return { status: 403, error: 'No tiene acceso a esta acta.' };
  return { acceso, acta };
}

// ¿Puede el usuario crear actas en esta operación y categoría? (alcance de creación del rol)
async function validarCreacionActa(usuario, operacion, categoria) {
  const cfg = await computarConfigCreacionActa(usuario);
  if (!cfg) return 'Usuario no autorizado para crear actas.';
  const enAlcance = Object.values(cfg.opsPorRegional).some((ops) => ops.some((o) => normalizarTexto(o) === normalizarTexto(operacion)));
  if (!enAlcance) return `No tiene permiso para crear actas en la operación ${operacion}.`;
  if (cfg.categoriasRestringidas && !cfg.categoriasRestringidas.some((c) => normalizarTexto(c) === normalizarTexto(categoria))) {
    return `Su rol no puede crear actas de la categoría ${categoria}.`;
  }
  return null;
}

router.get('/', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).send('<h2>Error: Parámetro ?usuario requerido</h2>');
    const acceso = await computarAccesoActas(usuario);
    if (!acceso) return res.status(403).send('<h2>Error: Usuario no autorizado</h2>');
    res.redirect(`/inventario?usuario=${encodeURIComponent(usuario)}#actas`);
  } catch (err) {
    console.error('[actas] Error redirigiendo:', err);
    res.status(500).send('<h2>Error interno del servidor</h2>');
  }
});

// ═════ API: GET /api/categorias ═════
router.get('/api/categorias', async (req, res) => {
  try {
    // Seguridad: exige usuario con la pestaña Actas (antes respondía sin usuario)
    if (!req.query.usuario || !(await computarAccesoActas(req.query.usuario))) {
      return res.status(403).json({ error: 'Usuario no autorizado' });
    }
    const [rows] = await pool.execute('SELECT Categoria FROM Config_Categoria_Inventario ORDER BY Categoria');
    res.json(rows.map(r => r.Categoria));
  } catch (err) {
    console.error('[actas] GET /api/categorias:', err);
    res.status(500).json([]);
  }
});

// ═════ API: GET /api/config-creacion ═════
router.get('/api/config-creacion', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const config = await computarConfigCreacionActa(usuario);
    if (!config) return res.status(403).json({ error: 'Usuario no autorizado' });
    res.json(config);
  } catch (err) {
    console.error('[actas] GET /api/config-creacion:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: GET /api/trabajadores-buscar ═════
router.get('/api/trabajadores-buscar', async (req, res) => {
  try {
    // Seguridad: exige usuario con la pestaña Actas (antes respondía sin usuario)
    if (!req.query.usuario) {
      return res.status(403).json({ error: 'Usuario no autorizado' });
    }
    const acceso = await computarAccesoActas(req.query.usuario);
    if (!acceso) {
      return res.status(403).json({ error: 'Usuario no autorizado' });
    }
    const { q } = req.query;
    if (!q || q.trim().length < 2) return res.json([]);

    const cfgActas = await obtenerConfigActas(acceso.rol);
    const puedeRetirados = !!cfgActas.puedePersonalRetirado;
    const term = `%${q.trim()}%`;
    const estadoCond = puedeRetirados ? "AND v.Estado IN ('Activo', 'Retirado')" : "AND v.Estado = 'Activo'";

    const [rows] = await pool.execute(
      `SELECT v.Identificación, COALESCE(NULLIF(TRIM(s.Trabajador), ''), v.Trabajador) AS Trabajador, v.Regional, v.\`Operación\`, v.Estado
       FROM \`Maestro_Vinculación\` v
       INNER JOIN (
         SELECT Identificación, MAX(\`Fecha de Ingreso\`) AS MaxFecha
         FROM \`Maestro_Vinculación\`
         GROUP BY Identificación
       ) ult ON v.Identificación = ult.Identificación AND v.\`Fecha de Ingreso\` = ult.MaxFecha
       LEFT JOIN \`Maestro_Segmentación\` s ON s.Identificación = v.Identificación
       WHERE (CAST(v.Identificación AS CHAR) LIKE ? OR COALESCE(NULLIF(TRIM(s.Trabajador), ''), v.Trabajador) COLLATE utf8mb4_general_ci LIKE ?)
         ${estadoCond}
       ORDER BY Trabajador LIMIT 15`,
      [term, term]
    );

    if (rows.length === 0) {
      const estadoCondSeg = puedeRetirados ? "AND s.Estado IN ('Activo', 'Retirado')" : "AND s.Estado = 'Activo'";
      const [segRows] = await pool.execute(
        `SELECT s.Identificación, s.Trabajador, '' AS Regional, s.\`Operación\`, s.Estado
         FROM \`Maestro_Segmentación\` s
         WHERE (CAST(s.Identificación AS CHAR) LIKE ? OR s.Trabajador COLLATE utf8mb4_general_ci LIKE ?)
           ${estadoCondSeg}
         ORDER BY s.Trabajador LIMIT 15`,
        [term, term]
      );
      return res.json(segRows);
    }

    res.json(rows);
  } catch (err) {
    console.error('[actas] GET /api/trabajadores-buscar:', err);
    res.status(500).json([]);
  }
});

// ═════ API: GET /api/stock-categoria (stock por artículo para una Operación+Categoria) ═════
router.get('/api/stock-categoria', async (req, res) => {
  try {
    // Seguridad: exige usuario con la pestaña Actas (antes respondía sin usuario)
    if (!req.query.usuario || !(await computarAccesoActas(req.query.usuario))) {
      return res.status(403).json({ error: 'Usuario no autorizado' });
    }
    const { operacion, categoria } = req.query;
    if (!operacion || !categoria) return res.status(400).json({ error: 'operacion y categoria requeridos' });

    const condicion = await resolverCondicionCategoria(categoria);
    // Solo Condicion = 'Definitivo' mueve Kardex; para cualquier otra ni se muestra
    // el disponible ni se bloquea el ingreso de cantidad.
    const aplica = condicion === 'Definitivo';
    const bloquea = aplica;
    if (!aplica) return res.json({ aplica: false, bloquea: false, operacionPrincipal: null, stock: {} });

    const resultado = await calcularStockCategoria(operacion, categoria);
    res.json({ aplica: true, bloquea, ...resultado });
  } catch (err) {
    console.error('[actas] GET /api/stock-categoria:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: GET /api/trabajador-contacto (Email/Celular desde Maestro_Segmentación) ═════
router.get('/api/trabajador-contacto', async (req, res) => {
  try {
    // Seguridad: exige usuario con la pestaña Actas (antes respondía sin usuario: correo y celular del trabajador)
    if (!req.query.usuario || !(await computarAccesoActas(req.query.usuario))) {
      return res.status(403).json({ error: 'Usuario no autorizado' });
    }
    const { identificacion } = req.query;
    if (!identificacion) return res.status(400).json({ error: 'identificacion requerida' });
    const contacto = await obtenerContactoTrabajador(identificacion);
    res.json(contacto);
  } catch (err) {
    console.error('[actas] GET /api/trabajador-contacto:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ Control de duplicados y alertas de entregas repetidas en el mes (Config_Parametros) ═════
function condicionAlertaEntregaMesSQL(clasificaciones = []) {
  if (!Array.isArray(clasificaciones) || !clasificaciones.length) return null;
  const ph = clasificaciones.map(() => '?').join(',');
  const cond = `(da.Estado != 'Anulada' AND da.Fecha_Entrega IS NOT NULL AND EXISTS (
    SELECT 1
      FROM Dynamic_Actas_Items ai1
      JOIN Dynamic_Articulos ar1 ON ar1.Id = ai1.IdArticulo
     WHERE ai1.IdActa = da.IdActa
       AND UPPER(TRIM(ar1.ClaseArticulo)) IN (${ph})
       AND EXISTS (
         SELECT 1
           FROM Dynamic_Actas da2
           JOIN Dynamic_Actas_Items ai2 ON ai2.IdActa = da2.IdActa
           JOIN Dynamic_Articulos ar2 ON ar2.Id = ai2.IdArticulo
          WHERE da2.identificacion = da.identificacion
            AND da2.Estado != 'Anulada'
            AND da2.Fecha_Entrega IS NOT NULL
            AND da2.Fecha_Entrega >= DATE_FORMAT(da.Fecha_Entrega, '%Y-%m-01')
            AND da2.Fecha_Entrega < DATE_ADD(DATE_FORMAT(da.Fecha_Entrega, '%Y-%m-01'), INTERVAL 1 MONTH)
            AND (da2.Fecha_Entrega < da.Fecha_Entrega OR (da2.Fecha_Entrega = da.Fecha_Entrega AND da2.IdActa < da.IdActa))
            AND UPPER(TRIM(ar2.ClaseArticulo)) = UPPER(TRIM(ar1.ClaseArticulo))
       )
  ))`;
  return { cond, params: [...clasificaciones] };
}

function firmaItemsActa(items = []) {
  const mapa = new Map();
  for (const it of items) {
    const idArt = Number(it.IdArticulo || it.idArticulo);
    const cant = Number(it.Cantidad || it.cantidad) || 0;
    if (!idArt || cant <= 0) continue;
    mapa.set(idArt, (mapa.get(idArt) || 0) + cant);
  }
  return [...mapa.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([id, c]) => `${id}:${c}`)
    .join('|');
}

async function buscarDuplicadoRecienteActa({ executor = pool, usuario, identificacion, operacion, categoria, fechaEntrega, items, segundos }) {
  if (!segundos || segundos <= 0) return null;
  const firmaNueva = firmaItemsActa(items);
  if (!firmaNueva) return null;

  const fechaIso = fechaEntrega ? String(fechaEntrega).trim().slice(0, 10) : null;
  const condFecha = fechaIso ? 'AND DATE(da.Fecha_Entrega) = ?' : 'AND da.Fecha_Entrega IS NULL';
  const params = [Number(identificacion), operacion, categoria, usuario, Number(segundos)];
  if (fechaIso) params.splice(4, 0, fechaIso);

  const [recientes] = await executor.execute(
    `SELECT da.IdActa, DATE_FORMAT(da.Fecha_Registro, '%Y-%m-%d %H:%i:%s') AS Fecha_Registro
       FROM Dynamic_Actas da
      WHERE da.identificacion = ?
        AND da.operacion = ?
        AND da.Categoria = ?
        AND da.Usuario = ?
        AND da.Estado != 'Anulada'
        ${condFecha}
        AND da.Fecha_Registro >= DATE_SUB(NOW(), INTERVAL ? SECOND)
      ORDER BY da.IdActa DESC
      LIMIT 5`,
    params
  );

  for (const rec of recientes) {
    const [itRows] = await executor.execute(
      'SELECT IdArticulo, Cantidad FROM Dynamic_Actas_Items WHERE IdActa = ?',
      [rec.IdActa]
    );
    if (firmaItemsActa(itRows) === firmaNueva) {
      return rec;
    }
  }
  return null;
}

// Adjunta AlertasMes a cada fila del listado de actas cuando corresponde a la 2ª+ entrega del mes
// para alguna clasificación configurada (por defecto GUANTES).
async function enriquecerAlertasMensualesActas(rows, clasificaciones = []) {
  rows.forEach((r) => { r.AlertasMes = []; });
  if (!rows.length || !clasificaciones.length) return;

  const idsSet = new Set();
  const ymsSet = new Set();
  for (const r of rows) {
    if (r.Estado === 'Anulada' || !r.ym_entrega || !r.identificacion) continue;
    const idNum = Number(r.identificacion);
    if (!idNum) continue;
    idsSet.add(idNum);
    ymsSet.add(r.ym_entrega);
  }
  if (!idsSet.size || !ymsSet.size) return;

  const ids = [...idsSet];
  const yms = [...ymsSet];
  const phIds = ids.map(() => '?').join(',');
  const phYms = yms.map(() => '?').join(',');
  const phCla = clasificaciones.map(() => '?').join(',');

  const [hist] = await pool.execute(
    `SELECT da.IdActa, da.identificacion,
            DATE_FORMAT(da.Fecha_Entrega, '%Y-%m') AS ym,
            DATE_FORMAT(da.Fecha_Entrega, '%Y-%m-%d') AS dia,
            da.Estado, da.Usuario, da.operacion,
            UPPER(TRIM(ar.ClaseArticulo)) AS clasificacion,
            SUM(ai.Cantidad) AS cantidad
       FROM Dynamic_Actas da
       JOIN Dynamic_Actas_Items ai ON ai.IdActa = da.IdActa
       JOIN Dynamic_Articulos ar ON ar.Id = ai.IdArticulo
      WHERE da.Estado != 'Anulada'
        AND da.Fecha_Entrega IS NOT NULL
        AND da.identificacion IN (${phIds})
        AND DATE_FORMAT(da.Fecha_Entrega, '%Y-%m') IN (${phYms})
        AND UPPER(TRIM(ar.ClaseArticulo)) IN (${phCla})
      GROUP BY da.IdActa, da.identificacion, ym, dia, da.Estado, da.Usuario, da.operacion, clasificacion
      ORDER BY da.identificacion, ym, da.Fecha_Entrega ASC, da.IdActa ASC`,
    [...ids, ...yms, ...clasificaciones]
  );

  const grupos = new Map();
  for (const h of hist) {
    const k = `${Number(h.identificacion)}|${h.ym}|${h.clasificacion}`;
    if (!grupos.has(k)) grupos.set(k, []);
    grupos.get(k).push({
      idActa: Number(h.IdActa),
      fechaEntrega: h.dia,
      estado: h.Estado,
      usuario: h.Usuario,
      operacion: h.operacion,
      cantidad: Number(h.cantidad) || 0,
    });
  }

  const porActa = new Map();
  for (const [k, lista] of grupos.entries()) {
    if (lista.length < 2) continue;
    const [, ym, clasificacion] = k.split('|');
    const totalEntregasMes = lista.length;
    const totalUnidadesMes = lista.reduce((acc, x) => acc + x.cantidad, 0);
    lista.forEach((item, idx) => {
      const nroEntrega = idx + 1;
      if (nroEntrega < 2) return;
      if (!porActa.has(item.idActa)) porActa.set(item.idActa, []);
      porActa.get(item.idActa).push({
        clasificacion,
        mes: ym,
        nroEntrega,
        totalEntregasMes,
        totalUnidadesMes,
        actasMes: lista,
      });
    });
  }

  for (const r of rows) {
    const alertas = porActa.get(Number(r.IdActa));
    if (alertas && alertas.length) r.AlertasMes = alertas;
  }
}

// Resumen mensual para la vista detalle de un Acta (muestra todas las entregas del mismo mes
// para clasificaciones vigiladas cuando el trabajador tiene 2 o más entregas en ese mes).
async function obtenerResumenEntregasMesActa(acta, clasificaciones = []) {
  if (!acta || acta.Estado === 'Anulada' || !acta.Fecha_Entrega || !clasificaciones.length) return [];
  const [[ymRow]] = await pool.execute(
    "SELECT DATE_FORMAT(?, '%Y-%m') AS ym",
    [acta.Fecha_Entrega]
  );
  const ym = ymRow && ymRow.ym;
  if (!ym) return [];

  const phCla = clasificaciones.map(() => '?').join(',');
  const [clasifsActa] = await pool.execute(
    `SELECT DISTINCT UPPER(TRIM(ar.ClaseArticulo)) AS clasificacion
       FROM Dynamic_Actas_Items ai
       JOIN Dynamic_Articulos ar ON ar.Id = ai.IdArticulo
      WHERE ai.IdActa = ?
        AND UPPER(TRIM(ar.ClaseArticulo)) IN (${phCla})`,
    [acta.IdActa, ...clasificaciones]
  );
  if (!clasifsActa.length) return [];

  const presentes = clasifsActa.map((r) => r.clasificacion);
  const phPres = presentes.map(() => '?').join(',');
  const [hist] = await pool.execute(
    `SELECT da.IdActa,
            DATE_FORMAT(da.Fecha_Entrega, '%Y-%m-%d') AS dia,
            DATE_FORMAT(da.Fecha_Registro, '%Y-%m-%d %H:%i') AS fechaRegistro,
            da.Estado, da.Usuario, da.operacion,
            UPPER(TRIM(ar.ClaseArticulo)) AS clasificacion,
            SUM(ai.Cantidad) AS cantidad,
            GROUP_CONCAT(CONCAT(ar.Articulo, ' (x', ai.Cantidad, ')') ORDER BY ai.IdElemento SEPARATOR ', ') AS detalle
       FROM Dynamic_Actas da
       JOIN Dynamic_Actas_Items ai ON ai.IdActa = da.IdActa
       JOIN Dynamic_Articulos ar ON ar.Id = ai.IdArticulo
      WHERE da.Estado != 'Anulada'
        AND da.identificacion = ?
        AND da.Fecha_Entrega IS NOT NULL
        AND DATE_FORMAT(da.Fecha_Entrega, '%Y-%m') = ?
        AND UPPER(TRIM(ar.ClaseArticulo)) IN (${phPres})
      GROUP BY da.IdActa, dia, fechaRegistro, da.Estado, da.Usuario, da.operacion, clasificacion
      ORDER BY da.Fecha_Entrega ASC, da.IdActa ASC`,
    [acta.identificacion, ym, ...presentes]
  );

  const porClasif = new Map();
  for (const h of hist) {
    if (!porClasif.has(h.clasificacion)) porClasif.set(h.clasificacion, []);
    porClasif.get(h.clasificacion).push({
      idActa: Number(h.IdActa),
      fechaEntrega: h.dia,
      fechaRegistro: h.fechaRegistro,
      estado: h.Estado,
      usuario: h.Usuario,
      operacion: h.operacion,
      cantidad: Number(h.cantidad) || 0,
      detalle: h.detalle || '',
      esActual: Number(h.IdActa) === Number(acta.IdActa),
    });
  }

  const resumen = [];
  for (const [clasificacion, lista] of porClasif.entries()) {
    if (lista.length < 2) continue;
    const idxActual = lista.findIndex((x) => x.esActual);
    resumen.push({
      clasificacion,
      mes: ym,
      nroEntrega: idxActual >= 0 ? idxActual + 1 : null,
      totalEntregasMes: lista.length,
      totalUnidadesMes: lista.reduce((acc, x) => acc + x.cantidad, 0),
      actasMes: lista,
    });
  }
  return resumen;
}

// Filtros de la pestaña (los usa el listado y el reporte, para que descarguen lo mismo que se ve).
function construirFiltrosActas(query, clasificacionesAlerta = []) {
  const { estado, regional, operacion, categoria, search, fechaInicio, fechaFin, alerta } = query;
  const searchParam = search ? `%${String(search).trim()}%` : null;
  let fAlerta = null;
  if (alerta === 'entrega_repetida_mes') {
    fAlerta = condicionAlertaEntregaMesSQL(clasificacionesAlerta) || { cond: '1 = 0', params: [] };
  }
  return {
    fEstado: estado ? { cond: 'da.Estado = ?', params: [estado] } : null,
    fRegional: regional ? { cond: 'mo.REGIONAL = ?', params: [regional] } : null,
    fOperacion: operacion ? { cond: 'da.operacion = ?', params: [operacion] } : null,
    fCategoria: categoria ? { cond: 'da.Categoria = ?', params: [categoria] } : null,
    fFechaInicio: fechaInicio ? { cond: 'da.Fecha_Entrega >= ?', params: [fechaInicio] } : null,
    fFechaFin: fechaFin ? { cond: 'da.Fecha_Entrega <= ?', params: [fechaFin] } : null,
    fAlerta,
    fSearch: search ? {
      cond: `(CAST(da.IdActa AS CHAR) LIKE ? OR
              da.identificacion LIKE ? OR
              UPPER(COALESCE(
                (SELECT v.Trabajador FROM \`Maestro_Vinculación\` v WHERE v.Identificación = da.identificacion ORDER BY v.\`Fecha de Ingreso\` DESC LIMIT 1),
                (SELECT s.Trabajador FROM \`Maestro_Segmentación\` s WHERE s.Identificación = da.identificacion LIMIT 1)
              )) LIKE UPPER(?) OR
              UPPER(da.operacion) LIKE UPPER(?) OR
              UPPER(mo.REGIONAL) LIKE UPPER(?) OR
              UPPER(da.Usuario) LIKE UPPER(?))`,
      params: [searchParam, searchParam, searchParam, searchParam, searchParam, searchParam]
    } : null,
  };
}

// ═════ API: GET /api/actas (listado, control de acceso aplicado, filtro fino en cliente) ═════
router.get('/api/actas', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoActas(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const conds = [];
    const params = [];
    const visibilidad = await condicionesVisibilidadActas(acceso);
    conds.push(...visibilidad.conds);
    params.push(...visibilidad.params);

    const { sort, order, page, limit } = req.query;
    const { clasificacionesAlerta } = await obtenerConfigControlEntregasActas();
    const { fEstado, fRegional, fOperacion, fCategoria, fFechaInicio, fFechaFin, fAlerta, fSearch } = construirFiltrosActas(req.query, clasificacionesAlerta);

    const buildActasCountWhere = (extraFilters) => {
      const c = [...conds];
      const p = [...params];
      extraFilters.forEach(f => { if (f) { c.push(f.cond); p.push(...f.params); } });
      return { where: c.length ? `WHERE ${c.join(' AND ')}` : '', params: p };
    };

    const FROM_JOIN = 'FROM Dynamic_Actas da LEFT JOIN Maestro_Operaciones mo ON mo.OPERACIÓN = da.operacion';

    // Ordenamiento dinámico seguro para permitir ver actas por fecha registro (por defecto DESC), fecha entrega, ID, etc.
    const ALLOWED_SORT_COLS = {
      IdActa: 'da.IdActa',
      Fecha_Entrega: 'da.Fecha_Entrega',
      Fecha_Registro: 'da.Fecha_Registro',
      Estado: 'da.Estado',
      Categoria: 'da.Categoria',
      operacion: 'da.operacion',
      Regional: 'mo.REGIONAL',
      Usuario: 'da.Usuario',
      Trabajador: 'COALESCE((SELECT v.Trabajador FROM `Maestro_Vinculación` v WHERE v.Identificación = da.identificacion ORDER BY v.`Fecha de Ingreso` DESC LIMIT 1), (SELECT s.Trabajador FROM `Maestro_Segmentación` s WHERE s.Identificación = da.identificacion LIMIT 1))'
    };

    const sortCol = ALLOWED_SORT_COLS[sort] || 'da.Fecha_Registro';
    const sortDir = (order || '').toLowerCase() === 'asc' ? 'ASC' : 'DESC';
    const tieBreaker = sortCol === 'da.IdActa' ? '' : `, da.IdActa ${sortDir}`;
    const orderByClause = `ORDER BY ${sortCol} ${sortDir}${tieBreaker}`;

    const pageSize = Math.min(Math.max(parseInt(limit, 10) || 500, 10), 2000);
    const pageNum = Math.max(parseInt(page, 10) || 1, 1);
    const offset = (pageNum - 1) * pageSize;

    // 1. Preparar consultas de filas, conteos facetados y estadísticas consolidadas
    const listFilter = buildActasCountWhere([fEstado, fRegional, fOperacion, fCategoria, fFechaInicio, fFechaFin, fAlerta, fSearch]);
    const wTotal = buildActasCountWhere([fEstado, fRegional, fOperacion, fCategoria, fFechaInicio, fFechaFin, fAlerta, fSearch]);
    const wEstado = buildActasCountWhere([fRegional, fOperacion, fCategoria, fFechaInicio, fFechaFin, fAlerta, fSearch]);
    const wRegional = buildActasCountWhere([fEstado, fOperacion, fCategoria, fFechaInicio, fFechaFin, fAlerta, fSearch]);
    const wOperacion = buildActasCountWhere([fEstado, fRegional, fCategoria, fFechaInicio, fFechaFin, fAlerta, fSearch]);
    const wCategoria = buildActasCountWhere([fEstado, fRegional, fOperacion, fFechaInicio, fFechaFin, fAlerta, fSearch]);
    const wStats = buildActasCountWhere([fRegional, fOperacion, fCategoria, fFechaInicio, fFechaFin, fSearch]);

    const alertaCondObj = condicionAlertaEntregaMesSQL(clasificacionesAlerta);
    const alertaSumExpr = alertaCondObj
      ? `SUM(CASE WHEN ${alertaCondObj.cond} THEN 1 ELSE 0 END) AS totalAlertaMes`
      : '0 AS totalAlertaMes';
    const statsParams = alertaCondObj ? [...alertaCondObj.params, ...wStats.params] : wStats.params;

    const [
      [rows],
      [[totalRow]],
      [estadoRows],
      [regionalRows],
      [operacionRows],
      [categoriaRows],
      [[statsRow]]
    ] = await Promise.all([
      pool.execute(
        `SELECT da.*,
          DATE_FORMAT(da.Fecha_Entrega, '%Y-%m') AS ym_entrega,
          mo.REGIONAL AS Regional,
          COALESCE(
            (SELECT v.Trabajador FROM \`Maestro_Vinculación\` v WHERE v.Identificación = da.identificacion ORDER BY v.\`Fecha de Ingreso\` DESC LIMIT 1),
            (SELECT s.Trabajador FROM \`Maestro_Segmentación\` s WHERE s.Identificación = da.identificacion LIMIT 1)
          ) AS Trabajador,
          (SELECT COUNT(*) FROM Dynamic_Actas_Items i WHERE i.IdActa = da.IdActa) AS TotalItems
         ${FROM_JOIN}
         ${listFilter.where}
         ${orderByClause}
         LIMIT ${pageSize} OFFSET ${offset}`,
        listFilter.params
      ),
      pool.execute(`SELECT COUNT(*) AS total ${FROM_JOIN} ${wTotal.where}`, wTotal.params),
      pool.execute(`SELECT da.Estado AS k, COUNT(*) AS total ${FROM_JOIN} ${wEstado.where} GROUP BY da.Estado`, wEstado.params),
      pool.execute(`SELECT mo.REGIONAL AS k, COUNT(*) AS total ${FROM_JOIN} ${wRegional.where} GROUP BY mo.REGIONAL`, wRegional.params),
      pool.execute(`SELECT da.operacion AS k, COUNT(*) AS total ${FROM_JOIN} ${wOperacion.where} GROUP BY da.operacion`, wOperacion.params),
      pool.execute(`SELECT da.Categoria AS k, COUNT(*) AS total ${FROM_JOIN} ${wCategoria.where} GROUP BY da.Categoria`, wCategoria.params),
      pool.execute(
        `SELECT 
          COUNT(*) AS totalActas,
          SUM(CASE WHEN da.Estado = 'Firmada' THEN 1 ELSE 0 END) AS totalFirmadas,
          SUM(CASE WHEN da.Estado = 'Pendiente' THEN 1 ELSE 0 END) AS totalPendientes,
          SUM(CASE WHEN da.Estado = 'Anulada' THEN 1 ELSE 0 END) AS totalAnuladas,
          ${alertaSumExpr}
         ${FROM_JOIN}
         ${wStats.where}`,
        statsParams
      )
    ]);

    const toMap = (dbRows) => {
      const map = {};
      dbRows.forEach(r => { if (r.k) map[r.k] = Number(r.total); });
      return map;
    };

    const totalCountVal = Number(totalRow.total || 0);

    const counts = {
      total: totalCountVal,
      porEstado: toMap(estadoRows),
      porRegional: toMap(regionalRows),
      porOperacion: toMap(operacionRows),
      porCategoria: toMap(categoriaRows),
    };

    const stats = {
      totalActas: Number(statsRow.totalActas || 0),
      totalFirmadas: Number(statsRow.totalFirmadas || 0),
      totalPendientes: Number(statsRow.totalPendientes || 0),
      totalAnuladas: Number(statsRow.totalAnuladas || 0),
      totalAlertaMes: Number(statsRow.totalAlertaMes || 0),
    };

    rows.forEach(r => { r.SinFirma = esActaSinFirma(r); });
    await enriquecerAlertasMensualesActas(rows, clasificacionesAlerta);

    res.json({
      results: rows,
      counts,
      stats,
      clasificacionesAlerta,
      pagination: {
        page: pageNum,
        limit: pageSize,
        total: totalCountVal,
        totalPages: Math.ceil(totalCountVal / pageSize) || 1
      }
    });
  } catch (err) {
    console.error('[actas] GET /api/actas:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ Reporte de la pestaña Actas de Entrega (botón "Descargar con estos filtros") ═════
// Una fila por elemento entregado (un acta con varios elementos genera varias filas; un acta
// sin elementos genera una). Descarga lo que muestran los filtros de la pestaña, dentro del
// alcance del rol. Excel hasta "Límite de filas reporte Excel - Actas"; si pasa, solo CSV hasta
// "Límite de filas reporte CSV - Actas" (Config_Parametros, inventario / Actas).
const COLUMNAS_REPORTE_ACTAS = [
  { titulo: 'Id Acta',            campo: 'IdActa',          tipo: 'numero',    ancho: 10 },
  { titulo: 'Fecha Entrega',      campo: 'Fecha_Entrega',   tipo: 'fechaHora', ancho: 18 },
  { titulo: 'Estado',             campo: 'Estado',          tipo: 'texto',     ancho: 12 },
  { titulo: 'Categoría',          campo: 'Categoria',       tipo: 'texto',     ancho: 16 },
  { titulo: 'Regional',           campo: 'Regional',        tipo: 'texto',     ancho: 16 },
  { titulo: 'Operación',          campo: 'operacion',       tipo: 'texto',     ancho: 26 },
  { titulo: 'Identificación',     campo: 'identificacion',  tipo: 'texto',     ancho: 16 },
  { titulo: 'Trabajador',         campo: 'Trabajador',      tipo: 'texto',     ancho: 34 },
  { titulo: 'Id Artículo',        campo: 'IdArticulo',      tipo: 'numero',    ancho: 12 },
  { titulo: 'Artículo',           campo: 'Articulo',        tipo: 'texto',     ancho: 34 },
  { titulo: 'Clasificación',      campo: 'Clasificacion',   tipo: 'texto',     ancho: 18 },
  { titulo: 'Alerta Entrega Mes', campo: 'AlertaEntregaMes',tipo: 'texto',     ancho: 28 },
  { titulo: 'Referencia',         campo: 'Referencia',      tipo: 'texto',     ancho: 24 },
  { titulo: 'Talla',              campo: 'Talla',           tipo: 'texto',     ancho: 10 },
  { titulo: 'Cantidad',           campo: 'Cantidad',        tipo: 'numero',    ancho: 11 },
  { titulo: 'Nota del Elemento',  campo: 'Nota',            tipo: 'texto',     ancho: 30 },
  { titulo: 'Observaciones',      campo: 'Observaciones',   tipo: 'texto',     ancho: 40 },
  { titulo: 'Id Solicitud',       campo: 'IdSolicitud',     tipo: 'texto',     ancho: 34 },
  { titulo: 'Usuario Registro',   campo: 'Usuario',         tipo: 'texto',     ancho: 24 },
  { titulo: 'Fecha Registro',     campo: 'Fecha_Registro',  tipo: 'fechaHora', ancho: 18 },
];

const FROM_REPORTE_ACTAS = `FROM Dynamic_Actas da
  LEFT JOIN Maestro_Operaciones mo ON mo.OPERACIÓN = da.operacion
  LEFT JOIN Dynamic_Actas_Items i ON i.IdActa = da.IdActa
  LEFT JOIN Dynamic_Articulos ar ON ar.Id = i.IdArticulo`;

// "Identificación ** NOMBRE" → "NOMBRE"
function nombreTrabajadorActa(trabajador) {
  const partes = String(trabajador || '').split(' ** ');
  return (partes.length > 1 ? partes[1] : trabajador || '').trim();
}

async function construirFiltroReporteActas(acceso, query) {
  const { clasificacionesAlerta } = await obtenerConfigControlEntregasActas();
  const visibilidad = await condicionesVisibilidadActas(acceso);
  const conds = [...visibilidad.conds];
  const params = [...visibilidad.params];
  Object.values(construirFiltrosActas(query, clasificacionesAlerta)).forEach((f) => {
    if (f) { conds.push(f.cond); params.push(...f.params); }
  });
  const partes = [query.operacion || query.regional, query.categoria, query.alerta ? 'Auditoria' : ''].filter(Boolean);
  const etiqueta = (partes.join('_') || 'Todas').replace(/[^\w\-ÁÉÍÓÚáéíóúÑñ ]+/g, '').trim().replace(/\s+/g, '_') || 'Reporte';
  return { where: conds.length ? `WHERE ${conds.join(' AND ')}` : '', params, etiqueta, clasificacionesAlerta };
}

async function contarFilasReporteActas(filtro) {
  const [[row]] = await pool.execute(`SELECT COUNT(*) AS total ${FROM_REPORTE_ACTAS} ${filtro.where}`, filtro.params);
  return Number(row.total || 0);
}

// GET /api/actas/reporte/conteo — cuántas filas tendría y qué formatos se permiten
router.get('/api/actas/reporte/conteo', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    const acceso = await computarAccesoActas(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const filtro = await construirFiltroReporteActas(acceso, req.query);
    const limites = await obtenerLimitesReporte(SECCION);
    const total = await contarFilasReporteActas(filtro);
    res.json({
      ok: true,
      total,
      limites,
      permiteExcel: total > 0 && total <= limites.excel,
      permiteCsv: total > 0 && total <= limites.csv,
    });
  } catch (err) {
    console.error('[actas] GET /api/actas/reporte/conteo:', err);
    res.status(500).json({ error: err.message });
  }
});

// GET /api/actas/reporte?formato=xlsx|csv — descarga el reporte
router.get('/api/actas/reporte', async (req, res) => {
  try {
    const { usuario } = req.query;
    const formato = String(req.query.formato || '').toLowerCase();
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    if (!['xlsx', 'csv'].includes(formato)) return res.status(400).json({ error: 'Formato inválido. Use Excel o CSV.' });

    const acceso = await computarAccesoActas(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const filtro = await construirFiltroReporteActas(acceso, req.query);
    const limites = await obtenerLimitesReporte(SECCION);
    const total = await contarFilasReporteActas(filtro);
    const fmt = (n) => Number(n).toLocaleString('es-CO');
    if (total === 0) return res.status(400).json({ error: 'No hay actas con los filtros seleccionados.' });
    if (formato === 'xlsx' && total > limites.excel) {
      return res.status(400).json({ error: `El reporte tiene ${fmt(total)} filas. En Excel se permiten hasta ${fmt(limites.excel)}; descárguelo en CSV.` });
    }
    if (total > limites.csv) {
      return res.status(400).json({ error: `El reporte tiene ${fmt(total)} filas y el máximo permitido es ${fmt(limites.csv)}. Filtre por fechas, regional u operación.` });
    }

    const clasifsAlerta = filtro.clasificacionesAlerta || [];
    const phClaRep = clasifsAlerta.map(() => '?').join(',');
    const nroEntregaMesSql = clasifsAlerta.length
      ? `CASE
           WHEN da.Estado != 'Anulada' AND da.Fecha_Entrega IS NOT NULL AND UPPER(TRIM(ar.ClaseArticulo)) IN (${phClaRep}) THEN (
             SELECT COUNT(DISTINCT da2.IdActa)
               FROM Dynamic_Actas da2
               JOIN Dynamic_Actas_Items ai2 ON ai2.IdActa = da2.IdActa
               JOIN Dynamic_Articulos ar2 ON ar2.Id = ai2.IdArticulo
              WHERE da2.identificacion = da.identificacion
                AND da2.Estado != 'Anulada'
                AND da2.Fecha_Entrega IS NOT NULL
                AND da2.Fecha_Entrega >= DATE_FORMAT(da.Fecha_Entrega, '%Y-%m-01')
                AND da2.Fecha_Entrega < DATE_ADD(DATE_FORMAT(da.Fecha_Entrega, '%Y-%m-01'), INTERVAL 1 MONTH)
                AND (da2.Fecha_Entrega < da.Fecha_Entrega OR (da2.Fecha_Entrega = da.Fecha_Entrega AND da2.IdActa <= da.IdActa))
                AND UPPER(TRIM(ar2.ClaseArticulo)) = UPPER(TRIM(ar.ClaseArticulo))
           )
           ELSE 0
         END AS NroEntregaMes`
      : '0 AS NroEntregaMes';

    const sql = `
      SELECT
        da.IdActa, da.Fecha_Entrega, da.Estado, da.Categoria, mo.REGIONAL AS Regional,
        da.operacion, da.identificacion,
        COALESCE(
          (SELECT v.Trabajador FROM \`Maestro_Vinculación\` v WHERE v.Identificación = da.identificacion ORDER BY v.\`Fecha de Ingreso\` DESC LIMIT 1),
          (SELECT s.Trabajador FROM \`Maestro_Segmentación\` s WHERE s.Identificación = da.identificacion LIMIT 1)
        ) AS Trabajador,
        i.IdArticulo, ar.Articulo, ar.ClaseArticulo AS Clasificacion, ar.Referencia, ar.Talla, i.Cantidad, i.Nota,
        ${nroEntregaMesSql},
        da.Observaciones, da.IdSolicitud, da.Usuario, da.Fecha_Registro
      ${FROM_REPORTE_ACTAS}
      ${filtro.where}
      ORDER BY da.Fecha_Registro DESC, da.IdActa DESC, i.IdElemento ASC
    `;
    const sqlParams = clasifsAlerta.length ? [...clasifsAlerta, ...filtro.params] : filtro.params;
    const prepararFila = (f) => ({
      ...f,
      Trabajador: nombreTrabajadorActa(f.Trabajador),
      AlertaEntregaMes: Number(f.NroEntregaMes) >= 2
        ? `${Number(f.NroEntregaMes)}ª entrega mes (${String(f.Clasificacion || '').trim().toUpperCase()})`
        : '',
    });
    const archivo = nombreArchivo(`Actas_${filtro.etiqueta}`, formato);
    res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(archivo)}"; filename*=UTF-8''${encodeURIComponent(archivo)}`);

    if (formato === 'xlsx') {
      const [filas] = await pool.execute(sql, sqlParams);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      return res.send(generarXlsx({ hoja: 'Actas', columnas: COLUMNAS_REPORTE_ACTAS, filas: filas.map(prepararFila) }));
    }

    // CSV fila por fila, sin cargar todo en memoria; se detiene si el usuario cancela.
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.write(encabezadoCsv(COLUMNAS_REPORTE_ACTAS));
    const stream = pool.pool.query(sql, sqlParams).stream({ highWaterMark: 500 });
    let cancelado = false;
    req.on('close', () => { if (!res.writableEnded) { cancelado = true; stream.destroy(); } });
    stream.on('data', (fila) => {
      if (!res.write(filaCsv(COLUMNAS_REPORTE_ACTAS, prepararFila(fila)))) {
        stream.pause();
        res.once('drain', () => stream.resume());
      }
    });
    stream.on('end', () => res.end());
    stream.on('error', (err) => {
      if (!cancelado) console.error('[actas] Error generando CSV de Actas:', err.message);
      res.end();
    });
  } catch (err) {
    console.error('[actas] GET /api/actas/reporte:', err);
    if (!res.headersSent) res.status(500).json({ error: err.message });
    else res.end();
  }
});

// ═════ API: GET /api/acta/:id (detalle + items) ═════
router.get('/api/acta/:id', async (req, res) => {
  try {
    const { id } = req.params;
    // Seguridad: exige usuario y que pueda ver el acta (incluye correo y celular del trabajador)
    const r = await cargarActaVisible(req.query.usuario, id);
    if (r.error) return res.status(r.status).json({ error: r.error });
    const { acta } = r;

    const [[vinc]] = await pool.execute(
      `SELECT COALESCE(
         (SELECT NULLIF(TRIM(s.Trabajador), '') FROM \`Maestro_Segmentación\` s WHERE s.Identificación = ? LIMIT 1),
         (SELECT v.Trabajador FROM \`Maestro_Vinculación\` v WHERE v.Identificación = ? ORDER BY v.\`Fecha de Ingreso\` DESC LIMIT 1)
       ) AS Trabajador`,
      [acta.identificacion, acta.identificacion]
    );

    const contacto = await obtenerContactoTrabajador(acta.identificacion);

    const [items] = await pool.execute(
      `SELECT i.IdElemento, i.IdArticulo, i.Cantidad, i.Nota, a.Articulo, a.Referencia, a.Talla, a.Imagen, a.ClaseArticulo
       FROM Dynamic_Actas_Items i
       LEFT JOIN Dynamic_Articulos a ON a.Id = i.IdArticulo
       WHERE i.IdActa = ?
       ORDER BY i.IdElemento`,
      [id]
    );

    const { clasificacionesAlerta } = await obtenerConfigControlEntregasActas();
    const resumenEntregasMes = await obtenerResumenEntregasMesActa(acta, clasificacionesAlerta);

    res.json({
      ...acta,
      SinFirma: esActaSinFirma(acta),
      Trabajador: (vinc && vinc.Trabajador) || '',
      Email: contacto.email,
      Celular: contacto.celular,
      items,
      ResumenEntregasMes: resumenEntregasMes,
    });
  } catch (err) {
    console.error('[actas] GET /api/acta/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: POST /api/verificar-entregas-previas (advertencia no bloqueante al crear acta) ═════
router.post('/api/verificar-entregas-previas', async (req, res) => {
  try {
    const { usuario, identificacion, fechaEntrega, items, excluirIdActa } = req.body || {};
    if (!usuario || !(await computarAccesoActas(usuario))) {
      return res.status(403).json({ error: 'Usuario no autorizado' });
    }
    const iden = parseInt(identificacion, 10);
    if (!iden || !Array.isArray(items) || !items.length) {
      return res.json({ ok: true, entregasMismoDia: [], entregasMesClasificacion: [], clasificacionesAlerta: [] });
    }

    const { clasificacionesAlerta } = await obtenerConfigControlEntregasActas();
    const idsArt = [...new Set(items.map((it) => parseInt(it.IdArticulo || it.idArticulo, 10)).filter((n) => n > 0))];
    if (!idsArt.length) {
      return res.json({ ok: true, entregasMismoDia: [], entregasMesClasificacion: [], clasificacionesAlerta });
    }

    const phArt = idsArt.map(() => '?').join(',');
    const [artRows] = await pool.execute(
      `SELECT Id, Articulo, UPPER(TRIM(IFNULL(ClaseArticulo, ''))) AS clasificacion
         FROM Dynamic_Articulos
        WHERE Id IN (${phArt})`,
      idsArt
    );

    const fechaIso = (fechaEntrega && /^\d{4}-\d{2}-\d{2}/.test(String(fechaEntrega).trim()))
      ? String(fechaEntrega).trim().slice(0, 10)
      : new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
    const ym = fechaIso.slice(0, 7);
    const idExcluir = parseInt(excluirIdActa, 10) || 0;
    const condExcluir = idExcluir ? 'AND da.IdActa != ?' : '';
    const extraExcluir = idExcluir ? [idExcluir] : [];

    // 1. Entregas en la misma fecha de entrega con algún mismo artículo o misma clasificación vigilada
    const clasifsSolicitadasVigiladas = [...new Set(
      artRows.map((a) => a.clasificacion).filter((c) => c && clasificacionesAlerta.includes(c))
    )];
    const condMismoDiaItem = clasifsSolicitadasVigiladas.length
      ? `(ai.IdArticulo IN (${phArt}) OR UPPER(TRIM(ar.ClaseArticulo)) IN (${clasifsSolicitadasVigiladas.map(() => '?').join(',')}))`
      : `ai.IdArticulo IN (${phArt})`;

    const [mismoDiaRows] = await pool.execute(
      `SELECT da.IdActa, DATE_FORMAT(da.Fecha_Entrega, '%Y-%m-%d') AS fechaEntrega,
              DATE_FORMAT(da.Fecha_Registro, '%Y-%m-%d %H:%i') AS fechaRegistro,
              da.Estado, da.Usuario, da.operacion,
              ai.IdArticulo, ai.Cantidad, ar.Articulo, UPPER(TRIM(IFNULL(ar.ClaseArticulo, ''))) AS clasificacion
         FROM Dynamic_Actas da
         JOIN Dynamic_Actas_Items ai ON ai.IdActa = da.IdActa
         JOIN Dynamic_Articulos ar ON ar.Id = ai.IdArticulo
        WHERE da.identificacion = ?
          AND da.Estado != 'Anulada'
          AND DATE(da.Fecha_Entrega) = ?
          ${condExcluir}
          AND ${condMismoDiaItem}
        ORDER BY da.IdActa DESC`,
      [iden, fechaIso, ...extraExcluir, ...idsArt, ...clasifsSolicitadasVigiladas]
    );

    const mismoDiaMap = new Map();
    for (const r of mismoDiaRows) {
      if (!mismoDiaMap.has(r.IdActa)) {
        mismoDiaMap.set(r.IdActa, {
          idActa: Number(r.IdActa),
          fechaEntrega: r.fechaEntrega,
          fechaRegistro: r.fechaRegistro,
          estado: r.Estado,
          usuario: r.Usuario,
          operacion: r.operacion,
          items: [],
        });
      }
      mismoDiaMap.get(r.IdActa).items.push({
        idArticulo: Number(r.IdArticulo),
        articulo: r.Articulo,
        clasificacion: r.clasificacion,
        cantidad: Number(r.Cantidad) || 0,
      });
    }
    const entregasMismoDia = [...mismoDiaMap.values()];

    // 2. Entregas previas en el mismo mes calendario para clasificaciones vigiladas (ej. GUANTES)
    const entregasMesClasificacion = [];
    if (clasifsSolicitadasVigiladas.length) {
      const phCla = clasifsSolicitadasVigiladas.map(() => '?').join(',');
      const [mesRows] = await pool.execute(
        `SELECT da.IdActa, DATE_FORMAT(da.Fecha_Entrega, '%Y-%m-%d') AS fechaEntrega,
                DATE_FORMAT(da.Fecha_Registro, '%Y-%m-%d %H:%i') AS fechaRegistro,
                da.Estado, da.Usuario, da.operacion,
                UPPER(TRIM(ar.ClaseArticulo)) AS clasificacion,
                SUM(ai.Cantidad) AS cantidad,
                GROUP_CONCAT(CONCAT(ar.Articulo, ' (x', ai.Cantidad, ')') ORDER BY ai.IdElemento SEPARATOR ', ') AS detalle
           FROM Dynamic_Actas da
           JOIN Dynamic_Actas_Items ai ON ai.IdActa = da.IdActa
           JOIN Dynamic_Articulos ar ON ar.Id = ai.IdArticulo
          WHERE da.identificacion = ?
            AND da.Estado != 'Anulada'
            AND da.Fecha_Entrega IS NOT NULL
            AND DATE_FORMAT(da.Fecha_Entrega, '%Y-%m') = ?
            ${condExcluir}
            AND UPPER(TRIM(ar.ClaseArticulo)) IN (${phCla})
          GROUP BY da.IdActa, fechaEntrega, fechaRegistro, da.Estado, da.Usuario, da.operacion, clasificacion
          ORDER BY da.Fecha_Entrega ASC, da.IdActa ASC`,
        [iden, ym, ...extraExcluir, ...clasifsSolicitadasVigiladas]
      );

      const porClasif = new Map();
      for (const r of mesRows) {
        if (!porClasif.has(r.clasificacion)) porClasif.set(r.clasificacion, []);
        porClasif.get(r.clasificacion).push({
          idActa: Number(r.IdActa),
          fechaEntrega: r.fechaEntrega,
          fechaRegistro: r.fechaRegistro,
          estado: r.Estado,
          usuario: r.Usuario,
          operacion: r.operacion,
          cantidad: Number(r.cantidad) || 0,
          detalle: r.detalle || '',
        });
      }

      for (const [clasificacion, actas] of porClasif.entries()) {
        if (!actas.length) continue;
        entregasMesClasificacion.push({
          clasificacion,
          mes: ym,
          totalActasPrevias: actas.length,
          nroEntregaNueva: actas.length + 1,
          totalUnidadesPrevias: actas.reduce((acc, a) => acc + a.cantidad, 0),
          actas,
        });
      }
    }

    res.json({
      ok: true,
      clasificacionesAlerta,
      entregasMismoDia,
      entregasMesClasificacion,
    });
  } catch (err) {
    console.error('[actas] POST /api/verificar-entregas-previas:', err);
    res.status(500).json({ error: err.message });
  }
});

// Candado en memoria por usuario para evitar doble creación concurrente en POST /api/actas
const usuariosGuardandoActa = new Set();

// ═════ API: POST /api/actas (crear, Estado inicial = Pendiente) ═════
router.post('/api/actas', upload.single('evidenciaFile'), usuarioDeSesionEnCuerpo(), async (req, res) => {
  const usuarioLock = req.body && req.body.usuario ? String(req.body.usuario).trim() : '';
  if (usuarioLock && usuariosGuardandoActa.has(usuarioLock)) {
    return res.status(429).json({ error: 'Ya se está guardando un acta para tu usuario. Por favor espera un momento.' });
  }
  if (usuarioLock) usuariosGuardandoActa.add(usuarioLock);

  const conn = await pool.getConnection();
  try {
    const { identificacion, operacion, categoria, fechaEntrega, observaciones, usuario, items, idSolicitud, email, celular } = req.body;

    if (!identificacion || !operacion || !categoria || !usuario) {
      return res.status(400).json({ error: 'Campos requeridos: identificacion, operacion, categoria, usuario' });
    }

    // Seguridad: crear un acta descuenta inventario en Kardex; antes no se validaba quién la creaba.
    // Exige la pestaña Actas, la operación dentro de su alcance y, si el rol es restringido, su categoría.
    const errCreacion = await validarCreacionActa(usuario, operacion, categoria);
    if (errCreacion) return res.status(403).json({ error: errCreacion });

    // Validar si el trabajador está retirado y si el rol del usuario puede generarle actas
    const esRetirado = await trabajadorRetirado(identificacion);
    if (esRetirado) {
      const accesoUser = await computarAccesoActas(usuario);
      const cfgActas = await obtenerConfigActas(accesoUser ? accesoUser.rol : '');
      if (!cfgActas.puedePersonalRetirado) {
        return res.status(403).json({ error: 'No tiene permiso para generar actas de entrega a personal retirado.' });
      }
    }

    let itemsParsed = [];
    if (items) {
      itemsParsed = typeof items === 'string' ? JSON.parse(items) : items;
    }
    if (!Array.isArray(itemsParsed) || itemsParsed.length === 0) {
      return res.status(400).json({ error: 'Debe incluir al menos un artículo' });
    }
    itemsParsed = itemsParsed.map(item => ({
      IdArticulo: item.IdArticulo || item.idArticulo,
      Cantidad: item.Cantidad || item.cantidad,
      Nota: item.Nota || item.nota || null,
    }));
    for (const item of itemsParsed) {
      if (!item.IdArticulo || !item.Cantidad || item.Cantidad <= 0) {
        return res.status(400).json({ error: 'Cada artículo requiere IdArticulo y Cantidad > 0' });
      }
    }

    // Evitar duplicado exacto por doble clic o reintento en pocos segundos (Config_Parametros)
    const { segundosBloqueoDuplicado } = await obtenerConfigControlEntregasActas();
    const dupReciente = await buscarDuplicadoRecienteActa({
      executor: conn,
      usuario,
      identificacion,
      operacion,
      categoria,
      fechaEntrega,
      items: itemsParsed,
      segundos: segundosBloqueoDuplicado,
    });
    if (dupReciente) {
      return res.status(409).json({
        error: `Ya se registró un acta idéntica (#${dupReciente.IdActa}) hace unos segundos para este trabajador con los mismos artículos. Revisa el listado antes de volver a guardar.`,
        idActaDuplicada: dupReciente.IdActa,
      });
    }

    // Validar stock disponible: solo aplica (y solo mueve Kardex) si la Condicion es 'Definitivo'.
    // Cualquier otra condición permite registrar cualquier cantidad y no toca el inventario.
    const condicion = await resolverCondicionCategoria(categoria);
    if (condicion === 'Definitivo') {
      for (const item of itemsParsed) {
        const { disponible } = await calcularStockActa(operacion, item.IdArticulo);
        if (item.Cantidad > disponible) {
          return res.status(400).json({
            error: `Stock insuficiente para uno de los artículos (Disponible: ${disponible}, solicitado: ${item.Cantidad})`,
          });
        }
      }
    }

    await conn.beginTransaction();

    const [result] = await conn.execute(
      `INSERT INTO Dynamic_Actas
       (identificacion, IdSolicitud, operacion, Fecha_Entrega, Categoria, Observaciones, Usuario, Estado)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Pendiente')`,
      [
        parseInt(identificacion),
        idSolicitud ? String(idSolicitud).trim() : null,
        operacion,
        fechaEntrega || null,
        categoria,
        observaciones || null,
        usuario,
      ]
    );
    const idActa = result.insertId;

    if (req.file) {
      const urlEvidencia = await subirEvidenciaActa(idActa, req.file.buffer, req.file.originalname, req.file.mimetype);
      await conn.execute('UPDATE Dynamic_Actas SET Url_Evidencia = ? WHERE IdActa = ?', [urlEvidencia, idActa]);
    }

    for (const item of itemsParsed) {
      await conn.execute(
        'INSERT INTO Dynamic_Actas_Items (IdActa, IdArticulo, Cantidad, Nota, Usuario) VALUES (?, ?, ?, ?, ?)',
        [idActa, item.IdArticulo, item.Cantidad, item.Nota, usuario]
      );
    }

    const [[actaRow]] = await conn.execute('SELECT * FROM Dynamic_Actas WHERE IdActa = ?', [idActa]);
    await registrarKardexActa({ conn, acta: actaRow, items: itemsParsed });

    await conn.commit();

    // Post-commit, en segundo plano: actualiza el contacto, sincroniza Fecha_Ultima_Entrega si es DOTACIÓN,
    // genera el enlace de firma (48h) y notifica por correo al trabajador si tiene correo registrado, el envío está activo
    // y el trabajador no está Retirado.
    (async () => {
      try {
        if (normalizarTexto(categoria) === 'dotacion') {
          const fechaDot = (fechaEntrega && String(fechaEntrega).trim()) ? String(fechaEntrega).trim().slice(0, 10) : new Date().toISOString().slice(0, 10);
          await pool.execute(
            `UPDATE \`Maestro_Segmentación\`
             SET Fecha_Ultima_Entrega = ?
             WHERE \`Identificación\` = ?
               AND (Fecha_Ultima_Entrega IS NULL OR Fecha_Ultima_Entrega < ?)`,
            [fechaDot, String(identificacion).trim(), fechaDot]
          );
        }
        if (email || celular) {
          await actualizarContactoTrabajador(parseInt(identificacion), email, celular, req);
        }
        const contacto = await obtenerContactoTrabajador(parseInt(identificacion));
        const emailDestino = (email && email.trim()) || contacto.email;
        // "Habilitar notificaciones de correo en Actas" (Config_Parametros, inventario / Actas)
        if (!emailDestino || esRetirado || !(await correoActasHabilitado())) return;

        // "Horas de vigencia del enlace de firma de actas"
        const token = await generarToken('Dynamic_Actas', 'IdActa', idActa, 'token_firma', 'token_expira', await horasVigenciaEnlaceActas());
        const url = `${req.protocol}://${req.get('host')}/doclogyser/acta_entrega/${idActa}?token=${encodeURIComponent(token)}`;

        const { datos } = await construirDatosPlantilla(idActa, {});
        await notificarActaFirma({
          email: emailDestino,
          nombreTrabajador: datos.nombre_trabajador,
          categoria,
          urlFirma: url,
        });
      } catch (e) {
        console.error('[actas] Error en flujo post-creación (enlace/correo):', e.message);
      }
    })();

    res.status(201).json({ ok: true, idActa });
  } catch (err) {
    await conn.rollback();
    console.error('[actas] POST /api/actas:', err);
    res.status(500).json({ error: err.message });
  } finally {
    if (usuarioLock) usuariosGuardandoActa.delete(usuarioLock);
    conn.release();
  }
});

// ═════ API: PUT /api/acta/:id/items (edita los artículos de un Acta y reconcilia el Kardex) ═════
// Permitido si el Acta está Pendiente, o para cualquier Estado si el usuario tiene Rol = Sistema.
router.put('/api/acta/:id/items', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { id } = req.params;
    const { usuario, items } = req.body;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoActas(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const [[acta]] = await pool.execute('SELECT * FROM Dynamic_Actas WHERE IdActa = ?', [id]);
    if (!acta) return res.status(404).json({ error: 'Acta no encontrada' });
    // Seguridad: el acta debe estar en el alcance del usuario (misma regla del listado)
    if (!(await puedeVerActa(acceso, acta))) return res.status(403).json({ error: 'No tiene acceso a esta acta.' });

    if (acta.Estado !== 'Pendiente' && !(await obtenerConfigActas(acceso.rol)).puedeEditarFirmadas /* Roles que pueden editar actas firmadas */) {
      return res.status(403).json({ error: 'Solo se pueden editar los artículos de actas en estado Pendiente' });
    }

    let itemsParsed = Array.isArray(items) ? items : [];
    itemsParsed = itemsParsed.map(item => ({
      IdArticulo: item.IdArticulo || item.idArticulo,
      Cantidad: item.Cantidad || item.cantidad,
      Nota: item.Nota || item.nota || null,
    }));
    if (!itemsParsed.length) return res.status(400).json({ error: 'Debe incluir al menos un artículo' });
    for (const item of itemsParsed) {
      if (!item.IdArticulo || !item.Cantidad || item.Cantidad <= 0) {
        return res.status(400).json({ error: 'Cada artículo requiere IdArticulo y Cantidad > 0' });
      }
    }

    await conn.beginTransaction();

    // Revierte el Kardex e ítems previos de esta Acta ANTES de validar el stock, para que la
    // validación se haga sobre el escenario "sin esta Acta" (evita que el acta se autobloquee
    // por su propio movimiento anterior). calcularStockActa recibe `conn` para leer estos
    // cambios aún no confirmados dentro de la misma transacción.
    await conn.execute('DELETE FROM Dynamic_Kardex WHERE Acta = ?', [String(id)]);
    await conn.execute('DELETE FROM Dynamic_Actas_Items WHERE IdActa = ?', [id]);

    // Solo Condicion = 'Definitivo' bloquea por stock insuficiente y mueve Kardex; cualquier otra permite cualquier cantidad.
    const condicion = await resolverCondicionCategoria(acta.Categoria);
    if (condicion === 'Definitivo') {
      for (const item of itemsParsed) {
        const { disponible } = await calcularStockActa(acta.operacion, item.IdArticulo, conn);
        if (item.Cantidad > disponible) {
          await conn.rollback();
          return res.status(400).json({
            error: `Stock insuficiente para uno de los artículos (Disponible: ${disponible}, solicitado: ${item.Cantidad})`,
          });
        }
      }
    }

    for (const item of itemsParsed) {
      await conn.execute(
        'INSERT INTO Dynamic_Actas_Items (IdActa, IdArticulo, Cantidad, Nota, Usuario) VALUES (?, ?, ?, ?, ?)',
        [id, item.IdArticulo, item.Cantidad, item.Nota, usuario]
      );
    }

    await registrarKardexActa({ conn, acta, items: itemsParsed });

    await conn.commit();
    res.json({ ok: true });
  } catch (err) {
    await conn.rollback();
    console.error('[actas] PUT /api/acta/:id/items:', err);
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// ═════ API: POST /api/acta/:id/evidencia (reemplaza la foto de evidencia de un Acta) ═════
// Permitido si el Acta está Pendiente, o para cualquier Estado si el usuario tiene Rol = Sistema.
router.post('/api/acta/:id/evidencia', upload.single('evidenciaFile'), usuarioDeSesionEnCuerpo(), async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario } = req.body;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    if (!req.file) return res.status(400).json({ error: 'Debe adjuntar un archivo de evidencia' });

    const acceso = await computarAccesoActas(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const [[acta]] = await pool.execute('SELECT * FROM Dynamic_Actas WHERE IdActa = ?', [id]);
    if (!acta) return res.status(404).json({ error: 'Acta no encontrada' });
    // Seguridad: el acta debe estar en el alcance del usuario (misma regla del listado)
    if (!(await puedeVerActa(acceso, acta))) return res.status(403).json({ error: 'No tiene acceso a esta acta.' });

    if (acta.Estado !== 'Pendiente' && !(await obtenerConfigActas(acceso.rol)).puedeEditarFirmadas /* Roles que pueden editar actas firmadas */) {
      return res.status(403).json({ error: 'Solo se puede reemplazar la evidencia de actas en estado Pendiente' });
    }

    const urlEvidencia = await subirEvidenciaActa(id, req.file.buffer, req.file.originalname, req.file.mimetype);
    await pool.execute('UPDATE Dynamic_Actas SET Url_Evidencia = ? WHERE IdActa = ?', [urlEvidencia, id]);

    res.json({ ok: true, urlEvidencia });
  } catch (err) {
    console.error('[actas] POST /api/acta/:id/evidencia:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: POST /api/acta/:id/anular ═════
// Si la Categoria del Acta es Definitivo, revierte en el Kardex la salida de inventario que
// se generó al crearla (ver revertirKardexActa).
router.post('/api/acta/:id/anular', async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { id } = req.params;
    const { usuario } = req.body;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoActas(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const [[acta]] = await pool.execute('SELECT * FROM Dynamic_Actas WHERE IdActa = ?', [id]);
    if (!acta) return res.status(404).json({ error: 'Acta no encontrada' });
    // Seguridad: el acta debe estar en el alcance del usuario (misma regla del listado)
    if (!(await puedeVerActa(acceso, acta))) return res.status(403).json({ error: 'No tiene acceso a esta acta.' });
    if (acta.Estado !== 'Pendiente') {
      return res.status(400).json({ error: 'Solo se pueden anular actas en estado Pendiente' });
    }

    await conn.beginTransaction();

    await revertirKardexActa({ conn, acta, usuarioAnula: usuario });

    await conn.execute(
      "UPDATE Dynamic_Actas SET Estado = 'Anulada', token_firma = NULL, token_expira = NULL WHERE IdActa = ?",
      [id]
    );

    await conn.commit();
    res.json({ ok: true });
  } catch (err) {
    await conn.rollback();
    console.error('[actas] POST /api/acta/:id/anular:', err);
    res.status(500).json({ error: err.message });
  } finally {
    conn.release();
  }
});

// ═════ API: POST /api/acta/:id/enlace (genera enlace de firma de 48h, sin correo) ═════
// También sirve para solicitar la firma nuevamente en actas cerradas "sin firma": el acta
// conserva su PDF actual y, si el trabajador firma, el PDF se reemplaza (ver firma.js).
router.post('/api/acta/:id/enlace', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario } = req.body;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoActas(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const [[acta]] = await pool.execute('SELECT * FROM Dynamic_Actas WHERE IdActa = ?', [id]);
    if (!acta) return res.status(404).json({ error: 'Acta no encontrada' });
    // Seguridad: el acta debe estar en el alcance del usuario (misma regla del listado)
    if (!(await puedeVerActa(acceso, acta))) return res.status(403).json({ error: 'No tiene acceso a esta acta.' });
    if (!actaAdmiteFirma(acta)) {
      return res.status(400).json({ error: 'Solo se puede generar el enlace de firma para actas Pendientes o cerradas sin firma del trabajador' });
    }

    // "Horas de vigencia del enlace de firma de actas" (Config_Parametros, inventario / Actas)
    const token = await generarToken('Dynamic_Actas', 'IdActa', id, 'token_firma', 'token_expira', await horasVigenciaEnlaceActas());
    const url = `${req.protocol}://${req.get('host')}/doclogyser/acta_entrega/${id}?token=${encodeURIComponent(token)}`;
    res.json({ ok: true, url });
  } catch (err) {
    console.error('[actas] POST /api/acta/:id/enlace:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: POST /api/acta/:id/contacto (actualiza Email/Celular en Maestro_Segmentación) ═════
router.post('/api/acta/:id/contacto', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario, email, celular } = req.body;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });

    const acceso = await computarAccesoActas(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const [[acta]] = await pool.execute('SELECT * FROM Dynamic_Actas WHERE IdActa = ?', [id]);
    if (!acta) return res.status(404).json({ error: 'Acta no encontrada' });
    // Seguridad: el acta debe estar en el alcance del usuario (misma regla del listado)
    if (!(await puedeVerActa(acceso, acta))) return res.status(403).json({ error: 'No tiene acceso a esta acta.' });

    await actualizarContactoTrabajador(acta.identificacion, email, celular, req);
    res.json({ ok: true });
  } catch (err) {
    console.error('[actas] POST /api/acta/:id/contacto:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: POST /api/acta/:id/correo (reenvía el enlace de firma por correo al trabajador) ═════
router.post('/api/acta/:id/correo', async (req, res) => {
  try {
    const { id } = req.params;
    const { usuario, email, celular, url } = req.body;
    if (!usuario) return res.status(400).json({ error: 'usuario requerido' });
    if (!url) return res.status(400).json({ error: 'Primero genera el enlace de firma' });

    const acceso = await computarAccesoActas(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const [[acta]] = await pool.execute('SELECT * FROM Dynamic_Actas WHERE IdActa = ?', [id]);
    if (!acta) return res.status(404).json({ error: 'Acta no encontrada' });
    // Seguridad: el acta debe estar en el alcance del usuario (misma regla del listado)
    if (!(await puedeVerActa(acceso, acta))) return res.status(403).json({ error: 'No tiene acceso a esta acta.' });
    if (!actaAdmiteFirma(acta)) {
      return res.status(400).json({ error: 'El acta ya no está pendiente de firma' });
    }

    await actualizarContactoTrabajador(acta.identificacion, email, celular, req);
    if (await trabajadorRetirado(acta.identificacion)) {
      return res.json({ ok: true, enviado: false, motivo: 'El trabajador está Retirado: no se le envía el correo del acta.' });
    }
    const contacto = await obtenerContactoTrabajador(acta.identificacion);
    const emailDestino = (email && email.trim()) || contacto.email;
    if (!emailDestino) {
      return res.status(400).json({ error: 'El trabajador no tiene correo registrado' });
    }

    if (!(await correoActasHabilitado())) { // "Habilitar notificaciones de correo en Actas"
      return res.json({ ok: true, enviado: false, motivo: 'El envío de correo para Actas está desactivado temporalmente.' });
    }

    const { datos } = await construirDatosPlantilla(id, {});
    await notificarActaFirma({
      email: emailDestino,
      nombreTrabajador: datos.nombre_trabajador,
      categoria: acta.Categoria,
      urlFirma: url,
    });
    res.json({ ok: true, enviado: true });
  } catch (err) {
    console.error('[actas] POST /api/acta/:id/correo:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: POST /api/acta/:id/regenerar-pdf (Regenera PDF de Acta Firmada, exclusivo Sistema / Inventario) ═════
router.post('/api/acta/:id/regenerar-pdf', async (req, res) => {
  try {
    const { id } = req.params;
    const usuario = req.body?.usuario || req.query?.usuario;
    if (!usuario) {
      return res.status(400).json({ error: 'usuario requerido' });
    }

    // Seguridad: acta dentro del alcance del usuario + "Roles que pueden regenerar PDF de actas"
    // (Config_Parametros, inventario / Actas)
    const r = await cargarActaVisible(usuario, id);
    if (r.error) return res.status(r.status).json({ error: r.error });
    if (!(await obtenerConfigActas(r.acceso.rol)).puedeRegenerarPdf) {
      return res.status(403).json({ error: 'Su rol no tiene permiso para regenerar el PDF de las actas.' });
    }

    const result = await regenerarPDFActa(id, { force: true });
    res.json({ ok: true, url_acta: result.urlActa, mensaje: 'PDF regenerado exitosamente' });
  } catch (err) {
    console.error(`[actas] POST /api/acta/${req.params.id}/regenerar-pdf:`, err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: POST /api/acta/:id/generar-pdf-directo (Genera PDF desde el formulario/detalle del acta) ═════
router.post('/api/acta/:id/generar-pdf-directo', async (req, res) => {
  try {
    const { id } = req.params;
    const usuario = req.body?.usuario || req.query?.usuario;
    if (!usuario) {
      return res.status(400).json({ error: 'usuario requerido' });
    }

    // Seguridad: el acta debe estar en el alcance del usuario (misma regla del listado)
    const r = await cargarActaVisible(usuario, id);
    if (r.error) return res.status(r.status).json({ error: r.error });

    const result = await generarPDFDirectoActa(id);
    res.json({ ok: true, url_acta: result.urlActa, mensaje: 'PDF generado exitosamente' });
  } catch (err) {
    console.error(`[actas] POST /api/acta/${req.params.id}/generar-pdf-directo:`, err);
    res.status(500).json({ error: err.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════════
// ── SUBPESTAÑA: LÓGICA DE ABASTECIMIENTO (Maestro_Dotacion_Cargos) ───────────
// ══════════════════════════════════════════════════════════════════════════════
// "Roles que pueden gestionar la lógica de abastecimiento" (Config_Parametros, inventario / Actas)
async function validarAccesoLogica(usuarioId) {
  if (!usuarioId) return null;
  const [uRows] = await pool.execute(
    'SELECT ID, Nombre, Rol FROM Maestro_Usuarios WHERE ID = ?',
    [usuarioId]
  );
  if (!uRows.length) return null;
  const rol = uRows[0].Rol || '';
  if (!(await obtenerConfigActas(rol)).puedeGestionarLogica) return null;
  return { usuarioId: uRows[0].ID, usuarioNombre: uRows[0].Nombre, rol };
}

// ── GET /api/logica-abastecimiento/opciones (Cargos, Operaciones y Categorías) ──
router.get('/api/logica-abastecimiento/opciones', async (req, res) => {
  try {
    const { usuario } = req.query;
    const acceso = await validarAccesoLogica(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado para acceder a la Lógica de Abastecimiento' });

    const [
      [cargosRows],
      [opRows]
    ] = await Promise.all([
      pool.execute('SELECT DISTINCT Cargo FROM `Config_Cargo_Laboral` WHERE Cargo IS NOT NULL AND TRIM(Cargo) != "" ORDER BY Cargo ASC'),
      pool.execute('SELECT DISTINCT `OPERACIÓN` AS Operacion FROM `Maestro_Operaciones` WHERE `REGIONAL` != "INACTIVO" AND `OPERACIÓN` IS NOT NULL AND TRIM(`OPERACIÓN`) != "" ORDER BY `OPERACIÓN` ASC')
    ]);

    const cargos = cargosRows.map(r => r.Cargo).filter(Boolean);
    const operaciones = opRows.map(r => r.Operacion).filter(Boolean);
    const categorias = ['DOTACIÓN', 'EPP', 'TECNOLOGIA'];

    res.json({ ok: true, cargos, operaciones, categorias });
  } catch (err) {
    console.error('[actas] GET /api/logica-abastecimiento/opciones:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/logica-abastecimiento/clasificaciones (ClaseArticulo filtrado por Categoria) ──
router.get('/api/logica-abastecimiento/clasificaciones', async (req, res) => {
  try {
    const { usuario, categoria } = req.query;
    const acceso = await validarAccesoLogica(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!categoria) return res.json({ ok: true, clasificaciones: [] });

    let catVariants = [categoria.trim()];
    if (categoria.trim().toUpperCase() === 'DOTACIÓN' || categoria.trim().toUpperCase() === 'DOTACION') {
      catVariants = ['DOTACIÓN', 'DOTACION'];
    } else if (categoria.trim().toUpperCase() === 'TECNOLOGIA' || categoria.trim().toUpperCase() === 'TECNOLOGÍA') {
      catVariants = ['TECNOLOGIA', 'TECNOLOGÍA'];
    }

    const [rows] = await pool.execute(
      `SELECT DISTINCT ClaseArticulo 
       FROM Dynamic_Articulos 
       WHERE Categoria IN (${catVariants.map(() => '?').join(',')})
         AND ClaseArticulo IS NOT NULL 
         AND TRIM(ClaseArticulo) != ''
       ORDER BY ClaseArticulo ASC`,
      catVariants
    );

    const clasificaciones = rows.map(r => r.ClaseArticulo).filter(Boolean);
    res.json({ ok: true, clasificaciones });
  } catch (err) {
    console.error('[actas] GET /api/logica-abastecimiento/clasificaciones:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/logica-abastecimiento/elementos (Elemento filtrado por Categoria y ClaseArticulo) ──
router.get('/api/logica-abastecimiento/elementos', async (req, res) => {
  try {
    const { usuario, categoria, clasificacion } = req.query;
    const acceso = await validarAccesoLogica(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado' });

    if (!categoria || !clasificacion) return res.json({ ok: true, elementos: [] });

    let catVariants = [categoria.trim()];
    if (categoria.trim().toUpperCase() === 'DOTACIÓN' || categoria.trim().toUpperCase() === 'DOTACION') {
      catVariants = ['DOTACIÓN', 'DOTACION'];
    } else if (categoria.trim().toUpperCase() === 'TECNOLOGIA' || categoria.trim().toUpperCase() === 'TECNOLOGÍA') {
      catVariants = ['TECNOLOGIA', 'TECNOLOGÍA'];
    }

    const [rows] = await pool.execute(
      `SELECT DISTINCT Elemento 
       FROM Dynamic_Articulos 
       WHERE Categoria IN (${catVariants.map(() => '?').join(',')})
         AND ClaseArticulo = ?
         AND Elemento IS NOT NULL 
         AND TRIM(Elemento) != ''
       ORDER BY Elemento ASC`,
      [...catVariants, clasificacion.trim()]
    );

    const elementos = rows.map(r => r.Elemento).filter(Boolean);
    res.json({ ok: true, elementos });
  } catch (err) {
    console.error('[actas] GET /api/logica-abastecimiento/elementos:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── GET /api/logica-abastecimiento (Listado con filtros facetados) ──
router.get('/api/logica-abastecimiento', async (req, res) => {
  try {
    const { usuario, operacion, cargo, categoria, clasificacion, search } = req.query;
    const acceso = await validarAccesoLogica(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado para acceder a la Lógica de Abastecimiento' });

    // Definición de filtros individuales (cada uno con su condición SQL y sus parámetros)
    const filterDefs = {};
    if (operacion && operacion.trim()) {
      filterDefs.operacion = { cond: 'Operacion = ?', params: [operacion.trim()] };
    }
    if (cargo && cargo.trim()) {
      filterDefs.cargo = { cond: 'Cargo = ?', params: [cargo.trim()] };
    }
    if (categoria && categoria.trim()) {
      filterDefs.categoria = { cond: 'Categoria = ?', params: [categoria.trim()] };
    }
    if (clasificacion && clasificacion.trim()) {
      filterDefs.clasificacion = { cond: 'Clasificacion = ?', params: [clasificacion.trim()] };
    }
    if (search && search.trim()) {
      const q = `%${search.trim()}%`;
      filterDefs.search = {
        cond: '(Operacion LIKE ? OR Cargo LIKE ? OR Categoria LIKE ? OR Clasificacion LIKE ? OR Elemento LIKE ?)',
        params: [q, q, q, q, q]
      };
    }

    const allKeys = ['operacion', 'cargo', 'categoria', 'clasificacion', 'search'];
    const buildWhere = (excludeKey) => {
      const conds = [];
      const params = [];
      allKeys.forEach(key => {
        if (key === excludeKey) return;
        const f = filterDefs[key];
        if (f) {
          conds.push(f.cond);
          params.push(...f.params);
        }
      });
      return { where: conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '', params };
    };

    const mainFilter = buildWhere(null);
    // Cada faceta excluye su propio filtro para poder seguir mostrando sus otras opciones,
    // pero respeta el resto de filtros activos (patrón de búsqueda facetada).
    const opFilter = buildWhere('operacion');
    const cargoFilter = buildWhere('cargo');
    const catFilter = buildWhere('categoria');
    const clasifFilter = buildWhere('clasificacion');

    // Queries concurrentes para datos y conteos facetados
    const [
      [rows],
      [[totalRow]],
      [opCountsRows],
      [cargoCountsRows],
      [catCountsRows],
      [clasifCountsRows]
    ] = await Promise.all([
      pool.execute(`SELECT * FROM Maestro_Dotacion_Cargos ${mainFilter.where} ORDER BY Id DESC`, mainFilter.params),
      pool.execute(`SELECT COUNT(*) AS total FROM Maestro_Dotacion_Cargos ${mainFilter.where}`, mainFilter.params),
      pool.execute(`SELECT Operacion, COUNT(*) AS total FROM Maestro_Dotacion_Cargos ${opFilter.where} GROUP BY Operacion ORDER BY Operacion ASC`, opFilter.params),
      pool.execute(`SELECT Cargo, COUNT(*) AS total FROM Maestro_Dotacion_Cargos ${cargoFilter.where} GROUP BY Cargo ORDER BY Cargo ASC`, cargoFilter.params),
      pool.execute(`SELECT Categoria, COUNT(*) AS total FROM Maestro_Dotacion_Cargos ${catFilter.where} GROUP BY Categoria ORDER BY Categoria ASC`, catFilter.params),
      pool.execute(`SELECT Clasificacion, COUNT(*) AS total FROM Maestro_Dotacion_Cargos ${clasifFilter.where} GROUP BY Clasificacion ORDER BY Clasificacion ASC`, clasifFilter.params)
    ]);

    const opCounts = {};
    opCountsRows.forEach(r => { opCounts[r.Operacion] = r.total; });

    const cargoCounts = {};
    cargoCountsRows.forEach(r => { cargoCounts[r.Cargo] = r.total; });

    const catCounts = {};
    catCountsRows.forEach(r => { catCounts[r.Categoria] = r.total; });

    const clasifCounts = {};
    clasifCountsRows.forEach(r => { clasifCounts[r.Clasificacion] = r.total; });

    res.json({
      ok: true,
      results: rows,
      total: totalRow ? totalRow.total : 0,
      counts: {
        operaciones: opCounts,
        cargos: cargoCounts,
        categorias: catCounts,
        clasificaciones: clasifCounts
      }
    });
  } catch (err) {
    console.error('[actas] GET /api/logica-abastecimiento:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── POST /api/logica-abastecimiento (Crear nueva regla) ──
router.post('/api/logica-abastecimiento', async (req, res) => {
  try {
    const { usuario, operacion, cargo, categoria, clasificacion, elemento } = req.body;
    const acceso = await validarAccesoLogica(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado para agregar reglas de abastecimiento' });

    if (!operacion || !cargo || !categoria || !clasificacion || !elemento) {
      return res.status(400).json({ error: 'Todos los campos (Operación, Cargo, Categoría, Clasificación y Elemento) son obligatorios.' });
    }

    const [result] = await pool.execute(
      `INSERT INTO Maestro_Dotacion_Cargos (Operacion, Cargo, Categoria, Clasificacion, Elemento, Usuario, Fecha_Registro)
       VALUES (?, ?, ?, ?, ?, ?, NOW())`,
      [operacion.trim(), cargo.trim(), categoria.trim(), clasificacion.trim(), elemento.trim(), acceso.usuarioNombre || usuario]
    );

    res.status(201).json({ ok: true, id: result.insertId });
  } catch (err) {
    console.error('[actas] POST /api/logica-abastecimiento:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── PUT /api/logica-abastecimiento/:id (Editar regla) ──
router.put('/api/logica-abastecimiento/:id', async (req, res) => {
  try {
    const rawId = req.params.id;
    const ruleId = parseInt(rawId, 10);
    if (isNaN(ruleId) || ruleId <= 0) {
      return res.status(400).json({ error: 'ID de regla de abastecimiento inválido.' });
    }

    const { usuario, operacion, cargo, categoria, clasificacion, elemento } = req.body;
    const acceso = await validarAccesoLogica(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado para editar reglas de abastecimiento' });

    if (!operacion || !cargo || !categoria || !clasificacion || !elemento) {
      return res.status(400).json({ error: 'Todos los campos (Operación, Cargo, Categoría, Clasificación y Elemento) son obligatorios.' });
    }

    const [result] = await pool.execute(
      `UPDATE Maestro_Dotacion_Cargos 
       SET Operacion = ?, Cargo = ?, Categoria = ?, Clasificacion = ?, Elemento = ?, Usuario = ?
       WHERE Id = ?`,
      [operacion.trim(), cargo.trim(), categoria.trim(), clasificacion.trim(), elemento.trim(), acceso.usuarioNombre || usuario, ruleId]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Regla no encontrada' });
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('[actas] PUT /api/logica-abastecimiento/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ── DELETE /api/logica-abastecimiento/:id (Eliminar regla) ──
router.delete('/api/logica-abastecimiento/:id', async (req, res) => {
  try {
    const rawId = req.params.id;
    const ruleId = parseInt(rawId, 10);
    if (isNaN(ruleId) || ruleId <= 0) {
      return res.status(400).json({ error: 'ID de regla de abastecimiento inválido.' });
    }

    const usuario = req.query.usuario || (req.body && req.body.usuario);
    const acceso = await validarAccesoLogica(usuario);
    if (!acceso) return res.status(403).json({ error: 'No autorizado para eliminar reglas de abastecimiento' });

    const [result] = await pool.execute('DELETE FROM Maestro_Dotacion_Cargos WHERE Id = ?', [ruleId]);
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Regla no encontrada' });
    }
    res.json({ ok: true });
  } catch (err) {
    console.error('[actas] DELETE /api/logica-abastecimiento/:id:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: GET /api/grid-lookups (Catálogos para el Editor de Grid de Carga Masiva) ═════
router.get('/api/grid-lookups', async (req, res) => {
  try {
    const { usuario } = req.query;
    if (!usuario) return res.status(400).json({ error: 'Parámetro usuario requerido' });

    const acceso = await computarAccesoActas(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const cfgActas = await obtenerConfigActas(acceso.rol);
    if (!cfgActas.puedeCargaMasiva) {
      return res.status(403).json({ error: 'Su rol no tiene permiso para usar la carga masiva de actas.' });
    }

    const restringidas = [4, 5, 6].includes(acceso.accesoCode) ? await obtenerCategoriasRestringidas() : null;

    // Categorías de Config_Categoria_Inventario
    let queryCat = 'SELECT Categoria, Condicion FROM Config_Categoria_Inventario WHERE Categoria IS NOT NULL';
    const paramsCat = [];
    if (restringidas && restringidas.length) {
      queryCat += ` AND Categoria IN (${restringidas.map(() => '?').join(',')})`;
      paramsCat.push(...restringidas);
    }
    queryCat += ' ORDER BY Categoria ASC';
    const [categorias] = await pool.execute(queryCat, paramsCat);

    // Artículos de Dynamic_Articulos
    let queryArt = 'SELECT Id, Categoria, ClaseArticulo, Articulo, Talla, Referencia, Costo FROM Dynamic_Articulos WHERE Articulo IS NOT NULL';
    const paramsArt = [];
    if (restringidas && restringidas.length) {
      queryArt += ` AND Categoria IN (${restringidas.map(() => '?').join(',')})`;
      paramsArt.push(...restringidas);
    }
    queryArt += ' ORDER BY Categoria, ClaseArticulo, Articulo';
    const [articulos] = await pool.execute(queryArt, paramsArt);

    // Trabajadores de Maestro_Segmentación (Activos y Retirados)
    const [trabajadores] = await pool.execute(
      `SELECT Identificación AS identificacion,
              Trabajador AS trabajador,
              Estado AS estado,
              Operación AS operacion
       FROM Maestro_Segmentación
       WHERE Estado IN ('Activo', 'Retirado') AND Trabajador IS NOT NULL
       ORDER BY Trabajador ASC`
    );

    res.json({
      categorias,
      articulos,
      trabajadores,
      puedePersonalRetirado: !!cfgActas.puedePersonalRetirado,
    });
  } catch (err) {
    console.error('[actas] GET /api/grid-lookups error:', err);
    res.status(500).json({ error: err.message });
  }
});

// ═════ API: POST /api/guardar-masivo (Crear múltiples actas agrupadas desde el Editor de Grid) ═════
const usuariosGuardandoMasivo = new Set();
router.post('/api/guardar-masivo', async (req, res) => {
  const usuario = req.query.usuario || (req.body && req.body.usuario);
  if (!usuario) return res.status(400).json({ error: 'Parámetro usuario requerido' });

  if (usuariosGuardandoMasivo.has(usuario)) {
    return res.status(429).json({ error: 'Ya hay un proceso de carga masiva en curso para este usuario. Por favor espera a que finalice.' });
  }
  usuariosGuardandoMasivo.add(usuario);

  const conn = await pool.getConnection();
  try {
    const acceso = await computarAccesoActas(usuario);
    if (!acceso) return res.status(403).json({ error: 'Usuario no autorizado' });

    const cfgActas = await obtenerConfigActas(acceso.rol);
    if (!cfgActas.puedeCargaMasiva) {
      return res.status(403).json({ error: 'Su rol no tiene permiso para usar la carga masiva de actas.' });
    }

    const { filas } = req.body;
    if (!Array.isArray(filas) || filas.length === 0) {
      return res.status(400).json({ error: 'Debe incluir al menos una fila en la grilla' });
    }

    // 1. Validar filas individuales y recolectar identificaciones
    const cleanFilas = [];
    const idSet = new Set();
    for (let i = 0; i < filas.length; i++) {
      const f = filas[i];
      const iden = parseInt(f.identificacion || f.Identificación, 10);
      const cat = String(f.categoria || f.Categoria || '').trim();
      const idArt = parseInt(f.idArticulo || f.IdArticulo, 10);
      const cant = parseInt(f.cantidad || f.Cantidad, 10);
      const fechaEnt = f.fechaEntrega || f.Fecha_Entrega || null;
      const notas = String(f.notas || f.Notas || f.nota || f.Nota || '').trim();

      if (!iden || isNaN(iden)) {
        return res.status(400).json({ error: `Fila #${i + 1}: Trabajador / Identificación inválida` });
      }
      if (!cat) {
        return res.status(400).json({ error: `Fila #${i + 1}: Debe seleccionar una Categoría` });
      }
      if (!idArt || isNaN(idArt)) {
        return res.status(400).json({ error: `Fila #${i + 1}: Debe seleccionar un Artículo válido` });
      }
      if (!cant || isNaN(cant) || cant <= 0) {
        return res.status(400).json({ error: `Fila #${i + 1}: Cantidad debe ser mayor a 0` });
      }

      cleanFilas.push({
        idx: i + 1,
        identificacion: iden,
        trabajadorTexto: f.trabajador || f.Trabajador || '',
        categoria: cat,
        idArticulo: idArt,
        cantidad: cant,
        fechaEntrega: fechaEnt,
        nota: notas || null,
      });
      idSet.add(iden);
    }

    // 2. Resolver la Operación más reciente para cada trabajador (Maestro_Vinculación ORDER BY Fecha de Ingreso DESC)
    const mapOperacion = new Map();
    const mapEstado = new Map();
    for (const iden of idSet) {
      const [vRows] = await pool.execute(
        'SELECT `Operación` AS op, Estado FROM `Maestro_Vinculación` WHERE Identificación = ? ORDER BY `Fecha de Ingreso` DESC LIMIT 1',
        [iden]
      );
      if (vRows.length && vRows[0].op) {
        mapOperacion.set(iden, vRows[0].op);
        mapEstado.set(iden, vRows[0].Estado);
      } else {
        const [sRows] = await pool.execute(
          'SELECT `Operación` AS op, Estado FROM `Maestro_Segmentación` WHERE `Identificación` = ? LIMIT 1',
          [iden]
        );
        mapOperacion.set(iden, (sRows.length && sRows[0].op) || 'Operación no asignada');
        mapEstado.set(iden, (sRows.length && sRows[0].Estado) || 'Activo');
      }
    }

    // 3. Validar permisos de creación por operación / categoría
    for (const f of cleanFilas) {
      const op = mapOperacion.get(f.identificacion);
      f.operacion = op;
      const errCreacion = await validarCreacionActa(usuario, op, f.categoria);
      if (errCreacion) {
        return res.status(403).json({ error: `Fila #${f.idx}: ${errCreacion}` });
      }
    }

    // 4. Validar Stock acumulado por (operacion, idArticulo) para categorías con Condición = 'Definitivo'
    const demandaPorOpArt = new Map(); // key: `${op}__${idArticulo}` -> { totalCant, operacion, idArticulo, categoria }
    for (const f of cleanFilas) {
      const cond = await resolverCondicionCategoria(f.categoria);
      if (cond === 'Definitivo') {
        const key = `${f.operacion}__${f.idArticulo}`;
        const prev = demandaPorOpArt.get(key) || { totalCant: 0, operacion: f.operacion, idArticulo: f.idArticulo, categoria: f.categoria };
        prev.totalCant += f.cantidad;
        demandaPorOpArt.set(key, prev);
      }
    }

    for (const [key, itemDemanda] of demandaPorOpArt.entries()) {
      const { disponible } = await calcularStockActa(itemDemanda.operacion, itemDemanda.idArticulo);
      if (itemDemanda.totalCant > disponible) {
        const [[artRow]] = await pool.execute('SELECT Articulo FROM Dynamic_Articulos WHERE Id = ? LIMIT 1', [itemDemanda.idArticulo]);
        const artNombre = artRow ? artRow.Articulo : `ID ${itemDemanda.idArticulo}`;
        return res.status(400).json({
          error: `Stock insuficiente en la operación "${itemDemanda.operacion}" para el artículo "${artNombre}". Disponible: ${disponible}, Solicitado en total: ${itemDemanda.totalCant}`,
        });
      }
    }

    // 5. Agrupar filas por Trabajador (identificacion) y Categoria
    const grupos = new Map(); // key -> { identificacion, operacion, categoria, fechaEntrega, items: [] }
    for (const f of cleanFilas) {
      const key = `${f.identificacion}__${f.categoria}__${f.fechaEntrega || ''}`;
      if (!grupos.has(key)) {
        grupos.set(key, {
          identificacion: f.identificacion,
          operacion: f.operacion,
          categoria: f.categoria,
          fechaEntrega: f.fechaEntrega,
          items: [],
        });
      }
      grupos.get(key).items.push({
        IdArticulo: f.idArticulo,
        Cantidad: f.cantidad,
        Nota: f.nota,
      });
    }

    // 6. Iniciar Transacción y crear Actas
    await conn.beginTransaction();

    const actasCreadas = [];

    for (const [key, grp] of grupos.entries()) {
      const [resActa] = await conn.execute(
        `INSERT INTO Dynamic_Actas
         (identificacion, IdSolicitud, operacion, Fecha_Entrega, Categoria, Observaciones, Usuario, Estado, Fecha_Registro)
         VALUES (?, NULL, ?, ?, ?, 'Agregado mediante Plano grid', ?, 'Pendiente', CONVERT_TZ(NOW(), '+00:00', '-05:00'))`,
        [
          grp.identificacion,
          grp.operacion,
          grp.fechaEntrega || null,
          grp.categoria,
          usuario,
        ]
      );
      const idActa = resActa.insertId;

      for (const it of grp.items) {
        await conn.execute(
          `INSERT INTO Dynamic_Actas_Items
           (IdActa, IdArticulo, Cantidad, Nota, Usuario, Fecha_Registro)
           VALUES (?, ?, ?, ?, ?, CONVERT_TZ(NOW(), '+00:00', '-05:00'))`,
          [idActa, it.IdArticulo, it.Cantidad, it.Nota, usuario]
        );
      }

      // Descontar inventario en Kardex
      const [[actaRow]] = await conn.execute('SELECT * FROM Dynamic_Actas WHERE IdActa = ?', [idActa]);
      await registrarKardexActa({ conn, acta: actaRow, items: grp.items });

      actasCreadas.push({
        idActa,
        identificacion: grp.identificacion,
        operacion: grp.operacion,
        categoria: grp.categoria,
        totalItems: grp.items.length,
      });
    }

    await conn.commit();

    // Generar tokens de firma post-commit para cada acta
    const horasVigencia = await horasVigenciaEnlaceActas();
    for (const a of actasCreadas) {
      try {
        await generarToken('Dynamic_Actas', 'IdActa', a.idActa, 'token_firma', 'token_expira', horasVigencia);
      } catch (eToken) {
        console.error(`[actas] Error generando token para acta #${a.idActa}:`, eToken.message);
      }
    }

    // Notificación al trabajador: para esta opción NO se dispara correo al trabajador.
    res.json({
      ok: true,
      actasGeneradas: actasCreadas.length,
      itemsGenerados: cleanFilas.length,
      actas: actasCreadas,
    });
  } catch (err) {
    await conn.rollback();
    console.error('[actas] POST /api/guardar-masivo error:', err);
    res.status(500).json({ error: err.message || 'Error al guardar las actas' });
  } finally {
    usuariosGuardandoMasivo.delete(usuario);
    conn.release();
  }
});

module.exports = router;
