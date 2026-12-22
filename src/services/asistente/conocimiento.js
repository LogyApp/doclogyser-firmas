const { poolLectura } = require('./db');
const { fichaVisible } = require('./permisos');

// Base de conocimiento (IA_Fichas). La IA solo recibe fichas APROBADAS y visibles para el rol.
const MAX_FICHAS = 4;
const MAX_CARACTERES_FICHA = 6000;
const PALABRAS_VACIAS = new Set(['que', 'qué', 'como', 'cómo', 'para', 'por', 'una', 'uno', 'los', 'las', 'del', 'con',
  'sin', 'mas', 'más', 'esta', 'este', 'cual', 'cuál', 'donde', 'dónde', 'cuando', 'cuándo', 'hay', 'son', 'sus', 'mis',
  'puedo', 'hacer', 'tengo', 'quiero', 'necesito']);

// Convierte una pregunta en una búsqueda FULLTEXT en modo booleano. MySQL no reconoce plurales,
// así que cada palabra se recorta a una raíz simple y se busca como prefijo (transferencias -> transferencia*).
function consultaBooleana(texto) {
  const palabras = String(texto || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9ñ\s]/g, ' ')
    .split(/\s+/)
    .filter((p) => p.length >= 3 && !PALABRAS_VACIAS.has(p))
    .slice(0, 12)
    .map((p) => {
      let raiz = p;
      if (raiz.length > 5 && raiz.endsWith('es')) raiz = raiz.slice(0, -2);
      else if (raiz.length > 4 && raiz.endsWith('s')) raiz = raiz.slice(0, -1);
      return `${raiz}*`;
    });
  return [...new Set(palabras)].join(' ');
}

function recortar(ficha) {
  const contenido = String(ficha.contenido || '');
  return {
    id: ficha.id,
    clave: ficha.clave,
    modulo: ficha.modulo,
    seccion: ficha.seccion,
    titulo: ficha.titulo,
    ruta: ficha.ruta,
    contenido: contenido.length > MAX_CARACTERES_FICHA ? `${contenido.slice(0, MAX_CARACTERES_FICHA)}…` : contenido,
  };
}

async function buscarFichas(texto, alcance, limite = MAX_FICHAS) {
  const consulta = consultaBooleana(texto);
  if (!consulta) return [];
  const [rows] = await poolLectura().execute(
    `SELECT id, clave, modulo, seccion, ruta, titulo, contenido,
            MATCH(titulo, contenido) AGAINST (? IN BOOLEAN MODE) AS relevancia
     FROM IA_Fichas
     WHERE estado = 'aprobada' AND MATCH(titulo, contenido) AGAINST (? IN BOOLEAN MODE)
     ORDER BY relevancia DESC
     LIMIT 30`,
    [consulta, consulta]
  );
  return rows.filter((f) => fichaVisible(f, alcance)).slice(0, limite).map(recortar);
}

// Ficha de la pantalla donde está el usuario: compara la ruta y la pestaña (?tab=).
function clavePantalla(ruta) {
  try {
    const u = new URL(String(ruta || ''), 'http://local');
    const modulo = u.pathname.split('/').filter(Boolean)[0] || '';
    const tab = (u.searchParams.get('tab') || '').toLowerCase();
    return { modulo: modulo.toLowerCase(), tab };
  } catch {
    return { modulo: '', tab: '' };
  }
}

async function fichasDePantalla(ruta, alcance) {
  const { modulo, tab } = clavePantalla(ruta);
  if (!modulo) return [];
  const [rows] = await poolLectura().execute(
    "SELECT id, clave, modulo, seccion, ruta, titulo, contenido, tipo FROM IA_Fichas WHERE estado = 'aprobada' AND modulo = ?",
    [modulo]
  );
  const visibles = rows.filter((f) => fichaVisible(f, alcance));
  const dePestana = tab ? visibles.filter((f) => clavePantalla(f.ruta).tab === tab) : [];
  const elegidas = dePestana.length ? dePestana : visibles.filter((f) => f.tipo === 'modulo');
  return elegidas.slice(0, 2).map(recortar);
}

module.exports = { consultaBooleana, clavePantalla, buscarFichas, fichasDePantalla };
