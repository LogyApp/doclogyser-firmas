const { seccionesDelRol, normalizar } = require('./maestroMenu');
const configTrabajadores = require('./configClouddocsTrabajadores');

async function obtenerPermisosRol(pool, rol) {
  if (!rol) return { doc_activo: [], doc_retirado: [], doc_general: [] };

  try {
    const [rows] = await pool.execute(
      'SELECT doc_activo, doc_retirado, doc_general FROM Config_Rol WHERE Rol = ?',
      [rol]
    );

    if (!rows.length) return { doc_activo: [], doc_retirado: [], doc_general: [] };

    const parseIds = (val) => {
      if (!val) return [];
      const raw = String(val).trim();
      if (raw.toLowerCase() === 'todo') return 'Todo';
      return raw.split(',').map((s) => s.trim()).filter(Boolean);
    };

    return {
      doc_activo: parseIds(rows[0].doc_activo),
      doc_retirado: parseIds(rows[0].doc_retirado),
      doc_general: parseIds(rows[0].doc_general),
    };
  } catch (err) {
    console.error('[cloud-docs] Error fetching role permissions:', err.message);
    return { doc_activo: [], doc_retirado: [], doc_general: [] };
  }
}

function agruparOperacionesPorRegional(opRows) {
  const map = {};

  opRows.forEach((row) => {
    const reg = row.REGIONAL || row.Regional;
    const op = row.OPERACIÓN || row.Operación;

    if (!reg || !op) return;

    if (!map[reg]) map[reg] = [];
    if (!map[reg].includes(op)) map[reg].push(op);
  });

  return map;
}

// Acceso de Cloud Docs: controlado desde Maestro_Menu (Modulo 'clouddocs'; Sección/Rol/Acceso),
// mismo modelo que Inventario y Nómina (1=sin filtro/todas las
// operaciones, 2=por Regional, 3=por Dispositivo u Operación propia). La Sección 'CloudDocs'
// agrupa el acceso base + alcance de datos de las pestañas Trabajador/Documento/Todo/LogySign;
// las demás Secciones (DocRetiros, Solicitudes, ValidarCap, Permisos, Duplicados) son gates
// de pestaña independientes, sin alcance propio (se insertan con Acceso=1).
async function computarAccesoCloudDocs(pool, usuarioId) {
  if (!usuarioId) return null;

  const [uRows] = await pool.execute(
    'SELECT ID, Nombre, Rol, Regional, Dispositivo, `Operación`, Email FROM Maestro_Usuarios WHERE ID = ?',
    [usuarioId]
  );

  if (!uRows.length) return null;

  const usuario = uRows[0];
  const rol = usuario.Rol || '';

  // Permisos del Rol en Maestro_Menu (secciones en el orden del menú)
  const menuRows = await seccionesDelRol('clouddocs', rol);
  if (!menuRows.length) return null; // Rol sin ninguna Sección configurada

  const seccionAcceso = {};
  menuRows.forEach((r) => { seccionAcceso[r.seccion] = r.acceso; });

  const base = menuRows.find((r) => normalizar(r.seccion) === 'clouddocs');
  if (!base) return null; // Sin acceso base al módulo
  const accesoCode = base.acceso;

  const acceso = {
    usuarioId: usuario.ID,
    usuarioNombre: usuario.Nombre || usuario.ID,
    usuarioEmail: usuario.Email || '',
    rol,
    regional: usuario.Regional || '',
    dispositivo: usuario.Dispositivo || '',
    operacion: usuario['Operación'] || '',
    // Operaciones sin filtro: Config_Parametros CloudDocs / Trabajadores "Operaciones que ven todo sin filtro"
    sinFiltro: accesoCode === 1 || (await configTrabajadores.esOperacionSinFiltro(usuario['Operación'])),
    operacionesFiltro: [],
    opsPorRegional: {},
    permisos: await obtenerPermisosRol(pool, rol),
    secciones: Object.keys(seccionAcceso),
    seccionAcceso,
  };

  let opRows = [];

  if (acceso.sinFiltro) {
    const [rows] = await pool.execute(
      "SELECT OPERACIÓN, REGIONAL FROM Maestro_Operaciones WHERE REGIONAL != 'INACTIVO' ORDER BY REGIONAL, OPERACIÓN"
    );
    opRows = rows;
  } else if (accesoCode === 2) {
    const [rows] = await pool.execute(
      "SELECT DISTINCT OPERACIÓN, REGIONAL FROM Maestro_Operaciones WHERE REGIONAL = ? AND REGIONAL != 'INACTIVO' ORDER BY OPERACIÓN",
      [acceso.regional]
    );
    opRows = rows;
  } else if (accesoCode === 3) {
    if (acceso.dispositivo) {
      const [rows] = await pool.execute(
        "SELECT DISTINCT OPERACIÓN, REGIONAL FROM Maestro_Operaciones WHERE SOCIODEMOGRAFICA = ? AND REGIONAL != 'INACTIVO' ORDER BY OPERACIÓN",
        [acceso.dispositivo]
      );
      opRows = rows;
    } else if (acceso.operacion) {
      const [rows] = await pool.execute(
        "SELECT DISTINCT OPERACIÓN, REGIONAL FROM Maestro_Operaciones WHERE OPERACIÓN = ? AND REGIONAL != 'INACTIVO' ORDER BY OPERACIÓN",
        [acceso.operacion]
      );
      opRows = rows;
    }
  } else if (accesoCode === 6) {
    // Igual que Acceso 3, pero filtrando por MODALIDAD en vez de SOCIODEMOGRAFICA
    // (dedicado a roles cuyo valor de Dispositivo corresponde a esa columna, ej. AnaSst).
    if (acceso.dispositivo) {
      const [rows] = await pool.execute(
        "SELECT DISTINCT OPERACIÓN, REGIONAL FROM Maestro_Operaciones WHERE MODALIDAD = ? AND REGIONAL != 'INACTIVO' ORDER BY OPERACIÓN",
        [acceso.dispositivo]
      );
      opRows = rows;
    } else if (acceso.operacion) {
      const [rows] = await pool.execute(
        "SELECT DISTINCT OPERACIÓN, REGIONAL FROM Maestro_Operaciones WHERE OPERACIÓN = ? AND REGIONAL != 'INACTIVO' ORDER BY OPERACIÓN",
        [acceso.operacion]
      );
      opRows = rows;
    }
  }

  acceso.opsPorRegional = agruparOperacionesPorRegional(opRows);
  acceso.operacionesFiltro = opRows
    .map((row) => row['OPERACIÓN'] || row['Operación'])
    .filter(Boolean);

  return acceso;
}

