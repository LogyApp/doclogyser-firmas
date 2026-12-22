// Modo global de Logy: SOLO para el rol Sistema.
// Permite consultar cualquier tabla de la plataforma con SQL de solo lectura. Las barreras reales:
//   1. MySQL: el usuario ia_sistema solo tiene SELECT, y no tiene permiso sobre columnas de
//      contraseñas, tokens ni secretos (scripts/asistente-permisos-sistema.js).
//   2. Este archivo: una sola sentencia SELECT/WITH, sin funciones peligrosas, con tope de filas
//      y de tiempo, en una transacción de solo lectura.
//   3. El rol se vuelve a validar en cada ejecución (ctx.rol sale de Maestro_Usuarios, no del navegador).
const { poolSistema } = require('../db');
const { ErrorConsulta } = require('./errores');

const MAX_SQL = 6000;
const MAX_TEXTO_CELDA = 300;
const TIEMPO_MAXIMO_MS = 20000;

const esSistema = (rol) => String(rol || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase() === 'sistema';

function exigirSistema(ctx) {
  if (!ctx || !esSistema(ctx.rol)) throw new ErrorConsulta('La consulta global es solo para el usuario Sistema.');
  const pool = poolSistema();
  if (!pool) throw new ErrorConsulta('La consulta global no está configurada en este servidor.');
  return pool;
}

// Quita comentarios y textos entre comillas para revisar solo la estructura de la consulta.
function estructura(sql) {
  return sql
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/(--|#)[^\n]*/g, ' ')
    .replace(/'(?:[^'\\]|\\.|'')*'/g, "''")
    .replace(/"(?:[^"\\]|\\.|"")*"/g, '""');
}

// Sin insert/replace: dentro de un SELECT son funciones de texto válidas (INSERT(), REPLACE()), y una
// sentencia INSERT/REPLACE no puede empezar por SELECT/WITH.
const PROHIBIDO = /\b(update|delete|merge|create|alter|drop|truncate|rename|grant|revoke|set|call|do|handler|load|lock|unlock|prepare|execute|deallocate|outfile|dumpfile|load_file|sleep|benchmark|get_lock|release_lock|release_all_locks|is_free_lock|is_used_lock|master_pos_wait|source_pos_wait|for\s+update|share\s+mode|for\s+share)\b|@@|\binto\b/i;
const BASES_PROHIBIDAS = /\b(mysql|performance_schema|sys)\s*\./i;

// Devuelve el SQL limpio o lanza ErrorConsulta con el motivo.
function validarSql(entrada) {
  let sql = String(entrada || '').trim();
  if (!sql) throw new ErrorConsulta('Falta la consulta SQL.');
  if (sql.length > MAX_SQL) throw new ErrorConsulta(`La consulta es demasiado larga (máximo ${MAX_SQL} caracteres).`);
  sql = sql.replace(/;\s*$/, '');
  const conNombres = estructura(sql);
  // Los nombres entre `comillas invertidas` (tablas y columnas) no son palabras clave.
  const forma = conNombres.replace(/`[^`]*`/g, '``');
  if (forma.includes(';')) throw new ErrorConsulta('Solo se permite una sentencia por consulta.');
  if (!/^\s*(select|with)\b/i.test(forma)) throw new ErrorConsulta('Solo se permiten consultas que empiezan por SELECT o WITH.');
  const prohibido = forma.match(PROHIBIDO);
  if (prohibido) throw new ErrorConsulta(`La consulta contiene una instrucción no permitida (${prohibido[0].trim()}). Solo se puede leer.`);
  if (BASES_PROHIBIDAS.test(conNombres.replace(/`/g, ''))) throw new ErrorConsulta('No se pueden consultar las bases internas de MySQL.');
  return sql;
}

function recortar(valor) {
  if (valor == null) return null;
  if (Buffer.isBuffer(valor)) return `(dato binario de ${valor.length} bytes)`;
  if (valor instanceof Date) return Number.isNaN(valor.getTime()) ? null : valor.toISOString().replace('T', ' ').slice(0, 19);
  if (typeof valor === 'bigint') return valor.toString();
  if (typeof valor === 'object') return recortar(JSON.stringify(valor));
  if (typeof valor === 'string' && valor.length > MAX_TEXTO_CELDA) return `${valor.slice(0, MAX_TEXTO_CELDA)}… (recortado)`;
  return valor;
}

// Ejecuta en una conexión aparte, con transacción de solo lectura y tiempo máximo.
async function ejecutarLectura(pool, sql, params = []) {
  const conn = await pool.getConnection();
  try {
    await conn.query(`SET SESSION max_execution_time = ${TIEMPO_MAXIMO_MS}`);
    await conn.query('START TRANSACTION READ ONLY');
    try {
      const [filas, campos] = await conn.query({ sql, values: params, rowsAsArray: false, timeout: TIEMPO_MAXIMO_MS + 2000 });
      return { filas, campos };
    } finally {
      await conn.query('ROLLBACK').catch(() => {});
    }
  } finally {
    conn.release();
  }
}