// Los ID de Config_Rol se limpian antes de ir al SQL: solo letras, números, guion y guion bajo.
function listaIdsSql(ids) {
  return ids.map((id) => String(id).replace(/[^0-9A-Za-z_-]/g, '')).filter(Boolean).map((id) => `'${id}'`).join(',');
}

function construirFiltroRolTrabajador(permisos, tableAlias = 't') {
  const conds = [];

  if (permisos.doc_activo === 'Todo') {
    conds.push(`(${tableAlias}.Estado = 'Activo')`);
  } else if (Array.isArray(permisos.doc_activo) && permisos.doc_activo.length > 0) {
    const ph = listaIdsSql(permisos.doc_activo);
    conds.push(`(${tableAlias}.Estado = 'Activo' AND ${tableAlias}.TipoDocumento IN (${ph || "''"}))`);
  }

  if (permisos.doc_retirado === 'Todo') {
    conds.push(`(${tableAlias}.Estado = 'Retirado')`);
  } else if (Array.isArray(permisos.doc_retirado) && permisos.doc_retirado.length > 0) {
    const ph = listaIdsSql(permisos.doc_retirado);
    conds.push(`(${tableAlias}.Estado = 'Retirado' AND ${tableAlias}.TipoDocumento IN (${ph || "''"}))`);
  }

  if (conds.length === 0) return '0 = 1';
  return `(${conds.join(' OR ')})`;
}

function construirFiltroRolGeneral(permisos, tableAlias = 'e') {
  if (permisos.doc_general === 'Todo') {
    return '1 = 1';
  }

  if (Array.isArray(permisos.doc_general) && permisos.doc_general.length > 0) {
    const ph = listaIdsSql(permisos.doc_general);
    return `${tableAlias}.TipoDocumento IN (${ph || "''"})`;
  }

  return '0 = 1';
}

module.exports = {
  obtenerPermisosRol,
  computarAccesoCloudDocs,
  agruparOperacionesPorRegional,
  construirFiltroRolTrabajador,
  construirFiltroRolGeneral,
};