function mensajeMysql(err) {
  if (err instanceof ErrorConsulta) return err;
  const codigo = err && err.code;
  if (codigo === 'ER_COLUMNACCESS_DENIED_ERROR' || codigo === 'ER_TABLEACCESS_DENIED_ERROR') {
    return new ErrorConsulta('Esa tabla o columna no se puede consultar (contraseñas, tokens o secretos). Quite esa columna de la consulta.');
  }
  if (codigo === 'ER_QUERY_TIMEOUT' || /maximum statement execution time/i.test(String(err && err.message))) {
    return new ErrorConsulta(`La consulta tardó más de ${TIEMPO_MAXIMO_MS / 1000} segundos. Agregue filtros (fechas, operación) o agrupe los datos.`);
  }
  if (codigo && /^ER_/.test(codigo)) {
    // Errores de SQL (columna inexistente, sintaxis): se devuelven al modelo para que corrija la consulta.
    return new ErrorConsulta(`MySQL rechazó la consulta: ${String(err.sqlMessage || err.message).slice(0, 300)}`);
  }
  return null;
}

const sistemaEsquema = {
  seccion: 'Sistema',
  declaracion: {
    name: 'sistema_esquema',
    description: 'SOLO usuario Sistema. Describe la base de datos de la plataforma. Sin argumentos: lista todas las tablas con su número aproximado de filas. Con "tablas": devuelve las columnas (nombre y tipo) de esas tablas. Úsela antes de escribir una consulta para conocer los nombres exactos.',
    parameters: {
      type: 'OBJECT',
      properties: {
        tablas: { type: 'ARRAY', items: { type: 'STRING' }, description: 'Opcional. Nombres exactos de tablas (máximo 15).' },
        buscar: { type: 'STRING', description: 'Opcional. Texto para filtrar tablas o columnas por nombre (por ejemplo "incapacidad" o "salario").' },
      },
    },
  },
  async ejecutar(args, ctx) {
    const pool = exigirSistema(ctx);
    const tablas = Array.isArray(args.tablas) ? args.tablas.map(String).filter(Boolean).slice(0, 15) : [];
    const buscar = String(args.buscar || '').trim().slice(0, 60);
    // information_schema solo muestra a ia_sistema lo que tiene permitido: las columnas secretas no aparecen.
    if (tablas.length) {
      const { filas } = await ejecutarLectura(pool,
        `SELECT TABLE_NAME AS tabla, COLUMN_NAME AS columna, COLUMN_TYPE AS tipo
         FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (${tablas.map(() => '?').join(',')})
         ORDER BY TABLE_NAME, ORDINAL_POSITION`, tablas);
      const porTabla = {};
      filas.forEach((f) => { (porTabla[f.tabla] = porTabla[f.tabla] || []).push(`${f.columna} (${f.tipo})`); });
      const faltan = tablas.filter((t) => !porTabla[t]);
      return { columnas: porTabla, ...(faltan.length ? { no_encontradas_o_sin_permiso: faltan } : {}) };
    }
    if (buscar) {
      const patron = `%${buscar.replace(/[%_\\]/g, (c) => `\\${c}`)}%`;
      const { filas } = await ejecutarLectura(pool,
        `SELECT TABLE_NAME AS tabla, COLUMN_NAME AS columna FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND (TABLE_NAME LIKE ? OR COLUMN_NAME LIKE ?)
         ORDER BY TABLE_NAME, ORDINAL_POSITION LIMIT 300`, [patron, patron]);
      return { coincidencias: filas.map((f) => `${f.tabla}.${f.columna}`) };
    }
    const { filas } = await ejecutarLectura(pool,
      `SELECT TABLE_NAME AS tabla, TABLE_TYPE AS tipo, TABLE_ROWS AS filas_aprox FROM information_schema.TABLES
       WHERE TABLE_SCHEMA = DATABASE() ORDER BY TABLE_NAME`);
    return { tablas: filas.map((f) => `${f.tabla}${f.tipo === 'VIEW' ? ' (vista)' : ''} ~${f.filas_aprox ?? '?'} filas`) };
  },
};

const sistemaConsulta = {
  seccion: 'Sistema',
  declaracion: {
    name: 'sistema_consulta',
    description: 'SOLO usuario Sistema. Ejecuta UNA consulta SQL de solo lectura (MySQL 8, SELECT o WITH) sobre cualquier tabla de la plataforma y devuelve las filas reales. Prefiera agregados (COUNT, SUM, GROUP BY) para estadísticas. Los nombres con espacios o tildes van entre `comillas invertidas`. Las columnas de contraseñas, tokens y secretos están bloqueadas.',
    parameters: {
      type: 'OBJECT',
      properties: {
        sql: { type: 'STRING', description: 'Consulta SELECT o WITH, una sola sentencia.' },
        proposito: { type: 'STRING', description: 'Qué se quiere averiguar con la consulta (queda en la bitácora).' },
      },
      required: ['sql'],
    },
  },
  async ejecutar(args, ctx) {
    const pool = exigirSistema(ctx);
    const sql = validarSql(args.sql);
    const max = Math.max(1, Math.min(Number(ctx.maxFilasGlobal) || 200, 1000));
    try {
      // Envolver garantiza el tope de filas aunque la consulta no traiga LIMIT.
      const { filas } = await ejecutarLectura(pool, `SELECT * FROM (\n${sql}\n) AS logy_consulta LIMIT ${max + 1}`);
      const recortadas = filas.slice(0, max).map((f) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, recortar(v)])));
      return {
        total_filas_devueltas: recortadas.length,
        hay_mas: filas.length > max,
        ...(filas.length > max ? { aviso: `Se muestran solo ${max} filas. Para totales use COUNT/SUM con GROUP BY.` } : {}),
        filas: recortadas,
      };
    } catch (err) {
      const conocido = mensajeMysql(err);
      if (conocido) throw conocido;
      throw err;
    }
  },
};

const HERRAMIENTAS_SISTEMA = [sistemaEsquema, sistemaConsulta];

module.exports = { HERRAMIENTAS_SISTEMA, validarSql, esSistema };
